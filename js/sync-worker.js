// Background worker: runs the wav2vec2 speech model on decoded audio blocks and aligns the
// recognised speech to the book's words. Messages:
//   in  { type:'book', words:[w...] }                      book words (normalised) for alignment
//   in  { type:'block', id, pcm, t0, lo, hi }              16 kHz PCM, start time, book-word window
//   out { type:'status', text, frac }                      model download / setup progress
//   out { type:'result', id, words:[[i,s,e],...], matched } word times for this block
//   out { type:'error', id, message }
import { emissions, greedyWords, forceAlign, FRAME } from './asr.js';
import { alignBlock } from './align.js';

// Two speech engines. 'v4' (current transformers.js): GPU when available, 4-bit weights. 'v2'
// (transformers.js 2.17, an older and smaller CPU runtime, 8-bit weights): the fallback for phones
// where the current runtime is closed by iOS for using too much memory.
const ENGINES = {
  v4: 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2',
  v2: 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2'
};
const MODEL = 'Xenova/wav2vec2-base-960h';
let model = null, Tensor = null, vocab = null, id2tok = [], book = null, loading = null;
let prefer = 'auto', winSec = 12, engine = 'v4';
// what the worker is doing right now, so a crash report can say where it stopped
const stage = text => postMessage({ type: 'stage', text });

async function load() {
  if (model) return;
  if (loading) return loading;
  loading = (async () => {
    stage('downloading the speech engine (' + engine + ')');
    const tf = await import(ENGINES[engine]);
    Tensor = tf.Tensor;
    tf.env.allowLocalModels = false;
    try { tf.env.backends.onnx.wasm.numThreads = 1; } catch (e) {}
    const files = new Map();
    const progress_callback = p => {
      if (p.status === 'progress' && p.total) { files.set(p.file, [p.loaded, p.total]); let a = 0, b = 0; for (const [x, y] of files.values()) { a += x; b += y; } postMessage({ type: 'status', text: a / b > 0.999 ? 'Preparing the speech model…' : `Downloading the speech model (one time, ${Math.round(b / 1e6)} MB)`, frac: a / b }); }
    };
    stage('downloading the word list');
    vocab = await (await fetch(`https://huggingface.co/${MODEL}/resolve/main/vocab.json`)).json();
    for (const [k, v] of Object.entries(vocab)) id2tok[v] = k;
    const tries = [];
    if (engine === 'v2') tries.push({ device: 'wasm', opts: { quantized: true } });
    else {
      // GPU when available (iOS 26+), otherwise CPU. 4-bit weights: smallest download and, in testing, the most accurate.
      if (prefer !== 'wasm' && self.navigator && navigator.gpu) tries.push({ device: 'webgpu', opts: { device: 'webgpu', dtype: 'q4f16' } }); // no larger fp16 retry: on iPhone it ran out of memory
      tries.push({ device: 'wasm', opts: { device: 'wasm', dtype: 'q4' } });
    }
    let lastErr;
    for (const opt of tries) {
      try {
        stage('starting the speech model (' + engine + ', ' + opt.device + (opt.opts.dtype ? ' ' + opt.opts.dtype : '') + ')');
        model = await tf.AutoModelForCTC.from_pretrained(MODEL, { ...opt.opts, progress_callback });
        // smoke test at the full window length, so the model's working memory is reserved here
        stage('testing the speech model (' + engine + ', ' + opt.device + ', ' + winSec + ' s windows)');
        { const t = new Float32Array(winSec * 16000); for (let i = 0; i < t.length; i++) t[i] = Math.sin(i / 7) * 0.1; await run(t); }
        postMessage({ type: 'status', text: 'Speech model ready (' + opt.device + ')', frac: 1, device: opt.device });
        return;
      } catch (e) { lastErr = e; try { if (model && model.dispose) await model.dispose(); } catch (e2) {} model = null; }
    }
    throw lastErr || new Error('Could not load the speech model');
  })();
  try { await loading; } finally { loading = null; }
}
async function run(inp) {
  const { logits } = await model({ input_values: new Tensor('float32', inp, [1, inp.length]) });
  const data = logits.data instanceof Float32Array ? logits.data : Float32Array.from(logits.data);
  return { data, T: logits.dims[1], V: logits.dims[2] };
}

let queue = Promise.resolve();
onmessage = e => {
  const m = e.data;
  if (m.type === 'book') { book = m.words.map(w => ({ w })); return; }
  if (m.type === 'load') { if (m.prefer) prefer = m.prefer; if (m.winSec) winSec = m.winSec; if (m.engine) engine = m.engine; queue = queue.then(() => load().catch(err => postMessage({ type: 'error', id: -1, message: String(err && err.message || err) }))); return; }
  if (m.type === 'block') {
    queue = queue.then(async () => {
      try {
        await load();
        stage('listening at ' + Math.round(m.t0) + ' s (' + engine + ', ' + winSec + ' s windows)');
        const { logp, T, V } = await emissions(m.pcm, run, f => postMessage({ type: 'part', id: m.id, frac: f }), winSec);
        stage('matching words at ' + Math.round(m.t0) + ' s');
        const rec = greedyWords(logp, T, V, id2tok);
        let r = alignBlock(book, m.lo, m.hi, rec, logp, V, T, vocab, forceAlign, m.t0, FRAME, m.opts);
        // the estimate of where we are in the book was off: look through the whole book instead
        if (r.matched < 12 && rec.length >= 40 && (m.lo > 0 || m.hi < book.length)) {
          const r2 = alignBlock(book, 0, book.length, rec, logp, V, T, vocab, forceAlign, m.t0, FRAME, m.opts);
          // accept a relocation only if a good share of what was heard really is there; otherwise a
          // few common phrases (e.g. the title read in the closing credits) get pinned to random places
          if (r2.matched > r.matched && r2.matched >= Math.max(12, rec.length * 0.3)) r = r2;
        }
        postMessage({ type: 'result', id: m.id, words: r.words, matched: r.matched, recognized: rec.length });
      } catch (err) {
        postMessage({ type: 'error', id: m.id, message: String(err && err.message || err) });
      }
    });
  }
};
