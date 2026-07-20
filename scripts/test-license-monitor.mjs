#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = resolve(dirname(new URL(import.meta.url).pathname), "..");
const temp = await mkdtemp(join(tmpdir(), "agent-skills-license-monitor-test-"));

async function writeJson(name, value) {
  const path = join(temp, name);
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
  return path;
}

async function run(lock, baseline, reportDir) {
  return exec(process.execPath, [
    join(root, "scripts/license-monitor.mjs"),
    "--lock", lock,
    "--baseline", baseline,
    "--report-dir", reportDir
  ], { cwd: root });
}

function source(id, { spdx = "MIT", licensePolicy = "source-license", upstream = null } = {}) {
  return {
    id,
    upstream: upstream ?? `https://github.com/example/${id}`,
    licensePolicy,
    license: { spdx, path: spdx === "UNKNOWN" ? null : "LICENSE" }
  };
}

try {
  const baseline = await writeJson("baseline.json", {
    schemaVersion: 1,
    sources: [
      { id: "known-unknown", upstream: "https://github.com/example/known-unknown", risks: ["UNKNOWN"] },
      { id: "known-unlicensed", upstream: "https://github.com/example/known-unlicensed", risks: ["UNLICENSED", "UNKNOWN"] },
      { id: "resolved", upstream: "https://github.com/example/resolved", risks: ["UNKNOWN"] },
      { id: "regressed", upstream: "https://github.com/example/regressed", risks: [] }
    ]
  });
  const alertLock = await writeJson("alert-lock.json", {
    schemaVersion: 1,
    sources: [
      source("known-unknown", { spdx: "UNKNOWN" }),
      source("known-unlicensed", { spdx: "UNKNOWN", licensePolicy: "upstream-only" }),
      source("resolved"),
      source("regressed", { spdx: "UNKNOWN" }),
      source("new-unlicensed", { spdx: "UNKNOWN", licensePolicy: "upstream-only" }),
      source("duplicate-a", { spdx: "UNKNOWN", upstream: "https://github.com/example/shared.git" }),
      source("duplicate-b", { spdx: "UNKNOWN", upstream: "https://github.com/example/shared/" }),
      source("new-safe")
    ]
  });
  const alertDir = join(temp, "alert-report");
  await assert.rejects(
    run(alertLock, baseline, alertDir),
    error => error.code === 2 && /LICENSE_MONITOR_ALERT new=3 known=2 resolved=1/.test(error.stdout)
  );
  const alertJson = JSON.parse(await readFile(join(alertDir, "license-monitor.json"), "utf8"));
  assert.equal(alertJson.status, "alert");
  assert.deepEqual(alertJson.summary, { new: 3, known: 2, resolved: 1, safe: 1 });
  assert.deepEqual(alertJson.newRisks.map(item => item.sourceIds), [["duplicate-a", "duplicate-b"], ["new-unlicensed"], ["regressed"]]);
  assert.deepEqual(alertJson.resolved.map(item => item.sourceIds), [["resolved"]]);
  const alertMarkdown = await readFile(join(alertDir, "license-monitor.md"), "utf8");
  assert.match(alertMarkdown, /## New risks/);
  assert.match(alertMarkdown, /`new-unlicensed`.*UNLICENSED, UNKNOWN/);
  assert.match(alertMarkdown, /`duplicate-a`, `duplicate-b`.*UNKNOWN/);
  assert.match(alertMarkdown, /## Resolved/);
  assert.match(alertMarkdown, /`resolved`/);
  assert.doesNotMatch(alertMarkdown, /`known-unknown`/);

  const quietLock = await writeJson("quiet-lock.json", {
    schemaVersion: 1,
    sources: [
      source("known-unknown", { spdx: "UNKNOWN" }),
      source("known-unlicensed", { spdx: "UNKNOWN", licensePolicy: "upstream-only" }),
      source("resolved", { spdx: "UNKNOWN" }),
      source("regressed")
    ]
  });
  const quietDir = join(temp, "quiet-report");
  const quiet = await run(quietLock, baseline, quietDir);
  assert.match(quiet.stdout, /LICENSE_MONITOR_OK new=0 known=3 resolved=0/);
  const quietJson = JSON.parse(await readFile(join(quietDir, "license-monitor.json"), "utf8"));
  assert.equal(quietJson.status, "ok");
  assert.deepEqual(quietJson.newRisks, []);
  assert.deepEqual(quietJson.resolved, []);

  process.stdout.write("LICENSE_MONITOR_TEST_OK cases=2\n");
} finally {
  await rm(temp, { recursive: true, force: true });
}
