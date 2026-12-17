// Immersive Reader — file formats, storage and text↔audio alignment.
// No dependencies: ZIP via DecompressionStream, EPUB via DOMParser, M4B via MP4 atom parsing.

/* ---------------- storage (IndexedDB) ---------------- */
const DB_NAME = 'immersive-reader';
let _db;
function db() {
  if (_db) return _db;
  _db = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    // iOS sometimes never answers the first request after a restart: give up so the caller can retry
    setTimeout(() => { if (_db === p && r.readyState !== 'done') _db = null; rej(new Error('Storage is closed or not answering')); }, 5000);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('books')) d.createObjectStore('books', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');
    };
    r.onsuccess = () => {
      const d = r.result;
      // iOS closes the connection when the app sits in the background; open a fresh one next time
      d.onclose = () => { if (_db === p) _db = null; };
      d.onversionchange = () => { d.close(); if (_db === p) _db = null; };
      res(d);
    };
    r.onerror = () => { if (_db === p) _db = null; rej(r.error); };
  });
  const p = _db;
  return p;
}
// a closed or closing connection throws InvalidStateError (or a "closing" message): reopen and retry
const stale = e => e && (e.name === 'InvalidStateError' || /clos/i.test(e.message || ''));
function tx(store, mode, fn, retry = 2) {
  return db().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode); const s = t.objectStore(store);
    let out; const r = fn(s); if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Storage aborted'));
  })).catch(e => {
    if (retry > 0 && stale(e)) { try { _db && _db.then(d => d.close(), () => {}); } catch (x) {} _db = null; return tx(store, mode, fn, retry - 1); }
    throw e;
  });
}
export const store = {
  allBooks: () => tx('books', 'readonly', s => s.getAll()),
  getBook: id => tx('books', 'readonly', s => s.get(id)),
  putBook: b => tx('books', 'readwrite', s => s.put(b)),
  delBook: id => tx('books', 'readwrite', s => s.delete(id)),
  getBlob: k => tx('blobs', 'readonly', s => s.get(k)),
  putBlob: (k, v) => tx('blobs', 'readwrite', s => s.put(v, k)),
  async delBlobsWithPrefix(p) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction('blobs', 'readwrite'); const s = t.objectStore('blobs');
      const r = s.openKeyCursor(IDBKeyRange.bound(p, p + '￿'));
      r.onsuccess = () => { const c = r.result; if (c) { s.delete(c.key); c.continue(); } };
      t.oncomplete = res; t.onerror = () => rej(t.error);
    });
  }
};

/* ---------------- ZIP ---------------- */
async function openZip(blob) {
  const size = blob.size, tailLen = Math.min(size, 65557);
  const tail = new DataView(await blob.slice(size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This file isn’t a readable EPUB. It may be damaged or only partly downloaded.');
  const count = tail.getUint16(eocd + 10, true), cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true);
  const cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const entries = new Map();
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (cd.getUint32(p, true) !== 0x02014b50) break;
    const method = cd.getUint16(p + 10, true), comp = cd.getUint32(p + 20, true);
    const nl = cd.getUint16(p + 28, true), el = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true);
    const off = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
    entries.set(name, { method, comp, off });
    p += 46 + nl + el + cl;
  }
  const lower = new Map(); for (const k of entries.keys()) lower.set(k.toLowerCase(), k);
  async function blobOf(name) {
    let e = entries.get(name);
    if (!e) { const k = lower.get(name.toLowerCase()); if (k) e = entries.get(k); }
    if (!e) return null;
    const h = new DataView(await blob.slice(e.off, e.off + 30).arrayBuffer());
    const start = e.off + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    const raw = blob.slice(start, start + e.comp);
    if (e.method === 0) return raw;
    if (e.method !== 8) throw new Error('This EPUB uses a format the app can’t read.');
    return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  }
  return {
    has: n => entries.has(n) || lower.has(n.toLowerCase()),
    blob: blobOf,
    async text(n) { const b = await blobOf(n); return b ? b.text() : null; }
  };
}

/* ---------------- helpers ---------------- */
function resolvePath(base, href) {
  href = href.split('#')[0];
  try { href = decodeURIComponent(href); } catch (e) {}
  if (href.startsWith('/')) return href.slice(1);
  const parts = base.split('/'); parts.pop();
  for (const seg of href.split('/')) { if (seg === '..') parts.pop(); else if (seg && seg !== '.') parts.push(seg); }
  return parts.join('/');
}
const norm = s => (s || '').replace(/[\s ]+/g, ' ').trim();
const segmenter = (typeof Intl !== 'undefined' && Intl.Segmenter) ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null;
export function splitSentences(text) {
  text = norm(text); if (!text) return [];
  let out;
  if (segmenter) out = Array.from(segmenter.segment(text), x => x.segment.trim()).filter(Boolean);
  else out = (text.match(/[^.!?]+[.!?]+["'”’)\]]*|[^.!?]+$/g) || [text]).map(s => s.trim()).filter(Boolean);
  // merge tiny fragments ("Mr." splits etc.) into the next sentence
  const merged = [];
  for (const s of out) {
    if (merged.length && (merged[merged.length - 1].length < 4 || /\b(Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|Mt)\.$/.test(merged[merged.length - 1]))) merged[merged.length - 1] += ' ' + s;
    else merged.push(s);
  }
  return merged;
}
function parseXml(str, type) {
  const d = new DOMParser().parseFromString(str, type);
  if (d.getElementsByTagName('parsererror').length) return new DOMParser().parseFromString(str, 'text/html');
  return d;
}
const byTag = (root, tag) => Array.from(root.getElementsByTagNameNS('*', tag));
const firstText = (root, tag) => { const e = byTag(root, tag)[0]; return e ? norm(e.textContent) : ''; };

/* ---------------- EPUB ---------------- */
const BLOCK = new Set(['p', 'div', 'section', 'article', 'blockquote', 'li', 'ul', 'ol', 'pre', 'table', 'tbody', 'thead', 'tr', 'td', 'th', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'header', 'footer', 'aside', 'main', 'nav', 'hr', 'body', 'center', 'address']);
const SKIP = new Set(['script', 'style', 'head', 'title', 'noscript', 'rt', 'rp']);

export async function parseEpub(file, onProgress = () => {}) {
  const zip = await openZip(file);
  const container = await zip.text('META-INF/container.xml');
  if (!container) throw new Error('This file isn’t a readable EPUB.');
  const rootfile = byTag(parseXml(container, 'application/xml'), 'rootfile')[0];
  const opfPath = rootfile && rootfile.getAttribute('full-path');
  if (!opfPath) throw new Error('This file isn’t a readable EPUB.');
  if (zip.has('META-INF/encryption.xml')) {
    const enc = parseXml(await zip.text('META-INF/encryption.xml') || '<x/>', 'application/xml');
    // font obfuscation is allowed; anything else encrypted means DRM
    const drm = byTag(enc, 'EncryptedData').some(ed => {
      const m = byTag(ed, 'EncryptionMethod')[0]; const alg = m ? m.getAttribute('Algorithm') || '' : '';
      return !/idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/.test(alg);
    });
    if (drm) throw new Error('This EPUB is DRM-protected, so it can’t be opened. Use a DRM-free copy.');
  }
  const opf = parseXml(await zip.text(opfPath), 'application/xml');
  const title = firstText(opf, 'title') || file.name.replace(/\.[^.]+$/, '');
  const author = byTag(opf, 'creator').map(e => norm(e.textContent)).filter(Boolean).join(', ');
  const manifest = new Map();
  for (const it of byTag(opf, 'item')) manifest.set(it.getAttribute('id'), { href: resolvePath(opfPath, it.getAttribute('href') || ''), type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '' });
  const spineEl = byTag(opf, 'spine')[0];
  const spine = byTag(opf, 'itemref').map(r => manifest.get(r.getAttribute('idref'))).filter(x => x && /html|xml/.test(x.type));

  // cover
  let coverItem = [...manifest.values()].find(m => /cover-image/.test(m.props));
  if (!coverItem) { const meta = byTag(opf, 'meta').find(m => m.getAttribute('name') === 'cover'); if (meta) coverItem = manifest.get(meta.getAttribute('content')); }
  let cover = null;
  if (coverItem && /image/.test(coverItem.type)) { const b = await zip.blob(coverItem.href); if (b) cover = new Blob([b], { type: coverItem.type }); }

  // table of contents → map file → title (first entry wins)
  const tocMap = new Map();
  const navItem = [...manifest.values()].find(m => /\bnav\b/.test(m.props));
  if (navItem) {
    const nd = parseXml(await zip.text(navItem.href) || '', 'application/xhtml+xml');
    const navs = byTag(nd, 'nav');
    const tocNav = navs.find(n => /toc/.test(n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '')) || navs[0];
    if (tocNav) for (const a of byTag(tocNav, 'a')) { const h = a.getAttribute('href'); if (!h) continue; const p = resolvePath(navItem.href, h); if (!tocMap.has(p)) tocMap.set(p, norm(a.textContent)); }
  }
  if (!tocMap.size) {
    const ncxId = spineEl && spineEl.getAttribute('toc');
    const ncx = (ncxId && manifest.get(ncxId)) || [...manifest.values()].find(m => /ncx/.test(m.type));
    if (ncx) {
      const nd = parseXml(await zip.text(ncx.href) || '', 'application/xml');
      for (const np of byTag(nd, 'navPoint')) {
        const label = byTag(np, 'text')[0], content = byTag(np, 'content')[0];
        if (!content) continue; const p = resolvePath(ncx.href, content.getAttribute('src') || '');
        if (!tocMap.has(p)) tocMap.set(p, norm(label && label.textContent));
      }
    }
  }

  const sents = [], chapters = [], images = new Map();
  for (let si = 0; si < spine.length; si++) {
    onProgress(si / spine.length);
    const item = spine[si];
    const src = await zip.text(item.href); if (!src) continue;
    const doc = parseXml(src, /html/.test(item.type) ? 'application/xhtml+xml' : 'application/xml');
    const body = byTag(doc, 'body')[0] || doc.documentElement;
    const blocks = [];
    const s0 = sents.length;
    const pushText = (t, kind) => {
      const ss = splitSentences(t); if (!ss.length) return;
      const a = sents.length; ss.forEach(x => sents.push(x));
      blocks.push({ t: kind, a, b: sents.length });
    };
    const pushImg = async el => {
      const h = el.getAttribute('src') || el.getAttribute('xlink:href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || el.getAttribute('href');
      if (!h || /^data:|^https?:/.test(h)) return;
      const p = resolvePath(item.href, h);
      if (!images.has(p)) { const b = await zip.blob(p); if (!b) return; const ext = (p.split('.').pop() || '').toLowerCase(); images.set(p, new Blob([b], { type: ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'svg' ? 'image/svg+xml' : ext === 'webp' ? 'image/webp' : 'image/jpeg' })); }
      blocks.push({ t: 'img', k: p, alt: el.getAttribute('alt') || '' });
    };
    const hasBlock = el => { for (const c of el.children) { const n = c.localName.toLowerCase(); if (BLOCK.has(n) || /^h[1-6]$/.test(n) || n === 'img' || n === 'svg' || n === 'image' || hasBlock(c)) return true; } return false; };
    const walk = async el => {
      let buf = '';
      const flush = () => { if (norm(buf)) pushText(buf, 'p'); buf = ''; };
      for (const c of Array.from(el.childNodes)) {
        if (c.nodeType === 3) { buf += c.data; continue; }
        if (c.nodeType !== 1) continue;
        const n = c.localName.toLowerCase();
        if (SKIP.has(n)) continue;
        if (n === 'img' || n === 'image') { flush(); await pushImg(c); continue; }
        if (n === 'svg') { flush(); for (const im of byTag(c, 'image')) await pushImg(im); continue; }
        if (n === 'br') { buf += ' '; continue; }
        if (/^h[1-6]$/.test(n)) { flush(); const imgs = byTag(c, 'img'); for (const im of imgs) await pushImg(im); pushText(c.textContent, 'h'); continue; }
        if (BLOCK.has(n) || hasBlock(c)) { flush(); if (hasBlock(c)) await walk(c); else pushText(c.textContent, 'p'); continue; }
        buf += c.textContent;
      }
      flush();
    };
    await walk(body);
    if (!blocks.length) continue;
    const firstHead = blocks.find(b => b.t === 'h');
    const tocTitle = tocMap.get(item.href);
    chapters.push({ title: tocTitle || (firstHead ? sents[firstHead.a] : '') || ('Section ' + (chapters.length + 1)), toc: !!tocTitle, s0, s1: sents.length, blocks });
  }
  onProgress(1);
  if (!sents.length) throw new Error('No readable text was found in this EPUB.');
  return { title, author, cover, chapters, sents, images };
}

/* ---------------- M4B / M4A / MP3 ---------------- */
const fourcc = (dv, p) => String.fromCharCode(dv.getUint8(p), dv.getUint8(p + 1), dv.getUint8(p + 2), dv.getUint8(p + 3));
function* atoms(dv, start, end) {
  let p = start;
  while (p + 8 <= end) {
    let size = dv.getUint32(p), hs = 8; const type = fourcc(dv, p + 4);
    if (size === 1) { size = Number(dv.getBigUint64(p + 8)); hs = 16; } else if (size === 0) size = end - p;
    if (size < hs || p + size > end + 8) break;
    yield { type, start: p, body: p + hs, end: Math.min(end, p + size) };
    p += size;
  }
}
const child = (dv, a, type) => { for (const c of atoms(dv, a.body, a.end)) if (c.type === type) return c; return null; };
const children = (dv, a, type) => { const r = []; for (const c of atoms(dv, a.body, a.end)) if (c.type === type) r.push(c); return r; };
const path = (dv, a, ...types) => { let cur = a; for (const t of types) { if (!cur) return null; cur = child(dv, cur, t); } return cur; };

export async function parseAudio(file, onProgress = () => {}) {
  const info = { name: file.name, size: file.size, type: file.type, duration: 0, chapters: [], title: '', artist: '', album: '', narrator: '', cover: null };
  const isMp4 = /\.(m4b|m4a|mp4|aac)$/i.test(file.name) || /mp4|m4a|m4b/.test(file.type);
  if (isMp4) {
    try { await parseMp4(file, info, onProgress); } catch (e) { console.warn('MP4 parse failed', e); }
  }
  if (!info.duration) info.duration = await probeDuration(file);
  if (!info.title) info.title = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ');
  info.chapters = info.chapters.filter(c => c.start < info.duration + 1).sort((a, b) => a.start - b.start);
  return info;
}
function probeDuration(file) {
  return new Promise(res => {
    const a = document.createElement('audio'); const u = URL.createObjectURL(file);
    const done = d => { URL.revokeObjectURL(u); res(isFinite(d) ? d : 0); };
    a.preload = 'metadata'; a.onloadedmetadata = () => done(a.duration); a.onerror = () => done(0);
    setTimeout(() => done(a.duration || 0), 15000); a.src = u;
  });
}
async function parseMp4(file, info, onProgress) {
  // walk top-level atoms by reading headers only, so huge files never load into memory
  let p = 0, moov = null;
  while (p + 8 <= file.size) {
    const h = new DataView(await file.slice(p, p + 16).arrayBuffer());
    let size = h.getUint32(0); const type = fourcc(h, 4);
    if (size === 1) size = Number(h.getBigUint64(8)); else if (size === 0) size = file.size - p;
    if (size < 8) break;
    if (type === 'moov') { moov = { start: p, size }; break; }
    p += size;
  }
  if (!moov) return;
  onProgress(0.2);
  const buf = await file.slice(moov.start, moov.start + moov.size).arrayBuffer();
  const dv = new DataView(buf);
  const root = { body: 0, end: buf.byteLength };
  const moovA = child(dv, root, 'moov'); if (!moovA) return;
  const mvhd = child(dv, moovA, 'mvhd');
  if (mvhd) { const v = dv.getUint8(mvhd.body); const ts = v ? dv.getUint32(mvhd.body + 20) : dv.getUint32(mvhd.body + 12); const du = v ? Number(dv.getBigUint64(mvhd.body + 24)) : dv.getUint32(mvhd.body + 16); if (ts) info.duration = du / ts; }
  // metadata (iTunes ilst)
  const meta = path(dv, moovA, 'udta', 'meta');
  if (meta) {
    // iTunes-style meta is a full box (4-byte version/flags); QuickTime-style starts straight with hdlr
    const qt = fourcc(dv, meta.body + 4) === 'hdlr';
    const ilst = child(dv, { body: meta.body + (qt ? 0 : 4), end: meta.end }, 'ilst');
    if (ilst) for (const it of atoms(dv, ilst.body, ilst.end)) {
      const data = child(dv, it, 'data'); if (!data) continue;
      const kind = dv.getUint32(data.body) & 0xffffff; const vStart = data.body + 8, vEnd = data.end;
      const bytes = new Uint8Array(buf, vStart, Math.max(0, vEnd - vStart));
      const key = it.type.replace('©', '©');
      if (key === 'covr') info.cover = new Blob([bytes.slice()], { type: kind === 14 ? 'image/png' : 'image/jpeg' });
      else if (kind === 1) {
        const s = new TextDecoder().decode(bytes);
        if (key === '©nam') info.title = s; else if (key === '©alb') info.album = s; else if (key === '©ART' || key === 'aART') info.artist = info.artist || s; else if (key === '©wrt' || key === '©nrt') info.narrator = info.narrator || s;
      }
    }
  }
  onProgress(0.4);
  // QuickTime chapter track (preferred) …
  const traks = children(dv, moovA, 'trak');
  const byId = new Map(); let chapIds = [];
  for (const t of traks) {
    const tkhd = child(dv, t, 'tkhd'); if (!tkhd) continue;
    const v = dv.getUint8(tkhd.body); const id = dv.getUint32(tkhd.body + (v ? 20 : 12));
    byId.set(id, t);
    const chap = path(dv, t, 'tref', 'chap');
    if (chap) for (let q = chap.body; q + 4 <= chap.end; q += 4) chapIds.push(dv.getUint32(q));
  }
  for (const id of chapIds) {
    const t = byId.get(id); if (!t) continue;
    const ch = await readTextTrack(file, dv, t); if (ch.length) { info.chapters = ch; break; }
  }
  // … or Nero chpl
  if (!info.chapters.length) {
    const chpl = path(dv, moovA, 'udta', 'chpl');
    if (chpl) {
      let q = chpl.body; const v = dv.getUint8(q); q += 4; if (v) q += 4;
      const n = dv.getUint8(q); q += 1;
      for (let i = 0; i < n && q + 9 <= chpl.end; i++) {
        const st = Number(dv.getBigUint64(q)) / 1e7; const l = dv.getUint8(q + 8);
        const title = new TextDecoder().decode(new Uint8Array(buf, q + 9, l)); q += 9 + l;
        info.chapters.push({ title: title || 'Chapter ' + (i + 1), start: st });
      }
    }
  }
  onProgress(1);
}
async function readTextTrack(file, dv, trak) {
  const mdia = child(dv, trak, 'mdia'); if (!mdia) return [];
  const mdhd = child(dv, mdia, 'mdhd'); const v = dv.getUint8(mdhd.body); const ts = dv.getUint32(mdhd.body + (v ? 20 : 12)) || 1;
  const stbl = path(dv, mdia, 'minf', 'stbl'); if (!stbl) return [];
  const stts = child(dv, stbl, 'stts'), stsz = child(dv, stbl, 'stsz'), stsc = child(dv, stbl, 'stsc'), stco = child(dv, stbl, 'stco') || child(dv, stbl, 'co64');
  if (!stts || !stsz || !stsc || !stco) return [];
  const times = []; { let t = 0; const n = dv.getUint32(stts.body + 4); for (let i = 0; i < n; i++) { const c = dv.getUint32(stts.body + 8 + i * 8), d = dv.getUint32(stts.body + 12 + i * 8); for (let k = 0; k < c; k++) { times.push(t); t += d; } } }
  const fixed = dv.getUint32(stsz.body + 4), count = dv.getUint32(stsz.body + 8);
  const sizes = []; for (let i = 0; i < count; i++) sizes.push(fixed || dv.getUint32(stsz.body + 12 + i * 4));
  const co64 = stco.type === 'co64'; const nChunks = dv.getUint32(stco.body + 4);
  const chunkOff = []; for (let i = 0; i < nChunks; i++) chunkOff.push(co64 ? Number(dv.getBigUint64(stco.body + 8 + i * 8)) : dv.getUint32(stco.body + 8 + i * 4));
  const sc = []; const nsc = dv.getUint32(stsc.body + 4); for (let i = 0; i < nsc; i++) sc.push([dv.getUint32(stsc.body + 8 + i * 12), dv.getUint32(stsc.body + 12 + i * 12)]);
  const offs = []; let s = 0;
  for (let c = 0; c < nChunks && s < count; c++) {
    let per = 1; for (const [first, n] of sc) if (c + 1 >= first) per = n;
    let o = chunkOff[c]; for (let k = 0; k < per && s < count; k++) { offs.push(o); o += sizes[s]; s++; }
  }
  if (!offs.length) return [];
  const lo = Math.min(...offs), hi = Math.max(...offs.map((o, i) => o + sizes[i]));
  const dec = new TextDecoder();
  let region = null; if (hi - lo < 8e6) region = new DataView(await file.slice(lo, hi).arrayBuffer());
  const out = [];
  for (let i = 0; i < offs.length; i++) {
    let d; if (region) d = new DataView(region.buffer, offs[i] - lo, sizes[i]); else d = new DataView(await file.slice(offs[i], offs[i] + sizes[i]).arrayBuffer());
    if (d.byteLength < 2) continue; const l = Math.min(d.getUint16(0), d.byteLength - 2);
    let title = dec.decode(new Uint8Array(d.buffer, d.byteOffset + 2, l)).trim();
    if (title.charCodeAt(0) === 0xfeff) title = title.slice(1);
    out.push({ title: title || 'Chapter ' + (i + 1), start: (times[i] || 0) / ts });
  }
  return out;
}

/* ---------------- alignment ---------------- */
const WORDNUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
function roman(s) { const m = { i: 1, v: 5, x: 10, l: 50, c: 100 }; let t = 0; for (let i = 0; i < s.length; i++) { const a = m[s[i]], b = m[s[i + 1]] || 0; t += a < b ? -a : a; } return t; }
function chapterNum(title) {
  const t = (title || '').toLowerCase();
  let m = t.match(/\b(\d{1,4})\b/); if (m) return +m[1];
  m = t.match(/\b(?:chapter|part|book|letter)\s+([ivxlc]+)\b/) || t.match(/^([ivxlc]+)[.:\s]/); if (m) return roman(m[1]);
  m = t.match(/\b(?:chapter)\s+([a-z]+)(?:[-\s]([a-z]+))?/);
  if (m && WORDNUM[m[1]] !== undefined) return WORDNUM[m[1]] + (m[2] && WORDNUM[m[2]] ? WORDNUM[m[2]] : 0);
  return null;
}
const simple = t => (t || '').toLowerCase().replace(/^(chapter|ch\.?)\s+[\w-]+[.:\s-]*/, '').replace(/[^a-z0-9]+/g, '');
function pairScore(a, b) {
  const sa = simple(a), sb = simple(b);
  if (sa.length > 2 && sa === sb) return 3;
  const na = chapterNum(a), nb = chapterNum(b);
  if (na !== null && na === nb) return 2;
  if (sa.length > 4 && sb.length > 4 && (sa.includes(sb) || sb.includes(sa))) return 1.5;
  return 0;
}
// textChapters: [{title, char}], audioChapters: [{title, start}] → anchors [[char, time]]
export function autoAnchors(textChapters, audioChapters, totalChars, duration) {
  const ends = [[0, 0], [totalChars, duration]];
  if (!audioChapters.length || !textChapters.length) return ends;
  const n = textChapters.length, m = audioChapters.length;
  // monotonic best matching (weighted LCS)
  const S = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const sc = pairScore(textChapters[i].title, audioChapters[j].title);
    S[i][j] = Math.max(S[i + 1][j], S[i][j + 1], sc ? sc + S[i + 1][j + 1] : 0);
  }
  const pairs = []; let i = 0, j = 0;
  while (i < n && j < m) {
    const sc = pairScore(textChapters[i].title, audioChapters[j].title);
    if (sc && Math.abs(S[i][j] - (sc + S[i + 1][j + 1])) < 1e-4) { pairs.push([textChapters[i].char, audioChapters[j].start]); i++; j++; }
    else if (S[i + 1][j] >= S[i][j + 1]) i++; else j++;
  }
  let anchors;
  if (pairs.length >= Math.max(2, Math.min(n, m) * 0.3)) anchors = pairs;
  else if (n === m) anchors = textChapters.map((c, k) => [c.char, audioChapters[k].start]);
  else if (Math.abs(n - m) <= 3 && Math.min(n, m) >= 4) {
    // likely extra front/back matter on one side: align from the end
    const k = Math.min(n, m); anchors = [];
    for (let q = 1; q <= k; q++) anchors.unshift([textChapters[n - q].char, audioChapters[m - q].start]);
  } else anchors = [];
  return cleanAnchors(ends.concat(anchors));
}
export function cleanAnchors(list, keep) {
  // sort by char; drop anchors that break monotonicity (keep the preferred one)
  let a = list.slice().sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  if (keep) a = a.filter(p => p === keep || !((p[0] < keep[0] && p[1] > keep[1]) || (p[0] > keep[0] && p[1] < keep[1])));
  const out = [];
  for (const p of a) { if (out.length && (p[1] < out[out.length - 1][1] || p[0] === out[out.length - 1][0])) { if (p === keep) out[out.length - 1] = p; continue; } out.push(p); }
  return out;
}
// Opening credits are narrated but not in the ebook, and front matter (contents, copyright) is in
// the ebook but not narrated. When the first matched chapter starts within 3 minutes, wait on its
// first word during the credits instead of sweeping through the contents pages.
export function headHold(anchors) {
  const A = anchors;
  if (A.length < 3 || A[0][0] !== 0 || A[0][1] !== 0) return A;
  const [c1, t1] = A[1];
  if (!(c1 > 0) || !(t1 > 0) || t1 > 180) return A;
  return [[c1, 0], [c1 + 1, t1]].concat(A.slice(2));
}
export function makeMapper(anchors) {
  const A = anchors.length >= 2 ? anchors : [[0, 0], [1, 1]];
  const seg = (arr, x, k) => { let lo = 0, hi = arr.length - 2; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (arr[mid][k] <= x) lo = mid; else hi = mid - 1; } return lo; };
  const interp = (x, k) => { if (x <= A[0][k]) return A[0][1 - k]; if (x >= A[A.length - 1][k]) return A[A.length - 1][1 - k]; const i = seg(A, x, k); const a = A[i], b = A[i + 1]; const span = b[k] - a[k]; const f = span > 0 ? (x - a[k]) / span : 0; return a[1 - k] + f * (b[1 - k] - a[1 - k]); };
  return { timeToChar: t => interp(t, 1), charToTime: c => interp(c, 0) };
}
