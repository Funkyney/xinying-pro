import { useEffect, useRef, useState } from "react";
import type { OfficialMcpCapabilityCatalog, OfficialMcpCapabilityContract, OfficialMcpMediaDeclarationSurvey } from "../../shared/contracts";

function MediaDeclarationSurvey({ label, survey }: { label: string; survey: OfficialMcpMediaDeclarationSurvey }) {
  const names = { root: "根声明", nested: "嵌套声明", branch: "分支或局部声明", negated: "否定声明" };
  return <section aria-label={label}>
    <h4>{label}</h4>
    {survey.status === "not-declared" ? <p>文档未提供这一部分 schema；不代表运行时不会返回素材信息。</p>
      : survey.status === "unresolved" ? <p>声明无法安全解析，未猜测素材结构或地址。</p>
        : survey.fields.length ? <ul>{survey.fields.map(field => <li key={field.path} style={{ overflowWrap: "anywhere" }}>
          <code>{field.path}</code> · {field.locations.map(name => names[name]).join(" / ")} · 显式类型：{field.types.join(" / ") || "未直接声明"}
          {field.booleanSchemas.length > 0 && ` · 布尔 schema：${field.booleanSchemas.map(value => value ? "true" : "false").join(" / ")}`}
        </li>)}</ul> : <p>未观察到固定素材／历史字段路径；不代表没有其他结构。</p>}
  </section>;
}

export function OfficialCapabilityInspector({ projectId, sessionId, disabled, begin }: {
  projectId: string; sessionId: string; disabled: boolean; begin: () => (() => void) | undefined;
}) {
  const [catalog, setCatalog] = useState<OfficialMcpCapabilityCatalog | null>(null);
  const [contract, setContract] = useState<OfficialMcpCapabilityContract | null>(null);
  const [filter, setFilter] = useState("");
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const request = useRef(0), inFlight = useRef(false);
  useEffect(() => () => { request.current++; }, []);
  const run = async (name: string, operation: () => Promise<void>) => {
    if (disabled || inFlight.current || !projectId || !sessionId) return;
    const release = begin(); if (!release) return;
    inFlight.current = true; const id = ++request.current;
    setWorking(name); setError("");
    try { await operation(); }
    catch (cause) { if (id === request.current) setError(cause instanceof Error ? cause.message : "未能核对官方能力元数据；未执行或重试业务请求"); }
    finally {
      if (id === request.current) { inFlight.current = false; setWorking(""); }
      release();
    }
  };
  const readCatalog = () => run("catalog", async () => {
    setCatalog(null); setContract(null); const id = request.current;
    const result = await window.xinying.officialMcp.capabilities();
    if (id !== request.current) return;
    if (result.projectId !== projectId || result.sessionId !== sessionId) throw Error("能力目录目标与当前设置不一致，未采用返回内容");
    setCatalog(result);
  });
  const inspect = (selectionId: string) => run(selectionId, async () => {
    setContract(null);
    if (!catalog || Date.now() < Date.parse(catalog.checkedAt) || Date.now() >= Date.parse(catalog.expiresAt)) {
      setCatalog(null); throw Error("能力目录已过期，请重新读取；未查询接口");
    }
    const selected = catalog.items.find(item => item.selectionId === selectionId);
    if (!selected) throw Error("接口选择已失效，请重新读取能力目录");
    const id = request.current, result = await window.xinying.officialMcp.inspectCapability(selectionId);
    if (id !== request.current) return;
    if (result.projectId !== projectId || result.sessionId !== sessionId || result.apiCode !== selected.apiCode) throw Error("接口声明目标不一致，未采用返回内容");
    setContract(result);
  });
  return <details className="official-capability-inspector">
    <summary>官方能力目录与请求字段（只读排查）</summary>
    <p className="muted">仅使用 Pro 已保存的原授权和原会话。读取当前可见目录与选中接口的公开字段名；不新建、切换、上传或生成，不调用模型。</p>
    <button className="button secondary" disabled={disabled || Boolean(working) || !projectId || !sessionId} onClick={() => void readCatalog()}>{working === "catalog" ? "正在读取能力目录…" : "读取当前能力目录"}</button>
    {error && <p role="alert">{error}</p>}
    {catalog && <>
      <p className="muted">本次返回 {catalog.items.length} 个接口标识，{new Date(catalog.expiresAt).toLocaleTimeString()} 前有效；不是全平台能力清单。</p>
      <label>筛选接口标识<input type="search" value={filter} onChange={event => setFilter(event.target.value)} placeholder="本地筛选，不发起请求" /></label>
      <div className="official-capability-list" aria-label="当前官方接口标识">
        {catalog.items.filter(item => item.apiCode.toLowerCase().includes(filter.toLowerCase())).map(item => <button type="button" key={item.selectionId}
          className="button ghost" disabled={disabled || Boolean(working)} onClick={() => void inspect(item.selectionId)}>{working === item.selectionId ? "正在核对…" : item.apiCode}</button>)}
      </div>
    </>}
    {contract && <div role="status" aria-label="选中接口的公开请求字段">
      <h3>{contract.apiCode}</h3>
      <p>操作声明：{contract.operation === "create" ? "创建" : contract.operation === "query" ? "查询" : "其他或未声明"}。本次只读取文档，未执行该接口。</p>
      {contract.requestProjection.status === "resolved" ? <>
        <p>无条件请求字段：{contract.requestProjection.fields.length ? contract.requestProjection.fields.join(" · ") : "未声明公开字段"}</p>
        {contract.requestProjection.omittedFieldCount > 0 && <p>另有 {contract.requestProjection.omittedFieldCount} 个非公开或无法安全展示的字段名已隐藏。</p>}
      </> : <p>请求声明未能安全解析，未将未知解释为不支持，也不会猜测参数。</p>}
      {contract.mediaDeclarations && <details className="official-media-declarations">
        <summary>素材与历史字段声明（只读）</summary>
        <p className="muted">仅显示固定路径与显式类型，不推断必填规则、有效类型交集、素材身份或可用性。分支、局部和否定声明不能作为提交入口。</p>
        <MediaDeclarationSurvey label="请求中的素材与历史声明" survey={contract.mediaDeclarations.request} />
        <MediaDeclarationSurvey label="响应中的素材声明" survey={contract.mediaDeclarations.response} />
      </details>}
      <p className="muted">字段存在不代表模型支持、权限通过或与网页参数语义等效；这里只辅助发现，不改变正式生成路由或参数。不展示原始文档、示例、默认值或凭据。</p>
    </div>}
  </details>;
}
