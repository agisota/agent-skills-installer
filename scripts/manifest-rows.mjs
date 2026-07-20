#!/usr/bin/env node
import { readFile } from "node:fs/promises";
const manifestUrl = new URL("../skills.manifest.json", import.meta.url);
const manifest = JSON.parse(await readFile(manifestUrl, "utf8"));
if (process.argv.includes("--list")) {
  process.stdout.write("KEY\tTYPE\tUPSTREAM\n");
  for (const source of manifest.sources) {
    process.stdout.write(`${source.id}\t${source.kind}\t${source.upstream}\n`);
  }
  process.exit(0);
}
for (const source of manifest.sources) {
  if ((source.contentRoots ?? []).length > 0) process.stdout.write(`${source.id}\t${source.upstream}\n`);
}
