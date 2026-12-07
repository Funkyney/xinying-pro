# 纯 MCP：新建会话确认的目标一致性与退出释放

日期：2026-12-02。版本仍为 1.0.0。仅本地源码、隔离验收与目录包；不关闭用户体验版，不复制任何正式版／宿主凭据，不新增真实会话或付费任务，不安装、推送或发布。

## 本轮实时官方能力复核

通过仍在运行的 `preparation-concurrency` 体验版公开 IPC、它自己的 OAuth 和原项目／会话，读取当前 API 目录并检查九项相关接口声明。只读探针新增 `--capability-catalog`／`--platform-contracts`；不导出 opaque context_ref、临时 selection、原始响应内容或凭据。

证据：该包目录上一级的 `pure-mcp-live-readiness-1796209866824.json` 与 `pure-mcp-live-readiness-1796209887550.json`。官方当前绑定、草稿与任务未改变；未运行 Runtime、上传、CREATE、网页自动化或 CLI 身份。

- `material_list`／`material_detail` 是查询接口；本次字段投影未显示收藏写入字段。
- `mix_artwork_update` 当前投影只有 `mix_artwork_id`、`name`、`new_dir_id`，不能仅凭 update 名称把它作为收藏接口。
- `t2v_session_task_query` 接受项目／会话和 event 定位；它是某条会话的任务查询，不能冒充完整官网会话目录。
- `project_tree`／`project_list`／`project_update` 以及 `task_list`／`task_list_v3` 的声明也已检查。部分响应 schema 不能由现有安全投影解析，**这不是服务端缺少能力或返回无效数据的证明**；本轮不宣称已证明全局不存在收藏写入或完整旧会话能力。现状仍为未找到可确认映射，不猜字段、不拿网页补齐。

该探针只在当前返回的目录中选择上述名称查询文档，不是生产能力 allowlist 或执行接口。

## 发现的问题与修正

设置中的两个明确新建入口 `official-mcp:create-conversation`／`official-mcp:create-directory-conversation` 原来分别打开 native dialog，没有共用 pending gate，没有页面信任核对或退出 AbortSignal；实际执行器是在 native dialog 返回以后才读取本地草稿快照。重复调用可堆确认窗；确认期间已变化的草稿、授权身份或绑定也可能成为旧确认的新执行目标。

新增主进程 `prepareConversationCreation`：

- native dialog 前同步固定原 OAuth 身份、原绑定、连接版本、精确目录选择及目标草稿／参考素材快照；准备本身不访问网络。
- 只返回显示信息和主进程内的一次性 create closure，不把 opaque ref 或执行授权交给 renderer。
- 接受时复查原身份／绑定／连接版本、十分钟确认有效期、目录选择及草稿／素材；不一致、删除草稿或原未绑定目标被新草稿占用时，在远端新建前停止。
- 最后同步比较后立即进入已有官方执行器；没有绕过既有 sending／unknown 意图记录或原回执恢复规则。

共享 `conversation-create-ipc` handler 只接受可信主窗口的单一项目选择，不接受程序化批准；两个新建入口共用一个 pending gate。先显示／聚焦原窗口，再显示默认取消的 native dialog。退出冻结、主页面导航、销毁或崩溃可取消尚未批准的确认；已批准并发出的操作继续留在实际 drain 中，不谎称远端已经取消，不盲重试。

本阶段改的是上述 native 确认入口，不声称它代替工作台、AI、外部 MCP／CLI 各入口原有的明确意图与任务回执验收。

## 回归与隔离窗口证据

- 初始红基线 `pure-mcp-conversation-confirmation-before.json`：55 项中 32 通过、23 失败，覆盖缺少目标准备、可信页面、防堆叠、显示父窗口和退出取消。随后把原来带循环的两项变化用例展开为八项独立数据库用例，去掉尚未执行到的错误测试清理方法；没有放松生产断言。
- 定向最终 **61 项全部通过**，`pure-mcp-conversation-confirmation-targeted.json`。
- 七文件相关集成 **349 项全部通过**，`pure-mcp-conversation-confirmation-integration.json`。
- `npm run typecheck`、`npm run build` 通过，构建仅保留原 Vite chunk 提示。
- 完整回归 **6,276 通过、0 失败、7 原有跳过**（327 文件、6,283 项、177.62 秒），`pure-mcp-conversation-confirmation-full.json`。句柄 33120 已结束 exit 0 后才开始打包原生依赖重建，没有测试和重建重叠。

`node scripts/verify-pure-mcp-conversation-confirmation.mjs` 使用真实生产 preload／可信 IPC／准备 closure／官方服务／SQLite。OAuth 与官方响应、明确批准和普通取消响应是测试替身；最后一个尚未批准的 dialog 则调用真实 Electron `dialog.showMessageBox`，由真实 AppActivityGate 冻结信号取消并完成 drain。

实际验证：取消零创建 → 另一新建入口重复调用被拦、只保留一个确认 → 模拟明确批准、只新建一个合成会话 → 确认期间修改草稿、明确批准仍在远端 CREATE 前停止 → 真实 native 待确认窗随冻结取消、active 回到 0 → 重开 SQLite 保留新稿。

报告 `test-results/pure-mcp-conversation-confirmation-ui.json`；独立环境 `C:\Users\liam\AppData\Local\Temp\xinying-conversation-confirmation-mCdATK` 保留。网络、Runtime／模型子进程、上传和真实生成均为 0。没有断言 OS 弹窗可见性，没有真实用户同意或 App 自有授权新建；不能把合成会话当成正式任务回执。

首轮探针仅最终 URL 断言失败：core 会规范化到 `/agentlab?...&tab=generation`，探针却期待旧 `/avpAgent`。已改正合成期望路径，未修改生产 URL 规则、校验或权限；该轮所有 native 取消与防重复观察已完成，未访问真实平台。

## 本地目录包

目录：`test-results/pure-mcp-preview-20261202-conversation-confirmation/win-unpacked/心影Pro MCP 体验版.exe`。仅本地目录制品，不是安装／自动更新交付。

- EXE SHA-256：`1b8207f697a5b0c44456c7cd99406bc11b1ed3a0619ef933206baecd7b17b55d`。
- ASAR SHA-256：`08fbd5f4e0440d4e4a45b36b14a0689a3b10c79e19ffe03f40509ea739727327`。
- `verify-pure-mcp-package.mjs` 对 486 个编译文件＋3 个随包 Skill 逐字节核对通过；独立 appId／profile、禁用更新／外部 Codex 配置写入不变，worker 浏览器调用 0。
- 包内实际生产 main 的临时 AppData bootstrap 双启动、真实 renderer／preload／IPC／SQLite、包内 CLI／MCP、手动／导演批次只读恢复和原生正常退出通过；`test-results/pure-mcp-preview-startup.json` 绑定上述指纹。不是未经包装的用户双击／OAuth 验收，也不是包内新建会话的真实批准证明。
- 包内媒体 8.1.3、Python 3.14.10 探针通过。真实私有引擎＋合成提供方／Skill／平台创作流程通过，attempt `718972f5-af91-4a4b-8a48-a9d25f5f14e1`，独占报告位于 `test-results/ai-packaged-conversation-718972f5-af91-4a4b-8a48-a9d25f5f14e1/report.json`；实际 API／完整 Seedance20／真实付费生成仍未由此证明。

上述包内探针均已结束 exit 0，无测试、重建或打包句柄仍在后台。用户运行实例未改动，未安装或发布。

## 仍待完成

完整目标仍进行中：真实 AI＋完整 Seedance20 创作、全部入口的实连断网／重启／授权失效、旧官网完整会话与未核实高级参数，以及 macOS 实机验收仍未由本阶段证明。用户当前运行包未被替换。
