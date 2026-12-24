#!/bin/bash
#
# Install, remove or inspect the RemoteXPC tunnel LaunchDaemon used by the
# native iOS 27+ screen stream.
#
# The tunnel needs root for its TUN interface, so it runs as a system
# LaunchDaemon. Its code is installed into a root-owned directory (pinned to
# the appium-ios-remotexpc version in package.json) instead of running from
# the user-writable Mercury runtime. Mercury's ios-tunnel-daemon.mjs runs the
# tunnel script and recreates the tunnels when a device worker finds one stale.
# It also runs ios-tunnel-appletv.mjs, which opens tunnels to Apple TVs over the
# network once they are paired.
#
# Usage: mercury ios-tunnel [install|uninstall|status|ensure|pair-tv [name]]
#
# `ensure` runs on every iOS provider deploy (install, update, ios-auto): it
# installs the tunnel, or updates it to the pinned version, when needed.
#
# `pair-tv` pairs an Apple TV with tvOS 27 or later, once per TV. Its tunnel
# needs this pairing in addition to the one in Xcode.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
LABEL="com.mercury.ios-tunnel"
PROVIDER_LABEL="com.mercury.ios-provider"
PLIST_PATH="/Library/LaunchDaemons/${LABEL}.plist"
TUNNEL_DIR="/Library/Application Support/Mercury/ios-tunnel"
LOG_PATH="/Library/Logs/mercury-ios-tunnel.log"
DAEMON_SOURCE="$SCRIPT_DIR/ios-tunnel-daemon.mjs"
DAEMON_PATH="${TUNNEL_DIR}/mercury-tunnel-daemon.mjs"
APPLE_TV_SOURCE="$SCRIPT_DIR/ios-tunnel-appletv.mjs"
APPLE_TV_PATH="${TUNNEL_DIR}/mercury-appletv-tunnel.mjs"
REGISTRY_URL="http://127.0.0.1:42314/remotexpc/tunnels"

usage() {
  echo "Usage: mercury ios-tunnel [install|uninstall|status|ensure|pair-tv [name]]"
}

# The appium-ios-remotexpc version Mercury pins, and the one the tunnel runs.
wanted_version() {
  node -p "require(process.argv[1]).optionalDependencies?.['appium-ios-remotexpc'] ?? ''" \
    "$PROJECT_DIR/package.json" 2>/dev/null || true
}

installed_version() {
  node -p "require(process.argv[1]).version" \
    "$TUNNEL_DIR/node_modules/appium-ios-remotexpc/package.json" 2>/dev/null || true
}

registry_running() {
  curl -fsS --max-time 2 "$REGISTRY_URL" >/dev/null 2>&1
}

# sudo can ask for a password only with a terminal (an install piped from curl
# still has one), not under launchd or CI.
can_use_sudo() {
  sudo -n true 2>/dev/null || { : </dev/tty; } 2>/dev/null
}

tunnel_status() {
  if [[ ! -f "$PLIST_PATH" ]]; then
    echo "iOS tunnel: not installed (run 'mercury ios-tunnel install')"
    return 1
  fi
  local tunnels
  if tunnels="$(curl -fsS --max-time 5 "$REGISTRY_URL" 2>/dev/null)"; then
    echo "iOS tunnel: running"
    node -e '
      const registry = JSON.parse(process.argv[1])
      const tunnels = Object.values(registry.tunnels || registry || {})
        .filter(t => Object.keys(t.services || {}).length)
      console.log(`Tunnels: ${tunnels.length}`)
      for (const t of tunnels) console.log(`  ${t.udid} ${t.address}${t.connectionType === "WiFi" ? " (Apple TV)" : ""}`)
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
  local node_bin version own_node
  node_bin="$(command -v node || true)"
  # Mercury's own Node.js when it is installed. mercuryctl.sh and the update put it first in PATH.
  # Started by hand, the daemon would keep the Node.js of that shell, and a Homebrew upgrade would
  # change it under the tunnel.
  own_node="${MERCURY_HOME:-$HOME/.mercury-farm}/node"
  if [[ "$node_bin" != "$own_node/"* && -x "$own_node/current/bin/node" ]]; then
    node_bin="$own_node/current/bin/node"
  fi
  if [[ -z "$node_bin" ]]; then
    echo "Node.js is required. Install Mercury's own: bash \"$PROJECT_DIR/scripts/node-runtime.sh\" install" >&2
    exit 1
  fi
  if ! "$node_bin" -e '
    const [major, minor] = process.versions.node.split(".").map(Number)
    process.exit((major === 22 && minor >= 22) || (major === 24 && minor >= 15) || major >= 26 ? 0 : 1)
  '; then
    echo "The iOS tunnel needs Node.js 22.22+, 24.15+ or 26+ (found $("$node_bin" -v))." >&2
    exit 1
  fi
  version="$(wanted_version)"
  if [[ -z "$version" ]]; then
    echo "package.json does not pin appium-ios-remotexpc." >&2
    exit 1
  fi

  echo "Installing appium-ios-remotexpc@${version} into ${TUNNEL_DIR} (requires sudo)..."
  sudo mkdir -p "$TUNNEL_DIR"
  sudo "$node_bin" "$(dirname "$node_bin")/npm" install \
    --prefix "$TUNNEL_DIR" \
    --cache "$TUNNEL_DIR/.npm-cache" \
    --no-audit --no-fund --omit=dev --save-exact --loglevel=error \
    "appium-ios-remotexpc@${version}" >/dev/null
  sudo install -m 644 -o root -g wheel "$DAEMON_SOURCE" "$DAEMON_PATH"
  sudo install -m 644 -o root -g wheel "$APPLE_TV_SOURCE" "$APPLE_TV_PATH"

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
    <string>${DAEMON_PATH}</string>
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

  <!-- Without a type launchd runs the job below every app (priority 20 instead of 31). Every picture
       of a device's screen passes through this tunnel: on a busy Mac it would arrive late. -->
  <key>ProcessType</key>
  <string>Interactive</string>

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
  # bootout returns before a running daemon has exited; bootstrapping it again
  # meanwhile fails with "Bootstrap failed: 5: Input/output error".
  for _ in $(seq 1 30); do
    sudo launchctl print "system/${LABEL}" >/dev/null 2>&1 || break
    sleep 1
  done
  sudo launchctl bootstrap system "$PLIST_PATH"

  echo "Waiting for the tunnel registry..."
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 2 "$REGISTRY_URL" >/dev/null 2>&1; then
      tunnel_status
      # Device workers that started without the tunnel pick it up on restart.
      if launchctl print "gui/$(id -u)/${PROVIDER_LABEL}" >/dev/null 2>&1; then
        echo "Restarting the iOS provider to use the native screen stream..."
        launchctl kickstart -k "gui/$(id -u)/${PROVIDER_LABEL}" || true
      fi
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
  echo "iOS tunnel removed. iOS 27+ and tvOS 27+ devices show no screen without it."
}

# Installs or updates the tunnel when it is missing, outdated or not running.
# Never fails: Mercury goes on without the tunnel, but iOS 27+ devices then show no screen.
ensure_tunnel() {
  if [[ "$(uname -s)" != "Darwin" ]]; then
    return 0
  fi
  local wanted installed reason
  wanted="$(wanted_version)"
  if [[ -z "$wanted" ]]; then
    return 0
  fi
  installed="$(installed_version)"
  if [[ -z "$installed" ]]; then
    reason="is not installed"
  elif [[ "$installed" != "$wanted" ]]; then
    reason="runs appium-ios-remotexpc ${installed}, Mercury needs ${wanted}"
  elif ! cmp -s "$DAEMON_SOURCE" "$DAEMON_PATH" || ! cmp -s "$APPLE_TV_SOURCE" "$APPLE_TV_PATH"; then
    reason="needs Mercury's updated tunnel daemon"
  elif [[ ! -f "$PLIST_PATH" ]] || ! registry_running; then
    reason="is not running"
  elif ! grep -q '<key>ProcessType</key>' "$PLIST_PATH"; then
    # Installed before the type was set: its screens fall behind on a busy Mac.
    reason="runs below the priority of an app"
  else
    echo "iOS tunnel: up to date (appium-ios-remotexpc ${installed})"
    return 0
  fi

  echo "The iOS tunnel ${reason}. iOS 27+ devices need it for the native screen stream."
  local until_then="iOS 27+ and tvOS 27+ devices show no screen"
  if registry_running; then
    until_then="the installed one keeps running"
  fi
  if ! can_use_sudo; then
    echo "WARNING: Installing it needs sudo. Run 'mercury ios-tunnel install' in a terminal;" >&2
    echo "         until then ${until_then}." >&2
    return 0
  fi
  echo "Installing it now (sudo may ask for your password)..."
  # A separate process, so set -e still stops the install at the first failure.
  if ! /bin/bash "$SCRIPT_DIR/ios-tunnel.sh" install; then
    echo "WARNING: The iOS tunnel could not be installed. Run 'mercury ios-tunnel install' to retry;" >&2
    echo "         until then iOS 27+ and tvOS 27+ devices show no screen." >&2
  fi
  return 0
}

# Runs as the user, in whose home the LaunchDaemon looks for the pairing.
pair_tv() {
  if [[ ! -f "$APPLE_TV_PATH" ]]; then
    echo "The iOS tunnel is not installed or outdated. Run 'mercury ios-tunnel install' first." >&2
    exit 1
  fi
  # The pairing contains a private key.
  umask 077
  node "$APPLE_TV_PATH" pair "$@"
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
  ensure)
    ensure_tunnel
    ;;
  pair-tv)
    shift
    pair_tv "$@"
    ;;
  -h|--help|help)
    usage
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
