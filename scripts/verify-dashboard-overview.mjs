import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { _electron as electron } from "playwright-core";
import sharp from "sharp";
import { assertFileHashes, createAttemptArchive, fileHashes } from "./lib/verifier-evidence.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-dashboard-overview-"));
const archive = createAttemptArchive(repo, "dashboard-overview", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
archive.attempt({ status: "running" });
const hashes = fileHashes(repo, ["src/renderer/DashboardPage.tsx", "src/renderer/assets/dashboard-logo-reference.png", "src/renderer/App.tsx", "src/renderer/ios27-shell.css", "scripts/verify-dashboard-overview.mjs", "scripts/fixtures/dashboard-overview.cjs", "dist/index.html",
  ...fs.readdirSync(path.join(repo, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)]);
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
const screenshots = [], checks = [];
let application, shutdown = false;
try {
  application = await electron.launch({ args: [path.join(repo, "scripts/fixtures/dashboard-overview.cjs"), repo, temporary], cwd: temporary, env });
  const page = await application.firstWindow(); page.setDefaultTimeout(12_000);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const setTheme = async theme => {
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) {
      const dock = page.getByRole("navigation", { name: "主要导航", exact: true });
      if (await dock.evaluate(node => node.classList.contains("compact"))) await dock.getByRole("button", { name: "总览", exact: true }).click();
      await dock.getByRole("button", { name: "更多", exact: true }).click();
      await page.locator(".global-nav-popover").getByRole("button", { name: theme === "dark" ? "夜间模式" : "日间模式", exact: true }).click();
      if (await page.locator(".global-nav-popover").isVisible()) await dock.getByRole("button", { name: "更多", exact: true }).click();
    }
    await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
  };
  const covers = page.locator(".dashboard-cover-grid [data-project-id]"), more = page.locator(".dashboard-spaces-more");
  await page.waitForFunction(() => document.querySelectorAll(".dashboard-cover-grid [data-project-id]").length === 8);
  assert.equal(await page.locator(".featured-project-glass, .featured-progress, .featured-continue").count(), 0);
  const ids = await covers.evaluateAll(nodes => nodes.map(node => node.dataset.projectId));
  const dimensions = [];
  // The supplied 16:9 image keeps the previous artwork's full rendered height;
  // width floors account for its slightly narrower intrinsic aspect ratio.
  for (const [theme, width, height, columns, minArtworkWidth] of [["light", 1920, 1080, 4, 940], ["light", 1440, 960, 4, 850], ["dark", 1440, 960, 4, 850], ["light", 1366, 768, 4, 590], ["dark", 1280, 720, 4, 520], ["dark", 1024, 768, 2, 590], ["light", 800, 720, 2, 500], ["light", 800, 600, 2, 320]]) {
    await page.setViewportSize({ width, height });
    await setTheme(theme);
    await page.evaluate(() => document.querySelector(".page-content").scrollTo(0, 0));
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => { const image = document.querySelector(".hero-visual img"); return image?.complete && image.naturalWidth > 0; });
    // Resizing after scrolling to More updates the native scroll timeline on
    // the next frame; measure the settled first screen, not its previous pose.
    await page.waitForFunction(() => document.querySelector(".page-content").scrollTop === 0 && Number(getComputedStyle(document.querySelector(".hero-visual img")).opacity) > .999);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const welcome = await page.locator(".dashboard-feature").evaluate(node => {
      const rect = node.getBoundingClientRect(), center = rect.x + rect.width / 2;
      const selectors = [".hero-brand-logo", "h1", ".hero-tagline", ".hero-visual", ".hero-copy h2", "#dashboard-welcome-description"];
      const items = selectors.map(selector => {
        const item = node.querySelector(selector), box = item.getBoundingClientRect(), style = getComputedStyle(item);
        return { selector, text: item.textContent, x: box.x, top: box.top, bottom: box.bottom, width: box.width,
          centerOffset: Math.abs(box.x + box.width / 2 - center), color: style.color, background: style.backgroundColor, fontSize: parseFloat(style.fontSize) };
      });
      const image = node.querySelector(".hero-visual img"), artboard = node.querySelector(".hero-artboard").getBoundingClientRect();
      const imageBox = image.getBoundingClientRect(), visual = node.querySelector(".hero-visual").getBoundingClientRect();
      const renderedImageWidth = Math.min(visual.width, visual.height * image.naturalWidth / image.naturalHeight);
      const blackCanvas = [".app-shell", ".page-content", ".dashboard-page", ".hero-artboard", ".dashboard-spaces"].map(selector => ({ selector, background: getComputedStyle(document.querySelector(selector)).backgroundColor }));
      const dockTop = Math.min(...[".global-tabbar", ".global-director-slot"].map(selector => document.querySelector(selector).getBoundingClientRect().top));
      const description = node.querySelector("#dashboard-welcome-description").getBoundingClientRect();
      return { items, top: rect.top, bottom: rect.bottom, height: rect.height, imageLoaded: image.complete && image.naturalWidth > 0,
        image: { width: image.naturalWidth, height: image.naturalHeight, fit: getComputedStyle(image).objectFit, src: image.currentSrc,
          renderedWidth: renderedImageWidth, renderedHeight: renderedImageWidth * image.naturalHeight / image.naturalWidth,
          x: imageBox.x, y: imageBox.y, boxWidth: imageBox.width, boxHeight: imageBox.height,
          mask: getComputedStyle(image).maskImage, maskComposite: getComputedStyle(image).maskComposite }, blackCanvas,
        dockTop, dockClearance: dockTop - description.bottom, scrollTop: document.querySelector(".page-content").scrollTop,
        spacesTitleColor: getComputedStyle(document.querySelector("#dashboard-spaces-title")).color,
        textAlign: getComputedStyle(node).textAlign, background: getComputedStyle(node).backgroundColor, artboard: { width: artboard.width, height: artboard.height } };
    });
    assert.equal(welcome.textAlign, "center"); assert.equal(welcome.imageLoaded, true);
    assert.equal(welcome.background, "rgb(0, 0, 0)");
    assert.ok(welcome.blackCanvas.every(item => item.background === "rgb(0, 0, 0)"), JSON.stringify(welcome.blackCanvas));
    assert.equal(welcome.spacesTitleColor, "rgb(245, 245, 247)");
    assert.equal(welcome.image.width, 2816); assert.equal(welcome.image.height, 1584); assert.equal(welcome.image.fit, "contain");
    assert.match(welcome.image.src, /dashboard-logo-reference/);
    assert.match(welcome.image.mask, /linear-gradient/); assert.equal(welcome.image.maskComposite, "intersect, intersect");
    assert.ok(Math.abs(welcome.image.boxWidth - welcome.image.renderedWidth) < 1, `Mask must follow the actual bitmap width, not the letterbox: ${JSON.stringify(welcome.image)}`);
    assert.ok(Math.abs(welcome.image.boxHeight - welcome.image.renderedHeight) < 1, `Mask must follow the actual bitmap height: ${JSON.stringify(welcome.image)}`);
    assert.ok(welcome.image.renderedWidth >= minArtworkWidth, `The logo artwork must dominate the compact supporting copy: ${JSON.stringify(welcome.image)}`);
    assert.equal(welcome.scrollTop, 0);
    assert.ok(welcome.dockClearance >= 24, `Welcome copy must start clear of dock and raised AI button: ${JSON.stringify(welcome)}`);
    assert.ok(welcome.items[3].bottom - welcome.items[3].top >= 80, "Main artwork must remain visible in short windows");
    assert.equal(await page.locator(".dashboard-feature button").count(), 0);
    assert.equal(welcome.items[1].text, "/DEASWork PRO");
    assert.ok(welcome.items[1].fontSize >= (height >= 720 ? 44 : 36));
    assert.equal(welcome.items[2].text, "心之所影，自在其中。");
    assert.equal(welcome.items[4].text, "基于心影MCP集成打造的一站式生成平台。");
    assert.equal(welcome.items[5].text, "下一部作品，从一句话开始。带上你的图片、音频、视频与想法，和 AI 导演一起，把灵感推进到成片。");
    assert.ok(welcome.items.every(item => item.centerOffset < 1 && item.top >= welcome.top && item.bottom <= welcome.bottom), JSON.stringify(welcome));
    assert.equal(await page.locator(".global-nav-popover").isVisible(), false);
    for (let index = 1; index < welcome.items.length; index++) assert.ok(welcome.items[index].top >= welcome.items[index - 1].bottom - 1);
    const heroScreenshot = path.join(archive.directory, `${theme}-${width}x${height}-welcome.png`);
    await page.locator(".dashboard-feature").screenshot({ path: heroScreenshot }); screenshots.push(heroScreenshot);
    await page.evaluate(() => document.querySelector(".page-content").scrollTo(0, 0));
    const geometry = await page.locator(".dashboard-cover-grid").evaluate(node => {
      const rect = node.getBoundingClientRect(), styles = getComputedStyle(node);
      const cards = [...node.querySelectorAll("button")].map(card => { const r = card.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
      return { columns: styles.gridTemplateColumns.split(" ").length, width: rect.width, scrollWidth: node.scrollWidth, cards, documentOverflow: document.documentElement.scrollWidth > innerWidth };
    });
    assert.equal(geometry.columns, columns); assert.equal(geometry.documentOverflow, false);
    assert.ok(geometry.scrollWidth <= geometry.width + 1); assert.ok(geometry.cards.every(card => Math.abs(card.width - geometry.cards[0].width) < 1));
    assert.equal(new Set(geometry.cards.map(card => card.y)).size, Math.ceil(8 / columns));
    const screenshot = path.join(archive.directory, `${theme}-${width}x${height}.png`); await page.screenshot({ path: screenshot }); screenshots.push(screenshot);
    const edgeSamples = [];
    for (const fraction of [.25, .5, .75]) {
      const image = welcome.image;
      for (const [edge, left, top] of [
        ["left", Math.ceil(image.x) + 1, Math.round(image.y + image.boxHeight * fraction)],
        ["right", Math.floor(image.x + image.boxWidth) - 2, Math.round(image.y + image.boxHeight * fraction)],
        ["top", Math.round(image.x + image.boxWidth * fraction), Math.ceil(image.y) + 1],
        ["bottom", Math.round(image.x + image.boxWidth * fraction), Math.floor(image.y + image.boxHeight) - 2],
      ]) {
        const pixel = [...await sharp(screenshot).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()];
        assert.ok(Math.max(...pixel) <= 2, `Artwork ${edge} must blend into black at ${width}x${height}: ${pixel}`);
        edgeSamples.push({ edge, fraction, pixel });
      }
    }
    welcome.image.edgeSamples = edgeSamples;
    for (const left of [0, width - 24]) {
      const pixel = await sharp(screenshot).extract({ left, top: Math.floor(height / 2), width: 1, height: 1 }).removeAlpha().raw().toBuffer();
      assert.deepEqual([...pixel], [0, 0, 0], "Overview outer canvas must not leave a white margin");
    }
    dimensions.push({ theme, width, height, geometry, welcome });
    await more.scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const position = await more.evaluate(node => { const button = node.getBoundingClientRect(), last = document.querySelector(".dashboard-cover-grid li:last-child").getBoundingClientRect();
      const dockTop = Math.min(...[".global-tabbar", ".global-director-slot"].map(selector => document.querySelector(selector).getBoundingClientRect().top));
      const style = getComputedStyle(node); return { bottom: button.bottom, top: button.top, lastBottom: last.bottom, dockTop, color: style.color, background: style.backgroundColor, opacity: style.opacity }; });
    assert.ok(position.top >= position.lastBottom); assert.ok(position.bottom < position.dockTop);
    assert.notEqual(position.color, position.background); assert.equal(position.opacity, "1"); dimensions.at(-1).more = position;
    const footerScreenshot = path.join(archive.directory, `${theme}-${width}x${height}-more.png`); await page.screenshot({ path: footerScreenshot }); screenshots.push(footerScreenshot);
  }
  checks.push("compiled renderer: no continue/progress bar; equal-width 4-column light / 2-column dark grid; More below all 8 covers and above floating navigation");
  checks.push("user-supplied light-trail logo replaces PRO artwork, contained without cropping; centered gold brand logo and exact approved copy, no extra hero buttons/toggles");
  checks.push("logo-first visual hierarchy: large uncropped artwork at 1920x1080 through 800x600; compact brand and two-line introduction retain all approved text");
  checks.push("continuous black canvas includes outer margins and creative spaces in both themes; first-screen copy clears dock and raised AI button by at least 24px at every tested viewport, including 800x600");
  assert.equal(createHash("sha256").update(fs.readFileSync(path.join(repo, "src/renderer/assets/dashboard-logo-reference.png"))).digest("hex"), "362ddefd73d57d3da8c1467fbf2e0f0f7a8e8ff4aa44d34b6660715ebf37f055");
  await page.setViewportSize({ width: 1440, height: 960 });
  await setTheme("light");
  await page.evaluate(() => document.querySelector(".page-content").scrollTo(0, 0));
  await page.evaluate(() => Promise.all(document.querySelector(".page-stage").getAnimations().map(animation => animation.finished)));
  const artboardScreenshot = path.join(archive.directory, "pro-welcome.png");
  await page.locator(".hero-artboard").screenshot({ path: artboardScreenshot, animations: "disabled" }); screenshots.push(artboardScreenshot);
  checks.push("light-trail logo asset SHA-256 matches user original exactly; no generated replacement, recoloring or source crop");
  const logo = page.locator(".hero-visual img");
  // Freeze the decorative scroll presentation for an exact before/after pixel
  // comparison, independently of screenshot animation fast-forward/resume.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".hero-visual img")).animationName === "none");
  const feathered = await logo.screenshot();
  const previousLogoStyle = await logo.getAttribute("style");
  let unmasked;
  try {
    await logo.evaluate(node => { node.style.setProperty("-webkit-mask-image", "none"); node.style.setProperty("mask-image", "none"); });
    unmasked = await logo.screenshot();
  } finally {
    await logo.evaluate((node, value) => { if (value === null) node.removeAttribute("style"); else node.setAttribute("style", value); }, previousLogoStyle);
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
  const { width: artworkWidth, height: artworkHeight } = await sharp(feathered).metadata();
  const core = { left: Math.ceil(artworkWidth * .14), top: Math.ceil(artworkHeight * .11), width: Math.floor(artworkWidth * .72), height: Math.floor(artworkHeight * .82) };
  const featheredCore = await sharp(feathered).extract(core).raw().toBuffer();
  const originalCore = await sharp(unmasked).extract(core).raw().toBuffer();
  assert.equal(featheredCore.equals(originalCore), true, "The central logo's brightness and detail must remain pixel-identical with feathering enabled");
  checks.push("four-sided feathering blends all sampled image edges into black across every viewport; actual contained bitmap bounds prevent letterbox seams; central logo pixels remain identical to the unmasked original");
  // Exercise the real wheel, not an artificial animation flag. Only the
  // decorative image moves; text and actionable project cards stay readable.
  const scrollPresentation = () => page.locator(".hero-visual img").evaluate(node => {
    const style = getComputedStyle(node), matrix = new DOMMatrixReadOnly(style.transform);
    return { opacity: Number(style.opacity), scale: matrix.a, offset: matrix.m42, animation: style.animationName,
      scrollTop: document.querySelector(".page-content").scrollTop,
      cardOpacity: getComputedStyle(document.querySelector(".dashboard-cover-card")).opacity,
      copyTransform: getComputedStyle(document.querySelector(".hero-copy")).transform };
  });
  assert.equal(await page.evaluate(() => CSS.supports("animation-timeline", "scroll()")), true);
  await page.evaluate(() => document.querySelector(".page-content").scrollTo(0, 0));
  await page.waitForFunction(() => Number(getComputedStyle(document.querySelector(".hero-visual img")).opacity) > .999);
  const scrollStart = await scrollPresentation();
  await page.mouse.move(40, 200); await page.mouse.wheel(0, 180);
  await page.waitForFunction(() => document.querySelector(".page-content").scrollTop >= 100 && Number(getComputedStyle(document.querySelector(".hero-visual img")).opacity) < .99);
  const scrollMiddle = await scrollPresentation();
  assert.equal(scrollMiddle.animation, "dashboard-pro-scroll");
  assert.ok(scrollMiddle.offset > 0 && scrollMiddle.scale < 1 && scrollMiddle.opacity > .56);
  assert.equal(scrollMiddle.cardOpacity, "1"); assert.equal(scrollMiddle.copyTransform, "none");
  const scrollScreenshot = path.join(archive.directory, "pro-welcome-wheel.png"); await page.screenshot({ path: scrollScreenshot }); screenshots.push(scrollScreenshot);
  await page.mouse.wheel(0, -180);
  await page.waitForFunction(() => document.querySelector(".page-content").scrollTop === 0 && Number(getComputedStyle(document.querySelector(".hero-visual img")).opacity) > .999);
  const scrollReversed = await scrollPresentation();
  assert.equal(scrollReversed.scale, 1); assert.equal(scrollReversed.offset, 0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.wheel(0, 180);
  await page.waitForFunction(() => document.querySelector(".page-content").scrollTop >= 100);
  const reducedScroll = await scrollPresentation();
  assert.equal(reducedScroll.animation, "none"); assert.equal(reducedScroll.opacity, 1); assert.equal(reducedScroll.scale, 1); assert.equal(reducedScroll.offset, 0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => document.querySelector(".page-content").scrollTo(0, 0));
  checks.push("real wheel: native scroll drives PRO-only parallax/fade, reverses exactly, leaves copy/cards static; reduced-motion retains fully visible static artwork without disabling scroll");
  await more.click(); await page.waitForFunction(() => document.querySelectorAll(".dashboard-cover-grid [data-project-id]").length === 16);
  assert.deepEqual((await covers.evaluateAll(nodes => nodes.map(node => node.dataset.projectId))).slice(0, 8), ids);
  const keyboardMore = page.locator(".dashboard-spaces-more"); await keyboardMore.focus(); await keyboardMore.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll(".dashboard-cover-grid [data-project-id]").length === 19);
  assert.equal(await more.count(), 0);
  const allIds = await covers.evaluateAll(nodes => nodes.map(node => node.dataset.projectId)); assert.equal(new Set(allIds).size, 19);
  assert.equal(await covers.nth(16).evaluate(node => node === document.activeElement), true);
  assert.equal(await page.getByRole("status").textContent(), "已显示 19 / 19");
  checks.push("mouse and keyboard expansion: 8 → 16 → 19; no duplicates, stable first page, final keyboard focus on first newly revealed cover");
  await page.locator(".dashboard-section-heading button").click(); await page.locator(".platform-projects-page").waitFor();
  const management = await page.locator(".platform-project-card strong").allTextContents(); assert.equal(management.length, 20);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
  assert.equal(await page.locator(".app-shell-dashboard, .page-content-dashboard").count(), 0);
  assert.equal(await page.locator(".app-shell").evaluate(node => getComputedStyle(node).backgroundColor), "rgb(242, 242, 247)");
  checks.push("leaving overview restores normal light app canvas without switching theme");
  await page.locator(".platform-context-button").click(); await page.locator(".project-target-picker[open]").waitFor();
  const picker = await page.locator(".project-target-projects .project-conversation-item strong").allTextContents();
  assert.deepEqual(picker, management); await page.getByRole("button", { name: "关闭项目与对话选择", exact: true }).click();
  checks.push("all-projects shortcut uses existing management route; management and topbar selector show the identical official project directory (20), independently of local recent drafts (19)");
  const stats = await application.evaluate(() => globalThis.fixture.stats());
  assert.deepEqual({ network: stats.network, subprocesses: stats.subprocesses, bindings: stats.bindings, jobs: stats.jobs, unchanged: stats.unchanged }, { network: 0, subprocesses: 0, bindings: 0, jobs: 0, unchanged: true });
  assert.deepEqual(errors, []); assertFileHashes(repo, hashes);
  const integrity = await application.evaluate(() => globalThis.fixture.shutdown()); shutdown = true; assert.equal(integrity, "ok");
  archive.report({ ok: true, scope: "compiled renderer + sandbox preload + production IPC/core with synthetic SQLite; no live profile/account/model", hashes, checks, dimensions,
    scrollMotion: { scrollStart, scrollMiddle, scrollReversed, reducedScroll }, screenshots, stats, errors, integrity });
  archive.attempt({ status: "passed" }); process.stdout.write(`${JSON.stringify({ ok: true, checks, screenshots, evidence: archive.reportFile }, null, 2)}\n`);
} catch (error) {
  if (application) { const page = await application.firstWindow().catch(() => null); await page?.screenshot({ path: path.join(archive.directory, "failure.png") }).catch(() => undefined); }
  archive.attempt({ status: "failed", error: error instanceof Error ? error.message : String(error) }); throw error;
} finally {
  if (application) { if (!shutdown) await application.evaluate(() => globalThis.fixture?.shutdown()).catch(() => undefined); await application.close(); }
}
