#!/usr/bin/env bash
set -euo pipefail

VERSION="3.1.0"
REPOSITORY="agisota/agent-skills-installer"
INSTALLER_REF="${INSTALLER_REF:-main}"
INSTALLER_ARCHIVE_URL="${INSTALLER_ARCHIVE_URL:-}"
INSTALLER_ARCHIVE_SHA256="${INSTALLER_ARCHIVE_SHA256:-}"
INSTALLER_REQUIRE_CHECKSUM="${INSTALLER_REQUIRE_CHECKSUM:-0}"
ORIGINAL_ARGS=("$@")

script_source="${BASH_SOURCE[0]:-}"
script_dir=""
if [ -n "$script_source" ] && [ -f "$script_source" ]; then
  script_dir=$(CDPATH='' cd -- "$(dirname -- "$script_source")" && pwd -P)
fi

bootstrap() {
  command -v curl >/dev/null 2>&1 || { echo "error: curl is required" >&2; exit 1; }
  command -v tar >/dev/null 2>&1 || { echo "error: tar is required" >&2; exit 1; }
  case "$INSTALLER_REF" in
    *[!A-Za-z0-9._/-]*|*..*) echo "error: unsafe INSTALLER_REF" >&2; exit 2;;
  esac
  if [ "$INSTALLER_REQUIRE_CHECKSUM" = "1" ] && [ -z "$INSTALLER_ARCHIVE_SHA256" ]; then
    echo "error: INSTALLER_ARCHIVE_SHA256 is required" >&2
    exit 2
  fi
  if [ -n "$INSTALLER_ARCHIVE_SHA256" ]; then
    if [[ ! "$INSTALLER_ARCHIVE_SHA256" =~ ^[0-9A-Fa-f]{64}$ ]]; then
      echo "error: INSTALLER_ARCHIVE_SHA256 must contain exactly 64 hexadecimal characters" >&2
      exit 2
    fi
  fi
  local temp archive extracted rc archive_url actual_sha
  temp=$(mktemp -d "${TMPDIR:-/tmp}/agent-skills-installer.XXXXXX")
  archive="$temp/source.tar.gz"
  archive_url="$INSTALLER_ARCHIVE_URL"
  if [ -z "$archive_url" ]; then
    archive_url="https://codeload.github.com/$REPOSITORY/tar.gz/$INSTALLER_REF"
  fi
  curl -fsSL --proto '=https' --tlsv1.2 \
    "$archive_url" \
    -o "$archive"
  if [ -n "$INSTALLER_ARCHIVE_SHA256" ]; then
    if command -v sha256sum >/dev/null 2>&1; then
      actual_sha=$(sha256sum "$archive" | awk '{print $1}')
    elif command -v shasum >/dev/null 2>&1; then
      actual_sha=$(shasum -a 256 "$archive" | awk '{print $1}')
    else
      echo "error: sha256sum or shasum is required for checksum verification" >&2
      rm -rf "$temp"
      exit 1
    fi
    if [ "$(printf '%s' "$actual_sha" | tr '[:upper:]' '[:lower:]')" != "$(printf '%s' "$INSTALLER_ARCHIVE_SHA256" | tr '[:upper:]' '[:lower:]')" ]; then
      echo "error: installer archive checksum mismatch" >&2
      rm -rf "$temp"
      exit 1
    fi
    echo "CHECKSUM_OK $actual_sha"
  fi
  tar -xzf "$archive" -C "$temp"
  extracted=$(find "$temp" -mindepth 1 -maxdepth 1 -type d -exec test -f '{}/skills.manifest.json' \; -print -quit)
  if [ -z "$extracted" ] || [ ! -f "$extracted/skills.manifest.json" ]; then
    echo "error: downloaded installer archive is incomplete" >&2
    rm -rf "$temp"
    exit 1
  fi
  bash "$extracted/install.sh" "${ORIGINAL_ARGS[@]}" || rc=$?
  rc=${rc:-0}
  rm -rf "$temp"
  exit "$rc"
}

if [ -z "$script_dir" ] || [ ! -f "$script_dir/skills.manifest.json" ]; then
  bootstrap
fi

locked="$script_dir/skills.lock.json"
js_runtime="${AGENT_SKILLS_JS_RUNTIME:-}"
agent="omp"
mode=""
only=""
profiles=""
include_unlicensed=0
latest=1
dry_run=0
verify=1
sync_only=0

usage() {
  cat <<'USAGE'
agent-skills-installer 2 — upstream-verified skill installer.

Usage:
  ./install.sh --agent omp --all --latest --include-unlicensed
                                               full approved OMP stack
  ./install.sh --agent omp --skills --latest   licensed static skill catalog
  ./install.sh --agent omp --runtimes --locked locked runtime adapters
  ./install.sh --agent omp --skills --locked   reproducible install from skills.lock.json
  ./install.sh --sync                          refresh lock + JSON/Markdown inventory
  ./install.sh --only source-a,source-b        select catalog sources
  ./install.sh --profiles core,productivity    select static profiles
  ./install.sh --include-unlicensed            include direct-upstream sources without LICENSE
  ./install.sh --list                          list every curated source
  ./install.sh --dry-run                       validate and show the install plan

One-line Linux/OMP install:
  curl -fsSL https://raw.githubusercontent.com/agisota/agent-skills-installer/main/install.sh \
    | bash -s -- --agent omp --skills --latest

Environment:
  AGENT_SKILLS_INSTALLER_HOME  versioned store (default ~/.local/share/agent-skills-installer)
  OMP_SKILLS_DIR               OMP-visible links (default ~/.agents/skills)
  AGENT_SKILLS_JS_RUNTIME      node or bun (auto-detected by default)
  INSTALLER_REF                bootstrap git ref (default main)
  INSTALLER_ARCHIVE_URL        release archive URL (HTTPS only)
  INSTALLER_ARCHIVE_SHA256     expected SHA-256 for immutable installation
  INSTALLER_REQUIRE_CHECKSUM   set to 1 to reject unverified archives
USAGE
}

ensure_js_runtime() {
  if [ -n "$js_runtime" ]; then
    command -v "$js_runtime" >/dev/null 2>&1 || { echo "error: JS runtime not found: $js_runtime" >&2; exit 1; }
    return
  fi
  if command -v node >/dev/null 2>&1 && [ "$(node -p 'Number(process.versions.node.split(".")[0])')" -ge 20 ]; then
    js_runtime="node"
  elif command -v bun >/dev/null 2>&1; then
    js_runtime="bun"
  else
    echo "error: Node.js 20+ or Bun is required" >&2
    exit 1
  fi
}

ensure_runtime_prerequisites() {
  local missing=()
  local command_name
  for command_name in uv bun npm npx; do
    command -v "$command_name" >/dev/null 2>&1 || missing+=("$command_name")
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "error: runtime adapters require: ${missing[*]}" >&2
    echo "install the missing commands, then rerun; no skills were changed" >&2
    exit 1
  fi
}

list_sources() {
  ensure_js_runtime
  "$js_runtime" "$script_dir/scripts/manifest-rows.mjs" --list
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --agent)
      [ "$#" -ge 2 ] || { echo "error: --agent requires a value" >&2; exit 2; }
      agent="$2"; shift 2;;
    --skills) mode="skills"; shift;;
    --runtimes) mode="runtimes"; shift;;
    --all) mode="all"; shift;;
    --latest) latest=1; shift;;
    --locked) latest=0; shift;;
    --sync) sync_only=1; shift;;
    --only)
      [ "$#" -ge 2 ] || { echo "error: --only requires a comma-separated value" >&2; exit 2; }
      only="$2"; shift 2;;
    --profiles|--profile)
      [ "$#" -ge 2 ] || { echo "error: --profiles requires a comma-separated value" >&2; exit 2; }
      profiles="$2"; shift 2;;
    --include-unlicensed|--allow-unlicensed) include_unlicensed=1; shift;;
    --dry-run) dry_run=1; shift;;
    --no-verify) verify=0; shift;;
    --list) list_sources; exit 0;;
    --version|-V) echo "agent-skills-installer $VERSION"; exit 0;;
    -h|--help) usage; exit 0;;
    *) echo "error: unknown option: $1" >&2; usage >&2; exit 2;;
  esac
done

command -v git >/dev/null 2>&1 || { echo "error: git is required" >&2; exit 1; }
ensure_js_runtime

if [ "$sync_only" -eq 1 ]; then
  "$js_runtime" "$script_dir/scripts/sync-upstreams.mjs" --output-dir "$script_dir"
  exit 0
fi

[ -n "$mode" ] || { usage >&2; exit 2; }

if { [ "$mode" = "all" ] || [ "$mode" = "runtimes" ]; } && [ "$dry_run" -eq 0 ]; then
  ensure_runtime_prerequisites
fi

temp=""
lock="$locked"
cleanup() {
  [ -z "$temp" ] || rm -rf "$temp"
}
trap cleanup EXIT INT TERM

if [ "$latest" -eq 1 ]; then
  temp=$(mktemp -d "${TMPDIR:-/tmp}/agent-skills-lock.XXXXXX")
  "$js_runtime" "$script_dir/scripts/sync-upstreams.mjs" --output-dir "$temp"
  lock="$temp/skills.lock.json"
elif [ ! -f "$locked" ]; then
  echo "error: skills.lock.json is missing; run --sync or use --latest" >&2
  exit 1
fi

if [ "$agent" = "omp" ] || [ "$agent" = "oh-my-pi" ]; then
  if [ "$mode" != "runtimes" ]; then
    selected_profiles="$profiles"
    if [ -z "$selected_profiles" ]; then
      if [ "$mode" = "all" ]; then selected_profiles="core,runtime,productivity,optional"; else selected_profiles="core,productivity,optional"; fi
      [ "$include_unlicensed" -eq 0 ] || selected_profiles="$selected_profiles,unlicensed"
    fi
    install_args=(--lock "$lock" --profiles "$selected_profiles")
    [ -z "$only" ] || install_args+=(--only "$only")
    [ "$include_unlicensed" -eq 0 ] || install_args+=(--include-unlicensed)
    [ "$dry_run" -eq 0 ] || install_args+=(--dry-run)
    "$js_runtime" "$script_dir/scripts/install-omp.mjs" "${install_args[@]}"
    if [ "$dry_run" -eq 0 ] && [ "$verify" -eq 1 ]; then
      "$js_runtime" "$script_dir/scripts/verify-omp.mjs"
    fi
  fi
  if [ "$mode" = "runtimes" ] || [ "$mode" = "all" ]; then
    runtime_args=(--lock "$lock")
    [ "$dry_run" -eq 0 ] || runtime_args+=(--dry-run)
    [ "$include_unlicensed" -eq 0 ] || runtime_args+=(--allow-unlicensed)
    "$js_runtime" "$script_dir/scripts/install-runtimes.mjs" "${runtime_args[@]}"
  fi
  exit 0
fi

command -v npx >/dev/null 2>&1 || { echo "error: npx is required for agent '$agent'" >&2; exit 1; }
mapfile_cmd="$script_dir/scripts/manifest-rows.mjs"
if [ ! -f "$mapfile_cmd" ]; then
  echo "error: missing manifest adapter: $mapfile_cmd" >&2
  exit 1
fi

while IFS=$'\t' read -r id upstream; do
  [ -n "$id" ] || continue
  if [ -n "$only" ]; then
    case ",$only," in *",$id,"*) ;; *) continue;; esac
  fi
  if [ "$dry_run" -eq 1 ]; then
    printf 'WOULD_INSTALL %s -> %s (%s)\n' "$id" "$agent" "$upstream"
  else
    npx -y skills add "$upstream" --skill '*' --global --agent "$agent" --yes </dev/null
  fi
done < <("$js_runtime" "$mapfile_cmd")
