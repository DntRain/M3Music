# Changelog

## 0.2.0 — Aoko Music

- Unified chat widths and added synced lyrics, song details and comments to the expandable track card. The Cat Cursor companion responds to taps, petting and long presses.
- Renamed the app across Web, desktop, terminal and the product page. The Linux launcher now supports both `aoko` and `m3`.
- Added Aoko Radio with track, style and listening-history recommendations, source selection and persistent dislikes.
- Improved edition matching and prevented cached playback candidates from crossing versions or using disabled providers.
- Fixed late audio events interrupting subsequent tracks, pending requests surviving a stop, and queue position drift during long radio sessions.
- Made first-run builds independent of existing shared-package output. Desktop setup installs Electron 45.5.0 on demand.
- Restricted the local server to IPv4 loopback and limited browser API requests by origin. HTTPS reverse proxies can set `AOKO_PUBLIC_ORIGIN`.
