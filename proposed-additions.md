# Предлагаемое расширение curated installer

Дата аудита: **20 июля 2026 года**

Полный текущий список из 719 названий находится в
[`skills-current.md`](./skills-current.md). Этот документ содержит только
отсутствующие или неправильно интегрированные наборы.

## Исправления текущего каталога

### Graphify

Graphify имеет один генерируемый skill `graphify`. В ветке `v8` исходником
служит `graphify/skill-pi.md`, поэтому обычный поиск только `SKILL.md` показывал
ноль. Официальный CLI создаёт:

```text
~/.agents/skills/graphify/
├── SKILL.md
├── .graphify_version
└── references/ — 8 файлов
```

Для OMP нужен `graphify install --platform agents`. Вариант `--platform pi`
пишет в `~/.pi/agent/skills` и OMP его не видит.

Решение: **добавить runtime-adapter из exact locked Git commit**.

### GStack

Текущие 57 raw-skills являются исходными host-specific формами. Полноценная
сборка GStack создаёт **54 OMP-релевантных элемента**: runtime root `gstack` и
53 namespaced skills `gstack-*`. Она также собирает browser/design/PDF binaries
и Chromium.

Решение: **убрать 57 loose-links и заменить отдельным runtime-adapter**. Adapter
должен заменить ссылки на `~/.codex/skills/gstack` внутри generated-документов
на `~/.agents/skills/gstack`, проверить Chromium и только затем атомарно включить
54 skill directories.

### Open Dynamic Workflows

Уже присутствуют:

- `open-dynamic-workflows`
- `ultra-mode`

Оставить и добавить отдельную проверку наличия runtime `odw`.

## Рекомендовано добавить сейчас

### 1. Oh My Pi internal skills — 3

Источник: `can1357/oh-my-pi`, MIT, обновлён 19 июля 2026 года.

- `semantic-compression`
- `system-prompts`
- `tool-prompt-optimization` — пометить как internal/maintainer

### 2. Hermes bundled — 73

Источник: `NousResearch/hermes-agent`, MIT, обновлён 20 июля 2026 года.

```text
airtable
apple-notes
apple-reminders
architecture-diagram
arxiv
ascii-art
ascii-video
audiocraft
baoyu-infographic
blogwatcher
claude-code
claude-design
codebase-inspection
codex
comfyui
computer-use
design-md
dogfood
excalidraw
findmy
gif-search
github-auth
github-code-review
github-issues
github-pr-workflow
github-repo-management
google-workspace
heartmula
hermes-agent
hermes-agent-skill-authoring
hermes-desktop-plugins
himalaya
huggingface-hub
humanizer
imessage
jupyter-live-kernel
llama-cpp
llm-wiki
lm-evaluation-harness
manim-video
maps
nano-pdf
node-inspect-debugger
notion
obsidian
ocr-and-documents
opencode
openhue
p5js
petdex
plan
polymarket
popular-web-designs
powerpoint
pretext
python-debugpy
requesting-code-review
research-paper-writing
segment-anything
simplify-code
sketch
songsee
songwriting-and-ai-music
spike
systematic-debugging
teams-meeting-pipeline
test-driven-development
touchdesigner-mcp
vllm
weights-and-biases
xurl
youtube-content
yuanbao
```

Семь имён уже заняты в текущем installer. Для них нужен явный precedence, а не
тихое перетирание: `codex`, `llm-wiki`, `plan`, `requesting-code-review`,
`subagent-driven-development`, `systematic-debugging`, `test-driven-development`.

### 3. Hermes optional — 104, отдельный профиль

```text
1password
3-statement-model
accelerate
adversarial-ux-test
agentmail
antigravity-cli
axolotl
baoyu-article-illustrator
baoyu-comic
bioinformatics
blackbox
blender-mcp
canvas
chroma
cli
clip
cloudflare-temporary-deploy
code-wiki
comps-analysis
concept-diagrams
creative-ideation
darwinian-evolver
dcf-model
docker-management
domain-intel
drug-discovery
dspy
duckduckgo-search
evm
excel-author
faiss
fastmcp
fitness-nutrition
flash-attention
gitnexus-explorer
godmode
grok
guidance
here-now
hermes-s6-container-supervision
honcho
huggingface-tokenizers
hyperframes
hyperliquid
instructor
kanban-video-orchestrator
lambda-labs
lbo-model
llava
mcp-oauth-remote-gateway
mcporter
meme-generation
memento-flashcards
merger-model
minecraft-modpack-server
modal
mpp-agent
nemo-curator
neuroskill-bci
obliteratus
one-three-one-rule
openclaw-migration
openhands
osint-investigation
oss-forensics
outlines
page-agent
parallel-cli
peft
pinecone
pinggy-tunnel
pixel-art
pokemon-player
pptx-author
pytorch-fsdp
pytorch-lightning
qdrant
qmd
rest-graphql-debug
saelens
scrapling
searxng-search
sherlock
shop
shopify
simpo
siyuan
slime
solana
stable-diffusion
stocks
stripe-link-cli
stripe-projects
subagent-driven-development
telephony
tensorrt-llm
torchtitan
trl-fine-tuning
unbroker
unreal-mcp
unsloth
watchers
web-pentest
whisper
```

### 4. Oh My Hermes — два разных утверждаемых набора

`witt3rd/oh-my-hermes`, MIT, 10 чистых orchestration skills:

```text
omh-autopilot
omh-deep-interview
omh-deep-research
omh-ralph
omh-ralph-driver
omh-ralph-task
omh-ralplan
omh-ralplan-driver
omh-triage
omh-triage-driver
```

`rlaope/oh-my-hermes`, MIT, 83 skills и полноценный runtime layer:

```text
accessibility-audit
achievements
agent-board
agent-debug
agent-evaluation
agent-ops-review
ai-slop-cleaner
ask
automation-blueprint
autoresearch-goal
best-practice-research
browser-operator
build-failure-triage
cancel
code-review
codebase-onboarding
codegraph-refresh
command-operator
connector-operator
content-operator
context-budget-review
cto-loop
data-analysis
deep-interview
deliverable-package
deploy-and-monitor
design-orchestration
design-quality-gate
doctor
executor-runtime-readiness
external-connector-readiness
failure-signal-audit
feedback-triage
frontend
gateway-intent-card
github-event-ops
harness-session-inventory
idea-to-deploy
img-summary
instinct-ledger
live-info-operator
loop
materials-package
media-input-operator
meeting-brief
memory-curation-review
oh-my-hermes
operating-rhythm
ops-observability-card
ops-review
paper-learning
performance-goal
physical-device-readiness
plan
production-audit
prompt-import-readiness
ralph
ralplan
reliability-review
report-package
research-brief
research-department
rules-distill
security-safety-review
skill
skill-health
skill-scout
source-finder
strategy-brief
team
toolbelt-readiness
ultragoal
ultraprocess
ultraqa
ultrawork
verification-gate
visual-qa
voice-operator
web-research
wiki
workflow-learning
workspace-audit
workspace-file-operator
```

Рекомендация: добавить оба, но второй только как runtime profile и с namespace
для конфликтующих OMC/OMX имён.

### 5. GBrain — 52 по официальному manifest

Источник: `garrytan/gbrain`, MIT, обновлён 20 июля 2026 года.

```text
ingest
query
maintain
enrich
briefing
migrate
setup
publish
frontmatter-guard
signal-detector
brain-ops
capture
idea-ingest
media-ingest
meeting-ingestion
citation-fixer
repo-architecture
skill-creator
daily-task-manager
daily-task-prep
cross-modal-review
cron-scheduler
reports
testing
soul-audit
webhook-transforms
data-research
minion-orchestrator
schema-author
skillify
skillpack-check
skillpack-harvest
smoke-test
gbrain-upgrade
book-mirror
article-enrichment
strategic-reading
concept-synthesis
idea-lineage
perplexity-research
archive-crawler
academic-verify
brain-pdf
voice-note-ingest
cold-start
ask-user
functional-area-resolver
gbrain-advisor
brain-taxonomist
eiirp
schema-unify
skill-optimizer
```

Использовать только `skills/manifest.json`: recursive scan даёт 92 файла вместе
с fixtures и examples.

### 6. Lark CLI — 27

Источник: `larksuite/cli`, MIT, обновлён 20 июля 2026 года.

```text
lark-approval
lark-apps
lark-attendance
lark-base
lark-calendar
lark-contact
lark-doc
lark-drive
lark-event
lark-im
lark-mail
lark-markdown
lark-minutes
lark-note
lark-okr
lark-openapi-explorer
lark-shared
lark-sheets
lark-skill-maker
lark-slides
lark-task
lark-vc-agent
lark-vc
lark-whiteboard
lark-wiki
lark-workflow-meeting-summary
lark-workflow-standup-report
```

Нужен runtime `@larksuite/cli`, а восемь test fixtures надо исключить.

### 7. Obsidian и Notion

Уже есть пять официальных Obsidian skills:

```text
defuddle
json-canvas
obsidian-bases
obsidian-cli
obsidian-markdown
```

Добавить:

```text
obsidian                    # gapmiss/obsidian-plugin-skill
notion-cli                  # makenotion/skills
notion-knowledge-capture    # openai/skills
notion-meeting-intelligence
notion-research-documentation
notion-spec-to-implementation
```

Отдельный opt-in профиль `Ar9av/obsidian-wiki`, 37 skills:

```text
claude-history-ingest
codex-history-ingest
copilot-history-ingest
cross-linker
daily-update
graph-colorize
hermes-history-ingest
impl-validator
llm-wiki
memory-bridge
obsidian-layout-adjustment
openclaw-history-ingest
pi-history-ingest
skill-creator
tag-taxonomy
vault-skill-factory
wiki-agent
wiki-capture
wiki-context-pack
wiki-dashboard
wiki-dedup
wiki-digest
wiki-export
wiki-history-ingest
wiki-import
wiki-ingest
wiki-lint
wiki-narrate
wiki-query
wiki-rebuild
wiki-research
wiki-setup
wiki-stage-commit
wiki-status
wiki-switch
wiki-synthesize
wiki-update
```

Этот профиль требует отдельного security-review: некоторые workflows содержат
hard-reset recipes.

### 8. Fibery

Официального Fibery `SKILL.md` нет. Добавить собственный:

- `fibery-remote-mcp`

Он должен использовать официальный OAuth endpoint `https://mcp.fibery.io/mcp`,
не передавать token через argv и требовать подтверждение write-операций.

### 9. Animation и visual quality

`shadcn/improve` содержит только уже установленный `improve`.

Добавить `emilkowalski/skills`, MIT, обновлён 15 июля 2026 года:

```text
animation-vocabulary
apple-design
emil-design-eng
find-animation-opportunities
improve-animations
review-animations
```

Добавить `pbakaus/impeccable` для UI polish. Канонического skill с именем
`improve-visualization` не существует.

Visualization-suite `markdown-viewer/skills` содержит 15 skills, но отдельного
LICENSE-файла нет; README заявляет GPL-3.0. До лицензионного решения держать в
opt-in:

```text
archimate
architecture
bpmn
canvas
cloud
data-analytics
graphviz
infocard
infographic
iot
mindmap
network
security
uml
vega
```

### 10. Vercel

Текущий installer содержит только девять skills из
`vercel-labs/agent-skills`. Полный live-аудит нашёл 165 canonical public skills
в 46 официальных репозиториях, 158 уникальных имён. После текущих девяти и
коллизий максимальное чистое добавление — **148**.

Рекомендуемый первый слой — 22 репозитория с документированной установкой:

| Источник | Canonical skills |
|---|---:|
| `vercel-labs/academy-skills` | 7 |
| `vercel-labs/agent-browser` | 1 + runtime |
| `vercel-labs/agent-skills` | 9, уже есть |
| `vercel-labs/autoship` | 1 |
| `vercel-labs/before-and-after` | 1 |
| `vercel-labs/github-tools` | 1 |
| `vercel-labs/konsistent` | 2 |
| `vercel-labs/native` | 1 |
| `vercel-labs/nostics` | 2 |
| `vercel-labs/phase` | 1 |
| `vercel-labs/skill-geist-learning-labs` | 1 |
| `vercel-labs/skill-remotion-geist` | 1 |
| `vercel-labs/skills` | 1 |
| `vercel-labs/slack-agent-skill` | 1 |
| `vercel-labs/vercel-kb-skills` | 4 |
| `vercel-labs/zerolang` | 1 |
| `vercel/chat` | 1 |
| `vercel/flags` | 1 |
| `vercel/microfrontends` | 1 |
| `vercel/sandbox` | 1 |
| `vercel/shop` | 8 |
| `vercel/vercel-plugin` | 30 + runtime hooks/graph |

Canonical names первого слоя:

```text
academy
agent-friendly-apis
building-agents-with-eve
filesystem-agents
python-on-vercel
slack-agents
subscription-store
agent-browser
vercel-composition-patterns
deploy-to-vercel
vercel-react-best-practices
vercel-react-native-skills
vercel-react-view-transitions
vercel-cli-with-tokens
vercel-optimize
web-design-guidelines
writing-guidelines
autoship
before-and-after
github-tools-agents
konsistent-config
konsistent-fix-violations
native-sdk
add-diagnostic
nostics
phase
geist-learning-lab
create-remotion-geist
find-skills
slack-agent
astro-webflow-to-vercel
nextjs-webflow-to-vercel
tanstack-start-cloudflare-to-vercel
tanstack-start-netlify-to-vercel
zero
chat-sdk
flags-sdk
vercel-microfrontends
sandbox
build-shop
enable-analytics
enable-i18n
enable-shopify-markets
enable-shopify-menus
init-vercel-shop
shopify-graphql-reference
update-shop
ai-gateway
ai-sdk
auth
bootstrap
cdn-caching
deployments-cicd
env-vars
eve
knowledge-update
marketplace
microfrontends
next-cache-components
next-forge
next-upgrade
nextjs
react-best-practices
routing-middleware
runtime-cache
shadcn
turbopack
vercel-agent
vercel-cli
vercel-connect
vercel-firewall
vercel-functions
vercel-sandbox
vercel-storage
verification
workflow
```

Второй официальный Vercel-слой: ещё 88 canonical skills из `ai-python`,
`deepsec`, `emulate`, `json-render`, `vercel/ai`, `next.js`, `workflow` и других
репозиториев. Добавлять отдельным профилем после per-source license gate.

### 11. Simon Willison — 4, opt-in

Источник: `simonw/skills`, обновлён 23 февраля 2026 года.

```text
cogapp-markdown
setup-to-pyproject
upgrade-actions
uv-tdd
```

Репозиторий не содержит root LICENSE, поэтому только direct-upstream opt-in.
`simonw/skills-1` не добавлять: это устаревший snapshot `openai/skills`.

### 12. Dreaming

Разделить два разных намерения:

- creative `dreaming` от `briancolinger` — optional ClawHub runtime adapter;
- memory consolidation — уже частично покрывает `skillopt-sleep`.

`grandamenium/dream-skill` не добавлять по умолчанию: один commit, Claude hooks,
нет LICENSE-файла. OpenClaw Dreaming включать только opt-in с backup и review,
поскольку в актуальном runtime есть открытые проблемы потери/самовольной записи
памяти.

## Дополнительные сильные рекомендации

| Источник | Решение |
|---|---|
| `openai/skills` | Добавить curated, включая четыре Notion workflows |
| `anthropics/skills` | Добавить с per-skill license policy |
| `googleworkspace/cli` | 95 skills, отдельный workspace profile |
| `browser-use/browser-use` | 6 unique + runtime adapter |
| `browser-use/browser-harness` | 1 unique + runtime adapter |
| `upstash/context7` | 3 canonical: `context7-cli`, `context7-mcp`, `find-docs` |
| `huggingface/skills` | 26, optional ML profile |
| `MicrosoftDocs/Agent-Skills` | 191, optional Azure profile |
| `NVIDIA/skills` | 300, optional GPU/AI profile |
| `firecrawl/cli` | 10, unlicensed opt-in |
| `apify/agent-skills` | 5, unlicensed opt-in |

## Не добавлять

- `Salomondiei08/oh-my-hermes`: нет лицензии и стандартных `SKILL.md`.
- `simonw/skills-1`: устаревшая копия OpenAI skills.
- `makenotion/cursor-notion-plugin`: нет лицензии.
- `yarivzur/fibery-sync-skill`: передаёт API token через argv.
- `membranedev/application-skills/fibery`: нет repository license и зависит от
  Membrane.
- `pablo-mano/Obsidian-CLI-skill`: нелицензированный дубликат.
- `grandamenium/dream-skill` не входит в core; по решению владельца добавлен как
  прямой unlicensed opt-in без автоматического включения Claude hooks.

## Утверждённый и реализованный состав

1. **Core expansion:** OMP 3, Hermes bundled 73, Witt OMH 10, GBrain 52,
   Lark 27, Obsidian/Notion 6, Emil 6, Vercel Tier A, Context7 3.
2. **Runtime adapters:** Graphify, GStack, Rlaope OMH, Lark CLI, GBrain,
   agent-browser, Fibery Remote MCP.
3. **Optional productivity:** Hermes optional 104, Obsidian Wiki 37,
   Google Workspace 95.
4. **Optional heavy:** Hugging Face 26, Azure 191, NVIDIA 300 остаются вне
   текущего утверждённого состава.
5. **Unlicensed opt-in:** Simon 4, Firecrawl 10, Apify 5, creative Dreaming.
