# 心影Pro 本地 AI 体验版 .7

2026-11-29，已在本机备份、安装并启动。不得把本页视为完整七阶段完成、正式版本或发布记录。未提交／推送／发布，更新入口继续按预览版本禁用。

## 本轮改动

`get_generation_context` 现在附带所查模型的本地工作台菜单，允许模型根据用户指令调整方案，不再把工作台当前选中值误当成唯一可选项。默认跟随已存方案模型，无方案时跟随工作台；`modelName` 只读查询另一模型，不切换项目、会话或草稿。

完整模型目录改为 `includeModels:true` 按需返回，普通上下文不重复携带。未知模型返回 `settings:null`，不降级；图片菜单不包含视频时长、格式或声音。保留完整提示词、素材顺序、绑定目标、版本冲突校验和原生付费确认。菜单仍明确是本地预设，不是实时官方能力；正式提交重查官方契约。

## 失败与修正证据

未安装的 `.6` 虽然打包退出0，但同包导演探针在 `modelBytes < fullLocalBytes` 断言失败：每次发送完整模型目录抵消了去重收益。保留 `test-results/ai-client-preview-20261129-r6/verification-3zIy5j/manifest.json` 及失败包，未覆盖、未安装，也未放宽断言。

修正后新增短提示词、无素材的方案回归及按需目录／严格参数测试。六文件171项定向测试、类型检查和构建通过。真实私有引擎＋隔离模型/生成替身的完整导演脚本退出0，实际收到的上下文4,580字节，对应完整本地快照5,256字节；完整方案及工作台不变。这里是UTF-8字节，不是Token、费用或速度倍数。证据 `test-results/ai-conversation-generation-1c8af98c-3a17-4878-bc6c-1debd1490727/attempt.json`。

## 包和边界

新包 `test-results/ai-client-preview-20261129-r7/Xinying-Pro-0.5.0-local.ai-client.7-win-x64.exe`，builder退出0、publish=never。五份相关编译模块与ASAR逐字节一致：generation-plan、tool-server、model-profiles、api-bridge、app-updater。实际EXE签名状态 `NotSigned`；Windows数字ProductVersion为0.5.0.0，不能区分预览后缀。

全量218文件／3700项：3699通过、1项既有511同级目录搜索超过默认5秒；该文件不改断言／超时独立复跑24项全过。这不是“全量一次全绿”。同包五探针全部退出0，证据 `test-results/ai-client-preview-20261129-r7/verification-p4dbfv/manifest.json`，媒体、Python、音轨、导演和8张包内界面截图，服务与生成使用隔离替身，未加载生产主入口／用户凭据。

安装器SHA-256 `64bba9e98a657baf4a7874d5839a169e3f862f5150459e86008ca36d4ad56626`；包内EXE `9e6c762c7476f7b801356104603594b254ada22d63f97718db740a967bdc1276`；ASAR `ee4baaea7ba09800f5d2766d44b4dcecbd164144a57d51fe3c27eee4cc6d8f06`。

## 本机备份、安装和启动

本次按用户已授权的本地体验版及自主决策要求执行，先核对无待提交任务、AI运行/流式回复/未发送草稿，正常菜单Exit退出，不强退。

- 备份 `C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-7-20261129-214944-57b3167e`：771份托管资料＋823份旧程序，15,032,378,524字节，逐文件摘要相同、源清单未变。清单摘要 `efc943897fa7198fe5671054113e8d7b52e3a8b218ed31ef5b873a1a5087eae7`。私有ACL，数据库加密项不解密；归档未另加密，不可公开。不含浏览器配置/凭据、renderer local/session storage、外部素材或私有引擎配置，不是完整profile或自动恢复。
- NSIS安装器PID92636退出0，安装EXE/ASAR与已验包相同，启动前原数据库摘要不变、771份托管文件存在且大小相同；未又算全部媒体摘要。记录 `test-results/install-ai-preview-r7/installation-record.json`。
- 只读数据库完整性ok，项目13/任务210/参考20/共享144/人像29/结果5108；AI对话2、消息10、方案1、生成提交0，安装前后数量一致。
- 初次后台隐藏启动无可操作窗口，未强退。发送本地CDP Browser.close后连接断开（未收到关闭确认，命令报错），随后确认全部Pro进程已退出，数据库仍完整、数量不变。按交互窗口方式重新启动PID84560，实际可见，版本`.7`、预览更新禁用、心影已连接，原2份AI对话、方案v1和自动Seedance20均恢复。此项是启动操作纠正，不冒充完整崩溃恢复验收。

## 安装版真实菜单驱动验证

完整Seedance20源和副本再次核对：202文件/48目录、19,914,054字节，全量相同，清单摘要仍为 `a1bf646e7268dfc4cb216d566f2392784bd5bbdf6688e06de047e2dc412a09bd`，未运行其脚本。

实际`.7`同一测试对话按指令只读上下文再保存一次，把方案改为6秒/4:3，提示词只替换指定开头，其他逐字保留，无素材/数量1。没有向模型手动补充可用范围。实际UI与受限只读SQLite对照备份均证实：v1→v2、完整manifest只有所要求的提示词/时长/比例变化，target一致；全部本地项目草稿与有序参考记录仍相同，新增任务0、生成提交0。

本轮12.103秒，固定模型`gpt-6.1-sol`，3次请求全部完成，失败/停止/未知/待结束均0；get_generation_context和save_generation_plan各1次成功（7ms/30ms）。服务返回输入118,596/输出379 Token，其中缓存输入111,029，3/3有完整用量。无技能重读、工作区读取、上传或生成。这不是账单验证、模型权重鉴定或等条件新旧性能对照。真实记录也追加到 `AI_SEEDANCE_LIVE_SMOKE_20261129.md`。

当前程序已留在AI导演测试对话及v2方案，输入框为空。真实媒体文件创作、官网上传审核/回执、成片回收、性能对照、完整恢复及macOS等仍未完成。
