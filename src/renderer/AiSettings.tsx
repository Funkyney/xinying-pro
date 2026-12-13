import { ProductButton, ProductInput } from "./liqui/ProductControls";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot, Check, Cpu, KeyRound, Plus, RefreshCw, Search, ShieldCheck, Sparkles, Trash2, X,
} from "lucide-react";
import type { AiStatus } from "../shared/ai-contracts";
import {
  type AiApiProtocol, type AiEngineMode, type AiProviderProfile, type AiSavedModelEntry,
  inferApiProtocolForModel,
} from "../shared/ai-harness-contracts";
import { modelOptions } from "./director-model-options";
import { userFacingError } from "./interaction";
import "./ai-director.css";
import "./harness-glass-theme.css";
import { AiSkillsSettings } from "./AiSkillsSettings";
import { AiPythonCacheSettings } from "./AiPythonCacheSettings";
import { AiAudioTranscriptionSettings } from "./AiAudioTranscription";
import { AiAttachmentStorageSettings } from "./AiAttachmentStorageSettings";
import { AiApiDiagnosticsSettings } from "./AiApiDiagnosticsSettings";
import { ManagedBackupSettings } from "./ManagedBackupSettings";

const PROTOCOL_OPTIONS: Array<{ value: AiApiProtocol; label: string }> = [
  { value: "auto", label: "自动适配协议（推荐：Gemini/Claude/DeepSeek 走 Chat，GPT-5/6 走 Responses）" },
  { value: "openai-completions", label: "OpenAI Chat Completions (/chat/completions)" },
  { value: "openai-responses", label: "OpenAI Responses (/responses)" },
  { value: "anthropic-messages", label: "Anthropic Messages (/messages)" },
  { value: "google-genai", label: "Google Gemini 原生 (/models/:generateContent)" },
];

const PROTOCOL_SHORT: Record<string, string> = {
  auto: "自动",
  "openai-completions": "Chat",
  "openai-responses": "Responses",
  "anthropic-messages": "Anthropic",
  "google-genai": "Gemini",
};

export function AiSettings() {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [editingProviderId, setEditingProviderId] = useState<string>("default");
  const [providerName, setProviderName] = useState("主中转 / 默认服务");
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [apiProtocol, setApiProtocol] = useState<AiApiProtocol>("auto");

  // Multi-model batch selection & manual add
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const [selectedDraft, setSelectedDraft] = useState<AiSavedModelEntry[]>([]);
  const [manualModelId, setManualModelId] = useState("");
  const [manualModelProtocol, setManualModelProtocol] = useState<AiApiProtocol>("auto");

  const [working, setWorking] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [diagnosing, setDiagnosing] = useState(false);
  const lock = useRef(false), alive = useRef(false);

  const syncFormFromStatus = (value: AiStatus, targetProviderId?: string) => {
    const providers = value.providers ?? [];
    const wantedId = targetProviderId ?? value.activeProviderId ?? providers[0]?.id ?? "default";
    const profile = providers.find(p => p.id === wantedId) ?? providers[0];
    if (profile) {
      setEditingProviderId(profile.id);
      setProviderName(profile.name);
      setBaseUrl(profile.baseUrl);
      setApiProtocol(profile.api);
      setSelectedDraft(profile.models ?? []);
    } else {
      setEditingProviderId("default");
      setProviderName("默认服务");
      setBaseUrl(value.baseUrl);
      setApiProtocol(value.apiProtocol ?? "auto");
      setSelectedDraft(value.savedModels ?? []);
    }
  };

  useEffect(() => {
    alive.current = true;
    let live = true;
    void window.xinying.ai.status()
      .then(value => { if (live) { setStatus(value); syncFormFromStatus(value); } })
      .catch(cause => { if (live) setError(userFacingError(cause)); });
    return () => { live = false; alive.current = false; };
  }, []);

  const currentProvider: AiProviderProfile | undefined = useMemo(
    () => (status?.providers ?? []).find(p => p.id === editingProviderId),
    [status, editingProviderId],
  );

  const discoveredList = useMemo(() => {
    const ids = new Map<string, { id: string; label?: string; suggestedApi?: string }>();
    for (const item of status?.discoveredModels ?? []) ids.set(item.id, item);
    for (const id of status?.availableModels ?? []) {
      if (!ids.has(id)) ids.set(id, { id });
    }
    for (const item of selectedDraft) {
      if (!ids.has(item.id)) ids.set(item.id, { id: item.id, label: item.label });
    }
    return [...ids.values()];
  }, [status, selectedDraft]);

  const filteredDiscovered = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return discoveredList;
    return discoveredList.filter(item =>
      item.id.toLowerCase().includes(q)
      || (item.label?.toLowerCase().includes(q) ?? false)
      || (item.suggestedApi?.toLowerCase().includes(q) ?? false),
    );
  }, [discoveredList, modelSearch]);

  const toggleDraftModel = (id: string) => {
    setSelectedDraft(prev => {
      const exists = prev.some(item => item.id === id);
      if (exists) return prev.filter(item => item.id !== id);
      return [...prev, { id, api: apiProtocol === "auto" ? inferApiProtocolForModel(id) : apiProtocol, providerId: editingProviderId }];
    });
  };

  const updateDraftModelProtocol = (id: string, proto: AiApiProtocol) => {
    setSelectedDraft(prev => prev.map(item => item.id === id ? { ...item, api: proto } : item));
  };

  const addManualModel = () => {
    const trimmed = manualModelId.trim();
    if (!trimmed) return;
    setSelectedDraft(prev => {
      if (prev.some(item => item.id === trimmed)) return prev;
      return [...prev, {
        id: trimmed,
        api: manualModelProtocol === "auto" ? inferApiProtocolForModel(trimmed) : manualModelProtocol,
        providerId: editingProviderId,
      }];
    });
    setManualModelId("");
  };

  const perform = async (
    action: "save" | "test" | "clear" | "models" | "model" | "save-models" | "engine" | "remove-provider",
    arg?: string,
    extra?: string,
  ) => {
    if (lock.current || diagnosing) return;
    if (action === "model" && !arg) return;
    if (action === "test" && !confirm(`将使用已保存的 API 向 ${status?.model ?? "当前模型"} 发送一条短连接测试，消耗少量 Token。继续？`)) return;
    if (action === "clear" && !confirm("删除这台电脑保存的 AI API Key？对话和心影授权会保留。")) return;
    if (action === "remove-provider" && !confirm("删除该服务配置及其已保存模型？")) return;

    lock.current = true; setWorking(action); setError(""); setMessage("");
    try {
      let next: AiStatus;
      if (action === "save") {
        if (editingProviderId !== "default" || (status?.providers?.length ?? 0) > 1) {
          next = await window.xinying.ai.saveProvider({
            id: editingProviderId,
            name: providerName.trim() || "自定义服务",
            baseUrl,
            ...(apiKey.trim() ? { apiKey } : {}),
            api: apiProtocol,
            models: selectedDraft,
          });
        } else {
          next = await window.xinying.ai.configure({
            baseUrl,
            ...(apiKey.trim() ? { apiKey } : {}),
            api: apiProtocol,
          });
        }
        setApiKey("");
        syncFormFromStatus(next, editingProviderId);
        setMessage("已加密保存在本机，尚未消耗 Token 进行验证。");
      } else if (action === "test") {
        next = await window.xinying.ai.test();
        setMessage(next.verificationNote);
      } else if (action === "models") {
        next = await window.xinying.ai.pullModels(editingProviderId);
        setModelMenuOpen(true);
        const count = next.discoveredModels?.length ?? next.availableModels?.length ?? 0;
        setMessage(`已拉取 ${count} 个可用模型，请在下方勾选需要保存的模型后点“保存已选模型”。`);
      } else if (action === "model" && arg) {
        next = await window.xinying.ai.selectModel(arg, extra);
        setMessage(`已切换当前导演模型为 ${next.model}`);
      } else if (action === "save-models") {
        next = await window.xinying.ai.saveModels(selectedDraft, editingProviderId);
        syncFormFromStatus(next, editingProviderId);
        setMessage(`已保存 ${selectedDraft.length} 个模型，可在 AI 导演台随时切换。`);
      } else if (action === "engine" && arg) {
        next = await window.xinying.ai.setEngineMode(arg as AiEngineMode);
        setMessage(arg === "harness" ? "已切换为 DeepSeek Harness 架构引擎（支持多协议流式、规划模式、任务清单、子代理与即时切模型）。" : "已切换为官方 Codex 兼容引擎。");
      } else if (action === "remove-provider" && arg) {
        next = await window.xinying.ai.removeProvider(arg);
        syncFormFromStatus(next);
        setMessage("已移除该服务配置。");
      } else {
        next = await window.xinying.ai.clearKey();
        setApiKey("");
        syncFormFromStatus(next);
        setMessage("已删除本机 API Key，对话已保留。");
      }
      if (alive.current) setStatus(next);
    } catch (cause) {
      if (alive.current) setError(userFacingError(cause));
    } finally {
      lock.current = false;
      if (alive.current) setWorking("");
    }
  };

  const startNewProvider = () => {
    const newId = `provider-${Date.now().toString(36)}`;
    setEditingProviderId(newId);
    setProviderName("新增中转 / 服务商");
    setBaseUrl("https://");
    setApiKey("");
    setApiProtocol("openai-completions");
    setSelectedDraft([]);
    setMessage("正在新建服务商配置，填写地址与 API Key 后点击“保存 API 配置”。");
    setError("");
  };

  const savedCount = status?.savedModels?.length ?? 0;
  const engineMode: AiEngineMode = status?.engineMode ?? "harness";

  return (
    <section className="ai-settings-section" aria-label="AI 导演设置">
      <div className="page-heading">
        <div>
          <span className="eyebrow">AI DIRECTOR · HARNESS</span>
          <h1><Bot size={28} /> 内置 AI 导演</h1>
          <p>支持多服务商、多模型批量存储与导演台即时切换，内置 DeepSeek Harness 架构（全协议流式、规划模式、任务清单、子代理并行与步骤插队）。</p>
        </div>
        <span className="ai-state">{status?.configured ? "已配置" : "待配置"}</span>
      </div>

      {/* Engine Mode Selector */}
      <div className="ai-harness-engine-card">
        <div className="ai-harness-engine-info">
          <strong><Sparkles size={15} /> 执行引擎架构</strong>
          <span>
            {engineMode === "harness"
              ? "Harness 原生引擎：直连 OpenAI Chat / Responses / Anthropic / Gemini 四协议，零子进程冷启动，支持思考流、工具轨、规划模式、子代理与中途切模型。"
              : "Codex 兼容引擎：通过内置 Codex 进程运行（仅支持 OpenAI Responses 协议）。"}
          </span>
        </div>
        <div className="ai-harness-engine-toggle" role="radiogroup" aria-label="执行引擎架构">
          <ProductButton
            type="button"
            className={engineMode === "harness" ? "is-active" : ""}
            disabled={Boolean(working) || diagnosing}
            onClick={() => void perform("engine", "harness")}
          >
            Harness 原生引擎（推荐）
          </ProductButton>
          <ProductButton
            type="button"
            className={engineMode === "codex" ? "is-active" : ""}
            disabled={Boolean(working) || diagnosing}
            onClick={() => void perform("engine", "codex")}
          >
            Codex 兼容引擎
          </ProductButton>
        </div>
      </div>

      {/* Provider Tabs */}
      <div className="ai-provider-tabs" aria-label="API 服务商列表">
        {(status?.providers ?? []).map(provider => (
          <ProductButton
            key={provider.id}
            type="button"
            className={`ai-provider-tab${editingProviderId === provider.id ? " is-active" : ""}`}
            onClick={() => {
              setEditingProviderId(provider.id);
              setProviderName(provider.name);
              setBaseUrl(provider.baseUrl);
              setApiProtocol(provider.api);
              setSelectedDraft(provider.models ?? []);
              setApiKey("");
              setError("");
            }}
          >
            <span>{provider.name}</span>
            <small>{provider.models.length} 模型</small>
          </ProductButton>
        ))}
        <ProductButton type="button" className="ai-provider-tab is-add" onClick={startNewProvider}>
          <Plus size={14} /> 新增服务商
        </ProductButton>
      </div>

      <form className="ai-settings-form" onSubmit={event => { event.preventDefault(); void perform("save"); }}>
        <div className="ai-settings-grid">
          <label>
            服务名称
            <ProductInput
              aria-label="服务名称"
              type="text"
              value={providerName}
              onChange={event => setProviderName(event.target.value)}
              placeholder="例如：BlueAI 中转 / Gemini 通道"
            />
          </label>
          <label>
            接口协议
            <select
              aria-label="API 接口协议"
              value={apiProtocol}
              onChange={event => setApiProtocol(event.target.value as AiApiProtocol)}
            >
              {PROTOCOL_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </label>
        </div>

        <label>
          服务地址
          <ProductInput
            aria-label="AI 服务地址"
            type="url"
            value={baseUrl}
            onChange={event => setBaseUrl(event.target.value)}
            spellCheck={false}
            autoComplete="off"
            placeholder="https://api.openai.com/v1"
          />
        </label>

        <label>
          API Key
          <ProductInput
            aria-label="AI API Key"
            type="password"
            value={apiKey}
            onChange={event => setApiKey(event.target.value)}
            autoComplete="new-password"
            placeholder={currentProvider?.hasKey || status?.configured ? `已保存 ${currentProvider?.maskedKey || status?.maskedKey}，留空保持不变` : "仅保存在本机系统安全存储"}
          />
        </label>

        <div className="ai-settings-facts">
          <span><Bot size={16} /> 当前模型：{status?.model ?? "—"}（{PROTOCOL_SHORT[status?.activeProtocol ?? status?.apiProtocol ?? "auto"] ?? status?.activeProtocol}）</span>
          <span><Cpu size={16} /> 已存模型：{savedCount} 个</span>
          <span><ShieldCheck size={16} /> {status?.secureStorageAvailable ? "系统加密存储可用" : "正在检查安全存储"}</span>
          <span>官方引擎 {status?.runtimeVersion ?? "…"} · {status?.runtimeAvailable ? "已随 Pro 安装" : "检测中或未安装"}</span>
        </div>

        <label>
          当前默认导演模型
          <select
            aria-label="AI 导演模型"
            disabled={Boolean(working) || diagnosing || Boolean(status?.operationInProgress) || !status?.configured}
            value={status?.model ?? ""}
            onChange={event => {
              const found = (status?.savedModels ?? []).find(m => m.id === event.target.value);
              void perform("model", event.target.value, found?.providerId);
            }}
          >
            {modelOptions(status)}
          </select>
        </label>

        {/* Multi-model storage menu */}
        <div className="ai-model-bank">
          <div className="ai-model-bank-head">
            <div>
              <strong>多模型仓库（一次勾选保存多个模型，导演台随时切换）</strong>
              <p className="ai-caption">拉取目录后可一次勾选 Gemini 4、GPT-6、Claude、DeepSeek 等多个模型并分别指定协议，切换时无需重新拉取。</p>
            </div>
            <div className="ai-model-bank-actions">
              <ProductButton
                type="button"
                disabled={Boolean(working) || diagnosing || !status?.configured}
                onClick={() => void perform("models")}
              >
                <RefreshCw size={14} /> {working === "models" ? "拉取中…" : "拉取模型"}
              </ProductButton>
              <ProductButton
                type="button"
                onClick={() => setModelMenuOpen(v => !v)}
              >
                {modelMenuOpen ? "收起模型菜单" : `管理模型菜单 (${selectedDraft.length})`}
              </ProductButton>
            </div>
          </div>

          {/* Saved model chips */}
          {selectedDraft.length > 0 && (
            <div className="ai-saved-model-chips" aria-label="已选模型列表">
              {selectedDraft.map(item => (
                <div key={item.id} className={`ai-saved-model-chip${status?.model === item.id ? " is-current" : ""}`}>
                  <ProductButton
                    type="button"
                    className="ai-saved-model-chip-main"
                    title="设为当前导演模型"
                    disabled={Boolean(working) || !status?.configured}
                    onClick={() => void perform("model", item.id, editingProviderId)}
                  >
                    {status?.model === item.id && <Check size={12} />}
                    <span>{item.id}</span>
                  </ProductButton>
                  <select
                    aria-label={`${item.id} 协议`}
                    className="ai-saved-model-proto"
                    value={item.api ?? "auto"}
                    onChange={event => updateDraftModelProtocol(item.id, event.target.value as AiApiProtocol)}
                  >
                    <option value="auto">Auto</option>
                    <option value="openai-completions">Chat</option>
                    <option value="openai-responses">Responses</option>
                    <option value="anthropic-messages">Anthropic</option>
                    <option value="google-genai">Gemini</option>
                  </select>
                  <ProductButton
                    type="button"
                    className="ai-saved-model-remove"
                    aria-label={`移除 ${item.id}`}
                    onClick={() => toggleDraftModel(item.id)}
                  >
                    <X size={12} />
                  </ProductButton>
                </div>
              ))}
            </div>
          )}

          {modelMenuOpen && (
            <div className="ai-model-picker-drawer" aria-label="批量模型选择菜单">
              <div className="ai-model-picker-toolbar">
                <div className="ai-model-picker-search">
                  <Search size={14} />
                  <ProductInput
                    type="search"
                    value={modelSearch}
                    onChange={event => setModelSearch(event.target.value)}
                    placeholder="过滤模型（如 gemini-4、gpt-6、claude、deepseek）…"
                    aria-label="搜索拉取的模型"
                  />
                </div>
                <ProductButton
                  type="button"
                  onClick={() => {
                    const next = new Map(selectedDraft.map(item => [item.id, item]));
                    for (const item of filteredDiscovered.slice(0, 30)) {
                      if (!next.has(item.id)) {
                        next.set(item.id, {
                          id: item.id,
                          api: apiProtocol === "auto" ? inferApiProtocolForModel(item.id) : apiProtocol,
                          providerId: editingProviderId,
                        });
                      }
                    }
                    setSelectedDraft([...next.values()]);
                  }}
                >
                  全选当前结果
                </ProductButton>
                <ProductButton type="button" onClick={() => setSelectedDraft([])}>清空</ProductButton>
              </div>

              <div className="ai-model-picker-grid">
                {filteredDiscovered.length === 0 && (
                  <p className="ai-caption">暂无目录模型。请先点“拉取模型”，或在下方手动添加模型 ID。</p>
                )}
                {filteredDiscovered.map(item => {
                  const checked = selectedDraft.some(s => s.id === item.id);
                  const suggested = inferApiProtocolForModel(item.id);
                  return (
                    <label key={item.id} className={`ai-model-picker-option${checked ? " is-checked" : ""}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDraftModel(item.id)}
                      />
                      <span className="ai-model-picker-option-id">{item.id}</span>
                      <span className="ai-model-picker-option-tag">{PROTOCOL_SHORT[suggested] ?? suggested}</span>
                    </label>
                  );
                })}
              </div>

              <div className="ai-model-manual-add">
                <ProductInput
                  type="text"
                  value={manualModelId}
                  onChange={event => setManualModelId(event.target.value)}
                  onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addManualModel(); } }}
                  placeholder="手动添加模型 ID（如 gemini-4-neon / gpt-6.2-sol / claude-opus-5-5）"
                  aria-label="手动添加模型 ID"
                />
                <select
                  aria-label="手动模型协议"
                  value={manualModelProtocol}
                  onChange={event => setManualModelProtocol(event.target.value as AiApiProtocol)}
                >
                  <option value="auto">自动识别协议</option>
                  <option value="openai-completions">OpenAI Chat</option>
                  <option value="openai-responses">OpenAI Responses</option>
                  <option value="anthropic-messages">Anthropic</option>
                  <option value="google-genai">Google Gemini</option>
                </select>
                <ProductButton type="button" onClick={addManualModel}><Plus size={14} /> 添加</ProductButton>
              </div>

              <div className="ai-model-picker-footer">
                <span>已勾选 {selectedDraft.length} 个模型</span>
                <ProductButton
                  type="button"
                  className="primary"
                  disabled={Boolean(working) || diagnosing || !status?.configured}
                  onClick={() => void perform("save-models")}
                >
                  {working === "save-models" ? "保存中…" : `保存已选模型 (${selectedDraft.length})`}
                </ProductButton>
              </div>
            </div>
          )}
        </div>

        <p className="ai-caption">
          更换服务地址需重新输入对应密钥。Harness 原生引擎默认按模型自动路由接口协议（例如 Gemini 4 / Claude / DeepSeek 走 Chat Completions，GPT-5/6 走 Responses），并在协议不兼容时自动回退重试。
        </p>

        <div className="ai-actions">
          <ProductButton type="submit" className="primary" disabled={Boolean(working) || diagnosing || !baseUrl.trim() || !status?.secureStorageAvailable}>
            <KeyRound size={16} />{working === "save" ? "保存中…" : "保存 API 配置"}
          </ProductButton>
          <ProductButton type="button" disabled={Boolean(working) || diagnosing || !status?.configured} onClick={() => void perform("test")}>
            <RefreshCw size={16} />{working === "test" ? "正在验证模型…" : "快速测试模型（少量 Token）"}
          </ProductButton>
          {editingProviderId !== "default" && (status?.providers?.length ?? 0) > 1 && (
            <ProductButton type="button" disabled={Boolean(working) || diagnosing} onClick={() => void perform("remove-provider", editingProviderId)}>
              <Trash2 size={15} /> 删除此服务商
            </ProductButton>
          )}
          <ProductButton type="button" disabled={Boolean(working) || diagnosing || !status?.configured} onClick={() => void perform("clear")}>
            删除密钥
          </ProductButton>
        </div>

        {message && <p className="ai-notice" role="status">{message}</p>}
        {error && <p className="ai-error" role="alert">{error}</p>}
      </form>

      <AiApiDiagnosticsSettings configured={Boolean(status?.configured)} disabled={Boolean(working)} onBusy={setDiagnosing} />
      <AiAudioTranscriptionSettings />
      <AiSkillsSettings />
      <AiPythonCacheSettings />
      <AiAttachmentStorageSettings />
      <ManagedBackupSettings />
    </section>
  );
}
