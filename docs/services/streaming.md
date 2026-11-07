# Streaming (MediaMTX + live pipeline)

> Phase 3. Built task by task: P3-T01 (MediaMTX) is filled in; the publisher page (P3-T02), the ffmpeg sampler (P3-T03/T04), WebSocket events (P3-T05) and measurements (P3-T06) are added as they are built.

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

## File-by-file walkthrough

| File                          | Job                                                                                     | Key idea                                                                                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `infra/mediamtx/mediamtx.yml` | MediaMTX settings: which protocols are on, which ports, who may publish/read, the paths | Only RTSP + WebRTC are on; one path `live`; user #0 = anyone may read, user #1 = the publisher, user #2 = control API from inside the container only. No secret is written in this file. |
| `docker-compose.yml`          | Runs MediaMTX `1.21.2`, opens its ports, passes secrets from `.env`                     | `MTX_AUTHINTERNALUSERS_1_USER/_PASS` replace the placeholder publisher of the yml; `MTX_WEBRTCADDITIONALHOSTS` = `LAN_IP`.                                                               |
| `scripts/lan-ip.sh`           | Prints the Mac's Wi-Fi address                                                          | The value to put in `.env` as `LAN_IP`; it changes when you change network.                                                                                                              |
| `scripts/smoke/phase3.js`     | Scripted checks (`mediamtx` section)                                                    | Host ffmpeg plays the phone: publishes a test pattern over RTSP with good/bad passwords, ffprobe reads it back, fake SDP offers test the WHIP/WHEP doors.                                |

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
make verify PHASE=3                     # everything, phases 0–3
```

Manual look: publish a test pattern and open the built-in player:

```bash
ffmpeg -re -f lavfi -i testsrc=size=640x480:rate=15 -c:v libx264 -preset ultrafast -tune zerolatency \
  -f rtsp -rtsp_transport tcp rtsp://phone:change-me@localhost:8554/live
# then open http://localhost:8889/live/ in a browser
```

## Known limits

- **Anyone on the same Wi-Fi can watch the stream** (read is open, D-036). Acceptable for a demo on our own hotspot; a real product would add a read password or a token.
- The publish password travels in plain HTTP on the local network (no TLS). Same reason: local demo network only.
- `LAN_IP` must be updated by hand when the Mac joins another network; `make verify PHASE=3` warns when it no longer matches.

## Likely instructor questions

See `docs/DEFENSE.md` → "Streaming".
