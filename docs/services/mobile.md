# Mobile app (`apps/mobile`)

> Status: scaffold only (P4-T02). The app opens one placeholder screen. Native dependencies arrive in P4-T03, the WHIP client in P4-T04, the camera in P4-T05. P4-T08 completes this document.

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
  iOS->>Index: load the JavaScript bundle
  Index->>App: registerRootComponent(App)
  App-->>iOS: draw the "BlindAssist" screen
```

## File-by-file walkthrough

| File                            | Job                                | Key idea                                                                                                                                                                                        |
| ------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/mobile/index.js`          | Entry point named by `main`        | `registerRootComponent(App)` tells React Native which component is the app.                                                                                                                     |
| `apps/mobile/App.js`            | The one screen                     | A placeholder that proves the app starts; P4-T05 replaces it.                                                                                                                                   |
| `apps/mobile/app.json`          | Expo's description of the app      | Still the template's values. P4-T03 sets the name, bundle ID, Team ID and permission strings.                                                                                                   |
| `apps/mobile/package.json`      | Dependencies and scripts           | Expo SDK 57 (D-047). It has no `"type": "module"`, unlike the repo root, because Expo's config tooling expects CommonJS there; the app source still uses `import`. Android/web scripts removed. |
| `apps/mobile/package-lock.json` | Exact installed versions           | The app has its own lockfile because it is not an npm workspace, so its React version cannot clash with the dashboard's.                                                                        |
| `apps/mobile/assets/`           | Template icons and splash images   | Placeholders from the template.                                                                                                                                                                 |
| `apps/mobile/.gitignore`        | Keeps generated files out of git   | `ios/`, `android/`, `.expo/` and `node_modules/` are generated, so they are never committed.                                                                                                    |
| `apps/mobile/LICENSE`           | Expo's MIT notice for the template | Kept because the starter files came from Expo's template.                                                                                                                                       |

The generator also wrote `AGENTS.md` and `.claude/settings.json`. They were deleted: the first recommends EAS cloud builds, Expo Router and a TypeScript check, which contradict D-002 and D-004, and the second turned on an editor plugin nobody asked for.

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

`npx expo export --platform ios --output-dir <a temp folder>` confirms the JavaScript bundles, with no phone needed. `make verify PHASE=4` runs `expo-doctor`, the file checks, and `eslint .` (which covers `apps/mobile`).

The app cannot be opened on the iPhone yet. That comes with the first device build (P4-T06).

## Likely instructor questions

See "Mobile" in `docs/DEFENSE.md`.
