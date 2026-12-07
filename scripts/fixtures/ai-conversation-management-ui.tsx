import { createRoot } from "react-dom/client";
import { AiDirectorPage } from "../../src/renderer/AiDirectorPage";
import { AI_MODEL, type AiApi, type AiConversation, type AiConversationDetail } from "../../src/shared/ai-contracts";
import type { XinyingApi } from "../../src/shared/contracts";
import "../../src/renderer/styles.css";
import "../../src/renderer/theme-light.css";
import "../../src/renderer/ios27-shell.css";

// Synthetic records only. Never connects to an installed app, model or MCP.
const titles = ["新的导演对话", "夏日篮球 · 产品创意", "城市街景 · 分镜讨论", "完整 Seedance20 → 纯 MCP 本地测试", "角色动作 · 提示词草稿", "林间光影 · 镜头设计", "采访视频 · 声音与节奏"];
const records: AiConversationDetail[] = titles.map((title, index) => ({ conversation: {
  id: `fixture-${index}`, title, projectId: null, engineThreadId: null, workspace: null, draft: index ? "保留原来的草稿" : "这是当前对话的草稿，删除前应自动保存。", createdAt: "2026-12-04T00:00:00Z", updatedAt: "2026-12-04T00:00:00Z",
}, messages: [] }));
const deleted = new Set<string>();
const calls: Array<{ action: string; ids?: string[]; enabled?: boolean }> = [];
const record = (id: string) => { const value = records.find(row => row.conversation.id === id); if (!value) throw Error("不存在"); return value; };
const api: Pick<AiApi, "status" | "skills" | "conversationHistory" | "conversation" | "generationTarget" | "generationConversations" | "createConversation" | "updateConversation" | "removeConversations" | "restoreConversations" | "onEvent" | "setFullAccess"> = {
  status: async () => ({ configured: false, secureStorageAvailable: true, baseUrl: "https://fixture.invalid/v1", maskedKey: "", model: AI_MODEL, runtimeVersion: "fixture", runtimeAvailable: false, running: false, operationInProgress: false, supportedEfforts: [], modelVerified: false, verificationNote: "离线界面验收" }),
  skills: async () => [],
  conversationHistory: async input => ({ items: records.filter(row => deleted.has(row.conversation.id) === Boolean(input?.deleted) && (!input?.query || row.conversation.title.includes(input.query))).map(({ conversation: { id, title, projectId, createdAt, updatedAt } }) => ({ id, title, projectId, createdAt, updatedAt })), nextCursor: null }),
  conversation: async id => { if (deleted.has(id)) throw Error("AI_CONVERSATION_REMOVED · 已删除"); return structuredClone(record(id)); },
  generationTarget: async id => ({ conversation: structuredClone(record(id).conversation), target: null, workbenchTarget: null, matchesWorkbench: true, revision: 0, projects: [], pendingCreation: null }),
  generationConversations: async () => [],
  createConversation: async () => { calls.push({ action: "create" }); const next = { conversation: { ...records[0].conversation, id: crypto.randomUUID(), title: "新的导演对话", draft: "" }, messages: [] }; records.unshift(next); return structuredClone(next); },
  updateConversation: async (id, input) => { const value = record(id); value.conversation = { ...value.conversation, ...input }; calls.push({ action: "save", ids: [id] }); return structuredClone(value.conversation); },
  removeConversations: async input => { calls.push({ action: "remove", ids: input.ids }); for (const id of input.ids) deleted.add(id); return input.ids; },
  restoreConversations: async input => { calls.push({ action: "restore", ids: input.ids }); for (const id of input.ids) deleted.delete(id); return input.ids; },
  setFullAccess: async (id, enabled) => { calls.push({ action: "full-access", ids: [id], enabled }); const value = record(id); value.conversation.workspace = enabled ? { root: "C:\\fixture", mode: "full-access", cloudAnalysis: true, platformUpload: false, automaticAnalysis: true } : null; return structuredClone(value.conversation.workspace); },
  onEvent: () => () => undefined,
};
window.xinying = { ai: api as AiApi } as XinyingApi;
Object.assign(window, { conversationManagementFixture: { calls, records, deleted } });
document.documentElement.style.colorScheme = "light";
createRoot(document.getElementById("root")!).render(<div className="app-shell"><main className="main-content" style={{ height: "100dvh", padding: "24px 28px", overflow: "hidden" }}><AiDirectorPage projectName="创意工作空间" onSettings={() => undefined} /></main></div>);
