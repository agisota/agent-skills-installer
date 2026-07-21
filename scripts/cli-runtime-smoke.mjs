#!/usr/bin/env node
import { execFile } from "node:child_process";
import { lstat, mkdir, readdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const runFile = promisify(execFile);
const home = process.env.HOME || homedir();
const runtimes = [
  { id: "codex", command: "codex", args: ["--version"], root: join(home, ".codex", "skills") },
  { id: "claude", command: "claude", args: ["--version"], root: join(home, ".claude", "skills") },
  { id: "oh-my-pi", command: "pi", args: ["--version"], root: join(home, ".agents", "skills") },
  { id: "opencode", command: "opencode", args: ["--version"], root: join(home, ".config", "opencode", "skills") },
  { id: "hermes", command: "hermes", args: ["--version"], root: join(home, ".hermes", "skills") },
];

async function inspect(runtime) {
  let entries = [];
  try { entries = await readdir(runtime.root); } catch {}
  let validSkills = 0;
  for (const name of entries) {
    try {
      if ((await lstat(join(runtime.root, name, "SKILL.md"))).isFile()) validSkills += 1;
    } catch {}
  }
  try {
    const result = await runFile(runtime.command, runtime.args, { timeout: 10_000, maxBuffer: 1024 * 1024 });
    const version = `${result.stdout}\n${result.stderr}`.trim().split(/\r?\n/)[0];
    return { ...runtime, status: validSkills > 0 ? "passed" : "failed", version, validSkills };
  } catch (error) {
    return { ...runtime, status: "failed", error: error.message, validSkills };
  }
}

async function atomicWrite(path, content) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.next-${process.pid}`;
  await writeFile(temporary, content);
  await rename(temporary, path);
}

const args = process.argv.slice(2);
const outputIndex = args.indexOf("--output-dir");
if (outputIndex >= 0 && (!args[outputIndex + 1] || args[outputIndex + 1].startsWith("--"))) {
  throw new Error("--output-dir requires a path");
}
const outputDir = resolve(outputIndex >= 0 ? args[outputIndex + 1] : join(process.cwd(), "artifacts", "cli-runtime-smoke"));
const results = await Promise.all(runtimes.map(inspect));
const evidence = {
  schemaVersion: 1,
  status: results.every(item => item.status === "passed") ? "passed" : "failed",
  checkedAt: new Date().toISOString(),
  results,
};
await atomicWrite(join(outputDir, "cli-runtime-smoke.json"), `${JSON.stringify(evidence, null, 2)}\n`);
const rows = results.map(item => `| ${item.id} | ${item.status.toUpperCase()} | ${item.validSkills} | ${item.version || item.error} |`).join("\n");
await atomicWrite(join(outputDir, "cli-runtime-smoke.md"), `# CLI runtime smoke\n\n| Runtime | Status | Valid skills | Version |\n|---|---:|---:|---|\n${rows}\n`);
process.stdout.write(`CLI_RUNTIME_SMOKE status=${evidence.status} passed=${results.filter(item => item.status === "passed").length}/${results.length} evidence=${join(outputDir, "cli-runtime-smoke.json")}\n`);
if (evidence.status !== "passed") process.exitCode = 1;
