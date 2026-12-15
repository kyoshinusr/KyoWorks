#!/bin/sh
# Screenshots of the KyoWorks prototype states with headless Edge (GPU), into build_out/kyoworks_shots/.
# Needs scripts/kyoworks_serve.py running with models imported (with none, every shot is the import screen).
# Usage: sh scripts/kyoworks_shots.sh [state ...]
E="/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
PROF="${TEMP:-/tmp}/kyoworks_edge_profile"
OUT="$(cd "$(dirname "$0")/.." && pwd -W 2>/dev/null || pwd)/build_out/kyoworks_shots"
mkdir -p "$OUT"
[ $# -eq 0 ] && set -- overview hover picker tint engine interior wheel ride split export
for s in "$@"; do
  "$E" --headless=new --user-data-dir="$PROF" --no-first-run --hide-scrollbars --use-angle=d3d11 --ignore-gpu-blocklist \
    --window-size=1600,900 --virtual-time-budget=6000 --screenshot="$OUT/$s.png" "http://127.0.0.1:8765/?shot=$s" 2>/dev/null
  echo "$OUT/$s.png"
done
