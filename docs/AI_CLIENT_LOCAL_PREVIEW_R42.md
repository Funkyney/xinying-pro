# 本地体验版 .42：已安装，真实接口声明投影通过

2026-12-01（北京时间）。实际安装 `0.5.0-local.ai-client.42`；不是正式发布。原项目、原会话、模型、设置、素材顺序及历史回执不改变。完整目标仍未完成。

## 本次交付与实际安装

- 本地包目录：`D:\XinyingPro-LocalBuilds\ai-client-preview-20261201-r42-recovery1`。
- `.42-retry1` 三项类型检查、编译、260 文件 / 4,820 项全量通过，但安装器构建网络超时。失败日志和门禁原样保留。
- 确认白名单构建环境未提供缓存位置，本机已有依赖未被使用。两份 NSIS 和一份 7zip 压缩包与 builder 固定校验值一致，在新的 D 盘缓存内重新解压，零网络解析通过。只给这次构建显式缓存路径，不改全局环境、镜像、TLS 或依赖。
- 恢复打包前逐项核对原 1,149 项源码 / 编译输入一致，明确继承此前七步成功检查的原时间、日志及来源，不冒充重新执行。加上恢复脚本共冻结 1,151 项，395 个编译文件与实际 ASAR 一致。安装器构建退出 0。
- 四组同包检查实际退出 0：五项基础探针、包内容、正式回执 / 上传 / 参数契约、实际 ASAR renderer / preload / 可信 IPC / worker / SQLite 界面链路。包含 134 MiB 图片、51 MiB 视频及私有引擎的隔离验证；远端服务、授权、生成均为合成替身，不是官网真实闭环。
- 18 张同步原生官方界面和 8 张音频界面截图绑定摘要，只实际查看新增 exact-union 一张，不声称 26 张均已视觉验收。独立复核首次因手工视觉记录斜杠格式不符失败，保留失败记录；仅纠正记录路径后原断言通过。
- 原 APP 空闲核验后正常退出，未强退；800 项选定受管数据备份（25 delta / 775 base）独立验证，保留 `.41` 回退安装器及 `.18` base。不是完整浏览器 profile 或一键恢复证明。
- 02:27:46 安装器退出 0；已安装 EXE / ASAR 与同包制品一致。关闭后 / 安装未启动 / 启动后三阶段 11 表和三份草稿保留，结果仅观测时间元数据变化，业务载荷一致。独立安装汇总通过，C: 剩余 15,464,529,920 字节。
- 原 API 配置、完整 Seedance20 和授权仍在；稳定原生界面确认原 3 对话、v6 两素材方案和原目标。未发送消息。安装器及 EXE 仍未签名。

备份目录：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-42-delta-20261201-022631-4f682f0a`。必须同时保留 `.18` base；不可将增量当作独立完整备份。

## 原授权下的新真实结果

02:29:51，一次有效的原生只读“检查连接与接口”，原项目 `eca5efb3719144159a1ac9baef612913` / 原会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404` 不变：

```json
{"status":"resolved","declaredFields":["is_draft"]}
```

此前 `.41` 的 `background_color / anyOf-cardinality` 拒绝不再出现。此次真实声明已能投影，不等于完整参数、素材审核、权限或实际提交已通过。

实际六项观察：模型目录声明自动图片审核、联网、mp4 / mov、智能均衡及样片模式；提示词优化未声明支持。正式请求的字面顶层及无条件入口仍仅六项中的样片模式。**没有完整核验每种嵌套参数表达，不能据此声称官方所有接口均不支持其他设置。** 不采用模型默认值、不关闭审核或联网、不改变规格以强行直连。

前后只读审计实际退出 0，11 表、三草稿、权限、26 份既定原件和安装摘要一致；当前未读取凭据或浏览器存储，未换身份、项目或会话，新增真实模型 / 上传 / lease / 生成均 0。检查后回到稳定 AI 导演。

## 固定证据

| 文件 | SHA-256 |
| --- | --- |
| D 盘包 `build-gate.json` | `cbdcb5de0f873f28772d60f7309369b25a6017eaada0ce1c710af80fe13f2951` |
| D 盘包 `local-preview-verification.json` | `174b0d2f4fad3178b811b659814db4bfe2560148fc7672a2958482c8a576248b` |
| D 盘包 `local-preview-final-verification.json` | `68e142acd71bf0a1e049da3576101954f1cfbae2fe2ff625bbb3461a94dd8860` |
| `test-results/install-ai-preview-r42/final-verification.json` | `08c09e573015b536d103a9a1ad1ba464c63cffb9b18f0e563e772d01c824c1fd` |
| `.42` 备份 `manifest.json` | `627ad1c4fe9e902a564fd7e8f672e09888c59169f1462cd96ae53e22ba154b89` |
| `test-results/official-live-r42-refresh-before.json` | `7ca9c3c77931bcf0e8ef8f2c2aa6dfc53a08dcdb23af834a340bca70e548cddf` |
| `test-results/official-live-r42-refresh-after.json` | `93ca5cffc4cea93b075ae86536bcef9cfb4f8cfb1a007f931d5f258b09592f23` |
| 唯一包内 UI `official-mcp-ui-8845f753-fc10-4efb-bbb9-9a3530209e14/report.json` | `84f41f5fbfbea7688dae865aba48859dfa24fbe45b11e67761efcac0245c0525` |

安装器 `9f9d9db935df55c3ebbd40033d76e5240c868df97b1de2feb46cebdef47e30fe`；EXE `0dea955971ed1c9d49fa4bf18a65bfea7a5843050853a7dde934e427d278ccde`；ASAR `83da06896f32eb0d085f528d2b40802cf6f7ec6f6fef7465da68be54b6dd3614`。

原会话权限 / 结果归属、真实等效直连、外部 Codex 关闭后的独立全流程、人物审核 / 生图、权限 / 恢复、同条件性能 / Token 对照、Mac 实机和最终用户验收仍未完成。完整真实验收估计仍约 70%，不因版本或测试数量上调。本次没有提交、推送或发布。
