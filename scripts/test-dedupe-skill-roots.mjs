#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dedupeSkillRoot } from "./dedupe-skill-roots.mjs";

const temp = await mkdtemp(join(tmpdir(), "skill-root-dedupe-test-"));
const sharedRoot = join(temp, "shared");
const runtimeRoot = join(temp, "runtime");
const backupRoot = join(temp, "backup");
for (const name of ["same", "different", "unique"]) await mkdir(join(runtimeRoot, name), { recursive: true });
for (const name of ["same", "different"]) await mkdir(join(sharedRoot, name), { recursive: true });
await writeFile(join(runtimeRoot, "same", "SKILL.md"), "same\n");
await writeFile(join(sharedRoot, "same", "SKILL.md"), "same\n");
await writeFile(join(runtimeRoot, "different", "SKILL.md"), "runtime\n");
await writeFile(join(sharedRoot, "different", "SKILL.md"), "shared\n");
await writeFile(join(runtimeRoot, "unique", "SKILL.md"), "unique\n");
const dry = await dedupeSkillRoot({ sharedRoot, runtimeRoot, backupRoot });
assert.deepEqual(dry.duplicate, ["same"]);
const applied = await dedupeSkillRoot({ sharedRoot, runtimeRoot, backupRoot, apply: true });
assert.deepEqual(applied.duplicate, ["same"]);
assert.equal(await readFile(join(backupRoot, "same", "SKILL.md"), "utf8"), "same\n");
assert.deepEqual(applied.preserved, ["different", "unique"]);
process.stdout.write("SKILL_ROOT_DEDUPE_TEST_OK exact=moved variants=preserved\n");
