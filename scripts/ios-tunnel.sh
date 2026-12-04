#!/bin/bash
#
# Install, remove or inspect the RemoteXPC tunnel LaunchDaemon used by the
# native iOS 27+ screen stream.
#
# The tunnel needs root for its TUN interface, so it runs as a system
# LaunchDaemon. Its code is installed into a root-owned directory (pinned to
# the appium-ios-remotexpc version in package.json) instead of running from
# the user-writable Mercury runtime.
#
# Usage: mercury ios-tunnel [install|uninstall|status]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
LABEL="com.mercury.ios-tunnel"
PLIST_PATH="/Library/LaunchDaemons/${LABEL}.plist"
TUNNEL_DIR="/Library/Application Support/Mercury/ios-tunnel"
LOG_PATH="/Library/Logs/mercury-ios-tunnel.log"
REGISTRY_URL="http://127.0.0.1:42314/remotexpc/tunnels"

usage() {
  echo "Usage: mercury ios-tunnel [install|uninstall|status]"
}

tunnel_status() {
  if ! sudo launchctl print "system/${LABEL}" >/dev/null 2>&1; then
    echo "iOS tunnel: not installed (run 'mercury ios-tunnel install')"
    return 1
  fi
  local tunnels
  if tunnels="$(curl -fsS --max-time 5 "$REGISTRY_URL" 2>/dev/null)"; then
    echo "iOS tunnel: running"
    node -e '
      const registry = JSON.parse(process.argv[1])
      const tunnels = Object.values(registry.tunnels || registry || {})
      console.log(`Tunnels: ${tunnels.length}`)
      for (const t of tunnels) console.log(`  ${t.udid} ${t.address}`)
    ' "$tunnels" 2>/dev/null || true
  else
    echo "iOS tunnel: installed, registry not reachable yet (log: ${LOG_PATH})"
    return 1
  fi
}

install_tunnel() {
  if [[ "$(uname -s)" != "Darwin" ]]; then
    echo "The iOS tunnel is only supported on macOS." >&2
    exit 1
  fi
  local node_bin version
  node_bin="$(command -v node || true)"
  if [[ -z "$node_bin" ]]; then
    echo "Node.js is required. Install it with: brew install node" >&2
    exit 1
  fi
  if ! "$node_bin" -e '
    const [major, minor] = process.versions.node.split(".").map(Number)
    process.exit((major === 22 && minor >= 22) || (major === 24 && minor >= 15) || major >= 26 ? 0 : 1)
  '; then
    echo "The iOS tunnel needs Node.js 22.22+, 24.15+ or 26+ (found $("$node_bin" -v))." >&2
    exit 1
  fi
  version="$("$node_bin" -p "require(process.argv[1]).optionalDependencies['appium-ios-remotexpc']" \
    "$PROJECT_DIR/package.json")"

  echo "Installing appium-ios-remotexpc@${version} into ${TUNNEL_DIR} (requires sudo)..."
  sudo mkdir -p "$TUNNEL_DIR"
  sudo "$node_bin" "$(dirname "$node_bin")/npm" install \
    --prefix "$TUNNEL_DIR" \
    --cache "$TUNNEL_DIR/.npm-cache" \
    --no-audit --no-fund --omit=dev --save-exact --loglevel=error \
    "appium-ios-remotexpc@${version}" >/dev/null

  # The tunnel stores its registry port under HOME; pointing HOME at this user
  # lets the provider, which runs as this user, find the registry.
  local plist
  plist="$(mktemp)"
  cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>

  <key>ProgramArguments</key>
  <array>
    <string>${node_bin}</string>
    <string>${TUNNEL_DIR}/node_modules/appium-ios-remotexpc/scripts/tunnel-creation.mjs</string>
    <string>--watch-devices</string>
  </array>

  <key>WorkingDirectory</key>
  <string>${TUNNEL_DIR}</string>

  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>${HOME}</string>
    <key>PATH</key>
    <string>$(dirname "$node_bin"):/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>

  <key>RunAtLoad</key>
  <true/>

  <key>KeepAlive</key>
  <true/>

  <key>ThrottleInterval</key>
  <integer>10</integer>

  <key>StandardOutPath</key>
  <string>${LOG_PATH}</string>

  <key>StandardErrorPath</key>
  <string>${LOG_PATH}</string>
</dict>
</plist>
PLIST
  sudo install -m 644 -o root -g wheel "$plist" "$PLIST_PATH"
  rm -f "$plist"

  sudo launchctl bootout "system/${LABEL}" >/dev/null 2>&1 || true
  sudo launchctl bootstrap system "$PLIST_PATH"

  echo "Waiting for the tunnel registry..."
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 2 "$REGISTRY_URL" >/dev/null 2>&1; then
      tunnel_status
      echo "Restart the iOS provider to use the native screen stream: mercury ios-auto"
      return 0
    fi
    sleep 2
  done
  echo "The tunnel did not start within 60 s. Check ${LOG_PATH}." >&2
  exit 1
}

uninstall_tunnel() {
  sudo launchctl bootout "system/${LABEL}" >/dev/null 2>&1 || true
  sudo rm -f "$PLIST_PATH"
  sudo rm -rf "$TUNNEL_DIR"
  echo "iOS tunnel removed. iOS 27 devices fall back to WDA MJPEG screen capture."
}

case "${1:-status}" in
  install)
    install_tunnel
    ;;
  uninstall)
    uninstall_tunnel
    ;;
  status)
    tunnel_status
    ;;
  -h|--help|help)
    usage
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
