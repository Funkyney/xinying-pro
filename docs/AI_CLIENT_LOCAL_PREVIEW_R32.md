# 本地 AI 体验版 .32：原会话回读与未知回执保护

2026-11-30。17:11:51（北京时间）正常安装 .32，安装器退出0；随后实际界面确认版本、连接和历史载入。未提交、推送或发布，完整目标未完成。后续新增的历史回执一致性源码不在本包内，见文末。

## 制品和安装

安装包：`D:\XinyingPro-LocalBuilds\ai-client-preview-20261130-r32\Xinying-Pro-0.5.0-local.ai-client.32-win-x64.exe`，317,326,532字节。

| 项目 | SHA-256 |
| --- | --- |
| 安装器 | `6caf863124f17ef4c98b7a668f88285a0809e21d95b8a1d792f4b83b7e0d6852` |
| 已安装 EXE | `f308893d93812c13e5bc7babac876ac877beb4bd918fd396dafb957a492dcf1b` |
| 已安装 ASAR | `a6818898bf43578207fafd1c9e0ff8a8faf74b54584fce5cf8a97c7e457e09f3` |

安装记录：`test-results/install-ai-preview-r32/installation-record.json`。安装目录：`C:\Users\liam\AppData\Local\Programs\xinying-director`。包为未签名本地预览，自动更新停用，打包使用 `--publish never`。D盘exFAT仅存制品和合成资料，生产私有数据仍在C盘NTFS。

## 包内改动与离线验证

- [未知回执只读恢复](WEB_SUBMISSION_RECOVERY_20261130.md)：待确认回执先落盘；只按原项目、会话和精确编号核对，不因回读失败重进提交表单。
- [提交后的会话回读保护](WEB_RECEIPT_TARGET_READBACK_20261130.md)：正式编号返回后不点击任意 active 会话；官网明确拒绝时确定性停止，不调用 AI 顾问或重试。
- 包门禁固定1,102项输入，核对385份编译/renderer文件与ASAR一致，构建退出0。原始记录：制品目录的 `build-gate.json`。
- 打包对应全量249文件/4,320项通过，0失败/待执行：`test-results/web-receipt-target-full-20261130.json`，SHA-256 `0164ba4149ae06d2af4f06d6bc4541b771a9bc26a038d7523f9084a550ce3707`。
- 编译 adapter / Chromium / worker / SQLite 关闭重开：`test-results/web-composer-presentation-aff58722-b622-44ce-8acf-0931c2e6dd5c/report.json`。
- 同一安装包的18图约134MiB及单文件51MiB原件上传隔离验证：制品目录 `upload-db0a9dea-8061-4758-9894-92c759a44ba5/report.json`，SHA-256 `86b71c7be9248ca19e1231567a1a865b0cd3287a881d8afcb243dd13591135f6`。模型、官网响应与回执均为替身，真实网络/上传/生成0；不是官网真实大上传验收。
- 上述上传探针的两个 fixture 在打包后修正合成路由及编辑器祖先选择；未修改包内生产文件，不把此前4,320项全量结果冒充该 fixture 修正后的重跑。

## 数据保护

先正常退出并保存草稿，未强制结束程序。增量备份：

`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-32-delta-20261130-171035-64b1d57d`

必须同时保留依赖的基础备份：

`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-18-20261130-082032-82760e34`

备份为选定受管数据的增量，不是完整浏览器/凭据/profile备份，也不提供自动还原。增量复制442,236,514字节，manifest SHA-256 `d96333c2bb983b09b2e09cc249ab9ccdabfc10de35c11490b4b30be5fcbfe4ef`。

`ai-preview-r32-{preclose,closed,prelaunch,postlaunch}.json` 保存核验。安装前后800个受管文件摘要一致；业务行和草稿保留，postlaunch SQLite integrity为ok。结果观察元数据有变化，不能声称整个数据库逐字节不变。原35个历史 running 任务保留，未取消或重放。

## 实际界面与剩余缺口

正常界面确认 .32 和“心影已连接”；AI导演加载原3个历史对话、revision6两份素材/count3方案。未发送模型消息、改绑项目/会话或追加生成。

实际界面仍显示原3/3成功，但批准46…会话与实际116…回执不同。因此发现并继续修复[回执目标一致性](GENERATION_RECEIPT_TARGET_FIDELITY_20261130.md)；**该修复尚未安装**。官网明确拒绝原会话访问的事实未改变。

官方直连参数等效、真实会话保真、生图/人物审核真实测试、关闭外部Codex后的独立运行、同条件性能对照，以及Mac安装/运行/签名公证仍有缺口。不把本地保护测试或安装成功视为七阶段完成。
