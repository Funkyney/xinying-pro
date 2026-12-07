# 本地 AI 体验版 .48：素材回显与复用功能合包

2026-12-01。版本 `0.5.0-local.ai-client.48` 已完成本地构建及同包隔离验证，
**尚未安装、没有推送或发布。实际运行仍为 `.47`，原五个进程及启动时间不变。**
本包不是只增加诊断，也不是官方真实生成闭环验收；完整目标仍 active，约 70% 的真实验收估计不变。

## 安装包与实际改动

`D:\XinyingPro-LocalBuilds\ai-client-preview-20261201-r48\Xinying-Pro-0.5.0-local.ai-client.48-win-x64.exe`

- [素材地址和音频回显](OFFICIAL_UPLOADED_MATERIAL_MAPPING_20261201.md)：以精确已上传编号查询并校验 CDN／播放元数据，再填入生成及历史请求；详情失败不丢失已确认上传编号。
- [提示词历史一致性](OFFICIAL_DOCUMENTED_HISTORY_AND_PORTRAIT_20261201.md)：只对正式指定创建 API 按官方独立文档补充相同原文 prompt/text，仍完整校验原始 schema，不增加审核、联网、格式的猜测别名。
- [上传缓存复用](OFFICIAL_UPLOAD_CACHE_RUNTIME_20261201.md)：同身份／项目／内容已确认的素材不再依赖上传组件可用；损坏缓存停止核对，不当作可重新上传的缺失。

功能、路由、文案含义、审核开关、素材顺序及项目／会话保护均保留。
没有关闭审核、改参数或更换项目来取得合成成功。

| 制品 | 字节 | SHA-256 |
| --- | ---: | --- |
| 安装器 | 317,364,806 | `924fb65dc20c4284bc02ea3189446e5ac01c1dba336bb492f5424c8574bcf436` |
| 包内 EXE | 235,570,176 | `4dad31057d1ab61c4f88fbb65a0130dcc9435fc7d2c870b2f3997d7a66e8d8cd` |
| 包内 ASAR | 114,990,822 | `b3a9e12b50499f1ff32683e817f54157f03654cd3b5ea0b42124d4adba737965` |

`Get-AuthenticodeSignature` 实查安装器和 EXE 均为 **NotSigned**；构建日志中的 signing 字样不等于已经取得签名。
目前只供本地体验，没有新的 Mac 制品，也不是正式自动更新发布。

## 全新构建及包内验证

1. 三项类型检查、三项编译、全量回归、NSIS 打包八步重新执行，实际进程均退出 0。
   全量 271 文件／5,195 项通过，失败、pending、todo 均 0；既有 renderer 大块警告保留。
2. 冻结 1,192 项源码／测试／脚本／配置及编译输入；405 项编译内容与实际交付 ASAR 逐项一致。
   构建门禁及独立 finalizer 均核对当前安装 EXE／ASAR 未变，保持 C 盘至少 4 GiB 保留线。
3. 四个成功同包组：基础五项（媒体、Python、音频、私有导演引擎、音频 UI）、内容／生命周期、
   原生网页请求与 worker 五场景、官方设置／提交／恢复的实际 ASAR 界面链路。
   全部使用实际交付 EXE／ASAR，浏览器宿主为 EXE 字节一致的隔离副本；禁止导入源码编译产品模块及启动生产 main。
4. 官方链路经实际 renderer／sandbox preload／可信 IPC／service／共用 worker／SQLite：
   两条合成任务只上传两份素材，第二条在上传组件已不可用时成功复用；保留精确音频回显、素材顺序和原文 prompt/text。
   损坏缓存在新上传、网页兼容或付费意图前停止，retry 0；未知回执不重提；关闭重开数据库保留精确任务、快照和来源事件。
5. 独立 finalizer 实际退出 0；随后只读复核实际执行退出、全部包身份、70 项原生输入、21 张截图摘要，
   并重新从冻结原驱动及受限变换计算实际补测驱动摘要。截图本轮只核对摘要，不声称逐张视觉验收。

### 保留的失败与补测复用范围

首次包内官方 UI 在隐藏窗口的元素截图稳定性等待中超时，退出 1；其 Electron 子进程退出 0
不代表该轮通过。原失败 `package-verification.json`、stderr 和原生尝试
`official-mcp-ui-9a0efeba-35a0-4277-9d66-59018fbca23c` 全部保留。

没有改产品、原冻结 QA 或重打包。补测只让新建隔离宿主在加载后 `showInactive()`，并增加可见状态等待，
原截图超时、业务断言、请求保护和成功边界未放宽。补测实际退出 0，成功原生记录为
`test-results/official-mcp-ui-ef2e2be5-20d3-4fdc-8764-72407842184b/report.json`。

三个已成功组在重验摘要后明确复用，只有官方 UI 组新增执行；不是把四组都说成补测重新执行。
补充 finalizer 只替换证据聚合路径和如实记录自身／复用来源，其余原断言保留。
补充脚本不在原构建冻结内，已单独自绑定。旧独立 history／contract／upload-content 及 native-quit
夹具不在本次四组内，不声称这些夹具被本包重新执行。

## 证据摘要

以下除原生报告外均位于安装包同级目录：

| 证据 | 路径 | SHA-256 |
| --- | --- | --- |
| 本包构建 | `build-gate.json` | `0846f0c9f83c475677aef17a086166233f1c0724053fba9657249529d7fb1475` |
| 本包全量 | `full-regression.json` | `db1f73705da9f9ef2d4c4be1df8ba66d0d1cb77bdce167033bd15944c7d22c36` |
| 官方 UI 补测 | `official-retry1/report.json` | `d556c3ad946e47090c410a48a962bd2113a63e41113a97a264ba1594d2229919` |
| 实际包官方组 | `qa-official-retry1/report.json` | `5bf42549f2ecd18d53618a3705e6d8f4863de9f9664ddfe4d6d84ef2ef057a75` |
| 独立最终复核 | `local-preview-final-verification.json` | `5b8bc9f6524a3cc5f320edcc7840a92c40311b9f1c9e0045650b89e7c8e20aae` |

实际包原生报告摘要 `e0905a163719135f52a57b7c4096a231afc3000f03edfef885ab25d83abaab76`。
补测及独立复核包装分别为 `test-results/r48-official-retry1.mjs`、`test-results/r48-finalize-recovery.mjs`。

结束时原安装 EXE／ASAR 仍与 `.47` 固定摘要相同，PID 14496、30688、33808、85288、127392
及 08:33 原启动时间不变；C 盘余量 17,105,809,408 字节。没有强退、备份、覆盖安装、
读取生产浏览器 profile／凭据或新做生产逐表审计；不把二进制未变说成生产业务本轮重新验收。

## 完整目标仍未通过的部分

原项目／会话真实生成保真仍 0/3；审核／联网／格式的正式等效入口、实际人像 source_asset_id、
真实素材响应与人物审核／生图、关闭外部 Codex 的最终独立流程、同条件速度／Token 对比、
Mac 实机／签名公证及最终用户验收仍未完成。官方上传组件仍有 per-user Runtime／Node 安装前置，
首次使用依赖的独立管理需要继续完善，不能称为同事无外部依赖的最终一体化客户端。

本轮仅按 IdeasWork Capability 的身份／文档边界读取本地官方资料与既有受限观察，
没有新官方元数据／业务查询、真实模型调用、Runtime lease、素材上传或付费生成。
没有借用外部 MCP／CLI 授权、切换身份／项目／会话，或推送发布。

安装仍需先确认当前编辑已保存并正常退出，再重新检查、备份并保留 `.47` 回退链路。
先前仅结束三个旧残留的人工许可已使用，不适用于强制关闭现在运行的 `.47`。
