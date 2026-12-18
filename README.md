# Messenger Voice Message Downloader (VoiceSaver)

A Manifest V3 Chrome/Edge/Brave/Opera browser extension that captures, converts, and downloads voice messages from **Messenger (`messenger.com`)** and **Facebook Messages (`facebook.com/messages`)**, including **end-to-end encrypted (E2EE)** chats.

## Features

- **Defaults to MP3 (192 kbps)**: Messenger sends voice messages as `.m4a`/`.ogg` under the hood — VoiceSaver automatically converts them locally to **MP3** by default (or switch to **WAV** or **Original M4A/OGG** anytime).
- **Built-in Audio Converter Tab**: Drag & drop or browse any local `.m4a`, `.mp4`, `.ogg`, `.opus`, `.webm`, `.aac`, `.wav`, `.flac`, or `.mp3` file and convert it offline to **MP3** (128 / 192 / 320 kbps) or **WAV**.
- **Multi-Layer Audio Capture (E2EE + Regular)**:
  - Hooks `URL.createObjectURL`, `HTMLMediaElement.play`/`src`, `AudioContext.decodeAudioData`, and `MediaSource`/`SourceBuffer` in the `MAIN` world (`document_start`).
  - Intercepts direct CDN streams (`fbsbx.com` / `fbcdn.net`) via `fetch`, `XHR`, and `chrome.webRequest`.
- **Inline Download Button**: Adds a **Download (`⬇`)** button right next to voice message players in Messenger.
- **100% Local & Private**: Decoding and MP3/WAV encoding run completely offline inside the browser (`AudioContext` + bundled `lamejs`).

## Installation (Load Unpacked)

1. Open Chrome (or Edge / Brave / Opera GX) and go to `chrome://extensions/`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked**
4. Select the `messenger-voice-downloader` folder

## How to Use

1. Open a conversation on [messenger.com](https://www.messenger.com/) or [facebook.com/messages](https://www.facebook.com/messages).
2. Click the **Download (`⬇`)** button injected next to any voice message, **or** click **Play** on the voice message and open the **VoiceSaver** popup.
3. Choose **MP3**, **WAV**, or **Original** in the **Save as** dropdown.
4. To convert existing `.m4a` or `.ogg` files on your computer, switch to the **Audio Converter** tab inside the popup.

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
    ├── lib/
    │   ├── audio-converter.js
    │   ├── lame.min.js
    │   └── lamejs-LICENSE.txt
    ├── offscreen/
    │   ├── offscreen.html
    │   └── offscreen.js
    └── popup/
        ├── popup.css
        ├── popup.html
        └── popup.js
```
