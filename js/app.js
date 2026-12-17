import { store, parseEpub, parseAudio, autoAnchors, makeMapper, headHold } from './lib.js';
import { configureSync, focusSync, setPlayhead, resetSync, retrySync, runNext, onSyncChange, syncStatus, loadSync, liveSyncData, mergedAnchors, coveredAt, crashLog, partProgress, onPartProgress, device as syncDevice } from './sync.js';
const BUILD = '2026-12-17b';
import { demoBook, DEMO_ID, DEMO_COVER, DEMO_SEC_PER_CHAR } from './demo.js';

/* =========================================================
   constants (taken from the design)
   ========================================================= */
const THEMES = {
  light:    { name: 'Light',    bg: '#fbf9f5', ink: '#1e1c19', sub: '#6f6a62', line: 'rgba(30,28,25,.1)',   sent: 'rgba(238,168,92,.17)', word: 'rgba(236,150,60,.4)',   wordInk: '#1e1c19', btnBg: '#1e1c19', btnFg: '#fbf9f5', sheet: '#ffffff', chip: 'rgba(30,28,25,.06)',  hl: 'rgba(250,206,70,.38)', dark: false },
  tan:      { name: 'Tan',      bg: '#f1e6d2', ink: '#3a2e21', sub: '#6e5c45', line: 'rgba(58,46,33,.14)',  sent: 'rgba(170,112,45,.14)', word: 'rgba(186,118,40,.36)',  wordInk: '#2a2016', btnBg: '#3a2e21', btnFg: '#f1e6d2', sheet: '#f8f0e1', chip: 'rgba(58,46,33,.08)',  hl: 'rgba(222,170,50,.34)', dark: false },
  charcoal: { name: 'Charcoal', bg: '#2a2a2c', ink: '#e8e4dc', sub: '#9c978e', line: 'rgba(255,255,255,.1)', sent: 'rgba(255,255,255,.08)', word: 'rgba(244,184,112,.34)', wordInk: '#fff6ea', btnBg: '#ece7de', btnFg: '#2a2a2c', sheet: '#343436', chip: 'rgba(255,255,255,.08)', hl: 'rgba(240,196,90,.24)', dark: true },
  black:    { name: 'Black',    bg: '#000000', ink: '#d8d5cf', sub: '#7c7973', line: 'rgba(255,255,255,.11)', sent: 'rgba(255,255,255,.13)', word: 'rgba(255,255,255,.27)', wordInk: '#ffffff', btnBg: '#e9e6e0', btnFg: '#000000', sheet: '#161616', chip: 'rgba(255,255,255,.08)', hl: 'rgba(240,196,90,.26)', dark: true }
};
const UI_LIGHT = { bg: '#f7f4ef', ink: '#1b1a17', sub: '#6f6a62', card: 'rgba(255,255,255,.6)', cardBorder: 'rgba(255,255,255,.9)', line: 'rgba(27,26,23,.09)', pillBg: '#16150f', pillFg: '#ffffff', chip: 'rgba(27,26,23,.06)', orbA: 'oklch(0.86 0.09 55)', orbB: 'oklch(0.9 0.06 150)', orbC: 'oklch(0.89 0.05 250)', tab: 'rgba(255,255,255,.75)', shadow: '0 10px 30px rgba(60,40,20,.1)', tick: 'rgba(27,26,23,.28)', segOn: '#ffffff', segSh: '0 1px 4px rgba(0,0,0,.08)', sheet: '#ffffff' };
const UI_DARK = { bg: '#0f1525', ink: '#eef0f6', sub: '#8d96ab', card: 'rgba(255,255,255,.06)', cardBorder: 'rgba(255,255,255,.08)', line: 'rgba(255,255,255,.08)', pillBg: '#f2eee7', pillFg: '#121212', chip: 'rgba(255,255,255,.08)', orbA: 'oklch(0.42 0.1 30)', orbB: 'oklch(0.38 0.07 250)', orbC: 'oklch(0.36 0.07 200)', tab: 'rgba(32,40,60,.75)', shadow: '0 10px 30px rgba(0,0,0,.4)', tick: 'rgba(255,255,255,.3)', segOn: 'rgba(255,255,255,.16)', segSh: 'none', sheet: '#1a2134' };
const FONTS = [
  { k: 'literata', name: 'Literata', fam: "'Literata', Georgia, serif", m: 1 },
  { k: 'newsreader', name: 'Newsreader', fam: "'Newsreader', Georgia, serif", m: 1.05 },
  { k: 'garamond', name: 'Garamond', fam: "'EB Garamond', Garamond, serif", m: 1.1 },
  { k: 'atkinson', name: 'Atkinson', fam: "'Atkinson Hyperlegible', sans-serif", m: 0.97 },
  { k: 'figtree', name: 'Figtree', fam: "'Figtree', sans-serif", m: 0.97 }
];
const LINES = { compact: 1.45, normal: 1.65, airy: 1.9 };
const MARGINS = { narrow: '16px', normal: '26px', wide: '38px' };
const SIZE_MIN = 13, SIZE_MAX = 34;
const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const SKIPS = [5, 10, 15, 30, 45, 60];
const REWINDS = [['off', 'Off'], [2, '2s'], [3, '3s'], [5, '5s'], [10, '10s'], ['smart', 'Smart']];
const MODES = [['immersive', 'Immersive'], ['read', 'Read'], ['listen', 'Listen']];
const COVERS = ['oklch(0.72 0.08 150),oklch(0.5 0.07 170)', 'oklch(0.5 0.06 270),oklch(0.3 0.05 260)', 'oklch(0.74 0.11 70),oklch(0.55 0.12 40)', 'oklch(0.78 0.07 10),oklch(0.6 0.09 350)', 'oklch(0.7 0.09 230),oklch(0.5 0.09 260)'];

/* =========================================================
   small helpers
   ========================================================= */
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const fmt = s => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? h + ':' + String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0') : m + ':' + String(x).padStart(2, '0'); };
const fmtLong = s => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.round(s % 3600 / 60); return h ? h + 'h ' + m + 'm' : Math.max(1, m) + ' min'; };
const fmtSize = b => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
const hash = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
const ICON = {
  play: '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" style="margin-left:3px"><path d="M7 4.6v14.8a1 1 0 0 0 1.5.86l12-7.4a1 1 0 0 0 0-1.72l-12-7.4A1 1 0 0 0 7 4.6z"/></svg>',
  pause: '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4" height="15" rx="1.2"/><rect x="14" y="4.5" width="4" height="15" rx="1.2"/></svg>',
  chev: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
  back: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>',
  plus: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  more: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
  upload: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3"/><polyline points="7 8 12 3 17 8"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>'
};

/* =========================================================
   settings (global, saved in localStorage)
   ========================================================= */
const DEF = { theme: 'light', font: 'literata', size: 19, lineK: 'normal', marginK: 'normal', justify: false, bright: 100, wordHL: true, follow: true, speed: 1, skipBack: 15, skipFwd: 30, rewind: 'smart', lastBook: null, libFilter: 'All' };
let S = { ...DEF };
try { Object.assign(S, JSON.parse(localStorage.getItem('ir-settings') || '{}')); } catch (e) {}
const saveSettings = () => { try { localStorage.setItem('ir-settings', JSON.stringify(S)); } catch (e) {} };

function applyTheme() {
  const t = THEMES[S.theme] || THEMES.light, u = t.dark ? UI_DARK : UI_LIGHT;
  const r = document.documentElement.style;
  for (const k of ['bg', 'ink', 'sub', 'line', 'sent', 'word', 'wordInk', 'btnBg', 'btnFg', 'sheet', 'chip', 'hl']) r.setProperty('--' + k, t[k]);
  r.setProperty('--segOnR', t.dark ? 'rgba(255,255,255,.16)' : '#ffffff');
  for (const k in u) r.setProperty('--u-' + k, u[k]);
  const F = FONTS.find(f => f.k === S.font) || FONTS[0];
  r.setProperty('--rfam', F.fam);
  r.setProperty('--rsize', Math.round(S.size * F.m) + 'px');
  r.setProperty('--rlh', LINES[S.lineK] || 1.65);
  r.setProperty('--pad', MARGINS[S.marginK] || '26px');
  r.setProperty('--ralign', S.justify ? 'justify' : 'left');
  document.querySelector('meta[name=theme-color]').content = screen === 'reader' ? t.bg : u.bg;
  document.querySelector('meta[name=apple-mobile-web-app-status-bar-style]').content = t.dark ? 'black' : 'default';
  document.documentElement.style.colorScheme = t.dark ? 'dark' : 'light';
  $('dim').style.opacity = screen === 'reader' ? ((100 - S.bright) / 100 * 0.7).toFixed(2) : 0;
}

/* =========================================================
   library state
   ========================================================= */
let books = [];             // book records (meta only) from IndexedDB, newest-opened first
const coverURL = new Map(); // id → object URL
let demoMeta = null;
function loadDemoMeta() {
  const d = demoBook(); let saved = {};
  try { saved = JSON.parse(localStorage.getItem('ir-demo') || '{}'); } catch (e) {}
  demoMeta = { ...d, text: undefined, textData: d.text, ...saved };
  demoMeta.textInfo = textInfoOf(d.text);
}
function textInfoOf(text) {
  let char = 0; const offs = [];
  for (const s of text.sents) { offs.push(char); char += s.length + 1; }
  return { nSents: text.sents.length, chars: char, chapters: text.chapters.map(c => ({ title: c.title, label: c.label, toc: c.toc, s0: c.s0, s1: c.s1, char: offs[c.s0] || 0 })) };
}
const userBooks = () => books.filter(b => !b.demo);
const currentMeta = () => { const u = userBooks(); if (!u.length) return demoMeta; return u.find(b => b.id === S.lastBook) || u[0]; };
// Your place is also kept in localStorage: that write finishes at once, so it survives the app being
// closed by iOS in the middle of a database save. Whichever copy is newer wins.
const placeKey = id => 'ir-place-' + id;
function withPlace(b) {
  if (!b) return b;
  try { const p = JSON.parse(localStorage.getItem(placeKey(b.id)) || 'null'); if (p && p.pos && p.at > (b.posAt || 0)) { const { at, ...rest } = p; Object.assign(b, rest, { posAt: at }); } } catch (e) {}
  return b;
}
async function refreshBooks() {
  books = (await store.allBooks()).map(withPlace).sort((a, b) => (b.opened || 0) - (a.opened || 0));
  for (const b of books) if (b.hasCover && !coverURL.has(b.id)) { const blob = await store.getBlob(b.id + '/cover'); if (blob) coverURL.set(b.id, URL.createObjectURL(blob)); }
}
function coverStyle(b) {
  if (b.demo) return `background:${DEMO_COVER}`;
  if (coverURL.has(b.id)) return `background-image:url('${coverURL.get(b.id)}')`;
  return `background:linear-gradient(160deg,${COVERS[hash(b.title) % COVERS.length]})`;
}
function coverHTML(b, cls) {
  const img = !b.demo && coverURL.has(b.id);
  return `<div class="cover ${cls} ${img ? 'has-img' : ''}" style="${coverStyle(b)}"><div class="spine"></div><div class="ct"><b>${esc(b.title)}</b><i>${esc(b.author || '')}</i></div></div>`;
}
const kindLabel = b => b.kind === 'immersive' ? 'Immersive' : b.kind === 'ebook' ? 'Ebook' : 'Audiobook';
const modesFor = b => b.kind === 'immersive' ? ['immersive', 'read', 'listen'] : b.kind === 'ebook' ? ['read'] : ['listen'];
const modeOf = b => { const m = modesFor(b); return m.includes(b.mode) ? b.mode : m[0]; };

/* progress helpers that only need metadata */
function metaChapters(b) {
  // chapters on the listening timeline if there is audio, else text chapters by sentence index
  if (b.audio && b.audio.chapters && b.audio.chapters.length) return { kind: 't', list: b.audio.chapters.map((c, i, a) => ({ title: c.title, a: c.start, b: i + 1 < a.length ? a[i + 1].start : b.audio.duration })) };
  if (b.textInfo) {
    const toc = b.textInfo.chapters.filter(c => c.toc); const list = (toc.length ? toc : b.textInfo.chapters);
    if (b.audio) { const map = makeMapper(allAnchors(b)); return { kind: 't', list: list.map((c, i) => ({ title: c.title, a: map.charToTime(c.char), b: i + 1 < list.length ? map.charToTime(list[i + 1].char) : b.audio.duration })) }; }
    return { kind: 's', list: list.map((c, i) => ({ title: c.title, a: c.s0, b: i + 1 < list.length ? list[i + 1].s0 : b.textInfo.nSents })) };
  }
  return { kind: 't', list: [{ title: b.title, a: 0, b: (b.audio && b.audio.duration) || 1 }] };
}
function metaPosInfo(b) {
  const mc = metaChapters(b); const x = mc.kind === 't' ? (b.pos && b.pos.t) || 0 : (b.pos && b.pos.s) || 0;
  let i = 0; mc.list.forEach((c, k) => { if (c.a <= x + 0.001) i = k; });
  const c = mc.list[i]; const frac = clamp((x - c.a) / Math.max(0.001, c.b - c.a), 0, 1);
  return { i, n: mc.list.length, ch: c, frac, leftSec: mc.kind === 't' ? (c.b - x) / (S.speed || 1) : null, kind: mc.kind };
}
const allAnchors = b => b.anchors && b.anchors.length >= 2 ? (b.demo ? b.anchors : headHold(b.anchors)) : [[0, 0], [1, 1]];

/* =========================================================
   navigation
   ========================================================= */
let screen = 'home';
function show(name) {
  if (screen === 'reader' && name !== 'reader') leaveReader();
  screen = name;
  for (const s of ['home', 'library', 'create', 'reader']) $(s).hidden = s !== name;
  $('tabs').hidden = !(name === 'home' || name === 'library');
  $('tab-home').classList.toggle('on', name === 'home');
  $('tab-library').classList.toggle('on', name === 'library');
  closeSheet();
  applyTheme();
  if (name === 'home') renderHome();
  if (name === 'library') renderLibrary();
  if (name === 'create') renderCreate();
}

/* =========================================================
   HOME
   ========================================================= */
function renderHome() {
  const b = currentMeta(); const u = userBooks();
  const hr = new Date().getHours();
  const greet = hr < 5 ? 'Good night' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const p = metaPosInfo(b); const mode = modeOf(b); const modes = modesFor(b);
  const leftTxt = p.leftSec != null ? (p.leftSec < 60 ? 'Under 1 min' : fmtLong(p.leftSec)) + ' left in chapter' : Math.round(p.frac * 100) + '% through chapter';
  const label = mode === 'immersive' ? 'Continue immersive' : mode === 'read' ? 'Continue reading' : 'Continue listening';
  const by = [b.author, b.narrator ? 'narrated by ' + b.narrator : ''].filter(Boolean).join(' · ');
  const others = u.filter(x => x.id !== b.id).slice(0, 2);
  $('home').innerHTML = `
    <div class="orb" style="width:320px;height:320px;left:30px;top:90px;background:var(--u-orbA);filter:blur(70px);opacity:.75"></div>
    <div class="orb" style="width:260px;height:260px;right:-120px;top:330px;background:var(--u-orbB);filter:blur(60px);opacity:.8"></div>
    <div class="orb" style="width:260px;height:260px;left:-140px;top:300px;background:var(--u-orbC);filter:blur(60px);opacity:.8"></div>
    <div class="scroll"><div class="home-in">
      <div class="home-top"><div><div class="greet">${greet}</div><div class="today">${esc(today)}</div></div>
        <button class="round-btn" data-act="go-create" aria-label="Import a book">${ICON.plus}</button></div>
      <button class="cover home-cover ${!b.demo && coverURL.has(b.id) ? 'has-img' : ''}" style="${coverStyle(b)}" data-act="continue" aria-label="Open ${esc(b.title)}"><div class="spine"></div><div class="ct"><b>${esc(b.title)}</b><i>${esc(b.author || '')}</i></div></button>
      <div class="book-h"><div class="t">${esc(b.title)}</div><div class="a">${esc(by)}${b.demo ? ' · sample' : ''}</div></div>
      <div class="ticks"><div class="mk"><i style="left:${(p.frac * 100).toFixed(2)}%"></i></div><div class="tk"></div>
        <div class="lb"><span>${esc(p.ch.title)}</span><span>${esc(leftTxt)}</span></div></div>
      ${modes.length > 1 ? `<div class="seg-row"><div class="seg">${modes.map(k => `<button class="${k === mode ? 'on' : ''}" data-act="home-mode" data-v="${k}">${MODES.find(m => m[0] === k)[1]}</button>`).join('')}</div></div>` : ''}
      <button class="continue" data-act="continue">${label}${ICON.chev}</button>
      ${u.length === 0 ? `<button class="import-card" data-act="go-create"><div class="ic">${ICON.upload}</div><div><div class="t">Import your own book</div><div class="s">Add an EPUB, an M4B audiobook, or both to read along with the narration. This sample stays until you add one.</div></div></button>` : ''}
      ${others.length ? `<div class="also">${others.map(o => { const pi = metaPosInfo(o); return `<button class="card" data-act="open" data-id="${o.id}"><div class="mini" style="${coverStyle(o)}">${coverURL.has(o.id) ? '' : esc(o.title.charAt(0))}</div><div style="min-width:0"><div class="ti">${esc(o.title)}</div><div class="me">${Math.round((o.progress || 0) * 100)}% · ${kindLabel(o)}</div></div></button>`; }).join('')}</div>` : ''}
    </div></div>`;
}

/* =========================================================
   LIBRARY
   ========================================================= */
function renderLibrary() {
  const u = userBooks(); const list = u.length ? u : [demoMeta];
  const f = S.libFilter;
  const rows = list.filter(b => f === 'All' || (f === 'Immersive' && b.kind === 'immersive') || (f === 'Ebooks' && b.kind !== 'audio') || (f === 'Audiobooks' && b.kind !== 'ebook'));
  $('library').innerHTML = `
    <div class="lib-head"><h1>Library</h1><button class="pill-btn" data-act="go-create">${ICON.plus}Import</button></div>
    <div class="chips">${['All', 'Immersive', 'Ebooks', 'Audiobooks'].map(l => `<button class="${f === l ? 'on' : ''}" data-act="lib-filter" data-v="${l}">${l}</button>`).join('')}</div>
    <div class="lib-list" id="lib-list">
      ${rows.map(b => `<div class="lib-row">
        <button class="open" data-act="open" data-id="${b.id}"><div class="sq" style="${coverStyle(b)}">${coverURL.has(b.id) || b.demo ? '' : esc(b.title.charAt(0).toUpperCase())}</div>
        <div style="flex:1;min-width:0"><div class="t">${esc(b.title)}</div>
          <div class="m"><span>${esc(b.author || 'Unknown author')}</span><span>·</span><b style="color:${b.kind === 'immersive' ? 'var(--acc)' : 'var(--u-sub)'}">${b.demo ? 'Sample' : kindLabel(b)}</b></div>${libSync(b)}
          <div class="bar"><div style="width:${Math.max(2, Math.round((b.progress || 0) * 100))}%"></div></div></div></button>
        ${b.demo ? '' : `<button class="more" data-act="book-menu" data-id="${b.id}" aria-label="More for ${esc(b.title)}">${ICON.more}</button>`}
      </div>`).join('') || `<div class="empty">Nothing here yet.</div>`}
      ${!u.length ? `<div class="empty">Your books live on this iPhone only.<br>Tap Import to add an EPUB, an M4B, or both.</div>` : ''}
    </div>`;
  requestAnimationFrame(() => { const l = $('lib-list'); if (l) l.style.top = (l.previousElementSibling.getBoundingClientRect().bottom) + 'px'; });
}
function libSync(b) {
  if (b.demo || b.kind !== 'immersive') return '';
  const st = syncStatus(b.id);
  if (st && st.state === 'done') return '';
  const t = st && st.state === 'error' ? 'sync stopped' : 'syncing ' + Math.round(((st && st.pct) || 0) * 100) + '%';
  return `<div class="m sy">${t.charAt(0).toUpperCase() + t.slice(1)}</div>`;
}
function bookMenu(id) {
  const b = books.find(x => x.id === id); if (!b) return;
  const acts = [];
  acts.push(['open', 'Open', `data-id="${id}"`]);
  if (!b.hasAudio) acts.push(['pair', 'Add the audiobook (M4B) for Immersive', `data-id="${id}"`]);
  if (!b.hasText) acts.push(['pair', 'Add the ebook (EPUB) for Immersive', `data-id="${id}"`]);
  if (b.kind === 'immersive') acts.push(['resync', 'Redo word-by-word sync', `data-id="${id}"`]);
  acts.push(['delete-ask', 'Remove from this iPhone', `data-id="${id}"`, 'danger']);
  openSheet('menu', { ui: true, title: b.title, html: `<div class="action-list">${acts.map(a => `<button class="row-btn ${a[3] || ''}" data-act="${a[0]}" ${a[2]}>${esc(a[1])}</button>`).join('')}</div>` });
}

/* =========================================================
   IMPORT ("New Immersive Reader")
   ========================================================= */
const C = { eb: null, au: null, target: null, phase: 'pick', prog: 0, step: 0, err: null, newId: null, note: '' };
const STEPS = ['Reading the ebook', 'Reading audiobook chapters', 'Lining up chapters for a first estimate', 'Saving to this iPhone'];
function resetCreate() { Object.assign(C, { eb: null, au: null, target: null, phase: 'pick', prog: 0, step: 0, err: null, newId: null, note: '' }); }
function renderCreate() {
  const tgt = C.target && books.find(b => b.id === C.target);
  const needEb = !tgt || !tgt.hasText, needAu = !tgt || !tgt.hasAudio;
  const both = (C.eb || (tgt && tgt.hasText)) && (C.au || (tgt && tgt.hasAudio));
  const any = C.eb || C.au;
  const title = tgt ? 'Complete “' + tgt.title + '”' : 'New Immersive Reader';
  let body = '';
  if (C.phase === 'pick') {
    const up = (kind, f, label, hint, mark) => `<button class="upload ${f ? 'set' : ''}" data-act="pick-${kind}"><div class="ic">${f ? '✓' : mark}</div><div class="tx"><div class="t">${esc(f ? f.name : label)}</div><div class="s">${esc(f ? label + ' · ' + fmtSize(f.size) : hint)}</div></div><div class="act">${f ? 'Replace' : 'Choose'}</div></button>`;
    const btn = both ? 'Create Immersive book' : C.eb ? 'Add ebook only' : C.au ? 'Add audiobook only' : 'Create Immersive book';
    body = `
      <div class="uploads">
        ${needEb ? up('eb', C.eb, 'Ebook', 'EPUB (DRM-free)', '1') : ''}
        ${needAu ? up('au', C.au, 'Audiobook', 'M4B, M4A or MP3', needEb ? '2' : '1') : ''}
      </div>
      <div class="note">Add both files of the same book to read along with the narration. After import, the app listens to the audiobook on this iPhone and finds the exact moment every word is spoken, starting with the part you're listening to. It keeps going whenever the app is open.</div>
      ${C.err ? `<div class="err">${esc(C.err)}</div>` : ''}
      <div class="grow"></div>
      <button class="primary" data-act="start-import" ${any ? '' : 'disabled'}>${esc(btn)}</button>
      <div class="hint">${both ? 'Everything stays on this iPhone. Large audiobooks take a moment to copy.' : any ? 'You can add the other file later from the Library.' : tgt ? 'Choose the ' + (needEb ? 'ebook' : 'audiobook') + ' for this book' : 'Choose an ebook, an audiobook, or both'}</div>`;
  } else {
    const pct = Math.round(C.prog);
    body = `
      <div class="work"><div class="hd"><div>${esc(C.newTitle || 'New book')}</div><div class="num">${C.phase === 'done' ? '100%' : pct + '%'}</div></div>
        <div class="pb"><div style="width:${C.phase === 'done' ? 100 : pct}%"></div></div>
        <div class="steps">${STEPS.map((l, i) => { const skip = (i === 0 && !C.hadEb) || (i === 1 && !C.hadAu) || (i === 2 && !C.both); const done = C.phase === 'done' || i < C.step; const act = i === C.step && C.phase === 'work'; return `<div class="step ${done ? 'done' : act ? 'act' : ''}" style="${skip ? 'opacity:.4' : ''}"><i>${done ? '✓' : i + 1}</i>${esc(l)}${skip ? ' — skipped' : ''}</div>`; }).join('')}</div>
        ${C.note ? `<div class="explain" style="margin-top:14px">${esc(C.note)}</div>` : ''}
      </div>
      ${C.err ? `<div class="err">${esc(C.err)}</div>` : ''}
      <div class="grow"></div>
      ${C.phase === 'done' ? `<button class="primary" data-act="open-new">Open ${C.both ? 'in Immersive mode' : 'book'}</button><button class="ghost" data-act="go-library">Back to library</button>` : ''}
      ${C.phase === 'error' ? `<button class="primary" data-act="retry-import">Try again</button>` : ''}`;
  }
  $('create').innerHTML = `
    <div class="orb" style="width:300px;height:300px;right:-80px;top:60px;background:var(--u-orbA);filter:blur(70px);opacity:.6"></div>
    <div class="orb" style="width:260px;height:260px;left:-120px;bottom:120px;background:var(--u-orbC);filter:blur(60px);opacity:.7"></div>
    <div class="scroll"><div class="create-in">
      <button class="back-link" data-act="${C.phase === 'work' ? 'noop' : 'create-back'}">${ICON.back}${tgt ? 'Library' : 'Back'}</button>
      <h1>${esc(title)}</h1>
      <div class="lead">Pair an ebook with its audiobook. The narration is matched to the text so each line lights up as it's read.</div>
      ${body}
    </div></div>`;
}
async function runImport() {
  const tgt = C.target ? await store.getBook(C.target) : null;
  C.phase = 'work'; C.prog = 0; C.step = 0; C.err = null; C.note = ''; C.hadEb = !!C.eb; C.hadAu = !!C.au;
  C.both = !!((C.eb || (tgt && tgt.hasText)) && (C.au || (tgt && tgt.hasAudio)));
  C.newTitle = tgt ? tgt.title : (C.eb || C.au).name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ');
  renderCreate();
  const id = tgt ? tgt.id : 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const meta = tgt || { id, added: Date.now(), opened: Date.now(), bookmarks: [], highlights: [], anchors: [], pos: { t: 0, s: 0 }, progress: 0 };
  const setP = (step, f) => { C.step = step; C.prog = (step + clamp(f, 0, 1)) / 4 * 100; renderCreate(); };
  const written = [];
  try {
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
    if (C.eb) {
      setP(0, 0);
      if (!/\.epub$/i.test(C.eb.name) && C.eb.type !== 'application/epub+zip') throw new Error('“' + C.eb.name + '” isn’t an EPUB file. Only DRM-free EPUB ebooks can be imported.');
      const ep = await parseEpub(C.eb, f => setP(0, f));
      for (const [k, blob] of ep.images) { await store.putBlob(id + '/img/' + k, blob); }
      const text = { chapters: ep.chapters, sents: ep.sents };
      await store.putBlob(id + '/text', text); written.push('text');
      meta.title = ep.title; meta.author = ep.author || meta.author; meta.hasText = true; meta.textInfo = textInfoOf(text);
      if (ep.cover) { await store.putBlob(id + '/cover', ep.cover); meta.hasCover = true; coverURL.delete(id); }
      C.newTitle = meta.title;
    }
    if (C.au) {
      setP(1, 0);
      const info = await parseAudio(C.au, f => setP(1, f * 0.4));
      if (!info.duration) throw new Error('“' + C.au.name + '” couldn’t be played on this iPhone. Try an M4B, M4A or MP3 file.');
      setP(1, 0.5); C.note = 'Copying the audiobook into the app (' + fmtSize(C.au.size) + ')…'; renderCreate();
      await store.putBlob(id + '/audio', C.au); written.push('audio');
      meta.audio = { name: info.name, size: info.size, duration: info.duration, chapters: info.chapters };
      meta.hasAudio = true;
      if (!meta.title) meta.title = info.album || info.title;
      if (!meta.author) meta.author = info.artist;
      meta.narrator = info.narrator || meta.narrator || '';
      if (!meta.hasCover && info.cover) { await store.putBlob(id + '/cover', info.cover); meta.hasCover = true; }
      C.note = '';
      setP(1, 1);
    }
    meta.title = meta.title || C.newTitle;
    if (meta.hasText && meta.hasAudio) {
      setP(2, 0.2);
      const tc = meta.textInfo.chapters; const toc = tc.filter(c => c.toc); const list = (toc.length >= 2 ? toc : tc);
      meta.anchors = autoAnchors(list, meta.audio.chapters || [], meta.textInfo.chars, meta.audio.duration);
      C.note = 'Next, the app syncs every word to the narration on this iPhone. It starts with the part you’re listening to and keeps going whenever the app is open. The first time, it downloads a speech model of about 70 MB.';
      setP(2, 1);
    }
    setP(3, 0.5);
    meta.kind = meta.hasText && meta.hasAudio ? 'immersive' : meta.hasText ? 'ebook' : 'audio';
    meta.mode = modesFor(meta)[0];
    meta.opened = Date.now();
    await store.putBook(meta);
    S.lastBook = id; saveSettings();
    await refreshBooks();
    C.newId = id; C.phase = 'done'; C.eb = null; C.au = null;
    renderCreate();
    if (meta.kind === 'immersive') { if (tgt) await resetSync(id); else focusSync(id, 0); }
  } catch (e) {
    console.error(e);
    if (!tgt) { try { await store.delBook(id); await store.delBlobsWithPrefix(id + '/'); } catch (x) {} }
    C.phase = 'error';
    C.err = (e && e.name === 'QuotaExceededError') ? 'There isn’t enough free storage on this iPhone for this audiobook.' : (e && e.message) || 'Something went wrong while importing.';
    renderCreate();
  }
}

/* =========================================================
   playback engines
   ========================================================= */
// iOS only lets a media element play without a fresh tap once it has played inside a tap.
// One shared element is "unlocked" on the first touch, so the one-tap Continue button can start
// audio even though the book loads asynchronously.
const sharedAudio = new Audio();
// tell iOS this is long-form playback (like a podcast app), so it keeps going when locked
// iOS can quietly switch the session back after the audio has been idle, so this is set again before every play.
const setSession = () => { try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {} };
setSession();
// A short record of what happened to the audio (shown in the Playback sheet), so a stop on the
// lock screen can be traced: who paused it, an error, iOS interrupting the session, or the app restarting.
const ALOG = 'ir-audio-log';
function alog(what) {
  try {
    const s = navigator.audioSession ? ' · session ' + navigator.audioSession.state : '';
    const l = JSON.parse(localStorage.getItem(ALOG) || '[]'); l.push([Date.now(), what + (document.hidden ? ' · in background' : '') + s]);
    localStorage.setItem(ALOG, JSON.stringify(l.slice(-30)));
  } catch (e) {}
}
const audioLog = () => { try { return JSON.parse(localStorage.getItem(ALOG) || '[]'); } catch (e) { return []; } };
try { if (navigator.audioSession) navigator.audioSession.addEventListener('statechange', () => alog('iOS audio session is now ' + navigator.audioSession.state)); } catch (e) {}
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
let unlocked = false;
function unlockAudio() {
  if (unlocked) return; unlocked = true;
  // stop the silent clip before it reaches its end: a clip ending on its own can end the audio session
  try { if (!sharedAudio.src) { sharedAudio.src = SILENT; const p = sharedAudio.play(); if (p && p.then) p.then(() => { if (sharedAudio.src === SILENT) sharedAudio.pause(); }, () => {}); } } catch (e) {}
  // the device voice is only for the sample book; waking it otherwise would take over the audio session
  try { if (!userBooks().length && 'speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch (e) {}
}
document.addEventListener('touchend', unlockAudio, { capture: true, passive: true });
document.addEventListener('click', unlockAudio, { capture: true });

class AudioEngine {
  constructor(blob, ev, reopen) {
    this.reopen = reopen; this.last = 0; this.r = 1; this.fails = []; this.a = sharedAudio; this.url = URL.createObjectURL(blob); this.pending = null; this.ac = new AbortController();
    const o = { signal: this.ac.signal };
    this.a.preload = 'auto'; this.a.preservesPitch = true;
    this.a.addEventListener('loadedmetadata', () => { if (this.pending != null) { this.last = this.a.currentTime = this.pending; this.pending = null; } }, o);
    this.a.addEventListener('timeupdate', () => { if (this.live) this.last = this.a.currentTime; ev.beat(); }, o);
    this.a.addEventListener('ended', ev.ended, o); this.a.addEventListener('play', ev.change, o); this.a.addEventListener('pause', ev.change, o);
    this.a.addEventListener('error', () => { if (this.a.src === this.url) { alog('audio error ' + (this.a.error ? this.a.error.code : '?') + ' at ' + fmt(this.time)); this.recover(); } }, o);
    this.a.addEventListener('playing', () => alog('playing at ' + fmt(this.a.currentTime)), o);
    this.a.addEventListener('pause', () => { alog('paused at ' + fmt(this.a.currentTime) + ' — ' + (this.why || 'not by the app (iOS, lock screen, car or headphones)')); this.why = null; }, o);
    this.a.addEventListener('ended', () => alog('reached the end of the file'), o);
    this.a.addEventListener('emptied', () => alog('player was reset'), o);
    this.a.addEventListener('stalled', () => alog('file reading stalled'), o);
    this.a.src = this.url; this.a.load();
  }
  // the player can be reset by iOS and then reports 0: only trust it while the book is really loaded
  get live() { return this.pending == null && this.a.readyState >= 1 && !this.a.error; }
  get time() { return this.pending != null ? this.pending : this.live ? this.a.currentTime : this.last; }
  get playing() { return !this.a.paused; }
  // iOS can drop the file behind the player while the app is in the background: open it again and carry on
  async recover() {
    if (this.recovering) return;
    const now = Date.now(), t = this.time, was = !this.a.paused;
    this.fails = this.fails.filter(x => now - x < 60000);
    alog('reopening the audiobook file');
    if (this.fails.push(now) > 2) { this.last = t; this.pending = t; this.why = 'the file failed 3 times'; this.a.pause(); toast('The audio stopped. Your place is saved; close and reopen the app.'); return; }
    this.recovering = true; this.pending = t;
    try {
      const blob = await this.reopen(); if (!blob || this.ac.signal.aborted) return;
      const old = this.url; this.url = URL.createObjectURL(blob); this.a.src = this.url; this.a.load(); this.rate = this.r; URL.revokeObjectURL(old);
      if (was) this.play();
    } catch (e) { toast('The audio stopped. Your place is saved; close and reopen the app.'); }
    finally { this.recovering = false; }
  }
  seek(t) { this.last = t; if (!this.live) this.pending = t; else this.a.currentTime = t; }
  play() { setSession(); if (this.a.error) { this.recover().then(() => { if (!this.a.error && this.a.paused) this.a.play().catch(() => {}); }); return; } const p = this.a.play(); if (p && p.catch) p.catch(e => { alog('play refused: ' + e.name); if (e.name !== 'AbortError') toast('Tap play again to start audio.'); }); }
  pause(why) { if (!this.a.paused) this.why = why || 'paused by the app'; this.a.pause(); }
  set rate(r) { this.r = r; this.a.playbackRate = r; this.a.defaultPlaybackRate = r; }
  destroy() { this.ac.abort(); this.a.pause(); this.a.removeAttribute('src'); try { this.a.load(); } catch (e) {} URL.revokeObjectURL(this.url); }
}
class TTSEngine {
  // narrates the sample book with the device voice; time is on a fixed sec-per-char timeline
  constructor(sents, offs, ev) {
    this.sents = sents; this.offs = offs; this.ev = ev; this._t = 0; this.playing = false; this.r = 1; this.gen = 0; this.i = null;
    this.K = DEMO_SEC_PER_CHAR; this.dur = (offs[offs.length - 1] + sents[sents.length - 1].length + 1) * this.K;
    this.voice = null; const pick = () => { const v = speechSynthesis.getVoices(); this.voice = v.find(x => /^en(-|_)US/i.test(x.lang) && /enhanced|premium/i.test(x.name)) || v.find(x => /^en(-|_)(US|GB)/i.test(x.lang) && x.localService) || v.find(x => /^en/i.test(x.lang)) || null; };
    pick(); speechSynthesis.onvoiceschanged = pick;
  }
  get time() {
    if (!this.playing || this.i == null) return this._t;
    const K = this.K, base = (this.offs[this.i] + this.from) * K;
    const el = this.bchar != null ? (this.bchar - this.from) * K : (performance.now() - this.t0) / 1000 * this.r * 0.95;
    return base + clamp(el, 0, (this.sents[this.i].length - this.from) * K);
  }
  seek(t) { this._t = clamp(t, 0, this.dur - 0.01); if (this.playing) this._start(); }
  play() { if (!('speechSynthesis' in window)) { toast('This device has no built-in voice.'); return; } this.playing = true; this._start(); this.ev.change(); }
  pause() { if (!this.playing) return; this._t = this.time; this.playing = false; this.gen++; speechSynthesis.cancel(); this.ev.change(); }
  set rate(r) { this.r = r; if (this.playing) { this._t = this.time; this._start(); } }
  _start() {
    const g = ++this.gen; speechSynthesis.cancel();
    const c = this._t / this.K; let i = 0; for (let k = 0; k < this.offs.length; k++) { if (this.offs[k] <= c) i = k; else break; }
    let from = Math.floor(c - this.offs[i]); from = from > 0 ? this.sents[i].lastIndexOf(' ', from) + 1 : 0;
    this._speak(i, from, g);
  }
  _speak(i, from, g) {
    if (g !== this.gen) return;
    if (i >= this.sents.length) { this.playing = false; this._t = this.dur; this.ev.ended(); return; }
    this.i = i; this.from = from; this.bchar = null; this.t0 = performance.now();
    const u = new SpeechSynthesisUtterance(this.sents[i].slice(from));
    u.rate = clamp(this.r, 0.5, 2); u.lang = 'en-US'; if (this.voice) u.voice = this.voice;
    u.onstart = () => { if (g === this.gen) this.t0 = performance.now(); };
    u.onboundary = e => { if (g === this.gen && e.name !== 'sentence') this.bchar = from + e.charIndex; };
    u.onend = () => { if (g !== this.gen) return; this._t = (this.offs[i] + this.sents[i].length + 1) * this.K; this._speak(i + 1, 0, g); };
    speechSynthesis.speak(u);
  }
  destroy() { this.gen++; this.playing = false; try { speechSynthesis.cancel(); } catch (e) {} }
}

/* =========================================================
   READER
   ========================================================= */
let R = null; // open book session
const sentAtChar = c => { const o = R.offs; let lo = 0, hi = o.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (o[m] <= c) lo = m; else hi = m - 1; } return lo; };
const chapOfSent = s => { const ch = R.text.chapters; let lo = 0, hi = ch.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ch[m].s0 <= s) lo = m; else hi = m - 1; } return lo; };
const sentTime = s => R.map.charToTime(R.offs[s]);

async function openBook(id) {
  const meta = id === DEMO_ID ? demoMeta : withPlace(await store.getBook(id));
  if (!meta) { toast('That book is no longer on this iPhone.'); return; }
  if (R) leaveReader();
  let text = null;
  if (meta.demo) text = meta.textData;
  else if (meta.hasText) text = await store.getBlob(id + '/text');
  R = { meta, text, mode: modeOf(meta), active: -1, word: -1, rendered: -1, detached: false, sleep: null, sleepLeft: 0, lastSave: 0, imgURLs: [], pausedAt: meta.pausedAt || null, readSent: (meta.pos && meta.pos.s) || 0 };
  if (text) { const offs = new Array(text.sents.length); let c = 0; text.sents.forEach((s, i) => { offs[i] = c; c += s.length + 1; }); R.offs = offs; }
  R.map = makeMapper(allAnchors(meta));
  if (meta.kind === 'immersive' && !meta.demo && text) {
    R.syncData = liveSyncData(id) || await loadSync(meta, text);
    R.map = makeMapper(mergedAnchors(meta, text, R.syncData));
  }
  const ev = { ended: () => { pausedNow(); updateUI(); toast('End of the book.'); }, change: () => { if (!R || !R.engine) return; if (!R.engine.playing) pausedNow(); nowPlaying(); updateUI(); }, beat: () => { if (document.hidden) beat(); } };
  if (meta.audio && meta.audio.tts) R.engine = new TTSEngine(text.sents, R.offs, ev);
  else if (meta.hasAudio) {
    const blob = await store.getBlob(id + '/audio');
    if (!blob) toast('The audiobook file is missing; showing text only.'); else R.engine = new AudioEngine(blob, ev, () => store.getBlob(id + '/audio'));
  }
  if (!R.engine && R.mode !== 'read') R.mode = 'read';
  if (R.engine) { R.engine.rate = S.speed; R.engine.seek((meta.pos && meta.pos.t) || 0); }
  meta.opened = Date.now();
  S.lastBook = meta.demo ? S.lastBook : id; saveSettings();
  show('reader');
  $('r-title').textContent = meta.title;
  setupMediaSession();
  renderMode(true);
  saveProgress(true);
  if (meta.kind === 'immersive' && !meta.demo) focusSync(id, curTime());
  updateSyncChip();
}
// new word timings arrived for the open book: rebuild the time↔text map
onSyncChange((id, st) => {
  if (R && R.meta.id === id && R.text) {
    R.syncData = liveSyncData(id) || R.syncData;
    if (st && st.updated) R.map = makeMapper(mergedAnchors(R.meta, R.text, R.syncData));
    if (!st) { R.syncData = null; R.map = makeMapper(allAnchors(R.meta)); }
    updateSyncChip(); if (openSheet.kind === 'audio') rerenderSheet();
  }
  if (screen === 'library') renderLibrary();
});
function syncText(st) {
  if (!st) return 'Waiting to start';
  if (st.state === 'done') return 'Every word is synced to the narration.';
  if (st.state === 'error') return st.text;
  if (st.state === 'model') return st.text || 'Preparing the speech model…';
  const pct = pctText(st.pct).slice(0, -1);
  if (st.hold) return 'Paused at ' + pct + '% — the app closed unexpectedly, so sync restarts in under a minute.';
  const eta = st.eta ? ' · about ' + fmtLong(st.eta) + ' left' : '';
  return (st.state === 'paused' ? 'Paused at ' : 'Syncing · ') + pct + '%' + (st.state === 'paused' ? ' — continues when the app is open' : eta);
}
function updateSyncChip() {
  const el = $('sync-chip'); if (!el) return;
  if (!R || R.meta.kind !== 'immersive' || R.meta.demo || R.mode === 'read') { el.hidden = true; return; }
  const st = syncStatus(R.meta.id);
  const done = !!(st && st.state === 'done'); const here = done || coveredAt(R.syncData, curTime());
  el.hidden = false;
  el.classList.toggle('warn', !here);
  const p = !here && !(st && st.state === 'error') ? partProgress(R.meta.id, curTime()) : null;
  el.classList.toggle('part', !!(p && p.frac != null));
  if (p && p.frac != null) el.style.setProperty('--p', Math.round(p.frac * 100) + '%');
  el.textContent = done ? 'Synced word by word'
    : here ? 'Synced here · whole book ' + pctText(st && st.pct)
    : st && st.state === 'error' ? 'Sync stopped — tap for details'
    : !p ? 'Not synced here yet — timing is estimated'
    : p.ready === false ? 'Starting the speech engine… timing is estimated for now'
    : p.frac != null ? 'Syncing this part · ' + Math.round(p.frac * 100) + '%'
    : p.queue === 0 ? 'Syncing this part next' + (p.eta ? ' · ready in about ' + fmtMin(p.eta) : '')
    : 'Syncing this part soon' + (p.eta ? ' · ready in about ' + fmtMin(p.eta) : '');
}
const fmtMin = s => s < 90 ? '1 min' : Math.round(s / 60) + ' min';
const pctText = f => { const v = (f || 0) * 100; return (v > 0 && v < 10 ? v.toFixed(1) : Math.round(v)) + '%'; };
onPartProgress(() => updateSyncChip());
function leaveReader() {
  if (!R) return;
  if (R.engine && R.engine.playing) R.engine.pause('left the book');
  saveProgress(true);
  if (R.engine) R.engine.destroy();
  R.imgURLs.forEach(u => URL.revokeObjectURL(u));
  if ('mediaSession' in navigator) { navigator.mediaSession.metadata = null; try { navigator.mediaSession.playbackState = 'none'; } catch (e) {} }
  R = null;
  refreshBooks().then(() => { if (screen === 'home') renderHome(); if (screen === 'library') renderLibrary(); });
}
function pausedNow() { if (R) { R.pausedAt = Date.now(); R.meta.pausedAt = R.pausedAt; saveProgress(true); } }

/* current position */
function curTime() { return R.engine ? R.engine.time : 0; }
function curSent() {
  if (!R.text) return -1;
  if (R.mode === 'read') return R.readSent != null ? R.readSent : (R.meta.pos && R.meta.pos.s) || 0;
  if (!R.engine) return (R.meta.pos && R.meta.pos.s) || 0;
  return sentAtChar(R.map.timeToChar(curTime()));
}

function saveProgress(force) {
  if (!R) return;
  const now = Date.now(); if (!force && now - R.lastSave < 4000) return; R.lastSave = now;
  const m = R.meta; const old = m.pos || { t: 0, s: 0 };
  const s = R.text ? Math.max(0, curSent()) : 0;
  m.pos = { t: R.engine ? curTime() : old.t || 0, s };
  m.mode = R.mode; m.posAt = now;
  const dur = (m.audio && m.audio.duration) || (R.engine && R.engine.dur) || 0;
  m.progress = R.text && (R.mode === 'read' || !R.engine) ? s / Math.max(1, R.text.sents.length - 1) : dur ? clamp(m.pos.t / dur, 0, 1) : 0;
  if (m.demo) { const { id, pos, mode, progress, bookmarks, highlights, pausedAt } = m; try { localStorage.setItem('ir-demo', JSON.stringify({ pos, mode, progress, bookmarks, highlights, pausedAt })); } catch (e) {} }
  else {
    try { localStorage.setItem(placeKey(m.id), JSON.stringify({ pos: m.pos, mode: m.mode, progress: m.progress, pausedAt: m.pausedAt || null, at: now })); } catch (e) {}
    const copy = { ...m }; store.putBook(copy).catch(() => {}); const b = books.find(x => x.id === m.id); if (b) Object.assign(b, copy); }
}

/* chapters on the playback timeline */
function playerChapters() {
  const m = R.meta, dur = (m.audio && (m.audio.duration || (R.engine && R.engine.dur))) || 1;
  if (m.audio && m.audio.chapters && m.audio.chapters.length) return m.audio.chapters.map((c, i, a) => ({ title: c.title, a: c.start, b: i + 1 < a.length ? a[i + 1].start : dur }));
  if (R.text) { const tc = R.text.chapters; const toc = tc.filter(c => c.toc); const list = toc.length ? toc : tc; return list.map((c, i) => ({ title: c.title, s0: c.s0, a: sentTime(c.s0), b: i + 1 < list.length ? sentTime(list[i + 1].s0) : dur })); }
  return [{ title: m.title, a: 0, b: dur }];
}
function chapterAtTime(t) { const L = playerChapters(); let i = 0; L.forEach((c, k) => { if (c.a <= t + 0.01) i = k; }); return { i, n: L.length, c: L[i], L }; }

/* ---------- mode / layout ---------- */
function renderMode(initial) {
  const modes = modesFor(R.meta);
  $('mode-wrap').hidden = modes.length < 2;
  $('mode-seg').innerHTML = modes.map(k => `<button class="${k === R.mode ? 'on' : ''}" data-act="mode" data-v="${k}">${MODES.find(m => m[0] === k)[1]}</button>`).join('');
  const showText = R.mode !== 'listen' && !!R.text;
  $('text-wrap').hidden = !showText;
  $('listen-view').hidden = showText;
  $('player').hidden = R.mode === 'read' || !R.engine;
  $('read-foot').hidden = R.mode !== 'read';
  $('listen-here').hidden = !R.engine;
  $('text').classList.toggle('imm', R.mode === 'immersive');
  if (!showText) {
    const lc = $('listen-cover'); lc.className = 'cover big ' + (!R.meta.demo && coverURL.has(R.meta.id) ? 'has-img' : ''); lc.setAttribute('style', coverStyle(R.meta));
    lc.innerHTML = `<div class="ct"><b>${esc(R.meta.title)}</b><i>${esc(R.meta.author || '')}</i></div>`;
    $('listen-by').textContent = [R.meta.author, R.meta.narrator].filter(Boolean).join(' · ');
  } else {
    const s = Math.max(0, curSent());
    renderChapter(chapOfSent(s), s);
  }
  $('back-val').textContent = S.skipBack; $('fwd-val').textContent = S.skipFwd;
  updateUI(true);
}
function setMode(m) {
  if (!R || m === R.mode) return;
  const prevRead = R.mode === 'read';
  if (prevRead) R.readSent = firstVisibleSent();
  if (m === 'read') { R.readSent = R.engine ? curSent() : R.readSent; if (R.engine && R.engine.playing) R.engine.pause('switched to Read'); }
  R.mode = m; R.detached = false; R.active = -1;
  renderMode();
  if (m === 'immersive') scrollToSent(curSent(), 0);
  saveProgress(true);
}

/* ---------- text rendering ---------- */
function renderChapter(ci, focusSent) {
  if (!R.text) return;
  const ch = R.text.chapters[ci]; if (!ch) return;
  R.rendered = ci; R.active = -1; R.word = -1;
  const sents = R.text.sents; const hl = new Set(R.meta.highlights || []);
  const parts = [];
  const first = ch.blocks[0];
  if (ch.label || !first || first.t !== 'h') {
    if (ch.label || ch.toc) parts.push(`<div class="ch-head">${ch.label ? `<div class="lbl">${esc(ch.label)}</div>` : ''}<div class="tt">${esc(ch.title)}</div></div>`);
    else parts.push('<div style="height:18px"></div>');
  }
  // title pages, dedications and the like: short sections with no body-length paragraph are centred
  let longest = 0, total = 0;
  for (const b of ch.blocks) if (b.t !== 'img') { let n = 0; for (let i = b.a; i < b.b; i++) n += sents[i].length; longest = Math.max(longest, n); total += n; }
  const front = !R.meta.demo && longest < 160 && total < 700;
  for (const b of ch.blocks) {
    if (b.t === 'img') { parts.push(`<figure><img data-k="${esc(b.k)}" alt="${esc(b.alt)}"></figure>`); continue; }
    const spans = []; for (let i = b.a; i < b.b; i++) spans.push(`<span class="s${hl.has(i) ? ' hl' : ''}" data-s="${i}">${esc(sents[i])}</span>`);
    parts.push(b.t === 'h' ? `<h2 class="bh">${spans.join(' ')}</h2>` : `<p${front ? ' class="ctr"' : ''}>${spans.join(' ')}</p>`);
  }
  const nav = [];
  if (ci > 0) nav.push(`<button data-act="chap" data-v="${ci - 1}">← Previous</button>`);
  if (ci < R.text.chapters.length - 1) nav.push(`<button data-act="chap" data-v="${ci + 1}">Next chapter →</button>`);
  parts.push(`<div class="ch-nav">${nav.join('')}</div><div class="end-space"></div>`);
  const el = $('text'); el.innerHTML = parts.join('');
  el.classList.toggle('imm', R.mode === 'immersive');
  // images
  el.querySelectorAll('img[data-k]').forEach(async img => {
    const blob = await store.getBlob(R.meta.id + '/img/' + img.dataset.k).catch(() => null);
    if (blob && R) { const u = URL.createObjectURL(blob); R.imgURLs.push(u); img.src = u; } else img.closest('figure').remove();
  });
  if (focusSent != null && focusSent >= ch.s0 && focusSent < ch.s1) scrollToSent(focusSent, 0);
  else el.scrollTop = 0;
}
function sentEl(s) { return $('text').querySelector('.s[data-s="' + s + '"]'); }
function scrollToSent(s, dur) {
  const el = $('text'); const node = sentEl(s); if (!node) return;
  const to = Math.max(0, el.scrollTop + node.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight * 0.28);
  cancelAnimationFrame(R.raf);
  if (!dur || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.scrollTop = to; return; }
  const from = el.scrollTop, t0 = performance.now();
  R.autoScrolling = true;
  const step = now => { const k = Math.min(1, (now - t0) / dur); const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; el.scrollTop = from + (to - from) * e; if (k < 1 && R) R.raf = requestAnimationFrame(step); else if (R) R.autoScrolling = false; };
  R.raf = requestAnimationFrame(step);
}
function firstVisibleSent() {
  const el = $('text'); const top = el.getBoundingClientRect().top + 8;
  const nodes = el.querySelectorAll('.s[data-s]');
  for (const n of nodes) if (n.getBoundingClientRect().bottom > top) return +n.dataset.s;
  return R.text ? R.text.chapters[R.rendered].s0 : 0;
}
function setActive(s, wordFrac) {
  if (s !== R.active) {
    const old = R.active >= 0 && sentEl(R.active);
    if (old) { old.classList.remove('on'); old.textContent = R.text.sents[R.active]; }
    R.active = s; R.word = -1;
    const n = s >= 0 && sentEl(s);
    if (n) {
      n.classList.add('on');
      if (S.wordHL) { const words = R.text.sents[s].split(' '); n.innerHTML = words.map(w => `<span class="w">${esc(w)}</span>`).join(' '); R.wordStarts = []; let acc = 0; for (const w of words) { R.wordStarts.push(acc); acc += w.length + 1; } }
    }
  }
  if (S.wordHL && s >= 0 && wordFrac != null) {
    const c = wordFrac * R.text.sents[s].length; let w = 0; (R.wordStarts || []).forEach((st, k) => { if (st <= c) w = k; });
    if (w !== R.word) { const n = sentEl(s); if (n) { const ws = n.querySelectorAll('.w'); if (ws[R.word]) ws[R.word].classList.remove('on'); if (ws[w]) ws[w].classList.add('on'); } R.word = w; }
  }
}

/* ---------- per-frame update ---------- */
function updateUI(full) {
  if (!R) return;
  const playing = !!(R.engine && R.engine.playing);
  const t = curTime();
  // immersive: highlight & follow
  if (R.text && R.mode === 'immersive' && R.engine) {
    const c = R.map.timeToChar(t); const s = sentAtChar(c);
    const ci = chapOfSent(s);
    const follow = !R.detached && S.follow && playing;
    if (ci !== R.rendered && (follow || R.force)) renderChapter(ci, s);
    const frac = clamp((c - R.offs[s]) / Math.max(1, R.text.sents[s].length), 0, 1);
    if (ci === R.rendered) {
      const changed = s !== R.active;
      setActive(s, frac);
      if (R.force || (changed && follow)) scrollToSent(s, R.force ? R.forceDur || 500 : 560);
    } else if (R.active >= 0) setActive(-1);
    R.force = false;
  } else if (R.active >= 0 && R.mode !== 'immersive') setActive(-1);
  $('return-btn').hidden = !(R.mode === 'immersive' && R.detached && R.engine);
  // player
  if (R.engine && R.mode !== 'read') {
    const { i, n, c } = chapterAtTime(t);
    const span = Math.max(0.001, c.b - c.a), f = clamp((t - c.a) / span, 0, 1);
    const fill = R.seekPreview != null ? R.seekPreview : f;
    $('p-ch').textContent = c.title;
    $('p-left').textContent = '−' + fmt((c.b - t) / S.speed);
    $('p-el').textContent = fmt(t - c.a);
    const dur = (R.meta.audio && R.meta.audio.duration) || R.engine.dur || 1;
    const bookLeft = (dur - t) / S.speed;
    $('p-info').textContent = Math.round(t / dur * 100) + '% · ' + (bookLeft < 60 ? 'under 1 min' : fmtLong(bookLeft)) + ' left in book';
    $('seek-fill').style.width = (fill * 100).toFixed(2) + '%'; $('seek-knob').style.left = (fill * 100).toFixed(2) + '%';
    $('seek').setAttribute('aria-valuenow', Math.round(f * 100));
    const pb = $('play-btn'); const want = playing ? 'pause' : 'play';
    if (pb.dataset.state !== want) { pb.dataset.state = want; pb.innerHTML = ICON[want]; pb.setAttribute('aria-label', playing ? 'Pause' : 'Play'); }
    $('speed-btn').textContent = (Math.round(S.speed * 100) / 100) + '×';
    $('sleep-lbl').textContent = R.sleep === 'eoc' ? 'End ch.' : R.sleep ? fmt(R.sleepLeft) : '';
    $('sleep-btn').classList.toggle('on', !!R.sleep);
    if (R.mode === 'listen') {
      $('listen-ch').textContent = c.title;
      $('listen-line').textContent = R.text ? R.text.sents[sentAtChar(R.map.timeToChar(t))] : '';
    }
  }
  if (R.mode === 'read' && R.text) {
    const s = R.readSent != null ? R.readSent : 0; const ch = R.text.chapters[R.rendered] || R.text.chapters[0];
    const f = clamp((s - ch.s0) / Math.max(1, ch.s1 - ch.s0), 0, 1);
    $('rf-lbl').textContent = ch.title + ' · ' + Math.round(f * 100) + '% through chapter';
    $('rf-bar').style.width = (f * 100) + '%';
  }
  // bookmark icon
  const cs = curSent(); const bm = (R.meta.bookmarks || []).some(b => R.text ? b.s === cs : Math.abs(b.t - t) < 5);
  $('bm-icon').setAttribute('fill', bm ? 'currentColor' : 'none');
  if (R.sheet === 'audio' && full !== 'nosheet') { const st = $('sleep-status'); if (st) st.textContent = sleepStatus(); }
}
let lastTick = performance.now(), lastChip = 0;
// Runs every frame on screen, and from the audio itself while the phone is locked (frames stop then).
function beat() {
  const now = performance.now(); const dt = Math.min(5, (now - lastTick) / 1000); lastTick = now;
  if (R && R.engine && R.engine.playing) {
    if (typeof R.sleep === 'number') { R.sleepLeft -= dt; if (R.sleepLeft <= 0) { R.sleep = null; R.engine.pause('sleep timer'); toast('Sleep timer ended.'); } }
    if (R.sleep === 'eoc') { const { c } = chapterAtTime(curTime()); if (R.eocEnd == null) R.eocEnd = c.b; if (curTime() >= R.eocEnd - 0.15) { R.sleep = null; R.eocEnd = null; R.engine.pause('end of chapter timer'); toast('Paused at the end of the chapter.'); } }
    if (!document.hidden) updateUI('nosheet');
    saveProgress(false);
    updatePositionState();
  }
  if (R && now - lastChip > 1000) { lastChip = now; if (R.engine && !R.meta.demo) setPlayhead(R.meta.id, curTime()); updateSyncChip(); }
}
function tick() { if (!document.hidden) beat(); requestAnimationFrame(tick); }

/* ---------- transport ---------- */
function rewindAmount(ms) {
  if (S.rewind === 'off' || !ms) return 0;
  if (S.rewind !== 'smart') return +S.rewind;
  const s = ms / 1000;
  return s < 3 ? 0 : s < 60 ? 2 : s < 3600 ? 3 : s < 86400 ? 10 : 20;
}
function play() {
  if (!R || !R.engine) return;
  if (R.mode === 'read') { setMode(R.text && R.meta.kind === 'immersive' ? 'immersive' : 'listen'); }
  const back = R.pausedAt ? rewindAmount(Date.now() - R.pausedAt) : 0;
  if (back) { R.engine.seek(Math.max(0, curTime() - back)); flashFx('↺ ' + back + 's'); }
  R.pausedAt = null; R.meta.pausedAt = null; R.detached = false; R.force = true; R.forceDur = 500;
  R.engine.play();
  updateUI();
}
function togglePlay() { if (!R || !R.engine) return; if (R.engine.playing) R.engine.pause('pause button in the app'); else play(); }
function seekTo(t, dur) {
  if (!R.engine) return;
  const total = (R.meta.audio && R.meta.audio.duration) || R.engine.dur || 0;
  R.engine.seek(clamp(t, 0, Math.max(0, total - 0.1)));
  R.pausedAt = null; R.meta.pausedAt = null; R.detached = false; R.force = true; R.forceDur = dur || 600; R.eocEnd = null;
  updateUI(); saveProgress(true);
}
function skip(dir) {
  if (!R || !R.engine) return;
  const amt = dir < 0 ? S.skipBack : S.skipFwd;
  seekTo(curTime() + dir * amt, 900);
  flashFx((dir < 0 ? '−' : '+') + amt + 's');
}
function flashFx(label) {
  if (!R || R.mode === 'listen' || !R.text) { toast(label); return; }
  const fx = $('skip-fx'); fx.textContent = label; fx.hidden = false;
  $('text').classList.add('blur'); clearTimeout(flashFx.t);
  flashFx.t = setTimeout(() => { fx.hidden = true; $('text').classList.remove('blur'); }, 900);
}

/* ---------- media session (lock screen / headphones) ---------- */
const artFor = new Map(); // book id → small JPEG data URL; the system can't always read a page's blob: links
async function makeArt(id) {
  if (artFor.has(id) || !coverURL.has(id)) return;
  try {
    const img = new Image(); img.src = coverURL.get(id); await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d');
    const k = Math.min(512 / img.naturalWidth, 512 / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
    x.fillStyle = '#1c1b18'; x.fillRect(0, 0, 512, 512); x.drawImage(img, (512 - w) / 2, (512 - h) / 2, w, h);
    artFor.set(id, c.toDataURL('image/jpeg', 0.85));
  } catch (e) {}
}
// Title, author and cover for the lock screen and CarPlay. Sent again every time playback starts or
// stops: iOS drops details that were set before the audio was actually playing.
function nowPlaying() {
  if (!('mediaSession' in navigator) || !R || !(R.engine instanceof AudioEngine)) return;
  const ms = navigator.mediaSession, m = R.meta, art = artFor.get(m.id);
  try { ms.metadata = new MediaMetadata({ title: m.title, artist: [m.author, m.narrator].filter(Boolean).join(' · '), album: m.title, artwork: [art ? { src: art, sizes: '512x512', type: 'image/jpeg' } : { src: new URL('icons/icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' }] }); } catch (e) {}
  try { ms.playbackState = R.engine.playing ? 'playing' : 'paused'; } catch (e) {}
  lastPos = 0; updatePositionState();
}
function setupMediaSession() {
  if (!('mediaSession' in navigator) || !R || !(R.engine instanceof AudioEngine)) return;
  const ms = navigator.mediaSession;
  nowPlaying(); makeArt(R.meta.id).then(nowPlaying);
  const h = (a, f) => { try { ms.setActionHandler(a, f); } catch (e) {} };
  h('play', () => play()); h('pause', () => { alog('pause pressed on the lock screen, car or headphones'); if (R) R.engine.pause('lock screen, car or headphones pause'); });
  h('play', () => { alog('play pressed on the lock screen, car or headphones'); play(); });
  h('seekbackward', () => skip(-1)); h('seekforward', () => skip(1));
  h('seekto', d => d && d.seekTime != null && seekTo(d.seekTime));
  h('previoustrack', () => { const { i, L, c } = chapterAtTime(curTime()); seekTo(curTime() - c.a > 3 || i === 0 ? c.a : L[i - 1].a); });
  h('nexttrack', () => { const { i, L } = chapterAtTime(curTime()); if (L[i + 1]) seekTo(L[i + 1].a); });
}
let lastPos = 0;
function updatePositionState() {
  if (!('mediaSession' in navigator) || !R || !(R.engine instanceof AudioEngine)) return;
  const now = Date.now(); if (now - lastPos < 2000) return; lastPos = now;
  const d = R.engine.a.duration; if (!isFinite(d) || !d) return;
  try { navigator.mediaSession.setPositionState({ duration: d, playbackRate: S.speed, position: clamp(R.engine.time, 0, d) }); } catch (e) {}
}

/* =========================================================
   SHEETS
   ========================================================= */
function openSheet(kind, opt = {}) {
  if (R) R.sheet = kind;
  $('sheet').classList.toggle('ui', !!opt.ui || screen !== 'reader');
  $('sheet-title').textContent = opt.title || '';
  $('sheet-body').innerHTML = opt.html || '';
  $('sheet-wrap').classList.add('open'); $('sheet-wrap').setAttribute('aria-hidden', 'false');
  openSheet.kind = kind;
}
function closeSheet() { $('sheet-wrap').classList.remove('open'); $('sheet-wrap').setAttribute('aria-hidden', 'true'); if (R) R.sheet = null; openSheet.kind = null; }
function rerenderSheet() {
  const k = openSheet.kind; if (!k || !R) return;
  const body = $('sheet-body'); const st = body.scrollTop;
  if (k === 'display') sheetDisplay(); else if (k === 'audio') sheetAudio(); else if (k === 'contents') sheetContents();
  $('sheet-body').scrollTop = st;
}
const chipset = (vals, cur, act, lab = v => v) => `<div class="chipset">${vals.map(v => `<button class="${String(cur) === String(Array.isArray(v) ? v[0] : v) ? 'on' : ''}" data-act="${act}" data-v="${Array.isArray(v) ? v[0] : v}">${esc(Array.isArray(v) ? v[1] : lab(v))}</button>`).join('')}</div>`;
const toggle = (act, label, sub, on) => `<button class="tog ${on ? 'on' : ''}" data-act="${act}" role="switch" aria-checked="${on}"><div class="tx"><div class="t">${esc(label)}</div><div class="s">${esc(sub)}</div></div><div class="tr"></div></button>`;
const miniSeg = (opts, cur, act) => `<div class="mini-seg">${opts.map(([k, l]) => `<button class="${cur === k ? 'on' : ''}" data-act="${act}" data-v="${k}">${l}</button>`).join('')}</div>`;

function sheetDisplay() {
  openSheet('display', { title: 'Display', html: `
    <div class="lbl-sm">Text size <span>or pinch the page</span></div>
    <div class="size-row"><button class="sq-btn" data-act="size" data-v="-1" aria-label="Smaller text">A</button><input type="range" min="${SIZE_MIN}" max="${SIZE_MAX}" step="1" value="${S.size}" data-input="size" aria-label="Text size"><button class="sq-btn" style="font-size:22px" data-act="size" data-v="1" aria-label="Larger text">A</button><span class="num" style="width:26px;text-align:right;font:600 13px var(--sans)">${S.size}</span></div>
    <div class="lbl-sm">Font</div>
    <div class="font-grid">${FONTS.map(f => `<button class="${S.font === f.k ? 'on' : ''}" data-act="font" data-v="${f.k}"><b style="font-family:${f.fam}">Aa</b><span>${f.name}</span></button>`).join('')}</div>
    <div class="lbl-sm">Background</div>
    <div class="theme-row">${Object.keys(THEMES).map(k => `<button class="${S.theme === k ? 'on' : ''}" data-act="theme" data-v="${k}" aria-label="${THEMES[k].name}"><span class="sw" style="background:${THEMES[k].bg};color:${THEMES[k].ink}">Aa</span><span>${THEMES[k].name}</span></button>`).join('')}</div>
    <div class="two" style="margin-top:22px">
      <div><div class="lbl-sm" style="margin:0 0 10px">Line spacing</div>${miniSeg([['compact', 'Tight'], ['normal', 'Normal'], ['airy', 'Airy']], S.lineK, 'line')}</div>
      <div><div class="lbl-sm" style="margin:0 0 10px">Margins</div>${miniSeg([['narrow', 'S'], ['normal', 'M'], ['wide', 'L']], S.marginK, 'margin')}</div>
    </div>
    <div class="lbl-sm">Brightness</div>
    <input type="range" min="35" max="100" step="1" value="${S.bright}" data-input="bright" aria-label="Brightness">
    <div style="margin-top:14px">
      ${toggle('t-justify', 'Justify text', 'Align text to both margins', S.justify)}
      ${R && R.meta.kind === 'immersive' ? toggle('t-word', 'Word-by-word highlight', 'Track the spoken word inside the highlighted line', S.wordHL) : ''}
    </div>` });
}
function sleepStatus() { if (!R || !R.sleep) return 'Off'; return R.sleep === 'eoc' ? 'Stops at end of chapter' : 'Stops in ' + fmt(R.sleepLeft); }
function sheetAudio() {
  const sp = Math.round(S.speed * 100) / 100;
  const syncable = R && R.meta.kind === 'immersive' && !R.meta.demo;
  openSheet('audio', { title: 'Playback', html: `
    <div class="speed-big"><button data-act="speed-step" data-v="-0.05" aria-label="Slower">−</button><div class="v num">${sp}×<small>Playback speed</small></div><button data-act="speed-step" data-v="0.05" aria-label="Faster">+</button></div>
    ${chipset(SPEEDS, sp, 'speed', v => v + '×')}
    <div class="lbl-sm">Sleep timer <span id="sleep-status">${sleepStatus()}</span></div>
    ${chipset([['off', 'Off'], [5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '60 min'], ['eoc', 'End of chapter']], R && R.sleep ? (R.sleep === 'eoc' ? 'eoc' : R.sleepSet) : 'off', 'sleep')}
    <div class="lbl-sm">Rewind when you press play</div>
    ${chipset(REWINDS, S.rewind, 'rewind')}
    <div class="explain">After a pause, playback starts a little earlier so you catch the thread again. <b>Smart</b> scales with the pause: 2s after a short break, 3s after a minute, 10s after an hour, 20s after a day.</div>
    <div class="lbl-sm">Skip back</div>
    ${chipset(SKIPS, S.skipBack, 'skipback', v => v + 's')}
    <div class="lbl-sm">Skip forward</div>
    ${chipset(SKIPS, S.skipFwd, 'skipfwd', v => v + 's')}
    <div style="margin-top:18px">
      ${R && R.text ? toggle('t-follow', 'Follow narration', 'Keep the spoken line in view while playing', S.follow) : ''}
    </div>
    ${syncable ? (() => { const st = syncStatus(R.meta.id); const pct = st && st.state === 'done' ? 100 : Math.round(((st && st.pct) || 0) * 100); return `<div class="lbl-sm">Word-by-word sync <span class="num">${pct}%</span></div>
      <div class="sync-bar"><div style="width:${pct}%"></div></div>
      <div class="explain" style="margin-top:8px">${esc(syncText(st))}</div>
      <div class="explain">The app listens to the audiobook on this iPhone and finds the moment each word is spoken, so long pauses and changes of pace stay in step. It does the part you're listening to first, all on this iPhone. Keep the app open to finish sooner.</div>
      ${(() => { const c = crashLog(); if (!c.length) return ''; const fmt = x => new Date(x.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); return `<div class="explain" style="margin-top:8px"><b>Crash report</b> (send a screenshot of this): ${c.map(x => esc(fmt(x) + ' · mode ' + x.mode + ' · ' + (x.stage || 'unknown step'))).join('<br>')}<br>${esc(c[c.length - 1].ua || '')} · build ${BUILD}</div>`; })()}
      ${st && st.state === 'error' ? `<button class="chip-btn" style="margin-top:10px;margin-right:8px" data-act="sync-retry" data-id="${R.meta.id}">Try again</button>` : ''}<button class="chip-btn" style="margin-top:10px" data-act="resync" data-id="${R.meta.id}">Redo sync from scratch</button>`; })() : ''}
    ${(() => { const l = audioLog(); if (!l.length) return ''; const tm = x => new Date(x).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }); return `<details class="explain" style="margin-top:16px"><summary><b>Audio log</b> — if the audio stops, open this and send a screenshot</summary><div style="margin-top:6px">${l.slice(-15).reverse().map(([t, w]) => esc(tm(t) + ' · ' + w)).join('<br>')}<br>build ${BUILD}</div></details>`; })()}
  ` });
}
function sheetContents(tab) {
  if (tab) R.cTab = tab; tab = R.cTab || 'contents';
  const tabs = [['contents', 'Contents'], ['bookmarks', 'Bookmarks' + ((R.meta.bookmarks || []).length ? ' (' + R.meta.bookmarks.length + ')' : '')]];
  if (R.text) { tabs.push(['highlights', 'Highlights']); tabs.push(['search', 'Search']); }
  let body = '';
  if (tab === 'contents') {
    if (R.text && R.mode !== 'listen') {
      const tc = R.text.chapters; const toc = tc.map((c, i) => ({ c, i })).filter(x => x.c.toc); const list = toc.length ? toc : tc.map((c, i) => ({ c, i }));
      const cur = R.mode === 'read' ? R.rendered : chapOfSent(Math.max(0, curSent()));
      body = list.map(({ c, i }, k) => `<button class="row-btn" data-act="goto-chap" data-v="${i}"><span class="n">${k + 1}</span><span class="ti ${i === cur || (i <= cur && (list[k + 1] ? list[k + 1].i > cur : true)) ? 'cur' : ''}">${esc(c.title)}</span><span class="d num">${R.engine && R.meta.kind === 'immersive' ? fmt(sentTime(c.s0)) : ''}</span></button>`).join('');
    } else {
      const { i: ci, L } = chapterAtTime(curTime());
      body = L.map((c, k) => `<button class="row-btn" data-act="goto-time" data-v="${c.a}"><span class="n">${k + 1}</span><span class="ti ${k === ci ? 'cur' : ''}">${esc(c.title)}</span><span class="d num">${fmt((c.b - c.a) / S.speed)}</span></button>`).join('');
    }
  } else if (tab === 'bookmarks') {
    const bms = R.meta.bookmarks || [];
    body = bms.length ? bms.map((b, k) => `<div class="bm-row"><button class="row-btn" data-act="goto-bm" data-v="${k}"><div class="sub">${esc(b.ch || '')}${b.t != null && R.engine ? ' · ' + fmt(b.t) : ''}</div><div class="q">${esc(b.text || '')}</div></button><button class="x" data-act="del-bm" data-v="${k}" aria-label="Remove bookmark">×</button></div>`).join('')
      : `<div class="empty" style="color:var(--sub)">No bookmarks yet. Tap the bookmark icon to save the line you're on.</div>`;
  } else if (tab === 'highlights') {
    const hs = (R.meta.highlights || []).slice().sort((a, b) => a - b);
    body = hs.length ? hs.map(s => `<div class="bm-row"><button class="row-btn" data-act="goto-sent" data-v="${s}"><div class="sub">${esc(R.text.chapters[chapOfSent(s)].title)}</div><div class="q">${esc(R.text.sents[s])}</div></button><button class="x" data-act="del-hl" data-v="${s}" aria-label="Remove highlight">×</button></div>`).join('')
      : `<div class="empty" style="color:var(--sub)">No highlights yet. Press and hold any line to highlight it.</div>`;
  } else if (tab === 'search') {
    body = `<input class="search" type="search" placeholder="Search this book" data-input="search" value="${esc(R.q || '')}" autocomplete="off"><div id="search-res">${searchResults(R.q)}</div>`;
  }
  openSheet('contents', { title: R.meta.title, html: `<div class="mini-seg" style="margin-bottom:8px">${tabs.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-act="ctab" data-v="${k}">${esc(l)}</button>`).join('')}</div>${body}` });
  if (tab === 'contents') requestAnimationFrame(() => { const c = $('sheet-body').querySelector('.ti.cur'); if (c) c.closest('.row-btn').scrollIntoView({ block: 'center' }); });
}
function searchResults(q) {
  q = (q || '').trim(); if (q.length < 2 || !R.text) return '';
  const ql = q.toLowerCase(); const out = []; const S_ = R.text.sents;
  for (let i = 0; i < S_.length && out.length < 80; i++) {
    const k = S_[i].toLowerCase().indexOf(ql); if (k < 0) continue;
    const st = Math.max(0, k - 50), snip = (st ? '…' : '') + S_[i].slice(st, k + q.length + 70);
    const j = snip.toLowerCase().indexOf(ql);
    out.push(`<button class="row-btn" data-act="goto-sent" data-v="${i}" style="display:block"><div class="sub">${esc(R.text.chapters[chapOfSent(i)].title)}</div><div class="q">${esc(snip.slice(0, j))}<mark>${esc(snip.slice(j, j + q.length))}</mark>${esc(snip.slice(j + q.length))}</div></button>`);
  }
  return out.length ? out.join('') + (out.length >= 80 ? '<div class="explain">Showing the first 80 matches.</div>' : '') : `<div class="empty" style="color:var(--sub)">No matches.</div>`;
}
function sentenceMenu(s) {
  R.menuSent = s;
  const hl = (R.meta.highlights || []).includes(s);
  const live = R.meta.kind === 'immersive' && R.engine;
  const acts = [];
  if (live) acts.push(['sent-play', 'Play from here']);
  acts.push(['sent-hl', hl ? 'Remove highlight' : 'Highlight']);
  acts.push(['sent-bm', 'Bookmark this line']);
  acts.push(['sent-copy', 'Copy']);
  openSheet('menu', { title: 'Line', html: `<div class="quote">${esc(R.text.sents[s])}</div><div class="action-list">${acts.map(a => `<button class="row-btn" data-act="${a[0]}">${esc(a[1])}</button>`).join('')}</div>` });
}

/* ---------- jumping around ---------- */
function goSentence(s) {
  closeSheet();
  if (R.mode === 'immersive' && R.engine) { seekTo(sentTime(s) + 0.01, 500); return; }
  if (R.mode === 'listen' && R.engine) { seekTo(sentTime(s) + 0.01); return; }
  renderChapter(chapOfSent(s), s); R.readSent = s; updateUI(); saveProgress(true);
}
function addBookmark(s) {
  const m = R.meta; m.bookmarks = m.bookmarks || [];
  const t = R.engine ? (R.text && s >= 0 ? sentTime(s) : curTime()) : null;
  const ch = R.text && s >= 0 ? R.text.chapters[chapOfSent(s)].title : chapterAtTime(curTime()).c.title;
  const ex = m.bookmarks.findIndex(b => R.text ? b.s === s : Math.abs(b.t - t) < 5);
  if (ex >= 0) { m.bookmarks.splice(ex, 1); toast('Bookmark removed'); }
  else { m.bookmarks.push({ s: R.text ? s : null, t, ch, text: R.text ? R.text.sents[s] : fmt(t) + ' into ' + ch, at: Date.now() }); m.bookmarks.sort((a, b) => (a.s ?? a.t) - (b.s ?? b.t)); toast('Bookmarked'); }
  updateUI(); saveProgress(true);
}

/* =========================================================
   EVENTS
   ========================================================= */
let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.toggle('in-reader', screen === 'reader'); t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2400); }
window.addEventListener('error', e => { console.error(e.error || e.message); });
window.addEventListener('unhandledrejection', e => { console.error(e.reason); toast((e.reason && e.reason.message) || 'Something went wrong.'); });

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (suppressClick) { suppressClick = false; return; }
  const a = el.dataset.act, v = el.dataset.v, id = el.dataset.id;
  switch (a) {
    case 'noop': break;
    case 'go-home': case 'home': show('home'); break;
    case 'go-library': resetCreateIfDone(); show('library'); break;
    case 'go-create': if (C.phase !== 'work') resetCreate(); show('create'); break;
    case 'create-back': resetCreate(); show(C.target ? 'library' : 'home'); break;
    case 'continue': { const b = currentMeta(); await openBook(b.id); if (R && R.engine && R.mode !== 'read') play(); break; }
    case 'home-mode': { const b = currentMeta(); b.mode = v; if (b.demo) { try { const d = JSON.parse(localStorage.getItem('ir-demo') || '{}'); d.mode = v; localStorage.setItem('ir-demo', JSON.stringify(d)); } catch (x) {} } else await store.putBook(b); renderHome(); break; }
    case 'open': closeSheet(); await openBook(id); break;
    case 'lib-filter': S.libFilter = v; saveSettings(); renderLibrary(); break;
    case 'book-menu': bookMenu(id); break;
    case 'pair': closeSheet(); resetCreate(); C.target = id; show('create'); break;
    case 'resync': openSheet('menu', { ui: screen !== 'reader', title: 'Redo sync?', html: `<div class="explain" style="margin:0 0 10px">The app will listen to the whole audiobook again and re-time every word. This can take a while for a long book.</div><div class="action-list"><button class="row-btn danger" data-act="resync-go" data-id="${id}">Redo sync</button><button class="row-btn" data-act="close-sheet">Cancel</button></div>` }); break;
    case 'sync-retry': { retrySync(id); if (R && R.meta.id === id) focusSync(id, curTime()); rerenderSheet(); toast('Trying sync again'); break; }
    case 'resync-go': { closeSheet(); await resetSync(id); if (R && R.meta.id === id) focusSync(id, curTime()); toast('Sync restarted'); break; }
    case 'delete-ask': { const b = books.find(x => x.id === id); openSheet('menu', { ui: true, title: 'Remove book?', html: `<div class="explain" style="margin:0 0 10px">“${esc(b.title)}”, its audio, bookmarks and highlights will be deleted from this iPhone. Your original files aren't touched.</div><div class="action-list"><button class="row-btn danger" data-act="delete" data-id="${id}">Remove from this iPhone</button><button class="row-btn" data-act="close-sheet">Cancel</button></div>` }); break; }
    case 'delete': closeSheet(); await store.delBook(id); localStorage.removeItem(placeKey(id)); await store.delBlobsWithPrefix(id + '/'); if (coverURL.has(id)) { URL.revokeObjectURL(coverURL.get(id)); coverURL.delete(id); } await refreshBooks(); renderLibrary(); toast('Book removed'); break;
    case 'pick-eb': $('file-ebook').click(); break;
    case 'pick-au': $('file-audio').click(); break;
    case 'start-import': runImport(); break;
    case 'retry-import': C.phase = 'pick'; C.err = null; renderCreate(); break;
    case 'open-new': { const nid = C.newId; resetCreate(); await openBook(nid); break; }
    case 'close-sheet': closeSheet(); break;
    // reader
    case 'mode': setMode(v); break;
    case 'play': togglePlay(); break;
    case 'back': skip(-1); break;
    case 'fwd': skip(1); break;
    case 'return': R.detached = false; R.force = true; R.forceDur = 700; if (chapOfSent(curSent()) !== R.rendered) renderChapter(chapOfSent(curSent()), curSent()); updateUI(); break;
    case 'chap': { const ci = +v; if (R.mode === 'immersive' && R.engine && !R.detached && R.engine.playing) { seekTo(sentTime(R.text.chapters[ci].s0)); } else { renderChapter(ci); if (R.mode === 'immersive') R.detached = true; if (R.mode === 'read') { R.readSent = R.text.chapters[ci].s0; saveProgress(true); } updateUI(); } break; }
    case 'listen-here': { const s = firstVisibleSent(); R.mode = R.meta.kind === 'immersive' ? 'immersive' : 'listen'; renderMode(); seekTo(sentTime(s) + 0.01, 400); R.pausedAt = null; play(); break; }
    case 'bookmark': if (R) addBookmark(R.mode === 'read' ? firstVisibleSent() : curSent()); break;
    case 'sheet-display': sheetDisplay(); break;
    case 'sheet-audio': sheetAudio(); break;
    case 'sheet-contents': sheetContents(); break;
    case 'ctab': sheetContents(v); break;
    case 'sync-info': sheetAudio(); requestAnimationFrame(() => { const b = $('sheet-body'); b.scrollTop = b.scrollHeight; }); break;
    case 'goto-chap': { const ch = R.text.chapters[+v]; closeSheet(); if (R.engine && R.mode !== 'read') seekTo(sentTime(ch.s0) + 0.05, 900); else { renderChapter(+v); R.readSent = ch.s0; updateUI(); saveProgress(true); } break; }
    case 'goto-time': closeSheet(); seekTo(+v); break;
    case 'goto-sent': goSentence(+v); break;
    case 'goto-bm': { const b = R.meta.bookmarks[+v]; if (!b) break; if (b.s != null && R.text) goSentence(b.s); else { closeSheet(); seekTo(b.t); } break; }
    case 'del-bm': R.meta.bookmarks.splice(+v, 1); saveProgress(true); sheetContents(); updateUI(); break;
    case 'del-hl': { R.meta.highlights = (R.meta.highlights || []).filter(x => x !== +v); const n = sentEl(+v); if (n) n.classList.remove('hl'); saveProgress(true); sheetContents(); break; }
    // display
    case 'size': setSize(S.size + +v); rerenderSheet(); break;
    case 'font': keepPlace(() => { S.font = v; }); rerenderSheet(); break;
    case 'theme': S.theme = v; saveSettings(); applyTheme(); rerenderSheet(); break;
    case 'line': keepPlace(() => { S.lineK = v; }); rerenderSheet(); break;
    case 'margin': keepPlace(() => { S.marginK = v; }); rerenderSheet(); break;
    case 't-justify': S.justify = !S.justify; saveSettings(); applyTheme(); rerenderSheet(); break;
    case 't-word': S.wordHL = !S.wordHL; saveSettings(); if (R && R.active >= 0) { const s = R.active; setActive(-1); setActive(s, 0); } rerenderSheet(); break;
    case 't-follow': S.follow = !S.follow; saveSettings(); rerenderSheet(); break;
    // playback
    case 'speed': S.speed = +v; saveSettings(); if (R && R.engine) R.engine.rate = S.speed; rerenderSheet(); updateUI(); break;
    case 'speed-step': S.speed = clamp(Math.round((S.speed + +v) * 100) / 100, 0.5, 3.5); saveSettings(); if (R && R.engine) R.engine.rate = S.speed; rerenderSheet(); updateUI(); break;
    case 'sleep': if (!R) break; R.eocEnd = null; if (v === 'off') { R.sleep = null; } else if (v === 'eoc') { R.sleep = 'eoc'; } else { R.sleep = +v; R.sleepSet = +v; R.sleepLeft = +v * 60; } rerenderSheet(); updateUI(); break;
    case 'rewind': S.rewind = v === 'off' || v === 'smart' ? v : +v; saveSettings(); rerenderSheet(); break;
    case 'skipback': S.skipBack = +v; saveSettings(); $('back-val').textContent = S.skipBack; rerenderSheet(); break;
    case 'skipfwd': S.skipFwd = +v; saveSettings(); $('fwd-val').textContent = S.skipFwd; rerenderSheet(); break;
    // sentence menu
    case 'sent-play': { const s = R.menuSent; closeSheet(); if (R.mode !== 'immersive') { R.mode = 'immersive'; renderMode(); } seekTo(sentTime(s) + 0.01, 500); if (!R.engine.playing) { R.pausedAt = null; play(); } break; }
    case 'sent-hl': { const s = R.menuSent; const h = new Set(R.meta.highlights || []); if (h.has(s)) h.delete(s); else h.add(s); R.meta.highlights = [...h]; const n = sentEl(s); if (n) n.classList.toggle('hl', h.has(s)); closeSheet(); saveProgress(true); toast(h.has(s) ? 'Highlighted' : 'Highlight removed'); break; }
    case 'sent-bm': closeSheet(); addBookmark(R.menuSent); break;
    case 'sent-copy': { const txt = R.text.sents[R.menuSent]; closeSheet(); try { await navigator.clipboard.writeText(txt); toast('Copied'); } catch (x) { toast('Couldn’t copy on this device.'); } break; }
  }
});
function resetCreateIfDone() { if (C.phase === 'done' || C.phase === 'error') resetCreate(); }

document.addEventListener('input', e => {
  const k = e.target.dataset.input; if (!k) return;
  if (k === 'size') { setSize(+e.target.value); const sp = e.target.nextElementSibling.nextElementSibling; if (sp) sp.textContent = S.size; }
  if (k === 'bright') { S.bright = +e.target.value; saveSettings(); applyTheme(); }
  if (k === 'search') { R.q = e.target.value; $('search-res').innerHTML = searchResults(R.q); }
});

/* iOS greys out .m4b under an audio "accept" filter, so both pickers accept any file
   and we route each file to the ebook or audiobook slot by what it actually is. */
async function kindOf(f, fallback) {
  if (/\.epub$/i.test(f.name) || f.type === 'application/epub+zip') return 'eb';
  if (/\.(m4b|m4a|mp4|mp3|aac)$/i.test(f.name) || /^(audio|video)\//.test(f.type)) return 'au';
  try { const b = new Uint8Array(await f.slice(0, 12).arrayBuffer()); if (b[0] === 0x50 && b[1] === 0x4b) return 'eb'; if (String.fromCharCode(b[4], b[5], b[6], b[7]) === 'ftyp' || (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'au'; } catch (e) {}
  return fallback;
}
async function onPicked(e, fallback) {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  for (const f of files) C[await kindOf(f, fallback)] = f;
  C.err = null; renderCreate();
}
$('file-ebook').addEventListener('change', e => onPicked(e, 'eb'));
$('file-audio').addEventListener('change', e => onPicked(e, 'au'));

/* ---------- text size, keeping your place ---------- */
function keepPlace(fn) {
  const anchor = R && R.text && !$('text-wrap').hidden ? (R.mode === 'immersive' && !R.detached && R.active >= 0 ? R.active : firstVisibleSent()) : null;
  const n = anchor != null && sentEl(anchor); const el = $('text');
  const before = n ? n.getBoundingClientRect().top : 0;
  fn(); saveSettings(); applyTheme();
  if (n) el.scrollTop += n.getBoundingClientRect().top - before;
}
function setSize(v) { v = clamp(Math.round(v), SIZE_MIN, SIZE_MAX); if (v === S.size) return; keepPlace(() => { S.size = v; }); }

/* ---------- reader gestures: tap, long-press, user scroll, pinch ---------- */
let suppressClick = false, pressT = null, pressSent = null, pressX = 0, pressY = 0;
const textEl = $('text');
textEl.addEventListener('touchstart', e => {
  if (e.touches.length > 1) { clearTimeout(pressT); return; }
  R && (R.userTouch = true);
  const sp = e.target.closest('.s'); if (!sp) return;
  pressX = e.touches[0].clientX; pressY = e.touches[0].clientY;
  clearTimeout(pressT);
  pressT = setTimeout(() => { pressSent = +sp.dataset.s; sp.classList.add('press'); suppressClick = true; if (navigator.vibrate) navigator.vibrate(8); sentenceMenu(pressSent); setTimeout(() => sp.classList.remove('press'), 300); }, 480);
}, { passive: true });
textEl.addEventListener('touchmove', e => {
  if (Math.abs(e.touches[0].clientX - pressX) > 8 || Math.abs(e.touches[0].clientY - pressY) > 8) clearTimeout(pressT);
  if (R && R.mode === 'immersive' && R.engine && !R.detached && e.touches.length === 1 && Math.abs(e.touches[0].clientY - pressY) > 10) { cancelAnimationFrame(R.raf); R.detached = true; updateUI(); }
}, { passive: true });
textEl.addEventListener('touchend', () => { clearTimeout(pressT); setTimeout(() => { suppressClick = false; }, 400); if (R) R.userTouch = false; }, { passive: true });
textEl.addEventListener('wheel', () => { if (R && R.mode === 'immersive' && R.engine && !R.detached) { cancelAnimationFrame(R.raf); R.detached = true; updateUI(); } }, { passive: true });
textEl.addEventListener('contextmenu', e => { const sp = e.target.closest('.s'); if (sp && R) { e.preventDefault(); suppressClick = false; sentenceMenu(+sp.dataset.s); } });
textEl.addEventListener('click', e => {
  if (suppressClick) { suppressClick = false; return; }
  const sp = e.target.closest('.s'); if (!sp || !R || e.target.closest('[data-act]')) return;
  if (R.mode === 'immersive' && R.engine) seekTo(sentTime(+sp.dataset.s) + 0.01, 500);
});
let scrollSaveT;
textEl.addEventListener('scroll', () => {
  if (!R || R.mode !== 'read') return;
  clearTimeout(scrollSaveT); scrollSaveT = setTimeout(() => { if (R && R.mode === 'read') { R.readSent = firstVisibleSent(); updateUI(); saveProgress(true); } }, 250);
}, { passive: true });

// pinch to change text size (Safari gesture events, with a touch fallback for other browsers)
let pinchBase = null;
const pinchFx = $('pinch-fx');
const pinchTo = scale => { setSize(pinchBase * scale); pinchFx.hidden = false; pinchFx.textContent = S.size + ' pt'; };
const pinchEnd = () => { pinchBase = null; setTimeout(() => { pinchFx.hidden = true; }, 500); if (openSheet.kind === 'display') rerenderSheet(); };
const wrap = $('text-wrap');
wrap.addEventListener('gesturestart', e => { e.preventDefault(); clearTimeout(pressT); pinchBase = S.size; });
wrap.addEventListener('gesturechange', e => { e.preventDefault(); if (pinchBase != null) pinchTo(e.scale); });
wrap.addEventListener('gestureend', e => { e.preventDefault(); pinchEnd(); });
let touchPinch = null;
const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
wrap.addEventListener('touchstart', e => { if (e.touches.length === 2 && !('GestureEvent' in window)) { touchPinch = dist(e.touches); pinchBase = S.size; } }, { passive: true });
wrap.addEventListener('touchmove', e => { if (touchPinch && e.touches.length === 2) { e.preventDefault(); pinchTo(dist(e.touches) / touchPinch); } }, { passive: false });
wrap.addEventListener('touchend', () => { if (touchPinch) { touchPinch = null; pinchEnd(); } }, { passive: true });
// stop the page itself from zooming anywhere
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });

// seek bar
const seekEl = $('seek');
const seekFrac = x => { const r = seekEl.getBoundingClientRect(); return clamp((x - r.left) / r.width, 0, 1); };
seekEl.addEventListener('pointerdown', e => { if (!R || !R.engine) return; seekEl.setPointerCapture(e.pointerId); seekEl.classList.add('drag'); R.seekPreview = seekFrac(e.clientX); R.seekCh = chapterAtTime(curTime()).c; updateUI(); });
seekEl.addEventListener('pointermove', e => { if (R && R.seekPreview != null) { R.seekPreview = seekFrac(e.clientX); const c = R.seekCh; $('p-el').textContent = fmt(R.seekPreview * (c.b - c.a)); $('seek-fill').style.width = (R.seekPreview * 100) + '%'; $('seek-knob').style.left = (R.seekPreview * 100) + '%'; } });
const seekUp = () => { if (!R || R.seekPreview == null) return; const c = R.seekCh; const f = R.seekPreview; R.seekPreview = null; seekEl.classList.remove('drag'); seekTo(c.a + f * (c.b - c.a - 0.05), 380); };
seekEl.addEventListener('pointerup', seekUp); seekEl.addEventListener('pointercancel', seekUp);
seekEl.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') skip(-1); if (e.key === 'ArrowRight') skip(1); });

// save when the app goes to the background
document.addEventListener('visibilitychange', () => { alog(document.hidden ? 'app went to background' + (R && R.engine && R.engine.playing ? ' while playing' : '') : 'app back on screen' + (R && R.engine && R.engine.playing ? ' (still playing)' : '')); if (document.hidden) saveProgress(true); });
window.addEventListener('pagehide', () => saveProgress(true));

/* =========================================================
   boot
   ========================================================= */
(async function boot() {
  alog('app started · build ' + BUILD);
  loadDemoMeta();
  for (let n = 0; ; n++) {
    try { await refreshBooks(); break; }
    catch (e) { console.error(e); if (n >= 2) { toast('Your books couldn’t be opened. They’re still saved: close the app and open it again.'); break; } await new Promise(r => setTimeout(r, 500)); }
  }
  applyTheme();
  show('home');
  requestAnimationFrame(tick);
  configureSync(async () => (await store.allBooks()).filter(b => !b.demo));
  runNext();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // a new version has just finished downloading: switch to it, unless a book is open
    const had = !!navigator.serviceWorker.controller; let done = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !done && !R && screen === 'home') { done = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
