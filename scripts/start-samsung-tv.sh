#!/bin/bash
# Mercury Samsung TV - Host-native launcher
# Runs on the Mac, not inside Docker, because it needs Samsung's sdb tool from
# Tizen Studio. docs/smart-tv-tizen.md explains how to prepare the TV.
#
# Usage: mercury samsung-tv <address of the TV>

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

TV_HOST="${1:-}"
if [[ $# -ne 1 || ! "$TV_HOST" =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ ]]; then
  echo "Usage: mercury samsung-tv <address of the TV>, for example 192.168.1.60" >&2
  exit 2
fi

# Run on the Node.js Mercury installs (scripts/node-runtime.sh), as the iOS provider does.
MERCURY_NODE_BIN="${MERCURY_HOME:-$HOME/.mercury-farm}/node/current/bin"
if [[ -x "$MERCURY_NODE_BIN/node" ]]; then
  export PATH="$MERCURY_NODE_BIN:$PATH"
fi

for env_file in "$PROJECT_DIR/.env" "$PROJECT_DIR/scripts/variables.env"; do
  if [[ -f "$env_file" ]]; then
    set -a
    # shellcheck disable=SC1090
    . "$env_file"
    set +a
  fi
done
MERCURY_DOMAIN="${MERCURY_DOMAIN:-localhost}"
MERCURY_PORT="${MERCURY_PORT:-443}"

port_in_use() {
  nc -z 127.0.0.1 "$1" >/dev/null 2>&1
}

cd "$PROJECT_DIR"
trap 'exit 130' INT TERM

# The worker ends when the TV is switched off and cannot start while it is, so
# keep trying: the TV comes back to Mercury when it is on again.
while true; do
  # Each TV takes three ports of this Mac, from the block the iOS provider leaves free.
  port=28700
  while port_in_use "$port" || port_in_use $((port + 1)) || port_in_use $((port + 2)); do
    port=$((port + 3))
  done

  # The page reaches the worker through the web server's rule for providers on the Mac.
  node ./bin/mercury.mjs tizen-device \
    --provider mercury-samsung-tv \
    --device-host "$TV_HOST" \
    --public-ip "$MERCURY_DOMAIN" \
    --public-port "$port" \
    --connect-port $((port + 1)) \
    --app-inspect-port $((port + 2)) \
    --update-ws-url-pattern "wss://${MERCURY_DOMAIN}:${MERCURY_PORT}/d/mercury-ios-provider-tv/<%= publicPort %>/" \
    --storage-url http://localhost:7100/ \
    --connect-sub tcp://127.0.0.1:7250 \
    --connect-push tcp://127.0.0.1:7270 || true

  echo "Trying ${TV_HOST} again in 15 seconds. Press Ctrl-C to stop."
  sleep 15
done
