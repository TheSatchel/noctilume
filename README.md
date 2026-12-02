# 夜灯 Noctilume

把电脑屏幕变成一盏可以定时熄灭的小夜灯。可以选床头纸灯的柔光，也可以模拟壁边落地灯的照明。按自己的喜好定光色、配环境音，进入全屏后就让电脑安静亮着。支持 HDR 的设备还可以单独调节扩展亮度。

**[打开在线小夜灯](https://thesatchel.github.io/noctilume/)** · [阅读使用指南](https://thesatchel.github.io/noctilume/guide.html)

[![Noctilume 屏幕小夜灯界面预览](./assets/preview.webp)](https://thesatchel.github.io/noctilume/)

## 第一次亮灯

1. 选择一种灯具。首次打开时，床头纸灯的屏幕亮度为 72%，支持 HDR 的设备会默认启用 HDR。拖动亮度与色温滑块，或用拾色器直接选择光色。
2. 需要背景声时，选一种声音，点击播放，再调节音量。环境声默认暂停。
3. 选择睡眠定时时长，或关闭定时以持续亮灯。
4. 点“点亮屏幕”进入全屏模式。照明时按 `↑` 调亮，按 `↓` 调暗，按 `M` 切换声音，按 `Esc` 返回控制面板。

## 可调设置

| 设置 | 用途 |
| --- | --- |
| 灯具 | 床头纸灯、阅读台灯、落地灯、烛光灯、露营提灯、氛围灯。切换灯具会一并切换光型、推荐亮度和色温。 |
| 屏幕灯光 | 在 0–100% 之间调节亮度，在 1600–8500 K 之间调节色温，数值越低越暖。也可以用拾色器直接选择灯色。显示器背光由系统或显示器控制。 |
| HDR | 成功读取当前 HDR 余量后，页面用它设置自动倍率和手动倍率范围。未取得余量时，自动模式使用 2×，手动模式可选 1–3×。 |
| 界面配色 | 三款界面主题，也支持自定义底色和强调色。这里调整的是操作面板的颜色，照明画面的颜色在灯光设置中选择。 |
| 环境声与音量 | 可选择夜雨、海浪、壁炉或棕噪声。声音由 Web Audio 在设备上合成，可独立调节音量。 |
| 睡眠定时 | 可以常亮，也可以自定 1–720 分钟。点灯时开始倒计时，到点熄灯并停止环境音。画面保持黑屏，点击或按键即可返回面板。使用期间请保持页面打开。 |

### HDR 能亮到什么程度？

HDR 输出需要显示器、操作系统与浏览器共同支持。请将窗口移到目标显示器，按系统要求开启 HDR，再点“读取并适配屏幕”。如果浏览器请求访问屏幕信息，可在提示中授权。浏览器能提供哪些字段取决于实现和显示器，即使授权也可能只得到 HDR 状态或倍率。已有配置也可以通过这个按钮采用当前灯具较亮的推荐预设。

不具备 HDR 条件时，页面使用 SDR 显示，亮度、色温、全屏、声音和定时仍可用。

实现上，渲染器检查当前显示环境的 `dynamic-range: high`，并向 WebGPU 请求 `rgba16float` 画布与 `extended` 色调映射。网页先计算普通亮度，再乘以实际采用的 HDR 倍率。1× 对应 SDR 参考白。更高倍率表示请求扩展亮度，面板最终亮度需要通过显示器实测。

### 怎样读亮度估算？

“亮度估算”根据灯色、亮度、光型和实际生效的 SDR 或 HDR 模式，给出图案最亮处和全屏平均值，单位是 nit（1 nit = 1 cd/m²）。SDR 参考白依次采用手动校准、当前浏览器报告、本页内屏快照、所选机型带日期的上次本机读数。以上均缺失时才按 100 nit 估算。若有亮度计，可以测量当前系统亮度下的 SDR 全屏白场，把读数填入参考白设置。系统亮度、HDR 色调映射和面板自动亮度限制（ABL）都会影响实际亮度。

[机型与屏幕规格](https://thesatchel.github.io/noctilume/#model-list) 收录 14 条机型资料，涵盖 MacBook Pro、MacBook Air、Surface Laptop 和 Apple、Alienware 外接显示器。按分辨率列出的候选需要手动确认，Mac 内屏快照中的精确型号标识（`modelIdentifier`）可用于匹配。每条资料附原厂来源，并分别列出带适用条件的 SDR 亮度、HDR 峰值和持续全屏亮度。原厂未公布的项目保留为空缺，原厂 SDR 规格仅供独立对照，当前亮度估算使用上方的参考白来源。

### macOS 内置显示屏

如果浏览器没有给出 nit，可以在小夜灯界面点“macOS 读取工具”，把脚本下载到“下载”文件夹。工具使用 macOS 自带的诊断程序，提取当前内屏的 SDR 参考白估算、可用 HDR 余量和设备报告的峰值。具体字段以系统提供的信息为准。[查看工具源码](./tools/read-mac-display.command)

每次要按当前内屏亮度打开小夜灯时，在终端运行 `zsh ~/Downloads/read-mac-display.command --open`。工具会重新读取系统，通过网址片段把参数交给本页；片段不会发送给 GitHub Pages。

也可以把结果保存为 JSON。

```sh
zsh ~/Downloads/read-mac-display.command --json > ~/Downloads/noctilume-display.json
```

回到小夜灯页面，在“亮度估算”中选择下载目录里的 `noctilume-display.json`。浏览器在本地读取文件。含精确型号标识的快照会按型号保留最新一份，并显示采集日期。在机型清单中点“忘记本机记录”即可删除。缺少型号标识的旧快照仅在本页使用。改变系统亮度后，重新运行命令并导入新的快照。

### 设置存在哪里？

偏好设置保存在当前浏览器的本地存储中。清除此站点的数据后，下次打开将恢复默认设置。环境声在浏览器内生成，无需下载音轨或授权麦克风。公开站点由 GitHub Pages 托管，GitHub 会出于安全目的记录访问者的 IP 地址。[GitHub Pages 数据收集说明](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection)

## 本地运行

需要 Python 3。仓库是静态网站，可以直接通过本机 HTTP 服务运行，无需安装前端依赖。

```sh
git clone https://github.com/TheSatchel/noctilume.git
cd noctilume
python3 -m http.server 8000 --bind 127.0.0.1
```

在浏览器打开 [本机小夜灯](http://localhost:8000/)。按 `Ctrl+C` 停止服务。将项目部署到其他主机时请使用 HTTPS，以便浏览器开放 WebGPU 等安全上下文能力。

## 维护与部署

- 从 [首页](./index.html) 修改控制界面，从 [使用指南](./guide.html) 更新操作说明。
- [灯光渲染](./hdr.js) 负责 HDR 和 SDR 输出。[声音引擎](./audio.js) 负责环境声合成。
- 将仓库根目录作为静态站点发布。自托管或更换域名时，同步更新两页的规范网址和社交分享网址，并修改 [网站地图](./sitemap.xml) 与 [robots.txt](./robots.txt) 中的绝对地址。
- 站点所有者可以将[线上网站地图](https://thesatchel.github.io/noctilume/sitemap.xml)提交到搜索引擎站长工具，跟踪发现与索引情况。GitHub Pages 项目站位于子路径，抓取规则由域名根路径的 `/robots.txt` 决定。[Google 的网站地图说明](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)
