# 私有 AI 引擎历史备份与受门禁迁移

仅在后续开发源码中，历史 `.3` 体验安装器不包含。**不是完整 App 恢复、一键恢复、跨设备续接或用户可用的恢复激活入口。**

## 已复现的缺口

随包 Codex App Server 0.172.0 的新对话使用分页历史：

- `state_5.sqlite` 的 `threads.rollout_path` 指向原目录中的 JSONL。
- `thread_history_1.sqlite` 另存 turn/item 投影及历史位置；只有 state 和 JSONL 并不足够。
- 两个 SQLite 都可能有已提交内容仍在 `-wal`。

原备份漏掉 `thread_history_<数字>.sqlite`／WAL。补齐文件后，新位置的 state 仍指向旧目录；把测试旧目录改名保留、使原位置不可用后，实际引擎报 `missing source rollout`／`no rollout found`。这些是隔离合成资料的真实随包引擎结果，不是用户安装资料或真实模型故障诊断。

## 实现

托管备份的显式私有引擎文件范围现在包含 `state_<数字>.sqlite`、`thread_history_<数字>.sqlite` 及各自 WAL；不收集 SHM、writer locks、queue、日志、认证或外部 Codex。仍要求宿主实际停止并排空引擎、持有空闲租约，不把多个正在写入的数据库逐文件复制叫作一致快照。清单 v1/v2 保持兼容；旧快照缺失历史时不猜测重建。

新增内部 `stageManagedDataRecoveryWithReboundEngine`：完整复验选定归档，在全新目录先建立持久恢复门禁、复制核对资料，再写独立迁移意图。只在该新副本中：

1. 支持当前已核对的 `state_5.sqlite`／`thread_history_1.sqlite`。未知版本、缺失分页历史、错误模型／provider、外部 rollout、缺失原件或线程身份不符均失败，副本继续受门禁。
2. 根据清单精确定位 `sessions`／`archived_sessions` 原件，只词法解析旧目录，不打开旧路径。核对 JSONL 首行 `session_meta` 的线程和 provider 身份。
3. 仅替换 `threads.rollout_path`。不替换历史文字、附件路径、cwd、模型、provider、权限、应用数据库或付费回执。
4. 对每个引擎数据库核对完整普通表结构和逐值摘要，包括未知普通表、BLOB 与 bigint。只允许当前随包版本精确匹配、不会被 rollout_path 更新触发的已知 trigger SQL；仅名字相同不够。其他 trigger、view、virtual/generated/不支持表结构一律拒绝。
5. 在新副本中将已提交 WAL 合并为独立 DELETE 模式数据库，核对完整性及其他值未改变。归档和原件不做 checkpoint、不改写。
6. 重新核对整个副本，记录意图、更新后数据库摘要、清单条目摘要和完成证据。失败／取消不清理现场，不解锁，不启动引擎。

SQL核对每个数据库最多100,000行、单行4MiB、累计64MiB；首行元数据最多1MiB。超限失败不截断。边界不是操作系统级文件锁，不能承诺抵抗同用户恶意进程的所有竞争。

本机原语的结果固定 `permitsActivation:false`。`AiRuntime.launch` 也会在创建目录、启动子进程前检查资料根的恢复门禁，不能绕过应用 SQLite 门禁直接启动候选。

## 实际隔离验证

执行 `npm run verify:ai-engine-recovery`。验证器只运行编译模块、原生 SQLite、随包引擎和模拟 provider，不加载生产 main、不读取安装资料、不进行真实 API／平台调用。

它先在私有目录完成一轮模拟对话，停止并等待引擎真正 close，然后备份和暂存；验证应用数据库与引擎都拒绝直接打开受门禁候选。随后只将新建测试资料的旧 engine 改名保留，让原路径不可用。

在**另一个无应用数据库、无文件授权的独立一次性副本**中应用同一生产转换函数，实际启动随包引擎，读取原历史、resume原线程、再开始一轮模拟请求。检查第二轮实际模型输入包含前一轮用户／助手内容且线程编号不变，未发送草稿。两个原生引擎均等待close，报告实际退出码／信号，SIGTERM不记成自然exit0。

整段原生验证前后核对受门禁候选、归档、改名保留原件的全部文件摘要；应用SQLite和未知付费回执逐字不变，jobs为0。每次尝试及失败诊断、独立报告和新建资料均保留，不递归清理。

## 仍未证明

- 这不是用户可点击启用的恢复流程；仍须人工回执、账号和权限核对及正式激活设计。
- 只转换引擎 rollout 索引，不迁移历史附件、Skill脚本、工作区、其他工具或文件内嵌路径；历史cwd保留，实际resume显式传入当前私有工作目录。
- 一条合成对话的真实引擎续接，不等于所有历史结构、完整Seedance20创作、真实API或文件工具在迁移后已验收。
- 没有Mac实机、跨设备凭据、安装升级、完整回退或真实生成证明。

相关：[托管备份范围](MANAGED_DATA_BACKUP.md)、[开发验收账本](ai-client-roadmap.md)。
