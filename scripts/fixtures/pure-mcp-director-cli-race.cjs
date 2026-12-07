const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const repo = path.resolve(__dirname, "../.."), temporary = process.env.XINYING_DATA_DIR;
assert.ok(temporary && path.isAbsolute(temporary)); assert.match(path.basename(temporary), /^xinying-director-cli-/);
const { XinyingService } = require(path.join(repo, "dist-electron/core/service.js"));
const { XinyingDatabase } = require(path.join(repo, "dist-electron/core/database.js"));
const { directorManifestDigest } = require(path.join(repo, "dist-electron/core/director-batch.js"));
const { manualSnapshotDigest } = require(path.join(repo, "dist-electron/core/generation-snapshot.js"));
const original = XinyingService.prototype.prepareDirectorRun; let injected = false;
XinyingService.prototype.prepareDirectorRun = function(manifest, options) {
  if (!injected) {
    injected = true;
    const requestId = process.argv[process.argv.indexOf("--request-id") + 1]; assert.ok(requestId);
    const database = new XinyingDatabase(this.paths.databasePath), other = new XinyingService(database, this.paths);
    try {
      const prepared = other.prepareDirectorRun(manifest);
      const batch = other.submitGenerationBatch(manifest.projectId, manifest.count, requestId, manifest.execution, {
        inputDigest: directorManifestDigest(manifest, manifest.count), snapshotDigest: manualSnapshotDigest(prepared.preview),
        summary: { materialRouting: null, authorization: { required: 0, reused: 0, jobs: [] },
          mapping: { materialCount: prepared.materialCount, orderedLabels: prepared.preview.orderedLabels } },
      });
      const prompt = "CLI竞态赢家入队后保留的草稿"; other.updateProject(manifest.projectId, { prompt });
      fs.writeFileSync(path.join(temporary, "cli-race-evidence.json"), JSON.stringify({ batchId: batch.batchId, jobIds: batch.jobs.map(job => job.id), prompt }));
    } finally { database.close(); }
  }
  return original.call(this, manifest, options);
};
