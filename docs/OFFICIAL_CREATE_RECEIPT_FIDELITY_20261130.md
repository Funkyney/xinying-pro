# 官方提交回执：先确认目标，再宣布提交成功

2026-11-30，18:38（北京时间）源码增量。当前安装仍为 `0.5.0-local.ai-client.33`；本增量没有打包或安装，没有提交、推送或发布。完整七阶段验收仍未完成，不因测试项数增加而提高约70%的实际验收估计。

## 独立发现的缺口

原官方 MCP 提交服务取得 `event_id` / `base_task_id` 后，只检查可选的返回项目，没有检查返回会话；保存回执时把**请求中的会话**当作已被官方确认的会话。合成响应即使明确返回另一个会话，也可被标记为 running。返回没有会话信息时也没有独立回读。

这是官方直连代码的独立缺口，**不能用来解释原三条网页兼容任务的全部根因**。原三条确实返回了另一个会话；官网对原批准会话的访问拒绝、原会话尚不能用于最终验收等事实不变。

有效反例报告 `test-results/official-create-receipt-red-valid-20261130.json`：8项全部失败，其中明确错会话的提交被错误接受，缺失范围的提交没有执行查询。SHA-256 `b2ccd50eb6003cf08c73faeedd558752377f98770c716a36d7302edc10f66dc4`。

此前 `official-create-receipt-red-20261130.json` 也是8项失败，但原因是夹具使用不存在的 `enqueueGeneration`，并未证明产品缺陷。修正为真实公开入口 `submitGeneration` 后才取得上述有效反例。两份原始报告均保留。

## 当前实现

生产代码为 `src/main/official-mcp/create-receipt.ts` 及共用 `OfficialMcpService`：

1. 返回编号必须是正的安全整数，不接受字符串、浮点数或不完整编号。
2. 正式编号先写入原提交的 `officialAttempt.returnedIds`，再进行任何可选回读。没有确认就不写 `officialReceipt`。
3. 事件层或任务层明确返回的项目／会话只要与批准目标冲突，就停止；空值、空字符串和错误类型也不当作缺省目标。
4. 任务响应明确返回完整、匹配的项目和会话时，直接确认，不增加查询。
5. 信息不足时，使用原 `context_ref` 的查询契约，只向**原项目、原会话**查询返回的精确事件编号。先完整校验只读操作和请求 schema，不猜字段、不补默认值、不切换身份或会话。
6. 仅接受唯一精确事件、相同任务编号、正确媒体种类，并比较请求快照的每个已发送字段，包括素材数组顺序和编号类型。查询根、事件、任务或快照中出现范围矛盾都会停止。
7. 此处最多一次只读任务查询；查询失败、空结果或不能完整证明时保留未知状态。不会据此再次上传、生成、改走网页或自动认领其他任务。回读期间停止、撤权或原提交改变，也不能被迟到结果覆盖为成功。

经验证才保存 `targetVerification: create-response | session-record`。原 worker 会把不能确认的原任务置为 `needs-human`，保留 pending 标识及正式编号、零自动重试。相同原任务在 SQLite 关闭重开后仍不能再次执行付费提交。

这不是等待视频完成：确认已接收就结束自动提交，后续仍由原结果同步处理。没有改生成参数、审核开关、路由、文案含义或任何生产绑定。

## 验证

- 类型检查及完整构建通过；原 renderer 大块体积警告保留，没有提高阈值。
- 定向6文件 / **315项**通过，0失败／待执行：`test-results/official-create-receipt-related-second-20261130.json`，SHA-256 `302fc58829759dc684b9517f3b8f2af307df24c3da25cb7893fee2e41595f032`。
- 全量 **252文件 / 4,450项**通过，0失败／待执行：`test-results/official-create-receipt-full-20261130.json`，SHA-256 `7309d6b9ccca72df3bf73dbb6dfbe63436a3b4cfc989c4ac362c35b071cf0934`。19个相关源码／测试／探针输入在全量前后摘要一致，见 `official-create-receipt-full-inputs-20261130.json`，SHA-256 `0cd3fad881f62995c1b25079fa7ed4bc425bbe78aaf77553085d97e52a078af3`。
- 原生编译服务 / 共用 worker / 真实 SQLite **10种场景**通过：完整回执零查询、缺省回执只读核验、图片核验、错会话、空记录、错查询范围、错任务、改动参数、不兼容契约及查询中断。每种均真实关闭重开 SQLite，确认已接受的不重放、未知的不重提，且原项目、提示词、素材及请求快照保留。运行 Electron 43.4.1 / Node 24.18.1，正常退出0，未超时；26项源码及编译输入摘要一致。
  - 报告 `test-results/official-create-receipt-1c7c8b7b-2905-4ebd-a22b-73f194f24f10/report.json`。
  - SHA-256 `2bbe41a3299890da161ebf6524d49ce8c940c185fd05346f2a26303fac7a0c2c`。
- 原组合请求／上传保留／完整契约编译探针仍通过，正式编号成功夹具使用完整**合成**响应范围；不是声称官网响应已增加该字段。实际缺省范围由新增测试单独覆盖。
  - 报告 `test-results/official-request-contract-70b22489-5bdd-4248-b30c-613e1eec8a7f/report.json`。
  - SHA-256 `e02ef0c8350d8951e4dc1b20c3346af130cd4245e152514ec1ed417eb0a66312`。

中间定向报告 `official-create-receipt-related-first-20261130.json` 的241通过／1失败也保留：该导演夹具的当前绑定是 `official-session`，合成响应却错误填写另一个夹具会话 `remote-session`，被新核验正确拦截。只修正该合成响应，没有放宽产品检查。最初8项通过的中间报告也不替代最终全量结果。

本轮新原生探针禁用外部网络和子进程，只使用合成身份、契约与响应；没有加载生产 main 或生产 profile。真实模型调用、心影请求、上传、生成、网页回退、AI恢复顾问调用均为0。实际主机关闭、数据库重开及本机字节验证不等于真实官网接受或 Mac 实机验证。

复现：

```powershell
npm run typecheck
npm run build
npx vitest run
node scripts/verify-official-create-receipt.mjs
node scripts/verify-official-request-contract.mjs
```

## 当前安装与剩余门槛

18:38只读复核：安装文件版本仍为 `.33`，物理 ASAR SHA-256 仍为 `f3538245682118d92bd0c1f92a3b66ca6b04600012f5ff5ec091a62953cd2569`。本轮没有新增付费任务、修改API/授权、重绑项目或会话，也没有强退或安装。

此前18:18的C盘空间不足是当时的观察。本轮结束重新读取可用空间为36,949,516,288字节，已高于4GiB保留线；未由本轮清理任何旧证据／备份来腾空间，也未降低阈值。**不能继续把此前不足当作当前已确认的打包阻塞**；后续打包／安装仍须重新检查空间、正常退出、备份及同包验证门槛。

本增量与此前跨盘修复仍未安装。真实原会话权限、等效官方参数、生图／人物审核、外部 Codex 关闭后的最终独立流程、同条件性能及 Mac 实机等验收缺口不由本次修复解除，见[当前验收索引](AI_CLIENT_ACCEPTANCE_STATUS_20261130.md)。
