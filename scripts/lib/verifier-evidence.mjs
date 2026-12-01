import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

/** Bind the files actually tested, not whatever happens to exist at report time. */
export function fileHashes(root, files) {
  return Object.fromEntries(files.map(file => [file, sha256(fs.readFileSync(path.join(root, file)))]));
}

export function assertFileHashes(root, before) {
  assert.deepEqual(fileHashes(root, Object.keys(before)), before, "Verifier inputs changed during execution");
}

/** Retain previous evidence and every attempt; never delete or move profiles. */
export function createAttemptArchive(root, name, identity) {
  if (!/^[a-z][a-z0-9-]*$/.test(name) || !/^[a-z0-9-]+$/.test(identity.attemptId)) throw new TypeError("Invalid verifier identity");
  const evidence = path.join(root, "test-results"), directory = path.join(evidence, `${name}-${identity.attemptId}`);
  fs.mkdirSync(evidence, { recursive: true });
  fs.mkdirSync(directory);
  const reportFile = path.join(evidence, `${name}.json`), attemptFile = path.join(evidence, `${name}-attempt.json`);
  for (const [file, previous] of [[reportFile, "previous-report.json"], [attemptFile, "previous-attempt.json"]]) {
    if (fs.existsSync(file)) fs.copyFileSync(file, path.join(directory, previous), fs.constants.COPYFILE_EXCL);
  }
  return {
    directory, reportFile, attemptFile,
    attempt(value) {
      const raw = JSON.stringify({ ...value, ...identity }, null, 2);
      fs.writeFileSync(attemptFile, raw); fs.writeFileSync(path.join(directory, "attempt.json"), raw);
    },
    report(value) {
      const raw = JSON.stringify({ ...value, ...identity }, null, 2);
      fs.writeFileSync(reportFile, raw); fs.writeFileSync(path.join(directory, "report.json"), raw);
      return sha256(raw);
    },
  };
}
