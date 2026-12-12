// silk-log: ประวัติของแต่ละผืนในคลัง (ลงเมื่อไหร่ จากเครื่องไหน แก้อะไร ขาย/คืน) เห็นเฉพาะหน้าคลัง ต้องใช้ PIN ร้าน
import { createClient } from "npm:@supabase/supabase-js@2";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const PIN = Deno.env.get("SHOP_PIN") ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, x-shop-pin, apikey, authorization, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const out = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
function pinOk(p: string | null) { if (!PIN || !p || p.length !== PIN.length) return false; let d = 0; for (let i = 0; i < PIN.length; i++) d |= PIN.charCodeAt(i) ^ p.charCodeAt(i); return d === 0; }
const cleanId = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 40);
const txt = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n);
const A = ["add", "edit", "status", "sell", "unsell", "promo", "del"];
const F = ["price", "qty", "category", "subtype", "detail", "color_main", "color_sub", "pattern", "size", "silk", "tech", "dye", "origin", "flaw", "suits", "post", "chat"];
function clean(e: any) {
  const a = String(e?.a ?? ""); if (!A.includes(a)) return null;
  const ev: Record<string, unknown> = { t: new Date().toISOString(), a, dev: txt(e.dev, 80) || "ไม่ทราบ" };
  if (Array.isArray(e.f)) { const f = e.f.map(String).filter((k: string) => F.includes(k)); if (f.length) ev.f = f; }
  if (Array.isArray(e.p)) ev.p = e.p.slice(0, 2).map((n: unknown) => Math.max(0, Math.round(Number(n) || 0)));
  if (e.img) ev.img = 1;
  if (e.from) ev.from = cleanId(e.from);
  if (e.to) ev.to = txt(e.to, 20);
  if (e.n) ev.n = Math.max(1, Math.min(20, Math.round(Number(e.n) || 1)));
  if (e.price != null) ev.price = Math.max(0, Math.round(Number(e.price) || 0));
  if (e.src) ev.src = txt(e.src, 20);
  if (e.shot) { const d = new Date(String(e.shot)); if (!isNaN(+d)) ev.shot = d.toISOString(); }
  return ev;
}
type Work = { id: string; img: string; th: string; w: number; h: number; cap: string; t: string };
// รายการผลงานเก็บใน settings key "works" (bucket รับเฉพาะไฟล์รูป)
async function wkList(): Promise<Work[]> {
  const { data } = await sb.from("settings").select("value").eq("key", "works").maybeSingle();
  return Array.isArray(data?.value) ? data!.value : [];
}
async function wkSave(l: Work[]) {
  const { error } = await sb.from("settings").upsert({ key: "works", value: l });
  return !error;
}
const b64 = (s: unknown) => { const m = String(s ?? "").replace(/^data:image\/\w+;base64,/, ""); if (!m || m.length > 4_000_000) return null; try { const u = Uint8Array.from(atob(m), (c) => c.charCodeAt(0)); return u.length > 100 && u[0] === 0xff && u[1] === 0xd8 ? u : null; } catch { return null; } };
const wid = (s: unknown) => String(s ?? "").replace(/[^a-z0-9]/g, "").slice(0, 20);
async function works(b: any) {
  let l = await wkList();
  if (b.action === "works") return out({ works: l });
  if (b.action === "works_add") {
    const img = b64(b.img), th = b64(b.th); if (!img || !th) return out({ error: "img" }, 400);
    if (l.length >= 300) return out({ error: "full" }, 400);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const up = async (p: string, d: Uint8Array) => !(await sb.storage.from("silk").upload(p, d, { contentType: "image/jpeg", cacheControl: "31536000", upsert: false })).error;
    if (!(await up(`works/${id}.jpg`, img)) || !(await up(`works/${id}_t.jpg`, th))) return out({ error: "upload" }, 500);
    const w: Work = { id, img: `works/${id}.jpg`, th: `works/${id}_t.jpg`, w: Math.max(1, Math.round(Number(b.w) || 3)), h: Math.max(1, Math.round(Number(b.h) || 4)), cap: txt(b.cap, 120), t: new Date().toISOString() };
    l = [w, ...(await wkList())];
    if (!(await wkSave(l))) return out({ error: "db" }, 500);
    return out({ ok: true, works: l });
  }
  if (b.action === "works_gc") { // ลบรูปใน works/ ที่ไม่อยู่ในรายการแล้ว
    const { data } = await sb.storage.from("silk").list("works", { limit: 1000 });
    const keep = new Set(l.flatMap((x) => [x.img, x.th])), gone = (data ?? []).map((f: any) => "works/" + f.name).filter((p: string) => !keep.has(p));
    if (gone.length) await sb.storage.from("silk").remove(gone);
    return out({ ok: true, removed: gone.length });
  }
  const id = wid(b.wid), i = l.findIndex((x) => x.id === id); if (i < 0) return out({ error: "notfound" }, 404);
  if (b.action === "works_cap") l[i].cap = txt(b.cap, 120);
  else if (b.action === "works_move") { const j = i + (Number(b.dir) < 0 ? -1 : 1); if (j >= 0 && j < l.length) [l[i], l[j]] = [l[j], l[i]]; }
  else if (b.action === "works_del") { const [x] = l.splice(i, 1); await sb.storage.from("silk").remove([x.img, x.th]); }
  else return out({ error: "action" }, 400);
  if (!(await wkSave(l))) return out({ error: "db" }, 500);
  return out({ ok: true, works: l });
}

/* ---------- หน้าร้าน: รายการสินค้าพร้อมขาย (อ่านอย่างเดียว ไม่ต้องใช้ PIN) ----------
   กฎราคา/สต็อกเหมือน silk-api action "shop" ทุกอย่าง แต่โหลดคำแปลทั้งตารางทีเดียว
   (ของเดิมส่งชื่อลาย/สีไทยทั้งหมดใน URL ยาว ~9KB ทำให้ client ลองใหม่หลายรอบ ช้า ~8 วิ) */
const SHOP_COLS = "id,code,price,qty,category,subtype,detail,color_main,pattern,size,silk,tech,dye,suits,post,img_path,extra_paths,created_at";
const PROMO_FLOOR = 0.3;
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
function finalPrice(it: Record<string, unknown>, best: Record<string, { price: number }>) {
  const o = Number(it.price) || 0, b = best[String(it.id)];
  return b && b.price < o && b.price >= Math.ceil(o * PROMO_FLOOR) ? b.price : o;
}
async function checkoutCfg() {
  const { data } = await sb.from("settings").select("value").eq("key", "checkout").maybeSingle();
  const v = (data?.value ?? {}) as Record<string, unknown>;
  return { on: !!v.on, ship: Math.max(0, Math.round(Number(v.ship) || 0)), hold: Math.min(60, Math.max(5, Math.round(Number(v.hold) || 15))), promptpay: String(v.promptpay ?? "").replace(/\D/g, "") };
}
async function heldQty() {
  const now = new Date().toISOString();
  const { data } = await sb.from("orders").select("id,items,status,expires_at").in("status", ["pending", "review"]);
  const held: Record<string, number> = {};
  for (const o of data ?? []) {
    if (o.status === "pending" && o.expires_at && o.expires_at < now) continue;
    for (const x of (o.items ?? []) as { id: string; n: number }[]) held[x.id] = (held[x.id] ?? 0) + (Number(x.n) || 0);
  }
  return held;
}
async function shopData() {
  const [{ data, error }, { data: st }, best, cfg, held, { data: terms }] = await Promise.all([
    sb.from("items").select(SHOP_COLS).eq("status", "ready").order("created_at", { ascending: false }).limit(500),
    sb.from("settings").select("value").eq("key", "shop").maybeSingle(),
    salePrices(), checkoutCfg(), heldQty(),
    sb.from("i18n_terms").select("th,en").limit(2000),
  ]);
  if (error) return null;
  const items = (data ?? []).filter((it: any) => (Number(it.qty) || 1) - (held[it.id] ?? 0) > 0).map((it: Record<string, unknown>) => { const b = best[String(it.id)], f = finalPrice(it, best); return b && f < (Number(it.price) || 0) ? { ...it, sale_price: f, sale_name: b.name, sale_ends: b.ends } : it; });
  const want = new Set<string>(); for (const it of items as any[]) { if (it.pattern) want.add(String(it.pattern).trim()); if (it.color_main) want.add(String(it.color_main).trim()); }
  const i18n: Record<string, string> = {}; for (const r of terms ?? []) if (want.has(r.th)) i18n[r.th] = r.en;
  return { items, i18n, shop: st?.value ?? {}, checkout: { on: cfg.on && !!cfg.promptpay, ship: cfg.ship, hold: cfg.hold } };
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "method" }, 405);
  let b: any = {}; try { b = await req.json(); } catch { return out({ error: "bad json" }, 400); }
  // หน้าร้านอ่านรายการผลงานได้โดยไม่ต้องใช้ PIN (อ่านอย่างเดียว)
  if (b.action === "shop") { const d = await shopData(); return d ? new Response(JSON.stringify(d), { headers: { ...cors, "Content-Type": "application/json" } }) : out({ error: "db" }, 500); }
  if (b.action === "works_pub") { const l = await wkList(); return new Response(JSON.stringify({ works: l.map(({ id, img, th, w, h, cap }) => ({ id, img, th, w, h, cap })) }), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=60" } }); }
  if (!pinOk(req.headers.get("x-shop-pin"))) return out({ error: "pin" }, 401);
  // ต้นทุนของทุกผืน (เห็นเฉพาะหน้าคลัง)
  if (b.action === "costs") {
    const { data } = await sb.from("items").select("id,cost").not("cost", "is", null).limit(5000);
    const m: Record<string, number> = {}; for (const r of data ?? []) m[r.id] = r.cost;
    return out({ costs: m });
  }
  // รีวิวงานที่ร้าน (ผลงานตัดชุด): รูปเก็บที่ storage silk/works/ รายการเก็บใน settings "works" หน้าร้านอ่านผ่าน works_pub
  if (String(b.action || "").startsWith("works")) return await works(b);
  const id = cleanId(b.id); if (!id) return out({ error: "id" }, 400);
  const { data: it } = await sb.from("items").select("created_at,updated_at,log").eq("id", id).maybeSingle();
  if (!it) return out({ error: "notfound" }, 404);
  if (b.action === "cost") {
    const v = b.cost === null || b.cost === "" ? null : Math.max(0, Math.min(10_000_000, Math.round(Number(b.cost) || 0)));
    const prev = (await sb.from("items").select("cost").eq("id", id).maybeSingle()).data?.cost ?? null;
    if (prev === v) return out({ ok: true, cost: v });
    const l = Array.isArray(it.log) ? it.log : []; l.push({ t: new Date().toISOString(), a: "cost", c: [prev, v], dev: txt(b.dev, 80) || "ไม่ทราบ" });
    const { error } = await sb.from("items").update({ cost: v, log: l.slice(-60) }).eq("id", id);
    if (error) return out({ error: "db" }, 500);
    return out({ ok: true, cost: v });
  }
  if (b.action === "get") return out({ log: it.log ?? [], created_at: it.created_at, updated_at: it.updated_at });
  if (b.action === "add") {
    const ev = clean(b.ev); if (!ev) return out({ error: "ev" }, 400);
    const l = Array.isArray(it.log) ? it.log : []; l.push(ev);
    const { error } = await sb.from("items").update({ log: l.slice(-60) }).eq("id", id);
    if (error) return out({ error: "db" }, 500);
    return out({ ok: true, ev });
  }
  return out({ error: "action" }, 400);
});
