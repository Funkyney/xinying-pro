# 本地 AI 体验版 .19：官方操作反馈修复

2026-11-30。仅本地体验包，不提交、不推送、不发布。完整七阶段目标仍未完成。

## 本版改动

官方 MCP 设置页分离“操作结果”和“页面刷新结果”：操作已经成功或取消后，列表刷新失败不会再误报为操作失败，也不会自动重复新建／恢复。提示靠近对应控件；同步防连点阻止重复派发；偏好保存失败立即回滚。取消连接后，旧回执不会覆盖新状态。

本版不放宽项目／会话校验，不自动创建官方会话，不改变审核、模型、参数或付费提交边界。源码修复和失败复现见 [设置反馈记录](OFFICIAL_SETTINGS_FEEDBACK.md)。

## 安装包身份

版本：`0.5.0-local.ai-client.19`。

安装器：`C:\Users\liam\Documents\Seedance导演\xinying-director\test-results\ai-client-preview-20261130-r19\Xinying-Pro-0.5.0-local.ai-client.19-win-x64.exe`，317,304,348 字节。

| 对象 | SHA-256 |
| --- | --- |
| 安装器 | `a7a6ab9b3e2642c3660fa006f6862894b5b4420acd61fb75e52e74c0189db3b1` |
| EXE | `8e97e6d0aa246a5c243f5853fd67d8246b6c6b21dd622d73a031c42b2d44a249` |
| ASAR | `8744d721fff588fb9223ee52b19d09da024fcea5dba2a199ce217dea2c020ec5` |

安装器及 EXE 实际 Authenticode 均为 **NotSigned**。预览版使用原安装位置和数据目录，不是隔离并行版；不会连接正式更新渠道，不应发布其 `latest.yml`。

## 验证证据

- 定向回归 5 文件／68 项通过，其中设置 UI 20 项。`test-results/official-settings-feedback-targeted-20261130-final.json`，SHA-256 `151dd5578c8764ea8e527054d920c55033b984d299ea3f1f89bd058e6e58a758`。
- 全量 233 文件／3,991 项通过，0 失败／待定。`test-results/ai-client-r19-full-20261130.json`，SHA-256 `5f00befeabf7ae43457076c6f2c86bb352525ba51910c9ba18326a96857e0819`。
- 最终类型检查及编译通过。renderer 约 671.46 kB 的既有单块提示保留。
- 隔离桌面接线回归通过：`test-results/official-mcp-ui-bbab01f3-4234-4f1d-95cb-5fd2b5e5291e/report.json`，SHA-256 `1dcc0e910a36032aee2a8509cc9048c20a9f986a61de4fa8f6f340b526eb1294`。实际 renderer／preload／IPC／服务／worker／SQLite；远端 OAuth、MCP、上传及原生选择为替身，不是真实官方生成验收。
- 构建退出 0，`packaged-and-content-verified`。构建门禁固定输入、`--publish never`，逐一核对编译文件与 ASAR。`test-results/ai-client-preview-20261130-r19/build-gate.json`，SHA-256 `3660869813177bb87bcee8daef6b2530ea988b179fa885048570597af7d499ad`。
- 同包实际 EXE／ASAR 内容与本地 HTTP JSON／SSE reset 检查通过，未重放旧请求。`content-a67d6b2f-8d1b-456c-8363-4897aac8709c/report.json`，SHA-256 `6d168d7ae336dfaa98194d59b3a407788c280a3a1af58cd1f93cd9b6cdc7a440`。
- 同包 media、Python、audio、director、audio UI 五项通过。`verification-qcBrKN/manifest.json`，SHA-256 `efee31889c41fabe22696afb9ec5b7c817d1a411b91235fedd7b44feb69a4d89`。这些是实际包内组件配合合成服务的离线检查，0 真实服务调用，未用其启动生产 main。

## 真实官方通道的未完成项

`.18` 实际官方检查在恢复响应后返回了活动上下文，但项目或会话与保存的原绑定不一致，因此停止于文档查询之前。原绑定仍是 `多机位test`，项目 `eca5efb3719144159a1ac9baef612913`，会话 `0f7f4228-0055-46f0-be8d-f39afc0fe89f`。没有据此断言具体哪一项不一致、授权过期或原会话已删除。

本版反馈修复不能解决服务端身份不符；不静默采用其他会话、不初始化默认项目、不重复付费提交。现场依据见 [实际检查记录](OFFICIAL_CONTEXT_LIVE_R18_20261130.md)。

真实上传审核、等效参数及正式任务回执／结果、同条件速度与 Token 对比、Mac 实机、关闭外部 Codex 后的独立真实闭环仍未完成。本包不是完整目标验收通过证明。

## 本机安装

安装进度与结果以 `test-results/install-ai-preview-r19/installation-record.json` 和本页后续追加为准；仅构建成功不代表已经安装。

本次保留原 `.18` 备份，按文件 SHA-256 核对后对未变业务文件引用该备份，只另存新增／变化文件及 `.18` 回退安装器。增量清单必须与原备份共同保留；不是硬链接，也不修改原备份。不复制浏览器配置或导出凭据，不声称完成完整 profile 备份或自动恢复实测。

### 追加：2026-11-30 本机安装成功

Pro 经正常窗口退出流程保存收尾；安装前无托管引擎、AI queued/running 执行、streaming 消息或 queued/submitting 任务。没有强退。既有 34 条平台 running 任务保留，不据此新增或重提生成。

新增量目录：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-19-delta-20261130-084918-ae2b9642`。

776 个业务文件中，775 个逐字节 SHA-256 与原备份副本匹配、引用原副本；1 个变化文件另存。另复制已核验的 `.18` 回退安装器，本次新增占用 371,350,823 字节。增量清单 SHA-256 `04ab52edbadb90208448c7227ff82d3d8ba8b58012177515afedf596bf5bc3d6`。原备份 `before-ai-client-18-20261130-082032-82760e34` 必须共同保留，未修改或删除。

安装器退出 0，实际安装目录保持 `C:\Users\liam\AppData\Local\Programs\xinying-director`。安装后 EXE／ASAR 与本页身份一致；首次启动前 776 个选定文件 hash 全部未变。安装记录 `test-results/install-ai-preview-r19/installation-record.json`，SHA-256 `792ee681c8651294ad07a94b54dd58ba6240380d0f40b8ae313161542a977024`。

已启动实际安装程序，并通过 Computer Use 检查：更多菜单显示 `v0.5.0-local.ai-client.19`；AI 导演加载既有 3 个对话、陶瓷杯历史及版本 4 方案，两张素材顺序、原项目／会话仍在。未发送模型消息、触发上传或点击生成。

设置加载完成后，API 仍显示“已配置”、GPT‑6.1 Sol 固定模型及系统加密存储可用；Seedance20 `v6.6.0` 的 202 个文件保持启用；官方 MCP 显示“已保存授权”、原项目／会话以及“上传组件已就绪”。这些是本地保存状态核对，未点击连接检查／恢复／新建，不能推断远端上下文已经一致或接口权限已经通过。

启动后只读 SQLite 核对完整性为 `ok`，11 张指定业务／AI 表的计数和原载荷一致，草稿逐字一致；结果库仅 `last_seen_at` 观察时间变化，结果实际载荷未变。仍为 13 项目、210 任务、20 参考、144 共享素材、29 人像、5,108 结果、3 AI 对话、35 消息、18 执行、1 方案、0 生成提交。证据为 `test-results/ai-preview-r19-{closed,prelaunch,postlaunch}.json`。

本次只完成本地更新、启动与保存性检查；没有新真实模型测试、素材上传、付费生成、Git 提交、推送或正式发布，也没有声称上述官方上下文不符已修好。
