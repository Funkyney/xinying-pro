# 本地 AI 体验版 .13（已打包，未安装）

01:49补充：后续MCP重连隔离增量已独立打成[本地`.14`](AI_CLIENT_LOCAL_PREVIEW_R14.md)，`.13`安装器及证据原样保留，两者均未安装，当前仍是`.11`。

01:43后续源码说明：连接reset／迟到响应隔离另有增量通过验收，但没有重打或修改本`.13`安装包及其证据。当前仍运行`.11`。详见 [MCP重连请求隔离](OFFICIAL_MCP_RESET_SAFETY.md)，不要把后续源码测试算作本包已包含。

2026-11-30 01:32（北京时间）。版本 `0.5.0-local.ai-client.13`，基于完整 `.12` 增量继续加入官方上传Runtime进程归属保护。当前正在运行的仍是 `.11`；没有关闭、覆盖或改动其授权、数据和方案。没有提交、推送或发布。

## 本包的实际变化

- 保留 `.12` 的请求结构纯数值统计与已有方案按需上下文，固定模型仍为 `gpt-6.1-sol`。
- Windows超时不再仅结束启动器后立即释放任务；Pro自有宿主需证明已登记子进程全部关闭，并确认宿主自身close。关闭状态未知时，阻止新Runtime操作及安全退出／更新交接。
- Runtime可用性并发检查合并；没有自动重放上传或生成，也没有改变身份、审核、参数、顺序或成功边界。
- 本包不修复官方原会话 `active_context:null`，也不伪造缺失接口字段。详情与首次真实失败保留在 [Runtime生命周期记录](OFFICIAL_RUNTIME_LIFECYCLE.md)。

## 安装包与身份

`C:\Users\liam\Documents\Seedance导演\xinying-director\test-results\ai-client-preview-20261130-r13\Xinying-Pro-0.5.0-local.ai-client.13-win-x64.exe`

317,297,241字节，实际Authenticode为 `NotSigned`。构建固定 `--publish never`，没有关闭系统安全功能。不要把builder的“signing”进度文字当作已签名。

| 对象 | SHA-256 |
| --- | --- |
| 安装器 | `001eede8244c75077d3a77bc921f69225f97066c7395872a6354106ef7369479` |
| 包内EXE | `6c4457253a505c67f7b8a61b1c98ec3ba8377d9b05bbbe7a0a5b329789ac611c` |
| 包内ASAR | `7410e6f4546c72d8d6c658d8dff342b76c74620999ded5a7621422285ae8f6f8` |

## 本轮证据

1. 最终源码224文件／3,829项全量通过，0失败／跳过；类型检查、构建通过。报告与哈希见生命周期记录。既有renderer体积警告保留。
2. 构建脚本 `test-results/build-ai-preview-r13.cjs` 先核对最终回归和原生探针摘要，拒绝覆盖已有输出目录；只给构建子进程系统依赖环境，不继承模型、平台或发布密钥。正式版本字段未修改。
3. 同包五组验证全部通过：媒体、Python、音轨、导演和打包音轨UI。证据 `test-results/ai-client-preview-20261130-r13/verification-2bg9a0/manifest.json`，保留8张明暗／两尺寸截图；验证前后安装器、EXE、ASAR身份严格相同。这些是本地替身服务，不是实际识别、模型账号或平台验收。
4. 新增包内真实进程探针 `test-results/verify-ai-preview-r13-content.cjs`：由**该包EXE的Node模式**执行实际ASAR内的 `OfficialRuntime`、runner、宿主和退出协调器。运行合成启动脚本，确认超时关闭下层真实Windows子进程、`started=closed=1, stopped=true`、PID消失后才完成Runtime排空与退出；没有预先放行或自动重放。另验证显式exit和分段UTF-8。
5. 同一探针核对16个编译模块、2个renderer资产与最终构建摘要相同，实际执行包内纯数值投影和固定模型断言。报告 `test-results/ai-client-preview-20261130-r13/package-content.json`，attempt `runtime-content-57a7a5ca-6c94-4756-8d36-63c4ed0f7ba4`。没有启动生产main、读取安装profile／凭据或运行官方可执行文件。

## 未安装与下一验收边界

当前APP仍有窗口，因此没有强退或覆盖安装；没有把旧版备份当作本次安装备份。`.12`安装器和证据原样保留。本次也没有读取／导出任何真实密钥。

后续安装仍须正常保存退出，确认相关进程结束，备份并核对数据库／托管资料／旧程序后再原位置安装。预览版继续禁止正式自动更新，保留API、官方授权、完整Seedance20和草稿。安装本身及数据迁移不由隔离探针代替。

真实官方上传／审核／参数／任务回执／结果闭环、同条件真实效率基准、完整恢复激活、macOS实机和外部Codex关闭时的独立运行仍未通过。没有新建／切换官方验收会话或提交付费任务，完整七阶段目标继续active。
