# Mobile app (`apps/mobile`)

> Status: the app streams from the iPhone, reconnects by itself and saves its settings (P4-T05). P4-T08 completes this document.

## What it does (2–3 sentences)

The iPhone app is the blind user's device: it will film with the rear camera and publish the video to the server over WebRTC, and in Phase 7 it adds the voice questions and spoken answers. It is an Expo **dev build** written in plain JavaScript, compiled locally by Xcode. It runs on the phone, so it lives outside Docker and outside the root npm workspaces (D-004).

## Where it sits (diagram)

```mermaid
flowchart LR
  P[iPhone app<br/>apps/mobile] -- "WebRTC / WHIP (P4-T04)" --> M[MediaMTX<br/>Docker on the Mac]
  M -- RTSP --> A[API sampler]
  A --> D[(PostgreSQL + frames)]
```

## Main flow (sequence diagram)

What happens when Start is tapped. `publisher.js` repeats the connection part whenever the connection is lost (see "Algorithms").

```mermaid
sequenceDiagram
  participant App as StreamScreen + publisher.js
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

| File                                | Job                                | Key idea                                                                                                                                                                                                                    |
| ----------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/mobile/index.js`              | Entry point named by `main`        | `registerRootComponent(App)` tells React Native which component is the app.                                                                                                                                                 |
| `apps/mobile/App.js`                | Chooses the screen                 | Reads the saved settings, then shows Settings (nothing saved, or editing) or the stream screen. Plain state, no navigation library (D-051).                                                                                 |
| `apps/mobile/src/StreamScreen.js`   | Main screen                        | Very large status text and Start/Stop. Keeps the phone awake only while streaming, and tells the publisher when the app leaves or returns to the screen. No preview on purpose (D-051).                                     |
| `apps/mobile/src/SettingsScreen.js` | Settings screen                    | Three fields, shows the first validation error, Save.                                                                                                                                                                       |
| `apps/mobile/src/settings.js`       | Saves the settings                 | One JSON value in the iOS Keychain, checked with Zod on save and on load. Damaged data counts as "not set up".                                                                                                              |
| `apps/mobile/src/publisher.js`      | Keeps the video flowing            | The reconnect loop, the pause in the background, and the handling of a Stop that arrives mid-try. No React in it.                                                                                                           |
| `apps/mobile/src/camera.js`         | Opens the camera                   | Rear, 640×480, 15 fps, no audio. A failure is marked as not worth retrying.                                                                                                                                                 |
| `apps/mobile/src/whip.js`           | WHIP client                        | `publishWhip()` does the offer → POST → answer exchange and returns `stop()`, whose `DELETE` gives up after 3 s. It never opens the camera, so a reconnect can reuse the same track. A 401 is marked as not worth retrying. |
| `apps/mobile/app.json`              | Expo's description of the app      | Name, bundle ID, Apple Team ID, permission texts and the list of config plugins. `expo prebuild` turns this file into the Xcode project (see "Native setup").                                                               |
| `apps/mobile/package.json`          | Dependencies and scripts           | Expo SDK 57 (D-047). It has no `"type": "module"`, unlike the repo root, because Expo's config tooling expects CommonJS there; the app source still uses `import`. Android/web scripts removed.                             |
| `apps/mobile/package-lock.json`     | Exact installed versions           | The app has its own lockfile because it is not an npm workspace, so its React version cannot clash with the dashboard's.                                                                                                    |
| `apps/mobile/assets/`               | Template icons and splash images   | Placeholders from the template.                                                                                                                                                                                             |
| `apps/mobile/.gitignore`            | Keeps generated files out of git   | `ios/`, `android/`, `.expo/` and `node_modules/` are generated, so they are never committed.                                                                                                                                |
| `apps/mobile/LICENSE`               | Expo's MIT notice for the template | Kept because the starter files came from Expo's template.                                                                                                                                                                   |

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

**Pause in the background (D-052).** When the app came back after 15 s on the Home Screen, the old connection recovered and sent packets for 33 s, but no frame could be decoded. It still reported `connected`, so the rule above could not see it. Now the app closes the connection and turns the camera off when iOS puts it in the background, and starts fresh when it is active again.

## Inputs, outputs, config

| Item                   | Where it comes from                                 | Notes                                                |
| ---------------------- | --------------------------------------------------- | ---------------------------------------------------- |
| Mac address            | Typed on the settings screen, saved in the Keychain | The value of `LAN_IP`, from `scripts/lan-ip.sh`.     |
| Publish user, password | Typed on the settings screen, saved in the Keychain | `PUBLISH_USER` and `PUBLISH_PASS` in `.env` (D-045). |
| WHIP address (built)   | `http://<address>:8889/live/whip`                   | Port and path are fixed (D-035).                     |
| Output                 | H264 video to MediaMTX path `live`, no audio        | The API's sampler reads it over RTSP.                |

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
npx expo run:ios --device 00008030-0005348102DB402E   # the iPhone's UDID; skips the device picker
```

The first launch shows Settings; after saving, the expected screen is "BlindAssist" with the status and one big Start button. The command stays running as the JavaScript server (Metro). When only JavaScript changed, `npx expo start --dev-client` is enough and no rebuild is needed.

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

## Signing on a free Apple account

Three things must exist before iOS will run our app. All three came up during the first build (P4-T06).

| Needed                   | What it is                                                     | How we got it                                                                                                                                                                    |
| ------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A valid signing identity | Our certificate, its private key, and Apple's chain above them | The certificate was issued by Apple's WWDR **G3** intermediate, which was missing from the keychain, so we imported `AppleWWDRCAG3.cer`. `scripts/ios-check.sh` now checks this. |
| A provisioning profile   | Apple's permission for this app ID on this iPhone              | Created by one `xcodebuild` run with `-allowProvisioningUpdates` (below). It lasts **7 days** on a free account.                                                                 |
| Trust on the phone       | The user's approval of the developer                           | Settings → General → VPN & Device Management → Trust. Until then iOS refuses to launch the app ("profile has not been explicitly trusted").                                      |

Expo only passes `-allowProvisioningUpdates` when it has to set up signing itself. Our project already names a team, so Expo skips that, and the build stops with "No profiles for 'com.adhamkiwan.blindassist' were found". When that message appears (first build, or after the profile expires), run this once from `apps/mobile/ios`, then use the normal Expo command:

```bash
xcodebuild -workspace BlindAssist.xcworkspace -scheme BlindAssist -configuration Debug \
  -destination id=00008030-0005348102DB402E -allowProvisioningUpdates -allowProvisioningDeviceRegistration build
```

## Likely instructor questions

See "Mobile" in `docs/DEFENSE.md`.
