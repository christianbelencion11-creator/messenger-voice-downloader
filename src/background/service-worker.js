'use strict';

const STORAGE_KEY = 'capturesByTab';
const SETTINGS_KEY = 'mvdSettings';
const MAX_CAPTURES_PER_TAB = 15;

// In-turn async mutex to serialize read-modify-write cycles on chrome.storage.session.
let storageQueue = Promise.resolve();

function enqueueStorageTask(fn) {
  const run = storageQueue.then(fn, fn);
  storageQueue = run.catch(() => {});
  return run;
}

function getHeaderValue(headers, name) {
  if (!Array.isArray(headers)) return '';
  const target = name.toLowerCase();
  const found = headers.find((h) => h.name && h.name.toLowerCase() === target);
  return found?.value || '';
}

function inferExtFromMimeOrUrl(mime, url) {
  const clean = (mime || '').split(';')[0].trim().toLowerCase();
  const mimeMap = {
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/m4a': 'm4a',
    'video/mp4': 'm4a',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/ogg': 'ogg',
    'application/ogg': 'ogg',
    'audio/opus': 'ogg',
    'audio/webm': 'webm',
    'video/webm': 'webm',
    'audio/aac': 'aac',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/flac': 'flac'
  };
  if (mimeMap[clean]) return mimeMap[clean];

  const match = (url || '').match(/\.(m4a|mp4|mp3|ogg|opus|webm|aac|wav|flac)(?:[?#]|$)/i);
  if (match) {
    const ext = match[1].toLowerCase();
    return ext === 'mp4' ? 'm4a' : ext === 'opus' ? 'ogg' : ext;
  }
  return 'm4a';
}

function formatFilename(ext, timestamp, titleHint) {
  const dt = new Date(timestamp || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  const datePart = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  const timePart = `${pad(dt.getHours())}-${pad(dt.getMinutes())}-${pad(dt.getSeconds())}`;
  const safeExt = (ext || 'm4a').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'm4a';
  const cleanHint = (titleHint || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .trim()
    .slice(0, 32);
  const prefix = cleanHint ? `Messenger_Voice_${cleanHint}` : 'Messenger_Voice';
  return `${prefix}_${datePart}_${timePart}.${safeExt}`;
}

async function getAllCapturesMap() {
  const data = await chrome.storage.session.get(STORAGE_KEY);
  return data[STORAGE_KEY] && typeof data[STORAGE_KEY] === 'object' ? data[STORAGE_KEY] : {};
}

async function saveCapturesMap(map) {
  try {
    await chrome.storage.session.set({ [STORAGE_KEY]: map });
  } catch {
    // Trim oldest items across all tabs if session storage quota is reached
    const tabIds = Object.keys(map);
    for (const id of tabIds) {
      if (Array.isArray(map[id]) && map[id].length > 3) {
        map[id] = map[id].slice(0, 3);
      }
    }
    try {
      await chrome.storage.session.set({ [STORAGE_KEY]: map });
    } catch {
      // Last resort: drop data-URL payloads from older items while keeping metadata/remote URLs
      for (const id of tabIds) {
        if (Array.isArray(map[id])) {
          map[id] = map[id].slice(0, 1);
        }
      }
      await chrome.storage.session.set({ [STORAGE_KEY]: map });
    }
  }
}

async function updateBadgeForTab(tabId, count) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  try {
    const text = count > 0 ? String(count > 99 ? '99+' : count) : '';
    await chrome.action.setBadgeText({ tabId, text });
    if (count > 0) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#0084FF' });
    }
  } catch {
    // Tab may have closed
  }
}

async function addCaptureForTab(tabId, rawItem) {
  if (typeof tabId !== 'number' || tabId < 0 || !rawItem?.url) return null;

  return enqueueStorageTask(async () => {
    const map = await getAllCapturesMap();
    const list = Array.isArray(map[tabId]) ? [...map[tabId]] : [];

    const now = rawItem.timestamp || Date.now();
    const fingerprint = rawItem.fingerprint || rawItem.url;

    // Deduplicate identical URL/fingerprint OR identical size+ext captured within 4s
    const existingIdx = list.findIndex((item) => {
      if (item.fingerprint === fingerprint || item.url === rawItem.url) return true;
      if (
        rawItem.size &&
        item.size === rawItem.size &&
        item.ext === rawItem.ext &&
        Math.abs((item.timestamp || 0) - now) < 4000
      ) {
        return true;
      }
      return false;
    });

    if (existingIdx !== -1) {
      // Prefer decrypted data URL or item with richer metadata if replacing
      const existing = list[existingIdx];
      if (!existing.size && rawItem.size) {
        list[existingIdx] = { ...existing, size: rawItem.size };
        map[tabId] = list;
        await saveCapturesMap(map);
      }
      return { item: list[existingIdx], added: false, count: list.length };
    }

    const item = {
      id: rawItem.captureId || `${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      url: rawItem.url,
      mime: rawItem.mime || 'audio/mp4',
      ext: rawItem.ext || inferExtFromMimeOrUrl(rawItem.mime, rawItem.url),
      size: typeof rawItem.size === 'number' ? rawItem.size : null,
      via: rawItem.via || 'interceptor',
      fingerprint,
      isEncryptedDecrypted: Boolean(rawItem.isEncryptedDecrypted),
      titleHint: rawItem.titleHint || '',
      timestamp: now
    };

    list.unshift(item);
    if (list.length > MAX_CAPTURES_PER_TAB) {
      list.length = MAX_CAPTURES_PER_TAB;
    }

    map[tabId] = list;
    await saveCapturesMap(map);
    await updateBadgeForTab(tabId, list.length);

    return { item, added: true, count: list.length };
  });
}

async function getSettings() {
  const data = await chrome.storage.local.get(SETTINGS_KEY);
  return {
    saveAs: false,
    outputFormat: 'mp3',
    mp3Bitrate: 192,
    ...(data[SETTINGS_KEY] || {})
  };
}

let offscreenCreating = null;

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL('src/offscreen/offscreen.html');
  const existing = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [offscreenUrl]
  });
  if (existing.length > 0) return;

  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }

  offscreenCreating = chrome.offscreen.createDocument({
    url: 'src/offscreen/offscreen.html',
    reasons: ['AUDIO_PLAYBACK'],
    justification: 'Decode Messenger audio clips and encode them to MP3 or WAV locally.'
  });
  try {
    await offscreenCreating;
  } finally {
    offscreenCreating = null;
  }
}

async function convertViaOffscreen(url, targetFormat, bitrate) {
  await ensureOffscreenDocument();
  const response = await chrome.runtime.sendMessage({
    target: 'OFFSCREEN_CONVERTER',
    type: 'CONVERT_AUDIO',
    payload: { url, targetFormat, bitrate }
  });
  if (!response?.ok || !response.dataUrl) {
    throw new Error(response?.error || 'Audio conversion failed');
  }
  return response;
}

// Non-blocking webRequest header inspection for direct CDN audio streams
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return;
    if (details.statusCode < 200 || details.statusCode >= 300) return;

    const url = details.url || '';
    const lowerUrl = url.toLowerCase();
    if (lowerUrl.includes('static.xx.fbcdn.net')) return;

    const contentType = getHeaderValue(details.responseHeaders, 'content-type').toLowerCase();
    const contentLengthRaw = getHeaderValue(details.responseHeaders, 'content-length');
    const size = contentLengthRaw ? parseInt(contentLengthRaw, 10) : null;

    const isAudioMime = contentType.startsWith('audio/') || contentType === 'application/ogg';
    const isAudioClipUrl =
      lowerUrl.includes('audioclip') ||
      lowerUrl.includes('audio_clip') ||
      lowerUrl.includes('voice_message');

    if (!isAudioMime && !isAudioClipUrl) return;
    if (Number.isFinite(size) && size < 1500) return;

    const ext = inferExtFromMimeOrUrl(contentType, url);
    void (async () => {
      const result = await addCaptureForTab(details.tabId, {
        url,
        mime: contentType || `audio/${ext === 'm4a' ? 'mp4' : ext}`,
        ext,
        size: Number.isFinite(size) ? size : null,
        via: 'webRequest',
        fingerprint: `url:${url}`,
        isEncryptedDecrypted: false,
        timestamp: Date.now()
      });

      if (result?.added) {
        try {
          await chrome.tabs.sendMessage(details.tabId, {
            type: 'CAPTURE_ADDED',
            item: result.item
          });
        } catch {
          // Tab might not have content script ready
        }
      }
    })();
  },
  {
    urls: [
      'https://*.fbsbx.com/*',
      'https://*.fbcdn.net/*'
    ]
  },
  ['responseHeaders']
);

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await enqueueStorageTask(async () => {
    const map = await getAllCapturesMap();
    if (tabId in map) {
      delete map[tabId];
      await saveCapturesMap(map);
    }
  });
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const map = await getAllCapturesMap();
  const count = Array.isArray(map[tabId]) ? map[tabId].length : 0;
  await updateBadgeForTab(tabId, count);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target === 'OFFSCREEN_CONVERTER') return false;

  (async () => {
    try {
      switch (message?.type) {
        case 'REGISTER_CAPTURE': {
          const tabId = message.tabId ?? sender.tab?.id;
          const result = await addCaptureForTab(tabId, message.payload);
          sendResponse({ ok: true, result });
          break;
        }

        case 'GET_CAPTURES': {
          const tabId = message.tabId ?? sender.tab?.id;
          const map = await getAllCapturesMap();
          const items = Array.isArray(map[tabId]) ? map[tabId] : [];
          sendResponse({ ok: true, items });
          break;
        }

        case 'CLEAR_CAPTURES': {
          const tabId = message.tabId ?? sender.tab?.id;
          await enqueueStorageTask(async () => {
            const map = await getAllCapturesMap();
            delete map[tabId];
            await saveCapturesMap(map);
          });
          await updateBadgeForTab(tabId, 0);
          sendResponse({ ok: true });
          break;
        }

        case 'DOWNLOAD_AUDIO': {
          const { url, ext, timestamp, titleHint, filename, targetFormat, bitrate, alreadyConverted } =
            message.payload || {};
          if (!url) {
            sendResponse({ ok: false, error: 'Missing audio URL' });
            break;
          }
          const settings = await getSettings();
          const chosenFormat = (targetFormat || settings.outputFormat || 'mp3').toLowerCase();
          const sourceExt = (ext || 'm4a').toLowerCase();

          let downloadUrl = url;
          let finalExt = sourceExt;

          if (
            !alreadyConverted &&
            chosenFormat !== 'original' &&
            sourceExt !== chosenFormat &&
            (chosenFormat === 'mp3' || chosenFormat === 'wav')
          ) {
            const converted = await convertViaOffscreen(
              url,
              chosenFormat,
              Number(bitrate) || Number(settings.mp3Bitrate) || 192
            );
            downloadUrl = converted.dataUrl;
            finalExt = converted.ext;
          }

          const finalName = filename || formatFilename(finalExt, timestamp, titleHint);
          const downloadId = await chrome.downloads.download({
            url: downloadUrl,
            filename: finalName,
            saveAs: Boolean(settings.saveAs)
          });
          sendResponse({ ok: true, downloadId, filename: finalName, format: finalExt });
          break;
        }

        case 'GET_SETTINGS': {
          const settings = await getSettings();
          sendResponse({ ok: true, settings });
          break;
        }

        case 'UPDATE_SETTINGS': {
          const current = await getSettings();
          const updated = { ...current, ...(message.settings || {}) };
          await chrome.storage.local.set({ [SETTINGS_KEY]: updated });
          sendResponse({ ok: true, settings: updated });
          break;
        }

        default:
          sendResponse({ ok: false, error: 'Unknown message type' });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || 'Unexpected service worker error' });
    }
  })();
  return true;
});
