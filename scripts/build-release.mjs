#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

function usage() {
  process.stdout.write(`Usage: node scripts/build-release.mjs --ref <git-ref> --version <semver> [--repo <path>] [--output-dir <path>]\n`);
}

function fail(message) {
  process.stderr.write(`release build failed: ${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = {
    repo: process.cwd(),
    outputDir: resolve(process.cwd(), "dist")
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help" || argument === "-h") {
      usage();
      process.exit(0);
    }
    if (!["--repo", "--ref", "--version", "--output-dir"].includes(argument)) {
      fail(`unknown argument: ${argument}`);
    }
    const value = argv[index + 1];
    if (!value) fail(`missing value for ${argument}`);
    index += 1;
    if (argument === "--repo") options.repo = resolve(value);
    if (argument === "--ref") options.ref = value;
    if (argument === "--version") options.version = value.replace(/^v/, "");
    if (argument === "--output-dir") options.outputDir = resolve(value);
  }
  if (!options.ref) fail("--ref is required");
  if (!options.version) fail("--version is required");
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(options.version)) {
    fail("version must match SemVer without build metadata");
  }
  if (!/^[0-9A-Za-z][0-9A-Za-z._/-]*$/.test(options.ref) || options.ref.includes("..") || options.ref.endsWith("/")) {
    fail("git ref contains unsafe characters");
  }
  return options;
}

function git(repo, args, { binary = false, allowFailure = false } = {}) {
  const result = spawnSync("git", ["-C", repo, ...args], {
    encoding: binary ? null : "utf8",
    maxBuffer: 256 * 1024 * 1024
  });
  if (!allowFailure && result.status !== 0) {
    fail((binary ? result.stderr?.toString("utf8") : result.stderr)?.trim() || `git ${args[0]} failed`);
  }
  return result;
}

const options = parseArgs(process.argv.slice(2));
const resolved = git(options.repo, ["rev-parse", "--verify", `${options.ref}^{commit}`], { allowFailure: true });
if (resolved.status !== 0) fail(`cannot resolve git ref: ${options.ref}`);
const commit = resolved.stdout.trim();
if (!/^[0-9a-f]{40,64}$/.test(commit)) fail(`resolved commit has unexpected form: ${commit}`);
const tree = git(options.repo, ["rev-parse", `${commit}^{tree}`]).stdout.trim();
const sourceDateEpoch = Number.parseInt(git(options.repo, ["show", "-s", "--format=%ct", commit]).stdout.trim(), 10);
if (!Number.isSafeInteger(sourceDateEpoch)) fail(`commit timestamp is invalid: ${commit}`);

const tag = `v${options.version}`;
const archiveName = `agent-skills-installer-${tag}.tar.gz`;
const prefix = `agent-skills-installer-${tag}/`;
const archivePath = resolve(options.outputDir, archiveName);
await mkdir(options.outputDir, { recursive: true });

const archive = git(options.repo, [
  "archive",
  "--format=tar.gz",
  `--prefix=${prefix}`,
  commit,
  "--",
  ".",
  ":(exclude).omc",
  ":(exclude).understand-anything"
], { binary: true }).stdout;
await writeFile(archivePath, archive);

const persistedArchive = await readFile(archivePath);
const sha256 = createHash("sha256").update(persistedArchive).digest("hex");
const metadata = {
  schemaVersion: 1,
  version: options.version,
  tag,
  requestedRef: options.ref,
  commit,
  tree,
  sourceDateEpoch,
  sourceDate: new Date(sourceDateEpoch * 1000).toISOString(),
  archive: {
    name: archiveName,
    mediaType: "application/gzip",
    bytes: persistedArchive.length,
    sha256,
    root: prefix
  }
};

await writeFile(resolve(options.outputDir, "SHA256SUMS"), `${sha256}  ${archiveName}\n`);
await writeFile(resolve(options.outputDir, "release.json"), `${JSON.stringify(metadata, null, 2)}\n`);
process.stdout.write(`RELEASE_BUILD_OK tag=${tag} commit=${commit} sha256=${sha256}\n`);
