# 纯 MCP：包内授权失效与提交响应丢失验收

日期：2026-12-03。只新增验收脚本，不修改应用二进制，不重打包、切换用户窗口、安装、提交、推送或发布。版本仍1.0.0；完整目标尚未完成。

## 实际执行范围

命令：

```powershell
node scripts/verify-pure-mcp-auth-faults.mjs --package test-results/pure-mcp-preview-20261203-history-queue-final/win-unpacked
```

复用既有安全包布局／复制宿主入口，在独立临时AppData运行实际包的renderer、preload、可信IPC、worker、官方服务、OAuth过期检查、Streamable HTTP传输及SQLite。没有替换`OfficialMcpTransport.callTool`或`OfficialOAuth.accessToken`；只有登录和HTTP响应合成。每次RPC由生产传输实际编码／解码，未转发到真实网络。

EXE SHA-256 `80f02230532f736a541bc06e6357f867649666be6b619eff43796fc98df8b190`；ASAR SHA-256 `e391e07774f5655201579b3e46821f12efbe327bdc79b396f834a8a5de3a4155`。编译文件与包逐字节核对后执行，结束再核对包及脚本指纹不变。

## 四种故障的实际结果

| 注入位置 | worker及诊断 | 防重结果 |
| --- | --- | --- |
| 原会话预检HTTP401 | `needs-login`、`OFFICIAL_AUTH_REQUIRED`；界面“尚未提交”，`mayHaveSubmitted:false` | CREATE为0，不建立虚假已发出检查点 |
| 最后付费发送边界前本地令牌过期 | 生产OAuth过期检查抛错；生产传输的进程内未发送证明清除本次待发检查点，原任务保留；界面“尚未提交” | CREATE仍为0；`OFFICIAL_CREATE_NOT_DISPATCHED`事件存在 |
| CREATE已经发出后HTTP401 | 保留`sending`不可变请求；界面“可能已提交，回执待核实” | 该请求仅一次合成CREATE；明确恢复原任务转为`OFFICIAL_SUBMISSION_UNKNOWN`，不重放；仅同步回执也不发出任何新RPC |
| 另一独立CREATE发出后响应丢失 | `OFFICIAL_MCP_TRANSPORT_INTERRUPTED`、`needs-human`；界面“可能已提交，回执待核实” | 该请求仅一次合成CREATE；明确恢复后仍保留原检查点和摘要，没有重投 |

总计2次**合成**CREATE、0上传、0真实网络、0Runtime／模型进程、0外部浏览器。原项目／会话及草稿未变；SQLite正常关闭重开。四个阶段均打开实际任务详情与诊断，核对对应标签并保存截图；诊断不泄漏注入的原始私密HTTP／异常文本或提示词。截图已视觉检查“尚未提交”和“可能已提交”两种关键状态。后续加强到实际保存的job错误、人工说明与全部事件均不包含注入的私密HTTP／异常文本或合成令牌，最终独占attempt通过，应用二进制不变。

## 固定证据

- 最终独占attempt：`57a835d8-48f4-40b8-935a-1d4b0c4fa779`。
- 报告：`test-results/pure-mcp-auth-faults-57a835d8-48f4-40b8-935a-1d4b0c4fa779/report.json`，SHA-256 `5cdf812db7b4c37f09515b232061448f269a9fc0de6752d630297b71b4b1fe63`；同目录4张实际组件截图。
- 传输、OAuth、诊断、验收轮询与安全bootstrap六文件共109项测试通过／0失败／0跳过，最终 `test-results/pure-mcp-auth-faults-privacy-targeted.json`，SHA-256 `2d685bb83c8d135fe156925941a872d8c9d542cd5ee269ff515000eabb0c4ec5`。不是重新执行全量6,551项；不累计两次相同109项为218项。
- 包目录上一级 `auth-fault-privacy-evidence.json` 固定最终报告、四张截图指纹及边界。此前四界面attempt`3863da7d-2336-41a1-b536-217f4d5df860`与固定 `auth-fault-verification-evidence.json` 保留，没有覆盖。

前两次脚本验证失败保留：`07399aca-f704-45b2-b592-6d97a06b01bf`使用参考模式却没有参考素材，预检正确拒绝；第二次误将单条IPC返回的Job当Batch读取，尚未获得最终场景证据。这两项是测试设置／调用者错误，改用文生模式并按单条实际返回结构读取，未修改产品或放宽预检。随后`2f37e68d-bc2e-4431-ac80-d0810a54af1a`已通过，最终attempt再增加四个实际界面标签与截图核对。

## 尚未证明

未撤销或读取用户真实授权，未连接官方云端、未执行真实付费生成、未模拟本人批准。此报告不是远端实际撤销授权／真实互联网断线／官网受理的证明，也不是原始生产main、普通双击启动、Mac或最新包完整真实GUI生成验收。旧已受理任务2263369未重放、未查询成片。用户窗口继续运行profile-consistency-final，不重复消费此前退出确认。

官方旧会话完整索引、收藏写回、联网开启／智能均衡关闭的有效映射及Mac实际构建／原生验收仍欠，不能据此标记目标完成。
