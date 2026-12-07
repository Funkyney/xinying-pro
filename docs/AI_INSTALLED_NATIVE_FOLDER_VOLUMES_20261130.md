# .34 安装归档：真实跨盘文件夹移动与系统回收

2026-11-30 19:29:41—19:29:45（Asia/Shanghai）。七项验证通过。本轮不修改产品源码、不构建或安装新包，也不提高完整目标的约70%真实验收估计。

## 执行范围与身份

调用实际安装的 `0.5.0-local.ai-client.34` **ASAR 中的 workspace／database 服务**，但承载进程是仓库的隔离 Electron 43.4.1，**不是安装版 Pro EXE 执行测试**。没有加载产品 main 或生产 profile。授权和确认响应为合成替身，`shell.trashItem` 为实际系统 API；C: NTFS、D: exFAT 已由 `Get-Volume` 确认。

| 输入 | SHA-256 |
| --- | --- |
| 隔离 `node_modules/electron/dist/electron.exe` | `e885ffc2a09dab4c14de706e3662a5929d1e65ea4ea347c56fd0964640eb923b` |
| 已安装 `心影Pro.exe`，只核对身份 | `f4adc27ad569e1ea4ccb9f119204260e82c16b46651201a1bbf601549c540e58` |
| 已安装 `resources/app.asar` | `6da61ae1c1a6ebdfd115e3571a20655b397b42b248372ef33ceea5ad1baa4d85` |
| `test-results/verify-r34-native-folder-volumes.cjs` | `2699633f92c167dccf8d632e8d0e7102f0d133fd7fd966d3dff6aafafd21ab42` |
| `test-results/r34-native-folder-volumes-fixture.cjs` | `afd01ebb9e609547a9bb4f5a987809bddceff03fcb7053602a74873871f66a5f` |

所有输入前后摘要一致，进程正常退出0。固定新建根目录、nonce、原件清单与每次系统调用前的实际路径／内容核对；不允许符号链接、外部目标或其他素材。每个源目录只有约257KiB合成二进制、简报、零字节文件和空目录。没有用户文件、凭据、外部 Codex 配置、生产 SQLite 或历史测试目录参与。

## 七项结果

| 案例 | 结果与核对 |
| --- | --- |
| C: NTFS → D: exFAT 移动 | completed，目标完整校验后实际回收源目录 |
| D: exFAT → C: NTFS 移动 | completed，目标完整校验后实际回收源目录 |
| D: exFAT 同父目录重命名 | completed，目标完整校验后实际回收源目录 |
| C: NTFS 整目录回收 | completed，源目录退出原位置，系统 API 成功返回 |
| 原生提供方在分发前合成失败 | unknown，已验证的目标和原件两端均保留；没有调用系统回收或自动重试 |
| 确认取消 | cancelled，没有目标或回收；原件不变 |
| 已分发回收后的停止／drain | 等待提供方 promise 结束后 completed；目标完整保留 |

最后一项的停顿在**实际 `shell.trashItem` 返回之后**，由夹具暂缓向产品代码返回回收 promise；证明 drain 等待原生提供方回执，不代表中断／取消了一个正在执行的慢系统回收。

成功目标逐项比较相对路径、类型、大小、SHA-256及空目录。相同 requestId 再次调用及实际关闭／重开 SQLite 均返回原回执，确认与回收计数不增加。共7次合成确认、**5次真实系统回收**，7棵保留源／目标树；Jobs、网络、子进程、真实模型／平台调用均0。

## 证据和保留现场

最终报告：`test-results/r34-native-folder-volumes-273c0aac-1471-4212-8a0c-cb5b3241e306/report.json`

SHA-256：`c3d0c63fd794a1e5e9d2d3d3073cabdb66a0a1065ca0359b78330c96addfdf89`

现场未清理：

- C: `C:\Users\liam\AppData\Local\Temp\xinying-native-folder-volumes-z6CJqM`
- D: `D:\XinyingPro-LocalBuilds\native-folder-volumes-tTh3cG`
- C: 根中的 `progress.log` 记录实际阶段；隔离 profile、SQLite和保留副本仍在。

本轮只回收上述自建现场中的 `C源素材`、`D源素材`、`D重命名`、`C待回收`、`停止等待回收回执`。使用系统可恢复回收 API，**未验证从回收站还原，也未枚举或清空回收站**；不能用产品成功文案代替还原实测。已向用户说明本轮回收5个自建目录，未操作其素材。

### 首次启动失败也保留

首次尝试在夹具入口前停住：Electron 的普通 `fs` 将 ASAR 视作虚拟目录，读取归档本体失败。独立检查确认普通 `fs` 目录视图／ENOENT，与 `original-fs` 实文件视图的差异；修复验证夹具的归档读取及入口异常退出，不修改产品。

检查当时两个新根目录均只有身份标记、无profile／SQLite／源或目标后，核对准确PID35456的可执行文件及nonce，仅停止该入口前的隔离进程。它未执行文件整理或系统回收，**不是对超时系统操作的重放**，也未强退 Pro。后一次使用全新根目录。

失败记录：`test-results/r34-native-folder-volumes-1125b11d-08d6-4183-8402-c04399588fdb/`，含入口前观察、原验证器、原夹具、stdout／stderr和报告。报告 SHA-256：`1ac1814b34f84043451d1969344a7a6254e991ec340c65d28ef22fe28e516879`。`fixture-at-start.cjs` 按仅反转修复增量重建并核对原始摘要 `7e12a966118a9c142976b198f6e64cd5e62d3cfdac3bcb5bc3e8ba28d22e88a3`；未覆盖原始报告。

标记现场仍保留：`C:\Users\liam\AppData\Local\Temp\xinying-native-folder-volumes-eVqF3l`、`D:\XinyingPro-LocalBuilds\native-folder-volumes-4cLSBZ`。另一次夹具声明重复由 `node --check` 在启动进程前发现并修正，不属于产品失败。

## 未完成的验收

- 本轮不是生产权限UI、三档权限的全部实际流程、真实用户文件的整理或回收恢复验收。
- 当前 Pro 是否有未保存草稿并未检查；本轮未关闭、重启或覆盖其安装。
- [状态同步源码增量](AI_ENGINE_STATUS_SYNC_20261130.md)尚未打包安装；仍是.34。
- 没有真实模型／官方直连生成、参数等效性、原会话权限、外部 Codex 关闭后的最终独立流程或 Mac 实机证明；不重绑、重跑旧付费任务，也不提交、推送或发布。

本轮没有产品源码变化，不另造一份新的全量测试／构建完成声明。后续验收应继续分别记录原生、隔离与真实在线证据。
