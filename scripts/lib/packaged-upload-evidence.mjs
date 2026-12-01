import assert from 'node:assert/strict';

export function validatePackagedUploadReport(result) {
  for (const key of ['ok', 'actualPackagedModules', 'byteIdenticalHostCopy', 'batchOrderAndBytesPreserved', 'promptPreserved', 'unknownSelectionNotReplayed', 'largeFallbackBlocked', 'hostClosed', 'sqliteReopened', 'sourceFilesUnchanged']) assert.equal(result[key], true, key);
  for (const [key, value] of Object.entries({ batchImages: 18, batchMiB: 134, singleVideoMiB: 51, fixtureSubmissions: 1, finalMaterialCount: 18,
    nativeSelections: 3, singleChangeEvents: 2, lostAcknowledgementDispatches: 1, lostAcknowledgementChangeEvents: 1 })) assert.equal(result[key], value, key);
  for (const key of ['genericSelections', 'hiddenSelections', 'realUploads', 'realGenerations', 'unexpectedNetwork', 'installedProfileRead', 'payloadFallbackCalls', 'largeFallbackDispatches']) assert.equal(result[key], 0, key);
  assert.equal(result.productionMainStarted, false);
  for (const name of ['main/local-file-upload', 'main/reference-upload', 'main/playwright-adapter', 'core/paths', 'core/database', 'core/service', 'shared/material-order', 'shared/generation-options']) assert.match(result.moduleHashes?.[`dist-electron/${name}.js`] ?? '', /^[a-f0-9]{64}$/, name);
  assert.match(result.moduleHashes?.['config/xinying-selectors.json'] ?? '', /^[a-f0-9]{64}$/);
}
