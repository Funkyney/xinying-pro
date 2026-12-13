import fs from "node:fs";
import path from "node:path";
import { BrowserWindow, WebContentsView, app, session, shell, type WebContents } from "electron";
import type { PlatformAutomationState, PlatformViewBounds } from "../shared/contracts";
import type { SelectorPack } from "./selector-pack";
import { classifyPlatformNavigation } from "./platform-navigation";
import { AsyncOperationQueue } from "./async-operation-queue";
import { backgroundAutomationBounds } from "./platform-layout";
import { webGenerationUrl } from "./web-generation-url";
import { websiteHistoryRequestScript, type WebsiteHistoryQuery } from "./website-history-bridge";
import { accountTaskListScript, type AccountTaskListRequest } from "./account-task-bridge";
import { AppError } from "../core/errors";

const ALLOWED_HOSTS = [
  "blueaivideo.com",
  "feishu.cn",
  "larksuite.com",
  "byteimg.com",
  "bytedance.com",
];

function isAllowedUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:") return false;
    return ALLOWED_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const protocol = new URL(rawUrl).protocol;
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

export class PlatformViewManager {
  private optionalView: WebContentsView | null = null;
  private destroyed = false;
  private visible = false;
  private automationDepth = 0;
  private readonly automationQueue = new AsyncOperationQueue();
  private pendingAutomationCount = 0;
  private automationState: PlatformAutomationState = {
    phase: "idle",
    label: "",
    detail: "",
    pendingCount: 0,
    current: null,
    total: null,
    startedAt: null,
  };
  private loginFlowActive = false;
  private loginChallengeObserved = false;
  private completingLogin = false;
  private readonly loginWindows = new Set<BrowserWindow>();
  private bounds: PlatformViewBounds = { x: 272, y: 84, width: 900, height: 650 };
  private pendingDownload: {
    outputDirectory: string;
    prefix: string;
    resolve: (filePath: string) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  } | null = null;

  constructor(
    private readonly window: BrowserWindow,
    private readonly selectors: SelectorPack,
    private readonly onLoginCompleted?: () => void,
    private readonly onAutomationStateChanged?: (state: PlatformAutomationState) => void,
  ) {}

  /** The website is an optional, user-opened tool, not a hidden prerequisite
   * for the official MCP client. Do not start its session, renderer or network
   * merely because the app opened or changed a native page. */
  get view(): WebContentsView {
    if (this.destroyed) throw new Error("心影原网页已关闭");
    if (this.optionalView) return this.optionalView;
    const view = new WebContentsView({
      webPreferences: {
        partition: "persist:xinying-platform",
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });
    this.optionalView = view;
    this.window.contentView.addChildView(view);
    view.setVisible(false);
    this.configureSecurity();
    this.observeLoginNavigation(view.webContents);
    return view;
  }

  private configureSecurity(): void {
    const platformSession = session.fromPartition("persist:xinying-platform");
    platformSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    platformSession.on("will-download", (_event, item) => {
      const safeName = path.basename(item.getFilename()).replace(/[<>:"/\\|?*]+/g, "-");
      const pending = this.pendingDownload;
      if (!pending) {
        item.setSavePath(path.join(app.getPath("downloads"), safeName));
        return;
      }
      this.pendingDownload = null;
      const safePrefix = path.basename(pending.prefix).replace(/[<>:"/\\|?*]+/g, "-");
      const target = path.join(pending.outputDirectory, `${safePrefix}-${safeName}`);
      fs.mkdirSync(pending.outputDirectory, { recursive: true });
      item.setSavePath(target);
      item.once("done", (_doneEvent, state) => {
        clearTimeout(pending.timer);
        if (state === "completed") pending.resolve(target);
        else pending.reject(new Error(`心影下载未完成：${state}`));
      });
    });

    this.view.webContents.setWindowOpenHandler(({ url }) => {
      if (isAllowedUrl(url)) {
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            width: 1080,
            height: 760,
            autoHideMenuBar: true,
            title: "飞书登录 · 心影Pro",
            webPreferences: {
              partition: "persist:xinying-platform",
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
            },
          },
        };
      }
      if (isSafeExternalUrl(url)) void shell.openExternal(url);
      return { action: "deny" };
    });

    this.view.webContents.on("did-create-window", (childWindow, details) => {
      const kind = classifyPlatformNavigation(details.url, this.selectors.authenticatedUrlPatterns);
      if (!this.loginFlowActive && kind !== "login" && kind !== "auth-provider") return;
      this.loginWindows.add(childWindow);
      childWindow.on("closed", () => this.loginWindows.delete(childWindow));
      childWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (isSafeExternalUrl(url)) void shell.openExternal(url);
        return { action: "deny" };
      });
      childWindow.webContents.on("will-navigate", (event, url) => {
        if (isAllowedUrl(url)) return;
        event.preventDefault();
        if (isSafeExternalUrl(url)) void shell.openExternal(url);
      });
      this.observeLoginNavigation(childWindow.webContents);
    });

    this.view.webContents.on("will-navigate", (event, url) => {
      if (!isAllowedUrl(url)) event.preventDefault();
    });
  }

  private observeLoginNavigation(contents: WebContents): void {
    const inspect = (url: string) => {
      if (!this.loginFlowActive) return;
      const kind = classifyPlatformNavigation(url, this.selectors.authenticatedUrlPatterns);
      if (kind === "login" || kind === "auth-provider") this.loginChallengeObserved = true;
      if (kind === "authenticated" && this.loginChallengeObserved) {
        void this.completeLogin(contents);
      }
    };
    contents.on("did-navigate", (_event, url) => inspect(url));
    contents.on("did-redirect-navigation", (_event, url) => inspect(url));
    contents.on("did-navigate-in-page", (_event, url) => inspect(url));
    contents.on("did-finish-load", () => inspect(contents.getURL()));
  }

  private closeLoginWindows(): void {
    for (const loginWindow of this.loginWindows) {
      if (!loginWindow.isDestroyed()) loginWindow.close();
    }
    this.loginWindows.clear();
  }

  private async completeLogin(source: WebContents): Promise<void> {
    if (!this.loginFlowActive || this.completingLogin) return;
    this.loginFlowActive = false;
    this.completingLogin = true;
    this.hide();
    try {
      if (source !== this.view.webContents && !this.view.webContents.isDestroyed()) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        await this.view.webContents.loadURL(this.selectors.baseUrl);
      }
    } catch {
      // The authenticated popup is already authoritative; a background home refresh can be retried later.
    } finally {
      this.closeLoginWindows();
      if (!this.window.isDestroyed()) {
        this.window.show();
        this.window.focus();
      }
      this.onLoginCompleted?.();
      this.completingLogin = false;
    }
  }

  cancelLogin(): void {
    this.loginFlowActive = false;
    this.loginChallengeObserved = false;
    this.completingLogin = false;
    this.closeLoginWindows();
  }

  show(): void {
    const contents = this.view.webContents;
    if (!contents.getURL() || contents.getURL() === "about:blank") {
      // A manual visibility action still opens the original site. Handle a
      // failed navigation locally; it must not become an unhandled rejection.
      void contents.loadURL(this.selectors.baseUrl).catch(() => undefined);
    }
    this.visible = true;
    this.syncVisibility();
  }

  isVisible(): boolean {
    return this.visible;
  }

  hide(): void {
    this.visible = false;
    this.syncVisibility();
  }

  setBounds(bounds: PlatformViewBounds): void {
    this.bounds = {
      x: Math.max(0, Math.round(bounds.x)),
      y: Math.max(0, Math.round(bounds.y)),
      width: Math.max(320, Math.round(bounds.width)),
      height: Math.max(240, Math.round(bounds.height)),
    };
    if (this.visible && this.automationDepth === 0) this.view.setBounds(this.bounds);
  }

  getAutomationState(): PlatformAutomationState {
    return { ...this.automationState };
  }

  reportAutomationProgress(detail: string, current: number | null = null, total: number | null = null): void {
    if (this.automationState.phase !== "running") return;
    this.setAutomationState({ ...this.automationState, detail, current, total });
  }

  private setAutomationState(state: PlatformAutomationState): void {
    this.automationState = state;
    this.onAutomationStateChanged?.({ ...state });
  }

  async withAutomationViewport<T>(operation: () => Promise<T>, label = "正在操作心影"): Promise<T> {
    this.pendingAutomationCount += 1;
    if (this.automationState.phase === "idle") {
      this.setAutomationState({
        phase: "queued",
        label,
        detail: "已加入心影操作队列",
        pendingCount: this.pendingAutomationCount,
        current: null,
        total: null,
        startedAt: null,
      });
    } else {
      this.setAutomationState({ ...this.automationState, pendingCount: this.pendingAutomationCount });
    }
    return this.automationQueue.run(async () => {
      this.pendingAutomationCount = Math.max(0, this.pendingAutomationCount - 1);
      this.setAutomationState({
        phase: "running",
        label,
        detail: "正在等待心影页面就绪",
        pendingCount: this.pendingAutomationCount,
        current: null,
        total: null,
        startedAt: new Date().toISOString(),
      });
      this.automationDepth += 1;
      try {
        const view = this.view;
        this.syncVisibility();
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (!view.webContents.getURL() || view.webContents.getURL() === "about:blank") await view.webContents.loadURL(this.selectors.baseUrl);
        return await operation();
      } finally {
        this.automationDepth = Math.max(0, this.automationDepth - 1);
        this.syncVisibility();
        this.setAutomationState({
          phase: this.pendingAutomationCount > 0 ? "queued" : "idle",
          label: this.pendingAutomationCount > 0 ? "下一项心影操作" : "",
          detail: this.pendingAutomationCount > 0 ? "正在进入下一项操作" : "",
          pendingCount: this.pendingAutomationCount,
          current: null,
          total: null,
          startedAt: null,
        });
      }
    });
  }

  async withBackgroundAutomation<T>(operation: () => Promise<T>): Promise<T | undefined> {
    // Review polling is opportunistic. Never make a user-requested platform
    // operation wait behind a newly scheduled background check, and do not
    // take over the page while the user is viewing the original site.
    if (!this.optionalView || this.visible || this.automationState.phase !== "idle" || this.pendingAutomationCount > 0) return undefined;
    return this.automationQueue.run(async () => {
      // A foreground operation may have been queued while this callback was
      // waiting for the shared page. Yield to it instead of starting the poll.
      if (!this.optionalView || this.visible || this.automationState.phase !== "idle" || this.pendingAutomationCount > 0) return undefined;
      this.automationDepth += 1;
      this.syncVisibility();
      await new Promise((resolve) => setTimeout(resolve, 100));
      try {
        return await operation();
      } finally {
        this.automationDepth = Math.max(0, this.automationDepth - 1);
        this.syncVisibility();
      }
    });
  }

  private syncVisibility(): void {
    if (!this.optionalView) return;
    if (this.visible) {
      this.view.setBounds(this.bounds);
      this.view.setVisible(true);
      return;
    }
    if (this.automationDepth > 0) {
      // Electron collapses a WebContentsView's page viewport to 0×0 when the
      // native view is completely outside its parent. Keep one clipped pixel
      // intersecting the window so responsive platform content still renders.
      this.view.setBounds(backgroundAutomationBounds(this.bounds));
      this.view.setVisible(true);
      return;
    }
    this.view.setVisible(false);
  }

  async openLogin(): Promise<void> {
    this.cancelLogin();
    this.loginFlowActive = true;
    this.loginChallengeObserved = false;
    try {
      await this.view.webContents.loadURL(this.selectors.loginUrl);
      if (this.loginFlowActive) this.show();
    } catch (error) {
      this.loginFlowActive = false;
      throw error;
    }
  }

  async openUrl(rawUrl: string): Promise<void> {
    const url = webGenerationUrl(rawUrl);
    this.cancelLogin();
    await this.view.webContents.loadURL(url.toString());
    this.show();
  }

  async openPlatform(): Promise<void> {
    const url = this.view.webContents.getURL();
    if (!url || url === "about:blank") await this.view.webContents.loadURL(this.selectors.baseUrl);
    this.show();
  }

  async reload(): Promise<void> {
    if (!this.optionalView) await this.openPlatform();
    else this.optionalView.webContents.reload();
  }

  currentUrl(): string {
    return this.optionalView?.webContents.getURL() ?? "";
  }

  /** Explicit history browsing only. Independent of the automation viewport,
   * MCP transport, submission queue and target. Never navigate an existing page. */
  async readWebsiteHistory(query: WebsiteHistoryQuery): Promise<unknown> {
    const script = websiteHistoryRequestScript(query);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const failed = () => new AppError("WEBSITE_HISTORY_READ_FAILED", "官网历史查询失败或超时，请稍后刷新；未切换会话或提交生成。");
    let result: { ok?: boolean; code?: string; data?: unknown };
    try {
      result = await Promise.race([
        (async () => {
          const contents = this.view.webContents;
          if (!contents.getURL() || contents.getURL() === "about:blank") await contents.loadURL(this.selectors.baseUrl);
          return contents.executeJavaScript(script);
        })(),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(failed()), 20_000); }),
      ]);
    } catch { throw failed(); }
    finally { if (timer) clearTimeout(timer); }
    if (result?.ok !== true) {
      const login = result?.code === "WEBSITE_HISTORY_LOGIN_REQUIRED";
      throw new AppError(login ? "WEBSITE_HISTORY_LOGIN_REQUIRED" : "WEBSITE_HISTORY_READ_FAILED", login
        ? "请先登录官网历史通道（与 MCP 授权独立）；不会影响 MCP 生成。" : "官网历史查询失败，请稍后刷新；未切换会话或提交生成。");
    }
    return result.data;
  }

  /** Account-wide generation tasks. The page stays hidden; only the JSON body
   * crosses back, and no credential leaves the signed-in origin. */
  async readAccountTaskPage(request: AccountTaskListRequest): Promise<unknown> {
    const script = accountTaskListScript(request);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unavailable = () => new AppError("ACCOUNT_PROGRESS_UNAVAILABLE", "账号生成进度读取失败，稍后自动重试");
    let result: { ok?: boolean; code?: string; data?: unknown };
    try {
      result = await Promise.race([
        (async () => {
          const contents = this.view.webContents;
          if (!contents.getURL() || contents.getURL() === "about:blank") await contents.loadURL(this.selectors.baseUrl);
          return contents.executeJavaScript(script);
        })(),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(unavailable()), 20_000); }),
      ]);
    } catch (error) {
      throw error instanceof AppError ? error : unavailable();
    } finally { if (timer) clearTimeout(timer); }
    if (result?.ok !== true) {
      if (result?.code === "LOGIN_REQUIRED") {
        throw new AppError("ACCOUNT_PROGRESS_LOGIN_REQUIRED", "请先在原网页模式登录心影账号");
      }
      throw unavailable();
    }
    return result.data;
  }

  captureNextDownload(outputDirectory: string, prefix: string, timeoutMs = 120_000): Promise<string> {
    if (this.pendingDownload) return Promise.reject(new Error("已有一个心影下载正在等待开始"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingDownload?.prefix === prefix) this.pendingDownload = null;
        reject(new Error("等待心影下载开始超时"));
      }, timeoutMs);
      this.pendingDownload = { outputDirectory, prefix, resolve, reject, timer };
    });
  }

  cancelPendingDownload(prefix: string, reason = "下载操作已取消"): boolean {
    if (!this.pendingDownload || this.pendingDownload.prefix !== prefix) return false;
    const pending = this.pendingDownload;
    this.pendingDownload = null;
    clearTimeout(pending.timer);
    pending.reject(new Error(reason));
    return true;
  }

  destroy(): void {
    this.cancelLogin();
    if (this.pendingDownload) {
      clearTimeout(this.pendingDownload.timer);
      this.pendingDownload.reject(new Error("心影页面已关闭，下载已取消"));
      this.pendingDownload = null;
    }
    if (this.optionalView && !this.optionalView.webContents.isDestroyed()) this.optionalView.webContents.close();
    this.optionalView = null;
    this.destroyed = true;
  }
}
