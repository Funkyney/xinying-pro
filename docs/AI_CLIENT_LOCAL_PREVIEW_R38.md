# 本地诊断版 .38：安装与真实只读检查

2026-12-01，约00:07—00:24（北京时间）。本机已由 `.37` 升至 **`0.5.0-local.ai-client.38`**，未提交、推送或发布；完整目标仍未完成。

## 结果

此前的[有限原因诊断](OFFICIAL_PROJECTION_DIAGNOSTICS_20261201.md)现已进入实际安装版。Pro使用自己的原授权，在原项目／原会话中完成一次“检查连接与接口”，实际返回的有限类别为 **`opaque-property`**：

> 字段包含尚不能无歧义投影的引用或组合。

这将问题缩小到本地适配器的字段级投影边界。**尚未识别具体字段或构造，不是官网不支持功能的证明，也不是 `pattern` 的真实故障证据。** 不能因此忽略组合约束、采用默认值或关闭联网／审核。

## 同包验证

- 三项类型检查、完整编译、256文件／**4,739项**全量通过，0失败／pending／todo。
- 冻结1,145项输入，395个编译文件与ASAR逐字节一致。
- 五项包内基础检查、实际包内运行时与本机传输、契约／回执／上传内容检查通过。
- 实际包内EXE等同隔离宿主／ASAR renderer／preload／可信IPC／worker／SQLite界面链路通过，新增有限原因检查没有增加远端调用或上传／生成。
- 首次UI验证在产品启动前失败：包装脚本全局替换 `import.meta.url` 时误改了文本锚点。保留原失败，只修复测试包装脚本的URL表达式，在同一个未改制品上重验通过，未降低产品断言或重新生成包。
- 22张截图哈希已核对；实际查看4张，其中“unresolved”原生截图捕获的是前一合成状态，**不作为该状态的视觉通过证据**。DOM断言通过与截图视觉通过分开记录，见 `test-results/r38-release-qa/visual-review.json`。其他3张所见状态正常；不是全App视觉验收。

包内所有远端响应均为合成，不作为官网真实生成验收。安装器与EXE均为NotSigned。

## 安装与数据保全

通过正常File→Exit退出 `.37`，不强退。只读检查确认无在途AI／流式／queued或submitting任务；没有取消、恢复或重放平台任务。

备份800项选定受管资料（25项delta、775项复用base），核对备份和源文件哈希后，以本地安装器静默安装。安装器退出0，安装EXE／ASAR与已验制品一致；独立重验800项已存备份。关闭后、安装后未启动、正常启动后三阶段11张业务表及三份草稿保留；结果仅观测时间元数据更新，结果业务内容不变。

备份：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-38-delta-20261201-001731-6539e93b`。

必须同时保留base：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-18-20261130-082032-82760e34`。不是完整browser/profile备份，不声称一键自动还原。

回退安装器：`D:\XinyingPro-LocalBuilds\ai-client-preview-20261130-r37-retry1\Xinying-Pro-0.5.0-local.ai-client.37-win-x64.exe`；备份内亦保留已核验副本。C盘安装后余量21,422,243,840字节，保留4GiB底线，不删除旧证据／备份。

## 真实只读观察

00:20:43，实际安装 `.38` 中仅点击一次检查。原项目 `eca5efb3719144159a1ac9baef612913`（多机位test），原会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404` 保持不变。

- 字面顶层六项中仅声明 `is_draft`。
- 完整无条件投影为unresolved／opaque-property，所有六项提交入口仍为“未能安全核对”。
- `doubao-seedance-2-5-260628:reference2video` 模型目录声明支持自动图片审核、联网、MP4／MOV、智能均衡和样片，不支持提示词优化。显示的默认值未应用到用户方案。
- 通过正常界面返回原AI导演，3个对话、v6两图有序方案与原0/3目标不一致保护保留。返回途中只查看了已有结果页，未刷新、编辑、下载或提交。
- 检查前后只读审计进程均等待退出0，11表业务、三草稿、workspace权限、26份指定原件与安装EXE／ASAR一致。未读取凭据／浏览器存储，不借用外部插件默认上下文。
- 本轮新增模型调用、上传、lease、付费生成均0；无恢复重绑／采用回执／改目标。

## 关键证据

| 记录 | SHA-256 |
| --- | --- |
| D盘 `.38/build-gate.json` | `eaa67100a01a22d2ef92a96f1eea5658187456db49c6112cf2a20c06f97b6f14` |
| D盘 `.38/local-preview-verification.json` | `de902560144759d57b42feeb0b45d9941500dc0e9b4dd4b2de4203cb01193471` |
| `test-results/install-ai-preview-r38/final-verification.json` | `0dbb5dcacc17e6239df61e00602b765309dfbce262b20cd8ce6b656cd8c9e1d4` |
| `test-results/official-live-r38-refresh-before.json` | `049614dae0ac6062eb2f2a468c93c3a1b9a0c88245e4a81e1bef07358eda9398` |
| `test-results/official-live-r38-refresh-after.json` | `b88500d9ee18c15ed43f9d712d7109a9540a16e27cf6b575464e7b1cc3d305f4` |

安装器SHA-256 `d1e5ce860f440d4f426f04b231604eb45b95816cf3464b253c953d340e73f947`；EXE `59597c3be9798b38e8dfce6066a3c1432213ca5a97206ea4e01e50bd30cc48e3`；ASAR `c21ccb3ac76632695e0746362b06c789192efa242a8e78e7a47d3594a7596fcd`。备份manifest `717cf884b0c52e908262610185540cedd6e69b7f5755b9b8066ed69b2357d619`。

`test-results/official-live-r38-observation.json`为人工转录的实际UI有限观察，不是原始schema。

## 下一步与交付门槛

优先解决字段引用／组合的安全适配，必须保留完整请求验证、原参数和默认值歧义保护；目前不知道实际具体字段，不能按合成案例猜根因。如需进一步诊断，只暴露固定公开字段／构造枚举，不将任意schema、引用URL、凭据或私有值输出。

原会话权限／一致性、官网等效直连、外部Codex关闭后的完整独立流程、人物审核／生图、真实权限／异常恢复覆盖、同条件提速与Token对比，以及Mac安装／签名公证和最终用户验收仍待完成。真实验收约70%的估计不因新增包或测试计数上调。质量优先，不承诺绝对零缺陷。
