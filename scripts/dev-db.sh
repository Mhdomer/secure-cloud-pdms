#!/usr/bin/env bash
set -euo pipefail

# On-demand local PostgreSQL manager for Secure Cloud PDMS (Alamin Clinic).
# Uses --restart no so the container NEVER runs in the background after `down`
# or after a reboot (0 MB RAM / 0% CPU when stopped), while persisting data in
# the named Docker volume `pdms_pgdata`.

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${REPO_ROOT}/src/backend/.env"
CONTAINER_NAME="pdms-local-db"
VOLUME_NAME="pdms_pgdata"
IMAGE="postgres:16-alpine"

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: ${ENV_FILE} not found. Copy src/backend/.env.example to src/backend/.env first." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-pdms}"
PG_SUPERUSER="${MIGRATION_DB_USER:-postgres}"
PG_SUPERUSER_PW="${MIGRATION_DB_PASSWORD:-}"

if [ -z "$PG_SUPERUSER_PW" ]; then
  echo "ERROR: MIGRATION_DB_PASSWORD must be set in src/backend/.env." >&2
  exit 1
fi

wait_ready() {
  for _ in $(seq 1 30); do
    # Check TCP (-h 127.0.0.1), not Unix socket: during first-run initdb,
    # postgres opens a temporary Unix-socket-only server and restarts before
    # listening on TCP.
    if docker exec "$CONTAINER_NAME" pg_isready -h 127.0.0.1 -p 5432 -U "$PG_SUPERUSER" -d "$DB_NAME" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  echo "ERROR: ${CONTAINER_NAME} did not become ready within 30s." >&2
  return 1
}

cmd_up() {
  if docker ps --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
    echo "${CONTAINER_NAME} is already running on 127.0.0.1:${DB_PORT}."
  elif docker ps -a --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
    docker start "$CONTAINER_NAME" >/dev/null
    echo "Started existing ${CONTAINER_NAME} on 127.0.0.1:${DB_PORT}."
  else
    docker run -d \
      --name "$CONTAINER_NAME" \
      --restart no \
      -e POSTGRES_DB="$DB_NAME" \
      -e POSTGRES_USER="$PG_SUPERUSER" \
      -e POSTGRES_PASSWORD="$PG_SUPERUSER_PW" \
      -v "${VOLUME_NAME}:/var/lib/postgresql/data" \
      -p "127.0.0.1:${DB_PORT}:5432" \
      "$IMAGE" >/dev/null
    echo "Created and started ${CONTAINER_NAME} on 127.0.0.1:${DB_PORT} (volume: ${VOLUME_NAME})."
  fi

  wait_ready
  node "${REPO_ROOT}/src/backend/scripts/seed-local-dev.js" "$@"
}

cmd_down() {
  if docker ps --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
    docker stop "$CONTAINER_NAME" >/dev/null
    echo "Stopped ${CONTAINER_NAME} (0 MB RAM; data preserved in volume ${VOLUME_NAME})."
  else
    echo "${CONTAINER_NAME} is already stopped."
  fi
}

cmd_status() {
  if docker ps --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
    docker stats --no-stream --format "RUNNING: {{.Name}} | CPU: {{.CPUPerc}} | Mem: {{.MemUsage}}" "$CONTAINER_NAME"
  elif docker ps -a --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
    echo "STOPPED: ${CONTAINER_NAME} (0 MB RAM; run 'bash scripts/dev-db.sh up' to start)"
  else
    echo "NOT CREATED: ${CONTAINER_NAME} (run 'bash scripts/dev-db.sh up' to initialize)"
  fi
}

cmd_seed() {
  if ! docker ps --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
    echo "ERROR: ${CONTAINER_NAME} is not running. Run 'bash scripts/dev-db.sh up' first." >&2
    exit 1
  fi
  node "${REPO_ROOT}/src/backend/scripts/seed-local-dev.js" "$@"
}

cmd_reset() {
  docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
  docker volume rm "$VOLUME_NAME" >/dev/null 2>&1 || true
  echo "Removed ${CONTAINER_NAME} and volume ${VOLUME_NAME}. Rebuilding fresh..."
  cmd_up --rotate
}

case "${1:-status}" in
  up)     shift; cmd_up "$@" ;;
  down)   cmd_down ;;
  status) cmd_status ;;
  seed)   shift; cmd_seed "$@" ;;
  reset)  cmd_reset ;;
  *)
    echo "Usage: bash scripts/dev-db.sh {up|down|status|seed [--rotate]|reset}" >&2
    exit 1
    ;;
esac
