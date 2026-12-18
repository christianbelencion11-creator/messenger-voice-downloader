'use strict';

const statusPill = document.getElementById('status-pill');
const captureCount = document.getElementById('capture-count');
const downloadAllBtn = document.getElementById('download-all-btn');
const clearBtn = document.getElementById('clear-btn');
const emptyState = document.getElementById('empty-state');
const openMessengerBtn = document.getElementById('open-messenger-btn');
const clipsList = document.getElementById('clips-list');
const saveAsToggle = document.getElementById('save-as-toggle');
const footerMsg = document.getElementById('footer-msg');

let currentTabId = null;
let currentClips = [];

function isMessengerTab(url) {
  if (!url) return false;
  return (
    url.startsWith('https://www.messenger.com') ||
    url.includes('.messenger.com') ||
    url.startsWith('https://www.facebook.com') ||
    url.startsWith('https://web.facebook.com')
  );
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch {
    return '';
  }
}

function setFooterFeedback(text) {
  footerMsg.textContent = text;
}

async function downloadClip(clip, btnEl) {
  if (!clip?.url) return;
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = 'Saving...';
  }
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'DOWNLOAD_AUDIO',
      payload: {
        url: clip.url,
        ext: clip.ext || 'm4a',
        timestamp: clip.timestamp,
        titleHint: clip.titleHint || ''
      }
    });
    if (res?.ok) {
      setFooterFeedback(`Saved ${res.filename}`);
      if (btnEl) btnEl.textContent = 'Saved!';
    } else {
      setFooterFeedback(res?.error || 'Download failed');
      if (btnEl) btnEl.textContent = 'Retry';
    }
  } catch (err) {
    setFooterFeedback(err?.message || 'Download error');
    if (btnEl) btnEl.textContent = 'Retry';
  } finally {
    if (btnEl) {
      setTimeout(() => {
        btnEl.disabled = false;
        btnEl.textContent = 'Download';
      }, 1400);
    }
  }
}

function renderClips(clips) {
  currentClips = Array.isArray(clips) ? clips : [];
  captureCount.textContent = String(currentClips.length);
  downloadAllBtn.disabled = currentClips.length === 0;
  clearBtn.disabled = currentClips.length === 0;

  clipsList.innerHTML = '';

  if (currentClips.length === 0) {
    emptyState.classList.remove('hidden');
    clipsList.classList.add('hidden');
    return;
  }

  emptyState.classList.add('hidden');
  clipsList.classList.remove('hidden');

  for (let i = 0; i < currentClips.length; i++) {
    const clip = currentClips[i];
    const li = document.createElement('li');
    li.className = 'clip-card';

    const top = document.createElement('div');
    top.className = 'clip-top';

    const meta = document.createElement('div');
    meta.className = 'clip-meta';

    const title = document.createElement('div');
    title.className = 'clip-title';
    const labelBase = clip.titleHint ? `Voice (${clip.titleHint})` : `Voice Message #${currentClips.length - i}`;
    title.textContent = labelBase;

    const badges = document.createElement('div');
    badges.className = 'clip-badges';

    const extBadge = document.createElement('span');
    extBadge.className = 'badge badge-ext';
    extBadge.textContent = (clip.ext || 'm4a').toUpperCase();
    badges.appendChild(extBadge);

    if (clip.isEncryptedDecrypted) {
      const e2eeBadge = document.createElement('span');
      e2eeBadge.className = 'badge badge-e2ee';
      e2eeBadge.textContent = 'Decrypted';
      badges.appendChild(e2eeBadge);
    }

    const sizeStr = formatBytes(clip.size);
    const timeStr = formatTime(clip.timestamp);
    const infoText = [timeStr, sizeStr].filter(Boolean).join(' • ');
    if (infoText) {
      const infoBadge = document.createElement('span');
      infoBadge.className = 'badge badge-info';
      infoBadge.textContent = infoText;
      badges.appendChild(infoBadge);
    }

    meta.appendChild(title);
    meta.appendChild(badges);

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'btn btn-primary';
    dlBtn.textContent = 'Download';
    dlBtn.addEventListener('click', () => {
      void downloadClip(clip, dlBtn);
    });

    top.appendChild(meta);
    top.appendChild(dlBtn);
    li.appendChild(top);

    // Inline preview audio player
    const audio = document.createElement('audio');
    audio.className = 'clip-audio';
    audio.controls = true;
    audio.preload = 'metadata';
    audio.src = clip.url;
    li.appendChild(audio);

    clipsList.appendChild(li);
  }
}

async function loadState() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTabId = tab?.id ?? null;

  const activeOnMessenger = isMessengerTab(tab?.url);
  if (activeOnMessenger) {
    statusPill.textContent = 'Messenger Active';
    statusPill.classList.add('active');
    openMessengerBtn.classList.add('hidden');
  } else {
    statusPill.textContent = 'Not on Messenger';
    statusPill.classList.remove('active');
    openMessengerBtn.classList.remove('hidden');
  }

  const settingsRes = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
  if (settingsRes?.ok && settingsRes.settings) {
    saveAsToggle.checked = Boolean(settingsRes.settings.saveAs);
  }

  if (currentTabId !== null) {
    const res = await chrome.runtime.sendMessage({
      type: 'GET_CAPTURES',
      tabId: currentTabId
    });
    renderClips(res?.items || []);
  } else {
    renderClips([]);
  }
}

downloadAllBtn.addEventListener('click', async () => {
  if (!currentClips.length) return;
  downloadAllBtn.disabled = true;
  downloadAllBtn.textContent = 'Saving...';
  let savedCount = 0;

  for (const clip of currentClips) {
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'DOWNLOAD_AUDIO',
        payload: {
          url: clip.url,
          ext: clip.ext || 'm4a',
          timestamp: clip.timestamp,
          titleHint: clip.titleHint || ''
        }
      });
      if (res?.ok) savedCount++;
    } catch {
      // Continue remaining clips
    }
  }

  setFooterFeedback(`Downloaded ${savedCount}/${currentClips.length} clips`);
  downloadAllBtn.textContent = 'Download All';
  downloadAllBtn.disabled = currentClips.length === 0;
});

clearBtn.addEventListener('click', async () => {
  if (currentTabId === null) return;
  await chrome.runtime.sendMessage({
    type: 'CLEAR_CAPTURES',
    tabId: currentTabId
  });
  renderClips([]);
  setFooterFeedback('Cleared captured list');
});

saveAsToggle.addEventListener('change', async () => {
  await chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    settings: { saveAs: saveAsToggle.checked }
  });
  setFooterFeedback(saveAsToggle.checked ? 'Save As dialog enabled' : 'Auto-save enabled');
});

openMessengerBtn.addEventListener('click', async () => {
  await chrome.tabs.create({ url: 'https://www.messenger.com/' });
  window.close();
});

document.addEventListener('DOMContentLoaded', () => {
  void loadState();
});
