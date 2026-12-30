# Aoko Music

**All your music, under one sky.**

Aoko Music brings local libraries, self-hosted collections and online catalogs together in a Web app, an Electron desktop app and a Rust terminal client.

[Product page](https://ikkox.com/m3/) · [Web demo](https://m3.ikkox.com/) · [Release notes](CHANGELOG.md)

## What's new in v0.2.0

- **Aoko Radio** starts from a track, a style, or your saved tracks and listening history. Choose the recommendation source in Settings. On the radio screen, use J and K to browse, F to save, and X to skip and dislike.
- **Playback recovery** checks title, artist, version and duration before selecting another source. The player distinguishes previews and external links. Automatic switching can be disabled in Settings.
- **Upgrading from M3 Music** keeps the SQLite database, browser storage keys, desktop profile, media integration and existing commands. Keep the same project data directory and browser origin to reuse your library and settings.

## Windows desktop (x64)

Extract the entire `Aoko-Music-<version>-win32-x64.zip` archive, then open `Aoko Music.exe` inside the extracted folder. Keep the adjacent files and folders together. The package includes Electron, Node.js, SQLite and the web client. The executable is unsigned.

Closing the window hides it in the notification area by default. Right-click the tray icon and select **Quit Aoko Music** before replacing the extracted folder. Settings and local library data stay in `%APPDATA%\Aoko Music`. The database defaults to `%APPDATA%\Aoko Music\data\m3.db` and respects `M3_DB_PATH`.

To build the ZIP from source on Windows or Linux, follow the dependency installation below, then run `npm run package:win`. The output is in `dist/`. The Windows job in GitHub Actions also uploads the ZIP after testing the extracted app.

## Quick start

Install Node.js 22.13 or newer and npm. The server uses Node's built-in SQLite support.

```sh
git clone https://github.com/DntRain/M3Music.git
cd M3Music
npm ci
```

### Chat companion

On the chat home screen, the black cat walks along the track card and sits down during playback. Tap for a high five, double-tap for both paws, or stroke its head back and forth or hold to see a happy spin. The reactions are silent. With reduced motion enabled, a tap shows a still smile and hearts.

The cat design and animation engine are by [@bitan_builds](https://x.com/bitan_builds). See the [Cat Cursor credits](apps/web/src/vendor/cat-cursor/README.md) for attribution and reuse information.

### Desktop

```sh
npm run desktop
```

The first launch installs the pinned Electron runtime. Run `npm run setup:desktop` to install it ahead of time. Linux users can register the application menu entry and both the `aoko` and `m3` commands after installing the root dependencies.

```sh
./scripts/install-linux-desktop.sh
```

Linux media integration uses Python 3 with PyGObject and D-Bus. The system player controls use `playerctl`.

### Web

```sh
npm run dev
```

Open the Vite URL. For a single local service, run `npm run build` followed by `npm start` and open <http://localhost:3333>. Set `PORT` to change the port.

The server listens on IPv4 loopback. Browser API calls are same-origin by default. For a trusted HTTPS reverse proxy, set `AOKO_PUBLIC_ORIGIN` to its exact browser origin without a trailing slash. Protect the service with authentication before exposing it to a network. All clients of one server share its settings, library, history and connected accounts.

Keep `data/m3.db` private. It may contain provider credentials and API keys. Use `M3_DB_PATH` to select another database. Stop the server before copying the database for a backup.

### Terminal

Install a Rust toolchain supporting Edition 2024 and `mpv`, then run `npm run tui`. To build separately, run `npm run build:tui` and start `./apps/tui/target/release/m3-tui`. Set `M3_SERVER_URL` to reuse a running server.

Use 1–7 or Tab to navigate, / to search, m to choose sources, p to pause, and ~ for help.

## Sources and features

| Integration | Role |
| --- | --- |
| Local folders, Navidrome and OpenSubsonic | Your own audio library, including local LRC lyrics |
| QQ Music, Bilibili, YouTube Music and Apple Music | Search and account-dependent playback |
| NetEase Cloud Music | Search, lyrics, comments, radio and external links |
| Deezer and Spotify | Catalog search, metadata, previews or external links |
| LRCLIB, MusicBrainz and Last.fm | Lyrics and additional metadata |

Availability depends on provider settings, region and account permissions. Search merges matching tracks while keeping live recordings and covers separate. The Web and desktop clients also include a dynamic sky, synchronized lyrics, crossfade and a command palette.

For QQ Music Daily 30 and For You, obtain a personal [QQ Music Skills key](https://y.qq.com/n/ryqq_v2/qqmusic_skills). Enter it under Settings → Sources → QQ Music, set `QQMUSIC_API_KEY` for the server, or put the key alone in a private `$XDG_CONFIG_HOME/aoko/qqmusic.key` file (default `~/.config/aoko/qqmusic.key`, mode 0600). The saved provider setting takes precedence over the environment and then the file. Daily spotlight selects five tracks from Daily 30 when available. Aoko AI can also show or play both feeds. QQ Music radio requires this key and uses For You for My taste. Current song and Style use QQ Music Skills search by artist or style. Playback still depends on your QQ Music login and track access.

AI chat is optional. In Settings → AI, choose DeepSeek, OpenAI, Google Gemini, or a custom OpenAI-compatible Chat Completions endpoint. Select a DeepSeek model or enter the model ID from your provider. Custom endpoints require an HTTPS base URL such as `https://api.example.com/v1`. HTTP is allowed for local servers on loopback addresses.

Enter an API key and choose Save or Save and Test. Aoko stores keys separately by API protocol and endpoint. The built-in endpoints can also read `DEEPSEEK_API_KEY`, `OPENAI_API_KEY`, or `GEMINI_API_KEY` from the server environment.

Chat requests can include recent listening history, playlist names, chat history, and current track context. Search and radio work independently.

### Aoko AI music skills

DeepSeek and OpenAI-compatible endpoints with function calling can combine searches, charts, saved tracks, listening history and QQ Music queries in one turn. For example, ask “Choose three quiet songs from my QQ Music Daily 30.” Select a track to play it or ask for playback explicitly. The assistant shows which tools it used. Each turn allows up to six calls in three rounds.

With a QQ Music Skills key, use the chat shortcuts for weekly reports, AI playlists and taste analysis. Direct shortcuts work without a model key. Taste analysis sends your question to QQ Music. For model-assisted requests, tool results such as song titles, artists, playlist names and listening summaries may be sent to your configured model. The server keeps provider credentials out of tool results.

Under Settings → AI → Music skills, preview and install a single Markdown file such as [late-night](examples/late-night/SKILL.md). Type `/late-night rainy evening` to include its instructions in that request. Use a single-line `name` and `description` in the front matter and keep the file under 16,000 characters. Only import trusted instructions without secrets. Aoko stores the text locally and does not run scripts or load referenced files.

## Development

The npm workspaces contain the shared types and normalization code, Hono server and React client. The desktop package has a separate lockfile. The landing page is static and lives in `apps/landing`.

```sh
npm run typecheck
npm test
npm run build
cargo test --locked --manifest-path apps/tui/Cargo.toml
```

The npm tests cover the server, the browser audio engine with simulated media elements, queue behavior and desktop helpers.
