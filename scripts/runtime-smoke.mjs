#!/usr/bin/env node
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  createIsolatedLayout,
  renderEvidenceMarkdown,
  verifyGstackInstall,
} from "./runtime-smoke-lib.mjs";

const runFile = promisify(execFile);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function usage() {
  return `Run the weekly GStack / Chromium runtime smoke in an isolated workspace.

Usage: node scripts/runtime-smoke.mjs [options]

Options:
  --help                  Show this help
  --lock <path>           Runtime source lock (default ./skills.lock.json)
  --output-dir <path>     JSON and Markdown evidence directory
  --workspace <path>      Reuse an explicit isolated workspace
  --verify-only           Verify an existing --workspace without installing
  --keep-workspace        Preserve an automatically-created workspace on success
`;
}

function parseArgs(args) {
  const options = {
    lockPath: join(repoRoot, "skills.lock.json"),
    outputDir: join(repoRoot, "artifacts", "runtime-smoke"),
    workspace: null,
    verifyOnly: false,
    keepWorkspace: false,
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--help") return { help: true };
    if (arg === "--verify-only") options.verifyOnly = true;
    else if (arg === "--keep-workspace") options.keepWorkspace = true;
    else if (["--lock", "--output-dir", "--workspace"].includes(arg)) {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`${arg} requires a path`);
      if (arg === "--lock") options.lockPath = resolve(value);
      else if (arg === "--output-dir") options.outputDir = resolve(value);
      else options.workspace = resolve(value);
      index += 1;
    } else throw new Error(`unknown option: ${arg}`);
  }
  if (options.verifyOnly && !options.workspace) throw new Error("--verify-only requires --workspace");
  return options;
}

async function atomicWrite(path, content) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.next-${process.pid}`;
  await writeFile(temporary, content);
  await rename(temporary, path);
}

async function lockedGstackRef(lockPath) {
  const lock = JSON.parse(await readFile(lockPath, "utf8"));
  const source = lock.sources?.find(item => item.id === "gstack");
  if (!/^[0-9a-f]{40}$/i.test(source?.commit || "")) {
    throw new Error(`skills lock has no valid GStack commit: ${lockPath}`);
  }
  return source.commit.toLowerCase();
}

async function writeEvidence(outputDir, evidence) {
  const jsonPath = join(outputDir, "gstack-runtime-smoke.json");
  const markdownPath = join(outputDir, "gstack-runtime-smoke.md");
  await atomicWrite(jsonPath, `${JSON.stringify(evidence, null, 2)}\n`);
  await atomicWrite(markdownPath, renderEvidenceMarkdown(evidence));
  return { jsonPath, markdownPath };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(usage());
    return;
  }

  const expectedRef = await lockedGstackRef(options.lockPath);
  const automaticWorkspace = !options.workspace;
  const workspace = options.workspace || await mkdtemp(join(tmpdir(), "gstack-runtime-smoke-"));
  const layout = createIsolatedLayout(workspace);
  await Promise.all([
    mkdir(layout.homeRoot, { recursive: true }),
    mkdir(layout.stateRoot, { recursive: true }),
    mkdir(layout.cacheRoot, { recursive: true }),
    mkdir(layout.tempRoot, { recursive: true }),
    mkdir(layout.skillsRoot, { recursive: true }),
    mkdir(layout.binRoot, { recursive: true }),
  ]);
  const env = {
    ...process.env,
    HOME: layout.homeRoot,
    AGENT_SKILLS_INSTALLER_HOME: layout.stateRoot,
    OMP_SKILLS_DIR: layout.skillsRoot,
    AGENT_SKILLS_BIN_DIR: layout.binRoot,
    XDG_CACHE_HOME: layout.cacheRoot,
    XDG_DATA_HOME: layout.stateRoot,
    BUN_INSTALL_CACHE_DIR: join(layout.cacheRoot, "bun"),
    PLAYWRIGHT_BROWSERS_PATH: join(layout.cacheRoot, "ms-playwright"),
    TMPDIR: layout.tempRoot,
  };
  let evidence;
  let commandOutput = null;
  try {
    if (!options.verifyOnly) {
      const installed = await runFile(process.execPath, [
        join(repoRoot, "scripts", "install-runtimes.mjs"),
        "--lock", options.lockPath,
        "--only", "gstack",
      ], {
        cwd: repoRoot,
        env,
        timeout: 35 * 60 * 1000,
        maxBuffer: 64 * 1024 * 1024,
      });
      commandOutput = {
        stdout: installed.stdout.trim().slice(-4000),
        stderr: installed.stderr.trim().slice(-4000),
      };
    }
    evidence = await verifyGstackInstall({ ...layout, expectedRef, env });
    evidence.install = { executed: !options.verifyOnly, output: commandOutput };
    evidence.workspaceRetained = !automaticWorkspace || options.keepWorkspace;
  } catch (error) {
    evidence = {
      schemaVersion: 1,
      status: "failed",
      runtime: "gstack",
      ref: expectedRef,
      checkedAt: new Date().toISOString(),
      workspace: layout.workspace,
      workspaceRetained: true,
      error: error.message,
      install: { executed: !options.verifyOnly, output: commandOutput },
    };
  }

  const paths = await writeEvidence(options.outputDir, evidence);
  if (evidence.status === "passed" && automaticWorkspace && !options.keepWorkspace) {
    await rm(layout.workspace, { recursive: true, force: true });
  }
  if (evidence.status !== "passed") {
    process.stderr.write(`RUNTIME_SMOKE_FAILED evidence=${paths.jsonPath} workspace=${layout.workspace}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`RUNTIME_SMOKE_OK links=${evidence.links.verified} chromium=${evidence.chromium.version} evidence=${paths.jsonPath}\n`);
}

await main().catch(error => {
  process.stderr.write(`error: ${error.message}\n`);
  process.exitCode = 1;
});
