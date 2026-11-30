# Web dashboard

> Status: **Phase 5 complete** (page frame, API client, live socket, live video, status panel, timeline, search, settings). **Phase 6 adds the Assistant tab** (question box, Q&A history with evidence and 👍/👎; P6-T13, P6-T14, D-053), verified in the Phase 6 final test (D-060).

## What it does (2–3 sentences)

The dashboard is the sighted person's view of the system: an instructor, a tester or the developer. It shows the live video, whether the stream is live, the stored frames with a search over them, the assistant's questions and answers (with a box to type a question), and the settings. The blind user never needs it, because the phone is the product.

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

## Dashboard at a glance

Every fixed value in the page, and the file to open to change it.

| What                                 | Value                                                        | Where                                                                    |
| ------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Page address                         | Port 5190 on the Mac (5173 inside the container, D-082)      | `docker-compose.yml`, `apps/web/vite.config.js`                          |
| Paths forwarded by Vite              | `/api`, `/ws`, `/live/whep`                                  | `apps/web/vite.config.js`                                                |
| Waits between socket or video tries  | 2, 4, 8, then 10 s; back to 2 s after a success              | `apps/web/src/api/useLiveEvents.js`, `apps/web/src/api/useWhepPlayer.js` |
| Wait for ICE addresses               | At most 3 s                                                  | `apps/web/src/api/whep.js`                                               |
| Video connection counted lost        | Not `connected` for 8 s, or `failed`                         | `apps/web/src/api/useWhepPlayer.js`                                      |
| Stored-frame events held in the page | 100                                                          | `apps/web/src/api/useLiveEvents.js`                                      |
| Fps window                           | 10 s                                                         | `apps/web/src/api/liveStats.js`                                          |
| Pipeline delay                       | Median of the last 20 frames of the current session          | `apps/web/src/api/liveStats.js`                                          |
| Status panel totals                  | Reload on each stored frame and every 10 s                   | `apps/web/src/components/StatusPanel.jsx`                                |
| Timeline                             | Newest 50 frames, reload on each stored frame and every 10 s | `apps/web/src/components/Timeline.jsx`                                   |
| Search results                       | At most 50 rows                                              | `apps/web/src/api/searchRequest.js`                                      |
| Session list in the search filter    | Reload on each stored frame and every 10 s                   | `apps/web/src/components/SearchPanel.jsx`                                |
| Retention limit                      | 1 to 1440 minutes, whole numbers                             | `packages/shared/src/retention.js`                                       |
| "Last run" line                      | Reload every 10 s                                            | `apps/web/src/components/RetentionSetting.jsx`                           |
| Layout                               | One column below 800 px                                      | `apps/web/src/styles.css`                                                |

## From camera to screen

The page gets two different things by two different roads. The picture you watch comes straight from MediaMTX. The rows and numbers come from the API, after each frame has been analysed. The phone's part is explained in `docs/services/mobile.md` → "From tap to stored frame", and the server's part in `docs/services/streaming.md` → "One picture's journey".

```mermaid
sequenceDiagram
  participant Phone as iPhone app
  participant M as MediaMTX
  participant A as API sampler and ingest
  participant V as Vision service
  participant D as Postgres and files
  participant P as Dashboard page
  Phone->>M: H264 video over WebRTC (WHIP)
  A->>M: read the stream over RTSP
  A-->>P: stream_status, state is live
  Note over M,P: Road 1, the picture
  P->>M: POST /live/whep through Vite
  M-->>P: answer, then video packets on port 8189
  Note over M,P: Road 2, the rows and numbers
  A->>V: analyse about one JPEG per second
  V-->>A: quality, text, objects, vector
  A->>D: store a kept frame
  A-->>P: frame_stored on /ws
  P->>A: GET /api/search/time?limit=50
  A-->>P: the newest 50 frames
  P->>A: GET the thumbnail of each new row
```

Because the roads are separate, slow analysis never delays the picture, and an API restart leaves the picture playing. The start depends on road 2 for one thing only: the player waits for the socket to say `live` (D-055).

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

When the timeline asks for its list (D-057). The socket never carries the rows, it only says when to ask:

```mermaid
sequenceDiagram
  participant P as Timeline
  participant A as API
  participant D as Postgres
  Note over P: the socket connects or reconnects
  P->>A: GET /api/search/time?limit=50
  A->>D: newest 50 frames
  A-->>P: frames, newest first
  Note over A: a new frame is saved
  A-->>P: frame_stored on /ws
  P->>A: GET /api/search/time?limit=50
  A-->>P: the list with the new frame on top
  Note over A: retention or a delete, no event
  Note over P: the 10 s timer fires
  P->>A: GET /api/search/time?limit=50
  A-->>P: the list without the deleted frames
```

What one search does (D-058). It runs only when Search is pressed, and the search itself does not use the socket:

```mermaid
sequenceDiagram
  participant F as Search form (useSearch)
  participant B as buildSearchRequest
  participant A as API
  participant V as Vision service
  participant D as Postgres
  F->>B: mode, words, session, from, to
  alt blank words, or from after to
    B-->>F: a plain message, nothing is sent
  else the form is fine
    B-->>F: path, schema and query, times in UTC
    F->>A: GET /api/search/semantic?q&session_id&from&to&limit=50
    A->>V: turn the words into a vector
    V-->>A: 512 numbers
    A->>D: closest pictures above the cutoff, with the filters
    D-->>A: rows and their similarity
    A-->>F: frames with similarity
    Note over F: shown only if no newer search started
  end
```

Time and text search follow the same path without the vision service.

Changing a setting, and deleting everything (P5-T07, D-059):

```mermaid
sequenceDiagram
  participant P as Settings tab
  participant A as API
  participant D as Postgres and frame files
  participant S as Status panel and Search tab
  Note over P,A: Retention limit
  P->>P: check the number (1 to 1440), or show a message and send nothing
  P->>A: POST /api/retention/settings
  A->>D: delete frames older than the new limit
  A-->>P: limit and last run
  P->>S: status panel reloads its totals
  Note over P,A: Eco mode
  P->>A: POST /api/stream/settings
  A-->>P: stream_status on the socket
  Note over P: the box shows what the socket said
  Note over P,A: Delete all
  P->>P: first press asks, second press confirms
  P->>A: DELETE /api/data
  A->>D: delete all rows, then all files
  A-->>P: how many sessions and frames
  P->>S: status panel reloads, search rows are cleared
```

## File-by-file walkthrough

| File                                           | Job                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/index.html`                          | The empty page the browser loads first: one `root` element and the script that starts React.                                                                                                                                                                                                                                                                                                            |
| `apps/web/Dockerfile`                          | Installs the web and shared packages and runs the Vite development server on port 5173.                                                                                                                                                                                                                                                                                                                 |
| `apps/web/vite.config.js`                      | Starts the dev server, forwards `/api` and `/ws` to `API_PROXY_TARGET` and `/live/whep` to `MEDIAMTX_PROXY_TARGET`.                                                                                                                                                                                                                                                                                     |
| `apps/web/src/main.jsx`                        | Puts `App` on the page and loads the stylesheet.                                                                                                                                                                                                                                                                                                                                                        |
| `apps/web/src/App.jsx`                         | The page frame: header with the two badges, the left column that always stays, the tab bar and the one selected tab. Decides that the stream state is `unknown` while the socket is down.                                                                                                                                                                                                               |
| `apps/web/src/api/client.js`                   | The only place that calls `fetch`. `apiGet`, `apiPost` and `apiDelete` check each reply with a Zod schema and throw `ApiError` with the server's message.                                                                                                                                                                                                                                               |
| `apps/web/src/api/useLiveEvents.js`            | React hook that keeps the socket open, checks each message and retries after a drop. Returns `connection`, `streamStatus`, `recentFrames` (each with `stored_at`), the measured `fps` and `latestQaId` (from `qa_answered`, P6-T13).                                                                                                                                                                    |
| `apps/web/src/api/liveStats.js`                | The status panel's sums as plain functions with no React: `nextFpsSamples`, `measuredFps`, `medianDelayMs`, `totalStoredFrames`.                                                                                                                                                                                                                                                                        |
| `apps/web/src/api/whep.js`                     | One WHEP connection, with no React: makes the offer, POSTs it, applies the answer. Its `stop()` sends `DELETE` and closes the connection.                                                                                                                                                                                                                                                               |
| `apps/web/src/api/useWhepPlayer.js`            | React hook that decides when the video should run: starts on `live`, stops on `offline`, restarts a connection that is lost. Returns `phase`, `stream` and `error`.                                                                                                                                                                                                                                     |
| `apps/web/src/components/LiveVideo.jsx`        | The `<video>` element and the message over it. The element stays on the page in every phase.                                                                                                                                                                                                                                                                                                            |
| `apps/web/src/components/Panel.jsx`            | A titled box, built on a labelled `<section>`.                                                                                                                                                                                                                                                                                                                                                          |
| `apps/web/src/components/StatusBadge.jsx`      | "Label: value" pill. The word is always written, colour only supports it.                                                                                                                                                                                                                                                                                                                               |
| `apps/web/src/components/TabBar.jsx`           | Tab buttons; `aria-current` marks the selected one.                                                                                                                                                                                                                                                                                                                                                     |
| `apps/web/src/components/StatusPanel.jsx`      | The status box: stream state, measured fps, frames stored, saved sessions, pipeline delay and AI provider. Shows "—" for anything unknown or out of date (D-056).                                                                                                                                                                                                                                       |
| `apps/web/src/api/useLoadedValue.js`           | React hook that loads one API value while the socket is up, again when `reloadKey` changes and on a timer. A reply from before a `reloadKey` change is ignored; two timer loads with the same key are not compared. Used by the status box, the timeline, the session list and the retention setting.                                                                                                   |
| `apps/web/src/api/frameChips.js`               | `objectChips`: one entry per object class with its count, as a plain function with no React.                                                                                                                                                                                                                                                                                                            |
| `apps/web/src/components/Timeline.jsx`         | The Timeline tab: the newest 50 stored frames, with loading, empty, error and "may be out of date" messages (D-057).                                                                                                                                                                                                                                                                                    |
| `apps/web/src/components/FrameRow.jsx`         | One stored frame: thumbnail, time, session, OCR text, object chips and, on semantic results, the similarity. Takes the API's `Frame` shape.                                                                                                                                                                                                                                                             |
| `apps/web/src/api/searchRequest.js`            | `buildSearchRequest`: turns the form into the path, schema and query of one API call, or a plain message when the form cannot be sent. Converts the local times to UTC. No React.                                                                                                                                                                                                                       |
| `apps/web/src/api/useSearch.js`                | React hook called from `App`: the form values, `run()`, `clear()` (used after a delete-all) and the last result. Ignores a reply that a newer search has replaced.                                                                                                                                                                                                                                      |
| `apps/web/src/components/SearchForm.jsx`       | The mode, words, session and time fields. Holds no state of its own. Sessions with no frames are left out of the list, and a chosen session that has gone keeps its own entry.                                                                                                                                                                                                                          |
| `apps/web/src/components/SearchPanel.jsx`      | The Search tab: the form, the loading, error and "nothing found" messages, and the result rows. Loads the session list for the filter.                                                                                                                                                                                                                                                                  |
| `apps/web/src/components/SettingsPanel.jsx`    | The Settings tab: places the three settings below and turns the socket state into "online".                                                                                                                                                                                                                                                                                                             |
| `apps/web/src/components/RetentionSetting.jsx` | The minutes field and Save. Loads `GET /api/retention`, keeps what is being typed apart from the loaded value, and shows the last run.                                                                                                                                                                                                                                                                  |
| `apps/web/src/components/EcoSetting.jsx`       | The eco checkbox. Shows `streamStatus.eco` from the socket, never a local guess.                                                                                                                                                                                                                                                                                                                        |
| `apps/web/src/components/DeleteAllSetting.jsx` | Delete all with a two-step confirm on the page. Reports the counts, and says when the stream is still saving frames.                                                                                                                                                                                                                                                                                    |
| `apps/web/src/components/AssistantPanel.jsx`   | The Assistant tab (P6-T13, P6-T14): the question box above, the history below.                                                                                                                                                                                                                                                                                                                          |
| `apps/web/src/components/AskBox.jsx`           | Typed question + EN/FR choice → `POST /api/ask`, the same call the phone makes. Shows the answer, why it is what it is (guard), the evidence thumbnails and the time taken. The answer area is `aria-live`.                                                                                                                                                                                             |
| `apps/web/src/components/QaHistory.jsx`        | The newest 20 questions from `GET /api/qa`. Reloads on `qa_answered`, after a feedback click, on reconnect and every 15 s (delete-all sends no event). Like the timeline, the list is always the API's reply.                                                                                                                                                                                           |
| `apps/web/src/components/AlertsPanel.jsx`      | P8-T03: the **Warnings** box under the status panel: the last 20 warnings from `GET /api/alerts/recent` (kind, time, English sentence, frame thumbnail via `EvidenceThumb`). Reloads on each `alert` socket message (`latestAlertAt` from `useLiveEvents`), on reconnect and every 30 s. The row that just arrived flashes yellow for 3 s (an outline instead when the system asks for reduced motion). |
| `apps/web/src/components/QaRow.jsx`            | One question: time, language, intent, provider, total time, the question, the answer, the guard reason, evidence thumbnails and 👍/👎 (`aria-pressed`; clicking the active one clears it).                                                                                                                                                                                                              |
| `apps/web/src/components/EvidenceThumb.jsx`    | One evidence thumbnail. A frame deleted by retention answers 404, and the `<img>` error swaps in a grey "Frame N expired" box of the same size, so the row still works.                                                                                                                                                                                                                                 |
| `apps/web/src/api/qaLabels.js`                 | Plain-words labels for the guard reasons, and `formatMs`. No React.                                                                                                                                                                                                                                                                                                                                     |
| `apps/api/src/routes/provider.js`              | `GET /api/provider`: which AI service `VLM_PROVIDER` in `.env` selects, its model name and `VLM_MAX_RPM` (the last two added in P9 so the evaluation can name and pace the model). The value is checked in `apps/api/src/config.js` with the schema in `packages/shared/src/provider.js`.                                                                                                               |
| `apps/web/src/styles.css`                      | Colour values for light and dark, the two-column grid, one column below 800 px.                                                                                                                                                                                                                                                                                                                         |

## Algorithms explained simply

**Reconnect wait.** When the socket closes, wait, try again, and double the wait each time up to a limit: 2, 4, 8, then 10 s. A successful connection resets it to 2 s. The API is back within seconds after a restart, and a page left open during a long outage only tries every 10 s. The sampler and the phone use the same numbers.

**Recent frames list.** Each `frame_stored` goes to the front of a list that is cut at 100 entries, so a page left open for hours cannot use more and more memory. React's function form of `setState` is used so that two messages arriving together both count.

**What happens to a bad message.** It is logged in the browser console and ignored. One wrong message must not take down the page.

**When the video runs.** The hook keeps one yes/no value, "wanted". `live` sets it to yes and `offline` sets it to no. Every other state changes nothing: `connecting` repeats on each sampler retry while nobody streams, and `unknown` only means the API socket is down, while the video does not use the API at all. So an API restart leaves the picture running.

**Noticing a lost video.** WebRTC can take about 30 s to report `failed` by itself. So a connection that is not `connected` 8 s after the answer, or that stays `disconnected` for 8 s, is closed and started again, with the same 2, 4, 8, 10 s wait as the socket. Reaching `connected` resets the wait.

**A stream that ends during the POST.** The cleanup runs while the request is still waiting, so it has nothing to close yet. When the request returns, the code sees that the player was stopped and closes the new connection at once. React's StrictMode, which mounts everything twice in development, goes through this path on every load.

**Measured frames per second.** `GET /api/stream` reports `fps`, but that is only the rate ffmpeg was asked for. Each `stream_status` message carries a running count of frames received and the time of the last one. The page keeps the arrivals of the last 10 s and divides: frames between the first and last arrival, over the seconds between them. A message that did not add a frame is skipped, because `stream_status` is also sent for other changes. The list empties when the stream is not `live`, or when the count goes backwards, which means the API restarted. 10 s still holds about 3 frames in eco mode.

**Frames stored.** The sum of `frame_count` over `GET /api/sessions`, which counts rows in the database. `counts.stored` would be wrong: it only counts stream frames and starts at zero on every API restart. The list reloads on each stored frame and every 10 s, because the retention job and deletes change the total without sending an event.

**Pipeline delay.** For each stored frame, `frame_stored.at` minus `captured_at`: the time from the API receiving the picture to the frame being analysed and saved, including any wait in the latest-frame slot. The panel shows the median of the last 20 frames of the current session. The median is used because one slow OCR run would pull an average up. Other sessions are left out because an upload can carry a `captured_at` from long ago. Both times come from the API's clock, so a wrong clock on the viewer's computer changes nothing.

**"—" instead of an old number.** While the socket is down, every measurement shows "—", the same rule as the stream state (D-054). Fps and delay also show "—" when the stream is not `live`. A failed reload clears the number and shows the error.

**Timeline reload.** The list on screen is always the API's reply to `GET /api/search/time?limit=50`. It is fetched again in three cases: the socket connects or reconnects, a `frame_stored` arrives, or 10 s pass. The first case recovers frames stored while the socket was down, because missed events are not replayed. The second makes new frames appear at once. The third removes frames that retention or a delete took away, since those send no event. The socket is already open when a reload starts, so a frame saved after that point triggers another reload and none can fall in a gap. Rows keep their `key`, so a reload does not fetch thumbnails that are already on the page.

**Rows while the socket is down.** No loads run, and the rows stay with a message that they may be out of date. A number such as fps becomes "—" because it claims to describe now. A row describes something that was seen earlier, so it stays useful, though it may since have been deleted.

**Object chips.** A frame's objects are grouped by class, in the order each class first appears, so three people make one chip, "person ×3". Only the class name is shown. Nothing identifies who a person is.

**Local time to UTC.** A date field holds the viewer's local time with no zone, for example `2026-11-08T14:05:00`. `new Date(value)` reads that as local time, and `toISOString()` writes the same moment in UTC, which is what the API stores and compares. The seconds can be set, because otherwise a "to" of 14:05 would mean 14:05:00 and drop the rest of that minute.

**Only the newest search counts.** Every search takes the next number from a counter that is kept outside React's state. When a reply arrives, its number is compared with the counter, and a reply that is no longer the latest is thrown away. Without this, a slow semantic search could replace the result of a quicker search started after it. Changing the mode also moves the counter, because a reply on its way belongs to the old mode.

**Filters.** Session and time range are sent the same way in every mode, and the SQL applies them in the database. Filtering in the browser would be wrong, because the 50 rows have already been picked by then.

**Similarity on a row.** A number from -1 to 1 saying how close the picture's CLIP vector is to the words' vector. It is shown with two decimals on semantic results only. Frames under the cutoff (0.24, D-032) are not returned, so "No frame looks close enough" can appear even though a nearest frame always exists.

**What the typed value is compared against.** The minutes field keeps `draft`, which stays `null` until someone edits it. The page shows `draft` if there is one and the loaded value if not. The value reloads every 10 s for the "last run" line, and this keeps a reload from replacing what someone is typing.

**Why a setting needs two kinds of memory.** The retention limit and eco mode start from `.env` and live in the API's memory until it restarts (D-042, D-059). Nothing is written to the database, so a restart always returns to what `.env` says, and the page says this next to each control.

**Telling the page that frames are gone.** Deletes send no socket event. `App` keeps a counter, `dataVersion`, that goes up after this page deletes something, and the status panel adds it to its reload key, so "Frames stored" changes at once. After a delete-all `App` also calls `search.clear()`: search rows are a snapshot (D-058) and would otherwise keep showing the OCR text of erased frames.

## Inputs, outputs, config

- **Reads:** `GET /api/sessions`, `GET /api/provider`, `GET /api/search/time`, `/text` and `/semantic`, `GET /api/retention`; thumbnails from each frame's `thumb_url`; `/ws` messages `stream_status` and `frame_stored` (schemas in `packages/shared/src/events.js`).
- **Changes:** `POST /api/retention/settings`, `POST /api/stream/settings` and `DELETE /api/data`.
- **Config:** `API_PROXY_TARGET`, the real address of the API. `docker-compose.yml` sets it to `http://api:3000`; on the Mac it defaults to `http://localhost:3000`. `MEDIAMTX_PROXY_TARGET`, the real address of MediaMTX's WebRTC port: `http://mediamtx:8889` in Docker, `http://localhost:8889` on the Mac.
- **Video:** `POST /live/whep` with an SDP offer and `DELETE` on the returned `Location`, no password (D-036). The packets use port 8189, which is published by the `mediamtx` container.

## How to run and check it

- With `make up`, open http://localhost:5190, or `http://<Mac LAN IP>:5190` from another device on the same Wi-Fi (not tested yet, see Known limits).
- The container holds a copy of the code. After an edit, run `docker compose build web && docker compose up -d --no-deps web`.
- For fast editing, run `npm run dev -w apps/web` on the Mac. Vite takes the next free port (5174) and reloads the page by itself.
- `node scripts/smoke/phase5.js` checks the proxy, then drives a real headless Brave or Chrome through `scripts/smoke/browser.js`: tabs, API client errors, the status panel's numbers, timeline rows for uploaded fixtures (arrival, content, order, deletion), the search tab (`scripts/smoke/phase5-search.js`: each mode, both filters, messages, a failed search, a slow older reply, tab changes), the settings tab (`scripts/smoke/phase5-settings.js`: retention, eco mode, delete all), the video playing a test stream and surviving tab changes and an API restart, a test stream turning the page live and offline, and an API restart that holds the page offline while a frame is stored. It restarts the API container twice and recreates it twice. The stream must be offline when it starts, and a run stopped halfway can leave a session whose fixtures then come back as `already_stored`: delete that session and run it again.
- `WEB_URL=http://localhost:5199 node scripts/smoke/phase5.js` points the check at another dashboard. Used against a Vite with a wrong `API_PROXY_TARGET` or `MEDIAMTX_PROXY_TARGET`, it must fail.
- **`node scripts/smoke/phase5.js` ends by pressing Delete all, so it erases every session and frame in the dev database.** The Settings checks are in `scripts/smoke/phase5-settings.js`.

## Decisions

Full text in `docs/DECISIONS.md`.

| ID    | In one line                                                                                                                       |
| ----- | --------------------------------------------------------------------------------------------------------------------------------- |
| D-036 | Publishing needs the password, reading the video does not, so the player sends no credentials.                                    |
| D-042 | The sampler's 2, 4, 8, 10 s wait, and settings that live in memory. The page uses the same wait and the same rule.                |
| D-043 | `/ws` messages are `{ type, at, data }`, a snapshot on connect then changes. Missed events are not replayed.                      |
| D-053 | Q&A history and the question box moved to the end of Phase 6, because they need `POST /api/ask`.                                  |
| D-054 | Video and status always on the page, tabs on the right, one address through Vite, every reply checked with the shared schemas.    |
| D-055 | WHEP signalling through Vite, non-trickle ICE, video follows `live` and `offline` only.                                           |
| D-056 | Fps is measured, frames stored comes from the database, delay is a median, "—" while the socket is down.                          |
| D-057 | The timeline is always the API's reply, reloaded on connect, on each stored frame and every 10 s.                                 |
| D-058 | Three search modes with the same filters, run only on submit, results are a snapshot. `from` and `to` added to text and semantic. |
| D-059 | `ECO_MODE` read strictly, retention changeable until the API restarts, delete all with a two-step confirm, also while streaming.  |

## Known limits

- The page is served by Vite's development server, which is enough for a local demo. A production build would need something else to forward `/api`, `/ws` and `/live/whep`.
- Anyone on the same Wi-Fi can open the dashboard: the API and `/ws` have no login (D-036, D-043).
- The Assistant history shows the newest 20 questions. A question asked from the phone appears through `qa_answered`; feedback is saved per question with no undo history.
- The timeline shows the newest 50 frames only. Older ones stay in the database until retention removes them.
- A frame that retention or a delete removed can stay in the list for up to 10 s, and a thumbnail that had not loaded yet shows as broken until the next reload.
- Switching tabs and coming back loads the timeline again and resets its scroll position.
- Measured fps reads high for the first seconds of a stream, because ffmpeg hands over extra frames as it joins (measured with the test stream: 4 frames in the first 1.6 s). The 10 s window clears this by itself.
- During a stall, fps keeps its last value until the next frame or until the state leaves `live`.
- Frames stored can be up to 10 s behind after the retention timer runs, or after a delete made somewhere other than this page.
- The retention limit and eco mode go back to the `.env` values when the API restarts (D-059). A limit shortened on the page therefore stops applying after a restart.
- After a delete-all, a second open dashboard keeps its search rows until its next search.
- A delete-all during a stream does not stop the recording: the next stored frame opens a new session (D-041), and the page says so.
- Pipeline delay ends when the frame is saved. It does not include the trip from the camera to the API, or from the API to the screen.
- The AI provider row shows what `.env` selects. It does not prove that the API key works, and nothing uses the provider until Phase 6.
- The video starts when the sampler reports `live`, which can be up to about 10 s after the phone starts (retry wait, D-042).
- The video needs `LAN_IP` in `.env` to be this Mac's current address. When it is out of date the signalling works and no video arrives, so the page keeps saying "Trying again" and names `LAN_IP`.
- Watching from another device on the Wi-Fi has not been tested.
- The session list in the search filter loads only while the socket is connected. If the Search tab is opened with the socket down, the list holds only "All sessions". A search can still be sent if the API answers.
- Search results are a snapshot (D-058). A frame deleted later stays in the list, and its thumbnail shows as broken if it had not loaded yet, until the next search. New frames appear only on the next search.
- A search returns at most 50 rows. Semantic search usually returns about 40 at most, because the HNSW index looks at about 40 candidates (D-032).
- Those 40 candidates can be picked before the session and time filters apply, so a narrow filter on a semantic search can return fewer matches than really exist.
- Text search needs every word, and accents matter (D-021, D-031): `sortie` finds SORTIE, but a misread word on the sign will not match.

## Likely instructor questions

See `docs/DEFENSE.md` → Dashboard.
