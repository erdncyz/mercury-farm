#!/usr/bin/env bash

set -euo pipefail

# `ssh host '~/.mercury-farm/mercury update'` runs a non-login shell that never
# reads the profile, so Homebrew's node/npm and Docker Desktop's docker are not
# on PATH. Add their standard locations; directories already on PATH keep their place.
for tool_dir in /opt/homebrew/bin /usr/local/bin /Applications/Docker.app/Contents/Resources/bin "$HOME/.docker/bin"; do
  if [[ -d "$tool_dir" && ":${PATH}:" != *":${tool_dir}:"* ]]; then
    PATH="${PATH}:${tool_dir}"
  fi
done
# Mercury's own Node.js (scripts/node-runtime.sh) comes before Homebrew's.
if [[ -x "${MERCURY_HOME:-$HOME/.mercury-farm}/node/current/bin/node" ]]; then
  PATH="${MERCURY_HOME:-$HOME/.mercury-farm}/node/current/bin:${PATH}"
fi
export PATH

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="${PROJECT_DIR}/docker-compose-macos.yaml"
ENV_FILE="${PROJECT_DIR}/scripts/variables.env"
REPOSITORY="${MERCURY_REPOSITORY:-erdncyz/mercury-farm}"
IOS_SERVICE="gui/$(id -u)/com.mercury.ios-provider"
UPDATE_TEMP_INSTALLER=""
UPDATE_CONFIG_BACKUP=""
UPDATE_MARKER=""
UPDATE_LOCK=""
UPDATE_OLD_PROJECT_DIR=""
UPDATE_IN_PROGRESS=0
UPDATE_IOS_AUTO_ENABLED=0

cleanup_update_files() {
  if [[ -n "$UPDATE_TEMP_INSTALLER" ]]; then
    rm -f "$UPDATE_TEMP_INSTALLER"
  fi
}

atomic_restore_config() {
  local source_file="$1"
  local target_file="${INSTALL_ROOT}/config/variables.env"
  local temp_file

  temp_file="$(mktemp "${INSTALL_ROOT}/config/.variables.env.restore.XXXXXX")"
  cp "$source_file" "$temp_file"
  mv "$temp_file" "$target_file"
}

atomic_select_release() {
  local release_dir="$1"

  rm -f "${INSTALL_ROOT}/current.rollback"
  ln -s "$release_dir" "${INSTALL_ROOT}/current.rollback"
  mv -h -f "${INSTALL_ROOT}/current.rollback" "${INSTALL_ROOT}/current"
}

if [[ -n "${MERCURY_HOME:-}" ]]; then
  INSTALL_ROOT="$MERCURY_HOME"
elif [[ "$(basename "$(dirname "$PROJECT_DIR")")" == "releases" ]]; then
  INSTALL_ROOT="$(cd "$PROJECT_DIR/../.." && pwd)"
else
  INSTALL_ROOT="$PROJECT_DIR"
fi

UPDATE_MARKER="${INSTALL_ROOT}/.update-in-progress"
UPDATE_LOCK="${INSTALL_ROOT}/.update.lock"

requested_command="${1:-help}"
lock_required=0
looks_only=0
case "$requested_command" in
  update|up|down|ios|ios-auto|auth)
    lock_required=1
    ;;
  status|logs|cert|version|help|-h|--help)
    looks_only=1
    ;;
esac
busy_message="Another mercury command is still running. Try again when it has finished."

if [[ "${MERCURY_UPDATE_ACTIVE:-0}" != "1" && \
  "${MERCURY_UPDATE_LOCK_HELD:-0}" != "1" ]]; then
  if [[ "$looks_only" -eq 1 ]] && ! /usr/bin/lockf -k -s -t 0 "$UPDATE_LOCK" /usr/bin/true; then
    # A command that only looks does not disturb the one at work, whose half-done update is not one to recover from.
    MERCURY_UPDATE_ACTIVE=1
  elif [[ -f "$UPDATE_MARKER" || "$lock_required" -eq 1 ]]; then
    set +e
    /usr/bin/lockf -k -t 0 "$UPDATE_LOCK" \
      /usr/bin/env \
        MERCURY_HOME="$INSTALL_ROOT" \
        MERCURY_UPDATE_LOCK_HELD=1 \
        /bin/bash "$PROJECT_DIR/scripts/mercuryctl.sh" "$@"
    lock_exit=$?
    set -e

    if [[ "$lock_exit" -eq 75 ]]; then
      echo "$busy_message" >&2
    fi
    exit "$lock_exit"
  elif ! /usr/bin/lockf -k -t 0 "$UPDATE_LOCK" /usr/bin/true; then
    echo "$busy_message" >&2
    exit 1
  fi
fi

recover_interrupted_update() {
  local backup_file="${INSTALL_ROOT}/config/variables.env.update-backup"
  local ios_auto_enabled
  local previous_project

  [[ -f "$UPDATE_MARKER" ]] || return 0
  previous_project="$(sed -n '1p' "$UPDATE_MARKER" | tr -d '\r\n')"
  ios_auto_enabled="$(sed -n '2p' "$UPDATE_MARKER" | tr -d '\r\n')"
  ios_auto_enabled="${ios_auto_enabled:-0}"

  if [[ ! -f "$backup_file" || \
    ! -f "${previous_project}/scripts/mercuryctl.sh" ]]; then
    echo "Incomplete update recovery data in $INSTALL_ROOT." >&2
    return 1
  fi

  echo "Recovering an interrupted Mercury update." >&2
  atomic_restore_config "$backup_file"
  atomic_select_release "$previous_project"

  if ! MERCURY_UPDATE_ACTIVE=1 \
    /bin/bash "${previous_project}/scripts/mercuryctl.sh" up; then
    echo "Recovery selected the previous release, but its stack is not healthy." >&2
    return 1
  fi

  if [[ "$ios_auto_enabled" -eq 1 ]]; then
    if ! /bin/bash "${previous_project}/scripts/deploy-ios-provider-runtime.sh"; then
      echo "Recovery could not restore the previous iOS provider." >&2
      return 1
    fi
  fi

  rm -f "$UPDATE_MARKER" "$backup_file"

  if [[ "$previous_project" != "$PROJECT_DIR" ]]; then
    exec /bin/bash "${previous_project}/scripts/mercuryctl.sh" "$@"
  fi
}

if [[ "${MERCURY_UPDATE_ACTIVE:-0}" != "1" ]]; then
  if [[ -f "$UPDATE_MARKER" ]]; then
    recover_interrupted_update "$@"
  fi
fi

rollback_update() {
  local previous_project="$UPDATE_OLD_PROJECT_DIR"
  local recovery_ok=1

  [[ "$UPDATE_IN_PROGRESS" -eq 1 ]] || return 0
  UPDATE_IN_PROGRESS=0
  echo "Update failed; restoring the previous Mercury release." >&2

  atomic_restore_config "$UPDATE_CONFIG_BACKUP"
  atomic_select_release "$previous_project"

  if ! MERCURY_UPDATE_ACTIVE=1 \
    /bin/bash "${previous_project}/scripts/mercuryctl.sh" up; then
    echo "Previous release was selected, but its Docker stack could not be refreshed." >&2
    recovery_ok=0
  fi

  if [[ "$UPDATE_IOS_AUTO_ENABLED" -eq 1 ]]; then
    if ! /bin/bash "${previous_project}/scripts/deploy-ios-provider-runtime.sh"; then
      echo "Previous release was selected, but its iOS provider could not be restored." >&2
      recovery_ok=0
    fi
  fi

  if [[ "$recovery_ok" -eq 1 ]]; then
    rm -f "$UPDATE_MARKER" "$UPDATE_CONFIG_BACKUP"
  fi

  echo "UPDATE DID NOT TAKE EFFECT: Mercury is still on the previous release." >&2
  echo "Fix the error reported above, then run 'mercury update' again." >&2
}

cleanup_update_transaction() {
  local exit_code=$?
  trap - EXIT HUP INT TERM

  if [[ "$UPDATE_IN_PROGRESS" -eq 1 ]]; then
    rollback_update
    if [[ "$exit_code" -eq 0 ]]; then
      exit_code=1
    fi
  fi

  cleanup_update_files
  exit "$exit_code"
}

usage() {
  cat <<'EOF'
Manage a Mercury installation.

Usage: mercury <command> [options]

Commands:
  up       Pull the pinned image and start or refresh the Docker stack
  update   Install the latest release, then refresh the Docker stack
  status   Show Docker services and the host iOS provider status
  logs     Follow Docker service logs (accepts docker compose logs options)
  down     Stop the Docker stack without deleting persistent volumes
  ios      Run the iOS provider in the foreground
  ios-auto Install or refresh the iOS provider LaunchAgent
  ios-tunnel [install|uninstall|status|pair-tv]
           Manage the root tunnel for the native iOS 27+ screen stream; pair-tv
           pairs an Apple TV with it (tvOS 27 or later, once per TV)
  samsung-tv ADDRESS
           Connect a Samsung (Tizen) TV for as long as this command runs
  appium [--uninstall]
           Install or update the managed Appium server (Inspector tab, iOS and Android
           tests), including Java 17 and the Android SDK it needs for Android
  wda-signing [TEAM_ID [BUNDLE_ID]]
           Show or save the Apple team that signs WebDriverAgent on this host
  cert [FILE]
           Show how to make browsers trust Mercury's certificate (optionally save it)
  auth [mock|ldap [options]]
           Show or change how users sign in: any name and email, or company LDAP
  version  Show the installed release and Docker image
  help     Show this help
EOF
}

require_docker() {
  if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
    echo "Docker Desktop with Compose v2 is required." >&2
    exit 1
  fi
}

compose() {
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}

prepare_host_adb() {
  [[ "$(uname -s)" == "Darwin" ]] || return 0

  if [[ "$(read_env MERCURY_ADB_DOCKER_ACCESS)" != "true" ]]; then
    return 0
  fi

  if ! command -v adb >/dev/null 2>&1; then
    echo "Warning: adb is not installed; Android USB devices will be unavailable." >&2
    return 0
  fi

  # Docker Desktop reaches the macOS host over host.docker.internal, so an ADB
  # server bound only to 127.0.0.1 is not sufficient. Avoid disrupting healthy
  # workers when the server is already listening on all host interfaces.
  if lsof -nP -iTCP:5037 -sTCP:LISTEN 2>/dev/null | grep -Eq 'TCP (\*|0\.0\.0\.0|\[::\]):5037'; then
    return 0
  fi

  echo "Starting the host ADB server for Docker access on TCP port 5037..."
  adb kill-server >/dev/null 2>&1 || true
  adb -a start-server
}

# Mercury's Appium connects to reserved Android devices with this Mac's ADB key.
# Trust it in the provider so no user has to add it to their account.
# Returns 0 when the trusted key changed and the provider must be recreated.
sync_trusted_adb_key() {
  [[ "$(uname -s)" == "Darwin" ]] || return 1
  local status=0
  MERCURY_HOME="$INSTALL_ROOT" /bin/bash "$PROJECT_DIR/scripts/android-toolchain.sh" trust-key "$ENV_FILE" || status=$?
  [[ "$status" -eq 10 ]]
}

read_env() {
  local key="$1"
  awk -F= -v key="$key" '$1 == key { print substr($0, index($0, "=") + 1); exit }' "$ENV_FILE"
}

download_file() {
  local destination="$1"
  local url="$2"
  local attempt

  for attempt in 1 2 3; do
    rm -f "${destination}.part"
    if curl --fail --location --silent --show-error --connect-timeout 15 \
      "$url" --output "${destination}.part"; then
      mv "${destination}.part" "$destination"
      return 0
    fi

    if [[ "$attempt" -lt 3 ]]; then
      echo "Download failed; retrying (${attempt}/3)..." >&2
      sleep 2
    fi
  done

  rm -f "${destination}.part"
  return 1
}

wait_for_stack() {
  local domain
  local port
  local healthy_checks=0
  local service
  local service_id
  local service_state
  local services_ready
  local required_services=(
    nginx
    mercury-mongo
    mercury-app
    mercury-auth
    mercury-processor
    mercury-reaper
    mercury-storage-plugin-apk
    mercury-storage-plugin-image
    mercury-storage-temp
    mercury-triproxy-app
    mercury-triproxy-dev
    mercury-websocket
    mercury-api
    mercury-api-groups-engine
    mercury-provider
  )

  domain="$(read_env MERCURY_DOMAIN)"
  domain="${domain:-localhost}"
  port="$(read_env MERCURY_PORT)"
  port="${port:-443}"

  for _ in {1..90}; do
    services_ready=1
    for service in "${required_services[@]}"; do
      service_id="$(compose ps -q "$service" 2>/dev/null || true)"
      if [[ -z "$service_id" ]]; then
        services_ready=0
        break
      fi

      service_state="$(docker inspect \
        --format '{{.State.Status}}{{if .State.Health}} {{.State.Health.Status}}{{end}}' \
        "$service_id" 2>/dev/null || true)"
      if [[ "$service_state" != "running" && "$service_state" != "running healthy" ]]; then
        services_ready=0
        break
      fi
    done

    if [[ "$services_ready" -eq 1 ]] && \
      curl --insecure --fail --location --silent --output /dev/null --max-time 5 \
        --resolve "${domain}:${port}:127.0.0.1" "https://${domain}:${port}/"; then
      healthy_checks=$((healthy_checks + 1))
      if [[ "$healthy_checks" -ge 3 ]]; then
        return 0
      fi
    else
      healthy_checks=0
    fi

    sleep 2
  done

  echo "Mercury did not become healthy within 180 seconds." >&2
  if [[ "$services_ready" -ne 1 ]]; then
    echo "Service not running: ${service:-unknown}" >&2
  fi
  return 1
}

# The address in the command line of a provider. Its devices name it for their screens, and it takes over
# another one only when it starts.
provider_address() {
  sed -n 's/.* --public-ip \([^ ]*\).*/\1/p'
}

docker_provider_address() {
  docker inspect --format '{{join .Config.Cmd " "}}' mercury-provider 2>/dev/null | provider_address || true
}

ios_provider_address() {
  local pid
  pid="$(launchctl print "$IOS_SERVICE" 2>/dev/null | awk '$1 == "pid" { print $3; exit }' || true)"
  [[ -z "$pid" ]] || ps -ww -o command= -p "$pid" 2>/dev/null | provider_address || true
}

configured_address() {
  local domain
  domain="$(read_env MERCURY_DOMAIN | tr -d "'\"")"
  echo "${domain:-localhost}"
}

# A Mac that joins another network gets another address. Tells whether Mercury still uses the old one.
warn_old_address() {
  local address used
  address="$(/bin/bash "$PROJECT_DIR/scripts/auto-configure-network.sh" --print)"
  address="${address:-$(configured_address)}"
  for used in "$(docker_provider_address)" "$(ios_provider_address)"; do
    if [[ -n "$used" && "$used" != "$address" ]]; then
      cat >&2 <<EOF

WARNING: Mercury was started with the address ${used}. Its address is ${address} now.
Take it over with: ${INSTALL_ROOT}/mercury up
EOF
      return 0
    fi
  done
  return 1
}

# Docker Desktop 4.97 and later opens ports below 1024, so 80 and 443, to this Mac's loopback address
# alone until a setting is on. wait_for_stack asks over loopback, so it does not notice.
warn_closed_address() {
  [[ "$(uname -s)" == "Darwin" ]] || return 0
  local domain port status=0
  domain="$(read_env MERCURY_DOMAIN)"
  port="$(read_env MERCURY_PORT)"
  case "$domain" in
    "" | localhost | 127.*) return 0 ;;
  esac

  curl --insecure --silent --output /dev/null --noproxy '*' --max-time 5 \
    "https://${domain}:${port:-443}/" || status=$?
  # Docker accepts such a connection and drops it at once. Other failures have other reasons.
  case "$status" in
    35 | 52 | 56) ;;
    *) return 0 ;;
  esac
  cat >&2 <<EOF

WARNING: https://${domain} drops every connection, so nobody can open Mercury there yet.
Docker Desktop 4.97 and later opens this address only when its setting is on. Turn it on:
  Docker Desktop > Settings > Advanced > Allow privileged port forwarding to external machines > Apply
Then run again: ${INSTALL_ROOT}/mercury up
EOF
}

command_up() {
  require_docker
  /bin/bash "$PROJECT_DIR/scripts/auto-configure-network.sh"
  prepare_host_adb
  # compose up below recreates the provider when the trusted key changed.
  sync_trusted_adb_key || true
  # A release pins a registry digest and always pulls it. A locally built image
  # (installed with MERCURY_LOCAL_IMAGE) has no registry copy: pull only the
  # images that are missing (MongoDB, nginx) and keep the local one.
  if [[ "$(read_env MERCURY_IMAGE | tr -d "'\"")" == *@sha256:* ]]; then
    compose pull
  else
    compose pull --policy missing
  fi
  compose up -d --no-build --remove-orphans
  compose restart nginx

  if ! wait_for_stack; then
    return 1
  fi

  local domain ios_address
  domain="$(configured_address)"
  ios_address="$(ios_provider_address)"
  if [[ -n "$ios_address" && "$ios_address" != "$domain" ]]; then
    echo "Restarting the iOS provider: it still uses the address ${ios_address}."
    launchctl kickstart -k "$IOS_SERVICE"
  fi

  echo "Mercury is running at https://${domain}"
  echo "To remove the browser's certificate warning, see: mercury cert"
  local auth_mode
  auth_mode="$(read_env AUTH_MODE | tr -d "'\"")"
  if [[ "${auth_mode:-mock}" == "mock" ]]; then
    echo "Anyone can sign in with any name and email. To use your company directory: mercury auth ldap"
  fi
  warn_closed_address
}

# Prints Mercury's certificate and how to make browsers trust it. The
# certificate is created on this Mac, so browsers warn until it is trusted.
command_cert() {
  require_docker
  local domain output="${1:-}"
  domain="$(read_env MERCURY_DOMAIN)"
  domain="${domain:-localhost}"

  local pem
  if ! pem="$(docker exec mercury-nginx cat /etc/nginx/ssl/cert.pem 2>/dev/null)" || [[ -z "$pem" ]]; then
    echo "Mercury is not running. Start it with: mercury up" >&2
    exit 1
  fi
  if [[ -n "$output" ]]; then
    printf '%s\n' "$pem" > "$output"
    echo "Saved the certificate to $output"
  fi

  local fingerprint
  fingerprint="$(printf '%s\n' "$pem" | openssl x509 -noout -fingerprint -sha256 2>/dev/null | sed 's/^.*=//')"

  cat <<EOF
Certificate for https://${domain}
SHA-256 fingerprint: ${fingerprint:-unknown}

Each computer that opens Mercury trusts it once; the warning is then gone.
Download: http://${domain}/mercury.crt

macOS (Chrome, Safari, Edge), in Terminal:
  curl -fsSO http://${domain}/mercury.crt && sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain mercury.crt

Windows (Chrome, Edge), in PowerShell as administrator:
  curl.exe -fsSo mercury.crt http://${domain}/mercury.crt; certutil -addstore -f Root mercury.crt

Firefox: nothing to install. On its warning page choose Advanced > Proceed once;
Firefox remembers it.

Restart the browser afterwards. Trust it again if MERCURY_DOMAIN changes,
because Mercury then creates a new certificate.
EOF
}

command_update() {
  local temp_installer
  local config_backup
  local config_backup_temp
  local marker_temp
  local ios_auto_enabled=0
  local android_only=0
  local installer_url
  local old_project_dir="$PROJECT_DIR"
  temp_installer="$(mktemp)"
  UPDATE_TEMP_INSTALLER="$temp_installer"
  installer_url="${MERCURY_INSTALLER_URL:-https://github.com/${REPOSITORY}/releases/latest/download/install.sh}"
  trap 'exit 130' HUP INT TERM
  trap 'cleanup_update_transaction' EXIT

  if launchctl print "$IOS_SERVICE" >/dev/null 2>&1; then
    ios_auto_enabled=1
  fi
  if [[ ! -x "${PROJECT_DIR}/node_modules/.bin/tsx" ]]; then
    android_only=1
  fi

  echo "Checking the latest Mercury release..."
  if ! download_file "$temp_installer" "$installer_url"; then
    echo "Could not download the Mercury installer after 3 attempts." >&2
    return 1
  fi

  config_backup="${INSTALL_ROOT}/config/variables.env.update-backup"
  config_backup_temp="$(mktemp "${INSTALL_ROOT}/config/.variables.env.update.XXXXXX")"
  cp "$ENV_FILE" "$config_backup_temp"
  mv "$config_backup_temp" "$config_backup"

  marker_temp="$(mktemp "${INSTALL_ROOT}/.update-in-progress.XXXXXX")"
  printf '%s\n%s\n' "$old_project_dir" "$ios_auto_enabled" > "$marker_temp"
  mv "$marker_temp" "$UPDATE_MARKER"

  UPDATE_CONFIG_BACKUP="$config_backup"
  UPDATE_OLD_PROJECT_DIR="$old_project_dir"
  UPDATE_IOS_AUTO_ENABLED="$ios_auto_enabled"
  UPDATE_IN_PROGRESS=1

  if [[ "$android_only" -eq 1 ]]; then
    if ! MERCURY_HOME="$INSTALL_ROOT" MERCURY_REPOSITORY="$REPOSITORY" \
      MERCURY_UPDATE_ACTIVE=1 /bin/bash "$temp_installer" --android-only; then
      rollback_update
      return 1
    fi
  else
    if ! MERCURY_HOME="$INSTALL_ROOT" MERCURY_REPOSITORY="$REPOSITORY" \
      MERCURY_UPDATE_ACTIVE=1 /bin/bash "$temp_installer"; then
      rollback_update
      return 1
    fi
  fi

  if ! MERCURY_UPDATE_ACTIVE=1 \
    /bin/bash "${INSTALL_ROOT}/current/scripts/mercuryctl.sh" up; then
    rollback_update
    return 1
  fi

  if [[ "$ios_auto_enabled" -eq 1 ]]; then
    if ! /bin/bash "${INSTALL_ROOT}/current/scripts/deploy-ios-provider-runtime.sh"; then
      rollback_update
      return 1
    fi
  elif [[ -f "$HOME/Library/LaunchAgents/com.mercury.appium.plist" ]] || command -v adb >/dev/null 2>&1; then
    # The iOS deploy refreshes Appium itself; Android-only hosts install or refresh
    # it here, with the Android toolchain, so Android tests need no manual setup.
    MERCURY_HOME="$INSTALL_ROOT" /bin/bash "${INSTALL_ROOT}/current/scripts/install-appium.sh" ||
      echo "WARNING: Could not update the managed Appium server. Retry: ~/.mercury-farm/mercury appium" >&2
  fi

  UPDATE_IN_PROGRESS=0
  rm -f "$UPDATE_MARKER" "$UPDATE_CONFIG_BACKUP"
  cleanup_update_files
  trap - EXIT HUP INT TERM

  local new_release=""
  if [[ -f "${INSTALL_ROOT}/current/.release-version" ]]; then
    new_release="$(tr -d '[:space:]' < "${INSTALL_ROOT}/current/.release-version")"
  fi
  echo "Mercury update completed successfully.${new_release:+ Installed release: ${new_release}}"
}

# Changes the sign-in method in variables.env, then recreates the services that
# read it: the auth unit runs the chosen method and the app redirects there.
command_auth() {
  local status=0
  /bin/bash "$PROJECT_DIR/scripts/auth-config.sh" "$ENV_FILE" "$@" || status=$?
  [[ "$status" -eq 10 ]] || return "$status"

  if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1 || \
    [[ -z "$(compose ps -q mercury-auth 2>/dev/null)" ]]; then
    echo "Saved. It applies the next time you run: mercury up"
    return 0
  fi
  echo "Restarting the sign-in and web services..."
  compose up -d --no-build --force-recreate mercury-auth mercury-app
  echo "Done. New sign-ins use the new method."
}

command_status() {
  require_docker
  compose ps
  # Nothing answers at an old address, whatever Docker's settings are.
  warn_old_address || warn_closed_address

  if launchctl print "$IOS_SERVICE" >/dev/null 2>&1; then
    echo "iOS provider LaunchAgent: running"
    local team
    team="$(sed -n 's/^IOS_WDA_DEVELOPMENT_TEAM=//p' "$HOME/.mercury-farm-runtime/.ios-provider.env" 2>/dev/null | tail -n 1)"
    echo "WDA signing team: ${team:-not set (run: ~/.mercury-farm/mercury wda-signing)}"
    local pinned_node
    pinned_node="$(/bin/bash "$PROJECT_DIR/scripts/node-runtime.sh" version 2>/dev/null || true)"
    if [[ -x "${INSTALL_ROOT}/node/current/bin/node" ]] &&
      [[ "$("${INSTALL_ROOT}/node/current/bin/node" -v 2>/dev/null)" == "v${pinned_node}" ]]; then
      echo "Node.js (iOS provider, Appium): ${pinned_node}"
    else
      echo "Node.js (iOS provider, Appium): Mercury's ${pinned_node} missing, using $(command -v node || echo none) (run: ~/.mercury-farm/mercury ios-auto)"
    fi
    if MERCURY_HOME="$INSTALL_ROOT" /bin/bash "$PROJECT_DIR/scripts/install-ios-native.sh" fastinput-current; then
      echo "iOS 27+ touch input helper: installed"
    elif [[ -x "${INSTALL_ROOT}/native/fastinput-helper" ]]; then
      echo "iOS 27+ touch input helper: outdated, touches can get lost (run: ~/.mercury-farm/mercury ios-auto)"
    else
      echo "iOS 27+ touch input helper: missing (run: ~/.mercury-farm/mercury ios-auto)"
    fi
    if [[ -x "${INSTALL_ROOT}/native/idb_companion" && -x "${INSTALL_ROOT}/native/Resources/SimulatorFrameworkBridge-iOS" ]]; then
      echo "iOS simulator helper (idb_companion): installed"
    elif [[ -x "${INSTALL_ROOT}/native/idb_companion" ]]; then
      echo "iOS simulator helper (idb_companion): incomplete, the iPhone Duo cannot fold (run: ~/.mercury-farm/mercury ios-auto)"
    elif [[ "$(read_env IOS_ALLOW_SIMULATORS 2>/dev/null)" == 1 ]]; then
      echo "iOS simulator helper (idb_companion): missing, simulators open to a blank screen (run: ~/.mercury-farm/mercury ios-auto)"
    else
      echo "iOS simulator helper (idb_companion): not installed (simulators off)"
    fi
  else
    echo "iOS provider LaunchAgent: not installed"
  fi

  if curl -fsS --max-time 3 http://127.0.0.1:4723/appium/status >/dev/null 2>&1; then
    echo "Appium server: running (http://$(read_env MERCURY_DOMAIN)/appium)"
  elif [[ -f "$HOME/Library/LaunchAgents/com.mercury.appium.plist" ]]; then
    echo "Appium server: not responding (run: ~/.mercury-farm/mercury appium)"
  else
    echo "Appium server: not installed (run: ~/.mercury-farm/mercury appium)"
  fi
  MERCURY_HOME="$INSTALL_ROOT" /bin/bash "$PROJECT_DIR/scripts/android-toolchain.sh" status "$ENV_FILE" || true
}

command_version() {
  local release_version="source checkout"
  if [[ -f "${PROJECT_DIR}/.release-version" ]]; then
    release_version="$(tr -d '[:space:]' < "${PROJECT_DIR}/.release-version")"
  fi

  echo "Release: $release_version"
  echo "Image: $(read_env MERCURY_IMAGE || true)"
}

command_name="${1:-help}"
if [[ $# -gt 0 ]]; then
  shift
fi

case "$command_name" in
  up)
    command_up
    ;;
  update)
    command_update
    ;;
  status)
    command_status
    ;;
  logs)
    require_docker
    compose logs -f "$@"
    ;;
  down)
    require_docker
    compose down
    ;;
  ios)
    if [[ ! -x "${PROJECT_DIR}/node_modules/.bin/tsx" ]]; then
      echo "The iOS provider is not installed. Run the installer without --android-only." >&2
      exit 1
    fi
    exec /bin/bash "$PROJECT_DIR/scripts/start-ios-provider.sh" "$@"
    ;;
  ios-auto)
    if [[ ! -x "${PROJECT_DIR}/node_modules/.bin/tsx" ]]; then
      echo "The iOS provider is not installed. Run the installer without --android-only." >&2
      exit 1
    fi
    exec /bin/bash "$PROJECT_DIR/scripts/deploy-ios-provider-runtime.sh" "$@"
    ;;
  ios-tunnel)
    exec /bin/bash "$PROJECT_DIR/scripts/ios-tunnel.sh" "$@"
    ;;
  samsung-tv)
    if [[ ! -d "${PROJECT_DIR}/node_modules" ]]; then
      echo "Samsung TVs need the full installation. Run the installer without --android-only." >&2
      exit 1
    fi
    MERCURY_HOME="$INSTALL_ROOT" exec /bin/bash "$PROJECT_DIR/scripts/start-samsung-tv.sh" "$@"
    ;;
  appium)
    MERCURY_HOME="$INSTALL_ROOT" /bin/bash "$PROJECT_DIR/scripts/install-appium.sh" "$@"
    if [[ "${1:-}" != "--uninstall" ]] && sync_trusted_adb_key && \
      command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
      echo "Restarting the Android provider so it trusts this Mac's ADB key..."
      compose up -d --no-build mercury-provider
    fi
    ;;
  wda-signing)
    MERCURY_HOME="$INSTALL_ROOT" exec /bin/bash "$PROJECT_DIR/scripts/wda-signing.sh" "$@"
    ;;
  cert)
    command_cert "$@"
    ;;
  auth)
    command_auth "$@"
    ;;
  version)
    command_version
    ;;
  help|-h|--help)
    usage
    ;;
  *)
    echo "Unknown command: $command_name" >&2
    usage >&2
    exit 2
    ;;
esac
