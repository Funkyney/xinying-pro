import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import sharp from "sharp";
import { McpServer, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { z } from "zod";
import { AI_MODEL } from "../../shared/ai-contracts";
import { AI_API_DIAGNOSTIC_LABELS, type AiApiDiagnosticName, type AiApiDiagnosticReport } from "../../shared/ai-api-diagnostics";
import { AiApiBridge } from "./api-bridge";
import { AiRuntime } from "./runtime";
import type { CodexRpc } from "./rpc";
import type { AiModelRequestObserver, AiModelRequestResult } from "./execution";
import { deniedEngineRequest } from "./permissions";
import { redactAiError } from "./security";
import { isolatedAiTurn } from "./isolated-turn";

interface DiagnosticRequest { completed: boolean; modelMatched: boolean; deltas: number }
interface ActiveDiagnostic {
  abort: AbortController; rpc?: CodexRpc; bridge?: AiApiBridge;
  pending: Promise<AiApiDiagnosticReport>;
}
export interface AiApiDiagnosticOptions {
  request?: typeof fetch; runtime?: (root: string) => AiRuntime; turnTimeoutMs?: number;
}
/** Opt-in real-engine probes. No production workspace, Skills, history or tools. */
export class AiApiDiagnostics {
  private last: AiApiDiagnosticReport | null = null;
  private active: ActiveDiagnostic | null = null;
  private readonly engines = new Set<CodexRpc>();
  constructor(private readonly root: string, private readonly settings: () => { baseUrl: string; apiKey: string },
    private readonly changed: (report: AiApiDiagnosticReport | null) => void, private readonly options: AiApiDiagnosticOptions = {}) {}
  status(): AiApiDiagnosticReport | null { return this.last ? structuredClone(this.last) : null; }
  isBusy(): boolean { return Boolean(this.active); }
  reset(): void { if (this.active) throw Error("请先停止 API 能力验证"); this.last = null; try { this.changed(null); } catch { /* UI may have closed. */ } }
  cancelPending(): void { this.active?.abort.abort(); for (const engine of this.engines) engine.close(); this.active?.bridge?.close(); }
  async drain(): Promise<void> { await this.active?.pending; await Promise.all([...this.engines].map(engine => engine.waitForExit())); }
  async stop(id: string): Promise<AiApiDiagnosticReport | null> {
    if (this.last?.id !== id) throw Error("此 API 验证已经变化，请刷新状态");
    this.cancelPending(); await this.drain(); return this.status();
  }
  run(confirm: (report: AiApiDiagnosticReport, signal: AbortSignal) => Promise<boolean>, assertCurrent = () => {}): Promise<AiApiDiagnosticReport> {
    if (this.active) return Promise.reject(Error("已有 API 能力验证正在进行，不会重复发送"));
    if (this.engines.size) return Promise.reject(Error("上次测试引擎尚未确认退出，请等待释放，不会另起验证"));
    const settings = this.settings();
    if (!settings.apiKey) return Promise.reject(Error("请先保存 AI API 配置"));
    this.last = { id: randomUUID(), revision: 0, baseUrl: settings.baseUrl, model: AI_MODEL, status: "awaiting-confirmation", startedAt: new Date().toISOString(),
      requests: 0, inputTokens: null, outputTokens: null, usageRequests: 0,
      steps: (Object.keys(AI_API_DIAGNOSTIC_LABELS) as AiApiDiagnosticName[]).map(name => ({ name, status: "pending", note: "尚未执行" })),
      note: "等待本次原生费用确认，尚未发送请求。" };
    const active: ActiveDiagnostic = { abort: new AbortController(), pending: null! }; this.active = active;
    // Defer entry until ownership and pending are both assigned, including sync
    // cancellation from a confirmation callback or an event listener.
    active.pending = Promise.resolve().then(() => this.execute(active, settings, confirm, assertCurrent));
    return active.pending;
  }
  private publish(): void { this.last!.revision++; try { this.changed(this.status()); } catch { /* Pullable status survives a closed UI. */ } }
  private step(name: AiApiDiagnosticName, status: AiApiDiagnosticReport["steps"][number]["status"], note: string): void {
    Object.assign(this.last!.steps.find(step => step.name === name)!, { status, note }); this.publish();
  }
  private async execute(active: ActiveDiagnostic, settings: { baseUrl: string; apiKey: string },
    confirm: (report: AiApiDiagnosticReport, signal: AbortSignal) => Promise<boolean>, assertCurrent: () => void): Promise<AiApiDiagnosticReport> {
    const { abort } = active; let directory: string | undefined; let toolsEnabled = false; let toolCalls = 0;
    const servers = new Set<McpServer>(), records: DiagnosticRequest[] = [];
    const challenge = randomBytes(10).toString("hex"), receipt = randomBytes(12).toString("hex");
    const check = () => { abort.signal.throwIfAborted(); assertCurrent(); };
    try {
      check(); this.publish();
      if (!await confirm(this.status()!, abort.signal)) abort.abort();
      check(); this.last!.status = "running"; this.last!.note = "只测试合成内容；最多5次模型请求，不自动重试。"; this.publish();
      const parent = path.join(this.root, "api-diagnostics"); fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
      directory = fs.mkdtempSync(path.join(parent, "probe-"));
      const runtime = this.options.runtime?.(directory) ?? new AiRuntime(directory);
      if (!runtime.available()) throw Error("安装包缺少官方 Codex 引擎");
      const toolServer = { handle: async (request: Request): Promise<Response> => {
        const server = new McpServer({ name: "xinying-api-diagnostics", version: "1.0.0" }); servers.add(server);
        server.registerTool("diagnostic_echo", { description: "API兼容性测试专用：传入本轮challenge，返回一次随机receipt。无文件、网络或生成副作用。",
          inputSchema: z.object({ challenge: z.string().max(100) }).strict(), annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true } }, input => {
          check();
          if (!toolsEnabled || input.challenge !== challenge) return { isError: true, content: [{ type: "text" as const, text: "当前不是工具测试步骤，或challenge不匹配" }] };
          toolCalls++; return { content: [{ type: "text" as const, text: JSON.stringify({ receipt }) }] };
        });
        try {
          const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
          check(); await server.connect(transport);
          check(); return await transport.handleRequest(request);
        } finally { servers.delete(server); await server.close().catch(() => undefined); }
      } };
      const observe = (): AiModelRequestObserver => {
        const record: DiagnosticRequest = { completed: false, modelMatched: false, deltas: 0 }; records.push(record);
        return { start: () => {}, event: value => { if (value.streamDelta) record.deltas++; if (value.modelMatched) record.modelMatched = true; },
          finish: (result: AiModelRequestResult) => {
            record.completed = result.status === "completed";
            if (result.usage) {
              const { input, output } = result.usage;
              if (input !== null && output !== null) {
                this.last!.usageRequests++;
                this.last!.inputTokens = (this.last!.inputTokens ?? 0) + input;
                this.last!.outputTokens = (this.last!.outputTokens ?? 0) + output;
              }
            }
            this.publish();
          } };
      };
      const request: typeof fetch = async (url, init) => {
        check(); if (this.last!.requests >= 5) throw Error("已达到本次5次请求上限，不再向API发送");
        const body = JSON.parse(String(init?.body));
        body.max_output_tokens = 2048;
        this.last!.requests++; this.publish();
        return (this.options.request ?? fetch)(url, { ...init, body: JSON.stringify(body) });
      };
      const bridge = new AiApiBridge(settings.baseUrl, settings.apiKey, request, toolServer, observe, ["diagnostic_echo"]); active.bridge = bridge;
      const connection = await bridge.start(); check();
      const rpc = runtime.launch({ ...connection, toolsEnabled: true }); active.rpc = rpc;
      this.engines.add(rpc); rpc.once("processClosed", () => this.engines.delete(rpc));
      rpc.on("serverRequest", value => {
        const denied = deniedEngineRequest(value.method);
        if (denied !== undefined) rpc.respond(value.id, denied); else rpc.rejectRequest(value.id, "诊断不允许此操作");
      });
      await rpc.request("initialize", { clientInfo: { name: "xinying_api_diagnostics", version: "1.0.0" }, capabilities: {} }); rpc.notify("initialized"); check();
      const start = async () => {
        check(); const value = await rpc.request("thread/start", { model: AI_MODEL, modelProvider: "xinying_pro", cwd: runtime.cwd(), sandbox: "read-only", approvalPolicy: "on-request",
          developerInstructions: "这是合成API兼容性测试，不是创作任务。严格按用户要求短答；不要调用未要求的工具，不使用任何文件或Skill。" });
        if (typeof value?.thread?.id !== "string" || !value.thread.id) throw Error("引擎没有返回测试对话编号"); return value.thread.id;
      };
      const marker = randomBytes(10).toString("hex");
      this.step("text", "running", "核对指定模型完成回执及随机标记"); this.step("streaming", "running", "观察API SSE与引擎增量事件");
      const thread = await start(), firstIndex = records.length;
      const first = await diagnosticTurn(rpc, thread, [{ type: "text", text: `记住标记 ${marker}，只回复此标记，不要调用工具。` }], abort.signal, this.options.turnTimeoutMs);
      await bridge.drain(); check();
      const successful = (from: number, count = 1) => records.length - from === count && records.slice(from).every(item => item.completed && item.modelMatched);
      const firstRequests = records.slice(firstIndex), markerMatched = first.text.trim() === marker;
      const textPassed = successful(firstIndex) && markerMatched;
      const textEvidence = `请求数${firstRequests.length}/1；完整回执${firstRequests.filter(item => item.completed).length}；指定模型声明${firstRequests.filter(item => item.modelMatched).length}；随机标记${markerMatched ? "吻合" : "不吻合"}`;
      this.step("text", textPassed ? "passed" : "failed", textPassed
        ? "收到gpt-6.1-sol完成回执，随机标记吻合（服务端声明，不是权重鉴定）"
        : `首轮校验未通过：${textEvidence}。未回传回复正文。`);
      this.step("streaming", first.deltas > 0 && records.slice(firstIndex).some(item => item.deltas > 0) ? "passed" : "failed",
        first.deltas > 0 && records.slice(firstIndex).some(item => item.deltas > 0) ? "观察到API SSE文字增量及引擎增量；不代表已测首字延迟" : "未同时观察到API SSE文字增量与引擎增量，不能认定流式可用");
      if (!textPassed) throw Error(`首轮校验未通过：${textEvidence}；已停止后续请求，未自动重试`);
      this.step("conversation", "running", "在同一引擎对话中回忆上一轮随机标记");
      const secondIndex = records.length;
      const second = await diagnosticTurn(rpc, thread, [{ type: "text", text: "上一轮要求你记住的标记是什么？只回复标记，不调用工具。" }], abort.signal, this.options.turnTimeoutMs);
      await bridge.drain(); check(); this.step("conversation", successful(secondIndex) && second.text.trim() === marker ? "passed" : "failed", second.text.trim() === marker && successful(secondIndex) ? "同一对话第二轮正确回忆随机标记" : "第二轮未正确回忆标记或缺少指定模型回执");
      this.step("image", "running", "发送一张随机双色合成图片，不读取用户素材");
      const colors = [{ name: "RED", rgb: [255, 0, 0] }, { name: "BLUE", rgb: [0, 0, 255] }, { name: "GREEN", rgb: [0, 200, 0] }, { name: "YELLOW", rgb: [255, 255, 0] }];
      const left = colors.splice(randomInt(colors.length), 1)[0], right = colors[randomInt(colors.length)];
      const pixels = Buffer.alloc(256 * 128 * 3);
      for (let y = 0; y < 128; y++) for (let x = 0; x < 256; x++) for (let c = 0; c < 3; c++) pixels[(y * 256 + x) * 3 + c] = (x < 128 ? left : right).rgb[c];
      const imagePath = path.join(directory, "synthetic.png"); await sharp(pixels, { raw: { width: 256, height: 128, channels: 3 } }).png().toFile(imagePath); check();
      const imageIndex = records.length, imageThread = await start();
      const image = await diagnosticTurn(rpc, imageThread, [{ type: "text", text: "Identify the LEFT and RIGHT solid colors in the attached image. Reply only LEFT|RIGHT, replacing each with RED, BLUE, GREEN or YELLOW. Do not call tools." }, { type: "localImage", path: imagePath }], abort.signal, this.options.turnTimeoutMs);
      await bridge.drain(); check(); this.step("image", successful(imageIndex) && image.text.trim() === `${left.name}|${right.name}` ? "passed" : "failed", successful(imageIndex) && image.text.trim() === `${left.name}|${right.name}` ? "随机图片左右颜色识别正确；不代表视频、音频或所有图片都兼容" : "图片识别不吻合或缺少指定模型回执，不能认定图片输入可用");
      this.step("tools", "running", "验证真实MCP调用及随机结果返回，只有无副作用测试工具"); toolsEnabled = true;
      const toolIndex = records.length, toolThread = await start();
      const tool = await diagnosticTurn(rpc, toolThread, [{ type: "text", text: `调用diagnostic_echo，challenge为${challenge}。然后只回复工具返回的receipt，不加其他内容。` }], abort.signal, this.options.turnTimeoutMs);
      await bridge.drain(); check(); toolsEnabled = false;
      this.step("tools", successful(toolIndex, 2) && toolCalls === 1 && tool.text.trim() === receipt ? "passed" : "failed",
        successful(toolIndex, 2) && toolCalls === 1 && tool.text.trim() === receipt ? "实际调用一次测试MCP，并正确回传仅存在于工具结果中的随机值" : "未完整核实一次工具调用及结果回传；模型声称调用不算通过");
      this.last!.status = "completed"; this.last!.note = "仅证明本次合成测试中通过的项目；不等于Seedance Skill、真实心影生成或全部API能力已验收。";
    } catch (error) {
      if (abort.signal.aborted) this.finishCancelled();
      else {
        this.last!.status = "failed"; this.last!.note = redactAiError(error, [settings.apiKey]).slice(0, 400);
        for (const step of this.last!.steps) if (step.status === "running") { step.status = "failed"; step.note = "此步骤未完整完成，未自动重试"; }
      }
    } finally {
      toolsEnabled = false; active.rpc?.close(); active.bridge?.close();
      for (const server of servers) await server.close().catch(() => undefined);
      let released = true;
      try { await active.rpc?.waitForExit(); } catch { released = false; this.last!.note += " 测试引擎尚未确认退出，临时目录保留供核对。"; }
      await active.bridge?.drain();
      if (directory && released && path.dirname(directory) === path.join(this.root, "api-diagnostics") && path.basename(directory).startsWith("probe-")) {
        try { await fs.promises.rm(directory, { recursive: true, force: true }); } catch { this.last!.note += " 临时合成测试目录未清理，不影响原资料。"; }
      }
      for (const step of this.last!.steps) if (step.status === "pending") { step.status = "skipped"; step.note = "本次未执行，不代表兼容"; }
      this.last!.finishedAt = new Date().toISOString(); this.publish();
      if (this.active === active) this.active = null;
    }
    return this.status()!;
  }
  private finishCancelled(): AiApiDiagnosticReport {
    this.last!.status = "cancelled"; this.last!.note = "已停止，不再发送后续请求；已发送请求和费用无法撤销，不自动重试。";
    for (const step of this.last!.steps) if (step.status === "running") { step.status = "cancelled"; step.note = "已停止，未完成验证"; }
    return this.status()!;
  }
}

/** Correlate early/late notifications using the actual turn/start receipt. */
async function diagnosticTurn(rpc: CodexRpc, threadId: string, input: unknown[], signal: AbortSignal, timeoutMs = 60_000): Promise<{ text: string; deltas: number }> {
  return isolatedAiTurn(rpc, threadId, input, signal, { timeoutMs });
}
