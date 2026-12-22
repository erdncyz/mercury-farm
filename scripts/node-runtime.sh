#!/bin/bash
# Installs the Node.js that Mercury's host services run on (iOS provider, Appium),
# so a Homebrew upgrade can never change it under them. Never run with sudo.
#   node-runtime.sh install   download and verify the pinned Node.js if missing
#   node-runtime.sh bin       print its bin directory (fails if not installed)
#   node-runtime.sh version   print the pinned version
# Keep NODE_VERSION in step with .nvmrc, the Dockerfile and package.json engines.
set -euo pipefail

NODE_VERSION="26.15.1"
# sha256 of node-v${NODE_VERSION}-darwin-<arch>.tar.gz from nodejs.org/dist SHASUMS256.txt
NODE_SHA256_ARM64="61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515"
NODE_SHA256_X64="e03baed9ebdf74d98987bff133984d3546458ace517fe6669c6e995ff0c61a32"

NODE_ROOT="${MERCURY_HOME:-$HOME/.mercury-farm}/node"
NODE_DIR="${NODE_ROOT}/v${NODE_VERSION}"
CURRENT_LINK="${NODE_ROOT}/current"
DOWNLOAD_DIR=""
trap '[ -z "$DOWNLOAD_DIR" ] || rm -rf "$DOWNLOAD_DIR"' EXIT

node_arch() {
  case "$(uname -m)" in
    arm64) echo arm64 ;;
    x86_64) echo x64 ;;
    *) echo "Unsupported CPU: $(uname -m)" >&2; return 1 ;;
  esac
}

installed() {
  [ -x "${NODE_DIR}/bin/node" ] && [ "$("${NODE_DIR}/bin/node" -v 2>/dev/null)" = "v${NODE_VERSION}" ]
}

install_node() {
  if [ "$(id -u)" -eq 0 ]; then
    echo "Run without sudo: Mercury's Node.js belongs to the logged-in user." >&2
    return 1
  fi
  if ! installed; then
    local arch expected name actual
    arch="$(node_arch)"
    if [ "$arch" = arm64 ]; then expected="$NODE_SHA256_ARM64"; else expected="$NODE_SHA256_X64"; fi
    name="node-v${NODE_VERSION}-darwin-${arch}"
    mkdir -p "$NODE_ROOT"
    DOWNLOAD_DIR="$(mktemp -d "${NODE_ROOT}/.download.XXXXXX")"

    echo "Installing Node.js ${NODE_VERSION} for Mercury into ${NODE_DIR}..."
    curl -fsSL --retry 3 --connect-timeout 15 -o "${DOWNLOAD_DIR}/${name}.tar.gz" \
      "https://nodejs.org/dist/v${NODE_VERSION}/${name}.tar.gz"
    actual="$(shasum -a 256 "${DOWNLOAD_DIR}/${name}.tar.gz" | awk '{print $1}')"
    if [ "$actual" != "$expected" ]; then
      echo "Node.js download failed its checksum (got ${actual})." >&2
      return 1
    fi
    tar -xzf "${DOWNLOAD_DIR}/${name}.tar.gz" -C "$DOWNLOAD_DIR"
    rm -rf "$NODE_DIR"
    mv "${DOWNLOAD_DIR}/${name}" "$NODE_DIR"
  fi

  ln -sfn "v${NODE_VERSION}" "${CURRENT_LINK}.next"
  mv -h -f "${CURRENT_LINK}.next" "$CURRENT_LINK"

  # Drop older Node.js versions; running services use current.
  local old
  for old in "${NODE_ROOT}"/v*; do
    [ -d "$old" ] && [ "$old" != "$NODE_DIR" ] && rm -rf "$old"
  done
  echo "Node.js ${NODE_VERSION} ready: ${CURRENT_LINK}/bin/node"
}

case "${1:-}" in
  install) install_node ;;
  bin)
    installed || { echo "Mercury's Node.js ${NODE_VERSION} is not installed." >&2; exit 1; }
    echo "${NODE_DIR}/bin"
    ;;
  version) echo "$NODE_VERSION" ;;
  *) echo "Usage: node-runtime.sh install|bin|version" >&2; exit 2 ;;
esac
