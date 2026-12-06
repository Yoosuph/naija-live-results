#!/usr/bin/env bash
# Render start command for the API: bootstrap then serve.
set -euo pipefail
cd "$(dirname "$0")/.."
python -m app.bootstrap
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --proxy-headers --forwarded-allow-ips='*'
