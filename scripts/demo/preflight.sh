#!/usr/bin/env bash
# Usage: scripts/demo/preflight.sh [--no-phone]
# Read-only "is everything ready for the demo?" check (P10-T06, docs/DEMO.md → "Before the demo").
# Changes nothing. Exit code 0 = no FAIL. WARN lines are allowed but worth reading. Each FAIL says how to fix it.
# --no-phone: skip the iPhone checks (fallback demo with the webcam page or the slideshow).
set -uo pipefail
cd "$(dirname "$0")/../.."

FAILED=0
pass() { echo "  PASS  $1"; }
warn() { echo "  WARN  $1"; }
fail() { echo "  FAIL  $1"; FAILED=1; }

PHONE=1
[ "${1:-}" = "--no-phone" ] && PHONE=0

# Read one value from .env without running it as a script (a value could contain spaces or $).
env_value() { grep -E "^$1=" .env 2>/dev/null | tail -1 | cut -d= -f2-; }

echo "== Demo preflight =="

# 1. Docker and the five containers.
if ! docker info >/dev/null 2>&1; then
  fail "Docker is not running — start Docker Desktop, then: make up"
  echo; echo "Preflight: FAILED"; exit 1
fi
for svc in postgres mediamtx vision api web; do
  id="$(docker compose ps -q "$svc" 2>/dev/null)"
  state="$( [ -n "$id" ] && docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}' "$id" 2>/dev/null)"
  case "$state" in
    running/healthy | running/no-healthcheck) pass "$svc is up ($state)" ;;
    "") fail "$svc is not running — run: make up" ;;
    *) fail "$svc is $state — run: make up (logs: docker compose logs $svc)" ;;
  esac
done

# 2. The pages and endpoints the demo opens.
curl -sf --max-time 5 localhost:3000/health >/dev/null && pass "API answers (localhost:3000/health)" || fail "API does not answer — docker compose logs api"
curl -sf --max-time 5 localhost:8100/health >/dev/null && pass "vision answers (localhost:8100/health)" || fail "vision does not answer — docker compose logs vision"
curl -sf --max-time 5 localhost:5190 >/dev/null && pass "dashboard answers (localhost:5190)" || fail "dashboard does not answer — docker compose logs web"

# 3. LAN_IP: the phone and the dashboard's video reach MediaMTX through it (D-055). It changes with the Wi-Fi.
lan_now="$(scripts/lan-ip.sh 2>/dev/null)"
lan_env="$(env_value LAN_IP)"
if [ -z "$lan_now" ]; then
  fail "no Wi-Fi address — join the demo Wi-Fi or the phone's hotspot, then re-run"
elif [ "$lan_env" = "$lan_now" ]; then
  pass "LAN_IP in .env is the Mac's address ($lan_now)"
else
  fail "LAN_IP in .env is '${lan_env}', the Mac is $lan_now — set LAN_IP=$lan_now in .env, then: docker compose up -d mediamtx api"
fi

# 4. Publish password: the phone's Settings screen must hold the same one.
[ "$(env_value PUBLISH_PASS)" = "change-me" ] && warn "PUBLISH_PASS is still the example 'change-me' (works, but anyone on the Wi-Fi could publish)" || pass "PUBLISH_PASS changed from the example"

# 5. Which AI answers. Mock works offline but its answers are canned.
provider_json="$(curl -sf --max-time 5 localhost:3000/api/provider)"
provider="$(node -pe 'JSON.parse(process.argv[1]).provider' "$provider_json" 2>/dev/null)"
model="$(node -pe 'JSON.parse(process.argv[1]).model ?? ""' "$provider_json" 2>/dev/null)"
case "$provider" in
  mock) warn "AI provider is the mock: works without internet, answers are canned (real answers: VLM_PROVIDER=claude or gemini in .env)" ;;
  "") fail "GET /api/provider did not answer" ;;
  *) pass "AI provider: $provider ($model) — needs internet" ;;
esac

# 6. Stream state: nothing should be publishing before the demo starts.
stream_state="$(curl -sf --max-time 5 localhost:3000/api/stream | node -pe 'JSON.parse(require("fs").readFileSync(0)).state' 2>/dev/null)"
[ -n "$stream_state" ] && pass "stream state: $stream_state" || fail "GET /api/stream did not answer"

# 7. Fallback tools. The slideshow imports the shared schemas, so the root npm packages must be installed.
[ -d node_modules/@blindassist/shared ] && pass "npm packages installed (needed by the slideshow)" || warn "npm packages missing: the slideshow fallback will not start — run: npm ci"
command -v ffmpeg >/dev/null 2>&1 && pass "ffmpeg installed (fallback slideshow: node scripts/demo/slideshow.js)" || warn "ffmpeg missing: the slideshow fallback will not work — brew install ffmpeg"
[ -f docs/site/index.html ] && pass "offline explainers present (docs/site/index.html)" || warn "docs/site/index.html missing — run: make site"

# 8. The iPhone: the free Apple ID profile lasts 7 days (docs/MOBILE_SETUP.md → section 7).
if [ "$PHONE" = 1 ]; then
  expiry=""
  for f in "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles/"*.mobileprovision; do
    [ -f "$f" ] || continue
    plist="$(security cms -D -i "$f" 2>/dev/null)"
    if echo "$plist" | grep -q "com.adhamkiwan.blindassist"; then
      expiry="$(echo "$plist" | plutil -extract ExpirationDate raw -o - - 2>/dev/null)"
    fi
  done
  if [ -z "$expiry" ]; then
    fail "no provisioning profile for com.adhamkiwan.blindassist — build the app: docs/MOBILE_SETUP.md → section 7"
  else
    left=$(( ( $(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$expiry" +%s) - $(date -u +%s) ) / 3600 ))
    if [ "$left" -le 0 ]; then
      fail "the iPhone app's profile expired at $expiry — rebuild: docs/MOBILE_SETUP.md → section 7"
    elif [ "$left" -le 24 ]; then
      warn "the iPhone app's profile expires in ${left} h ($expiry) — rebuild before the demo: docs/MOBILE_SETUP.md → section 7"
    else
      pass "iPhone app profile valid for $(( left / 24 )) more day(s) (until $expiry)"
    fi
  fi
  if xcrun devicectl list devices 2>/dev/null | grep physical | grep -qiE "connected|available \(paired\)"; then
    pass "an iPhone is paired and reachable"
  else
    warn "no iPhone reachable by devicectl (plug it in directly, or use the fallback: --no-phone)"
  fi
  pgrep -f "expo start" >/dev/null && pass "Metro is running" || warn "Metro is not running — cd apps/mobile && npx expo start --dev-client"
fi

echo
if [ "$FAILED" -eq 0 ]; then echo "Preflight: ready (read any WARN above)."; else echo "Preflight: FAILED — fix the FAIL lines above."; fi
exit "$FAILED"
