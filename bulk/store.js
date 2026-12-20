/* Bulk deliveries — data layer. Same interface for demo (IndexedDB on this device) and live (Supabase).
   Live mode turns on when bulk/config.js has a Supabase URL and anon key. Rules are enforced in the database. */
(function () {
  'use strict';
  const { reduce, fold, slotsFor, periodOf, can } = window.BD;
  const istDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
  const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const eachDay = (a, b, fn) => { for (let d = a; d <= b; d = addDays(d, 1)) fn(d); };

  /* ---------- tiny IndexedDB key-value ---------- */
  const idb = {
    db: null,
    open() { return this.db || (this.db = new Promise((ok, no) => { const r = indexedDB.open('bulk', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); })); },
    async get(k) { const db = await this.open(); return new Promise(ok => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); }); },
    async set(k, v) { const db = await this.open(); return new Promise(ok => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = ok; t.onerror = ok; }); }
  };

  /* ---------- demo seed (fictional brands and people) ---------- */
  function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
  function demoState() {
    const today = istDay(), m0 = today.slice(0, 7) + '-01';
    const people = [
      { id: 'u-head', name: 'Creative Head', role: 'admin' },
      { id: 'u-riya', name: 'Riya', role: 'team', title: 'Designer' },
      { id: 'u-kabir', name: 'Kabir', role: 'team', title: 'Video editor' },
      { id: 'u-meera', name: 'Meera', role: 'team', title: 'Writer' },
      { id: 'u-arjun', name: 'Arjun', role: 'team', title: 'Motion designer' },
      { id: 'u-sana', name: 'Sana', role: 'team', title: 'Designer' },
      { id: 'c-nova', name: 'Nova reviewer', role: 'client', brands: ['nova'] },
      { id: 'c-orbit', name: 'Orbit reviewer', role: 'client', brands: ['orbit'] },
      { id: 'c-leaf', name: 'Leaf reviewer', role: 'client', brands: ['leaf'] }
    ];
    const P = (o) => Array.from({ length: 7 }, (_, i) => o[i] || {});
    const brands = [
      { id: 'nova', name: 'Nova Mobile · South', code: 'NOV', cadence: 'month', start: m0, c: '--t1', autoFinal: false,
        langs: ['Hindi', 'Tamil', 'Telugu', 'Kannada', 'Malayalam'],
        types: [
          { id: 'st', name: 'Static', script: false, owner: 'u-riya', c: '--t1' },
          { id: 'vp', name: 'Video Product 30s', script: true, owner: 'u-kabir', c: '--t2' },
          { id: 'ugc', name: 'Video UGC 30s', script: true, owner: 'u-kabir', c: '--t3' },
          { id: 'sa', name: 'Story Animation 30s', script: true, owner: 'u-arjun', c: '--t4' },
          { id: 'mg', name: 'Motion Graphic 8s', script: false, owner: 'u-arjun', c: '--t5' }],
        pattern: P({
          0: { _f: 'City 300 5G + Washing Machine', st: { q: 1, f: 'City 300' }, vp: { q: 1, f: 'Wash' }, sa: { q: 1, f: 'City 300' } },
          1: { _f: 'Smart TV + Nano Pro', st: { q: 1, f: 'TV' }, vp: { q: 1, f: 'Nano Pro' }, mg: { q: 1, f: 'TV' } },
          2: { _f: 'City 300 5G + Smart TV', st: { q: 1, f: 'City 300' }, vp: { q: 1, f: 'TV' }, ugc: { q: 1, f: 'City 300' } },
          3: { _f: 'Washing Machine + Nano Pro', st: { q: 1, f: 'Wash' }, sa: { q: 1, f: 'Wash' }, mg: { q: 1, f: 'Nano Pro' } },
          4: { _f: 'City 300 5G + Washing Machine + TV', st: { q: 1, f: 'TV' }, mg: { q: 1, f: 'City 300' } },
          5: { _f: 'Nano Pro + City 300 5G + Wash', st: { q: 1, f: 'Nano Pro' } },
          6: { _f: 'Smart TV + Nano Pro', mg: { q: 1, f: 'Nano Pro' } } }),
        team: ['u-riya', 'u-kabir', 'u-arjun', 'u-meera'], clients: ['c-nova'] },
      { id: 'orbit', name: 'Orbit Fashion', code: 'ORB', cadence: 'month', start: m0, c: '--t2', autoFinal: true, langs: [],
        types: [
          { id: 'st', name: 'Static', script: false, owner: 'u-sana', c: '--t6' },
          { id: 'car', name: 'Carousel', script: false, owner: 'u-riya', c: '--t3' },
          { id: 'reel', name: 'Reel 15s', script: true, owner: 'u-kabir', c: '--t2' }],
        pattern: P(Object.fromEntries([0, 1, 2, 3, 4, 5].map(i => [i, { _f: ['New drop', 'Denim', 'Summer edit', 'Accessories', 'Weekend sale', 'Lookbook'][i], st: { q: 30 }, car: { q: 12 }, reel: { q: 8 } }]))),
        team: ['u-sana', 'u-riya', 'u-kabir', 'u-meera'], clients: ['c-orbit'] },
      { id: 'leaf', name: 'Leaf Organics', code: 'LEF', cadence: 'quarter', start: m0, c: '--t3', autoFinal: false, langs: [],
        types: [
          { id: 'st', name: 'Static', script: false, owner: 'u-sana', c: '--t7' },
          { id: 'vid', name: 'Video 20s', script: true, owner: 'u-kabir', c: '--t5' }],
        pattern: P(Object.fromEntries([0, 2, 4].map(i => [i, { _f: 'Range launch', st: { q: 2 }, vid: { q: 1 } }]))),
        team: ['u-sana', 'u-kabir', 'u-meera'], clients: ['c-leaf'] }
    ];
    const S = { v: 1, people, brands, items: {}, ev: {}, seq: {}, eid: 0 };
    const r = rng(today.split('-').join('') * 1);
    brands.forEach(b => {
      const p = periodOf(b, today);
      eachDay(p.from, p.to, d => slotsFor(b, d).forEach(s => addItem(S, b, d, s, 'u-head', p.from + 'T03:30:00Z')));
    });
    // simulate history for past/near items so the demo shows every stage
    Object.values(S.items).forEach(it => {
      const b = brands.find(x => x.id === it.b);
      const lag = Math.round((Date.parse(today) - Date.parse(it.date)) / 864e5);
      if (lag < -1) return;
      const t0 = Date.parse(it.date + 'T05:00:00Z') - 2 * 864e5;
      let n = 0; const at = () => new Date(Math.min(t0 + (++n) * 3.1e6 * (1 + r()), Date.now() - 6e4)).toISOString();
      const who = it.who, cl = b.clients[0];
      const go = (k, by, d) => logEvent(S, it.id, { at: at(), by, k, d });
      go('start', who);
      const scr = b.types.find(t => t.id === it.type).script;
      if (scr) { go('share', who, { link: '' }); if (r() < .25) { go('changes', cl, { text: 'Tighten the hook in the first 3 seconds.' }); go('share', who, {}); } if (lag >= 0 || r() < .6) go('approve', cl); else return; }
      if (lag < 0 && r() < .5) return;
      go('share', who, { link: '' });
      const roll = r();
      if (lag === 0 && roll < .5) return;                         // today's: still with client
      if (roll < .22) { go('changes', cl, { text: ['Logo needs more space.', 'Use the new price card.', 'Swap the hero image.', 'Font size too small on mobile.'][Math.floor(r() * 4)] }); if (lag < 2 || r() < .35) return; go('share', who, {}); }
      if (lag >= 1 && r() < .06) return;
      go('approve', cl);
      if (!b.autoFinal && r() < .85 && lag > 1) go('deliver', who);
    });
    return S;
  }
  function addItem(S, b, date, s, by, at) {
    S.seq[b.id] = (S.seq[b.id] || 0) + 1;
    const id = b.code + '-' + String(S.seq[b.id]).padStart(4, '0');
    const t = b.types.find(x => x.id === s.type) || {};
    S.items[id] = { id, b: b.id, date, type: s.type, sku: s.sku || '', lang: s.lang || '', who: t.owner || '', st: 'planned', v: 0, sv: 0, rv: 0, srv: 0, pd: date };
    S.ev[id] = [{ id: ++S.eid, item: id, b: b.id, at: at || new Date().toISOString(), by, k: 'create', d: {} }];
    return S.items[id];
  }
  function logEvent(S, id, e) {
    const it = S.items[id], b = S.brands.find(x => x.id === it.b);
    const ev = Object.assign({ id: ++S.eid, item: id, b: it.b, d: {} }, e);
    S.ev[id].push(ev);
    S.items[id] = reduce(it, ev, b);
    return ev;
  }

  /* ---------- demo adapter ---------- */
  const Local = {
    mode: 'demo', S: null, me: null,
    async init() {
      const saved = await idb.get('state');
      this.S = saved && saved.v === 1 && saved.seededFor === istDay().slice(0, 7) ? saved : Object.assign(demoState(), { seededFor: istDay().slice(0, 7) });
      const who = localStorage.getItem('bulk.as') || 'u-head';
      this.me = this.S.people.find(p => p.id === who) || this.S.people[0];
      this.save();
      return { me: this.me, people: this.S.people, brands: this.visibleBrands() };
    },
    visibleBrands() {
      const me = this.me, all = this.S.brands;
      if (me.role === 'admin') return all;
      if (me.role === 'client') return all.filter(b => (me.brands || []).includes(b.id));
      return all.filter(b => (b.team || []).includes(me.id));
    },
    canBrand(bid) { return this.visibleBrands().some(b => b.id === bid); },
    save() { clearTimeout(this._t); this._t = setTimeout(() => idb.set('state', this.S), 250); },
    setAs(id) { localStorage.setItem('bulk.as', id); },
    async reset() { await idb.set('state', null); },
    async items(bid, from, to) { if (!this.canBrand(bid)) return []; return Object.values(this.S.items).filter(i => i.b === bid && i.date >= from && i.date <= to); },
    async stats(bid, from, to) { let planned = 0, done = 0; for (const i of Object.values(this.S.items)) if (i.b === bid && i.date >= from && i.date <= to && i.st !== 'dropped') { planned++; if (i.st === 'approved' || i.st === 'delivered') done++; } return { planned, done }; },
    visibleEv(e) { return !(this.me.role === 'client' && e.d && e.d.internal); },
    async itemEvents(id) { return (this.S.ev[id] || []).filter(e => this.visibleEv(e)); },
    async feed(bid, n = 60) {
      const out = [];
      for (const id in this.S.ev) { const l = this.S.ev[id]; if (l[0].b !== bid) continue; for (const e of l) if (e.k !== 'create' && this.visibleEv(e)) out.push(e); }
      return out.sort((a, b) => b.at < a.at ? -1 : 1).slice(0, n);
    },
    async act(ids, k, d = {}) {
      const done = [], skipped = [], undo = [];
      for (const id of ids) {
        const it = this.S.items[id];
        if (!it || !this.canBrand(it.b) || !can(this.me.role, k, it)) { skipped.push(id); continue; }
        if (k === 'changes' && !(d.text || '').trim()) { skipped.push(id); continue; }
        undo.push({ id, it: Object.assign({}, it), n: this.S.ev[id].length });
        logEvent(this.S, id, { at: new Date().toISOString(), by: this.me.id, k, d: Object.assign({}, d, this.me.role === 'client' ? { internal: false } : {}) });
        done.push(this.S.items[id]);
      }
      this.save();
      return { done, skipped, undo };
    },
    async undo(tok) { tok.forEach(u => { this.S.items[u.id] = u.it; this.S.ev[u.id].length = u.n; }); this.save(); },
    async saveBrand(b) {
      if (this.me.role !== 'admin') throw new Error('Only admins can change a brand setup');
      const i = this.S.brands.findIndex(x => x.id === b.id);
      if (i < 0) this.S.brands.push(b); else this.S.brands[i] = b;
      this.save(); return this.visibleBrands();
    },
    /* Reconcile the plan from today (or plan start) to the period end: add missing slots, remove extra untouched ones. */
    async applyPlan(bid) {
      const b = this.S.brands.find(x => x.id === bid), today = istDay(), p = periodOf(b, today);
      const from = p.from > today ? p.from : today; let added = 0, removed = 0;
      eachDay(from, p.to, d => {
        const want = slotsFor(b, d), have = Object.values(this.S.items).filter(i => i.b === bid && i.date === d && i.st !== 'dropped');
        const key = s => s.type + '|' + (s.lang || '');
        const pool = {}; have.forEach(i => (pool[key(i)] = pool[key(i)] || []).push(i));
        want.forEach(s => { const l = pool[key(s)]; if (l && l.length) l.shift(); else { addItem(this.S, b, d, s, this.me.id); added++; } });
        Object.values(pool).flat().forEach(i => { if (i.st === 'planned' && this.S.ev[i.id].length === 1) { delete this.S.items[i.id]; delete this.S.ev[i.id]; removed++; } });
      });
      this.save(); return { added, removed };
    },
    async addOne(bid, date, type, sku) { const b = this.S.brands.find(x => x.id === bid); const it = addItem(this.S, b, date, { type, sku, lang: '' }, this.me.id); this.save(); return it; }
  };

  /* ---------- live adapter (Supabase, free tier) ---------- */
  const Live = {
    mode: 'live', sb: null, me: null, brands: [], people: [],
    async init(cfg) {
      await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
      this.sb = window.supabase.createClient(cfg.url, cfg.anonKey);
      const { data: { session } } = await this.sb.auth.getSession();
      if (!session) return { needLogin: true };
      const { data: me, error } = await this.sb.rpc('bulk_me');
      if (error || !me) return { noAccess: true, email: session.user.email };
      this.me = me;
      const [{ data: people }, { data: brands }] = await Promise.all([this.sb.from('bulk_people').select('id,name,role,title,brands'), this.sb.from('bulk_brands').select('*')]);
      this.people = people || []; this.brands = (brands || []).map(this.fromBrand);
      this.sb.channel('bulk').on('postgres_changes', { event: '*', schema: 'public', table: 'bulk_items' }, p => this.onChange && this.onChange(p.new || p.old)).subscribe();
      return { me, people: this.people, brands: this.brands };
    },
    async login(email) { return this.sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href.split('#')[0] } }); },
    async logout() { await this.sb.auth.signOut(); location.reload(); },
    fromBrand: r => ({ id: r.id, name: r.name, code: r.code, cadence: r.cadence, start: r.start, c: r.color, autoFinal: r.auto_final, langs: r.langs || [], types: r.types || [], pattern: r.pattern || [], team: r.team || [], clients: r.clients || [] }),
    async items(bid, from, to) {
      const out = []; const N = 1000;
      for (let o = 0; ; o += N) {
        const { data, error } = await this.sb.from('bulk_items').select('*').eq('b', bid).gte('date', from).lte('date', to).order('id').range(o, o + N - 1);
        if (error) throw error; out.push(...data); if (data.length < N) break;
      }
      return out;
    },
    async stats(bid, from, to) { const { data, error } = await this.sb.rpc('bulk_stats', { p_brand: bid, p_from: from, p_to: to }); if (error) throw error; return data; },
    async itemEvents(id) { const { data } = await this.sb.from('bulk_events').select('*').eq('item', id).order('id'); return data || []; },
    async feed(bid, n = 60) { const { data } = await this.sb.from('bulk_events').select('*').eq('b', bid).neq('k', 'create').order('id', { ascending: false }).limit(n); return data || []; },
    async act(ids, k, d = {}) {
      const { data, error } = await this.sb.rpc('bulk_act', { p_ids: ids, p_k: k, p_d: d });
      if (error) throw error;
      return { done: data.items || [], skipped: data.skipped || [], undo: data.events || [] };
    },
    async undo(tok) { const { error } = await this.sb.rpc('bulk_undo', { p_events: tok }); if (error) throw error; },
    async saveBrand(b) {
      const { error } = await this.sb.rpc('bulk_save_brand', { p: { id: b.id, name: b.name, code: b.code, cadence: b.cadence, start: b.start, color: b.c, auto_final: !!b.autoFinal, langs: b.langs, types: b.types, pattern: b.pattern, team: b.team, clients: b.clients } });
      if (error) throw error;
      const { data } = await this.sb.from('bulk_brands').select('*'); this.brands = data.map(this.fromBrand); return this.brands;
    },
    async applyPlan(bid) {
      const b = this.brands.find(x => x.id === bid), today = istDay(), p = periodOf(b, today), from = p.from > today ? p.from : today;
      const want = []; eachDay(from, p.to, d => slotsFor(b, d).forEach(s => want.push(Object.assign({ date: d }, s))));
      const { data, error } = await this.sb.rpc('bulk_plan_sync', { p_brand: bid, p_from: from, p_to: p.to, p_slots: want });
      if (error) throw error; return data;
    },
    async addOne(bid, date, type, sku) { const { data, error } = await this.sb.rpc('bulk_plan_add', { p_brand: bid, p_date: date, p_type: type, p_sku: sku || '' }); if (error) throw error; return data; }
  };

  const cfg = window.BULK_CONFIG || {};
  window.BDB = { istDay, addDays, eachDay, adapter: cfg.url && cfg.anonKey && !/PASTE_/.test(cfg.url) ? Live : Local, cfg };
})();
