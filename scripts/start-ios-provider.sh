#!/bin/bash
# Mercury iOS Provider - Host-native launcher
# This must run on the Mac host (not inside Docker) because it needs Xcode tools.

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# Run on the Node.js Mercury installs (scripts/node-runtime.sh), not whatever
# Homebrew has: the runtime's native modules are built for that version.
MERCURY_NODE_BIN="${MERCURY_HOME:-$HOME/.mercury-farm}/node/current/bin"
if [ -x "$MERCURY_NODE_BIN/node" ]; then
  export PATH="$MERCURY_NODE_BIN:$PATH"
else
  echo "WARNING: Mercury's Node.js is missing; using $(command -v node || echo none). Run: ~/.mercury-farm/mercury ios-auto" >&2
fi

# Keep MERCURY_DOMAIN aligned with current LAN IP unless manual mode is enabled.
if [ -f "$PROJECT_DIR/scripts/auto-configure-network.sh" ]; then
  /bin/bash "$PROJECT_DIR/scripts/auto-configure-network.sh" >/dev/null || true
fi

# Load shared env files if present so iOS provider uses the same values as Docker services.
if [ -f "$PROJECT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$PROJECT_DIR/.env"
  set +a
fi

if [ -f "$PROJECT_DIR/scripts/variables.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$PROJECT_DIR/scripts/variables.env"
  set +a
fi

# Host-local WDA signing settings. This file is intentionally gitignored.
# Release workspaces are replaced on update, so fall back to the install root.
IOS_PROVIDER_ENV="$PROJECT_DIR/.ios-provider.env"
if [ ! -f "$IOS_PROVIDER_ENV" ]; then
  IOS_PROVIDER_ENV="${MERCURY_HOME:-$HOME/.mercury-farm}/.ios-provider.env"
fi
if [ -f "$IOS_PROVIDER_ENV" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$IOS_PROVIDER_ENV"
  set +a
fi

export MERCURY_SECRET="${MERCURY_SECRET:-nosecret}"
export MERCURY_DOMAIN="${MERCURY_DOMAIN:-localhost}"
export MERCURY_PORT="${MERCURY_PORT:-443}"
# WebRTC ICE candidates must advertise an address reachable by the browser.
# Default to the same auto-configured host used by Mercury's public URLs while
# still allowing NAT deployments to override it with a dedicated address.
export SCREEN_WEBRTC_PUBLIC_IP="${SCREEN_WEBRTC_PUBLIC_IP:-$MERCURY_DOMAIN}"
export IOS_DISABLE_ESP32="${IOS_DISABLE_ESP32:-1}"
export IOS_TOUCH_ACTION_TIMEOUT_MS="${IOS_TOUCH_ACTION_TIMEOUT_MS:-20000}"
export IOS_WDA_REQUEST_TIMEOUT_MS="${IOS_WDA_REQUEST_TIMEOUT_MS:-12000}"
export IOS_WDA_SESSION_TIMEOUT_MS="${IOS_WDA_SESSION_TIMEOUT_MS:-20000}"
export IOS_TYPE_KEY_DELAY_MS="${IOS_TYPE_KEY_DELAY_MS:-80}"
export IOS_WDA_MJPEG_QUALITY="${IOS_WDA_MJPEG_QUALITY:-5}"
export IOS_WDA_MJPEG_SCALING="${IOS_WDA_MJPEG_SCALING:-50}"
export IOS_WDA_DEVELOPMENT_TEAM="${IOS_WDA_DEVELOPMENT_TEAM:-}"
export IOS_WDA_BUNDLE_ID="${IOS_WDA_BUNDLE_ID:-}"
export IOS_WDA_LEAN_MODE="${IOS_WDA_LEAN_MODE:-1}"
export IOS_WDA_TREE_CACHE_MS="${IOS_WDA_TREE_CACHE_MS:-500}"
export IOS_WDA_WAIT_FOR_IDLE_TIMEOUT="${IOS_WDA_WAIT_FOR_IDLE_TIMEOUT:-0}"
export IOS_WDA_ANIMATION_COOLOFF_TIMEOUT="${IOS_WDA_ANIMATION_COOLOFF_TIMEOUT:-0.0}"
export IOS_WDA_ELEMENT_RESPONSE_ATTRIBUTES="${IOS_WDA_ELEMENT_RESPONSE_ATTRIBUTES:-type,label,name,enabled,visible,rect}"
export IOS_ACTION_TIMEOUT_RECOVERY_THRESHOLD="${IOS_ACTION_TIMEOUT_RECOVERY_THRESHOLD:-3}"
export IOS_TOUCH_RECOVERY_COOLDOWN_MS="${IOS_TOUCH_RECOVERY_COOLDOWN_MS:-12000}"
export MONGODB_PORT_27017_TCP="mongodb://127.0.0.1:27017"
export MONGODB_PORT_27017_TCP_ADDR="127.0.0.1"

# Optional sharding: each shard uses a different block to avoid port overlap.
# Set IOS_PROVIDER_SHARD=0,1,2...
IOS_PROVIDER_SHARD="${IOS_PROVIDER_SHARD:-0}"
IOS_PORT_STRIDE="${IOS_PORT_STRIDE:-1000}"

# Provider identity
IOS_PROVIDER_NAME="${IOS_PROVIDER_NAME:-mercury-ios-provider}"

# Base ranges (max is exclusive on mercury side).
IOS_PORT_RANGE_MIN="${IOS_PORT_RANGE_MIN:-28100}"
IOS_PORT_RANGE_MAX="${IOS_PORT_RANGE_MAX:-28300}"
IOS_WDA_RANGE_MIN="${IOS_WDA_RANGE_MIN:-28300}"
IOS_WDA_RANGE_MAX="${IOS_WDA_RANGE_MAX:-28500}"
IOS_SCREEN_WS_RANGE_MIN="${IOS_SCREEN_WS_RANGE_MIN:-28500}"
IOS_SCREEN_WS_RANGE_MAX="${IOS_SCREEN_WS_RANGE_MAX:-28700}"

if ! [[ "$IOS_PROVIDER_SHARD" =~ ^[0-9]+$ ]]; then
  echo "ERROR: IOS_PROVIDER_SHARD must be a non-negative integer. Got: $IOS_PROVIDER_SHARD" >&2
  exit 1
fi

if ! [[ "$IOS_PORT_STRIDE" =~ ^[0-9]+$ ]] || [ "$IOS_PORT_STRIDE" -le 0 ]; then
  echo "ERROR: IOS_PORT_STRIDE must be a positive integer. Got: $IOS_PORT_STRIDE" >&2
  exit 1
fi

SHARD_OFFSET=$((IOS_PROVIDER_SHARD * IOS_PORT_STRIDE))

if [ "$IOS_PROVIDER_SHARD" -gt 0 ] && [ "$IOS_PROVIDER_NAME" = "mercury-ios-provider" ]; then
  IOS_PROVIDER_NAME="mercury-ios-provider-${IOS_PROVIDER_SHARD}"
fi

IOS_EFFECTIVE_PORT_RANGE_MIN=$((IOS_PORT_RANGE_MIN + SHARD_OFFSET))
IOS_EFFECTIVE_PORT_RANGE_MAX=$((IOS_PORT_RANGE_MAX + SHARD_OFFSET))
IOS_EFFECTIVE_WDA_RANGE_MIN=$((IOS_WDA_RANGE_MIN + SHARD_OFFSET))
IOS_EFFECTIVE_WDA_RANGE_MAX=$((IOS_WDA_RANGE_MAX + SHARD_OFFSET))
IOS_EFFECTIVE_SCREEN_WS_RANGE_MIN=$((IOS_SCREEN_WS_RANGE_MIN + SHARD_OFFSET))
IOS_EFFECTIVE_SCREEN_WS_RANGE_MAX=$((IOS_SCREEN_WS_RANGE_MAX + SHARD_OFFSET))

cd "$PROJECT_DIR"

NATIVE_DIR="${MERCURY_HOME:-$HOME/.mercury-farm}/native"
export IOS_IDB_COMPANION="${IOS_IDB_COMPANION:-$NATIVE_DIR/idb_companion}"
export IOS_FAST_INPUT="${IOS_FAST_INPUT:-$NATIVE_DIR/fastinput-helper}"
ALLOW_SIMULATORS="${IOS_ALLOW_SIMULATORS:-0}"
if [[ -z "${IOS_ALLOW_SIMULATORS:-}" && -z "${IOS_SERIALS:-}" && -x "$IOS_IDB_COMPANION" ]]; then
  ALLOW_SIMULATORS=1
fi
if [[ "$ALLOW_SIMULATORS" == 1 && ! -x "$IOS_IDB_COMPANION" ]]; then
  echo "Simulator control unavailable. Run bash scripts/install-ios-native.sh idb" >&2
fi
if [[ ! -x "$IOS_FAST_INPUT" ]]; then
  echo "Physical input unavailable. Run bash scripts/install-ios-native.sh fastinput" >&2
fi

# Physical device filter only applies in physical-only mode.
IOS_SERIAL_ARGS=()
if [ "$ALLOW_SIMULATORS" = "0" ]; then
  if [ -n "${IOS_SERIALS:-}" ]; then
    IFS=',' read -r -a IOS_SERIAL_ARGS <<< "$IOS_SERIALS"
  elif command -v idevice_id >/dev/null 2>&1; then
    while IFS= read -r serial; do
      [ -n "$serial" ] && IOS_SERIAL_ARGS+=("$serial")
    done < <(idevice_id -l 2>/dev/null || true)
  fi
fi

# Every shard sees the same network, so the first one takes the Apple TVs.
if [ "$IOS_PROVIDER_SHARD" -gt 0 ]; then
  IOS_APPLE_TVS=""
fi

echo "Starting Mercury iOS Provider..."
echo "  Provider: ${IOS_PROVIDER_NAME}"
echo "  Shard: ${IOS_PROVIDER_SHARD} (offset: ${SHARD_OFFSET})"
echo "  Domain: ${MERCURY_DOMAIN}:${MERCURY_PORT}"
echo "  Simulators: ${ALLOW_SIMULATORS} (Meta idb). iOS 27+: RemoteXPC + Fast Input. Older iOS and automation: WebDriverAgent."
echo "  Apple TVs on the network: ${IOS_APPLE_TVS:-none}"
echo "  WDA signing team: ${IOS_WDA_DEVELOPMENT_TEAM:-auto/not configured}"
echo "  H.264/WebRTC: ${SCREEN_WEBRTC_ENABLED:-true} (${SCREEN_WEBRTC_BITRATE:-1500000} bps, max ${SCREEN_WEBRTC_MAX_SIZE:-1280}px)"
echo "  WebRTC advertised IP: ${SCREEN_WEBRTC_PUBLIC_IP}"
echo "  Action timeout recovery threshold: ${IOS_ACTION_TIMEOUT_RECOVERY_THRESHOLD}"
echo "  Touch recovery cooldown: ${IOS_TOUCH_RECOVERY_COOLDOWN_MS}ms"
echo "  Port ranges:"
echo "    port-range: ${IOS_EFFECTIVE_PORT_RANGE_MIN}-${IOS_EFFECTIVE_PORT_RANGE_MAX}"
echo "    wda-range: ${IOS_EFFECTIVE_WDA_RANGE_MIN}-${IOS_EFFECTIVE_WDA_RANGE_MAX}"
echo "    screen-ws-range: ${IOS_EFFECTIVE_SCREEN_WS_RANGE_MIN}-${IOS_EFFECTIVE_SCREEN_WS_RANGE_MAX}"

ios_provider_args=(
  ./node_modules/.bin/tsx ./bin/mercury.mjs ios-provider
  --provider "${IOS_PROVIDER_NAME}"
  --public-ip "$MERCURY_DOMAIN"
  --port-range-min "${IOS_EFFECTIVE_PORT_RANGE_MIN}"
  --port-range-max "${IOS_EFFECTIVE_PORT_RANGE_MAX}"
  --wda-range-min "${IOS_EFFECTIVE_WDA_RANGE_MIN}"
  --wda-range-max "${IOS_EFFECTIVE_WDA_RANGE_MAX}"
  --screen-ws-range-min "${IOS_EFFECTIVE_SCREEN_WS_RANGE_MIN}"
  --screen-ws-range-max "${IOS_EFFECTIVE_SCREEN_WS_RANGE_MAX}"
  --connect-sub tcp://127.0.0.1:7250
  --connect-push tcp://127.0.0.1:7270
  --storage-url http://localhost:7100/
  --screen-jpeg-quality "${SCREEN_JPEG_QUALITY:-15}"
  --screen-frame-rate "${IOS_SCREEN_FRAME_RATE:-30}"
  --screen-mirror-frame-rate "${IOS_SCREEN_MIRROR_FRAME_RATE:-60}"
  --screen-webrtc "${SCREEN_WEBRTC_ENABLED:-true}"
  --screen-webrtc-bitrate "${SCREEN_WEBRTC_BITRATE:-1500000}"
  --screen-webrtc-max-size "${SCREEN_WEBRTC_MAX_SIZE:-1280}"
  --screen-webrtc-ice-servers "${SCREEN_WEBRTC_ICE_SERVERS:-[]}"
  --screen-webrtc-public-ip "${SCREEN_WEBRTC_PUBLIC_IP}"
  --screen-webrtc-port-min "${IOS_SCREEN_WEBRTC_PORT_MIN:-13101}"
  --screen-webrtc-port-max "${IOS_SCREEN_WEBRTC_PORT_MAX:-13200}"
  --screen-webrtc-timeout "${SCREEN_WEBRTC_TIMEOUT:-8000}"
  --screen-ping-interval 60000
  --apple-tvs "${IOS_APPLE_TVS:-}"
  --screen-ws-url-pattern "wss://${MERCURY_DOMAIN}:${MERCURY_PORT}/d/${IOS_PROVIDER_NAME}/<%= publicPort %>/"
  --host 0.0.0.0
  --secret "$MERCURY_SECRET"
)

if [ "$ALLOW_SIMULATORS" = "1" ]; then
  ios_provider_args+=(--allow-simulators)
fi

ios_provider_args+=("${IOS_SERIAL_ARGS[@]}")

exec "${ios_provider_args[@]}"
