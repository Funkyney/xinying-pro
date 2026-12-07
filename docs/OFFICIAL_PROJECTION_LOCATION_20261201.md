# 官方属性投影：有界字段与构造定位

2026-12-01。针对实际安装 `.39` 仍返回 `opaque-property` 而无法定位字段的证据。本次仅补充诊断，尚未安装；不能把合成 `image / anyOf` 案例当作官网真实根因。

## 改动与不变项

- 原 `opaque-property` 诊断新增固定公开请求字段枚举，以及条件分支、allOf 作用域、tuple 作用域、anyOf / oneOf 分支数或分支简化失败的有限构造枚举。
- 字段仅来自已有固定公开白名单；私有外层字段不输出。通过引用追踪时只报告原请求位置的公开外层字段，不报告引用名、定义名、路径、值或嵌套同名字段。
- UI 通过原可信 IPC / 设置检查显示两项有限信息，不回传原始 schema、引用 URL、上游任意错误或凭据。
- 不改变任何原允许 / 拒绝条件，不选择条件分支、不套默认值、不重写请求。正式完整原始契约校验、素材身份、付费检查点及回执防重保持原样。
- 检查仍为原四个只读合成调用，无新增调用；任务 / 上传 / 本地草稿前后相同。夹具中的 OAuth / 模型 / 上传 / 回执均为替身。

## 验证

- 新测试在旧实现产生 14 项有效失败，红基线保留；之后补充边界矩阵。定向 6 文件 / 172 项通过。
- 三项类型检查、完整构建通过；保留原 renderer 大块警告，未调阈值。
- 全量 258 文件 / **4,789 项通过**，失败 / pending / todo 均 0。
- 编译 service / worker / 实际隔离 SQLite 契约探针保留 12 次合成 dispatch、11 次确认及上传后拒绝 / 未知回执防重等断言；真实网络和子进程 0。
- 编译 renderer / sandbox preload / 可信 IPC / official service / worker / SQLite UI 探针通过并实际退出 0，重开 SQLite 核对通过。新增 `opaque-field` 场景逐字核对 `image / anyOf-branches`、私有定义不泄露和原四个只读调用 / 无新上传生成。
- 报告绑定 16 张截图；仅实际查看新增 `official-contract-opaque-field.png` 一张，显示新字段 / 构造与“未能安全核对”，不声称其余 15 张都已视觉验收。

## 证据

| 文件 | SHA-256 |
| --- | --- |
| `test-results/official-projection-location-red-20261201.json` | `40681572779b36a04a8fc00582e1599f205963b4313938327ce98f642537ff55` |
| `test-results/official-projection-location-targeted-20261201.json` | `6a4c8ba42192eec8634cf9b157ab5d282b46600275050fa18023a82e2d76b7d2` |
| `test-results/official-projection-location-full-20261201.json` | `2fb7e61fc5e6531822df45da2d006f02e9aec685cb9476586b0333c8d7d3dbb6` |
| `test-results/official-mcp-ui-62701de5-45da-4e7c-abaa-b3426a60b106/report.json` | `653ff58a1cc520674e9654caa466f4b005bce4695a98472bc238849f0c8df338` |
| 同目录 `official-contract-opaque-field.png` | `e59e6c05aaf24e29eca5c0724621db1b892b9532bd453b0256266f9c30c8cf0e` |

原安装 `.39` 的只读检查前后业务 / 草稿 / 权限 / 26 原件 / 安装哈希一致，见 [实际安装与观察](AI_CLIENT_LOCAL_PREVIEW_R39.md)。没有切换身份 / 项目 / 会话，没有真实模型调用、上传、lease、付费生成、提交 / 推送 / 发布。

下一步将有界诊断纳入已验证的本地安装包，再用 Pro 原授权读取实际字段与构造。原会话权限、官网等效直连、关闭外部 Codex 的独立完整流程、人物审核 / 生图、权限 / 恢复、性能对照和 Mac 实机等最终门槛不变，整体仍约 70% 真实验收估计。
