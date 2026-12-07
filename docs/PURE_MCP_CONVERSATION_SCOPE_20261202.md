# 纯 MCP：会话选择异步作用域隔离

日期：2026-12-02。版本保持 1.0.0。仅本地开发与隔离验证；不重启或热改用户运行实例、不复制正式版／Codex／CLI 凭据、不新建真实会话、不上传或提交生成、不推送发布。

## 问题与修正

工作台／项目选择器共用的 `ProjectConversations` 原来只用 mounted 布尔值核对异步打开结果。组件因项目变化执行 effect cleanup 后又变成 mounted，旧草稿保存或旧 open 仍可能继续，导致旧项目发送、旧 `onOpened` 覆盖新选择、旧错误出现在新项目。卸载还可能没有释放父组件 busy；旧 finally 也没有与具体操作绑定。

现在按已提交的远端项目、本地草稿、当前会话生成独立作用域身份。每次变化均产生新身份，A→B→A 不复用。保存返回后、发送 open 前、open 返回后以及父回调完成后分别检查原作用域和原操作。失效后不发尚未发出的 IPC，不采用已经发出操作的迟到结果。每个操作只释放自己持有的 busy 一次；不能清除新作用域的操作。

此处只取消客户端后续动作，不声称已经发送的官方操作被撤回。主进程原有的目标快照、明确创建确认及发送未知检查点仍然有效。父回调一旦已经被合法调用，不谎称能撤销回调内部完成的动作；只停止迟到的组件反馈。

已核实会话的选择改用 OAuth 身份＋精确项目／会话哈希键查询，并复用完整记录校验。它不再依赖只取最近 10,000 条的显示列表，因此不会把较老的精确已核实证据误判为未核实。返回的 context 仍需官方独立回读后才能切换；这不是远端会话目录的替代实现。列表原有数量上限未改变，不声称完整旧云端目录已解决。

错误与界面说明改为“完整官网聊天目录的官方映射仍在核实”，去除把尚未核实错误描述成“官方未提供”的判断。

## 可复现验证

- UI 红基线：25 项中 14 通过、11 失败，`test-results/pure-mcp-conversation-scope-before.json`。包含保存中改项目／草稿／会话、A→B→A、open 迟到成功／失败、旧 finally 清除新 busy、卸载及父回调迟到反馈。
- 精确会话证据红基线：15 项中 4 通过、11 失败，`test-results/pure-mcp-conversation-exact-before.json`。包含 10,001 条其他项目记录、损坏 JSON／身份／哈希键／会话、不安全元数据与错误措辞。
- 修正后五文件定向集成 **137 项全部通过**，`test-results/pure-mcp-conversation-scope-targeted.json`；原有会话确认、服务端精确回读、未知创建不重发与 UI 恢复用例保持通过。
- `npm run typecheck`、`npm run build` 通过；保留原 Vite chunk 大小提示。

完整回归 **6,385 通过、0 失败、7 原有跳过**，共 6,392 项／329 文件，耗时 107.74 秒；报告 `test-results/pure-mcp-conversation-scope-full.json`。句柄 69162 已结束 exit 0 后才开始目录打包。本轮明确设置 `npmRebuild=false`，没有重建或替换原生依赖。

## 本地目录包

`test-results/pure-mcp-preview-20261202-conversation-scope/win-unpacked/心影Pro MCP 体验版.exe` 已完成，打包句柄 94085 exit 0。全部隔离探针已结束 exit 0，没有后台构建／测试句柄。

- EXE SHA-256：`18a6e5af2c9a37dde58f36c7eaa9c551381e28e66e4270a336c1ad688fb0388e`。
- ASAR SHA-256：`f60be4ea41401f68ff70cbfcb01428ef7f28c539268780f835376b2b0fe092fe`。
- 486 编译文件＋3 随包 Skill 字节一致；独立 appId／profile、禁用更新与外部 Codex 配置写入不变，worker 浏览器调用 0。
- 真实生产 main 的临时 AppData bootstrap 双启动、renderer／preload／IPC／SQLite、包内 CLI／MCP、手动／导演持久恢复及正常原生退出通过。不是普通用户双击／自有 OAuth 验收，也不是本轮会话 UI 的真实远端打开证明。
- 包内媒体 8.1.3、Python 3.14.10 通过。真实私有引擎＋合成提供方／Skill／平台探针通过，attempt `3e1e1303-e737-483f-8d37-90b88ecd18f7`；不替代真实模型、完整 Seedance20、平台故障恢复或 macOS 实机验收。

本阶段固定汇总 `test-results/pure-mcp-conversation-scope-package-probes.json`，内含具体包指纹及实际结果，避免共享 latest 报告被以后测试覆盖后归错阶段。没有安装或切换用户运行实例。

## 用户实例与完整目标边界

只读探针 `pure-mcp-live-readiness-1796213042213.json` 通过当前 `preparation-concurrency` 体验版公开状态确认：官方已连接、Runtime 可用、原项目／会话已绑定、当前空闲；AI 未配置、模型未验证、Skill 为 0。没有访问任何密钥、切换绑定或更换运行版本。

完整官网会话／收藏写入映射、未确认的高级参数、真实 AI＋完整 Seedance20→正式回执、所有入口的实连故障恢复及 macOS 实机验收仍在原目标内。已有九项只读官方声明仍有响应投影未知，不能因此断言官方缺少能力。本轮未重查同一套声明或猜测执行参数。
