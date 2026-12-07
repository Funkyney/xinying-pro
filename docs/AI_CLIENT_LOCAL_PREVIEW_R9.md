# 本地 AI 体验版 .9

2026-11-29。本地包已构建、完成五组同包隔离验证、备份并原位置安装，实际运行版本为`0.5.0-local.ai-client.9`。真实官方只读检查已尝试一次，但服务端以工具级错误拒绝；未获得接口字段报告，不能认定官方生成通道可用。未提交、推送、发布或部署，完整七阶段目标仍未完成。

## 本版增量

官方MCP设置页的“检查连接与接口”主动查询当前会话与最新生成接口顶层字段声明，替代写死的旧版限制文案。不改变正式生成执行器、审核开关、素材顺序、模型或目标会话。未检查时明确显示未检查；不会把字段声明当作完整模型支持结论。详见`OFFICIAL_CONTRACT_INSPECTION.md`。

固定模型仍为`gpt-6.1-sol`，完整Seedance20和此前`.8`文件搜索/Skill正文复用修复沿用。没有新增模型请求或实际心影生成。

## 包与验证

构建入口`test-results/build-ai-preview-r9.cjs`固定`--publish never`，隔离发布/模型/平台环境凭据。全量219文件3,733项测试、类型检查与完整构建已通过。

本地安装器：`test-results/ai-client-preview-20261129-r9/Xinying-Pro-0.5.0-local.ai-client.9-win-x64.exe`，317,286,442字节，未签名。

| 项目 | SHA-256 |
| --- | --- |
| 安装器 | `a27920d009a8a2392b16d3f937d48847372eebebac4f1d5231b0b6ad0b9f720c` |
| 包内EXE | `9451d423b097555459d7ac3fee0e06a0b986414d51dce3e24583836cdcc5e3b0` |
| 包内ASAR | `de18441cff42a45204821402e153f1ac6ce91dfb87d81c2c169101b4834e44c0` |

五组同包隔离验证（媒体/Python/音轨/导演/打包UI）全部通过，证据`test-results/ai-client-preview-20261129-r9/verification-38heR6`。检查了实际编译renderer/preload/IPC/service、媒体解码和私有引擎，外部模型/确认/平台为夹具，不代表实际API、付费生成或Mac验收。实际查看1120小窗口明暗截图，保留既有风格。

额外包内核对：官方service/字段解析器及AI service/workspace/file-search共5个编译模块、全部2个renderer资产与当前构建SHA逐字一致，版本和新入口文案存在。报告`test-results/ai-preview-r9-package-content.json`。没有启动原包production main或读取凭据。

## 安装前保护

只读检查时实际Pro空闲，无AI执行、流式回复或queued/submitting任务；原34条平台running记录保留，不取消/重提。3份对话、24条消息、12条执行、方案v3和1份36字符合成未发送草稿保持。实际UI当前陶瓷杯对话输入框为空，方案v3/两图顺序可见。

正常Alt-F4退出，观察到“正在保存草稿并退出”后进程消失，未强退。关闭后严格核对11张业务/AI表数量及除结果last_seen_at外全部行、所有草稿文本/版本SHA一致；结果观察元数据本次亦未变。证据`ai-preview-r9-preclose.json`和`ai-preview-r9-closed.json`。

独立备份位于`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-9-20261129-235102-983f2fcb`：1,595个文件、15,032,715,478字节；源/目标逐文件SHA相同，完成备份时源清单未变。范围为原程序和托管资料，不是完整浏览器/用户配置备份，也没有验收自动恢复。清单SHA为`406383ac752ced052d19e67d083cdcc3fc33d6b1c8568a96559b6ee627995379`。

静默安装退出码0，实际EXE/ASAR与上述包内SHA完全一致；安装后首次启动前数据库SHA未变，774个托管文件存在且大小一致。实际安装后又核对5个编译模块和2个renderer资产与当前构建逐字一致。记录分别见`test-results/install-ai-preview-r9/installation-record.json`、`test-results/ai-preview-r9-installed-content.json`。

实际启动界面显示已保存API、固定模型`gpt-6.1-sol`、Seedance20 v6.6.0（202文件）、官方授权和上传组件就绪。完整原技能202份文件/48个目录与源逐字节相同，原件未改；额外管理标记与备份一致，未执行技能脚本。

## 真实官方只读检查与保全

在Pro设置页通过可见的“检查连接与接口”按钮发起一次检查，沿用原`多机位test`项目及已绑定会话，没有重连、切项目、改权限或借用外部账号。异步完成后实际UI返回：

> 官方 MCP 拒绝了请求，请检查授权、工作区和接口权限；未切换其他身份重试

这是`toolData()`对MCP工具`isError`的统一错误，不是HTTP 401/403或传输断连证据。随后只查询`official_mcp_context_v1`这一设置的`updated_at`（未读设置值、context_ref或凭据），其确认落库时间为`2026-11-29T15:57:19.267Z`，对应本次检查。结合源码中仅成功核对原项目/会话后才写此时间、该次检查没有其他提交/绑定操作，可将失败阶段缩小到随后的`blue_query_api_docs(t2v_session_task_create)`。远端具体拒绝原因仍被统一错误隐藏，不能断言必须重新登录、生成接口未开放或某字段不支持。项目目录能显示也不代表生成契约检查通过。没有重复点击、重建会话或改用其他身份尝试。证据`test-results/ai-preview-r9-official-readonly-check.json`。

只读检查后`test-results/ai-preview-r9-after-inspection.json`再次通过：11张业务/AI表计数一致，除结果`last_seen_at`外行摘要相同，结果实际载荷摘要相同、全部对话草稿及版本相同。13项目、210任务、5,108结果、3对话、24消息、12执行、1方案和0条AI生成提交保留；34条原平台running记录未取消或重提。结果观察时间由既有启动同步更新，因此不称整份数据库启动后字节未变。

本轮没有新增模型调用、素材上传、心影生成或扣费提交。官方直连的真实上传/审核/回执/结果验收仍未完成，需先定位此次只读拒绝；无需用户重新配置已保留的API或重新导入技能。
