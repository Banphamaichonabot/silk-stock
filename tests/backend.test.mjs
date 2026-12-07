// ทดสอบ silk-api ทั้งหมดกับฐานข้อมูลจำลอง: node backend.test.mjs
import { build } from 'esbuild';
import { DB } from './fake-supabase.mjs';
const PIN = '4321';
let handler;
globalThis.Deno = { env: { get: k => ({ SUPABASE_URL: 'x', SUPABASE_SERVICE_ROLE_KEY: 'x', SHOP_PIN: PIN, ANTHROPIC_API_KEY: '' })[k] }, serve: h => { handler = h; } };
const out = await build({ entryPoints: ['./fn/silk-api.ts'], bundle: true, format: 'esm', write: false, platform: 'neutral',
  plugins: [{ name: 'fake', setup(b) { b.onResolve({ filter: /^npm:@supabase/ }, () => ({ path: new URL('./fake-supabase.mjs', import.meta.url).href, external: true })); } }] });
const src = out.outputFiles[0].text;
const fs = await import('fs'); fs.writeFileSync('/tmp/fn-test.mjs', src);
await import('/tmp/fn-test.mjs');

const call = async (body, pin) => { const r = await handler(new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json', ...(pin ? { 'x-shop-pin': pin } : {}) }, body: JSON.stringify(body) })); return [r.status, await r.json()]; };
const adm = b => call(b, PIN);
let pass = 0, fail = 0; const fails = [];
const ok = (cond, name, extra) => { if (cond) pass++; else { fail++; fails.push(name + (extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 300) : '')); } };
const reset = () => { DB.tables = {}; DB.files = {}; DB.buckets = new Set(['silk']); DB.rpcCalls = []; };
const seed = () => {
  DB.tables.items = [
    { id: 'A-001', code: 'A-001', price: 3000, qty: 1, status: 'ready', pattern: 'ลายจี่เพชร', color_main: 'แดง', img_path: 'a.jpg', extra_paths: [], created_at: '2026-12-01' },
    { id: 'A-002', code: 'A-002', price: 2000, qty: 2, status: 'ready', pattern: 'ลายกงสาย', color_main: 'ทอง', img_path: 'b.jpg', extra_paths: [], created_at: '2026-12-02' },
    { id: 'A-003', code: 'A-003', price: 1500, qty: 1, status: 'sold', pattern: 'ลายนาค', img_path: 'c.jpg', extra_paths: [], created_at: '2026-12-03' },
  ];
  DB.tables.settings = [{ key: 'checkout', value: { on: true, ship: 50, hold: 15, promptpay: '004999000000001' } }];
};
const cust = { name: 'สมหญิง ใจดี', phone: '0812345678', addr: '12 หมู่ 3 ต.ศรีบุญเรือง อ.ชนบท จ.ขอนแก่น 40180' };
const slip = 'data:image/jpeg;base64,' + Buffer.from('fakejpeg').toString('base64');

// ---- พื้นฐาน / PIN ----
reset(); seed();
{ const [s, j] = await call({ action: 'config' }); ok(s === 200 && j.pinSet === true, 'config ตอบได้'); }
{ const [s] = await call({ action: 'list' }); ok(s === 401, 'list ต้องใช้ PIN'); }
{ const [s] = await call({ action: 'list' }, '0000'); ok(s === 401, 'PIN ผิดต้องถูกปฏิเสธ'); }
{ const [s] = await call({ action: 'orders' }); ok(s === 401, 'ดูออเดอร์ต้องใช้ PIN'); }
{ const [s] = await call({ action: 'checkout_save', cfg: { on: true } }); ok(s === 401, 'ตั้งค่าชำระเงินต้องใช้ PIN'); }
{ const [s] = await call({ action: 'nope' }, PIN); ok(s === 400, 'คำสั่งไม่รู้จัก = 400'); }

// ---- หน้าร้าน + โปรโมชั่น ----
DB.tables.promos = [{ id: 1, name: 'ลดปีใหม่', active: true, starts_at: '2020-01-01T00:00:00Z', ends_at: null, items: [{ id: 'A-001', price: 2500 }, { id: 'A-002', price: 100 }] }];
{ const [s, j] = await call({ action: 'shop' });
  ok(s === 200 && j.items?.length === 2, 'shop แสดงเฉพาะพร้อมขาย', j); if(!j.items){console.log(j);process.exit(1)}
  const a1 = j.items.find(x => x.id === 'A-001'), a2 = j.items.find(x => x.id === 'A-002');
  ok(a1.sale_price === 2500, 'ราคาโปรขึ้นหน้าร้าน', a1);
  ok(!a2.sale_price, 'ราคาโปรต่ำเกิน 70% ต้องไม่ถูกใช้ (กันราคาบัค)', a2);
  ok(j.checkout.on === true && j.checkout.ship === 50, 'ส่งค่าเปิดชำระเงิน+ค่าส่ง', j.checkout);
  ok(!JSON.stringify(j).includes('004999000000001'), 'ไม่เปิดเผยเลขพร้อมเพย์ในหน้า shop'); }
{ DB.tables.promos[0].ends_at = '2020-02-01T00:00:00Z'; const [, j] = await call({ action: 'shop' }); ok(!j.items.find(x => x.id === 'A-001').sale_price, 'โปรหมดเวลาแล้วไม่ใช้'); DB.tables.promos[0].ends_at = null; }

// ---- ตรวจข้อมูลลูกค้า ----
for (const [b, why] of [
  [{ ...cust, phone: '081234567' }, 'เบอร์ 9 หลัก'], [{ ...cust, phone: '0212345678' }, 'เบอร์บ้าน 02'], [{ ...cust, phone: '08123456789' }, 'เบอร์ 11 หลัก'],
  [{ ...cust, addr: '12 หมู่ 3 ต.ศรีบุญเรือง' }, 'ไม่มีรหัสไปรษณีย์'], [{ ...cust, name: 'ก' }, 'ชื่อสั้นเกิน'], [{ ...cust, addr: '40180' }, 'ที่อยู่สั้นเกิน']]) {
  const [s] = await call({ action: 'order_create', items: [{ id: 'A-001', n: 1 }], ...b }); ok(s === 400, 'ต้องปฏิเสธ: ' + why, s); }
{ const [s] = await call({ action: 'order_create', items: [], ...cust }); ok(s === 400, 'ตะกร้าว่างต้องปฏิเสธ'); }

// ---- สั่งซื้อ: ราคาคิดที่เซิร์ฟเวอร์ ----
let o1;
{ const [s, j] = await call({ action: 'order_create', items: [{ id: 'A-001', n: 1, price: 1 }], ...cust }); o1 = j;
  ok(s === 200, 'สร้างออเดอร์ได้', j);
  ok(j.total === 2550, 'ยอด = ราคาโปร 2500 + ค่าส่ง 50 (ไม่เชื่อราคาจากลูกค้า)', j.total);
  ok(j.promptpay === '004999000000001' && j.token && j.token.length >= 20, 'ได้เลขพร้อมเพย์+token');
  ok(/^W\d{6}[0-9A-F]{4}$/.test(j.id), 'รูปแบบเลขออเดอร์', j.id); }
{ const [, j] = await call({ action: 'shop' }); ok(!j.items.find(x => x.id === 'A-001'), 'ผืนที่จองหายจากหน้าร้านชั่วคราว'); }
{ const [s, j] = await call({ action: 'order_create', items: [{ id: 'A-001', n: 1 }], ...cust }); ok(s === 409 && j.error === 'stock', 'จองซ้ำผืนเดียวกันไม่ได้', [s, j]); }
{ const [s] = await call({ action: 'order_create', items: [{ id: 'A-003', n: 1 }], ...cust }); ok(s === 409, 'สั่งของที่ขายแล้วไม่ได้'); }
{ const [s] = await call({ action: 'order_create', items: [{ id: 'A-002', n: 3 }], ...cust }); ok(s === 409, 'สั่งเกินจำนวนในชุดไม่ได้'); }
{ const [s, j] = await call({ action: 'order_get', id: o1.id, token: 'wrong' }); ok(s === 404, 'token ผิดดูออเดอร์ไม่ได้'); }
{ const [s, j] = await call({ action: 'order_get', id: o1.id, token: o1.token }); ok(s === 200 && j.status === 'pending' && !j.phone && !j.addr, 'ดูสถานะได้ และไม่เปิดเผยเบอร์/ที่อยู่', j); }

// ---- คลังเห็นการจองเว็บ ----
{ const [, j] = await adm({ action: 'list' }); const a = j.items.find(x => x.id === 'A-001');
  ok(a.status === 'reserved' && a.web_virtual && a.web_hold?.orders?.[0]?.id === o1.id, 'คลังแสดงผืนที่จองเว็บเป็น "จองแล้ว"', a); }
{ const [, j] = await adm({ action: 'orders' }); ok(j.orders.length === 1 && j.orders[0].token === undefined, 'แอดมินเห็นออเดอร์ แต่ไม่เห็น token', j.orders[0]?.token); }

// ---- แนบสลิป (ยังไม่ต่อ SlipOK = ให้แอดมินตรวจ) ----
{ const [s, j] = await call({ action: 'order_slip', id: o1.id, token: o1.token, slip }); ok(s === 200 && j.status === 'review' && j.note === 'manual', 'แนบสลิปแล้วรอแอดมินตรวจ', [s, j]);
  ok(Object.keys(DB.files).some(k => k.startsWith('slips/' + o1.id)), 'สลิปเก็บในที่เก็บแบบส่วนตัว (slips)', Object.keys(DB.files)); }
{ const [s, j] = await adm({ action: 'status', id: 'A-001', status: 'ready' }); ok(s === 409 && j.error === 'webpaid', 'ลูกค้าแนบสลิปแล้ว ห้ามปล่อยผืนกลับไปขาย', [s, j]); }
{ const [s, j] = await adm({ action: 'sell', id: 'A-001', n: 1 }); ok(s === 409 && j.error === 'webpaid', 'ลูกค้าแนบสลิปแล้ว ห้ามปิดการขายในไลฟ์ซ้อน', [s, j]); }
{ const [s] = await adm({ action: 'order_set', id: o1.id, status: 'paid' }); const it = DB.tables.items.find(x => x.id === 'A-001');
  ok(s === 200 && it.status === 'sold', 'แอดมินยืนยันรับเงิน → ตัดสต็อก', it.status);
  ok(DB.tables.sales?.length === 1 && DB.tables.sales[0].price === 2500, 'บันทึกยอดขายด้วยราคาโปร', DB.tables.sales); }
{ await adm({ action: 'order_set', id: o1.id, status: 'paid' }); ok(DB.tables.sales.length === 1, 'ยืนยันซ้ำไม่ตัดสต็อกซ้ำ', DB.tables.sales.length); }
{ const [s] = await adm({ action: 'order_set', id: o1.id, status: 'vrich' }); ok(s === 200 && DB.tables.orders[0].status === 'vrich', 'เปลี่ยนเป็น "ลง VRich แล้ว"'); }
{ await adm({ action: 'order_set', id: o1.id, tracking: 'TH123' }); await adm({ action: 'order_set', id: o1.id, status: 'shipped' });
  const [, j] = await call({ action: 'order_get', id: o1.id, token: o1.token }); ok(j.status === 'shipped' && j.tracking === 'TH123', 'ลูกค้าเห็นสถานะส่งแล้ว+เลขพัสดุ', j); }
{ const [s] = await adm({ action: 'order_set', id: o1.id, status: 'hacked' }); ok(s === 400, 'สถานะแปลกๆ ต้องปฏิเสธ'); }

// ---- ร้านยกเลิกการจอง (เปลี่ยนสถานะในคลัง) ----
let o2;
{ const [, j] = await call({ action: 'order_create', items: [{ id: 'A-002', n: 2 }], ...cust }); o2 = j; ok(j.total === 4050, 'ชุด 2 ผืน ราคาเดิม (โปรผิดถูกตัด) 2000×2+50', j.total); }
{ const [s, j] = await adm({ action: 'status', id: 'A-002', status: 'ready' }); ok(s === 200 && j.cancelled?.includes(o2.id), 'ปล่อยผืนกลับไปขาย → ยกเลิกออเดอร์รอโอน', j);
  const [, g] = await call({ action: 'order_get', id: o2.id, token: o2.token }); ok(g.status === 'cancelled', 'ลูกค้าเห็นว่าร้านยกเลิก', g.status); }
{ const [s, j] = await call({ action: 'order_slip', id: o2.id, token: o2.token, slip }); ok(s === 200 && j.status === 'review' && j.note === 'cancelled', 'ยกเลิกแล้วแต่ลูกค้าโอนมา ยังแนบสลิปได้', [s, j]);
  ok(/ร้านยกเลิกจองแล้ว/.test(DB.tables.orders.find(x => x.id === o2.id).note), 'แอดมินเห็นหมายเหตุให้คืนเงิน'); }

// ---- ขายในไลฟ์บางผืนของชุด ไม่ยกเลิกออเดอร์เว็บถ้ายังพอ ----
reset(); seed(); DB.tables.items[1].qty = 3;
{ const [, j] = await call({ action: 'order_create', items: [{ id: 'A-002', n: 1 }], ...cust });
  const [s] = await adm({ action: 'sell', id: 'A-002', n: 1 }); ok(s === 200 && DB.tables.orders[0].status === 'pending', 'ชุด 3 ผืน จองเว็บ 1 ขายไลฟ์ 1 → ออเดอร์เว็บยังอยู่');
  const [s2] = await adm({ action: 'sell', id: 'A-002', n: 2 }); ok(s2 === 200 && DB.tables.orders[0].status === 'cancelled', 'ขายจนไม่พอให้เว็บ → ยกเลิกออเดอร์เว็บ', DB.tables.orders[0].status); }

// ---- หมดเวลาจอง ----
reset(); seed();
{ const [, j] = await call({ action: 'order_create', items: [{ id: 'A-001', n: 1 }], ...cust }); DB.tables.orders[0].expires_at = '2020-01-01T00:00:00Z';
  const [, sh] = await call({ action: 'shop' }); ok(sh.items.some(x => x.id === 'A-001'), 'หมดเวลาจอง ผืนกลับขึ้นหน้าร้าน');
  const [, g] = await call({ action: 'order_get', id: j.id, token: j.token }); ok(g.status === 'expired', 'ลูกค้าเห็นว่าหมดเวลา', g.status);
  const [s, k] = await call({ action: 'order_slip', id: j.id, token: j.token, slip }); ok(s === 200 && k.status === 'review', 'หมดเวลาแต่ของยังว่าง แนบสลิปได้', [s, k]); }
reset(); seed();
{ const [, j] = await call({ action: 'order_create', items: [{ id: 'A-001', n: 1 }], ...cust }); DB.tables.orders[0].expires_at = '2020-01-01T00:00:00Z';
  await call({ action: 'order_create', items: [{ id: 'A-001', n: 1 }], ...cust });
  const [s, k] = await call({ action: 'order_slip', id: j.id, token: j.token, slip }); ok(s === 409 && k.error === 'expired', 'หมดเวลาและมีคนจองต่อ → แนบสลิปไม่ได้ (บอกให้ทักร้าน)', [s, k]); }

// ---- ระบบปิด: ต้องใช้ PIN (โหมดทดสอบ) และไม่ตัดสต็อกจริง ----
reset(); seed(); DB.tables.settings[0].value.on = false;
{ const [s] = await call({ action: 'order_create', items: [{ id: 'A-001', n: 1 }], ...cust }); ok(s === 403, 'ระบบปิด ลูกค้าสั่งไม่ได้'); }
{ const [s, j] = await call({ action: 'order_create', items: [{ id: 'A-001', n: 1 }], ...cust }, PIN); ok(s === 200 && j.test === true, 'ระบบปิด แอดมินทดสอบได้ด้วย PIN');
  await call({ action: 'order_slip', id: j.id, token: j.token, slip }); await adm({ action: 'order_set', id: j.id, status: 'paid' });
  ok(DB.tables.items[0].status === 'ready' && !DB.tables.sales, 'ออเดอร์ทดสอบไม่ตัดสต็อกจริง', DB.tables.items[0].status); }
{ DB.tables.settings[0].value = { on: true, promptpay: '' }; const [s, j] = await call({ action: 'shop' }); ok(j.checkout.on === false, 'ไม่มีพร้อมเพย์ = ไม่เปิดปุ่มซื้อ', j.checkout); }

// ---- ตั้งค่าชำระเงิน ----
{ const [s, j] = await adm({ action: 'checkout_save', cfg: { on: true, promptpay: '12345', ship: 40, hold: 10 } }); ok(s === 400, 'เลขพร้อมเพย์ผิดรูปแบบ ปฏิเสธ'); }
{ const [s, j] = await adm({ action: 'checkout_save', cfg: { on: true, promptpay: '004-999-058-413-351', ship: '40', hold: 999 } }); ok(s === 200 && j.cfg.promptpay.length === 15 && j.cfg.hold === 60 && j.cfg.ship === 40, 'บันทึกได้ ตัดขีด จำกัดเวลาจอง', j.cfg); }

// ---- รีวิว ----
reset(); seed();
{ const [s] = await call({ action: 'review_add', name: 'น้อย', body: 'ผ้าสวยมากค่ะ', rating: 5, item_id: 'a-001' }); ok(s === 200, 'ลูกค้าส่งรีวิวได้');
  const [, j] = await call({ action: 'reviews' }); ok(j.reviews.length === 0, 'รีวิวใหม่ยังไม่ขึ้นเว็บ (รอแอดมิน)');
  ok(DB.tables.reviews[0].item_id === 'A-001', 'รหัสสินค้าแปลงเป็นตัวใหญ่', DB.tables.reviews[0].item_id); }
{ const [s] = await call({ action: 'review_add', name: 'บอท', body: 'spam spam', rating: 5, hp: 'x' }); ok(s === 200 && DB.tables.reviews.length === 1, 'กับดักบอท: ไม่บันทึก'); }
for (const [b, why] of [[{ name: 'น', body: 'ดีมากค่ะ', rating: 5 }, 'ชื่อสั้น'], [{ name: 'น้อย', body: 'ดี', rating: 5 }, 'ข้อความสั้น'], [{ name: 'น้อย', body: 'ดีมากค่ะ', rating: 6 }, 'ดาวเกิน 5'], [{ name: 'น้อย', body: 'ดีมากค่ะ', rating: 0 }, 'ไม่ให้ดาว']]) {
  const [s] = await call({ action: 'review_add', ...b }); ok(s === 400, 'รีวิวต้องปฏิเสธ: ' + why); }
{ const id = DB.tables.reviews[0].id; await adm({ action: 'review_set', id, status: 'ok', reply: 'ขอบคุณค่ะ' });
  const [, j] = await call({ action: 'reviews' }); ok(j.reviews.length === 1 && j.reviews[0].reply === 'ขอบคุณค่ะ', 'แอดมินอนุมัติ+ตอบ → ขึ้นเว็บ', j.reviews);
  ok(!('status' in j.reviews[0]), 'หน้าเว็บไม่ส่งข้อมูลภายใน');
  await adm({ action: 'review_set', id, status: 'hidden' }); const [, k] = await call({ action: 'reviews' }); ok(k.reviews.length === 0, 'ซ่อนรีวิวได้');
  await adm({ action: 'review_del', id }); ok(DB.tables.reviews.length === 0, 'ลบรีวิวได้'); }
{ for (let i = 0; i < 31; i++) DB.tables.reviews.push({ id: i + 1, name: 'x', body: 'xxxxx', rating: 5, status: 'pending', created_at: new Date().toISOString() });
  const [s] = await call({ action: 'review_add', name: 'น้อย', body: 'ผ้าสวยมากค่ะ', rating: 5 }); ok(s === 429, 'รีวิวถล่มเกิน 30/ชม. ถูกจำกัด', s); }

// ---- สถิติ ----
reset(); seed();
{ await call({ action: 'track', kind: 'view', key: 'A-001' }); await call({ action: 'track', kind: 'view', key: 'a-001' }); await call({ action: 'track', kind: 'search0', key: 'ลายลูกแก้ว' });
  const [s] = await call({ action: 'track', kind: 'hack', key: 'x' }); ok(s === 200 && !DB.tables.stats.some(r => r.kind === 'hack'), 'ชนิดสถิติแปลกๆ ไม่บันทึก');
  const [, j] = await adm({ action: 'stats', days: 7 }); const v = j.stats.find(r => r.kind === 'view');
  ok(v && v.n === 2, 'นับยอดดู (ตัวเล็กตัวใหญ่รวมกัน)', j.stats); ok(j.stats.some(r => r.kind === 'search0' && r.key === 'ลายลูกแก้ว'), 'เก็บคำค้นที่ไม่เจอ'); }
{ await call({ action: 'track', kind: 'view', key: 'x'.repeat(500) }); ok(DB.tables.stats.every(r => r.key.length <= 80), 'คำยาวเกินถูกตัด'); }

// ---- ของเดิม: ขาย/คืน ----
reset(); seed();
{ const [s, j] = await adm({ action: 'sell', id: 'A-002', n: 1 }); ok(s === 200 && j.left === 1, 'ขาย 1 จากชุด 2 เหลือ 1');
  const [s2, k] = await adm({ action: 'unsell', sale: j.sale.id }); ok(s2 === 200 && DB.tables.items[1].qty === 2, 'คืนสินค้ากลับไปรวมชุด', DB.tables.items[1]); }
{ const [s] = await adm({ action: 'sell', id: 'A-003', n: 1 }); ok(s === 409, 'ขายของที่ขายแล้วไม่ได้'); }
{ const [s] = await adm({ action: 'status', id: 'A-001', status: 'lost' }); ok(s === 400, 'สถานะสินค้าแปลกๆ ปฏิเสธ'); }
{ const [s, j] = await adm({ action: 'promo_save', promo: { name: 'x', mode: 'pct', items: [{ id: 'A-001', price: 500 }] } }); ok(s === 400 && j.error === 'price', 'โปรลดเกิน 70% ปฏิเสธ', j); }
{ const [s, j] = await adm({ action: 'promo_save', promo: { name: 'x', mode: 'pct', items: [{ id: 'A-001', price: 3500 }] } }); ok(s === 400, 'ราคาโปรสูงกว่าราคาเดิม ปฏิเสธ'); }
{ const [s, j] = await adm({ action: 'promo_save', promo: { name: 'ลด 10%', mode: 'pct', value: 10, items: [{ id: 'A-001', price: 2700 }] } }); ok(s === 200 && j.promo.id, 'สร้างโปรถูกต้องได้', j); }

console.log(`\nหลังบ้าน: ผ่าน ${pass} / ไม่ผ่าน ${fail}`);
for (const f of fails) console.log('  ✗ ' + f);
process.exit(fail ? 1 : 0);
