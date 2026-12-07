# 本地体验版 .43：已安装与真实只读声明核对

2026-12-01，北京时间。本次实际安装为 `0.5.0-local.ai-client.43`，不是此前 `.42`。未提交、推送或发布；没有新增模型调用、Runtime lease、素材上传或付费生成，没有重放历史任务、更换授权身份、项目或会话。

## 制品与包内核验

安装器：`D:\XinyingPro-LocalBuilds\ai-client-preview-20261201-r43\Xinying-Pro-0.5.0-local.ai-client.43-win-x64.exe`。

- 三项类型检查、三项编译、全量回归及打包共八步均重新执行且退出 0；没有继承旧版本测试结果。
- 全量为 261 文件／4,847 项，0 失败／待执行／todo。冻结 1,156 项输入，395 个编译文件与 ASAR 内容逐项一致。
- 实际交付程序的五项基础检查、内容检查、服务／worker／SQLite 检查和 renderer／preload／可信 IPC 界面检查四组进程均退出 0。
- 19 张官方界面截图均用隔离夹具专属色标确认本机合成器已绘制当前帧；加上 8 张音频界面图，共 27 张摘要核对。只人工查看新增嵌套声明截图一张，不称全界面视觉验收。
- 包内远端响应、OAuth、原生确认等为合成替身，不是生产审核或官方直连生成证明。安装器和主程序仍未签名。

| 制品／记录 | SHA-256 |
| --- | --- |
| 安装器 | `a405c648b29ae6fab23409fb791b7152e573f158e344ff077499dabc6d5ad551` |
| 主程序 EXE | `3feff08247e3d854a347743dc07dfdaa563b9dc64b01f97b7f2287ffd788d3b2` |
| `resources/app.asar` | `2a348f7199346822a4f70e7c4f148e75b119cb4096db792ec142760a9fd1abd3` |
| `build-gate.json` | `47bf5d0f73643cc4a6228d1a074fb9a67e179413decebb2337118e71e7471a6e` |
| `local-preview-verification.json` | `be97ce06137abe42462f19ded833cfb1be9a403a68ef7ca07127600ce70ee1c6` |
| `local-preview-final-verification.json` | `0898ea187452dba0374536deb93625f5cfba07f2a8429f42e40df3bfa4387f4f` |

后面三份制品记录均位于上述 D 盘制品目录。

## 本地安装与保全

先以只读审计确认无活动 AI 执行、流式回复或待提交任务，再观察原界面并正常 Alt+F4 退出，确认所有 Pro 与受管引擎进程已关闭；没有强退。关闭后、安装后未启动、启动后三阶段均核对 11 张业务表、三份草稿和原结果正文；启动后的结果观测时间允许更新，其他业务内容不变。

备份目录：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-43-delta-20261201-025729-40707a6c`。

800 项选定受管文件全部核对，775 项引用原 `.18` 基础备份、25 项新存增量，并保留原 `.42` 安装器；独立复核全部已存文件摘要一致。基础备份必须保留。这不是完整浏览器 profile 备份，也不是一键还原。安装器实际退出 0，已安装 EXE／ASAR 与制品相同。

首次隐藏方式启动后，本机窗口工具尚未列出可见窗口；进程仍在响应，未重装或终止。通过正常第二实例唤起已有主窗口后，已实际观察 `.43` 版本、原三个导演对话、陶瓷杯版本 6 方案及原“回执目标不一致”保护。没有清除或采用其他会话的回执。

安装独立记录：`test-results/install-ai-preview-r43/final-verification.json`，SHA-256 `682535d7f4c3b9fb89ea09eb03c5007802e34a3253901ba6cca578b9faa10aa1`。备份 manifest SHA-256 `eda09756d6e26330b9366ea8e9159100d5a55ff283e826319b580cabdb591330`。

## 03:01:27 原授权的真实只读结果

使用 Windows Computer Use 的实际可见设置页“检查连接与接口”；第一次按钮位于视野外时输入被拒绝，滚动并重新观察后才成功检查一次。未使用生产 CDP／脚本注入；IdeasWork Capability 指引用于身份及上下文边界，没有借外部 Codex 的 OAuth 或 CLI 登录态。

保持项目 `eca5efb3719144159a1ac9baef612913`、会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404`。实际观察：

- `requestProjection` 已 `resolved`，无条件六项入口仍只声明 `is_draft`。
- 新 `declarationSurvey` 已 `inspected`，在七个固定名称中**只观察到 `is_draft: root`**。没有找到 `tools`，也没有上述功能的嵌套、条件或否定同名声明。
- 同一 `doubao-seedance-2-5-260628:reference2video` 模型仍声明支持自动图片审核、联网搜索、MP4／MOV、智能均衡及样片模式；提示词优化不支持。
- 模型默认值只是观察，不应用到方案；没有关闭联网或审核、改模型、格式或规格。

这是引用可达的固定名称分类，**不能排除其他别名、其他正式 API 或后端行为**。公开网页确有 `tools` 状态，不能据此把网页字段补进缺少声明的 MCP 请求。当前证据排除了“只因未展开同名嵌套字段而遗漏入口”这条推测；下一步应核对官方正式文档是否通过其他字段或 API 表达设置，再考虑真实等效映射。没有证据时保持明确的网页兼容，不以默认关闭换取直连。

检查后返回原 AI 导演。前后独立只读审计均实际退出 0，确认业务、三份草稿、权限、26 份既定原件及安装摘要不变。

| 真实观察／审计记录 | SHA-256 |
| --- | --- |
| `test-results/official-r43-live-declaration-observation.json` | `8b66cec9319db9418ce31ce71f9e9d5f67575decffacf117b4d0ce517d9992ee` |
| `test-results/official-live-r43-refresh-before.json` | `f03767921268071449ba3c3260ed71be8b93dc4be0ca3f42437207d4e504a38e` |
| `test-results/official-live-r43-refresh-after.json` | `2f7a6f86bae1cea29ec3b3b1d17d3dcd582d1e8d075059ecacc282c70a8bce4a` |

## 完整目标仍未完成

这次完成本地制品交付和真实声明定位，不算官方 MCP 等效生成、原会话访问恢复或独立完整流程验收。原批准目标的生成一致性仍是 0／3；其他会话中已完成的三条不计通过，不重放。生图、人物图片／视频审核、关闭外部 Codex 后的完整工作流、更广权限及恢复、同条件性能比较、Mac 实机／签名公证和最终用户验收仍有缺口。完整真实验收约 70% 的估计不因新增版本或测试计数提高。
