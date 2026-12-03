# Mobile app (`apps/mobile`)

> Status: Phase 4 complete (streaming). Phase 7 voice experience built and tested by ear on the iPhone (D-065…D-069): a helper taps Start, then the blind user asks hands-free with the wake word "Assistant"; on-device speech-to-text, spoken EN/FR answers, cues, VoiceOver, spoken errors, alert listener.

## What it does (2–3 sentences)

The iPhone app is the blind user's device: it films with the rear camera and publishes the video to the server over WebRTC. A sighted helper taps one big **Start**; from then on the blind user just speaks — "Assistant, what is in front of me?" — the phone turns it into text itself, sends it to `POST /api/ask` and speaks the answer, with sounds and vibrations for every step and spoken warnings from the Mac, until the helper long-presses **Stop** (D-069). It is an Expo **dev build** written in JavaScript and built on the Mac with Xcode, so it is not part of Docker or the npm workspaces (D-004).

## Where it sits (diagram)

```mermaid
flowchart LR
  P[iPhone app<br/>apps/mobile] -- "WebRTC / WHIP" --> M[MediaMTX<br/>Docker on the Mac]
  M -- RTSP --> A[API sampler]
  A --> D[(PostgreSQL + frames)]
  M -- "WebRTC / WHEP" --> B[Browser<br/>the sighted view]
  P -- "POST /api/ask<br/>question text" --> Q[API assistant]
  Q -- "answer + evidence ids" --> P
  W[/ws on the API/] -- "alert (spoken)" --> P
```

## Mobile at a glance

Every fixed value in the app, and the file to open to change it.

| What                     | Value                                                                                                                                          | Where                             |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Camera                   | Rear, 640×480, 15 fps, no audio track                                                                                                          | `apps/mobile/src/camera.js`       |
| What the server receives | H264, 480×640 and upright with the phone in portrait, 15.2 fps (measured)                                                                      | Read on the server with `ffprobe` |
| WHIP address             | `http://<address>:8889/live/whip`                                                                                                              | `apps/mobile/src/publisher.js`    |
| Wait for ICE addresses   | At most 3 s                                                                                                                                    | `apps/mobile/src/whip.js`         |
| Limit on the WHIP POST   | 10 s                                                                                                                                           | `apps/mobile/src/whip.js`         |
| Limit on the `DELETE`    | 3 s                                                                                                                                            | `apps/mobile/src/whip.js`         |
| Connection counted lost  | Not `connected` for 8 s, or `failed`                                                                                                           | `apps/mobile/src/publisher.js`    |
| Waits between tries      | 2, 4, 8, then 10 s; back to 2 s after a success                                                                                                | `apps/mobile/src/publisher.js`    |
| Saved settings           | Address, user, password, as one JSON value in the iOS Keychain                                                                                 | `apps/mobile/src/settings.js`     |
| Keep-awake               | Only while streaming                                                                                                                           | `apps/mobile/src/useStreaming.js` |
| Assistant address        | `http://<address>:3000/api/ask`, limit 25 s                                                                                                    | `apps/mobile/src/askClient.js`    |
| Speech-to-text           | On the phone only, en-US / fr-FR, ends on a pause, at most 15 s                                                                                | `apps/mobile/src/listen.js`       |
| Wake word                | "Assistant" at the start of a sentence (EN and FR); a bare "Assistant" → "Yes?"                                                                | `apps/mobile/src/wakeWord.js`     |
| Session timings          | 0.5 s between listening rounds; 3 instant rounds → reset + 2 s pause; "Ready" after the server's first frame (≤ 25 s)                          | `apps/mobile/src/useAssistant.js` |
| Stop                     | The red **Stop** button under the answer (shown only during a session), or a 2 s long-press on the big button (a short tap only speaks a hint) | `apps/mobile/src/MainScreen.js`   |
| Voice                    | iPhone voice en-US / fr-FR, normal speed                                                                                                       | `apps/mobile/src/speak.js`        |
| Cues                     | listen, sent, error, alert (tone + haptic, under 0.4 s)                                                                                        | `apps/mobile/src/cues.js`         |
| Alerts                   | WebSocket `ws://<address>:3000/ws`, type `alert`, retry 2 → 10 s                                                                               | `apps/mobile/src/alerts.js`       |
| Language                 | EN/FR button; first value from the iPhone's language; in the Keychain                                                                          | `apps/mobile/src/settings.js`     |

## From tap to stored frame

The whole path of the video, with the phone's part in detail. The server's part is explained step by step in `docs/services/streaming.md` → "One picture's journey".

```mermaid
sequenceDiagram
  actor User
  participant App as iPhone app
  participant M as MediaMTX
  participant S as API sampler (ffmpeg)
  participant V as Vision service
  participant DB as PostgreSQL + files
  User->>App: tap Start
  App->>App: open rear camera, keep the phone awake
  App->>M: POST /live/whip (offer, Basic auth)
  M-->>App: 201 answer + Location
  App->>M: H264 video over WebRTC, port 8189
  S->>M: read the stream over RTSP
  M-->>S: H264 video
  S->>S: decode, keep about 1 JPEG per second
  S->>V: analyse the JPEG
  V-->>S: quality, duplicate?, text, objects, vector
  S->>DB: store a kept frame (file + row)
  User->>App: tap Stop
  App->>M: DELETE session
  M-->>S: stream ends
  S->>DB: mark the session ended
```

Measured on the iPhone: H264, 480×640, 15.2 fps. The delays in `docs/services/streaming.md` were measured with ffmpeg publishing from the Mac, so they do not include the phone's camera, encoder or Wi-Fi. The delay with the real phone is measured in Phase 9 (P9-T05).

## From question to spoken answer

What happens in a hands-free session (P7, D-067, D-069). The server's part (retrieval, AI call, guardrails) is in `docs/services/assistant.md`.

```mermaid
sequenceDiagram
  actor H as Helper
  actor U as Blind user
  participant S as MainScreen + useAssistant
  participant R as listen.js (iOS speech, on the phone)
  participant A as API
  participant V as speak.js (iPhone voice)
  H->>S: tap Start
  S->>A: camera streams, then GET /api/stream until a first frame is stored
  S->>V: "Ready. Say Assistant, then your question."
  loop until the helper long-presses Stop
    S->>R: listenOnce(lang) (iOS ends a round after a pause)
    alt sentence starts with "Assistant"
      U->>R: "Assistant, what is in front of me?"
      R-->>S: text
      S->>U: "sent" cue
      S->>A: POST /api/ask { question, lang }
      A-->>S: { answer, guard, evidence_frame_ids }
      S->>V: speak(answer), microphone off while it speaks
    else no wake word, or silence
      R-->>S: ignored, listen again after 0.5 s
    end
  end
  H->>S: long-press 2 s
  S->>V: "Stopped." (camera and listening off)
```

**The big button's states** (`useAssistant.js`):

```mermaid
stateDiagram-v2
  [*] --> off
  off --> thinking: Start (wait for the first frame)
  thinking --> speaking: "Ready…"
  speaking --> waiting: sentence finished
  waiting --> waiting: no wake word / silence
  waiting --> speaking: bare "Assistant" → "Yes?"
  waiting --> thinking: "Assistant, question"
  thinking --> speaking: answer, or spoken error
  waiting --> speaking: alert or hint (listening cancelled)
  speaking --> off: long-press Stop, or a problem the helper must fix
  note right of waiting: an alert during thinking/speaking waits its turn
```

## Main flow (sequence diagram)

What happens when Start is tapped. `publisher.js` repeats the connection part whenever the connection is lost (see "Algorithms").

```mermaid
sequenceDiagram
  participant App as MainScreen (useStreaming) + publisher.js
  participant Whip as src/whip.js
  participant RTC as react-native-webrtc
  participant M as MediaMTX
  App->>RTC: getUserMedia (rear camera, no audio)
  RTC-->>App: video track
  App->>Whip: publishWhip(url, user, password, track)
  Whip->>RTC: addTransceiver (sendonly), H264 first
  Whip->>RTC: createOffer + setLocalDescription
  RTC-->>Whip: ICE gathering complete (max 3 s)
  Whip->>M: POST /live/whip (SDP offer, Basic auth)
  M-->>Whip: 201 SDP answer + Location
  Whip->>RTC: setRemoteDescription(answer)
  RTC->>M: video packets on port 8189
  App->>Whip: stop()
  Whip->>M: DELETE session (max 3 s)
```

What happens when the connection is lost, and when the app leaves the screen:

```mermaid
stateDiagram-v2
  [*] --> Stopped
  Stopped --> Connecting: Start
  Connecting --> Live: connected
  Live --> Connecting: disconnected (8 s to heal)
  Connecting --> Reconnecting: failed, or 8 s not connected, or offer failed
  Live --> Reconnecting: failed
  Reconnecting --> Connecting: wait 2, 4, 8, 10 s
  Connecting --> Stopped: wrong password or no camera (shows why)
  Live --> Paused: app in background
  Reconnecting --> Paused: app in background
  Connecting --> Paused: app in background
  Paused --> Connecting: app active again
  Live --> Stopped: Stop
  Reconnecting --> Stopped: Stop
  Connecting --> Stopped: Stop
```

## File-by-file walkthrough

| File                                | Job                                 | Key idea                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/mobile/index.js`              | Entry point named by `main`         | `registerRootComponent(App)` tells React Native which component is the app.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `apps/mobile/App.js`                | Chooses the screen                  | Reads the saved settings, then shows Settings (nothing saved, or editing) or the stream screen. Plain state, no navigation library (D-051).                                                                                                                                                                                                                                                                                                                                                                  |
| `apps/mobile/src/MainScreen.js`     | Main screen                         | One huge button for the helper: tap = Start (camera + listening); during a session a tap = spoken hint and a 2 s long-press = Stop. A red **Stop** button appears under the answer during a session (D-071). Camera status above; last answer and Language / Settings (both off during a session) below. VoiceOver labels and hints in the chosen language; large text capped only on the giant word.                                                                                                        |
| `apps/mobile/src/labels.js`         | Screen words in EN and FR           | One table per language, and `cameraStateOf()`, which turns the publisher's free text ("reconnecting (try 2…)") into a state name. The Settings screen stays English: a sighted helper fills it once.                                                                                                                                                                                                                                                                                                         |
| `apps/mobile/src/AnswerCard.js`     | Last answer on screen               | For sighted testers: the question, the answer, the guard reason in plain words, and the first evidence frame from `GET /api/frames/:id/thumb`. A picture that fails to load (deleted by retention) shows "Picture no longer stored". The picture is hidden from VoiceOver.                                                                                                                                                                                                                                   |
| `apps/mobile/src/spokenMessages.js` | Everything the app says itself      | One EN/FR table: session notices (Ready, the hint, "Yes?", Stopped) and errors (no connection, timeout, busy, microphone refused, dictation missing…). Guard answers ("I'm not sure", daily limit) come from the server. No RN import, so the smoke check reads it in Node.                                                                                                                                                                                                                                  |
| `apps/mobile/src/wakeWord.js`       | Is this sentence for us?            | `matchWakeWord()`: the sentence must start with "Assistant" (one lead-in like "hey" or « dis » allowed, "assistante" accepted); returns the question after it, an empty question for a bare "Assistant", or null. No RN import.                                                                                                                                                                                                                                                                              |
| `apps/mobile/src/alerts.js`         | Hears warnings from the Mac         | A WebSocket to `/ws` (retry 2 → 10 s). Ignores every type but `alert`, checks it with a local copy of the schema, and hands it to `useAssistant`, which speaks it after the alert cue. An alert that arrives while the user is asking waits until the phone is idle (only the newest one). No RN import.                                                                                                                                                                                                     |
| `apps/mobile/src/useStreaming.js`   | Camera stream as a hook             | Starts/stops the publisher, keeps the phone awake only while streaming, and tells the publisher when the app leaves or returns to the screen. Moved out of the old StreamScreen in P7-T01.                                                                                                                                                                                                                                                                                                                   |
| `apps/mobile/src/useAssistant.js`   | The hands-free session              | `start()` / `stop()` / `hint()` and the loop: listen → wake word? → ask → speak → listen, until Stop. Never listens while speaking. Alerts and the hint are queued and said between questions. For the evaluation (P9-T05) it notes when the recognizer gave the final text, when the reply came and when the voice started, and posts the two times to `POST /api/qa/:id/timing` (failures ignored). Survives native errors (catch, wait, retry) and resets the recognizer when rounds keep ending at once. |
| `apps/mobile/src/askClient.js`      | Calls `POST /api/ask`               | Plain `fetch`, no React Native import (so the smoke check runs it in Node). 25 s timeout. Every failure becomes an `AskError` with a `kind` (offline, timeout, busy, server…). A local copy of the reply schema (D-066). `postTiming()` sends the phone's times for one answer (P9-T05).                                                                                                                                                                                                                     |
| `apps/mobile/src/listen.js`         | Speech-to-text on the phone         | `listenOnce(lang)` = one question with `expo-speech-recognition`, on the phone only. Asks for the microphone only, never for iOS speech permission, so the voice cannot go to Apple's servers (D-067). Library error codes → our own short list.                                                                                                                                                                                                                                                             |
| `apps/mobile/src/speak.js`          | Speaks aloud                        | `expo-speech` with the iPhone's en-US/fr-FR voice, in its own iOS audio session. Each new sentence stops the one before. An optional `onStart` callback says when the voice really starts (P9-T05 timing). `speak()` never rejects and never hangs: it also polls "still talking?" and has a time limit based on the text's length, because iOS sometimes never reports the end (by-ear test).                                                                                                               |
| `apps/mobile/src/cues.js`           | Sounds + vibrations                 | Four cues, each a short tone and a haptic: listen (two rising notes, light tap), sent (one note, medium tap), error (low note, error buzz), alert (three beeps, warning buzz). `cue()` resolves when the sound ends, so the microphone opens after the beep. Plays even with the silent switch on.                                                                                                                                                                                                           |
| `apps/mobile/assets/sounds/`        | The cue sounds                      | Four tiny WAVs (mono, 22 kHz, under 0.4 s) made from sine tones by `scripts/make-sounds.sh`, so there is no third-party audio to license.                                                                                                                                                                                                                                                                                                                                                                    |
| `apps/mobile/src/SettingsScreen.js` | Settings screen                     | Three fields, shows the first validation error, Save.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `apps/mobile/src/settings.js`       | Saves the settings                  | One JSON value in the iOS Keychain, checked with Zod on save and on load. Damaged data counts as "not set up". The question language (P7-T03) has its own key: the first value follows the iPhone's language (French phone → French, anything else → English), then the EN/FR button's choice is saved.                                                                                                                                                                                                      |
| `apps/mobile/src/publisher.js`      | Keeps the video flowing             | The reconnect loop, the pause in the background, and the handling of a Stop that arrives mid-try. No React in it.                                                                                                                                                                                                                                                                                                                                                                                            |
| `apps/mobile/src/camera.js`         | Opens the camera                    | Rear, 640×480, 15 fps, no audio. A failure is marked as not worth retrying.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `apps/mobile/src/whip.js`           | WHIP client                         | `publishWhip()` does the offer → POST → answer exchange and returns `stop()`, whose `DELETE` gives up after 3 s. It never opens the camera, so a reconnect can reuse the same track. A 401 is marked as not worth retrying.                                                                                                                                                                                                                                                                                  |
| `apps/mobile/app.json`              | Expo's description of the app       | Name, bundle ID, permission texts and the list of config plugins. `expo prebuild` turns this file into the Xcode project (see "Native setup").                                                                                                                                                                                                                                                                                                                                                               |
| `apps/mobile/app.config.js`         | Adds the private part to `app.json` | Reads `APPLE_TEAM_ID` from `apps/mobile/.env` (not in git, D-095). Expo runs it after `app.json`.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `apps/mobile/package.json`          | Dependencies and scripts            | Expo SDK 57 (D-047). It has no `"type": "module"`, unlike the repo root, because Expo's config tooling expects CommonJS there; the app source still uses `import`. Android/web scripts removed. `zod` is listed directly because an app outside the workspaces cannot import `packages/shared` (D-051).                                                                                                                                                                                                      |
| `apps/mobile/package-lock.json`     | Exact installed versions            | The app has its own lockfile because it is not an npm workspace, so its React version cannot clash with the dashboard's.                                                                                                                                                                                                                                                                                                                                                                                     |
| `apps/mobile/assets/`               | Template icons and splash images    | Placeholders from the template.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/mobile/.gitignore`            | Keeps generated files out of git    | `ios/`, `android/`, `.expo/` and `node_modules/` are generated, so they are never committed.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/mobile/LICENSE`               | Expo's MIT notice for the template  | Kept because the starter files came from Expo's template.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

The generator also wrote `AGENTS.md` and `.claude/settings.json`. They were deleted: the first recommends EAS cloud builds, Expo Router and a TypeScript check, which contradict D-002 and D-004, and the second turned on an editor plugin nobody asked for.

## Native setup

Some libraries contain Swift, Objective-C or compiled code, so they must be built into the app by Xcode. Plain JavaScript changes do not need a rebuild; changes to this section do.

| Library                               | Why the app needs it                                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `react-native-webrtc` 124.0.8         | Camera capture and WebRTC. Pinned exactly (D-048). It brings in the `JitsiWebRTC` pod, which is the compiled WebRTC engine. |
| `@config-plugins/react-native-webrtc` | Writes that library's iOS settings during prebuild: camera and microphone texts, bitcode off.                               |
| `expo-dev-client`                     | Turns our build into a development app that loads JavaScript from the Mac (D-004).                                          |
| `expo-keep-awake`                     | Stops the screen locking during a walk (P4-T05).                                                                            |
| `expo-secure-store`                   | Saves the server address and publish password in the iOS Keychain (D-045).                                                  |

`app.json` is the source of truth. `npx expo prebuild -p ios` reads it, runs the config plugins, generates `apps/mobile/ios/` and installs the pods. That folder is generated, so it is never committed and never edited by hand. To change a native setting, edit `app.json` and run prebuild again. Prebuild writes the project files and downloads pods but compiles nothing, so only the device build (P4-T06) proves the code builds.

Settings in the generated `Info.plist`:

| Key                                                        | Meaning                                                                                                                              |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `NSCameraUsageDescription`                                 | Text iOS shows when the app asks for the camera.                                                                                     |
| `NSMicrophoneUsageDescription`                             | Text for the microphone, used by voice questions in Phase 7. The video stream has no audio track.                                    |
| `NSLocalNetworkUsageDescription`                           | Text iOS shows when the app first reaches a device on the Wi-Fi network, here the Mac.                                               |
| `NSAppTransportSecurity` → `NSAllowsArbitraryLoads: false` | Plain HTTP to the internet stays blocked. Expo's default allows it, so this is set on purpose (D-048).                               |
| `NSAppTransportSecurity` → `NSAllowsLocalNetworking: true` | Plain HTTP is allowed to local addresses only, which is how the phone reaches MediaMTX and the JavaScript server on the Mac (D-045). |

`NSFaceIDUsageDescription` is absent on purpose: the app never asks for biometrics (`faceIDPermission: false`).

`expo-doctor` skips one thing on purpose: its React Native Directory check ignores `react-native-webrtc`, which the directory labels "untested on the New Architecture". The setting is `expo.doctor.reactNativeDirectoryCheck.exclude` in `package.json` (D-049). A React Native upgrade must re-check this library, because it depends on React Native's compatibility layer.

## Algorithms explained simply

**WHIP.** WebRTC needs both sides to swap a description of the call (SDP: codecs, network addresses) before any video moves, but it does not say how. WHIP is the simplest answer: one HTTP POST carries our description and the reply carries MediaMTX's. After that, video travels directly on port 8189 and HTTP is only used again to end the session with `DELETE`.

**Non-trickle ICE.** ICE is how each side lists the network addresses it can be reached on. Finding them takes a moment. We wait until the list is complete, at most 3 s, so a single POST contains everything and no follow-up messages are needed. On a home network the list is short, so this wait is small.

**Why the session address is built by hand.** MediaMTX can answer with a relative `Location` such as `/live/whip/<id>`. React Native's `URL` class glues that onto the base and produces `/live/whip/live/whip/<id>`, so `whip.js` joins the `scheme://host:port` part to it itself (D-050).

**Reconnect (D-051).** The rule is: if the connection reports `failed`, or is not `connected` for 8 s, close it and start again. The waits between tries are 2, 4, 8, then 10 s, the same as the server's sampler, and they go back to 2 s after a success. One timer covers a dropped connection and one that never came up. A wrong password or a camera that cannot open stops the stream instead, because trying again cannot fix them. The camera stays open across reconnects, so only the network part is redone.

**Every try has a number.** A tap on Stop can arrive while a try is waiting for the server. Each try gets a new number, and Stop, pause or a lost connection moves the number on. When a slow step finishes, it compares its number with the current one. If they differ, it closes what it just opened. Events from an old connection are ignored the same way.

**Pause in the background (D-052).** When the app came back after 15 s on the Home Screen, the old connection recovered and sent packets for 33 s, but no frame could be decoded. It still reported `connected`, so the rule above could not see it. Now the app closes the connection and turns the camera off when iOS puts it in the background, and starts fresh when it is active again. The short `inactive` state, such as Control Center or a notification sliding over the app, changes nothing, because the camera keeps working during it.

**On the phone only, without patching the library (D-067).** iOS can recognise speech on the phone or on Apple's servers. Our library only forces "on the phone" when the phone already has that language, and otherwise quietly uses the servers. Using the servers needs the iOS "Speech Recognition" permission, and the app never asks for it: it asks for the microphone only. So when a language is missing, iOS cannot send the voice away; it reports an error and the app tells the helper to add that keyboard (D-069 removed the recording fallback).

**The wake word (D-069).** In a session the phone hears everything, so a sentence is a question only if it starts with "Assistant". `wakeWord.js` simplifies each word (lower case, no accents, no punctuation), skips one lead-in ("hey", "ok", « dis »), and checks for "assistant" or "assistante". The rest of the sentence is the question. A bare "Assistant" gets a spoken "Yes?" and the next sentence is the question: speaking first makes the user wait while the microphone restarts (without it, "Is there a book?" arrived as "A book").

**The session loop.** One round = listen until iOS ends it after a pause → decide → maybe ask and speak → next round. Three details came from the by-ear test: (1) wait 0.5 s between rounds, because starting again at once made iOS fail every round instantly; (2) if three rounds in a row still end within 0.8 s, cancel the recognizer and pause 2 s; (3) every round is inside try/catch, so a surprise error in a native module makes the phone wait and retry instead of silently stopping. A session number (like the publisher's try numbers) lets Stop end a round that is still inside an await.

**"Ready" waits for the server.** The phone's camera reports "live" as soon as WebRTC connects, but the server's sampler can take up to 10 s more to notice the stream (D-042). So Start asks `GET /api/stream` every 0.5 s until a frame from this session is stored, then says "Ready" (at most 25 s).

**Audio setup.** The audio mode is set once ("record and play, loudspeaker, works with the silent switch on") and never switched: switching it around each question made iOS refuse with "insufficient priority" (OSStatus 561017449). Speech uses its own iOS audio session (`useApplicationAudioSession: false`): sharing the microphone's session, iOS often never reported the end of an answer. As a second safety net `speak()` also polls "still talking?" twice a second and gives up after a time based on the answer's length.

**Alerts never talk over the user.** While the phone only listens for the wake word, an alert cancels the listening and is said at once (three beeps, warning vibration, then the sentence). While a question is being answered it waits its turn; only the newest waiting one is kept.

## Inputs, outputs, config

| Item                   | Where it comes from                                 | Notes                                                |
| ---------------------- | --------------------------------------------------- | ---------------------------------------------------- |
| Mac address            | Typed on the settings screen, saved in the Keychain | The value of `LAN_IP`, from `scripts/lan-ip.sh`.     |
| Publish user, password | Typed on the settings screen, saved in the Keychain | `PUBLISH_USER` and `PUBLISH_PASS` in `.env` (D-045). |
| WHIP address (built)   | `http://<address>:8889/live/whip`                   | Port and path are fixed (D-035).                     |
| Output                 | H264 video to MediaMTX path `live`, no audio        | The API's sampler reads it over RTSP.                |
| Question language      | EN/FR button on the main screen, in the Keychain    | Sent as `lang`; also sets the recognizer and voice.  |
| Question (out)         | `POST /api/ask` JSON `{question, lang}`             | Text only: no audio leaves the phone (D-069).        |
| Answer (in)            | `{answer, guard, evidence_frame_ids, …}`            | Checked with a local copy of the schema (D-066).     |
| Evidence picture (in)  | `GET /api/frames/:id/thumb`                         | Hidden from VoiceOver.                               |
| Alerts (in)            | `/ws` messages of type `alert`                      | Test one: `POST /api/alerts/test`.                   |

## How to run and check it

Every mobile command needs Node 22; the shell may default to 23.

```bash
nvm use                      # from the repo root
cd apps/mobile
npm ci                       # after a fresh clone
npx expo-doctor              # expected: 21/21 checks passed
```

`npx expo export --platform ios --output-dir <a temp folder>` confirms the JavaScript bundles, with no phone needed. `npx expo prebuild -p ios` generates the Xcode project; add `--clean` to rebuild it from nothing.

From the repo root, `node scripts/smoke/phase4.js` checks the native settings: first what Expo predicts for `Info.plist`, then the real generated files if `ios/` exists. `make verify PHASE=4` runs that script, `expo-doctor`, the file checks, and `eslint .` (which covers `apps/mobile`).

To build, install and open the app on the iPhone (plugged into the Mac, unlocked, same Wi-Fi):

```bash
npx expo run:ios --device <UDID>   # the iPhone's UDID; skips the device picker
```

The first launch shows Settings; after saving, the expected screen is the camera status line, the huge Start button, and Language / Settings below it. The command stays running as the JavaScript server (Metro). When only JavaScript changed, `npx expo start --dev-client` is enough and no rebuild is needed.

To check that the phone's video reaches the server, with Docker running, run this from the repo root and tap Start, then Stop, when it asks:

```bash
node scripts/smoke/phase4-stream.js
```

It needs a person at the phone, so `make verify` does not run it. It checks that the sampler goes live, MediaMTX carries H264, frames keep arriving, and the stream goes offline after Stop. It also saves one frame and prints where.

To check the camera format, keep-awake and every way the stream can drop, run the guided check (about 8 minutes, press Enter between steps). It restarts and stops the `mediamtx` container and always starts it again:

```bash
node scripts/smoke/phase4-reconnect.js
```

Its limits: h264, 640×480 in either orientation, no audio, 12–16 fps, live for 60 s untouched, back within 40 s of a server restart, 60 s of Wi-Fi returning and 30 s of returning from the background or a locked phone, and no reconnect after Stop. Afterwards the dev database holds several hundred phone frames, and these make the Phase 2 semantic check fail once in `make verify`; that run wipes the database and the next run passes.

### Voice (Phase 7)

From the repo root, with Docker running and the API on `mock`:

```bash
node scripts/smoke/phase7.js            # all sections; or: config client alerts strings
curl -X POST http://localhost:3000/api/alerts/test   # the phone says the test alert
```

`phase7.js` checks the voice packages and permission texts, the "no recording, no speech permission" rules in the code, runs `askClient.js` and `alerts.js` from Node against the real API (the same files the phone runs), compares the EN and FR texts (both present, no "safe"), and sorts a table of sentences with the wake word. `make verify PHASE=7` runs it after the Phase 6 checks. What only a person can check (hearing, the session loop, VoiceOver) is the by-ear list in `docs/MOBILE_SETUP.md` → "Voice".

## Signing on a free Apple account

Three things must exist before iOS will run our app. All three came up during the first build (P4-T06).

| Needed                   | What it is                                                     | How we got it                                                                                                                                                                    |
| ------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A valid signing identity | Our certificate, its private key, and Apple's chain above them | The certificate was issued by Apple's WWDR **G3** intermediate, which was missing from the keychain, so we imported `AppleWWDRCAG3.cer`. `scripts/ios-check.sh` now checks this. |
| A provisioning profile   | Apple's permission for this app ID on this iPhone              | Created by one `xcodebuild` run with `-allowProvisioningUpdates` (below). It lasts **7 days** on a free account.                                                                 |
| Trust on the phone       | The user's approval of the developer                           | Settings → General → VPN & Device Management → Trust. Until then iOS refuses to launch the app ("profile has not been explicitly trusted").                                      |

Expo only passes `-allowProvisioningUpdates` when it has to set up signing itself. Our project already names a team, so Expo skips that, and the build stops with "No profiles for 'com.adhamkiwan.blindassist' were found". That message appears on the first build and after the profile expires. The exact steps for both are in `docs/MOBILE_SETUP.md`.

## Decisions

Full text in `docs/DECISIONS.md`.

| ID    | In one line                                                                                                                                                            |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-004 | Expo dev build compiled locally with Xcode, outside Docker and the npm workspaces. Expo Go cannot run WebRTC.                                                          |
| D-045 | Bundle ID, settings typed on the phone and kept in the Keychain, Node 22, plain HTTP to local addresses only, first device build before any WHIP code.                 |
| D-046 | Linting from the root config and a pinned `expo-doctor` still hold. Its SDK choice was superseded by D-047.                                                            |
| D-047 | Expo SDK 57, because `expo-doctor` fails SDK 56 on a Hermes memory regression.                                                                                         |
| D-048 | `react-native-webrtc` pinned to 124.0.8, keep-awake and secure store installed early, arbitrary HTTP loads turned off on purpose.                                      |
| D-049 | `expo-doctor`'s directory check excludes `react-native-webrtc` only.                                                                                                   |
| D-050 | WHIP client follows the browser page, with the session address built by hand and a 10 s limit on the POST.                                                             |
| D-051 | Reconnect rule and waits, no retry on a wrong password or camera failure, same camera across reconnects, keep-awake only while streaming, no preview, Zod settings.    |
| D-052 | Pause in the background: close the connection, turn the camera off, start fresh on return.                                                                             |
| D-065 | Phase 7 built first, tested once at the end.                                                                                                                           |
| D-066 | One screen; on-device speech-to-text; language follows the phone first. Its tap-to-talk and recording fallback are superseded by D-069.                                |
| D-067 | "On the phone only" is enforced by never asking iOS for the speech-recognition permission (microphone only).                                                           |
| D-069 | Hands-free sessions: the helper's Start / long-press Stop, wake word "Assistant", never listening while speaking, no recording fallback. Replaces D-066's tap to talk. |

## Known limits

- **No video in the background.** iOS does not allow camera capture there, so a locked phone or the Home Screen pauses the stream (D-052).
- **The free Apple profile lasts 7 days and covers one iPhone.** It must be renewed before a demo (`docs/MOBILE_SETUP.md` → section 7). The renewal was rehearsed by moving the profile aside; a profile that has really expired has not been seen yet.
- **The publish password crosses the Wi-Fi in plain HTTP.** Anyone able to read that network's traffic could capture it. This is accepted for a demo on our own network (D-045).
- **One stream path, so one phone at a time** (`live`, D-035).
- **iOS only.** The `android` block in `app.json` is left over from the template, and no Android build exists.
- **First-time settings need a sighted helper,** and the Settings screen is in English only. After that, the helper only taps Start and long-presses Stop; the blind user only speaks.
- **Speech-to-text needs the dictation language on the phone** (keyboard added in iPhone Settings). Without it the app says so and the session stops (D-069).
- **iOS ends a sentence at a pause.** A question with a long pause in the middle arrives cut ("Assistant can I walk through"); say it in one breath.
- **Words in the gap between rounds are lost** (about half a second after each answer or ignored sentence). Waiting for the beep after "Yes?" avoids it.
- **No interrupting a long answer** (user decision, D-069); answers are one or two sentences.
- **The camera status line and the publisher's details are not translated** beyond the state names in `labels.js`.
- **Alerts are only a test until Phase 8,** and an alert sent while the phone's socket is reconnecting is lost (no replay, like the dashboard, D-043).
- **Icons and splash image are the template's placeholders.**
- **Retries continue until Stop.** A phone left streaming with no server keeps trying every 10 s.
- **Saved settings survive deleting the app,** because iOS keeps Keychain entries after an app is removed. Change them on the Settings screen.
- **A future React Native upgrade must re-check `react-native-webrtc`,** which relies on React Native's compatibility layer (D-049).
- **Battery and heat over a long walk are not measured yet** (P9-T08).

## Likely instructor questions

See "Mobile" in `docs/DEFENSE.md`.
