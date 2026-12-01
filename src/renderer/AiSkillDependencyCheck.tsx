import { useEffect, useRef, useState } from "react";
import type { AiSkill, AiSkillDependencyResolution } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";

export function AiSkillDependencyCheck({ skill, disabled, acquire, release }: { skill: AiSkill; disabled: boolean; acquire: () => boolean; release: () => void }) {
  const [script, setScript] = useState("");
  const [report, setReport] = useState<AiSkillDependencyResolution | null>(null);
  const [running, setRunning] = useState(false), [error, setError] = useState("");
  const active = useRef<string | null>(null), alive = useRef(true), revision = useRef(0);
  useEffect(() => {
    revision.current++; alive.current = true; setReport(null); setError(""); setScript("");
    return () => { revision.current++; alive.current = false; if (active.current) void window.xinying.ai.stopSkillDependencyResolution(active.current).catch(() => {}); };
  }, [skill]);
  const check = async () => {
    if (!script || active.current || !acquire()) return;
    const requestId = crypto.randomUUID(), version = revision.current; active.current = requestId; setRunning(true); setReport(null); setError("");
    try {
      const result = await window.xinying.ai.resolveSkillDependencies(skill.name, script, requestId);
      if (alive.current && revision.current === version && active.current === requestId) {
        if (result.name !== skill.name || result.script !== script) throw Error("定位回执不属于所选脚本，未采纳，请重新检查");
        setReport(result);
      }
    } catch (cause) { if (alive.current && revision.current === version && active.current === requestId) setError(userFacingError(cause)); }
    finally { if (active.current === requestId) active.current = null; release(); if (alive.current) setRunning(false); }
  };
  if (!skill.scriptFiles?.length) return null;
  return <details className="ai-execution-details ai-skill-resources ai-skill-resolution" aria-label={`${skill.name} 本机依赖定位`}>
    <summary>本机依赖定位<span>按所选脚本检查 · 不运行技能代码</span></summary>
    <div className="ai-execution-body">
      <p className="ai-caption">选择实际要运行的脚本，使用 Pro 解释器定位已声明的同类依赖；Node.js／Python 另分析脚本中的静态引用，即使没有依赖清单。不加载技能依赖、不执行脚本、不联网或安装；不修改外部 Codex。文件选择不是执行授权。</p>
      <div className="ai-actions ai-skill-resolution-controls"><select aria-label={`${skill.name} 依赖定位脚本`} value={script} disabled={disabled || running} onChange={event => { setScript(event.target.value); setReport(null); setError(""); }}>
        <option value="">选择包内脚本…</option>{skill.scriptFiles.map(file => <option key={file} value={file}>{file}</option>)}
      </select><button type="button" disabled={disabled || running || !script} onClick={() => void check()}>检查依赖位置</button>{running && <button type="button" onClick={() => { if (active.current) void window.xinying.ai.stopSkillDependencyResolution(active.current).catch(cause => { if (alive.current) setError(userFacingError(cause)); }); }}>停止检查</button>}</div>
      {(skill.scriptFileCount ?? 0) > skill.scriptFiles.length && <p className="ai-caption">仅列出前100个脚本；依赖环境目录中的脚本不作为入口。</p>}
      {running && <p className="ai-caption" role="status">正在用本机解释器定位依赖；停止会等待检查进程退出，不执行目标脚本。</p>}
      {error && <p className="ai-error" role="alert">{error}</p>}
      {report && <section aria-label={`${skill.name} 依赖定位结果`}>
        <p role="status" className={report.status === "completed" ? "ai-caption" : "ai-error"}>{report.status === "completed" ? "定位检查完成（不是运行验收）" : report.status === "unavailable" ? "解释器不可用，未检查" : "定位检查未完成，不采纳部分结果"}</p>
        <p className="ai-caption">{report.runtime === "node" ? "Node.js" : "Python"} {report.runtimeVersion ?? "版本未核验"} · {report.runtimeSource === "development" ? "开发环境，不代表同事安装版" : report.runtimeSource === "unavailable" ? "运行组件不可用" : report.runtimeSource === "managed-cache" ? "Pro 私有运行环境" : "Pro 内置"} · {new Date(report.checkedAt).toLocaleString()}<br />脚本：{report.script}</p>
        <ul className="ai-skill-resource-list">{report.packages.map((item, index) => <li key={index}><span>{item.name}{item.version ? ` ${item.version}` : ""} · {item.state === "located" ? item.evidence === "python-distribution" ? "定位到分发包元数据" : "定位到模块入口" : item.state === "missing" ? "当前检查范围未定位到" : "未核验"} · {item.group}{item.commonjs ? ` · require: ${item.commonjs} / import: ${item.esm}` : ""}<br />要求 {item.requirement ?? "未解析"}{item.conditional ? "（条件未求值）" : ""} · {item.versionState === "compatible" ? "包版本符合（非运行验收）" : item.versionState === "incompatible" ? "包版本不符合" : "包版本未核验"}</span><code>{item.document}</code></li>)}</ul>
        {report.packages.length === 0 && <p className="ai-caption">没有可检查的同类依赖声明；不代表脚本没有依赖。</p>}
        {report.nodeImports && <section aria-label={`${skill.name} Node.js 静态引用检查`}>
          <h4>Node.js 静态引用检查</h4>
          <p className="ai-caption">{report.nodeImports.status === "parsed" ? `已分析 ${report.nodeImports.moduleCount} 个字面量模块引用；${report.nodeImports.relativeImportCount} 处相对引用、${report.nodeImports.dynamicImportCount} 处动态／自定义查找、${report.nodeImports.unsupportedImportCount} 处其他引用未定位。` : report.nodeImports.status === "syntax-error" ? "脚本无法按当前 JavaScript 检查语法解析；没有执行，也未将其当作零依赖。" : report.nodeImports.status === "too-large" ? "脚本超过256 KB，未分析引用；依赖清单定位不受影响。" : report.nodeImports.status === "too-complex" ? "脚本语法树过于复杂，未采纳部分引用结果。" : "脚本或 Pro 解析组件不可用，未分析引用。"}</p>
          <ul className="ai-skill-resource-list">{report.nodeImports.modules.map(item => <li key={item.name}><span>{item.name} · {([['require', item.commonjs], ['import', item.esm]] as const).filter(([, state]) => state !== null).map(([kind, state], index) => <span key={kind}>{index > 0 ? " · " : ""}{kind}：{state === "located" ? "定位到入口" : state === "missing" ? "当前包内路径未定位到" : "未核验"}</span>)}<br />第 {item.lines.join("、")} 行 · {item.context === "top-level" ? "模块顶层引用" : item.context === "mixed" ? "含顶层和条件／延迟引用" : "条件／延迟引用，不代表本次必需"}</span></li>)}</ul>
          {report.nodeImports.status === "parsed" && report.nodeImports.moduleCount === 0 && <p className="ai-caption">未发现可定位的字面量模块引用，不代表没有运行依赖。</p>}
          {report.nodeImports.truncated && <p className="ai-caption">引用详情有截断；最多100个模块、每模块8处行号。</p>}
          <p className="ai-caption">Pro 固定解析器只读取所选脚本。按完整包名及子路径分别查询 require／import，不加载目标模块。条件不求值，require 同名变量／别名未做绑定分析；相对路径、计算式、自定义查找、包内 # 别名和传递依赖未核验。解析通过不保证当前 Node 语法、导出成员、原生 ABI 或实际运行兼容；不据此自动安装。</p>
        </section>}
        {report.runtime === "node" && report.status === "completed" && !report.nodeImports && <p className="ai-caption">此回执没有 Node.js 静态引用证据，不能据此判断脚本中的未声明依赖。</p>}
        {report.pythonImports && <section aria-label={`${skill.name} Python 静态导入检查`}>
          <h4>Python 静态导入检查</h4>
          <p className="ai-caption">{report.pythonImports.status === "parsed" ? `已分析 ${report.pythonImports.moduleCount} 个绝对导入顶层模块；${report.pythonImports.relativeImportCount} 处相对导入、${report.pythonImports.dynamicImportCount} 处疑似动态导入未定位。` : report.pythonImports.status === "syntax-error" ? "脚本无法按当前 Python 语法解析；没有执行，也未将其当作零依赖。" : report.pythonImports.status === "too-large" ? "脚本超过256 KB，未分析导入；依赖清单定位不受影响。" : report.pythonImports.status === "too-complex" ? "脚本语法树过于复杂，未采纳部分导入结果。" : "脚本内容未能稳定读取，未分析导入。"}</p>
          <ul className="ai-skill-resource-list">{report.pythonImports.modules.map(item => <li key={item.name}><span>{item.name} · {item.state === "located" ? "定位到顶层候选" : item.state === "missing" ? "当前隔离路径未定位到" : "未核验"}{item.location === "adjacent" ? "（脚本相邻目录）" : item.location === "runtime" ? "（Pro 运行环境）" : item.location === "namespace" ? "（命名空间目录）" : ""}<br />第 {item.lines.join("、")} 行 · {item.context === "top-level" ? "模块顶层导入" : item.context === "mixed" ? "含顶层和条件／延迟导入" : "条件／延迟导入，不代表本次必需"}</span></li>)}</ul>
          {report.pythonImports.status === "parsed" && report.pythonImports.moduleCount === 0 && <p className="ai-caption">未发现可定位的静态绝对导入，不代表没有运行依赖。</p>}
          {report.pythonImports.truncated && <p className="ai-caption">导入详情有截断；最多100个模块、每模块8处行号。</p>}
          <p className="ai-caption">只解析所选脚本，不执行条件或包初始化。顶层候选不是完整导入验证：成员、子模块、相对／动态／传递依赖及原生 ABI 未核验。模块名不一定是 pip 软件包名，不据此自动安装；即使有候选也可能运行失败。</p>
        </section>}
        {report.runtime === "python" && report.status === "completed" && !report.pythonImports && <p className="ai-caption">此回执没有 Python 静态导入证据，不能据此判断脚本中的未声明依赖。</p>}
        {report.warnings.map((warning, index) => <p className="ai-caption" key={index}>{warning}</p>)}
        {report.truncated && <p className="ai-caption">存在未解析、超限或未完整定位的项目，不能据此认定全部依赖就绪。</p>}
        <p className="ai-caption">Node 按此脚本位置分别检查 require／import 入口，仅认包内依赖和内置模块；Python 按实际隔离路径检查分发包元数据，不加载系统 site-packages。仅比较支持的静态版本范围；条件未求值、地址及复杂版本保持未核验。包含开发、可选、构建及约束声明，不推断本次脚本全部需要；静态检查未覆盖的导入、原生库、MCP 及环境变量另需验证。定位到不等于可导入、可运行或业务成功；技能或环境变化后请重新检查。</p>
      </section>}
    </div>
  </details>;
}
