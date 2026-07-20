#!/usr/bin/env node
import { execFile } from "node:child_process";
import {
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const runFile = promisify(execFile);
process.stdout.on("error", error => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});
const args = process.argv.slice(2);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultLockPath = join(repoRoot, "skills.lock.json");
const userHome = process.env.HOME || homedir();
const dataHome = resolve(process.env.AGENT_SKILLS_INSTALLER_HOME || join(process.env.XDG_DATA_HOME || join(userHome, ".local", "share"), "agent-skills-installer"), "runtimes");
const skillsDir = resolve(process.env.OMP_SKILLS_DIR || join(userHome, ".agents", "skills"));
const publicBinDir = resolve(process.env.AGENT_SKILLS_BIN_DIR || join(userHome, ".local", "bin"));
const receiptsDir = join(dataHome, "receipts");
const releasesDir = join(dataHome, "releases");
const toolsDir = join(dataHome, "tools");

const runtimes = [
  {
    id: "graphify",
    sourceId: "graphify",
    source: "https://github.com/Graphify-Labs/graphify",
    fallbackRef: "abff1b1ca4052fcf9d955c5f6a034088723f4536",
    license: "MIT",
    plan: "install exact Git package with uv; generate the generic Agent Skills adapter",
    install: installGraphify,
  },
  {
    id: "gstack",
    sourceId: "gstack",
    source: "https://github.com/garrytan/gstack",
    branch: "main",
    fallbackRef: "a3259400a366593e0c909dd9ac3e59752efd2488",
    license: "MIT",
    plan: "build the exact checkout, verify Chromium, and atomically activate OMP-native skills",
    install: installGstack,
  },
  {
    id: "gbrain",
    sourceId: "gbrain",
    source: "https://github.com/garrytan/gbrain",
    branch: "master",
    fallbackRef: "912407bef1343cf8cb04c8beb9dbec0fb34ac780",
    license: "MIT",
    plan: "build the exact Bun checkout and expose the gbrain command without initializing a brain",
    install: installGbrain,
  },
  {
    id: "lark-cli",
    sourceId: "lark-cli",
    source: "https://github.com/larksuite/cli",
    branch: "main",
    fallbackRef: "ad4a6d68c79b8ee84e2087b3c7dffbb28407d2b1",
    license: "MIT",
    plan: "install the exact npm Git source and expose the official CLI; authentication remains separate",
    install: installLark,
  },
  {
    id: "oh-my-hermes",
    sourceId: "rlaope-oh-my-hermes",
    source: "https://github.com/rlaope/oh-my-hermes",
    fallbackRef: "bc8f8f7ecf627505cbe3b6e683171813c602fcb5",
    license: "MIT",
    plan: "install the exact Python Git package with uv; do not mutate a Hermes profile",
    install: installOmh,
  },
  {
    id: "agent-browser",
    sourceId: "vercel-agent-browser",
    source: "https://github.com/vercel-labs/agent-browser",
    branch: "main",
    fallbackRef: "81c336c1c20b80ac648e0416a7b6e0c0ae7878bb",
    license: "Apache-2.0",
    plan: "install the exact npm Git source and download Chrome without system-package sudo",
    install: installAgentBrowser,
  },
  {
    id: "fibery-remote-mcp",
    source: "https://mcp.fibery.io/mcp",
    ref: "official-oauth-endpoint-v1",
    license: "service",
    plan: "write a secret-free OAuth MCP config fragment and receipt; do not authorize or write to Fibery",
    install: installFiberyReceipt,
  },
  {
    id: "dreaming",
    source: "https://clawhub.ai/briancolinger/dreaming",
    ref: "1.0.2",
    version: "1.0.2",
    license: null,
    optIn: true,
    plan: "install the pinned ClawHub skill only after the unlicensed opt-in",
    install: installDreaming,
  },
];

function usage() {
  return `Usage: node scripts/install-runtimes.mjs [options]

Options:
  --help                 Show this help
  --list                 List locked adapters and installation status
  --status               Alias for --list
  --only <id,id>         Install only selected adapters
  --lock <path>          Runtime source lock (default ./skills.lock.json)
  --dry-run              Print planned actions without writing or downloading
  --allow-unlicensed     Allow the opt-in Dreaming adapter

Environment:
  AGENT_SKILLS_INSTALLER_HOME  Installer state root
  AGENT_SKILLS_BIN_DIR         Public command symlink directory (default ~/.local/bin)
  OMP_SKILLS_DIR               OMP skill directory (default ~/.agents/skills)
`;
}

function fail(message) {
  throw new Error(message);
}

function parseArgs() {
  let only = null;
  let dryRun = false;
  let allowUnlicensed = false;
  let list = false;
  let lockPath = defaultLockPath;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--help") return { help: true };
    if (arg === "--list" || arg === "--status") list = true;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--allow-unlicensed") allowUnlicensed = true;
    else if (arg === "--lock") {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) fail("--lock requires a path");
      lockPath = resolve(value);
      index += 1;
    }
    else if (arg === "--only") {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) fail("--only requires a comma-separated value");
      only = new Set(value.split(",").filter(Boolean));
      index += 1;
    } else fail(`unknown option: ${arg}`);
  }
  return { only, dryRun, allowUnlicensed, list, lockPath };
}

async function applyRuntimeLock(lockPath) {
  let lock;
  try {
    lock = JSON.parse(await readFile(lockPath, "utf8"));
  } catch (error) {
    throw new Error(`cannot read runtime lock ${lockPath}: ${error.message}`);
  }
  if (!Array.isArray(lock.sources)) throw new Error(`invalid runtime lock ${lockPath}: sources must be an array`);
  const sources = new Map(lock.sources.map(source => [source.id, source]));
  for (const runtime of runtimes) {
    if (!runtime.sourceId) continue;
    const source = sources.get(runtime.sourceId);
    const ref = source?.commit || runtime.fallbackRef;
    if (!/^[0-9a-f]{40}$/i.test(ref || "")) {
      throw new Error(`invalid commit for runtime source ${runtime.sourceId} in ${lockPath}`);
    }
    runtime.ref = ref.toLowerCase();
  }
}

async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

async function readJson(path, fallback = null) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return fallback;
  }
}

async function atomicJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.next-${process.pid}`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
}

function isWithin(base, candidate) {
  const path = relative(resolve(base), resolve(candidate));
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`));
}

async function command(command, commandArgs, options = {}) {
  try {
    return await runFile(command, commandArgs, {
      cwd: options.cwd,
      env: options.env || process.env,
      maxBuffer: 64 * 1024 * 1024,
      timeout: options.timeout || 15 * 60 * 1000,
    });
  } catch (error) {
    const detail = [error.stdout, error.stderr].filter(Boolean).join("\n").trim();
    throw new Error(`${command} failed${detail ? `: ${detail.slice(-4000)}` : ""}`);
  }
}

async function requireCommand(name) {
  try {
    await command("which", [name], { timeout: 5000 });
  } catch {
    throw new Error(`required command is missing: ${name}`);
  }
}

async function cloneLocked(runtime, destination) {
  await requireCommand("git");
  const cloneArgs = ["clone", "--quiet", "--filter=blob:none", "--no-checkout", `${runtime.source}.git`, destination];
  await command("git", cloneArgs);
  await command("git", ["-C", destination, "fetch", "--quiet", "--depth", "1", "origin", runtime.ref]);
  await command("git", ["-C", destination, "checkout", "--quiet", "--detach", runtime.ref]);
  const head = (await command("git", ["-C", destination, "rev-parse", "HEAD"])).stdout.trim();
  if (head !== runtime.ref) throw new Error(`${runtime.id} commit mismatch: expected ${runtime.ref}, got ${head}`);
}

async function prepareRelease(runtime, builder) {
  const release = join(releasesDir, runtime.id, runtime.ref);
  if (await exists(release)) return release;
  const staging = join(releasesDir, runtime.id, `.staging-${runtime.ref}-${process.pid}`);
  await rm(staging, { recursive: true, force: true });
  await mkdir(dirname(staging), { recursive: true });
  try {
    await builder(staging);
    await rename(staging, release);
    return release;
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

async function preflightLinks(receipt, links) {
  const owned = new Map((receipt?.links || []).map(link => [resolve(link.path), resolve(link.target)]));
  for (const link of links) {
    const path = resolve(link.path);
    if (!await exists(path)) continue;
    const info = await lstat(path);
    if (!info.isSymbolicLink()) throw new Error(`refusing to replace unmanaged path: ${path}`);
    const current = resolve(dirname(path), await readlink(path));
    if (owned.get(path) !== current || !isWithin(dataHome, current)) {
      throw new Error(`refusing to replace unmanaged symlink: ${path}`);
    }
  }
}

async function activateLinks(runtime, links, extra = {}) {
  const receiptPath = join(receiptsDir, `${runtime.id}.json`);
  const previous = await readJson(receiptPath, null);
  await preflightLinks(previous, links);
  for (const link of links) {
    await mkdir(dirname(link.path), { recursive: true });
    const temporary = `${link.path}.next-${process.pid}`;
    await rm(temporary, { recursive: true, force: true });
    await symlink(link.target, temporary);
    await rename(temporary, link.path);
  }
  const active = new Set(links.map(link => resolve(link.path)));
  for (const old of previous?.links || []) {
    if (active.has(resolve(old.path))) continue;
    try {
      const info = await lstat(old.path);
      const target = info.isSymbolicLink() ? resolve(dirname(old.path), await readlink(old.path)) : null;
      if (target && resolve(old.target) === target && isWithin(dataHome, target)) await rm(old.path);
    } catch {}
  }
  const receipt = {
    schemaVersion: 1,
    id: runtime.id,
    source: runtime.source,
    ref: runtime.ref,
    version: runtime.version || null,
    license: runtime.license,
    installedAt: new Date().toISOString(),
    links: links.map(link => ({ path: resolve(link.path), target: resolve(link.target) })),
    ...extra,
  };
  await atomicJson(receiptPath, receipt);
  return receipt;
}

async function installGraphify(runtime) {
  await requireCommand("uv");
  const uvToolDir = join(toolsDir, "uv");
  const uvBinDir = join(toolsDir, "bin");
  const env = { ...process.env, UV_TOOL_DIR: uvToolDir, UV_TOOL_BIN_DIR: uvBinDir };
  await mkdir(uvBinDir, { recursive: true });
  await command("uv", ["tool", "install", "--force", "--no-progress", `graphifyy @ git+${runtime.source}@${runtime.ref}`], { env });
  const graphify = join(uvBinDir, "graphify");
  const version = (await command(graphify, ["--version"])).stdout.trim();
  const release = await prepareRelease(runtime, async staging => {
    const project = join(staging, "project");
    await mkdir(project, { recursive: true });
    await command(graphify, ["install", "--project", "--platform", "agents"], { cwd: project });
    const generated = join(project, ".agents", "skills", "graphify");
    if (!await exists(join(generated, "SKILL.md"))) throw new Error("Graphify did not generate SKILL.md");
    await rename(generated, join(staging, "skill"));
    await rm(project, { recursive: true, force: true });
  });
  return activateLinks(runtime, [
    { path: join(skillsDir, "graphify"), target: join(release, "skill") },
    { path: join(publicBinDir, "graphify"), target: graphify },
    { path: join(publicBinDir, "graphify-mcp"), target: join(uvBinDir, "graphify-mcp") },
  ], { verification: { command: version, skill: join(skillsDir, "graphify", "SKILL.md") } });
}

async function installGstack(runtime) {
  await requireCommand("bun");
  const release = await prepareRelease(runtime, async staging => {
    const repo = join(staging, "repo");
    await cloneLocked(runtime, repo);
    await command("bun", ["install", "--frozen-lockfile"], { cwd: repo });
    await command("bun", ["run", "build"], { cwd: repo, env: { ...process.env, GSTACK_SKIP_FONTS: "1", GSTACK_SKIP_COREUTILS: "1", GSTACK_SKIP_GBRAIN_REGEN: "1" } });
    const browser = join(repo, "browse", "dist", "browse");
    await command(browser, ["--help"], { timeout: 10000 });
    await command("bunx", ["playwright", "install", "chromium"], { cwd: repo, timeout: 20 * 60 * 1000 });
    await command("bun", ["--eval", "import { chromium } from 'playwright'; const browser = await chromium.launch(); await browser.close();"], { cwd: repo, timeout: 30000 });
    const generated = join(repo, ".agents", "skills");
    const ompSkills = join(staging, "omp-skills");
    await cp(generated, ompSkills, { recursive: true });
    const skillDirs = await readdir(ompSkills, { withFileTypes: true });
    for (const entry of skillDirs) {
      if (!entry.isDirectory()) continue;
      const skill = join(ompSkills, entry.name, "SKILL.md");
      if (!await exists(skill)) continue;
      const source = await readFile(skill, "utf8");
      const transformed = source.replaceAll(".codex/skills/gstack", ".agents/skills/gstack");
      if (transformed.includes(".codex/skills/gstack")) throw new Error(`untransformed GStack path: ${entry.name}`);
      await writeFile(skill, transformed);
    }
    const runtimeRoot = join(staging, "runtime-root");
    await mkdir(runtimeRoot, { recursive: true });
    await cp(join(ompSkills, "gstack", "SKILL.md"), join(runtimeRoot, "SKILL.md"));
    for (const entry of await readdir(repo, { withFileTypes: true })) {
      if ([".git", ".agents", "node_modules", "SKILL.md"].includes(entry.name)) continue;
      await symlink(join(repo, entry.name), join(runtimeRoot, entry.name));
    }
  });
  const ompSkills = join(release, "omp-skills");
  const links = [{ path: join(skillsDir, "gstack"), target: join(release, "runtime-root") }];
  for (const entry of await readdir(ompSkills, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "gstack") continue;
    if (await exists(join(ompSkills, entry.name, "SKILL.md"))) links.push({ path: join(skillsDir, entry.name), target: join(ompSkills, entry.name) });
  }
  if (links.length !== 54) throw new Error(`unexpected GStack OMP skill count: ${links.length}`);
  return activateLinks(runtime, links, { verification: { skills: links.length, browser: join(release, "repo", "browse", "dist", "browse") } });
}

async function installGbrain(runtime) {
  await requireCommand("bun");
  const release = await prepareRelease(runtime, async staging => {
    const repo = join(staging, "repo");
    await cloneLocked(runtime, repo);
    await command("bun", ["install", "--frozen-lockfile"], { cwd: repo });
    await command("bun", ["run", "build"], { cwd: repo });
    await command(join(repo, "bin", "gbrain"), ["--help"], { timeout: 10000 });
  });
  return activateLinks(runtime, [{ path: join(publicBinDir, "gbrain"), target: join(release, "repo", "bin", "gbrain") }], {
    verification: { initialized: false, note: "run gbrain init --pglite explicitly to create a brain" },
  });
}

async function installNpmGitRuntime(runtime, executable) {
  await requireCommand("npm");
  const release = await prepareRelease(runtime, async staging => {
    await mkdir(staging, { recursive: true });
    await command("npm", ["install", "--prefix", staging, "--no-audit", "--no-fund", `git+${runtime.source}.git#${runtime.ref}`], { timeout: 20 * 60 * 1000 });
    const binary = join(staging, "node_modules", ".bin", executable);
    if (!await exists(binary)) throw new Error(`${runtime.id} did not install ${executable}`);
    await command(binary, ["--version"], { timeout: 10000 });
  });
  return { release, binary: join(release, "node_modules", ".bin", executable) };
}

async function installLark(runtime) {
  const { binary } = await installNpmGitRuntime(runtime, "lark-cli");
  const version = (await command(binary, ["--version"])).stdout.trim();
  return activateLinks(runtime, [{ path: join(publicBinDir, "lark-cli"), target: binary }], {
    verification: { command: version, authenticated: false, next: "lark-cli config init --new" },
  });
}

async function installOmh(runtime) {
  await requireCommand("uv");
  const uvToolDir = join(toolsDir, "uv");
  const uvBinDir = join(toolsDir, "bin");
  const env = { ...process.env, UV_TOOL_DIR: uvToolDir, UV_TOOL_BIN_DIR: uvBinDir };
  await mkdir(uvBinDir, { recursive: true });
  await command("uv", ["tool", "install", "--force", "--no-progress", `oh-my-hermes @ git+${runtime.source}@${runtime.ref}`], { env });
  const binary = join(uvBinDir, "omh");
  await command(binary, ["--help"], { timeout: 10000 });
  return activateLinks(runtime, [{ path: join(publicBinDir, "omh"), target: binary }], {
    verification: { setupApplied: false, note: "run omh setup explicitly for the intended Hermes profile" },
  });
}

async function installAgentBrowser(runtime) {
  const { binary } = await installNpmGitRuntime(runtime, "agent-browser");
  const version = (await command(binary, ["--version"])).stdout.trim();
  await command(binary, ["install"], { timeout: 20 * 60 * 1000 });
  await command(binary, ["--help"], { timeout: 10000 });
  return activateLinks(runtime, [{ path: join(publicBinDir, "agent-browser"), target: binary }], {
    verification: { command: version, systemDependenciesInstalled: false, note: "no sudo or --with-deps was used" },
  });
}

async function installFiberyReceipt(runtime) {
  const config = join(dataHome, "config", "fibery-remote-mcp.json");
  await atomicJson(config, {
    schemaVersion: 1,
    mcpServers: {
      fibery: {
        type: "http",
        url: runtime.source,
        authentication: "oauth",
        writePolicy: "confirm",
      },
    },
  });
  const receipt = {
    schemaVersion: 1,
    id: runtime.id,
    source: runtime.source,
    ref: runtime.ref,
    license: runtime.license,
    installedAt: new Date().toISOString(),
    links: [],
    config,
    verification: { authorized: false, secretsStored: false, activeConfigMutated: false },
  };
  await atomicJson(join(receiptsDir, `${runtime.id}.json`), receipt);
  return receipt;
}

async function installDreaming(runtime) {
  await requireCommand("npx");
  const release = await prepareRelease(runtime, async staging => {
    await mkdir(staging, { recursive: true });
    await command("npx", ["--yes", "clawhub@0.23.1", "--workdir", staging, "--dir", "skills", "--no-input", "install", "dreaming", "--version", runtime.version], { timeout: 5 * 60 * 1000 });
    if (!await exists(join(staging, "skills", "dreaming", "SKILL.md"))) throw new Error("ClawHub did not install Dreaming SKILL.md");
  });
  return activateLinks(runtime, [{ path: join(skillsDir, "dreaming"), target: join(release, "skills", "dreaming") }], {
    verification: { licenseReviewed: false, automationEnabled: false, note: "skill installed only; heartbeat integration remains manual" },
  });
}

async function listStatus() {
  process.stdout.write("ID\tLICENSE\tSTATUS\tLOCK\n");
  for (const runtime of runtimes) {
    const receipt = await readJson(join(receiptsDir, `${runtime.id}.json`), null);
    let healthy = receipt?.ref === runtime.ref;
    for (const link of receipt?.links || []) {
      try {
        const info = await lstat(link.path);
        const target = info.isSymbolicLink() ? resolve(dirname(link.path), await readlink(link.path)) : null;
        if (target !== resolve(link.target) || !await exists(target)) healthy = false;
      } catch {
        healthy = false;
      }
    }
    if (receipt?.config && !await exists(receipt.config)) healthy = false;
    const status = healthy ? "installed" : receipt ? "stale" : runtime.optIn ? "opt-in" : "missing";
    process.stdout.write(`${runtime.id}\t${runtime.license || "UNLICENSED"}\t${status}\t${runtime.ref}\n`);
  }
}

async function main() {
  const options = parseArgs();
  if (options.help) {
    process.stdout.write(usage());
    return;
  }
  await applyRuntimeLock(options.lockPath);
  const known = new Set(runtimes.map(runtime => runtime.id));
  for (const id of options.only || []) if (!known.has(id)) fail(`unknown runtime in --only: ${id}`);
  if (options.list) {
    await listStatus();
    return;
  }
  let selected = runtimes.filter(runtime => options.only ? options.only.has(runtime.id) : !runtime.optIn);
  if (options.allowUnlicensed && !options.only) selected = runtimes;
  for (const runtime of selected) {
    if (!runtime.license && !options.allowUnlicensed) fail(`${runtime.id} has no declared license; pass --allow-unlicensed to opt in`);
  }
  if (!selected.length) fail("selection is empty");
  if (options.dryRun) {
    for (const runtime of selected) process.stdout.write(`WOULD_INSTALL ${runtime.id}@${runtime.ref} ${runtime.plan}\n`);
    process.stdout.write(`lock=${options.lockPath}\nstate=${dataHome}\nskills=${skillsDir}\nbin=${publicBinDir}\n`);
    return;
  }

  await mkdir(receiptsDir, { recursive: true });
  const results = [];
  for (const runtime of selected) {
    process.stderr.write(`[runtime] ${runtime.id}@${runtime.ref}\n`);
    try {
      const receipt = await runtime.install(runtime);
      results.push({ id: runtime.id, status: "installed", receipt: join(receiptsDir, `${runtime.id}.json`), links: receipt.links?.length || 0 });
    } catch (error) {
      process.stderr.write(`FAILED ${runtime.id}: ${error.message}\n`);
      process.exitCode = 1;
      break;
    }
  }
  for (const result of results) process.stdout.write(`INSTALLED ${result.id} links=${result.links} receipt=${result.receipt}\n`);
}

await main().catch(error => {
  process.stderr.write(`error: ${error.message}\n`);
  process.exitCode = 1;
});
