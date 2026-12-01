import { useEffect, useRef, useState } from "react";
import type { AiSkill } from "../shared/ai-contracts";
import type { SeedanceEvaluationPreview, SeedanceEvaluationReport } from "../shared/seedance-evaluation";
import { userFacingError } from "./interaction";

const running = (report: SeedanceEvaluationReport | null) => report?.status === "running" || report?.status === "awaiting-confirmation";
const labels = { pending: "未发送", responding: "作答中", judging: "评审中", completed: "评审完成", failed: "未完成", cancelled: "已停止", skipped: "未执行", interrupted: "上次中断" };
export function AiSeedanceEvaluationSettings({ skill, disabled, acquire, release }: { skill: AiSkill; disabled: boolean; acquire: () => boolean; release: () => void }) {
  const [open, setOpen] = useState(false), [preview, setPreview] = useState<SeedanceEvaluationPreview | null>(null);
  const [selected, setSelected] = useState<string[]>([]), [report, setReport] = useState<SeedanceEvaluationReport | null>(null);
  const [working, setWorking] = useState(false), [error, setError] = useState("");
  const active = useRef<string | null>(null), current = useRef<SeedanceEvaluationReport | null>(null), mounted = useRef(true), epoch = useRef(0), lock = useRef(false);
  const accept = (next: SeedanceEvaluationReport | null) => {
    if (!mounted.current || next && active.current && next.id !== active.current) return;
    const previous = current.current;
    if (next && previous && (next.id === previous.id ? next.revision < previous.revision : next.startedAt < previous.startedAt)) return;
    current.current = next; setReport(next);
  };
  useEffect(() => {
    mounted.current = true; epoch.current++; setPreview(null); setSelected([]); setError(""); current.current = null; setReport(null);
    return () => {
      mounted.current = false; epoch.current++;
      if (active.current) void window.xinying.ai.stopSeedanceEvaluation(active.current).catch(() => {});
      else if (running(current.current)) void window.xinying.ai.stopSeedanceEvaluation(current.current!.id).catch(() => {});
    };
  }, [skill]);
  useEffect(() => {
    if (!open) return;
    let live = true, eventSeen = false;
    const unsubscribe = window.xinying.ai.onEvent(event => {
      if (event.type !== "seedance-evaluation" || !live) return;
      eventSeen = true; accept(event.report);
      if (!event.report) { setPreview(null); setSelected([]); }
    });
    void window.xinying.ai.seedanceEvaluationStatus().then(next => { if (live && !eventSeen && (next || !current.current)) accept(next); }).catch(cause => { if (live) setError(userFacingError(cause)); });
    return () => {
      live = false; unsubscribe(); epoch.current++;
      const id = active.current ?? (running(current.current) ? current.current!.id : null);
      if (id) void window.xinying.ai.stopSeedanceEvaluation(id).catch(() => {});
    };
  }, [open]);
  const load = async () => {
    if (lock.current || active.current || running(current.current) || !acquire()) return;
    const version = epoch.current; lock.current = true; setWorking(true); setError(""); setPreview(null); setSelected([]);
    try { const next = await window.xinying.ai.previewSeedanceEvaluation(); if (mounted.current && epoch.current === version) setPreview(next); }
    catch (cause) { if (mounted.current && epoch.current === version) setError(userFacingError(cause)); }
    finally { lock.current = false; release(); if (mounted.current) setWorking(false); }
  };
  const run = async () => {
    if (lock.current || active.current || !preview || !selected.length || running(current.current) || !acquire()) return;
    const requestId = crypto.randomUUID(), version = epoch.current; active.current = requestId; lock.current = true; setWorking(true); setError("");
    try {
      const next = await window.xinying.ai.runSeedanceEvaluation({ token: preview.token, requestId, caseIds: [...selected] }, true);
      if (mounted.current && epoch.current === version) {
        if (next.id !== requestId || next.token !== preview.token) throw Error("评测回执不属于本次选择，未采纳结果");
        accept(next);
      }
    } catch (cause) { if (mounted.current && epoch.current === version) setError(userFacingError(cause)); }
    finally { if (active.current === requestId) active.current = null; lock.current = false; release(); if (mounted.current) setWorking(false); }
  };
  const stop = async () => {
    const requestId = active.current ?? current.current?.id; if (!requestId) return;
    try { accept(await window.xinying.ai.stopSeedanceEvaluation(requestId)); }
    catch (cause) { if (mounted.current) setError(userFacingError(cause)); }
  };
  const busy = working || running(report);
  return <details className="ai-seedance-evaluation ai-execution-details" open={open} onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
    <summary>Seedance20 模型评测<span>高级验证 · 非日常生成 · 可能收费</span></summary>
    <div className="ai-execution-body" aria-busy={busy}>
      <p className="ai-caption">原版在线脚本默认使用其他模型；本入口保留原件，由 Pro 固定 gpt-6.1-sol 作答与评审。只运行明确选择的案例，日常对话和生成不会触发。</p>
      <div className="ai-actions"><button type="button" disabled={disabled || busy || !skill.enabled} onClick={() => void load()}>预览评测案例（仅本地）</button>{(active.current || running(report)) && <button type="button" onClick={() => void stop()}>停止评测</button>}</div>
      {preview && <section aria-label="Seedance20 评测案例预览">
        <p className="ai-caption">v{preview.version} · {preview.cases.length} 例 · 预览10分钟有效。按原评测上限取根技能12000、子技能8000、状态样例6000字符；截断逐文件列出，不表示已读取完整资料。</p>
        <div className="ai-actions"><button type="button" disabled={disabled || busy} onClick={() => setSelected(preview.cases.map(item => item.id))}>选择全部案例</button><button type="button" disabled={disabled || busy} onClick={() => setSelected([])}>清空选择</button></div>
        <div className="ai-seedance-cases">{preview.cases.map(item => <details key={item.id}>
          <summary><label onClick={event => event.stopPropagation()}><input type="checkbox" checked={selected.includes(item.id)} disabled={disabled || busy} aria-label={`选择评测 ${item.id}`} onChange={event => setSelected(values => event.target.checked ? [...values, item.id] : values.filter(id => id !== item.id))} />{item.id}</label><span>{item.sequence ? "0–4" : "0–3"}{item.critical ? " · 关键例" : ""}</span></summary>
          <p className="ai-seedance-text">{item.prompt}</p><p className="ai-caption">预置期望技能：{item.skills.join("、") || "仅根技能"}</p>
          <ul>{item.assertions.map(assertion => <li key={assertion}>{assertion}</li>)}</ul>
          <ul className="ai-skill-resource-list">{item.files.map(file => <li key={file.path}><code>{file.path}</code><span>SHA-256：{file.sha256}</span><span>{file.includedCharacters}/{file.characters} 字符{file.truncated ? " · 有截断" : " · 完整文件"}</span></li>)}</ul>
        </details>)}</div>
        <p className="ai-caption">已选 {selected.length} 例，最多 {selected.length * 2} 次模型请求，每次最多4096输出Token；输入另计，实际费用未知。根技能、期望子技能、状态样例和断言将发送至已配置模型，仍需系统确认。</p>
        <div className="ai-actions"><button type="button" disabled={disabled || busy || !selected.length} onClick={() => void run()}>评测所选案例（可能收费）</button></div>
      </section>}
      {report && <section aria-label="Seedance20 本次评测结果">
        <p className="ai-caption">{report.baseUrl} · {report.model} · v{report.version} · {report.scope === "selection" ? "仅选择范围" : "本次案例全集"} · 本地记录跨重启保存</p>
        <p role="status">{report.note}</p>
        <p className="ai-caption">已登记／发起 {report.requests}/{report.maxRequests} 次；输入 {report.inputTokens ?? "未返回"} / 输出 {report.outputTokens ?? "未返回"} Token（{report.usageRequests}/{report.requests} 次请求有完整用量）。登记不保证送达，未返回不代表零费用。</p>
        {report.aggregate && <p>所选范围评分：{report.aggregate.passed ? "通过" : "未通过"} · 常规平均 {report.aggregate.legacyAverage?.toFixed(2) ?? "无"} · 连续性平均 {report.aggregate.sequenceAverage?.toFixed(2) ?? "无"}</p>}
        <ol className="ai-seedance-results">{report.results.map(item => <li key={item.id}><details>
          <summary>{item.id}<span>{labels[item.status]}{item.verdict ? ` · ${item.verdict.score}/${item.sequence ? 4 : 3} · ${item.verdict.passed ? "单例通过" : "单例未通过"}` : ""}</span></summary>
          <p className="ai-caption">{item.note}</p>{item.response && <div className="ai-seedance-text">{item.response}</div>}
          {item.verdict && <><p>{item.verdict.notes}</p><ul>{item.verdict.assertions.map(check => <li key={check.name}>{check.met ? "满足" : "未满足"}：{check.name}</li>)}{item.verdict.forbidden.map(check => <li key={check.name}>{check.met ? "出现禁止行为" : "未出现禁止行为"}：{check.name}</li>)}{item.verdict.sections.map(check => <li key={check.name}>{check.met ? "包含章节" : "缺少章节"}：{check.name}</li>)}{item.verdict.dimensions.map(check => <li key={check.name}>{check.name}：{check.score}/4</li>)}</ul></>}
        </details></li>)}</ol>
      </section>}
      <p className="ai-caption">预置上下文不证明动态子技能激活；没有真实图片、视频、平台查询或工具执行。文字评分不等于完整创作验收，不代表可发布。离开本页或折叠会停止后续请求；已发生费用不能撤销，失败不自动重试。</p>
      {error && <p className="ai-error" role="alert">{error}</p>}
    </div>
  </details>;
}
