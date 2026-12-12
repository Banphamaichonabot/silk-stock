// ทดสอบ silk-log action "shop" ให้ผลเหมือน silk-api: node shoplog.test.mjs
import { build } from 'esbuild';
let handler;
globalThis.Deno = { env: { get: k => ({ SUPABASE_URL: 'x', SUPABASE_SERVICE_ROLE_KEY: 'x', SHOP_PIN: '4321' })[k] }, serve: h => { handler = h; } };
const fake = `const T = globalThis.__T;
export function createClient(){ return { from(t){ const f=[]; const q={ select(){return q}, eq(c,v){f.push(r=>r[c]===v);return q}, in(c,v){f.push(r=>v.includes(r[c]));return q}, lte(){return q}, or(){return q}, not(){return q}, order(){return q}, limit(){return q},
  maybeSingle: async()=>({data:(T[t]||[]).filter(r=>f.every(g=>g(r)))[0]||null}),
  then(res,rej){ return Promise.resolve({data:(T[t]||[]).filter(r=>f.every(g=>g(r))),error:null}).then(res,rej) } }; return q }, storage:{from:()=>({})} } }`;
globalThis.__T = {
  items: [ {id:'A-1',price:2000,qty:1,status:'ready',pattern:'ลายนาค',color_main:'แดง'}, {id:'A-2',price:3000,qty:2,status:'ready',pattern:'ลายขอ',color_main:'ดำ'},
           {id:'A-3',price:1500,qty:1,status:'ready'}, {id:'A-4',price:999,qty:1,status:'sold'} ],
  settings: [ {key:'shop',value:{x:1}}, {key:'checkout',value:{on:true,ship:50,hold:15,promptpay:'0812345678'}} ],
  promos: [ {active:true,name:'ลด',ends_at:null,items:[{id:'A-1',price:1500},{id:'A-2',price:500}]} ],
  orders: [ {id:'W1',status:'pending',expires_at:'2999-01-01',items:[{id:'A-3',n:1}]}, {id:'W2',status:'pending',expires_at:'2000-01-01',items:[{id:'A-2',n:2}]} ],
  i18n_terms: [ {th:'ลายนาค',en:'Naga'}, {th:'แดง',en:'red'}, {th:'อื่น',en:'other'} ] };
const out = await build({ entryPoints: ['./fn/silk-log.ts'], bundle: true, format: 'esm', write: false, platform: 'neutral',
  plugins: [{ name: 'f', setup(b) { b.onResolve({ filter: /^npm:@supabase/ }, () => ({ path: 'fake', namespace: 'f' })); b.onLoad({ filter: /.*/, namespace: 'f' }, () => ({ contents: fake, loader: 'js' })); } }] });
(await import('fs')).writeFileSync('/tmp/shoplog-test.mjs', out.outputFiles[0].text); await import('/tmp/shoplog-test.mjs');
const r = await handler(new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"shop"}' })); const j = await r.json();
let pass = 0; const fails = []; const ok = (c, n, e) => c ? pass++ : fails.push(n + ' → ' + JSON.stringify(e));
ok(r.status === 200, 'ไม่ต้องใช้ PIN', r.status);
ok(j.items.map(i => i.id).join() === 'A-1,A-2', 'เฉพาะพร้อมขาย ไม่เอาผืนที่ติดจอง (A-3) จองหมดเวลาไม่นับ', j.items.map(i => i.id));
ok(j.items[0].sale_price === 1500 && j.items[0].sale_name === 'ลด', 'ราคาโปร', j.items[0]);
ok(!('sale_price' in j.items[1]), 'โปรลดเกิน 70% ไม่ใช้ (เหมือน silk-api)', j.items[1]);
ok(j.i18n['ลายนาค'] === 'Naga' && j.i18n['แดง'] === 'red' && !('อื่น' in j.i18n), 'คำแปลเฉพาะที่ใช้', j.i18n);
ok(j.checkout.on === true && j.checkout.ship === 50 && !('promptpay' in j.checkout) && j.shop.x === 1, 'checkout ไม่ส่งเลขพร้อมเพย์', j.checkout);
console.log(`หน้าร้าน (silk-log shop): ผ่าน ${pass} / ไม่ผ่าน ${fails.length}`); for (const f of fails) console.log('  ✗ ' + f); process.exit(fails.length ? 1 : 0);
