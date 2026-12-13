import fs from "node:fs";
import fsp from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import type { AddressInfo } from "node:net";
import type { BrowserWindow } from "electron";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { WebSocketServer } = require("ws") as { WebSocketServer: new (opts: { noServer: boolean }) => { handleUpgrade: (req: IncomingMessage, socket: unknown, head: Buffer, cb: (ws: MobileWs) => void) => void; close: () => void } };
interface MobileWs { OPEN: number; readyState: number; send: (data: string) => void; close: () => void; on: (event: string, fn: () => void) => void; }
import type { XinyingDatabase } from "../../core/database";
import { resultDownloadName, resultMediaExtension } from "../../shared/download-naming";
import type { AiDirectorService } from "../ai/service";
import { xinyingIpcRegistry } from "./ipc-registry";
import { mobileChannelAllowed, mobileEventAllowed } from "./policy";
import { validLocalOriginal } from "../../core/result-original";

export interface AdminRouteHandler {
  kind: "prefix" | "exact";
  path: string;
  auth?: string;
  handler: (
    req: IncomingMessage,
    res: ServerResponse,
    peer?: { principal: { kind: "owner" }; signal: AbortSignal },
  ) => Promise<void> | void;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error("请求体过大"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent || res.destroyed) return;
  const payload = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": payload.byteLength,
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

export class XinyingMobileUpstreamServer {
  private server: http.Server | null = null;
  private wss: { handleUpgrade: (req: IncomingMessage, socket: unknown, head: Buffer, cb: (ws: MobileWs) => void) => void; close: () => void } | null = null;
  private readonly routes: AdminRouteHandler[] = [];
  private readonly sockets = new Set<MobileWs>();
  private unsubscribeEvents: (() => void) | null = null;
  private _port = 0;
  private readonly exchangeSecret = randomBytes(32).toString("hex");
  private readonly sessionSecret = randomBytes(32).toString("hex");
  private readonly desktopSecret = randomBytes(32).toString("hex");

  /** Only the embedded gateway receives this URL, never the renderer or logs. */
  authenticatedUrl(origin: string): string {
    if (origin !== this.getOrigin() || !this._port) throw new Error("Invalid upstream origin");
    return `${origin}/?token=${this.exchangeSecret}`;
  }

  private equalSecret(value: unknown, expected: string): boolean {
    return typeof value === "string" && /^[a-f0-9]{64}$/.test(value)
      && timingSafeEqual(Buffer.from(value), Buffer.from(expected));
  }

  private trustedTransport(req: IncomingMessage): boolean {
    return req.headers.host === `127.0.0.1:${this._port}`
      && (!req.headers.origin || req.headers.origin === this.getOrigin());
  }

  private authenticated(req: IncomingMessage): boolean {
    const cookie = String(req.headers.cookie ?? "").split(";").map(item => item.trim()).find(item => item.startsWith("xinying_mobile_upstream="))?.split("=")[1];
    return this.trustedTransport(req) && this.equalSecret(cookie, this.sessionSecret);
  }

  constructor(private readonly options: {
    distDir: string;
    devServerUrl?: string;
    getMainWindow: () => BrowserWindow | null;
    getDatabase: () => XinyingDatabase | null;
    getAiDirector: () => AiDirectorService | null;
  }) {}

  get port(): number {
    return this._port;
  }

  getOrigin(): string {
    return `http://127.0.0.1:${this._port}`;
  }

  register(route: AdminRouteHandler): () => void {
    this.routes.push(route);
    return () => {
      const idx = this.routes.indexOf(route);
      if (idx >= 0) this.routes.splice(idx, 1);
    };
  }

  async start(): Promise<void> {
    if (this.server) return;
    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
    server.requestTimeout = 30_000;
    server.headersTimeout = 15_000;
    const wss = new WebSocketServer({ noServer: true });
    server.on("upgrade", (req, socket, head) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname !== "/api/events.mux" || !this.authenticated(req)) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        this.sockets.add(ws);
        ws.on("close", () => this.sockets.delete(ws));
        ws.on("error", () => this.sockets.delete(ws));
        try { ws.send(JSON.stringify({ type: "hello", app: "xinying-pro" })); } catch { /* ignore */ }
      });
    });

    this.unsubscribeEvents = xinyingIpcRegistry.subscribeEvents((channel, payload) => {
      if (this.sockets.size === 0 || !mobileEventAllowed(channel)) return;
      let serialized: string;
      try {
        serialized = JSON.stringify({ type: "ipc-event", channel, args: payload });
      } catch {
        return;
      }
      for (const ws of this.sockets) {
        if (ws.readyState === ws.OPEN) {
          try { ws.send(serialized); } catch { /* ignore */ }
        }
      }
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });

    const address = server.address() as AddressInfo | null;
    this._port = address?.port ?? 0;
    this.server = server;
    this.wss = wss;
  }

  async close(): Promise<void> {
    this.unsubscribeEvents?.();
    this.unsubscribeEvents = null;
    for (const ws of this.sockets) {
      try { ws.close(); } catch { /* ignore */ }
    }
    this.sockets.clear();
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
    if (this.server) {
      const s = this.server;
      this.server = null;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    this._port = 0;
  }

  async invokeLocalAdmin(apiPath: string, method: string, bodyText?: string): Promise<{ status: number; ok: boolean; body: string }> {
    if (!this._port) throw new Error("移动端宿主服务尚未启动");
    const url = `${this.getOrigin()}${apiPath}`;
    const headers: Record<string, string> = {
      "x-dsh-mobile-desktop-admin": this.desktopSecret,
      "host": `127.0.0.1:${this._port}`,
      "origin": this.getOrigin(),
    };
    if (method === "POST" || method === "PUT" || method === "PATCH") {
      headers["content-type"] = "application/json";
    }
    const response = await fetch(url, {
      method,
      headers,
      body: bodyText !== undefined && method !== "GET" && method !== "HEAD" ? bodyText : undefined,
    });
    const text = await response.text();
    return { status: response.status, ok: response.ok, body: text };
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const parsed = new URL(req.url ?? "/", this.getOrigin());
      const pathname = parsed.pathname;

      if (!this.trustedTransport(req)) { sendJson(res, 403, { ok: false, error: "Forbidden origin" }); return; }
      if (pathname === "/" && req.method === "GET" && this.equalSecret(parsed.searchParams.get("token"), this.exchangeSecret)) {
        res.writeHead(303, { Location: "/", "Cache-Control": "no-store", "Set-Cookie": `xinying_mobile_upstream=${this.sessionSecret}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400` });
        res.end(); return;
      }
      const desktopAdmin = this.equalSecret(req.headers["x-dsh-mobile-desktop-admin"], this.desktopSecret);
      if (!desktopAdmin && !this.authenticated(req)) { sendJson(res, 401, { ok: false, error: "Authentication required" }); return; }
      if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(req.method ?? "")) { res.writeHead(405); res.end(); return; }

      // 1. Registered dsh-mobile admin routes (/api/mobile-access/*)
      for (const route of this.routes) {
        const matched = route.kind === "prefix"
          ? pathname === route.path || pathname.startsWith(`${route.path}/`)
          : pathname === route.path;
        if (!matched) continue;
        if (!desktopAdmin) { sendJson(res, 403, { ok: false, error: "Desktop administration only" }); return; }
        const abort = new AbortController();
        res.once("close", () => abort.abort());
        await route.handler(req, res, { principal: { kind: "owner" }, signal: abort.signal });
        return;
      }

      // 2. Xinying Pro mobile RPC bridge (/api/xinying/rpc)
      if (pathname === "/api/xinying/rpc" && req.method === "POST") {
        await this.handleRpc(req, res);
        return;
      }

      // 3. Xinying Pro media streaming (/api/xinying/media?path=... or /api/xinying/ai-preview/...)
      if (pathname === "/api/xinying/media" || pathname.startsWith("/api/xinying/ai-preview/")) {
        await this.handleMedia(req, res, parsed);
        return;
      }

      // 3b. Direct mobile browser download for results and jobs
      if (pathname === "/api/xinying/download/result" || pathname === "/api/xinying/download/job") {
        await this.handleDownload(req, res, parsed);
        return;
      }

      // 4. Static renderer SPA (dist/index.html + assets) or Vite dev server
      await this.handleRendererAsset(req, res, parsed);
    } catch (error) {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: "移动端请求未完成，请在桌面端查看" });
      }
    }
  }

  private async handleRpc(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let payload: { channel?: unknown; args?: unknown };
    try {
      const raw = await readBody(req, 16 * 1024 * 1024);
      payload = JSON.parse(raw.toString("utf8")) as { channel?: unknown; args?: unknown };
    } catch {
      sendJson(res, 400, { ok: false, error: "无效的 RPC 请求体" });
      return;
    }
    if (typeof payload.channel !== "string" || !payload.channel) {
      sendJson(res, 400, { ok: false, error: "缺少 channel 参数" });
      return;
    }
    if (
      payload.channel === "platform-view:set-visible"
      || payload.channel === "platform-view:set-bounds"
      || payload.channel === "session:show-platform"
      || payload.channel === "session:open-url"
      || payload.channel === "session:reload"
    ) {
      sendJson(res, 200, { ok: true, result: null });
      return;
    }
    if (payload.channel === "platform-view:is-visible") {
      sendJson(res, 200, { ok: true, result: false });
      return;
    }
    if (!mobileChannelAllowed(payload.channel)) { sendJson(res, 403, { ok: false, error: "此操作仅允许在桌面端执行" }); return; }
    const args = Array.isArray(payload.args)
      ? payload.args.map((arg) => (arg && typeof arg === "object" && !Array.isArray(arg) && (arg as { __xinyingUndefined?: unknown }).__xinyingUndefined === true ? undefined : arg))
      : [];
    try {
      const win = this.options.getMainWindow();
      const result = await xinyingIpcRegistry.invokeFromMobile(payload.channel, args, win && !win.isDestroyed() ? win.webContents : null);
      sendJson(res, 200, { ok: true, result: result === undefined ? null : result });
    } catch (error) {
      sendJson(res, 200, { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }

  private async handleMedia(req: IncomingMessage, res: ServerResponse, parsed: URL): Promise<void> {
    if (parsed.pathname.startsWith("/api/xinying/ai-preview/")) {
      const aiDirector = this.options.getAiDirector();
      const rel = parsed.pathname.slice("/api/xinying/ai-preview".length) + parsed.search;
      const syntheticUrl = `xinying-media://ai-preview${rel}`;
      const headers = new Headers();
      if (req.headers.range) headers.set("range", String(req.headers.range));
      const response = aiDirector ? await aiDirector.mediaPreviews.response(new Request(syntheticUrl, { method: req.method ?? "GET", headers })) : null;
      if (!response) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const outHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => { outHeaders[key] = value; });
      res.writeHead(response.status, outHeaders);
      if (req.method === "HEAD" || !response.body) res.end();
      else Readable.fromWeb(response.body as import("node:stream/web").ReadableStream).pipe(res);
      return;
    }

    const filePath = parsed.searchParams.get("path");
    if (!filePath) {
      res.writeHead(400);
      res.end("Missing path");
      return;
    }
    const db = this.options.getDatabase();
    const permitted = db?.db.prepare(`
      SELECT file_path FROM reference_assets WHERE file_path = ?
      UNION ALL SELECT file_path FROM shared_media_assets WHERE file_path = ?
      UNION ALL SELECT file_path FROM portrait_assets WHERE file_path = ?
      UNION ALL SELECT output_path AS file_path FROM jobs WHERE output_path = ?
      UNION ALL SELECT output_path AS file_path FROM platform_results WHERE output_path = ?
      UNION ALL SELECT json_extract(value, '$.filePath') AS file_path
        FROM jobs, json_each(jobs.references_json)
        WHERE json_extract(value, '$.filePath') = ?
      UNION ALL SELECT json_extract(data_json, '$.filePath') AS file_path
        FROM result_reuse_imports WHERE json_extract(data_json, '$.filePath') = ?
      LIMIT 1
    `).get(filePath, filePath, filePath, filePath, filePath, filePath, filePath);
    if (!permitted || !fs.existsSync(filePath)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    const stat = await fsp.stat(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
      if (match) {
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
        if (start <= end && start < stat.size) {
          res.writeHead(206, {
            "Content-Type": contentType,
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${start}-${end}/${stat.size}`,
            "Content-Length": end - start + 1,
          });
          fs.createReadStream(filePath, { start, end }).pipe(res);
          return;
        }
      }
    }
    res.writeHead(200, {
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
      "Content-Length": stat.size,
    });
    fs.createReadStream(filePath).pipe(res);
  }

  private async handleRendererAsset(req: IncomingMessage, res: ServerResponse, parsed: URL): Promise<void> {
    if (this.options.devServerUrl) {
      const target = new URL(parsed.pathname + parsed.search, this.options.devServerUrl);
      const upstream = await fetch(target.toString(), { method: req.method ?? "GET" });
      const outHeaders: Record<string, string> = {};
      upstream.headers.forEach((value, key) => {
        if (key.toLowerCase() !== "content-encoding" && key.toLowerCase() !== "transfer-encoding") outHeaders[key] = value;
      });
      const buf = Buffer.from(await upstream.arrayBuffer());
      outHeaders["content-length"] = String(buf.byteLength);
      res.writeHead(upstream.status, outHeaders);
      res.end(buf);
      return;
    }

    const relPath = parsed.pathname === "/" ? "index.html" : parsed.pathname.replace(/^\/+/, "");
    const resolved = path.resolve(this.options.distDir, relPath);
    const rootResolved = path.resolve(this.options.distDir);
    let targetFile = resolved;
    if (!resolved.startsWith(rootResolved + path.sep) && resolved !== rootResolved) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
      targetFile = path.join(rootResolved, "index.html");
    }
    if (!fs.existsSync(targetFile)) {
      res.writeHead(404);
      res.end("Renderer build not found");
      return;
    }
    const ext = path.extname(targetFile).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
    const data = await fsp.readFile(targetFile);
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": data.byteLength,
      "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=3600",
    });
    res.end(data);
  }

  private async handleDownload(req: IncomingMessage, res: ServerResponse, parsed: URL): Promise<void> {
    const id = parsed.searchParams.get("id")?.trim();
    if (!id) {
      res.writeHead(400);
      res.end("Missing id");
      return;
    }
    const db = this.options.getDatabase();
    if (!db) {
      res.writeHead(503);
      res.end("Database unavailable");
      return;
    }
    let filePath: string | null = null;
    let remoteUrl: string | null = null;
    let fileName = "xinying-media";
    if (parsed.pathname === "/api/xinying/download/result") {
      const row = db.db.prepare("SELECT name, prompt, created_at, media_kind, output_path, output_url, preview_url FROM platform_results WHERE id = ?").get(id) as
        | { name?: string | null; prompt?: string | null; created_at?: string | null; media_kind?: string | null; output_path?: string | null; output_url?: string | null; preview_url?: string | null }
        | undefined;
      if (!row) {
        res.writeHead(404);
        res.end("Result not found");
        return;
      }
      if (row.output_path && fs.existsSync(row.output_path)) filePath = row.output_path;
      remoteUrl = row.output_url || null;
      const mediaKind = row.media_kind === "image" ? "image" as const : "video" as const;
      const ext = filePath
        ? path.extname(filePath).toLowerCase() || resultMediaExtension({ name: row.name ?? "", mediaKind, outputPath: row.output_path ?? null, outputUrl: row.output_url ?? null })
        : resultMediaExtension({ name: row.name ?? "", mediaKind, outputPath: row.output_path ?? null, outputUrl: row.output_url ?? null });
      fileName = resultDownloadName({ prompt: row.prompt, name: row.name, createdAt: row.created_at }, ext);
    } else {
      const row = db.db.prepare("SELECT id, prompt_snapshot, created_at, completed_at, output_path, output_url FROM jobs WHERE id = ?").get(id) as
        | { id?: string; prompt_snapshot?: string | null; created_at?: string | null; completed_at?: string | null; output_path?: string | null; output_url?: string | null }
        | undefined;
      if (!row) {
        res.writeHead(404);
        res.end("Job not found");
        return;
      }
      if (row.output_path && fs.existsSync(row.output_path)) filePath = row.output_path;
      remoteUrl = row.output_url || null;
      const ext = filePath ? (path.extname(filePath).toLowerCase() || ".mp4") : resultMediaExtension({ name: "", mediaKind: "video", outputPath: row.output_path ?? null, outputUrl: row.output_url ?? null });
      fileName = resultDownloadName({ prompt: row.prompt_snapshot, name: `xinying-${id.slice(0, 12)}`, createdAt: row.completed_at ?? row.created_at }, ext);
    }

    const encodedName = encodeURIComponent(fileName);
    const asciiFallback = fileName.replace(/[^\x20-\x7e]+/g, "_") || "xinying-media";
    const disposition = `attachment; filename="${asciiFallback.replace(/"/g, "")}"; filename*=UTF-8''${encodedName}`;

    if (filePath) {
      const kind = /\.(png|jpe?g|webp|gif|avif)$/i.test(filePath) ? "image" : "video";
      if (!await validLocalOriginal(filePath, kind)) { sendJson(res, 409, { ok: false, error: "原片缓存无效，请先在桌面端下载原片" }); return; }
      const stat = await fsp.stat(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
      res.writeHead(200, {
        "Content-Type": contentType,
        "Content-Length": stat.size,
        "Content-Disposition": disposition,
        "Cache-Control": "no-store",
      });
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    sendJson(res, 409, { ok: false, error: "请先在桌面端下载原片，再从手机保存；不会下载预览替代原片" });
  }
}

