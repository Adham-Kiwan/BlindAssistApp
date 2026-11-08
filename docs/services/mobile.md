# Mobile app (`apps/mobile`)

> Status: the app runs on the iPhone (P4-T06) and has a WHIP client (P4-T04), driven by a temporary test screen. The real camera screen, reconnect and saved settings are P4-T05. P4-T08 completes this document.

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

What happens when Start is tapped on the test screen:

```mermaid
sequenceDiagram
  participant App as App.js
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
  Whip->>M: DELETE session
```

## File-by-file walkthrough

| File                            | Job                                | Key idea                                                                                                                                                                                        |
| ------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/mobile/index.js`          | Entry point named by `main`        | `registerRootComponent(App)` tells React Native which component is the app.                                                                                                                     |
| `apps/mobile/App.js`            | Temporary test screen              | Fields for the Mac address, user and password, plus Start and Stop. Opens the rear camera and calls the WHIP client. Nothing typed is saved (D-050). P4-T05 replaces it.                        |
| `apps/mobile/src/whip.js`       | WHIP client                        | `publishWhip()` does the offer → POST → answer exchange and returns `stop()`. It never opens the camera, so a reconnect can reuse the same track.                                               |
| `apps/mobile/app.json`          | Expo's description of the app      | Name, bundle ID, Apple Team ID, permission texts and the list of config plugins. `expo prebuild` turns this file into the Xcode project (see "Native setup").                                   |
| `apps/mobile/package.json`      | Dependencies and scripts           | Expo SDK 57 (D-047). It has no `"type": "module"`, unlike the repo root, because Expo's config tooling expects CommonJS there; the app source still uses `import`. Android/web scripts removed. |
| `apps/mobile/package-lock.json` | Exact installed versions           | The app has its own lockfile because it is not an npm workspace, so its React version cannot clash with the dashboard's.                                                                        |
| `apps/mobile/assets/`           | Template icons and splash images   | Placeholders from the template.                                                                                                                                                                 |
| `apps/mobile/.gitignore`        | Keeps generated files out of git   | `ios/`, `android/`, `.expo/` and `node_modules/` are generated, so they are never committed.                                                                                                    |
| `apps/mobile/LICENSE`           | Expo's MIT notice for the template | Kept because the starter files came from Expo's template.                                                                                                                                       |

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

Reconnect logic will be explained here in P4-T05.

## Inputs, outputs, config

| Item                   | Where it comes from                          | Notes                                                                                                |
| ---------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Mac address            | Typed on the test screen                     | The value of `LAN_IP`, from `scripts/lan-ip.sh`.                                                     |
| Publish user, password | Typed on the test screen                     | `PUBLISH_USER` and `PUBLISH_PASS` in `.env`. Not saved yet; P4-T05 uses `expo-secure-store` (D-045). |
| WHIP address (built)   | `http://<address>:8889/live/whip`            | Port and path are fixed (D-035).                                                                     |
| Output                 | H264 video to MediaMTX path `live`, no audio | The API's sampler reads it over RTSP.                                                                |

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

The expected screen is "BlindAssist" with the three fields and Start/Stop. The command stays running as the JavaScript server (Metro). When only JavaScript changed, `npx expo start --dev-client` is enough and no rebuild is needed.

To check that the phone's video reaches the server, with Docker running, run this from the repo root and tap Start, then Stop, when it asks:

```bash
node scripts/smoke/phase4-stream.js
```

It needs a person at the phone, so `make verify` does not run it. It checks that the sampler goes live, MediaMTX carries H264, frames keep arriving, and the stream goes offline after Stop. It also saves one frame and prints where.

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
