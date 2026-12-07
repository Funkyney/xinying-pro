# AI 导演圆形入口：本地替换

- 日间为方案一「银白玻璃透镜」，夜间为方案二「深空星环」。入口位于底栏水平正中，直径 60px；其余五个导航入口及原业务路由保留。
- 使用小范围 CSS 玻璃材质、日夜交叉淡化与按压高光，无 WebGL、持续旋转或新增业务调用。保留键盘激活、高对比度及减少动态效果支持。
- 当前运行包：`test-results/pure-mcp-preview-20261204-director-entry/win-unpacked/心影Pro MCP 体验版.exe`。
- 包内 504 个编译产物及 3 个随包技能文件与当前源码构建一致；生产主进程、renderer/preload/IPC/SQLite、CLI/MCP 的隔离启动与重启检查通过。
- 上一轮 4 个相关测试文件 / 210 项通过；390–1920px 布局、日夜材质、按压反馈、键盘及高对比度隔离 UI 检查通过。

## 用户授权的切换

按用户本轮「替换」指令执行，使用 `--user-requested-local-update`；未将其记为用户已手动保存/退出。

APP 自身草稿保存与正常退出屏障完成后，离线备份 SQLite，再启动新版。没有强退、改动正式版、读取导出凭证、切换官方项目/会话、提交生成或发布。

切换前后 MCP 连接/启用、当前目标项目/会话、Runtime、API 已配置状态、Seedance20（202 文件）、9 个本地项目和 12 个任务编号逐项一致。

- 备份：`test-results/pure-mcp-preview-20261204-director-entry/saved-preview-sqlite/xinying.sqlite3`
- 大小：10,211,328 字节
- 备份 SHA256：`40dbf1d285babd9bbc98f6891fc35396fc4c41dd4093dffe30f1518096fc49e4`
- ASAR SHA256：`10c8be297908662a17d552af91c140dcb214fdea6b3225bff79fe185f91aa5d0`
- EXE SHA256：`5ee3e5d3f72e65aa5ab3fdcfcbdc05e4e2e7ae41407d456e36a9c14279eab5c6`
- 切换回执：`test-results/pure-mcp-preview-20261204-director-entry/authorized-switch.json`

启动后的只读 DOM 验证确认：当前日间透镜已生效、60px 圆形按钮居中且可命中，全部六个底栏按钮存在。没有为验证而导航、切换主题或调用官方接口。

- 运行版 UI 回执：`test-results/pure-mcp-preview-20261204-director-entry/director-entry-live.json`
- 仅底栏截图：`test-results/pure-mcp-preview-20261204-director-entry/director-entry-live.png`
- `docs/USER_GUIDE.md` 既有 SHA256 保持 `077de5d4ec14e7ae9944253f36106a9855a8923eef3b07bd524f5a6f414811d4`。
