#!/usr/bin/env bash
# Usage: scripts/ios-check.sh   (also run by `make verify PHASE=4`)
# Read-only check of the one-time Mac + iPhone setup for the Expo dev build (P4-T01, D-045).
# Changes nothing. Exit code 0 = every check passed. Each FAIL line says how to fix it.
set -uo pipefail

FAILED=0
pass() { echo "  PASS  $1"; }
fail() { echo "  FAIL  $1"; FAILED=1; }

echo "== iOS setup (P4-T01) =="

# 1. The full Xcode app must be the active developer directory (not the Command Line Tools),
#    otherwise xcodebuild, devicectl and `expo run:ios` cannot work.
dev_dir="$(xcode-select -p 2>/dev/null || true)"
case "$dev_dir" in
  *Xcode*.app/Contents/Developer) pass "xcode-select points to Xcode ($dev_dir)" ;;
  *) fail "xcode-select points to '$dev_dir' — run: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer" ;;
esac

# 2. xcodebuild answers. It also refuses to run until the license is accepted.
if version="$(xcodebuild -version 2>&1)"; then
  pass "xcodebuild works ($(echo "$version" | tr '\n' ' '))"
else
  fail "xcodebuild fails — run: sudo xcodebuild -license accept && xcodebuild -runFirstLaunch ($(echo "$version" | head -1))"
fi

# 3. CocoaPods installs the native iOS libraries (react-native-webrtc etc.) during prebuild.
if command -v pod >/dev/null 2>&1; then pass "CocoaPods $(pod --version 2>/dev/null)"; else fail "CocoaPods missing — run: brew install cocoapods"; fi

# 4. Node 22 LTS must be installed for the mobile tooling (D-014); the shell may still default to 23.
nvm_dir="${NVM_DIR:-$HOME/.nvm}"
if ls -d "$nvm_dir"/versions/node/v22.* >/dev/null 2>&1; then
  pass "Node 22 installed in nvm ($(basename "$(ls -d "$nvm_dir"/versions/node/v22.* | tail -1)")) — use it with: nvm use"
elif node -v 2>/dev/null | grep -q '^v22\.'; then
  pass "Node $(node -v)"
else
  fail "Node 22 not found — run: nvm install 22"
fi

# 5. A VALID "Apple Development" signing identity exists. Its OU field is the Team ID that
#    goes into app.json as ios.appleTeamId (P4-T03). A certificate that merely exists is not
#    enough: without its private key or Apple's intermediate certificate, Xcode cannot sign (P4-T06).
team_id="$(security find-certificate -c "Apple Development" -p 2>/dev/null \
  | openssl x509 -noout -subject 2>/dev/null | sed -n 's/.*OU *= *\([A-Z0-9]\{10\}\).*/\1/p' | head -1)"
valid_identities="$(security find-identity -v -p codesigning 2>/dev/null | grep -c '"Apple Development')"
if [ -z "$team_id" ]; then
  fail "no Apple Development certificate — Xcode → Settings → Accounts → your Apple ID → Manage Certificates… → + → Apple Development"
elif [ "$valid_identities" -lt 1 ]; then
  fail "Apple Development certificate is not a valid signing identity — if Apple's intermediate is missing, get AppleWWDRCAG3.cer from https://www.apple.com/certificateauthority/ and run: security import AppleWWDRCAG3.cer -k ~/Library/Keychains/login.keychain-db"
else
  pass "valid Apple Development signing identity — Team ID: $team_id"
fi

# 6 + 7. The iPhone is paired and Developer Mode is on (devicectl ships with Xcode 15+).
if ! xcrun --find devicectl >/dev/null 2>&1; then
  fail "devicectl not available (fix the xcode-select line above first)"
else
  json="$(mktemp)"
  if xcrun devicectl list devices --json-output "$json" >/dev/null 2>&1; then
    # Print "<identifier>\t<name>\t<pairingState>\t<developerModeStatus>" for each iPhone.
    phones="$(node -e '
      const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      for (const dev of d.result?.devices ?? []) {
        // Skip simulators: only a real, physical iPhone counts.
        if (dev.hardwareProperties?.deviceType !== "iPhone" || dev.hardwareProperties?.reality !== "physical") continue;
        console.log([dev.identifier, dev.deviceProperties?.name, dev.connectionProperties?.pairingState,
          dev.deviceProperties?.developerModeStatus].join("\t"));
      }' "$json" 2>/dev/null)"
    if [ -z "$phones" ]; then
      fail "no iPhone seen — plug it in by USB, unlock it, tap Trust, then in Xcode click the run destination ('My Mac') → Manage Run Destinations… (or ⇧⌘2)"
    else
      while IFS=$'\t' read -r id name pairing devmode; do
        [ "$pairing" = "paired" ] && pass "iPhone '$name' paired" \
          || fail "iPhone '$name' not paired ($pairing) — unlock it, tap Trust, enter the passcode"
        [ "$devmode" = "enabled" ] && pass "iPhone '$name' Developer Mode enabled" \
          || fail "iPhone '$name' Developer Mode is '$devmode' — Settings → Privacy & Security → Developer Mode → On → Restart"
      done <<< "$phones"
    fi
  else
    fail "xcrun devicectl list devices failed"
  fi
  rm -f "$json"
fi

echo
[ "$FAILED" -eq 0 ] && echo "iOS setup: all checks passed." || echo "iOS setup: FAILED (fix the lines above, then rerun)"
exit "$FAILED"
