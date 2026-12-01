# Streaming (MediaMTX + live pipeline)

> Phase 3 (complete, tag `phase-3`): MediaMTX (P3-T01), browser publisher page (P3-T02), ffmpeg sampler (P3-T03) with back-pressure, backoff and eco mode (P3-T04), live WebSocket events (P3-T05), latency/CPU measured under load (P3-T06). Decisions D-035…D-044 (list at the end).

## What it does (2–3 sentences)

The phone (or a browser test page) sends live camera video to **MediaMTX**, a ready-made streaming server running in Docker. MediaMTX lets the dashboard watch the video with almost no delay, and lets the API pull about one picture per second out of it to store and analyse. Only someone with the publish password can send video; anyone on the same Wi-Fi can watch (decisions D-035, D-036).

## Where it sits (diagram)

```mermaid
flowchart LR
  P[iPhone app / browser test page] -- "WebRTC (WHIP)<br/>POST /live/whip + password" --> M[MediaMTX<br/>Docker, path 'live']
  M -- "WebRTC (WHEP)<br/>POST /live/whep" --> D[Web dashboard<br/>live view]
  M -- "RTSP<br/>rtsp://mediamtx:8554/live" --> S[API: ffmpeg sampler<br/>~1 fps JPEG]
  S --> I[ingestFrame → vision → Postgres]
```

## Streaming at a glance

Every port and protocol in Phase 3, in one place.

| Port (Mac)   | Protocol                          | Who uses it                                                                         | Password?                                 |
| ------------ | --------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------- |
| 8889 TCP     | HTTP: WHIP / WHEP (+ player page) | phone / browser page publish (`/live/whip`), dashboard plays (`/live/whep`)         | publish yes, play no                      |
| 8189 UDP+TCP | WebRTC media (RTP, encrypted)     | the video packets themselves, after WHIP/WHEP                                       | (session already authorised)              |
| 8554 TCP     | RTSP                              | the API's ffmpeg sampler (`rtsp://mediamtx:8554/live`), ffprobe in the smoke checks | publish yes, read no                      |
| 9997 TCP     | MediaMTX control API              | nobody from outside: answers only inside the container                              | localhost only                            |
| 3000 TCP     | HTTP + WebSocket (the API)        | `GET /api/stream`, `POST /api/stream/settings`, `/dev/publish`, events on `/ws`     | no (local demo network, see Known limits) |

## One picture's journey

From the camera to the dashboard, with the delays measured in P3-T06. The detailed diagrams of each part follow below.

```mermaid
sequenceDiagram
  participant C as Phone camera (or /dev/publish)
  participant M as MediaMTX
  participant F as ffmpeg (in the API)
  participant S as sampler.js (latest-frame slot)
  participant V as vision service
  participant DB as Postgres + frames volume
  participant W as /ws clients (dashboard, phone)
  C->>M: H264 video over WebRTC (WHIP, 15 fps)
  M->>F: same video over RTSP
  Note over C,F: stream delay ~134 ms p50 (P3-T06)
  F->>S: 1 JPEG per second (0.33 in eco mode)
  S->>S: vision busy? → wait in the slot (newer frame replaces it)
  S->>V: ingestFrame() → POST /analyze
  V-->>S: quality, hash, OCR text, objects, CLIP vector (or "drop")
  S->>DB: kept → image file + frames row
  S->>W: frame_stored {frame_id, ocr_text, labels, thumb_url}
  Note over F,W: pipeline delay p50 0.3–0.65 s, p95 ≤ 1.2 s
```

## Main flow (sequence diagram)

How a WebRTC publish starts (WHIP). Playing (WHEP) is the same exchange in the other direction and needs no password.

```mermaid
sequenceDiagram
  participant Phone as Phone / browser
  participant M as MediaMTX (Docker)
  participant S as API sampler (ffmpeg)
  Phone->>M: POST /live/whip (SDP offer, Basic auth phone:password)
  alt wrong or missing password
    M-->>Phone: 401 Unauthorized
  else correct password
    M-->>Phone: 201 Created (SDP answer: codecs + addresses incl. LAN_IP:8189)
    Phone->>M: video packets on UDP 8189 (TCP 8189 if UDP is blocked)
    S->>M: RTSP DESCRIBE/PLAY rtsp://mediamtx:8554/live (no password: read is open)
    M-->>S: the same video, repackaged as RTSP
  end
```

### The browser publisher page (P3-T02)

`http://localhost:3000/dev/publish` is a plain HTML page served by the API (D-037, D-040). It does what the phone app does, using the laptop webcam: a developer tool, and a backup video source for the demo.

```mermaid
sequenceDiagram
  participant U as Developer
  participant B as Browser (publish.js)
  participant A as API :3000
  participant M as MediaMTX :8889
  B->>A: GET /dev/publish, /dev/publish.js (static files, no secret inside)
  U->>B: types PUBLISH_USER / PUBLISH_PASS, presses Start
  B->>B: getUserMedia 640x480 max 15 fps, no audio
  B->>B: createOffer (H264 first) + wait for ICE gathering (max 3 s)
  B->>M: OPTIONS /live/whip (CORS preflight: may :3000 send Authorization?)
  M-->>B: 204, allow-origin + allow-headers
  B->>M: POST /live/whip (SDP offer, Basic auth)
  M-->>B: 201 SDP answer + Location of the session
  B->>M: video packets on 8189, status "connected"
  U->>B: Stop
  B->>M: DELETE Location, stream gone
```

### The frame sampler (P3-T03, P3-T04)

The API runs **ffmpeg** as a child process (D-037). ffmpeg reads the `live` stream over RTSP, keeps `SAMPLE_FPS` frames per second (default 1) and writes them to its stdout as JPEGs, one right after another. The API cuts that byte stream back into single JPEGs and sends each one through `ingestFrame()`, the same path as an uploaded frame (vision → dedupe → files + row). When nobody publishes, ffmpeg cannot open the stream and exits at once; the API tries again after a wait that grows 2 → 4 → 8 → 10 s (D-042). One ffmpeg run that delivers frames = one **session** (`source = 'webrtc'`, D-041). When vision is slower than the camera, only the newest frame waits ("latest-frame slot", D-038). Eco mode and the fps can be changed at runtime with `POST /api/stream/settings`; that restarts ffmpeg but keeps the session.

```mermaid
sequenceDiagram
  participant M as MediaMTX
  participant F as ffmpeg (child process)
  participant S as sampler.js
  participant J as jpegSplitter.js
  participant I as ingestFrame()
  participant DB as Postgres + frames volume
  S->>F: spawn ffmpeg -rtsp_transport tcp -timeout 5000000 -threads 1 -flags low_delay -i rtsp://mediamtx:8554/live -an -vf fps=1 -f image2pipe -c:v mjpeg -q:v 3 pipe:1
  F->>M: RTSP DESCRIBE / PLAY
  alt nobody publishes
    M-->>F: 404 Not Found
    F-->>S: exits → state offline, retry after 2/4/8/10 s
  else stream is live
    loop about once per second
      M-->>F: H264 video
      F-->>J: JPEG bytes on stdout (chunks of any size)
      J-->>S: one complete JPEG (FF D8 … FF D9)
      alt a frame is still in ingest
        S->>S: put it in the slot (an older waiting frame is replaced → dropped_busy)
      else
        S->>DB: first frame only: INSERT session (source 'webrtc')
        S->>I: ingestFrame(session, now, jpeg)
        I->>DB: stored / dropped / already_stored
        S->>I: then the frame waiting in the slot, if any
      end
    end
    Note over M,F: publisher stops → RTSP stream ends (or 5 s without data)
    F-->>S: exits
    S->>S: throw away the frame in the slot, wait for the one in ingest
    S->>DB: UPDATE sessions SET ended_at = now()
    S->>S: state offline, retry in 2 s
  end
```

The sampler's state, as `GET /api/stream` reports it:

```mermaid
stateDiagram-v2
  [*] --> connecting: API starts → spawn ffmpeg
  connecting --> live: first JPEG arrives (session opened)
  connecting --> offline: ffmpeg exits (nobody publishes)
  live --> offline: ffmpeg exits (session ended)
  live --> connecting: POST /api/stream/settings (ffmpeg restarted, same session)
  offline --> connecting: after the backoff wait (2 s, 4 s, 8 s, then 10 s)
```

### Live events (P3-T05)

The dashboard (Phase 5) and later the phone (alerts, Phase 7–8) must see what happens **as it happens**, without asking `GET /api/stream` every second. The API pushes events over a **WebSocket at `/ws`** on its own port 3000 (D-039, D-043). Inside the API the sampler and ingest only `emit` on a shared `EventEmitter` (`events/bus.js`); `events/socket.js` is the only file that knows about sockets. Every message is `{ type, at, data }` and is checked with `wsMessageSchema` (`packages/shared/src/events.js`) before it is sent.

```mermaid
sequenceDiagram
  participant D as Dashboard / phone
  participant W as events/socket.js (ws on /ws)
  participant B as events/bus.js (EventEmitter)
  participant S as sampler.js
  participant I as ingestFrame()
  D->>W: WebSocket upgrade ws://host:3000/ws
  W-->>D: stream_status (snapshot of GET /api/stream)
  S->>B: emit('stream_status') on every change (connecting, live, counts, offline, retry delay, settings)
  B->>W: listener
  W-->>D: { type: 'stream_status', at, data: status } to every client
  I->>B: emit('frame_stored') when a frame is kept (stream or upload)
  B->>W: listener
  W-->>D: { type: 'frame_stored', at, data: { frame_id, session_id, captured_at, ocr_text, labels, thumb_url } }
  Note over B,W: also qa_answered (P6, assistant.md) and alert (P7-T09: POST /api/alerts/test now, Phase 8 later)
  B->>W: emit('alert') → { type: 'alert', at, data: { kind, message_en, message_fr, frame_id } }
  loop every 30 s
    W->>D: ping
    D-->>W: pong (no pong by the next ping → connection dropped)
  end
```

### Proactive warnings (P8-T02, D-075)

Vision scores every kept frame for `closed_door`, `stairs` and `obstacle` (`services/vision/app/hazards.py`, see `vision.md`) and marks a kind **likely** above its threshold. `apps/api/src/alerts/hazardAlerts.js` turns "likely" into a spoken warning only when four rules agree:

1. **Live stream only.** The sampler calls `ingestFrame({ …, checkHazards: true })`; uploads through `POST /api/frames` never speak.
2. **Confirmation.** The kind is likely in at least **2 of the last 3 frames**. A frame dropped as a duplicate (or with the same bytes) shows the same scene as the last kept frame, so it repeats that frame's hazards: a phone held still in front of a door confirms on the next frame, although vision scored only the first one.
3. **Cooldown.** The same kind is not repeated for `HAZARD_COOLDOWN_SECONDS` (30 s).
4. **Global gap.** At most one warning every 8 s, whatever the kind.

The sentence is fixed and hedged per kind ("There may be a closed door ahead." / "Il y a peut-être une porte fermée devant vous."), checked with `containsBannedPhrase()` when the file loads. `alerts/recentAlerts.js` sends it on the socket (`alert`) and keeps the last 20 in memory for `GET /api/alerts/recent`. All of this state is in memory and is reset when a new stream session starts.

```mermaid
sequenceDiagram
  participant S as sampler.js
  participant I as ingestFrame()
  participant V as vision /analyze
  participant H as hazardAlerts.js
  participant R as recentAlerts.js
  participant P as phone + dashboard
  S->>I: frame (checkHazards: true)
  I->>V: JPEG
  V-->>I: keep + hazards [{kind, score, likely}]
  I->>H: noteKeptFrame (or noteRepeatedFrame for a duplicate)
  H->>H: window of 3, 2 needed? cooldown? 8 s gap?
  H->>R: sendAlert({kind, message_en, message_fr, frame_id})
  R-->>P: socket `alert` (phone: cue + vibration + speech; dashboard: Alerts panel)
```

| File                                             | Job                                                                                                                       | Key idea                                                                                                                                                                                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `infra/mediamtx/mediamtx.yml`                    | MediaMTX settings: which protocols are on, which ports, who may publish/read, the paths                                   | Only RTSP + WebRTC are on; one path `live`; user #0 = anyone may read, user #1 = the publisher, user #2 = control API from inside the container only. No secret is written in this file.                                                 |
| `docker-compose.yml`                             | Runs MediaMTX `1.21.2`, opens its ports, passes secrets from `.env`                                                       | `MTX_AUTHINTERNALUSERS_1_USER/_PASS` replace the placeholder publisher of the yml; `MTX_WEBRTCADDITIONALHOSTS` = `LAN_IP`.                                                                                                               |
| `scripts/lan-ip.sh`                              | Prints the Mac's Wi-Fi address                                                                                            | The value to put in `.env` as `LAN_IP`; it changes when you change network.                                                                                                                                                              |
| `apps/api/public/dev/publish.html`               | Browser publisher page: WHIP URL, user, password fields, Start/Stop, preview, status line                                 | No secret in the file: the developer types the password (D-040). Status line is `aria-live` so a screen reader announces changes.                                                                                                        |
| `apps/api/public/dev/publish.js`                 | Camera → `RTCPeerConnection` → SDP offer → WHIP POST → answer; Stop sends `DELETE`                                        | Non-trickle ICE (one POST), H264 preferred so the sampler sees the same codec as from the phone, 401 → "wrong password" message.                                                                                                         |
| `apps/api/src/index.js` (4 lines)                | Serves `public/dev` at `/dev`, mounts `/api/stream`, calls `startSampler()` after migrations, `attachEventSocket(server)` | `extensions: ['html']` makes `/dev/publish` find `publish.html`; the socket shares the API's HTTP server, so one port (3000) serves both.                                                                                                |
| `apps/api/Dockerfile` (one `RUN`)                | Installs Debian's ffmpeg (5.1) in the API image                                                                           | Installed before the npm step so the slow download stays cached.                                                                                                                                                                         |
| `apps/api/src/stream/ffmpegArgs.js`              | The ffmpeg command line, one commented flag per line                                                                      | TCP transport, 5 s socket timeout (= "offline" signal), one decoder thread + `low_delay` (−0.5 s delay, D-044), `fps` filter, JPEG to stdout, no audio.                                                                                  |
| `apps/api/src/stream/jpegSplitter.js`            | Cuts ffmpeg's stdout into single JPEGs                                                                                    | Search for start marker `FF D8`, then end marker `FF D9`; keep an unfinished image until the next chunk.                                                                                                                                 |
| `apps/api/src/stream/sampler.js`                 | Spawns ffmpeg, counts frames, opens/ends sessions, calls `ingestFrame()`, retries                                         | Latest-frame slot (one in ingest + one waiting, older waiting frame → `dropped_busy`); backoff 2→4→8→10 s; eco/fps settings restart ffmpeg and keep the session; session created on the first frame; FK error → new session next frame.  |
| `apps/api/src/routes/stream.js`                  | `GET /api/stream` → status; `POST /api/stream/settings` → change fps/eco                                                  | Validated with `streamStatusSchema` / `streamSettingsSchema` (strict, at least one key) from `packages/shared/src/stream.js`.                                                                                                            |
| `apps/api/src/db/sessionsRepo.js` (`endSession`) | Sets `ended_at` when a stream connection ends                                                                             | `WHERE ended_at IS NULL`: only the first end counts.                                                                                                                                                                                     |
| `apps/api/src/events/bus.js`                     | One shared `EventEmitter`                                                                                                 | The "notice board": sampler and ingest emit, the socket listens; neither side imports the other.                                                                                                                                         |
| `apps/api/src/events/socket.js`                  | WebSocket server at `/ws`: snapshot on connect, broadcast, heartbeat                                                      | Message built and checked with `wsMessageSchema` once, sent to every open client; errors are caught so a bad event never breaks frame storage; ping every 30 s, silent clients are terminated.                                           |
| `packages/shared/src/events.js`                  | Zod schemas `frameStoredSchema`, `alertSchema`, `wsMessageSchema`                                                         | `stream_status.data` reuses `streamStatusSchema`, so the socket and `GET /api/stream` can never disagree on the shape.                                                                                                                   |
| `apps/api/src/alerts/hazardAlerts.js`            | P8-T02: decides when a likely hazard becomes a spoken warning                                                             | Confirmation (2 of the last 3 frames, duplicates repeat the last kept frame), per-kind cooldown, 8 s global gap, fixed hedged EN/FR sentences checked for banned words at load.                                                          |
| `apps/api/src/alerts/recentAlerts.js`            | P8-T02: `sendAlert()` (socket + last 20 in memory) and `recentAlerts()`                                                   | One door for every warning, test ones included, so the dashboard list and the phone always agree.                                                                                                                                        |
| `apps/api/src/routes/alerts.js`                  | `POST /api/alerts/test` → one fixed test alert on the socket (P7-T09); `GET /api/alerts/recent` → last 20 (P8-T02)        | Hedged EN/FR wording ("there may be…"), checked with the assistant's `containsBannedPhrase()` when the API starts. The phone (`apps/mobile/src/alerts.js`) speaks it; Phase 8 sends real alerts through the same `alert` type (D-066).   |
| `apps/api/src/stream/sampler.js` (`notify()`)    | Emits `stream_status` after every status change                                                                           | One call after each change (connecting, frame received, ingest outcome, offline, new retry delay, settings).                                                                                                                             |
| `apps/api/src/ingest/ingestFrame.js` (step 6)    | Emits `frame_stored` after a frame row is inserted                                                                        | In ingest, not in the sampler, so uploads (`POST /api/frames`) are announced too.                                                                                                                                                        |
| `scripts/smoke/phase3.js`                        | Scripted checks (`mediamtx`, `publisher`, `sampler`, `resilience`, `events`, `load` sections)                             | Host ffmpeg plays the phone: publishes a test pattern over RTSP with good/bad passwords, ffprobe reads it back, fake SDP offers test the WHIP/WHEP doors; `sampler` streams a slideshow of vision fixtures and checks the stored frames. |
| `scripts/smoke/streamHelpers.js`                 | Helpers shared by the smoke check and the load measurement                                                                | Start/stop a host ffmpeg publisher, slideshow and rotating-sign inputs, poll `GET /api/stream`, listen on `/ws`; moved out of `phase3.js` unchanged in P3-T06.                                                                           |
| `scripts/demo/slideshow.js`                      | Demo fallback (P10-T06): the Mac plays the phone                                                                          | Publishes six real phone frames from the evaluation recording to `live` with the publish password (`slideshowInput(names, dir)`, `--loop`); the API treats it like the phone.                                                            |
| `scripts/demo/preflight.sh`                      | Read-only "ready for the demo?" check (P10-T06)                                                                           | Containers healthy, `LAN_IP` = the Mac's address, provider, stream state, ffmpeg, the iPhone profile's real expiry date (read from Xcode's profile), Metro. `--no-phone` for the fallback demo.                                          |
| `scripts/smoke/loadStats.js`                     | Measuring tools (P3-T06, D-044)                                                                                           | Percentiles, `docker stats` sampling (async, so timers keep running), Mac VM CPU, the black/white stream-delay test, one scenario = settings → publish → sample → counters + delays, vision stage timings read from Postgres.            |
| `scripts/measure/stream-load.js`                 | Full load measurement (~6 min)                                                                                            | Runs 5 scenarios + the stream-delay test, prints the tables below, writes `docs/services/streaming-load.json`, deletes its test sessions.                                                                                                |
| `docs/services/streaming-load.json`              | The raw numbers of the last full measurement                                                                              | Read by `make verify` (must have 5+ scenarios) and reusable in Phase 9.                                                                                                                                                                  |

## Algorithms explained simply

### Why the LAN IP must be announced (ICE candidates)

WebRTC peers exchange a list of addresses where they can be reached ("ICE candidates"). MediaMTX runs inside Docker's virtual network, so on its own it would only announce addresses like `172.18.0.5`, which the phone cannot reach. `webrtcAdditionalHosts` makes it also announce the Mac's Wi-Fi address (`LAN_IP`). Docker forwards port 8189 of the Mac to the container, so packets sent to `LAN_IP:8189` arrive. If UDP is blocked (some Wi-Fi networks, some Docker setups), the TCP listener on the same port is the fallback.

### How the password check works

`authInternalUsers` is a list of users; each has a name, a password, allowed IPs and allowed actions on paths. A request is allowed if at least one user in the list matches it. `user: any` means "no password needed". So reading `live` matches user #0 for everyone, while publishing only matches user #1, whose name and password come from `.env`. A wrong password → `401 Unauthorized` (RTSP and WHIP alike).

### How one JPEG is cut out of ffmpeg's output (jpegSplitter)

ffmpeg writes JPEG after JPEG into one pipe with no separator, and the pipe delivers the bytes in chunks of arbitrary size (half an image, or the end of one image plus the start of the next). Every JPEG begins with the two bytes `FF D8` and ends with `FF D9`. The splitter appends each chunk to a buffer, looks for `FF D8`, then for the next `FF D9` after it: everything in between (markers included) is one image. Whatever is left (an unfinished image) waits for the next chunk. This is safe because inside the compressed picture data a real `FF` byte is always written as `FF 00` ("byte stuffing"), so `FF D9` cannot appear by accident in the middle; and ffmpeg's encoder never embeds a thumbnail (which would contain a second `FF D9`).

### Why "ffmpeg exited" means "the stream is offline"

ffmpeg exits in exactly the cases we care about: it cannot open `live` (nobody publishes → MediaMTX answers 404), the publisher stops (the RTSP stream ends), or no data comes for 5 s (`-timeout`, a frozen connection). So no separate health-check service is needed: the sampler waits and starts ffmpeg again. The session is created only when the **first frame** arrives, so retries while nobody publishes leave no empty sessions behind.

### How long the sampler waits before trying again (backoff)

After a live stream drops, the first wait is 2 s (the phone may just have had a Wi-Fi hiccup). Each try that gets no frame doubles the wait: 4 s, 8 s, then it stays at 10 s. As soon as one frame arrives, the wait goes back to 2 s. Why: trying every 2 s forever while nobody streams is wasted work (and log noise), but the wait must stay short, because when the user picks the phone up again the stream should be seen within ~10 s. In code: `wait = min(2 s × 2^failedRuns, 10 s)`, where `failedRuns` counts ffmpeg runs in a row with no frame. `GET /api/stream` shows the current wait as `retry_delay_ms`.

### Eco mode and changing the settings

`POST /api/stream/settings` with `{ "eco": true }` makes the sampler take 0.33 frames per second (one every ~3 s) instead of `SAMPLE_FPS`; `{ "fps": 2 }` changes the normal rate (max 5). The fps is a flag on ffmpeg's command line, so the sampler stops ffmpeg (`SIGTERM`) and starts it again at once — no backoff wait, no "offline", and the new run **continues the same session** (D-042), so switching eco on in the middle of a walk does not cut the walk in two. Settings are kept in memory only: restarting the API goes back to `.env` (`SAMPLE_FPS` and `ECO_MODE`, D-059). The dashboard's Settings tab sends the same request. Eco mode means fewer vision runs, so the Mac stays cooler and the phone's stream is analysed less often.

### What happens when vision is slower than the camera

Vision needs up to ~1 s for a frame it keeps (OCR dominates), so at 2–5 fps — or on a slow Mac — frames can arrive faster than they are analysed. A queue would grow without end and every answer would be about the past. Instead the sampler has **one "latest frame" slot** (D-038): one frame is in `ingestFrame()`; a frame that arrives meanwhile waits in the slot; if another frame arrives before the slot is emptied, it **replaces** the waiting one (counted as `dropped_busy`). When ingest finishes, it takes whatever is in the slot. So at most two frames exist at once, and the next frame analysed is always the newest. When ffmpeg exits, the waiting frame is thrown away (the stream is gone, it is stale) and the session is ended only after the frame in ingest is done, so no frame lands in a session that already has its end time. Measured in the `resilience` smoke: at 5 fps with OCR on every frame, about half the frames are replaced and never more than 2 are outstanding. Frames of a scene that does not change come out of ffmpeg as **byte-identical** JPEGs, so ingest answers `already_stored` from the hash without calling vision; near-identical ones are dropped by vision's perceptual-hash dedupe.

### Why an EventEmitter between the sampler and the WebSocket

The sampler's job is "turn the stream into stored frames"; the socket's job is "tell clients". If the sampler called the socket directly, it would have to know about clients, sockets and JSON. With an `EventEmitter` the sampler just says "the status changed" (`events.emit('stream_status', …)`), and whoever cares listens. A later listener (e.g. Phase 8 alerts) can subscribe without touching the sampler. `emit` calls the listeners right away, in the same call, so the socket catches its own errors: a failed message is logged, never thrown back into ingest.

### Snapshot, then changes

A client that connects gets one `stream_status` with the current state at once, then one message per change. So a dashboard that opens mid-walk shows the right state immediately instead of "unknown" until the next frame. `frame_stored` events missed while a client was disconnected are **not** replayed: a reconnecting dashboard reloads the list with `GET /api/search/time` and then follows the events.

### Heartbeat (finding dead connections)

A phone that locks or loses Wi-Fi often does not close its socket properly; the server would keep sending into the void. Every 30 s the server sends a WebSocket `ping`; browsers and phones answer `pong` automatically. A client that has not answered since the previous ping is terminated. So a dead connection is cleaned up within ~60 s.

## Inputs, outputs, config

| What                                   | Where                                                                                                                                                      |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WHIP publish (phone, browser page)     | `POST http://<LAN_IP>:8889/live/whip`, body = SDP offer, `Authorization: Basic` publish creds                                                              |
| WHEP play (dashboard)                  | `POST http://<LAN_IP>:8889/live/whep`, body = SDP offer, no password                                                                                       |
| Browser publisher page (dev tool)      | `http://localhost:3000/dev/publish` (on the Mac only: the camera needs localhost or HTTPS)                                                                 |
| Built-in player page (manual tests)    | `http://localhost:8889/live/`                                                                                                                              |
| RTSP read (sampler, ffprobe)           | `rtsp://mediamtx:8554/live` inside Docker, `rtsp://localhost:8554/live` from the Mac                                                                       |
| WebRTC media                           | port 8189, UDP and TCP                                                                                                                                     |
| Control API                            | port 9997, only from inside the container (401 from the Mac is expected)                                                                                   |
| `.env`: `LAN_IP`                       | the Mac's Wi-Fi address (`scripts/lan-ip.sh`); after changing it: `docker compose up -d mediamtx`                                                          |
| `.env`: `PUBLISH_USER`, `PUBLISH_PASS` | the publish password; change `PUBLISH_PASS` from the default                                                                                               |
| Sampler status                         | `GET http://localhost:3000/api/stream` → `{ state, session_id, fps, eco, retry_delay_ms, connected_at, last_frame_at, counts, last_error }` (D-041, D-042) |
| Sampler settings                       | `POST http://localhost:3000/api/stream/settings` body `{ "fps"?: 0 < n ≤ 5, "eco"?: true/false }` → the status; bad body → 400                             |
| `.env`: `SAMPLE_FPS`                   | starting frames per second (default 1, max 5); change it at runtime with `POST /api/stream/settings` (back to this on restart)                             |
| `.env`: `ECO_MODE`                     | `true` or `false` (default `false`; anything else stops the API at startup): whether the sampler starts in eco mode (D-059); back to this on restart       |
| Live events                            | `ws://<host>:3000/ws`, server → client JSON `{ type, at, data }` (D-043); anything clients send is ignored; any other path is refused                      |
| ↳ `stream_status`                      | `data` = the `GET /api/stream` object; sent on connect and after every change                                                                              |
| ↳ `frame_stored`                       | `data` = `{ frame_id, session_id, captured_at, ocr_text, labels, thumb_url }`; sent when ingest keeps a frame (stream or upload)                           |
| ↳ `alert`                              | `data` = `{ kind, message_en, message_fr, frame_id }`; test alert or a hazard warning from the stream (P8-T02)                                             |
| Recent warnings                        | `GET http://localhost:3000/api/alerts/recent` → `{ alerts: [{ kind, message_en, message_fr, frame_id, at }] }`, newest first, ≤ 20, in memory              |
| `.env`: `HAZARD_ALERTS`                | `true` or `false` (default `true`; anything else stops the API): speak hazard warnings while streaming (D-075)                                             |
| `.env`: `HAZARD_COOLDOWN_SECONDS`      | default 30: the same kind of warning is not repeated sooner                                                                                                |
| API env: `MEDIAMTX_RTSP_URL`           | `rtsp://mediamtx:8554` (set in `docker-compose.yml`); the sampler appends `/live`                                                                          |

## How to run and check it

```bash
scripts/lan-ip.sh                       # put the result in .env as LAN_IP
docker compose up -d mediamtx           # (re)start with the new settings
node scripts/smoke/phase3.js mediamtx   # 14 checks; needs ffmpeg on the Mac (brew install ffmpeg)
node scripts/smoke/phase3.js publisher  # 7 checks: page served, no secret inside, WHIP CORS preflight allowed
node scripts/smoke/phase3.js sampler    # 14 checks: fixture slideshow → session, OCR/objects in the DB, offline after stop
node scripts/smoke/phase3.js resilience # 28 checks (~100 s): kill/restart stream, backoff, MediaMTX restart, 5 fps overload, eco
node scripts/smoke/phase3.js events     # 14 checks: 2 WebSocket clients get live / frame_stored / offline, upload announced, schema-valid
node scripts/smoke/phase3.js load       # 15 checks (~1 min): stream + pipeline delay under the D-044 limits, every container within its caps
node scripts/measure/stream-load.js     # ~6 min: full measurement, prints the tables, rewrites docs/services/streaming-load.json
node -e "const w=new WebSocket('ws://localhost:3000/ws');w.onmessage=e=>console.log(e.data)"  # watch events by hand
curl localhost:3000/api/stream          # sampler status (offline / connecting / live + counters)
curl -X POST -H 'content-type: application/json' -d '{"eco":true}' localhost:3000/api/stream/settings
make verify PHASE=3                     # everything, phases 0–3
```

Manual look: publish a test pattern and open the built-in player:

```bash
ffmpeg -re -f lavfi -i testsrc=size=640x480:rate=15 -c:v libx264 -preset ultrafast -tune zerolatency \
  -f rtsp -rtsp_transport tcp rtsp://phone:change-me@localhost:8554/live
# then open http://localhost:8889/live/ in a browser
```

### How to test it by hand (browser webcam → WHEP)

1. `make up`, then open `http://localhost:3000/dev/publish` in Chrome, Safari or Brave **on the Mac** (not via the LAN IP: the camera is refused outside localhost/HTTPS).
2. Type the publish password from `.env` (`PUBLISH_PASS`) and press **Start**; allow the camera. Status goes `opening camera… → sending offer… → connecting… → connected`.
3. Open `http://localhost:8889/live/` in another tab: your webcam plays.
4. Optional, from a terminal: `ffprobe -v error -rtsp_transport tcp -select_streams v:0 -show_entries stream=codec_name,width,height -of csv=p=0 rtsp://localhost:8554/live` → `h264,640,480` (what the sampler will read).
5. Press **Stop**: the player loses the stream, and ffprobe answers `404 Not Found`.
6. With a wrong password, Start shows `error: wrong publish user or password (401)`.

Done on 2026-11-07 with headless Brave and Chromium's fake camera (`--use-fake-device-for-media-stream`), driven over the DevTools protocol: status `connected`, ffprobe `h264,640,480`, the WHEP player's `<video>` decoded 640×480 with its time advancing, Stop → 404, wrong password → the 401 message.

## Latency and CPU under load

Measured on 2026-11-07 (P3-T06, D-044) on the M3 MacBook (16 GB), Docker Desktop VM with 8 CPUs and 7.7 GB, CPU-only vision, **with the caps below in place**. Re-run with `node scripts/measure/stream-load.js` (~6 min); the raw numbers are in `docs/services/streaming-load.json`. Host ffmpeg plays the phone (RTSP publish of 640×480 at 15 fps); the phone's own encoding and the Wi-Fi hop are measured in Phase 9.

### What is measured, and with which clock

A delay needs two timestamps. Taking both from **one clock** avoids any clock synchronisation:

```mermaid
sequenceDiagram
  participant P as Publisher (host ffmpeg)
  participant M as MediaMTX
  participant F as Sampler ffmpeg (API)
  participant I as ingest + vision + DB
  participant W as /ws client
  Note over P,F: 1. stream delay — Mac clock (black/white test)
  P->>M: frame turns white (time logged by showinfo)
  M->>F: same frame over RTSP (time the reader sees brightness jump)
  Note over F,W: 2. pipeline delay — API clock
  F->>I: JPEG out of ffmpeg = captured_at
  I->>W: frame_stored event, its `at` = stored and announced
  Note over I: 3. vision stages — measured inside vision, saved per frame
```

1. **Stream delay** (publisher → MediaMTX → RTSP reader). The test picture switches between black and white every 1.5 s. The publisher logs the moment each frame leaves its filter (`showinfo`); a reader on the same Mac prints each decoded frame's brightness (`signalstats`). Delay = when the reader sees the switch − when the publisher sent it. The first switch is skipped (reader warm-up).
2. **Pipeline delay** (JPEG out of the sampler's ffmpeg → frame stored and announced) = `frame_stored.at − data.captured_at`. Includes waiting in the latest-frame slot, the vision call and the database insert. Only stored frames have it.
3. **Vision stages**: the per-stage timings vision returns, saved in `frames.vision_timings_ms`.
4. **CPU and memory**: `docker stats` every ~2 s; CPU % is "percent of one CPU" (200 % = two CPUs busy). "Mac VM" = the Docker Desktop virtual machine process as macOS sees it (all containers + the VM's own overhead).

### Results

Stream delay (10 switches each):

| Sampler's ffmpeg decoder                                      | p50    | p95    |
| ------------------------------------------------------------- | ------ | ------ |
| default (frame-threaded H.264)                                | 659 ms | 679 ms |
| `-threads 1 -flags low_delay` (**what the sampler now uses**) | 134 ms | 142 ms |

The default decoder spreads frames over several threads and holds about 8 frames back before handing the first one out (~0.5 s at 15 fps). One thread decodes 640×480 easily, so the sampler now uses it (D-044): every live frame reaches vision ~0.5 s fresher.

Frames and delays per scenario (~60 s each, idle 30 s):

| Scenario                                           | received / stored / dropped / dropped_busy | pipeline ms p50 / p95 | vision total ms p50 / p95 | OCR ms p50 / p95 |
| -------------------------------------------------- | ------------------------------------------ | --------------------- | ------------------------- | ---------------- |
| idle (nothing published)                           | 0 / 0 / 0 / 0                              | -                     | -                         | -                |
| 1 fps, realistic walk (fixture slideshow)          | 60 / 5 / 46 / 0                            | 652 / 942             | 628 / 919                 | 368 / 606        |
| 1 fps, worst case (rotating sign, OCR every frame) | 65 / 45 / 20 / 0                           | 453 / 956             | 439 / 968                 | 223 / 733        |
| eco 0.33 fps, rotating sign                        | 22 / 15 / 4 / 1                            | 304 / 1041            | 278 / 1003                | 2 / 708          |
| 5 fps overload, rotating sign                      | 316 / 97 / 84 / 135                        | 491 / 1171            | 443 / 1158                | 216 / 857        |

CPU % (average / peak) and memory peak per container:

| Scenario              | vision    | api    | mediamtx | postgres | vision memory | Mac VM CPU |
| --------------------- | --------- | ------ | -------- | -------- | ------------- | ---------- |
| idle                  | 2 / 7     | 3 / 12 | 0 / 0    | 1 / 4    | 1957 MB       | 16 / 48    |
| 1 fps, realistic walk | 26 / 144  | 4 / 11 | 1 / 4    | 1 / 4    | 1957 MB       | 35 / 147   |
| 1 fps, worst case     | 65 / 248  | 5 / 14 | 1 / 4    | 1 / 4    | 1986 MB       | 76 / 226   |
| eco 0.33 fps          | 22 / 100  | 4 / 10 | 2 / 4    | 1 / 6    | 1959 MB       | 41 / 120   |
| 5 fps overload        | 148 / 222 | 5 / 12 | 1 / 3    | 1 / 3    | 1987 MB       | 166 / 293  |

Memory peaks of the others: api ≤ 124 MB, mediamtx ≤ 27 MB, postgres ≤ 90 MB.

### What the numbers mean

- **End to end, a live frame is in the database typically 0.45–0.8 s after the publisher sent it** (≤ 1.3 s at p95): ~0.13 s stream + 0.3–0.65 s pipeline (p95 ≤ 1.17 s). The Phase 6 assistant can rely on "the last second or two" being searchable.
- **Vision is the whole pipeline cost**: pipeline delay ≈ vision total, and inside vision OCR is the biggest stage when it runs. The database insert adds only a few ms.
- **Back-pressure works**: at 5 fps (5× what vision can do on OCR-heavy frames) 135 frames were thrown away from the slot instead of queued, and the p95 delay stayed at 1.2 s — about the same as at 1 fps. A queue would have grown without limit.
- **Eco mode** cuts vision's average CPU to a third of the worst case (22 % vs 65 %). Its OCR p50 of 2 ms means the text gate skipped OCR on at least half of the eco frames (the sign sat at different angles than in the 1 fps run); when OCR did run it cost the same (p95 708 ms).
- **Streaming itself is cheap**: MediaMTX and the API (with ffmpeg decoding) never went above 14 % of one CPU. The Mac's load comes from vision.
- **Idle costs nothing**: with no stream, every container is near 0 % (the Mac VM's ~16 % is Docker Desktop's own overhead).
- Realistic walk: most frames are dropped _before_ the heavy models run (grey lead-in, blurry, dark and duplicate pictures), so vision averages only 26 %.

### Caps (D-044)

| Container | CPU cap  | Memory cap | Measured peak (CPU / memory)                                  |
| --------- | -------- | ---------- | ------------------------------------------------------------- |
| vision    | 4 CPUs   | 6 GB       | 248 % / 2.0 GB                                                |
| api       | 1.5 CPUs | 256 MB     | 14 % / 124 MB (61 % once, uncapped, during an ffmpeg restart) |
| mediamtx  | 0.5 CPU  | 128 MB     | 4 % / 27 MB                                                   |

The api and mediamtx caps are about 2× the highest peak seen without caps, so normal work never touches them, but a runaway process cannot take over the Mac. `make verify PHASE=3` runs `phase3.js load` (1 fps worst case for 30 s + stream-delay test) and fails if the stream delay p95 ≥ 500 ms, the pipeline p95 ≥ 2500 ms, or any container goes above its cap.

## Decisions

Full text in `docs/DECISIONS.md`.

| ID    | In one line                                                                                                                              |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| D-035 | MediaMTX pinned to `1.21.2`; one path, `live`.                                                                                           |
| D-036 | Publish needs `PUBLISH_USER`/`PUBLISH_PASS` (via `MTX_…` env overrides); read is open on the LAN; UDP+TCP 8189; `LAN_IP` announced.      |
| D-037 | The sampler is an ffmpeg child process inside the API (RTSP → JPEGs on stdout; ffmpeg exit = offline); publisher page served by the API. |
| D-038 | Back-pressure = one "latest frame" slot, no queue; eco mode = 0.33 fps.                                                                  |
| D-039 | Live events over `ws` at `/ws` on the API's port.                                                                                        |
| D-040 | `/dev/publish`: the developer types the password (nothing secret in the page); H264 preferred; non-trickle ICE.                          |
| D-041 | Stream sessions use `source = 'webrtc'`, one per connection, created on the first frame; `GET /api/stream`.                              |
| D-042 | Retry backoff 2→4→8→10 s; `POST /api/stream/settings` restarts ffmpeg and keeps the session.                                             |
| D-043 | Every `/ws` message is `{ type, at, data }` checked with `wsMessageSchema`; snapshot on connect; heartbeat 30 s.                         |
| D-044 | Load measured; sampler decodes with `-threads 1 -flags low_delay`; caps api 1.5 CPU/256 MB, mediamtx 0.5/128 MB.                         |

## Known limits

- **Anyone on the same Wi-Fi can watch the stream** (read is open, D-036). Acceptable for a demo on our own hotspot; a real product would add a read password or a token.
- The publish password travels in plain HTTP on the local network (no TLS). Same reason: local demo network only.
- The publisher page only works from `http://localhost` on the Mac: browsers allow the camera only in a "secure context" (localhost or HTTPS). Phones use the native app (Phase 4), not this page.
- The page asks for H264, but a browser without H264 would fall back to VP8; MediaMTX and ffmpeg handle VP8 too, the sampler would just decode a different codec.
- Sampler settings live in memory: an API restart goes back to `SAMPLE_FPS` from `.env` with eco off.
- After the stream returns, the sampler may need up to 10 s (the longest backoff wait) to notice it.
- `capturedAt` is the time the API received the JPEG, not the time the camera took it: off by the stream delay, measured at ~134 ms p50 from publisher to RTSP reader on the Mac (P3-T06). The phone's own encode and the Wi-Fi hop add to that and are not measured here (Phase 9).
- `/ws` has no password either: anyone on the Wi-Fi can follow the events (OCR text included), same trade-off as the open stream read.
- Events missed while disconnected are not replayed; the client reloads with the search endpoints.
- `LAN_IP` must be updated by hand when the Mac joins another network; `make verify PHASE=3` warns when it no longer matches.

## Likely instructor questions

See `docs/DEFENSE.md` → "Streaming".
