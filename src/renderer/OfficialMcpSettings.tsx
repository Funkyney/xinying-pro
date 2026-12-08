import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ExternalLink, RefreshCw, ShieldAlert } from "lucide-react";
import type { OfficialMcpContractInspection, OfficialMcpStatus, OfficialRequestProjectionIssue, Project } from "../shared/contracts";
import { OfficialProjectPicker } from "./components/OfficialProjectPicker";
import { OfficialCapabilityInspector } from "./components/OfficialCapabilityInspector";
import { userFacingError } from "./interaction";

type SettingsAction = "connect" | "test" | "restore" | "adopt" | "disconnect" | "configure" | "runtime" | "conversation" | "inspection";
type FeedbackLocation = "connection" | "runtime" | "conversation";

export function OfficialContractNotice({ inspection, selectedProjectId }: { inspection?: OfficialMcpContractInspection; selectedProjectId?: string }) {
  const labels = { auto_portrait_audit: "自动图片审核", web_search: "联网搜索", output_format: "输出格式", prompt_optimizer: "提示词优化", enhance_video_hd: "智能均衡", is_draft: "样片模式" };
  const declared = (Object.keys(labels) as Array<keyof typeof labels>).filter(key => inspection?.declaredFields.includes(key));
  const missing = (Object.keys(labels) as Array<keyof typeof labels>).filter(key => !inspection?.declaredFields.includes(key));
  const projection = inspection?.requestProjection;
  const survey = inspection?.declarationSurvey;
  const surveyLabels = { ...labels, tools: "工具列表" };
  const locationLabels = { root: "请求顶层", nested: "嵌套对象或数组项", branch: "条件或备选分支", negated: "否定约束" };
  const issueLabels: Record<OfficialRequestProjectionIssue["reason"], string> = {
    "invalid-schema": "声明结构无法安全识别", "unsupported-dialect": "声明使用的契约版本暂不支持",
    "unsupported-keyword": "含当前适配器暂不支持的约束", "unsupported-format": "含当前适配器暂不支持的格式约束",
    "unsupported-reference": "含当前适配器无法安全解析的引用", "reference-cycle": "声明包含循环引用",
    "resource-limit": "声明超过本地安全解析限额", "opaque-property": "字段包含尚不能无歧义投影的引用或组合",
    "conflicting-declaration": "同一字段存在不同的无条件声明", "unsatisfiable-root": "无条件声明明确禁止该请求",
  };
  const constructLabels: Record<NonNullable<OfficialRequestProjectionIssue["construct"]>, string> = {
    conditional: "字段条件分支", "allOf-scope": "allOf 约束作用域不能等效合并", "tuple-scope": "元组约束作用域不能等效合并",
    "anyOf-cardinality": "anyOf 分支数量超出可空简化范围", "oneOf-cardinality": "oneOf 分支数量超出可空简化范围",
    "anyOf-branches": "anyOf 分支不能等效简化", "oneOf-branches": "oneOf 分支不能等效简化",
  };
  const entryFields = projection?.status === "resolved" ? projection.declaredFields : projection ? undefined : declared;
  const model = inspection?.model && (!selectedProjectId || inspection.model.localProjectId === selectedProjectId) ? inspection.model : undefined;
  return <div className="extension-notice" role="status"><ShieldAlert size={17} /><div><span>{inspection ? <>
    已只读检查当前官方会话的生成接口（{new Date(inspection.checkedAt).toLocaleTimeString()}）。{declared.length > 0 && <>顶层已声明：{declared.map(key => labels[key]).join("、")}。</>}{missing.length > 0 && <>顶层未声明：{missing.map(key => labels[key]).join("、")}。</>}
    字段声明不代表当前模型支持，也不代表支持 MOV 或已通过审核；提交时仍核对完整契约，不会关闭审核或改变规格。
    {projection && (projection.status === "resolved" ? <>
      {projection.declaredFields.length > 0 ? <>无条件入口已声明：{projection.declaredFields.map(key => labels[key]).join("、")}。</> : <>无条件入口未声明上述六项字段。</>}
      已按正式规划逻辑核对顶层、无条件组合与本地引用；不代表参数值、模型或权限已通过，不将条件分支或嵌套同名字段当作可用入口。
    </> : <>无条件入口未能安全核对，不能将未确认解释为未开放；未猜测字段路径或改变参数。
      {projection.issue && <>适配诊断：{issueLabels[projection.issue.reason]}{projection.issue.keyword && `（${projection.issue.keyword}）`}
        {projection.issue.field && <>；公开字段：{projection.issue.field}</>}
        {projection.issue.construct && <>；声明结构：{constructLabels[projection.issue.construct]}</>}
        ；此分类不是官方功能不支持的结论，未放宽校验。</>}
    </>)}
  </> : <>尚未检查当前官方接口字段；点击“检查连接与接口”读取最新声明。项目、对话、素材和参数都能等效时才使用官方通道，不能等效时会说明兼容原因，不会关闭审核或改变规格。</>}返回正式任务回执即结束自动提交，不等待成片。</span>
    {survey && <details><summary>嵌套与工具列表声明（只读）</summary>
      {survey.status === "inspected" ? <>
        {survey.fields.length ? <ul>{survey.fields.map(item => <li key={item.field}>{surveyLabels[item.field]}：{item.locations.map(location => locationLabels[location]).join("、")}</li>)}</ul>
          : <p>在引用可达的请求声明中未找到上述六项字段或工具列表的同名声明。</p>}
        <p>仅定位固定字段名的声明类别；不代表可用路径，不会据此改写请求。不读取未使用定义或示例来推断入口，也未核实其他别名、工具取值、后端行为或审核结果。</p>
      </> : <p>嵌套声明未能安全核对：{issueLabels[survey.issue.reason]}。未将未知解释为未开放。</p>}
    </details>}
    {model && <details><summary>已保存工作台模型：{model.modelName} · 契约声明</summary>
      {model.unavailableReason ? <p>{model.unavailableReason}</p> : <>
        <p>{model.modelVariant} · {model.mode}</p>
        <ul>{model.features.map(feature => <li key={feature.field}>{labels[feature.field]}：
          {feature.supported === true ? "模型声明支持" : feature.supported === false ? "模型声明不支持" : "模型未明确声明"}；
          {entryFields ? entryFields.includes(feature.field) ? "提交入口已声明" : "提交入口未声明" : "提交入口未能安全核对"}
          {feature.defaultValue !== undefined && `；模型默认 ${typeof feature.defaultValue === "boolean" ? feature.defaultValue ? "开启" : "关闭" : feature.defaultValue}`}
          {feature.options && `；模型可选 ${feature.options.join(" / ")}`}
        </li>)}</ul>
      </>}
      <p>仅观察六项声明，不是 AI 方案检查或提交许可，也未核验完整嵌套契约、素材或审核结果。模型支持不等于提交接口可等效传递；不会自动采用模型默认值，正式提交仍重新校验。</p>
    </details>}
  </div></div>;
}

export function OfficialMcpSettings({ projects, selectedProjectId, onChanged }: { projects: Project[]; selectedProjectId: string; onChanged: () => Promise<unknown> }) {
  const [status, setStatus] = useState<OfficialMcpStatus | null>(null);
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [warning, setWarning] = useState("");
  const [feedbackLocation, setFeedbackLocation] = useState<FeedbackLocation>("connection");
  const [metadataRevision, setMetadataRevision] = useState(0);
  const operationId = useRef(0);
  const inFlight = useRef<{ id: number; name: SettingsAction } | null>(null);
  const setupPending = status?.runtimeSetup && ["checking", "downloading", "verifying"].includes(status.runtimeSetup.phase);
  useEffect(() => {
    let active = true;
    const id = operationId.current;
    void window.xinying.officialMcp.status().then(next => { if (active && id === operationId.current) setStatus(next); })
      .catch(() => { if (active && id === operationId.current) setError("暂时无法读取官方通道状态"); });
    return () => { active = false; operationId.current++; };
  }, []);
  useEffect(() => {
    if (!setupPending) return;
    let active = true, reading = false;
    const timer = window.setInterval(() => {
      if (reading || inFlight.current && inFlight.current.name !== "runtime") return;
      reading = true; const id = operationId.current;
      void window.xinying.officialMcp.status().then(next => {
        if (active && id === operationId.current) setStatus(next);
      }).catch(() => undefined).finally(() => { reading = false; });
    }, 800);
    return () => { active = false; window.clearInterval(timer); };
  }, [setupPending]);
  const action = async <T extends OfficialMcpStatus,>(name: SettingsAction, operation: () => Promise<T>, success: string | ((result: T) => string)) => {
    // React's disabled state is not committed until the next render. Guard the
    // dispatch synchronously, but still allow cancelling a pending OAuth flow.
    if (inFlight.current && !(name === "disconnect" && inFlight.current.name === "connect")) return;
    const id = ++operationId.current;
    const previousStatus = status;
    setMetadataRevision(value => value + 1);
    inFlight.current = { id, name };
    setWorking(name); setError(""); setMessage(""); setWarning("");
    if (name === "runtime") setStatus(current => current ? { ...current, runtimeSetup: { phase: "checking" } } : current);
    setFeedbackLocation(name === "runtime" || name === "conversation" ? name : "connection");
    try {
      const next = await operation();
      if (id !== operationId.current) return;
      setStatus(next); setMessage(typeof success === "function" ? success(next) : success);
      // A failed display refresh must not reclassify a completed mutation (or
      // native cancellation) as an operation failure and invite a duplicate.
      try { await onChanged(); }
      catch {
        if (id === operationId.current) setWarning("上述操作结果已收到，但关联页面刷新失败；请先核对当前状态，不要重复新建或恢复对话。");
      }
    }
    catch (cause) {
      if (id === operationId.current) {
        if (name === "configure") setStatus(previousStatus);
        setError(userFacingError(cause));
      }
    }
    finally {
      if (id === operationId.current) {
        inFlight.current = null;
        setWorking("");
        void window.xinying.officialMcp.status().then(next => { if (id === operationId.current) setStatus(next); }).catch(() => undefined);
      }
    }
  };
  const beginInspection = () => {
    if (inFlight.current || status?.busy || !status?.connected || status.connecting) return;
    const id = ++operationId.current;
    inFlight.current = { id, name: "inspection" }; setWorking("inspection");
    return () => {
      if (id !== operationId.current) return;
      inFlight.current = null; setWorking("");
      void window.xinying.officialMcp.status().then(next => { if (id === operationId.current) setStatus(next); }).catch(() => undefined);
    };
  };
  const disabled = Boolean(working) || Boolean(status?.busy);
  const returned = status?.contextMismatch?.actual;
  const canAdopt = returned?.mode === "capability" && returned.projectId === status?.remoteProjectId && returned.sessionId !== status?.sessionId;
  const feedback = (location: FeedbackLocation) => feedbackLocation === location ? <>
    {message && <div className="extension-notice success" role="status"><CheckCircle2 size={17} /><span>{message}</span></div>}
    {warning && <div className="extension-notice" role="status"><ShieldAlert size={17} /><span>{warning}</span></div>}
    {error && <div className="extension-notice error" role="alert"><ShieldAlert size={17} /><span>{error}</span></div>}
  </> : null;
  return <section className="official-mcp-settings" aria-labelledby="official-mcp-heading">
    <div className="page-heading">
      <div><span className="eyebrow">OFFICIAL CONNECTION</span><h1 id="official-mcp-heading">官方心影 MCP</h1><p>生成只通过官方 MCP 与官方 Runtime 执行，不再自动操作官网页面。保留现有工作台、Skill 和本地 MCP 入口。</p></div>
      <span className={`typesafe-state ${status?.connected ? "configured" : "unconfigured"}`}><span />{working === "connect" ? "等待浏览器授权" : status?.connected ? "已保存授权" : "未连接"}</span>
    </div>
    <section className="panel official-mcp-panel">
      <div className="official-mcp-copy"><h2>每台电脑独立授权</h2><p>使用系统浏览器登录官方心影并授权。凭据由系统安全存储加密，不借用 Codex、飞书或 CLI 的登录信息；不会随项目共享给同事。</p>
        <div className="official-mcp-actions">
          <button className="button primary" disabled={disabled || !status?.secureStorageAvailable} onClick={() => void action("connect", () => window.xinying.officialMcp.connect(), result => result.remoteProjectId && result.sessionId
            ? "官方授权已保存，已回读当前项目和对话；生成接口字段仍需另行检查，未上传或生成"
            : "官方授权已保存，但尚未绑定官方项目与对话；无需重复授权，尚未检查生成接口，未上传或生成")}>{working === "connect" ? <RefreshCw size={15} className="spinning" /> : <ExternalLink size={15} />}{status?.connected ? "重新连接官方心影" : "连接官方心影"}</button>
          <button className="button secondary" disabled={disabled || !status?.connected} onClick={() => void action("test", () => window.xinying.officialMcp.test(selectedProjectId || undefined), "只读连接与接口检查完成；同目标时同时查询已保存工作台模型的六项声明。未上传或生成，不代表全部参数可用")}>{working === "test" ? "正在只读检查…" : "检查连接与接口"}</button>
          <button className="button secondary" disabled={disabled || !status?.connected || !status.remoteProjectId || !status.sessionId} onClick={() => void action("restore", () => window.xinying.officialMcp.restoreContext(true), result => result.contextRestored ? "已恢复原官方对话；未新建、上传或生成。请另行检查接口权限。" : "已取消恢复；未请求切换、新建或生成。")}>{working === "restore" ? "正在恢复原对话…" : "恢复原对话…"}</button>
          <button className="button ghost" disabled={working !== "connect" && (disabled || !status?.connected)} onClick={() => void action("disconnect", () => window.xinying.officialMcp.disconnect(), "已移除本机官方授权，网页登录不受影响；可在官方账户中进一步撤销授权")}>{working === "connect" ? "取消授权" : "断开连接"}</button>
        </div>
        {feedback("connection")}
      </div>
      <div className="official-mcp-options">
        <label className="official-mcp-toggle"><input type="checkbox" checked={status?.enabled ?? true} disabled={disabled || !status} onChange={event => {
          const enabled = event.target.checked;
          void action("configure", () => {
            setStatus(current => current ? { ...current, enabled } : current);
            return window.xinying.officialMcp.configure(enabled);
          }, "官方 MCP 通道状态已保存");
        }} />启用官方 MCP</label>
        <p>项目、对话、素材和参数必须完整对应。未开放或尚未核实的设置会在提交前停止，不会改走网页、关闭审核或切换身份。停用后 Pro 不提交新生成，已有授权和历史保留。</p>
        <p>当前工作区：{status?.projectName || "尚未绑定"}{status?.remoteProjectId ? ` · ${status.remoteProjectId.slice(0, 8)}` : ""}<br />对话：{status?.sessionId || "未选择"}</p>
        {status?.remoteProjectId && status.sessionId
          ? <p>检查未返回活动会话时，可明确确认恢复上方原对话；恢复不会新建对话或重提生成。</p>
          : status?.connected && !status.connecting && working !== "connect" && <div className="extension-notice" role="status" aria-label="官方会话尚未绑定"><ShieldAlert size={17} /><span>授权已保存，但未绑定官方项目与对话。顶栏的网页项目不会自动成为官方 MCP 对话。无需反复授权；下方“新建并绑定官方对话…”会创建新对话，不会恢复旧对话。</span></div>}
        {status?.contextMismatch && <div className="extension-notice" role="status" aria-label="官方会话核对详情">
          <ShieldAlert size={17} /><div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
            <p>最近一次官方回读（{new Date(status.contextMismatch.checkedAt).toLocaleTimeString()}）：{status.contextMismatch.differences.map(field => ({ project: "项目不同", session: "会话不同", mode: "模式不同", missing: "未返回活动会话" })[field]).join("、")}。</p>
            <p>本地预期项目：{status.contextMismatch.expected.projectId}<br />本地预期对话：{status.contextMismatch.expected.sessionId}<br />本地预期模式：{status.contextMismatch.expected.mode ?? "未声明"}</p>
            {status.contextMismatch.actual && <p>官方返回项目：{status.contextMismatch.actual.projectId}<br />官方返回对话：{status.contextMismatch.actual.sessionId}<br />官方返回模式：{status.contextMismatch.actual.mode ?? "未声明"}</p>}
            <p>本地绑定保留；未自动换绑、重试或生成。{status.contextMismatch.stage === "restore" && "恢复请求后的远端状态可能已变化。"}此处只显示核对结果，不代表授权过期或原对话已删除。</p>
          </div>
        </div>}
        {canAdopt && returned && <button className="button secondary" disabled={disabled || !status?.connected} onClick={() => void action("adopt", () => window.xinying.officialMcp.adoptContext(returned.projectId, returned.sessionId, true), result => result.contextAdopted ? "已核对并采用指定的同项目会话；未新建、上传或生成，原草稿和方案未改动。" : "已取消采用；原绑定保留，未请求核对或生成。")}>{working === "adopt" ? "正在核对指定会话…" : "采用返回的同项目对话…"}</button>}
        <p className="muted" aria-live="polite">{status?.lastRoute}</p>
      </div>
    </section>
    <section className="panel official-mcp-panel">
      <div className="official-mcp-copy"><h2>上传组件与对话</h2><p>首次启动会自动准备官方上传组件，无需另装 Node.js 或 npm。仅从官方地址下载固定版本并校验，不覆盖外部组件。安装不代替本人授权，也不会上传素材或发起生成。</p>
        {setupPending && <div role="status" aria-live="polite">
          <p>{status?.runtimeSetup?.phase === "checking" ? "正在检查上传组件…" : status?.runtimeSetup?.phase === "verifying" ? "正在校验上传组件…" : "正在下载上传组件…"}</p>
          <progress aria-label="上传组件准备进度" max={status?.runtimeSetup?.totalBytes || 1}
            value={status?.runtimeSetup?.phase === "downloading" ? status.runtimeSetup.downloadedBytes : undefined} />
          {status?.runtimeSetup?.phase === "downloading" && Boolean(status.runtimeSetup.totalBytes) && <small> {Math.floor(100 * (status.runtimeSetup.downloadedBytes ?? 0) / status.runtimeSetup.totalBytes!)}%</small>}
        </div>}
        {status?.runtimeSetup?.phase === "failed" && <p role="status">{status.runtimeSetup.message}</p>}
        <button className="button secondary" disabled={disabled || Boolean(setupPending) || status?.runtimeAvailable} onClick={() => void action("runtime", () => window.xinying.officialMcp.installRuntime(), "上传组件检查结束")}>{working === "runtime" || setupPending ? "正在准备上传组件…" : status?.runtimeAvailable ? "上传组件已就绪" : status?.runtimeSetup?.phase === "failed" ? "重试准备上传组件" : "安装官方上传组件"}</button>
        {feedback("runtime")}
      </div>
      <div className="official-mcp-options">
      <OfficialProjectPicker projects={projects} selectedProjectId={selectedProjectId} connected={Boolean(status?.connected)} disabled={disabled}
        onCreateLocal={id => action("conversation", () => window.xinying.officialMcp.createConversation(id), "对话操作结束，请核对上方工作区与当前对话")}
        onCreateOfficial={contextRef => action("conversation", () => window.xinying.officialMcp.createDirectoryConversation(contextRef), "对话操作结束，请核对上方工作区与当前对话")} />
      {feedback("conversation")}
      </div>
    </section>
    <OfficialContractNotice inspection={status?.contractInspection} selectedProjectId={selectedProjectId} />
    <OfficialCapabilityInspector key={`${metadataRevision}:${status?.connected}:${status?.connecting}:${status?.remoteProjectId}:${status?.sessionId}`}
      projectId={status?.remoteProjectId ?? ""} sessionId={status?.sessionId ?? ""} disabled={disabled || !status?.connected || Boolean(status.connecting)} begin={beginInspection} />
    {status?.secureStorageAvailable === false && <div className="extension-notice error"><ShieldAlert size={17} /><span>系统安全存储不可用，未启用官方授权，Pro 无法提交生成；原网页模式仅供你手动操作，不会自动兜底。</span></div>}
  </section>;
}
