// Text ↔ speech alignment. Pure functions shared by the app worker and the Node test harness.
//
// Input: the book as a list of words, and words recognized from the audio (with start/end times).
// Output: for each book word that could be matched, its start/end time in the audio.
// Method: anchor on n-grams that are unique in both sequences (patience-diff style), keep the
// longest monotonic chain of anchors, then fill the gaps between anchors with a fuzzy
// edit-distance alignment. Words the narrator skipped, or that recognition got wrong, get times
// interpolated later from their matched neighbours.

export function normWord(w) {
  return w.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'").replace(/[^a-z0-9']/g, '').replace(/^'+|'+$/g, '');
}

// book words: [{ w: normalized, c0, c1 }] from sentences; c0/c1 are char offsets in the book
export function bookWords(sents) {
  const out = []; let base = 0;
  for (const s of sents) {
    const re = /\S+/g; let m;
    while ((m = re.exec(s))) {
      // split em-dash joined words ("ago—never") so they line up with speech
      const parts = m[0].split(/[—–]|--/); let p = m.index;
      for (const part of parts) {
        const w = normWord(part);
        if (w) out.push({ w, c0: base + p, c1: base + p + part.length });
        p += part.length + 1;
      }
    }
    base += s.length + 1;
  }
  return out;
}

function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n);
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) { cur[0] = i; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); [prev, cur] = [cur, prev]; }
  return prev[n];
}
// 0..1 similarity between a book word and a recognized word
export function sim(a, b) {
  if (a === b) return 1;
  const d = lev(a, b); const L = Math.max(a.length, b.length);
  return 1 - d / L;
}

// Longest increasing subsequence over pairs sorted by recognized index; returns kept pairs
function lis(pairs) {
  const tails = [], prevIdx = new Array(pairs.length);
  const tailIdx = [];
  for (let k = 0; k < pairs.length; k++) {
    const x = pairs[k][0];
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < x) lo = mid + 1; else hi = mid; }
    tails[lo] = x; tailIdx[lo] = k; prevIdx[k] = lo ? tailIdx[lo - 1] : -1;
  }
  const out = []; let k = tailIdx[tails.length - 1];
  while (k != null && k >= 0) { out.push(pairs[k]); k = prevIdx[k]; }
  return out.reverse();
}

// fuzzy DP between book[b0..b1) and rec[r0..r1); returns matched [bi, rj] pairs
function fill(book, rec, b0, b1, r0, r1, out) {
  const n = b1 - b0, m = r1 - r0;
  if (n <= 0 || m <= 0) return;
  if (n * m > 4e6) return; // too large to fill: leave for interpolation
  const GAP = -0.45;
  const W = m + 1; const S = new Float32Array((n + 1) * W); const P = new Uint8Array((n + 1) * W);
  for (let i = 1; i <= n; i++) { S[i * W] = i * GAP; P[i * W] = 1; }
  for (let j = 1; j <= m; j++) { S[j] = j * GAP; P[j] = 2; }
  for (let i = 1; i <= n; i++) {
    const bw = book[b0 + i - 1].w;
    for (let j = 1; j <= m; j++) {
      const s = sim(bw, rec[r0 + j - 1].w);
      const diag = S[(i - 1) * W + j - 1] + (s >= 0.5 ? s : s - 1);
      const up = S[(i - 1) * W + j] + GAP, left = S[i * W + j - 1] + GAP;
      let best = diag, p = 0; if (up > best) { best = up; p = 1; } if (left > best) { best = left; p = 2; }
      S[i * W + j] = best; P[i * W + j] = p;
    }
  }
  let i = n, j = m; const tmp = [];
  while (i > 0 && j > 0) {
    const p = P[i * W + j];
    if (p === 0) { if (sim(book[b0 + i - 1].w, rec[r0 + j - 1].w) >= 0.5) tmp.push([b0 + i - 1, r0 + j - 1]); i--; j--; }
    else if (p === 1) i--; else j--;
  }
  for (let k = tmp.length - 1; k >= 0; k--) out.push(tmp[k]);
}

// Align recognized words (rec: [{w,s,e}]) against book[lo..hi). Returns matched pairs [bi, rj], sorted.
export function alignWords(book, rec, lo, hi) {
  lo = Math.max(0, lo); hi = Math.min(book.length, hi);
  if (!rec.length || hi <= lo) return [];
  const pairs = [];
  for (const N of [4, 3]) {
    const bmap = new Map();
    for (let i = lo; i + N <= hi; i++) { let k = book[i].w; for (let q = 1; q < N; q++) k += ' ' + book[i + q].w; const v = bmap.get(k); bmap.set(k, v === undefined ? i : -1); }
    const rmap = new Map();
    for (let j = 0; j + N <= rec.length; j++) { let k = rec[j].w; for (let q = 1; q < N; q++) k += ' ' + rec[j + q].w; const v = rmap.get(k); rmap.set(k, v === undefined ? j : -1); }
    for (const [k, j] of rmap) { if (j < 0) continue; const i = bmap.get(k); if (i !== undefined && i >= 0) pairs.push([i, j, N]); }
    if (pairs.length >= 3) break;
  }
  pairs.sort((a, b) => a[1] - b[1]);
  let chain = lis(pairs);
  // drop isolated anchors whose book jump is wildly out of line with the audio jump (repeated phrases)
  chain = chain.filter((p, k) => {
    const a = chain[k - 1], b = chain[k + 1];
    const ok = q => q && Math.abs((p[0] - q[0]) - (p[1] - q[1])) < 60 + 0.5 * Math.abs(p[1] - q[1]);
    return chain.length < 3 || ok(a) || ok(b);
  });
  if (!chain.length) return [];
  // expand anchors to their full n-gram and fill the gaps with fuzzy DP
  const out = [];
  const first = chain[0];
  fill(book, rec, Math.max(lo, first[0] - Math.min(first[1] * 2 + 20, 400)), first[0], Math.max(0, first[1] - 400), first[1], out);
  for (let k = 0; k < chain.length; k++) {
    const [i, j, N] = chain[k];
    for (let q = 0; q < N; q++) out.push([i + q, j + q]);
    const nx = chain[k + 1];
    if (nx) { if (nx[0] > i + N && nx[1] > j + N) fill(book, rec, i + N, nx[0], j + N, nx[1], out); }
    else fill(book, rec, i + N, Math.min(hi, i + N + Math.min((rec.length - j - N) * 2 + 20, 400)), j + N, rec.length, out);
  }
  // dedupe & keep strictly increasing
  out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const res = []; let lb = -1, lr = -1;
  for (const p of out) if (p[0] > lb && p[1] > lr) { res.push(p); lb = p[0]; lr = p[1]; }
  return res;
}

// Full alignment of one block of audio.
//   rec: greedy words [{w, fs, fe}] (frames relative to the block), logp/V: block emissions,
//   frame0Sec: block start time. Returns [[bookIndex, startSec, endSec], ...].
// Confidently matched words come from recognition; every book word between two matched words is
// then placed by CTC forced alignment of its letters onto the frames in between, so pauses,
// changes of pace and misrecognised words still get exact times.
export function alignBlock(book, lo, hi, rec, logp, V, T, tok2id, forceAlign, frame0Sec, FRAME, opts = {}) {
  const r = rec.map(x => ({ w: normWord(x.w), fs: x.fs, fe: x.fe })).filter(x => x.w);
  const pairs = alignWords(book, r, lo, hi);
  const res = new Map();
  // fuzzy matches are only a fallback. Fixed points are exact matches that sit in a run of at
  // least 3 consecutive exact matches: a lone "the" or "and" can be paired with the wrong
  // occurrence a few seconds away, which would squeeze or stretch everything around it.
  for (const [i, j] of pairs) res.set(i, [r[j].fs, r[j].fe]);
  const exact = pairs.filter(([i, j]) => book[i].w === r[j].w);
  const fixed = [];
  for (let a = 0; a < exact.length;) {
    let b = a + 1;
    while (b < exact.length && exact[b][0] === exact[b - 1][0] + 1 && exact[b][1] === exact[b - 1][1] + 1) b++;
    const run = exact.slice(a, b);
    if (run.length >= 3 || (run.length === 2 && run[0][0] !== run[1][0] && book[run[0][0]].w.length + book[run[1][0]].w.length >= 12)) fixed.push(...run);
    a = b;
  }
  for (let k = 0; k + 1 < fixed.length; k++) {
    const [i1, j1] = fixed[k], [i2, j2] = fixed[k + 1];
    if (i2 - i1 < 2) continue;
    const fa = r[j1].fe + 1, fb = Math.min(T, Math.max(fa, r[j2].fs));
    const words = []; for (let i = i1 + 1; i < i2; i++) words.push(book[i].w);
    const fr = forceAlign(logp, V, fa, fb, words, tok2id);
    fr.forEach((x, q) => { if (x) res.set(i1 + 1 + q, x); });
  }
  // keep only words between the first and last solid anchor; the block edges are covered by the
  // overlapping neighbour blocks, where those words sit safely inside
  const out = [];
  if (!fixed.length) return { words: out, matched: 0, lastBook: -1, firstBook: -1 };
  const iA = fixed[0][0], iB = fixed[fixed.length - 1][0];
  for (const [i, [fs, fe]] of res) if ((i >= iA || opts.keepHead) && (i <= iB || opts.keepTail)) out.push([i, frame0Sec + fs * FRAME, frame0Sec + (fe + 1) * FRAME]);
  out.sort((a, b) => a[0] - b[0]);
  return { words: out, matched: pairs.length, lastBook: pairs.length ? pairs[pairs.length - 1][0] : -1, firstBook: pairs.length ? pairs[0][0] : -1 };
}

// Turn matched words into a monotonic list of [char, time] anchors (word starts and ends)
// A few wrong matches (a repeated phrase placed in the wrong spot) must not hide the correct
// words around them, so keep the longest run of words whose times increase with their position.
export function anchorsFromTimes(book, starts, ends) {
  const idx = [];
  for (let i = 0; i < book.length; i++) { const s = starts[i], e = ends[i]; if (s >= 0 && e >= s) idx.push(i); }
  // longest non-decreasing subsequence of start times
  const tails = [], tailK = [], prev = new Int32Array(idx.length);
  for (let k = 0; k < idx.length; k++) {
    const x = starts[idx[k]]; let lo = 0, hi = tails.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (tails[m] <= x) lo = m + 1; else hi = m; }
    tails[lo] = x; tailK[lo] = k; prev[k] = lo ? tailK[lo - 1] : -1;
  }
  const keep = []; let k = tails.length ? tailK[tails.length - 1] : -1;
  while (k >= 0) { keep.push(idx[k]); k = prev[k]; }
  keep.reverse();
  const A = []; let lt = -1;
  for (const i of keep) {
    const s = starts[i], e = ends[i];
    if (s < lt) continue;
    A.push([book[i].c0, s], [book[i].c1, e]); lt = e;
  }
  return A;
}
