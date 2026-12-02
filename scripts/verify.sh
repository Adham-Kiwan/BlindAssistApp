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
      check_health "vision" http://localhost:8100/health
      check_health "web" http://localhost:5190/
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
    # Phase 1's own sections; Phase 8 adds `hazards` and `showcase` in verify_phase_8.
    if docker compose exec -T vision python check_fixtures.py quality dedupe enhance ocr detect embed api; then
      pass "vision fixture checks"
    else
      fail "vision fixture checks (see FAIL lines above)"
    fi
  else
    skip "vision container not running (run: make up) — fixture checks not executed"
  fi
}

sql() { # run one query in the postgres container, print bare values (no headers)
  docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "$1"' _ "$1" 2>/dev/null
}

check_sql() { # description query expected-output
  got="$(sql "$2")"
  if [ "$got" = "$3" ]; then pass "$1"; else fail "$1 (expected '$3', got '$got')"; fi
}

verify_phase_2() {
  verify_phase_1
  echo "== Phase 2: database & search =="
  # The dashboard can change retention and eco mode until the API restarts (D-059). The checks below
  # expect the .env values, so start from them: a 1-minute limit would delete their "new" frames.
  docker compose up -d --force-recreate --no-deps --wait api >/dev/null 2>&1 \
    && pass "API recreated, so settings are back to .env" || fail "API did not start"
  for f in apps/api/migrations/001_sessions.sql apps/api/migrations/002_frames.sql \
    apps/api/migrations/003_qa_log.sql apps/api/migrations/004_alerts.sql \
    apps/api/src/db/migrate.js apps/api/src/storage/frameFiles.js \
    apps/api/src/storage/thumbnail.js apps/api/src/storage/blurHeads.js apps/api/scripts/check-storage.js apps/api/src/ingest/ingestFrame.js \
    apps/api/src/retention/retention.js apps/api/src/routes/retention.js apps/api/src/routes/data.js \
    scripts/smoke/phase2.js scripts/smoke/phase2-expected.json docs/services/database.md; do check_file "$f"; done

  # P2-T09: the database doc has its required parts and every code path it names still exists.
  doc=docs/services/database.md
  for needle in 'erDiagram' '## Search at a glance' '## Known limits' '/api/search/time' '/api/search/text' \
    '/api/search/semantic' '/api/search/hybrid' '/api/retention' '/api/data'; do
    grep -qF -- "$needle" "$doc" && pass "database.md mentions '$needle'" || fail "database.md is missing '$needle'"
  done
  missing=""
  for p in $(grep -oE '`(apps|packages|scripts|services)/[^` ]+`' "$doc" | tr -d '`' | sort -u); do
    [ -e "$p" ] || missing="$missing $p"
  done
  [ -z "$missing" ] && pass "every path named in database.md exists" || fail "database.md names missing paths:$missing"
  grep -qF -- '- Database & search' docs/DEFENSE.md && pass "DEFENSE.md has a Database & search block" \
    || fail "DEFENSE.md has no Database & search block"

  if ! docker info >/dev/null 2>&1 || [ -z "$(docker compose ps -q api 2>/dev/null)" ]; then
    skip "api container not running (run: make up) — database checks not executed"
    return
  fi

  # P2-T01: the API ran every migration at startup.
  # One row per .sql file in apps/api/migrations (005 was added in P6-T10).
  n_migrations=$(ls apps/api/migrations/*.sql | wc -l | tr -d ' ')
  check_sql "$n_migrations migrations recorded" "SELECT count(*) FROM schema_migrations" "$n_migrations"
  check_sql "tables sessions/frames/qa_log/alerts exist" \
    "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename IN ('sessions','frames','qa_log','alerts')" "4"
  check_sql "frames.embedding has an HNSW cosine index" \
    "SELECT count(*) FROM pg_indexes WHERE indexname='frames_embedding_hnsw' AND indexdef LIKE '%hnsw%vector_cosine_ops%'" "1"
  check_sql "frames.tsv is a generated column" \
    "SELECT is_generated FROM information_schema.columns WHERE table_name='frames' AND column_name='tsv'" "ALWAYS"
  check_sql "frames.content_sha256 is UNIQUE" \
    "SELECT count(*) FROM pg_indexes WHERE tablename='frames' AND indexdef LIKE 'CREATE UNIQUE INDEX%(content_sha256)'" "1"

  # P2-T02: write/read/thumbnail/delete on the real frames volume, inside the api container.
  if docker compose exec -T api node apps/api/scripts/check-storage.js; then
    pass "storage check (frame + thumbnail files)"
  else
    fail "storage check (see FAIL lines above)"
  fi

  # P2-T03: fixtures uploaded through the API give the expected keep/drop/already_stored results.
  if node scripts/smoke/phase2.js ingest; then
    pass "smoke: ingest through the API"
  else
    fail "smoke: ingest through the API (see FAIL lines above)"
  fi
  # P2-T04: time-range search returns the expected frames, newest first; bad queries → 400/404.
  if node scripts/smoke/phase2.js time; then
    pass "smoke: time-range search"
  else
    fail "smoke: time-range search (see FAIL lines above)"
  fi
  # P2-T05: OCR full-text search finds the sign frames (EN + FR), best match first; bad queries → 400/404.
  if node scripts/smoke/phase2.js text; then
    pass "smoke: OCR text search"
  else
    fail "smoke: OCR text search (see FAIL lines above)"
  fi
  # P2-T06: semantic search finds the right picture from EN and FR words, drops weak matches.
  if node scripts/smoke/phase2.js semantic; then
    pass "smoke: semantic search"
  else
    fail "smoke: semantic search (see FAIL lines above)"
  fi
  # P2-T07: hybrid search fuses OCR text + picture lists by rank (RRF), still returns [] for no evidence.
  if node scripts/smoke/phase2.js hybrid; then
    pass "smoke: hybrid search"
  else
    fail "smoke: hybrid search (see FAIL lines above)"
  fi
  # P2-T08: retention deletes old frames (rows + files), keeps new ones; delete-all erases everything.
  # Runs last on purpose: it ends with DELETE /api/data (D-034).
  if node scripts/smoke/phase2.js retention; then
    pass "smoke: retention + delete all"
  else
    fail "smoke: retention + delete all (see FAIL lines above)"
  fi
  # Every stored frame has exactly 2 files (image + thumbnail); deleted sessions leave none behind.
  rows="$(sql "SELECT count(*) * 2 FROM frames")"
  files="$(docker compose exec -T api sh -c 'find /data/frames -type f | wc -l' | tr -d ' ')"
  [ "$rows" = "$files" ] && pass "no orphan frame files ($files files for $rows expected)" \
    || fail "frame files on disk ($files) != 2 x frame rows ($rows)"
}

verify_phase_3() {
  verify_phase_2
  echo "== Phase 3: streaming & live pipeline =="
  for f in infra/mediamtx/mediamtx.yml scripts/smoke/phase3.js apps/api/public/dev/publish.html apps/api/public/dev/publish.js apps/api/src/events/socket.js apps/api/src/events/bus.js packages/shared/src/events.js scripts/smoke/streamHelpers.js scripts/smoke/loadStats.js scripts/measure/stream-load.js docs/services/streaming-load.json; do check_file "$f"; done

  # P3-T06: the load numbers are in the docs (D-044), and the measured caps are in docker-compose.yml.
  grep -q '^## Latency and CPU under load' docs/services/streaming.md \
    && pass "streaming.md has the 'Latency and CPU under load' section" \
    || fail "streaming.md lacks the '## Latency and CPU under load' section"
  node -e "const r=require('./docs/services/streaming-load.json'); process.exit(r.scenarios.length>=5 && r.stream_delay_ms.low_delay_decoder.n>0 ? 0 : 1)" 2>/dev/null \
    && pass "streaming-load.json has 5+ scenarios and a stream delay" \
    || fail "docs/services/streaming-load.json missing or incomplete (run: node scripts/measure/stream-load.js)"

  # P3-T07: the streaming doc has its required parts and every path it names still exists
  # (same idea as the P2-T09 database check, plus infra/ and docs/ paths).
  doc=docs/services/streaming.md
  for needle in '## Streaming at a glance' "## One picture's journey" '## Decisions' '## Known limits' \
    'sequenceDiagram' 'stateDiagram-v2' '/live/whip' '/live/whep' '/api/stream' '/api/stream/settings' '/ws'; do
    grep -qF -- "$needle" "$doc" && pass "streaming.md mentions '$needle'" || fail "streaming.md is missing '$needle'"
  done
  missing=""
  for p in $(grep -oE '`(apps|packages|scripts|services|infra|docs)/[^` ]+`' "$doc" | tr -d '`' | sort -u); do
    [ -e "$p" ] || missing="$missing $p"
  done
  [ -z "$missing" ] && pass "every path named in streaming.md exists" || fail "streaming.md names missing paths:$missing"
  grep -qF -- '- Streaming (details' docs/DEFENSE.md && pass "DEFENSE.md has a Streaming block" \
    || fail "DEFENSE.md has no Streaming block"
  for svc in api mediamtx vision; do
    docker compose config --format json 2>/dev/null \
      | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const l=JSON.parse(s).services['$svc']?.deploy?.resources?.limits;process.exit(l?.cpus&&l?.memory?0:1)})" \
      && pass "$svc has CPU + memory caps in docker-compose.yml" || fail "$svc has no CPU/memory caps in docker-compose.yml (D-044)"
  done

  # P3-T01: MediaMTX version pinned (D-035), not a moving tag.
  docker compose config --images 2>/dev/null | grep -qx 'bluenviron/mediamtx:1.21.2' \
    && pass "MediaMTX image pinned to 1.21.2" || fail "MediaMTX image not pinned to 1.21.2 in docker-compose.yml"

  # The phone reaches MediaMTX through the Mac's Wi-Fi address; it changes when the network changes.
  lan_env="$(grep -E '^LAN_IP=' .env 2>/dev/null | cut -d= -f2)"
  lan_now="$(scripts/lan-ip.sh 2>/dev/null || true)"
  if [ -z "$lan_env" ]; then
    skip "LAN_IP empty in .env (phone streaming needs it: put \$(scripts/lan-ip.sh) there, then: docker compose up -d mediamtx)"
  elif [ -n "$lan_now" ] && [ "$lan_env" != "$lan_now" ]; then
    skip "LAN_IP in .env ($lan_env) differs from this network ($lan_now): update .env, then: docker compose up -d mediamtx"
  else
    pass "LAN_IP in .env matches this network ($lan_env)"
  fi

  if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
    skip "ffmpeg/ffprobe not on the host (brew install ffmpeg) — streaming checks not executed"
    return
  fi
  if ! docker info >/dev/null 2>&1 || [ -z "$(docker compose ps -q mediamtx 2>/dev/null)" ]; then
    skip "mediamtx container not running (run: make up) — streaming checks not executed"
    return
  fi

  # P3-T01: publish auth, the single `live` path, open read, WHIP/WHEP endpoints.
  if node scripts/smoke/phase3.js mediamtx; then
    pass "smoke: MediaMTX publish/read/auth"
  else
    fail "smoke: MediaMTX publish/read/auth (see FAIL lines above)"
  fi

  # P3-T02: browser publisher page served, no secret inside, MediaMTX lets the page call WHIP (CORS).
  # The real webcam → WHEP check is manual (docs/services/streaming.md → "How to test it by hand").
  if node scripts/smoke/phase3.js publisher; then
    pass "smoke: browser publisher page"
  else
    fail "smoke: browser publisher page (see FAIL lines above)"
  fi

  # P3-T03: the API's ffmpeg sampler turns a published fixture slideshow into stored frames (D-037, D-041).
  if node scripts/smoke/phase3.js sampler; then
    pass "smoke: stream sampler (RTSP → JPEG → ingest → DB)"
  else
    fail "smoke: stream sampler (see FAIL lines above)"
  fi

  # P3-T04: kill/restart the stream, restart MediaMTX, overload vision, eco on/off (D-038, D-042).
  if node scripts/smoke/phase3.js resilience; then
    pass "smoke: sampler resilience (backoff, latest-frame slot, eco, settings)"
  else
    fail "smoke: sampler resilience (see FAIL lines above)"
  fi

  # P3-T05: two WebSocket clients on /ws get stream_status + frame_stored, schema-valid (D-039, D-043).
  if node scripts/smoke/phase3.js events; then
    pass "smoke: WebSocket events (stream_status, frame_stored)"
  else
    fail "smoke: WebSocket events (see FAIL lines above)"
  fi

  # P3-T06: stream + pipeline delay under the D-044 limits; no container over its CPU/memory cap.
  if node scripts/smoke/phase3.js load; then
    pass "smoke: latency + CPU under load"
  else
    fail "smoke: latency + CPU under load (see FAIL lines above)"
  fi
}

verify_phase_4() {
  verify_phase_3
  echo "== Phase 4: iPhone dev build + WebRTC publish =="
  check_file scripts/ios-check.sh
  # P4-T01: Xcode, CocoaPods, Node 22, signing certificate, iPhone paired + Developer Mode (D-045).
  if scripts/ios-check.sh; then
    pass "iOS setup (scripts/ios-check.sh)"
  else
    fail "iOS setup — see the FAIL lines above (scripts/ios-check.sh)"
  fi

  # P4-T02: the Expo project exists and is healthy (D-046).
  for f in package.json package-lock.json app.json index.js App.js; do check_file "apps/mobile/$f"; done
  # create-expo-app can start its own git repo; a nested one would hide apps/mobile from this repo.
  [ ! -e apps/mobile/.git ] && pass "apps/mobile has no nested git repo" || fail "apps/mobile/.git exists — remove it"
  if [ -d apps/mobile/node_modules ]; then
    # A subshell, so that Node 22 and the cd apply to this check only. Expo tooling needs Node 22
    # and the shell may default to 23. nvm is not written for `set -u`, so that is turned off here.
    if (set +u; . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" && nvm use >/dev/null && cd apps/mobile && npx --no-install expo-doctor); then
      pass "expo-doctor (apps/mobile)"
    else
      fail "expo-doctor (apps/mobile) — see its output above"
    fi
  else
    skip "expo-doctor (run: cd apps/mobile && npm ci)"
  fi

  # P4-T03: bundle ID, Team ID, permission strings, local-network rules, WebRTC pods (D-045, D-048).
  check_file scripts/smoke/phase4.js
  # P4-T04: the WHIP client and the check that needs a person at the phone (not run here).
  check_file apps/mobile/src/whip.js
  check_file scripts/smoke/phase4-stream.js
  # P4-T05: the app shell and the guided device check (needs a person, so not run here).
  for f in settings.js camera.js publisher.js SettingsScreen.js MainScreen.js useStreaming.js; do check_file "apps/mobile/src/$f"; done
  check_file scripts/smoke/phase4-reconnect.js

  # P4-T07: the setup guide has its sections and every path it names still exists
  # (same idea as the P3-T07 streaming check).
  doc=docs/MOBILE_SETUP.md
  check_file "$doc"
  for needle in '## 2. One-time setup' '## 3. Start the server' '## 4. First build' '## 5. Check that it works' \
    '## 6. Every day' '## 7. Every 7 days' '## 8. When something goes wrong' \
    'scripts/ios-check.sh' '-allowProvisioningUpdates' 'expo run:ios --device'; do
    grep -qF -- "$needle" "$doc" && pass "MOBILE_SETUP.md mentions '$needle'" || fail "MOBILE_SETUP.md is missing '$needle'"
  done
  missing=""
  for p in $(grep -oE '(^|[ `])(apps|packages|scripts|services|infra|docs)/[A-Za-z0-9_./-]+' "$doc" | tr -d ' `' | sed 's/[.]$//' | sort -u); do
    [ -e "$p" ] || missing="$missing $p"
  done
  [ -z "$missing" ] && pass "every path named in MOBILE_SETUP.md exists" || fail "MOBILE_SETUP.md names missing paths:$missing"

  # P4-T08: the mobile doc has its required parts and every path it names still exists
  # (same idea as the P3-T07 streaming check). apps/mobile/ios/ is skipped: it is generated and
  # git-ignored, so it does not exist on a fresh clone.
  doc=docs/services/mobile.md
  for needle in '## Mobile at a glance' '## From tap to stored frame' '## Decisions' '## Known limits' \
    'sequenceDiagram' 'stateDiagram-v2' '/live/whip'; do
    grep -qF -- "$needle" "$doc" && pass "mobile.md mentions '$needle'" || fail "mobile.md is missing '$needle'"
  done
  missing=""
  for p in $(grep -oE '`(apps|packages|scripts|services|infra|docs)/[^` ]+`' "$doc" | tr -d '`' | grep -v '^apps/mobile/ios/' | sort -u); do
    [ -e "$p" ] || missing="$missing $p"
  done
  [ -z "$missing" ] && pass "every path named in mobile.md exists" || fail "mobile.md names missing paths:$missing"
  grep -qF -- '- Mobile (details' docs/DEFENSE.md && pass "DEFENSE.md has a Mobile block" \
    || fail "DEFENSE.md has no Mobile block"

  if [ -d apps/mobile/node_modules ]; then
    if (set +u; . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" && nvm use >/dev/null && node scripts/smoke/phase4.js); then
      pass "native configuration (scripts/smoke/phase4.js)"
    else
      fail "native configuration — see the FAIL lines above (scripts/smoke/phase4.js)"
    fi
  else
    skip "native configuration (run: cd apps/mobile && npm ci)"
  fi
}

verify_phase_5() {
  verify_phase_4
  echo "== Phase 5: web dashboard =="
  # P5-T01: the shell, the API client, the socket hook and the service doc (D-054).
  for f in apps/web/src/api/client.js apps/web/src/api/useLiveEvents.js apps/web/src/styles.css \
    scripts/smoke/browser.js scripts/smoke/phase5.js docs/services/web.md; do check_file "$f"; done
  # P5-T02: the video player (D-055).
  for f in apps/web/src/api/whep.js apps/web/src/api/useWhepPlayer.js \
    apps/web/src/components/LiveVideo.jsx; do check_file "$f"; done
  # P5-T03: the status panel's sums and the provider route (D-056).
  for f in apps/web/src/api/liveStats.js apps/api/src/routes/provider.js \
    packages/shared/src/provider.js; do check_file "$f"; done
  # P5-T04: the timeline (D-057).
  for f in apps/web/src/api/useLoadedValue.js apps/web/src/api/frameChips.js \
    apps/web/src/components/FrameRow.jsx apps/web/src/components/Timeline.jsx; do check_file "$f"; done
  # P5-T05: the search tab (D-058).
  for f in apps/web/src/api/searchRequest.js apps/web/src/api/useSearch.js \
    apps/web/src/components/SearchForm.jsx apps/web/src/components/SearchPanel.jsx \
    scripts/smoke/phase5-search.js; do check_file "$f"; done
  # P5-T07: the settings tab (D-059).
  for f in apps/web/src/components/SettingsPanel.jsx apps/web/src/components/RetentionSetting.jsx \
    apps/web/src/components/EcoSetting.jsx apps/web/src/components/DeleteAllSetting.jsx \
    scripts/smoke/phase5-settings.js; do check_file "$f"; done
  # P5-T09: the dashboard doc has its required parts and every path it names still exists
  # (same idea as the P4-T08 mobile check).
  doc=docs/services/web.md
  for needle in '## Dashboard at a glance' '## From camera to screen' '## Decisions' '## Known limits' \
    'sequenceDiagram' '/live/whep'; do
    grep -qF -- "$needle" "$doc" && pass "web.md mentions '$needle'" || fail "web.md is missing '$needle'"
  done
  missing=""
  for p in $(grep -oE '`(apps|packages|scripts|services|infra|docs)/[^` ]+`' "$doc" | tr -d '`' | sort -u); do
    [ -e "$p" ] || missing="$missing $p"
  done
  [ -z "$missing" ] && pass "every path named in web.md exists" || fail "web.md names missing paths:$missing"
  # The other direction: no code without documentation, so a new source file must be named in the doc.
  unnamed=""
  for f in $(find apps/web/src -type f | sort) apps/web/vite.config.js; do
    grep -qF -- "\`$f\`" "$doc" || unnamed="$unnamed $f"
  done
  [ -z "$unnamed" ] && pass "every dashboard source file is named in web.md" || fail "web.md does not name:$unnamed"
  grep -qF -- '- Dashboard (details' docs/DEFENSE.md && pass "DEFENSE.md has a Dashboard block" \
    || fail "DEFENSE.md has no Dashboard block"

  # The dashboard and the API it calls must be the current code. Neither has a bind mount.
  docker compose build api web >/dev/null 2>&1 && docker compose up -d --no-deps --wait api web >/dev/null 2>&1 \
    && pass "api and web images rebuilt from the current code" || fail "api or web image did not build or start"

  node scripts/smoke/phase5.js
  case $? in
    0) pass "dashboard proxy and browser checks (scripts/smoke/phase5.js)" ;;
    3) skip "dashboard browser checks: install Brave or Chrome (scripts/smoke/phase5.js)" ;;
    *) fail "dashboard — see the FAIL lines above (scripts/smoke/phase5.js)" ;;
  esac
}

verify_phase_6() {
  verify_phase_5
  echo "== Phase 6: AI assistant backend =="
  # P6-T01..T12: the assistant's files, the phrase tables and the service doc (D-060..D-062).
  for f in apps/api/src/assistant/timeWindow.js apps/api/src/assistant/intent.js \
    apps/api/src/assistant/retrieve.js apps/api/src/search/hybridSearch.js \
    apps/api/src/assistant/prompt.js apps/api/src/assistant/guardrails.js \
    apps/api/src/assistant/askQuestion.js apps/api/src/assistant/transcribe.js \
    apps/api/src/assistant/providers/index.js apps/api/src/assistant/providers/http.js \
    apps/api/src/assistant/providers/callWithBackoff.js apps/api/src/assistant/providers/mock.js \
    apps/api/src/assistant/providers/gemini.js apps/api/src/assistant/providers/claude.js \
    apps/api/src/assistant/providers/openai.js apps/api/src/routes/ask.js apps/api/src/routes/qa.js \
    apps/api/src/db/qaRepo.js apps/api/migrations/005_qa_log_assistant.sql packages/shared/src/assistant.js \
    scripts/smoke/phase6.js scripts/smoke/phase6-time.json scripts/smoke/phase6-intent.json \
    docs/services/assistant.md; do check_file "$f"; done
  # P6-T13/T14: the Assistant tab.
  for f in apps/web/src/components/AssistantPanel.jsx apps/web/src/components/AskBox.jsx \
    apps/web/src/components/QaHistory.jsx apps/web/src/components/QaRow.jsx \
    apps/web/src/components/EvidenceThumb.jsx apps/web/src/api/qaLabels.js; do check_file "$f"; done

  # The assistant doc: required parts, every path it names exists, every assistant file is named
  # (same idea as the web.md check in verify_phase_5).
  doc=docs/services/assistant.md
  for needle in '## Main flow' '## How the answer is decided' '## Privacy' '## Known limits' \
    'sequenceDiagram' 'flowchart TD' 'ASK_MIN_CONFIDENCE'; do
    grep -qF -- "$needle" "$doc" && pass "assistant.md mentions '$needle'" || fail "assistant.md is missing '$needle'"
  done
  missing=""
  for p in $(grep -oE '`(apps|packages|scripts|services|infra|docs)/[^` ]+`' "$doc" | tr -d '`' | sort -u); do
    [ -e "$p" ] || missing="$missing $p"
  done
  [ -z "$missing" ] && pass "every path named in assistant.md exists" || fail "assistant.md names missing paths:$missing"
  unnamed=""
  for f in $(find apps/api/src/assistant -type f | sort) apps/api/src/routes/ask.js apps/api/src/routes/qa.js \
    apps/api/src/db/qaRepo.js apps/api/src/search/hybridSearch.js packages/shared/src/assistant.js; do
    grep -qF -- "\`$f\`" "$doc" || unnamed="$unnamed $f"
  done
  [ -z "$unnamed" ] && pass "every assistant source file is named in assistant.md" || fail "assistant.md does not name:$unnamed"
  grep -qF -- '- Assistant (details' docs/DEFENSE.md && pass "DEFENSE.md has an Assistant block" \
    || fail "DEFENSE.md has no Assistant block"

  # Phase 5 rebuilt api and web from the current code; Phase 6 runs against those containers.
  node scripts/smoke/phase6.js
  case $? in
    0) pass "assistant checks (scripts/smoke/phase6.js)" ;;
    3) skip "assistant browser checks: install Brave or Chrome (scripts/smoke/phase6.js)" ;;
    *) fail "assistant — see the FAIL lines above (scripts/smoke/phase6.js)" ;;
  esac
}

verify_phase_7() {
  verify_phase_6
  echo "== Phase 7: Mobile voice experience =="
  # P7-T01..T09: the phone's voice files, the cue sounds, the alert route, the smoke check (D-065, D-066).
  for f in MainScreen.js useStreaming.js useAssistant.js askClient.js listen.js wakeWord.js \
    speak.js cues.js labels.js AnswerCard.js spokenMessages.js alerts.js; do check_file "apps/mobile/src/$f"; done
  for f in listen sent error alert; do check_file "apps/mobile/assets/sounds/$f.wav"; done
  for f in scripts/make-sounds.sh apps/api/src/routes/alerts.js scripts/smoke/phase7.js; do check_file "$f"; done
  [ ! -e apps/mobile/src/StreamScreen.js ] && pass "StreamScreen.js replaced by MainScreen.js" \
    || fail "apps/mobile/src/StreamScreen.js still exists (replaced in P7-T01)"

  # P7-T10: the mobile doc names every phone source file and has the voice parts; setup + DEFENSE.
  doc=docs/services/mobile.md
  for needle in '## From question to spoken answer' 'stateDiagram-v2' 'D-067' '/api/ask' '/api/alerts/test'; do
    grep -qF -- "$needle" "$doc" && pass "mobile.md mentions '$needle'" || fail "mobile.md is missing '$needle'"
  done
  unnamed=""
  for f in $(find apps/mobile/src -name '*.js' | sort); do
    grep -qF -- "\`$f\`" "$doc" || unnamed="$unnamed $f"
  done
  [ -z "$unnamed" ] && pass "every phone source file is named in mobile.md" || fail "mobile.md does not name:$unnamed"
  grep -qF -- '### Voice (Phase 7)' docs/MOBILE_SETUP.md && pass "MOBILE_SETUP.md has the Voice section" \
    || fail "MOBILE_SETUP.md has no Voice section"
  grep -qF -- 'How does a voice question work, end to end?' docs/DEFENSE.md && pass "DEFENSE.md has the voice Q&A" \
    || fail "DEFENSE.md has no voice Q&A"

  # Phase 5 rebuilt the API from the current code (alerts route included); phase7.js uses it on mock.
  if [ -d apps/mobile/node_modules ]; then
    if (set +u; . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" && nvm use >/dev/null && node scripts/smoke/phase7.js); then
      pass "voice checks (scripts/smoke/phase7.js)"
    else
      fail "voice — see the FAIL lines above (scripts/smoke/phase7.js)"
    fi
  else
    skip "voice checks (run: cd apps/mobile && npm ci)"
  fi
}

verify_phase_8() {
  verify_phase_7
  echo "== Phase 8: Bonus (proactive warnings, pre-processing showcase) =="
  # P8-T01..T04 files (D-074, D-075, D-076).
  for f in services/vision/app/hazards.py services/vision/app/showcase.py services/vision/app/textmetrics.py \
    services/vision/fixtures/hazards/SOURCES.md apps/api/src/alerts/hazardAlerts.js \
    apps/api/src/alerts/recentAlerts.js apps/web/src/components/AlertsPanel.jsx scripts/smoke/phase8.js \
    docs/services/preprocessing-showcase.json; do check_file "$f"; done
  photos="$(find services/vision/fixtures/hazards -name '*.jpg' | wc -l | tr -d ' ')"
  [ "$photos" -ge 12 ] && pass "hazard photos present ($photos)" || fail "hazard photos: only $photos (need 12+)"
  for f in $(find services/vision/fixtures/hazards -name '*.jpg' -exec basename {} \; | sort); do
    grep -qF -- "\`$f\`" services/vision/fixtures/hazards/SOURCES.md || fail "SOURCES.md does not credit $f"
  done

  # P8-T05: docs and decisions.
  for pair in 'docs/services/vision.md|### Hazard scores' 'docs/services/vision.md|### Pre-processing showcase' \
    'docs/services/vision.md|app/hazards.py' 'docs/services/streaming.md|### Proactive warnings' \
    'docs/services/streaming.md|hazardAlerts.js' 'docs/services/web.md|AlertsPanel.jsx' \
    'docs/DEFENSE.md|How does it know there is a door' 'docs/DECISIONS.md|| D-075 |' 'docs/DECISIONS.md|| D-076 |'; do
    file="${pair%%|*}"; needle="${pair#*|}"
    grep -qF -- "$needle" "$file" && pass "$file mentions '$needle'" || fail "$file is missing '$needle'"
  done

  if docker info >/dev/null 2>&1 && [ -n "$(docker compose ps -q vision 2>/dev/null)" ]; then
    if docker compose exec -T vision python check_fixtures.py hazards showcase; then
      pass "hazard photos + pre-processing showcase (check_fixtures.py hazards showcase)"
    else
      fail "hazards / showcase — see the FAIL lines above"
    fi
    if node scripts/smoke/phase8.js; then
      pass "proactive warnings end to end (scripts/smoke/phase8.js)"
    else
      fail "proactive warnings — see the FAIL lines above (scripts/smoke/phase8.js)"
    fi
  else
    skip "containers not running (run: make up) — Phase 8 checks not executed"
  fi
}

verify_phase_9() {
  verify_phase_8
  echo "== Phase 9: Evaluation & test results =="
  # P9-T01..T10 files (D-079, D-080, D-081, D-083, D-085).
  for f in docs/eval/protocol.md docs/eval/consent.md docs/eval/feedback-form.md docs/eval/safety.json \
    docs/eval/safety/injection-sign.jpg docs/eval/dataset/labels.json docs/eval/dataset/frames.json \
    docs/eval/dataset/capture.json docs/eval/grades.json docs/eval/results.md docs/eval/results.json \
    docs/services/evaluation.md services/vision/app/evalocr.py packages/shared/src/questionWords.js; do check_file "$f"; done
  for f in seed retrieval answers safety schemas labelsSchema checkLabels exportFrames exportLive gradingPage \
    reviewPage charts report run; do check_file "scripts/eval/$f.js"; done
  frames="$(find docs/eval/dataset/frames -name '*.jpg' | wc -l | tr -d ' ')"
  [ "$frames" -ge 30 ] && pass "dataset frames present ($frames)" || fail "dataset frames: only $frames (need 30+)"
  node scripts/eval/checkLabels.js >/dev/null && pass "labels.json valid (checkLabels.js)" || fail "labels.json — run node scripts/eval/checkLabels.js"
  # The committed grades must grade the committed answers run (D-080).
  if node -e 'Promise.all([import("./scripts/eval/report.js"), import("./scripts/eval/gradingPage.js")]).then(async ([r, g]) => { const grades = await r.gradesFor(await g.latestRun()); if (!grades) throw new Error("no grades.json"); })' >/dev/null 2>&1; then
    pass "grades.json grades the latest answers run"
  else
    fail "grades.json does not match the latest answers run (grade again: docs/eval/grading.html)"
  fi
  for pair in 'docs/services/evaluation.md|## Algorithms explained simply' 'docs/services/evaluation.md|run.js' \
    'docs/DEFENSE.md|How do you know the answers are right' 'docs/eval/results.md|. Not measured, and limits' \
    'docs/DECISIONS.md|| D-080 |' 'docs/DECISIONS.md|| D-085 |' 'Makefile|scripts/eval/run.js'; do
    file="${pair%%|*}"; needle="${pair#*|}"
    grep -qF -- "$needle" "$file" && pass "$file mentions '$needle'" || fail "$file is missing '$needle'"
  done

  # The whole evaluation on the mock provider, into a temporary folder (never the committed results).
  if docker info >/dev/null 2>&1 && [ -n "$(docker compose ps -q api 2>/dev/null)" ]; then
    if [ "$(curl -s --max-time 5 localhost:3000/api/provider | node -pe 'JSON.parse(require("fs").readFileSync(0)).provider' 2>/dev/null)" != "mock" ]; then
      fail "make eval MOCK=1 needs VLM_PROVIDER=mock in .env (then: docker compose up -d --no-deps --wait api)"
    elif make --no-print-directory eval MOCK=1; then
      pass "make eval MOCK=1 (whole evaluation on the mock provider)"
    else
      fail "make eval MOCK=1 — see the FAIL line above"
    fi
  else
    skip "containers not running (run: make up) — make eval MOCK=1 not executed"
  fi
}

verify_phase_10() {
  verify_phase_9
  echo "== Phase 10: Docs, presentation, demo =="
  # P10-T01..T08 files (D-092, D-093).
  for f in README.md docs/TEAM.md docs/DEMO.md docs/services/site.md docs/presentation/README.md \
    scripts/site/build.js scripts/demo/preflight.sh scripts/demo/slideshow.js \
    docs/site/index.html docs/site/style.css docs/site/vendor/mermaid.min.js; do check_file "$f"; done
  bash -n scripts/demo/preflight.sh && pass "preflight.sh parses (bash -n)" || fail "preflight.sh has a syntax error"

  # Every service doc has a page in the site.
  for md in docs/services/*.md; do
    [ "$(basename "$md")" = "_TEMPLATE.md" ] && continue
    page="docs/site/$(basename "$md" .md).html"
    grep -qF -- "src: '$md'" scripts/site/build.js && [ -f "$page" ] && pass "$md has a site page ($page)" || fail "$md has no site page — add it to PAGES in scripts/site/build.js, then: make site"
  done

  # The site is generated from the Markdown: rebuilding must change nothing (and finds no broken link).
  if make --no-print-directory site >/dev/null; then
    pass "make site (no broken local links)"
    if [ -z "$(git status --porcelain -- docs/site)" ]; then
      pass "docs/site is up to date with the Markdown docs"
    else
      fail "docs/site was out of date: make site just rebuilt it — review (git diff docs/site) and commit"
    fi
  else
    fail "make site failed — see the error above"
  fi
  # Offline: no page loads a script or stylesheet from the internet.
  if grep -lE '<script[^>]*src="https?:|<link[^>]*href="https?:' docs/site/*.html >/dev/null 2>&1; then
    fail "a page in docs/site loads something from the internet: $(grep -lE '<script[^>]*src="https?:|<link[^>]*href="https?:' docs/site/*.html | tr '\n' ' ')"
  else
    pass "docs/site works offline (no remote script or stylesheet)"
  fi

  for pair in 'README.md|## Quickstart' 'README.md|## Architecture' 'README.md|## Troubleshooting' 'README.md|## Demo' \
    'README.md|make up' 'docs/DEMO.md|## The script' 'docs/DEMO.md|## Fallback plan' 'docs/DEMO.md|claude.ai/artifact/' \
    'docs/TEAM.md|Adham Kiwan' 'docs/DEFENSE.md|## Explain this file' 'docs/DEFENSE.md|- Vision (details' \
    'docs/DEFENSE.md|- Database & search (details' 'docs/DEFENSE.md|- Streaming (details' 'docs/DEFENSE.md|- Mobile (details' \
    'docs/DEFENSE.md|- Dashboard (details' 'docs/DEFENSE.md|- Assistant (details' 'docs/DEFENSE.md|- Evaluation (details' \
    'docs/DECISIONS.md|| D-092 |' 'docs/DECISIONS.md|| D-093 |' 'Makefile|scripts/site/build.js'; do
    file="${pair%%|*}"; needle="${pair#*|}"
    grep -qF -- "$needle" "$file" && pass "$file mentions '$needle'" || fail "$file is missing '$needle'"
  done

  # The demo preflight on the running stack (the phone part is checked by Phase 4's ios-check.sh).
  if docker info >/dev/null 2>&1 && [ -n "$(docker compose ps -q api 2>/dev/null)" ]; then
    if scripts/demo/preflight.sh --no-phone; then
      pass "demo preflight (scripts/demo/preflight.sh --no-phone)"
    else
      fail "demo preflight — see the FAIL lines above"
    fi
  else
    skip "containers not running (run: make up) — demo preflight not executed"
  fi
}

case "$PHASE" in
  0) verify_phase_0 ;;
  1) verify_phase_1 ;;
  2) verify_phase_2 ;;
  3) verify_phase_3 ;;
  4) verify_phase_4 ;;
  5) verify_phase_5 ;;
  6) verify_phase_6 ;;
  7) verify_phase_7 ;;
  8) verify_phase_8 ;;
  9) verify_phase_9 ;;
  10) verify_phase_10 ;;
  *) echo "No verify script for phase $PHASE yet. Add verify_phase_$PHASE to scripts/verify.sh."; exit 2 ;;
esac

echo
if [ "$FAILED" -eq 0 ]; then echo "Phase $PHASE: all checks passed (SKIPs are not failures — resolve them before ticking the matching task)."; else echo "Phase $PHASE: FAILED"; fi
exit "$FAILED"
