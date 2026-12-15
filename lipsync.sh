#!/usr/bin/env bash
# Lip-sync images to audio with MuseTalk. See ./lipsync.sh --help
set -euo pipefail
cd "$(dirname "$0")"
[ -x .venv/bin/python ] || { echo "Environment not found. Run ./setup.sh first."; exit 1; }
exec .venv/bin/python tools/lipsync.py "$@"
