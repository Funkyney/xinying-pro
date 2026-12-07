import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

// Source fixture only. Real renderer/preload/IPC/service, synthetic OAuth and
// protocol pages. Does not attach to, reload or stop the user's preview.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.XINYING_SMOKE_EXECUTABLE) throw Error("Installed apps are forbidden in this verifier");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-native-tools-ui-"));
const evidence = path.join(repo, "test-results", `pure-mcp-native-tools-ui-${randomUUID()}`);
fs.mkdirSync(evidence, { recursive: false });
let app, terminal;
const errors = [];
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  terminal = new Promise(resolve => app.process().once("close", (code, signal) => resolve({ code, signal })));
  await app.firstWindow();
  await app.evaluate(async () => {
    const host = globalThis.officialFixtureHost;
    const { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth");
    const { OfficialMcpTransport } = host.load("main/official-mcp/transport");
    const { OfficialRuntime } = host.load("main/official-mcp/runtime");
    const context = { context_ref: "private-original-context", project_id: "fixture-project", avp_session_id: "fixture-session", project_name: "隔离项目", mode: "capability" };
    const state = globalThis.nativeToolsFixture = { lists: [], contextReads: 0, directoryReads: 0, unexpectedTools: 0, unexpectedNames: [], duplicate: false };
    OfficialOAuth.prototype.connect = async function () {
      this.store.write({ clientId: "fixture-client", accessToken: "private-fixture-token", expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES });
    };
    OfficialRuntime.prototype.available = async () => false;
    OfficialMcpTransport.prototype.callTool = async (name, args) => {
      if (name === "get_current_context") {
        if (args.context_ref !== undefined && args.context_ref !== context.context_ref) throw Error("Wrong original context");
        state.contextReads++; return { active_context: context };
      }
      if (name === "browse_contexts") {
        state.directoryReads++;
        return { items: [{ context_ref: "fixture-directory", project_id: "fixture-project", project_name: "隔离项目",
          team_id: "fixture-team", team_name: "验收团队", space_type: "TEAM" }], page: args.page, page_size: args.page_size, total: 1, has_more: false };
      }
      state.unexpectedTools++; state.unexpectedNames.push(name); throw Error("No discovered tool or business API may execute");
    };
    OfficialMcpTransport.prototype.listTools = async cursor => {
      state.lists.push(cursor ?? null);
      if (cursor === undefined) return { tools: [{ name: "declared_conversations", description: "private-description", annotations: { readOnlyHint: true },
        inputSchema: { type: "object", properties: { project_id: { type: "string" }, context_ref: { type: "string" } } },
        outputSchema: { properties: { sessions: { type: "array", items: { properties: { session_id: { type: "string" } } } } } } }], nextCursor: "private-next-cursor" };
      if (cursor !== "private-next-cursor") throw Error("Wrong native cursor");
      return { tools: [{ name: state.duplicate ? "declared_conversations" : "another_declared_tool", inputSchema: { type: "object" } }] };
    };
    return host.initialize();
  });
  const pages = [];
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) pages.push(candidate);
  assert.equal(pages.length, 1); const page = pages[0]; page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(() => window.xinying.officialMcp.connect());
  const baseline = await page.evaluate(async () => ({ projects: await window.xinying.projects.list(), jobs: await window.xinying.jobs.list() }));
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.locator(".official-capability-inspector > summary").click();
  const beforeDiscovery = await app.evaluate(() => globalThis.nativeToolsFixture);
  assert.equal(beforeDiscovery.lists.length, 0);
  assert.equal(beforeDiscovery.directoryReads, 1, "Existing settings directory read belongs to fixture setup, not native discovery");
  await page.getByRole("button", { name: "读取 MCP 原生工具目录", exact: true }).click();
  const panel = page.locator(".official-native-tools"); await panel.waitFor();
  assert.equal(await panel.getAttribute("open"), null);
  await panel.locator(":scope > summary").click();
  await panel.locator("details > summary").filter({ hasText: "declared_conversations" }).click();
  assert.match(await panel.innerText(), /sessions\[\]\.session_id/);
  assert.match(await panel.innerText(), /1 个非公开字段名已隐藏/);
  assert.equal(await panel.locator("button").count(), 0);
  assert.doesNotMatch(await panel.innerText(), /private-|context_ref|readOnlyHint|annotations/);
  const screenshot = path.join(evidence, "native-tools.png"); await page.screenshot({ path: screenshot });
  await app.evaluate(() => { globalThis.nativeToolsFixture.duplicate = true; });
  await page.getByRole("button", { name: "读取 MCP 原生工具目录", exact: true }).click();
  await page.locator('.official-capability-inspector [role="alert"]').filter({ hasText: "分页无法核实" }).waitFor();
  assert.equal(await panel.count(), 0);
  const after = await page.evaluate(async () => ({ projects: await window.xinying.projects.list(), jobs: await window.xinying.jobs.list() }));
  assert.deepEqual(after, baseline); assert.deepEqual(errors, []);
  const state = await app.evaluate(() => globalThis.nativeToolsFixture);
  fs.writeFileSync(path.join(evidence, "fixture-calls.json"), JSON.stringify(state, null, 2), { flag: "wx" });
  assert.deepEqual(state.lists, [null, "private-next-cursor", null, "private-next-cursor"]); assert.equal(state.unexpectedTools, 0, JSON.stringify(state.unexpectedNames));
  assert.equal(state.directoryReads, beforeDiscovery.directoryReads, "Native discovery must not read another directory or change context");
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  await app.close(); const exit = await terminal; app = undefined;
  assert.deepEqual(exit, { code: 0, signal: null });
  const report = { ok: true, temporary, screenshot, sourceRendererPreloadIpcAndService: true, externalOAuthAndMcpPagesAreSynthetic: true,
    nativePagesRead: state.lists.length, completeFirstRead: true, duplicateSecondReadRejectedWithoutPartialUi: true,
    noExecutableToolButtons: true, schemasDescriptionsReferencesAndCursorsHiddenFromUi: true, originalDraftsAndJobsUnchanged: true,
    unexpectedToolExecutions: state.unexpectedTools, realNetwork: shutdown.network, subprocesses: shutdown.subprocesses,
    externalBrowsers: shutdown.externalBrowsers, sqliteReopened: shutdown.sqliteReopened, userPreviewRestarted: false,
    officialLiveToolInventoryVerified: false, nativeExit: exit };
  fs.writeFileSync(path.join(evidence, "report.json"), JSON.stringify(report, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ ...report, evidence }));
} catch (error) {
  fs.writeFileSync(path.join(evidence, "failure.json"), JSON.stringify({ message: String(error), userPreviewRestarted: false, externalPagesAreSynthetic: true }, null, 2), { flag: "wx" });
  throw error;
} finally {
  if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); await terminal; }
}
