# iPhone setup: from nothing to a streaming app

This guide takes a Mac and an iPhone that have never built BlindAssist to a phone streaming video to the server. Do the sections in order the first time. After that you only need [Every day](#6-every-day) and, once a week, [Every 7 days](#7-every-7-days-and-before-the-demo).

For why the app is built this way, see `docs/services/mobile.md`.

## 1. What you need

- A Mac with **Xcode** installed from the App Store, Homebrew and nvm.
- **Docker Desktop**, running.
- An iPhone (tested on an iPhone 11 with iOS 26.5).
- A **data cable plugged directly into the Mac**. Through a monitor or hub, the iPhone was not seen.
- A free Apple ID. A paid developer account is not needed.
- The Mac and the iPhone on the **same Wi-Fi network**.

Clone the repository, then run every command below from its root folder unless the step says otherwise.

```bash
git clone <repository address> BlindAssistApp
cd BlindAssistApp
```

## 2. One-time setup

You do this once per Mac and iPhone.

**On the Mac**, in a terminal. The first two commands ask for your Mac password.

```bash
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
sudo xcodebuild -license accept
xcodebuild -runFirstLaunch
brew install cocoapods ffmpeg
nvm install 22
```

**Add your Apple ID to Xcode.** Open Xcode → Settings → Accounts → **+** → Apple ID, and sign in. This creates a free "Personal Team".

**Create a signing certificate.** In the same window, select your account → Manage Certificates… → **+** → Apple Development.

**Install Apple's intermediate certificate.** Without it, the certificate exists but cannot sign anything. Download `AppleWWDRCAG3.cer` from <https://www.apple.com/certificateauthority/>, then run this in the folder where you saved it:

```bash
security import AppleWWDRCAG3.cer -k ~/Library/Keychains/login.keychain-db
```

**On the iPhone:**

1. Plug it into the Mac, unlock it, and tap **Trust** on the "Trust This Computer?" question.
2. Settings → Privacy & Security → **Developer Mode** → On. The phone restarts and asks you to confirm.

**Check everything:**

```bash
scripts/ios-check.sh
```

Expected: every line says PASS, and the last line is `iOS setup: all checks passed.` Each FAIL line says how to fix it. The line about the signing identity also prints your **Team ID**.

**Find your iPhone's UDID**, which the commands below call `<UDID>`. It is the value in the "Identifier" column for your phone:

```bash
xcrun devicectl list devices
```

For the iPhone this project was built on, `<UDID>` is `00008030-0005348102DB402E` and the Team ID is `SGV4T3XA5A`.

**Using a different Apple account?** Put your Team ID in `apps/mobile/app.json` as `ios.appleTeamId`. If Apple refuses the bundle ID because another account owns it, also change `ios.bundleIdentifier`. Both are read when the project is generated in section 4, so edit them before that step.

## 3. Start the server

```bash
make up
```

The first run creates `.env` and takes a long time because it builds the containers. Then edit `.env`:

| Setting        | Value                                       |
| -------------- | ------------------------------------------- |
| `LAN_IP`       | The address printed by `scripts/lan-ip.sh`. |
| `PUBLISH_PASS` | A password of your choice, not `change-me`. |
| `PUBLISH_USER` | Leave it as `phone`, or choose your own.    |

Apply the changes:

```bash
docker compose up -d mediamtx
make ps
```

Expected: every container is `healthy` or `running`.

## 4. First build

Every mobile command needs Node 22. `nvm use` selects it from the repository's `.nvmrc`.

```bash
nvm use
cd apps/mobile
npm ci
npx expo prebuild -p ios
```

`prebuild` generates the Xcode project in `apps/mobile/ios/` and installs the native libraries. On an empty CocoaPods cache and a slow network this can take more than 20 minutes.

Next, create the provisioning profile. Expo does not do this for a project that already names a team, so run this once from `apps/mobile/ios`, with the iPhone plugged in and unlocked:

```bash
cd ios
xcodebuild -workspace BlindAssist.xcworkspace -scheme BlindAssist -configuration Debug \
  -destination id=<UDID> -allowProvisioningUpdates -allowProvisioningDeviceRegistration build
cd ..
```

Expected: the last lines say `** BUILD SUCCEEDED **`. If the Mac asks to let `codesign` use a key, enter your Mac password and choose **Always Allow**.

Now build, install and open the app:

```bash
npx expo run:ios --device <UDID>
```

The first launch is refused, with a message that the profile "has not been explicitly trusted". This is normal. On the iPhone, go to Settings → General → VPN & Device Management → your Apple ID → **Trust**. Then run the same `npx expo run:ios --device <UDID>` command again.

When the app opens:

1. Tap **Allow** when iOS asks about the Local Network.
2. Fill in Settings. The Mac address is the `LAN_IP` value, and the user and password are `PUBLISH_USER` and `PUBLISH_PASS` from `.env`. If the app was installed on this iPhone before, Settings is skipped, because iOS keeps the saved values in the Keychain even after the app is deleted. Tap **Settings** on the main screen to check or change them.
3. Tap **Save**. You should see "BlindAssist", the status and a big **Start** button.
4. The first time you tap Start, tap **Allow** when iOS asks for the camera.

Leave the command running: it is the JavaScript server the app loads from.

## 5. Check that it works

In a second terminal, from the repository's root folder, run this and tap Start, then Stop, when it asks:

```bash
nvm use
node scripts/smoke/phase4-stream.js
```

Expected: every line says PASS. Tap Stop as soon as the script asks, because it stops waiting after 60 seconds.

To see the video yourself, tap Start and open <http://localhost:8889/live/> in a browser on the Mac.

The main screen has one huge **Start** button, with **Language** and **Settings** below it. "Start" in the steps above means that button: it starts the camera and the listening together.

### Voice (Phase 7)

**Once on the iPhone, so questions are understood on the phone itself:** Settings → General → Keyboard → turn on **Enable Dictation**, and add the **English (US)** and **French (France)** keyboards (Settings → General → Keyboard → Keyboards → Add New Keyboard). iOS then downloads both dictation languages; wait a few minutes on Wi-Fi. If a language is missing, the app says so when you start and stops listening (D-069).

**Permissions:** the first Start asks for the **microphone**: tap Allow. The app never asks for "Speech Recognition", on purpose (D-067). If the microphone was refused: Settings → BlindAssist → Microphone.

**How a session works (D-069):** the helper picks the language, taps **Start** and hands over the phone. After "Ready", the blind user asks out loud, always starting with the wake word: "Assistant, what is in front of me?" / « Assistant, qu'est-ce qu'il y a devant moi ? ». Sentences without "Assistant" are ignored. A bare "Assistant" gets "Yes?", then a beep: ask after the beep. A short tap on the screen says how to ask. The helper ends the session with the red **Stop** button under the answer, or a **2-second long-press** on the big button.

**Check by ear** (Docker running, app open):

1. Tap Start. Expected: "Thinking…" for a few seconds, then "Ready. Say Assistant, then your question."
2. Point at a cup: "Assistant, is there a cup on the table?" Expected: a short beep, then a spoken answer, and the answer card on screen.
3. "What do you see?" without the wake word: nothing happens. Then "Assistant, what do you see?": answered.
4. "Assistant", wait for "Yes?" and the beep, then "Is there a book on the floor?": answered.
5. Point at a closed door: "Assistant, can I walk through the door?" Expected: "I can't decide that for you…" followed by a description (never "safe", never yes or no).
6. From the Mac while it listens: `curl -X POST http://localhost:3000/api/alerts/test`. Expected: three beeps, a warning vibration and "Test alert: there may be an obstacle ahead."
7. Tap the red **Stop** button (or long-press the big button 2 s): "Stopped.", Camera off. Switch to Français, Start, « Assistant, qu'est-ce que tu vois ? »: a French answer.

Real answers need a real provider in `.env` (`VLM_PROVIDER=claude` or `gemini`, see `docs/services/assistant.md`); with `mock` the answers are fixed test sentences.

## 6. Every day

1. Start Docker Desktop.
2. From the repository's root folder, run:

   ```bash
   make up
   nvm use
   cd apps/mobile
   npx expo start --dev-client
   ```

3. Open BlindAssist on the iPhone. The phone must be on the same Wi-Fi as the Mac.

**If the Mac's address changed** (another network, or a new address from the router), check it with `scripts/lan-ip.sh`. If it differs from `LAN_IP` in `.env`, update `.env`, run `docker compose up -d mediamtx`, and change the address in the app's Settings.

## 7. Every 7 days, and before the demo

On a free Apple account the profile lasts 7 days. After that the app stops opening and has to be rebuilt. Plug in the iPhone, unlock it, and from `apps/mobile`:

```bash
nvm use
cd ios
xcodebuild -workspace BlindAssist.xcworkspace -scheme BlindAssist -configuration Debug \
  -destination id=<UDID> -allowProvisioningUpdates -allowProvisioningDeviceRegistration build
cd ..
npx expo run:ios --device <UDID>
```

To see the current expiry date:

```bash
for f in ~/Library/Developer/Xcode/UserData/Provisioning\ Profiles/*; do
  security cms -D -i "$f" | plutil -extract ExpirationDate raw -o - -
done
```

**Renew before a demo** if the date falls on or before the demo day.

| What changed                                          | What to do                                                                   |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- |
| JavaScript only                                       | Nothing to build. Keep `npx expo start --dev-client` running.                |
| A library with native code, or `apps/mobile/app.json` | `npx expo prebuild -p ios --clean`, then `npx expo run:ios --device <UDID>`. |
| The profile expired                                   | The steps at the start of this section.                                      |
| The Mac's address                                     | No build. See [Every day](#6-every-day).                                     |

## 8. When something goes wrong

| What you see                                                        | What to do                                                                                                                                |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `No profiles for 'com.adhamkiwan.blindassist' were found`           | Run the `xcodebuild` command from [section 7](#7-every-7-days-and-before-the-demo), then the normal Expo command.                         |
| "has not been explicitly trusted"                                   | Trust the developer on the iPhone (section 4), then run the Expo command again.                                                           |
| `scripts/ios-check.sh` says the certificate is not a valid identity | Apple's intermediate certificate is missing. Import it as in section 2.                                                                   |
| The iPhone is not seen                                              | Use a data cable directly into the Mac, unlock the phone, and tap Trust. In Xcode, ⇧⌘2 opens the device list.                             |
| The phone says `wrong publish user or password (401)`               | Make the app's Settings match `PUBLISH_USER` and `PUBLISH_PASS` in `.env`.                                                                |
| The phone says `could not reach the server`, or keeps reconnecting  | The Mac's address is wrong or stale, or the phone is on another network. See "If the Mac's address changed" in [section 6](#6-every-day). |
| The app cannot reach the JavaScript server                          | Run `npx expo start --dev-client` on the Mac. Check iPhone Settings → Privacy & Security → Local Network → BlindAssist is on.             |
| A command fails with a strange Node error                           | The shell is on the wrong Node version. Run `nvm use` from the repository's root folder.                                                  |
| Xcode warns about `[Expo Dev Launcher] Strip Local Network Keys`    | Harmless. Ignore it.                                                                                                                      |
| `make verify PHASE=4` fails the Phase 2 semantic "no cutoff" check  | Phone frames from a long session pushed out the test frames. That run wipes the development database, so run it again.                    |
