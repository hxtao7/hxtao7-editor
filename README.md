# hxtao7 剪辑工作台

在本机剪口播和录屏。导入素材后，可以手动编辑多轨时间轴，也可以让 Codex 在后台剪辑，再回到工作台预览和调整。

**[下载源码 ZIP](https://github.com/hxtao7/hxtao7-editor/archive/refs/heads/main.zip) · [观看 30 秒演示（MP4，有声）](https://raw.githubusercontent.com/hxtao7/hxtao7-editor/main/docs/media/demo.mp4) · [第一次使用](#第一次使用)**

源码 ZIP 可以直接下载，解压启动需要 **Node.js 22**。Windows 和 macOS 都可以用下面的命令。

[![工作台实拍界面：额度词定位、时间轴和本轮修改](docs/media/workbench.jpg)](https://raw.githubusercontent.com/hxtao7/hxtao7-editor/main/docs/media/demo.mp4)

演示使用合成旁白和自制示例。说到「额度」时，额度条下降并响起提示音。点口播文字可以跳到对应位置，也可以在「本轮修改」里逐条查看并整轮撤回。

## 第一次使用

### 1. 下载并解压

下载 ZIP 后解压整个文件夹。要用 Codex 剪辑，在 Codex 中打开最外层 **`hxtao7-editor-main`**，然后新建对话。

![解压后的目录和 Codex 应打开的位置](docs/media/step-1.jpg)

### 2. 启动工作台

安装 Node.js 22。打开终端，切换到解压后的最外层文件夹，然后运行：

```sh
cd 04-开发
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

在浏览器打开 [本机工作台](http://127.0.0.1:5173/)，保持终端运行。Windows 安装依赖后，也可以运行 `04-开发/start-workbench-desktop.ps1`。

![启动命令和浏览器地址](docs/media/step-2.jpg)

### 3. 跟 Codex 说怎么剪

打开工作台的项目，给 Codex 发送口播、录屏、参考片或剪辑要求。可以直接复制这句：

> 这是我的口播和参考片。请用当前工作台剪辑，优先选工作台已有的动效，按口播对齐。剪完同步到时间轴，让我在「本轮修改」里检查。

![一段可以复制的 Codex 剪辑要求](docs/media/step-3.jpg)

## 效果预览

![四种效果的动态预览：界面倾斜滑行、关键词滚轮高亮、聚光灯扫射和跟读高亮](docs/media/effects-preview.gif)

| 工作台里的名称 | 适合用在哪 |
| --- | --- |
| 界面倾斜滑行 | 软件界面、功能截图入场 |
| 关键词滚轮高亮 | 口播里强调一个关键词 |
| 聚光灯扫射 | 给开场标题或章节标题打光 |
| 跟读高亮 | 逐词点亮字幕，跟着口播走 |

前三项在「动效模板」里，跟读高亮在「字幕样式」里。

## 项目保存和可选配置

- **草稿和素材**保存在本机 `06-项目素材/`，可通过「项目历史」重开。
- **导出 MP4** 需要本机 FFmpeg、Chrome 和 Playwright。
- **口播逐词识别**需要本机 Python 与 faster-whisper 模型。
- **HeyGen** 需要使用者自己的密钥。按需复制 `04-开发/.env.example` 为同目录的 `.env.local` 再配置。
- **人像美化**另需把 Face Landmarker 模型放到 `04-开发/public/vendor/portrait-retouch/face_landmarker.task`。[Google 模型说明](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker)

发行版包含 10 个 Video Shotcraft 动效改编，以及内置字幕、标题和转场。部分旧项目使用的其他模板需回原工作台打开。第三方来源见 [THIRD_PARTY.md](THIRD_PARTY.md)。
