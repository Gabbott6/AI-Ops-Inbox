#!/usr/bin/env bash
set -euo pipefail

node --experimental-strip-types scripts/build_frontend.mjs
python3 backend/server.py "$@"
