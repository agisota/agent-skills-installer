#!/usr/bin/env node
import { execFile } from "node:child_process";
import { lstat, readFile, readlink, writeFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const userHome = process.env.HOME || homedir();
const dataHome = process.env.AGENT_SKILLS_INSTALLER_HOME
  ? resolve(process.env.AGENT_SKILLS_INSTALLER_HOME)
  : join(process.env.XDG_DATA_HOME || join(userHome, ".local", "share"), "agent-skills-installer");
const receipt = JSON.parse(await readFile(join(dataHome, "managed.json"), "utf8"));
const failures = [];

function isWithin(base, candidate) {
  const path = relative(base, candidate);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`));
}

for (const skill of receipt.skills) {
  try {
    const info = await lstat(skill.path);
    if (!info.isSymbolicLink()) failures.push(`${skill.name}: destination is not a symlink`);
    const target = resolve(dirname(skill.path), await readlink(skill.path));
    if (!isWithin(dataHome, target)) failures.push(`${skill.name}: target is outside managed store`);
    const content = await readFile(join(skill.path, "SKILL.md"), "utf8");
    if (!content.startsWith("---")) failures.push(`${skill.name}: invalid SKILL.md`);
  } catch (error) {
    failures.push(`${skill.name}: ${error.message}`);
  }
}

let discovery = "skipped: npm OMP SDK source not found";
const requireDiscovery = Boolean(process.env.OMP_SMOKE_SDK);
try {
  let sdkPath = process.env.OMP_SMOKE_SDK;
  if (!sdkPath) {
    const { stdout: ompPath } = await exec("sh", ["-c", "command -v omp"]);
    const { stdout: realCli } = await exec("realpath", [ompPath.trim()]);
    const packageRoot = dirname(dirname(realCli.trim()));
    const candidates = [
      join(packageRoot, "src", "sdk.ts"),
      join(packageRoot, "packages", "coding-agent", "src", "sdk.ts")
    ];
    for (const candidate of candidates) {
      try { await readFile(candidate, "utf8"); sdkPath = candidate; break; } catch {}
    }
  }
  if (!sdkPath) throw Object.assign(new Error("OMP SDK source not found"), { code: "ENOENT" });
  await readFile(sdkPath, "utf8");
  const expectedPath = join(tmpdir(), `omp-skills-expected-${process.pid}.json`);
  await writeFile(expectedPath, JSON.stringify(receipt.skills.map(skill => skill.name)));
  const script = `
    const { discoverSkills } = await import(process.env.OMP_SMOKE_SDK);
    const expected = JSON.parse(await Bun.file(process.env.OMP_EXPECTED).text());
    const result = await discoverSkills(process.cwd());
    const byName = new Map(result.skills.map(skill => [skill.name, skill]));
    const bad = [];
    for (const name of expected) {
      const skill = byName.get(name);
      if (!skill) bad.push(name + ':missing');
      else if (!(skill.filePath ?? skill.path).startsWith(process.env.OMP_SKILLS_ROOT + '/')) bad.push(name + ':shadowed:' + (skill.filePath ?? skill.path));
    }
    if (bad.length) { console.error(bad.join('\\n')); process.exit(2); }
    console.log('OMP_DISCOVERY_OK ' + expected.length);
  `;
  const result = await exec("bun", ["-e", script], { env: { ...process.env, OMP_SMOKE_SDK: sdkPath, OMP_EXPECTED: expectedPath, OMP_SKILLS_ROOT: receipt.targetDir }, maxBuffer: 32 * 1024 * 1024 });
  discovery = result.stdout.trim();
  await rm(expectedPath, { force: true });
} catch (error) {
  if (requireDiscovery || (error.code && error.code !== "ENOENT")) {
    failures.push(`OMP discovery: ${(error.stderr || error.message).trim()}`);
  }
}

if (failures.length) {
  process.stderr.write(`${failures.join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(`LINKS_OK ${receipt.skills.length}\n${discovery}\n`);
