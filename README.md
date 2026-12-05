# Emoo Download Manager Integration

The browser extension of [Emoo Download Manager](https://github.com/ayman202/Emoo-Download-Manager). It sends downloads and videos from the browser to the app.

Supports **Chrome / Edge / Opera** (Manifest V3) and **Firefox** (Manifest V2).

## Features

- Capture download links automatically (by file type, size and URL blacklist) and send them to the app
- Right-click menu: download a link, selected links, or a video
- Download button over videos, and "Download video from this page" in the toolbar popup
- Optional sending of headers and cookies, with an API key option
- Connects over HTTP (default port `15151`) and over native messaging, which can launch the app if it isn't running
- English and Arabic (right-to-left) interface; the language follows the browser UI language

## Build

Requirements: Node.js 22+.

```bash
npm ci
npm run typecheck
npm run build           # builds dist/chrome and dist/firefox
npm run smoke           # boots each build's background script in Node and fails on startup errors
npm run pack            # builds dist/chrome.zip, dist/firefox.zip, dist/src.zip
```

Load it for testing:
- **Chrome / Edge:** open `chrome://extensions`, enable *Developer mode*, then *Load unpacked* and pick `dist/chrome`.
- **Firefox:** open `about:debugging#/runtime/this-firefox` and *Load Temporary Add-on* with `dist/firefox/manifest.json`. A normal Firefox release only installs extensions signed by Mozilla (AMO).

## Extension ids (must match the app)

The app allows the extension in its native messaging manifest by id, so these must stay in sync with `shared/app/build.gradle.kts` in the app:

| Browser | Value |
| --- | --- |
| Firefox | `integration@emoo-download-manager` |
| Chrome / Edge / Opera | `chrome-extension://bmbgaoiopidkepdnonaialipbchlodai/` |

The Chrome id comes from the public key in `src/manifest/manifest.chrome.ts`. If you publish through the Chrome Web Store, the store assigns its own id: copy the public key from the developer dashboard into that file and add the new origin in the app.

## Releasing

Push a tag like `v1.7.1`. The `Release` workflow typechecks, builds, smoke-tests, packs the zips and creates a **draft** GitHub release for you to publish.

## Credits and License

This extension is based on the AB Download Manager browser integration by amir1376, licensed under the Apache License 2.0. This version contains modifications. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
