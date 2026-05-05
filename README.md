# ImageRecognition

一个基于 Electron 的 Windows 桌面工具，用于通过 ADB 截图、并行识别多个目标图片，并通过本地 HTTP 接口返回识别结果。

## 功能

- ADB 连接检测
- 手机截图测试与定时截图
- 多识别目标并行识别：每个目标图片独立 Worker 线程
- 本地图片识别测试
- `config.ini` 读写
- 本地 HTTP 接口返回最近一次识别结果
- Win11 风格桌面界面

## 项目结构

- `main.js`：Electron 主进程、ADB 调用、接口服务
- `renderer.js` / `index.html` / `styles.css`：桌面界面
- `lib/recognition.js`：图像识别核心逻辑
- `lib/parallel-recognition.js`：多目标并行识别调度
- `lib/recognition-worker.js`：单目标 Worker 线程入口
- `scripts/test-recognition.js`：本地识别测试脚本
- `scripts/prepare-platform-tools.ps1`：下载并解压 Android platform-tools
- `res/`：测试图片与识别目标样例
- `config.example.ini`：示例配置

## 环境要求

- Windows 10 或 Windows 11
- Node.js 24.x 或更高版本
- npm 11.x 或更高版本
- 已启用 USB 调试的 Android 设备

## 安装与运行

```powershell
npm install
npm start
```

首次启动后程序会自动生成 `config.ini`。也可以手动复制 `config.example.ini` 为 `config.ini` 后再修改配置。

## 配置说明

`config.ini` 主要配置项：

- `screenshotFrequencyMs`：截图频率
- `recognitionFrequencyMs`：识别频率
- `apiHost` / `apiPort`：本地接口监听地址
- `adbPath`：本机 `adb.exe` 路径
- `remoteScreenshotPath`：设备截图临时路径
- `localScreenshotDir`：本地截图目录
- `targetImages`：识别目标图片列表，使用分号分隔
- `sourceTestImage`：测试识别时使用的源图片

## 本地测试

运行内置识别测试：

```powershell
npm run test:recognition
```

指定目标图片和测试图：

```powershell
npm run test:recognition -- .\res\图片3.png .\res\图片4.png
```

## 构建方式

准备 ADB 工具：

```powershell
npm run prepare:platform-tools
```

生成可运行目录：

```powershell
npm run dist:dir
```

生成 portable 单文件：

```powershell
npm run dist:portable
```

说明：

- 源码仓库不提交 `dist/`、`node_modules/`、`platform-tools/` 和本地运行配置
- 构建脚本会在缺少 `platform-tools` 时自动从 Google 官方地址下载
- 如果本机已经配置了 `adb.exe`，也可以在程序界面中直接指定路径

## 接口返回

默认接口：

- `GET /health`
- `GET /status`
- `GET /result`

返回结果中：

- 根对象 `recognized` 为 `未识别` 或命中的目标文件名
- `templates` 数组会返回每个目标图片各自的 `recognized`、`score`、`matches`
- 多目标识别时每个目标独立 Worker 线程并行执行

## 开源声明

本项目源码采用 MIT License 发布，详见 [LICENSE](./LICENSE)。

第三方依赖与补充声明见 [NOTICE.md](./NOTICE.md)。
