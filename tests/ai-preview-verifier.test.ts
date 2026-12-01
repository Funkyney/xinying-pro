import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.resolve("scripts/verify-ai-preview.mjs");
const compactionScript = path.resolve("scripts/verify-ai-packaged-context-compaction.mjs");
const contentScript = path.resolve("scripts/verify-ai-preview-content.mjs");
let temporary: string;
beforeEach(() => { temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-preview-verifier-")); });
afterEach(() => {
  expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir()));
  expect(path.basename(temporary)).toMatch(/^xinying-ai-preview-verifier-/);
  fs.rmSync(temporary, { recursive: true, force: true });
});
const run = (args: string[], entry = script) => {
  const env: NodeJS.ProcessEnv = { PATH: "" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  return spawnSync(process.execPath, [entry, ...args], { cwd: temporary, env, encoding: "utf8", windowsHide: true, timeout: 10_000 });
};

describe.skipIf(process.platform !== "win32")("local preview acceptance CLI rejects unsafe or ambiguous inputs before launching anything", () => {
  it("requires an explicitly named output directory", () => {
    const result = run([]);
    expect(result.status).not.toBe(0); expect(result.stderr).toContain("Usage: verify-ai-preview.mjs");
    expect(fs.readdirSync(temporary)).toEqual([]);
  });
  it("rejects a production installer without executing or modifying it", () => {
    const file = path.join(temporary, "Xinying-Pro-0.5.71-win-x64.exe"); fs.writeFileSync(file, "not an executable");
    const result = run([temporary]);
    expect(result.status).not.toBe(0); expect(result.stderr).toContain("never a production release");
    expect(fs.readdirSync(temporary)).toEqual([path.basename(file)]); expect(fs.readFileSync(file, "utf8")).toBe("not an executable");
  });
  it("rejects multiple preview installers instead of picking the newest", () => {
    const names = ["Xinying-Pro-0.5.0-local.ai-client.2-win-x64.exe", "Xinying-Pro-0.5.0-local.ai-client.3-win-x64.exe"];
    for (const name of names) fs.writeFileSync(path.join(temporary, name), "fixture");
    const result = run([temporary]);
    expect(result.status).not.toBe(0); expect(result.stderr).toContain("Require one explicit local AI preview installer");
    expect(fs.readdirSync(temporary).sort()).toEqual(names.sort());
  });
  it("rejects an incomplete preview before creating a verified manifest", () => {
    const name = "Xinying-Pro-0.5.0-local.ai-client.3-win-x64.exe"; fs.writeFileSync(path.join(temporary, name), "fixture");
    const result = run([temporary]);
    expect(result.status).not.toBe(0); expect(result.stderr).toContain("ENOENT");
    expect(fs.readdirSync(temporary)).toEqual([name]);
  });
});

describe.skipIf(process.platform !== "win32")("packaged context compaction verifier rejects inputs before executing a binary", () => {
  it("requires one explicit output directory", () => {
    const result = run([], compactionScript);
    expect(result.status).not.toBe(0); expect(result.stderr).toContain("Usage: verify-ai-packaged-context-compaction.mjs");
    expect(fs.readdirSync(temporary)).toEqual([]);
  });
  it("rejects a production installer without executing it", () => {
    const name = "Xinying-Pro-0.5.71-win-x64.exe"; fs.writeFileSync(path.join(temporary, name), "not executable");
    const result = run([temporary], compactionScript);
    expect(result.status).not.toBe(0); expect(result.stderr).toContain("never a production release");
    expect(fs.readdirSync(temporary)).toEqual([name]); expect(fs.readFileSync(path.join(temporary, name), "utf8")).toBe("not executable");
  });
  it("rejects ambiguous local previews", () => {
    const names = ["Xinying-Pro-0.5.0-local.ai-client.14-win-x64.exe", "Xinying-Pro-0.5.0-local.ai-client.15-win-x64.exe"];
    for (const name of names) fs.writeFileSync(path.join(temporary, name), "fixture");
    const result = run([temporary], compactionScript);
    expect(result.status).not.toBe(0); expect(result.stderr).toContain("Require one explicit local AI preview installer");
    expect(fs.readdirSync(temporary).sort()).toEqual(names.sort());
  });
  it("rejects a missing unpacked executable before creating evidence", () => {
    const name = "Xinying-Pro-0.5.0-local.ai-client.15-win-x64.exe"; fs.writeFileSync(path.join(temporary, name), "fixture");
    const result = run([temporary], compactionScript);
    expect(result.status).not.toBe(0); expect(result.stderr).toContain("ENOENT");
    expect(fs.readdirSync(temporary)).toEqual([name]);
  });
});

describe.skipIf(process.platform !== "win32")("packaged content and recovery verifier rejects inputs before executing a binary", () => {
  it("requires an explicit output directory", () => {
    const result = run([], contentScript);
    expect(result.status).not.toBe(0); expect(result.stderr).toContain("Usage: verify-ai-preview-content.mjs");
    expect(fs.readdirSync(temporary)).toEqual([]);
  });
  it("rejects a production installer before creating evidence", () => {
    const name = "Xinying-Pro-0.5.71-win-x64.exe"; fs.writeFileSync(path.join(temporary, name), "not executable");
    const result = run([temporary], contentScript);
    expect(result.status).not.toBe(0); expect(fs.readdirSync(temporary)).toEqual([name]);
    expect(fs.readFileSync(path.join(temporary, name), "utf8")).toBe("not executable");
  });
  it("rejects ambiguous previews before creating evidence", () => {
    const names = ["Xinying-Pro-0.5.0-local.ai-client.15-win-x64.exe", "Xinying-Pro-0.5.0-local.ai-client.16-win-x64.exe"];
    for (const name of names) fs.writeFileSync(path.join(temporary, name), "fixture");
    const result = run([temporary], contentScript);
    expect(result.status).not.toBe(0); expect(fs.readdirSync(temporary).sort()).toEqual(names.sort());
  });
  it("rejects a missing unpacked executable without executing the installer", () => {
    const name = "Xinying-Pro-0.5.0-local.ai-client.16-win-x64.exe"; fs.writeFileSync(path.join(temporary, name), "not executable");
    const result = run([temporary], contentScript);
    expect(result.status).not.toBe(0); expect(result.stderr).toContain("ENOENT");
    expect(fs.readdirSync(temporary)).toEqual([name]); expect(fs.readFileSync(path.join(temporary, name), "utf8")).toBe("not executable");
  });
  it("executes recovery from ASAR against fresh synthetic SQLite without a repository require fallback", () => {
    const fixture = fs.readFileSync(path.resolve("scripts/fixtures/ai-preview-content.cjs"), "utf8");
    expect(fixture).toContain("async function verifyPackagedContextRecovery()");
    expect(fixture).toContain("require(path.join(asar, 'dist-electron/main/official-mcp/service.js'))");
    expect(fixture).toContain("require(path.join(asar, 'dist-electron/core/database.js'))");
    expect(fixture).not.toMatch(/require\(path\.join\(root,/);
    expect(fixture).toContain("await assert.rejects(mismatch.restore(), { code: 'OFFICIAL_CONTEXT_MISMATCH' })");
    expect(fixture).toContain("await assert.rejects(success.restore(), { code: 'OFFICIAL_CONTEXT_RECOVERY_CHANGED' })");
    expect(fixture).toContain("const reopened = new XinyingDatabase(file)");
    expect(fixture).toContain("globalThis.fetch = async () => { throw Error('NO NETWORK'); }");
  });
});
