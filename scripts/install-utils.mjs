import { createHash } from "node:crypto";

export function computeReleaseId(sources, skills) {
  const policy = {
    sources: sources.map(source => [source.id, source.commit]),
    skills: skills.map(skill => [
      skill.sourceId,
      skill.path,
      skill.skillSha256,
      skill.upstreamName ?? skill.name,
      skill.name,
      Boolean(skill.adapted),
      skill.profile ?? "core",
      skill.licensePolicy ?? "source-license"
    ])
  };
  return createHash("sha256").update(JSON.stringify(policy)).digest("hex").slice(0, 20);
}

export function rewriteSkillName(content, upstreamName, runtimeName) {
  const pattern = /^(name\s*:\s*)['"]?([^\n'"]+)['"]?\s*$/m;
  const match = content.match(pattern);
  if (!match || match[2].trim() !== upstreamName) {
    throw new Error(`upstream name mismatch: expected ${upstreamName}`);
  }
  return content.replace(pattern, `$1${runtimeName}`);
}

export function selectSkills(lock, options = {}) {
  const only = options.only ?? new Set();
  const profiles = options.profiles ?? new Set();
  const candidates = lock.skills.filter(skill => {
    if (only.size && !only.has(skill.sourceId)) return false;
    if (profiles.size && !profiles.has(skill.profile ?? "core")) return false;
    return true;
  });
  if (options.includeUnlicensed) return candidates;
  const blocked = candidates.filter(skill => skill.licensePolicy === "upstream-only" || skill.profile === "unlicensed");
  if (blocked.length && (profiles.has("unlicensed") || blocked.some(skill => only.has(skill.sourceId)))) {
    throw new Error("unlicensed upstreams require --include-unlicensed");
  }
  return candidates.filter(skill => !blocked.includes(skill));
}
