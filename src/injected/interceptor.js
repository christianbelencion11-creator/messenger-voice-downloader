(() => {
  'use strict';

  if (window.__MVD_INTERCEPTOR_LOADED__) return;
  window.__MVD_INTERCEPTOR_LOADED__ = true;

  const MAX_BLOBS = 40;
  const MAX_RECENT_URLS = 50;
  const MAX_CONVERT_BYTES = 20 * 1024 * 1024; // 20 MB cap for data-URL serialization
  const MIN_AUDIO_BYTES = 2048; // Filter tiny UI clicks/pops

  const blobUrlRegistry = new Map(); // blobUrl -> { blob, createdAt }
  const capturedBlobs = new Map(); // captureId -> { blob, ext, mime, filename }
  const emittedKeys = new Set();

  function rememberKey(key) {
    if (emittedKeys.has(key)) return false;
    emittedKeys.add(key);
    if (emittedKeys.size > 200) {
      const first = emittedKeys.values().next().value;
      emittedKeys.delete(first);
    }
    return true;
  }

  function makeId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function mimeToExt(mime) {
    if (!mime) return null;
    const clean = mime.split(';')[0].trim().toLowerCase();
    const map = {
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
    return map[clean] || null;
  }

  function detectMagicAudio(bytes) {
    if (!bytes || bytes.length < 12) return null;

    // MP4 / M4A container: ....ftyp
    if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
      return { mime: 'audio/mp4', ext: 'm4a' };
    }
    // Ogg: OggS
    if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
      return { mime: 'audio/ogg', ext: 'ogg' };
    }
    // WAV: RIFF....WAVE
    if (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
    ) {
      return { mime: 'audio/wav', ext: 'wav' };
    }
    // MP3 ID3 tag or frame sync
    if (
      (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
    ) {
      return { mime: 'audio/mpeg', ext: 'mp3' };
    }
    // WebM / Matroska EBML
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
      return { mime: 'audio/webm', ext: 'webm' };
    }
    // FLAC
    if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
      return { mime: 'audio/flac', ext: 'flac' };
    }
    // ADTS AAC
    if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) {
      return { mime: 'audio/aac', ext: 'aac' };
    }
    return null;
  }

  function storeBlob(captureId, entry) {
    capturedBlobs.set(captureId, entry);
    while (capturedBlobs.size > MAX_BLOBS) {
      const oldest = capturedBlobs.keys().next().value;
      capturedBlobs.delete(oldest);
    }
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
      reader.readAsDataURL(blob);
    });
  }

  function postCapture(payload) {
    window.postMessage(
      {
        source: 'MVD_INTERCEPTOR',
        type: 'AUDIO_CAPTURED',
        payload
      },
      '*'
    );
  }

  async function emitBlobCapture(blob, via, hintMime, hintUrl) {
    if (!blob || blob.size < MIN_AUDIO_BYTES || blob.size > MAX_CONVERT_BYTES) return;

    let detected = null;
    try {
      const headBuf = await blob.slice(0, 16).arrayBuffer();
      detected = detectMagicAudio(new Uint8Array(headBuf));
    } catch {
      detected = null;
    }

    const declaredMime = blob.type || hintMime || '';
    const ext = detected?.ext || mimeToExt(declaredMime) || 'm4a';
    const mime = detected?.mime || (declaredMime.startsWith('audio/') ? declaredMime : `audio/${ext === 'm4a' ? 'mp4' : ext}`);

    // Skip obvious non-audio blobs when magic bytes are unknown and declared MIME isn't audio
    if (!detected && !declaredMime.toLowerCase().startsWith('audio/') && via === 'createObjectURL') {
      return;
    }

    let dataUrl;
    try {
      const typedBlob = blob.type ? blob : new Blob([blob], { type: mime });
      dataUrl = await blobToDataUrl(typedBlob);
    } catch {
      return;
    }

    const fingerprint = `${ext}:${blob.size}:${dataUrl.slice(0, 48)}:${dataUrl.slice(-48)}`;
    if (!rememberKey(fingerprint)) return;

    const captureId = makeId();
    storeBlob(captureId, { blob, ext, mime });

    postCapture({
      captureId,
      url: dataUrl,
      blobUrl: hintUrl || null,
      mime,
      ext,
      size: blob.size,
      via,
      fingerprint,
      isEncryptedDecrypted: true,
      timestamp: Date.now()
    });
  }

  function isLikelyAudioUrl(url) {
    if (!url || typeof url !== 'string') return false;
    if (url.startsWith('data:') || url.startsWith('chrome-extension:')) return false;
    const lower = url.toLowerCase();
    // Exclude static Facebook UI sound effects if they are small static assets
    if (lower.includes('static.xx.fbcdn.net') && !lower.includes('audioclip')) {
      return false;
    }
    return (
      lower.includes('audioclip') ||
      lower.includes('audio_clip') ||
      lower.includes('voice_message') ||
      lower.includes('fbsbx.com') ||
      lower.includes('fbcdn.net')
    );
  }

  function inferExtFromUrl(url, contentType) {
    const fromMime = mimeToExt(contentType);
    if (fromMime) return fromMime;
    const match = url.match(/\.(m4a|mp4|mp3|ogg|opus|webm|aac|wav|flac)(?:[?#]|$)/i);
    if (match) {
      const raw = match[1].toLowerCase();
      return raw === 'mp4' ? 'm4a' : raw === 'opus' ? 'ogg' : raw;
    }
    return 'm4a';
  }

  function emitRemoteUrlCapture(url, via, contentType, size) {
    if (!url || typeof url !== 'string') return;
    if (url.startsWith('blob:')) {
      const entry = blobUrlRegistry.get(url);
      if (entry?.blob) {
        void emitBlobCapture(entry.blob, via, contentType, url);
      }
      return;
    }
    if (!url.startsWith('http://') && !url.startsWith('https://')) return;
    if (url.includes('static.xx.fbcdn.net')) return;
    if (!rememberKey(`url:${url}`)) return;

    const ext = inferExtFromUrl(url, contentType);
    const mime = contentType || `audio/${ext === 'm4a' ? 'mp4' : ext}`;

    postCapture({
      captureId: makeId(),
      url,
      mime,
      ext,
      size: typeof size === 'number' ? size : null,
      via,
      fingerprint: `url:${url}`,
      isEncryptedDecrypted: false,
      timestamp: Date.now()
    });
  }

  // 1. Hook URL.createObjectURL to capture decrypted Blob audio URLs
  const origCreateObjectURL = URL.createObjectURL;
  URL.createObjectURL = function patchedCreateObjectURL(obj) {
    const resultUrl = origCreateObjectURL.call(URL, obj);
    try {
      if (obj instanceof Blob && obj.size >= MIN_AUDIO_BYTES && obj.size <= MAX_CONVERT_BYTES) {
        blobUrlRegistry.set(resultUrl, { blob: obj, createdAt: Date.now() });
        while (blobUrlRegistry.size > MAX_RECENT_URLS) {
          const oldest = blobUrlRegistry.keys().next().value;
          blobUrlRegistry.delete(oldest);
        }
        const t = (obj.type || '').toLowerCase();
        if (t.startsWith('audio/') || t === 'application/ogg') {
          void emitBlobCapture(obj, 'createObjectURL', t, resultUrl);
        }
      }
    } catch {
      // Never break page behavior
    }
    return resultUrl;
  };

  // 2. Hook HTMLMediaElement.play & src setter & Audio constructor
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function patchedPlay(...args) {
    try {
      if (this.tagName === 'AUDIO' || this instanceof HTMLAudioElement) {
        const src = this.currentSrc || this.src;
        if (src) {
          if (src.startsWith('blob:')) {
            emitRemoteUrlCapture(src, 'audio.play');
          } else if (isLikelyAudioUrl(src)) {
            emitRemoteUrlCapture(src, 'audio.play');
          }
        }
      }
    } catch {
      // Ignore
    }
    return origPlay.apply(this, args);
  };

  const srcDescriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
  if (srcDescriptor && srcDescriptor.set && srcDescriptor.get) {
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      configurable: true,
      enumerable: srcDescriptor.enumerable,
      get() {
        return srcDescriptor.get.call(this);
      },
      set(val) {
        try {
          if ((this.tagName === 'AUDIO' || this instanceof HTMLAudioElement) && typeof val === 'string' && val) {
            if (val.startsWith('blob:') || isLikelyAudioUrl(val)) {
              emitRemoteUrlCapture(val, 'audio.src');
            }
          }
        } catch {
          // Ignore
        }
        return srcDescriptor.set.call(this, val);
      }
    });
  }

  const OrigAudio = window.Audio;
  if (typeof OrigAudio === 'function') {
    window.Audio = function PatchedAudio(src) {
      const instance = new OrigAudio(src);
      try {
        if (typeof src === 'string' && src) {
          if (src.startsWith('blob:') || isLikelyAudioUrl(src)) {
            emitRemoteUrlCapture(src, 'new Audio()');
          }
        }
      } catch {
        // Ignore
      }
      return instance;
    };
    window.Audio.prototype = OrigAudio.prototype;
  }

  // 3. Hook BaseAudioContext.decodeAudioData (used by E2EE voice player in WebAudio mode)
  const AudioCtxProto = (window.BaseAudioContext || window.AudioContext)?.prototype;
  if (AudioCtxProto && typeof AudioCtxProto.decodeAudioData === 'function') {
    const origDecodeAudioData = AudioCtxProto.decodeAudioData;
    AudioCtxProto.decodeAudioData = function patchedDecodeAudioData(audioData, successCb, errorCb) {
      let clonedBytes = null;
      try {
        if (
          audioData instanceof ArrayBuffer &&
          audioData.byteLength >= MIN_AUDIO_BYTES &&
          audioData.byteLength <= MAX_CONVERT_BYTES
        ) {
          const head = new Uint8Array(audioData, 0, Math.min(16, audioData.byteLength));
          const detected = detectMagicAudio(head);
          if (detected) {
            clonedBytes = {
              buffer: audioData.slice(0),
              detected
            };
          }
        }
      } catch {
        clonedBytes = null;
      }

      const promise = origDecodeAudioData.call(this, audioData, successCb, errorCb);

      if (clonedBytes) {
        // Only emit if decoded duration looks like a real clip (>= 0.4s) to avoid UI sound effects
        const handleDecoded = (decoded) => {
          if (!decoded || decoded.duration >= 0.4) {
            const blob = new Blob([clonedBytes.buffer], { type: clonedBytes.detected.mime });
            void emitBlobCapture(blob, 'decodeAudioData', clonedBytes.detected.mime);
          }
        };
        if (promise && typeof promise.then === 'function') {
          void (async () => {
            try {
              handleDecoded(await promise);
            } catch {
              // Ignore failed decode
            }
          })();
        } else {
          const blob = new Blob([clonedBytes.buffer], { type: clonedBytes.detected.mime });
          void emitBlobCapture(blob, 'decodeAudioData', clonedBytes.detected.mime);
        }
      }

      return promise;
    };
  }

  // 4. Hook MediaSource / SourceBuffer for MSE-streamed audio clips
  if (typeof window.MediaSource === 'function' && typeof window.SourceBuffer === 'function') {
    const sbChunks = new WeakMap();
    const origAddSourceBuffer = MediaSource.prototype.addSourceBuffer;
    MediaSource.prototype.addSourceBuffer = function patchedAddSourceBuffer(type) {
      const sb = origAddSourceBuffer.call(this, type);
      try {
        if (typeof type === 'string' && type.toLowerCase().includes('audio')) {
          sbChunks.set(sb, { type, chunks: [], totalBytes: 0, timer: null });
        }
      } catch {
        // Ignore
      }
      return sb;
    };

    const origAppendBuffer = SourceBuffer.prototype.appendBuffer;
    SourceBuffer.prototype.appendBuffer = function patchedAppendBuffer(data) {
      try {
        const state = sbChunks.get(this);
        if (state && data) {
          const view = data instanceof ArrayBuffer
            ? new Uint8Array(data.slice(0))
            : ArrayBuffer.isView(data)
              ? new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
              : null;
          if (view && state.totalBytes + view.byteLength <= MAX_CONVERT_BYTES) {
            state.chunks.push(view);
            state.totalBytes += view.byteLength;
            clearTimeout(state.timer);
            state.timer = setTimeout(() => {
              if (state.totalBytes >= MIN_AUDIO_BYTES && state.chunks.length > 0) {
                const combined = new Blob(state.chunks, { type: state.type.split(';')[0] });
                state.chunks = [];
                state.totalBytes = 0;
                void emitBlobCapture(combined, 'MediaSource', state.type);
              }
            }, 650);
          }
        }
      } catch {
        // Ignore
      }
      return origAppendBuffer.call(this, data);
    };
  }

  // 5. Hook window.fetch & XMLHttpRequest for direct CDN audio fetches
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function patchedFetch(input, init) {
      const response = await origFetch.apply(this, arguments);
      try {
        const reqUrl = typeof input === 'string' ? input : input?.url || response.url;
        const ct = (response.headers?.get('content-type') || '').toLowerCase();
        const clHeader = response.headers?.get('content-length');
        const size = clHeader ? parseInt(clHeader, 10) : null;

        const isAudioCt = ct.startsWith('audio/');
        const isMessengerClip =
          reqUrl &&
          (reqUrl.includes('audioclip') || reqUrl.includes('audio_clip') || reqUrl.includes('voice_message'));

        if (isAudioCt || isMessengerClip) {
          emitRemoteUrlCapture(response.url || reqUrl, 'fetch', ct, Number.isFinite(size) ? size : null);
        }
      } catch {
        // Never break fetch
      }
      return response;
    };
  }

  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function patchedOpen(method, url, ...rest) {
    this.__mvdUrl = typeof url === 'string' ? url : String(url || '');
    return origXhrOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function patchedSend(...args) {
    this.addEventListener(
      'load',
      () => {
        try {
          const ct = (this.getResponseHeader('content-type') || '').toLowerCase();
          const url = this.responseURL || this.__mvdUrl || '';
          const isAudioCt = ct.startsWith('audio/');
          const isMessengerClip =
            url.includes('audioclip') || url.includes('audio_clip') || url.includes('voice_message');
          if (isAudioCt || isMessengerClip) {
            emitRemoteUrlCapture(url, 'xhr', ct, null);
          }
        } catch {
          // Ignore
        }
      },
      { once: true }
    );
    return origXhrSend.apply(this, args);
  };

  // Allow content script to trigger direct same-origin blob download fallback
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.target !== 'MVD_INTERCEPTOR') return;
    if (event.data.type === 'DOWNLOAD_BLOB') {
      const entry = capturedBlobs.get(event.data.captureId);
      if (!entry?.blob) return;
      const objUrl = origCreateObjectURL.call(URL, entry.blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = event.data.filename || `Messenger_Voice.${entry.ext || 'm4a'}`;
      a.style.display = 'none';
      document.documentElement.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(objUrl);
      }, 2000);
    }
  });
})();
