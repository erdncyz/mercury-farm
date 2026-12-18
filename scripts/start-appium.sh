#!/bin/bash
# Mercury-managed Appium server behind the Appium Inspector tab (host-native).
# nginx proxies /appium/ and /inspector to it (scripts/nginx.conf). Installed into
# APPIUM_HOME by scripts/install-appium.sh and started by launchd.
set -euo pipefail

APPIUM_HOME="${APPIUM_HOME:-${MERCURY_HOME:-$HOME/.mercury-farm}/appium}"
export APPIUM_HOME

# launchd starts with a minimal PATH. Prefer the Node the iOS provider runtime pins.
for node_dir in "$HOME/.mercury-farm-runtime/node22/bin" /opt/homebrew/bin /usr/local/bin; do
  if [ -x "$node_dir/node" ]; then
    export PATH="$node_dir:$PATH"
    break
  fi
done
export PATH="$PATH:/usr/bin:/bin:/usr/sbin:/sbin"

# UiAutomator2 needs the Android SDK; Mercury's plugin uses its adb for remote endpoints.
if [ -z "${ANDROID_HOME:-}" ]; then
  for sdk in "$HOME/Library/Android/sdk" /opt/homebrew/share/android-commandlinetools; do
    if [ -x "$sdk/platform-tools/adb" ]; then
      export ANDROID_HOME="$sdk"
      break
    fi
  done
fi
if [ -n "${ANDROID_HOME:-}" ]; then
  export PATH="$ANDROID_HOME/platform-tools:$PATH"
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
