import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { format as utilFormat } from "node:util";
import type { BrowserWindow } from "electron";
import type { XinyingDatabase } from "../../core/database";
import type { AiDirectorService } from "../ai/service";
import { XinyingMobileUpstreamServer, type AdminRouteHandler } from "./upstream-server";
import { adaptProMobileDiagnosticResponse } from "./diagnostics";

export interface EmbeddedMobileAccessOptions {
  dataDir: string;
  distDir: string;
  vendorDir: string;
  devServerUrl?: string;
  getMainWindow: () => BrowserWindow | null;
  getDatabase: () => XinyingDatabase | null;
  getAiDirector: () => AiDirectorService | null;
}

interface LoggerLike {
  (name: string): {
    info: (...args: unknown[]) => void;
    warn: (...args: unknown[]) => void;
    error: (...args: unknown[]) => void;
    debug: (...args: unknown[]) => void;
  };
  exporter: (fn: (record: { name: string; type: string; content: string; timestamp: number }) => void) => () => void;
}

export class EmbeddedMobileAccessHost {
  private readonly upstream: XinyingMobileUpstreamServer;
  private readonly disposers: Array<() => Promise<void> | void> = [];
  private started = false;
  private startError: string | null = null;
  private clientBundleText: string | null = null;

  constructor(private readonly options: EmbeddedMobileAccessOptions) {
    this.upstream = new XinyingMobileUpstreamServer({
      distDir: options.distDir,
      devServerUrl: options.devServerUrl,
      getMainWindow: options.getMainWindow,
      getDatabase: options.getDatabase,
      getAiDirector: options.getAiDirector,
    });
  }

  get ready(): boolean {
    return this.started && !this.startError;
  }

  get origin(): string {
    return this.upstream.getOrigin();
  }

  get error(): string | null {
    return this.startError;
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    try {
      await this.upstream.start();
      const mobileDir = path.join(this.options.dataDir, "mobile-access");
      await fsp.mkdir(mobileDir, { recursive: true });

      const indexPath = path.join(this.options.vendorDir, "lib", "index.mjs");
      if (!fs.existsSync(indexPath)) {
        throw new Error(`未找到内置 dsh-mobile 运行时：${indexPath}`);
      }

      // Use dynamic import via Function to prevent TypeScript from compiling to require()
      const importEsm = new Function("specifier", "return import(specifier);") as (specifier: string) => Promise<{
        apply: (ctx: unknown, config: Record<string, unknown>) => Promise<void>;
      }>;
      const mod = await importEsm(pathToFileURL(indexPath).href);

      const exporters = new Set<(record: { name: string; type: string; content: string; timestamp: number }) => void>();
      const emitLog = (name: string, type: string, args: unknown[]) => {
        const content = args.length ? utilFormat(...args) : "";
        const record = { name, type, content, timestamp: Date.now() };
        for (const fn of exporters) {
          try { fn(record); } catch { /* ignore */ }
        }
      };
      const logger = ((name: string) => ({
        info: (...args: unknown[]) => emitLog(name, "info", args),
        warn: (...args: unknown[]) => emitLog(name, "warn", args),
        error: (...args: unknown[]) => emitLog(name, "error", args),
        debug: (...args: unknown[]) => emitLog(name, "debug", args),
      })) as LoggerLike;
      logger.exporter = (fn) => {
        exporters.add(fn);
        return () => exporters.delete(fn);
      };

      const services = new Map<string, unknown>();
      const connection = { authenticatedUrl: (origin: string) => this.upstream.authenticatedUrl(origin) };
      services.set("connection", connection);
      const listeners = new Map<string, Set<(...args: unknown[]) => void>>();

      const ctx = {
        _registerService: (name: string, instance: unknown) => {
          services.set(name, instance);
        },
        get: (name: string) => services.get(name),
        webServer: {
          port: this.upstream.port,
          getOrigin: () => this.upstream.getOrigin(),
          register: (route: AdminRouteHandler) => {
            const dispose = this.upstream.register(route);
            this.disposers.push(dispose);
            return dispose;
          },
        },
        logger,
        effect: (fn: () => Promise<(() => Promise<void> | void) | void> | (() => Promise<void> | void) | void) => {
          const result = fn();
          if (result && typeof (result as Promise<unknown>).then === "function") {
            return (result as Promise<(() => Promise<void> | void) | void>).then((cleanup) => {
              if (typeof cleanup === "function") this.disposers.push(cleanup);
            });
          }
          if (typeof result === "function") {
            this.disposers.push(result);
          }
          return undefined;
        },
        inject: (_deps: unknown, cb: (c: unknown) => void) => {
          // Optional Cordis plugin injections (e.g. sessionProjections/agents) are no-ops in Xinying Pro
          if (typeof cb === "function" && Array.isArray(_deps) && _deps.every((d) => services.has(String(d)))) {
            try { cb(ctx); } catch { /* ignore */ }
          }
          return () => undefined;
        },
        on: (event: string, listener: (...args: unknown[]) => void) => {
          let set = listeners.get(event);
          if (!set) { set = new Set(); listeners.set(event, set); }
          set.add(listener);
          return () => { set?.delete(listener); };
        },
        emit: (event: string, ...args: unknown[]) => {
          const set = listeners.get(event);
          if (!set) return;
          for (const fn of set) { try { fn(...args); } catch { /* ignore */ } }
        },
        commands: {
          register: () => () => undefined,
        },
        reflect: {
          provide: (name: string, value: unknown) => { services.set(name, value); Object.assign(ctx, { [name]: value }); },
          set: (name: string, value: unknown) => { services.set(name, value); },
          get: (name: string) => services.get(name),
        },
        connection,
      };

      const config: Record<string, unknown> = {
        setupFile: path.join(mobileDir, "setup.json"),
        stateFile: path.join(mobileDir, "state.json"),
        controlFile: path.join(mobileDir, "control.json"),
        upstreamOrigin: this.upstream.getOrigin(),
        listenPort: 3543,
        initiallyEnabled: false,
      };

      await mod.apply(ctx, config);
      this.startError = null;
    } catch (error) {
      await this.upstream.close();
      this.startError = error instanceof Error ? error.message : String(error);
      console.error("[xinying-mobile] Failed to initialize embedded dsh-mobile:", error);
    }
  }

  async adminRequest(apiPath: string, method: string, bodyText?: string): Promise<{ status: number; ok: boolean; body: string }> {
    if (!/^\/api\/mobile-access(?:\/|$)/.test(apiPath) || /[?#\\]|\.\./.test(apiPath)
      || apiPath.startsWith("/api/mobile-access/remote") && method !== "GET") {
      return { status: 403, ok: false, body: JSON.stringify({ error: "forbidden" }) };
    }
    if (this.startError) {
      return { status: 503, ok: false, body: JSON.stringify({ error: this.startError }) };
    }
    if (!this.started) {
      await this.start();
    }
    const response = await this.upstream.invokeLocalAdmin(apiPath, method, bodyText);
    return apiPath === "/api/mobile-access/diagnostics" && method === "GET"
      ? adaptProMobileDiagnosticResponse(response) : response;
  }

  clientBundle(): string {
    if (this.clientBundleText !== null) return this.clientBundleText;
    const bundlePath = path.join(this.options.vendorDir, "lib", "client.js");
    if (!fs.existsSync(bundlePath)) {
      throw new Error(`未找到内置 dsh-mobile 控制面板脚本：${bundlePath}`);
    }
    this.clientBundleText = fs.readFileSync(bundlePath, "utf8");
    return this.clientBundleText;
  }

  async shutdown(): Promise<void> {
    const tasks = this.disposers.splice(0).reverse();
    for (const fn of tasks) {
      try { await fn(); } catch { /* ignore shutdown errors */ }
    }
    await this.upstream.close();
    this.started = false;
  }
}

