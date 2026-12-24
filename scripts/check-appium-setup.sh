#!/usr/bin/env bash
set -euo pipefail

# Quick health-check for Appium + Android/iOS prerequisites on macOS.
# Usage:
#   ./scripts/check-appium-setup.sh
#   ./scripts/check-appium-setup.sh --require-devices

REQUIRE_DEVICES=0
if [[ "${1:-}" == "--require-devices" ]]; then
  REQUIRE_DEVICES=1
fi

FAILS=0
WARNS=0

ok() {
  printf "[OK] %s\n" "$1"
}

warn() {
  printf "[WARN] %s\n" "$1"
  WARNS=$((WARNS + 1))
}

fail() {
  printf "[FAIL] %s\n" "$1"
  FAILS=$((FAILS + 1))
}

check_cmd() {
  local cmd="$1"
  local install_hint="$2"
  if command -v "$cmd" >/dev/null 2>&1; then
    ok "$cmd is installed"
    return 0
  fi
  fail "$cmd is missing. Install: $install_hint"
  return 1
}

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

# Mercury's host services run on its own Node.js (scripts/node-runtime.sh), which is
# not on the PATH of a normal shell. Check with that one when it is installed.
MERCURY_NODE_BIN="${MERCURY_HOME:-$HOME/.mercury-farm}/node/current/bin"
if [[ -x "$MERCURY_NODE_BIN/node" ]]; then
  export PATH="$MERCURY_NODE_BIN:$PATH"
fi

check_cmd node "bash \"$SCRIPT_DIR/node-runtime.sh\" install" || true
check_cmd npm "bash \"$SCRIPT_DIR/node-runtime.sh\" install" || true
check_cmd adb "brew install --cask android-platform-tools" || true
# macOS has the commands java and xcodebuild even without Java and Xcode. Look for the
# Java that Mercury's Appium starts with, and for an Xcode that answers. launchd starts
# Appium, so a JAVA_HOME that only this shell has does not count.
if [[ "$(env -u JAVA_HOME /bin/bash "$SCRIPT_DIR/android-toolchain.sh" env 2>/dev/null || true)" == *JAVA_HOME=* ]]; then
  ok "java is installed"
else
  fail "Java 17 or later is missing for Mercury's Appium. Install: ${JAVA_HOME:+env -u JAVA_HOME }~/.mercury-farm/mercury appium"
fi
if xcodebuild -version >/dev/null 2>&1; then
  ok "xcodebuild is installed"
else
  fail "Xcode is missing or not set up. Install it, open it once, then: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer"
fi
check_cmd idevice_id "brew install libimobiledevice" || true

# Mercury runs its own Appium from APPIUM_HOME (installed by `mercury appium`);
# a global `appium` is only used when that managed copy is absent.
APPIUM_HOME="${APPIUM_HOME:-${MERCURY_HOME:-$HOME/.mercury-farm}/appium}"
APPIUM_BIN=""
if [[ -x "$APPIUM_HOME/node_modules/.bin/appium" ]]; then
  APPIUM_BIN="$APPIUM_HOME/node_modules/.bin/appium"
  export APPIUM_HOME
  ok "appium is installed (Mercury managed, $APPIUM_HOME)"
elif command -v appium >/dev/null 2>&1; then
  APPIUM_BIN="$(command -v appium)"
  ok "appium is installed ($APPIUM_BIN)"
else
  fail "appium is missing. Install: ~/.mercury-farm/mercury appium"
fi

if [[ -n "$APPIUM_BIN" ]]; then
  if APP_VER="$("$APPIUM_BIN" -v 2>/dev/null)"; then
    ok "appium version: $APP_VER"
  else
    fail "appium exists but version check failed"
  fi

  if DRIVER_LIST="$("$APPIUM_BIN" driver list --installed 2>&1)"; then
    if printf "%s" "$DRIVER_LIST" | grep -q "uiautomator2"; then
      ok "Appium driver uiautomator2 is installed"
    else
      fail "Appium driver uiautomator2 is missing. Install: ~/.mercury-farm/mercury appium"
    fi

    if printf "%s" "$DRIVER_LIST" | grep -q "xcuitest"; then
      ok "Appium driver xcuitest is installed"
    else
      fail "Appium driver xcuitest is missing. Install: ~/.mercury-farm/mercury appium"
    fi
  else
    fail "Could not query installed Appium drivers"
  fi
fi

if command -v adb >/dev/null 2>&1; then
  if ADB_OUT="$(adb devices 2>/dev/null)"; then
    ok "adb is reachable"
    if [[ "$REQUIRE_DEVICES" -eq 1 ]]; then
      ANDROID_COUNT="$(printf "%s\n" "$ADB_OUT" | awk 'NR>1 && $2=="device" {count++} END {print count+0}')"
      if [[ "$ANDROID_COUNT" -gt 0 ]]; then
        ok "Android devices connected: $ANDROID_COUNT"
      else
        fail "No Android devices in 'device' state"
      fi
    else
      ANDROID_COUNT="$(printf "%s\n" "$ADB_OUT" | awk 'NR>1 && $2=="device" {count++} END {print count+0}')"
      if [[ "$ANDROID_COUNT" -gt 0 ]]; then
        ok "Android devices connected: $ANDROID_COUNT"
      else
        warn "No Android devices connected (optional unless --require-devices)"
      fi
    fi
  else
    fail "adb command failed. Try: adb kill-server && adb start-server"
  fi
fi

if command -v idevice_id >/dev/null 2>&1; then
  IOS_LIST="$(idevice_id -l 2>/dev/null || true)"
  IOS_COUNT="$(printf "%s\n" "$IOS_LIST" | awk 'NF{count++} END {print count+0}')"
  if [[ "$REQUIRE_DEVICES" -eq 1 ]]; then
    if [[ "$IOS_COUNT" -gt 0 ]]; then
      ok "iOS devices connected: $IOS_COUNT"
    else
      fail "No iOS devices detected by idevice_id -l"
    fi
  else
    if [[ "$IOS_COUNT" -gt 0 ]]; then
      ok "iOS devices connected: $IOS_COUNT"
    else
      warn "No iOS devices connected (optional unless --require-devices)"
    fi
  fi
fi

echo
echo "Summary: $FAILS fail(s), $WARNS warning(s)"

if [[ "$FAILS" -gt 0 ]]; then
  exit 1
fi

exit 0
