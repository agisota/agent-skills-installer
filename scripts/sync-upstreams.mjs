#!/usr/bin/env node
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { lstat, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { applyCatalogPolicy, descriptionFromBody, sourceAllowsPath } from "./catalog-policy.mjs";

const exec = promisify(execFile);
const root = resolve(dirname(new URL(import.meta.url).pathname), "..");
const outputIndex = process.argv.indexOf("--output-dir");
const outputDir = outputIndex >= 0 ? resolve(process.argv[outputIndex + 1]) : root;
const manifestIndex = process.argv.indexOf("--manifest");
const manifestPath = manifestIndex >= 0 ? resolve(process.argv[manifestIndex + 1]) : join(root, "skills.manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const tempRoot = await mkdtemp(join(tmpdir(), "agent-skills-sync-"));

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function normalizePath(path) {
  return path.split(sep).join("/");
}

function cleanScalar(value = "") {
  return value.trim().replace(/^['"]|['"]$/g, "");
}

function parseFrontmatter(content, fallbackName) {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/);
  if (!match) return { name: fallbackName, description: "", valid: false, issue: "missing frontmatter" };
  const lines = match[1].split(/\r?\n/);
  const nameLine = lines.find(line => /^name\s*:/.test(line));
  const descriptionIndex = lines.findIndex(line => /^description\s*:/.test(line));
  const descriptionLine = descriptionIndex >= 0 ? lines[descriptionIndex] : undefined;
  const upstreamName = cleanScalar(nameLine?.replace(/^name\s*:\s*/, "")) || fallbackName;
  let description = cleanScalar(descriptionLine?.replace(/^description\s*:\s*/, ""));
  if (!description || [">", "|", ">-", "|-"].includes(description)) {
    const body = [];
    for (const line of lines.slice(descriptionIndex + 1)) {
      if (line.trim() && !/^\s/.test(line)) break;
      if (line.trim()) body.push(line.trim());
    }
    description = body.join(" ");
  }
  if (!description) description = descriptionFromBody(content.slice(match[0].length));
  const name = /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(upstreamName) ? upstreamName : fallbackName;
  const valid = /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) && description.length > 0;
  const issue = !valid ? "invalid name or empty description" : upstreamName !== name ? "normalized runtime name" : null;
  return { name, upstreamName, description, valid, issue };
}

async function walk(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full, base));
    else out.push(normalizePath(relative(base, full)));
  }
  return out;
}

async function detectLicense(repoDir) {
  const candidates = (await readdir(repoDir)).filter(name => /^(license|copying)(\.|$)/i.test(name)).sort();
  if (!candidates.length) return { path: null, sha256: null, spdx: "UNKNOWN" };
  const path = candidates[0];
  const content = await readFile(join(repoDir, path), "utf8");
  const lower = content.toLowerCase();
  const spdx = lower.includes("mit license") ? "MIT"
    : lower.includes("apache license") ? "Apache-2.0"
      : lower.includes("gnu general public license") ? "GPL"
        : "UNKNOWN";
  return { path, sha256: sha256(content), spdx };
}

async function inspectSource(source, index) {
  const repoDir = join(tempRoot, `${String(index).padStart(2, "0")}-${source.id}`);
  let cloneError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    await rm(repoDir, { recursive: true, force: true });
    const cloneArgs = ["clone", "--quiet", "--depth", "1"];
    if (attempt === 1) cloneArgs.push("--filter=blob:none");
    cloneArgs.push("--branch", source.branch, `${source.upstream}.git`, repoDir);
    try {
      await exec("git", cloneArgs, { maxBuffer: 16 * 1024 * 1024 });
      cloneError = null;
      break;
    } catch (error) {
      cloneError = error;
      process.stderr.write(`[retry ${attempt}/3] ${source.id}: ${error.message.split("\n")[0]}\n`);
    }
  }
  if (cloneError) throw cloneError;
  const { stdout } = await exec("git", ["-C", repoDir, "rev-parse", "HEAD"]);
  const commit = stdout.trim();
  const files = await walk(repoDir);
  const rawSkillPaths = files.filter(path => basename(path) === "SKILL.md").sort();
  const license = await detectLicense(repoDir);
  let effectiveSource = source;
  if (source.skillManifest) {
    const manifestContent = JSON.parse(await readFile(join(repoDir, source.skillManifest), "utf8"));
    if (!Array.isArray(manifestContent.skills)) throw new Error(`${source.id}: skillManifest.skills must be an array`);
    const manifestDir = normalizePath(dirname(source.skillManifest));
    effectiveSource = {
      ...source,
      includePaths: manifestContent.skills.map(item => normalizePath(join(manifestDir, item.path)))
    };
  }
  const skills = [];
  for (const path of rawSkillPaths) {
    const selected = sourceAllowsPath(path, effectiveSource);
    if (!selected) {
      skills.push({
        sourceId: source.id,
        path,
        directory: normalizePath(dirname(path)),
        name: basename(dirname(path)),
        description: "",
        skillSha256: null,
        candidate: false,
        valid: false,
        issue: "outside selected paths"
      });
      continue;
    }
    const fileInfo = await lstat(join(repoDir, path));
    if (!fileInfo.isFile()) {
      skills.push({
        sourceId: source.id,
        path,
        directory: normalizePath(dirname(path)),
        name: basename(dirname(path)),
        description: "",
        skillSha256: null,
        candidate: true,
        valid: false,
        issue: "SKILL.md is not a regular file"
      });
      continue;
    }
    let content;
    try {
      content = await readFile(join(repoDir, path), "utf8");
    } catch (error) {
      skills.push({
        sourceId: source.id,
        path,
        directory: normalizePath(dirname(path)),
        name: basename(dirname(path)),
        description: "",
        skillSha256: null,
        candidate: true,
        valid: false,
        issue: `unreadable skill: ${error.code ?? error.message}`
      });
      continue;
    }
    const parsed = parseFrontmatter(content, basename(dirname(path)));
    skills.push({
      sourceId: source.id,
      path,
      directory: normalizePath(dirname(path)),
      name: parsed.name,
      upstreamName: parsed.upstreamName,
      description: parsed.description,
      skillSha256: sha256(content),
      candidate: selected,
      valid: parsed.valid,
      issue: selected ? parsed.issue : "outside selected paths"
    });
  }
  return { ...source, commit, rawSkillCount: rawSkillPaths.length, license, skills };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      process.stderr.write(`[sync ${index + 1}/${items.length}] ${items[index].id}\n`);
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

try {
  const inspected = await mapLimit(manifest.sources, 4, inspectSource);
  const inventory = applyCatalogPolicy(inspected);
  const lock = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    manifestSha256: sha256(JSON.stringify(manifest)),
    sources: inspected.map(({ skills, ...source }) => ({
      ...source,
      canonicalSkillCount: inventory.filter(skill => skill.sourceId === source.id && skill.install).length
    })),
    skills: inventory.filter(skill => skill.install).map(({ candidate, valid, install, issue, ...skill }) => skill),
    stats: {
      sources: inspected.length,
      rawSkillFiles: inventory.length,
      installableSkills: inventory.filter(skill => skill.install).length,
      excludedOrInvalid: inventory.filter(skill => !skill.install).length
    }
  };
  try {
    const previous = JSON.parse(await readFile(join(outputDir, "skills.lock.json"), "utf8"));
    const withoutTimestamp = value => JSON.stringify({ ...value, generatedAt: undefined });
    if (withoutTimestamp(previous) === withoutTimestamp(lock)) lock.generatedAt = previous.generatedAt;
  } catch {}
  const inventoryJson = { generatedAt: lock.generatedAt, stats: lock.stats, skills: inventory };
  const snapshotDate = new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric"
  }).format(new Date(lock.generatedAt)).replace(/\s*г\.$/, " года");
  const lines = [
    "# Upstream skill inventory",
    "",
    `Generated: ${lock.generatedAt}`,
    "",
    `Sources: **${lock.stats.sources}** · raw SKILL.md: **${lock.stats.rawSkillFiles}** · installable unique skills: **${lock.stats.installableSkills}**`,
    "",
    "## Sources",
    "",
    "| Source | Branch | Commit | Raw | Installable | License |",
    "|---|---|---:|---:|---:|---|",
    ...lock.sources.map(source => `| [${source.id}](${source.upstream}) | \`${source.branch}\` | \`${source.commit.slice(0, 12)}\` | ${source.rawSkillCount} | ${source.canonicalSkillCount} | ${source.license.spdx} |`),
    "",
    "## Skills",
    ""
  ];
  for (const source of lock.sources) {
    lines.push(`### ${source.id}`, "");
    for (const skill of inventory.filter(item => item.sourceId === source.id)) {
      lines.push(`- ${skill.install ? "✓" : "–"} \`${skill.name}\` — \`${skill.path}\`${skill.issue ? ` (${skill.issue})` : ""}`);
    }
    lines.push("");
  }
  const currentLines = [
    "# Полный список скиллов в installer",
    "",
    `Snapshot: **${snapshotDate}**`,
    "",
    `Всего: **${lock.skills.length}**`,
    ""
  ];
  for (const source of lock.sources) {
    const selected = lock.skills.filter(skill => skill.sourceId === source.id);
    if (!selected.length) continue;
    currentLines.push(`## ${source.id} — ${selected.length}`, "");
    for (const skill of selected) currentLines.push(`- \`${skill.name}\` — ${snapshotDate}`);
    currentLines.push("");
  }
  const catalogLines = [
    "# Каталог источников",
    "",
    `Актуальный snapshot: **${lock.stats.sources} источника · ${lock.stats.rawSkillFiles} найденных \`SKILL.md\` · ${lock.stats.installableSkills} устанавливаемых скиллов**.`,
    "",
    "| ID | Профиль | Upstream | Скиллов | Лицензия |",
    "|---|---|---|---:|---|",
    ...lock.sources.map(source => `| \`${source.id}\` | \`${source.profile}\` | [${source.upstream.replace("https://github.com/", "")}](${source.upstream}) | ${source.canonicalSkillCount} | ${source.license.spdx} |`),
    "",
    "Полный построчный перечень и причины исключений находятся в [`skills-inventory.md`](./skills-inventory.md)."
  ];
  while (lines.at(-1) === "") lines.pop();
  while (currentLines.at(-1) === "") currentLines.pop();
  await writeFile(join(outputDir, "skills.lock.json"), `${JSON.stringify(lock, null, 2)}\n`);
  await writeFile(join(outputDir, "skills-inventory.json"), `${JSON.stringify(inventoryJson, null, 2)}\n`);
  await writeFile(join(outputDir, "skills-inventory.md"), `${lines.join("\n")}\n`);
  await writeFile(join(outputDir, "skills-current.md"), `${currentLines.join("\n")}\n`);
  await writeFile(join(outputDir, "skills-catalog.md"), `${catalogLines.join("\n")}\n`);
  process.stdout.write(`${JSON.stringify(lock.stats)}\n`);
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}
