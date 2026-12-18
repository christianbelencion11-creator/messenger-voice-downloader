'use strict';

const statusPill = document.getElementById('status-pill');
const captureCount = document.getElementById('capture-count');
const tabClipsBtn = document.getElementById('tab-clips-btn');
const tabConverterBtn = document.getElementById('tab-converter-btn');
const panelClips = document.getElementById('panel-clips');
const panelConverter = document.getElementById('panel-converter');

const outputFormatSelect = document.getElementById('output-format-select');
const downloadAllBtn = document.getElementById('download-all-btn');
const clearBtn = document.getElementById('clear-btn');
const emptyState = document.getElementById('empty-state');
const openMessengerBtn = document.getElementById('open-messenger-btn');
const clipsList = document.getElementById('clips-list');
const saveAsToggle = document.getElementById('save-as-toggle');
const footerMsg = document.getElementById('footer-msg');

// Converter tab elements
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const selectedFileCard = document.getElementById('selected-file-card');
const selectedFileName = document.getElementById('selected-file-name');
const selectedFileMeta = document.getElementById('selected-file-meta');
const convTargetFormat = document.getElementById('conv-target-format');
const bitrateField = document.getElementById('bitrate-field');
const convBitrate = document.getElementById('conv-bitrate');
const convProgressWrap = document.getElementById('conv-progress-wrap');
const convProgressBar = document.getElementById('conv-progress-bar');
const convStatusText = document.getElementById('conv-status-text');
const convertBtn = document.getElementById('convert-btn');
const convResultWrap = document.getElementById('conv-result-wrap');
const convPreviewAudio = document.getElementById('conv-preview-audio');

let currentTabId = null;
let currentClips = [];
let selectedLocalFile = null;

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

function switchTab(tab) {
  const isClips = tab === 'clips';
  tabClipsBtn.classList.toggle('active', isClips);
  tabClipsBtn.setAttribute('aria-selected', String(isClips));
  tabConverterBtn.classList.toggle('active', !isClips);
  tabConverterBtn.setAttribute('aria-selected', String(!isClips));
  panelClips.classList.toggle('hidden', !isClips);
  panelConverter.classList.toggle('hidden', isClips);
}

function buildButtonLabel(format) {
  if (format === 'original') return 'Download';
  return `Save ${format.toUpperCase()}`;
}

async function downloadClip(clip, btnEl) {
  if (!clip?.url) return;
  const targetFormat = outputFormatSelect.value || 'mp3';
  const originalLabel = buildButtonLabel(targetFormat);

  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = targetFormat === 'original' ? 'Saving...' : 'Converting...';
  }

  try {
    const res = await chrome.runtime.sendMessage({
      type: 'DOWNLOAD_AUDIO',
      payload: {
        url: clip.url,
        ext: clip.ext || 'm4a',
        timestamp: clip.timestamp,
        titleHint: clip.titleHint || '',
        targetFormat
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
        btnEl.textContent = buildButtonLabel(outputFormatSelect.value || 'mp3');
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

  const chosenFormat = outputFormatSelect.value || 'mp3';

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
    const srcExt = (clip.ext || 'm4a').toUpperCase();
    extBadge.textContent =
      chosenFormat !== 'original' && chosenFormat.toUpperCase() !== srcExt
        ? `${srcExt} → ${chosenFormat.toUpperCase()}`
        : srcExt;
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
    dlBtn.className = 'btn btn-primary clip-dl-btn';
    dlBtn.textContent = buildButtonLabel(chosenFormat);
    dlBtn.addEventListener('click', () => {
      void downloadClip(clip, dlBtn);
    });

    top.appendChild(meta);
    top.appendChild(dlBtn);
    li.appendChild(top);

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
    outputFormatSelect.value = settingsRes.settings.outputFormat || 'mp3';
    convBitrate.value = String(settingsRes.settings.mp3Bitrate || 192);
    setFooterFeedback(
      outputFormatSelect.value === 'original'
        ? 'Format: Original'
        : `Default: ${outputFormatSelect.value.toUpperCase()}`
    );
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

tabClipsBtn.addEventListener('click', () => switchTab('clips'));
tabConverterBtn.addEventListener('click', () => switchTab('converter'));

outputFormatSelect.addEventListener('change', async () => {
  const outputFormat = outputFormatSelect.value;
  await chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    settings: { outputFormat }
  });
  setFooterFeedback(outputFormat === 'original' ? 'Saving original format' : `Saving as ${outputFormat.toUpperCase()}`);
  renderClips(currentClips);
});

downloadAllBtn.addEventListener('click', async () => {
  if (!currentClips.length) return;
  const targetFormat = outputFormatSelect.value || 'mp3';
  downloadAllBtn.disabled = true;
  downloadAllBtn.textContent = targetFormat === 'original' ? 'Saving...' : 'Converting...';
  let savedCount = 0;

  for (const clip of currentClips) {
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'DOWNLOAD_AUDIO',
        payload: {
          url: clip.url,
          ext: clip.ext || 'm4a',
          timestamp: clip.timestamp,
          titleHint: clip.titleHint || '',
          targetFormat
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

// Built-in Audio Converter Logic
function setSelectedFile(file) {
  if (!file) return;
  selectedLocalFile = file;
  selectedFileName.textContent = file.name;
  selectedFileMeta.textContent = `${formatBytes(file.size)} • ${file.type || 'audio file'}`;
  selectedFileCard.classList.remove('hidden');
  convProgressWrap.classList.add('hidden');
  convResultWrap.classList.add('hidden');
  convProgressBar.style.width = '0%';
  convertBtn.disabled = false;
}

dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});

fileInput.addEventListener('change', () => {
  if (fileInput.files?.[0]) {
    setSelectedFile(fileInput.files[0]);
  }
});

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('drag-over');
});

dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('drag-over');
});

dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  const file = e.dataTransfer?.files?.[0];
  if (file) setSelectedFile(file);
});

convTargetFormat.addEventListener('change', () => {
  const isMp3 = convTargetFormat.value === 'mp3';
  bitrateField.classList.toggle('hidden', !isMp3);
});

convertBtn.addEventListener('click', async () => {
  if (!selectedLocalFile) return;

  const targetFormat = convTargetFormat.value || 'mp3';
  const bitrate = Number(convBitrate.value) || 192;

  convertBtn.disabled = true;
  convertBtn.textContent = 'Converting...';
  convProgressWrap.classList.remove('hidden');
  convProgressBar.style.width = '12%';
  convStatusText.textContent = 'Decoding audio...';

  try {
    const buf = await selectedLocalFile.arrayBuffer();
    const result = await window.MVDAudioConverter.convertAudio({
      arrayBuffer: buf,
      targetFormat,
      bitrate,
      onProgress: (ratio) => {
        const pct = Math.max(15, Math.min(100, Math.round(ratio * 100)));
        convProgressBar.style.width = `${pct}%`;
        convStatusText.textContent = `Encoding ${targetFormat.toUpperCase()}... ${pct}%`;
      }
    });

    convPreviewAudio.src = result.dataUrl;
    convResultWrap.classList.remove('hidden');
    convStatusText.textContent = `Done (${formatBytes(result.size)}) — saving...`;

    const baseName = selectedLocalFile.name.replace(/\.[^.]+$/, '') || 'converted_audio';
    const safeBase = baseName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'converted_audio';
    const outFilename = `${safeBase}.${result.ext}`;

    const dlRes = await chrome.runtime.sendMessage({
      type: 'DOWNLOAD_AUDIO',
      payload: {
        url: result.dataUrl,
        ext: result.ext,
        filename: outFilename,
        alreadyConverted: true
      }
    });

    if (dlRes?.ok) {
      convStatusText.textContent = `Saved ${outFilename} (${formatBytes(result.size)})`;
      setFooterFeedback(`Converted to ${result.ext.toUpperCase()}`);
    } else {
      convStatusText.textContent = dlRes?.error || 'Failed to save converted file';
    }
  } catch (err) {
    convStatusText.textContent = err?.message || 'Could not decode this audio file';
    setFooterFeedback('Conversion failed');
  } finally {
    convertBtn.disabled = false;
    convertBtn.textContent = 'Convert & Save';
  }
});

document.addEventListener('DOMContentLoaded', () => {
  void loadState();
});
