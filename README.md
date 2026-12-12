# Backchat

Browse exported WhatsApp chats like you're back in the app. Open an export folder (the one with
`_chat.txt` and all the `0000xxxx-PHOTO/STICKER/VIDEO/AUDIO-…` files) and it renders the conversation
with chat bubbles, names, timestamps, day separators, photos, stickers, videos, voice notes and documents.

Built with Electron (plain HTML/CSS/JS, no framework), so the same code runs on macOS, Windows and Linux.

## Features
- WhatsApp-style chat view, light and dark mode (follows the system setting)
- **"I am" picker**: choose whose messages show on the right in green (remembered per chat)
- Photos (click for a full-screen viewer, ← → to browse), stickers, videos, GIFs, voice notes/audio
- Documents and contacts open in their default app; right-click any media to show it in Finder/Explorer
- WhatsApp formatting: `*bold*`, `_italic_`, `~strike~`, ```` ```monospace``` ````, clickable links, big emoji-only messages
- Deleted, edited, "image omitted" and system messages ("X added Y") styled like WhatsApp
- Search across the whole chat (⌘F / Ctrl+F) with highlighted results; click a result to jump to it
- Jump to a date, media gallery, chat info with stats and per-person message counts
- Sidebar of recently opened backups; drag & drop a folder onto the window to open it
- Fast with large chats (only the part you're looking at is drawn)

Supported export formats: iOS (`[26/02/2023, 19:33:15] Name: …`), Android (`26/02/2023, 19:33 - Name: …`),
day/month or month/day order (detected automatically), and 24h or 12h AM/PM times.
Zipped exports need to be unzipped first.

## Run from source
```bash
npm install
```
```bash
npm start
```
You can also pass a folder: `npm start -- "/path/to/WhatsApp Chat - Friends"`.

## Build an app
```bash
npm run dist:mac
```
This creates `dist/Backchat-1.0.0.dmg` and `dist/mac/Backchat.app`. On Windows or Linux, use
`npm run dist:win` or `npm run dist:linux`. `dist:linux` works from a Mac too and produces AppImages
and `.deb` packages for x64 and arm64 (`chmod +x Backchat-*.AppImage` and run it, or
`sudo apt install ./backchat_1.0.0_amd64.deb`).

`dist:mac` strips macOS extended attributes from the app and then runs `npm run verify`. That check
scans the DMG, the zip and the app archive inside them for the builder's login name, full name, home
folder and git identity. It reads these from the machine at run time, so nothing personal is stored in
the project. If anything is found, the build fails.

The icon and DMG background are generated from code: edit `scripts/render-assets.js` and run
`npm run assets`.

The macOS build is not code-signed, so the first time you open it, right-click **Backchat.app → Open**
(or allow it under System Settings → Privacy & Security).

## Project layout
```
main.js          Electron main process: window, menu, file access, local media protocol
preload.js       Safe bridge between the window and the main process
src/parser.js    _chat.txt parser (shared, also used by the tests)
src/app.js       Chat UI: rendering, scrolling, search, media viewer
src/index.html   Window layout
src/styles.css   Styling (light + dark)
test/            Parser tests: npm test
```

Everything is read locally; nothing is uploaded anywhere. The app never modifies the backup folder.
