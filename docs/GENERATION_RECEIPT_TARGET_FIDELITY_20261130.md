# 回执目标一致性与历史状态纠正

2026-11-30。本记录最初是安装 .32 后的源码增量，后续已打入 .33 并完成同包隔离验证，见文末及 [本地 .33 交付记录](AI_CLIENT_LOCAL_PREVIEW_R33.md)。没有追加真实模型/平台请求、上传、付费生成或生产数据手工改写。

## 问题和边界

实际历史显示3/3成功，但原批准会话与正式回执会话不同。两项最初回归明确失败：网页 `chat:` 回执未核对目的会话；官方结构化回执不匹配后仍落入通用 running 成功判断。初始报告 `test-results/receipt-target-red-20261130.json` 为1通过/2失败，保留不覆盖。

另一个真实代码缺口：打开已经终结的历史对话只读旧提交快照，不重算当前本地 Jobs，终结状态又不轮询，导致错误成功长期保留。编译界面探针首次因此失败；修复后打开最新页先本地核对，再返回快照及事件watermark。此过程可能保存本地提交状态，但不请求模型/官网，也不重放任务。

## 新行为

- 共用身份核验仅比较显式正式回执与不可变批准目标；严格区分 `matched`、`mismatched`、`unverified`。未知/旧式编号不证明目标保真，不从嵌套输入猜测官方回执。
- 已知不一致不能被通用 running/completed 判断称为批准方案成功；官方正式声明不合法也不能回落为成功。
- 公共导演等待遇到不一致立即停止。通用worker原有上一条回执保护配合共用确认函数停止后续条目；AI批次额外按原批准快照核对所有兄弟条目。
- 历史批次状态纠正为 failed、清除 successBoundary、continuationCount为0。这表示**批准目标保真失败**，不表示未扣费、没生成或允许重提。
- 原 Job 状态、付费回执、方案、工作台和绑定均保留。不自动换会话、取消已发任务或生成替代任务。
- UI分别显示批准目标与实际目标，禁止继续原错误批次；混有未知目标时，不把未知回执计为“目标一致”。

## 编译界面验证

最终原始报告：`test-results/generation-receipt-target-dfbdccb3-92ea-4ea0-a668-8564f2b68b16/report.json`，SHA-256 `ead7723ed6db245403ff2360cfac067f7682dfdf24fde4c13661359af3f6cc7d`。

实际编译 renderer → sandbox preload → 可信 IPC → AiDirectorService → 提交执行器 → SQLite关闭重开，两类合成历史分别含一条错误目标、一条正确目标。两者都从历史成功纠正为目标失败，显示1/2一致、批准和实际编号、无继续按钮；原Job/方案/项目摘要不变。浅/深色1440×1000及1120×760共4截图，无横向溢出；已经查看代表截图。宿主退出0，SQLite重新打开确认持久化。

network、subprocesses、mutations计数均0；其中mutations只计对话框/worker副作用，**不表示测试没有创建合成SQLite行**。隔离profile仅构造合成历史，不访问生产profile；真实模型/平台请求0。21份输入/编译文件摘要前后不变。

失败尝试均保留：首次生产历史读取未重算；下一次第二案例在小尺寸中历史侧栏被隐藏，属探针选择问题，恢复宽尺寸后再点历史，不放宽产品断言。另有初始85通过/3失败及全量4,345通过/4失败，源于旧测试把p/s回执用于不同批准目标；修正这些合成编号，不删断言。

定向5文件/140项通过：`test-results/receipt-target-targeted-final-20261130.json`，SHA-256 `03b10ee29f1c96a631a8a96322061b3eb781f1c09bf70f192de129cd036871cd`。后续混合未知目标计数保护再补一项测试。类型检查及完整构建通过；renderer约679kB的既有体积警告未掩盖。

最终稳定输入全量 **250文件/4,350项通过，0失败/待执行**：`test-results/receipt-target-stable-full-20261130-1737.json`，SHA-256 `4a63c6c4e874e1e1c58e59ccfae0bbb634eb952953f3a0e3d4766e0cb2064e8c`。结束后再次核对原生探针的21份输入摘要，全部相同。上一份中间全量同为4,350通过，但期间有计数断言调整，故保留 `receipt-target-full-final-20261130-1736.json`，不把它当稳定输入门禁。

后续仅扩展同一验证脚本的显式包内模式（不改生产源码/测试），使用字节相同的临时EXE/runtime副本和原包ASAR，临时入口不含生产main；源码模式再次通过：`test-results/generation-receipt-target-a4785dba-0810-4a21-9e71-eb49a6f7e8ea/report.json`，SHA-256 `29ef962a70806e8df82e2f397d863b7db77abc615afba94543430e14c5ec3302`。扩展中的首次源码验证因fixture按创建时间倒序赋回执、与实际takeNumber顺序不同而失败；只读检查其合成SQLite已确认第1条反而取得正确回执、第2条错误。fixture改按takeNumber构造，不放宽一致性断言；失败现场 `generation-receipt-target-f3680a2a-a800-4a82-9591-18d57b1cab1a/attempt.json` 保留。不能把这种fixture顺序修正当成产品素材排序修复。

## .33 同包隔离验证

报告：`test-results/generation-receipt-target-16af55a6-4b21-454d-983e-42d9f471a899/report.json`，SHA-256 `0297ea4412bab9f33ad2f4b795c6dad98d7225a7e70f4b6464a2b29709b272eb`。

使用与交付包逐字节相同的临时 EXE/runtime 副本和原 ASAR 内 renderer/preload/service；临时合成 main 不包含生产 main，不访问生产 profile，网络/子进程入口被阻断。网页和官方两类历史都从旧成功纠正为 failed、successBoundary 为 null、continuationCount 为0；原 Jobs/方案/项目摘要不变，SQLite关闭重开确认持久化。宿主正常退出0，真实模型/平台调用0。四张截图覆盖两主题和两尺寸，已实际查看 `web-light-1440.png` 与 `official-mcp-dark-1120.png`；后者明确显示批准与实际目标及不重复提交警告。浅色宽屏首屏仍位于方案上方，不能冒充该截图同时显示了警告。

首次包内验证在 ASAR 提取阶段因 Windows 路径分隔符失败，未启动原生宿主。验证器对提取键使用 `path.normalize` 后通过；只改验证器，没有修改包内生产文件。保留打包 gate 对原输入的摘要，不将此验证器修正倒填为打包前输入。

完成后将本次探针自行创建的公开 runtime 副本从 C 盘临时 host 归档到 `D:\XinyingPro-LocalBuilds\ai-client-preview-20261130-r33\archived-receipt-fixture-host`，75文件/374,177,011字节，逐文件摘要核对后移动；合成 profile/SQLite 保留原处，没有移动个人素材、凭据或安装包。映射记录 `receipt-fixture-runtime-archive.json` 与包同目录。此操作不算产品备份或跨盘私有数据恢复验收。

同包验证仍不证明官网原会话权限已恢复、官方缺失参数已开放、真实付费任务保真已通过或完整目标已完成。

## 尚未解决

这是错误目标识别、防重复及历史状态修复，**不是官网原会话权限修复或真实目标一致性验收**。仍需合法可用会话和明确测试范围的真实闭环；不能为了通过而静默把46…改成116…或新会话。官方等效参数、独立运行和Mac等七阶段缺口保留。
