'use strict';

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'OFFSCREEN_CONVERTER') return false;

  (async () => {
    try {
      if (message.type === 'CONVERT_AUDIO') {
        const { url, targetFormat, bitrate } = message.payload || {};
        const converted = await window.MVDAudioConverter.convertAudio({
          url,
          targetFormat: targetFormat || 'mp3',
          bitrate: bitrate || 192
        });
        sendResponse({
          ok: true,
          dataUrl: converted.dataUrl,
          ext: converted.ext,
          mime: converted.mime,
          size: converted.size,
          duration: converted.duration
        });
        return;
      }

      sendResponse({ ok: false, error: 'Unsupported offscreen converter action' });
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || 'Audio conversion failed' });
    }
  })();

  return true;
});
