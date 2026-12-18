(() => {
  'use strict';

  const LAME_SAMPLE_RATES = new Set([8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]);

  function floatToInt16(float32Array) {
    const out = new Int16Array(float32Array.length);
    for (let i = 0; i < float32Array.length; i++) {
      const s = Math.max(-1, Math.min(1, float32Array[i]));
      out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    }
    return out;
  }

  function interleaveInt16(left, right) {
    const len = left.length;
    const out = new Int16Array(len * 2);
    for (let i = 0; i < len; i++) {
      out[i * 2] = left[i];
      out[i * 2 + 1] = right[i];
    }
    return out;
  }

  function encodeWavBlob(audioBuffer) {
    const channels = Math.min(2, audioBuffer.numberOfChannels);
    const sampleRate = audioBuffer.sampleRate;
    const left = floatToInt16(audioBuffer.getChannelData(0));
    const samples =
      channels === 2
        ? interleaveInt16(left, floatToInt16(audioBuffer.getChannelData(1)))
        : left;

    const dataByteLength = samples.length * 2;
    const buffer = new ArrayBuffer(44 + dataByteLength);
    const view = new DataView(buffer);

    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataByteLength, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataByteLength, true);

    const pcmBytes = new Uint8Array(buffer, 44);
    pcmBytes.set(new Uint8Array(samples.buffer));

    return new Blob([buffer], { type: 'audio/wav' });
  }

  async function encodeMp3Blob(audioBuffer, bitrate = 192, onProgress) {
    if (!window.lamejs?.Mp3Encoder) {
      throw new Error('MP3 encoder (lamejs) is not loaded');
    }

    const channels = Math.min(2, audioBuffer.numberOfChannels);
    const sampleRate = audioBuffer.sampleRate;
    const encoder = new window.lamejs.Mp3Encoder(channels, sampleRate, bitrate);

    const left = floatToInt16(audioBuffer.getChannelData(0));
    const right = channels === 2 ? floatToInt16(audioBuffer.getChannelData(1)) : null;

    const chunkSize = 1152 * 10;
    const mp3Chunks = [];
    const total = left.length;

    for (let i = 0; i < total; i += chunkSize) {
      const leftSlice = left.subarray(i, i + chunkSize);
      const mp3buf = right
        ? encoder.encodeBuffer(leftSlice, right.subarray(i, i + chunkSize))
        : encoder.encodeBuffer(leftSlice);
      if (mp3buf.length > 0) {
        mp3Chunks.push(new Uint8Array(mp3buf));
      }
      if (typeof onProgress === 'function') {
        onProgress(Math.min(0.95, (i + chunkSize) / total));
      }
      // Yield every ~20 chunks to keep UI responsive on longer voice messages
      if ((i / chunkSize) % 20 === 19) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    const endBuf = encoder.flush();
    if (endBuf.length > 0) {
      mp3Chunks.push(new Uint8Array(endBuf));
    }
    if (typeof onProgress === 'function') {
      onProgress(1);
    }

    return new Blob(mp3Chunks, { type: 'audio/mpeg' });
  }

  async function decodeToAudioBuffer(arrayBuffer, targetFormat) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('AudioContext is unavailable in this environment');
    }

    const ctx = new AudioCtx();
    let decoded;
    try {
      decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    } finally {
      try {
        await ctx.close();
      } catch {
        // Ignore close errors
      }
    }

    // Resample to 44.1 kHz if MP3 target and source sample rate is non-standard for MPEG
    if (targetFormat === 'mp3' && !LAME_SAMPLE_RATES.has(decoded.sampleRate)) {
      const targetRate = 44100;
      const channels = Math.min(2, decoded.numberOfChannels);
      const length = Math.max(1, Math.ceil(decoded.duration * targetRate));
      const offline = new OfflineAudioContext(channels, length, targetRate);
      const source = offline.createBufferSource();
      source.buffer = decoded;
      source.connect(offline.destination);
      source.start(0);
      return offline.startRendering();
    }

    return decoded;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('Failed to serialize converted audio'));
      reader.readAsDataURL(blob);
    });
  }

  async function convertAudio({ url, arrayBuffer, targetFormat = 'mp3', bitrate = 192, onProgress }) {
    const format = (targetFormat || 'mp3').toLowerCase();
    let sourceBuf = arrayBuffer;

    if (!sourceBuf) {
      if (!url) throw new Error('No audio source provided');
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Failed to fetch audio (${response.status})`);
      }
      sourceBuf = await response.arrayBuffer();
    }

    const decoded = await decodeToAudioBuffer(sourceBuf, format);
    let outBlob;
    if (format === 'wav') {
      if (typeof onProgress === 'function') onProgress(0.5);
      outBlob = encodeWavBlob(decoded);
      if (typeof onProgress === 'function') onProgress(1);
    } else {
      outBlob = await encodeMp3Blob(decoded, Number(bitrate) || 192, onProgress);
    }

    const dataUrl = await blobToDataUrl(outBlob);
    return {
      blob: outBlob,
      dataUrl,
      ext: format === 'wav' ? 'wav' : 'mp3',
      mime: format === 'wav' ? 'audio/wav' : 'audio/mpeg',
      size: outBlob.size,
      duration: decoded.duration
    };
  }

  window.MVDAudioConverter = {
    convertAudio,
    blobToDataUrl
  };
})();
