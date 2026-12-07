# 本地体验版 .45：已打包、同包核验，未安装

2026-12-01 05:03，北京时间。版本 `0.5.0-local.ai-client.45`。本轮完成可交付的本地安装包，没有新改生成参数映射、安装、提交、推送或发布。完整七阶段目标继续 active，约70%的真实验收估计不变；上一轮仅答复进度不算产品进展，本轮有新的完整构建及同包执行证据。

## 本轮交付

安装器：`D:\XinyingPro-LocalBuilds\ai-client-preview-20261201-r45\Xinying-Pro-0.5.0-local.ai-client.45-win-x64.exe`。

把此前已验证但未安装的两项源码修复纳入同一安装包：

- [网页原生生成请求目标保护](WEB_GENERATION_REQUEST_GUARD_20261201.md)：发送前核对实际 POST 的项目、会话与冻结目标，单请求放行；回执只关联确切请求，保护保留到正式编号落盘和页面回读，不改写请求。错误或未知不会重放付费操作。
- [官方事件编号兼容](OFFICIAL_EVENT_ID_ALIASES_20261201.md)：兼容 `data.id`、`data.avp_event_id` 及相同双字段；显式错误或矛盾编号不能被另一字段遮掩。保留原项目、原会话精确回读和未知不重提。

这不是原三条会话偏移的完整根因证明，也不恢复官网会话权限。

## 全新构建与包内证据

三项类型检查、三项编译、全量回归和 NSIS 打包共八步重新执行，均实际退出0，不继承其他版本的通过结果。266个测试文件／5,026项全量通过，失败、待执行及todo均0。保留 renderer 大块体积警告，不改阈值。

冻结1,167项输入；399个编译文件逐项从交付 ASAR 提取并比对摘要。独立 finalizer 再次核对输入、制品、日志退出状态和证据摘要。

包内检查：

1. 五项基础探针：媒体工具、Python、音频、私有导演引擎和音频界面；实际交付EXE／ASAR与隔离副本，不启动生产main。远端接口及确认是合成替身。
2. 内容与生命周期探针：固定模型 `gpt-6.1-sol`、原上下文恢复、防重、Runtime关闭与loopback transport，使用交付模块。
3. 官方服务／共享worker／真实SQLite：请求契约探针、32种创建回执场景（9项accepted、23项needs-human）、6种上传内容保护场景；SQLite关闭重开不重放。所谓创建、上传、授权响应均为隔离合成值。
4. **新增同包原生浏览器串联**：实际交付EXE的Node模式加载ASAR中的adapter／请求保护／worker／SQLite，禁止导入源码dist-electron；浏览器使用交付EXE逐字节一致的隔离宿主副本。复用原五种场景的全部业务断言，仅调整模块／宿主位置及包身份核对：正常接收、过期会话、双请求、未知回执、回读前会话变化。5种均通过，原生点击每场景一次；4个合成POST放行，错误会话0放行，额外重复请求被拦截，未知／错位不重提，SQLite重开保全全部任务。44个包内模块实际加载，宿主正常退出0。

没有新产品UI改动，本轮未重跑整套官方设置页视觉验收，也未声称人工检查全部截图；基础音频界面探针不等于全App视觉验收。

## 保留的一次验证脚本失败

初次 `package-verification-attempt.json` 的基础、内容、官方服务三组均退出0；浏览器组在**业务测试前**的 `readGate` 失败：Electron把物理 `app.asar` 根路径当作归档目录，普通 `fs.readFileSync` 无法读取整份归档用于哈希。

没有改产品或旧验证文件，也没有重打包掩盖失败。新 recovery1 入口仅对本包及既有安装的两个**确切物理ASAR路径**使用 Electron `original-fs` 读字节哈希；其他路径、ASAR内模块解析和业务断言不变。补测浏览器组实际退出0。保留首轮失败记录、stderr及三项已成功的同包检查，在新的 `package-verification-recovery1.json` 明确标记复用来源；不是“四组第一次都通过”。

补测脚本及独立finalizer在产品冻结后新增，其自身摘要另在最终记录中绑定；没有更改原构建的冻结输入。隔离现场、旧包和失败记录均保留，未清理任何历史证据。

## 制品身份

下列记录除浏览器报告位于仓库test-results外，均在D盘上述制品目录。

| 制品／记录 | SHA-256 |
| --- | --- |
| 安装器，317,358,785字节 | `db61318866959b4c0c907fee52cc6eb16b63d3bc80cdbccb0a56f631cc9c3baa` |
| `win-unpacked/心影Pro.exe` | `c01ea400a380a82de8eba1b324cecbd2c189d2de908c646455c7a83d4b8b48e4` |
| `win-unpacked/resources/app.asar` | `01511acd939ea4162364bcd0ea15ac7a18593c736ee053d6ce7ce6fc1716690b` |
| `build-gate.json` | `79a6108b349a0fd4f3c69c2a842f72cb4baf1801522a4625c6e2513e28c47e60` |
| `full-regression.json` | `4f74ce0e456a25cb1ba9384122f12edfa5baf67f62ce27dbc52b428469ed4642` |
| `local-preview-verification.json` | `083dcdc0d6c50da653cdd7cfd0ea5856aab665a61352120cdaf1420cd7906317` |
| `local-preview-final-verification.json` | `4206784ce89c8e274b67a2d88571a003833844afde67c237e20d83066149cc9b` |
| `test-results/web-generation-request-worker-d604aafc-4632-46be-af63-ff102a09e8e8/report.json` | `58b7698c8e4efc918a06f4c587cf5437b0fa37d64945e0f7ae0c598a1942c373` |

本轮 `Get-AuthenticodeSignature` 对安装器及主程序实际均为 `NotSigned`，不是正式签名交付。最后C盘余量11,100,311,552字节，高于既定4GiB保留线；没有降低磁盘门限。

## 实际安装及数据边界

**实际安装仍为 `.44`，没有覆盖或启动 `.45` 的生产main。** 安装EXE摘要仍为 `0c696daa6db346cabb9671e07045a76b8989a9cb59548715f0e34e5a18cfc836`；安装ASAR摘要仍为 `50bae2a02fd346a99f6f635624138be622ddb764da22313200e5216d1c9f48a4`。

没有强退、覆盖草稿、新建安装备份或访问生产浏览器profile／凭据。不能把“验证脚本没修改生产数据”写成本轮重新逐表核对了生产数据库；本轮只读核对的是安装制品摘要。正在运行的旧Pro可能有原有后台同步，不对所有进程声称零网络。

本轮隔离验证没有真实模型调用、上传、Runtime lease或付费生成；没有借外部OAuth、切换项目／会话、重绑历史回执或重提旧任务。

## 官方直连的下一缺口与完整目标

本轮重新阅读 IdeasWork Capability 的身份和契约边界、官方随附 `TEXT2VIDEO.md` 及现有规划／上传实现，没有重复执行此前四份线上元数据读取，也没有执行业务查询。

随附参考明确要求提示词 `prompt + text` 保持原文一致、普通图片 `material_id + cdn_url` 成对、Portrait用 `source_asset_id + cdn_url`；音频还需相应回显信息。现有代码仍以prompt和数字material_id为主。当前线上提交声明和这些补充参考之间的具体接收语义未闭环，不能直接塞入猜测字段、把缩略图身份当正式素材，或静默丢设置换取直连成功。本包没有冒称修好这些映射。

原目标仍是项目 `eca5efb3719144159a1ac9baef612913`、会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404`。历史另外会话中的三条已完成任务不冒充原会话验收，原目标一致性仍0／3。

参数等效的真实官方直连、指定会话真实生成、人物图片／视频审核、生图、关闭外部Codex后的完整独立流程、更多权限与恢复、同条件速度／Token对照、Mac实机／签名公证及最终用户体验仍有缺口。七阶段目标继续active，不因预览包数量或测试数量上调约70%的真实验收估计。
