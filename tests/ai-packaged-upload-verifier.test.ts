import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error Local Node verifier uses ESM JavaScript, not renderer code.
import { validatePackagedUploadReport } from '../scripts/lib/packaged-upload-evidence.mjs';

const moduleHashes = Object.fromEntries(['main/local-file-upload', 'main/reference-upload', 'main/playwright-adapter', 'core/paths', 'core/database', 'core/service', 'shared/material-order', 'shared/generation-options']
  .map(name => [`dist-electron/${name}.js`, 'a'.repeat(64)]));
moduleHashes['config/xinying-selectors.json'] = 'b'.repeat(64);
const valid = () => ({ ok: true, actualPackagedModules: true, byteIdenticalHostCopy: true, batchOrderAndBytesPreserved: true, promptPreserved: true,
  unknownSelectionNotReplayed: true, largeFallbackBlocked: true, hostClosed: true, sqliteReopened: true, sourceFilesUnchanged: true,
  batchImages: 18, batchMiB: 134, singleVideoMiB: 51, fixtureSubmissions: 1, finalMaterialCount: 18, nativeSelections: 3, singleChangeEvents: 2,
  lostAcknowledgementDispatches: 1, lostAcknowledgementChangeEvents: 1, genericSelections: 0, hiddenSelections: 0, realUploads: 0, realGenerations: 0,
  unexpectedNetwork: 0, installedProfileRead: 0, payloadFallbackCalls: 0, largeFallbackDispatches: 0, productionMainStarted: false, moduleHashes });

describe('same-package large-upload evidence requires exact native handoff counts', () => {
  it('accepts the complete synthetic evidence shape', () => expect(() => validatePackagedUploadReport(valid())).not.toThrow());
  it.each([
    ['hostClosed', false], ['batchImages', 17], ['batchMiB', 50], ['finalMaterialCount', 17], ['promptPreserved', false],
    ['nativeSelections', 4], ['fixtureSubmissions', 2], ['singleChangeEvents', 3], ['lostAcknowledgementDispatches', 2],
    ['lostAcknowledgementChangeEvents', 2], ['payloadFallbackCalls', 1], ['largeFallbackDispatches', 1], ['genericSelections', 1],
    ['hiddenSelections', 1], ['realUploads', 1], ['unexpectedNetwork', 1], ['installedProfileRead', 1], ['productionMainStarted', true],
  ])('rejects insufficient or unsafe %s evidence', (key, value) => expect(() => validatePackagedUploadReport({ ...valid(), [key]: value })).toThrow());
  it('requires the actual packaged native upload and adapter module hashes', () => {
    expect(() => validatePackagedUploadReport({ ...valid(), moduleHashes: { ...moduleHashes, 'dist-electron/main/local-file-upload.js': '' } })).toThrow();
  });
});

let temporary: string;
beforeEach(() => { temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'xinying-upload-verifier-test-')); });
afterEach(() => {
  expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(temporary)).toMatch(/^xinying-upload-verifier-test-/);
  fs.rmSync(temporary, { recursive: true, force: true });
});
describe.skipIf(process.platform !== 'win32')('packaged upload verifier rejects unsafe targets before creating evidence', () => {
  const run = (args: string[]) => spawnSync(process.execPath, [path.resolve('scripts/verify-ai-packaged-upload.mjs'), ...args], {
    env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP, PATH: '' },
    cwd: temporary, windowsHide: true, encoding: 'utf8', timeout: 10_000,
  });
  it('requires an explicitly named output directory', () => {
    const result = run([]); expect(result.status).not.toBe(0); expect(result.stderr).toContain('Usage: verify-ai-packaged-upload.mjs');
    expect(fs.readdirSync(temporary)).toEqual([]);
  });
  it('rejects a production installer without running or changing it', () => {
    const name = 'Xinying-Pro-0.5.71-win-x64.exe'; fs.writeFileSync(path.join(temporary, name), 'not executable');
    const result = run([temporary]); expect(result.status).not.toBe(0); expect(result.stderr).toContain('never a production release');
    expect(fs.readdirSync(temporary)).toEqual([name]); expect(fs.readFileSync(path.join(temporary, name), 'utf8')).toBe('not executable');
  });
  it('rejects ambiguous local packages', () => {
    const names = ['Xinying-Pro-0.5.0-local.ai-client.15-win-x64.exe', 'Xinying-Pro-0.5.0-local.ai-client.16-win-x64.exe'];
    for (const name of names) fs.writeFileSync(path.join(temporary, name), 'fixture');
    const result = run([temporary]); expect(result.status).not.toBe(0); expect(fs.readdirSync(temporary).sort()).toEqual(names.sort());
  });
  it('rejects an incomplete local package before creating evidence', () => {
    const name = 'Xinying-Pro-0.5.0-local.ai-client.16-win-x64.exe'; fs.writeFileSync(path.join(temporary, name), 'not executable');
    const result = run([temporary]); expect(result.status).not.toBe(0); expect(result.stderr).toContain('ENOENT');
    expect(fs.readdirSync(temporary)).toEqual([name]);
  });
});
