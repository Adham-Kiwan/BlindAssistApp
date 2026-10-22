#!/usr/bin/env bash
# Usage: scripts/verify.sh <phase number>   (normally via `make verify PHASE=0`)
# Runs the lint + smoke checks for a phase. Exit code 0 = everything passed.
# Add a `verify_phase_N` function for every new phase; later phases also re-run earlier ones.
set -uo pipefail

cd "$(dirname "$0")/.."
PHASE="${1:-0}"
FAILED=0

pass() { echo "  PASS  $1"; }
fail() { echo "  FAIL  $1"; FAILED=1; }
skip() { echo "  SKIP  $1"; }

check_file() { [ -f "$1" ] && pass "file $1" || fail "missing file $1"; }

check_health() { # name url
  if curl -fsS --max-time 5 "$2" >/dev/null 2>&1; then pass "$1 healthy ($2)"; else fail "$1 not reachable ($2)"; fi
}

check_http_up() { # name url — any HTTP answer (even 401/404) proves the server is listening
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$2" || true)"
  if [ -n "$code" ] && [ "$code" != "000" ]; then pass "$1 listening ($2 -> HTTP $code)"; else fail "$1 not reachable ($2)"; fi
}

verify_phase_0() {
  echo "== Phase 0: foundation =="
  for f in CLAUDE.md docs/PLAN.md docs/PROGRESS.md docs/DECISIONS.md docs/SESSION_LOG.md \
    docs/DEFENSE.md docs/services/_TEMPLATE.md docker-compose.yml .env.example Makefile \
    .nvmrc package.json; do check_file "$f"; done

  if [ -d node_modules ]; then
    npx --no-install eslint . >/dev/null 2>&1 && pass "eslint (JS)" || fail "eslint (JS) — run: npx eslint ."
  else
    skip "eslint (run: npm install)"
  fi

  if command -v ruff >/dev/null 2>&1; then
    ruff check services/vision >/dev/null 2>&1 && pass "ruff (Python)" || fail "ruff (Python)"
  else
    skip "ruff not installed (pip install ruff)"
  fi

  if docker info >/dev/null 2>&1; then
    docker compose config -q && pass "docker compose config valid" || fail "docker compose config invalid"
    if [ -n "$(docker compose ps -q 2>/dev/null)" ]; then
      check_health "api" http://localhost:3000/health
      check_health "vision" http://localhost:8000/health
      check_health "web" http://localhost:5173/
      # MediaMTX's control API (9997) only answers localhost, so probe the WebRTC HTTP port instead.
      check_http_up "mediamtx" http://localhost:8889/
      docker compose exec -T postgres pg_isready >/dev/null 2>&1 && pass "postgres ready" || fail "postgres not ready"
    else
      skip "containers not running (run: make up)"
    fi
  else
    skip "Docker Desktop not running (start it, then: make up)"
  fi
}

verify_phase_1() {
  verify_phase_0
  echo "== Phase 1: vision core =="
  for f in services/vision/fixtures/expected.json services/vision/check_fixtures.py \
    services/vision/app/quality.py services/vision/app/dedupe.py services/vision/app/enhance.py \
    services/vision/app/ocr.py services/vision/app/detect.py services/vision/app/embed.py \
    docs/services/vision.md; do check_file "$f"; done

  if docker info >/dev/null 2>&1 && [ -n "$(docker compose ps -q vision 2>/dev/null)" ]; then
    # The check script runs inside the container: that is where Tesseract and the models live.
    # `-t` is off on purpose (no TTY needed); the script's own exit code decides pass/fail.
    if docker compose exec -T vision python check_fixtures.py; then
      pass "vision fixture checks"
    else
      fail "vision fixture checks (see FAIL lines above)"
    fi
  else
    skip "vision container not running (run: make up) — fixture checks not executed"
  fi
}

case "$PHASE" in
  0) verify_phase_0 ;;
  1) verify_phase_1 ;;
  *) echo "No verify script for phase $PHASE yet. Add verify_phase_$PHASE to scripts/verify.sh."; exit 2 ;;
esac

echo
if [ "$FAILED" -eq 0 ]; then echo "Phase $PHASE: all checks passed (SKIPs are not failures — resolve them before ticking the matching task)."; else echo "Phase $PHASE: FAILED"; fi
exit "$FAILED"
