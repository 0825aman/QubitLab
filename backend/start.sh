#!/bin/sh
set -eu

# Ensure persistent SQLite directories exist in both /app/backend (single-container)
# and /app (compose split-container) as well as Render Persistent Disk /var/data.
mkdir -p ./data ./data/backups
if [ -d /var/data ]; then
  mkdir -p /var/data/backups
fi

python -m alembic upgrade head

exec uvicorn app.main:app \
  --host 0.0.0.0 \
  --port "${PORT:-8000}" \
  --proxy-headers \
  --forwarded-allow-ips="*" \
  --timeout-graceful-shutdown 15
