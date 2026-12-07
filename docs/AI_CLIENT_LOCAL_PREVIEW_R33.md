# 本地 AI 体验版 .33：回执保真与历史状态纠正

2026-11-30。17:53:49（北京时间）从 .32 正常安装 .33，安装器退出0；随后启动并核对实际版本、心影连接、原3个导演对话及原方案。未提交、推送或发布，完整七阶段目标仍未完成。

## 本包修复

正式回执的实际项目／会话必须与批准快照一致，不能在已知不一致时仍按通用 running/completed 判为成功；未知旧式编号不证明保真。打开历史对话会先在本地重算提交快照，再返回对话与事件水位，避免长期显示旧成功状态。

真实历史核对已经通过：陶瓷杯批次从3/3成功纠正为“回执目标不一致，0/3条目标一致”，分别显示批准46…与实际116…会话，并明确不可继续或重复提交。三条原 Jobs 仍为 completed，原回执、结果、方案和绑定保留。**这是保真失败的正确呈现，不是修好了官网原会话权限，也不表示没扣费。**

## 制品身份

安装包：`D:\XinyingPro-LocalBuilds\ai-client-preview-20261130-r33\Xinying-Pro-0.5.0-local.ai-client.33-win-x64.exe`，317,329,504字节。

| 项目 | SHA-256 |
| --- | --- |
| 安装器 | `935f347b5fd62b0a4e7c41821dd6a9710093360e9021aef5f337ab857218cd3c` |
| 实际安装 EXE | `0fe58d19bdb26d56bdbb90a4593f88582e74bdecb2c27be73fb7459c193945b0` |
| 实际安装 ASAR | `f3538245682118d92bd0c1f92a3b66ca6b04600012f5ff5ec091a62953cd2569` |

实际安装位置：`C:\Users\liam\AppData\Local\Programs\xinying-director\心影Pro.exe`。版本 `0.5.0-local.ai-client.33`。Authenticode 实际为 **NotSigned**，不把构建日志的 signing 字样当作已签名。使用 `--publish never`，预览版不从正式渠道自动更新。

## 源码与同包验证

- 类型检查、完整构建通过。稳定全量250文件/4,350项通过，0失败/待执行；报告 `test-results/receipt-target-stable-full-20261130-1737.json`，SHA-256 `4a63c6c4e874e1e1c58e59ccfae0bbb634eb952953f3a0e3d4766e0cb2064e8c`。
- 打包 gate 冻结1,108输入、核对387编译文件与 ASAR，退出0：同包目录 `build-gate.json`，SHA-256 `d73bec2bf941cb7f0785c41802195ca1f0ad9d327b23fe7c46e1b88b70a04cd9`。既有 renderer 体积警告保留。
- 同包五项探针（媒体、Python、私有引擎/音频、合成导演流程、音频UI）全部退出0：`verification-nix2G5/manifest.json`，SHA-256 `4e76fb7cf04230522ee430a96230e1ca95af7e705d433b28419af4875cbd4b14`。
- 同包模块、精确模型 `gpt-6.1-sol`、上下文恢复、运行时正常退出及真实本机 loopback HTTP/SSE 通过：`content-e730a9e7-0161-4e9b-a107-dab172a8bb51/report.json`，SHA-256 `f76e709997c4d7552901ea4d1120017b3ef2275909e5f8c0cbe93ddfc95e29ec`。这些是隔离探针，未访问生产账号、真实模型或生成服务。
- 新回执 UI 使用同包 EXE/runtime 副本和原 ASAR renderer/preload/service，两类合成历史、四截图及SQLite关闭重开通过：`test-results/generation-receipt-target-16af55a6-4b21-454d-983e-42d9f471a899/report.json`，SHA-256 `0297ea4412bab9f33ad2f4b795c6dad98d7225a7e70f4b6464a2b29709b272eb`。详见[一致性记录](GENERATION_RECEIPT_TARGET_FIDELITY_20261130.md)，不冒充官网真实提交。
- .33 未重跑134MiB上传；该项最近同包证据属于 .32，相关生产上传模块未因本次回执修复改变。

打包后仅验证器的 Windows ASAR 路径归一化修正；未修改 `src`、`dist` 或 `dist-electron`，未倒填原 gate。早期回归、fixture顺序、路径及审计失败都保留，不覆盖为成功。

## 安装、备份和数据核对

程序空闲后通过正常退出保存草稿，没有强退；安装脚本再次确认 Pro 及其私有引擎不在运行，核对前后程序身份和全部证据摘要，再备份安装。C盘4GiB安全余量检查保留。

增量备份：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-33-delta-20261130-175235-ccbae8de`。

必须同时保留基础备份：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-18-20261130-082032-82760e34`。

增量复制442,238,500字节（包含 .32 回退安装器）；manifest SHA-256 `15780bcac80ad382a5b3317af1404d20c227bb9efcde30c6bd5b7e8f2433aff2`。备份仅为选定受管数据，**不是完整浏览器、凭据或 profile 备份**；没有自动还原，不应直接覆盖活跃数据。

安装记录：`test-results/install-ai-preview-r33/installation-record.json`，SHA-256 `89ba1ab8f5d65c79332478197d74707073f73c5f3047b686779dea25fe239dc3`。`ai-preview-r33-{preclose,closed,prelaunch,postlaunch}.json` 保留分阶段证据。

安装前后800个受管文件摘要一致；启动后、打开 AI 历史前核对业务行、草稿及结果载荷不变，SQLite integrity 为ok。结果的 last_seen_at 观察元数据发生变化，不能声称整个数据库逐字节不变。

实际打开原 AI 历史后，产品正常代码纠正一条最新提交缓存；独立只读审计逐字段核对：仅允许派生状态/回执快照更新，批准目标、原方案快照、提交身份、Job关联、全部214个原Jobs、3个对话/35条消息/18个执行、原素材和5,111条结果载荷均保留，未新增模型执行或任务。原35个 running 历史任务未取消或重放。

审计 `test-results/r33-live-history-fidelity.json`，SHA-256 `7639f5b94f87726099a66ba7ea70b68a05bc90e4225f845615ca240755c2b8a6`。首次审计在全部业务断言完成后，因 Electron 将 ASAR 容器视为虚拟目录而哈希失败；改用 original-fs 读取物理归档后通过，未改变业务断言或生产数据。失败摘要 `test-results/r33-history-fidelity-attempt-1.json`。

没有更改 API、授权、项目或会话，没有发送模型消息、上传或追加付费生成。启动可能进行原有后台只读同步，不能把隔离探针的零网络描述套到真实启动上。

## 剩余交付门槛

官网原批准会话已明确拒绝访问；需要合法可用且明确批准的会话做真实保真验收，不能自动换绑。官方等效参数、人物审核/生图真实验收、关闭外部 Codex 后的最终独立流程、同条件性能对照、广泛权限/恢复，以及 Mac 实机安装/运行/签名公证仍待完成。

用户已明确质量优先，不以今天结束为条件；继续按完整七阶段目标推进，不把本包安装或4,350项通过当作最终交付。未经批准不推送或发布。
