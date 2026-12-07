# .16 同包大批量上传补验

2026-11-30 03:28（北京时间）。延续完整七阶段目标，补充第七阶段的实际包内大文件交接证据；没有修改产品代码或重打包，没有安装、真实上传／生成、提交、推送或发布。

## 方法与边界

运行 `node scripts/verify-ai-packaged-upload.mjs test-results/ai-client-preview-20261130-r16`。实际 `.16` EXE 以 Node 模式加载原 ASAR 中的上传器、网页适配器、core、SQLite、Sharp 和 Playwright；模块保护拒绝生产 main 与仓库编译模块回落。九个模块／配置摘要与当前编译内容匹配。

将相同字节的 EXE／Chromium 根文件／locales 复制到全新临时宿主，不复制生产 ASAR，以最小 fixture main、全新 profile／SQLite 和受限系统环境启动。通过真实 Chromium CDP `DOM.setFileInputFiles` 交接本地路径；测试 DOM、回执、模型设置、生成参数、审核和检查点均为替身。仅本地履行 `.invalid` 测试请求，额外网络被阻断，未读取实际安装 profile 或凭据。

测试图片是有效小 PNG 前缀加填充，不是真实同事素材；视频只验证文件交接，不是可播放视频或官网媒体验收。此结果不证明官网上传／自动审核、模型参数等效、官方 MCP、付费生成、生产 UI 或 Mac 通过。

## 通过的断言

- 18 张图片，合计 134 MiB，单张小于 19 MiB：一次有序原生批量交接，最终 18 份素材，顺序和原字节保持。
- 实际适配器完成上传交接 → 填写提示词 → 一次合成接受回执；提示词原文保持。
- 单个 51 MiB 视频路径可交接；不代表有效视频或平台会接受。
- 在实际 CDP 分发后模拟回执丢失：一次分发、一次 change 事件，没有重选／重放。
- 大批量原生交接不可用：未调用 payload 回退，也没有额外分发；不重触单次 50 MB payload 限制。
- 共三次原生选择；通用／隐藏输入选择均为零，标记已清理，原文件未变。
- 提示词与参考素材在新建测试 SQLite 重开后保留。宿主关闭、外层运行均退出 0；意外网络、真实上传、真实生成、实际安装 profile 读取均为零。

成功报告：`test-results/ai-client-preview-20261130-r16/upload-02e3e600-ccb9-4727-bd16-7daf10faea34/report.json`。

SHA-256：`882e9bed3e51b4b248beac3e66dc6dfd8330966fa373ad184a50a35ec35167e2`。

安装器／EXE／ASAR 摘要验证前后不变，仍对应 `AI_CLIENT_LOCAL_PREVIEW_R16.md` 的原 `.16` 包。没有因补测产生新的安装包。

## 首次失败与测试记录

首次尝试在宿主启动前失败（pid=N/A）：Playwright Windows launcher 的父环境 PATH 为空，找不到 `cmd.exe`。失败记录保留于 `test-results/ai-client-preview-20261130-r16/upload-69d17920-df02-4808-aa20-d0f98cf3085f/attempt.json`。仅调整验证包装器的父环境为 OS System32 PATH 与显式 ComSpec；隔离 Chromium 环境 PATH 仍为空，未降低断言或修改包。

- 新验证器正／负向测试：24 项通过。`test-results/ai-packaged-upload-verifier-20261130.json` SHA-256 `c0bb9cad5ab6a2caabf23641704a7ff5e4ba0f3df3af046b4454c8a48e5d328a`。
- 联合定向回归：5 文件／54 项通过，0 失败／待定。`test-results/ai-packaged-upload-targeted-20261130.json` SHA-256 `f143c4049d7c2bdcfd9cc6767c4ae8860fa23b6708a92294b24e1b69f002a4bd`。
- 类型检查通过。本次未重新全量测试／构建；此前 `.16` 全量证据仍为 231 文件／3,938 项，不将新增定向项目算成新的全量结果。

## 实际窗口复核与未完成项

补验后仅通过 Computer Use 查看当前实际安装窗口；EXE 文件版本仍为 `0.5.0-local.ai-client.15`，没有关闭或覆盖。验收目录为 `C:\Users\liam\Documents\Seedance导演\心影Pro-本机验收`，显示“项目读写 · 云端分析已允许”，素材／验收输出／创作简报可见。当前对话回复已完成，输入为空，Seedance20 自动选项及 GPT-6.1 Sol 可见；没有点击或改变权限、方案、项目、会话、工作台，也没有发送模型消息或再次检查官方连接。这不是业务数据库全表保留证明。

官方原上下文恢复／文档权限、真实上传审核／参数／回执／结果、同条件速度与 Token 对照、完整恢复激活、Mac 实机以及关闭外部 Codex 独立运行等原缺口保留。完整目标继续 active；实际安装仍需保存退出后备份，真实恢复原对话仍需明确方向，不能以本次“看下”代替。
