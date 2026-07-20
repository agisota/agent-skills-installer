#!/usr/bin/env bash
set -euo pipefail

repo_root=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
test_home=$(mktemp -d "${TMPDIR:-/tmp}/agent-skills-launchd-test.XXXXXX")
trap 'rm -rf "$test_home"' EXIT INT TERM

HOME="$test_home" "$repo_root/scripts/install-launchd.sh" --dry-run >"$test_home/dry-run.txt"

grep -q 'weekly-gstack-smoke.*Sunday 04:17' "$test_home/dry-run.txt"
grep -q 'daily-license-monitor.*07:10' "$test_home/dry-run.txt"
test ! -e "$test_home/Library/LaunchAgents/io.agisota.agent-skills-installer.weekly-gstack-smoke.plist"
test ! -e "$test_home/Library/LaunchAgents/io.agisota.agent-skills-installer.daily-license-monitor.plist"

bash -n "$repo_root/scripts/install-launchd.sh"
bash -n "$repo_root/scripts/run-scheduled-job.sh"

state_root="$test_home/state"
fake_bin="$test_home/fake-bin"
mkdir -p "$state_root/locks/weekly-gstack-smoke.lock" "$fake_bin"
printf '999999\n' >"$state_root/locks/weekly-gstack-smoke.lock/pid"
printf '#!/bin/sh\nprintf "%%s\\n" "$*" >>"%s"\n' "$test_home/notifications.log" >"$fake_bin/terminal-notifier"
chmod +x "$fake_bin/terminal-notifier"

set +e
PATH="$fake_bin:$PATH" \
  AGENT_SKILLS_AUTOMATION_STATE="$state_root" \
  AGENT_SKILLS_INSTALLER_REPOSITORY="https://127.0.0.1.invalid/repo.git" \
  "$repo_root/scripts/run-scheduled-job.sh" weekly-gstack-smoke \
  >"$test_home/stale.stdout" 2>"$test_home/stale.stderr"
stale_rc=$?
set -e
test "$stale_rc" -ne 0
test ! -d "$state_root/locks/weekly-gstack-smoke.lock"
test -L "$state_root/weekly-gstack-smoke/latest"
test -s "$test_home/notifications.log"

mkdir -p "$state_root/locks/daily-license-monitor.lock"
printf '%s\n' "$$" >"$state_root/locks/daily-license-monitor.lock/pid"
PATH="$fake_bin:$PATH" \
  AGENT_SKILLS_AUTOMATION_STATE="$state_root" \
  "$repo_root/scripts/run-scheduled-job.sh" daily-license-monitor \
  >"$test_home/live.stdout"
grep -q 'SKIPPED_ALREADY_RUNNING' "$test_home/live.stdout"
test -d "$state_root/locks/daily-license-monitor.lock"

echo "LAUNCHD_AUTOMATIONS_TEST_OK"
