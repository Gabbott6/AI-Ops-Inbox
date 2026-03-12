#!/usr/bin/env bash
set -euo pipefail

npm --prefix frontend run build
python3 backend/server.py "$@"
