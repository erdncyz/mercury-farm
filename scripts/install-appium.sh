#!/bin/bash
# Installs or updates the Mercury-managed Appium server used by the Appium Inspector
# tab, and keeps it running with launchd. Never run with sudo.
#   install-appium.sh              install or update, then (re)start
#   install-appium.sh --uninstall  stop and remove the launch agent (keeps APPIUM_HOME)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APPIUM_HOME="${APPIUM_HOME:-${MERCURY_HOME:-$HOME/.mercury-farm}/appium}"
LABEL="com.mercury.appium"
PLIST_PATH="$HOME/Library/LaunchAgents/${LABEL}.plist"
USER_UID="$(id -u)"

APPIUM_VERSION="4.1.0"
XCUITEST_DRIVER_VERSION="13.13.1"
UIAUTOMATOR2_DRIVER_VERSION="10.12.0"
INSPECTOR_PLUGIN_VERSION="2026.12.1"

if [ "$(id -u)" -eq 0 ]; then
  echo "Run without sudo: Appium and its launch agent belong to the logged-in user." >&2
  exit 1
fi

if [ "${1:-}" = "--uninstall" ]; then
  launchctl bootout "gui/${USER_UID}/${LABEL}" >/dev/null 2>&1 || true
  rm -f "$PLIST_PATH"
  echo "Removed ${LABEL}. Appium files remain in $APPIUM_HOME."
  exit 0
fi

for node_dir in "${MERCURY_HOME:-$HOME/.mercury-farm}/node/current/bin" /opt/homebrew/bin /usr/local/bin; do
  if [ -x "$node_dir/node" ]; then
    export PATH="$node_dir:$PATH"
    break
  fi
done
command -v npm >/dev/null || { echo "Node.js 26 with npm is required. Install it: bash \"$ROOT/scripts/node-runtime.sh\" install" >&2; exit 1; }

mkdir -p "$APPIUM_HOME"
cd "$APPIUM_HOME"
[ -f package.json ] || printf '{\n  "private": true\n}\n' > package.json

# Appium registers the drivers and plugins listed in APPIUM_HOME/package.json.
# install-links copies Mercury's plugin, so later workspace changes need a rerun. As a
# setting of this folder it also holds for "appium driver update": the plugin would become
# a link there, which does not find Appium's packages, and no Android session would start.
printf 'install-links=true\n' > .npmrc
# npm keeps a copied plugin whose version did not change; drop it so every
# release installs its own plugin code.
rm -rf "$APPIUM_HOME/node_modules/mercury-appium-plugin"
echo "Installing Appium ${APPIUM_VERSION} into $APPIUM_HOME..."
npm install --save-exact --no-audit --no-fund \
  "appium@${APPIUM_VERSION}" \
  "appium-xcuitest-driver@${XCUITEST_DRIVER_VERSION}" \
  "appium-uiautomator2-driver@${UIAUTOMATOR2_DRIVER_VERSION}" \
  "appium-inspector-plugin@${INSPECTOR_PLUGIN_VERSION}" \
  "$ROOT/lib/appium-plugin"
install -m 755 "$ROOT/scripts/start-appium.sh" "$APPIUM_HOME/start-appium.sh"
install -m 755 "$ROOT/scripts/android-toolchain.sh" "$APPIUM_HOME/android-toolchain.sh"

# Android tests through Mercury's Appium need Java 17 and the Android SDK.
# Install them here so nobody sets them up by hand; iOS keeps working if this fails.
if ! MERCURY_HOME="${MERCURY_HOME:-$HOME/.mercury-farm}" /bin/bash "$ROOT/scripts/android-toolchain.sh" install; then
  echo "WARNING: Could not install the Android toolchain (Java 17, Android SDK). Android tests through Appium" >&2
  echo "         will fail until it is installed. Retry: ~/.mercury-farm/mercury appium" >&2
fi

mkdir -p "$(dirname "$PLIST_PATH")"
cat > "$PLIST_PATH" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${APPIUM_HOME}/start-appium.sh</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${APPIUM_HOME}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <!-- Without a type launchd runs the job below every app (priority 20 instead of 31): on a busy
       Mac tests then run into their time limits. -->
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>${APPIUM_HOME}/appium.log</string>
  <key>StandardErrorPath</key>
  <string>${APPIUM_HOME}/appium.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/${USER_UID}/${LABEL}" >/dev/null 2>&1 || true
# bootout returns before a running Appium has exited; bootstrapping it again
# meanwhile fails with "Bootstrap failed: 5: Input/output error".
for _ in $(seq 1 30); do
  launchctl print "gui/${USER_UID}/${LABEL}" >/dev/null 2>&1 || break
  sleep 1
done
launchctl bootstrap "gui/${USER_UID}" "$PLIST_PATH"
launchctl kickstart -k "gui/${USER_UID}/${LABEL}"

for _ in $(seq 1 60); do
  if curl -fsS --max-time 2 http://127.0.0.1:4723/appium/status >/dev/null 2>&1; then
    echo "Appium is running. Server: http://<MERCURY_DOMAIN>/appium, Inspector: https://<MERCURY_DOMAIN>/inspector (log: $APPIUM_HOME/appium.log)"
    exit 0
  fi
  sleep 1
done
echo "ERROR: Appium did not start. Check $APPIUM_HOME/appium.log" >&2
exit 1
