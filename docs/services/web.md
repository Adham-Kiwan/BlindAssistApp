# Web dashboard

> Status: **P5-T01 and P5-T02 done** (page frame, API client, live socket, live video). Status details, timeline, search and settings arrive in P5-T03 to P5-T07. The Q&A views arrive in Phase 6 (D-053).

## What it does (2–3 sentences)

The dashboard is the sighted person's view of the system: an instructor, a tester or the developer. It shows the live video, whether the stream is live and, as the tasks arrive, the stored frames and the settings. The blind user never needs it, because the phone is the product.

## Where it sits (diagram)

```mermaid
flowchart LR
  B[Browser page] -->|same address: page, /api, /ws| V[Vite server, container web, port 5173]
  V -->|forwards /api and /ws| A[Express API, container api, port 3000]
  A --> D[(PostgreSQL)]
  S[Sampler and ingest inside the API] -->|stream_status, frame_stored| A
  V -->|forwards /live/whep| M[MediaMTX, port 8889]
  M -.->|video packets, port 8189, not through Vite| B
```

The browser knows one address only. Vite serves the page and forwards the API paths and the video's signalling (D-054, D-055). Only the short offer and answer pass through Vite. The video itself goes straight from MediaMTX to the browser.

## Main flow (sequence diagram)

What happens when the page opens, and when the API goes away:

```mermaid
sequenceDiagram
  participant P as Page (useLiveEvents)
  participant V as Vite proxy
  participant A as API /ws
  P->>V: open ws://page-address/ws
  V->>A: forward the connection
  A-->>P: stream_status (snapshot)
  Note over P: Socket connected, Stream offline or live
  A-->>P: stream_status on every change
  A-->>P: frame_stored for every kept frame
  A--xP: API restarts, socket closes
  Note over P: Socket reconnecting, Stream unknown
  P->>V: new try after 2 s, then 4, 8, 10 s
  V->>A: forward the connection
  A-->>P: stream_status (fresh snapshot)
  Note over P: wait goes back to 2 s
```

How the video starts and stops (D-055):

```mermaid
sequenceDiagram
  participant S as stream_status on /ws
  participant H as useWhepPlayer and whep.js
  participant V as Vite proxy
  participant M as MediaMTX
  S->>H: state is live
  H->>H: make the offer, wait up to 3 s for addresses
  H->>V: POST /live/whep with the offer
  V->>M: forward
  M-->>H: answer and Location of this session
  M-->>H: video packets on port 8189
  Note over H: connected, the picture shows
  S->>H: state is offline
  H->>V: DELETE the Location
  V->>M: forward
  Note over H: back to Waiting for the camera
```

## File-by-file walkthrough

| File                                      | Job                                                                                                                                                                                       |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/vite.config.js`                 | Starts the dev server, forwards `/api` and `/ws` to `API_PROXY_TARGET` and `/live/whep` to `MEDIAMTX_PROXY_TARGET`.                                                                       |
| `apps/web/src/main.jsx`                   | Puts `App` on the page and loads the stylesheet.                                                                                                                                          |
| `apps/web/src/App.jsx`                    | The page frame: header with the two badges, the left column that always stays, the tab bar and the one selected tab. Decides that the stream state is `unknown` while the socket is down. |
| `apps/web/src/api/client.js`              | The only place that calls `fetch`. `apiGet`, `apiPost` and `apiDelete` check each reply with a Zod schema and throw `ApiError` with the server's message.                                 |
| `apps/web/src/api/useLiveEvents.js`       | React hook that keeps the socket open, checks each message and retries after a drop. Returns `connection`, `streamStatus` and `recentFrames`.                                             |
| `apps/web/src/api/whep.js`                | One WHEP connection, with no React: makes the offer, POSTs it, applies the answer. Its `stop()` sends `DELETE` and closes the connection.                                                 |
| `apps/web/src/api/useWhepPlayer.js`       | React hook that decides when the video should run: starts on `live`, stops on `offline`, restarts a connection that is lost. Returns `phase`, `stream` and `error`.                       |
| `apps/web/src/components/LiveVideo.jsx`   | The `<video>` element and the message over it. The element stays on the page in every phase.                                                                                              |
| `apps/web/src/components/Panel.jsx`       | A titled box, built on a labelled `<section>`.                                                                                                                                            |
| `apps/web/src/components/StatusBadge.jsx` | "Label: value" pill. The word is always written, colour only supports it.                                                                                                                 |
| `apps/web/src/components/TabBar.jsx`      | Tab buttons; `aria-current` marks the selected one.                                                                                                                                       |
| `apps/web/src/components/StatusPanel.jsx` | First version of the status box: the number of saved sessions, loaded with the API client. Reloaded after each reconnect.                                                                 |
| `apps/web/src/styles.css`                 | Colour values for light and dark, the two-column grid, one column below 800 px.                                                                                                           |

## Algorithms explained simply

**Reconnect wait.** When the socket closes, wait, try again, and double the wait each time up to a limit: 2, 4, 8, then 10 s. A successful connection resets it to 2 s. The API is back within seconds after a restart, and a page left open during a long outage only tries every 10 s. The sampler and the phone use the same numbers.

**Recent frames list.** Each `frame_stored` goes to the front of a list that is cut at 100 entries, so a page left open for hours cannot use more and more memory. React's function form of `setState` is used so that two messages arriving together both count.

**What happens to a bad message.** It is logged in the browser console and ignored. One wrong message must not take down the page.

**When the video runs.** The hook keeps one yes/no value, "wanted". `live` sets it to yes and `offline` sets it to no. Every other state changes nothing: `connecting` repeats on each sampler retry while nobody streams, and `unknown` only means the API socket is down, while the video does not use the API at all. So an API restart leaves the picture running.

**Noticing a lost video.** WebRTC can take about 30 s to report `failed` by itself. So a connection that is not `connected` 8 s after the answer, or that stays `disconnected` for 8 s, is closed and started again, with the same 2, 4, 8, 10 s wait as the socket. Reaching `connected` resets the wait.

**A stream that ends during the POST.** The cleanup runs while the request is still waiting, so it has nothing to close yet. When the request returns, the code sees that the player was stopped and closes the new connection at once. React's StrictMode, which mounts everything twice in development, goes through this path on every load.

## Inputs, outputs, config

- **Reads:** `GET /api/sessions` now, the other endpoints as their tasks arrive; `/ws` messages `stream_status` and `frame_stored` (schemas in `packages/shared/src/events.js`).
- **Config:** `API_PROXY_TARGET`, the real address of the API. `docker-compose.yml` sets it to `http://api:3000`; on the Mac it defaults to `http://localhost:3000`. `MEDIAMTX_PROXY_TARGET`, the real address of MediaMTX's WebRTC port: `http://mediamtx:8889` in Docker, `http://localhost:8889` on the Mac.
- **Video:** `POST /live/whep` with an SDP offer and `DELETE` on the returned `Location`, no password (D-036). The packets use port 8189, which is published by the `mediamtx` container.

## How to run and check it

- With `make up`, open http://localhost:5173, or `http://<Mac LAN IP>:5173` from another device on the same Wi-Fi.
- The container holds a copy of the code. After an edit, run `docker compose build web && docker compose up -d --no-deps web`.
- For fast editing, run `npm run dev -w apps/web` on the Mac. Vite takes the next free port (5174) and reloads the page by itself.
- `node scripts/smoke/phase5.js` checks the proxy, then drives a real headless Brave or Chrome through `scripts/smoke/browser.js`: tabs, API client errors, the video playing a test stream and surviving tab changes and an API restart, a test stream turning the page live and offline, and an API restart. It deletes the test sessions it made and restarts the API container twice. The stream must be offline when it starts.
- `WEB_URL=http://localhost:5199 node scripts/smoke/phase5.js` points the check at another dashboard. Used against a Vite with a wrong `API_PROXY_TARGET` or `MEDIAMTX_PROXY_TARGET`, it must fail.

## Known limits

- The page is served by Vite's development server, which is enough for a local demo. A production build would need something else to forward `/api`, `/ws` and `/live/whep`.
- Anyone on the same Wi-Fi can open the dashboard: the API and `/ws` have no login (D-036, D-043).
- Frames stored while the socket was down are not replayed. The timeline (P5-T04) has to load them again after a reconnect.
- The saved-sessions number only updates on load and on reconnect until P5-T03.
- The video starts when the sampler reports `live`, which can be up to about 10 s after the phone starts (retry wait, D-042).
- The video needs `LAN_IP` in `.env` to be this Mac's current address. When it is out of date the signalling works and no video arrives, so the page keeps saying "Trying again" and names `LAN_IP`.
- Watching from another device on the Wi-Fi has not been tested.

## Likely instructor questions

See `docs/DEFENSE.md` → Dashboard.
