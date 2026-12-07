# 本地 AI 体验包 .35：四项增量整合与同包验证

后续状态：**本包已于21:26:10实际安装，21:29完成安装后核对**，详见文末“后续实际安装”。下文“尚未安装”保留为21:19打包结束时的历史状态，不代表当前安装状态。

2026-11-30 21:19（Asia/Shanghai）。本地 Windows 包已构建并完成同包隔离验证，**尚未安装、未发布**。当前实际安装仍是 `.34`；21:18:54确认其5个原进程仍在运行，没有关闭、强退或覆盖，也没有新增安装备份。

## 本包整合

- [AI引擎状态同步](AI_ENGINE_STATUS_SYNC_20261130.md)：冷启动能力发现、空闲退出及重新启动后更新界面，不轮询或覆盖未发送草稿。
- [停止后的迟到工作区结果隔离](AI_WORKSPACE_STOP_VIEW_20261130.md)：停止的读取、搜索、目录切换及审计不能被迟到回复重新打开；已完成的文件操作回执仍保留。
- [拖入目录作为本地工作区](AI_WORKSPACE_DROP_20261130.md)：原生路径只暂存，显式应用才走可信校验和授权；不自动扩大云端或平台上传权限。
- [官方上传内容一致性](OFFICIAL_UPLOAD_CONTENT_FIDELITY_20261130.md)：准备后／上传后核验本地快照，异常保留素材编号，不污染缓存、不生成、不自动重传。

保留现有工作台、Skill、结果、原目标及历史回执行为，没有修改生产API／授权／项目／会话，没有追加付费生成。

## 制品身份

安装包：`D:\XinyingPro-LocalBuilds\ai-client-preview-20261130-r35\Xinying-Pro-0.5.0-local.ai-client.35-win-x64.exe`，317,335,626字节。构建使用 `--publish never`，退出0；包版本 `0.5.0-local.ai-client.35`，未改工作区 `package.json` 的版本。

| 制品 | SHA-256 |
| --- | --- |
| 安装器 | `149ca79c803ef400ee4a746f17d1fc9741ab74374ca8039902331e48d28d392f` |
| 同包EXE | `6c0f4ba9314c92d6ca4e84b7359507e440e5f21a2e1558c762d2f976101e37ee` |
| 同包ASAR | `01968c2a128449ac6cea7d62ed1f395b50d98865de3cfc8ab5afb5295ed5cac9` |

实际 Authenticode 检查：安装器和EXE均 **NotSigned**。构建日志中的 signtool 文案不代表有效签名。不是正式自动更新发布或Mac包。

## 同包检查

沿用上轮已通过的类型检查、完整构建及最终253文件／4,492项全量回归；打包前再核对原报告摘要、全部src/tests修改时间和上传探针22项输入，没有修改产品源码后沿用旧全量。冻结1,124项源码、测试、编译及构建输入；打包完成和最终汇总时全部重核一致。实际ASAR中391个编译文件与冻结输入逐字节相同。

所有下列报告绑定上面同一安装器／EXE／ASAR：

1. 媒体、Python、私有引擎/音频、合成导演流程、音频UI五项退出0。私有引擎实际启动，服务为合成替身，无付费模型调用。
2. 固定模型 `gpt-6.1-sol`、官方上下文恢复、运行时退出、原生子进程关闭及真实本机loopback HTTP/SSE通过；不是生产OAuth或平台操作。
3. 交付EXE的Node模式／实际ASAR／共用worker／真实SQLite，十项创建回执及六项上传内容场景通过；关闭重开后不重放。
4. 同包文件服务在真实C: NTFS和D: exFAT上完成五项复制／移动／重命名，内容摘要一致，相同requestId与SQLite重开不重放。授权及确认是合成替身，仅作用于新建测试文件，不是生产权限UI或回收站验收。
5. 18张共134MiB图片及51MiB单视频，本地路径交接、全字节和顺序、提示词保留；选择回执丢失不重复选择，不退回大体积数据传输。DOM、审核及平台回执为合成，无真实上传或生成。
6. 实际包内renderer／sandbox preload／可信IPC／共用AI服务和工作区／真实SQLite重开，验证状态同步三项、停止六项、目录拖入六项。使用逐字节相同的临时EXE副本，只给该副本设置隔离测试入口；依赖明确从交付ASAR导入并记录，禁止导入工作区编译模块和生产main。
7. 同包历史错误目标UI四张截图及SQLite重开通过：web／official两类错误会话不会显示完整成功，也不能继续剩余批次；原记录保留。

状态探针仅1次初始状态IPC读取，后续为事件；两次合成发送，无真实模型调用。目录拖入是Chromium原生文件协议，不是Explorer／Finder鼠标实操；三个权限对话的决定为合成，实际可信IPC验证、目录读取和SQLite落盘正常执行。

## 证据索引

统一汇总：`D:\XinyingPro-LocalBuilds\ai-client-preview-20261130-r35\local-preview-verification.json`，SHA-256 **`65a3f43f6f8cda58cf4576c078bc11a4780799a8ecf0e36ee3611584682ae51a`**。包含11项报告、精确制品身份及5张已实际查看的最终截图。

包目录下报告：

- `verification-TE4s7l/manifest.json`：五项基础探针。
- `content-bf5b8bcc-745b-44b4-b3fb-1f52ee6d297f/report.json`：包内容／运行时／上下文与loopback。
- `receipt-c19f34f8-a6d2-40fe-b6f5-d1f51ed97468/report.json`：十项正式回执。
- `upload-content-3960b252-51c0-4e97-a2e2-fc6863a0c5df/report.json`：六项上传内容。
- `volume-G8l40C/evidence/report.json`：五项跨盘操作。
- `upload-050f590a-b1dc-42c6-9c98-eb6dab9ed8f6/report.json`：134MiB／51MiB交接。

仓库 `test-results/` 下同包界面报告：

- `ai-status-sync-ui-278e21c5-7fe0-4877-982b-f67e7813aa62/report.json`，SHA-256 `040dfa87417d5e60d6ec8c4ccd61eb027c056a5fe9921dc228a271dbb0b0c187`。
- `ai-workspace-stop-ui-c3b63e81-ac4f-4a57-9acb-313014ab99de/report.json`，SHA-256 `a9677ed01d6f6ad68f9c3161c5ba35cd25386949bc0d9a7394d64b74b1c3d9b9`。
- `ai-workspace-drop-ui-cb9584f2-cf8e-46f5-994d-59a9947ccf78/report.json`，SHA-256 `7a722954928e768aa914cbf54aa11d858de0418367d5686f1a1087c26e40bd96`。
- `generation-receipt-target-eb254329-6282-4aee-b884-0eca21e91a68/report.json`，SHA-256 `df4d81b20f3447e213289e952372bf2cab83cd7292800f9c92c712797528eb43`。

初次状态与拖入UI失败在Playwright截图环节超时；没有降低超时或功能断言，改用Electron原生截图。中间原生截图仍可能是上一个合成帧／弹出菜单，最终先确认菜单已关闭，再等待字体及两次绘制帧，然后截图；最终浅／深色、拖放高亮及无横向溢出均已查看。失败和中间报告、临时profile、验证器各版本全部保留，没有把它们当作最终视觉证据。

汇总器初次误把停止报告字段当成 `draftsPreserved`，原脚本以 `finalize-ai-preview-r35-first.cjs` 保留。按实际schema分别核验停止报告的 `conversationGrantAndDraftUnchanged` 及另外两份的 `draftsPreserved` 后通过，没有改产品断言或原报告。

## 尚未安装和剩余门槛

21:18:39最终汇总重新确认生产EXE／ASAR仍与已安装.34相同（`f4adc27…`／`6da61ae…`）。随后进程复核仍是原5个.34进程，没有强退、启动生产main、操作生产profile或创建声称已安装的新备份。本轮探针不读真实凭据、不改变生产任务；原APP自身可能后台同步，不能将探针的零真实调用描述为整台机器零网络。

安装仍须正常保存退出、检查任务、备份受管数据并执行安装后数据核对；当前不在运行中覆盖。继续保留[.34安装包及回退依据](AI_CLIENT_LOCAL_PREVIEW_R34.md)和历史备份，不自动还原或清理。最终C盘余量27,188,113,408字节，高于未降低的4GiB保留线。

仍缺原会话合法访问及会话一致性、等效官方MCP真实生成、人物审核／生图、外部Codex实际关闭后的独立完整流程、全部真实权限／恢复组合、同条件性能对照及Mac实机安装／签名公证。**本地包验证不等于这些门槛通过**；完整七阶段目标未完成，约70%真实验收估计不因包数增加而提高。未提交、推送或发布。

## 后续实际安装（21:29更新）

本包于 **21:26:10（北京时间）实际安装**，安装器退出0；不是重新打包、发布或只修改版本号。安装前复核原.34空闲，AI执行、流式消息及待提交任务均为0，当前聊天输入为空；正常窗口退出经过既有草稿保存及资源释放屏障，随后确认Pro及其受管引擎已退出，没有强退或在运行中覆盖。原有平台running任务未取消、修改或重放。

安装前重新核对统一证据、11份报告、截图及1,124项冻结输入。最初ReviewOnly因重复路径替换锚点停止，尚未备份或启动安装器；去掉重复替换后才执行。安装备份及校验覆盖800项选定受管文件，安装后、首次启动前仍全部逐字节相同。EXE／ASAR与本页已验证制品一致（`6c0f4ba…`／`01968c2…`），实际文件版本`.35`。签名检查仍为`NotSigned`。

备份目录：

`C:\Users\liam\AppData\Local\XinyingPro-LocalBackups\before-ai-client-35-delta-20261130-212456-124507f4`

增量及.34回退安装器共442,254,525字节；ACL关闭继承，仅保留当前用户、SYSTEM和管理员三条访问规则。该备份是**选定受管数据，不是完整profile／浏览器凭据备份**，依赖基础备份`before-ai-client-18-20261130-082032-82760e34`，二者均须保留，不自动还原。增量清单SHA-256：`e4ab319d8a7dc40f79a925bd1202720fc8fa06e7baf7dd720d961374afbf9804`。

关闭、安装后未启动、正常可见启动后三阶段只读SQLite复核通过：11张业务表的数量、原始业务哈希、生成方案与提交记录一致，三份草稿长度0／0／36且版本、内容摘要均相同；结果只有`last_seen_at`观测元数据变化，结果业务内容不变。未查询设置或真实凭据。不是以备份哈希相同推断聊天恢复，而是启动后再次独立比较。

21:26:34正常可见启动主进程77528，实际主窗口“更多”显示`v0.5.0-local.ai-client.35`，心影连接自动恢复；通过正常导航回到AI导演，看到原3个对话、原方案版本6、两张有序素材和原“回执目标不一致”保护性停止状态。只核对，不点击生成／重提、不更换身份或目标；没有新增模型调用、上传审核或付费生成。正常启动可产生原有只读后台同步，不能据此宣称整机零网络。Computer Use技能仅用于观察实际窗口及语义导航／正常退出，不操作API设置或授权对话。

安装后独立汇总：`test-results/install-ai-preview-r35/final-verification.json`，SHA-256 **`bf8f47f9d67240625a1be0328b0c874a35a7516dedd70e0b364bb2355b37f2eb`**。该汇总重新验证安装制品、备份清单、三阶段业务表／草稿、基础备份依赖及4GiB磁盘保留线；结束C盘余量26,813,394,944字节。未删除历史证据或备份。

| 仓库内安装证据 | SHA-256 |
| --- | --- |
| `test-results/install-ai-preview-r35/installation-record.json` | `82231400014c9da00f74c1a476ff2bb572bac37c9a0b9907000e7243ae1c5f2e` |
| `test-results/ai-preview-r35-preclose.json` | `865052bd871228dc2e7ce6cbc112cfabb84d3939c66ee0f7f3607e35052b6ef1` |
| `test-results/ai-preview-r35-closed.json` | `3983ac81abfc5ceca129ff4ed403719a1e2ad7d44b8f53fc313b3ac6118e7f5e` |
| `test-results/ai-preview-r35-prelaunch.json` | `657a4f54311f2b68a7b27197e74356779aa2872d666fc291bf83ec352144a61f` |
| `test-results/ai-preview-r35-postlaunch.json` | `8d28d31485a8335cb578522a63be62d0eda6a1672c609c59784b8284f2b4ebb8` |

安装核对脚本首轮汇总前发现人工抄录的安装记录摘要不正确，原命令／失败记录保留；读取实际安装记录摘要并修正后才成功写出独立汇总，未修改安装记录或放宽业务比较。原打包gate与统一索引保持原文，不覆盖其当时“未安装”的历史状态。

本次仅完成本地实际安装与数据保全核对；不把合成契约／权限夹具当成官网／原生权限验收。原会话权限、官方等效直连、人物审核／生图、外部Codex实际关闭、Mac等门槛仍未通过；约70%完整真实验收估计不变，仍未提交／推送／发布。
