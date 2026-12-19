#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%d_%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/campusride_${TIMESTAMP}.dump"

mkdir -p "$BACKUP_DIR"

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "ERROR: DATABASE_URL is required to run pg_dump backup." >&2
  exit 1
fi

echo "Creating compressed PostgreSQL custom backup at ${OUT_FILE}..."
pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" --file="$OUT_FILE"
sha256sum "$OUT_FILE" > "${OUT_FILE}.sha256"
echo "Backup complete: ${OUT_FILE}"
