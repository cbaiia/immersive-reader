// Decode a time range of an audiobook file to 16 kHz mono PCM for speech recognition, without
// ever loading the whole file. M4B/M4A: AAC frames are located through the MP4 sample tables and
// decoded with WebCodecs (iOS 26+), or wrapped as ADTS and decoded with Web Audio as a fallback.
// MP3: byte-range slices decoded with Web Audio.
const fourcc = (dv, p) => String.fromCharCode(dv.getUint8(p), dv.getUint8(p + 1), dv.getUint8(p + 2), dv.getUint8(p + 3));
function* atoms(dv, start, end) {
  let p = start;
  while (p + 8 <= end) {
    let size = dv.getUint32(p), hs = 8; const type = fourcc(dv, p + 4);
    if (size === 1) { size = Number(dv.getBigUint64(p + 8)); hs = 16; } else if (size === 0) size = end - p;
    if (size < hs) break;
    yield { type, start: p, body: p + hs, end: Math.min(end, p + size) };
    p += size;
  }
}
const child = (dv, a, t) => { for (const c of atoms(dv, a.body, a.end)) if (c.type === t) return c; return null; };
const path = (dv, a, ...ts) => { let c = a; for (const t of ts) { if (!c) return null; c = child(dv, c, t); } return c; };

async function readMoov(file) {
  let p = 0;
  while (p + 8 <= file.size) {
    const h = new DataView(await file.slice(p, p + 16).arrayBuffer());
    let size = h.getUint32(0); const type = fourcc(h, 4);
    if (size === 1) size = Number(h.getBigUint64(8)); else if (size === 0) size = file.size - p;
    if (size < 8) break;
    if (type === 'moov') return new DataView(await file.slice(p, p + size).arrayBuffer());
    p += size;
  }
  return null;
}
function readDescLen(dv, p) { let len = 0, n = 0, b; do { b = dv.getUint8(p + n); len = (len << 7) | (b & 0x7f); n++; } while (b & 0x80 && n < 4); return [len, n]; }
function parseEsds(dv, esds) {
  let p = esds.body + 4; // full box
  const end = esds.end;
  while (p < end) {
    const tag = dv.getUint8(p); const [len, n] = readDescLen(dv, p + 1); p += 1 + n;
    if (tag === 0x03) { const flags = dv.getUint8(p + 2); p += 3; if (flags & 0x80) p += 2; if (flags & 0x40) p += 1 + dv.getUint8(p); if (flags & 0x20) p += 2; continue; }
    if (tag === 0x04) { p += 13; continue; }
    if (tag === 0x05) return new Uint8Array(dv.buffer.slice(dv.byteOffset + p, dv.byteOffset + p + len));
    p += len;
  }
  return null;
}

// Build an index of the AAC track: per-sample offset/size/time, plus decoder config
export async function mp4Index(file) {
  const dv = await readMoov(file); if (!dv) return null;
  const moov = child(dv, { body: 0, end: dv.byteLength }, 'moov'); if (!moov) return null;
  for (const trak of atoms(dv, moov.body, moov.end)) {
    if (trak.type !== 'trak') continue;
    const mdia = child(dv, trak, 'mdia'); const hdlr = mdia && child(dv, mdia, 'hdlr');
    if (!hdlr || fourcc(dv, hdlr.body + 8) !== 'soun') continue;
    const mdhd = child(dv, mdia, 'mdhd'); const v = dv.getUint8(mdhd.body); const ts = dv.getUint32(mdhd.body + (v ? 20 : 12));
    const stbl = path(dv, mdia, 'minf', 'stbl');
    const stsd = child(dv, stbl, 'stsd');
    const entry = [...atoms(dv, stsd.body + 8, stsd.end)][0];
    if (!entry || entry.type !== 'mp4a') return null;
    const channels = dv.getUint16(entry.body + 16), rate = dv.getUint32(entry.body + 24) >>> 16;
    let esds = null; for (const c of atoms(dv, entry.body + 28, entry.end)) { if (c.type === 'esds') esds = c; if (c.type === 'wave') esds = child(dv, c, 'esds') || esds; }
    const asc = esds && parseEsds(dv, esds);
    if (!asc) return null;
    const stts = child(dv, stbl, 'stts'), stsz = child(dv, stbl, 'stsz'), stsc = child(dv, stbl, 'stsc'), stco = child(dv, stbl, 'stco') || child(dv, stbl, 'co64');
    // Kept small for long books (a 28-hour book has 4.4 million AAC frames): frame sizes as 16-bit
    // when they fit, times computed from the frame number when every frame has the same length,
    // and byte offsets stored once per chunk instead of once per frame.
    const count = dv.getUint32(stsz.body + 8), fixed = dv.getUint32(stsz.body + 4);
    let big = false; if (!fixed) for (let i = 0; i < count; i++) if (dv.getUint32(stsz.body + 12 + i * 4) > 65535) { big = true; break; }
    const sizes = fixed ? null : (big ? new Uint32Array(count) : new Uint16Array(count));
    if (sizes) for (let i = 0; i < count; i++) sizes[i] = dv.getUint32(stsz.body + 12 + i * 4);
    const nStts = dv.getUint32(stts.body + 4);
    let times = null, delta = 0, total = 0;
    if (nStts === 1) { delta = dv.getUint32(stts.body + 12) / ts; total = Math.min(count, dv.getUint32(stts.body + 8)) * delta; }
    else { times = new Float32Array(count + 1); /* seconds; float32 is precise to ~8 ms even at 30 h */ let s = 0, t = 0; for (let e = 0; e < nStts; e++) { const c = dv.getUint32(stts.body + 8 + e * 8), d = dv.getUint32(stts.body + 12 + e * 8); for (let k = 0; k < c && s < count; k++) { times[s++] = t / ts; t += d; } } times[count] = t / ts; total = times[count]; }
    const co64 = stco.type === 'co64', nC = dv.getUint32(stco.body + 4);
    const sc = []; const nsc = dv.getUint32(stsc.body + 4); for (let i = 0; i < nsc; i++) sc.push([dv.getUint32(stsc.body + 8 + i * 12), dv.getUint32(stsc.body + 12 + i * 12)]);
    const chunkOff = new Float64Array(nC), chunkFirst = new Uint32Array(nC); let s = 0, si = 0, used = 0;
    for (let c = 0; c < nC && s < count; c++) {
      while (si + 1 < sc.length && c + 1 >= sc[si + 1][0]) si++;
      chunkOff[c] = co64 ? Number(dv.getBigUint64(stco.body + 8 + c * 8)) : dv.getUint32(stco.body + 8 + c * 4);
      chunkFirst[c] = s; used = c + 1; s += sc[si][1];
    }
    const nCh = used;
    const size = i => fixed || sizes[i];
    const time = i => times ? times[Math.min(i, count)] : Math.min(i, count) * delta;
    const off = i => { let lo = 0, hi = nCh - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (chunkFirst[m] <= i) lo = m; else hi = m - 1; } let o = chunkOff[lo]; for (let k = chunkFirst[lo]; k < i; k++) o += size(k); return o; };
    const aot = asc[0] >> 3;
    return { kind: 'mp4', asc, aot, rate, channels, count, duration: total, size, time, off };
  }
  return null;
}

// ---- resampling to 16 kHz mono ----
function resampleTo16k(mono, rate) {
  if (rate === 16000) return mono;
  const ratio = rate / 16000, n = Math.floor(mono.length / ratio), out = new Float32Array(n);
  const w = Math.max(1, Math.round(ratio)); // box low-pass before decimating
  for (let i = 0; i < n; i++) {
    const c = i * ratio, a = Math.max(0, Math.floor(c - w / 2)), b = Math.min(mono.length, a + w);
    let s = 0; for (let k = a; k < b; k++) s += mono[k]; out[i] = s / (b - a);
  }
  return out;
}

// ---- WebCodecs path ----
async function decodeWebCodecs(file, ix, i0, i1) {
  const codec = 'mp4a.40.' + (ix.aot || 2);
  const cfg = { codec, sampleRate: ix.rate, numberOfChannels: ix.channels, description: ix.asc };
  const sup = await AudioDecoder.isConfigSupported(cfg).catch(() => null);
  if (!sup || !sup.supported) throw new Error('webcodecs-unsupported');
  const { offs, sizes } = frameTable(ix, i0, i1), lo = offs[0], hi = offs[offs.length - 1] + sizes[sizes.length - 1];
  const bytes = new Uint8Array(await file.slice(lo, hi).arrayBuffer());
  const parts = []; let rate = ix.rate; let err = null;
  const dec = new AudioDecoder({
    output: ad => {
      rate = ad.sampleRate; const n = ad.numberOfFrames, ch = ad.numberOfChannels; const mono = new Float32Array(n);
      const tmp = new Float32Array(n);
      for (let c = 0; c < ch; c++) { ad.copyTo(tmp, { planeIndex: c, format: 'f32-planar' }); for (let k = 0; k < n; k++) mono[k] += tmp[k] / ch; }
      parts.push({ ts: ad.timestamp, mono }); ad.close();
    },
    error: e => { err = e; }
  });
  dec.configure(cfg);
  for (let i = i0; i < i1; i++) {
    const o = offs[i - i0] - lo;
    dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(ix.time(i) * 1e6), duration: Math.round((ix.time(i + 1) - ix.time(i)) * 1e6), data: bytes.subarray(o, o + sizes[i - i0]) }));
  }
  await dec.flush(); dec.close();
  if (err) throw err;
  parts.sort((a, b) => a.ts - b.ts);
  return { parts, rate };
}

// ---- ADTS + Web Audio fallback ----
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
// Offline contexts only decode. A live AudioContext would join the phone's audio session and compete
// with the audiobook for the lock screen and CarPlay.
const decoder = rate => new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, Math.min(48000, Math.max(22050, rate || 44100)));
async function decodeAdts(file, ix, i0, i1) {
  const { offs, sizes } = frameTable(ix, i0, i1), lo = offs[0], hi = offs[offs.length - 1] + sizes[sizes.length - 1];
  const bytes = new Uint8Array(await file.slice(lo, hi).arrayBuffer());
  const fi = Math.max(0, RATES.indexOf(ix.rate)); const ch = ix.channels; const prof = (ix.aot || 2) - 1;
  let total = 0; for (let i = 0; i < sizes.length; i++) total += sizes[i] + 7;
  const out = new Uint8Array(total); let p = 0;
  for (let j = 0; j < sizes.length; j++) {
    const len = sizes[j] + 7;
    out[p] = 0xff; out[p + 1] = 0xf1; out[p + 2] = (prof << 6) | (fi << 2) | (ch >> 2); out[p + 3] = ((ch & 3) << 6) | (len >> 11);
    out[p + 4] = (len >> 3) & 0xff; out[p + 5] = ((len & 7) << 5) | 0x1f; out[p + 6] = 0xfc;
    const o = offs[j] - lo; out.set(bytes.subarray(o, o + sizes[j]), p + 7); p += len;
  }
  const buf = await decoder(ix.rate).decodeAudioData(out.buffer);
  return { parts: [{ ts: ix.time(i0) * 1e6, mono: mixDown(buf) }], rate: buf.sampleRate };
}
// byte offset and size of frames i0..i1-1
function frameTable(ix, i0, i1) {
  const n = i1 - i0, offs = new Float64Array(n), sizes = new Uint32Array(n);
  for (let j = 0; j < n; j++) { sizes[j] = ix.size(i0 + j); offs[j] = ix.off(i0 + j); }
  return { offs, sizes };
}
function mixDown(buf) { const n = buf.length, m = new Float32Array(n); for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let k = 0; k < n; k++) m[k] += d[k] / buf.numberOfChannels; } return m; }

// Decode [t0, t1) seconds → { pcm: Float32Array @16 kHz, t0: actual start seconds }
export async function decodeRange(file, ix, t0, t1) {
  if (ix && ix.kind === 'mp4') {
    const find = t => { let lo = 0, hi = ix.count; while (lo < hi) { const m = (lo + hi) >> 1; if (ix.time(m) < t) lo = m + 1; else hi = m; } return lo; };
    let i0 = Math.max(0, find(t0) - 2), i1 = Math.min(ix.count, find(t1) + 1);
    if (i1 <= i0) return { pcm: new Float32Array(0), t0 };
    let r;
    if (typeof AudioDecoder !== 'undefined' && !ix.noWebCodecs) {
      try { r = await decodeWebCodecs(file, ix, i0, i1); } catch (e) { ix.noWebCodecs = true; }
    }
    if (!r) r = await decodeAdts(file, ix, i0, i1);
    const start = r.parts.length ? r.parts[0].ts / 1e6 : ix.time(i0);
    let n = 0; for (const p of r.parts) n += p.mono.length;
    const mono = new Float32Array(n); let o = 0; for (const p of r.parts) { mono.set(p.mono, o); o += p.mono.length; }
    return { pcm: resampleTo16k(mono, r.rate), t0: start };
  }
  // MP3 or unknown: proportional byte range (exact for constant bitrate)
  const dur = ix.duration, a = Math.floor(file.size * t0 / dur), b = Math.ceil(file.size * t1 / dur);
  const buf = await decoder(44100).decodeAudioData(await file.slice(a, b).arrayBuffer());
  return { pcm: resampleTo16k(mixDown(buf), buf.sampleRate), t0 };
}
