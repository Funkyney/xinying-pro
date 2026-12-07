# 国内版 Seedance 2.5 历史复用 MOV 修复

## 根因

本机任务 `6bd48599-356b-4670-bafc-bd9ec2a99254` 复用国内版 Seedance 2.5，选择 4K/MOV，声音、联网、图片审核开启，样片、提示词优化与均衡关闭。任务在本地预检停止，未上传或 CREATE，没有正式任务号。

官方模型目录声明 MP4/MOV 均可用，但 CREATE 的开放 agent schema 没列 `output_format`。Pro 只对已经实测的海外版补充过格式映射，国内版遗漏，因此默认 MP4 可通过，而 MOV 被本地拦截。不是旧素材授权失败、联网失败或官网明确拒绝 MOV。

## 修复与证据

- 国内版精确标识 `doubao-seedance-2-5-260628:reference2video` 加入 `output_format` 映射；继续要求当前目录 `supported:true` 和当前枚举，不扩展到 Flash、2.0 或其他模式。
- 保留完整原始 JSON Schema 校验，显式禁止或封闭 schema 不绕过。
- 非默认格式显式传 `output_format:"mov"`，并要求本次正式回执/任务详情精确回显；缺失或矛盾保留付费任务号，不再次 CREATE，不改成 MP4，不回退网页。
- 通过 IdeasWork Capability，在插件原有“多机位test”工作区和会话独立测试一次 4 秒 4K/MOV。无人物、无素材上传，不重提用户任务，不改变运行 Pro 的项目/会话。
- 正式任务 **2274931**：CREATE 回执与任务详情均回显 `resolution:"4k"`、`output_format:"mov"`、`generate_audio:true`、`tools:[{type:"web_search"}]`。均衡关闭的完整归一化输入无 HD 标记。首次详情检查为 PROCESSING；此证据证明提交和格式传递，不冒充成片已完成。
- 证据位于 `test-results/mcp-domestic-mov-20261203/`。不保存凭据或 Runtime lease。

## 回归范围

新增国内/海外两版 × 4 种分辨率 × MP4/MOV 的本地规划/回显组合，格式撤回、封闭 schema、冲突/缺失回显、保留原付费 ID 与禁止重提的服务测试。以上是确定性测试，不是全部组合都扣费实测。

本轮不推送发布，不更改正式安装版。运行体验版是否切换，以最终交付和 guarded switch 证据为准。

## 本地交付状态

- TypeScript 类型检查、生产构建通过（仅既有 chunk 体积提示）。相关 11 个测试文件共 577 项通过。
- 编译后生产规划器对真实 4K/MOV 意图和任务详情离线重放通过，原始 schema 和输出格式回显检查通过。
- 独立包的静态审计、包内 renderer/preload/IPC/service/SQLite 隔离验证通过；隔离验证不等于用户真实 OAuth 测试。
- 包路径：`test-results/pure-mcp-preview-20261203-domestic-mov/win-unpacked`。ASAR SHA-256：`04bf89758d9bd5edf3ea7f36a7ac1a0a52729be27eb63327c821527e008cfef6`。
- 本轮未退出或替换用户正在运行的 toggle-matrix 体验版，未重新提交用户失败任务。需要切换新包后修复才会在运行版生效。
