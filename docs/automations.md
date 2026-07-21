# Automations and external CI

Все проверки являются обычными CLI-командами. Scheduler не содержит бизнес-
логики и может быть заменён без переписывания тестов.

```text
CircleCI / launchd / GitHub Actions / GitLab / Harness
                    │
                    ▼
             provider-neutral scripts
                    │
      ┌─────────────┼─────────────┬─────────────────┐
      ▼             ▼             ▼                 ▼
 mise run check  runtime-smoke  license-monitor  lock-diff + install
```

## Локальный fallback для macOS

```bash
./scripts/install-launchd.sh --dry-run
./scripts/install-launchd.sh

launchctl print "gui/$(id -u)/io.agisota.agent-skills-installer.weekly-gstack-smoke"
launchctl print "gui/$(id -u)/io.agisota.agent-skills-installer.daily-upstream-update"
launchctl print "gui/$(id -u)/io.agisota.agent-skills-installer.daily-license-monitor"
launchctl print "gui/$(id -u)/io.agisota.agent-skills-installer.daily-skill-health"
```

Каждый job клонирует свежий `main` во временный каталог, пишет tested commit в
отчёт и не изменяет пользовательский checkout. Одновременный повторный запуск
пропускается через atomic directory lock. Уведомление Notification Center
отправляется только для реального upstream-изменения, нового license-risk или
технической ошибки. `daily-upstream-update` игнорирует timestamp-only изменения,
сохраняет `skill-update.json` и `skill-update.md` только при изменении source
commit, skill hash, profile или license policy.

Updater работает селективно: source-only commit change обновляет baseline и
отчёт без reinstall; изменение skill content устанавливает только перечисленные
`impactedSourceIds`. Полная reconciliation выполняется лишь при удалении skill,
когда требуется убрать старую managed-ссылку.

`daily-skill-health` в `07:25` ищет установленную версию
`sqlserver-postgres-performance-advisor`, восстанавливает только полностью
отсутствующий frontmatter и сохраняет исходники в backup каталоге отчёта.
Повторный зелёный запуск не создаёт новый отчёт и не отправляет уведомление.

## Контракты

```bash
mise run check
mise run cli-runtime-smoke
node scripts/runtime-smoke.mjs --output-dir /tmp/gstack-smoke
node scripts/license-monitor.mjs \
  --lock skills.lock.json \
  --baseline license-baseline.json \
  --report-dir /tmp/license-monitor
node scripts/lock-diff.mjs \
  --before skills.lock.json \
  --after /tmp/fresh-lock.json \
  --report-dir /tmp/skill-update
```

Exit codes license monitor:

- `0` — новых рисков нет;
- `2` — появился новый `UNKNOWN`/`UNLICENSED` risk;
- `1` — техническая ошибка.

## Другой cloud CI

CircleCI является основным внешним cloud CI и описан в `.circleci/config.yml`.
Он запускает commit-check, еженедельный GStack/Chromium smoke и ежедневный
license monitor. CI также можно выполнять в Harness, GitLab CI или на
self-hosted runner.
Провайдер должен checkout’ить exact commit и запускать команды выше. Чтобы это
стало merge gate в GitHub, он дополнительно публикует commit status, например
`external-ci/check`, а этот context добавляется в branch protection.

Простой `git push` результатов недостаточен: он переносит файлы, но не создаёт
проверенный status check для исходного commit.
