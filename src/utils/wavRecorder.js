// Voice prompt recorder (Ray): captures the system's DEFAULT audio
// input — the laptop mic, or buds/headset whenever Windows has them set
// as the default input — and returns a 16 kHz mono WAV as base64, the
// format the transcription model accepts. Plain Web Audio, no deps.

function downsample(buffer, fromRate, toRate) {
  if (fromRate === toRate) return buffer;
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.round(buffer.length / ratio));
  let oi = 0; let bi = 0;
  while (oi < out.length) {
    const next = Math.round((oi + 1) * ratio);
    let sum = 0; let count = 0;
    for (let i = bi; i < next && i < buffer.length; i++) { sum += buffer[i]; count++; }
    out[oi] = count ? sum / count : 0;
    oi++; bi = next;
  }
  return out;
}

function encodeWavBase64(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buffer);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  writeStr(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++, off += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/** Streaming recorder for VOICE MODE (Ray): records continuously from
 *  the default input device and lets the caller pull out any segment
 *  as a WAV snapshot — voice mode transcribes a fresh segment every
 *  few seconds so words keep landing in the prompt box while he talks.
 *  segment(fromSample) → { base64, peak, seconds, endSample }. */
export async function startStreamingRecorder() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  // The context is created AFTER an await (the mic request), so Chromium
  // can start it SUSPENDED — then onaudioprocess never fires and every
  // "recording" is pure silence (the root cause of the mic typing
  // nothing, and of the earlier silence-hallucination). Force it live.
  if (ctx.state === 'suspended') { try { await ctx.resume(); } catch { /* retried per tick */ } }
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const chunks = [];
  let total = 0;
  processor.onaudioprocess = (e) => {
    const d = new Float32Array(e.inputBuffer.getChannelData(0));
    chunks.push(d);
    total += d.length;
  };
  source.connect(processor);
  processor.connect(ctx.destination);
  const fromRate = ctx.sampleRate;
  function slice(fromSample, toSample) {
    const out = new Float32Array(Math.max(0, toSample - fromSample));
    let written = 0;
    let pos = 0;
    for (const c of chunks) {
      const cStart = pos;
      const cEnd = pos + c.length;
      pos = cEnd;
      const s = Math.max(fromSample, cStart);
      const e = Math.min(toSample, cEnd);
      if (e > s) { out.set(c.subarray(s - cStart, e - cStart), written); written += e - s; }
    }
    return out.subarray(0, written);
  }
  return {
    sampleRate: fromRate,
    state: () => ctx.state,
    async ensureRunning() {
      if (ctx.state === 'suspended') { try { await ctx.resume(); } catch { /* best effort */ } }
    },
    /** Peak level of the last ~0.5s of captured audio (0..1) — drives
     *  the live mic-level bars so the user can SEE the mic hearing him. */
    recentPeak() {
      const n = Math.floor(fromRate * 0.5);
      const seg = slice(Math.max(0, total - n), total);
      let p = 0;
      for (let i = 0; i < seg.length; i++) { const a = Math.abs(seg[i]); if (a > p) p = a; }
      return p;
    },
    segment(fromSample) {
      const seg = slice(fromSample, total);
      let peak = 0;
      for (let i = 0; i < seg.length; i++) { const a = Math.abs(seg[i]); if (a > peak) peak = a; }
      return {
        base64: encodeWavBase64(downsample(seg, fromRate, 16000), 16000),
        peak,
        seconds: fromRate ? seg.length / fromRate : 0,
        endSample: total,
      };
    },
    async stop() {
      try { processor.disconnect(); } catch { /* already closed */ }
      try { source.disconnect(); } catch { /* already closed */ }
      stream.getTracks().forEach((t) => t.stop());
      await ctx.close();
    },
  };
}

/** Start recording. Resolves to a handle whose stop() returns the
 *  base64 WAV. Throws when no microphone is available/allowed. */
export async function startRecording() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const chunks = [];
  processor.onaudioprocess = (e) => { chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  source.connect(processor);
  processor.connect(ctx.destination);
  return {
    /** Returns { base64, peak, seconds } — peak/seconds let the caller
     *  refuse near-silent recordings instead of sending them away
     *  (a chat model hallucinates a reply when given silence). */
    async stop() {
      try { processor.disconnect(); } catch { /* already closed */ }
      try { source.disconnect(); } catch { /* already closed */ }
      stream.getTracks().forEach((t) => t.stop());
      const fromRate = ctx.sampleRate;
      await ctx.close();
      const total = chunks.reduce((n, c) => n + c.length, 0);
      const merged = new Float32Array(total);
      let off = 0;
      for (const c of chunks) { merged.set(c, off); off += c.length; }
      let peak = 0;
      for (let i = 0; i < merged.length; i++) { const a = Math.abs(merged[i]); if (a > peak) peak = a; }
      return {
        base64: encodeWavBase64(downsample(merged, fromRate, 16000), 16000),
        peak,
        seconds: fromRate ? total / fromRate : 0,
      };
    },
  };
}
