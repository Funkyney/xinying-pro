# 本地体验版 .39：安装完成，真实接口适配仍未通过

2026-12-01（北京时间）。当前实际安装 `0.5.0-local.ai-client.39`；未提交、推送或发布，完整目标未完成。

## 同包验证与安装

- 三项类型检查、完整编译、257 文件 / 4,772 项全量通过，失败 / pending / todo 均 0。
- 1,146 项冻结输入、395 个编译文件与 ASAR 逐字节核对；四组实际子进程检查均退出 0。
- 同包基础、指定模型运行时 / 传输、契约 / 回执 / 上传，以及实际 ASAR renderer / preload / 可信 IPC / worker / SQLite 隔离链路通过。远端、上传、模型及回执均为替身，不是官网真实生成验收。
- 15 张官方界面原生截图使用仅夹具存在的 16px 标记核对合成帧，连同音频界面共 23 张截图绑定哈希；实际查看 3 张，不声称全部视觉验收。此前包装脚本替换锚点计数错误保留，只修正测试包装器后在相同制品重验。
- 正常 File → Exit 退出 .38，未强退、取消或重放任务。备份 800 项选定受管文件（25 delta / 775 base），安装器实际退出 0；独立重验 800 项已存备份哈希。
- 关闭后、安装后未启动、正常启动后三阶段，11 张业务表和三份草稿保留；结果仅观测时间元数据变化，业务数据不变。实际窗口版本、已安装 EXE / ASAR 与验收制品一致。不是完整浏览器 profile 备份，也不声称一键还原。
- 首次按隐藏方式启动导致窗口不可见；随后正常启动调用已有单实例唤醒行为，未重启原进程。此经过保留在安装记录中。

制品目录：`D:\XinyingPro-LocalBuilds\ai-client-preview-20261201-r39`。

备份：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-39-delta-20261201-005010-2ff1f445`。

必须保留 base：`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-18-20261130-082032-82760e34`。

## 实际只读检查：没有解决线上适配

00:57:40，在 Pro 自己的原授权、原项目 `eca5efb3719144159a1ac9baef612913`、原会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404` 中，正常“检查连接与接口”返回：

- 字面顶层六项中仍仅声明 `is_draft`。
- 完整无条件入口仍为 `unresolved / opaque-property`：字段包含尚不能无歧义投影的引用或组合。
- 尚不能识别具体字段或构造；**.39 的属性兼容改动未证明能解决真实官网问题**。不能据此声称官网不支持、猜测 pattern 故障或放宽正式校验。
- 当前模型 `doubao-seedance-2-5-260628:reference2video` 声明支持自动图片审核、联网、mp4 / mov、智能均衡、样片，不支持提示词优化；六项提交入口均未能安全核对。未套用默认值。
- 之前一次输入发生在滚动未稳定时，没有出现检查启动或结果；待滚动稳定后一次有效检查取得上述结果，不以旧界面文字冒充新检查。
- 正常返回原 AI 导演，3 个对话、版本 6、两图顺序、数量 3 和回执目标不一致保护保留。没有采用偏移会话、恢复 / 重绑或重提。
- 前后只读审计实际退出 0：11 表业务、三草稿、工作区权限、26 份指定原件及安装摘要一致。没有读取凭据或浏览器存储，没有借用外部 MCP 默认身份。
- 本次模型调用、素材上传、lease、付费生成均 0。

## 证据摘要

| 文件 | SHA-256 |
| --- | --- |
| D 盘 `.39/build-gate.json` | `983ac807dc1bc3ddb5539e3bfee1b233230a1bce29271e8df8b8d66b9fbdfa28` |
| D 盘 `.39/local-preview-final-verification.json` | `2ff0334d9ee4ad99140a079ee267966fb12a349deed94b960cd22f09a7c0b075` |
| `test-results/install-ai-preview-r39/final-verification.json` | `ec632ab8eb476c666fc5fc1eebd5f22235a1157e1db8cbc2b8b72ee5e4cef7c4` |
| `test-results/official-live-r39-refresh-before.json` | `efa2888270f17fce8d971260cc9f79b25e0c6a3a0de320a8d0ce5baf8314bc1b` |
| `test-results/official-live-r39-refresh-after.json` | `997420dbd0c12d719420e0150eba5675312e923628e0b96711a98147e723bb39` |
| `test-results/official-live-r39-observation.json` | `fe6c01ab894f27f096af30154da98ea9de0fa8db6805f917949b41b8f4706485` |

上表最后一项是有限 UI 人工转录，不是原始 schema。安装器摘要 `57162707a1b6deb299bf63f93e68bfa46135046f3c029d741b7b26508a41df3a`；EXE `fda88acf54ba427c30048c0729ed18bfdcd998b555c9b9923ab14876fc2662a4`；ASAR `bf9dc4234f35f5e343e9887629afc197dabc03baed0c5de2f33c67dd5f69f029`。

## 下一步与剩余门槛

仅增加固定公开字段 / 失败构造枚举诊断，不输出任意字段、路径、引用 URL、私有值或完整 schema；不放宽原有规划和完整原始请求校验。先定位真实失败点，再实现有证据的等效适配。

原会话权限与保真、官方等效直连、关闭外部 Codex 的完整独立流程、人物审核 / 生图、真实权限 / 恢复覆盖、同条件性能 / Token 对照、Mac 实机 / 签名公证及最终用户验收仍未完成。真实验收估计仍约 70%，不能因测试数或版本数上调。
