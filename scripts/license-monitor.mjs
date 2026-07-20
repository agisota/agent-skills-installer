#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(new URL(import.meta.url).pathname), "..");

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} requires a value`);
  return resolve(value);
}

function risksFor(source) {
  const risks = [];
  if (source.licensePolicy === "upstream-only" || source.profile === "unlicensed") risks.push("UNLICENSED");
  if (!source.license?.spdx || source.license.spdx === "UNKNOWN") risks.push("UNKNOWN");
  return risks;
}

function difference(left, right) {
  const values = new Set(right);
  return left.filter(item => !values.has(item));
}

function normalizeUpstream(value) {
  const url = new URL(value);
  url.hash = "";
  url.search = "";
  url.hostname = url.hostname.toLowerCase();
  url.pathname = url.pathname.replace(/\.git\/?$/i, "").replace(/\/+$/, "");
  return url.toString().replace(/\/$/, "");
}

function groupedSources(sources, baseline = false) {
  const riskOrder = ["UNLICENSED", "UNKNOWN"];
  const groups = new Map();
  for (const source of sources) {
    const upstream = normalizeUpstream(source.upstream);
    const group = groups.get(upstream) ?? {
      upstream,
      sourceIds: new Set(),
      risks: new Set(),
      licensePolicies: new Set(),
      spdx: new Set()
    };
    group.sourceIds.add(source.id);
    for (const risk of baseline ? source.risks ?? [] : risksFor(source)) group.risks.add(risk);
    if (!baseline && source.licensePolicy) group.licensePolicies.add(source.licensePolicy);
    if (!baseline) group.spdx.add(source.license?.spdx ?? "UNKNOWN");
    groups.set(upstream, group);
  }
  return new Map([...groups].map(([upstream, group]) => [upstream, {
    upstream,
    sourceIds: [...group.sourceIds].sort(),
    risks: [...group.risks].sort((left, right) => riskOrder.indexOf(left) - riskOrder.indexOf(right)),
    licensePolicies: [...group.licensePolicies].sort(),
    spdx: [...group.spdx].sort()
  }]));
}

const lockPath = argument("--lock", resolve(root, "skills.lock.json"));
const baselinePath = argument("--baseline", resolve(root, "license-baseline.json"));
const reportDir = argument("--report-dir", resolve(root, "artifacts/license-monitor"));
const [lock, baseline] = await Promise.all([
  readFile(lockPath, "utf8").then(JSON.parse),
  readFile(baselinePath, "utf8").then(JSON.parse)
]);

if (!Array.isArray(lock.sources)) throw new Error("lock.sources must be an array");
if (baseline.schemaVersion !== 1 || !Array.isArray(baseline.sources)) throw new Error("unsupported license baseline");

const currentGroups = groupedSources(lock.sources);
const baselineGroups = groupedSources(baseline.sources, true);
const newRisks = [];
const known = [];
const resolved = [];
let safe = 0;

for (const [upstream, item] of currentGroups) {
  const previousRisks = baselineGroups.get(upstream)?.risks ?? [];
  const addedRisks = difference(item.risks, previousRisks);
  const removedRisks = difference(previousRisks, item.risks);
  if (item.risks.length && addedRisks.length) newRisks.push({ ...item, addedRisks });
  else if (item.risks.length) known.push(item);
  if (removedRisks.length) resolved.push({ ...item, removedRisks });
  if (!item.risks.length && !removedRisks.length) safe++;
}

for (const [upstream, previous] of baselineGroups) {
  if (!previous.risks.length || currentGroups.has(upstream)) continue;
  resolved.push({
    upstream,
    sourceIds: previous.sourceIds,
    licensePolicies: [],
    spdx: [],
    risks: [],
    removedRisks: previous.risks,
    reason: "source removed"
  });
}

const bySource = (left, right) => left.sourceIds[0].localeCompare(right.sourceIds[0]);
newRisks.sort(bySource);
known.sort(bySource);
resolved.sort(bySource);
const summary = { new: newRisks.length, known: known.length, resolved: resolved.length, safe };
const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  status: newRisks.length ? "alert" : "ok",
  lockPath,
  baselinePath,
  summary,
  newRisks,
  resolved
};
const markdown = [
  "# License monitor",
  "",
  `Status: **${report.status.toUpperCase()}**`,
  "",
  `New risks: **${summary.new}** · Known risks: **${summary.known}** · Resolved: **${summary.resolved}** · Safe: **${summary.safe}**`,
  ""
];
if (newRisks.length) {
  markdown.push("## New risks", "");
  for (const source of newRisks) {
    const ids = source.sourceIds.map(id => `\`${id}\``).join(", ");
    markdown.push(`- ${ids} — ${source.risks.join(", ")} ([upstream](${source.upstream}))`);
  }
  markdown.push("");
}
if (resolved.length) {
  markdown.push("## Resolved", "");
  for (const source of resolved) {
    const ids = source.sourceIds.map(id => `\`${id}\``).join(", ");
    markdown.push(`- ${ids} — removed ${source.removedRisks.join(", ")}${source.reason ? ` (${source.reason})` : ""}`);
  }
  markdown.push("");
}
if (!newRisks.length && !resolved.length) markdown.push("No license-risk changes detected.", "");

await mkdir(reportDir, { recursive: true });
await Promise.all([
  writeFile(resolve(reportDir, "license-monitor.json"), `${JSON.stringify(report, null, 2)}\n`),
  writeFile(resolve(reportDir, "license-monitor.md"), `${markdown.join("\n")}\n`)
]);

const prefix = newRisks.length ? "LICENSE_MONITOR_ALERT" : "LICENSE_MONITOR_OK";
process.stdout.write(`${prefix} new=${summary.new} known=${summary.known} resolved=${summary.resolved} safe=${summary.safe} report=${reportDir}\n`);
if (newRisks.length) process.exitCode = 2;
