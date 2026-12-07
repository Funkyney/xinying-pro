# .46 安装交接受阻：窗口关闭不等于进程退出

2026-12-01 06:24后续：含可信退出入口／具名资源收尾的[`.47`本地包](AI_CLIENT_LOCAL_PREVIEW_R47.md)已完成同包核验，仍未安装。原main112140和两子进程32676／68508仍在；没有新的人工强退许可，不重复退出、覆盖或借用其他身份推进。后续需重新取得关闭及备份证据，不能将本篇旧预检或包内合成测试当作安装完成。

2026-12-01 06:00，北京时间。**实际仍 `.44`；`.46` 未安装，安装器未启动、未创建本轮安装备份，没有强退或推送发布。** 完整目标继续 active，约70%真实验收估计不变。

## 已验证与失败现场

`test-results/r46-ui-install-before.json`：安装前通过 Pro 本地只读 IPC 和固定编辑控件核对，原导演对话、335字提示词、两份素材及顺序、数量3均与持久方案v6一致；没有未保存修改。官方绑定保持原项目 `eca5efb3719144159a1ac9baef612913`／原会话 `46d72684-a5eb-42e9-9a5d-bf4e41fa3404`。全局只读 SQLite 检查的活跃AI执行、流式消息、queued/submitting任务均0；已有35条平台running任务未取消、未重提。

预检脚本第一次误将公开 `remoteProjectId` 写成 `projectId`，断言失败、未关闭窗口；只修正测试投影。原脚本摘要及失败原因保留在 `r46-ui-install-preflight-attempt1.md`，未改产品或绑定。

随后安装自动化使用 renderer `window.close()`，错误地把主页面close事件当作正常窗口退出。原窗口销毁，但旧main112140及子进程32676／68508仍在。`install-ai-preview-r46.ps1` 的进程门禁拒绝覆盖，发生在复制备份和执行安装器之前。原生窗口确实显示“后台资源尚未确认释放”，用Computer Use读取并仅确认了该信息提示，没有批准权限或强退。

## 隔离复现改变了后续操作

使用独立新建profile、合成drain失败、真实Electron43.4.1与编译退出协调器，不读生产main或用户profile：

| 关闭路径 | 结果 |
| --- | --- |
| 原生 `BrowserWindow.close()` | native close事件1，失败后窗口保留 |
| renderer `window.close()` | native close事件0，窗口销毁；复现保护被绕过 |
| CDP `Browser.close` | before-quit事件1，失败后窗口保留；未跳过退出协调器 |

证据分别为 `test-results/r46-quit-native-ccTItZ/report.json`、`r46-quit-renderer-PwQRsq/report.json`、`r46-cdp-quit-boBRyt/report.json`。两个原生探针和修正后的CDP父进程均实际退出0。首次CDP探针父进程因等待被取消退出时不会回复的命令而退出13；子进程报告保留在 `r46-cdp-quit-gigh3G`，只修复观察器等待对象。另一次实际重试前使用了Browser不存在的waitForEvent，未发送退出命令；原命令失败保留。

改用已验证会经过退出协调器的CDP正常退出请求后，`.44`仍再次报告资源未释放、原三进程保留。**这证明不能安全安装；尚未取得真实drain异常的具体资源／根因，不把合成复现当作它的根因证明。** 不再重复退出或尝试其他绕过通道。

## 数据与安装身份保全

`test-results/ai-preview-r46-after-failed-close.json` 的只读审计实际退出0，与关闭尝试后的首次基线逐项比较：11张业务表的全部行摘要、三份导演草稿、结果业务内容及结果观测时间均一致；integrity_check为ok，所有活跃AI／streaming／queued-submitting仍0。它不是新版本安装后验收，也不是全部profile备份。

结束只读身份核对：

- 实际版本 `0.5.0-local.ai-client.44`。
- EXE `0c696daa6db346cabb9671e07045a76b8989a9cb59548715f0e34e5a18cfc836`。
- ASAR `50bae2a02fd346a99f6f635624138be622ddb764da22313200e5216d1c9f48a4`。
- `test-results/install-ai-preview-r46` 不存在，不能声称安装或备份成功。
- C盘余量20,430,102,528字节，高于4GiB保留线；未删除旧包／失败现场。

本轮没有产品源码改动、真实模型／心影元数据／上传／lease／生成调用，也没有借用外部身份、重绑或切换项目／会话。IdeasWork Capability技能约束了身份边界，尚未到达新版本接口检查。下一步须先解决旧版残留进程；强制结束需要新的明确许可。之后必须重新取得关闭／空闲基线、选定受管资料备份及安装核验，不能复用过期预检冒充新证据。
