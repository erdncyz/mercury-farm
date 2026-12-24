#!/bin/bash
# Saves the WebDriverAgent signing team of this host. Never run with sudo.
#   wda-signing.sh                       show the saved team and the teams of this Mac's certificates
#   wda-signing.sh TEAM_ID [BUNDLE_ID]   save them and restart the iOS provider
set -euo pipefail

MERCURY_HOME="${MERCURY_HOME:-$HOME/.mercury-farm}"
ENV_PATH="$MERCURY_HOME/.ios-provider.env"
RUNTIME_DIR="$HOME/.mercury-farm-runtime"
LABEL="com.mercury.ios-provider"
USER_UID="$(id -u)"

if [ "$USER_UID" -eq 0 ]; then
  echo "Run without sudo: signing uses the logged-in user's keychain." >&2
  exit 1
fi

saved_value() {
  [ -f "$ENV_PATH" ] || return 0
  sed -n "s/^$1=//p" "$ENV_PATH" | tail -n 1
}

# The team ID is the OU of each unexpired Apple Development certificate.
list_teams() {
  local tmp pem subject team org
  tmp="$(mktemp -d)"
  security find-certificate -a -c "Apple Development" -p 2>/dev/null |
    awk -v dir="$tmp" '/BEGIN CERTIFICATE/ { n++ } n { print > (dir "/" n ".pem") }'
  for pem in "$tmp"/*.pem; do
    [ -f "$pem" ] || continue
    /usr/bin/openssl x509 -in "$pem" -noout -checkend 0 >/dev/null 2>&1 || continue
    subject="$(/usr/bin/openssl x509 -in "$pem" -noout -subject 2>/dev/null)"
    team="$(grep -Eo 'OU ?= ?[A-Z0-9]{10}' <<< "$subject" | grep -Eo '[A-Z0-9]{10}$' || true)"
    org="$(grep -Eo '(^|[/, ])O ?= ?[^/,]+' <<< "$subject" | sed -E 's/^[/, ]?O ?= ?//' || true)"
    if [ -n "$team" ]; then
      printf '  %s  %s\n' "$team" "$org"
    fi
  done | sort -u
  rm -rf "$tmp"
}

if [ $# -eq 0 ]; then
  team="$(saved_value IOS_WDA_DEVELOPMENT_TEAM)"
  bundle="$(saved_value IOS_WDA_BUNDLE_ID)"
  if [ -n "$team" ]; then
    echo "Saved WDA signing team: $team${bundle:+ (bundle ID $bundle)}"
  else
    echo "No WDA signing team saved in $ENV_PATH."
  fi
  teams="$(list_teams)"
  if [ -n "$teams" ]; then
    echo "Teams of this Mac's Apple Development certificates:"
    echo "$teams"
  else
    echo "No Apple Development certificate found. In Xcode > Settings > Apple Accounts (older versions: Accounts),"
    echo "add your Apple ID, select your team and choose Manage Certificates > + > Apple Development."
  fi
  echo "Save one with: ~/.mercury-farm/mercury wda-signing TEAM_ID [BUNDLE_ID]"
  exit 0
fi

team="$1"
bundle="${2:-}"
if [[ ! "$team" =~ ^[A-Z0-9]{10}$ ]]; then
  echo "TEAM_ID must be the 10-character Apple team identifier, e.g. AB12CD34EF." >&2
  exit 2
fi
if [ -n "$bundle" ] && [[ ! "$bundle" =~ ^[A-Za-z0-9.-]+$ ]]; then
  echo "BUNDLE_ID may only contain letters, digits, dots and hyphens." >&2
  exit 2
fi

mkdir -p "$MERCURY_HOME"
tmp_env="$(mktemp "$MERCURY_HOME/.ios-provider.env.XXXXXX")"
if [ -f "$ENV_PATH" ]; then
  grep -Ev '^IOS_WDA_(DEVELOPMENT_TEAM|BUNDLE_ID)=' "$ENV_PATH" > "$tmp_env" || true
fi
echo "IOS_WDA_DEVELOPMENT_TEAM=$team" >> "$tmp_env"
if [ -n "$bundle" ]; then
  echo "IOS_WDA_BUNDLE_ID=$bundle" >> "$tmp_env"
fi
mv "$tmp_env" "$ENV_PATH"
echo "Saved WDA signing team $team${bundle:+ and bundle ID $bundle} in $ENV_PATH."

if [ -d "$RUNTIME_DIR" ]; then
  cp "$ENV_PATH" "$RUNTIME_DIR/.ios-provider.env"
fi
if launchctl print "gui/${USER_UID}/${LABEL}" >/dev/null 2>&1; then
  echo "Restarting the iOS provider; WDA is rebuilt with the new team on the next device start."
  launchctl kickstart -k "gui/${USER_UID}/${LABEL}"
fi
