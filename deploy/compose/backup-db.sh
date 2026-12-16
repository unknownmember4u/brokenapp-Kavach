#!/usr/bin/env bash
set -euo pipefail

COMPOSE_DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="$COMPOSE_DIR/.env"
BACKUP_DIR="${KAVACH_BACKUP_DIR:-/var/backups/kavach}"
RETENTION_DAYS="${KAVACH_BACKUP_RETENTION_DAYS:-14}"

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: $ENV_FILE missing" >&2
  exit 1
fi

set -a
# shellcheck source=/dev/null
source "$ENV_FILE"
set +a

if [ -z "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]; then
  echo "ERROR: BACKUP_ENCRYPTION_PASSPHRASE must be set in .env" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="$BACKUP_DIR/kavach-${STAMP}.sql.gz.enc"

docker compose -f "$COMPOSE_DIR/docker-compose.yml" --env-file "$ENV_FILE" exec -T postgres \
  pg_dump -U "${POSTGRES_USER:-kavach}" -d "${POSTGRES_DB:-kavach}" --no-owner --no-acl \
  | gzip -c \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt -pass env:BACKUP_ENCRYPTION_PASSPHRASE -out "$OUT_FILE"

chmod 600 "$OUT_FILE"
find "$BACKUP_DIR" -name 'kavach-*.sql.gz.enc' -type f -mtime +"$RETENTION_DAYS" -delete
echo "Encrypted PostgreSQL backup created: $OUT_FILE"
