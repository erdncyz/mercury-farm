#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
VARS_FILE="$PROJECT_DIR/scripts/variables.env"
DOTENV_FILE="$PROJECT_DIR/.env"

read_mode() {
  local mode=""

  if [[ -f "$DOTENV_FILE" ]]; then
    mode="$(awk -F= '/^MERCURY_DOMAIN_MODE=/{print $2; exit}' "$DOTENV_FILE" | tr -d '[:space:]' || true)"
  fi

  if [[ -z "$mode" && -f "$VARS_FILE" ]]; then
    mode="$(awk -F= '/^MERCURY_DOMAIN_MODE=/{print $2; exit}' "$VARS_FILE" | tr -d '[:space:]' || true)"
  fi

  if [[ -z "$mode" ]]; then
    mode="auto"
  fi

  echo "$mode"
}

get_lan_ip() {
  local ip=""
  local iface=""

  is_usable_ipv4() {
    case "$1" in
      ""|0.*|127.*|169.254.*)
        return 1
        ;;
      *)
        return 0
        ;;
    esac
  }

  # Prefer the interface that actually owns the default route. Interface names
  # are not stable across Macs, and en0 can be an unplugged/link-local adapter.
  iface="$(route -n get default 2>/dev/null | awk '/interface:/{print $2; exit}')"
  if [[ -n "$iface" ]]; then
    ip="$(ipconfig getifaddr "$iface" 2>/dev/null || true)"
    if is_usable_ipv4 "$ip"; then
      echo "$ip"
      return 0
    fi
  fi

  for iface in en0 en1 en2 en3 en4 en5; do
    ip="$(ipconfig getifaddr "$iface" 2>/dev/null || true)"
    if is_usable_ipv4 "$ip"; then
      echo "$ip"
      return 0
    fi
  done

  ip="$(ifconfig | awk '/inet / && $2 !~ /^127\./ && $2 !~ /^169\.254\./ && $2 !~ /^0\./ {print $2; exit}')"
  if is_usable_ipv4 "$ip"; then
    echo "$ip"
    return 0
  fi

  return 1
}

update_domain_in_file() {
  local file="$1"
  local ip="$2"
  local target_file="$file"

  [[ -f "$file" ]] || return 0

  if [[ -L "$file" ]]; then
    target_file="$(readlink "$file")"
    if [[ "$target_file" != /* ]]; then
      target_file="$(cd "$(dirname "$file")" && pwd)/$target_file"
    fi
  fi

  local tmp_file
  tmp_file="$(mktemp "$(dirname "$target_file")/.variables.env.XXXXXX")"

  awk -v ip="$ip" '
    BEGIN {updated=0}
    /^MERCURY_DOMAIN=/ {print "MERCURY_DOMAIN=" ip; updated=1; next}
    {print}
    END {if (!updated) print "MERCURY_DOMAIN=" ip}
  ' "$target_file" > "$tmp_file"

  mv "$tmp_file" "$target_file"
}

MODE="$(read_mode)"
if [[ "$MODE" == "manual" ]]; then
  exit 0
fi

LAN_IP="$(get_lan_ip || true)"
# Only says which address it would write.
if [[ "${1:-}" == "--print" ]]; then
  echo "$LAN_IP"
  exit 0
fi

if [[ -z "$LAN_IP" ]]; then
  echo "Could not determine LAN IP; keeping current MERCURY_DOMAIN." >&2
  exit 0
fi

update_domain_in_file "$VARS_FILE" "$LAN_IP"
update_domain_in_file "$DOTENV_FILE" "$LAN_IP"

echo "Auto-configured MERCURY_DOMAIN=$LAN_IP"
