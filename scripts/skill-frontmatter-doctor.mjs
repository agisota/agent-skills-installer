#!/usr/bin/env node
import { cp, lstat, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

async function skillFiles(root) {
  const found = [];
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile() && entry.name === "SKILL.md") found.push(path);
    }
  }
  await visit(root);
  return found.sort();
}

function descriptionFrom(content, name) {
  const line = content.split(/\r?\n/)
    .map(value => value.trim())
    .find(value => value && !value.startsWith("#") && !value.startsWith("<!--"));
  return (line || `Use this skill for ${name.replaceAll("-", " ")}.`).slice(0, 500);
}

export async function repairSkillFrontmatter({ root, apply = false, backupDir = null }) {
  const absoluteRoot = resolve(root);
  const changed = [];
  for (const path of await skillFiles(absoluteRoot)) {
    const content = await readFile(path, "utf8");
    if (/^---\s*\r?\n/.test(content)) continue;
    const name = basename(dirname(path));
    const next = `---\nname: ${name}\ndescription: ${JSON.stringify(descriptionFrom(content, name))}\n---\n\n${content}`;
    changed.push({ name, path, relativePath: relative(absoluteRoot, path) });
    if (!apply) continue;
    if (backupDir) {
      const backup = join(resolve(backupDir), relative(absoluteRoot, path));
      await mkdir(dirname(backup), { recursive: true });
      await cp(path, backup, { errorOnExist: true });
    }
    const temporary = `${path}.next-${process.pid}`;
    await writeFile(temporary, next);
    await rename(temporary, path);
  }
  return { root: absoluteRoot, apply, changed };
}

function parseArgs(args) {
  let root = null;
  let backupDir = null;
  let report = null;
  let apply = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--apply") apply = true;
    else if (["--root", "--backup-dir", "--report"].includes(arg)) {
      const value = args[++index];
      if (!value || value.startsWith("--")) throw new Error(`${arg} requires a path`);
      if (arg === "--root") root = value;
      else if (arg === "--backup-dir") backupDir = value;
      else report = value;
    } else throw new Error(`unknown option: ${arg}`);
  }
  if (!root) throw new Error("--root is required");
  return { root, backupDir, report, apply };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!(await lstat(resolve(options.root))).isDirectory()) throw new Error(`not a directory: ${options.root}`);
  const result = await repairSkillFrontmatter(options);
  if (options.report && result.changed.length) {
    await mkdir(dirname(resolve(options.report)), { recursive: true });
    await writeFile(resolve(options.report), `${JSON.stringify({ ...result, checkedAt: new Date().toISOString() }, null, 2)}\n`);
  }
  process.stdout.write(`SKILL_FRONTMATTER_DOCTOR changes=${result.changed.length} applied=${result.apply}\n`);
}

if (process.argv[1] && basename(process.argv[1]) === basename(fileURLToPath(import.meta.url))) {
  await main().catch(error => {
    process.stderr.write(`error: ${error.message}\n`);
    process.exitCode = 1;
  });
}
