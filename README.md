# hxtao7 剪辑

本机视频剪辑工作台，支持素材导入、多轨时间轴、口播定位、动态字幕、标题、动效、转场、草稿历史及 Codex 后台同步。

## 启动

安装 Node.js 22，然后在终端运行：

```sh
cd 04-开发
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

打开 http://127.0.0.1:5173/，保持终端运行。Windows 安装依赖后，也可运行 `start-workbench-desktop.ps1`。项目和素材保存在仓库下的 `06-项目素材/`，由使用者在本机创建。工作台按本机工具设计，请绑定回环地址。

## 用 Codex 剪辑

在 Codex 打开仓库根目录并新建对话。将口播、参考片和要求发给 Codex，说明「用当前工作台剪这条视频，优先选用发行版内的动效，剪完同步到我的项目」。工作台中可用「本轮修改」查看和撤回本次同步。

## 可选配置

复制 `04-开发/.env.example` 到同目录的 `.env.local`，按需配置。MP4 导出需要本机 FFmpeg、Chrome 和 Playwright。口播逐词识别需要本机 Python 与 faster-whisper 模型。HeyGen 需要使用者自己的密钥。人像美化另需把 Google 官方 Face Landmarker 模型放到 `04-开发/public/vendor/portrait-retouch/face_landmarker.task`。[Google 模型说明](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker)

本发行版包含 10 个 Video Shotcraft 动效改编、工作台内置字幕、标题和转场。部分旧项目使用的其他模板需回原工作台打开。第三方来源见 [THIRD_PARTY.md](THIRD_PARTY.md)。

