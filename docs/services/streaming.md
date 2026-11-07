# Streaming (MediaMTX + live pipeline)

> Phase 3. Built task by task: P3-T01 (MediaMTX) and P3-T02 (browser publisher page) are filled in; the ffmpeg sampler (P3-T03/T04), WebSocket events (P3-T05) and measurements (P3-T06) are added as they are built.

## What it does (2–3 sentences)

The phone (or a browser test page) sends live camera video to **MediaMTX**, a ready-made streaming server running in Docker. MediaMTX lets the dashboard watch the video with almost no delay, and lets the API pull about one picture per second out of it to store and analyse. Only someone with the publish password can send video; anyone on the same Wi-Fi can watch (decisions D-035, D-036).

## Where it sits (diagram)

```mermaid
flowchart LR
  P[iPhone app / browser test page] -- "WebRTC (WHIP)<br/>POST /live/whip + password" --> M[MediaMTX<br/>Docker, path 'live']
  M -- "WebRTC (WHEP)<br/>POST /live/whep" --> D[Web dashboard<br/>live view]
  M -- "RTSP<br/>rtsp://mediamtx:8554/live" --> S[API: ffmpeg sampler<br/>~1 fps, P3-T03]
  S --> I[ingestFrame → vision → Postgres]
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

`http://localhost:3000/dev/publish` is a plain HTML page served by the API (D-037, D-040). It does what the phone app will do in Phase 4, using the laptop webcam: a developer tool, and a backup video source for the demo.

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

## File-by-file walkthrough

| File                               | Job                                                                                       | Key idea                                                                                                                                                                                 |
| ---------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `infra/mediamtx/mediamtx.yml`      | MediaMTX settings: which protocols are on, which ports, who may publish/read, the paths   | Only RTSP + WebRTC are on; one path `live`; user #0 = anyone may read, user #1 = the publisher, user #2 = control API from inside the container only. No secret is written in this file. |
| `docker-compose.yml`               | Runs MediaMTX `1.21.2`, opens its ports, passes secrets from `.env`                       | `MTX_AUTHINTERNALUSERS_1_USER/_PASS` replace the placeholder publisher of the yml; `MTX_WEBRTCADDITIONALHOSTS` = `LAN_IP`.                                                               |
| `scripts/lan-ip.sh`                | Prints the Mac's Wi-Fi address                                                            | The value to put in `.env` as `LAN_IP`; it changes when you change network.                                                                                                              |
| `apps/api/public/dev/publish.html` | Browser publisher page: WHIP URL, user, password fields, Start/Stop, preview, status line | No secret in the file: the developer types the password (D-040). Status line is `aria-live` so a screen reader announces changes.                                                        |
| `apps/api/public/dev/publish.js`   | Camera → `RTCPeerConnection` → SDP offer → WHIP POST → answer; Stop sends `DELETE`        | Non-trickle ICE (one POST), H264 preferred so the sampler sees the same codec as from the phone, 401 → "wrong password" message.                                                         |
| `apps/api/src/index.js` (one line) | Serves `public/dev` at `/dev` with `express.static`                                       | `extensions: ['html']` makes `/dev/publish` find `publish.html`.                                                                                                                         |
| `scripts/smoke/phase3.js`          | Scripted checks (`mediamtx`, `publisher` sections)                                        | Host ffmpeg plays the phone: publishes a test pattern over RTSP with good/bad passwords, ffprobe reads it back, fake SDP offers test the WHIP/WHEP doors.                                |

## Algorithms explained simply

### Why the LAN IP must be announced (ICE candidates)

WebRTC peers exchange a list of addresses where they can be reached ("ICE candidates"). MediaMTX runs inside Docker's virtual network, so on its own it would only announce addresses like `172.18.0.5`, which the phone cannot reach. `webrtcAdditionalHosts` makes it also announce the Mac's Wi-Fi address (`LAN_IP`). Docker forwards port 8189 of the Mac to the container, so packets sent to `LAN_IP:8189` arrive. If UDP is blocked (some Wi-Fi networks, some Docker setups), the TCP listener on the same port is the fallback.

### How the password check works

`authInternalUsers` is a list of users; each has a name, a password, allowed IPs and allowed actions on paths. A request is allowed if at least one user in the list matches it. `user: any` means "no password needed". So reading `live` matches user #0 for everyone, while publishing only matches user #1, whose name and password come from `.env`. A wrong password → `401 Unauthorized` (RTSP and WHIP alike).

## Inputs, outputs, config

| What                                   | Where                                                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| WHIP publish (phone, browser page)     | `POST http://<LAN_IP>:8889/live/whip`, body = SDP offer, `Authorization: Basic` publish creds     |
| WHEP play (dashboard)                  | `POST http://<LAN_IP>:8889/live/whep`, body = SDP offer, no password                              |
| Browser publisher page (dev tool)      | `http://localhost:3000/dev/publish` (on the Mac only: the camera needs localhost or HTTPS)        |
| Built-in player page (manual tests)    | `http://localhost:8889/live/`                                                                     |
| RTSP read (sampler, ffprobe)           | `rtsp://mediamtx:8554/live` inside Docker, `rtsp://localhost:8554/live` from the Mac              |
| WebRTC media                           | port 8189, UDP and TCP                                                                            |
| Control API                            | port 9997, only from inside the container (401 from the Mac is expected)                          |
| `.env`: `LAN_IP`                       | the Mac's Wi-Fi address (`scripts/lan-ip.sh`); after changing it: `docker compose up -d mediamtx` |
| `.env`: `PUBLISH_USER`, `PUBLISH_PASS` | the publish password; change `PUBLISH_PASS` from the default                                      |

## How to run and check it

```bash
scripts/lan-ip.sh                       # put the result in .env as LAN_IP
docker compose up -d mediamtx           # (re)start with the new settings
node scripts/smoke/phase3.js mediamtx   # 14 checks; needs ffmpeg on the Mac (brew install ffmpeg)
node scripts/smoke/phase3.js publisher  # 7 checks: page served, no secret inside, WHIP CORS preflight allowed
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

## Known limits

- **Anyone on the same Wi-Fi can watch the stream** (read is open, D-036). Acceptable for a demo on our own hotspot; a real product would add a read password or a token.
- The publish password travels in plain HTTP on the local network (no TLS). Same reason: local demo network only.
- The publisher page only works from `http://localhost` on the Mac: browsers allow the camera only in a "secure context" (localhost or HTTPS). Phones use the native app (Phase 4), not this page.
- The page asks for H264, but a browser without H264 would fall back to VP8; MediaMTX and ffmpeg handle VP8 too, the sampler would just decode a different codec.
- `LAN_IP` must be updated by hand when the Mac joins another network; `make verify PHASE=3` warns when it no longer matches.

## Likely instructor questions

See `docs/DEFENSE.md` → "Streaming".
