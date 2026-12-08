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
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "method" }, 405);
  if (!pinOk(req.headers.get("x-shop-pin"))) return out({ error: "pin" }, 401);
  let b: any = {}; try { b = await req.json(); } catch { return out({ error: "bad json" }, 400); }
  const id = cleanId(b.id); if (!id) return out({ error: "id" }, 400);
  const { data: it } = await sb.from("items").select("created_at,updated_at,log").eq("id", id).maybeSingle();
  if (!it) return out({ error: "notfound" }, 404);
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
