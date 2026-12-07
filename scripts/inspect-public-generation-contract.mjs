// Public static JS inspection only. No browser, profile, credentials, account,
// uploads or mutation endpoint. Public source is evidence, not executable code.
import { createHash } from "node:crypto";

const origin = "https://blueaivideo.com";
async function source(url) {
  const parsed = new URL(url, origin);
  if (parsed.origin !== origin || !/^\/(?:agentlab|\d{14}\/assets\/js\/[\w-]+\.js)$/.test(parsed.pathname) || parsed.search) throw Error("Not public application source");
  const response = await fetch(parsed, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error(`Public source HTTP ${response.status}`);
  const value = await response.text();
  if (value.length > 5_000_000) throw Error("Public source exceeds inspection bound");
  return value;
}
const html = await source("/agentlab");
const entryPath = [...html.matchAll(/<script[^>]+src="([^"]+\/index-[\w-]+\.js)"/g)][0]?.[1];
if (!entryPath) throw Error("Public entry not found");
const entry = await source(entryPath), prefix = entryPath.slice(0, entryPath.lastIndexOf("/") + 1);
const chunks = new Map();
for (const match of entry.matchAll(/(\d+):"([a-f\d]{8})"/g)) if (!chunks.has(match[1])) chunks.set(match[1], match[2]);
// Bundler-local names change between public builds; match the same binding
// identifier instead of assuming the minifier will always call it `t`.
const route = entry.match(/path:"\/agentlab"[\s\S]{0,350}?then\(([A-Za-z_$][\w$]*)\.bind\(\1,\d+\)\)/)?.[0];
const shellIds = [...(route ?? "").matchAll(/\.e\((\d+)\)/g)].map(match => match[1]);
if (!shellIds.length) throw Error("Public route chunks not found");
const shells = await Promise.all(shellIds.map(async id => ({ id, value: await source(`${prefix}${id}-${chunks.get(id)}.js`) })));
const dependencies = [...new Set(shells.flatMap(item => [...item.value.matchAll(/\.e\((\d+)\)/g)].map(match => match[1])))];
if (dependencies.length > 100) throw Error("Too many public dependencies");
const needles = process.argv.slice(2);
if (needles.length > 8 || needles.some(value => !value || value.length > 100)) throw Error("Inspection needles exceed bound");
if (!needles.length) needles.push("createGenerationTask", "getGenerationTask", "__name:\"ContentChat\"", "__name:\"ContentChatInput\"");
const records = [];
const visited = new Set(dependencies);
for (let index = 0; index < dependencies.length; index += 4) {
  await Promise.all(dependencies.slice(index, index + 4).map(async id => {
    const hash = chunks.get(id);
    if (!hash) return;
    // Named vendor chunks cannot contain the product session orchestration.
    try {
      const file = `${prefix}${id}-${hash}.js`, value = await source(file);
      // Desktop shell lazily loads the actual generation tab. Follow only
      // literal chunk dependencies in already verified public product chunks.
      for (const match of value.matchAll(/\.e\((\d+)\)/g)) {
        if (visited.has(match[1]) || !chunks.has(match[1])) continue;
        if (visited.size >= 240) throw Error("Public dependency traversal exceeds bound");
        visited.add(match[1]); dependencies.push(match[1]);
      }
      const hits = [];
      for (const needle of needles) {
        let offset = value.indexOf(needle), count = 0;
        while (offset >= 0 && count++ < 4) {
          hits.push({ needle, offset, snippet: value.slice(Math.max(0, offset - 650), offset + 2300) });
          offset = value.indexOf(needle, offset + needle.length);
        }
      }
      if (hits.length) records.push({ file, length: value.length, sha256: createHash("sha256").update(value).digest("hex"), hits });
    } catch (error) { if (!String(error).includes("HTTP 404")) throw error; }
  }));
}
console.log(JSON.stringify({ entryPath, inspectedPublicChunks: dependencies.length, records: records.sort((a, b) => a.file.localeCompare(b.file)) }, null, 2));
