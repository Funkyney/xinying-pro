# 第三方来源与许可

本目录是独立本地 UI 提案，没有更改心影正式运行版。

## Liqui Design 采用来源

- 项目：https://github.com/leefanv/liqui-design
- 官网注册表：https://liqui.design/r/{name}.json
- 内核：`@liqui-design/glass@0.8.0`（npm 固定版本）
- 上游源码核对提交：`27fea1b66069fcb8dcce133486c6fe5f49744db9`

`src/components/ui/` 中 button、tabs、switch、select、input、popover、dialog、progress、tooltip、scroll-area 十个 TSX 文件，以及 `src/lib/lens.tsx`，从官方注册表采用。已逐一与该提交 `apps/www/registry/liqui/ui/` / `lib/` 的文件对比，除 CRLF/LF 与文件尾换行归一化外一致。未改写玻璃光学内核。`src/ui.tsx` 是定制包装；非玻璃动作按钮采用真实 Base UI Button，避免将所有动作都绘制为玻璃胶囊。

### Liqui Design MIT 许可

Copyright (c) 2026 Fan Li

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## 其他核心项目

| 名称 | 本次版本 | 来源 | 许可 |
| --- | --- | --- | --- |
| Base UI | 1.9.0 | https://github.com/mui/base-ui | MIT |
| Motion | 15.0.2 | https://github.com/motiondivision/motion | MIT |
| assistant-ui | 0.15.40 | https://github.com/assistant-ui/assistant-ui | MIT |
| react-resizable-panels | 4.27.3 | https://github.com/bvaughn/react-resizable-panels | MIT |
| dnd-kit core / sortable / utilities | 6.3.1 / 10.0.0 / 3.2.2 | https://github.com/clauderic/dnd-kit | MIT |
| react-zoom-pan-pinch | 4.4.0 | https://github.com/BetterTyped/react-zoom-pan-pinch | MIT |
| ReactPlayer | 3.4.0 | https://github.com/cookpete/react-player | MIT |
| React / ReactDOM | 19.2.8 | https://github.com/facebook/react | MIT |
| Tailwind CSS | 4.3.5 | https://github.com/tailwindlabs/tailwindcss | MIT |
| Lucide | 0.544.0 | https://github.com/lucide-icons/lucide | ISC |

准确依赖树见 `package-lock.json`。`THIRD_PARTY_LICENSES.txt` 由 `license-report.mjs` 从本目录已安装依赖收集，保留包名、版本、声明许可、仓库与能找到的 LICENSE / NOTICE 正文；部分上游 npm 包未附许可正文，会在报告中明确列出。不以该自动报告代替正式发布前的完整许可审查。

## 自有与示例素材

心影品牌、金色 Logo、透明心形图片复用当前工作区已有素材；页面编排、状态标签、示例数据和业务胶水代码为本提案定制。库存照片通过 `images.unsplash.com` 在线展示，不随该目录作为独立照片文件分发；照片不代表真实用户、授权人像或模型生成结果。正式产品上线时应替换成已确认使用权的自有演示素材。

`src/assets/preview.webm` 与 `preview.wav` 由本地程序合成，仅用于播放器交互验证，没有调用生成服务、没有录音。

## 范围说明

不声称上述项目共同提供了现成的心影业务系统，也不声称这是苹果原生 Liquid Glass 或苹果官方组件。它是基于开源 Web 光学内核与交互组件的实现；跨平台安装包尚未集成和验收。
