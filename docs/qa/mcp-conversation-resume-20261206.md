# 既有 MCP 会话切换：实现尝试与真实阻塞

日期：2026-12-06（Asia/Shanghai）。用户要求真正切换既有 MCP 会话；本报告不把反馈文案、新建会话或复制历史称为完成。

## 结论

**真实验收未通过。** 已增加使用服务器原样签发引用的显式续接路径，但 Pro 自身 OAuth 下第一条真实旧会话续接被官方拒绝。拒绝原因仍为安全投影中的 unknown，不能断言过期、归档、权限不足或协议永久不支持。

## 实现与客户端保护

- `service.ts` 的 `verifySelectedConversation`：同一已保存项目中选择另一条已记住的 MCP 会话时，调用一次 `switch_context`，仅传原样 `context_ref` 和 capability 模式，不传 `new_session`。
- 切换回执必须精确匹配所选项目、会话及模式；再用返回的官方引用独立 `get_current_context` 回读。两次均匹配才原子保存绑定及草稿目标，允许服务端续签不透明引用。
- 不拼接引用、不采用默认会话、不自动重试、不用网页代交、不关闭审核。
- 后续源码保护：跨项目选择或缺少当前绑定时只允许原引用的精确只读核验，不用可能归档／新建的跨工作区 `switch_context` 探测旧会话。
- 后续源码保护：切换请求失败后，本地旧绑定不再被界面解释为远端未变化；撤下确认勾选并要求核实目标。再次点击原本地目标也须核验，不能以 no-op 消除不确定状态。

## 真实包、切换及失败证据

本轮已安全切到 `test-results/pure-mcp-preview-20261206-conversation-resume/win-unpacked`，标记 `xinyingConversationResume: exact-ref-v1`。退出前保存，离线 SQLite 备份及状态核对见该目录父级的 `authorized-switch.json`。无强退；正式安装版未替换。

- EXE SHA-256：`5e85d285f8e8442e3becf3fc1e8bbc77bf91fa9a2647afece1513734d6d36e3a`
- ASAR SHA-256：`8be87aafb6f0f7a63757c6556fd65efaa12b568ac1f84bb382ec558fa14e1952`
- 运行包包含显式同项目续接实现；上述“后续源码保护”尚未重新打包或安装，不能据此描述运行包已有这些补充。

真实验证脚本 `scripts/verify-mcp-conversation-resume-live.mjs` 使用该包公开 preload／IPC 和其自己的 OAuth。仅尝试同项目两条既有会话间切换；首步拒绝立即停止，未执行剩余切换、重试、创建或回退。

证据：`test-results/pure-mcp-preview-20261206-conversation-resume/conversation-resume-live-1796489754133.json`。

- 项目：`45a90765b57442fd95a9540b1c5e2cef`
- 原本地绑定：`9e3132b0-696b-4ab1-875b-b6417b1997cb`
- 请求续接：`2ba674e2-9892-46f7-8a13-831ef1724e40`
- 返回：`绑定官方会话失败：官方 MCP 拒绝了请求，具体原因未能安全识别；未推断登录过期、切换身份或自动重试`。
- 原本地绑定、9 个项目、15 条任务、提示词、参考素材及顺序均未变化；busy 已释放。未读取或导出授权凭据。零上传、零生成、零发布。
- 报告字段 `originalTargetRestored: true` 仅比较本地最终绑定与开始值；本次没有执行回滚请求，也不能把此字段当作独立远端回读。

后续只读能力目录／文档读取在原引用下成功。当前 Pro 身份可读到 16 项原生工具、101 项业务能力；没有找到明确声明旧会话恢复／指定目标覆盖的其他入口。

文档投影证据：`pure-mcp-live-readiness-1796489879609.json`，位于同包父目录。核对了 `t2v_session_task_create`、`t2v_session_task_query`、`project_update`、`project_tree`、`project_list`。生成声明中的项目／会话字段不是允许绕过 context 指定旧会话的证据；`project_update` 只显示项目相关字段，不可猜作会话恢复接口。

公开静态源码只读检查：入口 `/20261204174359/assets/js/index-70b7c7a8.js`，227 个公开依赖中未发现 `switch_context`、`context_ref` 或所查询的会话恢复标识；匹配 `archived` 的内容属于其他前端功能。这不是服务器能力不存在的证明，未调用网站业务接口。

## 验证与待办

- 显式续接初版：类型检查、完整构建通过；官方／项目／会话回归 82 文件、2387 项通过。运行包隔离启动验证通过，报告 `startup-verification.json`。均不是实际官方续接成功的证据。
- 后续跨项目保护与不确定状态保护：定向 2 文件、123 项通过；类型检查、完整构建通过；官方／项目／会话回归 82 文件、2390 项通过。构建保留既有 renderer 分块体积警告。
- 最新编译渲染器＋生产 preload／IPC＋合成 SQLite 的隔离反馈验证通过：`test-results/conversation-selection-feedback-e5119792-cd26-4b6c-a6e7-c16349a1b005`。覆盖明暗主题、失败状态、相同目标显式重试以及无网络／子进程／生成；这不是实际官方续接验收。
- `docs/USER_GUIDE.md` 未改，SHA-256 保持 `077de5d4ec14e7ae9944253f36106a9855a8923eef3b07bd524f5a6f414811d4`。

要解除阻塞，需要官方确认这条已签发引用为何被拒绝，并提供可恢复既有会话的契约（含是否允许归档会话、是否创建或归档其他会话及精确回读方法）。未向官方发送消息，未用其他身份或入口绕过拒绝。拿到契约后仍须在 Pro 自身授权下完成真实 A→B→A 验收，不能仅凭合成测试结项。

## 2026-12-06 02:49 本地运行版替换补记

用户明确要求“替换，我再检查下”后，已将后续源码保护打包并安全切换到 `test-results/pure-mcp-preview-20261206-conversation-safe-feedback/win-unpacked`。上文“后续源码保护尚未重新打包或安装”仅描述首次续接包，现已由本补记更新；旧会话真实续接仍未验收成功。

- 包标记：`xinyingConversationSafety: uncertain-target-v1`；版本仍为 `1.0.0` 本地独立体验版。
- 类型检查、完整构建通过；本次定向 3 文件、136 项测试通过；明暗界面合成反馈检查通过。
- 静态包核验确认 528 个当前编译文件、3 个随包 Skill 文件一致；实际 EXE／ASAR 的隔离启动、生产 preload／IPC、SQLite、CLI／MCP 检查通过。合成验证不代表官方旧会话切换成功。
- EXE SHA-256：`96f234c646b10a30e5d6614ad211a442306dee079bca28a02855f9be7249916b`。
- ASAR SHA-256：`29f1c03a6a0aa9b1eb6989eb2b2d54f7baa56412c96429b4a5f5c91cc2fe2062`。
- 使用 APP 自身保存／退出屏障正常退出旧体验版，离线备份 SQLite 后启动新包；无强退、无运行中覆盖。替换前后 OAuth 已连接状态、API 已配置状态、Seedance20（202 文件）、9 个项目 ID、15 条任务 ID 和本地绑定目标一致。
- 替换证据及备份：新包父目录的 `authorized-switch.json` 和 `saved-preview-sqlite/`。正式安装版未更改，未发送支持请求、未重试旧会话切换、未上传、未生成、未推送或发布。
