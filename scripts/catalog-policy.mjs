import { basename } from "node:path";

const RUNTIME_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function under(path, parent) {
  return parent === "." || path === parent || path.startsWith(`${parent}/`);
}

export function sourceAllowsPath(path, source) {
  const roots = source.contentRoots ?? [];
  const includes = source.includePaths ?? [];
  const excludes = [".git", "node_modules", ".gemini", "fixtures", "__fixtures__", ...(source.excludePaths ?? [])];
  if (!roots.some(root => under(path, root))) return false;
  if (includes.length && !includes.some(include => under(path, include) || under(include, path))) return false;
  return !excludes.some(exclude => under(path, exclude) || path.includes(`/${exclude}/`));
}

export function descriptionFromBody(body) {
  const lines = body.split(/\r?\n/);
  const paragraph = [];
  for (const line of lines) {
    const value = line.trim();
    if (!value || value.startsWith("#") || value.startsWith("```")) {
      if (paragraph.length) break;
      continue;
    }
    paragraph.push(value);
  }
  return paragraph.join(" ");
}

export function applyCatalogPolicy(sources) {
  const claimed = new Map();
  const inventory = [];

  for (const source of sources) {
    for (const skill of source.skills) {
      const upstreamName = skill.upstreamName ?? skill.name ?? basename(skill.directory);
      const normalizedName = skill.name || basename(skill.directory);
      const common = {
        ...skill,
        upstreamName,
        profile: source.profile ?? "core",
        licensePolicy: source.licensePolicy ?? "redistributable"
      };
      if (!skill.candidate || !skill.valid) {
        inventory.push({ ...common, adapted: false, install: false });
        continue;
      }

      let runtimeName = normalizedName;
      let issue = skill.issue;
      let adapted = upstreamName !== runtimeName;
      const existing = claimed.get(runtimeName);
      if (existing) {
        if (existing.sourceId === source.id || !source.namePrefix) {
          inventory.push({
            ...common,
            adapted: false,
            install: false,
            issue: `name collision with ${existing.sourceId}:${existing.path}`
          });
          continue;
        }
        runtimeName = `${source.namePrefix}-${upstreamName}`;
        adapted = true;
      }
      if (!RUNTIME_NAME.test(runtimeName)) throw new Error(`invalid runtime name: ${runtimeName}`);
      if (claimed.has(runtimeName)) throw new Error(`runtime name collision: ${runtimeName}`);

      claimed.set(runtimeName, { sourceId: source.id, path: skill.path });
      inventory.push({ ...common, name: runtimeName, adapted, install: true, issue });
    }
  }
  return inventory;
}
