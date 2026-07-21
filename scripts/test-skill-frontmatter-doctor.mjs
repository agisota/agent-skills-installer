#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repairSkillFrontmatter } from "./skill-frontmatter-doctor.mjs";

const temp = await mkdtemp(join(tmpdir(), "skill-frontmatter-doctor-test-"));
const root = join(temp, "skills");
const broken = join(root, "query-plan-advisor", "SKILL.md");
const valid = join(root, "valid", "SKILL.md");
await mkdir(join(root, "query-plan-advisor"), { recursive: true });
await mkdir(join(root, "valid"), { recursive: true });
await writeFile(broken, "# Query plan advisor\n\nUse this skill to find expensive SQL plans.\n");
await writeFile(valid, "---\nname: valid\ndescription: Already valid.\n---\n\n# Valid\n");

const dry = await repairSkillFrontmatter({ root, apply: false });
assert.equal(dry.changed.length, 1);
assert.equal(await readFile(broken, "utf8"), "# Query plan advisor\n\nUse this skill to find expensive SQL plans.\n");

const backupDir = join(temp, "backups");
const applied = await repairSkillFrontmatter({ root, apply: true, backupDir });
assert.deepEqual(applied.changed.map(item => item.name), ["query-plan-advisor"]);
assert.match(await readFile(broken, "utf8"), /^---\nname: query-plan-advisor\ndescription: "Use this skill to find expensive SQL plans\."\n---\n/);
assert.equal(await readFile(join(backupDir, "query-plan-advisor", "SKILL.md"), "utf8"), "# Query plan advisor\n\nUse this skill to find expensive SQL plans.\n");
assert.equal((await repairSkillFrontmatter({ root, apply: true, backupDir })).changed.length, 0);
assert.equal(await readFile(valid, "utf8"), "---\nname: valid\ndescription: Already valid.\n---\n\n# Valid\n");

process.stdout.write("SKILL_FRONTMATTER_DOCTOR_TEST_OK repair=idempotent backup=verified\n");
