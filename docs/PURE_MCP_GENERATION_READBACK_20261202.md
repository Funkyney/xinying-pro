# 纯 MCP：普通素材有序回显与提交参数矛盾保护

日期：2026-12-02，版本保持 1.0.0。本阶段不重启用户体验版、不复制正式版／Codex 凭据、不重复任何真实付费任务、不推送发布。完整迁移目标尚未完成。

## 实际缺口

现有预检和不可变快照已经固定发出的素材顺序，但存在三处回执验收缺口：

1. 直接 CREATE 回执只检查任务／项目身份和部分高级选项，没有像原任务详情恢复那样比较已明确回显的同名输入字段。
2. `image_items_ordered`／`video_items_ordered` 原来只在包含已授权资产时检查，普通素材的明确换序、删项或替换编号可能被忽略。
3. 先遇到一个必需字段缺失便返回 `missing`，可能掩盖另一字段／槽位的明确矛盾，随后被误当作“只是等待补齐回显”。

这是从当前源码和定向回归确认的验收缺口，不是宣称某条已生成用户任务发生了官方换序。未用猜测的字段修复官方请求。

## 修正边界

- CREATE 与原号详情恢复共用同名输入比较：仅比较实际发出且官方明确返回的字段，保留数组位置、长度和原始类型；服务端附加展示元数据不影响匹配。输入中的明确项目字段也核对原目标。
- 普通图片／视频与已授权资产统一核对已经实际观察过的有序回显路径；不把字符串素材号当数字、不把另一资产当原素材。
- 未提供普通素材回显不能伪造为已回显，也不因此否认有效任务号；原不可变上传／请求映射仍保留。已授权资产的强制回显要求不放宽。
- 缺失不是矛盾：先收集相关证据，任何明确矛盾优先，不能被另一个缺失字段掩盖。不新增音频字段别名或推断不属于本模式的首帧映射。
- 矛盾时先保存原任务号，再持久记录 `receiptRejected`；不标记已验收、不重投、不操作网页、不继续后续批次，SQLite 重开后仍不允许用后来的响应抹掉矛盾。

## 验证

- 新增 48 项回显定向用例；第一轮红基线为 6 通过／42 失败，报告 `test-results/pure-mcp-generation-readback-before.json`。原空数组参数行被 Vitest 展开为未传参，随后修正为对象行，最终实际覆盖空数组；不把该首轮参数行当作有效数组基线。
- 相关八文件 **412 项通过**，报告 `test-results/pure-mcp-generation-readback-integration-final.json`。首轮相关集成保留 1 个错误分类差异：通用矛盾检查抢先返回 unknown；已调整生产判断顺序，保留既有专用选项错误分类，未放松断言。
- 四个实际 service／worker／SQLite 场景：提示词、比例、普通双图顺序、缺少审核字段且图顺序矛盾；每项只发出一个合成 CREATE，保留原编号，停止第二条，重开后零网络、零上传／重提、零网页恢复。
- 类型检查、完整构建通过（原有 Vite chunk 提示保留）。
- 全量 **6,328 通过、0 失败、7 原有跳过**（328 文件，6,335 项，176.29 秒），报告 `test-results/pure-mcp-generation-readback-full.json`；句柄 97132 已结束 exit 0，随后才开始本地打包的原生重建，没有与回归重叠。本地包结果以本阶段后续记录为准。

## 既有真实回执兼容性

`scripts/verify-pure-mcp-generation-readback-evidence.mjs` 对四条已保存真实回执进行离线重放：国内自动审核 2253120、海外自动审核／MOV 2253280、样片 2256175、智能均衡未确认任务 2256651。当前编译的生产解析器接受原回执与普通图片顺序；受控副本中的编号和提示词矛盾被拒绝，原证据不变。

报告：`test-results/pure-mcp-generation-readback-evidence-1796211283577.json`。它不是新 OAuth、原生 GUI、真实上传或付费生成验收。没有扩大联网／均衡等映射；2256651 的智能均衡仍未证实，未重投。

## 本阶段本地目录包

目录：`test-results/pure-mcp-preview-20261202-generation-readback/win-unpacked/心影Pro MCP 体验版.exe`，版本 **1.0.0**。打包句柄 84004 已结束 exit 0；未安装、未启动到用户 profile、未切换运行中的体验版。

- EXE SHA-256：`7a28319fdf81a1454ea0c3e7a788337368f40b8626475099ad82808cb324c3ff`。
- ASAR SHA-256：`9916687c7e5900f2303f62ddf8ad4f02c0af87e47c8d24f1296e10d2bc59c14e`。
- `pure-mcp-package-audit.json` 核对当前 486 个编译文件和 3 个随包 Skill 逐字节一致；worker 浏览器调用 0，独立 appId／profile、禁用更新和外部 Codex 配置写入保持。
- `test-results/pure-mcp-preview-startup.json` 的指纹绑定本包。实际生产 main、真实 renderer／preload／IPC／SQLite、包内 CLI／MCP、双启动、正常原生退出及手动／导演批次持久恢复通过。使用临时 AppData bootstrap，不代表未经包装的用户双击、用户 OAuth 或真实生成验收。
- 包内媒体 8.1.3、Python 3.14.10 和真实私有引擎探针通过，全部子进程 exit 0。引擎 attempt `e90b5c77-cc13-41db-9ef7-c216aa9a3c5d`，报告 `test-results/ai-packaged-conversation-e90b5c77-cc13-41db-9ef7-c216aa9a3c5d/report.json`；模型提供方、Skill、平台及确认界面均为测试替身，`liveApiVerified:false`、`liveGenerationVerified:false`。不能据此宣称完整 Seedance20 创作质量或实际 API 已验收。

## 当前运行边界（未切包）

只读公开 IPC 确认原 `preparation-concurrency` 体验版仍连接原项目／会话、Runtime 可用且空闲；AI API 未配置、完整 Seedance20 未导入（技能数 0）。报告 `test-results/pure-mcp-preview-20261202-preparation-concurrency/pure-mcp-live-readiness-1796210774707.json`。未读密钥、未启动登录、未导入全局 Skill、未切换／重启该实例。

真实 AI／完整 Skill 到正式回执、全入口故障恢复和 macOS 实机等仍需完成；不能以本阶段回归或本地包代替。
