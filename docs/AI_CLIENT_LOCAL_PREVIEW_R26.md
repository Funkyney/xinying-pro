# 本地 AI 体验版 .26：模型声明与提交接口分开展示

2026-11-30。已本地安装并启动 **0.5.0-local.ai-client.26**，未提交、推送或发布。完整七阶段目标尚未完成。

## 这次交付

设置页“官方心影 MCP → 检查连接与接口”在原有上下文和生成文档检查外，同目标时只读查询已保存工作台模型的六项声明，区分“模型声明支持”和“提交入口已声明”。不改参数、不采用模型默认值、不创建或切换对话、不上传或生成。模型和目标变更会使旧观察失效；完整提交校验及防重复付费逻辑不变。

遵循 Computer Use 技能正常退出、启动已安装 APP；IdeasWork 能力技能用于维护当前工作区和身份边界。实际请求由 Pro 自己的官方授权发出，不调用外部 Codex/CLI 身份。

## 已安装版的真实观察

12:43:51（北京时间），原官方项目“多机位test”、原会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404` 的一次检查成功。展开实际 UI 读取：`doubao-seedance-2-5-260628:reference2video`，参考生视频。

| 功能 | 模型目录声明 | 顶层提交入口 | 模型默认/可选 |
| --- | --- | --- | --- |
| 自动图片审核 | 支持 | 未声明 | 关闭 |
| 联网搜索 | 支持 | 未声明 | 关闭 |
| 输出格式 | 支持 | 未声明 | mp4；mp4 / mov |
| 提示词优化 | 不支持 | 未声明 | 未声明 |
| 智能均衡 | 支持 | 未声明 | 开启 |
| 样片模式 | 支持 | 已声明 | 关闭 |

这不是完整嵌套契约分析、审核通过或提交许可。不能从该观察推出官网模型没有相关功能，也不能直接把缺失参数塞入 MCP 请求。**没有采用上述默认值**；原方案仍保留联网、自动审核和原规格。此前 .25 的唯一真实提交因联网参数无法等效而使用网页兼容，不能将它改称 MCP 直连成功。

精简实际 UI 观察：`test-results/ai-r26-live-model-observation.json`。检查后再次只读比较，业务行、草稿、方案、任务和素材均与正常退出时一致；没有新增生成。`platform_results` 的观测时间元数据在启动后更新，结果业务内容哈希不变。

## 验证与安装

- 全量237文件 / 4,113测试通过，无失败或跳过；复用实际原始报告 `test-results/ai-client-model-inspection-full-20261130.json`，未重命名成另一轮测试。
- 包内五项离线探针通过：`ai-client-preview-20261130-r26/verification-nzPRub/manifest.json`。
- 包内模块和真实 loopback JSON/SSE 传输探针通过：`content-7c17541b-38b8-47ff-863d-2adebb61ef99/report.json`；目标采用探针 `target-adoption.stdout.json` 通过。以上探针不访问生产身份、不生成，不是实际官方生成证明。
- 安装器退出0，安装版 EXE/ASAR 与验证包完全一致。正常退出前无 AI 活动或 queued/submitting 任务；未强退或取消旧任务。
- 789个选定受管文件安装前后哈希一致；closed、prelaunch、postlaunch 和 after-model-inspection 四次只读检查通过。原35条 running 记录保留，不代表本轮查询其远端完成状态。
- 记录：`test-results/install-ai-preview-r26/installation-record.json`、`test-results/ai-preview-r26-{closed,prelaunch,postlaunch,after-model-inspection}.json`。

安装包：`test-results/ai-client-preview-20261130-r26/Xinying-Pro-0.5.0-local.ai-client.26-win-x64.exe`，SHA-256 `c2cc24fc4af1ce2f1ba0d8d9d894b24b4005b710f265e2ffa811dadd60980551`。EXE `ab972217c78ef416d9fa99b44e7fc730d699019b4196a44426734c88ae1834f3`；ASAR `d494688b4d537bd27a02852058f1d2ca8ae3fe816e71386509e6a9848362efc0`。Authenticode 实测 NotSigned，本地预览不走正式自动更新。

增量备份：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-26-delta-20261130-124028-0f689285`。manifest SHA-256 `def34b4639dedf6bfd8addc952a5eef6057bbcbbc581161d7d6b059d53f51085`，含 .25 回退安装器，依赖原 .18 基础备份，必须一起保留。不是完整浏览器/凭据备份，无一键恢复，不手工覆盖生产数据库。

## 同一 .26 包的业务与大上传补验

12:51（北京时间）完成，不修改产品源码、不重打包或重装。使用上述相同 EXE/ASAR 和新的隔离配置/SQLite，没有读取生产配置或凭据，没有真实服务调用。

- 原包 renderer → sandbox preload → 可信 IPC → core/SQLite：官网收藏与本地标记独立，两个本地视频原件批量导出哈希一致，图片使用受控原图响应而非不同的预览图；竖屏图/视频在两种窗口尺寸及明暗主题完整显示；框选、重新编辑取消、公共人像隐藏、排序及删除取消通过；混合参考图/已授权合成人像顺序、提示词与项目/会话在 renderer 重载后保留。
- 原包上传/适配器/core：18张合成图片共134MiB、每张小于19MiB，一次有序本地路径交接；原件、最终18张卡及提示词保持。51MiB合成视频交接通过；选择确认丢失不重放；原生入口不可用时不退回大载荷传输。只有一次模拟提交回执，没有真实上传/生成。
- 两项宿主正常退出0、实际重开SQLite通过。新增回归不等于重新跑全量4,113项，也不是官网授权、结果同步、下载或删除验收。详见 [完整范围和原始报告](AI_PACKAGED_REGRESSION_R26_20261130.md)。

## 未完成边界

本轮无模型 API 调用、付费生成、真实结果监控或下载。最终关闭外部 Codex 的独立三条场景、人物审核、生图、实际结果/重新编辑/原件下载闭环、同条件旧新生成速度比较和 Mac 实机/签名仍未全部验收。单条陶瓷杯测试额度已使用；不从总目标推导额外扣费权限。补验后 C: 实际剩余5,134,974,976字节（约4.78GiB）；继续制作大包前必须重新检查，未擅自清理旧包或备份。
