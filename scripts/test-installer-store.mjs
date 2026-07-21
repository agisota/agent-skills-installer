#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertFreeSpace,
  ensureCachedCheckout,
  pruneReleases,
  sourceCacheKey,
} from "./installer-store.mjs";

const temp = await mkdtemp(join(tmpdir(), "agent-skills-store-test-"));

await assert.rejects(
  assertFreeSpace(temp, 100, async () => ({ bavail: 9n, bsize: 10n })),
  /insufficient disk space.*required=100.*available=90/i,
);
await assert.doesNotReject(
  assertFreeSpace(temp, 100, async () => ({ bavail: 10n, bsize: 10n })),
);

const source = {
  id: "one",
  upstream: "https://github.com/example/repo",
  branch: "main",
  commit: "a".repeat(40),
};
assert.equal(sourceCacheKey(source), sourceCacheKey({ ...source, id: "two" }));

const cacheRoot = join(temp, "cache");
let clones = 0;
const clone = async (_source, destination) => {
  clones += 1;
  await mkdir(destination, { recursive: true });
  await writeFile(join(destination, "HEAD"), source.commit);
};
const first = await ensureCachedCheckout({ source, cacheRoot, clone });
const second = await ensureCachedCheckout({ source: { ...source, id: "two" }, cacheRoot, clone });
assert.equal(first, second);
assert.equal(clones, 1, "same upstream+commit must be cloned only once");

const releasesDir = join(temp, "releases");
for (const name of ["active", "newest", "middle", "oldest", ".staging-live"]) {
  await mkdir(join(releasesDir, name), { recursive: true });
}
await writeFile(join(releasesDir, "newest", "receipt.json"), '{"installedAt":"2026-07-21T04:00:00Z"}');
await writeFile(join(releasesDir, "middle", "receipt.json"), '{"installedAt":"2026-07-20T04:00:00Z"}');
await writeFile(join(releasesDir, "oldest", "receipt.json"), '{"installedAt":"2026-07-19T04:00:00Z"}');
const dry = await pruneReleases({ releasesDir, activeReleaseIds: new Set(["active"]), keep: 1, dryRun: true });
assert.deepEqual(dry.removed.sort(), ["middle", "oldest"]);
assert.equal(await readlink(join(temp, "missing-link")).catch(() => "missing"), "missing");
const applied = await pruneReleases({ releasesDir, activeReleaseIds: new Set(["active"]), keep: 1 });
assert.deepEqual(applied.removed.sort(), ["middle", "oldest"]);
assert.deepEqual(applied.kept.sort(), ["active", "newest"]);

process.stdout.write("INSTALLER_STORE_TEST_OK disk=verified cache=reused retention=safe\n");
