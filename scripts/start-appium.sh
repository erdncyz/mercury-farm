#!/bin/bash
# Mercury-managed Appium server behind the Appium Inspector tab (host-native).
# nginx proxies /appium/ and /inspector to it (scripts/nginx.conf). Installed into
# APPIUM_HOME by scripts/install-appium.sh and started by launchd.
set -euo pipefail

APPIUM_HOME="${APPIUM_HOME:-${MERCURY_HOME:-$HOME/.mercury-farm}/appium}"
export APPIUM_HOME

# launchd starts with a minimal PATH. Prefer the Node.js Mercury installs (scripts/node-runtime.sh).
for node_dir in "${MERCURY_HOME:-$HOME/.mercury-farm}/node/current/bin" /opt/homebrew/bin /usr/local/bin; do
  if [ -x "$node_dir/node" ]; then
    export PATH="$node_dir:$PATH"
    break
  fi
done
export PATH="$PATH:/usr/bin:/bin:/usr/sbin:/sbin"

# UiAutomator2 needs the Android SDK and Java; Mercury's plugin uses the SDK's adb
# for remote endpoints. android-toolchain.sh finds them (a user-installed SDK or
# JDK first, then the copies `mercury appium` installs under ~/.mercury-farm/android).
if [ -x "$APPIUM_HOME/android-toolchain.sh" ]; then
  while IFS='=' read -r key value; do
    case "$key" in
      ANDROID_HOME|JAVA_HOME) [ -n "${!key:-}" ] || export "$key=$value" ;;
    esac
  done < <(MERCURY_HOME="${MERCURY_HOME:-$HOME/.mercury-farm}" /bin/bash "$APPIUM_HOME/android-toolchain.sh" env 2>/dev/null || true)
fi
if [ -n "${ANDROID_HOME:-}" ]; then
  export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
  export PATH="$ANDROID_HOME/platform-tools:$PATH"
fi
if [ -n "${JAVA_HOME:-}" ]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi

# Inspector runs in the browser, so Appium 4 needs CORS for it; session discovery lets
# Mercury end the Inspector session of a device it stops.
exec "$APPIUM_HOME/node_modules/.bin/appium" server \
  --address 127.0.0.1 \
  --port 4723 \
  --base-path /appium \
  --use-plugins=inspector,mercury \
  --allow-insecure='*:cors,*:session_discovery' \
  --log-no-colors \
  --log-timestamp
