# 本地 AI 体验版 .49：Pro 自管官方上传组件

2026-12-01 10:07。本地构建、同包隔离验证及独立复核完成，**未安装、未提交、未推送或发布**。
实际运行仍为 `.47`；没有再次使用先前结束三个旧残留进程的许可，也没有关闭当前五个进程。
完整七阶段目标保持 active，约 70% 的真实验收估计不因本包或测试计数提高。

## 安装包和功能

`D:\XinyingPro-LocalBuilds\ai-client-preview-20261201-r49\Xinying-Pro-0.5.0-local.ai-client.49-win-x64.exe`

本包包含此前 `.48` 的素材元数据、prompt/text 历史及上传缓存功能，并新增
[Pro 私有 Runtime 管理](OFFICIAL_MANAGED_RUNTIME_20261201.md)：

- 不再依赖共享 `.ideaswork/npx`、外部 CLI 安装或系统 Node/npm。
- 现有设置入口按需下载固定版本官方原样程序，先核对来源、大小、SHA-256、版本与 lease 上传声明。
- 独立数据目录、独占发布、磁盘余量、损坏即停、仅 stdin lease、禁止 CLI 登录，以及下载／子进程退出排空。
- 不修改原官方授权、项目、会话、顺序、审核或生成参数；不把缺少上传组件变成重传、重提费用或绕过审核的理由。

| 制品 | 字节 | SHA-256 |
| --- | ---: | --- |
| 安装器 | 317,369,129 | `6249cf9a4b8f8cbb1f9cd0865a978de2910809cfe000865fc685a320e9c12fd1` |
| 包内 EXE | 235,570,176 | `c476b715dd6979185be6156235f5861eb8c59984ffc91eac72070308d307249d` |
| 包内 ASAR | 115,021,463 | `8a614983b780633a1b98e817a0f3e1b8388387f1843221a36b31ee4a95da5865` |

实际 Authenticode 检查：安装器与 EXE 都是 **NotSigned**。构建日志中的 signing 文字不代表已有证书。
没有新 Mac 制品或正式自动更新发布。当前 APP 仍在运行，本轮没有新的安装备份、生产 SQLite 逐表审计或安装迁移。

## 稳定构建和同包证据

- 八步全新执行：三项类型检查、三项编译、全量回归、NSIS 构建；实际退出均为 0。
  全量 **274 文件／5,253 项通过**，失败／pending／todo 均为 0；既有 renderer 大块警告保留。
- 冻结 **1,208** 项输入，**412** 项编译内容与交付 ASAR 逐项一致；独立复核结束仍一致。
  原安装 EXE／ASAR 摘要及原五个 PID／启动时间未变；C 盘保持至少 4 GiB 余量。
- 四个首轮成功同包组：基础五项（媒体／Python／音频／私有导演引擎／音频 UI）、内容／生命周期、
  网页实际请求／worker 五场景、官方实际 ASAR renderer／sandbox preload／可信 IPC／service／worker／SQLite 链路。
  官方 OAuth、上传和远端 MCP 响应均为合成，不是账号或付费生成验收。
- 新的管理组件组用实际交付 EXE／ASAR、空 PATH 和隔离目录：公共 registry 的精确版本 metadata/tgz
  经 SHA-512 核对，源 manifest 摘要及六平台 URL／大小／SHA-256 全部匹配应用配方。
  实际 Windows 官方程序 `8,089,600` 字节，SHA-256
  `27c7018f5a84d0691286bfd63383bf148583414a6fcbc636a9a3c0eb4ab71725`。
  只下载一次，实际运行版本／上传帮助四次；两项拒绝均未启动原生程序，六个宿主全部关闭。
  没有系统 Node/npm、生产 main、CLI 身份、lease、素材上传、模型或平台业务请求。
- 独立 finalizer 核对全部包身份、源／编译输入、原生输入、21 张截图摘要和补测驱动的有界派生，实际退出 0。
  另实际查看两张设置截图；不声称逐张完成所有截图或全产品视觉验收。

### 首次失败与补测范围（保留原记录）

首次 `managed-runtime` 包内验证在读取 ASAR entry 时使用了 Windows 不接受的正斜线，
在真正执行 Runtime 之前失败。原 `package-verification.json` 保持 **failed**，stderr 及其摘要不变。
其他四组首轮成功，不因同一聚合失败而改称全部通过。

没有修改产品、安装包、冻结源驱动或冻结 QA，也没有重打包。
补充驱动仅规范化两个 ASAR entry 的路径分隔符，并适配驱动搬移后的模块／根目录定位；
保留原全部业务、来源、版本、退出及安全断言。四个成功组经摘要重验后明确复用，
**只有 `managed-runtime` 新增执行**。恢复聚合另存新文件，不覆盖原失败。

后续源码维护应把这项验证器路径修正正式合入源脚本；本次为保持冻结证据，故使用受限补充驱动。
运行时产品路径使用 `path.join`，不含该 QA-only ASAR 读取错误。

## 证据索引

以下均位于 `D:\XinyingPro-LocalBuilds\ai-client-preview-20261201-r49\`：

| 记录 | SHA-256 |
| --- | --- |
| `build-gate.json` | `54219c231df5559e80cd49feaccd4ad093a131e606954598cc9dc4efafd00cdc` |
| `full-regression.json` | `7c9a58062407db3c723fb559b8d616e29a208acbf23d1ad6feb17da310f7f0fa` |
| `package-verification-recovery.json` | `9435faa022bf8f9bd19091818a04985904e0eb7bfbf0cfbee11a7506835bffad` |
| `managed-runtime-retry1/report.json` | `738fe1fbfea0a7ddf7290d874ab1ce544098e6621f12623942d07dd962bafc18` |
| `local-preview-final-verification-recovery.json` | `ba4de4bc3981a59a02344f6a9f68fcd3c0a7402755c3e701f2f43e46c0d0932a` |

实际包内官方 UI 报告：
`test-results/official-mcp-ui-dc97aee3-3ff2-4388-93cd-582a7b5d7a69/report.json`，
SHA-256 `ce6bd6ea65a716a09bdd945b00250743b2131f18edf98b3a82eee7dd2295ccf7`。

实际包内管理组件报告：
`test-results/official-runtime-managed-fb1a0e1f-c6ab-4c62-9ebf-334463b33b4c/report.json`，
SHA-256 `faeb490d340c546dafb40639788831bb048e5233616dfca75bc14f40cc89eac5`。

补充 QA 在 `test-results/r49-managed-retry1.mjs`、`test-results/r49-finalize-recovery.mjs`；
冻结 QA 在 `test-results/r49-release-qa/`；独立执行退出记录在包目录 `verification-recovery/actual-exit.json`。

## 仍未通过的真实验收

原项目 `eca5efb3719144159a1ac9baef612913`／原会话
`46d72684-a5eb-42e9-9a5d-bf4e41fa3404` 的目标保真仍 **0/3**；没有切换或重绑，也没有重提旧三条任务。
完整官方参数等效、真实素材与人像语义、真实图片／视频人物审核及生图、关闭外部 Codex 的最终全流程、
同条件速度／工具／Token 对比、权限／恢复／用户体验和 Mac 实机／签名／公证仍须验收。
组件来源与 Windows 原生探针通过，不等于新上传已经实测，更不等于完成了整个七阶段目标。
