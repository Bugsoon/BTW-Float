# BTW-Float

![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)
![Platform: Windows 11](https://img.shields.io/badge/Platform-Windows%2011-0078D6.svg)
![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB.svg)

> 面向 Windows 11 的轻量 `/btw` 风格桌面 AI 悬浮球助手。随手呼出、问完即走、关闭自动清空。

> [!NOTE]
> **当前分支：`feat/screenshot-pin`（截图与桌面贴图增强版）**
> 本分支基于轻量 `main` 分支长期独立演进（保持 `main` 干净，不反向合并）。在保留原有 AI 悬浮球全部能力的基础上，新增**类 QQ / Snipaste 无损截屏、矢量绘图标注、纯 Win32 原生桌面贴图、多套快捷键预设与冲突自检**，并支持通过 `enableAI` 开关或 `--features lite` 零改动打包**无 AI 纯净截图贴图版**。

> [!TIP]
> **没有 API Key 也想零配置开箱即用？** 欢迎体验独立并行发布的 **[WorkBuddy 内置版（`feat/workbuddy2api-core` 分支）](https://github.com/Bugsoon/BTW-Float/tree/feat/workbuddy2api-core)**：保留全部 BYOK 能力，并内嵌纯 Rust 轻量 WorkBuddy 内核，支持国内/国际版官方 OAuth 登录、一键切换模型与拟人每日自动签到 → **[前往 Releases 下载 `-wb` 安装包](https://github.com/Bugsoon/BTW-Float/releases)**。

https://github.com/user-attachments/assets/489fb973-a47d-4808-afb8-903757c01d06

基于 **Tauri v2 (Rust) + React 19 + TypeScript + Tailwind CSS v4** 构建，原生接入 Windows 11 Win32 API（低级鼠标钩子、UI Automation 划词读取、剪贴板监听、高分屏截屏与 DPAPI 本地加密）。

---

## 核心特性

- **极简悬浮球 & 磨砂胶囊问答**
  - 常驻桌面透明圆形悬浮球，支持自由拖拽并记忆位置、拖至屏幕左右边缘自动贴边半隐藏（鼠标移入平滑滑出，兼容多显示器）、直接拖放文字或图片投喂。
  - 点击悬浮球、按鼠标侧键或快捷键时，胶囊输入框在悬浮球旁秒开；按住输入框左侧图标或空白处可自由拖动；支持连续追问，关闭或失焦后自动清空本次会话。
- **鼠标侧键智能触发 & 游戏免打扰**
  - **划选文字 + 按侧键**：优先通过 Windows UIA 读取选中内容（带终端/IDE 防误触保护），直接自动发给 AI 翻译或解释（可在设置中切换为「先填入输入框等你提问」）。
  - **刚截完图 + 按侧键**：自动附带最近 90 秒内剪贴板的新鲜截图（单次消费不重复挂旧图），弹出输入框等你提问。
  - **平时直接按侧键**：在悬浮球旁随时打开 / 收起输入框；默认双侧键模式下逛网页不划词时自动保留浏览器「后退」功能，全屏游戏/视频自动暂停侧键。
  - **指定软件完全禁用（游戏免打扰）与进程模糊搜索**：支持为指定软件配置「完全禁用 BTW-Float」（切入时自动隐藏悬浮球与悬浮窗，并临时注销全部全局快捷键与侧键彻底放行；切回后无焦点自动恢复）或「仅禁用鼠标侧键」，添加软件时支持实时模糊匹配当前运行的进程。
- **无损截屏、矢量标注与桌面贴图（本分支增强）**
  - **瞬时冻结 & 高分屏无损**：预热复用截屏遮罩，自动隐藏悬浮球与弹窗（保留已有桌面贴图），按物理像素无损冻结光标所在屏幕，兼容 125% / 150% DPI 与副屏负坐标。
  - **选区精调与矢量标注**：支持八方向微调边框、整体拖动、方向键 1px 微调、分层右键取消/退出；内置**矩形、箭头、自由画笔、马赛克、文字** 5 项高频标注与 `Ctrl + Z` 逐级撤销，导出时按原物理分辨率 1:1 无损合成。
  - **统一四大出口**：复制并完成（`Enter` / 双击 / `Ctrl + C`，同时写入 `CF_DIB` + `PNG` 并刷新 90s AI 缓存）、钉在桌面（`T` / `P`，原位无缝贴图不污染剪贴板）、保存到本地（`Ctrl + S`，时间戳 PNG 默认命名）、发送给 AI（`A`，压缩直达并防旧缓存重复）。
  - **纯 Win32 原生桌面贴图**：零 WebView2 额外开销，0ms 瞬弹、始终置顶、不占任务栏；支持**拖拽四边/四角严格等比缩放**、拖拽中间自由移动、**悬停迷你缩放浮条（`-` `100%` `+` `×`）**、滚轮以光标为中心缩放（20%~400%）、`Alt + 滚轮` 调透明度、双击 / `Esc` 关闭、右键二次复制/另存为/发给 AI/暂隐全部贴图；并支持全局快捷键一键把**系统剪贴板图片钉在桌面**。
  - **多套快捷键预设 & 冲突闭环**：设置页一键切换 **BTW 原版（`Alt+A`/`Alt+T`）**、**QQ 习惯（`Ctrl+Alt+A`/`Ctrl+Alt+T`）**、**Windows 截图风格（`Shift+Win+S`/`Shift+Win+T`）** 或自由录制（支持 `Win` 组合键、`F1`~`F12`、`PrintScreen`）；自动检测内部撞键与系统/外部软件占用，支持「自动换可用键」一键避坑。
  - **双形态复用（无 AI 纯净版）**：设置页开关 `enableAI` 或使用 `--features lite` 编译即可隐藏所有 AI 入口、默认静默驻留托盘（左键托盘直接截图，默认 `F1` 截图 / `F3` 贴图），变身纯粹极简截图贴图工具。
- **BYOK 多模型 & 自动扫描**
  - 兼容所有 OpenAI Chat Completions 协议接口（DeepSeek、OpenRouter、硅基流动、各类中转站、本地 Ollama 等）。
  - 填写 Base URL 与 API Key 后自动扫描 `/models`（兼容 `/v1/models` 与 Ollama `/api/tags`），支持搜索勾选模型并自动识别识图能力。
  - API Key 使用 **Windows DPAPI** 在本机加密存储（`%APPDATA%\BTW-Float\config.json`），不上传任何云端服务。
- **免费 Agent 联网搜索 & 纯净输出**
  - 无需第三方搜索 API Key，内置 Bing + DuckDuckGo HTML 自动兜底检索与网页正文读取，自动识别 Windows 系统代理。
  - 实时剥离模型思考过程（`reasoning_content`、`<think>`、`<thought>`），只展示最终答案；参考网站来源默认隐藏，可在设置中自由开关。

---

## 默认快捷键

所有快捷键与鼠标侧键均可在设置页自定义，点按即刻自动生效：

| 操作 | 完整版默认 | 纯净版 (`lite`) 默认 | 说明 |
| --- | --- | --- | --- |
| 区域截图 / 标注贴图 | `Alt + A` | `F1` | 冻结当前屏并弹出标注与四大出口工具栏（可选 QQ 风格 `Ctrl+Alt+A`） |
| 贴剪贴板图片到桌面 | `Alt + T` | `F3` | 将系统剪贴板中的图片一键钉在光标附近 |
| 鼠标侧键呼出 / 划词即问 / 带图提问 | 前/后侧键智能双键 | 关闭 | 可切换为仅前侧键、仅后侧键、组合侧键或关闭 |
| 打开 / 收起 AI 输入框 | `Alt + Space` | 关闭 | 随时在悬浮球旁呼出或收起 |
| 截取当前窗口提问 | `Alt + S` | 关闭 | 截取当前活动软件窗口发给 AI |
| 收起并清空当前会话 / 关闭贴图 | `Esc` | `Esc` | 截屏、贴图或问答框通用快捷退出 |

---

## 快速开始

### 直接安装（普通用户）

- **安装包直装**：前往 **[Releases](https://github.com/Bugsoon/BTW-Float/releases/latest)** 下载最新版安装包（如 `BTW-Float_1.1.2_x64-setup.exe`），双击安装即可，无需安装 Node.js 或 Rust。
- **通过 Scoop 安装**：
  ```powershell
  scoop bucket add btw-float https://github.com/Bugsoon/BTW-Float
  scoop install btw-float/btw-float
  ```
- **通过 Winget 安装**（等待 `microsoft/winget-pkgs` PR 合入后可用）：
  ```powershell
  winget install Bugsoon.BTW-Float
  ```
- **WorkBuddy 内置版（零配置开箱即用）**：前往 **[Releases](https://github.com/Bugsoon/BTW-Float/releases)** 下载带 `Pre-release` 标记与 `-wb` 后缀的安装包（如 `BTW-Float_1.2.0-wb.1_x64-setup.exe`），详情见 [`feat/workbuddy2api-core`](https://github.com/Bugsoon/BTW-Float/tree/feat/workbuddy2api-core) 分支说明。

> 安装包未做代码签名，Windows SmartScreen 可能提示「未知发布者」。点击 **更多信息 → 仍要运行** 即可。

### 环境要求

- **操作系统**：Windows 11（需已安装 WebView2 Runtime，Win11 默认自带）
- **Node.js**：18+ 与 `pnpm`
- **Rust**：最新稳定版（含 `cargo` 与 MSVC 构建工具链）

### 安装与开发运行

```powershell
# 1. 安装前端依赖
pnpm install

# 2. 启动开发模式（Vite + Tauri 热重载）
pnpm tauri dev
```

### 打包发布（NSIS 安装包）

本项目已配置 [GitHub Actions 自动构建发布工作流](./.github/workflows/release.yml)：推送 `v*` 标签（如 `git tag v1.1.2 && git push origin v1.1.2`）或手动触发 workflow 后，CI 会在 `windows-latest` 上自动执行前端构建、Rust 单元测试、NSIS 打包，生成 `SHA256SUMS.txt` 与 **GitHub Build Provenance（SLSA）构建来源证明**，并自动上传至 GitHub Release。

本地构建命令：

```powershell
# 完整版（AI 悬浮球 + 截图 + 标注 + 桌面贴图）
pnpm tauri build

# 无 AI 纯净版（默认 enableAI=false、纯托盘常驻、F1 截图 / F3 贴图）
pnpm tauri build -- --features lite
```

构建完成后，安装包位于 `src-tauri/target/release/bundle/nsis/`。

### 运行校验与单元测试

```powershell
# 前端 TypeScript 类型检查 + 生产构建
pnpm build

# Rust 后端单元测试
cd src-tauri
cargo test
```

---

## 目录结构

```text
BTW-Float/
├── README.md                  # 项目说明与使用指南
├── docs/
│   └── SPEC.md                # 技术架构与功能规格文档
├── package.json               # 前端依赖与脚本
├── src/                       # React + TypeScript 前端
│   ├── main.tsx               # 多窗口路由入口（ball / popup / capture / settings）
│   ├── index.css              # Tailwind v4 与磨砂胶囊视觉样式
│   ├── windows/
│   │   ├── BallWindow.tsx     # 桌面悬浮球窗口
│   │   ├── PopupWindow.tsx    # 极简胶囊问答窗口
│   │   ├── CaptureWindow.tsx  # 区域框选截屏窗口
│   │   └── SettingsWindow.tsx # 设置窗口（模型 / 快捷键与侧键 / 悬浮球与交互）
│   ├── components/
│   │   ├── MarkdownView.tsx   # Markdown 渲染与代码块一键复制
│   │   └── SourceList.tsx     # 可选联网参考来源展示
│   ├── lib/
│   │   ├── annotations.ts     # 矢量标注渲染引擎（矩形/箭头/画笔/马赛克/文字）与 1:1 合成
│   │   ├── commands.ts        # Tauri IPC 命令封装
│   │   └── suggestions.ts     # 0ms 本地联想词、划词 Prompt 与图片压缩
│   └── types/app.ts           # 前后端共享类型定义
└── src-tauri/                 # Rust + Win32 原生后端
    ├── Cargo.toml             # Rust 依赖与 Release 体积优化配置
    ├── tauri.conf.json        # Tauri v2 窗口与打包配置
    └── src/
        ├── lib.rs             # 应用入口与 Tauri Commands 注册
        ├── config.rs          # 配置读写与 Windows DPAPI 加密
        ├── window_mgr.rs      # 四窗口生命周期、定位与动态缩放
        ├── win_native.rs      # Win32 子类化、无焦点悬浮球、系统代理、开机自启
        ├── mouse_hook.rs      # WH_MOUSE_LL 低级鼠标钩子与智能防冲突
        ├── selection.rs       # UIA 划词读取 + 终端安全 Ctrl+C 回退
        ├── clipboard_watch.rs # AddClipboardFormatListener 新鲜截图监听
        ├── capture.rs         # 无损 GDI 截屏、DPI 归一化裁剪、BMP/PNG 编码与原生保存对话框
        ├── pin_window.rs      # 纯 Win32 原生桌面贴图管理器（边角等比缩放/悬停迷你条/滚轮/透明度/右键菜单）
        ├── llm.rs             # OpenAI 流式 SSE、思考过滤、Agent 工具循环与模型扫描
        ├── search.rs          # 零 Key 免费联网搜索（Bing + DuckDuckGo）与正文提取
        ├── hotkey.rs          # 全局快捷键注册与分发
        └── tray.rs            # 系统托盘与悬浮球右键菜单
```

---

## 隐私与安全

- **本地配置与加密**：配置文件仅保存在本机 `%APPDATA%\BTW-Float\config.json`，其中所有 API Key 均通过 Windows DPAPI（`CryptProtectData`）按当前 Windows 用户加密存储。
- **直连接口**：所有问答请求均直接发往你配置的模型接口，无任何中转遥测或数据收集；对话内容仅保留在内存中，关闭胶囊即清空。
- **构建可追溯与校验**：所有 Release 安装包均由 GitHub Actions 从公开源码自动构建，附带 `SHA256SUMS.txt` 与 GitHub Artifact Attestation（SLSA 构建证明）。下载后可执行 `gh attestation verify .\BTW-Float_*_x64-setup.exe -R Bugsoon/BTW-Float` 验证产物确由本仓库源码未经篡改地构建。

---

## 更多文档

- 架构设计与技术细节请参阅 [docs/SPEC.md](./docs/SPEC.md)。

---

## 开源协议

本项目采用 [MIT License](./LICENSE) 开源发布。

```
MIT License

Copyright (c) 2026 Bugsoon
```

你可以自由地使用、复制、修改、合并、发布、再授权和/或销售本软件的副本，包括用于商业目的，唯一要求是保留上述版权声明和本许可声明。本软件按「原样」提供，不提供任何形式的担保。
