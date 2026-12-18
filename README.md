# Messenger Voice Message Downloader (VoiceSaver)

A Manifest V3 Chrome/Edge/Brave/Opera browser extension that captures and downloads voice messages from **Messenger (`messenger.com`)** and **Facebook Messages (`facebook.com/messages`)**, including **end-to-end encrypted (E2EE)** chats.

## Why This Works (Multi-Layer Capture)

Modern Messenger uses multiple audio delivery mechanisms depending on whether a chat is standard or E2EE:
- **E2EE / Decrypted Blobs**: Intercepts `URL.createObjectURL`, `HTMLMediaElement.play`/`src`, `AudioContext.decodeAudioData`, and `MediaSource`/`SourceBuffer` in the page's `MAIN` world (`document_start`) to capture decrypted audio bytes directly with magic-byte format detection (`.m4a`, `.ogg`, `.mp3`, `.webm`, `.wav`, `.aac`).
- **CDN Streams**: Intercepts `fetch`, `XMLHttpRequest`, and `chrome.webRequest.onHeadersReceived` for `fbsbx.com` / `fbcdn.net` audio clips.
- **Inline Download Button**: Injects a clean download button directly next to voice message players on Messenger, which can auto-capture & download with one click.
- **Popup Audio Manager**: Preview captured voice clips inside the extension popup before downloading, download individual clips or all clips at once, and optionally toggle "Save As".

## Installation (Load Unpacked)

1. Open Chrome (or Edge / Brave / Opera GX) and go to `chrome://extensions/`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked**
4. Select the `messenger-voice-downloader` folder

## How to Use

1. Open a conversation on [messenger.com](https://www.messenger.com/) or [facebook.com/messages](https://www.facebook.com/messages).
2. Click the **Download (`⬇`)** button injected next to any voice message, **or** click **Play** on the voice message and open the **VoiceSaver** extension icon in your toolbar.
3. Click **Download** (or **Download All**) to save the audio file (`.m4a` / `.ogg` / `.mp3` / `.webm`).

## Project Structure

```text
messenger-voice-downloader/
├── manifest.json
├── icons/
│   ├── icon-16.png
│   ├── icon-32.png
│   ├── icon-48.png
│   └── icon-128.png
├── scripts/
│   └── generate-icons.py
└── src/
    ├── background/
    │   └── service-worker.js
    ├── content/
    │   ├── content.css
    │   └── content.js
    ├── injected/
    │   └── interceptor.js
    └── popup/
        ├── popup.css
        ├── popup.html
        └── popup.js
```
