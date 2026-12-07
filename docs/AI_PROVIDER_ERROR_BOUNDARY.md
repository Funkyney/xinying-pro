# 兼容 API 的 HTTP 200 失败响应边界

2026-12-01 源码更新：HTTP Responses SSE 以已校验的显式完成/未完成事件结束，不再为了审查后续尾部等待 TCP EOF。结束前的错误、模型替换、工具权限和事件状态矛盾仍拒绝；有效结束事件后的任何额外数据均不转发或执行，不作为下一次响应。该规则依据 [OpenAI 流式事件参考](https://developers.openai.com/api/docs/api-reference/responses-streaming)，替代下方历史测试中“完成后继续读到 EOF 并审查尾部”的做法。定向 5 文件 108 项及主进程类型检查通过；包括上游不关闭、取消清理不返回、下一轮不阻塞、限流错误及时释放、未完成不当成功和错误脱敏。请求结束时中止上游传输，不等其正文清理回调才能释放本地处理器。未调用真实 API，未打包安装，不能据此宣称真实耗时已减少。

2026-11-30，本地修复。**随后已完成 .27 本地包和同包离线验证，尚未安装；正在运行的 .26 不含本次改动。** 不使用真实密钥、模型或平台服务，没有新增费用、上传、生成或发布。当前制品、证据及exFAT私有profile限制见 [本地 .27 交付](AI_CLIENT_LOCAL_PREVIEW_R27.md)；下文源码验证记录保留，不把新包说成已安装。

## 实际缺口与修复

原桥接已屏蔽 HTTP 4xx/5xx 错误正文，但兼容服务可以通过 HTTP 200 的 JSON 或 SSE 返回 `response.failed`、`status: failed`、`type: error` 或顶层错误对象。这些正文此前会直接交给私有引擎。8个合成反例均在修复前复现：虚构凭据和内部错误详情原样穿过桥接。未读取真实配置，不能据此声称发生过真实密钥泄漏。

现在这类明确失败先校验模型/工具、提取有限用量，再停止转发整个失败正文。仅发送 Pro 固定错误提示，不保留服务端 message、debug、param、堆栈或回显凭据。已打开的 SSE 以合法 `event: error` 结束，不在事件流尾部拼裸 JSON。普通 JSON 返回安全的502错误。

不增加模型请求或自动重试，不替换模型、工具或权限。失败不被记成成功，缺失用量不填零；已观察到的有效用量继续保留。若先收到完成回执、随后又收到失败，仍不向引擎释放完成回执。

范围是明确的上游失败信封；不是对恶意供应商、任意正常回答或跨事件编码隐写的完整数据泄漏防护，也没有扫描/清理用户历史数据。

## 验证

- 修复前：`test-results/ai-provider-errors-before-20261130.json`，8项全部按预期在凭据穿透断言失败，反例保留。
- 初次扩展回归：`test-results/ai-provider-errors-engine-20261130.json`，93通过/4失败。新增严格SSE断言发现 `writeHead` 直接传入的头不能可靠地通过 `getHeader` 判定，实际仍写了裸JSON。改为桥接自有的流状态标记，没有放宽测试。
- 修复后：`test-results/ai-provider-errors-engine-r2-20261130.json`，3文件/97项通过，无失败/跳过。报告SHA-256：`644a121838a8d9674eca20ecadcec6d0e84157597d18befe586284bb424c6ffa`。
- 新增9个桥接断言，覆盖四类失败各JSON/SSE、回执后失败、合法SSE及有效用量保留；沿用既有工具/模型限制、流式/EOF及取消回归。
- 两个实际随包 Codex 引擎案例（JSON/SSE）：独立测试目录/SQLite、虚构配置/服务，任务实际进入failed，服务只被调用一次；关闭引擎后检查其全部实际文件和Pro对话记录，均无虚构凭据/错误详情。它们不是实际API、生产profile或Mac验收。
- 本轮重新运行全量回归：238文件/4,124项通过，0失败/跳过。原始报告 `test-results/ai-provider-errors-full-20261130.json`，SHA-256 `a478d2ddb408038906f7f69d72c7a0c8220f1a76c9a3647355c4514f9ca3bd95`。这是本次源码证据，不是 .26 安装包的新测试数。
- 再次类型检查和完整主进程/renderer构建通过，原有renderer单块675.24kB警告保留，没有调高阈值。没有新建安装器或将编译目录覆盖到安装版。

本次源摘要：`api-bridge.ts` 为 `134895728f8c5672506f6e11dbfba7bcc2185830a6083da6fa100068c48f3d44`；新增 `ai-provider-errors.test.ts` 为 `bd94d83d05ee859d2eb6b552603ced428ebb2109327e888f2caa8b5bd942827a`；`ai-engine.integration.test.ts` 为 `e574461136680150dbeedbbb24b032e158a7cfe623e9f762129f65b255272965`。

## 依据与交付边界

使用 OpenAI Docs 核对 [Codex App Server](https://learn.chatgpt.com/docs/app-server) 和 [Responses 流式失败](https://platform.openai.com/docs/api-reference/responses-streaming/response/failed) 的边界：HTTP 连接成功不等于生成成功，响应失败可经流事件表达。官方站搜索入口返回404后直接读取上述正式页面；不以搜索摘要代替原文。

完整目标仍未完成；本修复不解决官方心影 MCP 参数等效性、额外付费测试许可、真实结果闭环、外部 Codex 关闭验收或Mac设备/签名问题。本源码验证轮次结束时仍为已安装的 .26、尚未新建安装器；后续 .27 包已交付但未安装，没有关闭生产APP或修改授权。

构建后 C: 实际剩余4,932,063,232字节（约4.59GiB）。未继续创建大包/宿主副本，未清理旧包、备份或历史夹具；后续打包须重新核对空间。
