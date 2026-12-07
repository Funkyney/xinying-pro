# 安装版 .34：真实跨盘文件夹与停止恢复验证

2026-11-30 19:04（北京时间）。上一目标轮次已完成.34正常备份安装，属于实际进展。本轮补齐此前仅有单文件NTFS／exFAT证据的文件夹复制边界；没有改产品源码、重装、关闭当前APP或访问真实用户素材。

## 运行对象与范围

使用当前实际安装的 `C:\Users\liam\AppData\Local\Programs\xinying-director\心影Pro.exe` 的Node模式，直接导入其 `resources\app.asar\dist-electron` 中的真实数据库、文件工作区及文件夹服务，SQLite位于新建隔离现场。不借用源码编译目录，也不加载production main／实际profile／设置或凭据。

- 安装EXE SHA-256：`f4adc27ad569e1ea4ccb9f119204260e82c16b46651201a1bbf601549c540e58`。
- 安装ASAR SHA-256：`6da61ae1c1a6ebdfd115e3571a20655b397b42b248372ef33ceea5ad1baa4d85`。
- `Get-Volume`实际确认C为NTFS，D为exFAT；执行前两盘余量都高于4GiB。

测试仅创建自己的合成简报、3MiB+17字节二进制文件、零字节文件、中文／带空格子目录及空目录。未扫描、触碰任何之前的临时现场；所有本轮现场也保留，没有删除或清理系统回收站。

## 七项结果

| 场景 | 实际结果 |
| --- | --- |
| C NTFS → D exFAT整文件夹复制 | completed；源树保留，目标逐文件大小／SHA与空目录完全一致 |
| D exFAT → C NTFS整文件夹复制 | completed；同上 |
| D exFAT → D exFAT整文件夹复制 | completed；同上 |
| 确认取消 | cancelled；未创建目标，源树保留 |
| 确认期间撤权后迟到批准 | cancelled；未创建目标 |
| 只读档位请求复制 | 在确认前拒绝；无目标或新增确认 |
| 目标发布后停止 | partial；保留源树和部分目标，无自动清理或重做 |

同一requestId再次调用及实际关闭／重开SQLite后，原完成／取消／partial回执保持，没有第二次确认或复制。关闭数据库前等待服务drain完成。网络、子进程、原生回收调用均被夹具拦截并核对为0；模型、上传、心影平台和新增Job也均为0。完整子进程实际退出0，未超时；EXE／ASAR和两份验证器输入摘要前后相同。

## 可复核证据

- 运行器：`test-results/verify-r34-folder-volumes.cjs`，SHA-256 `400ceb8f2e9b234533ab8e10b58060acb4861539d81f846fc801e261aef989fa`。
- 隔离夹具：`test-results/r34-folder-volumes-fixture.cjs`，SHA-256 `167875e64b1e92b3b5937241d29384ea7e1eb22b61409ae9be9409db413825ff`。
- 报告：`test-results/r34-folder-volumes-9ba8bc9c-8de5-45f0-8192-f2c2a9ff5813/report.json`，SHA-256 `299e1aeeb5df80bd69c0046919b1b44d86cf5135897513584ea6803fc114deb5`。同目录保留stdout／stderr；报告记录真实模块路径、制品及输入摘要。
- C盘现场：`C:\Users\liam\AppData\Local\Temp\xinying-folder-volumes-PEbRbV`。
- D盘现场：`D:\XinyingPro-LocalBuilds\folder-volumes-W3kBOr`。

运行器固定.34制品身份；当前已安装其他版本时会拒绝。每次使用独占新目录，不覆盖旧报告。复跑会新增合成测试文件，不会自动清理。

## 不扩大结论

授权与确认是隔离替身，不是用户原生权限窗口或完全访问UI验收；本轮没有实际文件夹移动／重命名／回收，不能以复制通过代替这些验收。测试覆盖停止后的稳定回执，不是突然断电、系统重启或任意恶意并发写入的事务保证，也不代表Mac文件系统。没有新全量回归或打包；产品源码与已安装ASAR均未改变，沿用.34已有全量记录。

完整七阶段目标未完成。官网原会话权限／目标保真、等效官方直连人物／生图／视频真实闭环、外部Codex实际关闭后的完整独立场景、真实权限／恢复、同条件速度与Token、Mac实机／签名公证仍按各自范围验收；不因本轮七项通过增加约70%的真实验收估计。不提交、推送或发布。
