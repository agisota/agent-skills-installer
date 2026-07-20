#!/usr/bin/env node
import assert from "node:assert/strict";
import { applyCatalogPolicy, descriptionFromBody, sourceAllowsPath } from "./catalog-policy.mjs";
import { computeReleaseId, rewriteSkillName, selectSkills } from "./install-utils.mjs";

assert.equal(sourceAllowsPath("skills/alpha/SKILL.md", {
  contentRoots: ["skills"],
  includePaths: ["skills/alpha"],
  excludePaths: []
}), true);
assert.equal(sourceAllowsPath("skills/beta/SKILL.md", {
  contentRoots: ["skills"],
  includePaths: ["skills/alpha"],
  excludePaths: []
}), false);
assert.equal(
  descriptionFromBody("\n# Vercel Academy\n\nLearning companion for Vercel Academy.\n\n## Commands\n"),
  "Learning companion for Vercel Academy."
);

const inventory = applyCatalogPolicy([
  {
    id: "first",
    profile: "core",
    skills: [{ sourceId: "first", path: "skills/plan/SKILL.md", directory: "skills/plan", name: "plan", candidate: true, valid: true, issue: null }]
  },
  {
    id: "second",
    profile: "productivity",
    namePrefix: "hermes",
    skills: [{ sourceId: "second", path: "skills/plan/SKILL.md", directory: "skills/plan", name: "plan", candidate: true, valid: true, issue: null }]
  },
  {
    id: "third",
    profile: "unlicensed",
    licensePolicy: "upstream-only",
    namePrefix: "third",
    skills: [{ sourceId: "third", path: "skills/plan/SKILL.md", directory: "skills/plan", name: "plan", candidate: true, valid: true, issue: null }]
  },
  {
    id: "academy",
    profile: "core",
    skills: [{ sourceId: "academy", path: "skills/academy/SKILL.md", directory: "skills/academy", name: "academy", upstreamName: "Vercel Academy", candidate: true, valid: true, issue: "normalized runtime name" }]
  }
]);

assert.deepEqual(inventory.map(item => [item.upstreamName, item.name, item.profile, item.install]), [
  ["plan", "plan", "core", true],
  ["plan", "hermes-plan", "productivity", true],
  ["plan", "third-plan", "unlicensed", true],
  ["Vercel Academy", "academy", "core", true]
]);
assert.equal(inventory[1].adapted, true);
assert.equal(inventory[2].licensePolicy, "upstream-only");
assert.equal(inventory[3].adapted, true);

assert.throws(() => applyCatalogPolicy([
  {
    id: "first",
    profile: "core",
    skills: [{ sourceId: "first", path: "skills/plan/SKILL.md", directory: "skills/plan", name: "plan", candidate: true, valid: true, issue: null }]
  },
  {
    id: "second",
    profile: "core",
    namePrefix: "first",
    skills: [{ sourceId: "second", path: "skills/plan/SKILL.md", directory: "skills/plan", name: "plan", candidate: true, valid: true, issue: null }]
  },
  {
    id: "third",
    profile: "core",
    namePrefix: "first",
    skills: [{ sourceId: "third", path: "skills/plan/SKILL.md", directory: "skills/plan", name: "plan", candidate: true, valid: true, issue: null }]
  }
]), /runtime name collision: first-plan/);

assert.match(
  rewriteSkillName("---\nname: plan\ndescription: Plan work\n---\n", "plan", "hermes-plan"),
  /^---\nname: hermes-plan\n/m
);
assert.throws(
  () => rewriteSkillName("---\nname: wrong\ndescription: Plan work\n---\n", "plan", "hermes-plan"),
  /upstream name mismatch/
);

const selectionLock = {
  sources: [
    { id: "core", profile: "core" },
    { id: "external", profile: "unlicensed", licensePolicy: "upstream-only" }
  ],
  skills: [
    { sourceId: "core", name: "one", profile: "core" },
    { sourceId: "external", name: "two", profile: "unlicensed", licensePolicy: "upstream-only" }
  ]
};
assert.deepEqual(selectSkills(selectionLock, { profiles: new Set(["core"]) }).map(item => item.name), ["one"]);
assert.deepEqual(selectSkills(selectionLock).map(item => item.name), ["one"]);
assert.throws(
  () => selectSkills(selectionLock, { profiles: new Set(["unlicensed"]) }),
  /--include-unlicensed/
);
assert.deepEqual(
  selectSkills(selectionLock, { profiles: new Set(["unlicensed"]), includeUnlicensed: true }).map(item => item.name),
  ["two"]
);
const releaseSource = [{ id: "source", commit: "a".repeat(40) }];
const releaseSkill = { sourceId: "source", path: "skill/SKILL.md", skillSha256: "b".repeat(64), upstreamName: "plan", name: "plan", adapted: false, profile: "core" };
assert.notEqual(
  computeReleaseId(releaseSource, [releaseSkill]),
  computeReleaseId(releaseSource, [{ ...releaseSkill, name: "hermes-plan", adapted: true }])
);

process.stdout.write("POLICY_TEST_OK\n");
