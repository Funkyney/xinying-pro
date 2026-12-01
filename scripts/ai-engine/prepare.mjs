import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { sources, inspectArchive, writeBundle, verifyResources, paths } = require("./bundle.cjs");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
if (process.argv.length !== 2) throw Error("No arbitrary package versions, URLs or output paths are accepted");
const { downloads, output } = paths(repo);
fs.mkdirSync(downloads, { recursive: true });
if (fs.existsSync(output)) {
  console.log(JSON.stringify({ verified: await verifyResources(repo, output), executed: false }));
} else {
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const stage = fs.mkdtempSync(path.join(path.dirname(output), ".staging-"));
  fs.chmodSync(stage, 0o755);
  for (const source of sources(repo)) {
    const file = path.join(downloads, source.archive);
    if (!fs.existsSync(file)) {
      const response = await fetch(source.url, { redirect: "error", signal: AbortSignal.timeout(120_000) });
      if (!response.ok || !response.body) throw Error(`Codex download failed: ${response.status}`);
      const chunks = []; let length = 0;
      for await (const chunk of response.body) { length += chunk.length; if (length > 200 * 1024 * 1024) throw Error("Codex download exceeds limit"); chunks.push(chunk); }
      const bytes = Buffer.concat(chunks); await inspectArchive(bytes, source);
      fs.writeFileSync(file, bytes, { flag: "wx" });
    }
    const plan = await inspectArchive(fs.readFileSync(file), source);
    writeBundle(path.join(stage, source.target), plan);
  }
  await verifyResources(repo, stage);
  if (fs.existsSync(output)) throw Error("Codex output appeared during preparation; existing output preserved");
  fs.renameSync(stage, output);
  console.log(JSON.stringify({ verified: await verifyResources(repo, output), executed: false }));
}
