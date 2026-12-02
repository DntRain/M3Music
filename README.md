# M3 (`m3`) — 跨平台音乐集合体 (T3 Code-Native Music Hub)

完全遵循 **T3 Code 原生界面体系** 设计的跨平台桌面音乐中枢：**每个音源相当于一个厂商模型**，自由切换单源精准检索或多源并发聚合，配备多层歌词、热评与多维档案。

## 核心能力

- **音源即厂商模型 (`SourceModelPicker`)**
  - 参考 T3 Code 原生 `ProviderModelPicker` 双栏选择器：左侧按厂商分类（`All` / `CN` / `GL` / `LO`），右侧切换 **单选**（仅搜选定平台，如单独只用 QQ音乐 / YouTube Music / Apple Music / 网易云）或 **多选**（多源并发去重），并支持切换 **补全全网歌词资料** 或 **仅用所选音源**。
- **12 大音源与资料插件**
  - **国内平台**：QQ音乐、网易云音乐（原词+译文+罗马音三层歌词 + 热评）、Bilibili
  - **海外平台**：YouTube Music（完整音轨内嵌播放 + 歌词）、Apple Music（600px 封面 + 30s AAC 试听）、Deezer（30s 试听 + ISRC/BPM/ReplayGain）、Spotify（可配置）
  - **本地与自托管**：本地音频（FLAC/MP3/M4A/WAV/OPUS + `.lrc` + HTTP Range 206 直出）、Navidrome / OpenSubsonic
  - **资料与歌词增强**：LRCLIB、MusicBrainz（ISRC / 制作人员表 / 1req/s 限流保护）、Last.fm
- **T3 Code 原生三栏桌面工作台**
  - 检索会话历史（Sessions）、跨平台收藏与本地曲库、跨平台歌单管理、本机 MPRIS 播放器桥接、`⌘K` / `Ctrl+K` 命令面板与深/浅纯正 T3 配色。

## 启动终端 TUI（rmpc 模板）

内置基于 `ratatui` 的原生 Rust 终端客户端，直接复用你的 `~/.config/rmpc/theme.ron` 配色与 `rmpc` 操作习惯，内置 `mpv` IPC 音频播放与半块真彩专辑封面渲染：

```bash
cd /home/DontRain/Projects/m3
npm run build:tui
./apps/tui/target/release/m3-tui
# 或直接使用: npm run tui
```

常用快捷键：`1`–`7` / `Tab` 切页、`/` 搜歌、`m` 弹窗选择音源模型（单源/多源）、`:` 命令模式、`p` 暂停/`>` 下一首/`<` 上一首、`~` 查看完整快捷键。

## 启动桌面应用（推荐）

```bash
cd /home/DontRain/Projects/m3
npm run desktop
```

或分步构建并运行 Electron 桌面壳：

```bash
npm run build
cd apps/desktop
npm start
```

### 仅服务端 / 开发模式

```bash
npm run dev     # 开发热更新
npm run start   # 单端口生产服务 http://localhost:3333
```

## 测试与校验

```bash
npm run typecheck
npm test
```
