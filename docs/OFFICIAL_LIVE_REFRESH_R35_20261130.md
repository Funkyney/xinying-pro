# 安装版官方声明只读复核

2026-11-30 22:41:10（北京时间），在实际安装 `.35` 的正常窗口执行一次“检查连接与接口”。使用 Pro 自己的授权；没有调用外部 Codex/IdeasWork MCP、初始化外部上下文、重新授权、新建、恢复或切换绑定。

## 实际结果

UI 显示只读检查完成。项目仍为“多机位test” `eca5efb3719144159a1ac9baef612913`，会话仍为 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404`；已保存工作台模型为 `doubao-seedance-2-5-260628:reference2video`。

| 功能 | 模型目录声明 | 顶层提交入口声明 |
| --- | --- | --- |
| 自动图片审核 | 支持，默认关闭 | 未声明 |
| 联网搜索 | 支持，默认关闭 | 未声明 |
| 输出格式 | 支持 mp4 / mov，默认 mp4 | 未声明 |
| 提示词优化 | 不支持 | 未声明 |
| 智能均衡 | 支持，默认开启 | 未声明 |
| 样片模式 | 支持，默认关闭 | 已声明 |

这六项与12:43的 `.26` 观察一致。**不是完整嵌套契约检查，不证明官方直连可以等效传参，也不证明原网页会话访问权限恢复。** 没有套用模型默认值、关闭审核或联网设置来强行通过。没有上传、模型 API 调用或付费生成，不重提原三条任务。

Computer Use 用于实际安装版核验；IdeasWork Capability 的身份边界要求沿用 Pro 的授权，不借用外部插件/CLI 身份。首次按钮在视野外的索引点击被工具在输入前拒绝；重新观察并滚动后仅一次真正点击检查，没有重复请求。模型详情已展开，实际截图与刷新后的无障碍文本均已查看。

## 数据与安装保护

22:40前置、22:45后置审计使用实际安装 EXE 的 Node 模式与 ASAR 中的 SQLite 模块，数据库只读、`query_only=ON`、完整性 `ok`。11张选定业务表、全部三份导演草稿、原工作区权限及26份指定原件/样本摘要一致；仅对结果表的 `last_seen_at` 观测元数据不计入业务摘要。没有读取设置值、凭据或浏览器存储。

安装仍为 `.35`，EXE / ASAR 摘要不变，原五个进程仍响应。已恢复原“Seedance20 本机验收｜陶瓷杯”导演对话及方案版本6，原三条任务的会话不一致警告仍保留。没有安装 `.36`、强退、推送或发布。

审计辅助程序首次直接调用没有生成报告；第二次捕获到失败，原因是 JSON 序列化会省略 `draftRevision: undefined`，而内存对象保留该键。只给报告做 JSON 同形规范化，随后原有全部严格比较通过、进程退出0；未删除断言或修改产品数据。最初补丁定位失败未改动文件，失败记录同样保留。这不是产品草稿丢失。

证据：

- `test-results/ai-r35-live-model-refresh-observation.json`
- `test-results/official-live-r35-refresh-before.json`
- `test-results/official-live-r35-refresh-after.json`
- `test-results/verify-official-live-r35-refresh.cjs`
- `test-results/official-live-r35-refresh-after-run2.stderr.log`
- `test-results/official-live-r35-refresh-after-run3.stdout.log`

本轮消除了“模型目录/顶层入口声明是否已变化”的未知项，但没有解决原会话权限、真实等效直连、外部 Codex 完全退出后的最终独立验收或 Mac 实机验收。完整目标仍未完成，约70%的真实验收估计不因这次检查增加。
