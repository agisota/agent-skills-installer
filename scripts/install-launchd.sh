#!/usr/bin/env bash
set -euo pipefail

dry_run=0
case "${1:-}" in
  "") ;;
  --dry-run) dry_run=1;;
  *) echo "usage: $0 [--dry-run]" >&2; exit 2;;
esac

script_dir=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
launch_agents="$HOME/Library/LaunchAgents"
libexec="$HOME/.local/libexec/agent-skills-installer"
logs="$HOME/Library/Logs/agent-skills-installer"
runner="$libexec/run-scheduled-job.sh"

echo "weekly-gstack-smoke: Sunday 04:17 local time"
echo "daily-upstream-update: 06:40 local time (change-only reports)"
echo "daily-license-monitor: 07:10 local time"
echo "daily-skill-health: 07:25 local time (repairs missing SQL skill frontmatter)"
echo "state: $HOME/.local/state/agent-skills-installer/automation"
echo "logs: $logs"
if [ "$dry_run" -eq 1 ]; then
  echo "DRY_RUN no launchd state changed"
  exit 0
fi

mkdir -p "$launch_agents" "$libexec" "$logs"
install -m 0755 "$script_dir/run-scheduled-job.sh" "$runner"

xml_escape() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}
runner_xml=$(xml_escape "$runner")
logs_xml=$(xml_escape "$logs")
path_xml=$(xml_escape "$HOME/.local/bin:$HOME/.bun/bin:$HOME/.local/share/mise/shims:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin")

write_plist() {
  local label="$1" job="$2" weekday="$3" hour="$4" minute="$5"
  local plist="$launch_agents/$label.plist"
  local temporary="$plist.next-$$"
  cat >"$temporary" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array><string>$runner_xml</string><string>$job</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$path_xml</string></dict>
  <key>StartCalendarInterval</key>
  <dict>
EOF
  if [ -n "$weekday" ]; then printf '    <key>Weekday</key><integer>%s</integer>\n' "$weekday" >>"$temporary"; fi
  cat >>"$temporary" <<EOF
    <key>Hour</key><integer>$hour</integer>
    <key>Minute</key><integer>$minute</integer>
  </dict>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>Nice</key><integer>10</integer>
  <key>StandardOutPath</key><string>$logs_xml/$job.stdout.log</string>
  <key>StandardErrorPath</key><string>$logs_xml/$job.stderr.log</string>
</dict>
</plist>
EOF
  plutil -lint "$temporary" >/dev/null
  mv "$temporary" "$plist"
  launchctl bootout "gui/$(id -u)/$label" >/dev/null 2>&1 || true
  launchctl bootstrap "gui/$(id -u)" "$plist"
}

write_plist "io.agisota.agent-skills-installer.weekly-gstack-smoke" "weekly-gstack-smoke" 0 4 17
write_plist "io.agisota.agent-skills-installer.daily-upstream-update" "daily-upstream-update" "" 6 40
write_plist "io.agisota.agent-skills-installer.daily-license-monitor" "daily-license-monitor" "" 7 10
write_plist "io.agisota.agent-skills-installer.daily-skill-health" "daily-skill-health" "" 7 25

echo "LAUNCHD_AUTOMATIONS_INSTALLED jobs=4"
