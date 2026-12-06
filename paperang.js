/* ไดรเวอร์ Paperang P1 บนเว็บ (ไม่ต้องลงโปรแกรม)
 * โปรโตคอล A5 ตามเอกสารเปิดของโครงการ paperang-p1-connect (MIT) ที่ทดสอบกับ P1 เฟิร์มแวร์ 01.03.18
 *   เฟรม: A5 01 | len LE16 | payload | crc32(payload, seed 0x35769521) LE32 | 5A
 *   payload: cmd BE16 | type(1=ขอ,2=ตอบ) | contentLen LE16 | content
 * ช่องทาง: USB (WebUSB, VID 4348 PID 5584, OUT 0x02 IN 0x81) หรือ บลูทูธ (Web Serial ผ่าน SPP ที่จับคู่แล้ว)
 */
(function (g) {
  'use strict';
  const SEED = 0x35769521, VID = 0x4348, PID = 0x5584, DOTS = 384, ROWB = 48;

  const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(bytes, prev) { let c = (prev ^ 0xFFFFFFFF) >>> 0; for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

  function build(cmd, content = new Uint8Array(0), type = 1) {
    const p = new Uint8Array(5 + content.length);
    p[0] = cmd >> 8; p[1] = cmd & 0xFF; p[2] = type; p[3] = content.length & 0xFF; p[4] = content.length >> 8; p.set(content, 5);
    const f = new Uint8Array(p.length + 9), dv = new DataView(f.buffer);
    f[0] = 0xA5; f[1] = 0x01; dv.setUint16(2, p.length, true); f.set(p, 4); dv.setUint32(4 + p.length, crc32(p, SEED), true); f[f.length - 1] = 0x5A;
    return f;
  }
  function bitmapContent(rows, order, offset = 0) {
    const c = new Uint8Array(4 + 8 + rows.length), dv = new DataView(c.buffer);
    dv.setUint16(0, order, true); dv.setUint16(2, 8 + rows.length, true);
    c[4] = 1; dv.setUint16(5, ROWB, true); dv.setUint16(7, offset, true); c[9] = 0; dv.setUint16(10, rows.length, true); c.set(rows, 12);
    return c;
  }
  function parseTLV(d) { const r = {}; let i = 0; while (i + 3 <= d.length) { const k = d[i], n = d[i + 1] | d[i + 2] << 8; r[k] = d.slice(i + 3, i + 3 + n); i += 3 + n; } return r; }

  class Parser {
    constructor() { this.buf = new Uint8Array(0); }
    feed(chunk) {
      const b = new Uint8Array(this.buf.length + chunk.length); b.set(this.buf); b.set(chunk, this.buf.length); let buf = b; const out = [];
      while (buf.length >= 4) {
        if (buf[0] !== 0xA5 || (buf[1] !== 0 && buf[1] !== 1)) { buf = buf.slice(1); continue; }
        const size = buf[2] | buf[3] << 8; if (size < 5) { buf = buf.slice(1); continue; }
        const total = size + 9; if (buf.length < total) break;
        const p = buf.slice(4, 4 + size), dv = new DataView(buf.buffer, buf.byteOffset);
        const crc = dv.getUint32(4 + size, true), inner = p[3] | p[4] << 8;
        if (buf[total - 1] !== 0x5A || crc !== crc32(p, SEED) || inner !== size - 5) { buf = buf.slice(1); continue; }
        out.push({ cmd: p[0] << 8 | p[1], type: p[2], content: p.slice(5) }); buf = buf.slice(total);
      }
      this.buf = buf; return out;
    }
  }

  /* ---------- ช่องทางเชื่อมต่อ ---------- */
  class UsbLink {
    constructor(dev) { this.dev = dev; this.name = 'usb'; this.onData = null; this.alive = false; }
    static supported() { return !!(g.navigator && navigator.usb); }
    static async known() { if (!UsbLink.supported()) return null; const l = await navigator.usb.getDevices(); const d = l.find(x => x.vendorId === VID && x.productId === PID); return d ? new UsbLink(d) : null; }
    static async pick() { const d = await navigator.usb.requestDevice({ filters: [{ vendorId: VID, productId: PID }] }); return new UsbLink(d); }
    async open() {
      const d = this.dev;
      if (!d.opened) await d.open();
      if (!d.configuration) await d.selectConfiguration(1);
      const itf = d.configuration.interfaces[0];
      await d.claimInterface(itf.interfaceNumber);
      const alt = itf.alternate || itf.alternates[0];
      this.inEp = (alt.endpoints.find(e => e.direction === 'in') || { endpointNumber: 1 }).endpointNumber;
      this.outEp = (alt.endpoints.find(e => e.direction === 'out') || { endpointNumber: 2 }).endpointNumber;
      this.alive = true; this._loop();
    }
    async _loop() {
      while (this.alive) {
        try { const r = await this.dev.transferIn(this.inEp, 512); if (r.data && r.data.byteLength && this.onData) this.onData(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength)); }
        catch (e) { if (this.alive) { this.alive = false; this.onClose && this.onClose(e); } return; }
      }
    }
    async write(bytes) { const r = await this.dev.transferOut(this.outEp, bytes); if (r.status !== 'ok') throw new Error('USB write ' + r.status); }
    async close() { this.alive = false; try { await this.dev.close(); } catch (_) {} }
  }

  class SerialLink {
    constructor(port) { this.port = port; const i = port.getInfo ? port.getInfo() : {}; this.info = i; this.name = i.bluetoothServiceClassId ? 'bt' : 'serial'; this.onData = null; this.alive = false; }
    static supported() { return !!(g.navigator && navigator.serial); }
    static async known() { if (!SerialLink.supported()) return null; let id = null; try { id = localStorage.getItem('ppSerialId'); } catch (_) {} const l = await navigator.serial.getPorts(); const key = x => { const i = x.getInfo(); return i.bluetoothServiceClassId ? 'bt' : (i.usbVendorId || 0) + ':' + (i.usbProductId || 0); }; const p = l.find(x => id && key(x) === id) || (l.length === 1 ? l[0] : null); return p ? new SerialLink(p) : null; }
    remember() { try { const i = this.info; localStorage.setItem('ppSerialId', i.bluetoothServiceClassId ? 'bt' : (i.usbVendorId || 0) + ':' + (i.usbProductId || 0)); } catch (_) {} }
    static async pick() { return new SerialLink(await navigator.serial.requestPort()); }
    async open() {
      if (this.port.readable) { try { await this.port.close(); } catch (_) {} }
      await this.port.open({ baudRate: 115200, bufferSize: 4096 });
      this.writer = this.port.writable.getWriter(); this.reader = this.port.readable.getReader(); this.alive = true; this._loop();
    }
    async _loop() {
      try { while (this.alive) { const { value, done } = await this.reader.read(); if (done) break; if (value && this.onData) this.onData(value); } }
      catch (e) { if (this.alive) { this.alive = false; this.onClose && this.onClose(e); } }
    }
    async write(bytes) { await this.writer.write(bytes); }
    async close() { this.alive = false; try { await this.reader.cancel(); } catch (_) {} try { this.reader.releaseLock(); this.writer.releaseLock(); } catch (_) {} try { await this.port.close(); } catch (_) {} }
  }


  /* ตัวเชื่อมบนคอม (P1-Bridge.bat) ใช้ไดรเวอร์เดิมของ Windows ไม่ต้องเปลี่ยนอะไร */
  const BRIDGE = 'http://127.0.0.1:9123';
  class BridgeLink {
    constructor() { this.name = 'bridge'; this.onData = null; this.alive = false; }
    static async probe(ms = 1500) { try { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); const r = await fetch(BRIDGE + '/status', { cache: 'no-store', signal: c.signal }); clearTimeout(t); const j = await r.json(); return j && j.app === 'p1bridge' ? j : null; } catch (_) { return null; } }
    async open() { const j = await BridgeLink.probe(3000); if (!j) throw new Error('ไม่เจอตัวเชื่อมบนคอม (P1-Bridge)'); if (!j.device) throw new Error('ตัวเชื่อมทำงานอยู่ แต่ยังไม่เจอเครื่อง P1 เปิดเครื่องแล้วเสียบสาย USB'); this.alive = true; }
    async write(bytes, waitMs) {
      const wait = waitMs != null ? waitMs : (bytes[0] === 0xA5 ? 3000 : 300);
      const r = await fetch(BRIDGE + '/x?t=' + wait, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes, cache: 'no-store' });
      if (!r.ok) { const m = await r.text(); this.alive = false; throw new Error(m || ('ตัวเชื่อมตอบ ' + r.status)); }
      const d = new Uint8Array(await r.arrayBuffer()); if (d.length && this.onData) this.onData(d);
    }
    async close() { this.alive = false; try { await fetch(BRIDGE + '/close', { method: 'POST' }); } catch (_) {} }
  }

  /* ---------- เครื่องพิมพ์ ---------- */
  class P1 {
    constructor(link) { this.link = link; this.parser = new Parser(); this.pending = null; this.queue = Promise.resolve(); this.info = {}; this.maxLen = 1024;
      link.onData = d => { for (const f of this.parser.feed(d)) { const p = this.pending; if (p && f.type === 2 && f.cmd === p.cmd) { this.pending = null; clearTimeout(p.t); p.ok(f); } } };
      link.onClose = e => { this.dead = true; const p = this.pending; if (p) { this.pending = null; clearTimeout(p.t); p.no(new Error('ขาดการเชื่อมต่อกับเครื่องพิมพ์')); } };
    }
    _send(cmd, content, ms) {
      return new Promise((ok, no) => {
        if (this.dead) return no(new Error('การเชื่อมต่อหลุด ต้องเชื่อมต่อใหม่'));
        const t = setTimeout(() => { this.pending = null; this.dead = true; this.link.close(); no(new Error('เครื่องพิมพ์ไม่ตอบ (0x' + cmd.toString(16) + ')')); }, ms);
        this.pending = { cmd, ok, no, t };
        this.link.write(build(cmd, content), ms).catch(e => { clearTimeout(t); this.pending = null; this.dead = true; no(e); });
      });
    }
    command(cmd, content = new Uint8Array(0), ms = 5000) { const run = () => this._send(cmd, content, ms); const r = this.queue.then(run, run); this.queue = r.catch(() => {}); return r; }
    async query(cmd) { const f = await this.command(cmd); const v = parseTLV(f.content); if (!(1 in v)) throw new Error('คำตอบไม่ครบ 0x' + cmd.toString(16)); return v[1]; }
    async ack(cmd, content, ms) { const f = await this.command(cmd, content, ms); const v = parseTLV(f.content)[1]; if (v && v.length && !(v.length === 1 && v[0] === 0)) throw new Error('เครื่องพิมพ์ปฏิเสธคำสั่ง 0x' + cmd.toString(16)); }
    async connect(opt = {}) {
      await this.link.open();
      const pre = opt.preamble != null ? opt.preamble : (this.link.name === 'usb' || this.link.name === 'bridge');
      if (pre) { await this.link.write(Uint8Array.from([0xba, 0xdc, 0xfe, 0x00, 0xc0, 0x03, 0x00, 0x00, 0x0a, 0x00])); await new Promise(r => setTimeout(r, 250)); }
      const td = new TextDecoder();
      const vq = this.command(0x0115, new Uint8Array(0), opt.firstTimeout || 5000).then(f => parseTLV(f.content)[1] || new Uint8Array(0));
      this.info.version = td.decode(await vq).replace(/\0+$/, '');
      this.info.sn = td.decode(await this.query(0x0102)).replace(/\0+$/, '');
      const ml = await this.query(0x0114); this.maxLen = ml[0] | ml[1] << 8 || 1024;
      try { const b = await this.query(0x010B); this.info.battery = Math.round((b[0] | b[1] << 8) / 10); } catch (_) {}
      return this.info;
    }
    async status() { const lid = await this.query(0x050C), paper = await this.query(0x050D); return { lidClosed: lid[0] === 1, paper: paper[0] === 1 }; }
    async printRows(rows, { density = 80, feed = 16 } = {}) {
      if (!rows.length || rows.length % ROWB) throw new Error('ภาพต้องกว้าง 384 จุด');
      const chunk = Math.min(960, Math.floor((this.maxLen - 26) / ROWB) * ROWB);
      await this.ack(0x0511, Uint8Array.of(Math.max(0, Math.min(100, density))));
      await this.ack(0x0520, Uint8Array.of(0, 0));
      await this.ack(0x0519);
      for (let o = 0, n = 1; o < rows.length; o += chunk, n++) await this.ack(0x051B, bitmapContent(rows.subarray(o, o + chunk), n), 15000);
      await this.ack(0x051A, undefined, 30000);
      if (feed) await this.ack(0x0516, Uint8Array.of(feed & 0xFF, feed >> 8));
    }
    async close() { this.dead = true; await this.link.close(); }
  }


  /* ---------- โปรโตคอลรุ่นเก่า (02 ... 03) ที่ P1 บางล็อตใช้ เช่น Paperang_P1L ---------- */
  function build02(cmd, payload = new Uint8Array(0), index = 0, seed = 0) {
    const f = new Uint8Array(payload.length + 10), dv = new DataView(f.buffer);
    f[0] = 0x02; f[1] = cmd; f[2] = index & 0xFF; dv.setUint16(3, payload.length, true); f.set(payload, 5);
    dv.setUint32(5 + payload.length, crc32(payload, seed), true); f[f.length - 1] = 0x03; return f;
  }
  const GEN2_HS = Uint8Array.from([0x02, 0x18, 0x00, 0x04, 0x00, 0x21, 0x95, 0x76, 0x35, 0x1c, 0xdf, 0x44, 0x21, 0x03]);
  function parse02(buf) {
    const out = []; let i = 0;
    while (i + 10 <= buf.length) {
      if (buf[i] !== 0x02) { i++; continue; }
      const n = buf[i + 3] | buf[i + 4] << 8, end = i + n + 10;
      if (end > buf.length) break;
      if (buf[end - 1] !== 0x03) { i++; continue; }
      out.push({ cmd: buf[i + 1], payload: buf.slice(i + 5, i + 5 + n) }); i = end;
    }
    return out;
  }
  class Gen1 {
    constructor(link) { this.link = link; this.info = {}; this.proto = 'gen1'; this.rx = []; link.onData = d => { for (const b of d) this.rx.push(b); }; }
    async tx(cmd, payload, wait) {
      this.rx = [];
      if (this.link.name === 'bridge') await this.link.write(build02(cmd, payload, 0, 0), wait);
      else { await this.link.write(build02(cmd, payload, 0, 0)); await new Promise(r => setTimeout(r, wait)); }
      return parse02(Uint8Array.from(this.rx));
    }
    async connect() {
      if (!this.link.alive) await this.link.open();
      this.rx = [];
      if (this.link.name === 'bridge') await this.link.write(GEN2_HS, 300); else { await this.link.write(GEN2_HS); await new Promise(r => setTimeout(r, 300)); }
      const v = (await this.tx(0x04, Uint8Array.of(1), 600)).find(f => f.cmd === 0x05);
      if (!v) throw new Error('เครื่องพิมพ์ไม่ตอบ (รุ่นเก่า)');
      this.info.version = Array.from(v.payload).join('.');
      try { const b = (await this.tx(0x10, Uint8Array.of(1), 500)).find(f => f.cmd === 0x11); if (b && b.payload.length) this.info.battery = b.payload[0]; } catch (_) {}
      try { const sn = (await this.tx(0x0A, Uint8Array.of(1), 500)).find(f => f.cmd === 0x0B); if (sn) this.info.sn = new TextDecoder().decode(sn.payload).replace(/\0+$/, ''); } catch (_) {}
      return this.info;
    }
    async printRows(rows, { density = 80, feed = 16 } = {}) {
      if (!rows.length || rows.length % ROWB) throw new Error('ภาพต้องกว้าง 384 จุด');
      await this.tx(0x19, Uint8Array.of(Math.max(0, Math.min(100, density))), 150);
      await this.tx(0x2C, Uint8Array.of(0), 150);
      const chunk = 21 * ROWB;
      for (let o = 0, i = 0; o < rows.length; o += chunk, i++) {
        const fr = build02(0x00, rows.subarray(o, o + chunk), i, 0);
        if (this.link.name === 'bridge') await this.link.write(fr, 110); else { await this.link.write(fr); await new Promise(r => setTimeout(r, 110)); }
      }
      if (feed) await this.tx(0x1A, Uint8Array.of(feed & 0xFF, feed >> 8), 200);
    }
    async status() { return {}; }
    async close() { this.dead = true; await this.link.close(); }
  }

  /* เชื่อมต่อแล้วเลือกโปรโตคอลให้เอง: A5 (รุ่นใหม่) ก่อน ถ้าไม่ตอบใช้รุ่นเก่า */
  async function connectAny(link, opt = {}) {
    try { const d = new P1(link); const info = await d.connect(Object.assign({ firstTimeout: 2000 }, opt)); d.proto = 'a5'; return d; }
    catch (e) {
      if (link.name === 'bridge') link.alive = true; else { try { await link.close(); } catch (_) {} }
      const g = new Gen1(link); await g.connect(); return g;
    }
  }

  /* ภาพบน canvas → แถวบิต (ดำ=1) */
  function rowsFromCanvas(cv, threshold = 150) {
    const w = cv.width, h = cv.height; if (w !== DOTS) throw new Error('canvas ต้องกว้าง 384');
    const px = cv.getContext('2d').getImageData(0, 0, w, h).data, rows = new Uint8Array(h * ROWB);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, a = px[i + 3] / 255, l = (px[i] * .299 + px[i + 1] * .587 + px[i + 2] * .114) * a + 255 * (1 - a); if (l < threshold) rows[y * ROWB + (x >> 3)] |= 0x80 >> (x & 7); }
    return rows;
  }

  /* ป้ายรหัส + ราคา เต็มความกว้างกระดาษ */
  /* ฟอนต์ป้าย: Kanit (ตัวเหลี่ยมมนแบบป้ายร้าน) ไม่บีบตัวอักษร ย่อขยายแบบรักษาสัดส่วน */
  const LABEL_FONT = '"Kanit", "Prompt", "Arial", sans-serif';
  let fontReady = null;
  function loadLabelFont() {
    if (fontReady) return fontReady;
    fontReady = (async () => {
      let l = document.querySelector('link[data-kanit]');
      if (!l) { l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Kanit:wght@700&display=swap'; l.dataset.kanit = '1'; await new Promise(r => { l.onload = l.onerror = r; document.head.appendChild(l); setTimeout(r, 4000); }); }
      try { await Promise.all([document.fonts.load('700 80px "Kanit"', 'A-0123456789,.-')]); } catch (_) {}
    })();
    return fontReady;
  }
  function labelCanvas(code, priceText, { lengthMm = 40, dpmm = 8, pad = 4, padTop = null, padBottom = null, codeFrac = .58, priceFrac = .34, gapFrac = .08 } = {}) {
    const H = Math.round(lengthMm * dpmm), cv = document.createElement('canvas'); cv.width = DOTS; cv.height = H;
    const x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, DOTS, H); x.fillStyle = '#000'; x.textBaseline = 'alphabetic'; x.textAlign = 'center';
    const pT = padTop != null ? padTop : pad, pB = padBottom != null ? padBottom : pad, iw = DOTS - 6, ih = H - pT - pB;
    const draw = (txt, top, boxH, weight) => {
      let fs = 100; x.font = `${weight} ${fs}px ${LABEL_FONT}`;
      const m = x.measureText(txt), asc = m.actualBoundingBoxAscent || fs * .72, desc = m.actualBoundingBoxDescent || 0;
      fs = fs * Math.min(boxH / (asc + desc), iw / m.width);          // พอดีกรอบโดยไม่ยืด/บีบ
      x.font = `${weight} ${fs}px ${LABEL_FONT}`;
      const m2 = x.measureText(txt), a2 = m2.actualBoundingBoxAscent || fs * .72, d2 = m2.actualBoundingBoxDescent || 0;
      x.fillText(txt, DOTS / 2, top + (boxH - (a2 + d2)) / 2 + a2);
    };
    const fitH = (txt, boxH) => { x.font = `700 100px ${LABEL_FONT}`; const m = x.measureText(txt), a = m.actualBoundingBoxAscent || 72, d = m.actualBoundingBoxDescent || 0; return (a + d) * Math.min(boxH / (a + d), iw / m.width) ; };
    if (priceText) {
      const gap = ih * gapFrac, room = ih - gap; let ph = room * priceFrac / (codeFrac + priceFrac);
      const phUsed = fitH(priceText, ph); ph = Math.min(ph, phUsed + 1);            // ราคาชนขอบกว้างแล้ว ยกพื้นที่เหลือให้รหัส
      const ch = room - ph, chUsed = fitH(code, ch), slack = Math.max(0, ch - chUsed - 1);
      const g = gap + slack, top = pT;                                                // รหัสชนขอบกว้างด้วย เพิ่มช่องว่างตรงกลาง
      draw(code, top, ch - slack, 700); draw(priceText, top + ch - slack + g, ph, 700);
    }
    else draw(code, pT, ih, 700);
    return cv;
  }

  g.PaperangP1 = { loadLabelFont, P1, Gen1, connectAny, build02, parse02, UsbLink, SerialLink, BridgeLink, build, bitmapContent, crc32, Parser, parseTLV, rowsFromCanvas, labelCanvas, VID, PID, DOTS };
})(typeof window !== 'undefined' ? window : globalThis);
