#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const projectRoot = resolve(new URL("..", import.meta.url).pathname);
const builder = resolve(projectRoot, "scripts/build-release.mjs");
const fixtureRoot = await mkdtemp(resolve(tmpdir(), "agent-skills-release-test-"));
const repo = resolve(fixtureRoot, "repo");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? repo,
    encoding: "utf8",
    env: { ...process.env, TZ: "UTC", ...options.env }
  });
  if (options.expectFailure) {
    assert.notEqual(result.status, 0, `${command} unexpectedly succeeded`);
    return result;
  }
  assert.equal(result.status, 0, `${command} failed:\n${result.stderr || result.stdout}`);
  return result;
}

await mkdir(repo);
run("git", ["init", "--quiet"]);
run("git", ["config", "user.name", "Release Test"]);
run("git", ["config", "user.email", "release-test@example.invalid"]);
await mkdir(resolve(repo, ".omc", "state"), { recursive: true });
await mkdir(resolve(repo, ".understand-anything"), { recursive: true });
await writeFile(resolve(repo, "tracked.txt"), "released\n");
await writeFile(resolve(repo, "ignored-by-ref.txt"), "committed\n");
await writeFile(resolve(repo, ".omc", "state", "agent-replay.jsonl"), "must not ship\n");
await writeFile(resolve(repo, ".understand-anything", "knowledge-graph.json"), "must not ship\n");
run("git", ["add", "."]);
run("git", ["commit", "--quiet", "-m", "fixture"], {
  env: {
    GIT_AUTHOR_DATE: "2026-07-20T12:00:00Z",
    GIT_COMMITTER_DATE: "2026-07-20T12:00:00Z"
  }
});
const commit = run("git", ["rev-parse", "HEAD"]).stdout.trim();
const tree = run("git", ["rev-parse", "HEAD^{tree}"]).stdout.trim();
run("git", ["tag", "v1.2.3", commit]);
await writeFile(resolve(repo, "tracked.txt"), "dirty and must not ship\n");

const outA = resolve(fixtureRoot, "out-a");
const outB = resolve(fixtureRoot, "out-b");
for (const outputDir of [outA, outB]) {
  run(process.execPath, [builder, "--repo", repo, "--ref", "v1.2.3", "--version", "1.2.3", "--output-dir", outputDir]);
}

const metadataA = JSON.parse(await readFile(resolve(outA, "release.json"), "utf8"));
const metadataB = JSON.parse(await readFile(resolve(outB, "release.json"), "utf8"));
assert.equal(metadataA.schemaVersion, 1);
assert.equal(metadataA.version, "1.2.3");
assert.equal(metadataA.tag, "v1.2.3");
assert.equal(metadataA.requestedRef, "v1.2.3");
assert.equal(metadataA.commit, commit);
assert.equal(metadataA.tree, tree);
assert.equal(metadataA.sourceDateEpoch, 1784548800);
assert.deepEqual(metadataA, metadataB);

const archiveName = `agent-skills-installer-v1.2.3.tar.gz`;
assert.equal(metadataA.archive.name, archiveName);
const archiveA = await readFile(resolve(outA, archiveName));
const archiveB = await readFile(resolve(outB, archiveName));
assert.deepEqual(archiveA, archiveB, "release archive must be byte-for-byte reproducible");
const expectedSha = createHash("sha256").update(archiveA).digest("hex");
assert.equal(metadataA.archive.sha256, expectedSha);
assert.equal(metadataA.archive.bytes, archiveA.length);
assert.equal(
  await readFile(resolve(outA, "SHA256SUMS"), "utf8"),
  `${expectedSha}  ${archiveName}\n`
);

const listing = run("tar", ["-tzf", resolve(outA, archiveName)], { cwd: fixtureRoot }).stdout;
assert.match(listing, /^agent-skills-installer-v1\.2\.3\/tracked\.txt$/m);
assert.doesNotMatch(listing, /\.omc\/|\.understand-anything\//);
const extracted = resolve(fixtureRoot, "extracted");
await mkdir(extracted);
run("tar", ["-xzf", resolve(outA, archiveName), "-C", extracted], { cwd: fixtureRoot });
assert.equal(
  await readFile(resolve(extracted, "agent-skills-installer-v1.2.3", "tracked.txt"), "utf8"),
  "released\n"
);

const invalidRef = run(process.execPath, [builder, "--repo", repo, "--ref", "missing-ref", "--version", "1.2.3", "--output-dir", resolve(fixtureRoot, "bad-ref")], { expectFailure: true });
assert.match(invalidRef.stderr, /cannot resolve git ref/i);
const invalidVersion = run(process.execPath, [builder, "--repo", repo, "--ref", commit, "--version", "..\/escape", "--output-dir", resolve(fixtureRoot, "bad-version")], { expectFailure: true });
assert.match(invalidVersion.stderr, /version must match/i);

const releaseWorkflow = await readFile(resolve(projectRoot, ".github/workflows/release.yml"), "utf8");
assert.match(releaseWorkflow, /tags:\s*\n\s+- "v\*\.\*\.\*"/);
assert.match(releaseWorkflow, /permissions:\s*\n\s+contents: write/);
assert.match(releaseWorkflow, /node scripts\/build-release\.mjs/);
assert.match(releaseWorkflow, /sha256sum --check SHA256SUMS/);
assert.match(releaseWorkflow, /gh release create/);

process.stdout.write(`RELEASE_TEST_OK ${basename(fixtureRoot)}\n`);
