# 准备阶段的持久请求绑定与批准输入快照

日期：2026-12-02。版本保持 1.0.0；仅本地开发和隔离验证。没有安装、关闭用户窗口、切换官方身份／项目／会话、推送或发布。

## 发现的问题与修正

前阶段的批次成员凭据已能阻止已入队任务重复创建，但还存在入队前的空隙：

1. 请求在 readiness 或素材准备前中断，尚没有 jobs 行；另一个进程使用同编号但不同清单时，原实现可能重新准备并提交新清单。
2. 调用者在异步等待期间修改原 manifest 对象时，路由素材与最终保存的清单摘要可能取自不同时间点。外部 IPC 本身会序列化，但内部调用仍需持有自己的批准输入副本。

新增三个回归场景在修正前均失败（隔离 SQLite、合成回执，不是付费任务）：未入队失败后重开 SQLite 换清单、两个 SQLite handle 同时用相同编号不同清单、readiness 等待时修改调用者输入。首次失败的跨 handle 探针还暴露了探针 finally 未关闭第二数据库，已使用嵌套 finally 修正测试清理；没有以放宽断言代替产品修复。

现在：

- 导演入口在第一次 readiness／路由 await 之前，将 requestId 的 SHA-256、原项目、条数和规范化清单摘要持久写入独立 settings 键 `generation_director_intent_v1:<digest>`。先取得 SQLite 写锁再读取，已有绑定不可覆盖；JSON 损坏、字段缺失／多余或任何内容冲突均停止。
- 这是内容身份绑定，不是运行锁，也不是官方受理回执。没有 jobs 时仍返回尚无生成批次；相同原方案可以继续，不以这条记录虚构生成成功。
- `runDirectorManifest` 在进入异步流程前复制 manifest 和 options，调用者随后修改对象不影响批准输入。已入队重试仍先核对原批次，不重新读取源文件、准备或授权。
- CLI `director submit` 同样在 prepare 前绑定；共用队列入口也校验批准摘要对应的绑定。手动工作台及历史重编原有持久凭据不变。
- 原绑定保留在前置失败后，重试必须沿用原清单。用户真正决定新增一批时才使用新 requestId；不能靠换编号掩盖未知受理。

## 本轮证据

- 类型检查、完整 main／renderer 构建、diff-check 通过；前端 chunk 大小警告保留。
- 七个关联测试文件 **199 项通过**，`test-results/pure-mcp-director-intent-targeted.json`，覆盖 AI／Skill 生命周期、批次恢复、手动生成及视频重编。
- 编译后 CLI 独立进程 **15 次**验证：无编号拒绝、原批次恢复、删除成员禁止重建、准备失败后换清单拒绝、原清单补回原文件后正常继续。报告 `test-results/pure-mcp-director-cli.json`；没有真实网络、官方 Runtime 或付费 CREATE。
- 带补充诊断、且没有打包原生重建重叠的前置全量 **6,183 通过／0 失败／7 跳过**（323 文件／6,190 项，220.91 秒），`test-results/pure-mcp-durable-entries-diagnostic-full.json`。前一轮两项 App Server 集成失败本轮未复现，根因仍未确认，不声称生产代码修复了这两项。
- 本阶段新增绑定后的独立全量 **6,190 通过／0 失败／7 跳过**（323 文件／6,197 项，219.89 秒），`test-results/pure-mcp-director-intent-full.json`。全量结束后才启动打包原生依赖重建；没有修改超时、成功断言或跳过项。

## 官方能力只读复核

同日在当前已授权工作区通过 Remote MCP 读取上下文、能力目录、`t2v_session_task_create`／`model_list` 文档及参考生视频模型目录；没有 switch_context、上传或创建生成。

- Seedance 2.5 国内／海外目录均声明图片30、视频10、音频10；音视频各总长30秒。目录声明 `auto_portrait_audit`、mp4／mov、`toolList.web_search`、`enhance_video_hd`。
- 当前 agent create schema 仍未显式列出 `auto_portrait_audit`、`output_format`、联网 tools 或高清／均衡字段；schema 未关闭额外属性，因此不能据此判定服务端不支持。
- 自动图片审核与已验证海外格式继续依赖前阶段的“目录声明＋真实精确回显”窄补充；联网开启、均衡关闭的有效映射本轮没有取得新证据，仍不能标为已验证或静默忽略设置。
- 本次宿主 Context 与 App 自有 Context 是独立会话；只查询通用文档／目录，不把宿主授权、会话或凭据复制给 App。

## 尚未覆盖

本阶段首个 `director-intent` 目录包已完成，482 个编译文件与3个 Skill 字节核对、媒体／Python／私有引擎合成创作探针通过；但实际隔离双启动在第二次读取 Chromium 端口文件时遇到 `EBUSY`，不能视为通过包内启动验收。已另行添加回归并修正精确文件的短暂占用处理，见[体验版启动占用报告](PURE_MCP_PREVIEW_STARTUP_LOCK_20261202.md)。后续 `director-intent-final` 包静态、双启动（含包内 CLI 未入队身份跨重启冲突校验）、媒体、Python和真实私有引擎合成创作均通过；修正后的全量6,194通过／0失败／7跳过。准确指纹见[本地包报告](PURE_MCP_LOCAL_PACKAGE_20261202.md)。这些结果不说明当前用户窗口已更新或云端历史已恢复。

本轮内容身份绑定不等于跨进程独占准备／授权；同清单的并发准备与中断后授权缓存复用仍需更深审计。真实云端结果库分页仍需启动新版体验包后在原 App 自有绑定验证，不能拿隔离数据测试冒充恢复用户素材。全入口真实故障、完整 Seedance20／真实模型创作、GUI 拖拽全链路、批量原片下载及 macOS 实机仍待验。整个迁移目标保持 active。

后续已经补做同步准备／审核队列的writer原子性、真实双进程交错、导演／CLI写锁内原批次复查和外层回滚文件保留，见[准备并发报告](PURE_MCP_PREPARATION_CONCURRENCY_20261202.md)。它关闭本地检查／入队竞态，不是跨网络租约，也不替代上述真实账号／故障／Mac验收。
