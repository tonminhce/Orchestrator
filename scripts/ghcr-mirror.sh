#!/usr/bin/env bash
# Optional explicit registry host override for ghcr.io images (when ORQESTRA_IMAGE
# or the browser sidecar points to ghcr.io). Sourced by start.sh and install.sh.
# Default (MIRROR unset or ghcr.io) uses direct pull with no third-party probes.
# MIRROR=<host> replaces the ghcr.io host and tags the image back to its
# configured name. The choice is not written to .env.

mirror_published_ghcr() {
  local policy="${1:-missing}"
  local requested_image="${2:-}"
  local mirror_host=""

  if [[ -z "${MIRROR:-}" ]]; then
    return 1
  fi

  mirror_host=$(printf '%s' "$MIRROR" | tr '[:upper:]' '[:lower:]')
  mirror_host="${mirror_host#"${mirror_host%%[![:space:]]*}"}"
  mirror_host="${mirror_host%"${mirror_host##*[![:space:]]}"}"
  mirror_host=${mirror_host%/}
  # The upstream host is the normal pull. Any other registry host replaces ghcr.io.
  if [[ "$mirror_host" == ghcr.io || "$mirror_host" == ghcr.io:443 ]]; then
    return 1
  fi
  if [[ ! "$mirror_host" =~ ^(localhost|[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+)(:[0-9]{1,5})?$ ]]; then
    printf '\n✗ MIRROR must be a registry host that replaces ghcr.io, for example mirror.example.com.\n' >&2
    exit 1
  fi

  local decision
  if ! decision=$(python3 - "$requested_image" <<'PY'
import os, re, pathlib, sys

def quoted(value):
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        return value[1:-1]
    return value

def stored(name):
    current = os.environ.get(name)
    if current is not None and current.strip():
        return quoted(current)
    path = pathlib.Path('.env')
    if path.is_file():
        matches = re.findall(r'(?m)^%s=(.*)$' % re.escape(name), path.read_text())
        if matches:
            return quoted(matches[-1])
    return ''

def skip():
    print('skip')
    raise SystemExit(0)

if not sys.argv[1] and stored('COMPOSE_FILE') == 'compose.yaml:compose.dev.yaml':
    skip()

image = sys.argv[1] or stored('ORQESTRA_IMAGE')
if not image:
    compose = pathlib.Path('compose.yaml')
    if not compose.is_file():
        sys.stderr.write('MIRROR needs ORQESTRA_IMAGE or compose.yaml to find the target image.\n')
        raise SystemExit(1)
    match = re.search(r'(?m)^[ \t]*image:[ \t]*\$\{ORQESTRA_IMAGE:-([^}]+)\}[ \t]*$', compose.read_text())
    if not match:
        sys.stderr.write('MIRROR could not find the target image in compose.yaml.\n')
        raise SystemExit(1)
    image = match.group(1).strip()

if not image.startswith('ghcr.io/') or '@' in image:
    skip()
if not re.fullmatch(r'ghcr\.io/[A-Za-z0-9._/-]+:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}', image):
    sys.stderr.write('MIRROR cannot rewrite this image reference: %s\n' % image)
    raise SystemExit(1)
print('mirror ' + image)
PY
  ); then
    exit 1
  fi
  [[ "$decision" == skip ]] && return 1
  [[ "$decision" == mirror\ * ]] || {
    printf '\n✗ Could not resolve the image for MIRROR=%s.\n' "$mirror_host" >&2
    exit 1
  }

  local image="${decision#mirror }"
  if [[ "$policy" != always ]] && docker_access image inspect "$image" >/dev/null 2>&1; then
    printf '\n▸ Using local image %s\n' "$image"
    return 0
  fi

  local mirror_image="${mirror_host}/${image#ghcr.io/}"
  printf '\n▸ Pulling %s and tagging it %s\n' "$mirror_image" "$image"
  if ! docker_access pull "$mirror_image"; then
    printf '\n✗ Could not pull %s. Stopped without retagging the previous image.\n' "$mirror_image" >&2
    exit 1
  fi
  if ! docker_access tag "$mirror_image" "$image"; then
    printf '\n✗ Could not tag %s as %s. Stopped without starting.\n' "$mirror_image" "$image" >&2
    exit 1
  fi
}

pull_release_browser_image() {
  local policy="$1" image
  image="$(release_browser_image)" || return 1
  [[ -n "$image" ]] || return 0
  if [[ "$policy" != always ]] && docker_access image inspect "$image" >/dev/null 2>&1; then
    return 0
  fi
  if ! mirror_published_ghcr "$policy" "$image" && ! docker_access image pull "$image"; then
    printf '\n▸ Browser image %s is unavailable. Browser setup will retry when needed.\n' "$image" >&2
  fi
}
