// Word-level sync manager (main thread). For a book with both an ebook and an audiobook it decodes
// the audio in 90-second blocks, sends them to the speech worker, and stores a start/end time for
// every word of the book. Blocks around the listening position are done first, then the rest of
// the book in order. Progress is saved after every block, so it resumes where it stopped.
import { store, makeMapper } from './lib.js';
import { bookWords, anchorsFromTimes } from './align.js';
import { mp4Index, decodeRange } from './decode.js';

export const BLOCK = 90, OVERLAP = 8, STEP = BLOCK - OVERLAP;
const listeners = new Set();
export const onSyncChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (id, st) => listeners.forEach(fn => { try { fn(id, st); } catch (e) { console.error(e); } });

// status per book: { state: 'queued'|'model'|'running'|'done'|'error'|'paused', pct, text, eta }
const status = new Map();
export function syncStatus(id) {
  if (status.has(id)) return status.get(id);
  try { const s = JSON.parse(localStorage.getItem('ir-sync-' + id) || 'null'); if (s) return s; } catch (e) {}
  return null;
}
function setStatus(id, st) { status.set(id, st); try { localStorage.setItem('ir-sync-' + id, JSON.stringify({ state: st.state === 'running' || st.state === 'model' ? 'paused' : st.state, pct: st.pct, text: st.text })); } catch (e) {} emit(id, st); }

let worker = null; let nextMsg = 1; const pending = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./sync-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = e => {
    const m = e.data;
    if (m.type === 'status') { if (job) setStatus(job.id, { ...syncStatus(job.id), state: m.frac >= 1 ? 'running' : 'model', text: m.text, modelFrac: m.frac }); if (m.device) device = m.device; return; }
    const p = pending.get(m.id); if (m.id === -1 && job) { job.fail(m.message); return; }
    if (!p) return; pending.delete(m.id);
    if (m.type === 'result') p.res(m); else p.rej(new Error(m.message));
  };
  worker.onerror = e => { if (job) job.fail(e.message || 'The speech worker stopped.'); };
  return worker;
}
export let device = null;

// Load stored word times and turn them into [char, time] anchors merged with the chapter estimate
export async function loadSync(meta, text) {
  const data = await store.getBlob(meta.id + '/sync').catch(() => null);
  return data && data.nWords ? data : null;
}
export function mergedAnchors(meta, text, data) {
  const fallback = meta.anchors || [[0, 0], [1, 1]];
  if (!data) return fallback;
  const words = text._words || (text._words = bookWords(text.sents));
  const wa = anchorsFromTimes(words, data.starts, data.ends);
  if (!wa.length) return fallback;
  // keep a chapter-estimate anchor only where it doesn't fall inside synced narration and
  // doesn't contradict the word timings around it
  const keep = fallback.filter(f => {
    let lo = 0, hi = wa.length; while (lo < hi) { const m = (lo + hi) >> 1; if (wa[m][0] <= f[0]) lo = m + 1; else hi = m; }
    const p = wa[lo - 1], n = wa[lo];
    if (p && n && n[1] - p[1] < 60) return false;
    if (p && f[1] <= p[1]) return false;
    if (n && f[1] >= n[1]) return false;
    return true;
  });
  return wa.concat(keep).sort((a, b) => a[0] - b[0]);
}
// Is the narration at time t covered by word-level sync?
export function coveredAt(data, t) { if (!data || !data.done) return false; const k = Math.floor(t / STEP); return data.done.includes(k) || (k > 0 && data.done.includes(k - 1) && t < (k - 1) * STEP + BLOCK); }

let job = null; let wakeLock = null;
async function lockScreen(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { wakeLock = null; }
}
document.addEventListener('visibilitychange', () => { if (job && !job.stopped && document.visibilityState === 'visible') lockScreen(true); });

class Job {
  constructor(meta, text, playhead) { this.id = meta.id; this.meta = meta; this.text = text; this.playhead = playhead || 0; this.stopped = false; this.blockSec = []; }
  fail(msg) { this.stopped = true; setStatus(this.id, { state: 'error', pct: this.pct || 0, text: friendly(msg) }); lockScreen(false); if (job === this) job = null; }
  async start() {
    const id = this.id;
    const words = this.text._words || (this.text._words = bookWords(this.text.sents));
    this.words = words;
    this.file = await store.getBlob(id + '/audio');
    if (!this.file) return this.fail('The audiobook file is missing.');
    const dur = this.meta.audio.duration;
    this.ix = /\.(m4b|m4a|mp4|aac)$/i.test(this.meta.audio.name || '') ? await mp4Index(this.file).catch(() => null) : null;
    if (!this.ix) this.ix = { kind: 'other', duration: dur };
    this.nBlocks = Math.max(1, Math.ceil((dur - OVERLAP) / STEP));
    this.data = (await loadSync(this.meta, this.text)) || { v: 1, nWords: words.length, starts: new Float32Array(words.length).fill(NaN), ends: new Float32Array(words.length).fill(NaN), done: [] };
    if (this.data.nWords !== words.length) this.data = { v: 1, nWords: words.length, starts: new Float32Array(words.length).fill(NaN), ends: new Float32Array(words.length).fill(NaN), done: [] };
    const w = getWorker();
    w.postMessage({ type: 'book', words: words.map(x => x.w) });
    w.postMessage({ type: 'load' });
    this.report('model', 'Preparing the speech model…');
    lockScreen(true);
    while (!this.stopped) {
      const k = this.pick();
      if (k < 0) break;
      try { await this.runBlock(k); }
      catch (e) { console.error(e); if (this.stopped) return; return this.fail(e.message); }
    }
    if (!this.stopped) { this.report('done', 'Word-by-word sync complete'); lockScreen(false); }
    if (job === this) job = null;
    if (!this.stopped) runNext();
  }
  get pct() { return this.data ? this.data.done.length / this.nBlocks : 0; }
  report(state, text) {
    const left = this.nBlocks - (this.data ? this.data.done.length : 0);
    const avg = this.blockSec.length ? this.blockSec.slice(-6).reduce((a, b) => a + b, 0) / Math.min(6, this.blockSec.length) : null;
    setStatus(this.id, { state, pct: this.pct, text, eta: avg ? left * avg : null, speed: avg ? BLOCK / avg : null });
  }
  pick() {
    const done = new Set(this.data.done);
    const ph = Math.max(0, Math.floor(this.playhead / STEP));
    for (let k = Math.max(0, ph - 1); k < Math.min(this.nBlocks, ph + 12); k++) if (!done.has(k)) return k; // around and ahead of you first
    for (let k = 0; k < this.nBlocks; k++) if (!done.has(k)) return k;
    return -1;
  }
  async runBlock(k) {
    const dur = this.meta.audio.duration, t0 = k * STEP, t1 = Math.min(dur, t0 + BLOCK);
    const started = performance.now();
    // where in the book to look: from the best current estimate, with generous slack
    const map = makeMapper(mergedAnchors(this.meta, this.text, this.data));
    const wAt = c => { const W = this.words; let lo = 0, hi = W.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (W[m].c0 <= c) lo = m; else hi = m - 1; } return lo; };
    const near = coveredAt(this.data, t0 - 1) || coveredAt(this.data, t1 + 1);
    const w0 = wAt(map.timeToChar(t0)), w1 = wAt(map.timeToChar(t1));
    const pad = near ? 1200 : Math.max(4000, Math.round(this.words.length * 0.06));
    const lo = Math.max(0, w0 - pad), hi = Math.min(this.words.length, w1 + pad);
    const { pcm, t0: realT0 } = await decodeRange(this.file, this.ix, t0, t1);
    if (this.stopped) return;
    const id = nextMsg++;
    const res = await new Promise((resolve, reject) => { pending.set(id, { res: resolve, rej: reject }); getWorker().postMessage({ type: 'block', id, pcm, t0: realT0, lo, hi, opts: { keepHead: k === 0, keepTail: k === this.nBlocks - 1 } }, [pcm.buffer]); });
    if (this.stopped) return;
    // accept only blocks where enough speech matched the book (credits, music, etc. are skipped)
    if (res.matched >= 6) for (const [i, s, e] of res.words) { this.data.starts[i] = s; this.data.ends[i] = e; }
    if (!this.data.done.includes(k)) this.data.done.push(k);
    await store.putBlob(this.id + '/sync', this.data);
    this.blockSec.push((performance.now() - started) / 1000);
    this.report('running', 'Syncing word by word');
    emit(this.id, { ...syncStatus(this.id), updated: true });
  }
}
function friendly(msg) {
  msg = String(msg || '');
  if (/fetch|network|Failed to load|NetworkError/i.test(msg)) return 'Couldn’t download the speech model. Connect to the internet and open the app again.';
  if (/memory|allocation/i.test(msg)) return 'This iPhone ran out of memory while syncing. Close other apps and try again.';
  return 'Sync stopped: ' + msg;
}

// queue: the open book first, then any other immersive book that isn't finished
let wantId = null, wantPlayhead = 0, getMetas = null;
export function configureSync(fn) { getMetas = fn; }
export function focusSync(id, playhead) { wantId = id; wantPlayhead = playhead || 0; if (job && job.id === id) { job.playhead = wantPlayhead; return; } runNext(); }
export function setPlayhead(id, t) { if (job && job.id === id) job.playhead = t; }
export function liveSyncData(id) { return job && job.id === id ? job.data : null; }
export async function resetSync(id) { if (job && job.id === id) { job.stopped = true; job = null; } await store.putBlob(id + '/sync', null); status.delete(id); localStorage.removeItem('ir-sync-' + id); emit(id, null); runNext(); }
export function stopSync(id) { if (job && job.id === id) { job.stopped = true; job = null; lockScreen(false); } }
let starting = false;
export async function runNext() {
  if (starting || (job && !job.stopped && (!wantId || job.id === wantId))) return;
  if (job && wantId && job.id !== wantId) { job.stopped = true; job = null; }
  starting = true;
  try {
    const metas = getMetas ? await getMetas() : [];
    const cands = metas.filter(m => m.kind === 'immersive' && !m.demo && (syncStatus(m.id) || {}).state !== 'done');
    cands.sort((a, b) => (b.id === wantId) - (a.id === wantId) || (b.opened || 0) - (a.opened || 0));
    const m = cands[0]; if (!m) return;
    const text = await store.getBlob(m.id + '/text'); if (!text) return;
    job = new Job(m, text, m.id === wantId ? wantPlayhead : (m.pos && m.pos.t) || 0);
    job.start();
  } finally { starting = false; }
}
