/* ทายลายผ้าไหม: โมเดลจาก Colab (MobileNetV2, 15 ลาย) + ความจำจากผ้าที่ร้านบันทึกไว้
 * ตอนเทรน: cv2.imread (ลำดับสี BGR) → ย่อเป็น 128×128 ทั้งรูป → หาร 255
 * ความจำ: เก็บลักษณะ (embedding 1280 ค่า จาก MobileNetV2) ของผ้าทุกผืนที่บันทึกพร้อมชื่อลาย แล้วเทียบแบบเพื่อนบ้านใกล้สุด
 */
(function (g) {
  'use strict';
  const TFJS = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.17.0/dist/tf.min.js';
  let tf = null, model = null, base = null, meta = null, loading = null;
  let mem = [];            // {pattern, v: Float32Array (normalised), item}

  function loadScript(src) { return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('โหลดตัวประมวลผลไม่สำเร็จ')); document.head.appendChild(s); }); }

  async function ensure() {
    if (model) return;
    if (!loading) loading = (async () => {
      if (!g.tf) await loadScript(TFJS);
      tf = g.tf;
      try { await tf.setBackend('webgl'); } catch (_) {}
      await tf.ready();
      const BASE = g.SILK_MODEL_BASE || '';
      meta = await (await fetch(BASE + 'models/current.json', { cache: 'no-cache' })).json();
      model = await tf.loadLayersModel(BASE + meta.url);
      base = model.layers.find(l => /mobilenet/i.test(l.name) && l.getClassName() !== 'InputLayer');
      tf.tidy(() => { model.predict(tf.zeros([1, meta.size, meta.size, 3])); });
    })().catch(e => { loading = null; throw e; });
    return loading;
  }

  function toImage(src) {
    if (src instanceof HTMLImageElement || src instanceof HTMLCanvasElement || (g.ImageBitmap && src instanceof ImageBitmap)) return Promise.resolve(src);
    return new Promise((ok, no) => {
      const url = src instanceof Blob ? URL.createObjectURL(src) : src;
      const i = new Image(); i.crossOrigin = 'anonymous';
      i.onload = () => { if (src instanceof Blob) URL.revokeObjectURL(url); ok(i); };
      i.onerror = () => no(new Error('เปิดรูปไม่ได้')); i.src = url;
    });
  }

  // รูปเต็มย่อเป็น 128×128 แบบเดียวกับตอนเทรน
  /* รูปผ้าของร้านมีป้ายรหัส/ราคาติดที่มุมล่างขวา: ตัดเฉพาะเนื้อผ้าช่วงกลาง (เยื้องขึ้นซ้ายเล็กน้อย) ไม่ให้ป้ายติดเข้าไปในข้อมูลที่ AI จำ */
  function shopBox(w, h) { const m = Math.min(w, h) * 0.72, cx = Math.min(w - m / 2, Math.max(m / 2, w * 0.47)), cy = Math.min(h - m / 2, Math.max(m / 2, h * 0.45)); return [cx - m / 2, cy - m / 2, m]; }
  function tensorFrom(img, opt) {
    const S = meta.size, c = document.createElement('canvas'); c.width = S; c.height = S;
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if (opt && opt.shop) { const [sx, sy, m] = shopBox(w, h); x.drawImage(img, sx, sy, m, m, 0, 0, S, S); }
    else if (meta.crop === 'center') { const m = Math.min(w, h); x.drawImage(img, (w - m) / 2, (h - m) / 2, m, m, 0, 0, S, S); }
    else x.drawImage(img, 0, 0, S, S);
    return tf.tidy(() => {
      let t = tf.browser.fromPixels(c).toFloat();
      if (meta.bgr) t = tf.reverse(t, -1);
      t = meta.norm === 'mnv2' ? t.div(127.5).sub(1) : t.div(meta.scale || 255);
      return t.expandDims(0);
    });
  }

  function norm(a) { let s = 0; for (const v of a) s += v * v; s = Math.sqrt(s) || 1; return a.map(v => v / s); }

  async function analyse(src, opt) {
    await ensure();
    const img = await toImage(src);
    const x = tensorFrom(img, opt);
    try {
      const [p, f] = tf.tidy(() => [model.predict(x), base.apply(x).mean([1, 2])]);
      const probs = Array.from(await p.data()), emb = norm(Float32Array.from(await f.data()));
      p.dispose(); f.dispose();
      return { probs, emb };
    } finally { x.dispose(); }
  }

  // เพื่อนบ้านใกล้สุดจากความจำของร้าน
  function knn(emb, k = 7) {
    if (!mem.length) return [];
    const sims = mem.map(m => { let s = 0; for (let i = 0; i < emb.length; i++) s += emb[i] * m.v[i]; return { s, m }; }).sort((a, b) => b.s - a.s).slice(0, k);
    const score = {}; for (const { s, m } of sims) { const w = Math.max(0, (s - 0.5) / 0.5) ** 2; score[m.pattern] = (score[m.pattern] || 0) + w; }
    const tot = Object.values(score).reduce((a, b) => a + b, 0);
    return { top: sims[0], votes: Object.entries(score).map(([pattern, w]) => ({ pattern, p: tot ? w / tot : 0 })).sort((a, b) => b.p - a.p) };
  }

  // รวมผลโมเดลกับความจำ ยิ่งเจอผืนที่คล้ายมาก ยิ่งเชื่อความจำ
  async function predict(src, opt) {
    const { probs, emb } = await analyse(src, opt);
    const model = meta.labels.map((pattern, i) => ({ pattern, p: probs[i] })).sort((a, b) => b.p - a.p);
    const k = knn(emb);
    let w = 0; if (k.top) w = Math.min(0.85, Math.max(0, (k.top.s - 0.6) / 0.3) * 0.85);
    const all = {}; for (const r of model) all[r.pattern] = (1 - w) * r.p;
    if (k.votes) for (const r of k.votes) all[r.pattern] = (all[r.pattern] || 0) + w * r.p;
    const result = Object.entries(all).map(([pattern, p]) => ({ pattern, p })).sort((a, b) => b.p - a.p);
    return { result, model, memory: k.votes || [], nearest: k.top ? { pattern: k.top.m.pattern, item: k.top.m.item, sim: k.top.s } : null, memWeight: w, emb, version: meta.version, memSize: mem.length };
  }

  function embToB64(emb) { const q = new Int8Array(emb.length); for (let i = 0; i < emb.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(emb[i] * 127 * 4))); let s = ''; const u = new Uint8Array(q.buffer); for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }
  function b64ToEmb(b) { const s = atob(b), q = new Int8Array(s.length); for (let i = 0; i < s.length; i++) q[i] = (s.charCodeAt(i) << 24) >> 24; return norm(Float32Array.from(q, v => v / 508)); }

  function setMemory(rows) { const tag = 'v' + (meta ? meta.version : 1) + 's'; mem = (rows || []).filter(r => r && r.emb && r.pattern && (!r.model || r.model === tag)).map(r => ({ pattern: r.pattern, item: r.item_id, v: b64ToEmb(r.emb) })); }
  function remember(pattern, emb, item) { mem = mem.filter(m => !(item && m.item === item)); mem.unshift({ pattern, item, v: emb }); }

  /* ชื่อลายที่พิมพ์ต่างกันเล็กน้อย (ลายแคน / แคนแก่นคุณ / แคนแก่นคูน) ให้ถือเป็นลายเดียวกัน */
  const NMAP = { 'ู': 'ุ', 'ี': 'ิ', 'ื': 'ึ', 'ณ': 'น', 'ญ': 'ย', 'ศ': 'ส', 'ษ': 'ส', 'ฒ': 'ท', 'ธ': 'ท', 'ฑ': 'ท', 'ภ': 'พ', 'ฬ': 'ล', 'ฆ': 'ค', 'ฌ': 'ช', 'ฐ': 'ถ', 'ฎ': 'ด', 'ฏ': 'ต', 'ฤ': 'ร' };
  function nameKey(t) {
    let s = String(t || '').normalize('NFC').toLowerCase().replace(/\s+/g, '').replace(/^ผ้า/, '').replace(/^ลาย/, '').replace(/^(หมี่|มัดหมี่)/, m => m);
    s = s.replace(/.์/g, '').replace(/[่้๊๋็ํะๆ.\-_,()'"]/g, '');
    return [...s].map(c => NMAP[c] || c).join('');
  }
  function dl(a, b) { const m = a.length, n = b.length; if (Math.abs(m - n) > 2) return 9; const d = []; for (let i = 0; i <= m; i++) { d[i] = [i]; } for (let j = 0; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) { const c = a[i - 1] === b[j - 1] ? 0 : 1; d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1); }
    return d[m][n]; }
  /* known: รายชื่อลายมาตรฐาน เรียงตามความสำคัญ คืน {name, sure} หรือ null */
  function matchName(typed, known) {
    const k = nameKey(typed); if (!k) return null;
    const list = []; const seen = new Set(); for (const c of known || []) { const kc = nameKey(c); if (kc && !seen.has(kc)) { seen.add(kc); list.push({ c, kc }); } }
    const ex = list.find(x => x.kc === k); if (ex) return { name: ex.c, sure: true, same: ex.c === String(typed).trim() };
    if (k.length >= 2) { const pre = list.filter(x => x.kc.startsWith(k)); if (pre.length === 1) return { name: pre[0].c, sure: false, why: 'short' }; if (pre.length > 1 && pre.length <= 4) return { name: null, alts: pre.map(x => x.c), sure: false, why: 'short' }; }
    let best = null; for (const x of list) { const d = dl(k, x.kc), lim = Math.min(x.kc.length, k.length) >= 6 ? 2 : 1; if (d <= lim && (!best || d < best.d)) best = { name: x.c, d }; }
    return best ? { name: best.name, sure: false, why: 'typo' } : null;
  }
  function knownNames(extra) { return [...((meta && meta.labels) || []), ...(extra || [])]; }

  g.SilkPattern = { nameKey, matchName, knownNames, tensorFrom: (img, o) => tensorFrom(img, o), toImage, tag: () => 'v' + (meta ? meta.version : 1) + 's', shopBox, ensure, predict, analyse, embToB64, b64ToEmb, setMemory, remember, get meta() { return meta; }, get memSize() { return mem.length; } };
})(window);
