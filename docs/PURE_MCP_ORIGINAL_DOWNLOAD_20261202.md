# 纯 MCP：原文件、批量下载与剪辑打点验收

2026-12-02。本阶段完成下载链路的一组实际缺陷修复；**不代表整个纯 MCP 目标完成**，也未安装／发布。正式版和用户正在运行的 `preparation-concurrency` 体验包均未重启。

## 已复现并修复

原 `exportResult`／`downloadJob` 将响应整体 `arrayBuffer()` 后直接写文件，没有拒绝 HTTP 206、HTML 错误页、声明长度不完整或媒体类型不符，也缺少异步下载期间的源身份复查。

- 共享 `src/core/result-original.ts` 以流写入独占临时文件；仅接受完整 200 响应，核对长度上限、类型和文件头，处理手动有界重定向。普通原件上限 4 GiB／10 分钟；AI 原件路径保留原 32／512 MB、120 秒上限。
- 仅允许核准的心影 HTTPS 媒体域，不携带 Cookie／Authorization。官方明确给出的原件 URL 原样使用，不根据质量后缀或签名参数猜替代地址。
- 下载通过后才附加管理缓存。下载失败、来源变化、已有缓存为错误页时，不覆盖原缓存或用户已有导出文件；不以预览或网页操作兜底。
- 导出在目标卷独占暂存，最终复查后原子发布；剪辑标记同样在工具处理后复查来源。打点只改副本，保持缓存与音视频数据不变。
- 修复旧任务原地址从已知预览升级为规范原片时被误判来源变化的问题。官方原件仍严格逐字比较，不采用此旧版推导。

## 真实网络验收

命令：`node scripts/verify-pure-mcp-original-download.mjs test-results/pure-mcp-preview-20261202-preparation-concurrency/win-unpacked`。

先核对运行中体验包的内嵌隔离标记、真实 renderer 路径及本次 browser UUID，再通过公开 IPC 只读取得已完成自有测试任务对应的官方素材与原件。**未读取浏览器配置、Cookie、密钥或 OAuth 凭据文件，未切项目／会话，未重新生成。**

实际下载在独立临时 Electron host 中，使用当前编译的生产 preload、IPC、core、SQLite 和真实媒体网络。这个 host 的保存对话框是测试替身，renderer 是最小测试页，不是完整产品 UI／真实鼠标验收。交互体验版的对话框、设置和数据未被替换。

| 素材 | 实际尺寸 | 字节数 | 检查 |
| --- | --- | --- | --- |
| 测试人物图片 2088209 | 1024×1536 PNG | 2,149,050 | 图片解码、缓存／导出 SHA-256 一致 |
| 已完成测试视频 2088286 | 480×854，4.041667 秒 | 1,112,085 | 独立原件、可探测视频、缓存／导出 SHA-256 一致 |
| 已完成测试视频 2088854 | 480×854，4.041667 秒 | 1,049,755 | 单个与批量两个副本均与原件 SHA-256 一致 |

尺寸来自官方实际原件，不能因为是原件就宣称 1080p。最后一次通过验收发出 3 个精确媒体 GET，没有重复下载缓存、上传或付费创建。单个约 167 ms、批量约 175 ms、缓存打点导出约 297 ms，**只是本地当前网络下下载样本耗时，不是上传／生成提速对照**。

视频增加 1000 ms 打点后，ExifTool 回读标记成功；导出与原件的所有音视频 packet 的 stream／PTS／duration／SHA-256 完全一致，原件缓存哈希未变。SQLite 关闭重开通过。

报告：`test-results/pure-mcp-original-live-btWLuB/report.json`；原件缓存和 5 个导出副本保留在同目录。测试数据库在关闭后已删除，报告不含签名 URL、提示词或凭据。

### 验收器自身的前置失败

首次验收器误用不含 PNG demuxer 的随包 ffprobe 检查图片；图片用 Sharp 解码确认有效后改用 Sharp 测图。第二次验收器误以 SQLite 返回顺序等于输入顺序，改为精确素材 ID 取样后通过。两次都不是产品下载失败，也未因此重新投单；为重新验证下载共额外执行 6 个媒体 GET。前两次隔离目录保留媒体，已清理其中仅存来源链接的测试 SQLite。

## 自动回归

- 首次红测试：`test-results/pure-mcp-original-download-before.json`，16 项中 12 失败，复现问题。
- 定向原件／AI／多产物／服务／打点 200 项通过，`test-results/pure-mcp-original-download-targeted-final.json`；另有最终发布边界 2 项、额外官方图片／结果库／IPC 回归，见 `pure-mcp-marker-publication.json`、`pure-mcp-original-download-targeted-extra.json`。
- 首次全量 6,227 通过／2 失败／7 跳过。两个旧测试使用占位文本或外部 example 域，不是真实媒体；修正测试样本而非放宽生产安全，保留 `pure-mcp-original-download-full.json`。
- 类型检查、完整构建通过；最终完整回归 **6,231通过／0失败／7原有跳过**（326文件、6,238项、181.44秒），`test-results/pure-mcp-original-download-final-full.json`。另有额外官方图片／结果库／IPC等198项通过。
- 本地目录包`pure-mcp-preview-20261202-original-download`已逐字节核对484编译文件＋3个Skill，实际隔离双启动／恢复、媒体／Python／私有引擎探针通过；指纹和范围见[本地包报告](PURE_MCP_LOCAL_PACKAGE_20261202.md)。未安装、未启动用户profile、未发布。

## 未由本阶段证明

用户正在运行的体验包尚不包含本次源码修改。未验证全部真实 GUI 点击、最大 4 GiB 实际下载、真实 MOV 全链路或 macOS；没有把隔离 IPC 测试当作安装版端到端。真实 AI＋完整 Seedance20 创作、全入口故障、未确认高级参数映射等仍在目标范围内。
