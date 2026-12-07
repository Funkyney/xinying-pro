# 官方 MCP：重连期间的旧请求隔离

01:49补充：该增量现已另行打入`.14`，包内EXE／ASAR实际重连中断探针及五组隔离检查通过；`.13`未改动，现用仍是`.11`，未安装。路径、摘要和首次夹具失败说明见 [本地体验版.14](AI_CLIENT_LOCAL_PREVIEW_R14.md)。下文“只在源码”是01:43的历史状态，不能当作最新包状态。

2026-11-30 01:43（北京时间）。本项只在源码中；正在运行的 `.11` 和已完成的 `.13` 安装包均不包含此增量。没有关闭或覆盖安装、切换官方项目／会话、读取凭据、调用真实模型或提交生成，也没有提交、推送或发布。

## 已复现的问题与修复

旧传输在初始化、工具响应或取令牌尚未完成时发生 reset，迟到的旧响应仍可能写回已退役的 MCP session；reset 前排队的操作也可能进入新连接。旧响应流未及时中断，还会增加等待时间。这是独立可复现的竞争问题，**不是已经证明的真实 `active_context:null` 根因**。

`src/main/official-mcp/transport.ts` 现在为每代连接维护独立 AbortController；工具在进入队列时绑定连接代际，而非出队时重新取当前连接。reset 清除初始化／协议／session，并中断旧连接。在令牌、初始化、通知及工具响应的各异步边界核对代际，禁止迟到数据写回或返回。JSON 和 SSE 响应体在完成、拒绝或迟到时释放。

旧操作返回固定脱敏错误 `OFFICIAL_MCP_CONNECTION_CHANGED`，不沿用旧 session、不切工作区、不自动重放。HTTP 404 仍只重置并报告错误；新连接上的请求必须来自后续显式操作。付费请求被中断仍属于回执未知，持久化提交意图保持，不能把传输取消当作服务端没有执行。

## 实际证据

- 修复前四项新增回归全部失败，原报告保留：`test-results/official-mcp-reset-before-20261130.json`。
- `tests/official-mcp-reset.test.ts` 最终七项覆盖迟到初始化、reset 前队列、延迟令牌、迟到有效付费回执、真实本地 HTTP JSON／SSE 半包中断，以及实际 service／SQLite 断开重连和付费意图跨数据库重开防重。其中 JSON／SSE 为两个用例；多个性质由同一用例组合验证。
- 定向六文件／178项全部通过：`test-results/official-mcp-reset-focused-final-20261130.json`。
- 最终全量225文件／3,836项通过，0失败／待定：`test-results/official-mcp-reset-regression-20261130.json`，SHA-256 `9c1842a5afcf98d4091d5ea307074ef75ae374916b3d8628ee1dcfb3f992d661`。最终源码类型检查与构建通过，既有 renderer 体积警告保留。
- `node scripts/verify-official-transport-reset.mjs` 使用实际 Windows Electron 43.4.1／Node 24.18.1 执行实际编译传输，经真实本地 HTTP 验证 JSON／SSE：旧 socket 关闭、后续显式请求使用新 session、各一次旧／新读取、应急放行未使用、自动重放0次。报告 `test-results/official-transport-reset-c3de502f-b4f8-4634-a844-9a2eafe7cf20/report.json`。
- 上述探针绑定源码 SHA-256 `d1590f9efa6e08ef818bc1ba18dd1973074de279c541c85e24b880a32810e6d9`、编译模块 `997c56b919b38519e91f0a48181a0d3424fa0e27c471968a122d54bbb7166834`，没有启动生产 main、访问安装 profile 或调用官方服务／模型／付费接口。不能把本地服务证据当作实账号验收。

## 当前实机复核与剩余边界

本轮通过 Computer Use 重新选窗、激活并刷新截图后，成功展开 `.11` 本地工作区；最初一次无截图输入仍报几何错误，恢复后才成功。实际目录为 `C:\Users\liam\Documents\Seedance导演\心影Pro-本机验收`，界面显示“项目读写 · 云端分析已允许”，文件列表正常显示“素材”“验收输出”“创作简报.md”。只读取状态，没有更改权限、发送模型请求或上传。陶瓷杯方案v4、原素材顺序和6秒／4:3／1080p／MP4／国内版／数量1仍在。

本轮没有重查官方上下文，不能报告旧空活动会话或接口文档权限拒绝已解除。真实官方上传／审核／等效参数／回执／结果闭环、同条件效率测量、完整恢复激活、macOS实机和外部 Codex 关闭时的独立运行仍未完成。完整七阶段目标保持未完成。
