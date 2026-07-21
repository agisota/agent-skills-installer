#!/usr/bin/env bash
set -euo pipefail

job="${1:-}"
case "$job" in
  weekly-gstack-smoke|daily-upstream-update|daily-license-monitor|daily-skill-health) ;;
  *) echo "error: unknown scheduled job: $job" >&2; exit 2;;
esac

repository="${AGENT_SKILLS_INSTALLER_REPOSITORY:-https://github.com/agisota/agent-skills-installer.git}"
state_root="${AGENT_SKILLS_AUTOMATION_STATE:-$HOME/.local/state/agent-skills-installer/automation}"
job_state="$state_root/$job"
lock_dir="$state_root/locks/$job.lock"
mkdir -p "$job_state" "$state_root/locks"

acquire_lock() {
  if mkdir "$lock_dir" 2>/dev/null; then
    printf '%s\n' "$$" >"$lock_dir/pid"
    return 0
  fi
  holder=$(cat "$lock_dir/pid" 2>/dev/null || true)
  if [ -n "$holder" ] && kill -0 "$holder" 2>/dev/null; then
    echo "SKIPPED_ALREADY_RUNNING job=$job pid=$holder"
    return 2
  fi
  stale_lock="$lock_dir.stale-$$"
  if ! mv "$lock_dir" "$stale_lock" 2>/dev/null; then
    echo "error: cannot recover scheduler lock: $lock_dir" >&2
    return 1
  fi
  rm -rf "$stale_lock"
  mkdir "$lock_dir"
  printf '%s\n' "$$" >"$lock_dir/pid"
}

set +e
acquire_lock
lock_rc=$?
set -e
if [ "$lock_rc" -eq 2 ]; then exit 0; fi
if [ "$lock_rc" -ne 0 ]; then exit "$lock_rc"; fi
work=""
cleanup() {
  [ -z "$work" ] || rm -rf "$work"
  if [ "$(cat "$lock_dir/pid" 2>/dev/null || true)" = "$$" ]; then rm -rf "$lock_dir"; fi
}
trap cleanup EXIT INT TERM

notify_failure() {
  local message="$1"
  if command -v terminal-notifier >/dev/null 2>&1; then
    terminal-notifier \
      -title "Agent Skills Installer" \
      -subtitle "$job" \
      -message "$message" \
      -group "io.agisota.agent-skills-installer.$job" >/dev/null 2>&1 || true
  fi
}

timestamp=$(date -u '+%Y%m%dT%H%M%SZ')
report="$job_state/$timestamp-pending-$$"
mkdir -p "$report"
commit="unknown"

run_job() {
  work=$(mktemp -d "$job_state/work.XXXXXX") || return $?
  checkout="$work/repo"
  git clone --quiet --depth 1 --branch main "$repository" "$checkout" || return $?
  commit=$(git -C "$checkout" rev-parse HEAD) || return $?
  if [ "$job" = "weekly-gstack-smoke" ]; then
    node "$checkout/scripts/runtime-smoke.mjs" \
      --lock "$checkout/skills.lock.json" \
      --output-dir "$report" || return $?
  elif [ "$job" = "daily-license-monitor" ]; then
    mkdir -p "$work/sync" || return $?
    node "$checkout/scripts/sync-upstreams.mjs" --output-dir "$work/sync" || return $?
    node "$checkout/scripts/license-monitor.mjs" \
      --lock "$work/sync/skills.lock.json" \
      --baseline "$checkout/license-baseline.json" \
      --report-dir "$report" || return $?
  elif [ "$job" = "daily-skill-health" ]; then
    plugin_root="${AGENT_SKILLS_SQL_PLUGIN_ROOT:-}"
    if [ -z "$plugin_root" ]; then
      plugin_cache="$HOME/.codex/plugins/cache/plugins-cli/sqlserver-postgres-performance-advisor"
      if [ ! -d "$plugin_cache" ]; then
        echo "SKILL_HEALTH_SKIPPED reason=sql-plugin-not-installed"
        return 3
      fi
      plugin_root=$(find "$plugin_cache" \
        -type d -path '*/plugins/sqlserver-postgres-performance-advisor/skills' -print 2>/dev/null | sort | tail -1)
    fi
    if [ -z "$plugin_root" ] || [ ! -d "$plugin_root" ]; then
      echo "SKILL_HEALTH_SKIPPED reason=sql-plugin-not-installed"
      return 3
    fi
    cp "$checkout/scripts/skill-frontmatter-doctor.mjs" "$work/skill-frontmatter-doctor.mjs" || return $?
    doctor_output=$(node "$work/skill-frontmatter-doctor.mjs" \
      --root "$plugin_root" \
      --apply \
      --backup-dir "$report/backups" \
      --report "$report/skill-health.json") || return $?
    echo "$doctor_output"
    changes=$(printf '%s\n' "$doctor_output" | sed -n 's/.*changes=\([0-9][0-9]*\).*/\1/p')
    if [ "${changes:-0}" -eq 0 ]; then return 3; fi
  else
    mkdir -p "$work/sync" || return $?
    node "$checkout/scripts/sync-upstreams.mjs" --output-dir "$work/sync" || return $?
    fresh_lock="$work/sync/skills.lock.json"
    baseline_lock="$job_state/last-lock.json"
    if [ ! -f "$baseline_lock" ]; then baseline_lock="$checkout/skills.lock.json"; fi
    node "$checkout/scripts/lock-diff.mjs" \
      --before "$baseline_lock" \
      --after "$fresh_lock" \
      --report-dir "$report" || return $?
    if [ ! -f "$report/skill-update.json" ]; then return 3; fi
    skill_changes=$(node -e 'const r=require(process.argv[1]); process.stdout.write(String(r.counts.skills))' "$report/skill-update.json") || return $?
    if [ "$skill_changes" -gt 0 ]; then
      cp "$fresh_lock" "$checkout/skills.lock.json" || return $?
      requires_full=$(node -e 'const r=require(process.argv[1]); process.stdout.write(String(r.requiresFullReconcile))' "$report/skill-update.json") || return $?
      if [ "$requires_full" = "true" ]; then
        bash "$checkout/install.sh" \
          --agent omp \
          --skills \
          --locked \
          --profiles core,runtime,productivity,optional,unlicensed \
          --include-unlicensed || return $?
      else
        impacted_sources=$(node -e 'const r=require(process.argv[1]); process.stdout.write(r.impactedSourceIds.join(","))' "$report/skill-update.json") || return $?
        bash "$checkout/install.sh" \
          --agent omp \
          --skills \
          --locked \
          --profiles core,runtime,productivity,optional,unlicensed \
          --include-unlicensed \
          --only "$impacted_sources" || return $?
      fi
    else
      echo "INSTALL_SKIPPED skill_changes=0"
    fi
    baseline_next="$job_state/last-lock.json.next-$$"
    cp "$fresh_lock" "$baseline_next" || return $?
    mv "$baseline_next" "$job_state/last-lock.json" || return $?
  fi
}

set +e
run_job >"$report/stdout.log" 2>"$report/stderr.log"
rc=$?
set -e

printf '%s\n' "$commit" >"$report/tested-commit.txt"
if [ "$rc" -eq 3 ] && { [ "$job" = "daily-upstream-update" ] || [ "$job" = "daily-skill-health" ]; }; then
  rm -rf "$report"
  echo "SCHEDULED_JOB_UNCHANGED job=$job commit=$commit"
  exit 0
fi
ln -sfn "$report" "$job_state/latest"

if [ "$rc" -eq 2 ] && [ "$job" = "daily-license-monitor" ]; then
  notify_failure "Найден новый UNKNOWN/unlicensed источник. Отчёт сохранён."
elif [ "$rc" -eq 0 ] && [ "$job" = "daily-upstream-update" ]; then
  notify_failure "Скиллы обновлены. Change-only отчёт сохранён."
elif [ "$rc" -eq 0 ] && [ "$job" = "daily-skill-health" ]; then
  notify_failure "SQL plugin skills repaired. Change-only отчёт сохранён."
elif [ "$rc" -ne 0 ]; then
  notify_failure "Scheduled check failed (exit $rc). Отчёт сохранён."
fi

echo "SCHEDULED_JOB_DONE job=$job commit=$commit exit=$rc report=$report"
exit "$rc"
