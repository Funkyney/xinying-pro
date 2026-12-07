# 本地 AI 体验版 .24：采用工作台当前会话

2026-11-30。仅本地；未提交 Git、推送或发布。完整七阶段目标未完成。

## 原因与修复

用户明确批准：将陶瓷杯验收方案绑定至当前工作台会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404`，保留原提示词、两张参考图顺序及全部参数，仅测试 1 条并接受可能收费。此前版本 4 保留的是旧会话；该防误投保护正确，不直接用 SQL 或模型改绑。

在 .23 真实 UI 中选择当前会话时，服务报“项目仍有待处理任务”。一致只读检查发现拦截来自其他旧会话的暂停任务，当前会话没有 queued/submitting 任务，AI 提交数为 0。证据：`test-results/ai-target-blockers-r23.stdout.txt`。未取消、删除、恢复或重试这些历史任务。

.24 区分两类操作：

- **采用已选定的当前工作台会话**：经原生确认，仅更新该 AI 对话本地固定目标和版本；不请求官网，不更新 Project、清空历史重新编辑、修改提示词/素材或触碰旧任务。原方案仍须重新保存，不复活旧确认。
- **实际切换／新建会话**：原有严格门禁保持。

当前／未知会话的暂停任务、任意 queued/submitting、待核对 AI 提交、活动 AI 回复、正在查询/切换、未知新建回执和确认期间变化仍会阻止操作。只有确证同一官网项目、另一会话的旧暂停任务不会阻止本地采用。

## 验证

- `npm run typecheck`、`npm run build` 退出 0。
- 全量 236 文件／4,076 测试通过，0 失败、0 跳过：`test-results/ai-client-r24-full-20261130.json`。
- 包内五项离线探针（媒体、Python、音频、实际私有引擎、复制宿主 UI）均通过：`verification-9X80G2/manifest.json`。
- 实际包 EXE/ASAR 的模块与 loopback JSON/SSE reset 检查通过：`content-5518ca91-546a-40e3-bb6d-05970cebd892/report.json`。
- 新增实际包目标采用探针通过：`target-adoption.stdout.json`。网关调用 0；Project、任务及旧方案保留；旧方案需重存；实际切换仍拦截。

上述探针均为隔离夹具，不冒充真实上传、官方审核、付费任务回执或 macOS 验收。

## 本地制品

目录：`test-results/ai-client-preview-20261130-r24`。

| 制品 | SHA-256 |
| --- | --- |
| 安装器 | `a8d376867598c2eb7c3baa0a74a34983ba6bd2084bbbbd566818f0556395acca` |
| EXE | `5ab42a12ceed5355a549b2a1732271365d1c7cac526ad34439d41795ba369f4b` |
| ASAR | `d012019bbcd9b45dd5e0687b7ffc405f31a77d76700d5538b23df9a9771e2c11` |

Authenticode 实测 `NotSigned`。沿用安装门禁、选定受管资料增量备份、旧包回退和草稿/业务数据哈希核对；不是完整浏览器/凭据配置备份，不提供一键恢复。

## 真实安装与单条验收

.24 已正常关闭旧版、备份并安装，安装器退出 0，安装后 EXE/ASAR 哈希与包一致。安装记录：`test-results/install-ai-preview-r24/installation-record.json`。数据核对见 `ai-preview-r24-{closed,prelaunch,postlaunch}.json`，原业务行、草稿及 34 条原 running 任务未改变。

实际界面验收仍被历史任务拦截：27 条旧暂停任务属于同一本地草稿过去绑定的另一官网项目，未被 .24 的“同项目另一会话”豁免覆盖。只读证据：`test-results/ai-target-blockers-r24.stdout.txt`。未采用目标、保存新方案、上传或生成；不能把夹具通过视为真实验收通过。.25 将补上完整且明确不同的官网目标这一情况，并继续拦截当前目标及身份不明任务。

授权只覆盖此批 1 条，不扩展到最终目标中的 3 条验收。
