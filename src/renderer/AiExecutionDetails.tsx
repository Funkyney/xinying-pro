import type { AiExecutionRecord, AiExecutionStageName, AiTokenCounter } from "../shared/ai-contracts";

const stageNames: Record<AiExecutionStageName, string> = { prepare: "附件校验与准备", engine: "引擎连接", thread: "创建／恢复对话", archive: "本机附件归档", agent: "模型与工具执行" };
const statuses = { running: "进行中", completed: "已完成", failed: "未完成", interrupted: "已停止" };
function duration(ms: number): string { return ms < 1000 ? `${Math.round(ms)} 毫秒` : `${(ms / 1000).toFixed(1)} 秒`; }
function tokens(counter: AiTokenCounter, attempted: number): string {
  if (counter.tokens === null) return "未返回用量";
  return `${counter.tokens.toLocaleString()}${counter.reportedRequests < attempted ? `（部分：${counter.reportedRequests}/${attempted} 次请求）` : ""}`;
}
function bytes(value: number): string { return value < 1024 ? `${value} B` : value < 1024 * 1024 ? `${(value / 1024).toFixed(1)} KiB` : `${(value / (1024 * 1024)).toFixed(2)} MiB`; }
/** Kept in the transcript flow: no modal, nested scrolling, or persistent KPI panel. */
export function AiExecutionDetails({ record }: { record: AiExecutionRecord }) {
  const requests = record.modelRequests;
  const calls = record.tools.reduce((sum, tool) => sum + tool.calls, 0);
  return <details className="ai-execution-details" aria-live="off">
    <summary><span>执行明细 · {statuses[record.status]}</span><span>{duration(record.elapsedMs)} · 模型 {requests.attempted} 次 · 工具 {calls} 次{record.toolsTruncated ? "以上" : ""}</span></summary>
    <div className="ai-execution-body">
      <p className="ai-caption">本轮发送的记录，不是整段历史或最后一次请求。模型固定 {record.model}。{record.status === "running" ? "耗时每 5 秒更新。" : ""}</p>
      {record.recovered && <p className="ai-notice">上次运行中断；耗时仅保留最后一次观测，未计入关闭期间，也未自动重发。</p>}
      {record.persistenceUnavailable && <p className="ai-error">执行明细未能完整保存到本机，请勿据此判断计费。</p>}
      <dl className="ai-execution-stages">{record.stages.map((stage, index) => <div key={`${stage.name}:${index}`}><dt>{stageNames[stage.name]}</dt><dd>{duration(stage.elapsedMs)}</dd></div>)}</dl>
      <dl className="ai-execution-stages ai-execution-tokens">
        <div><dt>输入 Token</dt><dd>{tokens(requests.input, requests.attempted)}</dd></div>
        <div><dt>输出 Token</dt><dd>{tokens(requests.output, requests.attempted)}</dd></div>
        <div><dt>其中缓存输入</dt><dd>{tokens(requests.cached, requests.attempted)}</dd></div>
      </dl>
      <p className="ai-caption">模型请求：完成 {requests.completed} · 失败 {requests.failed} · 停止 {requests.interrupted} · 回执未知 {requests.unknown} · {record.status === "running" ? "进行中" : "未确认结束"} {requests.pending}。已结束请求累计耗时 {duration(requests.elapsedMs)}。</p>
      {requests.payload && <details className="ai-execution-payload">
        <summary>请求结构 · 累计 {bytes(requests.payload.bytes)} · 观测 {requests.payload.reportedRequests}/{requests.attempted} 次</summary>
        <dl className="ai-execution-stages">
          <div><dt>单次最大请求</dt><dd>{bytes(requests.payload.maxRequestBytes)}</dd></div>
          <div><dt>系统与开发指令</dt><dd>{bytes(requests.payload.instructionBytes)}</dd></div>
          <div><dt>对话消息（含图像）</dt><dd>{bytes(requests.payload.messageBytes)}</dd></div>
          <div><dt>工具声明（含历史）</dt><dd>{bytes(requests.payload.toolSchemaBytes)}</dd></div>
          <div><dt>工具返回</dt><dd>{bytes(requests.payload.toolResultBytes)}</dd></div>
          <div><dt>其他输入项</dt><dd>{bytes(requests.payload.otherInputBytes)}</dd></div>
        </dl>
        <p className="ai-caption">图像内容项累计 {requests.payload.imageParts} · 完全相同的重复工具声明累计 {requests.payload.repeatedExactToolDefinitions}。UTF-8 JSON 字节数不是 Token、唯一历史大小或账单；分类不含所有容器和请求字段，图像字节也不等于图像 Token。只保存数字，不保存请求原文。</p>
      </details>}
      {Boolean(record.tools.length) && <ul className="ai-execution-tools">{record.tools.map(tool => <li key={tool.name}><span>{tool.name === "other" ? "其他本地工具" : tool.name}</span><span>{tool.calls} 次 · 完成 {tool.completed} · 失败 {tool.failed}{tool.pending ? ` · 未确认 ${tool.pending}` : ""} · {tool.elapsedMs === null ? "耗时未知" : `${duration(tool.elapsedMs)}${tool.timedCalls < tool.calls ? "（部分耗时）" : ""}`}</span></li>)}</ul>}
      {record.toolsTruncated && <p className="ai-notice">本轮工具超过 1000 项，工具统计已截断。</p>}
      <p className="ai-caption">工具次数来自本机引擎事件，不含工具发现；耗时可能包含等待确认，并行耗时可能重叠，不与阶段耗时相加。Token 按服务返回的用量统计，不是账单核验；缓存属于输入的一部分，不重复相加。未返回的用量不是零消耗；未估算费用，也不包含心影生成费用或后台排队时间。</p>
    </div>
  </details>;
}

export function mergeExecutions(current: AiExecutionRecord[] = [], incoming: AiExecutionRecord[] = []): AiExecutionRecord[] {
  const records = new Map(current.map(record => [record.id, record]));
  for (const record of incoming) if (!records.has(record.id) || records.get(record.id)!.revision < record.revision) records.set(record.id, record);
  return [...records.values()];
}
