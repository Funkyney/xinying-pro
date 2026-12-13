import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Cpu, Search, Settings2, Sparkles } from "lucide-react";
import type { AiStatus } from "../shared/ai-contracts";
import { inferApiProtocolForModel } from "../shared/ai-harness-contracts";
import { collectDirectorModelChoices, type DirectorModelChoice } from "./director-model-options";

interface AiModelPickerMenuProps {
  status: AiStatus | null;
  disabled?: boolean;
  onSelect: (model: string, providerId?: string) => void | Promise<void>;
  onOpenSettings?: () => void;
}

const PROTOCOL_LABELS: Record<string, string> = {
  "openai-completions": "Chat",
  "openai-responses": "Responses",
  "anthropic-messages": "Anthropic",
  "google-genai": "Gemini",
  auto: "Auto",
};

export function AiModelPickerMenu({ status, disabled, onSelect, onOpenSettings }: AiModelPickerMenuProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const choices = useMemo(() => collectDirectorModelChoices(status), [status]);
  const currentModel = status?.model ?? "";
  const currentProviderId = status?.activeProviderId ?? "default";

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return choices;
    return choices.filter(c =>
      c.model.toLowerCase().includes(q)
      || c.label.toLowerCase().includes(q)
      || (c.providerName?.toLowerCase().includes(q) ?? false),
    );
  }, [choices, query]);

  const grouped = useMemo(() => {
    const groups = new Map<string, { title: string; items: DirectorModelChoice[] }>();
    for (const item of filtered) {
      const groupKey = item.saved ? (item.providerName || "已保存模型") : "目录发现（未固定）";
      const bucket = groups.get(groupKey) ?? { title: groupKey, items: [] };
      bucket.items.push(item);
      groups.set(groupKey, bucket);
    }
    return [...groups.values()];
  }, [filtered]);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => searchRef.current?.focus(), 0);
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const activeChoice = choices.find(c => c.model === currentModel && (!c.providerId || c.providerId === currentProviderId))
    ?? choices.find(c => c.model === currentModel);
  const activeProtocol = activeChoice?.api && activeChoice.api !== "auto"
    ? activeChoice.api
    : status?.activeProtocol ?? inferApiProtocolForModel(currentModel);

  return (
    <div ref={containerRef} className="ai-model-switcher">
      <button
        type="button"
        className="ai-model-switcher-trigger"
        aria-label="切换导演推理模型"
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled || !status?.configured}
        title={`当前推理模型：${currentModel || "未配置"}（${PROTOCOL_LABELS[activeProtocol] ?? activeProtocol}）`}
        onClick={() => setOpen(v => !v)}
      >
        <Cpu size={14} />
        <span className="ai-model-switcher-name">{activeChoice?.label || currentModel || "选择模型"}</span>
        <span className="ai-model-switcher-proto">{PROTOCOL_LABELS[activeProtocol] ?? activeProtocol}</span>
        <ChevronDown size={13} />
      </button>

      {/* Keep a visually hidden native select for keyboard/accessibility/test parity */}
      <select
        aria-label="导演推理模型"
        className="sr-only"
        tabIndex={-1}
        value={currentModel}
        disabled={disabled || !status?.configured}
        onChange={event => {
          const picked = choices.find(c => c.model === event.target.value);
          void onSelect(event.target.value, picked?.providerId);
        }}
      >
        {choices.length ? choices.map(c => (
          <option key={c.key} value={c.model}>{c.label}</option>
        )) : <option value="">尚未配置</option>}
      </select>

      {open && (
        <div className="ai-model-switcher-popover" role="listbox" aria-label="已保存的推理模型">
          <div className="ai-model-switcher-search">
            <Search size={13} />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="搜索已保存模型或服务商…"
              aria-label="搜索推理模型"
            />
          </div>
          <div className="ai-model-switcher-list">
            {grouped.length === 0 && (
              <p className="ai-model-switcher-empty">没有匹配的模型，可在 API 设置中拉取或手动添加。</p>
            )}
            {grouped.map(group => (
              <div key={group.title} className="ai-model-switcher-group">
                <div className="ai-model-switcher-group-title">{group.title}</div>
                {group.items.map(item => {
                  const isActive = item.model === currentModel && (!item.providerId || item.providerId === currentProviderId);
                  const proto = item.api && item.api !== "auto" ? item.api : inferApiProtocolForModel(item.model);
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      className={`ai-model-switcher-item${isActive ? " is-active" : ""}`}
                      onClick={() => {
                        setOpen(false);
                        setQuery("");
                        void onSelect(item.model, item.providerId);
                      }}
                    >
                      <span className="ai-model-switcher-item-main">
                        <span className="ai-model-switcher-item-label">{item.label}</span>
                        {item.label !== item.model && <span className="ai-model-switcher-item-id">{item.model}</span>}
                      </span>
                      <span className="ai-model-switcher-item-meta">
                        <span className="ai-model-switcher-badge">{PROTOCOL_LABELS[proto] ?? proto}</span>
                        {isActive && <Check size={14} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="ai-model-switcher-footer">
            <span className="ai-model-switcher-hint">
              <Sparkles size={12} /> {status?.engineMode === "codex" ? "Codex 兼容引擎" : "Harness 引擎 · 即时切换"}
            </span>
            {onOpenSettings && (
              <button
                type="button"
                className="ai-model-switcher-settings"
                onClick={() => { setOpen(false); onOpenSettings(); }}
              >
                <Settings2 size={12} /> 管理模型
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

