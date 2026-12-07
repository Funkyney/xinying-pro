# .47 实机正常退出／重开与官方素材声明实查

2026-12-01 08:37（北京时间）。上一轮已授权清理旧残留并实际安装`.47`，属于progress。
本轮完成新的**实际安装版正常退出／重开**和**原授权下有限官方元数据**证据；没有修改产品源码或重打包。
七阶段完整目标仍未完成，约70%的真实验收估计不因一项检查通过而上调。

## 正常退出不再只用隔离测试证明

先通过本地只读IPC／固定编辑字段确认原对话、草稿、335字提示词、两份素材顺序、数量3、
方案v6及原项目／会话未变、无未保存输入；真实SQLite审计确认11表完整性ok，
活跃AI、streaming和queued/submitting均0。

随后**只调用一次**已安装renderer的`window.xinying.lifecycle.requestQuit()`，
没有使用renderer `window.close()`、CDP Browser.close、force、taskkill或Stop-Process。
观察到CDP连接关闭；再以独立进程查询确认Pro及其私有引擎进程全部消失，旧main108008不再存在。
原main不是本观察器的子进程，**没有其实际退出码**，不能称为“main退出0”；
207ms只是CDP断连观察时长，不是全流程性能测量。

重新启动同一安装EXE，实际主窗口打开；经原生可访问导航回到AI导演后，原编辑器全部断言通过。
退出后及重开后的11表业务／草稿与退出前相同，结果业务内容不变，仅正常后台同步可更新观测时间。
这是一次实际正常退出成功，**不是`.44`旧drain异常的完整根因证明**，也不是全部退出故障组合验收。

Computer Use首次点击因geometry不可用拒绝，未视为成功；重新绑定实际窗口、激活并刷新后才重试。
此为UI辅助工具观察失败，不是产品数据或生成失败。没有修改任何原断言来规避问题。

## 原授权素材声明：从未实查变为已实查

使用Pro自己的既有官方连接和原项目`eca5efb3719144159a1ac9baef612913`／
原会话`46d72684-a5eb-42e9-9a5d-bf4e41fa3404`，只调用现有可信IPC的能力目录及选定文档读取。
IdeasWork Capability技能约束了不借用外部身份、不初始化或切换项目／会话、不取lease的边界。

本轮实际读取一次当前目录（101个可见标识，不是全平台清单）和两份文档：

| 接口 | 新的实际声明观察 | 仍不能据此认定 |
| --- | --- | --- |
| `material_detail` | 请求`material_id`；响应`data.material_id: integer`、`data.cdn_url: string`、`data.source_info: object` | 还没有执行该查询，不是实际素材返回值／完整语义或人像资产映射证明 |
| `t2v_session_task_create` | 图／首尾帧／视频分支可见`material_id`、`cdn_url`、`source_asset_id`、`portrait_id`；音频可见`material_id`、`cdn_url`、`source_info` | 分支出现不代表任意组合必定合法，不证明自动审核／联网／格式入口等效 |

当前无条件根投影仍未声明`text`、`auto_portrait_audit`、`web_search`、`output_format`。
创建响应的有限schema观察返回`unresolved/unsupported-keyword`，不能解释成运行时不返回回执。
结合官方随附TEXT2VIDEO参考，下一步素材工作是核实完整详情契约并实现精确ID绑定的CDN／播放元数据映射；
不能继续把只有materialId当成完整历史回显，也不能把角色缩略图或任意嵌套字段当成资产信息。
没有更改正式生成路由、原参数或上传缓存，没有声称已经修复素材映射或跑通等效官方直连。

元数据前后受限只读审计的子进程均实际退出0：11表业务、三草稿、权限、26份指定原件、安装EXE／ASAR摘要均未变。
没有读取设置值、凭据、Cookie、浏览器配置或枚举生产profile。APP正常后台只读同步可能运行，不能说零网络。

## 证据

- 正常退出请求：`test-results/r47-installed-lifecycle-attempt.json`。
- 实际进程消失：`test-results/r47-installed-lifecycle-closed-processes.json`。
- 重开后的编辑器：`test-results/r47-installed-lifecycle-reopened-ui.json`。
- 新真实素材声明：`test-results/official-live-r47-media-observation.json`。
- 独立复核：`test-results/r47-installed-lifecycle-live-final.json`，SHA-256
  `937179f2539a538bc86e65d1a539295e92a757341dca309053c8d8ba997341c1`，实际执行退出0。

独立复核核对全部引用摘要、安装内容、退出／重开保全、有限字段和原授权范围。
本轮没有新增真实模型、业务API查询、上传、Runtime lease或付费生成；没有身份／目标变更、提交推送发布。
原会话生成保真仍0/3，等效直连、人物审核与生图、外部Codex关闭的完整最终场景、同条件性能和Mac等缺口继续保留。
