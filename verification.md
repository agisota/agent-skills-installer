# Verification

Date: 20 July 2026

## Result

- Live upstream sources: 62
- Raw `SKILL.md`: 2205
- Installable OMP skills: 1268
- Selected static source checkouts: 60
- Runtime adapters: 8
- Exact commits and per-skill SHA-256: `skills.lock.json`

## Local release gate

```text
node scripts/check.mjs
CHECK_OK sources=62 raw=2205 installable=1268

node scripts/test-policy.mjs
POLICY_TEST_OK

node scripts/test-catalog.mjs
CATALOG_TEST_OK profiles=5 collision_groups=69

isolated HOME, full locked installation
INSTALLED sources=60 updated=1268 managed=1268 collisions=0
LINKS_OK 1268

official @oh-my-pi/pi-coding-agent@17.0.5 SDK
OMP_DISCOVERY_OK 1268

runtime plan, including unlicensed Dreaming
WOULD_INSTALL adapters=8

isolated locked GStack runtime smoke
RUNTIME_SMOKE_OK links=54 chromium=145.0.7632.6

license baseline monitor
LICENSE_MONITOR_OK new=0 known=13 resolved=0 safe=48

mise, CircleCI config validate, actionlint, shellcheck, PowerShell parse/adapter, git diff --check
exit 0
```

## Verified safety hypotheses

1. Collision variants preserve the upstream checkout and receive a generated,
   namespaced `SKILL.md`; OMP discovered all 1268 runtime names.
2. Unlicensed GitHub sources are excluded by default and require
   `--include-unlicensed`; they are fetched directly from exact upstream commits.
3. Managed links never overwrite regular files or foreign symlinks. The CI
   regression expects exit code 2 and verifies that the foreign target survives.
4. Daily synchronization includes lock, JSON/Markdown inventories, dated full
   list, and source catalog in one bot PR.

## Published evidence

- GitHub `main` serves the 62-source installer.
- Public `raw.githubusercontent.com/main/install.sh` dry-run returned
  `WOULD_INSTALL sources=60 skills=1268` and all 8 runtime adapters.
- SonarCloud Quality Gate is green: Reliability A, Security A,
  Maintainability A, duplicated lines 1.4%.

## Remaining external gap

- GitHub Actions jobs cannot start while the repository owner's account is
  locked for a billing issue. CircleCI is the external compute fallback;
  GitHub remains the Git host and commit-status surface.
- The network-heavy GStack smoke is proven locally against locked commit
  `a3259400a366593e0c909dd9ac3e59752efd2488`: 54/54 links and a real headless
  Chromium launch. The first CircleCI run remains external evidence until the
  project is onboarded after this config reaches `main`.
