# 官方提示词输入契约与原文保全

2026-11-30。源码增量；当前安装仍为 `0.5.0-local.ai-client.35`。没有新增打包、安装、提交、推送或发布，既有 `.36` 安装包也不包含本项修复。

## 有效反例与修复

生视频规划原先只检查提交入口的提示词上限，未检查模型 `input_slots.prompt.max_length`；生图规划取第一条 prompt 声明，且使用 JavaScript UTF-16 长度。两类规划对缺失、重复及损坏的 prompt 声明也没有统一拒绝。

先新增30项生图／视频反例，原实现7项通过、23项失败。随后新增共用 `officialPromptContractFailure`，由两类规划在素材准备前调用：

- 必须有唯一 prompt 输入声明；损坏列表、缺失／重复声明、无效或倒置的长度边界明确拒绝，不猜默认值。
- 同时遵守模型 `min_length/max_length` 和请求入口 `minLength/maxLength`，不以一方较宽的限制覆盖另一方。
- 按 Unicode 码点计数；补充平面字符不再被误计为两个字符。
- 不 trim、不裁剪、不改写已批准提示词；两份契约均未声明长度时，不自行添加限制。
- 原有完整请求 schema 校验继续保留，本检查不能替代它。

这是本地适配缺口的合成复现，不能证明当前官网返回了异常模型目录，也不能用它解释原会话权限问题。

## 验证结果

- 定向5文件、309项全部通过；类型检查与完整构建通过，原 renderer 大块体积警告仍保留。
- 全量实际255个测试文件、4,651项全部通过，失败／待执行／todo均0。JSON 的 `numTotalTestSuites` 包含嵌套 suite，未将其537误记为文件数；文件数按 `testResults.length` 核对。
- 编译后生产 official service／共享 worker／真实 SQLite 在 Electron RunAsNode 下的隔离探针通过。新增6项模型提示词异常在 runtime 就绪检查、租约、上传和创建前停止；新增2项含 Unicode 与空白的有效正文逐字节保留。
- 探针合计25项无付费意图拒绝、20项上传前拒绝；8次合成创建、7次合成确认包含原有故意丢失回执案例。原回执防重、素材顺序、审核开关、上传缓存、契约刷新及 SQLite 关闭重开检查仍通过。
- 探针真实网络／平台创建／模型调用／子进程启动均0；这不是 OAuth、生产 UI 或真实生成验收。31项源码、测试、脚本及编译输入在探针结束与全量回归之后重新计算 SHA-256，全部一致。

证据：

| 记录 | 路径（相对仓库） | SHA-256 |
| --- | --- | --- |
| 修改前反例 | `test-results/official-prompt-contract-red-20261130.json` | `c6d2a92ab9587cdcd56fd3fc3090e86324b98ac20bd0de765ba0522f799bd3bd` |
| 最终定向 | `test-results/official-prompt-contract-targeted-final-20261130.json` | `92075ac7bea6639fbf98295970eb7cd3247ccd8ae781389b6e94b23f054ab687` |
| 最终全量 | `test-results/official-prompt-contract-full-20261130.json` | `e5160de865770afaf1bd500915a437ca2001d08c8b2919b9f1d931ac9e8875dc` |
| 编译服务／SQLite | `test-results/official-request-contract-16494298-f48c-4ee8-ac19-9bc994e50958/report.json` | `8dd0986bd144092cbe3bf765e8e81bb7a117f37887e01533fa2c3370ba8d8d8b` |

失败反例与隔离现场保留，没有调宽产品契约、裁剪提示词、改超时或跳过测试来通过。

## 安装状态与未完成项

22:55只读复核时，原 `.35` 五个进程仍响应，EXE／ASAR摘要不变：

- EXE：`6c0f4ba9314c92d6ca4e84b7359507e440e5f21a2e1558c762d2f976101e37ee`。
- ASAR：`01968c2a128449ac6cea7d62ed1f395b50d98865de3cfc8ab5afb5295ed5cac9`。

未强退、覆盖草稿或修改生产数据；没有初始化／切换外部 MCP 身份或项目、上传、重放历史任务或新增付费生成。本次没有把源码测试当作安装版或官网生成证明。

原会话访问、生成目标保真、参数等效的真实官方直连、外部 Codex 真正关闭后的独立运行、同条件速度／Token 对比及 Mac 实机验收仍未完成。整体约70%的真实验收估计不因本项测试增加；质量优先，不以预览版本数量代替交付。
