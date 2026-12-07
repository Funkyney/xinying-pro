# 纯 MCP：上传确认原子保存

日期：2026-12-02。版本保持 **1.0.0**；源码修复与本地目录包，未安装、未切换当前用户实例、未提交／推送／发布。完整目标仍未完成。

## 问题与修复

普通生成和独立人像审核原先分别保存已确认素材缓存、清除 `officialUploadPending`。如果两次保存之间中断，缓存已经存在，但重启仍可能显示上传待确认；如果清除后保存报错，观察者还可能收到错误的完成状态。

两处现在共用同步事务：

- 已返回的官方素材编号仍先单独落盘；上传前后继续校验不可变素材快照，不能凭编号推断上传内容正确。
- 确认前在事务内复查任务仍处于提交状态、原连接／项目／会话未变，且待确认记录的内容哈希、项目和返回编号逐项吻合。
- 已确认缓存与 pending 清除一起提交，任务变化通知延至外层提交之后；任一保存失败，两项及通知一起回滚。
- 不覆盖已有的冲突编号或损坏缓存。不自动修正旧未知上传、不猜测身份、不重传未知素材、不改走网页。

这避免的是本地保存窗口造成的错误人工状态，不代表官方上传、审核或生成一定成功，也不提高官方模型渲染速度。

## 验证

- 红基线：两文件原有 **216 通过／7 新测试失败**，报告 `test-results/pure-mcp-upload-atomic-red.json`；没有将复现失败记为通过。
- 初修两文件 **223 通过**，`test-results/pure-mcp-upload-atomic-green.json`。
- 补充回执错配／连接变化／缓存冲突和视频审核通知一致性后，五文件相关回归 **334 通过／0 失败**，`test-results/pure-mcp-upload-atomic-related.json`。
- 全量 **6,485 通过／0 失败／7 原有跳过**，333 文件、6,492 项，105.027 秒。执行句柄 27594 最终 exit 0；报告 `test-results/pure-mcp-upload-atomic-full.json`。
- 类型检查、完整构建和范围内 diff 检查通过，保留已有构建体积提示。`docs/USER_GUIDE.md` 未修改，SHA-256 仍为 `077de5d4ec14e7ae9944253f36106a9855a8923eef3b07bd524f5a6f414811d4`。

新增13项测试包含：清除检查点前／后注入保存失败、真实 SQLite 关闭重开后的原始回执保留且禁止重传、回滚不通知完成、上传期间换身份／会话／停止任务、待确认记录错配、并发缓存冲突，以及视频审核确认成功后观察者读取到一致缓存。它们是隔离故障测试，不冒充真实网络中断或用户实例强退验收。

## 本地目录包

`test-results/pure-mcp-preview-20261202-upload-atomic/win-unpacked/心影Pro MCP 体验版.exe`

- 明确 `npmRebuild:false` 和 `publish:never`，未重建原生依赖，打包句柄 39859 exit 0。
- EXE SHA-256：`c92a67f2c68790fe447205b769dbbe2c8068cab61e9154e5fb19f33a93b7a746`。
- ASAR SHA-256：`c80307d29fc43d760458b6b0456196105483657954d8c3bf4bf38358faac4dc3`。
- 静态核对494编译文件＋3随包Skill与当前源码产物逐字节一致，隔离身份／profile、禁用自动更新与外部Codex配置写入、worker零浏览器调用保持。报告为包上一级 `pure-mcp-package-audit.json`。
- 实际包生产 main 在临时 AppData bootstrap 中四次正常启动退出，renderer／preload／IPC／SQLite、包内CLI／MCP、已受理重启恢复／未知不重投／取消不复活通过；网络、外部profile访问与浏览器自动化加载均为0。这不是普通双击、实际OAuth／API／生成或macOS验收。
- 固定启动报告为包上一级 `pure-mcp-preview-startup-frozen.json`，SHA-256 `dc1b178e08b4a9f72dc075494e6a0c4dd9ac29d9cb54a5a1ef8cc8cfc4690e9f`；共享 latest 文件之后可能变化，不用于证明此包。

没有启动此包到用户 profile，未再次退出、重启、重载或热改正在运行的 native-tools 体验版。下次切换仍需新的保存退出确认，不能重复使用上一轮“已退出”。

## 当前体验版及剩余边界

公开只读状态 `test-results/pure-mcp-preview-20261202-native-tools/pure-mcp-live-readiness-1796218499967.json`：官方连接、Runtime与原绑定就绪且空闲；完整Seedance20已启用、202文件、缺引用0；AI `configured:false`、`modelVerified:false`，模型为 `gpt-6.1-sol`。没有导出凭据或复制正式版、其他应用及聊天中的密钥。

真实 AI＋完整 Seedance20 → 可编辑方案 → 官方回执，仍需此独立体验版在“更多 → AI 导演 → API 设置”配置自身API后验收。完整官网旧会话、收藏映射、联网开启／智能均衡关闭、全入口真实故障以及macOS实机仍未完成。当前官方声明观察不能证明缺少的独立参数可用，未猜测嵌套参数或改写用户设置。IdeasWork Capability技能用于保持当前身份、按实时声明核实能力，不通过CLI登录、宿主MCP身份或裸HTTP绕过限制。
