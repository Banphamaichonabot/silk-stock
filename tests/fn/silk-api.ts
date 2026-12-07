// silk-api: หลังบ้านเว็บคลังผ้า บ้านผ้าไหมชนบท
// ทุกคำสั่ง (ยกเว้น config) ต้องมี PIN ร้านใน header x-shop-pin
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const PIN = Deno.env.get("SHOP_PIN") ?? "";
const AI_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const BUCKET = "silk";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-shop-pin, apikey, authorization, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });

function pinOk(p: string | null) {
  if (!PIN || !p || p.length !== PIN.length) return false;
  let d = 0;
  for (let i = 0; i < PIN.length; i++) d |= PIN.charCodeAt(i) ^ p.charCodeAt(i);
  return d === 0;
}
const STATUS = ["ready", "reserved", "sold"];
const TEXT = ["price","color_main","color_sub","pattern","size","silk","tech","dye","origin","flaw","post","chat","category","subtype","detail"];
const PROMO_FLOOR = 0.3; // ราคาโปรต่ำสุด = 30% ของราคาเดิม (ลดได้ไม่เกิน 70%)
const cleanId = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 40);

function b64ToBytes(b64: string) {
  const s = atob(b64.replace(/^data:[^,]+,/, ""));
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
async function upload(id: string, kind: string, b64: string) {
  const bytes = b64ToBytes(b64);
  if (bytes.length > 6_000_000) throw new Error("รูปใหญ่เกินไป");
  const path = `${id}/${kind}-${Date.now()}.jpg`;
  const { error } = await sb.storage.from(BUCKET).upload(path, bytes, { contentType: "image/jpeg", upsert: true });
  if (error) throw error;
  return path;
}
async function removePaths(paths: (string | null | undefined)[]) {
  const p = paths.filter(Boolean) as string[];
  if (p.length) await sb.storage.from(BUCKET).remove(p);
}

async function askClaude(prompt: string, image?: string | string[], model = "claude-sonnet-5-5") {
  const content: unknown[] = [];
  for (const im of (Array.isArray(image) ? image : image ? [image] : [])) {
    if (im) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: im.replace(/^data:[^,]+,/, "") } });
  }
  content.push({ type: "text", text: prompt });
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": AI_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model, max_tokens: 800, messages: [{ role: "user", content }] }),
  });
  if (!r.ok) throw new Error("AI error " + r.status);
  const j = await r.json();
  const text = (j.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("");
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("AI ตอบไม่เป็น JSON");
  return JSON.parse(m[0]);
}


// ===== คำภาษาอังกฤษของชื่อลาย/สี สำหรับหน้าร้าน (ทับศัพท์อัตโนมัติด้วย AI แล้วเก็บไว้ใช้ซ้ำ) =====
const I18N_RULES = `แปลคำจากร้านผ้าไหมมัดหมี่ อ.ชนบท ขอนแก่น เป็นภาษาอังกฤษสำหรับหน้าเว็บ
กฎ:
- kind=pattern คือชื่อลายผ้า: ตัดคำว่า "ลาย" ข้างหน้าทิ้ง ชื่อเฉพาะให้เขียนทับศัพท์ตามหลักราชบัณฑิตยสถาน (RTGS) ไม่ใส่วรรณยุกต์ แยกคำให้อ่านง่าย ขึ้นต้นตัวใหญ่ทุกคำ
  คำบรรยายให้แปลความหมาย: ประยุกต์=Contemporary (ไว้ท้ายชื่อลาย), โบราณ=Classic, ผสม=&, มัดหมี่=Mudmee
  ตัวอย่าง: ลายจี่เพชร=Chi Phet, ลายนาคเชิงเทียนประยุกต์=Nak Choeng Thian Contemporary, จั๋วผสมลำน้ำพอง=Chua & Lam Nam Phong, ลายขอเจ้าฟ้า=Kho Chao Fa, ลายแคนแก่นคูน=Khaen Kaen Khun, ลายหางปลาวาฬ=Hang Pla Wan, ลายกงสาย=Kong Sai, ลายปีกหงส์=Pik Hong
- kind=color คือชื่อสีผ้า: แปลเป็นภาษาอังกฤษตัวเล็กทั้งหมด สั้นๆ เช่น ม่วงกะปิ=mauve, เขียวตอง=leaf green, ทองอ่อน=light gold, กรม=navy, ชา=tea brown, ม่วงแดง=plum red
- ห้ามใส่คำอธิบายเพิ่ม ตอบ JSON อย่างเดียว รูปแบบ {"items":[{"th":"...","en":"..."}]} ครบทุกคำที่ให้มาตามลำดับ`;
let i18nBusy = false;
async function i18nFill(terms: { th: string; kind: string }[]) {
  if (!AI_KEY || !terms.length || i18nBusy) return;
  i18nBusy = true;
  try {
    const list = terms.slice(0, 25);
    const r = await askClaude(I18N_RULES + "\n\nคำที่ต้องแปล:\n" + list.map((t) => `- kind=${t.kind} th=${t.th}`).join("\n"), undefined, "claude-haiku-5-5");
    const rows = (r.items ?? []).map((x: any) => ({ th: String(x.th ?? "").trim(), en: String(x.en ?? "").trim().slice(0, 80) }))
      .filter((x: any) => x.th && x.en && /^[A-Za-z0-9 &'().,\-]+$/.test(x.en) && list.some((t) => t.th === x.th))
      .map((x: any) => ({ ...x, kind: list.find((t) => t.th === x.th)!.kind }));
    if (rows.length) await sb.from("i18n_terms").upsert(rows, { onConflict: "th", ignoreDuplicates: true });
  } catch (e) { console.error("i18n", e); } finally { i18nBusy = false; }
}
async function i18nMap(items: any[]) {
  const want = new Map<string, string>();
  for (const it of items) { if (it.pattern) want.set(String(it.pattern).trim(), "pattern"); if (it.color_main) want.set(String(it.color_main).trim(), "color"); }
  if (!want.size) return {};
  const { data } = await sb.from("i18n_terms").select("th,en").in("th", [...want.keys()]);
  const map: Record<string, string> = {}; for (const r of data ?? []) map[r.th] = r.en;
  const miss = [...want].filter(([th]) => !map[th]).map(([th, kind]) => ({ th, kind }));
  if (miss.length) { const job = i18nFill(miss); try { (globalThis as any).EdgeRuntime?.waitUntil(job); } catch (_) { /* */ } }
  return map;
}

// คำสั่งอ่านป้าย (ใช้ข้อความเดียวกับลิงก์ Claude)
function readPrompt(hasTag: boolean, hint: string) {
  return `คุณช่วยร้านผ้าไหมอ่านป้ายที่ติดบนผ้า ป้ายเขียนด้วยมือ มีรหัสสินค้าและราคาเป็นบาท
${hasTag ? "รูปแรกเป็นผ้าทั้งผืน รูปที่สองเป็นป้ายถ่ายใกล้ๆ ให้อ่านรหัสและราคาจากรูปที่สองเป็นหลัก ใช้รูปแรกดูสีผ้า" : "รูปนี้เป็นผ้าที่มีป้ายติดอยู่ หาป้ายในรูปแล้วอ่านรหัสและราคา"}
${hint ? "ข้อมูลช่วยอ่าน: " + hint : ""}
กฎ:
- อ่านตามตัวอักษรที่เห็นจริง ห้ามเดาจากข้อมูลช่วยอ่าน ข้อมูลนั้นใช้ดูรูปแบบเท่านั้น
- ระวังตัวที่หน้าตาคล้ายกัน: 0/O/D, 1/I/7, 5/S, 8/B, 2/Z, 6/G, 4/9
- price เป็นตัวเลขล้วน ไม่มีจุลภาค ถ้ามีราคาถูกขีดฆ่า ให้ใช้ราคาที่ไม่ถูกขีดฆ่าและบอกใน note
- code_sure และ price_sure เป็น true เฉพาะเมื่อมั่นใจทุกตัวอักษร
- ถ้าไม่มั่นใจรหัส ให้ใส่ตัวเลือกที่เป็นไปได้อันดับสองใน code_alt
- ถ้าไม่เห็นป้ายหรืออ่านไม่ได้ ให้ใส่ null
- color_main และ color_sub คือสีหลักและสีรองของผ้า เป็นภาษาไทยสั้นๆ (เช่น แดงครั่ง, ทอง)
ตอบเป็น JSON อย่างเดียว: {"code":"A0123","price":2500,"code_sure":true,"price_sure":true,"code_alt":null,"color_main":"แดงครั่ง","color_sub":"ทอง","note":""}`;
}

const SHOP_COLS = "id,code,price,qty,category,subtype,detail,color_main,pattern,size,silk,tech,dye,suits,post,img_path,extra_paths,created_at";
const LIST_COLS = "id,code,price,qty,category,subtype,detail,color_main,color_sub,pattern,size,silk,tech,dye,origin,flaw,suits,post,chat,status,img_path,sale_path,raw_path,tag_path,extra_paths,created_at,updated_at";

// แม่แบบตัวอักษรที่ร้านสอนโมเดลอ่านป้าย (ใช้ร่วมกันทุกเครื่อง) เก็บล่าสุดไม่เกิน 12 แบบต่อตัวอักษร
const GLYPH_RE = /^[A-Z0-9]\d\.\d{2}[A-Za-z0-9+/]{64}$/;
function mergeGlyphs(old: unknown, add: unknown): string[] {
  const all = [...(Array.isArray(old) ? old : []), ...(Array.isArray(add) ? add.slice(0, 60) : [])].map(String).filter((g) => GLYPH_RE.test(g));
  const per: Record<string, number> = {}, keep: string[] = [];
  for (let i = all.length - 1; i >= 0; i--) { const c = all[i][0]; per[c] = (per[c] ?? 0) + 1; if (per[c] <= 12 && !keep.includes(all[i])) keep.unshift(all[i]); }
  return keep;
}

// สีที่ร้านเลือกจริงเทียบกับสีที่อ่านได้จากรูป (L,a,b|ชื่อสี) เก็บล่าสุดไม่เกิน 25 ต่อสี
const COLOR_RE = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?\|.{1,30}$/;
function mergeColors(old: unknown, add: unknown): string[] {
  const all = [...(Array.isArray(old) ? old : []), ...(Array.isArray(add) ? add.slice(0, 50) : [])].map(String).filter((g) => COLOR_RE.test(g));
  const per: Record<string, number> = {}, keep: string[] = [];
  for (let i = all.length - 1; i >= 0; i--) { const n = all[i].split("|")[1]; per[n] = (per[n] ?? 0) + 1; if (per[n] <= 25) keep.unshift(all[i]); }
  return keep.slice(-900);
}

// ย้ายรูปที่ลิงก์ Claude ส่งมาทางฐานข้อมูล (img_inbox) ไปเก็บใน Storage
async function migrateInbox() {
  let moved = 0;
  for (let round = 0; round < 10; round++) {
    const { data: rows } = await sb.from("img_inbox").select("id").order("id").limit(5);
    if (!rows || !rows.length) break;
    for (const { id } of rows) {
      const { data: got } = await sb.from("img_inbox").delete().eq("id", id).select();
      const row = got?.[0];
      if (!row) continue; // อีกตัวหยิบไปแล้ว
      try {
        const { data: item } = await sb.from("items").select("img_path,sale_path,extra_paths").eq("id", row.item_id).maybeSingle();
        if (!item) continue;
        const path = await upload(row.item_id, row.kind === "extra" ? "extra" + row.id : row.kind, row.data);
        if (row.kind === "extra") {
          const ex = [...(item.extra_paths ?? []), path];
          await sb.from("items").update({ extra_paths: ex.slice(0, 5) }).eq("id", row.item_id);
          await removePaths(ex.slice(5));
        } else {
          const col = row.kind === "orig" ? "img_path" : "sale_path";
          await sb.from("items").update({ [col]: path }).eq("id", row.item_id);
          await removePaths([item[col]]);
        }
        moved++;
      } catch (e) {
        console.error("migrate", e);
        await sb.from("img_inbox").insert({ item_id: row.item_id, kind: row.kind, data: row.data });
      }
    }
  }
  return moved;
}


/* ---------- หน้าร้าน: ราคาโปร / ออเดอร์ / รีวิว / สถิติ ---------- */
const SLIP_KEY = Deno.env.get("SLIPOK_KEY") ?? "";
const SLIP_BRANCH = Deno.env.get("SLIPOK_BRANCH") ?? "";
async function salePrices() {
  const now = new Date().toISOString();
  const { data: pr } = await sb.from("promos").select("name,ends_at,items").eq("active", true).lte("starts_at", now).or(`ends_at.is.null,ends_at.gt.${now}`);
  const best: Record<string, { price: number; name: string; ends: string | null }> = {};
  for (const p of pr ?? []) for (const x of (p.items ?? []) as { id: string; price: number }[]) {
    const v = Math.round(Number(x.price) || 0);
    if (v > 0 && (!best[x.id] || v < best[x.id].price)) best[x.id] = { price: v, name: p.name, ends: p.ends_at };
  }
  return best;
}
// ราคาที่ลูกค้าต้องจ่ายจริง (คิดที่เซิร์ฟเวอร์เท่านั้น)
function finalPrice(it: Record<string, unknown>, best: Record<string, { price: number }>) {
  const o = Number(it.price) || 0, b = best[String(it.id)];
  return b && b.price < o && b.price >= Math.ceil(o * PROMO_FLOOR) ? b.price : o;
}
async function checkoutCfg() {
  const { data } = await sb.from("settings").select("value").eq("key", "checkout").maybeSingle();
  const v = (data?.value ?? {}) as Record<string, unknown>;
  return { on: !!v.on, ship: Math.max(0, Math.round(Number(v.ship) || 0)), hold: Math.min(60, Math.max(5, Math.round(Number(v.hold) || 15))), promptpay: String(v.promptpay ?? "").replace(/\D/g, "") };
}
// จำนวนที่ติดจองในออเดอร์ที่ยังไม่หมดเวลา/รอตรวจสลิป
async function heldQty(exceptId = "") {
  const now = new Date().toISOString();
  const { data } = await sb.from("orders").select("id,items,status,expires_at").in("status", ["pending", "review"]);
  const held: Record<string, number> = {};
  for (const o of data ?? []) {
    if (o.id === exceptId) continue;
    if (o.status === "pending" && o.expires_at && o.expires_at < now) continue;
    for (const x of (o.items ?? []) as { id: string; n: number }[]) held[x.id] = (held[x.id] ?? 0) + (Number(x.n) || 0);
  }
  return held;
}
// ผืนที่ลูกค้าเว็บจองอยู่: id -> ออเดอร์ที่จอง (รอโอนที่ยังไม่หมดเวลา / รอตรวจสลิป)
async function webHolds() {
  const now = new Date().toISOString();
  const { data } = await sb.from("orders").select("id,items,status,expires_at").in("status", ["pending", "review"]);
  const m: Record<string, { n: number; orders: { id: string; status: string; until: string }[] }> = {};
  for (const o of data ?? []) {
    if (o.status === "pending" && o.expires_at < now) continue;
    for (const x of (o.items ?? []) as { id: string; n: number }[]) {
      const h = (m[x.id] ??= { n: 0, orders: [] });
      h.n += Number(x.n) || 0; h.orders.push({ id: o.id, status: o.status, until: o.expires_at });
    }
  }
  return m;
}
// ปล่อยผืนที่ติดจองเว็บ: ยกเลิกออเดอร์รอโอน แต่ถ้าลูกค้าแนบสลิปแล้วจะไม่ยอม (ต้องไปตรวจก่อน)
async function releaseHolds(id: string) {
  const h = (await webHolds())[id];
  if (!h) return { ok: true, cancelled: [] as string[] };
  const paid = h.orders.filter((o) => o.status === "review").map((o) => o.id);
  if (paid.length) return { ok: false, paid };
  const ids = h.orders.map((o) => o.id);
  await sb.from("orders").update({ status: "cancelled" }).in("id", ids).eq("status", "pending");
  return { ok: true, cancelled: ids };
}
async function sellItem(id: string, n: number, price: number) {
  const { data: it } = await sb.from("items").select("qty,status").eq("id", id).maybeSingle();
  if (!it || it.status === "sold") return false;
  const left = Math.max(0, (Number(it.qty) || 1) - n);
  await sb.from("items").update(left > 0 ? { qty: left, updated_at: new Date().toISOString() } : { status: "sold", updated_at: new Date().toISOString() }).eq("id", id);
  await sb.from("sales").insert({ item_id: id, n: Math.min(n, Number(it.qty) || 1), price });
  return true;
}
async function markPaid(o: Record<string, any>, amount: number | null, ref: string | null) {
  const { data: upd } = await sb.from("orders").update({ status: "paid", paid_amount: amount, slip_ref: ref, paid_at: new Date().toISOString() }).eq("id", o.id).in("status", ["pending", "review"]).select();
  if (!upd || !upd.length) return; // จ่ายไปแล้ว (กันตัดสต็อกซ้ำ)
  if (!o.test) for (const x of o.items as { id: string; n: number; price: number }[]) await sellItem(x.id, x.n, x.price);
}
const rnd = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const pubOrder = (o: Record<string, any>) => ({ id: o.id, items: o.items, total: o.total, ship: o.ship, name: o.name, status: o.status === "pending" && o.expires_at < new Date().toISOString() ? "expired" : o.status, expires_at: o.expires_at, tracking: o.tracking, created_at: o.created_at, test: o.test });
const clip = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);

async function publicAction(action: string, body: Record<string, any>, req: Request): Promise<Response | null> {
  switch (action) {
    case "track": {
      const kind = String(body.kind ?? "");
      if (!["view", "search", "search0", "cart", "chat"].includes(kind)) return out({ ok: false });
      const key = clip(body.key, 80).toLowerCase();
      if (key) await sb.rpc("stat_add", { k: kind, kk: key });
      return out({ ok: true });
    }
    case "reviews": {
      const { data } = await sb.from("reviews").select("id,name,body,rating,item_id,reply,created_at").eq("status", "ok").order("created_at", { ascending: false }).limit(60);
      return out({ reviews: data ?? [] });
    }
    case "review_add": {
      if (body.hp) return out({ ok: true }); // กับดักบอท
      const name = clip(body.name, 40), text = clip(body.body, 600), rating = Math.round(Number(body.rating) || 0);
      if (name.length < 2 || text.length < 5 || rating < 1 || rating > 5) return out({ error: "invalid" }, 400);
      const since = new Date(Date.now() - 3600e3).toISOString();
      const { count } = await sb.from("reviews").select("id", { count: "exact", head: true }).gte("created_at", since);
      if ((count ?? 0) > 30) return out({ error: "busy" }, 429);
      await sb.from("reviews").insert({ name, body: text, rating, item_id: cleanId(body.item_id) || null });
      return out({ ok: true });
    }
    case "order_create": {
      const cfg = await checkoutCfg(), test = !cfg.on;
      if (test && !pinOk(req.headers.get("x-shop-pin"))) return out({ error: "closed" }, 403);
      if (!cfg.promptpay) return out({ error: "nopay" }, 503);
      const want = (Array.isArray(body.items) ? body.items : []).slice(0, 30).map((x: any) => ({ id: cleanId(x?.id), n: Math.max(1, Math.min(20, Math.round(Number(x?.n) || 1))) })).filter((x: any) => x.id);
      const name = clip(body.name, 80), phone = clip(body.phone, 20).replace(/[^\d+]/g, ""), addr = clip(body.addr, 400), note = clip(body.note, 300);
      if (!want.length || name.length < 2 || !/^0[689]\d{8}$/.test(phone) || addr.length < 10 || !/\b\d{5}$/.test(addr)) return out({ error: "invalid" }, 400);
      const { data: rows } = await sb.from("items").select("id,code,price,qty,status,pattern,color_main,category").in("id", want.map((x: any) => x.id));
      const best = await salePrices(), held = await heldQty();
      const lines = [], short = [];
      for (const w of want) {
        const it = (rows ?? []).find((r: any) => r.id === w.id);
        const left = it && it.status === "ready" ? (Number(it.qty) || 1) - (held[w.id] ?? 0) : 0;
        if (left < w.n) { short.push({ id: w.id, left: Math.max(0, left) }); continue; }
        const price = finalPrice(it, best);
        if (price <= 0) { short.push({ id: w.id, left: 0 }); continue; }
        lines.push({ id: w.id, n: w.n, price, name: [it.pattern, it.color_main].filter(Boolean).join(" ") || it.id });
      }
      if (short.length) return out({ error: "stock", short }, 409);
      const sub = lines.reduce((a, x) => a + x.price * x.n, 0), total = sub + cfg.ship;
      const d = new Date(Date.now() + 7 * 3600e3), id = "W" + d.toISOString().slice(2, 10).replace(/-/g, "") + rnd(2).toUpperCase();
      const o = { id, token: rnd(12), items: lines, total, ship: cfg.ship, name, phone, addr, note, expires_at: new Date(Date.now() + cfg.hold * 60e3).toISOString(), test };
      const { error } = await sb.from("orders").insert(o);
      if (error) throw error;
      return out({ ...pubOrder(o), token: o.token, promptpay: cfg.promptpay });
    }
    case "order_get": {
      const { data: o } = await sb.from("orders").select("*").eq("id", clip(body.id, 20)).maybeSingle();
      if (!o || o.token !== String(body.token ?? "")) return out({ error: "notfound" }, 404);
      const cfg = await checkoutCfg();
      return out({ ...pubOrder(o), promptpay: o.status === "pending" ? cfg.promptpay : "" });
    }
    case "order_slip": {
      const { data: o } = await sb.from("orders").select("*").eq("id", clip(body.id, 20)).maybeSingle();
      if (!o || o.token !== String(body.token ?? "")) return out({ error: "notfound" }, 404);
      const wasCancelled = o.status === "cancelled";
      if (o.status !== "pending" && !wasCancelled) return out({ ...pubOrder(o) });
      // หมดเวลาจองแล้ว: รับสลิปได้ถ้าของยังว่าง
      if (!wasCancelled && o.expires_at < new Date().toISOString()) {
        const held = await heldQty(o.id);
        const { data: rows } = await sb.from("items").select("id,qty,status").in("id", o.items.map((x: any) => x.id));
        for (const x of o.items) { const it = (rows ?? []).find((r: any) => r.id === x.id); if (!it || it.status !== "ready" || (Number(it.qty) || 1) - (held[x.id] ?? 0) < x.n) return out({ error: "expired" }, 409); }
      }
      if (!body.slip) return out({ error: "invalid" }, 400);
      const bytes = b64ToBytes(String(body.slip));
      if (bytes.length > 4_000_000) return out({ error: "big" }, 400);
      const path = `${o.id}/slip-${Date.now()}.jpg`;
      let up = await sb.storage.from("slips").upload(path, bytes, { contentType: "image/jpeg", upsert: true });
      if (up.error) { await sb.storage.createBucket("slips", { public: false }); up = await sb.storage.from("slips").upload(path, bytes, { contentType: "image/jpeg", upsert: true }); }
      if (up.error) throw up.error;
      await sb.from("orders").update({ slip_path: path }).eq("id", o.id);
      if (wasCancelled) { // ร้านยกเลิกไปแล้วแต่ลูกค้าโอนมา: ให้แอดมินตรวจและคืนเงินหรือขายให้
        await sb.from("orders").update({ status: "review", note: ((o.note ? o.note + " | " : "") + "ร้านยกเลิกจองแล้ว แต่ลูกค้าแนบสลิปมา ตรวจยอดแล้วคืนเงินหรือขายให้").slice(0, 300) }).eq("id", o.id);
        return out({ ...pubOrder({ ...o, status: "review" }), note: "cancelled" });
      }
      if (!SLIP_KEY || !SLIP_BRANCH) { // ยังไม่ได้ต่อระบบตรวจสลิป: ส่งให้แอดมินตรวจเอง
        await sb.from("orders").update({ status: "review" }).eq("id", o.id);
        return out({ ...pubOrder({ ...o, status: "review" }), note: "manual" });
      }
      try {
        const fd = new FormData();
        fd.append("files", new Blob([bytes], { type: "image/jpeg" }), "slip.jpg");
        fd.append("log", "true");
        fd.append("amount", String(o.total));
        const r = await fetch(`https://api.slipok.com/api/line/apikey/${SLIP_BRANCH}`, { method: "POST", headers: { "x-authorization": SLIP_KEY }, body: fd });
        const j = await r.json().catch(() => ({}));
        const d = j?.data ?? {}, amt = Number(d.amount) || 0, ref = String(d.transRef ?? "") || null;
        if (r.ok && j.success && d.success && amt >= o.total && ref) {
          const { data: dup } = await sb.from("orders").select("id").eq("slip_ref", ref).maybeSingle();
          if (dup && dup.id !== o.id) return out({ error: "dup" }, 409);
          await markPaid(o, amt, ref);
          return out({ ...pubOrder({ ...o, status: "paid" }) });
        }
        // ตรวจไม่ผ่านชัดเจน (ยอดไม่ตรง/สลิปซ้ำ/สลิปปลอม) หรือระบบตรวจมีปัญหา: ให้แอดมินดูต่อ
        await sb.from("orders").update({ status: "review" }).eq("id", o.id);
        return out({ ...pubOrder({ ...o, status: "review" }), note: amt && amt < o.total ? "amount" : "check" });
      } catch (e) {
        console.error("slip", e);
        await sb.from("orders").update({ status: "review" }).eq("id", o.id);
        return out({ ...pubOrder({ ...o, status: "review" }), note: "check" });
      }
    }
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "method" }, 405);
  let body: Record<string, any> = {};
  try { body = await req.json(); } catch { return out({ error: "bad json" }, 400); }
  const action = String(body.action ?? "");

  if (action === "config") return out({ ai: !!AI_KEY, pinSet: !!PIN });
  // ไม่ต้องใช้ PIN: ทำได้แค่ย้ายรูปที่อยู่ในช่องรับรูปแล้วเท่านั้น
  if (action === "migrate") return out({ moved: await migrateInbox() });
  // หน้าร้านสาธารณะ: ไม่ต้องใช้ PIN อ่านได้อย่างเดียว เฉพาะผ้าที่พร้อมขาย และเฉพาะข้อมูลที่ลูกค้าควรเห็น
  if (action === "shop") {
    const { data, error } = await sb.from("items").select(SHOP_COLS).eq("status", "ready").order("created_at", { ascending: false }).limit(500);
    if (error) return out({ error: "db" }, 500);
    const { data: st } = await sb.from("settings").select("value").eq("key", "shop").maybeSingle();
    // โปรโมชั่นที่กำลังใช้: ใส่ราคาโปรให้สินค้า (ซ้อนหลายโปรเอาราคาต่ำสุด)
    const best = await salePrices(), cfg = await checkoutCfg(), held = await heldQty();
    const items = (data ?? []).filter((it: any) => (Number(it.qty) || 1) - (held[it.id] ?? 0) > 0).map((it: Record<string, unknown>) => { const b = best[String(it.id)], f = finalPrice(it, best); return b && f < (Number(it.price) || 0) ? { ...it, sale_price: f, sale_name: b.name, sale_ends: b.ends } : it; });
    let i18n: Record<string, string> = {}; try { i18n = await i18nMap(items); } catch (_) { /* */ }
    return out({ items, i18n, shop: st?.value ?? {}, checkout: { on: cfg.on && !!cfg.promptpay, ship: cfg.ship, hold: cfg.hold } });
  }
  try { const pr = await publicAction(action, body, req); if (pr) return pr; } catch (e) { console.error(e); return out({ error: "server" }, 500); }
  if (action === "ping") { await sb.from("settings").select("key").limit(1); return out({ ok: true, t: Date.now() }); }

  if (!pinOk(req.headers.get("x-shop-pin"))) {
    await new Promise((r) => setTimeout(r, 800));
    return out({ error: "pin" }, 401);
  }

  try {
    switch (action) {
      case "i18n_list": { const { data } = await sb.from("i18n_terms").select("*").order("created_at", { ascending: false }).limit(500); return out({ terms: data ?? [] }); }
      case "i18n_set": { const th = clip(body.th, 80), en = clip(body.en, 80); if (!th) return out({ error: "bad" }, 400);
        if (!en) { await sb.from("i18n_terms").delete().eq("th", th); return out({ ok: true }); }
        await sb.from("i18n_terms").upsert({ th, en, kind: body.kind === "color" ? "color" : "pattern", manual: true }, { onConflict: "th" }); return out({ ok: true }); }
      case "orders": {
        const { data } = await sb.from("orders").select("*").order("created_at", { ascending: false }).limit(200);
        const now = new Date().toISOString();
        const rows = await Promise.all((data ?? []).map(async (o: any) => ({ ...o, token: undefined, status: o.status === "pending" && o.expires_at < now ? "expired" : o.status,
          slip_url: o.slip_path ? (await sb.storage.from("slips").createSignedUrl(o.slip_path, 3600)).data?.signedUrl ?? null : null })));
        return out({ orders: rows });
      }
      case "order_set": {
        const { data: o } = await sb.from("orders").select("*").eq("id", clip(body.id, 20)).maybeSingle();
        if (!o) return out({ error: "notfound" }, 404);
        const st = String(body.status ?? "");
        if (st === "paid") { await markPaid(o, o.paid_amount ?? o.total, o.slip_ref); return out({ ok: true }); }
        if (!["vrich", "shipped", "cancelled", "review"].includes(st) && body.tracking === undefined) return out({ error: "status" }, 400);
        const upd: Record<string, unknown> = {};
        if (st) upd.status = st;
        if (body.tracking !== undefined) upd.tracking = clip(body.tracking, 60);
        await sb.from("orders").update(upd).eq("id", o.id);
        return out({ ok: true });
      }
      case "checkout_get": return out({ cfg: await checkoutCfg() });
      case "checkout_save": {
        const c = body.cfg ?? {};
        const v = { on: !!c.on, ship: Math.max(0, Math.round(Number(c.ship) || 0)), hold: Math.min(60, Math.max(5, Math.round(Number(c.hold) || 15))), promptpay: String(c.promptpay ?? "").replace(/\D/g, "").slice(0, 15) };
        if (v.on && ![10, 13, 15].includes(v.promptpay.length)) return out({ error: "promptpay" }, 400);
        await sb.from("settings").upsert({ key: "checkout", value: v });
        return out({ ok: true, cfg: v });
      }
      case "reviews_admin": {
        const { data } = await sb.from("reviews").select("*").order("created_at", { ascending: false }).limit(300);
        return out({ reviews: data ?? [] });
      }
      case "review_set": {
        const upd: Record<string, unknown> = {};
        if (["ok", "hidden", "pending"].includes(String(body.status))) upd.status = body.status;
        if (body.reply !== undefined) upd.reply = clip(body.reply, 400) || null;
        await sb.from("reviews").update(upd).eq("id", Number(body.id) || 0);
        return out({ ok: true });
      }
      case "review_del": {
        await sb.from("reviews").delete().eq("id", Number(body.id) || 0);
        return out({ ok: true });
      }
      case "stats": {
        const days = Math.min(365, Math.max(1, Number(body.days) || 30));
        const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
        const { data } = await sb.from("stats").select("day,kind,key,n").gte("day", since).limit(20000);
        return out({ stats: data ?? [] });
      }
      case "login":
        return out({ ok: true, ai: !!AI_KEY });

      case "list": {
        await migrateInbox();
        const { data, error } = await sb.from("items").select(LIST_COLS).order("created_at", { ascending: false }).limit(2000);
        if (error) throw error;
        const { data: st } = await sb.from("settings").select("key,value").in("key", ["patterns", "glyphs", "colors"]);
        const sv = (k: string) => st?.find((r) => r.key === k)?.value ?? null;
        const { data: sales } = await sb.from("sales").select("*").order("created_at", { ascending: false }).limit(1000);
        const holds = await webHolds();
        for (const it of (data ?? []) as any[]) { const h = holds[it.id]; if (!h) continue; it.web_hold = h; if (it.status === "ready" && (Number(it.qty) || 1) - h.n <= 0) { it.status = "reserved"; it.web_virtual = true; } }
        return out({ items: data, patterns: sv("patterns"), glyphs: sv("glyphs") ?? [], colors: sv("colors") ?? [], sales: sales ?? [] });
      }

      case "save": {
        const it = body.item ?? {};
        const id = cleanId(it.code);
        if (!id) return out({ error: "ต้องมีรหัส" }, 400);
        const oldId = body.oldId ? cleanId(body.oldId) : null;
        const { data: clash } = await sb.from("items").select("id").eq("id", id).maybeSingle();
        if (clash && clash.id !== oldId) return out({ error: "dup" }, 409);
        const old = oldId ? (await sb.from("items").select("*").eq("id", oldId).maybeSingle()).data : null;

        const rec: Record<string, unknown> = { id, code: id, updated_at: new Date().toISOString() };
        for (const k of TEXT) rec[k] = k === "price" ? Math.max(0, Math.round(Number(it.price) || 0)) : String(it[k] ?? "").slice(0, 3000);
        if (typeof body.thumb === "string" && body.thumb.length < 120000) rec.thumb = body.thumb.replace(/^data:[^,]+,/, "");
        rec.qty = Math.min(20, Math.max(1, Math.round(Number(it.qty) || 1)));
        rec.suits = Array.isArray(it.suits) ? it.suits.map(String).slice(0, 10) : [];
        rec.status = old?.status ?? "ready";
        if (old) rec.created_at = old.created_at;
        rec.img_path = body.image ? await upload(id, "orig", body.image) : old?.img_path ?? null;
        rec.sale_path = body.sale ? await upload(id, "sale", body.sale) : old?.sale_path ?? null;
        if (!rec.img_path) return out({ error: "ต้องมีรูป" }, 400);
        // รูปผ้าเปล่า (ไม่มีกรอบป้าย) และรูปป้าย เก็บแยกไว้ ใช้ถ่ายใหม่ทีละรูปภายหลัง
        rec.raw_path = body.raw ? await upload(id, "raw", body.raw) : (body.image && !body.keepRaw ? null : old?.raw_path ?? null);
        rec.tag_path = body.tagimg ? await upload(id, "tag", body.tagimg) : (body.image && !body.keepTag ? null : old?.tag_path ?? null);
        // รูปเพิ่มเติม (สูงสุด 5 รูป ต่อจากรูปหลัก)
        const oldEx: string[] = old?.extra_paths ?? [];
        const keep = Array.isArray(body.keepExtras) ? body.keepExtras.filter((p: string) => oldEx.includes(p)) : oldEx;
        const newEx: string[] = [];
        if (Array.isArray(body.extras)) {
          for (const [i, b64] of body.extras.slice(0, Math.max(0, 5 - keep.length)).entries()) newEx.push(await upload(id, "extra" + i, String(b64)));
        }
        rec.extra_paths = [...keep, ...newEx].slice(0, 5);

        const { error } = await sb.from("items").upsert(rec);
        if (error) throw error;
        if (old) {
          const drop = [];
          if (old.img_path !== rec.img_path) drop.push(old.img_path);
          if (old.sale_path !== rec.sale_path) drop.push(old.sale_path);
          if (old.raw_path && old.raw_path !== rec.raw_path) drop.push(old.raw_path);
          if (old.tag_path && old.tag_path !== rec.tag_path) drop.push(old.tag_path);
          for (const p of oldEx) if (!(rec.extra_paths as string[]).includes(p)) drop.push(p);
          await removePaths(drop);
          if (oldId !== id) { await sb.from("items").delete().eq("id", oldId); await sb.from("cat_examples").update({ item_id: id }).eq("item_id", oldId); }
        }
        delete rec.thumb;
        return out({ ok: true, item: rec });
      }

      case "status": {
        const st = String(body.status);
        if (!STATUS.includes(st)) return out({ error: "status" }, 400);
        let cancelled: string[] = [];
        if (st !== "reserved") { const r = await releaseHolds(cleanId(body.id)); if (!r.ok) return out({ error: "webpaid", orders: r.paid }, 409); cancelled = r.cancelled; }
        const { error } = await sb.from("items").update({ status: st, updated_at: new Date().toISOString() }).eq("id", cleanId(body.id));
        if (error) throw error;
        return out({ ok: true, cancelled });
      }

      // ขายบางผืนจากชุด: ลดจำนวนคงเหลือ ถ้าขายหมดค่อยเปลี่ยนเป็นขายแล้ว
      case "sell": {
        const id = cleanId(body.id);
        const n = Math.max(1, Math.min(20, Math.round(Number(body.n) || 1)));
        const { data: it, error: e1 } = await sb.from("items").select("qty,status,price").eq("id", id).maybeSingle();
        if (e1) throw e1;
        if (!it) return out({ error: "notfound" }, 404);
        if (it.status === "sold") return out({ error: "sold" }, 409);
        const hold = (await webHolds())[id];
        if (hold && (Number(it.qty) || 1) - n < hold.n) { const rel = await releaseHolds(id); if (!rel.ok) return out({ error: "webpaid", orders: rel.paid }, 409); }
        const left = Math.max(0, (Number(it.qty) || 1) - n);
        const upd = left > 0 ? { qty: left, updated_at: new Date().toISOString() } : { status: "sold", updated_at: new Date().toISOString() };
        const { error } = await sb.from("items").update(upd).eq("id", id);
        if (error) throw error;
        // บันทึกรายการขาย (ไว้ดูในหน้าขายแล้ว และกดคืนได้)
        const sold = Math.min(n, Number(it.qty) || 1);
        const { data: sale } = await sb.from("sales").insert({ item_id: id, n: sold, price: Math.round(Number(body.price) || Number(it.price) || 0) }).select().single();
        return out({ ok: true, left, status: left > 0 ? it.status : "sold", sale });
      }

      // คืนสินค้า: เอาจำนวนกลับไปรวมกับรายการเดิม แล้วลบรายการขาย
      case "unsell": {
        const sid = Number(body.sale) || 0;
        const { data: sale } = await sb.from("sales").select("*").eq("id", sid).maybeSingle();
        if (!sale) return out({ error: "notfound" }, 404);
        const { data: it } = await sb.from("items").select("qty,status").eq("id", sale.item_id).maybeSingle();
        if (!it) return out({ error: "สินค้านี้ถูกลบจากคลังแล้ว" }, 404);
        const upd = it.status === "sold" ? { status: "ready", qty: sale.n } : { qty: Math.min(20, (Number(it.qty) || 1) + sale.n) };
        const { error } = await sb.from("items").update({ ...upd, updated_at: new Date().toISOString() }).eq("id", sale.item_id);
        if (error) throw error;
        await sb.from("sales").delete().eq("id", sid);
        return out({ ok: true, item_id: sale.item_id, ...upd });
      }

      case "delete": {
        const id = cleanId(body.id);
        const { data: old } = await sb.from("items").select("img_path,sale_path,raw_path,tag_path,extra_paths").eq("id", id).maybeSingle();
        const { error } = await sb.from("items").delete().eq("id", id);
        if (error) throw error;
        if (old) await removePaths([old.img_path, old.sale_path, old.raw_path, old.tag_path, ...(old.extra_paths ?? [])]);
        await sb.from("cat_examples").delete().eq("item_id", id);
        await sb.from("sales").delete().eq("item_id", id);
        return out({ ok: true });
      }

      case "glyphs": {
        const { data: g } = await sb.from("settings").select("value").eq("key", "glyphs").maybeSingle();
        const list = mergeGlyphs(g?.value, body.add);
        const { error } = await sb.from("settings").upsert({ key: "glyphs", value: list });
        if (error) throw error;
        return out({ ok: true, glyphs: list });
      }

      case "colors": {
        const { data: g } = await sb.from("settings").select("value").eq("key", "colors").maybeSingle();
        const list = mergeColors(g?.value, body.add);
        const { error } = await sb.from("settings").upsert({ key: "colors", value: list });
        if (error) throw error;
        return out({ ok: true, colors: list });
      }

      case "tagpeek":
      case "tagreserve": {
        const m = /^([A-Za-z]{1,3}-?)(\d{1,6})$/.exec(String(body.start ?? "").trim().toUpperCase());
        if (!m) return out({ error: "code" }, 400);
        const prefix = m[1], width = m[2].length, start = Number(m[2]);
        if (action === "tagpeek") {
          const { data, error } = await sb.rpc("tag_peek", { p_prefix: prefix, p_width: width });
          if (error) throw error;
          return out(data);
        }
        const n = Math.max(1, Math.min(200, Number(body.n) || 1));
        const { data, error } = await sb.rpc("tag_reserve", { p_prefix: prefix, p_width: width, p_start: start, p_n: n, p_price: Number(body.price) || 0 });
        if (error) throw error;
        return out(data);
      }

      case "patemb_add": {
        const pat = String(body.pattern ?? "").trim().slice(0, 60);
        const emb = String(body.emb ?? "");
        if (!pat || !/^[A-Za-z0-9+/=]{100,4000}$/.test(emb)) return out({ error: "bad" }, 400);
        const item = body.item ? cleanId(body.item) : null;
        if (item) await sb.from("pattern_examples").delete().eq("item_id", item);
        const { error } = await sb.from("pattern_examples").insert({ item_id: item, pattern: pat, emb, model: String(body.model ?? "").slice(0, 20), approved: false });
        if (error) throw error;
        return out({ ok: true });
      }

      // ความจำหมวดสินค้า: ลักษณะรูปของสินค้าที่บันทึกแล้ว ผูกกับสินค้า (ลบสินค้า = ลบความจำ)
      case "catemb_add": {
        const item = cleanId(body.item);
        const cat = String(body.category ?? "").trim().slice(0, 30);
        const emb = String(body.emb ?? "");
        if (!item || !cat || !/^[A-Za-z0-9+/=]{100,4000}$/.test(emb)) return out({ error: "bad" }, 400);
        const { error } = await sb.from("cat_examples").upsert({ item_id: item, category: cat, subtype: String(body.subtype ?? "").slice(0, 40), emb, model: String(body.model ?? "").slice(0, 20) });
        if (error) throw error;
        return out({ ok: true });
      }

      case "catembs": {
        const { data, error } = await sb.from("cat_examples").select("item_id,category,subtype,emb,model").limit(5000);
        if (error) throw error;
        return out({ examples: data ?? [] });
      }

      case "patembs": {
        const { data, error } = await sb.from("pattern_examples").select("id,item_id,pattern,emb,model,approved,created_at").order("id", { ascending: false }).limit(3000);
        if (error) throw error;
        return out({ examples: data ?? [] });
      }

      case "patemb_rename": {
        const ids = (Array.isArray(body.ids) ? body.ids : []).map((x: unknown) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 500);
        const pat = String(body.pattern ?? "").trim().slice(0, 60);
        if (!ids.length || !pat) return out({ error: "bad" }, 400);
        const { error } = await sb.from("pattern_examples").update({ pattern: pat }).in("id", ids);
        if (error) throw error;
        return out({ ok: true, n: ids.length });
      }

      case "patemb_ok":
      case "patemb_del": {
        const ids = (Array.isArray(body.ids) ? body.ids : []).map((x: unknown) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 500);
        if (!ids.length) return out({ ok: true, n: 0 });
        const q = action === "patemb_ok"
          ? sb.from("pattern_examples").update({ approved: true }).in("id", ids)
          : sb.from("pattern_examples").delete().in("id", ids);
        const { error } = await q;
        if (error) throw error;
        return out({ ok: true, n: ids.length });
      }

      // โปรโมชั่น / ส่วนลด
      case "promos": {
        const { data, error } = await sb.from("promos").select("*").order("created_at", { ascending: false }).limit(200);
        if (error) throw error;
        return out({ promos: data ?? [] });
      }

      case "promo_save": {
        const p = body.promo ?? {};
        const mode = ["pct", "off", "price"].includes(p.mode) ? p.mode : "pct";
        const items = (Array.isArray(p.items) ? p.items : []).slice(0, 2000)
          .map((x: { id: unknown; price: unknown }) => ({ id: cleanId(x.id), price: Math.max(0, Math.round(Number(x.price) || 0)) }))
          .filter((x: { id: string; price: number }) => x.id && x.price > 0);
        if (!items.length) return out({ error: "ต้องเลือกสินค้าอย่างน้อย 1 ชิ้น" }, 400);
        // กันราคาผิดพลาด: ตรวจกับราคาจริงในคลังทุกชิ้น ราคาโปรต้องต่ำกว่าราคาเดิม และลดได้ไม่เกิน 70%
        const { data: base } = await sb.from("items").select("id,price").in("id", items.map((x: { id: string }) => x.id));
        const orig = new Map((base ?? []).map((r: { id: string; price: number }) => [r.id, Number(r.price) || 0]));
        const bad: string[] = [];
        for (const x of items as { id: string; price: number }[]) {
          const o = orig.get(x.id) ?? 0;
          if (!o) bad.push(`${x.id} ไม่มีในคลังหรือยังไม่มีราคา`);
          else if (x.price >= o) bad.push(`${x.id} ราคาโปร ${x.price} ไม่ต่ำกว่าราคาเดิม ${o}`);
          else if (x.price < Math.ceil(o * PROMO_FLOOR)) bad.push(`${x.id} ลดเกิน ${Math.round((1 - PROMO_FLOOR) * 100)}% (ราคาเดิม ${o} ต่ำสุดได้ ${Math.ceil(o * PROMO_FLOOR)})`);
        }
        if (bad.length) return out({ error: "price", bad }, 400);
        if (p.ends_at && new Date(p.ends_at) <= new Date(p.starts_at || Date.now())) return out({ error: "เวลาสิ้นสุดต้องหลังเวลาเริ่ม" }, 400);
        const rec: Record<string, unknown> = {
          name: String(p.name ?? "").trim().slice(0, 80) || "โปรโมชั่น", mode, value: Math.max(0, Number(p.value) || 0),
          starts_at: p.starts_at ? new Date(p.starts_at).toISOString() : new Date().toISOString(),
          ends_at: p.ends_at ? new Date(p.ends_at).toISOString() : null,
          active: p.active !== false, items, updated_at: new Date().toISOString(),
        };
        const id = Number(p.id) || 0;
        const q = id ? sb.from("promos").update(rec).eq("id", id).select().single() : sb.from("promos").insert(rec).select().single();
        const { data, error } = await q;
        if (error) throw error;
        return out({ ok: true, promo: data });
      }

      case "promo_del": {
        const { error } = await sb.from("promos").delete().eq("id", Number(body.id) || 0);
        if (error) throw error;
        return out({ ok: true });
      }

      case "patterns": {
        const list = Array.isArray(body.list) ? body.list.map((x: unknown) => String(x).slice(0, 60)).filter(Boolean).slice(0, 200) : [];
        const { error } = await sb.from("settings").upsert({ key: "patterns", value: list });
        if (error) throw error;
        return out({ ok: true });
      }

      case "ai": {
        if (!AI_KEY) return out({ error: "noai" }, 400);
        const task = String(body.task);
        if (task === "read") {
          const tag = body.tag ? String(body.tag) : "";
          const hint = String(body.hint ?? "").replace(/[`\n\r]/g, " ").slice(0, 300);
          return out(await askClaude(readPrompt(!!tag, hint), tag ? [String(body.image ?? ""), tag] : String(body.image ?? "")));
        }
        if (task === "cat") {
          return out(await askClaude(
            `รูปนี้เป็นสินค้าของร้านผ้าไหม (สินค้าทุกชิ้นทำจากไหมแท้) บอกว่าเป็นหมวดไหน ตอบ JSON อย่างเดียว
category: หนึ่งใน "ผ้าไหม" (ผ้าผืน ผ้าถุง ผ้าซิ่น ผ้าพันคอผืนยาวที่ยังไม่ได้ตัดเย็บ), "เสื้อผ้า" (เสื้อ กางเกง ชุด กระโปรง ที่ตัดเย็บแล้ว), "กระเป๋า", "ของที่ระลึก" (ดอกไม้ พวงกุญแจ เข็มกลัด ของชิ้นเล็ก)
subtype: ชนิดย่อยสั้นๆ ภาษาไทย เช่น เสื้อ กางเกง ชุด กระโปรง สะพายข้าง ถือ คลัตช์ เป้ กระเป๋าสตางค์ ดอกไม้ พวงกุญแจ เข็มกลัด หรือ "" ถ้าเป็นผ้าผืน
detail: ลักษณะที่เห็นได้ชัดจากรูป 1 ประโยคสั้น (เช่น แขนสั้น คอจีน, มีซิปบน สายยาว) หรือ "" ห้ามเดาสิ่งที่มองไม่เห็น
sure: true ถ้ามั่นใจ
รูปแบบ: {"category":"เสื้อผ้า","subtype":"เสื้อ","detail":"แขนสั้น คอจีน","sure":true}`, String(body.image ?? ""), "claude-haiku-5-5"));
        }
        if (task === "fill") {
          const o = body.opts ?? {};
          return out(await askClaude(
            `จากข้อความที่พนักงานร้านผ้าไหมพูด ให้แยกข้อมูลลงช่อง ตอบ JSON อย่างเดียว ช่องที่ไม่ได้พูดถึงให้เป็น null ห้ามเดา
ช่อง: pattern (ชื่อลาย ใช้ชื่อจากรายการนี้ถ้าตรงหรือใกล้เคียง: ${o.patterns} ถ้าไม่ตรงให้ใส่ตามที่พูด), silk (หนึ่งใน ${o.silk}), tech (หนึ่งใน ${o.tech}), dye (หนึ่งใน ${o.dye}), size (ข้อความ), color_main, color_sub, origin (ที่มาหรือช่างทอ), flaw, suits (array ที่เป็นสับเซตของ ${o.suits}), price (ตัวเลข)
ข้อความ: """${String(body.text ?? "").slice(0, 2000)}"""`, undefined, "claude-haiku-5-5"));
        }
        if (task === "gen") {
          return out(await askClaude(
            `คุณเป็นแอดมินร้าน "บ้านผ้าไหมชนบท" อ.ชนบท ขอนแก่น เขียนข้อความขายสินค้าชิ้นนี้ 2 แบบ จากข้อมูลด้านล่างเท่านั้น สินค้าทุกชิ้นของร้านทำจากไหมแท้ พูดถึงไหมแท้ได้
ใช้คำให้ตรงหมวด: ผ้าไหมเรียก "ผืน" เน้นลาย สี เทคนิคการทอ; เสื้อผ้าเรียก "ตัว/ชุด" เน้นไซซ์และทรง; กระเป๋าเรียก "ใบ" เน้นขนาดและการใช้งาน; ของที่ระลึกเรียก "ชิ้น" เน้นเป็นของฝาก
กฎ: ห้ามเติมข้อเท็จจริงที่ไม่มีในข้อมูล (ห้ามเดาขนาด วิธีซัก หรือความหมายลาย) ช่องที่เป็น null หรือว่างให้ข้ามไป
- post: ข้อความโพสต์ขาย 2-4 บรรทัด ภาษาสวยแต่เป็นธรรมชาติ อีโมจิได้ไม่เกิน 2 ตัว จบด้วยรหัสและราคา
- chat: คำตอบในแชทเวลาลูกค้าถามถึงผืนนี้ 1-2 ประโยคสั้นๆ เหมือนแม่ค้าพิมพ์ตอบเอง ลงท้ายค่ะ ไม่ต้องทักทาย ไม่ต้องขอบคุณ
ตอบ JSON อย่างเดียว: {"post":"...","chat":"..."}
ข้อมูล: ${JSON.stringify(body.info ?? {}).slice(0, 3000)}`));
        }
        return out({ error: "task" }, 400);
      }
    }
    return out({ error: "action" }, 400);
  } catch (e) {
    console.error(e);
    return out({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
