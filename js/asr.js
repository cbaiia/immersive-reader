// Speech recognition core (wav2vec2 CTC). Environment-agnostic: the app's worker and the Node
// test harness both pass in a `runModel(Float32Array) => Promise<{ data, T, V }>` function.
export const SR = 16000;          // model sample rate
export const FRAME = 0.02;        // seconds per output frame (conv stride 320 samples)
const EDGE = Math.round(1 / FRAME); // windows overlap by 2 s; 1 s is trimmed from each inner edge

// log-probabilities per frame for a PCM block: Float32Array(T*V).
// winSec: window length. The model's working memory grows with it (the attention part with its
// square), so phones use short windows.
export async function emissions(pcm, runModel, onWindow = () => {}, winSec = 12) {
  const WIN = winSec * SR, HOP = (winSec - 2) * SR;
  const chunks = []; let V = 0, total = 0;
  for (let off = 0; off < pcm.length; off += HOP) {
    const seg = pcm.subarray(off, Math.min(pcm.length, off + WIN));
    if (seg.length < SR / 4 && off > 0) break;
    let m = 0; for (let i = 0; i < seg.length; i++) m += seg[i]; m /= seg.length;
    let v = 0; for (let i = 0; i < seg.length; i++) v += (seg[i] - m) ** 2;
    const sd = Math.sqrt(v / seg.length + 1e-7);
    const inp = new Float32Array(seg.length); for (let i = 0; i < seg.length; i++) inp[i] = (seg[i] - m) / sd;
    const out = await runModel(inp); V = out.V;
    const L = out.data, T = out.T;
    // log-softmax
    const lp = new Float32Array(T * V);
    for (let t = 0; t < T; t++) { let mx = -Infinity; for (let k = 0; k < V; k++) mx = Math.max(mx, L[t * V + k]); let s = 0; for (let k = 0; k < V; k++) s += Math.exp(L[t * V + k] - mx); const lse = mx + Math.log(s); for (let k = 0; k < V; k++) lp[t * V + k] = L[t * V + k] - lse; }
    const f0 = Math.round(off / SR / FRAME);
    const last = off + WIN >= pcm.length;
    const from = off === 0 ? 0 : EDGE, to = last ? T : Math.min(T, Math.round(HOP / SR / FRAME) + EDGE);
    chunks.push({ f0: f0 + from, lp: lp.subarray(from * V, to * V), n: to - from });
    total = f0 + to;
    onWindow(Math.min(1, (off + WIN) / pcm.length));
    if (last) break;
  }
  const T = total; const all = new Float32Array(T * V).fill(-30);
  for (const c of chunks) all.set(c.lp, c.f0 * V);
  return { logp: all, T, V };
}

// greedy CTC decode → words with frame spans
export function greedyWords(logp, T, V, id2tok, blank = 0) {
  const words = []; let prev = -1, cur = null;
  for (let t = 0; t < T; t++) {
    let best = 0, bv = -Infinity; for (let k = 0; k < V; k++) { const x = logp[t * V + k]; if (x > bv) { bv = x; best = k; } }
    const tok = id2tok[best];
    if (best !== blank && best !== prev) {
      if (tok === '|') { if (cur) { words.push(cur); cur = null; } }
      else if (tok && (tok.length === 1)) { if (!cur) cur = { w: '', fs: t, fe: t }; cur.w += tok.toLowerCase(); cur.fe = t; }
    } else if (best === prev && cur && best !== blank && tok !== '|') cur.fe = t;
    prev = best;
  }
  if (cur) words.push(cur);
  return words;
}

// CTC forced alignment of known words onto frames [fa, fb). Returns [[fs, fe] | null] per word.
export function forceAlign(logp, V, fa, fb, words, tok2id, blank = 0) {
  const toks = [], owner = [];
  const sep = tok2id['|'];
  words.forEach((w, wi) => {
    const ids = []; for (const ch of w.toUpperCase()) { const id = tok2id[ch]; if (id != null) ids.push(id); }
    if (!ids.length) return;
    if (toks.length && sep != null) { toks.push(sep); owner.push(-1); }
    for (const id of ids) { toks.push(id); owner.push(wi); }
  });
  const J = toks.length, Tn = fb - fa;
  const out = words.map(() => null);
  if (!J || Tn < J || Tn * J > 6e6) return out;
  const W = J + 1, NEG = -1e30;
  const tr = new Float32Array((Tn + 1) * W).fill(NEG);
  tr[0] = 0;
  for (let t = 1; t <= Tn; t++) {
    const e = (fa + t - 1) * V; const eb = logp[e + blank];
    tr[t * W] = tr[(t - 1) * W] + eb;
    for (let j = 1; j <= J; j++) {
      const et = logp[e + toks[j - 1]];
      const stay = tr[(t - 1) * W + j] + Math.max(eb, et);
      const change = tr[(t - 1) * W + j - 1] + et;
      tr[t * W + j] = stay > change ? stay : change;
    }
  }
  if (tr[Tn * W + J] <= NEG / 2) return out;
  // backtrack
  const first = new Int32Array(J).fill(-1), lastF = new Int32Array(J).fill(-1);
  let j = J;
  for (let t = Tn; t > 0 && j > 0; t--) {
    const e = (fa + t - 1) * V; const eb = logp[e + blank], et = logp[e + toks[j - 1]];
    const stay = tr[(t - 1) * W + j] + Math.max(eb, et), change = tr[(t - 1) * W + j - 1] + et;
    if (change >= stay) { first[j - 1] = fa + t - 1; if (lastF[j - 1] < 0) lastF[j - 1] = fa + t - 1; j--; }
    else if (et >= eb && lastF[j - 1] < 0) lastF[j - 1] = fa + t - 1;
  }
  for (let k = 0; k < J; k++) {
    const wi = owner[k]; if (wi < 0 || first[k] < 0) continue;
    const o = out[wi];
    if (!o) out[wi] = [first[k], Math.max(first[k], lastF[k])];
    else o[1] = Math.max(o[1], lastF[k], first[k]);
  }
  return out;
}
