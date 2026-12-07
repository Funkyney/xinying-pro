# 官方嵌套声明与工具列表：源码检查能力，不是直连验收

03:03 后续：[`.43` 已实际打包安装并沿原授权只读检查](AI_CLIENT_LOCAL_PREVIEW_R43.md)。真实调查 inspected，七个固定名称中仅 `is_draft: root`；未观察到 `tools` 或其余同名嵌套／条件声明。模型支持与请求入口仍需分别对待，别名／其他 API 尚未核对。以下“尚未打包或安装”保留为 02:46 源码阶段记录。

2026-12-01，北京时间。当前实际安装仍为 `0.5.0-local.ai-client.42`；本文源码增量尚未打包或安装。没有新增模型调用、Runtime lease、素材上传或付费生成，没有更换授权、项目或会话，没有提交、推送或发布。

## 具体问题与依据

`.42` 的真实只读检查已能安全投影官方请求声明，但六项字面顶层／无条件入口仅观察到 `is_draft`。这个结果不能证明嵌套对象、条件分支或其他表达中没有这些功能。

本轮仅读取公开网页静态 JavaScript，省略凭据、不使用浏览器 profile、不执行下载源码。已观察到前端 `tools:[]`、对 `web_search` 工具类型的识别，以及 `tools:H?a.tools:[]` 状态归一化。来源：

- `https://blueaivideo.com/20261127104828/assets/js/5477-cd303c29.js`
- SHA-256：`447bc65c42b5c41c2725e6aca2c095c57d4dc1346ccfe74527879f83b3e7bbe1`
- 固定观察：`test-results/official-public-tools-state-20261201.json`。

**这是网页状态代码，不是 MCP 请求契约、正式提交包或后端行为证明。** 不能直接把网页 `tools` 表达写入 MCP，也不能据此断言已经定位全部性能原因。

## 已实现

复用 `officialMcp.test()` 当前取得的同一份创建文档，增加有限 `declarationSurvey`，不新增远端调用或另一套登录入口：

- 只报告自动图片审核、联网、格式、优化、均衡、样片六个固定字段名，另加固定的 `tools` 字段。
- 将引用可达的出现位置区分为顶层、嵌套对象／数组项、条件／备选分支、否定约束。分类不是数据路径或可用性结论。
- 遍历已验证的本地引用和 schema 位置；不从未使用定义、示例、默认值、枚举对象、注释或属性名约束中推断入口。
- 沿用完整契约的大小、深度、节点、引用、关键字和方言边界；不抓取远端引用。失败不返回部分“已确认”字段。
- 跨界面只返回固定字段名和有限类别，不返回任意容器名、路径、schema 正文、默认值、context_ref 或凭据；共享引用按位置状态去重。
- 设置页折叠展示这份只读观察，明确不代表可用路径，不会据此改写请求。状态深复制、原目标和十分钟有效期继续由原服务管理。

正式规划 `officialRequestProperties`、模型匹配、审核、联网、素材上传前预检、上传后完整验证、付费意图／回执和项目会话门禁均未放宽。嵌套同名字段没有被提升为根字段，也没有自动选择条件分支、应用默认值、关闭开关或添加猜测参数。

IdeasWork Capability 及本次 NPM 绑定用于核对入口和身份边界；未使用当前外部 Codex 的 IdeasWork Context 或 CLI OAuth。Windows Computer Use 指引已阅读，本轮未对任何生产窗口发送输入。

## 验证与局限

- 修改前新增 27 项反例实际全部失败，报告保留；实现后定向 4 文件／196 项通过。
- 三项类型检查和完整编译通过；renderer 既有大包体积警告保留，没有调整阈值。
- 实际编译 renderer → sandbox preload → 可信 IPC → 官方服务／worker／SQLite 隔离 UI 通过，宿主实际退出 0；每次新增检查仍恰好四次合成只读调用，没有上传、生成或草稿变化。原批次、审核回退、未知回执防重及 SQLite 关闭重开检查继续通过。
- 不可变 UI 报告：`test-results/official-mcp-ui-ebc9cffa-fa5c-40f6-8e4d-713a9cf47016/report.json`。19 张截图仅查看新增 `official-contract-declaration-survey.png` 一张，内容与有限分类和限制提示一致；不是全界面视觉验收。
- UI 及原有合成提交使用替身 OAuth、MCP 和 Runtime，不是原账号、真实审核、上传或官方直连验收。
- 全量回归实际退出 0：261 文件／4,847 项，0 失败／待执行／todo。结束后独立核对 49 项界面输入及 19 张截图摘要不变；对照 `.42` 门禁核对六个正式规划／执行源文件未变。独立复核实际退出 0，不把定向／隔离结果说成官网已适配。
- 实际安装 EXE／ASAR 只读摘要仍与 `.42` 一致：`0dea955971ed1c9d49fa4bf18a65bfea7a5843050853a7dde934e427d278ccde`／`83da06896f32eb0d085f528d2b40802cf6f7ec6f6fef7465da68be54b6dd3614`。

下一步应在本地交付验证通过后，沿 Pro 原授权、原项目和原会话运行新增只读检查；先证实真实 schema 是否声明 `tools` 或嵌套同名字段，再核对其实际语义和映射。没有证据时不为了直连而猜测或改变原设置。原会话归属、完整直连、独立最终流程及 Mac 等完整目标缺口仍在，约 70% 真实验收估计不变。

## 固定证据

| 记录 | SHA-256 |
| --- | --- |
| `test-results/official-declaration-survey-red-20261201.json` | `6cd8beaf28c63b3a96d2298b45a874e04f859b39243e798190f21484f37fb340` |
| `test-results/official-declaration-survey-targeted-20261201.json` | `35d359ea14a6d5b002173c46a7c807b4426976ab74c01dda0983e2902a80b913` |
| `test-results/official-declaration-survey-full-20261201.json` | `1e5dd45924b51349bcb3b520589279ac02ecbf7c376cd441b06c84ffaf8bfd38` |
| 唯一 UI `official-mcp-ui-ebc9cffa-fa5c-40f6-8e4d-713a9cf47016/report.json` | `4ef464298abc21762ecf74fb96ecebd5a664b690dd1855c9b96525253d1ecc22` |
| `test-results/official-public-tools-state-20261201.json` | `ac9afc07b565729629ba268652f478a107924ff3269dabe86163a91b3848fc5c` |
| `test-results/official-declaration-survey-final-20261201.json` | `ab382b5122d134ddd36c476dd1a7159bb8887662b7ae448c02fa10eb36204b5a` |
