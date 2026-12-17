// Word-level sync manager (main thread). For a book with both an ebook and an audiobook it decodes
// the audio in 90-second blocks, sends them to the speech worker, and stores a start/end time for
// every word of the book. Blocks around the listening position are done first, then the rest of
// the book in order. Progress is saved after every block, so it resumes where it stopped.
import { store, makeMapper, headHold } from './lib.js';
import { bookWords, anchorsFromTimes } from './align.js';
import { mp4Index, decodeRange } from './decode.js';

export const BLOCK = 90, OVERLAP = 8, STEP = BLOCK - OVERLAP;
const RECYCLE = 6; // restart the speech engine after this many parts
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

// ---- crash guard ----
// If iOS closes the page while it is syncing (usually: out of memory), no event fires. So while a
// sync runs we keep a marker in localStorage and clear it whenever the page is hidden or unloaded
// normally. A marker still set at the next start means the page was killed mid-sync: we then step
// down to a lighter mode, and after the last mode we pause instead of crashing again and again.
const LIVE = 'ir-sync-live', MODE = 'ir-sync-mode3', CRASHES = 'ir-sync-crashes', STRIKES = 'ir-sync-strikes';
const MODES = [
  // Listening windows are short because the model's working memory grows with them: measured on
  // the CPU runtime, 6 s or less adds nothing beyond the loaded model (~214 MB); 10 s adds ~100 MB,
  // which iPhones did not survive.
  { engine: 'v4', prefer: 'auto', winSec: 6, label: 'the standard speech engine' },     // GPU when available
  { engine: 'v2', prefer: 'wasm', winSec: 5, label: 'compatibility mode' }              // older, smaller CPU runtime
];
export let syncMode = 0; export let lastCrash = null;
export function crashLog() { try { return JSON.parse(localStorage.getItem(CRASHES) || '[]'); } catch (e) { return []; } }
// When a page crashes, iOS reopens it once; if it crashes again within about 30 s, iOS gives up and
// shows "A problem repeatedly occurred". So the speech engine never starts in the first seconds after
// launch, and after the app closed unexpectedly (during sync, or soon after opening) it waits 45 s.
const BOOT = 'ir-boot', HOLD_CRASH = 45000, HOLD_START = 4000;
let holdUntil = Date.now() + HOLD_START, holdT = null;
try {
  if (localStorage.getItem(BOOT)) holdUntil = Date.now() + HOLD_CRASH;
  localStorage.setItem(BOOT, String(Date.now()));
  const bootOk = () => { try { localStorage.removeItem(BOOT); } catch (e) {} };
  setTimeout(bootOk, 40000);
  addEventListener('pagehide', bootOk);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') bootOk(); });
} catch (e) {}
try {
  localStorage.removeItem('ir-sync-mode'); localStorage.removeItem('ir-sync-mode2'); // modes from previous versions don't carry over
  syncMode = Math.min(MODES.length, +(localStorage.getItem(MODE) || 0));
  const l = JSON.parse(localStorage.getItem(LIVE) || 'null');
  localStorage.removeItem(LIVE);
  if (l && !l.clean) {
    holdUntil = Date.now() + HOLD_CRASH;
    // Closed after it had already finished some parts this run: memory built up over time rather than
    // this mode being too heavy, so carry on as before (the engine is now restarted every few parts).
    // Closed before finishing any part: step down to a lighter mode. In the lightest mode, pause only
    // after two of those in a row.
    if (!(l.blocks > 0)) {
      lastCrash = l; const last = MODES.length - 1, strikes = (l.mode || 0) >= last ? +(localStorage.getItem(STRIKES) || 0) + 1 : 0;
      localStorage.setItem(STRIKES, String(strikes));
      syncMode = strikes >= 2 ? MODES.length : Math.max(syncMode, Math.min(last, (l.mode || 0) + 1)); localStorage.setItem(MODE, String(syncMode));
    }
    localStorage.setItem(CRASHES, JSON.stringify(crashLog().concat([{ stage: l.stage + (l.blocks > 0 ? ' (after ' + l.blocks + ' parts; resumed)' : ''), mode: l.mode, at: l.at, ua: navigator.userAgent.replace(/^.*?\(([^)]*)\).*$/, '$1') }]).slice(-6)));
  }
} catch (e) {}
const crashStop = () => { const c = crashLog(); const last = c[c.length - 1]; return 'Sync paused. The app closed twice while syncing, probably because this iPhone ran short of memory.' + (last && last.stage ? ' Last step before it closed: ' + last.stage + '.' : '') + ' Close other apps, then tap Try again.'; };
function markLive(id, stage) { try { localStorage.setItem(LIVE, JSON.stringify({ id, stage, mode: syncMode, at: Date.now(), blocks: job ? job.runBlocks || 0 : 0 })); } catch (e) {} }
function markClean() { try { const l = JSON.parse(localStorage.getItem(LIVE) || 'null'); if (l && !l.clean) { l.clean = true; localStorage.setItem(LIVE, JSON.stringify(l)); } } catch (e) {} }
function clearLive() { try { localStorage.removeItem(LIVE); } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') markClean(); else if (job && !job.stopped) markLive(job.id, job.stage); });
addEventListener('pagehide', markClean);

let worker = null; let nextMsg = 1; const pending = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./sync-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = e => {
    const m = e.data;
    if (m.type === 'part') { if (job && job.cur && job.cur.msg === m.id) { job.cur.frac = 0.05 + 0.9 * m.frac; partEmit(); } return; }
    if (m.type === 'stage') { if (job && !job.stopped) job.workerStage = m.text; return; }
    if (m.type === 'status') { if (m.device) device = m.device; if (job && m.frac >= 1 && !job.ready) { job.ready = true; partEmit(); } if (job && job.fresh) return; if (job) setStatus(job.id, { ...syncStatus(job.id), state: m.frac >= 1 ? 'running' : 'model', text: m.text, modelFrac: m.frac }); if (m.device) device = m.device; return; }
    const p = pending.get(m.id); if (m.id === -1 && job) { job.fail(m.message); return; }
    if (!p) return; pending.delete(m.id);
    if (m.type === 'result') p.res(m); else p.rej(new Error(m.message));
  };
  worker.onerror = e => { if (job) job.fail(e.message || 'The speech worker stopped.'); };
  return worker;
}
export let device = null;

// Progress on the part of the audiobook being synced right now, for "Syncing this part · 40%"
const partListeners = new Set();
export function onPartProgress(fn) { partListeners.add(fn); }
function partEmit() { partListeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }
// For the open book at time t: null when sync isn't running for it; otherwise
// { frac } when the part being synced now covers t, { ready: false } while the speech engine starts,
// or { queue: n } = how many parts are ahead of this one.
export function partProgress(id, t) {
  if (!job || job.stopped || job.id !== id) return null;
  const c = job.cur;
  if (!job.data || !job.ready) return { ready: false };
  if (c && t >= c.k * STEP && t < c.k * STEP + BLOCK) return { frac: c.frac };
  const avg = job.blockSec.length ? job.blockSec.slice(-6).reduce((a, b) => a + b, 0) / Math.min(6, job.blockSec.length) : null;
  const n = job.ahead(t);
  return { queue: n, eta: avg ? (n + 1 - (c ? c.frac : 0)) * avg : null };
}

// Load stored word times and turn them into [char, time] anchors merged with the chapter estimate
export async function loadSync(meta, text) {
  const data = await store.getBlob(meta.id + '/sync').catch(() => null);
  return data && data.nWords ? data : null;
}
export function mergedAnchors(meta, text, data) {
  const fallback = meta.anchors && meta.anchors.length >= 2 ? headHold(meta.anchors) : [[0, 0], [1, 1]];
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
// Sync only works while the app is on screen. With the phone locked, audio keeps the page alive, and
// iOS stops pages that work the processor hard in the background: that would cut the audiobook off.
// The short delay avoids restarting the engine for a quick glance at another app.
let hideT = null;
document.addEventListener('visibilitychange', () => {
  clearTimeout(hideT);
  if (document.visibilityState === 'hidden') hideT = setTimeout(() => { if (job && !job.stopped) job.park(); }, 5000);
  else if (job && !job.stopped) { job.unpark(); lockScreen(true); }
  else if (waitVisible) { waitVisible = false; runNext(); }
});
let waitVisible = false;

class Job {
  constructor(meta, text, playhead) { this.id = meta.id; this.meta = meta; this.text = text; this.playhead = playhead || 0; this.stopped = false; this.blockSec = []; }
  // what the app and the speech engine were each doing, for the crash report
  set stageNow(s) { this.mstage = s; this.pushStage(); }
  set workerStage(s) { this.wstage = s; this.pushStage(); }
  pushStage() { this.stage = (this.mstage || 'starting') + (this.wstage ? '; speech engine: ' + this.wstage : ''); if (document.visibilityState !== 'hidden') markLive(this.id, this.stage); }
  fail(msg) { this.stopped = true; clearLive(); setStatus(this.id, { state: 'error', pct: this.pct || 0, text: friendly(msg) }); lockScreen(false); if (job === this) job = null; }
  async start() {
    const id = this.id;
    const words = this.text._words || (this.text._words = bookWords(this.text.sents));
    this.words = words;
    this.file = await store.getBlob(id + '/audio');
    if (!this.file) return this.fail('The audiobook file is missing.');
    const dur = this.meta.audio.duration;
    this.stageNow = 'reading the audiobook index';
    this.ix =/\.(m4b|m4a|mp4|aac)$/i.test(this.meta.audio.name || '') ? await mp4Index(this.file).catch(() => null) : null;
    if (!this.ix) this.ix = { kind: 'other', duration: dur };
    this.nBlocks = Math.max(1, Math.ceil((dur - OVERLAP) / STEP));
    this.data = (await loadSync(this.meta, this.text)) || { v: 1, nWords: words.length, starts: new Float32Array(words.length).fill(NaN), ends: new Float32Array(words.length).fill(NaN), done: [] };
    if (this.data.nWords !== words.length) this.data = { v: 1, nWords: words.length, starts: new Float32Array(words.length).fill(NaN), ends: new Float32Array(words.length).fill(NaN), done: [] };
    this.stageNow = 'loading the speech model';
    this.startEngine();
    this.report('model', lastCrash ? 'The app closed last time while ' + (lastCrash.stage || 'syncing') + ', so it’s now using ' + MODES[syncMode].label + '. Preparing the speech model…' : 'Preparing the speech model…');
    lockScreen(true);
    let tries = 0;
    while (!this.stopped) {
      if (this.parked) { await new Promise(r => { this.wake = r; }); continue; }
      const k = this.pick();
      if (k < 0) break;
      try { await this.runBlock(k); tries = 0; }
      catch (e) {
        if (this.stopped) return;
        this.cur = null;
        if (this.parked || e.message === 'parked') continue;
        console.error(e);
        // storage or file reads can fail after iOS suspends the app: reopen the audiobook and carry on
        if (++tries <= 3 && !/memory|allocation/i.test(e.message || '')) {
          await new Promise(r => setTimeout(r, 1000 * tries));
          const f = await store.getBlob(id + '/audio').catch(() => null); if (f) this.file = f;
          continue;
        }
        return this.fail(e.message);
      }
    }
    clearLive();
    if (!this.stopped) { this.report('done', 'Word-by-word sync complete'); lockScreen(false); }
    if (job === this) job = null;
    if (!this.stopped) runNext();
  }
  park() {
    if (this.parked) return;
    this.parked = true; this.ready = false; this.fresh = true; this.sinceRecycle = 0;
    if (worker) { worker.terminate(); worker = null; }
    const ps = [...pending.values()]; pending.clear(); ps.forEach(p => p.rej(new Error('parked')));
  }
  unpark() {
    if (!this.parked) return;
    this.parked = false; this.startEngine();
    if (this.wake) { this.wake(); this.wake = null; }
    partEmit();
  }
  startEngine() {
    if (this.parked || !this.words) return;
    const w = getWorker();
    w.postMessage({ type: 'book', words: this.words.map(x => x.w) });
    w.postMessage({ type: 'load', ...MODES[syncMode] });
  }
  // The speech engine's memory only ever grows while it runs, and iPhones close the app when it
  // gets too big: so every few parts, shut the engine down (which frees all of it) and start afresh.
  recycle() {
    if (!worker) return;
    for (const [, p] of pending) p.rej(new Error('restarting'));
    pending.clear();
    worker.terminate(); worker = null;
    this.fresh = true; this.sinceRecycle = 0;
    this.startEngine();
  }
  get pct() { return this.data ? this.data.done.length / this.nBlocks : 0; }
  report(state, text) {
    const left = this.nBlocks - (this.data ? this.data.done.length : 0);
    const avg = this.blockSec.length ? this.blockSec.slice(-6).reduce((a, b) => a + b, 0) / Math.min(6, this.blockSec.length) : null;
    setStatus(this.id, { state, pct: this.pct, text, eta: avg ? left * avg : null, speed: avg ? BLOCK / avg : null });
  }
  // the part you're at first, then the next ~16 minutes, then the part just before, then the
  // rest of the book from the start
  *order(t) {
    const ph = Math.min(this.nBlocks - 1, Math.max(0, Math.floor(t / STEP)));
    const near = [];
    for (let k = ph; k < Math.min(this.nBlocks, ph + 12); k++) near.push(k);
    if (ph > 0) near.push(ph - 1);
    yield* near;
    for (let k = 0; k < this.nBlocks; k++) if (!near.includes(k)) yield k;
  }
  // parts still to do before the one covering time t (0 = it's next)
  ahead(t) {
    const done = new Set(this.data.done), target = Math.min(this.nBlocks - 1, Math.max(0, Math.floor(t / STEP)));
    let n = 0; for (const k of this.order(this.playhead)) { if (k === target) return n; if (!done.has(k) && !(this.cur && this.cur.k === k)) n++; }
    return n;
  }
  pick() {
    const done = new Set(this.data.done);
    for (const k of this.order(this.playhead)) if (!done.has(k)) return k;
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
    this.stageNow = 'decoding audio at ' + Math.round(t0) + ' s';
    const id = nextMsg++;
    this.cur = { k, frac: 0, msg: id }; partEmit();
    const { pcm, t0: realT0 } = await decodeRange(this.file, this.ix, t0, t1);
    if (this.stopped) return;
    if (this.parked || !this.cur) throw new Error('parked');
    this.stageNow = 'listening at ' + Math.round(t0) + ' s';
    this.cur.frac = 0.05; partEmit();
    const res = await new Promise((resolve, reject) => { pending.set(id, { res: resolve, rej: reject }); getWorker().postMessage({ type: 'block', id, pcm, t0: realT0, lo, hi, opts: { keepHead: k === 0, keepTail: k === this.nBlocks - 1 } }, [pcm.buffer]); });
    if (this.stopped) return;
    // accept only blocks where enough speech matched the book (credits, music, etc. are skipped)
    if (res.matched >= 6) for (const [i, s, e] of res.words) { this.data.starts[i] = s; this.data.ends[i] = e; }
    if (!this.data.done.includes(k)) this.data.done.push(k);
    await store.putBlob(this.id + '/sync', this.data);
    this.runBlocks = (this.runBlocks || 0) + 1; try { localStorage.removeItem(STRIKES); } catch (e) {}
    if ((this.sinceRecycle = (this.sinceRecycle || 0) + 1) >= RECYCLE) this.recycle();
    this.blockSec.push((performance.now() - started) / 1000);
    this.cur = null;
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
export function stopSync(id) { if (job && job.id === id) { job.stopped = true; job = null; clearLive(); lockScreen(false); } }
// "Try again" after sync was paused: one more go in the lightest mode, keeping all progress
export function retrySync(id) {
  if (syncMode >= MODES.length) { syncMode = MODES.length - 1; try { localStorage.setItem(MODE, String(syncMode)); } catch (e) {} }
  lastCrash = null; holdUntil = 0; status.delete(id); try { localStorage.removeItem(STRIKES); } catch (e) {} try { localStorage.removeItem('ir-sync-' + id); } catch (e) {}
  wantId = id; runNext();
}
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
    if (syncMode >= MODES.length) { const s = syncStatus(m.id) || {}, t = crashStop(); if (s.text !== t) setStatus(m.id, { state: 'error', pct: s.pct || 0, text: t }); return; }
    const wait = holdUntil - Date.now();
    if (document.visibilityState === 'hidden') { waitVisible = true; return; }
    if (wait > 0) {
      clearTimeout(holdT); holdT = setTimeout(runNext, wait + 50);
      if (wait > HOLD_START) { const s = syncStatus(m.id) || {}; if (!s.hold) setStatus(m.id, { state: 'paused', pct: s.pct || 0, hold: true }); }
      return;
    }
    const text = await store.getBlob(m.id + '/text'); if (!text) return;
    job = new Job(m, text, m.id === wantId ? wantPlayhead : (m.pos && m.pos.t) || 0);
    job.start();
  } finally { starting = false; }
}
