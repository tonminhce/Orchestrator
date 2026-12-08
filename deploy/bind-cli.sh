#!/usr/bin/env bash
# AgentFlow local CLI binding script (bind-cli).
#
# Run on your local machine or CVM to connect this machine's Codex / Claude Code
# CLI to the platform: once a Role is bound to this Runner, tasks are routed to
# the local CLI for execution while CLI login credentials stay on this machine.
# Unbound roles continue to use cloud API Key mode.
#
# Usage (the bind code is included in the command copied from "Personal settings -> Runners"):
#   curl -fsSL https://<platform-url>/runners/install.sh | bash -s -- \
#     --server https://workflow.example.com --token <runner bind code or access token>
#
# Optional flags:
#   --name <name>          Machine display name (defaults to hostname)
#   --concurrency <N>      Maximum concurrent tasks (default 1)
#   --workspace <dir>      Workspace root directory (absolute path, default ~/.agentflow-runner/workspace)
#   --bin-dir <dir>        Binary install directory (default ~/.local/bin)
#   --from <file>          Use a locally compiled agentflow-runner binary
#   --download-url <URL>   Download binary from a custom URL (supports {os} {arch} placeholders)
#   --source <dir>         Build from local AgentFlow source if platform does not distribute binaries (requires Go)
#   --service              Install as a persistent service. Uses launchd on macOS; user service on Linux
#                          with systemd (starting a systemd user instance if no user session exists),
#                          or runs in the background when systemd is unavailable.
#   --no-start             Install and configure only; do not start immediately
#   --no-auto-update       Disable automatic updates from the platform (disabled by default for custom binaries)
#   --upgrade              Upgrade a bound runner in place, preserving config, binding, and workspace
#   --uninstall            Uninstall: deregister from platform, stop service, remove Runner directory
#
# By default, downloads the binary for the host OS/arch directly from the platform
# (served by /runners/agentflow-runner). Installs agentflow-runner, cross-sandbox
# Git/MCP and Gate MCP helpers, writes config, and starts the daemon. The Runner
# only initiates outbound connections to the platform and opens no inbound ports.

set -euo pipefail

SERVER=""
TOKEN=""
NAME=""
CONCURRENCY="1"
WORKSPACE_ROOT=""
BIN_DIR="${HOME}/.local/bin"
LOCAL_BINARY=""
DOWNLOAD_URL=""
SOURCE_DIR=""
RUNNER_BUILD_SOURCE=""
INSTALL_SERVICE=0
NO_START=0
UNINSTALL=0
UPGRADE=0
AUTO_UPDATE=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    --server) SERVER="${2:-}"; shift 2 ;;
    --token) TOKEN="${2:-}"; shift 2 ;;
    --name) NAME="${2:-}"; shift 2 ;;
    --concurrency) CONCURRENCY="${2:-1}"; shift 2 ;;
    --workspace)
      if [[ "${2:-}" != /* || "${2:-}" == *[[:cntrl:]]* ]]; then
        echo "[bind-cli] Error: --workspace requires an absolute path on the execution machine" >&2
        exit 1
      fi
      WORKSPACE_ROOT="$2"; shift 2 ;;
    --bin-dir) BIN_DIR="${2:-}"; shift 2 ;;
    --from) LOCAL_BINARY="${2:-}"; shift 2 ;;
    --download-url) DOWNLOAD_URL="${2:-}"; shift 2 ;;
    --source) SOURCE_DIR="${2:-}"; shift 2 ;;
    --strict-https) shift ;; # Legacy flag compatibility: HTTPS is always used when scheme is omitted.
    --service) INSTALL_SERVICE=1; shift ;;
    --no-start) NO_START=1; shift ;;
    --no-auto-update) AUTO_UPDATE=0; shift ;;
    --upgrade) UPGRADE=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    *) echo "Unknown argument: $1" >&2; exit 1 ;;
  esac
done

# Custom artifact lifecycles are managed by the provider; prevent platform auto-overwrite.
if [[ -n "$LOCAL_BINARY" || -n "$DOWNLOAD_URL" || -n "$SOURCE_DIR" ]]; then
  AUTO_UPDATE=0
fi

fail() { echo "[bind-cli] Error: $*" >&2; exit 1; }
info() { echo "[bind-cli] $*"; }
warn() { echo "[bind-cli] Warning: $*" >&2; }

# systemctl --user uses the user D-Bus. When SSHing into a CVM, running as root,
# or running in a shell without a login session, this bus does not exist yet and
# fails with "Failed to connect to bus". The system bus is usually still available:
# use it to enable linger and start user@<uid>, then point XDG_RUNTIME_DIR to
# /run/user/<uid> so the user bus appears.
prepare_systemd_user_env() {
  local uid runtime
  uid="$(id -u)"
  runtime="/run/user/${uid}"
  if [[ -z "${XDG_RUNTIME_DIR:-}" && -d "${runtime}" ]]; then
    export XDG_RUNTIME_DIR="${runtime}"
  fi
  if [[ -n "${XDG_RUNTIME_DIR:-}" && -z "${DBUS_SESSION_BUS_ADDRESS:-}" && -S "${XDG_RUNTIME_DIR}/bus" ]]; then
    export DBUS_SESSION_BUS_ADDRESS="unix:path=${XDG_RUNTIME_DIR}/bus"
  fi
}

systemd_user_reachable() {
  systemctl --user show-environment >/dev/null 2>&1
}

# Try as current user first, then fall back to passwordless sudo: install
# commands are often piped via curl|bash with no TTY for password prompts.
run_privileged() {
  if [[ "$(id -u)" -eq 0 ]]; then
    SYSTEMD_ASK_PASSWORD=0 "$@"
    return
  fi
  if SYSTEMD_ASK_PASSWORD=0 "$@" >/dev/null 2>&1; then
    return 0
  fi
  if command -v sudo >/dev/null 2>&1; then
    sudo -n "$@"
    return
  fi
  return 1
}

# Pass "quiet" to connect to the bus without printing status messages. Returns 0 if systemctl --user is usable.
ensure_systemd_user_bus() {
  local announce="${1:-announce}" uid runtime user_name linger_ok attempt
  uid="$(id -u)"
  user_name="$(id -un)"
  runtime="/run/user/${uid}"
  linger_ok=0
  command -v systemctl >/dev/null 2>&1 || return 1
  SYSTEMD_ASK_PASSWORD=0 systemctl show --property=Version >/dev/null 2>&1 || return 1
  prepare_systemd_user_env
  if systemd_user_reachable; then
    return 0
  fi
  if [[ "${announce}" == announce ]]; then
    info "No systemd user bus found; starting user instance for ${user_name}..."
  fi
  if command -v loginctl >/dev/null 2>&1 && run_privileged loginctl enable-linger "${user_name}" >/dev/null 2>&1; then
    linger_ok=1
  fi
  run_privileged systemctl start "user@${uid}.service" >/dev/null 2>&1 || true
  if [[ -z "${XDG_RUNTIME_DIR:-}" || -S "${runtime}/bus" ]]; then
    export XDG_RUNTIME_DIR="${runtime}"
  fi
  attempt=0
  while [[ "${attempt}" -lt 10 ]]; do
    attempt=$((attempt + 1))
    if [[ -S "${runtime}/bus" && -z "${DBUS_SESSION_BUS_ADDRESS:-}" ]]; then
      export DBUS_SESSION_BUS_ADDRESS="unix:path=${runtime}/bus"
    fi
    if systemd_user_reachable; then
      if [[ "${announce}" == announce ]]; then
        if [[ "${linger_ok}" -eq 1 ]]; then
          info "Connected to systemd user bus; service will keep running after logout"
        else
          info "Connected to systemd user bus"
        fi
      fi
      return 0
    fi
    sleep 0.2
  done
  return 1
}

require_systemd_user_bus() {
  if ensure_systemd_user_bus; then
    return 0
  fi
  if ! command -v systemctl >/dev/null 2>&1 || ! SYSTEMD_ASK_PASSWORD=0 systemctl show --property=Version >/dev/null 2>&1; then
    fail "No usable systemd found on this system; cannot install persistent service. Remove --service to run in the foreground in the current terminal"
  fi
  if [[ "$(id -u)" -eq 0 ]]; then
    fail "Failed to start systemd user instance. Ensure systemd-logind is running and retry installation"
  fi
  fail "Failed to connect to systemd user bus. Run: sudo loginctl enable-linger $(id -un), then re-run the install command"
}

# Containers and cloud dev machines often have systemctl installed without systemd as PID 1.
linux_has_systemd() {
  command -v systemctl >/dev/null 2>&1 || return 1
  SYSTEMD_ASK_PASSWORD=0 systemctl show --property=Version >/dev/null 2>&1
}

shell_quote() { printf '%q' "$1"; }
xml_escape() { printf '%s' "$1" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g'; }

systemd_exec_arg() {
  local arg="$1"
  arg="${arg//\\/\\\\}"
  arg="${arg//\"/\\\"}"
  arg="${arg//%/%%}"
  arg="${arg//\$/\$\$}"
  printf '"%s"' "$arg"
}

# Check whether pid is actually executing run-service.sh: either argv[0] is this
# script, or argv[0] is bash/sh and argv[1] is this script. A PID file from before
# a reboot may now belong to an unrelated reused PID, and processes viewing or
# editing the script (less, vim, etc.) also have the path in cmdline and must not match.
is_background_runner_pid() {
  local pid="$1"
  local -a args=()
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  if [[ -r "/proc/${pid}/cmdline" ]]; then
    mapfile -d '' -t args < "/proc/${pid}/cmdline" 2>/dev/null || return 1
  else
    read -r -a args <<< "$(ps -o args= -p "$pid" 2>/dev/null || true)" || true
  fi
  [[ "${#args[@]}" -gt 0 ]] || return 1
  [[ "${args[0]}" == "$BACKGROUND_SCRIPT" ]] && return 0
  case "${args[0]##*/}" in
    bash|sh) [[ "${args[1]:-}" == "$BACKGROUND_SCRIPT" ]] ;;
    *) return 1 ;;
  esac
}

# Signal only run-service.sh processes whose command line matches. Remove stale
# PID files if they do not match; when the PID file is missing or stale, scan /proc
# command lines for any still-running run-service.sh instances.
stop_background_runner() {
  local pid="" proc
  local -a pids=()
  if [[ -f "$BACKGROUND_PID" ]]; then
    pid="$(tr -d '[:space:]' < "$BACKGROUND_PID" 2>/dev/null || true)"
    rm -f "$BACKGROUND_PID"
  fi
  if [[ -n "$pid" ]] && is_background_runner_pid "$pid"; then
    pids+=("$pid")
  fi
  if [[ -n "$BACKGROUND_SCRIPT" && -d /proc ]]; then
    for proc in /proc/[0-9]*; do
      proc="${proc#/proc/}"
      [[ "$proc" == "$pid" || "$proc" == "$$" ]] && continue
      is_background_runner_pid "$proc" && pids+=("$proc")
    done
  fi
  [[ "${#pids[@]}" -gt 0 ]] || return 0
  for proc in "${pids[@]}"; do
    kill -TERM "$proc" >/dev/null 2>&1 || true
  done
  sleep 0.2
  for proc in "${pids[@]}"; do
    pkill -P "$proc" >/dev/null 2>&1 || true
  done
}

# Read the current user's crontab into CRONTAB_CURRENT. Returns 0 on success or
# when there is clearly no crontab yet; returns 1 on other failures (permissions,
# unreadable spool, etc.) and stores the reason in CRONTAB_ERROR. Callers must
# skip rewriting on failure: treating a read failure as empty would overwrite existing cron jobs.
read_user_crontab() {
  local err_file status=0
  CRONTAB_CURRENT=""
  CRONTAB_ERROR=""
  err_file="$(mktemp "${TMPDIR:-/tmp}/bind-cli-crontab.XXXXXX")" || {
    CRONTAB_ERROR="failed to create temporary file"
    return 1
  }
  CRONTAB_CURRENT="$(crontab -l 2>"$err_file")" || status=$?
  CRONTAB_ERROR="$(head -n 1 "$err_file" 2>/dev/null || true)"
  rm -f "$err_file"
  [[ "$status" -eq 0 ]] && return 0
  CRONTAB_CURRENT=""
  if [[ "$CRONTAB_ERROR" == *"no crontab for"* ]]; then
    CRONTAB_ERROR=""
    return 0
  fi
  [[ -n "$CRONTAB_ERROR" ]] || CRONTAB_ERROR="crontab -l exit code ${status}"
  return 1
}

remove_background_reboot_hook() {
  command -v crontab >/dev/null 2>&1 || return 0
  local filtered
  if ! read_user_crontab; then
    warn "Failed to read crontab (${CRONTAB_ERROR}), crontab left untouched; if a # agentflow-runner reboot entry exists, remove it manually"
    return 0
  fi
  [[ "$CRONTAB_CURRENT" == *"# agentflow-runner"* ]] || return 0
  filtered="$(printf '%s\n' "$CRONTAB_CURRENT" | grep -v '# agentflow-runner' || true)"
  printf '%s\n' "$filtered" | crontab - >/dev/null 2>&1 ||
    warn "Failed to write crontab back; please remove the # agentflow-runner reboot entry manually"
}

install_background_reboot_hook() {
  command -v crontab >/dev/null 2>&1 || return 0
  [[ "$BACKGROUND_SCRIPT" != *" "* && "$RUNNER_HOME" != *" "* ]] || return 0
  local entry
  if ! read_user_crontab; then
    warn "Failed to read crontab (${CRONTAB_ERROR}), skipping reboot autostart to avoid overwriting existing cron jobs; runner is still running in the background"
    return 0
  fi
  entry="@reboot ${BACKGROUND_SCRIPT} >> ${RUNNER_HOME}/runner.log 2>&1 # agentflow-runner"
  {
    if [[ -n "$CRONTAB_CURRENT" ]]; then
      printf '%s\n' "$CRONTAB_CURRENT" | grep -v '# agentflow-runner' || true
    fi
    printf '%s\n' "$entry"
  } | crontab - >/dev/null 2>&1 ||
    warn "Failed to write crontab, skipping reboot autostart; runner is still running in the background"
}

launch_background_wrapper() {
  mkdir -p "$RUNNER_HOME"
  if command -v nohup >/dev/null 2>&1; then
    nohup "$BACKGROUND_SCRIPT" >> "${RUNNER_HOME}/runner.log" 2>&1 < /dev/null &
  else
    "$BACKGROUND_SCRIPT" >> "${RUNNER_HOME}/runner.log" 2>&1 < /dev/null &
  fi
  echo "$!" > "$BACKGROUND_PID"
  disown "$!" >/dev/null 2>&1 || true
}

# Keep the runner in the background when systemd is unavailable instead of failing on init errors.
start_background_runner() {
  local arg
  stop_background_runner
  {
    echo '#!/usr/bin/env bash'
    # @reboot invokes this script directly without launch_background_wrapper, so let
    # the script write its own PID file to stay accurate across reboots.
    echo "echo \$\$ > $(shell_quote "$BACKGROUND_PID")"
    echo "trap '' HUP"
    echo 'child=0'
    echo 'trap '\''if [[ "$child" != 0 ]]; then kill "$child" 2>/dev/null || true; fi; exit 0'\'' TERM INT'
    echo "export PATH=$(shell_quote "$USER_PATH")"
    echo "export AGENTFLOW_GATE_MCP_BINARY=$(shell_quote "$GATE_BINARY_PATTERN")"
    echo 'while true; do'
    printf '  %s' "$(shell_quote "$BINARY")"
    for arg in "${RUN_ARGS[@]}"; do
      printf ' %s' "$(shell_quote "$arg")"
    done
    echo ' &'
    echo '  child=$!'
    echo '  wait "$child" || true'
    echo '  sleep 5'
    echo 'done'
  } > "$BACKGROUND_SCRIPT"
  chmod 700 "$BACKGROUND_SCRIPT"
  launch_background_wrapper
  install_background_reboot_hook
  info "Installation complete, running in background. Log: ${RUNNER_HOME}/runner.log"
}

restart_background_runner() {
  [[ -x "$BACKGROUND_SCRIPT" ]] || fail "Background launch script not found; cannot upgrade in place"
  stop_background_runner
  launch_background_wrapper
  install_background_reboot_hook
  info "Upgraded in place and restarted background process; machine binding and workspace remain unchanged"
}

OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
ARCH="$(uname -m)"
case "$ARCH" in
  arm64|aarch64) ARCH="arm64" ;;
  x86_64|amd64) ARCH="amd64" ;;
  *) fail "Unsupported architecture: $ARCH" ;;
esac
[[ "$OS" == "darwin" || "$OS" == "linux" ]] || fail "Unsupported OS: ${OS} (on Windows, use the PowerShell installer)"

# Use the Mach-O slices instead of uname. A universal Runner installed under
# Rosetta can later be launched natively by launchd. List the native slice first.
macos_runner_arches() {
  local header="" entry_size little=0 arches
  if [[ -f "$1" ]]; then
    header="$(LC_ALL=C od -An -v -t x1 -N 8 "$1" | tr -d '[:space:]')"
  fi
  case "$header" in
    cffaedfe07000001) printf '%s\n' amd64; return ;;
    cffaedfe0c000001) printf '%s\n' arm64; return ;;
    cafebabe*) entry_size=20 ;;
    cafebabf*) entry_size=32 ;;
    bebafeca*) entry_size=20; little=1 ;;
    bfbafeca*) entry_size=32; little=1 ;;
    *) printf '%s\n' "$ARCH"; return ;;
  esac
  # A fat header is eight bytes. Bound the read to the architecture table
  # and accept only the CPU types for which we distribute Linux companions.
  arches=$(LC_ALL=C od -An -v -t u1 -N 4104 "$1" |
    awk -v stride="$entry_size" -v little="$little" '
      { for (i = 1; i <= NF; i++) bytes[count++] = $i }
      function word(offset,   i, value) {
        for (i = 0; i < 4; i++) value = 256 * value + bytes[offset + (little ? 3-i : i)]
        return value
      }
      END {
        slices = word(4)
        if (slices < 1 || 8 + slices * stride > count) exit 1
        for (slice = 0; slice < slices; slice++) {
          cpu = word(8 + slice * stride)
          if (cpu == 16777223) amd64 = 1
          if (cpu == 16777228) arm64 = 1
        }
        if (amd64 && arm64) print "arm64 amd64"
        else if (amd64) print "amd64"
        else if (arm64) print "arm64"
      }') || arches=""
  # uname reports x86_64 under Rosetta too. Intel Macs can use only amd64.
  if [[ "$arches" == "arm64 amd64" && "$ARCH" == "amd64" &&
        "$(PATH="$PATH:/usr/sbin" sysctl -n hw.optional.arm64 2>/dev/null || true)" != "1" ]]; then
    arches="amd64"
  fi
  printf '%s\n' "${arches:-$ARCH}"
}

RUNNER_HOME="${HOME}/.agentflow-runner"
ENV_FILE="${RUNNER_HOME}/env"
STATE_FILE="${RUNNER_HOME}/state.json"
BINARY="${BIN_DIR}/agentflow-runner"
GATE_BINARY_PATTERN="${BIN_DIR}/agentflow-gate-mcp-{os}-{arch}"
PLIST="${HOME}/Library/LaunchAgents/com.agentflow.runner.plist"
UNIT="${HOME}/.config/systemd/user/agentflow-runner.service"
BACKGROUND_SCRIPT="${RUNNER_HOME}/run-service.sh"
BACKGROUND_PID="${RUNNER_HOME}/service.pid"

if [[ -n "$WORKSPACE_ROOT" && ( "$UPGRADE" == "1" || "$UNINSTALL" == "1" ) ]]; then
  fail "--workspace is only used when binding an execution machine"
fi

# ---------- Uninstall ----------
if [[ "$UNINSTALL" == "1" ]]; then
  info "Stopping and removing agentflow-runner..."

  # Stop the daemon first so a surviving process cannot immediately re-register
  # with the bootstrap token after deregistration; keep state/env briefly for the call below.
  if [[ "$OS" == "darwin" ]]; then
    [[ -f "$PLIST" ]] && launchctl unload "$PLIST" >/dev/null 2>&1 || true
  else
    stop_background_runner
    ensure_systemd_user_bus quiet || true
    systemctl --user stop agentflow-runner.service >/dev/null 2>&1 || true
  fi
  pkill -f 'agentflow-runner -server' >/dev/null 2>&1 || true

  # Read server URL and session token from state.json and call the deregister API directly.
  # This works regardless of daemon binary version so the server removes the machine record immediately.
  if [[ -f "$STATE_FILE" ]]; then
    SERVER_FROM_STATE=$(sed -n 's/.*"serverUrl"\s*:\s*"\([^"]*\)".*/\1/p' "$STATE_FILE" 2>/dev/null || true)
    SESSION_TOKEN=$(sed -n 's/.*"sessionToken"\s*:\s*"\([^"]*\)".*/\1/p' "$STATE_FILE" 2>/dev/null || true)
    if [[ -n "$SESSION_TOKEN" ]]; then
      # Fall back to env file for server URL (state.json may omit serverUrl)
      if [[ -z "$SERVER_FROM_STATE" ]] && [[ -f "$ENV_FILE" ]]; then
        SERVER_FROM_STATE=$(sed -n 's/^AGENTFLOW_SERVER_URL=//p' "$ENV_FILE" 2>/dev/null | head -1 || true)
      fi
      if [[ -n "$SERVER_FROM_STATE" ]]; then
        info "Notifying platform to deregister machine..."
        curl -fsSL -X POST -H "Authorization: Bearer $SESSION_TOKEN" \
          -H "Content-Type: application/json" -d '{}' \
          "$SERVER_FROM_STATE/runners/deregister" >/dev/null 2>&1 \
          && info "Platform deregistered machine" \
          || info "Failed to notify platform (may be a network issue; server will clean up automatically after heartbeat timeout)"
      fi
    fi
  fi

  if [[ "$OS" == "darwin" ]]; then
    if [[ -f "$PLIST" ]]; then
      launchctl unload "$PLIST" >/dev/null 2>&1 || true
      rm -f "$PLIST"
      info "Removed launchd service"
    fi
  else
    if [[ -f "$BACKGROUND_SCRIPT" || -f "$BACKGROUND_PID" ]]; then
      stop_background_runner
      remove_background_reboot_hook
      rm -f "$BACKGROUND_SCRIPT"
      info "Stopped background runner"
    fi
    if [[ -f "$UNIT" ]]; then
      ensure_systemd_user_bus quiet || true
      systemctl --user disable --now agentflow-runner.service >/dev/null 2>&1 || true
      rm -f "$UNIT"
      systemctl --user daemon-reload >/dev/null 2>&1 || true
      info "Removed systemd service"
    fi
  fi
  # Reclaim runner-owned containers and temporary images left behind by abnormal exits.
  # Names are strictly scoped to agentflow-rt-* so co-located control-plane or user containers are untouched.
  if command -v docker >/dev/null 2>&1; then
    while IFS= read -r container; do
      [[ -n "$container" ]] || continue
      docker rm -f "$container" >/dev/null 2>&1 || true
    done < <(docker ps -aq --filter 'name=^/agentflow-rt-' 2>/dev/null || true)
    while IFS= read -r image; do
      [[ -n "$image" ]] || continue
      docker rmi -f "$image" >/dev/null 2>&1 || true
    done < <(docker images --format '{{.Repository}}' 2>/dev/null | awk '/^agentflow-tmp-rt-/' || true)
    info "Cleaned up runner Docker sandboxes and temporary images"
  fi
  if [[ "$OS" == "darwin" ]]; then
    read -r -a runner_arches <<< "$(macos_runner_arches "$BINARY")"
    for runner_arch in "${runner_arches[@]}"; do
      rm -f "${BIN_DIR}/agentflow-runner-linux-${runner_arch}"
    done
  fi
  rm -f "$BINARY"
  rm -f "${BIN_DIR}"/agentflow-gate-mcp-darwin-amd64 \
    "${BIN_DIR}"/agentflow-gate-mcp-darwin-arm64 \
    "${BIN_DIR}"/agentflow-gate-mcp-linux-amd64 \
    "${BIN_DIR}"/agentflow-gate-mcp-linux-arm64
  rm -rf "$RUNNER_HOME"
  info "Removed binary ${BINARY}"
  info "Removed config directory ${RUNNER_HOME}"
  info "Uninstall complete."
  exit 0
fi

if [[ "$UPGRADE" == "1" ]]; then
  [[ -f "$ENV_FILE" && -f "$STATE_FILE" && -f "$BINARY" ]] || fail "No complete runner installation found; cannot upgrade in place"
  if [[ -z "$SERVER" ]]; then
    SERVER=$(sed -n 's/^AGENTFLOW_SERVER_URL=//p' "$ENV_FILE" | head -1)
  fi
else
  [[ -n "$TOKEN" ]] || fail "--token is required (runner bind code or access token issued by an administrator)"
fi
[[ -n "$SERVER" ]] || fail "--server <platform URL or hostname> is required"

# Preserve explicit scheme; default to HTTPS when only a hostname is passed.
case "$SERVER" in
  http://*|https://*) ;;
  *://*) fail "--server only supports http://, https://, or a hostname without a scheme" ;;
  *) SERVER="https://${SERVER}" ;;
esac
server_address="${SERVER#*://}"
[[ -n "${server_address%%/*}" ]] || fail "--server hostname cannot be empty"
SERVER="${SERVER%/}"
if [[ "$SERVER" == http://* ]]; then
  warn "Using plaintext HTTP; bind codes and task traffic are only suitable for a trusted intranet"
fi

if [[ -n "$WORKSPACE_ROOT" ]]; then
  (umask 077; mkdir -p -- "$WORKSPACE_ROOT") || fail "Failed to create workspace root ${WORKSPACE_ROOT}"
  [[ -w "$WORKSPACE_ROOT" && -x "$WORKSPACE_ROOT" ]] || fail "Workspace root is not writable: ${WORKSPACE_ROOT}"
fi

# ---------- 0. Detect local CLIs ----------
info "Detecting local Agent CLIs..."
for cli in claude codex; do
  if command -v "$cli" >/dev/null 2>&1; then
    info "  Found $cli: $(command -v "$cli") ($("$cli" --version 2>/dev/null | head -1 || echo version unknown))"
  else
    echo "[bind-cli] Note: ${cli} not found; this CLI will not be connected to the platform (complete CLI login first, then re-run this script)" >&2
  fi
done

# ---------- 0.5 Agent Browser ----------
# Docker sandboxes include a browser sidecar; native execution (runner/local/seatbelt) needs host Chromium.
find_chromium() {
  local name path
  for name in chromium chromium-browser google-chrome-stable google-chrome; do
    if path="$(command -v "$name" 2>/dev/null)"; then printf '%s\n' "$path"; return 0; fi
  done
  for path in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "/Applications/Chromium.app/Contents/MacOS/Chromium" \
    "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux*/chrome \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-mac*/"Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"; do
    if [[ -x "$path" ]]; then printf '%s\n' "$path"; return 0; fi
  done
  return 1
}
case "$(printf '%s' "${AGENTFLOW_BROWSER:-}" | tr '[:upper:]' '[:lower:]')" in
  off|0|false|no)
    info "AGENTFLOW_BROWSER=${AGENTFLOW_BROWSER}, skipping Agent browser detection"
    ;;
  *)
    info "Detecting Agent browser..."
    if CHROMIUM_PATH="$(find_chromium)"; then
      info "  Found Chromium: ${CHROMIUM_PATH}"
    elif command -v npx >/dev/null 2>&1; then
      info "  Chromium not found; installing Playwright Chromium into user cache (no sudo required)..."
      # A stalled download must not hang the whole bind; it only costs browser tools.
      install_limit=""
      if command -v timeout >/dev/null 2>&1; then install_limit="timeout 600"; fi
      $install_limit npx -y playwright install chromium >/dev/null 2>&1 || true
      if CHROMIUM_PATH="$(find_chromium)"; then
        info "  Installed Chromium: ${CHROMIUM_PATH}"
      else
        echo "[bind-cli] Note: Chromium installation failed; local tasks will not have browser tools (Docker sandboxes are unaffected)" >&2
      fi
    else
      echo "[bind-cli] Note: Chromium not found and npx is unavailable; local tasks will not have browser tools; install Chrome and re-run this script" >&2
    fi
    ;;
esac

# ---------- 1. Install binary ----------
download_runner_binary() {
  local target_os="$1" url
  if [[ -n "$DOWNLOAD_URL" && ( "$target_os" == "$OS" || "$DOWNLOAD_URL" == *"{os}"* ) ]]; then
    url="${DOWNLOAD_URL//\{os\}/$target_os}"
    url="${url//\{arch\}/$ARCH}"
  else
    url="${SERVER}/runners/agentflow-runner?os=${target_os}&arch=${ARCH}"
  fi
  info "Downloading agentflow-runner (${target_os}/${ARCH}) from ${url}..."
  curl -fsSL "$url" -o "$TEMP_BINARY" && [[ -s "$TEMP_BINARY" ]]
}

build_runner_binary() {
  local target_os="$1" source="$2" command="${3:-agentflow-runner}" output="$TEMP_BINARY"
  [[ "$output" == /* ]] || output="$PWD/$output"
  info "Building ${command} (${target_os}/${ARCH}) from source ${source}..."
  (cd "$source" && CGO_ENABLED=0 GOOS="$target_os" GOARCH="$ARCH" go build -o "$output" "./cmd/$command")
}

publish_runner_binary() {
  [[ -s "$TEMP_BINARY" ]] || fail "Downloaded or built runner binary is empty"
  chmod +x "$TEMP_BINARY"
  mv -f "$TEMP_BINARY" "$1"
  TEMP_BINARY=""
}

stage_runner_binary() {
  mkdir -p "$BIN_DIR"
  TEMP_BINARY=$(mktemp "${BIN_DIR}/.agentflow-runner.XXXXXX")
  if [[ -n "$LOCAL_BINARY" ]]; then
    [[ -f "$LOCAL_BINARY" ]] || fail "Local binary does not exist: $LOCAL_BINARY"
    cp "$LOCAL_BINARY" "$TEMP_BINARY"
  elif [[ -n "$DOWNLOAD_URL" ]]; then
    download_runner_binary "$OS"
  else
    # Default: platform distributes matching OS/arch binary directly, no local Go toolchain required.
    if download_runner_binary "$OS"; then
      :
    else
      # Platform distribution not configured: fall back to local source build (--source or current source checkout).
      AUTO_UPDATE=0
      RUNNER_BUILD_SOURCE="${SOURCE_DIR:-$PWD}"
      if [[ ! -d "$RUNNER_BUILD_SOURCE/cmd/agentflow-runner" ]]; then
        fail "Platform did not provide a binary and no source was found. Choose one of the following:
  1) Have the platform administrator set AGENTFLOW_SOURCE_ROOT (source directory) or AGENTFLOW_RUNNER_BINARY (pre-built binary) and restart the service
  2) Append --source <AgentFlow source directory> to this command (requires Go on this machine)
  3) Append --from <path to pre-built agentflow-runner binary> to this command"
      fi
      command -v go >/dev/null 2>&1 || fail "Go is not installed locally, cannot build from source; provide a binary with --from"
      build_runner_binary "$OS" "$RUNNER_BUILD_SOURCE" \
        || fail "Source build failed; check Go version (1.22+ required) or use --from"
    fi
  fi
  [[ -s "$TEMP_BINARY" ]] || fail "Downloaded or built runner binary is empty"
}

is_linux_runner_binary() {
  local binary="$1" machine size layout offset table_size
  case "${2:-$ARCH}" in
    amd64) machine=62 ;;
    arm64) machine=183 ;;
    *) return 1 ;;
  esac
  size=$(wc -c < "$binary") || return 1
  local decode_bytes='
    { for (i = 1; i <= NF; i++) bytes[count++] = $i }
    function little_endian(offset, width,   i, value) {
      for (i = width - 1; i >= 0; i--) value = 256 * value + bytes[offset + i]
      return value
    }'
  # ELF64 starts with 64 bytes, followed by a table of 56-byte program headers.
  layout=$(LC_ALL=C od -An -v -t u1 -N 64 "$binary" |
    awk -v machine="$machine" -v size="$size" "$decode_bytes"'
      END {
        if (count != 64 || bytes[0] != 127 || bytes[1] != 69 ||
            bytes[2] != 76 || bytes[3] != 70 || bytes[4] != 2 ||
            bytes[5] != 1 || bytes[6] != 1 || (bytes[7] != 0 && bytes[7] != 3)) exit 1
        type = little_endian(16, 2)
        offset = little_endian(32, 8)
        num = little_endian(56, 2)
        if ((type != 2 && type != 3) || little_endian(18, 2) != machine ||
            little_endian(54, 2) != 56 || num == 0 || num * 56 > 65536 ||
            offset < 64 || num * 56 > size - offset) exit 1
        printf "%.0f %d\n", offset, num * 56
      }') || return 1
  read -r offset table_size <<< "$layout"
  # The header can be valid even when the server only has part of the file.
  LC_ALL=C od -An -v -t u1 -j "$offset" -N "$table_size" "$binary" |
    awk -v size="$size" -v table_size="$table_size" "$decode_bytes"'
      END {
        if (count != table_size) exit 1
        for (header = 0; header < count; header += 56) {
          type = little_endian(header, 4)
          flags = little_endian(header + 4, 4)
          offset = little_endian(header + 8, 8)
          file_size = little_endian(header + 32, 8)
          if (type != 0 && file_size > 0 && (offset > size || file_size > size - offset)) exit 1
          if (type != 1) continue
          if (file_size > little_endian(header + 40, 8)) exit 1
          if (file_size > 0 && flags % 2 == 1) executable = 1
        }
        if (!executable) exit 1
      }'
}

is_usable_docker_runner_helper() {
  # The runtime copies the source into the sandbox with executable mode.
  [[ -r "$1" && -f "$1" ]] || return 1
  # A custom installer may also provide an executable script wrapper.
  [[ "$(LC_ALL=C od -An -v -t x1 -N 2 "$1" | tr -d '[:space:]')" == 2321 ]] ||
    is_linux_runner_binary "$1" "${2:-$ARCH}"
}

stage_docker_runner_binary() {
  local source="${SOURCE_DIR:-$PWD}"
  if [[ -n "$RUNNER_BUILD_SOURCE" ]]; then
    build_runner_binary linux "$RUNNER_BUILD_SOURCE" && is_linux_runner_binary "$TEMP_BINARY"
    return
  fi
  if download_runner_binary linux && is_linux_runner_binary "$TEMP_BINARY"; then
    return 0
  fi
  [[ -d "$source/cmd/agentflow-runner" ]] && command -v go >/dev/null 2>&1 &&
    build_runner_binary linux "$source" && is_linux_runner_binary "$TEMP_BINARY"
}

install_docker_runner_binary() {
  # A custom host runner may have a matching helper managed by its installer.
  # A per-OS download URL can replace the helper when it is the selected source.
  if [[ -n "$LOCAL_BINARY" || -n "$RUNNER_BUILD_SOURCE" ||
        ( "$DOWNLOAD_URL" != *"{os}"* && ( -n "$DOWNLOAD_URL" || -n "$SOURCE_DIR" ) ) ]] &&
      is_usable_docker_runner_helper "$DOCKER_RUNNER_BINARY"; then
    info "Keeping custom Runner's Linux Git/MCP helper: ${DOCKER_RUNNER_BINARY}"
    return
  fi
  local helper_dir
  helper_dir=$(dirname "$DOCKER_RUNNER_BINARY")
  if [[ -d "$DOCKER_RUNNER_BINARY" || "$DOCKER_RUNNER_BINARY" -ef "$BINARY" ]] ||
     ! mkdir -p "$helper_dir" || ! TEMP_BINARY=$(mktemp "${helper_dir}/.agentflow-runner.XXXXXX"); then
    warn "Cannot prepare install destination for Linux Git/MCP helper: ${DOCKER_RUNNER_BINARY}"
    return
  fi
  if stage_docker_runner_binary; then
    publish_runner_binary "$DOCKER_RUNNER_BINARY"
    return
  fi
  rm -f "$TEMP_BINARY"
  TEMP_BINARY=""
  warn "Unable to obtain a valid Linux/${ARCH} Git/MCP helper, required for Docker workspaces: ${DOCKER_RUNNER_BINARY}"
}

TEMP_BINARY=""
STAGED_RUNNER=""
trap '[[ -z "$TEMP_BINARY" ]] || rm -f "$TEMP_BINARY"; [[ -z "$STAGED_RUNNER" ]] || rm -f "$STAGED_RUNNER"' EXIT
stage_runner_binary
STAGED_RUNNER="$TEMP_BINARY"
TEMP_BINARY=""

saved_runner_binary_pattern() {
  awk 'sub(/^AGENTFLOW_RUNNER_BINARY=/, "") { print; exit }' "$ENV_FILE"
}

normalize_runner_binary_pattern() {
  local pattern="$1" working_dir="$2"
  # Keep the template expansion in sync with runtime.DockerRunnerHelperPath.
  pattern="${pattern#"${pattern%%[![:space:]]*}"}"
  pattern="${pattern%"${pattern##*[![:space:]]}"}"
  if [[ "$pattern" == *"{os}"* && "$pattern" != /* ]]; then
    pattern="${working_dir%/}/$pattern"
  fi
  printf '%s\n' "$pattern"
}

installed_macos_runner_binary_pattern() {
  local pattern working_dir
  if [[ -f "$PLIST" ]] &&
     pattern=$(/usr/bin/plutil -extract EnvironmentVariables.AGENTFLOW_RUNNER_BINARY raw "$PLIST" 2>/dev/null); then
    working_dir=$(/usr/bin/plutil -extract WorkingDirectory raw "$PLIST" 2>/dev/null) || working_dir="/"
    normalize_runner_binary_pattern "$pattern" "${working_dir:-/}"
  else
    pattern=$(saved_runner_binary_pattern)
    normalize_runner_binary_pattern "$pattern" "$PWD"
  fi
}

configure_macos_docker_runner_helper() {
  local pattern
  pattern=$(normalize_runner_binary_pattern "${AGENTFLOW_RUNNER_BINARY-$1}" "$PWD")
  if [[ "${#runner_arches[@]}" -gt 1 && "$pattern" == *"{os}"* && "$pattern" != *"{arch}"* ]]; then
    fail "Universal macOS Runner requires installing a Linux Git/MCP helper per architecture; add {arch} to AGENTFLOW_RUNNER_BINARY"
  fi
  export AGENTFLOW_RUNNER_BINARY="$pattern"
}

macos_docker_runner_helper_path() {
  local target_arch="$1" pattern="$2" target="${BIN_DIR}/agentflow-runner-linux-${1}"
  if [[ "$pattern" == *"{os}"* ]]; then
    target="${pattern//\{os\}/linux}"
    target="${target//\{arch\}/$target_arch}"
  fi
  printf '%s\n' "$target"
}

canonical_helper_target() {
  local target="$1" dir
  dir=$(dirname "$target")
  (mkdir -p "$dir" && cd -P "$dir" && printf '%s/%s\n' "$PWD" "${target##*/}")
}

check_macos_helper_paths() {
  local host_target target resolved runner_arch previous_target="" previous_resolved=""
  host_target=$(canonical_helper_target "$BINARY")
  for runner_arch in "${runner_arches[@]}"; do
    target=$(macos_docker_runner_helper_path "$runner_arch" "$AGENTFLOW_RUNNER_BINARY")
    # Compare physical parents even on fresh installs, where -ef cannot
    # compare inodes yet. Unavailable helper destinations are warned about
    # by the installer when it tries to stage the companion.
    resolved=$(canonical_helper_target "$target" 2>/dev/null) || resolved=""
    if [[ "$target" -ef "$BINARY" ]] || [[ -n "$resolved" && "$resolved" == "$host_target" ]]; then
      fail "Linux Git/MCP helper path matches macOS Runner path: ${target}"
    fi
    if [[ -n "$previous_target" && "$target" -ef "$previous_target" ]] ||
       [[ -n "$resolved" && "$resolved" == "$previous_resolved" ]]; then
      fail "Both architectures share the same Linux Git/MCP helper path; use separate architecture directories"
    fi
    previous_target="$target"
    previous_resolved="$resolved"
  done
}

save_runner_binary_pattern() {
  [[ "$(saved_runner_binary_pattern)" != "$AGENTFLOW_RUNNER_BINARY" ]] || return 0
  local tmp
  tmp=$(mktemp "${RUNNER_HOME}/.env.XXXXXX")
  if ! { sed '/^AGENTFLOW_RUNNER_BINARY=/d' "$ENV_FILE" &&
         printf 'AGENTFLOW_RUNNER_BINARY=%s\n' "$AGENTFLOW_RUNNER_BINARY"; } > "$tmp" ||
     ! mv -f "$tmp" "$ENV_FILE"; then
    rm -f "$tmp"
    fail "Failed to save Git/MCP helper path configuration"
  fi
}

if [[ "$OS" == "darwin" ]]; then
  read -r -a runner_arches <<< "$(macos_runner_arches "$STAGED_RUNNER")"
  required_arch="${runner_arches[0]}"
  previous_pattern=""
  require_replacement_helper=0
  if [[ "$UPGRADE" == "1" ]]; then
    previous_pattern=$(installed_macos_runner_binary_pattern)
    read -r -a previous_arches <<< "$(macos_runner_arches "$BINARY")"
    # The old universal binary may be running its Intel slice under Rosetta.
    for previous_arch in "${previous_arches[@]}"; do
      previous_helper=$(macos_docker_runner_helper_path "$previous_arch" "$previous_pattern")
      if [[ ! "$previous_helper" -ef "$BINARY" ]] &&
         is_usable_docker_runner_helper "$previous_helper" "$previous_arch"; then
        require_replacement_helper=1
        break
      fi
    done
  fi
  configure_macos_docker_runner_helper "$previous_pattern"
  check_macos_helper_paths
fi

install_gate_binary() {
  local target_os="$1" target_arch="$ARCH" optional="${2:-0}" target
  local src="${SOURCE_DIR:-$PWD}" error
  target="${GATE_BINARY_PATTERN//\{os\}/$target_os}"
  target="${target//\{arch\}/$target_arch}"
  info "Downloading Gate MCP (${target_os}/${target_arch}) from ${SERVER}..."
  TEMP_BINARY=$(mktemp "${BIN_DIR}/.agentflow-gate-mcp.XXXXXX")
  if curl -fsSL "${SERVER}/runners/agentflow-gate-mcp?os=${target_os}&arch=${target_arch}" -o "$TEMP_BINARY" &&
     [[ -s "$TEMP_BINARY" ]]; then
    publish_runner_binary "$target"
    return
  fi
  if [[ ! -d "$src/cmd/agentflow-gate-mcp" ]]; then
    error="Platform did not provide Gate MCP ${target_os}/${target_arch} binary, and no local source was found"
  elif ! command -v go >/dev/null 2>&1; then
    error="Go is not installed locally, cannot build Gate MCP; ask the platform admin to set AGENTFLOW_GATE_MCP_BINARY"
  elif build_runner_binary "$target_os" "$src" agentflow-gate-mcp && [[ -s "$TEMP_BINARY" ]]; then
    publish_runner_binary "$target"
    return
  else
    error="Gate MCP ${target_os}/${target_arch} source build failed"
  fi
  rm -f "$TEMP_BINARY"
  TEMP_BINARY=""
  if [[ "$optional" == "1" ]]; then
    warn "$error"
  else
    fail "$error"
  fi
}

# Install the primary slice's companions before touching the optional slice.
if [[ "$OS" == "darwin" ]]; then
  for ARCH in "${runner_arches[@]}"; do
    DOCKER_RUNNER_BINARY=$(macos_docker_runner_helper_path "$ARCH" "$AGENTFLOW_RUNNER_BINARY")
    optional_gate=0
    [[ "$ARCH" == "$required_arch" ]] || optional_gate=1
    install_gate_binary darwin "$optional_gate"
    install_gate_binary linux "$optional_gate"
    install_docker_runner_binary
    if [[ "$ARCH" == "$required_arch" && "$require_replacement_helper" == "1" ]] &&
       ! is_usable_docker_runner_helper "$DOCKER_RUNNER_BINARY"; then
      fail "Missing required Linux/${ARCH} Git/MCP helper for upgrade (${DOCKER_RUNNER_BINARY}); keeping existing Runner and service"
    fi
  done
else
  install_gate_binary "$OS"
fi

TEMP_BINARY="$STAGED_RUNNER"
STAGED_RUNNER=""
publish_runner_binary "$BINARY"

if [[ "$UPGRADE" == "1" ]]; then
  if [[ "$OS" == "darwin" ]]; then
    save_runner_binary_pattern
  fi
  if [[ "$OS" == "darwin" && -f "$PLIST" ]]; then
    if [[ "$AUTO_UPDATE" == "0" ]]; then
      arg_count=$(/usr/bin/plutil -extract ProgramArguments raw -expect array "$PLIST")
      if [[ "$arg_count" -eq 0 ]] ||
         [[ "$(/usr/bin/plutil -extract "ProgramArguments.$((arg_count - 1))" raw "$PLIST")" != "-auto-update=false" ]]; then
        /usr/bin/plutil -insert ProgramArguments -string -auto-update=false -append "$PLIST"
      fi
    fi
    if [[ "$AGENTFLOW_RUNNER_BINARY" == *"{os}"* ]]; then
      if ! /usr/bin/plutil -type EnvironmentVariables "$PLIST" >/dev/null 2>&1; then
        /usr/bin/plutil -insert EnvironmentVariables -dictionary "$PLIST"
      fi
      /usr/bin/plutil -replace EnvironmentVariables.AGENTFLOW_RUNNER_BINARY -string "$AGENTFLOW_RUNNER_BINARY" "$PLIST"
    elif /usr/bin/plutil -type EnvironmentVariables.AGENTFLOW_RUNNER_BINARY "$PLIST" >/dev/null 2>&1; then
      /usr/bin/plutil -remove EnvironmentVariables.AGENTFLOW_RUNNER_BINARY "$PLIST"
    fi
    launchctl unload "$PLIST"
    launchctl load "$PLIST"
    info "Upgraded in place and restarted launchd service; machine binding and workspace remain unchanged"
  elif [[ "$OS" == "linux" && -f "$UNIT" ]] && linux_has_systemd; then
    require_systemd_user_bus
    systemctl --user restart agentflow-runner.service
    info "Upgraded in place and restarted systemd service; machine binding and workspace remain unchanged"
  elif [[ "$OS" == "linux" && -x "$BACKGROUND_SCRIPT" ]]; then
    restart_background_runner
  else
    info "Upgraded runner in place; restart the foreground process to use the new version"
  fi
  exit 0
fi

# ---------- 2. Write configuration ----------
mkdir -p "$RUNNER_HOME" "${WORKSPACE_ROOT:-$RUNNER_HOME/workspace}"
chmod 700 "$RUNNER_HOME"
cat > "$ENV_FILE" <<EOF
AGENTFLOW_SERVER_URL=${SERVER}
AGENTFLOW_RUNNER_BOOTSTRAP_TOKEN=${TOKEN}
AGENTFLOW_RUNNER_NAME=${NAME:-$(hostname)}
AGENTFLOW_RUNNER_CONCURRENCY=${CONCURRENCY}
AGENTFLOW_GATE_MCP_BINARY=${GATE_BINARY_PATTERN}
AGENTFLOW_RUNNER_BINARY=${AGENTFLOW_RUNNER_BINARY:-}
EOF
if [[ -n "$WORKSPACE_ROOT" ]]; then
  printf 'AGENTFLOW_RUNNER_WORKSPACE=%s\n' "$WORKSPACE_ROOT" >> "$ENV_FILE"
fi
chmod 600 "$ENV_FILE"
info "Configuration written to ${ENV_FILE} (mode 600)"
export AGENTFLOW_GATE_MCP_BINARY="$GATE_BINARY_PATTERN"

# ---------- 3. Register / Start ----------
RUN_ARGS=(-server "$SERVER" -token "$TOKEN" -name "${NAME:-$(hostname)}" -concurrency "$CONCURRENCY" -state "$STATE_FILE")
if [[ -n "$WORKSPACE_ROOT" ]]; then
  RUN_ARGS+=(--workspace "$WORKSPACE_ROOT")
fi
if [[ "$AUTO_UPDATE" == "0" ]]; then
  RUN_ARGS+=(-auto-update=false)
fi
RUNNER_LAUNCH=("$BINARY")
if [[ "$OS" == "darwin" && "${#runner_arches[@]}" -gt 1 ]]; then
  # Use the required native slice for foreground and manual starts, even
  # when the shell runs under Rosetta and the optional amd64 files are absent.
  RUNNER_LAUNCH=(/usr/bin/arch -arm64 "$BINARY")
fi

# Capture the user's current PATH: launchd/systemd service environments only have
# /usr/bin:/bin and omit CLI install directories such as ~/.local/bin, Homebrew, and nvm.
USER_PATH="${PATH}"

if [[ "$NO_START" == "1" ]]; then
  info "Installation and configuration complete (--no-start, not started). Start manually:"
  runner_command=""
  if [[ "${AGENTFLOW_RUNNER_BINARY:-}" == *"{os}"* ]]; then
    runner_command="AGENTFLOW_RUNNER_BINARY=$(shell_quote "$AGENTFLOW_RUNNER_BINARY") "
  fi
  for arg in "${RUNNER_LAUNCH[@]}" "${RUN_ARGS[@]}"; do
    runner_command+="$(shell_quote "$arg") "
  done
  info "  ${runner_command% }"
  info "To run as a persistent service: re-run this script with --service; to uninstall: add --uninstall (--purge removes all config)"
elif [[ "$INSTALL_SERVICE" == "1" ]]; then
  if [[ "$OS" == "darwin" ]]; then
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.agentflow.runner</string>
  <key>ProgramArguments</key><array>
    <string>$(xml_escape "$BINARY")</string>
EOF
    for arg in "${RUN_ARGS[@]}"; do printf '    <string>%s</string>\n' "$(xml_escape "$arg")" >> "$PLIST"; done
    cat >> "$PLIST" <<EOF
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>$(xml_escape "$USER_PATH")</string>
    <key>AGENTFLOW_GATE_MCP_BINARY</key><string>$(xml_escape "$GATE_BINARY_PATTERN")</string>
    <key>AGENTFLOW_RUNNER_BINARY</key><string>$(xml_escape "$AGENTFLOW_RUNNER_BINARY")</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$(xml_escape "$RUNNER_HOME")/runner.log</string>
  <key>StandardErrorPath</key><string>$(xml_escape "$RUNNER_HOME")/runner.log</string>
</dict></plist>
EOF
    launchctl unload "$PLIST" >/dev/null 2>&1 || true
    launchctl load "$PLIST"
    info "launchd service installed and started (log: ${RUNNER_HOME}/runner.log)"
  elif linux_has_systemd; then
    mkdir -p "$(dirname "$UNIT")"
    {
      echo "[Unit]"
      echo "Description=AgentFlow CLI Runner"
      echo "After=network-online.target"
      echo ""
      echo "[Service]"
      echo "Environment=PATH=${USER_PATH}"
      echo "Environment=AGENTFLOW_GATE_MCP_BINARY=${GATE_BINARY_PATTERN}"
      printf 'ExecStart=%s' "$(systemd_exec_arg "$BINARY")"
      for arg in "${RUN_ARGS[@]}"; do printf ' %s' "$(systemd_exec_arg "$arg")"; done
      echo ""
      echo "Restart=always"
      echo "RestartSec=5"
      echo ""
      echo "[Install]"
      echo "WantedBy=default.target"
    } > "$UNIT"
    require_systemd_user_bus
    systemctl --user daemon-reload
    systemctl --user enable agentflow-runner.service
    systemctl --user restart agentflow-runner.service
    info "systemd service installed and started (view logs with: journalctl --user -u agentflow-runner -f)"
  else
    start_background_runner
  fi
  info "To uninstall: curl -fsSL $(shell_quote "${SERVER}/runners/install.sh") | bash -s -- --uninstall"
else
  info "Starting agentflow-runner in foreground (Ctrl+C to stop; add --service for persistent service)..."
  exec "${RUNNER_LAUNCH[@]}" "${RUN_ARGS[@]}"
fi
