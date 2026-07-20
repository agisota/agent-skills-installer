#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = resolve(dirname(new URL(import.meta.url).pathname), "..");
const temp = await mkdtemp(join(tmpdir(), "agent-skills-catalog-test-"));

async function run(file, args, options = {}) {
  return exec(process.execPath, [join(root, file), ...args], {
    cwd: root,
    maxBuffer: 16 * 1024 * 1024,
    ...options
  });
}

try {
  const manifestPath = join(temp, "manifest.json");
  const fixtureManifest = {
    schemaVersion: 1,
    sources: [
      { id: "skills", kind: "skill", upstream: "https://github.com/example/skills", contentRoots: ["skills"] },
      { id: "runtime-only", kind: "runtime", upstream: "https://github.com/example/runtime", contentRoots: [] }
    ]
  };
  await writeFile(manifestPath, JSON.stringify(fixtureManifest));

  const installRows = (await run("scripts/manifest-rows.mjs", [manifestPath])).stdout.trim().split("\n");
  assert.deepEqual(installRows, ["skills\thttps://github.com/example/skills"]);

  const listRows = (await run("scripts/manifest-rows.mjs", [manifestPath, "--list"])).stdout.trim().split("\n");
  assert.deepEqual(listRows, [
    "KEY\tTYPE\tUPSTREAM",
    "skills\tskill\thttps://github.com/example/skills",
    "runtime-only\truntime\thttps://github.com/example/runtime"
  ]);

  const lockPath = join(temp, "skills.lock.json");
  const commit = "a".repeat(40);
  const hash = "b".repeat(64);
  const fixtureLock = {
    schemaVersion: 1,
    sources: [
      { id: "alpha", upstream: "https://github.com/example/alpha", branch: "main", commit },
      { id: "beta", upstream: "https://github.com/example/beta", branch: "main", commit }
    ],
    skills: [
      { sourceId: "alpha", name: "alpha-skill", path: "skills/alpha/SKILL.md", directory: "skills/alpha", skillSha256: hash },
      { sourceId: "beta", name: "beta-skill", path: "skills/beta/SKILL.md", directory: "skills/beta", skillSha256: hash }
    ]
  };
  await writeFile(lockPath, JSON.stringify(fixtureLock));

  const selected = await run("scripts/install-omp.mjs", ["--lock", lockPath, "--only", "beta", "--dry-run"]);
  assert.match(selected.stdout, /^WOULD_INSTALL sources=1 skills=1$/m);

  await assert.rejects(
    run("scripts/install-omp.mjs", ["--lock", lockPath, "--only", "missing", "--dry-run"]),
    error => error.code === 1 && /unknown source in --only: missing/.test(error.stderr)
  );

  const manifest = JSON.parse(await readFile(join(root, "skills.manifest.json"), "utf8"));
  const inventory = JSON.parse(await readFile(join(root, "skills-inventory.json"), "utf8"));
  const sourceOrder = new Map(manifest.sources.map((source, index) => [source.id, index]));
  const byName = new Map();
  for (const skill of inventory.skills) {
    const entries = byName.get(skill.upstreamName ?? skill.name) ?? [];
    entries.push(skill);
    byName.set(skill.upstreamName ?? skill.name, entries);
  }

  let collisionGroups = 0;
  for (const [name, entries] of byName) {
    const candidates = entries.filter(skill => skill.candidate && skill.valid);
    if (candidates.length < 2) continue;
    collisionGroups++;
    const winners = candidates.filter(skill => skill.install);
    assert.ok(winners.length >= 1, `${name}: at least one collision winner is required`);
    const expected = candidates.toSorted((left, right) => {
      const sourceDelta = sourceOrder.get(left.sourceId) - sourceOrder.get(right.sourceId);
      return sourceDelta || left.path.localeCompare(right.path);
    })[0];
    assert.equal(winners[0].sourceId, expected.sourceId, `${name}: first manifest source must keep the canonical name`);
    assert.equal(winners[0].path, expected.path, `${name}: first path in winning source must keep the canonical name`);
    for (const winner of winners.slice(1)) {
      assert.equal(winner.adapted, true, `${name}: later source variants must be adapted`);
      assert.notEqual(winner.name, winners[0].name, `${name}: later source variants must be namespaced`);
    }
    for (const loser of candidates.filter(skill => !skill.install)) {
      assert.match(loser.issue, /^name collision with /, `${name}: loser must identify its canonical winner`);
    }
  }
  assert.ok(collisionGroups > 0, "catalog fixture must contain at least one real name collision");

  process.stdout.write(`CATALOG_TEST_OK profiles=${Object.keys(manifest.profiles).length} collision_groups=${collisionGroups}\n`);
} finally {
  await rm(temp, { recursive: true, force: true });
}
