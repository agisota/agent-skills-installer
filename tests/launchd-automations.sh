#!/usr/bin/env bash
set -euo pipefail

repo_root=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
test_home=$(mktemp -d "${TMPDIR:-/tmp}/agent-skills-launchd-test.XXXXXX")
trap 'rm -rf "$test_home"' EXIT INT TERM

HOME="$test_home" "$repo_root/scripts/install-launchd.sh" --dry-run >"$test_home/dry-run.txt"

grep -q 'weekly-gstack-smoke.*Sunday 04:17' "$test_home/dry-run.txt"
grep -q 'daily-license-monitor.*07:10' "$test_home/dry-run.txt"
grep -q 'daily-upstream-update.*06:40' "$test_home/dry-run.txt"
grep -q 'daily-skill-health.*07:25' "$test_home/dry-run.txt"
test ! -e "$test_home/Library/LaunchAgents/io.agisota.agent-skills-installer.weekly-gstack-smoke.plist"
test ! -e "$test_home/Library/LaunchAgents/io.agisota.agent-skills-installer.daily-license-monitor.plist"
test ! -e "$test_home/Library/LaunchAgents/io.agisota.agent-skills-installer.daily-upstream-update.plist"
test ! -e "$test_home/Library/LaunchAgents/io.agisota.agent-skills-installer.daily-skill-health.plist"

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

fixture_repo="$test_home/update-repo"
fixture_fresh="$test_home/fresh-lock.json"
update_log="$test_home/update-installs.log"
mkdir -p "$fixture_repo/scripts"
cp "$repo_root/scripts/lock-diff.mjs" "$fixture_repo/scripts/lock-diff.mjs"
cp "$repo_root/scripts/skill-frontmatter-doctor.mjs" "$fixture_repo/scripts/skill-frontmatter-doctor.mjs"
cat >"$fixture_repo/scripts/sync-upstreams.mjs" <<'EOF'
import { copyFile, mkdir } from "node:fs/promises";
const outputIndex = process.argv.indexOf("--output-dir") + 1;
await mkdir(process.argv[outputIndex], { recursive: true });
await copyFile(process.env.FIXTURE_FRESH_LOCK, `${process.argv[outputIndex]}/skills.lock.json`);
EOF
cat >"$fixture_repo/install.sh" <<'EOF'
#!/bin/sh
printf '%s\n' "$*" >>"$UPDATE_INSTALL_LOG"
EOF
chmod +x "$fixture_repo/install.sh"
cat >"$fixture_repo/skills.lock.json" <<'EOF'
{"schemaVersion":1,"generatedAt":"2026-07-20T00:00:00Z","sources":[{"id":"fixture","commit":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}],"skills":[{"sourceId":"fixture","name":"fixture-skill","skillSha256":"1111111111111111111111111111111111111111111111111111111111111111","profile":"core"}]}
EOF
cat >"$fixture_fresh" <<'EOF'
{"schemaVersion":1,"generatedAt":"2026-07-21T00:00:00Z","sources":[{"id":"fixture","commit":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}],"skills":[{"sourceId":"fixture","name":"fixture-skill","skillSha256":"2222222222222222222222222222222222222222222222222222222222222222","profile":"core"}]}
EOF
git -C "$fixture_repo" init --quiet --initial-branch=main
git -C "$fixture_repo" config user.name "Automation Test"
git -C "$fixture_repo" config user.email "automation-test@example.invalid"
git -C "$fixture_repo" add .
git -C "$fixture_repo" commit --quiet -m fixture

PATH="$fake_bin:$PATH" \
  AGENT_SKILLS_AUTOMATION_STATE="$state_root" \
  AGENT_SKILLS_INSTALLER_REPOSITORY="$fixture_repo" \
  FIXTURE_FRESH_LOCK="$fixture_fresh" \
  UPDATE_INSTALL_LOG="$update_log" \
  "$repo_root/scripts/run-scheduled-job.sh" daily-upstream-update \
  >"$test_home/update-first.stdout"
test -L "$state_root/daily-upstream-update/latest"
test -f "$state_root/daily-upstream-update/latest/skill-update.json"
test "$(wc -l <"$update_log" | tr -d ' ')" = "1"
grep -q -- '--only fixture' "$update_log"
first_latest=$(readlink "$state_root/daily-upstream-update/latest")

PATH="$fake_bin:$PATH" \
  AGENT_SKILLS_AUTOMATION_STATE="$state_root" \
  AGENT_SKILLS_INSTALLER_REPOSITORY="$fixture_repo" \
  FIXTURE_FRESH_LOCK="$fixture_fresh" \
  UPDATE_INSTALL_LOG="$update_log" \
  "$repo_root/scripts/run-scheduled-job.sh" daily-upstream-update \
  >"$test_home/update-second.stdout"
grep -q 'SCHEDULED_JOB_UNCHANGED' "$test_home/update-second.stdout"
test "$(wc -l <"$update_log" | tr -d ' ')" = "1"
test "$(readlink "$state_root/daily-upstream-update/latest")" = "$first_latest"

cat >"$fixture_fresh" <<'EOF'
{"schemaVersion":1,"generatedAt":"2026-07-22T00:00:00Z","sources":[{"id":"fixture","commit":"cccccccccccccccccccccccccccccccccccccccc"}],"skills":[{"sourceId":"fixture","name":"fixture-skill","skillSha256":"2222222222222222222222222222222222222222222222222222222222222222","profile":"core"}]}
EOF
PATH="$fake_bin:$PATH" \
  AGENT_SKILLS_AUTOMATION_STATE="$state_root" \
  AGENT_SKILLS_INSTALLER_REPOSITORY="$fixture_repo" \
  FIXTURE_FRESH_LOCK="$fixture_fresh" \
  UPDATE_INSTALL_LOG="$update_log" \
  "$repo_root/scripts/run-scheduled-job.sh" daily-upstream-update \
  >"$test_home/update-source-only.stdout"
test "$(wc -l <"$update_log" | tr -d ' ')" = "1"
test "$(readlink "$state_root/daily-upstream-update/latest")" != "$first_latest"
node -e 'const r=require(process.argv[1]); if (r.counts.sources !== 1 || r.counts.skills !== 0) process.exit(1)' \
  "$state_root/daily-upstream-update/latest/skill-update.json"

sql_skills="$test_home/sql-plugin/skills"
mkdir -p "$sql_skills/query-plan-advisor"
printf '# Query plan advisor\n\nUse this skill to inspect SQL plans.\n' >"$sql_skills/query-plan-advisor/SKILL.md"
PATH="$fake_bin:$PATH" \
  AGENT_SKILLS_AUTOMATION_STATE="$state_root" \
  AGENT_SKILLS_INSTALLER_REPOSITORY="$fixture_repo" \
  AGENT_SKILLS_SQL_PLUGIN_ROOT="$sql_skills" \
  "$repo_root/scripts/run-scheduled-job.sh" daily-skill-health \
  >"$test_home/health-first.stdout"
grep -q '^---' "$sql_skills/query-plan-advisor/SKILL.md"
test -f "$state_root/daily-skill-health/latest/skill-health.json"
health_latest=$(readlink "$state_root/daily-skill-health/latest")
PATH="$fake_bin:$PATH" \
  AGENT_SKILLS_AUTOMATION_STATE="$state_root" \
  AGENT_SKILLS_INSTALLER_REPOSITORY="$fixture_repo" \
  AGENT_SKILLS_SQL_PLUGIN_ROOT="$sql_skills" \
  "$repo_root/scripts/run-scheduled-job.sh" daily-skill-health \
  >"$test_home/health-second.stdout"
grep -q 'SCHEDULED_JOB_UNCHANGED' "$test_home/health-second.stdout"
test "$(readlink "$state_root/daily-skill-health/latest")" = "$health_latest"

echo "LAUNCHD_AUTOMATIONS_TEST_OK"
