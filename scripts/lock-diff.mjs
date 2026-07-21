#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const args = process.argv.slice(2);
function option(name) {
  const index = args.indexOf(name);
  if (index < 0 || !args[index + 1]) throw new Error(`${name} is required`);
  return resolve(args[index + 1]);
}

const beforePath = option("--before");
const afterPath = option("--after");
const reportDir = option("--report-dir");
const before = JSON.parse(await readFile(beforePath, "utf8"));
const after = JSON.parse(await readFile(afterPath, "utf8"));

function mapBy(items, key) {
  return new Map((items || []).map(item => [item[key], item]));
}

function changedFields(left, right, fields) {
  return fields.some(field => JSON.stringify(left?.[field] ?? null) !== JSON.stringify(right?.[field] ?? null));
}

function compare(itemsBefore, itemsAfter, key, fields) {
  const left = mapBy(itemsBefore, key);
  const right = mapBy(itemsAfter, key);
  const added = [];
  const removed = [];
  const updated = [];
  for (const [name, item] of right) {
    if (!left.has(name)) added.push(name);
    else if (changedFields(left.get(name), item, fields)) {
      updated.push({
        name,
        before: Object.fromEntries(fields.map(field => [field, left.get(name)?.[field] ?? null])),
        after: Object.fromEntries(fields.map(field => [field, item?.[field] ?? null])),
      });
    }
  }
  for (const name of left.keys()) if (!right.has(name)) removed.push(name);
  return { added: added.sort(), removed: removed.sort(), updated: updated.sort((a, b) => a.name.localeCompare(b.name)) };
}

const sources = compare(before.sources, after.sources, "id", ["commit", "license", "licensePolicy"]);
const skills = compare(before.skills, after.skills, "name", ["sourceId", "path", "skillSha256", "profile", "licensePolicy"]);
const sourceChanges = sources.added.length + sources.removed.length + sources.updated.length;
const skillChanges = skills.added.length + skills.removed.length + skills.updated.length;
const beforeSkills = mapBy(before.skills, "name");
const afterSkills = mapBy(after.skills, "name");
const impactedSourceIds = new Set();
for (const name of [...skills.added, ...skills.removed, ...skills.updated.map(item => item.name)]) {
  const oldSource = beforeSkills.get(name)?.sourceId;
  const newSource = afterSkills.get(name)?.sourceId;
  if (oldSource) impactedSourceIds.add(oldSource);
  if (newSource) impactedSourceIds.add(newSource);
}
const sortedImpactedSourceIds = [...impactedSourceIds].sort();
const afterSourceIds = new Set((after.sources || []).map(source => source.id));
const requiresFullReconcile = skills.removed.length > 0 || sortedImpactedSourceIds.some(id => !afterSourceIds.has(id));

if (sourceChanges === 0 && skillChanges === 0) {
  console.log("LOCK_UNCHANGED");
  process.exit(0);
}

const report = {
  schemaVersion: 1,
  changed: true,
  comparedAt: new Date().toISOString(),
  before: beforePath,
  after: afterPath,
  sources,
  skills,
  impactedSourceIds: sortedImpactedSourceIds,
  requiresFullReconcile,
  counts: { sources: sourceChanges, skills: skillChanges },
};
const lines = [
  "# Agent skills update",
  "",
  `Sources changed: ${sourceChanges}`,
  `Skills changed: ${skillChanges}`,
  "",
];
for (const [label, group] of [["Sources", sources], ["Skills", skills]]) {
  lines.push(`## ${label}`, "");
  for (const name of group.added) lines.push(`- added: ${name}`);
  for (const name of group.removed) lines.push(`- removed: ${name}`);
  for (const item of group.updated) lines.push(`- updated: ${item.name}`);
  if (!group.added.length && !group.removed.length && !group.updated.length) lines.push("- no changes");
  lines.push("");
}

await mkdir(reportDir, { recursive: true });
await writeFile(resolve(reportDir, "skill-update.json"), `${JSON.stringify(report, null, 2)}\n`);
await writeFile(resolve(reportDir, "skill-update.md"), `${lines.join("\n")}\n`);
console.log(`LOCK_CHANGED sources=${sourceChanges} skills=${skillChanges}`);
