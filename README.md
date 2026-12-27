# Aoko Music

**All your music, under one sky.**

Aoko Music brings local libraries, self-hosted collections and online catalogs together in a Web app, an Electron desktop app and a Rust terminal client.

[Product page](https://ikkox.com/m3/) · [Web demo](https://m3.ikkox.com/) · [Release notes](CHANGELOG.md)

## What's new in v0.2.0

- **Aoko Radio** starts from a track, a style, or your saved tracks and listening history. Choose the recommendation source in Settings. On the radio screen, use J and K to browse, F to save, and X to skip and dislike.
- **Playback recovery** checks title, artist, version and duration before selecting another source. The player distinguishes previews and external links. Automatic switching can be disabled in Settings.
- **Upgrading from M3 Music** keeps the SQLite database, browser storage keys, desktop profile, media integration and existing commands. Keep the same project data directory and browser origin to reuse your library and settings.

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

AI chat is optional. In Settings → AI, choose DeepSeek, OpenAI, Google Gemini, or a custom OpenAI-compatible Chat Completions endpoint. Select a DeepSeek model or enter the model ID from your provider. Custom endpoints require an HTTPS base URL such as `https://api.example.com/v1`. HTTP is allowed for local servers on loopback addresses.

Enter an API key and choose Save or Save and Test. Aoko stores keys separately by API protocol and endpoint. The built-in endpoints can also read `DEEPSEEK_API_KEY`, `OPENAI_API_KEY`, or `GEMINI_API_KEY` from the server environment.

Chat requests can include recent listening history, playlist names, chat history, and current track context. Search and radio work independently.

## Development

The npm workspaces contain the shared types and normalization code, Hono server and React client. The desktop package has a separate lockfile. The landing page is static and lives in `apps/landing`.

```sh
npm run typecheck
npm test
npm run build
cargo test --locked --manifest-path apps/tui/Cargo.toml
```

The npm tests cover the server, the browser audio engine with simulated media elements, queue behavior and desktop helpers.
