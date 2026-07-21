# agent-skills-installer

[![ci](https://github.com/agisota/agent-skills-installer/actions/workflows/ci.yml/badge.svg)](https://github.com/agisota/agent-skills-installer/actions/workflows/ci.yml)

Курируемый, проверяемый установщик AI-скиллов. Каталог собирается напрямую из
62 upstream-источников и содержит **1268 устанавливаемых скиллов** из 2205
найденных файлов `SKILL.md`.

## Oh My Pi на Linux: одна команда

```bash
curl -fsSL https://raw.githubusercontent.com/agisota/agent-skills-installer/main/install.sh \
  | bash -s -- --agent omp --all --latest --include-unlicensed
```

Для статических скиллов нужны `git`, `curl`, `tar` и Node.js 20+ либо Bun.
Полный `--all` дополнительно требует `uv`, Bun, `npm` и `npx`; preflight проверяет
их до любых изменений, поэтому отсутствующий runtime не оставит частичную
установку. Установщик создаёт управляемые ссылки в `~/.agents/skills`, который
OMP сканирует как общий каталог agent skills.
Существующие чужие файлы и одноимённые неуправляемые скиллы не перезаписываются.

```text
62 upstream sources
        │ sync + validate
        ▼
skills.lock.json ── commit SHA + SHA-256 каждого SKILL.md
        │ install
        ▼
~/.local/share/agent-skills-installer/checkouts/<upstream+commit-hash>/
        │ reused by release source links
        ▼
~/.local/share/agent-skills-installer/releases/<lock-id>/
        │ managed symlinks
        ▼
~/.agents/skills/<skill>  ──►  Oh My Pi
```

## Режимы

```bash
./install.sh --agent omp --skills --latest
./install.sh --agent omp --skills --locked
./install.sh --agent omp --runtimes --locked
./install.sh --agent omp --all --latest --include-unlicensed
./install.sh --agent omp --skills --locked --profiles core,productivity
./install.sh --agent omp --skills --locked --only superpowers,gstack
./install.sh --agent omp --skills --locked --dry-run
./install.sh --sync
./install.sh --list
```

- `--latest` — получить текущие upstream HEAD, пересобрать временный lock и
  поставить их. Это режим для регулярного обновления.
- `--locked` — повторить проверенный snapshot из `skills.lock.json`.
- `--sync` — обновить `skills.lock.json`, `skills-inventory.json` и
  `skills-inventory.md` в checkout репозитория.
- `--only a,b` — ограничить установку указанными source ID.
- `--profiles a,b` — выбрать `core`, `runtime`, `productivity`, `optional` или
  `unlicensed`.
- `--runtimes` — поставить Graphify, GStack, GBrain, Lark CLI, Oh My Hermes,
  agent-browser и Fibery Remote MCP adapter.
- `--all` — поставить статические скиллы и runtime-адаптеры одной командой.
- `--include-unlicensed` — явно разрешить 9 direct-upstream источников без
  отдельного repository LICENSE: Simon Willison, Firecrawl, Apify, Dreaming,
  markdown-viewer и 4 Vercel-набора. Эти 53 скилла не перераспространяются этим
  репозиторием.
- `--dry-run` — проверить входные данные и показать план без записи.

Для другого агента можно передать его ID из `npx skills`, например
`--agent codex`. OMP обрабатывается отдельным безопасным адаптером, потому что
его общий путь отличается от Pi.

PowerShell-обёртка использует тот же код:

```powershell
./install.ps1 -Agent omp -Skills -Latest
```

На Windows для неё нужен Git Bash или WSL.

## Полные списки

- [Все 1268 устанавливаемых скиллов и причины исключений](./skills-inventory.md)
- [Машиночитаемый список с source, path, commit и SHA-256](./skills-inventory.json)
- [Все 62 источника, профили и правила отбора](./skills.manifest.json)
- [Зафиксированные upstream-версии](./skills.lock.json)
- [Краткий каталог источников](./skills-catalog.md)

Каждое runtime-имя уникально. Первый источник сохраняет исходное имя, а
утверждённые последующие варианты получают namespace, например `hermes-plan`
или `rlaope-omh-plan`. Исходное имя и причина адаптации остаются в inventory.

## Ежедневное обновление

GitHub Actions ежедневно в `03:17 UTC` запускает полный upstream-sync. Если
commit или содержимое изменились, workflow обновляет lock/inventory в ветке
`automation/upstream-sync` и создаёт один проверяемый PR. В `main` попадает
только snapshot, прошедший CI.

## Автоматические проверки

- CircleCI является основным внешним CI, поэтому GitHub billing не блокирует
  commit-check и scheduled jobs. GitHub остаётся Git-хостом и получает status.
- Еженедельно workflow `weekly GStack runtime smoke` устанавливает locked
  GStack в полностью изолированное окружение, проверяет 54 OMP-ссылки и реально
  запускает headless Chromium. JSON/Markdown evidence хранится 30 дней.
- Ежедневно `upstream license monitor` строит свежий lock и сравнивает его с
  `license-baseline.json`. Известные риски не шумят; новый `UNKNOWN` или
  `upstream-only` создаёт либо обновляет один GitHub Issue.
- На macOS те же проверки работают без GitHub Actions через `launchd`:

```bash
./scripts/install-launchd.sh --dry-run
./scripts/install-launchd.sh
```

Локальные расписания: GStack/Chromium — воскресенье в `04:17`, upstream update —
ежедневно в `06:40`, license monitor — в `07:10`, SQL skill health — в `07:25`
по локальному времени.
Updater сравнивает source commits и skill hashes, переустанавливает каталог и
создаёт JSON/Markdown-отчёт только при реальном изменении. Source-only изменения
не запускают reinstall; при изменении skill content обновляются только затронутые
источники. Артефакты сохраняются в
`~/.local/state/agent-skills-installer/automation`, логи — в
`~/Library/Logs/agent-skills-installer`. Подробнее: [docs/automations.md](./docs/automations.md).

Перед загрузкой installer требует минимум 1 GiB свободного места, повторно
использует immutable checkout для одинаковых `upstream + commit` и оставляет
только два последних неактивных релиза. Пороги задаются через
`AGENT_SKILLS_MIN_FREE_BYTES` и `AGENT_SKILLS_RELEASE_KEEP`.

Четвёртая локальная automation ежедневно в `07:25` проверяет SQL performance
plugin и backup-first восстанавливает только отсутствующий YAML frontmatter.
Без изменений отчёт и уведомление не создаются.

## Immutable releases

Каждый тег `vX.Y.Z` собирается из exact Git ref в воспроизводимый архив.
Release содержит `SHA256SUMS` и `release.json`. Для полностью immutable
установки используйте tagged `install.sh`, release asset и буквальный SHA-256:

```bash
curl -fsSL https://raw.githubusercontent.com/agisota/agent-skills-installer/vX.Y.Z/install.sh \
  | INSTALLER_REF=vX.Y.Z \
    INSTALLER_ARCHIVE_URL=https://github.com/agisota/agent-skills-installer/releases/download/vX.Y.Z/agent-skills-installer-vX.Y.Z.tar.gz \
    INSTALLER_ARCHIVE_SHA256=<64-hex-from-SHA256SUMS> \
    INSTALLER_REQUIRE_CHECKSUM=1 \
    bash -s -- --agent omp --all --locked --include-unlicensed
```

Не подставляйте `main` в immutable-команду: branch остаётся намеренно mutable.

## Обновление каталога

```bash
mise run sync
mise run check
mise run cli-runtime-smoke
```

Без `mise`:

```bash
./install.sh --sync
node scripts/check.mjs
```

`scripts/sync-upstreams.mjs` клонирует каждый upstream, фиксирует точный commit,
проверяет frontmatter и строит inventory/lock. OMP-установщик затем повторно
сверяет commit, имя и SHA-256 до переключения атомарной ссылки `current`.

## Важные границы

- Graphify v8 больше не публикует стандартный `SKILL.md`; locked runtime ставит
  exact Git commit через `uv` и генерирует общий Agent Skills adapter командой
  `graphify install --platform agents`.
- OMC runtime-пакет называется `oh-my-claude-sisyphus`; скиллы OMC при этом
  устанавливаются из его GitHub-репозитория как обычные skills.
- Некоторые проекты содержат runtime, hooks или assets сверх `SKILL.md`.
  Установщик сохраняет полный checkout каждого выбранного upstream, поэтому
  относительные ссылки и соседние scripts/assets продолжают работать.
- `reverse-skill` предназначен только для авторизованных security-задач.
- Лицензия этого репозитория — MIT; каждый upstream сохраняет собственную
  лицензию.
- Источники без отдельного LICENSE никогда не vendored: installer скачивает их
  exact commit только после `--include-unlicensed`.
