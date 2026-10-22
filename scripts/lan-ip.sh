#!/usr/bin/env bash
# Prints the Mac's Wi-Fi/LAN IP. The phone and MediaMTX need it for WebRTC (put it in .env as LAN_IP).
set -euo pipefail

for iface in en0 en1 en2; do
  ip="$(ipconfig getifaddr "$iface" 2>/dev/null || true)"
  if [ -n "$ip" ]; then
    echo "$ip"
    exit 0
  fi
done

echo "Could not find a LAN IP. Are you connected to Wi-Fi?" >&2
exit 1
