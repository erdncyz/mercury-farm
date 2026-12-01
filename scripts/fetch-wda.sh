#!/bin/bash
#
# Download the pinned WebDriverAgent Xcode project into ./WebDriverAgent.
#
# WebDriverAgent development moved from appium/WebDriverAgent to the
# appium/appium-ios monorepo (packages/webdriveragent). Its npm package
# `appium-webdriveragent` ships the complete Xcode project, so we fetch that
# instead of tracking the whole monorepo as a submodule.
#
# Usage: scripts/fetch-wda.sh [--force] [version] [destination]
#   version      defaults to package.json "config.wdaVersion"
#   destination  defaults to <repo>/WebDriverAgent

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PACKAGE_NAME="appium-webdriveragent"
VERSION_MARKER=".wda-version"

force=0
if [ "${1:-}" = "--force" ]; then
  force=1
  shift
fi

version="${1:-}"
dest="${2:-$PROJECT_DIR/WebDriverAgent}"

if [ -z "$version" ]; then
  version="$(node -p "require(process.argv[1]).config.wdaVersion" "$PROJECT_DIR/package.json")"
fi

if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "ERROR: invalid WebDriverAgent version: '$version'" >&2
  exit 1
fi

pbxproj="WebDriverAgent.xcodeproj/project.pbxproj"

# Keep an up-to-date copy untouched so Xcode DerivedData stays valid.
if [ "$force" -eq 0 ] && [ -f "$dest/$pbxproj" ] && \
  [ "$(cat "$dest/$VERSION_MARKER" 2>/dev/null || true)" = "$version" ]; then
  echo "WebDriverAgent $version is already present in $dest."
  exit 0
fi

work_dir="$(mktemp -d "${TMPDIR:-/tmp}/mercury-wda.XXXXXX")"
trap 'rm -rf "$work_dir"' EXIT

echo "Downloading $PACKAGE_NAME@$version..."
tarball="$(cd "$work_dir" && npm pack "$PACKAGE_NAME@$version" --silent --no-audit --no-fund | tail -n 1)"
tar -xzf "$work_dir/$tarball" -C "$work_dir"

if [ ! -f "$work_dir/package/$pbxproj" ]; then
  echo "ERROR: $PACKAGE_NAME@$version does not contain $pbxproj." >&2
  exit 1
fi

# npm normalizes file times in package tarballs; give the new sources a fresh
# timestamp so Xcode does not reuse objects built from the previous version.
find "$work_dir/package" -exec touch {} +
printf '%s\n' "$version" > "$work_dir/package/$VERSION_MARKER"

mkdir -p "$(dirname "$dest")"
rm -rf "$dest.previous"
if [ -e "$dest" ]; then
  mv "$dest" "$dest.previous"
fi
mv "$work_dir/package" "$dest"
rm -rf "$dest.previous"

echo "WebDriverAgent $version installed in $dest."
