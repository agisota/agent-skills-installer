import { execFile } from "node:child_process";
import { lstat, readFile, readlink } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

const runFile = promisify(execFile);

export function createIsolatedLayout(workspace) {
  const root = resolve(workspace);
  const homeRoot = join(root, "home");
  const stateRoot = join(root, "state");
  const cacheRoot = join(root, "cache");
  return {
    workspace: root,
    homeRoot,
    stateRoot,
    cacheRoot,
    tempRoot: join(root, "tmp"),
    runtimeStateRoot: join(stateRoot, "runtimes"),
    skillsRoot: join(homeRoot, ".agents", "skills"),
    binRoot: join(homeRoot, ".local", "bin"),
  };
}

function isWithin(base, candidate) {
  const path = relative(resolve(base), resolve(candidate));
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`));
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function requireExecutable(path, label) {
  const info = await lstat(path);
  if (!info.isFile() || (info.mode & 0o111) === 0) throw new Error(`${label} is not executable: ${path}`);
}

export async function verifyGstackInstall({
  workspace,
  runtimeStateRoot,
  skillsRoot,
  expectedRef,
  env = process.env,
}) {
  const receiptPath = join(runtimeStateRoot, "receipts", "gstack.json");
  const receipt = await readJson(receiptPath);
  if (receipt.id !== "gstack") throw new Error(`unexpected receipt id: ${receipt.id}`);
  if (receipt.ref !== expectedRef) throw new Error(`GStack ref mismatch: expected ${expectedRef}, got ${receipt.ref}`);
  if (!Array.isArray(receipt.links) || receipt.links.length !== 54) {
    throw new Error(`unexpected GStack receipt link count: ${receipt.links?.length ?? "missing"}`);
  }
  if (receipt.verification?.skills !== 54) {
    throw new Error(`unexpected GStack verified skill count: ${receipt.verification?.skills ?? "missing"}`);
  }

  let verified = 0;
  for (const link of receipt.links) {
    if (!isWithin(skillsRoot, link.path)) throw new Error(`link is outside isolated skills root: ${link.path}`);
    if (!isWithin(runtimeStateRoot, link.target)) throw new Error(`target is outside isolated runtime state: ${link.target}`);
    const info = await lstat(link.path);
    if (!info.isSymbolicLink()) throw new Error(`expected symlink: ${link.path}`);
    const actualTarget = resolve(dirname(link.path), await readlink(link.path));
    if (actualTarget !== resolve(link.target)) {
      throw new Error(`symlink target mismatch at ${link.path}: expected ${link.target}, got ${actualTarget}`);
    }
    await lstat(join(actualTarget, "SKILL.md"));
    verified += 1;
  }

  const browser = resolve(receipt.verification?.browser || "");
  if (!browser || !isWithin(runtimeStateRoot, browser)) throw new Error(`browser is outside isolated runtime state: ${browser}`);
  await requireExecutable(browser, "GStack browser wrapper");
  await runFile(browser, ["--help"], { env, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 });
  const repo = resolve(dirname(browser), "../..");
  const chromiumProbe = [
    "import { chromium } from 'playwright';",
    "const browser = await chromium.launch({ headless: true });",
    "console.log(await browser.version());",
    "await browser.close();",
  ].join(" ");
  const chromium = await runFile("bun", ["--eval", chromiumProbe], {
    cwd: repo,
    env,
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const version = chromium.stdout.trim();
  if (!version) throw new Error("Chromium launch returned an empty version");

  return {
    schemaVersion: 1,
    status: "passed",
    runtime: "gstack",
    ref: receipt.ref,
    checkedAt: new Date().toISOString(),
    workspace: resolve(workspace),
    isolation: {
      runtimeStateRoot: resolve(runtimeStateRoot),
      skillsRoot: resolve(skillsRoot),
    },
    links: { expected: 54, receipt: receipt.links.length, verified },
    chromium: { wrapper: browser, launched: true, version },
    receipt: receiptPath,
  };
}

export function renderEvidenceMarkdown(evidence) {
  const passed = evidence.status === "passed";
  const lines = [
    "# GStack / Chromium runtime smoke",
    "",
    `- Status: ${passed ? "PASS" : "FAIL"}`,
    `- Checked: ${evidence.checkedAt}`,
    `- Locked ref: \`${evidence.ref || "unknown"}\``,
  ];
  if (passed) {
    lines.push(
      `- Verified links: ${evidence.links.verified}/${evidence.links.expected}`,
      `- Chromium: launched (${evidence.chromium.version})`,
      `- Isolated workspace: \`${evidence.workspace}\``
    );
  } else {
    lines.push(`- Error: ${evidence.error}`);
  }
  return `${lines.join("\n")}\n`;
}
