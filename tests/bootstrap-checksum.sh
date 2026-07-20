#!/usr/bin/env bash
set -euo pipefail

repo_root=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
bad_sha=$(printf '0%.0s' {1..64})
stderr_file=$(mktemp "${TMPDIR:-/tmp}/agent-skills-installer-checksum.XXXXXX")
trap 'rm -f "$stderr_file"' EXIT INT TERM

set +e
INSTALLER_ARCHIVE_SHA256="$bad_sha" \
  bash -s -- --version < "$repo_root/install.sh" 2>"$stderr_file"
rc=$?
set -e

if [ "$rc" -eq 0 ]; then
  echo "error: bootstrap accepted an archive with the wrong checksum" >&2
  exit 1
fi

grep -qi 'checksum' "$stderr_file" || {
  echo "error: checksum failure was not reported" >&2
  cat "$stderr_file" >&2
  exit 1
}

echo "BOOTSTRAP_CHECKSUM_REJECTION_OK"
