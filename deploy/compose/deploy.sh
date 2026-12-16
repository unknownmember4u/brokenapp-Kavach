#!/usr/bin/env bash
set -euo pipefail

COMPOSE_DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="$COMPOSE_DIR/.env"

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: $ENV_FILE not found. Copy $COMPOSE_DIR/.env.example to $ENV_FILE and fill owner values." >&2
  exit 1
fi

set -a
# shellcheck source=/dev/null
source "$ENV_FILE"
set +a

for req in KAVACH_DOMAIN ACME_EMAIL CORS_ORIGINS POSTGRES_PASSWORD REDIS_PASSWORD JWT_PRIVATE_KEY_PEM JWT_PUBLIC_KEY_PEM; do
  val="${!req:-}"
  if [ -z "$val" ] || [[ "$val" == *"localhost"* ]] || [[ "$val" == *"replace-with"* ]]; then
    echo "ERROR: Production env var $req is missing or still uses a placeholder/localhost value." >&2
    exit 1
  fi
done

docker compose -f "$COMPOSE_DIR/docker-compose.yml" --env-file "$ENV_FILE" up -d --build

echo "Waiting for API health on https://${KAVACH_DOMAIN}/api/v1/health ..."
for _ in $(seq 1 30); do
  if curl -fsS "https://${KAVACH_DOMAIN}/api/v1/health" >/dev/null 2>&1; then
    echo "KAVACH API is healthy at https://${KAVACH_DOMAIN}/api/v1/health"
    exit 0
  fi
  sleep 2
done

echo "WARNING: Containers started, but https://${KAVACH_DOMAIN}/api/v1/health did not respond within 60s." >&2
exit 1
