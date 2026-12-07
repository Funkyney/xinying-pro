# 纯 MCP：正式回执与重启恢复的一致性

日期：2026-12-02。版本仍为 1.0.0。本阶段是本地稳定性修复，不提交 Git、不推送发布、不安装或重启用户实例，不读取其他应用的凭据，也不重投真实任务。

## 原因与修复

官方服务原先先提交 `officialReceipt`／`officialAttempt.state=accepted`，再由异步返回后的 worker 更新 `running` 和正式编号。若进程恰在两次提交之间退出，启动恢复会将这条已受理任务转成 `needs-human`。已有防重复机制不会再次 CREATE，但用户仍会看到任务卡住。

现在正式回执、accepted 检查点、running、正式任务号和执行号在同一次 SQLite 事务提交，不依赖 worker 再恢复执行才能对外确认受理。

兼容旧数据时，启动仅恢复此前已验证并完整保存的官方 accepted 检查点：

- 核对回执格式／验证来源、冻结项目和上下文、原请求摘要、已返回任务／事件编号以及原身份摘要和上下文引用的完整性。不读取凭据、不替用户更换连接。
- 只接受本任务 pending 或对应的正式编号，拒绝外来 pending、执行编号冲突、未确认／拒绝的提交、未知上传和重复归属。
- 同时修正旧版仅因 `APP_RESTART_DURING_SUBMIT` 产生的 attention 状态；其他人工节点、授权过期、失败、取消或完成不被重新解释。
- 只恢复本地 `running` 和原编号，不入队、不上传、不调用官方创建、不访问网页，不宣称成片已经完成，也不伪造一次新查询时间。
- SQL 先筛选精确的旧重启状态，避免为此加载整个历史人工任务库。重复启动不再写入恢复事件。

## 验证

- 修复前红基线：5失败／26通过（其余191项是本次名称过滤排除，不是新增跳过）；`test-results/pure-mcp-accepted-restart-before.json`。
- 六文件相关回归：382通过／0失败／0跳过；`test-results/pure-mcp-accepted-restart-targeted.json`。
- 完整回归：**6,440通过／0失败／7原有跳过**，6,447项／331文件，104.03秒；`test-results/pure-mcp-accepted-restart-full.json`，进程59469已exit0。
- 类型检查、完整构建通过，保留既有前端chunk体积提示。首次类型检查发现闭包索引的收窄问题，改用局部常量；未放宽检查。
- 使用实际官方执行服务与合成传输验证提交事务、真实SQLite重开、旧窗口恢复；故障注入确认本地状态写失败时 accepted回执一并回滚，而原返回编号仍可按精确任务详情只读找回，CREATE总数保持一次。
- 负例涵盖发送未知、缺失／冲突回执、请求变动、其他项目／上下文／任务／事件、无效身份摘要、待确认上传、重复归属、取消与其他终态。

## 新本地目录包

`test-results/pure-mcp-preview-20261202-accepted-restart-final/win-unpacked/心影Pro MCP 体验版.exe`。

- EXE SHA-256：`43f3eb8b1885e24e5948faef77ea63b4a9269da51c8452de029bdf4e7a150fff`。
- ASAR SHA-256：`a2ff5e078fde9a79cbcb42f946107418327958b8a61e40551db620b20a3a4430`。
- 490编译文件＋3随包Skill与当前产物逐字节一致。worker浏览器调用为0；隔离appId／profile、禁止自动更新和外部Codex配置写入的策略保留。
- 打包明确 `npmRebuild:false`。首次非final目录打包出现ffprobe复制EBUSY，虽然工具外层返回exit0，未将其认作通过。等测试结束后在独立final目录重打，进程28249无该错误并exit0；包内后续探针均针对final目录。
- 实际包EXE／生产main／renderer／preload／IPC／SQLite／包内CLI和MCP，在临时AppData隔离bootstrap中四次启动和正常退出通过。第三次启动由生产main恢复两条合成已受理记录；未知提交保持待核对，取消不复活，第四次启动状态及事件完全不变。
- 此探针仅在本次临时profile且原生owner已退出时播种合成记录，没有将真实任务注入用户数据，没有官方网络、外部浏览器或凭据读取。报告 `test-results/pure-mcp-preview-startup.json`，包目录保留固定副本；临时证据 `C:\Users\liam\AppData\Local\Temp\xinying-preview-startup-tTJfiZ`。
- 包内媒体8.1.3、Python3.14.10探针通过，未执行Seedance20脚本。真实私有引擎＋合成提供方／Skill／平台创作工作流通过，独占attempt `8b9b7bf9-c10b-41f7-8d88-fc803db2e11d`，不是实际AI API或创作质量验收。

## 未完成边界

这不是完整目标完成声明。本阶段没有实连制造官方断网、重启或授权过期，没有新付费生成。目录／完整官网旧会话与收藏映射、部分高级参数、实际AI＋完整Seedance20创作、全入口真实故障、Windows用户GUI和Mac实机验收仍需继续。

只读进程检查确认用户仍运行 `preparation-concurrency` 旧体验包；未关闭、重载、热改或替换。没有重新导入上轮原生选择器返回取消的Skill，也没有复制任何API配置。切换用户体验包仍需新的保存／退出确认；真实模型验收使用体验版自身配置。
