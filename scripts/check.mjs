#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(new URL("..", import.meta.url).pathname);
const manifest = JSON.parse(await readFile(resolve(root, "skills.manifest.json"), "utf8"));
const lock = JSON.parse(await readFile(resolve(root, "skills.lock.json"), "utf8"));
const inventory = JSON.parse(await readFile(resolve(root, "skills-inventory.json"), "utf8"));
const runtimeCode = await readFile(resolve(root, "scripts/install-runtimes.mjs"), "utf8");
const ids = manifest.sources.map(source => source.id);
const names = lock.skills.map(skill => skill.name);
const problems = [];
const runtimeIds = manifest.runtimes.map(runtime => runtime.id);
const runtimeBlock = runtimeCode.match(/const runtimes = \[([\s\S]*?)\n\];/)?.[1] ?? "";
const implementedRuntimeIds = [...runtimeBlock.matchAll(/\bid:\s*"([^"]+)"/g)].map(match => match[1]);

const profiles = new Set(["core", "runtime", "productivity", "optional", "unlicensed"]);
if (manifest.schemaVersion !== 2) problems.push("manifest schemaVersion must be 2");
if (new Set(ids).size !== ids.length) problems.push("manifest source ids must be unique");
if (new Set(names).size !== names.length) problems.push("lock runtime names must be unique");
if (new Set(runtimeIds).size !== runtimeIds.length) problems.push("runtime ids must be unique");
const alphabetically = (left, right) => left.localeCompare(right);
if (JSON.stringify(runtimeIds.toSorted(alphabetically)) !== JSON.stringify(implementedRuntimeIds.toSorted(alphabetically))) problems.push("manifest runtimes differ from implemented adapters");
if (lock.sources.length !== manifest.sources.length) problems.push("lock source count differs from manifest");
const manifestSha256 = createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
if (lock.manifestSha256 !== manifestSha256) problems.push("lock was generated from a different manifest");
if (lock.skills.length !== inventory.skills.filter(skill => skill.install).length) problems.push("lock and inventory skill counts differ");
for (const source of manifest.sources) {
  if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source.upstream)) problems.push(`invalid upstream: ${source.id}`);
  if (!Array.isArray(source.contentRoots)) problems.push(`contentRoots missing: ${source.id}`);
  if (!profiles.has(source.profile)) problems.push(`invalid profile: ${source.id}`);
  if (source.profile === "unlicensed" && source.licensePolicy !== "upstream-only") problems.push(`unlicensed source must be upstream-only: ${source.id}`);
  if (source.includePaths && !Array.isArray(source.includePaths)) problems.push(`includePaths must be an array: ${source.id}`);
}
for (const runtime of manifest.runtimes) {
  if (!runtime.sourceId) continue;
  const source = manifest.sources.find(item => item.id === runtime.sourceId);
  if (!source || source.runtimeAdapter !== runtime.id) problems.push(`runtime source contract mismatch: ${runtime.id}`);
}
for (const source of lock.sources) {
  if (!/^[0-9a-f]{40}$/.test(source.commit)) problems.push(`invalid commit: ${source.id}`);
}
for (const skill of lock.skills) {
  if (!profiles.has(skill.profile)) problems.push(`invalid skill profile: ${skill.sourceId}:${skill.name}`);
  if (!skill.upstreamName) problems.push(`missing upstreamName: ${skill.sourceId}:${skill.name}`);
  if (skill.adapted && skill.upstreamName === skill.name) problems.push(`adapted skill kept the same name: ${skill.sourceId}:${skill.name}`);
}
const omc = manifest.sources.find(source => source.id === "oh-my-claudecode");
if (omc?.runtimePackage !== "oh-my-claude-sisyphus@latest") problems.push("OMC runtime package is unsafe or incorrect");
const graphify = manifest.sources.find(source => source.id === "graphify");
if (graphify?.upstream !== "https://github.com/Graphify-Labs/graphify" || graphify.branch !== "v8") problems.push("Graphify canonical source is stale");
if (!graphify?.runtimeCommand?.includes("--platform agents")) problems.push("Graphify must target the shared Agent Skills platform");
if (problems.length) {
  process.stderr.write(`${problems.join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(`CHECK_OK sources=${lock.sources.length} raw=${lock.stats.rawSkillFiles} installable=${lock.skills.length}\n`);
