#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import {
  createIsolatedLayout,
  renderEvidenceMarkdown,
  verifyGstackInstall,
} from "./runtime-smoke-lib.mjs";

const runFile = promisify(execFile);
const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), "..");
const temp = await mkdtemp(join(tmpdir(), "gstack-runtime-smoke-test-"));

async function makeFixture() {
  const workspace = join(temp, "workspace");
  const layout = createIsolatedLayout(workspace);
  const ref = "a".repeat(40);
  const release = join(layout.runtimeStateRoot, "releases", "gstack", ref);
  const browser = join(release, "repo", "browse", "dist", "browse");
  const fakeBin = join(temp, "fake-bin");
  await mkdir(join(release, "omp-skills"), { recursive: true });
  await mkdir(join(release, "runtime-root"), { recursive: true });
  await mkdir(join(layout.runtimeStateRoot, "receipts"), { recursive: true });
  await mkdir(fakeBin, { recursive: true });
  await mkdir(join(release, "repo", "browse", "dist"), { recursive: true });
  await writeFile(browser, "#!/bin/sh\nprintf 'browse fixture\\n'\n");
  await chmod(browser, 0o755);
  const bun = join(fakeBin, "bun");
  await writeFile(bun, "#!/bin/sh\nprintf 'Chromium/fixture\\n'\n");
  await chmod(bun, 0o755);

  const links = [];
  for (let index = 0; index < 54; index += 1) {
    const name = index === 0 ? "gstack" : `gstack-skill-${index}`;
    const target = index === 0
      ? join(release, "runtime-root")
      : join(release, "omp-skills", name);
    const path = join(layout.skillsRoot, name);
    await mkdir(target, { recursive: true });
    await writeFile(join(target, "SKILL.md"), `---\nname: ${name}\n---\n`);
    await mkdir(layout.skillsRoot, { recursive: true });
    await symlink(target, path);
    links.push({ path, target });
  }

  const receiptPath = join(layout.runtimeStateRoot, "receipts", "gstack.json");
  await writeFile(receiptPath, `${JSON.stringify({
    schemaVersion: 1,
    id: "gstack",
    ref,
    links,
    verification: { skills: 54, browser },
  }, null, 2)}\n`);
  return { layout, ref, receiptPath, browser, fakeBin };
}

try {
  const help = await runFile(process.execPath, [join(repoRoot, "scripts", "runtime-smoke.mjs"), "--help"]);
  assert.match(help.stdout, /weekly GStack \/ Chromium runtime smoke/i);
  assert.match(help.stdout, /--output-dir/);

  const fixture = await makeFixture();
  assert.equal(fixture.layout.homeRoot, join(fixture.layout.workspace, "home"));
  assert.equal(fixture.layout.stateRoot, join(fixture.layout.workspace, "state"));
  assert.equal(fixture.layout.cacheRoot, join(fixture.layout.workspace, "cache"));
  assert.equal(fixture.layout.tempRoot, join(fixture.layout.workspace, "tmp"));
  assert.equal(fixture.layout.skillsRoot, join(fixture.layout.workspace, "home", ".agents", "skills"));
  assert.equal(fixture.layout.binRoot, join(fixture.layout.workspace, "home", ".local", "bin"));

  const evidence = await verifyGstackInstall({
    ...fixture.layout,
    expectedRef: fixture.ref,
    env: { ...process.env, PATH: `${fixture.fakeBin}:${process.env.PATH || ""}` },
  });
  assert.equal(evidence.status, "passed");
  assert.equal(evidence.links.expected, 54);
  assert.equal(evidence.links.verified, 54);
  assert.equal(evidence.chromium.launched, true);
  assert.equal(evidence.chromium.version, "Chromium/fixture");
  assert.match(renderEvidenceMarkdown(evidence), /Status: PASS/);
  assert.match(renderEvidenceMarkdown(evidence), /Verified links: 54\/54/);

  const lockPath = join(temp, "skills.lock.json");
  const outputDir = join(temp, "evidence");
  await writeFile(lockPath, `${JSON.stringify({ sources: [{ id: "gstack", commit: fixture.ref }] })}\n`);
  const cli = await runFile(process.execPath, [
    join(repoRoot, "scripts", "runtime-smoke.mjs"),
    "--lock", lockPath,
    "--workspace", fixture.layout.workspace,
    "--verify-only",
    "--output-dir", outputDir,
  ], { env: { ...process.env, PATH: `${fixture.fakeBin}:${process.env.PATH || ""}` } });
  assert.match(cli.stdout, /RUNTIME_SMOKE_OK links=54 chromium=Chromium\/fixture/);
  const cliEvidence = JSON.parse(await readFile(join(outputDir, "gstack-runtime-smoke.json"), "utf8"));
  assert.equal(cliEvidence.status, "passed");
  assert.equal(cliEvidence.install.executed, false);
  assert.match(await readFile(join(outputDir, "gstack-runtime-smoke.md"), "utf8"), /Status: PASS/);

  const receipt = JSON.parse(await readFile(fixture.receiptPath, "utf8"));
  receipt.links[0].path = join(temp, "foreign", "gstack");
  await writeFile(fixture.receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  await assert.rejects(
    verifyGstackInstall({
      ...fixture.layout,
      expectedRef: fixture.ref,
      env: { ...process.env, PATH: `${fixture.fakeBin}:${process.env.PATH || ""}` },
    }),
    /outside isolated skills root/
  );

  process.stdout.write("RUNTIME_SMOKE_TEST_OK links=54 chromium=launched isolation=verified\n");
} finally {
  await rm(temp, { recursive: true, force: true });
}
