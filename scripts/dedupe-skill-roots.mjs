#!/usr/bin/env node
import { lstat, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

async function skillContent(root, name) {
  try { return await readFile(join(root, name, "SKILL.md"), "utf8"); } catch { return null; }
}

export async function dedupeSkillRoot({ sharedRoot, runtimeRoot, backupRoot, apply = false }) {
  const duplicate = [];
  const preserved = [];
  for (const name of (await readdir(runtimeRoot)).sort()) {
    const [runtime, shared] = await Promise.all([
      skillContent(runtimeRoot, name),
      skillContent(sharedRoot, name),
    ]);
    if (runtime === null || shared === null || runtime !== shared) {
      preserved.push(name);
      continue;
    }
    duplicate.push(name);
    if (!apply) continue;
    const source = join(runtimeRoot, name);
    const destination = join(backupRoot, name);
    await mkdir(backupRoot, { recursive: true });
    try { await lstat(destination); throw new Error(`backup collision: ${destination}`); } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await rename(source, destination);
  }
  return { sharedRoot, runtimeRoot, backupRoot, apply, duplicate, preserved };
}

async function main() {
  const args = process.argv.slice(2);
  const value = flag => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : null;
  };
  const home = process.env.HOME || homedir();
  const timestamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "Z");
  const options = {
    sharedRoot: resolve(value("--shared") || join(home, ".agents", "skills")),
    runtimeRoot: resolve(value("--runtime") || join(home, ".codex", "skills")),
    backupRoot: resolve(value("--backup") || join(home, ".local", "state", "agent-skills-installer", "backups", `codex-skills-${timestamp}`)),
    apply: args.includes("--apply"),
  };
  const result = await dedupeSkillRoot(options);
  const reportPath = value("--report");
  if (reportPath) {
    await mkdir(dirname(resolve(reportPath)), { recursive: true });
    await writeFile(resolve(reportPath), `${JSON.stringify({ ...result, checkedAt: new Date().toISOString() }, null, 2)}\n`);
  }
  process.stdout.write(`SKILL_ROOT_DEDUPE duplicates=${result.duplicate.length} preserved=${result.preserved.length} applied=${result.apply} backup=${result.backupRoot}\n`);
}

if (process.argv[1] && basename(process.argv[1]) === basename(fileURLToPath(import.meta.url))) {
  await main().catch(error => {
    process.stderr.write(`error: ${error.message}\n`);
    process.exitCode = 1;
  });
}
