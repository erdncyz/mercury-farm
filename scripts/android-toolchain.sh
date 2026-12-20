#!/bin/bash
# Prepares the Mercury Mac for Android automation through Mercury's Appium, with
# no manual steps. `mercury up`, `mercury update` and `mercury appium` run it.
#
#   android-toolchain.sh trust-key ENV_FILE  create the Mac's ADB key if needed and
#                                            write its fingerprint to ENV_FILE as
#                                            MERCURY_TRUSTED_ADB_KEYS (exit 10 if it
#                                            changed, so the caller restarts the provider)
#   android-toolchain.sh install             install Java 17 and the Android SDK
#                                            build-tools into $MERCURY_HOME/android
#   android-toolchain.sh env                 print ANDROID_HOME and JAVA_HOME lines
#   android-toolchain.sh status              one line per component for `mercury status`
#
# Nothing here needs sudo. Downloads come from the Eclipse Adoptium API and
# Google's Android SDK repository and are verified against the checksums they publish.
set -euo pipefail

MERCURY_HOME="${MERCURY_HOME:-$HOME/.mercury-farm}"
TOOLCHAIN_DIR="${MERCURY_ANDROID_TOOLCHAIN_DIR:-$MERCURY_HOME/android}"
MANAGED_SDK="$TOOLCHAIN_DIR/sdk"
MANAGED_JDK="$TOOLCHAIN_DIR/jdk"
BUILD_TOOLS="build-tools;36.1.0"
JAVA_FEATURE=17
ADB_KEY="${ANDROID_USER_HOME:-$HOME/.android}/adbkey"
SDK_REPOSITORY="https://dl.google.com/android/repository"

log() { echo "$*" >&2; }

if [ "$(id -u)" -eq 0 ]; then
  log "Run without sudo: the Android toolchain and ADB key belong to the logged-in user."
  exit 1
fi

# --- discovery ---------------------------------------------------------------

# The adb that serves USB devices to Mercury. UiAutomator2 must use the same
# binary: a different adb version kills the running server and drops every device.
host_adb() {
  local candidate
  for candidate in "$(command -v adb 2>/dev/null || true)" /opt/homebrew/bin/adb /usr/local/bin/adb \
    "$HOME/Library/Android/sdk/platform-tools/adb" "$MANAGED_SDK/platform-tools/adb"; do
    if [ -n "$candidate" ] && [ -x "$candidate" ]; then
      # Resolve Homebrew's symlink to the real platform-tools directory.
      python_free_realpath "$candidate"
      return 0
    fi
  done
  return 1
}

python_free_realpath() {
  local path="$1" dir
  while [ -L "$path" ]; do
    dir="$(cd "$(dirname "$path")" && pwd -P)"
    path="$(readlink "$path")"
    [[ "$path" == /* ]] || path="$dir/$path"
  done
  echo "$(cd "$(dirname "$path")" && pwd -P)/$(basename "$path")"
}

has_build_tools() { compgen -G "$1/build-tools/*/apksigner" >/dev/null 2>&1; }

# An SDK the user installed (Android Studio, ANDROID_HOME) wins over the managed one.
android_home() {
  local sdk
  for sdk in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" "$HOME/Library/Android/sdk" "$MANAGED_SDK"; do
    if [ -n "$sdk" ] && [ -x "$sdk/platform-tools/adb" ] && has_build_tools "$sdk"; then
      echo "$sdk"
      return 0
    fi
  done
  return 1
}

java_feature_version() {
  "$1/bin/java" -version 2>&1 | awk -F'"' '/version/ {split($2, v, "."); print (v[1] == "1" ? v[2] : v[1]); exit}'
}

java_home() {
  local home
  for home in "${JAVA_HOME:-}" "$MANAGED_JDK/Contents/Home" \
    "$(/usr/libexec/java_home -v "${JAVA_FEATURE}+" 2>/dev/null || true)"; do
    if [ -n "$home" ] && [ -x "$home/bin/java" ] && \
      [ "$(java_feature_version "$home" 2>/dev/null || echo 0)" -ge "$JAVA_FEATURE" ] 2>/dev/null; then
      echo "$home"
      return 0
    fi
  done
  return 1
}

# --- ADB key trust -----------------------------------------------------------

adb_fingerprint() {
  # Same value Mercury shows for ADB keys: MD5 of the decoded key blob.
  awk '{print $1; exit}' "$1" | base64 -D | md5 -q | sed 's/../&:/g; s/:$//'
}

write_env_value() {
  local file="$1" key="$2" value="$3" target="$1" tmp
  if [ -L "$file" ]; then
    target="$(python_free_realpath "$file")"
  fi
  tmp="$(mktemp "$(dirname "$target")/.variables.env.XXXXXX")"
  awk -v key="$key" -v value="$value" '
    BEGIN {done = 0}
    index($0, key "=") == 1 {print key "=" value; done = 1; next}
    {print}
    END {if (!done) print key "=" value}
  ' "$target" > "$tmp"
  mv "$tmp" "$target"
}

command_trust_key() {
  local env_file="${1:?usage: android-toolchain.sh trust-key ENV_FILE}"
  local adb current fingerprint
  [ -f "$env_file" ] || { log "No environment file at $env_file"; return 1; }

  if [ ! -s "$ADB_KEY.pub" ]; then
    if ! adb="$(host_adb)"; then
      return 0 # No adb, no Android devices: nothing to trust.
    fi
    mkdir -p "$(dirname "$ADB_KEY")"
    if [ ! -s "$ADB_KEY" ]; then
      "$adb" keygen "$ADB_KEY" >/dev/null 2>&1 || { log "WARNING: adb keygen failed"; return 0; }
    else
      "$adb" pubkey "$ADB_KEY" > "$ADB_KEY.pub" 2>/dev/null || { log "WARNING: could not derive $ADB_KEY.pub"; return 0; }
    fi
  fi

  fingerprint="$(adb_fingerprint "$ADB_KEY.pub")"
  if [[ ! "$fingerprint" =~ ^([0-9a-f]{2}:){15}[0-9a-f]{2}$ ]]; then
    log "WARNING: $ADB_KEY.pub is not a valid ADB key; Android automation needs a key in the user's account."
    return 0
  fi
  current="$(awk -F= '$1 == "MERCURY_TRUSTED_ADB_KEYS" {print substr($0, index($0, "=") + 1); exit}' "$env_file")"
  if [ "$current" = "$fingerprint" ]; then
    return 0
  fi
  write_env_value "$env_file" MERCURY_TRUSTED_ADB_KEYS "$fingerprint"
  log "Trusting the ADB key of this Mac for Mercury's Appium ($fingerprint)."
  return 10
}

# --- installation ------------------------------------------------------------

download_verified() {
  local url="$1" algorithm="$2" expected="$3" destination="$4" actual attempt
  for attempt in 1 2 3; do
    if curl --fail --location --silent --show-error --connect-timeout 20 "$url" -o "$destination.part"; then
      actual="$(shasum -a "$algorithm" "$destination.part" | awk '{print $1}')"
      if [ "$actual" = "$expected" ]; then
        mv "$destination.part" "$destination"
        return 0
      fi
      log "Checksum mismatch for $url (expected $expected, got $actual)."
    fi
    rm -f "$destination.part"
    [ "$attempt" -lt 3 ] && sleep 2
  done
  return 1
}

install_jdk() (
  # Subshell: callers test the result, which turns off set -e inside, so every
  # step checks its own status.
  arch=""
  case "$(uname -m)" in
    arm64) arch=aarch64 ;;
    x86_64) arch=x64 ;;
    *) log "Unsupported CPU $(uname -m) for the managed JDK."; exit 1 ;;
  esac
  work="$(mktemp -d)" || exit 1
  trap 'rm -rf "$work"' EXIT
  log "Installing Java ${JAVA_FEATURE} (Eclipse Temurin) into $MANAGED_JDK..."
  curl --fail --location --silent --show-error --connect-timeout 20 \
    "https://api.adoptium.net/v3/assets/latest/${JAVA_FEATURE}/hotspot?architecture=${arch}&image_type=jdk&os=mac&vendor=eclipse" \
    -o "$work/jdk.json" || exit 1
  link="$(plutil -extract 0.binary.package.link raw -o - "$work/jdk.json")" || exit 1
  checksum="$(plutil -extract 0.binary.package.checksum raw -o - "$work/jdk.json")" || exit 1
  [[ "$link" == https://* && "$checksum" =~ ^[0-9a-f]{64}$ ]] || { log "Unexpected Adoptium response."; exit 1; }
  download_verified "$link" 256 "$checksum" "$work/jdk.tar.gz" || exit 1
  mkdir -p "$work/jdk" && tar -xzf "$work/jdk.tar.gz" -C "$work/jdk" --strip-components 1 || exit 1
  [ -x "$work/jdk/Contents/Home/bin/java" ] || { log "The JDK archive has no Contents/Home/bin/java."; exit 1; }
  mkdir -p "$TOOLCHAIN_DIR" || exit 1
  rm -rf "$MANAGED_JDK" && mv "$work/jdk" "$MANAGED_JDK"
)

# UiAutomator2 needs only build-tools (apksigner) and platform-tools from the SDK.
# Fetch build-tools straight from Google's SDK repository: sdkmanager now hands
# off to the Android CLI, which collects usage data by default and adds 150 MB.
install_build_tools() (
  version="${BUILD_TOOLS#build-tools;}"
  work="$(mktemp -d)" || exit 1
  trap 'rm -rf "$work"' EXIT
  xml="$work/repository.xml"
  log "Installing Android ${BUILD_TOOLS} into $MANAGED_SDK."
  log "Android SDK components are provided under the Android SDK License: https://developer.android.com/studio/terms"
  curl --fail --location --silent --show-error --connect-timeout 20 "$SDK_REPOSITORY/repository2-3.xml" -o "$xml" || exit 1
  archive="(//*[local-name()='remotePackage'][@path='${BUILD_TOOLS}']//*[local-name()='archive'][*[local-name()='host-os']='macosx'])[1]/*[local-name()='complete']"
  url="$(xmllint --xpath "string($archive/*[local-name()='url'])" "$xml" 2>/dev/null)"
  checksum="$(xmllint --xpath "string($archive/*[local-name()='checksum'])" "$xml" 2>/dev/null)"
  [[ "$url" =~ ^build-tools_[A-Za-z0-9_.-]*macosx\.zip$ && "$checksum" =~ ^[0-9a-f]{40}$ ]] || {
    log "Could not find ${BUILD_TOOLS} for macOS in the SDK repository."; exit 1; }
  download_verified "$SDK_REPOSITORY/$url" 1 "$checksum" "$work/build-tools.zip" || exit 1
  ditto -x -k "$work/build-tools.zip" "$work/unzipped" || exit 1
  # The archive holds one directory (for example android-16); the SDK expects build-tools/<version>.
  extracted="$(find "$work/unzipped" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  [ -n "$extracted" ] && [ -x "$extracted/apksigner" ] || { log "The build-tools archive has no apksigner."; exit 1; }
  mkdir -p "$MANAGED_SDK/build-tools" || exit 1
  rm -rf "$MANAGED_SDK/build-tools/$version" && mv "$extracted" "$MANAGED_SDK/build-tools/$version"
)

command_install() {
  local java adb sdk
  if sdk="$(android_home)" && java="$(java_home)"; then
    return 0
  fi
  if ! adb="$(host_adb)"; then
    log "adb is not installed; skipping the Android toolchain (no Android devices on this Mac)."
    return 0
  fi

  if ! java="$(java_home)"; then
    install_jdk || { log "Could not install Java ${JAVA_FEATURE}."; return 1; }
    java="$MANAGED_JDK/Contents/Home"
  fi

  if ! android_home >/dev/null; then
    mkdir -p "$MANAGED_SDK" || return 1
    # Keep the adb that serves Mercury's USB devices; see host_adb().
    if [ "$(dirname "$adb")" != "$MANAGED_SDK/platform-tools" ]; then
      rm -rf "$MANAGED_SDK/platform-tools"
      ln -s "$(dirname "$adb")" "$MANAGED_SDK/platform-tools" || return 1
    fi
    if ! has_build_tools "$MANAGED_SDK"; then
      install_build_tools || { log "Could not install Android ${BUILD_TOOLS}."; return 1; }
    fi
  fi
  log "Android toolchain ready: ANDROID_HOME=$(android_home) JAVA_HOME=$java"
}

command_env() {
  local sdk java
  if sdk="$(android_home)"; then echo "ANDROID_HOME=$sdk"; fi
  if java="$(java_home)"; then echo "JAVA_HOME=$java"; fi
}

command_status() {
  local sdk java env_file="${1:-}" trusted=""
  if ! host_adb >/dev/null; then
    echo "Android Appium: no adb on this Mac (iOS only)"
    return 0
  fi
  if sdk="$(android_home)" && java="$(java_home)"; then
    echo "Android Appium: ready (SDK $sdk, Java $(java_feature_version "$java"))"
  else
    echo "Android Appium: SDK or Java missing (run: ~/.mercury-farm/mercury appium)"
  fi
  if [ -n "$env_file" ] && [ -f "$env_file" ]; then
    trusted="$(awk -F= '$1 == "MERCURY_TRUSTED_ADB_KEYS" {print substr($0, index($0, "=") + 1); exit}' "$env_file")"
  fi
  if [ -n "$trusted" ] && [ -s "$ADB_KEY.pub" ] && [ "$trusted" = "$(adb_fingerprint "$ADB_KEY.pub")" ]; then
    echo "Mercury Mac ADB key: trusted for Appium ($trusted)"
  else
    echo "Mercury Mac ADB key: not trusted yet (run: ~/.mercury-farm/mercury up)"
  fi
}

case "${1:-}" in
  trust-key) shift; command_trust_key "$@" ;;
  install) command_install ;;
  env) command_env ;;
  status) shift; command_status "$@" ;;
  *) log "usage: android-toolchain.sh trust-key ENV_FILE | install | env | status [ENV_FILE]"; exit 2 ;;
esac
