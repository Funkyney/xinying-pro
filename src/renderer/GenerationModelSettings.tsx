import { useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { ProductButton, ProductInput } from "./liqui/ProductControls";
import { ProductSwitch } from "./liqui/ProductSwitch";
import { ProductSelect } from "./liqui/ProductSelect";
import { checkGenerationModels, configureGenerationModels, readGenerationModels, useGenerationModels } from "./generation-model-store";
import type { GenerationModelCatalogState } from "../shared/generation-model-catalog";
import "./generation-model-settings.css";

export const generationModelStateLabels: Record<GenerationModelCatalogState, string> = { discovered: "已发现", compatible: "通过兼容检查", "needs-adaptation": "待适配", unavailable: "当前账号不可用" };
export function GenerationModelSettings() {
  const directory = useGenerationModels();
  const [query, setQuery] = useState(""), [kind, setKind] = useState("all"), [saving, setSaving] = useState(false);
  useEffect(() => { void readGenerationModels(); }, []);
  const stamp = directory.checkedAt && Number.isFinite(Date.parse(directory.checkedAt)) ? new Date(directory.checkedAt).toLocaleString("zh-CN") : "尚未检查";
  const visible = directory.items.filter(item => (kind === "all" || item.outputKind === kind) && item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <section className="generation-model-settings" aria-labelledby="generation-model-settings-title">
    <header className="page-heading"><div><h1 id="generation-model-settings-title">生成模型管理</h1><p>从官方 MCP 检查新模型，保留你的默认模型、草稿和历史。</p></div><ProductButton type="button" className="button primary" disabled={directory.checking} onClick={() => void checkGenerationModels()}><RefreshCw size={15} className={directory.checking ? "spinning" : ""} />{directory.checking ? "正在检查…" : "检查更新"}</ProductButton></header>
    <section className="panel generation-catalog-controls" aria-label="模型目录检查设置">
      <label className="switch-row"><div><strong>自动检查新模型</strong><span>打开应用或返回窗口时按缓存检查；生成通道忙碌时跳过，不提交生成。</span></div><ProductSwitch type="checkbox" checked={directory.autoCheck} disabled={saving} onChange={async event => { setSaving(true); try { await configureGenerationModels(event.target.checked); } finally { setSaving(false); } }} /></label>
      <div className="generation-catalog-stamp" role="status"><span>上次成功检查：{stamp}</span>{directory.stale && directory.checkedAt && <span>当前显示缓存目录</span>}<span>{directory.items.length} 个型号</span></div>
      {directory.error && <p role="alert" className="generation-catalog-error">{directory.error}。已保存的目录、模型选择和草稿不变。<ProductButton type="button" className="button ghost" disabled={directory.checking} onClick={() => void checkGenerationModels()}>重试</ProductButton></p>}
    </section>
    <div className="generation-catalog-filter"><label><Search size={16} aria-hidden="true"/><ProductInput type="search" aria-label="搜索生成模型" value={query} placeholder="搜索模型名称" onChange={event => setQuery(event.target.value)} /></label><ProductSelect aria-label="生成模型类型" value={kind} onChange={event => setKind(event.target.value)}><option value="all">全部类型</option><option value="image">图片模型</option><option value="video">视频模型</option><option value="unknown">其他／待识别</option></ProductSelect></div>
    <div className="generation-catalog-list" aria-label="官方生成模型目录" aria-busy={directory.checking}>
      {!directory.items.length ? <p className="generation-catalog-empty">{directory.checking ? "正在读取官方声明…" : "尚无当前目标的模型目录。请先连接官方心影并绑定项目，再检查更新；内置模型和原草稿仍保留。"}</p> : !visible.length ? <p className="generation-catalog-empty">没有匹配的模型，试试其他名称或类型。</p> : visible.map(item => <article key={`${item.outputKind}:${item.name}`} className="generation-catalog-row"><div><h2>{item.name}</h2><p>{item.reason || (item.status === "compatible" ? "声明与现有生成协议兼容；首次使用仍校验官方参数与素材。" : "等待核对完整的官方声明。")}</p>{item.profile && <small>{item.profile.aspectRatios.join(" / ")} · {item.profile.resolutions.join(" / ")} · 最多 {item.profile.materialLimits.maxTotal} 项参考素材</small>}</div><span className="generation-catalog-state" data-state={item.status}>{generationModelStateLabels[item.status]}</span></article>)}
    </div>
    <p className="generation-catalog-footnote">兼容检查不是实测生成成功。这里只读官方目录，不上传素材、不创建测试任务，不自动换模型；特殊接口或声明不完整的新型号需要另行适配。</p>
  </section>;
}
