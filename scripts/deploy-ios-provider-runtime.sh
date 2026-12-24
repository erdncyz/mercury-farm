#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
RUNTIME_DIR="$HOME/.mercury-farm-runtime"
STAGING_DIR="$(mktemp -d "${RUNTIME_DIR}.new.XXXXXX")"
BACKUP_DIR="${RUNTIME_DIR}.previous"
LABEL="com.mercury.ios-provider"
USER_UID="$(id -u)"
OLD_RUNTIME_MOVED=0
NEW_RUNTIME_MOVED=0
DEPLOYMENT_COMPLETE=0
AGENT_STOPPED=0

restore_previous_runtime() {
  launchctl bootout "gui/${USER_UID}/${LABEL}" >/dev/null 2>&1 || true

  if [ "$NEW_RUNTIME_MOVED" -eq 1 ]; then
    rm -rf "$RUNTIME_DIR"
  fi

  if [ "$OLD_RUNTIME_MOVED" -eq 1 ] && [ -d "$BACKUP_DIR" ]; then
    mv "$BACKUP_DIR" "$RUNTIME_DIR"
    /bin/bash "$RUNTIME_DIR/scripts/install-ios-provider-launchagent.sh" || true
  elif [ -d "$RUNTIME_DIR" ]; then
    /bin/bash "$RUNTIME_DIR/scripts/install-ios-provider-launchagent.sh" || true
  fi
}

cleanup() {
  exit_code=$?
  trap - EXIT HUP INT TERM

  if [ -n "${STAGING_DIR:-}" ] && [ -d "$STAGING_DIR" ]; then
    rm -rf "$STAGING_DIR"
  fi

  if [ "$DEPLOYMENT_COMPLETE" -ne 1 ] && [ "$AGENT_STOPPED" -eq 1 ]; then
    echo "Restoring the previous iOS provider runtime." >&2
    restore_previous_runtime
  fi

  exit "$exit_code"
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM

wait_for_launchagent() {
  stable_checks=0

  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    launch_state="$(launchctl print "gui/${USER_UID}/${LABEL}" 2>/dev/null || true)"

    if grep -q 'state = running' <<< "$launch_state"; then
      stable_checks=$((stable_checks + 1))
      if [ "$stable_checks" -ge 10 ]; then
        return 0
      fi
    else
      stable_checks=0
    fi

    sleep 1
  done

  return 1
}

if [ -f "$PROJECT_DIR/scripts/auto-configure-network.sh" ]; then
  echo "Auto-configuring MERCURY_DOMAIN from LAN IP..."
  /bin/bash "$PROJECT_DIR/scripts/auto-configure-network.sh"
fi

echo "Staging iOS provider runtime..."
rsync -a --delete \
  --no-times \
  --omit-dir-times \
  --no-perms \
  --no-owner \
  --no-group \
  --exclude ".git" \
  --exclude "WebDriverAgent" \
  --exclude "node_modules" \
  --exclude "ios-provider.log" \
  --exclude "ios-provider.launchd.out.log" \
  --exclude "ios-provider.launchd.err.log" \
  "$PROJECT_DIR/" "$STAGING_DIR/"

# Copy WDA separately with source timestamps intact. Re-stamping every source
# file makes Xcode invalidate DerivedData and fully rebuild WDA on each deploy.
WDA_PBXPROJ="WebDriverAgent/WebDriverAgent.xcodeproj/project.pbxproj"
# Git checkouts do not contain WDA; download the pinned version when it is
# missing or outdated. Offline hosts fall back to the existing copies below.
if [ -f "$PROJECT_DIR/scripts/fetch-wda.sh" ] && \
  ! /bin/bash "$PROJECT_DIR/scripts/fetch-wda.sh"; then
  echo "WARNING: Could not download the pinned WebDriverAgent version." >&2
fi
if [ -f "$PROJECT_DIR/$WDA_PBXPROJ" ]; then
  rsync -a --delete \
    --no-perms \
    --no-owner \
    --no-group \
    --exclude ".git" \
    "$PROJECT_DIR/WebDriverAgent/" "$STAGING_DIR/WebDriverAgent/"
elif [ -f "$RUNTIME_DIR/$WDA_PBXPROJ" ]; then
  echo "WARNING: WebDriverAgent sources are missing in $PROJECT_DIR." >&2
  echo "Preserving the existing WebDriverAgent from $RUNTIME_DIR." >&2
  rsync -a \
    --no-perms \
    --no-owner \
    --no-group \
    --exclude ".git" \
    "$RUNTIME_DIR/WebDriverAgent/" "$STAGING_DIR/WebDriverAgent/"
else
  echo "ERROR: WebDriverAgent sources not found in $PROJECT_DIR/WebDriverAgent." >&2
  echo "Update Mercury to restore them: ~/.mercury-farm/mercury update" >&2
  echo "Or restore manually:" >&2
  echo "  /bin/bash \"$PROJECT_DIR/scripts/fetch-wda.sh\"" >&2
  exit 1
fi

# Build and run the runtime on Mercury's own Node.js, so its native modules
# match the Node the LaunchAgent starts (start-ios-provider.sh).
if MERCURY_NODE_BIN="$(/bin/bash "$PROJECT_DIR/scripts/node-runtime.sh" install >&2 &&
  /bin/bash "$PROJECT_DIR/scripts/node-runtime.sh" bin)"; then
  export PATH="$MERCURY_NODE_BIN:$PATH"
elif command -v node >/dev/null 2>&1; then
  echo "WARNING: Could not install Mercury's Node.js; using $(command -v node) ($(node -v))." >&2
else
  echo "ERROR: Node.js is missing and Mercury's could not be installed." >&2
  exit 1
fi

echo "Installing iOS provider runtime dependencies..."
(
  cd "$STAGING_DIR"
  npm ci --omit=dev --no-audit --no-fund
)

if [ ! -f "$STAGING_DIR/scripts/install-ios-provider-launchagent.sh" ]; then
  echo "ERROR: Missing installer script in staged runtime." >&2
  exit 1
fi

# Touch input on iOS 27+ devices needs Fast Input. Without it their screen shows
# but taps are ignored, so build it once per host, and again when an update
# changes its source. It is ready before the new provider starts.
NATIVE_DIR="${MERCURY_HOME:-$HOME/.mercury-farm}/native"
if ! /bin/bash "$STAGING_DIR/scripts/install-ios-native.sh" fastinput-current; then
  echo "Building the iOS 27+ touch input helper (fastinput-helper)..."
  if ! /bin/bash "$STAGING_DIR/scripts/install-ios-native.sh" fastinput; then
    if [ -x "$NATIVE_DIR/fastinput-helper" ]; then
      echo "WARNING: Could not build the new fastinput-helper; the installed one stays, touches on iOS 27+ devices can get lost. Retry: bash $RUNTIME_DIR/scripts/install-ios-native.sh fastinput" >&2
    else
      echo "WARNING: Could not build fastinput-helper; iOS 27+ devices will not take input. Retry: bash $RUNTIME_DIR/scripts/install-ios-native.sh fastinput" >&2
    fi
  fi
fi

AGENT_STOPPED=1
launchctl bootout "gui/${USER_UID}/${LABEL}" >/dev/null 2>&1 || true
rm -rf "$BACKUP_DIR"
if [ -d "$RUNTIME_DIR" ]; then
  OLD_RUNTIME_MOVED=1
  mv "$RUNTIME_DIR" "$BACKUP_DIR"
fi
NEW_RUNTIME_MOVED=1
mv "$STAGING_DIR" "$RUNTIME_DIR"
STAGING_DIR=""

# Keep only the tail of the previous logs: launchd appends to them for the
# lifetime of the runtime and nothing else rotates them.
LOG_CARRY_OVER_BYTES=$((50 * 1024 * 1024))
for log_name in ios-provider.log ios-provider.launchd.out.log ios-provider.launchd.err.log; do
  if [ -f "$BACKUP_DIR/$log_name" ]; then
    tail -c "$LOG_CARRY_OVER_BYTES" "$BACKUP_DIR/$log_name" > "$RUNTIME_DIR/$log_name"
  fi
done

# The runtime is replaced wholesale on every deploy, so host-local WDA signing
# settings must be carried over. Without them xcodebuild fails with "Signing
# for WebDriverAgentRunner requires a development team" and every iOS worker
# exits, which takes the whole provider down. A copy in the workspace was
# already staged by rsync; otherwise use the documented install-root file, so
# a clean install (no previous runtime) is signed too.
INSTALL_IOS_PROVIDER_ENV="${MERCURY_HOME:-$HOME/.mercury-farm}/.ios-provider.env"
if [ -f "$RUNTIME_DIR/.ios-provider.env" ]; then
  :
elif [ -f "$INSTALL_IOS_PROVIDER_ENV" ]; then
  echo "Using host-local WDA signing settings from $INSTALL_IOS_PROVIDER_ENV."
  cp "$INSTALL_IOS_PROVIDER_ENV" "$RUNTIME_DIR/.ios-provider.env"
elif [ -f "$BACKUP_DIR/.ios-provider.env" ]; then
  echo "Preserving host-local WDA signing settings (.ios-provider.env)."
  cp "$BACKUP_DIR/.ios-provider.env" "$RUNTIME_DIR/.ios-provider.env"
fi

# What the new provider writes from here on. When it does not stay, this file goes away together with it.
ERROR_LOG="$RUNTIME_DIR/ios-provider.launchd.err.log"
ERROR_LOG_START=$(($({ cat "$ERROR_LOG" 2>/dev/null || true; } | wc -c) + 1))

echo "Installing LaunchAgent (runtime-only source)..."
if ! /bin/bash "$RUNTIME_DIR/scripts/install-ios-provider-launchagent.sh"; then
  echo "ERROR: New iOS provider failed to start." >&2
  exit 1
fi

if ! wait_for_launchagent; then
  echo "ERROR: New iOS provider did not remain running. Its last words:" >&2
  { tail -c "+$ERROR_LOG_START" "$ERROR_LOG" 2>/dev/null | grep -v '^$' | tail -n 15 >&2; } || true
  exit 1
fi

DEPLOYMENT_COMPLETE=1
rm -rf "$BACKUP_DIR"

# The native iOS 27+ screen stream needs a root tunnel. Install or update it
# here so hosts get it without a manual step; this never fails the deploy.
/bin/bash "$RUNTIME_DIR/scripts/ios-tunnel.sh" ensure || true

# Simulators (the iPhone Duo too) show their screen and take input through Meta
# idb. Without its companion they list as Available but open to a blank screen.
if { [ ! -x "$NATIVE_DIR/idb_companion" ] || [ ! -x "$NATIVE_DIR/Resources/SimulatorFrameworkBridge-iOS" ]; } &&
  grep -hEq '^IOS_ALLOW_SIMULATORS=1' "${MERCURY_HOME:-$HOME/.mercury-farm}/config/variables.env" "$RUNTIME_DIR/.ios-provider.env" 2>/dev/null; then
  echo "Building the iOS simulator helper (idb_companion)..."
  for formula in xcodegen protobuf; do
    tool="$formula"; [ "$formula" = protobuf ] && tool=protoc
    if ! command -v "$tool" >/dev/null 2>&1 && command -v brew >/dev/null 2>&1; then
      brew install "$formula" >/dev/null || true
    fi
  done
  /bin/bash "$RUNTIME_DIR/scripts/install-ios-native.sh" idb ||
    echo "WARNING: Could not build idb_companion; simulators will not show a screen. Retry: brew install xcodegen protobuf && bash $RUNTIME_DIR/scripts/install-ios-native.sh idb" >&2
fi

# The Appium Inspector tab and Appium tests through Mercury need the managed Appium server.
/bin/bash "$RUNTIME_DIR/scripts/install-appium.sh" ||
  echo "WARNING: Could not install the managed Appium server. Retry: ~/.mercury-farm/mercury appium" >&2

# A fresh WebDriverAgent project has no team, so every iOS device below 27 and
# every Appium session fails until one is saved.
if ! grep -Eq '^IOS_WDA_DEVELOPMENT_TEAM=[A-Z0-9]{10}' "$RUNTIME_DIR/.ios-provider.env" 2>/dev/null &&
  ! grep -Eq 'DEVELOPMENT_TEAM = [A-Z0-9]{10};' "$RUNTIME_DIR/$WDA_PBXPROJ" 2>/dev/null; then
  echo "WARNING: No WebDriverAgent signing team is set; iOS devices below iOS 27 and Appium on iOS will fail." >&2
  /bin/bash "$RUNTIME_DIR/scripts/wda-signing.sh" >&2 || true
fi

echo "Done."
echo "Workspace: $PROJECT_DIR"
echo "Runtime: $RUNTIME_DIR"
echo "Launch source: runtime (single source of truth)"
