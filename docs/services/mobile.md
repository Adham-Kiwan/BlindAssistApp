# Mobile app (`apps/mobile`)

> Status: the app compiles and runs on the iPhone (P4-T06). It still shows one placeholder screen, which also proves the WebRTC library works on the phone. The WHIP client is P4-T04, the camera P4-T05. P4-T08 completes this document.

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

What happens today when the app starts:

```mermaid
sequenceDiagram
  participant iOS
  participant Index as index.js
  participant App as App.js
  participant RTC as react-native-webrtc
  iOS->>Index: load the JavaScript bundle
  Index->>App: registerRootComponent(App)
  App-->>iOS: draw the "BlindAssist" screen
  App->>RTC: enumerateDevices()
  RTC-->>App: list of devices
  App-->>iOS: show "WebRTC OK: N devices"
```

## File-by-file walkthrough

| File                            | Job                                | Key idea                                                                                                                                                                                        |
| ------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/mobile/index.js`          | Entry point named by `main`        | `registerRootComponent(App)` tells React Native which component is the app.                                                                                                                     |
| `apps/mobile/App.js`            | The one screen                     | A placeholder that proves the app starts and that WebRTC's native code answers: it lists the devices without opening the camera. P4-T05 replaces it.                                            |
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

None yet. The WHIP exchange and reconnect logic will be explained here (P4-T04, P4-T05).

## Inputs, outputs, config

None yet. The server address and publish password will come from an in-app settings screen, stored with `expo-secure-store` (D-045).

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

The expected screen is "BlindAssist" and "WebRTC OK: N devices" (5 on the iPhone 11). The command stays running as the JavaScript server (Metro).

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
