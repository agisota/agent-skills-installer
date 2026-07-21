import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, rm, statfs } from "node:fs/promises";
import { join } from "node:path";

export function sourceCacheKey(source) {
  return createHash("sha256")
    .update(`${source.upstream}\n${source.commit}`)
    .digest("hex");
}

export async function assertFreeSpace(path, requiredBytes, inspect = statfs) {
  if (!Number.isSafeInteger(requiredBytes) || requiredBytes < 0) {
    throw new Error(`invalid required disk space: ${requiredBytes}`);
  }
  const stats = await inspect(path, { bigint: true });
  const available = BigInt(stats.bavail) * BigInt(stats.bsize);
  if (available < BigInt(requiredBytes)) {
    throw new Error(`insufficient disk space: required=${requiredBytes} available=${available}`);
  }
  return Number(available > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : available);
}

export async function ensureCachedCheckout({ source, cacheRoot, clone }) {
  const key = sourceCacheKey(source);
  const checkout = join(cacheRoot, key, "repo");
  try {
    if ((await lstat(checkout)).isDirectory()) return checkout;
  } catch {}

  await mkdir(cacheRoot, { recursive: true });
  const staging = join(cacheRoot, `.staging-${key}-${process.pid}-${Date.now()}`);
  await rm(staging, { recursive: true, force: true });
  try {
    await clone(source, staging);
    await mkdir(join(cacheRoot, key), { recursive: true });
    try {
      await rename(staging, checkout);
    } catch (error) {
      if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY") throw error;
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  if (!(await lstat(checkout)).isDirectory()) throw new Error(`checkout cache is invalid: ${checkout}`);
  return checkout;
}

async function installedAt(releaseDir) {
  try {
    const receipt = JSON.parse(await readFile(join(releaseDir, "receipt.json"), "utf8"));
    return Date.parse(receipt.installedAt) || 0;
  } catch {
    return 0;
  }
}

export async function pruneReleases({ releasesDir, activeReleaseIds, keep = 2, dryRun = false }) {
  if (!Number.isSafeInteger(keep) || keep < 0) throw new Error(`invalid release retention: ${keep}`);
  let entries = [];
  try { entries = await readdir(releasesDir, { withFileTypes: true }); } catch { return { kept: [], removed: [] }; }
  const candidates = [];
  const kept = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".staging-")) continue;
    if (activeReleaseIds.has(entry.name)) kept.push(entry.name);
    else candidates.push({ name: entry.name, installedAt: await installedAt(join(releasesDir, entry.name)) });
  }
  candidates.sort((a, b) => b.installedAt - a.installedAt || a.name.localeCompare(b.name));
  kept.push(...candidates.slice(0, keep).map(item => item.name));
  const removed = candidates.slice(keep).map(item => item.name);
  if (!dryRun) {
    for (const name of removed) await rm(join(releasesDir, name), { recursive: true, force: true });
  }
  return { kept, removed };
}
