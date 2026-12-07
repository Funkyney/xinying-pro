# 官方生成请求目标：统一身份校验

2026-11-30。本次是源码修复与隔离验证，尚未打包、安装或发布；当前安装仍为 `0.5.0-local.ai-client.35`。不修复原官网会话权限，不意味着官方直连或完整目标已验收。

## 发现与反例

生成规划原先通过 `URLSearchParams.get()` 只读第一项项目／会话编号，因而接受重复编号（包括相互冲突的第二项）、userinfo、非默认端口或 fragment。只读模型检查已经拒绝其中多数形式，但没有拒绝 fragment；已接收任务的结果查询也沿用宽松读取。

新增反例在修改产品源码前运行。修正夹具后，四文件 285 项中 45 项失败、240 项通过；其中七类无效地址可被原图片和视频规划接受，隔离服务／共用 worker 亦不能保证在远端操作前停止。结果查询的七类反例及设置检查的 fragment 反例同样失败。这些均为合成地址、身份、模型和传输替身，不是真实误投或新付费生成。

证据保留：

- `test-results/official-target-validation-counterexamples-20261130.json`，SHA-256 `b8c9e9850f1cd0c5e2843d46a737d50ccd37f121484dc603742ffde325fbdf8a`。
- 初次 `official-target-validation-before-20261130.json` 的部分失败来自公开执行 API 正确拒绝修改冻结快照。随后仅在隔离 SQLite 注入旧损坏行，没有放宽生产 API。
- 第一次修复后 `official-target-validation-targeted-20261130.json` 的十项剩余失败是新图片测试以未加载 references 的创建返回值比较完整项目；改为提交后的完整项目基线，产品源码未因此改变。所有尝试均保留。

## 修复边界

共用 `generationRequestIdentity` 解析官方项目地址：HTTPS、bare／www 官方域名、无 userinfo／非默认端口／fragment，唯一 projectId，最多一个 sessionId；编号只能是 1–512 个字母、数字、下划线或连字符，且不能为 `uninitialized`。

- 明确缺少 sessionId 是原有“新对话”请求；不是采用 MCP 当前会话的许可。
- 显式空 sessionId、重复编号、异常编号不能被清理或归一化成有效目标。
- `generationTargetIdentity` 仍必须同时有唯一有效的项目和会话；已有回执身份核验语义不放宽。
- 图片和视频规划、设置页模型检查、已接收任务结果范围统一使用严格身份解析。
- 官方提交入口在选择官方／网页通道前拒绝无效目标，错误码 `OFFICIAL_TARGET_INVALID`；不取远端上下文、不申请租约、不上传、不发送生成请求、不自动网页兜底、不调用恢复顾问、不自动重试。
- 已有回执、发送未知及上传未知的防重检查仍位于新入口校验之前；不借修复重放旧任务。
- 保留有效 bare／www 地址和 avpAgent／agentlab 路由；保留明确 project-only 新会话的网页兼容行为。不修改原链接、模型、参数、素材、顺序或现有绑定。

## 验证

- 类型检查、完整构建通过。原 renderer 大块体积警告保留，未调高阈值。
- 六文件 **334 项通过**，无失败／待执行：`test-results/official-target-validation-targeted-final-20261130.json`，SHA-256 `6471e9fbbd8f53d6c561d7448b4aa2c3cbf6b01ce6162d52b964408fdfc72b3c`。
- 全量 **254 文件／4,594 项通过**，无失败／待执行：`test-results/official-target-validation-full-20261130.json`，SHA-256 `e6fada1158f27087a723f098c592c3c13b0927943ab7ccf14a7954dba9cb0d4d`。报告的 suite 数包含 describe，文件数采用实际 testResults 条目数。
- 编译服务／共用 worker／真实 SQLite 的十种正式回执与关闭重开防重回归通过；28 项输入（含新增共用源码和编译身份解析器）在运行及全量回归后摘要均不变。报告 `test-results/official-create-receipt-1cd3e4bf-9b76-4374-86ac-0e6caff62c3f/report.json`，SHA-256 `d572c1721c0602a538bea0273ff5ae38fa06fd88f9c97276e545e574bedbc6a6`。
- 编译服务／worker／SQLite 六项上传内容一致性回归通过，含上传前后快照变化和关闭重开。报告 `test-results/official-upload-content-1b6caacd-e466-4d3a-b7db-c937ecbf914e/report.json`，SHA-256 `5f3a339f12d2a31a62558ff03ff9102a0108a44e73107397d764ec550e7035b7`；24 项输入全量回归后复核不变。

两个编译探针为既有回执／上传回归，不是无效目标的新原生 UI 或真实官方测试。无效目标由新增源码测试覆盖，使用真实隔离 SQLite、合成传输与身份。所有测试均无真实模型、上传或平台生成。本次未修改生产数据、API、授权或目标；未切换外部上下文、安装或重启 Pro、提交、推送、发布。此前外部 MCP 的一次只读上下文观察为无活动会话，没有初始化或切换；不能代替 Pro 自身连接状态或接口等效性证据。

22:03只读核对安装 EXE／ASAR 摘要仍与 .35 相同，PID 77528 正常响应；C: 余量约 26.2 GB，高于 4 GiB 保留线。新入口修复及前项侧栏错误可见性修复都尚未装入 .35。不因本次测试数量增加改变完整真实验收约 70% 的估计；官方参数等效、原会话权限、最终独立运行和 Mac 实机验收仍未完成。
