(() => {
  'use strict';

  if (window.__MVD_CONTENT_LOADED__) return;
  window.__MVD_CONTENT_LOADED__ = true;

  const DOWNLOAD_SVG = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 3v12"></path>
      <path d="m7 10 5 5 5-5"></path>
      <path d="M5 20h14"></path>
    </svg>
  `;

  const CHECK_SVG = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5"></path>
    </svg>
  `;

  const recentCaptures = [];
  const waitingCaptureResolvers = [];
  let toastTimer = null;
  let scanScheduled = false;

  function showToast(text, variant = 'info') {
    let toast = document.getElementById('mvd-toast-banner');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'mvd-toast-banner';
      toast.className = 'mvd-toast';
      document.documentElement.appendChild(toast);
    }
    toast.className = `mvd-toast mvd-toast-${variant}`;
    toast.textContent = text;

    requestAnimationFrame(() => {
      toast.classList.add('mvd-toast-visible');
    });

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove('mvd-toast-visible');
    }, 3200);
  }

  function recordCaptureLocally(item) {
    if (!item?.url) return;
    const exists = recentCaptures.some(
      (c) => c.url === item.url || (c.fingerprint && c.fingerprint === item.fingerprint)
    );
    if (!exists) {
      recentCaptures.unshift(item);
      if (recentCaptures.length > 30) recentCaptures.length = 30;
    }

    while (waitingCaptureResolvers.length > 0) {
      const resolve = waitingCaptureResolvers.shift();
      resolve(item);
    }
  }

  function waitForNextCapture(timeoutMs = 4500) {
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          const idx = waitingCaptureResolvers.indexOf(onCapture);
          if (idx !== -1) waitingCaptureResolvers.splice(idx, 1);
          resolve(null);
        }
      }, timeoutMs);

      function onCapture(item) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(item);
        }
      }

      waitingCaptureResolvers.push(onCapture);
    });
  }

  function getChatTitleHint() {
    const raw = (document.title || '').replace(/\(\d+\)\s*/g, '').replace(/\s*\|\s*Messenger.*$/i, '').replace(/\s*\|\s*Facebook.*$/i, '').trim();
    if (!raw || /^messenger$/i.test(raw) || /^facebook$/i.test(raw)) return '';
    return raw.slice(0, 28);
  }

  async function downloadCapture(item) {
    if (!item?.url) return false;
    const payload = {
      url: item.url,
      ext: item.ext || 'm4a',
      timestamp: item.timestamp || Date.now(),
      titleHint: getChatTitleHint()
    };

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'DOWNLOAD_AUDIO',
        payload
      });
      if (response?.ok) {
        showToast(`Saved ${response.filename}`, 'success');
        return true;
      }
    } catch {
      // Fallback to MAIN-world blob download if available
    }

    if (item.captureId) {
      window.postMessage(
        {
          target: 'MVD_INTERCEPTOR',
          type: 'DOWNLOAD_BLOB',
          captureId: item.captureId,
          filename: `Messenger_Voice_${Date.now()}.${item.ext || 'm4a'}`
        },
        '*'
      );
      showToast('Downloading voice message...', 'success');
      return true;
    }

    return false;
  }

  // Receive intercepted audio events from MAIN world
  window.addEventListener('message', async (event) => {
    if (event.source !== window || !event.data || event.data.source !== 'MVD_INTERCEPTOR') return;
    if (event.data.type !== 'AUDIO_CAPTURED' || !event.data.payload) return;

    const payload = event.data.payload;
    recordCaptureLocally(payload);

    try {
      await chrome.runtime.sendMessage({
        type: 'REGISTER_CAPTURE',
        payload: {
          ...payload,
          titleHint: getChatTitleHint()
        }
      });
    } catch {
      // Extension context may be reloading
    }
  });

  // Receive webRequest notifications from service worker
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'CAPTURE_ADDED' && message.item) {
      recordCaptureLocally(message.item);
      sendResponse({ ok: true });
    }
    return false;
  });

  function isVoicePlayButton(el) {
    if (!el) return false;
    const label = (el.getAttribute('aria-label') || '').toLowerCase();
    return (
      label.includes('play') ||
      label.includes('pause') ||
      label.includes('i-play') ||
      label.includes('voice') ||
      label.includes('audio')
    );
  }

  function hasDurationText(container) {
    const text = (container.innerText || container.textContent || '').trim();
    return /\b\d{1,2}:\d{2}\b/.test(text);
  }

  function findVoicePlayersInRoot() {
    const targets = [];
    const seenContainers = new Set();

    // Strategy A: Direct <audio> elements
    const audios = document.querySelectorAll('audio');
    for (const audio of audios) {
      const container = audio.closest('[role="row"], [role="gridcell"], [data-testid]') || audio.parentElement;
      if (container && !container.hasAttribute('data-mvd-attached') && !seenContainers.has(container)) {
        seenContainers.add(container);
        targets.push({ container, audioEl: audio, playBtn: null });
      }
    }

    // Strategy B: Messenger voice message bubbles (Play/Pause button + slider/waveform + MM:SS duration, no <video>)
    const sliders = document.querySelectorAll('[role="slider"]');
    for (const slider of sliders) {
      const container =
        slider.closest('[role="row"]') ||
        slider.closest('[role="gridcell"]') ||
        slider.parentElement?.parentElement;
      if (!container || container.hasAttribute('data-mvd-attached') || seenContainers.has(container)) {
        continue;
      }
      if (container.querySelector('video')) continue;

      const buttons = container.querySelectorAll('[role="button"], button');
      let playBtn = null;
      for (const btn of buttons) {
        if (isVoicePlayButton(btn)) {
          playBtn = btn;
          break;
        }
      }

      if (playBtn && hasDurationText(container)) {
        seenContainers.add(container);
        targets.push({ container, audioEl: container.querySelector('audio'), playBtn });
      }
    }

    // Strategy C: Play/Pause button with explicit voice/audio aria-label
    const labeledBtns = document.querySelectorAll(
      '[aria-label*="voice" i][role="button"], [aria-label*="audio" i][role="button"], button[aria-label*="voice" i], button[aria-label*="audio" i]'
    );
    for (const btn of labeledBtns) {
      const label = (btn.getAttribute('aria-label') || '').toLowerCase();
      // Exclude composer mic "Record a voice clip" button
      if (label.includes('record') || label.includes('send') || label.includes('mic')) continue;
      if (!label.includes('play') && !label.includes('pause')) continue;

      const container = btn.closest('[role="row"], [role="gridcell"]') || btn.parentElement?.parentElement;
      if (!container || container.hasAttribute('data-mvd-attached') || seenContainers.has(container)) {
        continue;
      }
      if (container.querySelector('video')) continue;

      seenContainers.add(container);
      targets.push({ container, audioEl: container.querySelector('audio'), playBtn: btn });
    }

    return targets;
  }

  function findAttachmentAnchor(container, playBtn, audioEl) {
    if (playBtn?.parentElement) return playBtn.parentElement;
    if (audioEl?.parentElement) return audioEl.parentElement;
    const slider = container.querySelector('[role="slider"]');
    if (slider?.parentElement) return slider.parentElement;
    return container;
  }

  function setElementsMuted(muted) {
    const audios = document.querySelectorAll('audio');
    for (const a of audios) {
      a.muted = muted;
    }
  }

  async function handleInlineDownloadClick(btn, container, playBtn, audioEl) {
    if (btn.classList.contains('mvd-loading')) return;

    // If this bubble already maps to a direct <audio src="https://...">
    const directSrc = audioEl?.currentSrc || audioEl?.src;
    if (directSrc && directSrc.startsWith('http')) {
      btn.classList.add('mvd-loading');
      const ok = await downloadCapture({ url: directSrc, ext: 'm4a', timestamp: Date.now() });
      btn.classList.remove('mvd-loading');
      if (ok) {
        btn.classList.add('mvd-done');
        btn.innerHTML = CHECK_SVG;
        setTimeout(() => {
          btn.classList.remove('mvd-done');
          btn.innerHTML = DOWNLOAD_SVG;
        }, 2000);
      }
      return;
    }

    // If bubble has already been linked to a captured clip
    const linkedUrl = container.dataset.mvdUrl;
    if (linkedUrl) {
      const matched = recentCaptures.find((c) => c.url === linkedUrl) || {
        url: linkedUrl,
        ext: container.dataset.mvdExt || 'm4a',
        timestamp: Date.now()
      };
      btn.classList.add('mvd-loading');
      const ok = await downloadCapture(matched);
      btn.classList.remove('mvd-loading');
      if (ok) {
        btn.classList.add('mvd-done');
        btn.innerHTML = CHECK_SVG;
        setTimeout(() => {
          btn.classList.remove('mvd-done');
          btn.innerHTML = DOWNLOAD_SVG;
        }, 2000);
      }
      return;
    }

    // Trigger playback briefly so Messenger fetches & decrypts the voice clip
    if (playBtn) {
      btn.classList.add('mvd-loading');
      showToast('Capturing voice message...', 'info');
      const capturePromise = waitForNextCapture(4500);

      setElementsMuted(true);
      playBtn.click();

      const captured = await capturePromise;

      // Pause playback if it's still playing
      const afterLabel = (playBtn.getAttribute('aria-label') || '').toLowerCase();
      if (afterLabel.includes('pause')) {
        playBtn.click();
      }
      setTimeout(() => setElementsMuted(false), 150);

      btn.classList.remove('mvd-loading');

      if (captured) {
        container.dataset.mvdUrl = captured.url;
        container.dataset.mvdExt = captured.ext || 'm4a';
        btn.classList.add('mvd-done');
        btn.innerHTML = CHECK_SVG;
        await downloadCapture(captured);
        setTimeout(() => {
          btn.classList.remove('mvd-done');
          btn.innerHTML = DOWNLOAD_SVG;
        }, 2000);
        return;
      }
    }

    showToast('Press Play on the voice message, then check the extension popup!', 'error');
  }

  function injectButtonsBatched(targets) {
    if (!targets.length) return;
    const BATCH = 20;
    let index = 0;

    function step() {
      const end = Math.min(index + BATCH, targets.length);
      for (; index < end; index++) {
        const { container, audioEl, playBtn } = targets[index];
        if (!container.isConnected || container.hasAttribute('data-mvd-attached')) continue;

        container.setAttribute('data-mvd-attached', '1');
        const anchor = findAttachmentAnchor(container, playBtn, audioEl);
        if (!anchor) continue;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mvd-dl-btn';
        btn.title = 'Download voice message';
        btn.setAttribute('aria-label', 'Download voice message');
        btn.innerHTML = DOWNLOAD_SVG;

        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          void handleInlineDownloadClick(btn, container, playBtn, audioEl);
        });

        anchor.appendChild(btn);
      }

      if (index < targets.length) {
        requestAnimationFrame(step);
      }
    }

    requestAnimationFrame(step);
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => {
      scanScheduled = false;
      const targets = findVoicePlayersInRoot();
      if (targets.length > 0) {
        injectButtonsBatched(targets);
      }
    });
  }

  // Initial scan + MutationObserver for SPA chat switching & incoming voice messages
  scheduleScan();
  const observer = new MutationObserver(() => {
    scheduleScan();
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true });
        scheduleScan();
      }
    });
  }
})();
