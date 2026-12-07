# 官方请求声明：精确保留非标量多分支

后续实际结果：见 [`.42` 已安装与只读检查](AI_CLIENT_LOCAL_PREVIEW_R42.md)。恢复打包 / 同包验证 / 备份安装完成，02:29:51 原授权原目标的实际 requestProjection 已 resolved。真实等效直连和完整嵌套参数映射仍未验收；没有新增模型 / 上传 / lease / 生成。以下“当前 .41 / 恢复打包运行中”保留为源码阶段和当时构建的历史记录。

2026-12-01。实际安装仍为 [`.41`](AI_CLIENT_LOCAL_PREVIEW_R41.md)。原授权 / 原项目 / 原会话的首个拒绝点为 `background_color / anyOf-cardinality`；真实分支形状和取值尚未知。以下全部是合成契约测试，不声称复制了官网 schema 或已完成直连生成。

## 本次实现

`src/main/official-mcp/request-contract.ts` 不再要求 union 每个分支都是标量。现在有界地复制完整 `anyOf` / `oneOf` 分支，支持对象、数组、JSON enum / const、布尔 schema、无约束分支、嵌套 union 和否定约束：

- 不挑选某个分支，不把 oneOf 改成 anyOf，不合并枚举、数值范围或重叠分支。
- 展开本地引用，保持其原数据位置；不留下指向原根位置的悬空引用。只遍历 schema 位置，不把 enum / const / default 内的 `$ref` 或 `if` 字面键当作约束。
- 分支里的 allOf、对象 additionalProperties / unevaluatedProperties、数组 items / prefixItems 等仍在原来的评价作用域，绝不为了合并字段而移动约束。
- 保留字段级 omission default，但不应用默认值；union 自身数据位置（含引用、组合、not、依赖路径）的分支 default 和条件仍拒绝。子字段 / 数组元素位置的默认值只作为原样注释保留，不插入值。
- 仅严格的两分支、无同位置复杂组合的 typed-or-null 保留原可空简化；新增两分支 allOf 回归，防止为兼容素材预检而改变 null 接受语义。
- 继续使用完整原契约进行上传前和实际素材 ID 回执后的最终校验。复杂素材身份 union 即使投影 resolved，未知身份仍在上传 / lease / 付费检查点之前停止；resolved 不是提交许可。
- 原有引用循环 / 资源预算 / 外部引用、未知关键字、regex、跨作用域 allOf / tuple 合并保护不变。模型、审核、联网、格式、素材顺序、提示词、原项目 / 会话均不修改。

这是一项等价投影扩展，不是“未知字段放行”，也不把某字段不能解析解释为官方不支持。

## 已有执行证据与失败记录

1. 新文件 `tests/official-exact-union.test.ts` 最初 20 项红基线：13 项合法接受案例失败，7 项保护案例通过。实现后 20 项通过，追加严格 nullable / allOf 保护后 21 项通过。涵盖 draft-07 / 2019-09 / 2020-12、类型混合、重叠、作用域、引用、默认值、无输入变更和上传前拒绝。
2. 旧拒绝夹具中的无默认值 broad / object / array / not 分支，转为精确等价的正向验证；诊断测试改用真实仍有歧义的分支 default，不移除隐私断言或原始请求校验。定向 166 项通过（追加第 21 项之前）。
3. 三项类型检查和完整构建通过。编译 service / worker / 真实隔离 SQLite 新增四种 mixed-union image / video 合成成功、无效值与身份歧义上传前拒绝、上传后 mixed-union 漂移拒绝；39 项无付费检查点、31 项上传前拒绝、12 次合成 dispatch / 11 次合成确认，进程退出 0，真实网络 / 子进程 / 平台调用 0。
4. 编译 renderer / sandbox preload / 可信 IPC / service / worker / SQLite 探针退出 0，新增 exact-union 界面 resolved，仍只四个只读调用，无额外上传 / 任务 / 草稿变化；18 张截图绑定摘要，仅查看新增 exact-union 一张。此源码探针没有包内 compositor stamp，不把全部截图视为已人工验收。
5. 首次全量 4,819 项中 4,817 通过，两项文件系统用例失败，耗时分别约 5.52 / 5.46 秒；原因尚未仅凭 JSON 堆栈确定。原记录保留，单独两文件共 48 项复核通过，未修改断言、超时或并发设置。
6. `.42` 首个冻结包门禁完成类型 / 构建后，全量 4,820 项中 4,819 通过；失败在引擎恢复测试查询 MCP 状态，尚未打包。独立同一用例通过不等于证明无问题。保留失败门禁、日志和全量报告，不覆盖或删除。
7. 依据[实际抓取的官方 App Server 文档](https://learn.chatgpt.com/zh-Hans/docs/app-server)，`mcpServerStatus/list` 传 `threadId` 才复用该线程连接。该恢复测试原本查询全局连接，现改为核对真实恢复的 `threadId`，并补充有界诊断消息；工具清单、错误为空及同线程断言完全保留，未改产品运行时 / 权限 / 超时。整个引擎集成文件 29 项通过；不能据此追溯断言旧失败的唯一根因。

## 当前包状态

完整 `.42` 重验在 `D:\XinyingPro-LocalBuilds\ai-client-preview-20261201-r42-retry1` 已完成三项类型检查、编译和全量 **260 文件 / 4,820 项通过**，失败 / pending / todo 均 0；没有改变测试范围、超时或文件并发。全量报告 SHA-256 `906449ecf9b490b25da8fccc6337c5f2e30dcc9681315f2ec31b3e9ac986381d`。随后安装器构建 `connect ETIMEDOUT 20.247.166.64:443`，进程退出 1，不能称整个包门禁通过。失败门禁 SHA-256 `2341cd98c51a2492f76d958db01bd1cb84f8e6fe9e94c6a93ec99eaeb781a99f`，失败 `package.log` SHA-256 `00f2bd4deffd7af7d2f60e93debdd6a9f3d88d7a6b87dbcaa91ea67535e210f3`；旧失败目录 `...-r42` 亦保留。尚未安装 `.42`；当前 Pro 仍为 `.41`。稳定只读观察确认原 3 对话、v6 两素材方案和目标不一致保护仍在，未创建消息或修改方案。

后续确认：构建的白名单环境未传 `LOCALAPPDATA` 或显式缓存，builder 会转向临时目录缓存，而不是本机已存在的构建缓存。两份 NSIS 和一份 7zip 压缩包逐项符合当前依赖源码固定校验值；新建 D 盘隔离缓存，仅复制这些已校验压缩包，builder 重新解压并解析 makensis / plugins / elevate / 7za 全部通过，网络调用被显式拒绝且实际为 0。报告 `test-results/r42-recovery1-release-qa/tool-cache-preflight.json`，SHA-256 `348f41de04a760ad9889242a3dcd97d240647f0fb1d7a27218abb275fd6cd70d`。不关 TLS、不改镜像、不篡改依赖或全局环境。`.42-recovery1` 在新输出目录恢复打包，原冻结源码与编译输入逐项一致才允许明确继承前七步成功证据；保留原执行时间及来源，不冒充重跑。当前恢复打包运行中，后续同包服务 / UI 验证尚未执行。

## 固定源码阶段证据

| 文件（均在 `test-results`） | SHA-256 |
| --- | --- |
| `official-exact-union-red-20261201.json` | `bc1c29abc76d4a5d97614ec2acdcf0f88246b39d0f9b76cba09d1f01841f5525` |
| `official-exact-union-green-attempt1-20261201.json` | `eaae0c6a073f43b723fbbe801c0a133c6adde64f7e897c20f05696dfa1153f29` |
| `official-exact-union-targeted-attempt2-20261201.json` | `2a470b317884c56309bfc05f1dded639bf368ebe02854a1683f96500f743aa95` |
| `official-exact-union-targeted-final-20261201.json` | `5bc92726d2211fcc8d32ac2e27734d746ebd764fe387225bab55583de4ba49ca` |
| `official-exact-union-full-attempt1-20261201.json`（含两项失败） | `8e5ba8a65bb2ade78e33ce0e5626706e311b66f1e80ce917fe7cc6af7a6df247` |
| `official-exact-union-independent-files-attempt1-20261201.json` | `930ff08055aa001a166936276fb81ca08bd1afbc6e40b24cc08195771ee46b74` |
| `official-exact-union-engine-thread-scope-attempt1-20261201.json` | `6fc8fc0792b59cbeaf200e5e4aea83d4082cc18d001a2aeea979024d3b48e17c` |
| 唯一 service `official-request-contract-99a0be44-8358-4459-864f-2b6b762fb803/report.json` | `d42b5f2c50ec578d20f7ca8b030f54138619ec6f5988eb56e6c1da2fd82de8db` |
| 唯一 UI `official-mcp-ui-7f8f13c5-f895-44cf-bbad-375afbc9b47d/report.json` | `b975b3a196d6a8691cd424b7b066c4f6e708951de85670ba8409e207e21b6ea9` |

service / UI 证据对应追加第 21 项回归前的输入快照；不是后续冻结包的替代证据。新增真实模型、上传、lease、付费生成 0，没有换身份 / 目标、提交、推送或发布。真实等效直连、原会话权限 / 归属、独立闭环及 Mac 等最终门槛不变；完整真实验收估计仍约 70%。
