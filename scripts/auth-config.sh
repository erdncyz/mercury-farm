#!/usr/bin/env bash
# Shows or changes how users sign in to Mercury.
#
#   auth-config.sh ENV_FILE                     show the current login method
#   auth-config.sh ENV_FILE mock                any name and email can sign in
#   auth-config.sh ENV_FILE ldap [options]      sign in with the company directory
#
# Exits 10 when the configuration changed and the auth and app services must be
# recreated; mercuryctl does that. Values are written single-quoted so Docker
# Compose keeps `$`, `#` and spaces in passwords and DNs exactly as typed.

set -euo pipefail

CHANGED=10
ENV_FILE="${1:?usage: auth-config.sh ENV_FILE [show|mock|ldap] [options]}"
shift

[[ -f "$ENV_FILE" ]] || { echo "No configuration file at $ENV_FILE" >&2; exit 1; }

usage() {
  cat <<'EOF'
Usage: mercury auth [show]
       mercury auth mock
       mercury auth ldap [options]

Sign-in methods:
  mock   Anyone can sign in with any name and email (default)
  ldap   Users sign in with their company directory username and password

LDAP options (asked interactively when missing; current values are kept):
  --url URL               ldap://host:389 or ldaps://host:636
  --bind-dn DN            Service account that searches the directory
  --bind-password         Ask for the service account password (hidden)
                          Non-interactive: set MERCURY_LDAP_BIND_PASSWORD
  --search-dn DN          Where users are searched, e.g. ou=People,dc=example,dc=com
  --search-field FIELD    Attribute users type as username:
                          sAMAccountName (Active Directory) or uid (OpenLDAP)
  --username-field FIELD  Attribute shown as the user's name (default: cn)
  --search-filter FILTER  Extra LDAP filter, e.g. (memberOf=cn=qa,ou=Groups,dc=example,dc=com)
  --ca-file FILE          Company CA certificate (PEM) for ldaps:// servers
  --admin-group NAME      Members of this group (its cn) become Mercury admins
  --admin-user NAMES      Comma-separated usernames or emails that become admins
  --timeout MS            Directory timeout in milliseconds (default: 1000)
EOF
}

env_target() {
  local target="$ENV_FILE"
  if [[ -L "$ENV_FILE" ]]; then
    target="$(readlink "$ENV_FILE")"
    if [[ "$target" != /* ]]; then
      target="$(cd "$(dirname "$ENV_FILE")" && pwd -P)/$target"
    fi
  fi
  printf '%s\n' "$target"
}

env_get() {
  local raw single double
  single="^'(.*)'$"
  double='^"(.*)"$'
  raw="$(awk -F= -v key="$1" '$1 == key { print substr($0, index($0, "=") + 1); exit }' "$ENV_FILE")"
  if [[ "$raw" =~ $single || "$raw" =~ $double ]]; then
    raw="${BASH_REMATCH[1]}"
  fi
  printf '%s' "$raw"
}

# Writes KEY='value'. ENVIRON keeps backslashes that `awk -v` would interpret.
env_set() {
  local key="$1" value="$2" target tmp line
  if [[ "$value" == *"'"* || "$value" == *$'\n'* ]]; then
    echo "The value for $key cannot contain a single quote or a line break." >&2
    exit 1
  fi
  line="$key='$value'"
  [[ -n "$value" ]] || line="$key="
  target="$(env_target)"
  tmp="$(mktemp "$(dirname "$target")/.variables.env.XXXXXX")"
  ENV_KEY="$key" ENV_LINE="$line" awk -F= '
    BEGIN { done = 0 }
    $1 == ENVIRON["ENV_KEY"] { print ENVIRON["ENV_LINE"]; done = 1; next }
    { print }
    END { if (!done) print ENVIRON["ENV_LINE"] }
  ' "$target" > "$tmp"
  mv "$tmp" "$target"
}

current_mode() {
  local mode
  mode="$(env_get AUTH_MODE)"
  printf '%s' "${mode:-mock}"
}

interactive() {
  [[ -t 0 && -t 1 ]]
}

# ask VAR_NAME "Question" "current value" [required]
ask() {
  local __var="$1" question="$2" current="$3" required="${4:-}" answer=""
  if interactive; then
    if [[ -n "$current" ]]; then
      read -r -p "$question [$current]: " answer
    else
      read -r -p "$question: " answer
    fi
  fi
  answer="${answer:-$current}"
  if [[ -n "$required" && -z "$answer" ]]; then
    echo "Missing value: $question. Pass it as an option or run in a terminal." >&2
    exit 2
  fi
  printf -v "$__var" '%s' "$answer"
}

show() {
  local mode
  mode="$(current_mode)"
  echo "Sign-in method: $mode"
  if [[ "$mode" == "ldap" ]]; then
    local password_state="not set"
    [[ -n "$(env_get LDAP_BIND_CREDENTIALS)" ]] && password_state="set (hidden)"
    echo "  Server:          $(env_get LDAP_URL)"
    echo "  Bind DN:         $(env_get LDAP_BIND_DN)"
    echo "  Bind password:   $password_state"
    echo "  Search DN:       $(env_get LDAP_SEARCH_DN)"
    echo "  Username field:  $(env_get LDAP_SEARCH_FIELD)"
    echo "  Display name:    $(env_get LDAP_USERNAME_FIELD)"
    echo "  Extra filter:    $(env_get LDAP_SEARCH_FILTER)"
    echo "  Admin group:     $(env_get LDAP_PRIVILEGE_MAPPING)"
    echo "  Admin users:     $(env_get LDAP_ADMIN_USERS)"
    local ca_state="not set"
    [[ -n "$(env_get LDAP_TLS_CA)" ]] && ca_state="set"
    echo "  Company CA:      $ca_state"
  elif [[ "$mode" == "mock" ]]; then
    echo "  Anyone who can open Mercury signs in with any name and email."
    echo "  Switch to the company directory with: mercury auth ldap"
  fi
}

check_reachable() {
  local url="$1" hostport host port
  hostport="${url#*://}"
  hostport="${hostport%%/*}"
  host="${hostport%%:*}"
  port="${hostport##*:}"
  if [[ "$port" == "$hostport" ]]; then
    [[ "$url" == ldaps://* ]] && port=636 || port=389
  fi
  if command -v nc >/dev/null 2>&1 && ! nc -z -G 3 "$host" "$port" >/dev/null 2>&1; then
    echo "Warning: could not reach $host:$port from this Mac. Check the address and firewall." >&2
    echo "If sign-in fails, switch back with: mercury auth mock" >&2
  fi
}

configure_ldap() {
  local url="" bind_dn="" search_dn="" search_field="" username_field="" search_filter=""
  local admin_group="" admin_users="" admin_users_given=0 ca_file="" timeout="" ask_password=0 password="${MERCURY_LDAP_BIND_PASSWORD:-}"
  local url_given=0 bind_given=0 search_dn_given=0 field_given=0 name_given=0 filter_given=0 timeout_given=0

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --url) url="${2:?--url needs a value}"; url_given=1; shift 2 ;;
      --bind-dn) bind_dn="${2-}"; bind_given=1; shift 2 ;;
      --bind-password) ask_password=1; shift ;;
      --search-dn) search_dn="${2:?--search-dn needs a value}"; search_dn_given=1; shift 2 ;;
      --search-field) search_field="${2:?--search-field needs a value}"; field_given=1; shift 2 ;;
      --username-field) username_field="${2:?--username-field needs a value}"; name_given=1; shift 2 ;;
      --search-filter) search_filter="${2-}"; filter_given=1; shift 2 ;;
      --admin-group) admin_group="${2:?--admin-group needs a value}"; shift 2 ;;
      --admin-user) admin_users="${2-}"; admin_users_given=1; shift 2 ;;
      --ca-file) ca_file="${2:?--ca-file needs a value}"; shift 2 ;;
      --timeout) timeout="${2:?--timeout needs a value}"; timeout_given=1; shift 2 ;;
      -h|--help) usage; exit 0 ;;
      *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
    esac
  done

  [[ "$url_given" -eq 1 ]] || ask url "LDAP server URL (ldap://host:389)" "$(env_get LDAP_URL)" required
  [[ "$bind_given" -eq 1 ]] || ask bind_dn "Service account DN (empty for anonymous)" "$(env_get LDAP_BIND_DN)"
  [[ "$search_dn_given" -eq 1 ]] || ask search_dn "Search users under (e.g. ou=People,dc=example,dc=com)" "$(env_get LDAP_SEARCH_DN)" required
  [[ "$field_given" -eq 1 ]] || ask search_field "Username attribute (sAMAccountName or uid)" "$(env_get LDAP_SEARCH_FIELD)" required
  local current_name
  current_name="$(env_get LDAP_USERNAME_FIELD)"
  [[ "$name_given" -eq 1 ]] || ask username_field "Display name attribute" "${current_name:-cn}" required
  [[ "$filter_given" -eq 1 ]] || search_filter="$(env_get LDAP_SEARCH_FILTER)"
  local current_timeout
  current_timeout="$(env_get LDAP_TIMEOUT)"
  [[ "$timeout_given" -eq 1 ]] || timeout="${current_timeout:-1000}"

  if [[ ! "$url" =~ ^ldaps?://[^/:]+(:[0-9]+)?/?$ ]]; then
    echo "The server URL must look like ldap://host:389 or ldaps://host:636." >&2
    exit 2
  fi
  if [[ ! "$timeout" =~ ^[0-9]+$ ]]; then
    echo "The timeout must be a number of milliseconds." >&2
    exit 2
  fi

  local ca_value=""
  if [[ -n "$ca_file" ]]; then
    [[ -f "$ca_file" ]] || { echo "No CA file at $ca_file" >&2; exit 2; }
    if ! grep -q -- '-----BEGIN CERTIFICATE-----' "$ca_file"; then
      echo "$ca_file is not a PEM certificate (it must contain BEGIN CERTIFICATE)." >&2
      exit 2
    fi
    ca_value="$(base64 < "$ca_file" | tr -d '\n')"
  fi
  if [[ "$admin_users" == *'"'* || "$admin_users" == *'\'* ]]; then
    echo "Admin users cannot contain quotes or backslashes." >&2
    exit 2
  fi

  if [[ -n "$bind_dn" && -z "$password" ]]; then
    if [[ "$ask_password" -eq 1 || -z "$(env_get LDAP_BIND_CREDENTIALS)" ]]; then
      if ! interactive; then
        echo "Set MERCURY_LDAP_BIND_PASSWORD to give the service account password." >&2
        exit 2
      fi
      read -r -s -p "Service account password: " password
      echo
      [[ -n "$password" ]] || { echo "The service account password is empty." >&2; exit 2; }
    fi
  fi

  env_set LDAP_URL "$url"
  env_set LDAP_BIND_DN "$bind_dn"
  if [[ -z "$bind_dn" ]]; then
    env_set LDAP_BIND_CREDENTIALS ""
  elif [[ -n "$password" ]]; then
    env_set LDAP_BIND_CREDENTIALS "$password"
  fi
  env_set LDAP_SEARCH_DN "$search_dn"
  env_set LDAP_SEARCH_FIELD "$search_field"
  env_set LDAP_USERNAME_FIELD "$username_field"
  env_set LDAP_SEARCH_FILTER "$search_filter"
  env_set LDAP_TIMEOUT "$timeout"
  if [[ -n "$admin_group" ]]; then
    if [[ "$admin_group" == *'"'* || "$admin_group" == *'\'* ]]; then
      echo "The admin group name cannot contain quotes or backslashes." >&2
      exit 2
    fi
    local group_key
    group_key="$(printf '%s' "$admin_group" | tr '[:upper:]' '[:lower:]')"
    env_set LDAP_PRIVILEGE_MAPPING "{\"$group_key\":\"admin\"}"
  fi
  [[ -z "$ca_value" ]] || env_set LDAP_TLS_CA "$ca_value"
  [[ "$admin_users_given" -eq 0 ]] || env_set LDAP_ADMIN_USERS "$admin_users"
  env_set AUTH_MODE ldap

  check_reachable "$url"
  if [[ "$url" == ldaps://* && -z "$(env_get LDAP_TLS_CA)" ]]; then
    echo "Note: if the server uses a company certificate, add it with --ca-file." >&2
  fi
  if [[ -z "$(env_get LDAP_ADMIN_USERS)" && "$(env_get LDAP_PRIVILEGE_MAPPING)" != *admin* ]]; then
    echo "Note: no LDAP user is an admin yet. Add one with --admin-user or --admin-group." >&2
  fi
  echo "Mercury now signs users in with LDAP ($url)."
  exit "$CHANGED"
}

action="${1:-show}"
[[ $# -gt 0 ]] && shift

case "$action" in
  show)
    show
    ;;
  mock)
    if [[ "$(current_mode)" == "mock" ]]; then
      echo "Mercury already uses mock sign-in."
      exit 0
    fi
    env_set AUTH_MODE mock
    echo "Mercury now lets anyone sign in with any name and email. LDAP settings are kept."
    exit "$CHANGED"
    ;;
  ldap)
    configure_ldap "$@"
    ;;
  help|-h|--help)
    usage
    ;;
  *)
    echo "Unknown sign-in method: $action" >&2
    usage >&2
    exit 2
    ;;
esac
