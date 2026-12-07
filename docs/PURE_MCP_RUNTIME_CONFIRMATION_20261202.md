# 纯 MCP：Runtime 安装确认、退出与最新本地包

本阶段保持 **1.0.0**，只构建仓库内的独立体验包；未推送、发布、覆盖或退出正式版，未读取正式版凭据、浏览器 Cookie、Codex／CLI 登录态。完整目标仍未完成。

## 实际修改

`src/main/official-mcp/runtime-install-ipc.ts` 接管官方 Runtime 安装 IPC：

- 仅接受原可信主页面；不接受 renderer／模型传入的批准标志、下载地址或安装路径。
- 显示安装确认前恢复、显示并聚焦原父窗口；重复请求不能叠加确认弹窗或启动第二次安装。
- 保留原生明确确认，默认取消，不自动点击“安装”。
- 未批准的确认在退出冻结、主页面跳转、renderer 崩溃或关闭时取消，避免 IPC drain 等待一个遗留确认。
- 已批准的安装仍等待固定版本下载、完整性检查及真实进程收尾，不把它伪装成已取消。

23 项专门测试覆盖上述守卫、取消、对话框拒绝／异常、可见性失败清理及已批准安装的退出屏障。与 app-quit、app-activity、capability IPC 合计 **50 项通过**。

## 最新包及核对

路径：`test-results/pure-mcp-preview-20261202-runtime-confirmation/win-unpacked/心影Pro MCP 体验版.exe`

- EXE SHA-256：`8e72546761c56d1a136982f2c9a5fb146f94a1b1b8b4fe6beaa31ba21685313f`
- ASAR SHA-256：`926e5861659408d441e24c4c0bcd45eef39941163e0040bfafe8dff3f4b8bb3d`
- **472 个当前编译文件和 3 个随包 Skill 文件**逐字节匹配。
- 包内独立 appId／profile、禁用更新器／外部 Codex 写入策略与此前相同。
- 当前完整构建、类型检查通过；前端 chunk 大小提示保留。
- 全量：**6,065 通过、7 跳过、0 失败，共 6,072 项、317 文件**。报告：`test-results/pure-mcp-runtime-confirmation-regression.json`。未改测试超时、跳过或业务断言来获得通过。

`test-results/pure-mcp-preview-startup.json` 当前对应以上指纹：复制真实 EXE，经独立临时 appData bootstrap 加载包内生产 main／renderer／preload／IPC／SQLite，双启动、草稿保留、正常退出、包内 CLI／MCP、模式 schema 与无授权拦截通过。网络、外部浏览器、禁止 profile 和子进程副作用均为零。它不是未经包装的 OAuth／真实生成验收。

包内媒体 8.1.3 与 Python 3.14.10 探针重新通过；仅使用合成本地素材／脚本，没有运行完整 Seedance20 或真实模型生成。能力查询三入口隔离探针亦重新通过，见 `test-results/pure-mcp-options-ui.json`；其 OAuth 和传输仍为合成数据。

旧 `options-final` 包的私有引擎对话探针不冒充本包已重新执行同一探针；本阶段全量包含实际私有引擎的隔离集成测试，但仍不是实际云端模型验收。

## 未经包装的真实 EXE：分清成功与未验证

### 真实退出屏障通过

报告：`test-results/pure-mcp-preview-20261202-runtime-confirmation/pure-mcp-native-runtime-pending-confirmation-quit-1796197789224.json`。

运行未经修改的 EXE、生产 main 及现有独立 preview profile；通过公开 preload 发起安装确认，核实请求仍 pending、服务并未开始安装，再从公开生命周期入口退出。**正常退出码 0，约 278 ms**，原 Runtime 的哈希、时间戳及 inode 未变，无强退。项目／任务均为零、未授权，未产生官网页面，不接触正式版。

这证明真实 IPC 等待不会再卡死退出；**不证明安装弹窗可见，也不是下载／审核／生成速度**。

### 原生可见弹窗验收未通过，不隐藏失败

首轮 `--cancel-on-quit` 等待 Windows 界面工具观察安装确认，工具只捕获到父窗口，60 秒内没有取得确认弹窗的独立可见证据，因此保留失败报告：`pure-mcp-native-runtime-cancel-on-quit.json.failed.json`。该结果不能推断安装服务或网络故障，也不能将 pending 当作正在下载。

后续探针发现独立 profile 的 Runtime 已经出现，原先要求“组件尚未安装”的前置断言失败；报告 `pure-mcp-native-runtime--pending-confirmation-quit.json.failed.json` 保留，记录该次正常退出清理成功。不能为了复跑删除已安装组件或整个 preview profile。

最终探针支持已有组件，明确记录安装前状态和文件指纹、拒绝改动已有 Runtime；其 `nativeConfirmationObservedByOperator:false` 保留上述可见性缺口，不取代首轮失败证据。

## 已存在的 Runtime 真实验证

独立 preview 路径：`C:\Users\liam\AppData\Roaming\xinying-pro-pure-mcp-local-preview\data\official-runtime\2026.1125.151229\win32-x64\ideaswork.exe`。

文件大小 **8,089,600 字节**，SHA-256 `27c7018f5a84d0691286bfd63383bf148583414a6fcbc636a9a3c0eb4ab71725`，与仓库固定的官方制品声明一致。文件创建时间为本机 2026-12-02 15:46:44；探针没有记录是谁批准安装，不能声称自动批准或完整验证了那次安装交互。

真实原生二进制 `version --json` 返回：

```json
{"auth_mode":"oauth_or_runtime_lease","build_channel":"release","experimental":false,"runtime":"native-go","version":"2026.1125.151229"}
```

原生二进制不接受 npm 包入口的 `--runtime-only --json version` 顺序；首次以该入口形式调用返回 `invalid_arguments`，随后按生产适配器已使用的原生 `version --json` 验证成功。没有 login、lease、上传或认证读取。实际 App 的 `runtimeAvailable:true` 还包含生产适配器的上传临时授权能力探测；不代表 App 已完成 OAuth。

## 官方文档复核及剩余门槛

沿用已确认 capability Context，只读复核 API 目录及 CREATE 文档。保存：`test-results/pure-mcp-advanced-create-doc-20261202-recheck.json`。当前 CREATE 仍未给出联网／智能均衡的请求字段，未猜测 `tools[]`，未重投任务 2256651，未发起任何新生成。目录支持与请求映射继续分开显示。

下一步仍需：

- APP 独立 OAuth，由用户本人完成；不复制正式版／宿主授权。
- 全入口的真实素材上传、自动审核、正式回执及实连恢复／耗时验收。
- 安装确认的真实可见性／个人批准后的完整交互验收。
- 缺少声明的高级映射、完整会话索引、远端收藏写入等官方边界。
- macOS 实际构建与实机验收。

目标保持 active；不能因全量绿灯、已有 Runtime 或本次正常退出而标为全部完成。
