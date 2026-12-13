import { useEffect, useRef, useState } from "react";
import { ImagePlus, RotateCcw, Save, RefreshCw } from "lucide-react";
import { type HomeCoverApi, type HomeCoverChoice, type HomeCoverState, type HomeCoverTarget, type HomeCoverTheme } from "../shared/home-cover";
import { ProductButton, ProductInput } from "./liqui/ProductControls";
import { HomeCoverScene, homeCoverApi, useHomeCoverConfiguration, type HomeCoverPlaybackState } from "./HomeCoverScene";
import { userFacingError } from "./interaction";
import "./home-cover.css";

const playbackLabels: Record<HomeCoverPlaybackState["status"], string> = {
  static: "当前显示静态封面",
  loading: "正在加载动态封面…",
  playing: "正在播放 · 静音循环",
  paused: "动态封面已暂停",
  reduced: "系统已启用减少动态效果，当前显示静态封面",
  failed: "播放失败 · 已回退静态封面",
};

export interface HomeCoverSettingsProps {
  api?: HomeCoverApi; theme?: HomeCoverTheme; builtinImages: Record<HomeCoverTheme, string>;
  builtinLoops?: Partial<Record<HomeCoverTheme, string>>;
  active?: boolean;
}
export function HomeCoverSettings({ api = homeCoverApi(), theme = "light", builtinImages, builtinLoops, active = true }: HomeCoverSettingsProps) {
  const config = useHomeCoverConfiguration(api), [target, setTarget] = useState<HomeCoverTarget>(theme);
  const previewTheme = target === "both" ? theme : target;
  const current = config.state?.[previewTheme];
  const [draft, setDraft] = useState<HomeCoverChoice | null>(null), [dirty, setDirty] = useState(false), [working, setWorking] = useState(""), [error, setError] = useState(""), [message, setMessage] = useState("");
  const [fallback, setFallback] = useState(false);
  const [playbackState, setPlaybackState] = useState<HomeCoverPlaybackState>({ status: "loading", reason: "" });
  const busy = useRef(false), mounted = useRef(true), revision = useRef<number | null>(null);
  const drafts = useRef(new Map<HomeCoverTarget, { value: HomeCoverChoice; dirty: boolean; revision: number | null }>());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { setFallback(false); }, [previewTheme, draft?.mode, draft?.asset?.id, draft?.dynamic]);
  useEffect(() => { if (!dirty && current) { setDraft(structuredClone(current)); revision.current = config.state!.revision; } }, [config.state, previewTheme, dirty]);
  const chooseTarget = (next: HomeCoverTarget) => {
    if (draft) drafts.current.set(target, { value: structuredClone(draft), dirty, revision: revision.current });
    const saved = drafts.current.get(next), nextTheme = next === "both" ? theme : next;
    setDraft(saved ? structuredClone(saved.value) : config.state ? structuredClone(config.state[nextTheme]) : null);
    setDirty(saved?.dirty ?? false); revision.current = saved ? saved.revision : config.state?.revision ?? null;
    setTarget(next); setError(""); setMessage("");
  };
  const change = (patch: Partial<HomeCoverChoice>) => { if (draft) { setDraft({ ...draft, ...patch }); setDirty(true); setMessage(""); } };
  const perform = async (kind: string, action: () => Promise<HomeCoverState | null>) => {
    if (busy.current || !api) return;
    busy.current = true; setWorking(kind); setError(""); setMessage("");
    try {
      const next = await action();
      if (mounted.current && next) { config.accept(next); setDirty(false); revision.current = next.revision; setMessage(kind === "reset" ? "已恢复默认封面。" : "封面已保存到本机。"); }
    } catch (cause) { if (mounted.current) setError(`${userFacingError(cause)} 当前有效封面未更改。`); }
    finally { busy.current = false; if (mounted.current) setWorking(""); }
  };
  const previewState = config.state && draft ? { ...config.state, [previewTheme]: draft } : config.state;
  return <section className="home-cover-settings settings-card" aria-labelledby="home-cover-title" aria-busy={Boolean(working)}>
    <header><div><h2 id="home-cover-title">首页封面</h2><p>日间与夜间可分别设置，或共用本地图片、静音循环视频。仅保存在本机，不上传。</p></div></header>
    <div className="home-cover-theme-tabs" role="tablist" aria-label="封面应用主题">{(["light", "dark", "both"] as const).map((item, index) => <ProductButton key={item} id={`home-cover-theme-${item}`} type="button" role="tab" tabIndex={target === item ? 0 : -1} aria-selected={target === item} aria-controls="home-cover-editor" className={`button ghost${target === item ? " active" : ""}`} disabled={Boolean(working)} onClick={() => chooseTarget(item)} onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault(); const next = event.key === "Home" ? 0 : event.key === "End" ? 2 : (index + (event.key === "ArrowRight" ? 1 : 2)) % 3;
      chooseTarget((["light", "dark", "both"] as const)[next]);
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
    }}>{["日间", "夜间", "日夜共用"][index]}</ProductButton>)}</div>
    <div id="home-cover-editor" className="home-cover-editor" role="tabpanel" aria-labelledby={`home-cover-theme-${target}`}>
      <div className="home-cover-preview" data-theme={previewTheme} aria-label={`${previewTheme === "light" ? "日间" : "夜间"}封面预览`}>
        <HomeCoverScene theme={previewTheme} state={previewState} api={api} builtinImage={builtinImages[previewTheme]} builtinLoop={builtinLoops?.[previewTheme]} className="home-cover-preview-media" alt="当前首页封面预览" active={active} onFallback={() => setFallback(true)} onPlaybackState={setPlaybackState} />
        <span>{draft?.asset && draft.mode === "custom" ? draft.asset.kind === "video" ? "本地视频 · 静音循环" : "本地图片" : "默认封面"}</span>
      </div>
      <div className="home-cover-controls">
        {draft?.asset && <p className="home-cover-file" title={draft.asset.name}>{draft.asset.name}<small>{draft.asset.width} × {draft.asset.height}{draft.asset.durationSeconds ? ` · ${draft.asset.durationSeconds.toFixed(1)} 秒` : ""}</small></p>}
        <div className="home-cover-source"><ProductButton type="button" className="button ghost" disabled={!draft || Boolean(working)} aria-pressed={draft?.mode !== "custom"} onClick={() => change({ mode: draft?.dynamic ? "builtin-motion" : "builtin-static" })}>默认封面</ProductButton><ProductButton type="button" className="button ghost" disabled={!draft?.asset || Boolean(working)} aria-pressed={draft?.mode === "custom"} onClick={() => change({ mode: "custom" })}>自定义封面</ProductButton></div>
        <label className="home-cover-motion"><ProductInput type="checkbox" checked={draft?.dynamic ?? true} disabled={!draft || Boolean(working)} onChange={event => change({ dynamic: event.target.checked, ...(draft?.mode !== "custom" ? { mode: event.target.checked ? "builtin-motion" : "builtin-static" } : {}) })} />播放动态封面<span>减少动态效果模式始终显示静态画面。</span></label>
        {draft && <p className="home-cover-playback" data-playback={playbackState.status} aria-live="polite">{playbackState.status === "paused" && playbackState.reason ? playbackState.reason : playbackLabels[playbackState.status]}</p>}
        {(["x", "y"] as const).map((axis, index) => <label className="home-cover-position" key={axis}><span>{["横向位置", "纵向位置"][index]}</span><ProductInput type="range" min={0} max={100} step={1} value={draft?.position[axis] ?? 50} disabled={!draft || Boolean(working)} onChange={event => change({ position: { ...draft!.position, [axis]: Number(event.target.value) } })} /><output>{draft?.position[axis] ?? 50}%</output></label>)}
        <p className="home-cover-limits">JPEG、PNG、WebP ≤64 MB；MP4、WebM ≤256 MB、120 秒。至少320×180，原文件保持不变。</p>
        <div className="home-cover-actions"><ProductButton type="button" className="button secondary" disabled={!api || !config.state || Boolean(working)} onClick={() => void perform("import", () => api!.import({ theme: target }))}><ImagePlus size={15} />{working === "import" ? "正在导入…" : "选择图片或视频"}</ProductButton><ProductButton type="button" className="button primary" disabled={!dirty || !draft || !config.state || Boolean(working)} onClick={() => void perform("save", () => api!.update({ theme: target, expectedRevision: revision.current!, mode: draft!.mode, dynamic: draft!.dynamic, position: draft!.position }))}><Save size={15} />{working === "save" ? "正在保存…" : "保存设置"}</ProductButton><ProductButton type="button" className="button ghost" disabled={!api || !config.state || Boolean(working)} onClick={() => void perform("reset", () => api!.reset({ theme: target, expectedRevision: config.state!.revision }))}><RotateCcw size={15} />恢复默认</ProductButton></div>
      </div>
    </div>
    {(error || config.error || config.state?.warning) && <div className="home-cover-error" role="alert"><p>{error || config.error || config.state?.warning}</p><ProductButton type="button" className="button ghost" disabled={Boolean(working)} onClick={() => { setDirty(false); setError(""); void config.reload(); }}><RefreshCw size={14} />重新载入设置</ProductButton></div>}
    {!config.state && !config.error && <p className="home-cover-message" role="status">正在读取本机封面设置…</p>}
    {fallback && <p className="home-cover-message" role="status">当前画面已回退为静态封面。可重新选择文件或恢复默认，不影响其他功能。</p>}
    {message && <p className="home-cover-message" role="status">{message}</p>}
  </section>;
}
