// ทดสอบ silk-log ส่วนรีวิวงานที่ร้าน (works): node works.test.mjs
import { build } from 'esbuild';
const PIN = '4321';
let handler;
globalThis.Deno = { env: { get: k => ({ SUPABASE_URL: 'x', SUPABASE_SERVICE_ROLE_KEY: 'x', SHOP_PIN: PIN })[k] }, serve: h => { handler = h; } };
const fake = `export const FILES = globalThis.__FILES = {};
export const SET = globalThis.__SET = {};
export function createClient(){ return { from(t){ let k=null; const q={ select(){ return q }, eq(c,v){ k=v; return q }, not(){ return q }, limit: async()=>({data:[]}), maybeSingle: async()=>({data: t==='settings'&&k in SET?{value:SET[k]}:null}), update(){ return q }, upsert: async r=>{ SET[r.key]=JSON.parse(JSON.stringify(r.value)); return {error:null} } }; return q },
  storage: { from: b => ({
    upload: async (p, d, o) => { if (FILES[p] && !o?.upsert) return { error: { message: 'exists' } }; FILES[p] = { d, o }; return { error: null }; },
    download: async p => FILES[p] ? { data: new Blob([FILES[p].d]) } : { data: null, error: { message: 'nf' } },
    list: async d => ({ data: Object.keys(FILES).filter(p=>p.startsWith(d+'/')).map(p=>({name:p.slice(d.length+1)})) }),
    remove: async ps => { for (const p of ps) delete FILES[p]; return { error: null }; } }) } } }`;
const out = await build({ entryPoints: ['./fn/silk-log.ts'], bundle: true, format: 'esm', write: false, platform: 'neutral',
  plugins: [{ name: 'f', setup(b) { b.onResolve({ filter: /^npm:@supabase/ }, () => ({ path: 'fake', namespace: 'f' })); b.onLoad({ filter: /.*/, namespace: 'f' }, () => ({ contents: fake, loader: 'js' })); } }] });
const fs = await import('fs'); fs.writeFileSync('/tmp/log-test.mjs', out.outputFiles[0].text); await import('/tmp/log-test.mjs');
const F = globalThis.__FILES;
const call = async (body, pin = PIN) => { const r = await handler(new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json', ...(pin ? { 'x-shop-pin': pin } : {}) }, body: JSON.stringify(body) })); return [r.status, await r.json()]; };
let pass = 0; const fails = []; const ok = (c, n, e) => c ? pass++ : fails.push(n + (e !== undefined ? ' → ' + JSON.stringify(e).slice(0, 200) : ''));
const img = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff,0xd8]),Buffer.alloc(200,7)]).toString('base64');
let [s, j] = await call({ action: 'works' }, null); ok(s === 401, 'ไม่มี PIN ห้ามเข้า', s);
[s, j] = await call({ action: 'works' }); ok(s === 200 && j.works.length === 0, 'รายการว่างตอนเริ่ม', j);
[s, j] = await call({ action: 'works_add', img, th: img, w: 1152, h: 2048, cap: 'ชุดเดรส <b>ผ้าไหม</b>' }); ok(s === 200 && j.works.length === 1, 'เพิ่มผลงาน', j);
const w1 = j.works[0]; ok(F[w1.img] && F[w1.th] && w1.w === 1152 && w1.h === 2048, 'อัปรูปเต็ม + รูปย่อ เก็บขนาด', w1); ok(!/[<>]/.test(w1.cap), 'ตัดแท็ก HTML ในคำบรรยาย', w1.cap);
ok(globalThis.__SET.works && globalThis.__SET.works.length === 1, 'เก็บรายการใน settings');
[s, j] = await call({ action: 'works_add', img, th: img, w: 3, h: 4, cap: 'แจ็กเก็ต' }); ok(j.works[0].cap === 'แจ็กเก็ต' && j.works.length === 2, 'อันใหม่อยู่บนสุด', j.works.map(x => x.cap));
[s, j] = await call({ action: 'works_move', wid: w1.id, dir: -1 }); ok(j.works[0].id === w1.id, 'เลื่อนขึ้น', j.works.map(x => x.cap));
[s, j] = await call({ action: 'works_cap', wid: w1.id, cap: 'เดรสม่วง' }); ok(j.works[0].cap === 'เดรสม่วง', 'แก้คำบรรยาย');
[s, j] = await call({ action: 'works_pub' }, null); ok(s === 200 && j.works.length === 2 && j.works[0].cap === 'เดรสม่วง' && !('t' in j.works[0]), 'หน้าร้านอ่านได้โดยไม่ใช้ PIN', j);
[s, j] = await call({ action: 'works_cap', wid: w1.id, cap: 'x' }, null); ok(s === 401, 'แก้ไขต้องใช้ PIN', s); await call({ action: 'works_cap', wid: w1.id, cap: 'เดรสม่วง' });
[s, j] = await call({ action: 'works_del', wid: w1.id }); ok(j.works.length === 1 && !F[w1.img] && !F[w1.th], 'ลบผลงาน + ลบรูป', j);
F['works/orphan.jpg'] = { d: 'x' }; [s, j] = await call({ action: 'works_gc' }); ok(j.removed === 1 && !F['works/orphan.jpg'] && Object.keys(F).length === 2, 'ล้างรูปค้าง', [j, Object.keys(F)]);
[s, j] = await call({ action: 'works_add', img: 'xx', th: img }); ok(s === 400, 'รูปเสียไม่รับ', s);
[s, j] = await call({ action: 'works_del', wid: 'nope' }); ok(s === 404, 'ลบอันที่ไม่มี = 404', s);
console.log(`\nรีวิวงานที่ร้าน (silk-log works): ผ่าน ${pass} / ไม่ผ่าน ${fails.length}`); for (const f of fails) console.log('  ✗ ' + f);
process.exit(fails.length ? 1 : 0);
