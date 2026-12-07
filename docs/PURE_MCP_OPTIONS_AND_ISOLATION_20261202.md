# 纯 MCP：能力查询、随包技能与隔离体验包阶段记录

后续已有 [Runtime 确认／退出阶段](PURE_MCP_RUNTIME_CONFIRMATION_20261202.md) 的新源码、新包及全量回归。以下指纹、测试数和“Runtime 未安装”边界仅对应本历史阶段，不代表后续当前状态。

本阶段仍是本地开发／验收，不是发布或完整交付。版本保持 **1.0.0**；没有安装、结束、重启或覆盖正式版，没有修改全局 Codex 配置或用户已安装技能。

## 能力和实际传递分开显示

`generationCapabilities` 使用当前官方连接，读取所选模式的模型目录及缓存的 CREATE 契约。不会初始化或切换另一身份、项目或会话，也不调用网页。

联网与智能均衡分别标注当前布尔值的传递依据：

- `request-field`：官方声明了对应请求字段，且字段 schema 接受此值。
- `declared-default`：此值与官方声明默认值一致；没有发送独立开关，不表示已由任务回显证明。
- `fixed-off`：声明不支持的功能保持关闭。
- `unconfirmed`：无法核实该值的有效传递，不能为提交成功改变用户设置或猜测 `tools[]`。

这些仅是字段级依据，不是整份方案的提交许可。正式提交仍校验精确模型、模式、身份、目标、审核、素材映射和所有参数。

当前官方目录仍列出 `web_search` 和 `enhance_video_hd`；当前精简 CREATE 契约没有对应字段。Seedance 2.5 全能参考的联网开启／智能均衡关闭仍未确认有效请求映射，不能称为官方不支持，也不能称为 Pro 已支持。先前任务 `2256651` 没有两处明确字段回显，未重投。

本阶段远端只读证据：`test-results/pure-mcp-advanced-current-catalog-20261202.json`。没有新增上传、付费生成、Runtime lease 或真实会话。

## 各入口一致性

- 工作台显示当前选项的 MCP 传递依据；查询不更改提示词、开关或素材。
- 对外 MCP：`generation_options({mode})`，mode 可省略。
- CLI：`generation-options --mode <mode>`；非法模式在连接前拒绝。
- 内置 AI：`get_generation_options({mode?})`，默认使用已存方案／工作台模式，复用同一个官方服务和缓存。只在正式服务接线时提供；不会取代 `get_generation_context` 的版本读取或生成批准。活动轮次、取消、回复重试、方案版本和工作台变化均有守卫。
- 随包 `xinying-pro-generate` 技能改用官方 MCP＋Runtime，不再教网页表单修复；不再固定假设联网开启或均衡关闭能够传递。新方案只对未指定且无已有值的选项明确采用已核实值，不覆盖用户设置。未知回执继续保留，稳定 requestId 不变，不重复扣费。

只更新仓库随包技能，未覆盖当前用户安装的技能。Skill Creator 的 `quick_validate.py` 已通过；PyYAML 安装在本次独立临时目录，不改全局 Python。

## 测试证据的范围

`test-results/pure-mcp-options-ui.json` 使用真实 renderer／preload／IPC／官方服务／SQLite，并运行外部 MCP stdio 和 CLI 进程；官方 OAuth、模型目录和 MCP 传输为隔离合成数据。确认模式分类、缓存复用、查询后提示词／开关不变、SQLite 重开不变；真实网络、Runtime／模型子进程、上传、付费创建和网页调用计数均为零。

内置 AI 的实际 MCP 协议及服务接线由 `tests/ai-official-generation-options.test.ts` 和 `tests/ai-director-lifecycle.test.ts` 覆盖；不是实际云端模型创作或 App 自身 OAuth 验收。

本阶段完整构建、类型检查与 Skill 元数据验证均通过。最新全量回归：**6,042 通过、7 跳过、0 失败，共 6,049 项，316 个测试文件**。命令为 `npx vitest run --maxWorkers=2 --reporter=default --reporter=json --outputFile.json=test-results/pure-mcp-options-final-regression-serial2.json`；未改断言、未增加超时或跳过项。

首次默认并行全量报告 `test-results/pure-mcp-options-final-regression.json` 保留了一项 5 秒超时失败：`ai-file-search` 的 511 个同级目录遍历。其后单独运行该组 26 项通过，降低并发后的全量中该用例约 2.07 秒通过。不能把首次报告说成通过，也不能把此现象当作已证明不存在性能风险。

## 隔离启动证据和限制

本阶段最新目录包为 `test-results/pure-mcp-preview-20261202-options-final/win-unpacked`，EXE 为 `心影Pro MCP 体验版.exe`，不是 NSIS 安装器：

- EXE SHA-256：`805a4148301ab8abe953f49877effe31d049ca2039ea94cd3445653457e6cfc4`
- ASAR SHA-256：`3e1be17251878b53b08ca2df3afde56a75993679e8a3873c74b63283e349237a`
- 静态审计逐字节核对 **470 个编译文件和 3 个随包技能文件**，报告在该目录上一级的 `pure-mcp-package-audit.json`。
- `test-results/pure-mcp-preview-startup.json` 现在对应此指纹：复制真实 EXE，通过独立 bootstrap 重定向到临时 appData 后加载包内生产 main、renderer、preload、IPC 和 SQLite；实际 CLI／MCP、mode schema、未授权能力查询拦截、原生退出、二次启动草稿持久化和新 browser UUID 均通过。两个生命周期的网络、子进程、外部浏览器和禁止 profile 访问计数均为零。它不是此新包的未包装双击验收，也不是 App 自身 OAuth 或生成测试。
- 媒体和 Python 包内探针均通过，分别使用真实包内工具 8.1.3／Python 3.14.10；只运行本地合成素材／脚本，没有声称运行完整 Seedance20 技能。
- 实际包内私有 Codex 引擎／合成模型与平台对话探针通过，attempt 为 `a2793dd6-c6b9-4a00-9549-0fce1d7e1f68`，详见 `test-results/ai-packaged-conversation.json` 及对应 attempt 目录。覆盖合成技能、资料／图片分析、三条方案和回执防重。API、平台、窗口／费用确认均有合成边界，不是实际模型创作或付费生成。

前一阶段包 `test-results/pure-mcp-preview-20261202-isolated/win-unpacked` 已进行未经包装、未注入 bootstrap 的真实 EXE 首次启动，见 `test-results/pure-mcp-native-startup.json`。它确认独立 profile／SQLite／动态调试端口、无官网页面依赖、实际包内 CLI、正常原生退出；没有执行 OAuth、Runtime 安装或生成，也没有从进程开始记录网络。

该首次启动创建的 `C:\Users\liam\AppData\Roaming\xinying-pro-pure-mcp-local-preview` 保留，不删除重做首次启动。不能把旧包首次启动结果视作新包已完成同样验收。

隔离策略由包内 `xinyingLocalPreview: pure-mcp-local-v1` 激活，不依赖 EXE 名字或环境变量；appId 为 `com.liambao.xinyingdirector.puremcp.localpreview`，禁止更新器和外部 Codex 配置写入，官网 WebView 仅在用户选择时创建。静态指纹核对、bootstrap 加载生产 main 和未包装原生启动是三种不同证据。

## 仍需完成

- 最新隔离包已完成构建、逐文件／随包技能核对与生产 main 重启探针；仍需新包未经包装的授权后端到端使用验收。
- App 自身 OAuth＋Runtime 实连；不能复制正式版凭据或拿 Codex 宿主授权替代。
- 全入口真实上传、审核、正式回执，以及断网／重启／授权失效恢复和分段耗时对比。
- 联网、智能均衡的有效请求映射；完整官网会话索引、远端收藏写入等未核实边界。
- macOS 本地构建及实机验证，不能用 Windows 或合成测试代替。

尚未达到完整目标，保持 active；本阶段不推送、不发布。
