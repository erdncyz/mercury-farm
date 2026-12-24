#!/bin/bash
# Build only the two reviewed macOS helpers (idb with its simulator bridge). Never run with sudo.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="${MERCURY_HOME:-$HOME/.mercury-farm}/native"
# The touch helper is built from a reviewed commit plus Mercury's own change to it.
fastinput_commit=f7fa98000010508542c916ca75b735cf0561eccd
fastinput_patch="$root/lib/units/ios-device/plugins/native/fastinput-helper.patch"
fastinput_source="$fastinput_commit $(shasum -a 256 < "$fastinput_patch" | cut -d ' ' -f 1)"
if [[ "${1:-all}" == fastinput-current ]]; then
  # Says whether the installed helper was built from that source; builds nothing.
  [[ -x "$out/fastinput-helper" && "$(cat "$out/fastinput-helper.source" 2>/dev/null)" == "$fastinput_source" ]]
  exit
fi
tmp="$(mktemp -d /tmp/mercury-native.XXXXXXXX)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$out"
checkout() {
  git init -q "$tmp/$1"
  git -C "$tmp/$1" fetch --depth=1 "https://github.com/$2.git" "$3"
  git -C "$tmp/$1" checkout -q --detach "$3"
}
case "${1:-all}" in
  all|idb|fastinput) ;;
  *) echo "Usage: $0 [all|idb|fastinput|fastinput-current]" >&2; exit 2 ;;
esac
if [[ "${1:-all}" != idb ]]; then
  checkout dhp gitemre/device-hub-pro "$fastinput_commit"
  git -C "$tmp/dhp" apply "$fastinput_patch"
  (cd "$tmp/dhp" && bash fastinput/build.sh "$tmp/bin")
  install -m 755 "$tmp/bin/fastinput-helper" "$out/fastinput-helper"
  echo "$fastinput_source" > "$out/fastinput-helper.source"
  # A helper that is still running is the old build. Mercury starts the new one by itself.
  pkill -f "^$out/fastinput-helper " || true
  install -m 644 "$tmp/dhp/LICENSE" "$out/dhp.LICENSE"
  install -m 644 "$tmp/dhp/fastinput/LICENSE" "$out/ipb.LICENSE"
fi
if [[ "${1:-all}" != fastinput ]]; then
  for tool in xcodegen protoc; do
    command -v "$tool" >/dev/null || { echo "Install XcodeGen and protobuf first" >&2; exit 1; }
  done
  checkout idb meta/idb 319ff6456b0133e64c2f331c188c8370174d34d1
  cmp "$root/lib/units/ios-device/plugins/native/idb.proto" "$tmp/idb/proto/idb.proto"
  (cd "$tmp/idb" && ./build.sh build idb_companion)
  # The companion runs SimulatorFrameworkBridge inside the simulator for the
  # iPhone Duo's hinge (and other simulator services); it looks for it in a
  # Resources folder beside its own binary.
  (cd "$tmp/idb" && ./build.sh build SimulatorFrameworkBridge-iOS)
  release="$tmp/idb/Build/Products/Release"
  mkdir -p "$out/Resources"
  install -m 755 "$tmp/idb/Build/Products/Release-iphonesimulator/SimulatorFrameworkBridge-iOS" "$out/Resources/SimulatorFrameworkBridge-iOS"
  for bundle in "$release"/*.bundle; do
    [[ -e "$bundle" ]] || continue
    rm -rf "$out/$(basename "$bundle")"
    ditto "$bundle" "$out/$(basename "$bundle")"
  done
  install -m 755 "$release/idb_companion" "$out/idb_companion"
  install -m 644 "$tmp/idb/LICENSE" "$out/idb.LICENSE"
fi
echo "Installed native iOS tools in $out"
