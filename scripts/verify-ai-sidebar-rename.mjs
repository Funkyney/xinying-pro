import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'xinying-sidebar-rename-'));
fs.mkdirSync(path.join(temporary, 'content'));
const evidence = path.join(repo, 'test-results', `ai-sidebar-rename-${Date.now()}`);
fs.mkdirSync(path.dirname(evidence), { recursive: true });
fs.mkdirSync(evidence);
const env = { PATH: '', XINYING_DISABLE_AUTO_UPDATE: '1' };
for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'DISPLAY', 'XAUTHORITY']) if (process.env[name]) env[name] = process.env[name];
let app, page, shutdown = false;
try {
  app = await electron.launch({ args: [path.join(repo, 'scripts/fixtures/ai-conversation-history.cjs'), repo, temporary], cwd: temporary, env });
  page = await app.firstWindow(); page.setDefaultTimeout(12000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const feature = await app.evaluate(() => globalThis.fixture.prepareDirectorFeatures());
  const before = await app.evaluate(() => globalThis.fixture.stats());
  await page.evaluate(id => { localStorage.setItem('xinying:ai-conversation', id); localStorage.setItem('xinying:ai-history-collapsed', 'false'); }, feature.id);
  const enter = async () => {
    await page.getByRole('navigation', { name: '工作空间导航', exact: true }).getByRole('button', { name: 'AI 导演', exact: true }).click();
    await page.getByRole('textbox', { name: '给 AI 导演的消息', exact: true }).waitFor();
  };
  await enter();
  const conversationMenu = page.locator('summary[aria-label="管理对话：JIN · 演唱企划"]');
  // Floating history reveals its pointer controls on normal row hover/focus.
  // Keep Playwright's real hit testing rather than forcing a hidden control.
  await page.locator('.ai-conversation-row').filter({ has: conversationMenu }).hover();
  await conversationMenu.click();
  await page.getByRole('button', { name: '重命名', exact: true }).click();
  const input = page.locator('#ai-history-conversation-name');
  assert.equal(await input.inputValue(), 'JIN · 演唱企划');
  assert.equal(await input.evaluate(node => node === document.activeElement && node.selectionStart === 0 && node.selectionEnd === node.value.length), true);
  const screenshots = [];
  for (const [width, height] of [[1440, 1000], [1120, 760]]) {
    await page.setViewportSize({ width, height });
    // Linux/Xvfb can acknowledge the viewport before React has handled its
    // resize event. Let layout and the responsive collapse settle first.
    await page.waitForFunction(value => innerWidth === value, width);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    // The production layout intentionally collapses history below 1190px.
    // Reopen it through its normal control before checking the editor.
    const historyToggle = page.getByRole('button', { name: '对话历史', exact: true });
    if (await historyToggle.getAttribute('aria-expanded') !== 'true') await historyToggle.click();
    await page.locator('#ai-history-conversation-rename').waitFor({ state: 'visible' });
    for (const theme of ['light', 'dark']) {
      if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
        await page.getByRole('button', { name: theme === 'dark' ? '切换夜间模式' : '切换日间模式', exact: true }).click();
      }
      const form = page.locator('#ai-history-conversation-rename');
      if (await historyToggle.getAttribute('aria-expanded') !== 'true') await historyToggle.click();
      await form.waitFor({ state: 'visible' });
      await form.scrollIntoViewIfNeeded();
      const geometry = await form.evaluate(node => { const box = node.getBoundingClientRect(); return { x: box.x, right: box.right, y: box.y, bottom: box.bottom, overflow: node.scrollWidth > node.clientWidth + 1 }; });
      assert.ok(geometry.x >= 0 && geometry.right <= width && geometry.y >= 0 && geometry.bottom <= height && !geometry.overflow, JSON.stringify(geometry));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      const screenshot = path.join(evidence, `rename-${width}-${theme}.png`);
      await page.screenshot({ path: screenshot, animations: 'disabled' }); screenshots.push(screenshot);
    }
  }
  await input.fill('  JIN · 正式演唱镜头  '); await input.press('Enter');
  await page.locator('#ai-history-conversation-rename').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('[title="重命名导演对话"]')?.textContent === 'JIN · 正式演唱镜头');
  assert.equal(await page.getByRole('textbox', { name: '给 AI 导演的消息', exact: true }).inputValue(), before.old.conversation.draft);
  const organized = await page.evaluate(async ({ id, groupId }) => (await window.xinying.ai.conversationHistory({ groupId })).items.find(row => row.id === id), feature);
  assert.deepEqual([organized.groupId, organized.pinned, organized.status, organized.color], [feature.groupId, true, 'working', 'purple']);
  const after = await app.evaluate(() => globalThis.fixture.stats());
  assert.deepEqual(after.old.messages, before.old.messages); assert.deepEqual(after.old.generationPlan, before.old.generationPlan);
  assert.deepEqual(after.old.conversation.workspace, before.old.conversation.workspace); assert.deepEqual(after.workbench, before.workbench);
  assert.equal(after.old.conversation.id, before.old.conversation.id); assert.equal(after.otherRowsUnchanged, true);
  for (const name of ['jobs', 'network', 'subprocesses', 'confirmations']) assert.equal(after[name], 0);
  await page.reload(); await enter();
  await page.waitForFunction(() => document.querySelector('[title="重命名导演对话"]')?.textContent === 'JIN · 正式演唱镜头');
  const reopened = await app.evaluate(() => globalThis.fixture.shutdown()); shutdown = true;
  assert.equal(reopened.old.conversation.title, 'JIN · 正式演唱镜头'); assert.equal(reopened.integrity, 'ok');
  assert.deepEqual(errors, []); await app.close(); app = undefined;
  const report = { ok: true, temporary, evidence, screenshots, actualRendererPreloadIpcAndSqlite: true,
    sidebarMenuRename: true, enterSavesTrimmedTitle: true, groupPinStatusAndColorPreserved: true,
    currentDraftMessagesAndPlanPreserved: true, otherConversationsUnchanged: true, reloadAndSqliteReopenVerified: true,
    realNetwork: 0, paidGenerations: 0, productionProfileRead: false };
  fs.writeFileSync(path.join(evidence, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} catch (error) {
  if (page && !page.isClosed()) {
    const diagnostic = await page.evaluate(() => ({ width: innerWidth, height: innerHeight,
      sidebarHidden: document.querySelector('#ai-conversation-history')?.hidden,
      historyExpanded: document.querySelector('[aria-label="对话历史"]')?.getAttribute('aria-expanded'),
      editorPresent: Boolean(document.querySelector('#ai-history-conversation-rename')),
      editorVisible: document.querySelector('#ai-history-conversation-rename')?.checkVisibility() })).catch(() => null);
    console.error(JSON.stringify({ syntheticSidebarRenameFailure: diagnostic }));
  }
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(evidence, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) { if (!shutdown) await app.evaluate(() => globalThis.fixture?.shutdown()).catch(() => {}); await app.close().catch(() => {}); }
}
