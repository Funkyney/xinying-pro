import { useEffect, useRef, useState } from "react";
import { ArrowUp, RotateCcw } from "lucide-react";
import type { AiImageEditInput, AiImageEditState } from "../shared/ai-image-edit";
import type { GenerationCapabilities } from "../shared/contracts";
import { modelProfile } from "../shared/model-profiles";
import { generationModelDisabled, generationModelSuffix, useGenerationModelProfiles, useGenerationModels } from "./generation-model-store";
import { userFacingError } from "./interaction";
import { imageConstraints, imageGenerationIssues } from "../shared/image-generation-constraints";
import { ImageModelLimits } from "./components/ImageModelLimits";
import { quickOptionsIssue } from "../shared/ai-quick-generation";
import { validImageOutputFormat } from "../shared/image-output-format";
import { ImageOutputFormatControl } from "./components/ImageOutputFormatControl";
import { imageResultReferenceIssue } from "../shared/image-result-reference";
import { allowsPromptlessImageProcessing, imageProcessingPromptIssue, isPromptlessImageProcessingSelection } from "../shared/promptless-image-processing";
import { adaptGenerationModelSettings } from "../shared/generation-model-switch";
import { generationModelAdaptationNote } from "./generation-model-adaptation-note";

interface Draft extends AiImageEditInput { attempted: boolean }
const empty = (): Draft => ({ requestId: crypto.randomUUID(), prompt: "", modelName: "", aspectRatio: "1:1", resolution: "2K", attempted: false });
const quickEditOptionsIssue = (value: AiImageEditInput) => quickOptionsIssue({ mode: "reference-image", modelName: value.modelName, aspectRatio: value.aspectRatio, resolution: value.resolution, count: 1, networkEnabled: false, imageBackground: "default", imageOutputFormat: value.imageOutputFormat });
export function AiImageQuickEdit({ conversationId, submissionId, resultId }: { conversationId: string; submissionId: string; resultId: string }) {
  const { images } = useGenerationModelProfiles();
  const directory = useGenerationModels();
  const key = `xinying:chat-image-quick-edit:v1:${conversationId}:${submissionId}:${resultId}`;
  const [draft, setDraft] = useState<Draft>(empty), [ready, setReady] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [note, setNote] = useState(""), [state, setState] = useState<AiImageEditState | null>(null);
  const [capabilities, setCapabilities] = useState<GenerationCapabilities | null>(null), [capabilityError, setCapabilityError] = useState("");
  const [referenceIssue, setReferenceIssue] = useState<string | null>(null);
  const epoch = useRef(0), working = useRef(false), current = useRef(draft);
  const save = (next: Draft) => {
    // A request must be durable before invoking the host. Storage failure is
    // visible and stops submission; never create a fresh ID after an IPC error.
    localStorage.setItem(key, JSON.stringify(next)); current.current = next; setDraft(next);
  };
  useEffect(() => {
    const identity = ++epoch.current;
    setReady(false); setError(""); setState(null); setReferenceIssue(null);
    void (async () => {
      try {
        const source = await window.xinying.ai.editChatGenerationResult(conversationId, submissionId, resultId);
        if (identity !== epoch.current) return;
        setReferenceIssue(imageResultReferenceIssue(source.result));
        const stored = localStorage.getItem(key);
        let value: Draft = { ...empty(), modelName: source.initial.modelName, aspectRatio: source.initial.aspectRatio, resolution: source.initial.resolution,
          ...(source.initial.imageOutputFormat !== undefined ? { imageOutputFormat: source.initial.imageOutputFormat } : {}) };
        if (stored) {
          const candidate = JSON.parse(stored) as Draft;
          if (!candidate || !/^[0-9a-f-]{36}$/i.test(candidate.requestId) || typeof candidate.prompt !== "string"
            || typeof candidate.attempted !== "boolean" || candidate.imageOutputFormat !== undefined && !validImageOutputFormat(candidate.imageOutputFormat)
            || ![candidate.modelName, candidate.aspectRatio, candidate.resolution].every(item => typeof item === "string" && item.length > 0)) throw Error("改图草稿无法读取，未重置请求或提交，请保留当前记录");
          value = candidate;
        }
        save(value);
        const observed = await window.xinying.ai.quickEditChatImageState(conversationId, submissionId, resultId, value.requestId);
        if (identity !== epoch.current) return;
        setState(observed); setReady(true);
      } catch (cause) { if (identity === epoch.current) setError(userFacingError(cause)); }
    })();
    return () => { epoch.current++; };
  }, [conversationId, submissionId, resultId]);
  useEffect(() => {
    let live = true; setCapabilities(null); setCapabilityError("");
    if (window.xinying.generationCapabilities) void window.xinying.generationCapabilities("image-generation")
      .then(value => { if (live) setCapabilities(value); }).catch(cause => { if (live) setCapabilityError(userFacingError(cause)); });
    return () => { live = false; };
  }, [conversationId, submissionId, resultId, directory.scopeKey, directory.checkedAt]);
  const change = (patch: Partial<Draft>) => { try { save({ ...current.current, ...patch }); setError(""); } catch (cause) { setError(userFacingError(cause)); } };
  const run = async (action: "submit" | "check") => {
    if (working.current || !ready) return;
    working.current = true; setBusy(true); setError(""); setNote("");
    const identity = epoch.current;
    try {
      let observed: AiImageEditState;
      if (action === "check") observed = await window.xinying.ai.quickEditChatImageState(conversationId, submissionId, resultId, current.current.requestId);
      else {
        if (referenceIssue) throw Error(referenceIssue);
        const problems = imageGenerationIssues(current.current, 1, capabilities);
        if (problems.length) throw Error(problems.join("；"));
        const quickIssue = quickEditOptionsIssue(current.current); if (quickIssue) throw Error(quickIssue);
        const { attempted: _attempted, ...input } = current.current;
        save({ ...current.current, attempted: true });
        observed = await window.xinying.ai.quickEditChatImage(conversationId, submissionId, resultId, input);
      }
      if (identity !== epoch.current) return;
      setState(observed);
      if (observed.submitted) setNote("已提交，进度和新图会显示在聊天及结果库。原图保持不变。");
      else if (observed.pending) setNote("原操作仍在处理；请稍后核对，不要重复生成。");
      else if (action === "check") {
        // Host proved no batch and no operation is active. Only a future
        // explicit click can create a new paid request.
        save({ ...current.current, requestId: crypto.randomUUID(), attempted: false });
        setNote("已核对：没有提交生成。可继续修改后再次点击生成。");
      } else { save({ ...current.current, attempted: false }); setNote("已取消，未生成。"); }
    } catch (cause) { if (identity === epoch.current) setError(userFacingError(cause)); }
    finally { working.current = false; if (identity === epoch.current) setBusy(false); }
  };
  const locked = !ready || busy || draft.attempted || Boolean(state?.pending || state?.submitted) || Boolean(referenceIssue);
  const profile = modelProfile(draft.modelName);
  const catalog = capabilities?.models.find(item => item.name === draft.modelName);
  const availabilityIssue = catalog?.unavailableReason ?? catalog?.localReferenceIssue ?? profile?.localReferenceIssue ?? (capabilities && !catalog ? "当前官方目录未提供此模型" : undefined);
  const constraints = imageConstraints(draft.modelName, capabilities);
  const issues = imageGenerationIssues(draft, 1, capabilities);
  const quickIssue = ready ? quickEditOptionsIssue(draft) : null;
  const processing = isPromptlessImageProcessingSelection({ modelName: draft.modelName, mode: "image-generation" });
  const processingIssue = imageProcessingPromptIssue({ modelName: draft.modelName, mode: "image-generation" }, draft.prompt);
  const promptAllowed = Boolean(draft.prompt.trim()) || allowsPromptlessImageProcessing({ modelName: draft.modelName, mode: "image-generation" }, ["image"]);
  const valid = !referenceIssue && !availabilityIssue && issues.length === 0 && !quickIssue && !processingIssue;
  return <section className="ai-image-quick-edit" aria-label="直接修改当前图片">
    <header><strong>改这张图</strong><small>自动引用当前原图</small></header>
    {referenceIssue && <p className="ai-caption" role="status">{referenceIssue}</p>}
    <label className="ai-image-edit-prompt"><span className="sr-only">修改要求</span><textarea aria-label="图片修改要求" rows={3} maxLength={100_000}
      placeholder={processing ? "图片高清仅提升清晰度，请保持提示词为空；修改服装或画面请选择图片生成模型。" : "例如：衣服改为黑色西装，人物、姿势和背景保持不变。"} value={draft.prompt} disabled={locked} onChange={event => change({ prompt: event.target.value })} /></label>
    <div className="ai-image-edit-options"><select aria-label="改图模型" value={draft.modelName} disabled={locked} onChange={event => {
      if (event.target.value === draft.modelName) return;
      const adapted = adaptGenerationModelSettings({ modelName: draft.modelName, mode: "image-generation" as const, aspectRatio: draft.aspectRatio,
        resolution: draft.resolution, imageOutputFormat: draft.imageOutputFormat }, event.target.value, { materialKinds: ["image"] });
      change({ modelName: adapted.settings.modelName, aspectRatio: adapted.settings.aspectRatio, resolution: adapted.settings.resolution,
        imageOutputFormat: adapted.settings.imageOutputFormat });
      setNote(generationModelAdaptationNote(adapted));
    }}>
      {!profile && <option value={draft.modelName}>{draft.modelName || "读取模型…"}</option>}
      {images.map(item => <option key={item.name} value={item.name} disabled={generationModelDisabled(item.name)}>{item.name.replace("Nanobanana", "Banana")}{generationModelSuffix(item.name)}</option>)}
    </select><select aria-label="改图比例" value={draft.aspectRatio} disabled={locked || profile?.parameterSupport?.aspect === false} onChange={event => change({ aspectRatio: event.target.value })}>
      {!constraints?.aspectRatios.includes(draft.aspectRatio) && <option value={draft.aspectRatio} disabled>{draft.aspectRatio}（需重选）</option>}
      {constraints?.aspectRatios.map(value => <option key={value}>{value}</option>)}
    </select><select aria-label="改图分辨率" value={draft.resolution} disabled={locked || profile?.parameterSupport?.resolution === false} onChange={event => change({ resolution: event.target.value })}>
      {!constraints?.resolutions.includes(draft.resolution) && <option value={draft.resolution} disabled>{draft.resolution}（需重选）</option>}
      {constraints?.resolutions.map(value => <option key={value}>{value}</option>)}
    </select><ImageOutputFormatControl modelName={draft.modelName} value={draft.imageOutputFormat} label="改图输出格式" disabled={locked} onChange={imageOutputFormat => change({ imageOutputFormat })} /></div>
    <ImageModelLimits modelName={draft.modelName} count={1} capabilities={capabilities} />
    <small className="ai-caption">只参考这张原图 · 生成 1 个图片任务 · 联网与优化关闭</small>
    <small className="ai-caption">按图片模型的官方规则处理参考图，不需要先注册视频角色库；官方内容审核仍生效。</small>
    {availabilityIssue && <p className="ai-caption" role="status">{availabilityIssue}，请选择其他模型；未自动替换。</p>}
    {capabilityError && <small className="ai-caption">模型目录暂未核实；生成前仍须通过官方检查。{capabilityError}</small>}
    {quickIssue && <small className="ai-caption" role="status">{quickIssue}</small>}
    {processingIssue && <small className="ai-caption" role="status">{processingIssue}</small>}
    {!valid && ready && !referenceIssue && <small role="status">请为所选模型明确选择支持的比例和分辨率或图片格式。</small>}
    <div className="ai-image-edit-actions">{state?.submitted
      ? <button type="button" disabled={busy} onClick={() => { try { save({ ...current.current, requestId: crypto.randomUUID(), attempted: false }); setState(null); setNote("这是新的一次改图，再次生成可能扣费；参考图仍为上方这张原图。"); } catch (cause) { setError(userFacingError(cause)); } }}><RotateCcw size={14} />开始新的改图</button>
      : draft.attempted || state?.pending
        ? <button type="button" disabled={busy || !ready} onClick={() => void run("check")}>{busy ? "处理中…" : "核对原提交（不重提）"}</button>
        : <button type="button" className="primary" disabled={locked || !promptAllowed || !valid} onClick={() => void run("submit")}><ArrowUp size={15} />{busy ? "核验并准备原图…" : processing ? "提升清晰度" : "生成修改版"}</button>}</div>
    {note && <small role="status">{note}</small>}{error && <p className="ai-error" role="alert">{error}</p>}
  </section>;
}
