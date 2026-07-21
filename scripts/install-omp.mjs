#!/usr/bin/env node
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { cp, lstat, mkdir, readFile, readlink, rename, rm, symlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { computeReleaseId, rewriteSkillName, selectSkills } from "./install-utils.mjs";
import { assertFreeSpace, ensureCachedCheckout, pruneReleases } from "./installer-store.mjs";

const exec = promisify(execFile);
const argv = process.argv.slice(2);

function value(flag, fallback = null) {
  const index = argv.indexOf(flag);
  return index >= 0 ? argv[index + 1] : fallback;
}

function has(flag) {
  return argv.includes(flag);
}

function fail(message) {
  process.stderr.write(`error: ${message}\n`);
  process.exit(1);
}

const lockPath = resolve(value("--lock") ?? fail("--lock is required"));
const lock = JSON.parse(await readFile(lockPath, "utf8"));
const only = new Set((value("--only", "") || "").split(",").filter(Boolean));
const profiles = new Set((value("--profiles", "") || "").split(",").filter(Boolean));
const dryRun = has("--dry-run");
const includeUnlicensed = has("--include-unlicensed");
const userHome = process.env.HOME || homedir();
const dataHome = process.env.AGENT_SKILLS_INSTALLER_HOME
  ? resolve(process.env.AGENT_SKILLS_INSTALLER_HOME)
  : join(process.env.XDG_DATA_HOME || join(userHome, ".local", "share"), "agent-skills-installer");
const targetDir = resolve(value("--target", process.env.OMP_SKILLS_DIR || join(userHome, ".agents", "skills")));

if (!Array.isArray(lock.sources) || !Array.isArray(lock.skills)) fail("invalid lock shape");
const knownIds = new Set(lock.sources.map(source => source.id));
for (const id of only) if (!knownIds.has(id)) fail(`unknown source in --only: ${id}`);

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function normalizePath(path) {
  return path.split(sep).join("/");
}

function isWithin(base, candidate) {
  const path = relative(base, candidate);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`));
}

function validateSource(source) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(source.id)) fail(`unsafe source id: ${source.id}`);
  if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source.upstream)) {
    fail(`unsupported upstream URL: ${source.upstream}`);
  }
  if (!/^[0-9a-f]{40}$/.test(source.commit)) fail(`invalid commit for ${source.id}`);
  if (!/^[A-Za-z0-9._/-]+$/.test(source.branch) || source.branch.includes("..")) fail(`unsafe branch for ${source.id}`);
}

function validateSkill(skill) {
  if (!knownIds.has(skill.sourceId)) fail(`skill references unknown source: ${skill.sourceId}`);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(skill.name)) fail(`unsafe skill name: ${skill.name}`);
  if (!skill.path.endsWith("/SKILL.md") && skill.path !== "SKILL.md") fail(`invalid skill path: ${skill.path}`);
  if (skill.path.startsWith("/") || skill.path.split("/").includes("..")) fail(`unsafe skill path: ${skill.path}`);
}

for (const source of lock.sources) validateSource(source);
for (const skill of lock.skills) validateSkill(skill);

let selectedSkills;
try {
  selectedSkills = selectSkills(lock, { only, profiles, includeUnlicensed });
} catch (error) {
  fail(error.message);
}
const selectedSourceIds = new Set(selectedSkills.map(skill => skill.sourceId));
const selectedSources = lock.sources.filter(source => selectedSourceIds.has(source.id));
if (!selectedSkills.length) fail("selection contains no installable skills");

const releaseId = computeReleaseId(selectedSources, selectedSkills);
const releasesDir = join(dataHome, "releases");
const releaseDir = join(releasesDir, releaseId);
const stagingDir = join(releasesDir, `.staging-${releaseId}-${process.pid}`);
const currentLink = join(dataHome, "current");
const managedPath = join(dataHome, "managed.json");
const checkoutCache = join(dataHome, "checkouts");
const minimumFreeBytes = Number(process.env.AGENT_SKILLS_MIN_FREE_BYTES || 1024 * 1024 * 1024);
const releasesToKeep = Number(process.env.AGENT_SKILLS_RELEASE_KEEP || 2);

if (dryRun) {
  process.stdout.write(`WOULD_INSTALL sources=${selectedSources.length} skills=${selectedSkills.length}\n`);
  process.stdout.write(`store=${releaseDir}\ntarget=${targetDir}\n`);
  process.exit(0);
}

async function exists(path) {
  try { await lstat(path); return true; } catch { return false; }
}

async function cloneLocked(source, repoDir) {
  await exec("git", ["clone", "--quiet", "--depth", "1", "--filter=blob:none", "--branch", source.branch, `${source.upstream}.git`, repoDir], { maxBuffer: 16 * 1024 * 1024 });
  let head = (await exec("git", ["-C", repoDir, "rev-parse", "HEAD"])).stdout.trim();
  if (head !== source.commit) {
    await exec("git", ["-C", repoDir, "fetch", "--quiet", "--depth", "1", "origin", source.commit]);
    await exec("git", ["-C", repoDir, "checkout", "--quiet", "--detach", source.commit]);
    head = (await exec("git", ["-C", repoDir, "rev-parse", "HEAD"])).stdout.trim();
  }
  if (head !== source.commit) fail(`commit mismatch for ${source.id}: expected ${source.commit}, got ${head}`);
}

async function validateStagedSkill(skill) {
  const repoDir = resolve(stagingDir, "sources", skill.sourceId, "repo");
  const file = resolve(repoDir, skill.path);
  if (!file.startsWith(`${repoDir}${sep}`)) fail(`skill escaped source root: ${skill.path}`);
  const fileInfo = await lstat(file);
  if (!fileInfo.isFile()) fail(`SKILL.md is not a regular file: ${skill.sourceId}:${skill.path}`);
  const content = await readFile(file, "utf8");
  if (sha256(content) !== skill.skillSha256) fail(`SKILL.md checksum mismatch: ${skill.sourceId}:${skill.path}`);
  const nameMatch = content.match(/^---\s*\n[\s\S]*?^name\s*:\s*['"]?([^\n'"]+)['"]?\s*$/m);
  const upstreamName = skill.upstreamName ?? skill.name;
  if (!nameMatch || nameMatch[1].trim() !== upstreamName) fail(`upstream name mismatch: ${skill.sourceId}:${skill.path}`);
  return content;
}

async function materializeAdaptedSkill(skill, content) {
  if (!skill.adapted) return;
  const sourceDir = resolve(stagingDir, "sources", skill.sourceId, "repo", skill.directory);
  const adaptedDir = resolve(stagingDir, "adapted", skill.name);
  await mkdir(dirname(adaptedDir), { recursive: true });
  await cp(sourceDir, adaptedDir, { recursive: true, force: false, errorOnExist: true });
  await writeFile(
    join(adaptedDir, "SKILL.md"),
    rewriteSkillName(content, skill.upstreamName, skill.name)
  );
}

await mkdir(releasesDir, { recursive: true });
if (!await exists(releaseDir)) {
  await assertFreeSpace(dataHome, minimumFreeBytes);
  await rm(stagingDir, { recursive: true, force: true });
  await mkdir(stagingDir, { recursive: true });
  try {
    for (const source of selectedSources) {
      process.stderr.write(`[download] ${source.id}@${source.commit.slice(0, 12)}\n`);
      const cached = await ensureCachedCheckout({ source, cacheRoot: checkoutCache, clone: cloneLocked });
      const cachedHead = (await exec("git", ["-C", cached, "rev-parse", "HEAD"])).stdout.trim();
      if (cachedHead !== source.commit) fail(`cached commit mismatch for ${source.id}: expected ${source.commit}, got ${cachedHead}`);
      const repoDir = join(stagingDir, "sources", source.id, "repo");
      await mkdir(dirname(repoDir), { recursive: true });
      await symlink(cached, repoDir);
    }
    for (const skill of selectedSkills) {
      const content = await validateStagedSkill(skill);
      await materializeAdaptedSkill(skill, content);
    }
    await writeFile(join(stagingDir, "receipt.json"), `${JSON.stringify({ releaseId, lockPath, installedAt: new Date().toISOString(), sources: selectedSources.map(source => ({ id: source.id, commit: source.commit })), skills: selectedSkills }, null, 2)}\n`);
    await rename(stagingDir, releaseDir);
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true });
    throw error;
  }
}

await mkdir(dataHome, { recursive: true });
const nextCurrent = join(dataHome, `.current-${process.pid}`);
await rm(nextCurrent, { force: true });
await symlink(releaseDir, nextCurrent);
await rename(nextCurrent, currentLink);
await mkdir(targetDir, { recursive: true });

let previous = { skills: [] };
try { previous = JSON.parse(await readFile(managedPath, "utf8")); } catch {}
const previousByName = new Map((previous.skills ?? []).map(item => [item.name, item]));
const managed = [];
const collisions = [];

for (const skill of selectedSkills) {
  const dest = join(targetDir, skill.name);
  const target = skill.adapted
    ? join(releaseDir, "adapted", skill.name)
    : join(releaseDir, "sources", skill.sourceId, "repo", skill.directory);
  const old = previousByName.get(skill.name);
  if (await exists(dest)) {
    const info = await lstat(dest);
    if (!info.isSymbolicLink()) {
      collisions.push({ name: skill.name, path: dest, reason: "unmanaged destination exists" });
      continue;
    }
    const existingTarget = await readlink(dest);
    if (!old || old.path !== dest || !isWithin(dataHome, resolve(dirname(dest), existingTarget))) {
      collisions.push({ name: skill.name, path: dest, reason: "unmanaged symlink exists" });
      continue;
    }
  }
  const next = `${dest}.next-${process.pid}`;
  await rm(next, { force: true });
  await symlink(target, next);
  await rename(next, dest);
  managed.push({ name: skill.name, sourceId: skill.sourceId, path: dest, target, skillPath: skill.path });
}

if (only.size === 0) {
  const active = new Set(managed.map(item => item.name));
  for (const old of previous.skills ?? []) {
    if (active.has(old.name) || !old.path.startsWith(`${targetDir}${sep}`)) continue;
    try {
      const info = await lstat(old.path);
      if (info.isSymbolicLink()) {
        const link = await readlink(old.path);
        if (isWithin(dataHome, resolve(dirname(old.path), link))) await rm(old.path);
      }
    } catch {}
  }
} else {
  for (const old of previous.skills ?? []) {
    if (!only.has(old.sourceId) && !managed.some(item => item.name === old.name)) managed.push(old);
  }
}

const receipt = { schemaVersion: 1, releaseId, targetDir, updatedAt: new Date().toISOString(), skills: managed.sort((a, b) => a.name.localeCompare(b.name)), collisions };
await writeFile(managedPath, `${JSON.stringify(receipt, null, 2)}\n`);
await writeFile(join(dataHome, "current-lock.json"), `${JSON.stringify(lock, null, 2)}\n`);
const activeReleaseIds = new Set([releaseId]);
for (const skill of managed) {
  const path = relative(releasesDir, skill.target);
  if (path && path !== ".." && !path.startsWith(`..${sep}`)) activeReleaseIds.add(path.split(sep)[0]);
}
const retention = await pruneReleases({ releasesDir, activeReleaseIds, keep: releasesToKeep });
process.stdout.write(`INSTALLED sources=${selectedSources.length} updated=${selectedSkills.length} managed=${managed.length} collisions=${collisions.length} release=${releaseId}\n`);
if (retention.removed.length) process.stdout.write(`PRUNED_RELEASES count=${retention.removed.length}\n`);
for (const collision of collisions) process.stderr.write(`COLLISION ${collision.name}: ${collision.reason} (${collision.path})\n`);
if (collisions.length) process.exitCode = 2;
