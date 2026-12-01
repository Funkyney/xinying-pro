import { useEffect, useRef, useState } from "react";
import { FolderPlus, PackagePlus, RotateCcw, Trash2 } from "lucide-react";
import type { AiSkill, AiSkillBackupInspection, AiSkillBackupPage, AiSkillUpdatePreview } from "../shared/ai-contracts";
import { userFacingError } from "./interaction";
import { AiSkillDependencyCheck } from "./AiSkillDependencyCheck";
import { AiSeedanceEvaluationSettings } from "./AiSeedanceEvaluationSettings";

export function AiSkillsSettings() {
  const [skills, setSkills] = useState<AiSkill[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [backups, setBackups] = useState<AiSkillBackupPage | null>(null);
  const [inspection, setInspection] = useState<AiSkillBackupInspection | null>(null);
  const [update, setUpdate] = useState<AiSkillUpdatePreview | null>(null);
  const updateToken = useRef<string | null>(null);
  const alive = useRef(true);
  const backupsRequested = useRef(false);
  const working = useRef(false);
  useEffect(() => {
    alive.current = true;
    void window.xinying.ai.skills().then(value => { if (alive.current) setSkills(value); }).catch(cause => { if (alive.current) setError(userFacingError(cause)); });
    return () => { alive.current = false; if (updateToken.current) void window.xinying.ai.discardSkillUpdate(updateToken.current).catch(() => {}); };
  }, []);
  const previewUpdate = async (name: string, kind: "folder" | "zip") => {
    if (working.current) return;
    working.current = true; setBusy(true); setError(""); setMessage("");
    try {
      const preview = await window.xinying.ai.previewSkillUpdate(name, kind);
      if (!alive.current) { if (preview) await window.xinying.ai.discardSkillUpdate(preview.token); return; }
      if (preview) { updateToken.current = preview.token; setUpdate(preview); setInspection(null); }
    } catch (cause) {
      if (alive.current) { setUpdate(null); setError(userFacingError(cause)); }
    } finally { working.current = false; if (alive.current) setBusy(false); }
  };
  const discardUpdate = async () => {
    if (working.current || !update) return;
    working.current = true; setBusy(true); setError("");
    try { await window.xinying.ai.discardSkillUpdate(update.token); updateToken.current = null; if (alive.current) setUpdate(null); }
    catch (cause) { if (alive.current) setError(userFacingError(cause)); }
    finally { working.current = false; if (alive.current) setBusy(false); }
  };
  const applyUpdate = async () => {
    if (working.current || !update) return;
    working.current = true; setBusy(true); setError(""); setMessage("");
    try {
      const result = await window.xinying.ai.applySkillUpdate(update.token);
      if (!alive.current) return;
      if (!result) { setMessage("已取消更新，当前技能未改变。"); return; }
      updateToken.current = null; setUpdate(null); setInspection(null); setMessage("技能已更新，旧版完整备份已保留；未执行脚本或自动安装依赖。");
      try {
        setSkills(await window.xinying.ai.skills());
        if (backupsOpen) setBackups(await window.xinying.ai.skillBackups());
      } catch (cause) { setError(`更新已完成，但界面刷新失败：${userFacingError(cause)}。请重新打开本页核对，不要重复更新。`); }
    } catch (cause) {
      if (alive.current) { setUpdate(null); setError(userFacingError(cause)); }
      // A failed/stale candidate cannot be retried from this panel. Cleanup is
      // token-bound; unknown replacements are retained by the main process.
      await window.xinying.ai.discardSkillUpdate(update.token).catch(() => {}); updateToken.current = null;
    } finally { working.current = false; if (alive.current) setBusy(false); }
  };
  const perform = async (operation: () => Promise<unknown>, success: string, optimistic?: () => void) => {
    if (working.current) return;
    working.current = true; const previous = skills;
    optimistic?.(); setBusy(true); setError(""); setMessage("");
    try {
      const result = await operation(); setInspection(null);
      if (result !== null) setMessage(success);
      // A successful mutation followed by a failed read is not a failed restore.
      // Report that distinction so users do not replay an already completed action.
      const refreshErrors: string[] = [];
      try { setSkills(await window.xinying.ai.skills()); } catch (cause) { refreshErrors.push(userFacingError(cause)); }
      if (backupsOpen) {
        try { setBackups(await window.xinying.ai.skillBackups()); } catch (cause) { refreshErrors.push(userFacingError(cause)); }
      }
      if (refreshErrors.length) setError(`${result !== null ? "操作已完成" : "操作已取消"}，但界面刷新失败：${refreshErrors.join("；")}。请重新打开本页核对实际状态，不要重复执行。`);
    }
    catch (cause) {
      setError(userFacingError(cause)); setSkills(previous); setInspection(null);
      // Failed updates can restore the previous version. Refresh its actual
      // state, but never replay the failed import/rollback operation.
      try { setSkills(await window.xinying.ai.skills()); } catch { /* Keep the original operation error visible. */ }
    }
    finally { working.current = false; setBusy(false); }
  };
  const loadBackups = async (cursor?: string) => {
    if (working.current) return;
    working.current = true; backupsRequested.current = true; setBusy(true); setError("");
    try {
      const page = await window.xinying.ai.skillBackups(cursor);
      setBackups(current => ({ ...page, items: cursor && current ? [...current.items, ...page.items] : page.items }));
    } catch (cause) { setError(userFacingError(cause)); }
    finally { working.current = false; setBusy(false); }
  };
  const inspectBackup = async (name: string, versionId: string) => {
    if (working.current) return;
    working.current = true; setBackupsOpen(true); setBusy(true); setError(""); setMessage(""); setInspection(null);
    try { setInspection(await window.xinying.ai.inspectSkillBackup(name, versionId)); }
    catch (cause) { setError(userFacingError(cause)); }
    finally { working.current = false; setBusy(false); }
  };
  useEffect(() => { if (backupsOpen && !busy && !backupsRequested.current) void loadBackups(); }, [backupsOpen, busy]);
  return <section className="ai-skills-section" aria-label="AI 技能管理">
    <div className="ai-section-heading"><div><h2>技能库</h2><p className="ai-caption">完整保留 Skill 的子技能、参考资料、脚本及资源。导入不会修改原件，也不会自动执行脚本。</p></div><div className="ai-actions"><button type="button" disabled={busy} onClick={() => void perform(() => window.xinying.ai.importSkill("folder"), "技能已完整导入；工具和云端权限需另行授权。")}><FolderPlus size={16} />导入文件夹</button><button type="button" disabled={busy} onClick={() => void perform(() => window.xinying.ai.importSkill("zip"), "技能压缩包已完整导入。")}><PackagePlus size={16} />导入 ZIP</button></div></div>
    {!skills.length && <p className="ai-caption">尚未导入技能。可选择当前 Seedance20 的完整文件夹；不会自动扫描外部 Codex 的技能和配置。</p>}
    {skills.map(skill => <article className="ai-skill-item" key={skill.name}><div className="ai-skill-title"><strong>{skill.name}</strong><span>{skill.loadError ? "文件不可用" : `v${skill.version}`}</span><label><input type="checkbox" checked={!skill.loadError && skill.enabled} disabled={busy || Boolean(skill.loadError)} onChange={event => {
      const enabled = event.target.checked;
      void perform(() => window.xinying.ai.setSkillEnabled(skill.name, enabled), "已更新技能状态。", () => setSkills(current => current.map(item => item.name === skill.name ? { ...item, enabled } : item)));
    }} />启用</label></div><p>{skill.description}</p>{skill.loadError ? <p className="ai-error" role="alert">未加载：{skill.loadError}。文件数及依赖未核验；请重新导入完整技能或选择有效备份回退，其他技能不受影响。</p> : <p className="ai-caption">{skill.fileCount} 个文件 · {(skill.totalBytes / 1024).toFixed(0)} KB · {skill.license}{skill.hasScripts ? " · 包含脚本（未授权执行）" : ""}</p>}<p className="ai-skill-path" title={skill.source}>来源：{skill.source}</p>{Boolean(skill.missingReferences.length) && <p className="ai-error">关联依赖待补充：{skill.missingReferences.join("、")}</p>}<div className="ai-actions">{Boolean(skill.previousVersions.length) && <select aria-label={`${skill.name} 回退版本`} disabled={busy} defaultValue="" onChange={event => {
      const value = event.target.value; event.target.value = "";
      if (value) void inspectBackup(skill.name, value);
    }}><option value="">回退版本（{skill.previousVersions.length}）</option>{skill.previousVersions.map((value, index) => <option key={value} value={value}>备份 {index + 1} · {value.slice(0, 8)}</option>)}</select>}<button type="button" disabled={busy} onClick={() => {
      if (confirm(`卸载 ${skill.name}？Pro 会保留完整备份，原始技能文件不受影响。之后可在下方“保留备份与恢复”中校验并恢复，无须重新导入。`)) void perform(() => window.xinying.ai.removeSkill(skill.name), "已卸载，完整备份已保留。需要时展开“保留备份与恢复”，无需重新导入原始文件夹。");
    }}><Trash2 size={14} />卸载</button>{!skill.loadError && <select aria-label={`${skill.name} 更新来源`} disabled={busy} value="" onChange={event => {
      const kind = event.target.value as "folder" | "zip"; if (kind) void previewUpdate(skill.name, kind);
    }}><option value="">更新／查看差异…</option><option value="folder">选择新版完整文件夹</option><option value="zip">选择新版 ZIP</option></select>}</div>{!skill.loadError && <><AiSkillDependencies skill={skill} /><AiSkillDependencyCheck skill={skill} disabled={busy} acquire={() => { if (working.current) return false; working.current = true; setBusy(true); return true; }} release={() => { working.current = false; if (alive.current) setBusy(false); }} /></>}</article>)}
    {skills.filter(skill => skill.name === "seedance-20" && !skill.loadError).map(skill => <AiSeedanceEvaluationSettings key={skill.name} skill={skill} disabled={busy}
      acquire={() => { if (working.current) return false; working.current = true; setBusy(true); return true; }}
      release={() => { working.current = false; if (alive.current) setBusy(false); }} />)}
    {update && <section className="ai-skill-update-preview" aria-label="技能更新预览">
      <h3>{update.name} · 更新预览</h3>
      <p>v{update.currentVersion} → v{update.candidate.version} · 更新后{update.candidate.enabled ? "启用" : "保持停用"}</p>
      <p className="ai-skill-path">本次选择的来源：{update.source}</p>
      <p>新增 {update.changes.added} 项 · 修改 {update.changes.modified} 项 · 移除 {update.changes.removed} 项</p>
      <p className="ai-caption">按完整文件内容与空目录比较，不只比较版本号。当前技能尚未改变；版本号由来源声明，不代表上游最新或已验证可信。</p>
      {update.changes.items.length ? <details><summary>查看文件差异（含空目录）</summary><ul className="ai-skill-update-changes">{update.changes.items.map(item => <li key={item.path}><span>{item.kind === "added" ? "新增" : item.kind === "modified" ? "修改" : "移除"}</span><code>{item.path}</code></li>)}</ul>{update.changes.truncated && <p className="ai-caption">仅显示前100项，以上数量包含全部变化。</p>}</details> : <p className="ai-notice">所选来源与当前技能没有文件变化，无须更新。</p>}
      <AiSkillDependencies skill={update.candidate} />
      <p className="ai-caption">预览有效期10分钟。确认后使用冻结副本并再次核对，先备份旧版再整体替换。不改来源、不运行脚本、不调用模型、不上传或生成。</p>
      <div className="ai-actions"><button type="button" disabled={busy || !update.changes.items.length} onClick={() => void applyUpdate()}>确认更新…</button><button type="button" disabled={busy} onClick={() => void discardUpdate()}>关闭预览</button></div>
    </section>}
    <details className="ai-execution-details ai-skill-backups" open={backupsOpen} onToggle={event => setBackupsOpen(event.currentTarget.open)}>
      <summary>保留备份与恢复<span>包含已卸载的技能 · 按需校验</span></summary>
      <div className="ai-execution-body">
        <p className="ai-caption">按技能名和备份编号分页显示，不代表时间顺序。列表不读取备份内容；选中后才校验完整文件。恢复不会执行脚本或提交生成。</p>
        <div className="ai-actions"><button type="button" disabled={busy} onClick={() => { setInspection(null); void loadBackups(); }}>刷新备份</button></div>
        {backups?.items.length === 0 && <p className="ai-caption">没有保留备份。更新或卸载已安装技能时会保留完整版本。</p>}
        <ul className="ai-skill-backup-list" aria-label="保留技能备份">{backups?.items.map(item => <li key={`${item.name}/${item.versionId ?? ""}`}>
          <div><strong>{item.name}</strong><span className="ai-caption">{item.installed ? "当前已安装" : "当前未安装"}</span><code>{item.versionId ?? "目录不可用"}</code>{item.loadError && <p className="ai-error">{item.loadError}</p>}</div>
          <div className="ai-actions"><button type="button" disabled={busy || Boolean(item.loadError) || !item.versionId} onClick={() => void inspectBackup(item.name, item.versionId!)}>校验并查看</button></div>
        </li>)}</ul>
        {backups?.nextCursor && <div className="ai-actions"><button type="button" disabled={busy} onClick={() => void loadBackups(backups.nextCursor!)}>更多备份</button></div>}
        {inspection && <section className="ai-skill-backup-inspection" aria-label="所选技能备份">
          <h3>{inspection.name} · 所选备份</h3><p className="ai-skill-path">编号：{inspection.versionId}</p>
          {inspection.error && <p role="alert" className="ai-error">备份不可恢复：{inspection.error}。已保留文件，未替换当前技能。</p>}
          {inspection.skill && inspection.token && <>
            <p>v{inspection.skill.version} · {inspection.skill.fileCount} 个文件 · {(inspection.skill.totalBytes / 1024).toFixed(1)} KB · {inspection.skill.license}</p>
            <p className="ai-caption">{inspection.current.installed ? `将替换当前 ${inspection.current.version ? `v${inspection.current.version}` : "不可用版本"}，替换前保留完整备份。` : "当前未安装，可直接恢复，不需要原始文件夹。"}恢复后将{inspection.skill.enabled ? "启用" : "保持停用"}（沿用备份记录）。</p>
            <p className="ai-skill-path">来源记录：{inspection.skill.source}</p>
            {Boolean(inspection.skill.missingReferences.length) && <p className="ai-error">关联依赖仍待补充：{inspection.skill.missingReferences.join("、")}</p>}
            <AiSkillDependencies skill={inspection.skill} />
            <div className="ai-actions"><button type="button" disabled={busy} onClick={() => void perform(() => window.xinying.ai.restoreSkillBackup(inspection.name, inspection.versionId, inspection.token!), "技能已从备份恢复；状态沿用所选备份，未执行脚本。")}>恢复此备份…</button></div>
            <p className="ai-caption">下一步在系统确认框批准；所选备份会移入已安装目录。文件或当前技能有变化时停止，不自动重试。</p>
          </>}
        </section>}
      </div>
    </details>
    {busy && <p className="ai-caption" role="status"><RotateCcw size={13} /> 正在处理技能操作…</p>}{message && <p role="status" className="ai-notice">{message}</p>}{error && <p role="alert" className="ai-error">{error}</p>}
  </section>;
}

export function AiSkillDependencies({ skill }: { skill: AiSkill }) {
  return <div className="ai-skill-dependencies" aria-label={skill.name + " 运行依赖"}>
    {skill.runtimeDependencies?.map(dependency => <p key={dependency.runtime} className={dependency.state === "missing" ? "ai-error" : "ai-caption"}>
      {dependency.runtime === "python" ? "Python" : "Node.js"}{dependency.version ? " " + dependency.version : ""} · {dependency.files} 个脚本 · {dependency.state === "bundled" ? "Pro 内置" : dependency.state === "managed" ? "Pro 私有运行环境" : dependency.state === "development" ? "开发环境，未证明随包可用" : "运行环境不可用"}。{dependency.detail}
    </p>)}
    {Boolean(skill.dependencyFiles?.length) && <p className="ai-caption">发现依赖清单（未自动安装或验证）：{skill.dependencyFiles!.join("、")}</p>}
    {skill.dependencyInspection && skill.dependencyInspection.checkedManifests + skill.dependencyInspection.uncheckedManifests > 0 && <details className="ai-execution-details ai-skill-resources ai-skill-manifests" aria-label={`${skill.name} 依赖清单与版本要求`}>
      <summary>依赖清单与版本要求<span>{skill.dependencyInspection.packageCount} 条依赖声明 · {skill.dependencyInspection.runtimeCount} 项版本要求{skill.dependencyInspection.uncheckedManifests > 0 ? ` · ${skill.dependencyInspection.uncheckedManifests} 份未解析` : ""}</span></summary>
      <div className="ai-execution-body">
        <p className="ai-caption">已解析 {skill.dependencyInspection.checkedManifests} 份包内清单；仅列出可解析的版本声明并比较当前解释器版本，不代表依赖已安装、可导入或脚本可运行。软件包实际版本须按所选脚本另行检查。开发、可选、构建和约束分组不是本次执行必需依赖清单。</p>
        {skill.dependencyInspection.runtimes.length > 0 && <ul className="ai-skill-resource-list">{skill.dependencyInspection.runtimes.map((runtime, index) => <li key={index}>
          <span className={runtime.state === "incompatible" || runtime.state === "missing" ? "ai-error" : undefined}>{runtime.runtime === "node" ? "Node.js" : "Python"} · 要求 {runtime.requirement || "格式未核验"} · 当前 {runtime.version || "版本未核验"} · {runtime.state === "compatible" ? "版本符合；非运行验证" : runtime.state === "incompatible" ? "版本不符合" : runtime.state === "missing" ? "解释器不可用" : "未核验"}</span><code>{runtime.document}</code>
        </li>)}</ul>}
        {skill.dependencyInspection.packages.length > 0 && <ul className="ai-skill-resource-list">{skill.dependencyInspection.packages.map((dependency, index) => <li key={index}><span>{dependency.ecosystem} · {dependency.name} · {dependency.group}<br />要求 {dependency.requirement ?? "未解析"}{dependency.conditional ? "（条件未求值）" : ""}</span><code>{dependency.document}</code></li>)}</ul>}
        {skill.dependencyInspection.uncheckedManifests > 0 && <p className="ai-caption">另有 {skill.dependencyInspection.uncheckedManifests} 份清单未解析，不能视为全部依赖已检查。</p>}
        {skill.dependencyInspection.warnings.map((warning, index) => <p key={index} className="ai-caption">{warning}</p>)}
        {skill.dependencyInspection.truncated && <p className="ai-caption">各类详情最多显示100项；声明与版本要求的数量仍包含全部已解析条目。</p>}
        <p className="ai-caption">不执行包脚本或构建后端，不安装 pip／npm 包，不访问依赖地址，不探测系统包；运行仍需现有独立确认。Python只比较常见正式版本约束，复杂条件保留未核验，不改用其他运行时。</p>
      </div>
    </details>}
    {Boolean(skill.unsupportedScripts?.length) && <p className="ai-caption">当前执行器不支持的脚本：{skill.unsupportedScripts!.join("、")}。不会改用 Shell 执行。</p>}
    {skill.resourceInspection && <details className="ai-execution-details ai-skill-resources" aria-label={`${skill.name} 资源与工具声明检查`}>
      <summary>资源与工具声明检查<span>{skill.resourceInspection.issueCount} 项资源问题 · {skill.resourceInspection.toolCount} 项工具声明{skill.resourceInspection.skippedDocuments > 0 ? ` · ${skill.resourceInspection.skippedDocuments} 份未检查` : ""}{skill.resourceInspection.warnings.length > 0 ? ` · ${skill.resourceInspection.warnings.length} 项声明提示` : ""}</span></summary>
      <div className="ai-execution-body">
        <p className="ai-caption">已检查 {skill.resourceInspection.checkedDocuments} 份 Markdown 的 {skill.resourceInspection.checkedLinks} 处本地引用；按包内相对路径及大小写核对。示例代码、外部链接和文档锚点不在核验范围；不是完整 Markdown 语法、代码或运行成功证明。</p>
        {skill.resourceInspection.skippedDocuments > 0 && <p className="ai-caption">另有 {skill.resourceInspection.skippedDocuments} 份文档超过1 MB，未检查；不能视为全部资源已核验。</p>}
        {skill.resourceInspection.issueCount > 0 && <><p className="ai-caption">以下是静态提示，不自动禁用整个技能、不补下载，也不会读取包外文件；请核对原始完整来源后更新。</p><ul className="ai-skill-resource-list">{skill.resourceInspection.issues.map((issue, index) => <li key={index}><span>{issue.kind === "missing" ? "包内未找到" : issue.kind === "outside" ? "包外路径，未访问" : "路径无效，未访问"}</span><code>{issue.document} → {issue.target}</code></li>)}</ul></>}
        {skill.resourceInspection.toolCount > 0 && <><p className="ai-caption">工具仅来自 SKILL.json 或 agents/openai.yaml 的声明，按来源分别列出，不代表引擎合并或优先使用哪份；连接及可用性未核验。不会按声明自动安装、连接外部 MCP、执行命令或提供凭据；安装 Skill 不等于批准使用工具。</p><ul className="ai-skill-resource-list">{skill.resourceInspection.tools.map((tool, index) => <li key={index}><span>{tool.type} · {tool.name}{tool.transport ? ` · ${tool.transport}` : ""}</span><code>{tool.document}</code></li>)}</ul></>}
        {skill.resourceInspection.warnings.map((warning, index) => <p key={index} className="ai-caption">{warning}</p>)}
        {skill.resourceInspection.truncated && <p className="ai-caption">各类详情最多显示100项；资源问题及有效工具声明的数量包含全部已检查条目。</p>}
      </div>
    </details>}
  </div>;
}
