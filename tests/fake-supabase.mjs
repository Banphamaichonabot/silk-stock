// ฐานข้อมูลจำลองในหน่วยความจำ ใช้แทน supabase-js ตอนทดสอบ
export const DB = { tables: {}, files: {}, buckets: new Set(['silk']), rpcCalls: [] };
const T = n => (DB.tables[n] ??= []);
const clone = x => JSON.parse(JSON.stringify(x));
const defaults = { orders: { status: 'pending', ship: 0, test: false }, reviews: { status: 'pending' } };
const pk = { items: 'id', settings: 'key', orders: 'id', cat_examples: 'item_id' };
let seq = 1000;
function match(row, f) {
  const v = row[f.c];
  switch (f.op) {
    case 'eq': return v === f.v;
    case 'in': return f.v.includes(v);
    case 'gte': return v >= f.v;
    case 'lte': return v <= f.v;
    case 'gt': return v > f.v;
    case 'or': return f.v.some(g => match(row, g));
    case 'isnull': return v == null;
  }
}
class Q {
  constructor(t) { this.t = t; this.f = []; this.op = 'select'; this.ret = false; this.cnt = null; this.lim = null; this.ord = null; }
  select(cols, o) { if (this.op === 'select') { this.cols = cols; if (o?.count) { this.cnt = true; this.head = o.head; } } else this.ret = true; return this; }
  insert(v) { this.op = 'insert'; this.val = v; return this; }
  update(v) { this.op = 'update'; this.val = v; return this; }
  upsert(v) { this.op = 'upsert'; this.val = v; return this; }
  delete() { this.op = 'delete'; return this; }
  eq(c, v) { this.f.push({ op: 'eq', c, v }); return this; }
  in(c, v) { this.f.push({ op: 'in', c, v }); return this; }
  gte(c, v) { this.f.push({ op: 'gte', c, v }); return this; }
  lte(c, v) { this.f.push({ op: 'lte', c, v }); return this; }
  or(s) { this.f.push({ op: 'or', v: s.split(',').map(p => { const [c, o, ...r] = p.split('.'); return o === 'is' ? { op: 'isnull', c } : { op: o, c, v: r.join('.') }; }) }); return this; }
  order(c, o) { this.ord = [c, o?.ascending !== false]; return this; }
  limit(n) { this.lim = n; return this; }
  maybeSingle() { this.one = 'maybe'; return this; }
  single() { this.one = 'single'; return this; }
  then(res, rej) { try { res(this.run()); } catch (e) { rej(e); } }
  run() {
    const tab = T(this.t), key = pk[this.t] || 'id';
    const hit = () => tab.filter(r => this.f.every(f => match(r, f)));
    let rows;
    if (this.op === 'select') {
      rows = hit();
      if (this.ord) { const [c, a] = this.ord; rows = [...rows].sort((x, y) => (x[c] > y[c] ? 1 : x[c] < y[c] ? -1 : 0) * (a ? 1 : -1)); }
      if (this.lim) rows = rows.slice(0, this.lim);
      if (this.cnt) return { data: this.head ? null : clone(rows), count: rows.length, error: null };
    } else if (this.op === 'insert') {
      const arr = (Array.isArray(this.val) ? this.val : [this.val]).map(r => ({ ...(key === 'id' && r.id == null ? { id: ++seq } : {}), created_at: new Date().toISOString(), ...(defaults[this.t] || {}), ...clone(r) }));
      for (const r of arr) { if (r[key] != null && tab.some(x => x[key] === r[key])) return { data: null, error: { message: 'duplicate' } }; }
      // unique slip_ref
      if (this.t === 'orders') for (const r of arr) if (r.slip_ref && tab.some(x => x.slip_ref === r.slip_ref)) return { data: null, error: { message: 'dup slip' } };
      tab.push(...arr); rows = arr;
    } else if (this.op === 'update') {
      rows = hit(); for (const r of rows) Object.assign(r, clone(this.val));
    } else if (this.op === 'upsert') {
      const arr = Array.isArray(this.val) ? this.val : [this.val]; rows = [];
      for (const v of arr) { const ex = tab.find(x => x[key] === v[key]); if (ex) Object.assign(ex, clone(v)); else tab.push({ created_at: new Date().toISOString(), ...clone(v) }); rows.push(ex || tab[tab.length - 1]); }
    } else if (this.op === 'delete') {
      rows = hit(); DB.tables[this.t] = tab.filter(r => !rows.includes(r));
    }
    let data = clone(rows);
    if (this.op === 'select' && this.cols && this.cols !== '*' && !/[()]/.test(this.cols)) { const cs = this.cols.split(',').map(c => c.trim()); data = data.map(r => Object.fromEntries(cs.map(c => [c, r[c]]))); }
    if (this.op !== 'select' && !this.ret && !this.one) data = null;
    if (this.one) { if (this.one === 'single' && data.length !== 1) return { data: null, error: { message: 'single' } }; data = data[0] ?? null; }
    return { data, error: null };
  }
}
export function createClient() {
  return {
    from: t => new Q(t),
    rpc: async (name, args) => {
      DB.rpcCalls.push([name, args]);
      if (name === 'stat_add') { const tab = T('stats'), day = new Date().toISOString().slice(0, 10); const r = tab.find(x => x.day === day && x.kind === args.k && x.key === args.kk.slice(0, 80)); if (r) r.n++; else tab.push({ day, kind: args.k, key: args.kk.slice(0, 80), n: 1 }); return { data: null, error: null }; }
      return { data: null, error: null };
    },
    storage: {
      createBucket: async n => { DB.buckets.add(n); return { error: null }; },
      from: b => ({
        upload: async (p, bytes) => DB.buckets.has(b) ? (DB.files[b + '/' + p] = bytes.length, { error: null }) : { error: { message: 'Bucket not found' } },
        remove: async ps => { for (const p of ps) delete DB.files[b + '/' + p]; return { error: null }; },
        createSignedUrl: async p => ({ data: { signedUrl: 'https://signed/' + b + '/' + p } }),
      }),
    },
  };
}
