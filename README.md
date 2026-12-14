# M3 Music (`m3`) — 跨越十二音源的天际音乐中枢

> **Every music source, one living sky.**
>
> - **产品发布页**：https://ikkox.com/m3/
> - **在线 Web 体验**：https://m3.ikkox.com/

**M3 Music** 是一款开源跨平台音乐中枢：**把每个音源当作可自由切换的模型**，在单源精准直检与多源 SSE 并发聚合去重之间自由切换，融合实时 WebGL 气象天际线、双卡座 Web Audio 等功率叠化引擎、三层同步歌词与 AI 音乐伙伴，同时提供 **Web / Electron 桌面端 / Rust 原生终端 TUI** 三种形态。

---

## 核心特性

- **音源即模型 (`SourceModelPicker`)**
  - 按地区与形态分类（`All` / `CN` / `GL` / `LO`），自由切换 **单源直检** 与 **多源 SSE 并发去重**，支持开关全网歌词与曲目档案补全。
- **12 大音源与资料插件**
  - **国内平台**：QQ音乐、网易云音乐（原词 + 译文 + 罗马音三层歌词 + 热评）、Bilibili
  - **海外平台**：YouTube Music（完整音轨播放 + 歌词）、Apple Music（600px 高清封面 + AAC 试听）、Deezer（ISRC / BPM / ReplayGain）、Spotify（可配置）
  - **本地与自托管**：本地音频（FLAC / MP3 / M4A / WAV / OPUS + `.lrc` + HTTP Range 206 直出）、Navidrome / OpenSubsonic
  - **歌词与档案增强**：LRCLIB、MusicBrainz（ISRC / 制作人员表 / 1 req/s 限流保护）、Last.fm
- **Hark Atmospheric Sky UI (`HarkSkyCanvas`)**
  - 自定义 WebGL GLSL 大气散射片元着色器，联动 Open-Meteo 实时云量、风速与日出日落，纯中性磨砂玻璃质感，自动随昼夜切换明暗主题。
- **双卡座音频引擎 (`DualDeckAudioEngine`)**
  - 支持同源曲目 Deck A / Deck B 重叠等功率交叉淡化（Equal-Power Crossfade）、实时响度归一化（Compressor + Safety Limiter）、防爆音微斜坡启停与跨域预览流自动直通。
- **AI 音乐伙伴 (`AI Chat`)**
  - 支持 Gemini / OpenAI 兼容接口与思考深度控制，自动结合当前播放曲目上下文执行结构化动作（播歌、插队、推荐、解析、创建歌单）。
- **三种原生客户端形态**
  - **Web 工作台**（React 19 + Vite 6 + Tailwind CSS v4）
  - **Electron 桌面端**（无边框天际窗口、托盘常驻、Linux MPRIS D-Bus 媒体键桥接、`⌘K` 命令面板）
  - **Rust 原生终端 TUI**（`apps/tui`，基于 `ratatui` + `mpv` IPC，直接复用 `~/.config/rmpc/theme.ron` 配色与 `rmpc` 操作习惯，内置半块真彩专辑封面渲染）

---

## 仓库结构

```text
.
├── packages/shared   # 跨端共享领域类型、LRC 解析与标准化工具
├── apps/server       # Hono 服务端、12 音源聚合引擎、AI Chat、SQLite 存储
├── apps/web          # Hark 天际前端工作台与双卡座 Web Audio 引擎
├── apps/desktop      # Electron 桌面壳、托盘与 Linux MPRIS 桥接
├── apps/tui          # Rust ratatui 终端客户端 (m3-tui)
├── apps/landing      # M3 Music 产品发布页静态站点
└── scripts           # Linux 桌面集成与启动脚本
```

---

## 快速开始

需要 **Node.js >= 22.5.0**（使用内置 `node:sqlite`，零外部数据库依赖）。

```bash
git clone https://github.com/DntRain/M3Music.git
cd M3Music
npm install
```

### 1. 启动桌面应用（推荐）

```bash
npm run desktop
```

Linux 用户可一键注册桌面入口、图标与 `m3` 启动命令：

```bash
./scripts/install-linux-desktop.sh
```

### 2. 启动终端 TUI（Rust / `rmpc` 风格）

需安装 Rust 工具链与 `mpv`：

```bash
npm run build:tui
./apps/tui/target/release/m3-tui
# 或直接运行:
npm run tui
```

常用快捷键：`1`–`7` / `Tab` 切页、`/` 搜歌、`m` 选择音源模型、`:` 命令模式、`p` 暂停、`<` / `>` 切歌、`~` 查看完整快捷键。

### 3. Web 开发与单端口生产服务

```bash
npm run dev     # 开发热更新 (Server + Vite)
npm run build   # 构建 shared / server / web
npm run start   # 单端口生产服务 http://localhost:3333
```

---

## 测试与校验

```bash
npm run typecheck
npm test
```
