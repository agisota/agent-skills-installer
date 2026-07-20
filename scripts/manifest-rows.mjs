#!/usr/bin/env node
import { readFile } from "node:fs/promises";
const manifest = JSON.parse(await readFile(process.argv[2], "utf8"));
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
