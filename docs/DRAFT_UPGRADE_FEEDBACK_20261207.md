# 样片升级反馈 · 2026-12-07

## 调整

- 结果卡片与结果详情显示原样片对应的升级任务：排队、提交、升级中、完成、失败、待登录、待确认或取消；同时升级 1080p 和 4K 时分开显示。
- 结果库页头显示当前项目的进行中升级数量。
- 点击确认返回后即时更新同一原样片的其他卡片；后续读取现有轻量任务摘要，刷新、切换页面或重启后恢复。结果库内有升级任务时每 3 秒读取本地状态，不为每张卡片单独查询官方，也不改变官方提交和后台结果同步流程。
- 只有任务记录含有效进度值才显示进度条；没有百分比就只显示状态，不模拟进度。官方 MCP 当前任务解析不额外猜测未确认字段。
- 已完成须沿用既有官方高清原文件尺寸校验；“官方接收”不等于完成。不重提升级、不上传、不更换会话、不影响原样片和工作台。

## 实现边界

轻量任务摘要只增加原任务号、目标分辨率、官方项目号的展示映射，不暴露 actor、底层 engine 或请求体，不能作为提交授权。用准确来源标识关联，不按标题、相似提示词或文件地址猜测。

## 验证入口

- `npm run typecheck`
- `npx vitest run tests/draft-upgrade-status.test.ts tests/draft-upgrade-ui.test.ts tests/draft-upgrade.test.ts tests/draft-upgrade-ipc.test.ts tests/job-presentation.test.ts tests/job-presentation-service.test.ts`
- `npm run build`
- `node scripts/verify-draft-upgrade-ui.mjs`：实际编译界面、隔离 preload/IPC/SQLite、合成官方回执；验证队列→升级中→完成、切页与重载恢复、未知进度不编造、合成存储进度展示、日夜主题与最小卡片宽度。不连接真实账号、不产生付费生成。

本地体验包继承上一版全员素材重新编辑和上传目录修复，另行授权替换，不修改正式版、不推送或发布。

## 本次完成证据

- 类型检查、编译、25 个相关测试文件共 545 项通过。
- 编译界面验收通过：`test-results/draft-upgrade-ui-1796626268415/report.json`，截图已检查日夜主题，实际外网调用 0。
- 本地包：`test-results/pure-mcp-preview-20261207-draft-upgrade-feedback/win-unpacked`。包内文件核验与独立 profile 启动、退出、重启验证通过；尚未替换用户运行版。
- ASAR SHA-256：`e0655c19533ad149aa763d8c307b721e7fa9b04d6c70d5677e342a0895d625b4`。
- EXE SHA-256：`ba85b717e0438cc27240443b3d036f1150c312a7bb4df99f4ea9328938c4d770`。
- 下一次用户明确要求替换时，先核对实际运行路径；本次开始时运行的是 `pure-mcp-preview-20261207-project-result-reedit/win-unpacked`，不可盲用旧 PID 或强退。
