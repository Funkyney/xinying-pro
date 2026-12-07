# 网页未知回执恢复：仍需修复的真实代码分支

2026-11-30 16:36（北京时间）。本项为源码审查及隔离调用的反例，不是已实现修复，也不证明真实重复扣费发生过。

后续已实现[统一只读恢复源码](WEB_SUBMISSION_RECOVERY_20261130.md)，原反例与下文要求保留为历史证据；新源码尚未安装，不能将其当作已安装 .31 的行为或真实官网验收通过。

## 当前证据

编译后的 `PlaywrightXinyingAdapter.submitGeneration` 在存在 `pending-chat:fixture-project:approved-session:0`、未使用图片自动审核分支、原目标仍精确匹配时：

1. 调用 `userForTask` 查询，返回没有匹配记录。
2. 没有因此保持未知状态，而是继续进入 `withSelectedConversationComposer`。
3. 调用了 `submitGenerationInSelectedComposer`，即正常填写/上传/提交入口。

16:36 的隔离 Node 调用仅替换网页对象、历史返回及表单入口；主 `submitGeneration` 是实际编译代码。观察为 `historyReads:1, composerEntries:1`。表单入口被替换为合成返回，所以真实网络、网页修改和生成均为 0。编译 adapter SHA-256 为 `6820d080d958c70a77e6bf8bdb0953b506a7987ee0e94dbe3bbcfbbe94f3169f`。

这证明“没有查到记录”仍能重入正常生成流程；不能证明平台确实接受过前次请求，更不能由此断言实际发生重复收费。`userForTask` 本身还允许向前搜索相同提示词，不能作为本批任务身份的充分证明。

## 下一项修复要求

- 统一所有网页待确认回执的只读恢复，而不仅仅保护自动图片审核路径。
- 不把找不到、未加载或文字相同当作“未提交”或正式任务身份证明。
- 有明确正式执行编号时按项目/会话/执行编号核对，不因提示词相同认领旧任务。
- 没有足够证据时保留原 pending 回执与任务意图，停止，不能再进入表单、上传或扣费点击。
- 保留已有真正可验证的查询恢复，不以“全部永久停止”代替恢复设计。
- 新增编译 adapter 反例及 worker/SQLite 回归；已有 worker EOF 测试用的是替身 adapter，不能用它宣称真实网页路径已防重。

此缺口与 `GENERATION_SESSION_ACCESS_DENIED` 的立即停止是两件事。后者的回归通过不代表本项已完成。完整七阶段目标继续保持未完成；没有追加付费测试或修改原任务。
