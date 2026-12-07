# 纯 MCP：模型选项并发读取

日期：2026-12-03。版本保持1.0.0。上轮安全换包是实际进展，本轮继续完成一个稳定性缺口；没有关闭、切换或热改用户正在使用的plan-drag-final，没有正式安装、提交、推送或发布。

## 问题与修复

`OfficialMcpService.generationCapabilities()`原来在上传、审核、同步等操作占用官方通道时立即返回`OFFICIAL_BUSY`，相同读取也不能合并。工作台、内置AI、对外MCP和CLI共用此入口；这会把正常的只读交互变成错误，不代表官方模型缺失。

现按原身份／会话和生成模式合并在途读取；等待既有操作释放通道，最多30秒、最多4个不同读取。同模式重复请求仍可加入满队列。等待和返回期间均校验原身份、连接及会话；变化时停止，不采用迟到数据，不初始化或切换工作区。失败／超时后只清理自己的读取，不夺取或释放其他操作的busy标志，失败不缓存成空目录。

未改模型目录分类、10分钟文档／模型缓存、参数映射判断、上传、审核和提交代码；没有增加CREATE重试、网页兜底或修改用户已选参数。此修复改善排队与错误体验，不宣称加快官方渲染。

## 源码验证

- 先添加16项并发／等待／身份／输入测试，旧代码7项通过、9项失败：`test-results/pure-mcp-model-queue-before.json`。
- 第一次相关回归73通过／1失败：新增测试错误地期待4次目录查询，而图片生视频和首尾帧本来就共用一个已声明类别。改成精确断言3个类别及各自模式，不改应用分类、不弱化既有检查。
- 最终95项相关通过，0失败／0跳过：`test-results/pure-mcp-model-queue-targeted-final.json`。
- 类型检查和完整构建通过。全量**6,576通过／0失败／7原有跳过**，共6,583项：`test-results/pure-mcp-model-queue-full.json`。未新增跳过。
- 源模式实际renderer／preload／可信IPC／SQLite联调通过：占用通道时点击工作台同步保持“读取中”；重复公开IPC等待并共享1次模型查询；释放后显示原参数和未核实映射警告。外部真实MCP、CLI能查询不同生成模式，旧网页检查入口仍明确拒绝。独占报告`pure-mcp-options-ui-c3652b41-3b20-46ad-af4d-e21eb0a49d24/report.json`。

## 新独立目录包

`test-results/pure-mcp-preview-20261203-model-queue-final/win-unpacked/心影Pro MCP 体验版.exe`

- EXE SHA-256：`6b6f3d935adfc4c5a7ebcb414fd450c1dae590e66803b6a1df2bead05159b6b4`。
- ASAR SHA-256：`356eb28024cdaa0e22e1c5841f17cd5607e06f62f6d4fbe83de11818981aadf9`。
- 494个当前编译文件＋3个随包Skill逐字节一致。`npmRebuild:false`、`publish:never`。
- 首次命令行配置参数被构建器误作文件路径，在读取配置阶段失败；未产出可交付包。随后使用构建器API明确传入配置，成功创建上述独立目录，没有覆盖旧包或重建原生依赖。
- 实际包的界面／公开IPC等待合并、外部MCP／CLI模式查询通过，报告`pure-mcp-options-ui-4425b7ff-4279-4ad7-aea4-64922a15d2df/report.json`。截图已实际查看。OAuth／远端传输合成，网络、上传、CREATE、网页调用均为零。
- 此包历史读取等待／合并、原参数补全、重新编辑／替换／重排和SQLite重开通过：`pure-mcp-history-ui-42153829-7adc-435c-9c7e-6eff677f3564/report.json`。
- 此包真实生产main在临时AppData四次启动、正常退出、已受理／未知／取消恢复通过；网络、外部profile访问和浏览器自动化加载均为零。固定副本`startup-accepted-restart-evidence.json`置于包上一级。
- 此包真实私有AI引擎＋合成模型／Skill／平台工作流通过：`ai-packaged-conversation-ff939ce2-4d88-4874-abb9-4515706d0a9e/report.json`。不把合成联网／智能均衡参数用例当真实官方映射证明。
- 此包实际鼠标／键盘排序、取消、替换→实际上传源哈希→不可变快照／请求摘要通过：`pure-mcp-plan-replacement-ui-af5fa2e4-65ff-46a2-83d0-d9ad610ec196/report.json`；原生文件选择／付费确认和平台仍合成。

包上一级`verification-evidence.json`固定以上8份报告的路径、SHA-256及包指纹。没有用共享latest报告冒充其他包的证据。

## 当前窗口与剩余目标

只读进程核对仍是plan-drag-final主进程73168及原子进程。本轮未切换到新包；上轮退出确认已经用于上轮换包，不能重复用于关闭当前窗口。

本轮新包没有本人OAuth、真实云端新回执、真实远端撤销／断网或Mac构建／实机证据。完整官网旧会话索引、收藏写入及部分高级参数的有效契约仍未确认；这些缺口没有被本轮并发修复掩盖，完整目标未完成。`docs/USER_GUIDE.md`保持原哈希不变。
