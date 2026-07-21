#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = resolve(new URL("..", import.meta.url).pathname);
const cli = join(root, "scripts", "lock-diff.mjs");
const temp = await mkdtemp(join(tmpdir(), "agent-skills-lock-diff-test-"));
const before = join(temp, "before.json");
const after = join(temp, "after.json");
const report = join(temp, "report");

const base = {
  schemaVersion: 1,
  generatedAt: "2026-07-20T00:00:00Z",
  sources: [{ id: "source-a", commit: "a".repeat(40), license: { spdx: "MIT" } }],
  skills: [{ sourceId: "source-a", name: "skill-a", skillSha256: "1".repeat(64), profile: "core" }],
};
await writeFile(before, JSON.stringify(base));
await writeFile(after, JSON.stringify({ ...base, generatedAt: "2026-07-21T00:00:00Z" }));

const unchanged = await exec(process.execPath, [cli, "--before", before, "--after", after, "--report-dir", report]);
assert.match(unchanged.stdout, /LOCK_UNCHANGED/);
await assert.rejects(access(join(report, "skill-update.json")));

const changed = structuredClone(base);
changed.generatedAt = "2026-07-22T00:00:00Z";
changed.sources[0].commit = "b".repeat(40);
changed.skills[0].skillSha256 = "2".repeat(64);
changed.skills.push({ sourceId: "source-a", name: "skill-b", skillSha256: "3".repeat(64), profile: "core" });
await writeFile(after, JSON.stringify(changed));

const updated = await exec(process.execPath, [cli, "--before", before, "--after", after, "--report-dir", report]);
assert.match(updated.stdout, /LOCK_CHANGED sources=1 skills=2/);
const json = JSON.parse(await readFile(join(report, "skill-update.json"), "utf8"));
assert.equal(json.changed, true);
assert.equal(json.sources.updated.length, 1);
assert.equal(json.skills.added.length, 1);
assert.equal(json.skills.updated.length, 1);
assert.deepEqual(json.impactedSourceIds, ["source-a"]);
assert.match(await readFile(join(report, "skill-update.md"), "utf8"), /source-a/);

console.log("LOCK_DIFF_TEST_OK unchanged=no-report changed=reported");
