#!/usr/bin/env bash
set -euo pipefail

repo_root=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
test_root=$(mktemp -d "${TMPDIR:-/tmp}/agent-skills-stdin-test.XXXXXX")
trap 'rm -rf "$test_root"' EXIT INT TERM

fake_bin="$test_root/bin"
calls="$test_root/npx-calls.log"
mkdir -p "$fake_bin"

cat >"$fake_bin/fake-node" <<'EOF'
#!/bin/sh
printf '%s\t%s\n' source-one https://example.invalid/source-one.git
printf '%s\t%s\n' source-two https://example.invalid/source-two.git
EOF

cat >"$fake_bin/npx" <<'EOF'
#!/bin/sh
cat >/dev/null
printf '%s\n' "$*" >>"$NPX_CALLS"
EOF

chmod +x "$fake_bin/fake-node" "$fake_bin/npx"

PATH="$fake_bin:$PATH" \
  NPX_CALLS="$calls" \
  AGENT_SKILLS_JS_RUNTIME=fake-node \
  "$repo_root/install.sh" --agent codex --skills --locked --no-verify

call_count=$(wc -l <"$calls" | tr -d ' ')
if [ "$call_count" != "2" ]; then
  echo "expected 2 npx calls, got $call_count" >&2
  exit 1
fi
grep -q 'https://example.invalid/source-one.git' "$calls"
grep -q 'https://example.invalid/source-two.git' "$calls"

echo "INSTALLER_STDIN_TEST_OK sources=2"
