#!/usr/bin/env bash
# Makes the phone's short audio cues (P7-T05) from plain sine tones, so there are no third-party
# sound files to license. Run again only to change a sound: the WAVs are committed.
# Needs ffmpeg on the Mac (brew install ffmpeg). Output: apps/mobile/assets/sounds/*.wav
set -euo pipefail
cd "$(dirname "$0")/../apps/mobile/assets"
mkdir -p sounds

# tone <file> <filter graph> <inputs…>: mono, 22 kHz, 16-bit; quiet enough not to startle.
tone() {
  local out=$1 graph=$2
  shift 2
  ffmpeg -loglevel error -y "$@" -filter_complex "$graph,volume=0.5" -ar 22050 -ac 1 "sounds/$out"
}

# listen: two rising notes = "I am listening, speak now".
tone listen.wav '[0][1]concat=n=2:v=0:a=1,afade=t=out:st=0.2:d=0.04' \
  -f lavfi -i 'sine=frequency=660:duration=0.12' -f lavfi -i 'sine=frequency=880:duration=0.12'
# sent: one short middle note = "question received, thinking".
tone sent.wav 'afade=t=out:st=0.07:d=0.03' -f lavfi -i 'sine=frequency=520:duration=0.1'
# error: one long low note = "something went wrong" (the reason is spoken after it).
tone error.wav 'afade=t=out:st=0.25:d=0.05' -f lavfi -i 'sine=frequency=220:duration=0.3'
# alert: three quick high beeps = "warning" (Phase 8 proactive alerts).
tone alert.wav '[0][1][2][3][4]concat=n=5:v=0:a=1' \
  -f lavfi -i 'sine=frequency=1000:duration=0.08' -f lavfi -i 'anullsrc=r=22050:cl=mono:d=0.06' \
  -f lavfi -i 'sine=frequency=1000:duration=0.08' -f lavfi -i 'anullsrc=r=22050:cl=mono:d=0.06' \
  -f lavfi -i 'sine=frequency=1000:duration=0.08'
ls -l sounds
