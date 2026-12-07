# 官方画面比例适配：保留完整标量多分支声明

后续实际状态：[`.41` 已安装并检查](AI_CLIENT_LOCAL_PREVIEW_R41.md)。原授权 / 原项目 / 原会话的只读诊断首个拒绝点移至 `background_color / anyOf-cardinality`；完整投影和真实直连仍未通过。下文“尚未安装 / 正在验证”为本源码记录形成时的历史状态。

2026-12-01。安装 `.40` 在 Pro 原授权、原项目 / 会话下首次定位到 `aspect / anyOf-cardinality`，见 [.40 实际安装与观察](AI_CLIENT_LOCAL_PREVIEW_R40.md)。只知道首个失败字段 / 构造，未取得真实分支取值，以下用明确标注的合成契约验证，不冒充官网原始 schema 或真实直连成功。

## 修复范围

`src/main/official-mcp/request-contract.ts` 原先仅能简化严格的两分支可空声明，现在也支持有界、无歧义的标量 `anyOf` / `oneOf`：

- 每个分支需显式声明标量类型，或仅由标量 enum / const 限定。保留完整分支、范围、类型、重叠及 anyOf / oneOf 语义，不选一个分支或合并枚举。
- 保留原字段级 omission default，但不应用默认值；分支 default、无约束分支、对象 / 数组混合及条件 / 否定等不在本增量支持范围内，继续明确拒绝。
- 本地引用展开保留有界资源限制；不会覆盖引用已给出的同名 union，也不会把不同数据作用域合并。
- 上传前仍校验完整原契约，实际素材 ID 回执后仍再次完整校验；不改变目标、参数、联网、审核、格式、提示词、素材顺序或付费检查点。

这不是“遇到未知声明就放行”，也没有把字段无法解析解释为官方不支持。真实分支是否落在此次支持范围内，仍需包含新代码的安装包只读检查确认。

## 已实际完成的验证

- 修改前红基线 14 项，7 项有效失败，失败均为目标标量 union 的合法接受案例。
- 修改后定向 5 文件 / 146 项通过；三项类型检查、完整编译通过。
- 全量 259 文件 / **4,799 项通过**，失败 / pending / todo 均 0。
- 编译 service / 共享 worker / 实际隔离 SQLite 探针退出 0。四种生图 / 视频的合成引用与可空素材提交加入三分支画面比例，实际发送比例保持 `16:9`，联网 / 审核 true、两份素材原顺序、提示词及本地草稿不变；非法比例新增一项在 runtime / lease / 上传 / dispatch 前拒绝。原上传后契约变化、实际素材 ID、回执未知防重及 SQLite 重开保护仍通过。
- 完整编译 renderer / sandbox preload / 可信 IPC / official service / worker / SQLite 界面探针实际退出 0；新增合成 scalar-union 声明显示为可核对，不改变原四个只读调用，无新增任务、上传或草稿修改。17 张截图绑定摘要，仅实际查看新增 scalar-union 一张。
- 生图 / 上传 / 授权 / 模型 / OAuth 均为替身；隔离探针的真实网络、子进程及外部浏览器调用为 0。不是生产 UI 或真实生成验收。

## 固定证据

| 文件 | SHA-256 |
| --- | --- |
| `test-results/official-scalar-union-red-20261201.json` | `d4ec4ea22012c755e88ab06a7731e3c2d9c19d3235b401f5380130e9e3339232` |
| `test-results/official-scalar-union-targeted-attempt1-20261201.json` | `5c04cf0c4d1019b332fcbfc3abe3d054599391fe701cfa440b9a9ece2d993e4f` |
| `test-results/official-scalar-union-full-attempt1-20261201.json` | `22be4497f6fabd825b83dd831ac2349a6e5da5e4db3c1b6d8b8958ce01843d6a` |
| 唯一编译提交报告 `official-request-contract-2b163e47-cd8c-4132-b5d8-8463765a791a/report.json` | `4d2d9ec414c26bc5f2037f5698d55dfcddedafd39e24f7a1dcaead8443a2e3ee` |
| 唯一 UI 报告 `official-mcp-ui-2de5042e-8a85-4535-abfc-bb4a166ed601/report.json` | `f99c4eabadd2ad4b2f2bea58107759e6652094b504a35eda599a607b3b0e5ea8` |
| 同目录 `official-contract-scalar-union.png` | `a645fb2c0a77a91f7e7a7d8a63842831de9d40efb4b0d3d00592a7ab9090cecb` |

以上两个唯一探针报告记录输入摘要，执行后检查一致；可变报告别名不作为历史包当前证据替代。当前实际安装仍是 `.40`，本修复尚未安装，`.41` 本地包正在验证；没有提交 / 推送 / 发布或新增真实生成。原会话权限、目标一致性、等效直连、关闭外部 Codex 的全流程及其他最终验收门槛不变。
