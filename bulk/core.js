/* Bulk deliveries — data and rules. Tracker's Google Sheets stay the source of truth:
   tasks come from Tracker's `data` action (parsed by Tracker's own assets/data.js), changes go through `updateTask`,
   and only bulk projects (ID, period, plan) are stored separately (Tracker server: bulk_ actions, tab "Bulk projects"). */
(function () {
  'use strict';
  const IST = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d || new Date());
  const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dow = iso => (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7; // 0 = Monday
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  /* ---------- lanes: Tracker stages grouped for bulk work ---------- */
  const LANES = [
    { k: 'script',  label: 'Script / brief',  c: '--g-script',  stages: ['Awaiting brief'], tip: 'Brief or script not ready yet. Design can start once the content status is Done.' },
    { k: 'plan',    label: 'To be picked',    c: '--g-plan',    stages: ['To be picked'], tip: 'Ready for a designer to start.' },
    { k: 'work',    label: 'In production',   c: '--g-work',    stages: ['WIP'], tip: 'Being designed or edited.' },
    { k: 'review',  label: 'Internal review', c: '--g-review',  stages: ['Under review'], tip: 'Submitted by the team; the Creative Head checks it before it goes to the client.' },
    { k: 'client',  label: 'With client',     c: '--g-client',  stages: ['Shared', 'No update'], tip: 'Shared with the client and waiting for approval. Never counted as late.' },
    { k: 'changes', label: 'Changes',         c: '--g-changes', stages: ['Changes requested'], tip: 'The client or reviewer asked for changes. Counts as a revision.' },
    { k: 'done',    label: 'Approved',        c: '--g-done',    stages: ['Delivered'], tip: 'Approved and delivered (DONE in the sheet).' },
    { k: 'closed',  label: 'Hold / dropped',  c: '--g-hold',    stages: ['Hold', 'Deprioritised', 'Rejected'], tip: 'Paused, no longer needed, or rejected. Not counted towards the plan.' }
  ];
  const LANE = {}; LANES.forEach(l => l.stages.forEach(s => (LANE[s] = l.k)));
  const laneOf = t => LANE[t.stage] || 'work';
  const laneDef = k => LANES.find(l => l.k === k);
  const counts = t => laneOf(t) !== 'closed';
  const isDone = t => laneOf(t) === 'done';
  const isLate = (t, today) => !!t.eta && t.eta < today && ['plan', 'work', 'changes'].includes(laneOf(t));
  const dayOf = t => t.eta || t.req || '';

  /* What a lane move writes to the sheet (through Tracker's updateTask). need: what the person must add. */
  const MOVES = {
    plan:    { fields: { status: 'To be picked' }, label: 'Move back to To be picked' },
    work:    { fields: { status: 'WIP' }, label: 'Start' },
    review:  { need: 'link', label: 'Submit for review' },           // a creative link moves it to Under review (Tracker rule)
    client:  { fields: { status: 'Shared' }, label: 'Share with client' },
    changes: { fields: { status: 'Changes requested' }, need: 'note', label: 'Request changes' },
    done:    { fields: { status: 'Delivered' }, label: 'Approve' },
    closed:  { fields: { status: 'Hold' }, label: 'Put on hold' }
  };
  /* Buttons shown on a task, by lane and role. */
  function actionsFor(t, role) {
    const l = laneOf(t), out = [];
    const add = (k, label, cls) => out.push({ k, label, cls: cls || '' });
    if (role === 'client') { if (l === 'client') { add('done', 'Approve', 'ok'); add('changes', 'Request changes', 'warn'); } return out; }
    if (l === 'script') { add('scriptShared', 'Script shared'); if (role === 'lead') add('scriptDone', 'Script approved', 'ok'); }
    if (l === 'plan') add('work', 'Start', 'vio');
    if (l === 'work' || l === 'changes') add('review', 'Submit for review', 'vio');
    if (l === 'review' && role === 'lead') { add('client', 'Share with client', 'vio'); add('changes', 'Send back', 'warn'); }
    if (l === 'client') { add('done', 'Client approved', 'ok'); add('changes', 'Client asked for changes', 'warn'); }
    if (l === 'closed' && t.stage === 'Hold') add('work', 'Resume');
    if (['plan', 'work', 'changes', 'script'].includes(l)) add('closed', 'Hold');
    if (role === 'lead' && l !== 'closed' && l !== 'done') add('drop', 'Drop');
    return out;
  }
  function fieldsFor(k, extra) {
    if (k === 'scriptShared') return { cstatus: 'Shared' };
    if (k === 'scriptDone') return { cstatus: 'Done' };
    if (k === 'drop') return { status: 'Deprioritised' };
    if (k === 'review') return { link: extra.link };
    return Object.assign({}, (MOVES[k] || {}).fields);
  }

  /* ---------- projects ---------- */
  const inProject = (t, p) => norm(t.brand) === norm(p.brand) && dayOf(t) >= p.from && dayOf(t) <= p.to;
  function slotsFor(p, date) {
    const cfg = p.cfg || {}, row = (cfg.pattern || [])[dow(date)] || {};
    const langs = cfg.langs && cfg.langs.length ? cfg.langs : [''];
    const out = [];
    (cfg.types || []).forEach(ty => { const c = row[ty.name]; const q = c ? +c.q || 0 : 0; for (let i = 0; i < q; i++) langs.forEach(l => out.push({ type: ty.name, topic: [c.f || row._f || '', l].filter(Boolean).join(' · '), script: !!ty.script, designer: ty.owner || '' })); });
    return out;
  }
  function planTotals(p, from, to) {
    const per = {}; let total = 0, days = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) { const s = slotsFor(p, d); if (s.length) days++; total += s.length; s.forEach(x => (per[x.type] = (per[x.type] || 0) + 1)); }
    return { per, total, days, avg: days ? total / days : 0 };
  }
  /* Planned slots with no request yet, from `from` to the project end. Matched per day and type. */
  function missing(p, tasks, from) {
    const have = {}; tasks.forEach(t => { if (counts(t)) { const k = dayOf(t) + '|' + norm(t.type); have[k] = (have[k] || 0) + 1; } });
    const out = [];
    for (let d = from > p.from ? from : p.from; d <= p.to; d = addDays(d, 1)) {
      const used = {};
      slotsFor(p, d).forEach(s => { const k = d + '|' + norm(s.type); used[k] = (used[k] || 0) + 1; if (used[k] > (have[k] || 0)) out.push(Object.assign({ date: d, brand: p.brand }, s)); });
    }
    return out;
  }
  /* Brands that look like bulk orders in a period: many requests per active day. */
  function bulkCandidates(tasks, from, to, minPerDay) {
    const by = {};
    tasks.forEach(t => { const d = dayOf(t); if (!d || d < from || d > to || t.brand === 'No brand') return; const b = by[t.brand] = by[t.brand] || { brand: t.brand, n: 0, days: new Set(), types: {}, done: 0, ext: 0 }; b.n++; b.days.add(d); b.types[t.type] = (b.types[t.type] || 0) + 1; if (isDone(t)) b.done++; if (t.source === 'External' || /paid/i.test(t.src)) b.ext++; });
    return Object.values(by).map(b => Object.assign(b, { activeDays: b.days.size, perDay: b.n / Math.max(1, b.days.size) }))
      .filter(b => b.n >= (minPerDay || 3) * 3 && b.perDay >= (minPerDay || 3) / 2).sort((a, b) => b.n - a.n);
  }
  /* Suggest a weekly pattern from a brand's real requests (average per weekday and type). */
  function learnPattern(tasks, brand, from, to) {
    const pat = Array.from({ length: 7 }, () => ({})), weeks = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 6048e5));
    tasks.forEach(t => { const d = dayOf(t); if (norm(t.brand) !== norm(brand) || d < from || d > to) return; const r = pat[dow(d)]; r[t.type] = r[t.type] || { q: 0 }; r[t.type].q++; });
    pat.forEach(r => Object.keys(r).forEach(k => { r[k].q = Math.round(r[k].q / weeks); if (!r[k].q) delete r[k]; }));
    return pat;
  }

  /* ---------- revision history from Tracker's audit log ---------- */
  function timeline(id, events) {
    const ev = events.filter(e => e.id === id).sort((a, b) => a.at < b.at ? -1 : 1);
    const st = e => /status/i.test(e.field) && !/content/i.test(e.field);
    const sum = { revs: 0, scriptRevs: 0, firstShared: null, approved: null, events: ev };
    ev.forEach(e => {
      if (e.field === 'Change request') return;
      if (st(e) && /change|revision/i.test(e.after)) sum.revs++;
      if (/content/i.test(e.field) && /change/i.test(e.after)) sum.scriptRevs++;
      if (st(e) && /shared/i.test(e.after) && !sum.firstShared) sum.firstShared = e.at;
      if (st(e) && /done|deliver|complet/i.test(e.after)) sum.approved = e.at;
    });
    return sum;
  }

  /* ---------- transport: Tracker's server (inside Apps Script) or the demo ---------- */
  const GAS = !!window.CO_GAS;
  const Live = {
    mode: 'live', session: '',
    run(payload, ms) {
      return new Promise((ok, no) => {
        const tm = setTimeout(() => no(new Error('The server took too long to answer. Try again.')), ms || 60000);
        google.script.run.withSuccessHandler(t => { clearTimeout(tm); try { const b = JSON.parse(t); b.ok === false ? no(Object.assign(new Error(b.error === 'forbidden' ? 'Your Tracker permissions do not allow this.' : b.error || 'Failed'), { body: b })) : ok(b); } catch (e) { no(e); } })
          .withFailureHandler(e => { clearTimeout(tm); no(e); }).gasCall(JSON.stringify(Object.assign({ session: this.session }, payload)));
      });
    },
    async init() {
      const b = await this.run({ action: 'gasSignin', intent: 'login' }, 60000);
      if (b.status && b.status !== 'approved') throw new Error('Your Tracker access is ' + b.status + '. Open Tracker to request access.');
      this.session = b.session || '';
      const u = b.user || {};
      return { name: u.name || u.email, email: u.email, role: u.owner || u.role === 'Admin' ? 'lead' : 'member', perms: u.perms || {}, photo: u.photo || '' };
    },
    async data(fresh) {
      const body = await this.run({ action: 'data', fresh: !!fresh }, 120000);
      const src = body.sources || {};
      const keys = Object.keys(src).filter(k => !src[k].error && CODATA.kindOf(k, src[k].kind) !== 'team');
      const teamKey = Object.keys(src).find(k => CODATA.kindOf(k, src[k].kind) === 'team');
      const team = CODATA.parseTeam(teamKey ? src[teamKey] : null);
      const known = team.flatMap(m => [m.name].concat(String(m.aliases || '').split(',').map(x => x.trim()).filter(x => x.includes(' '))));
      const tasks = CODATA.buildTasks(keys.map(k => ({ kind: CODATA.kindOf(k, src[k].kind), rows: CODATA.parseSource(CODATA.kindOf(k, src[k].kind), src[k], k) })), undefined, known);
      return { tasks: Array.from(tasks), team: team.filter(m => !/inactive|left/i.test(m.status || '')).map(m => m.name), ver: body.ver };
    },
    async ver() { const b = await this.run({ action: 'ver' }, 20000); return b.ver; },
    async projects() { return (await this.run({ action: 'bulkProjects' })).projects || []; },
    async saveProject(p) { return this.run({ action: 'bulkProjectSave', p }); },
    async deleteProject(pid) { return this.run({ action: 'bulkProjectDelete', p: { pid } }); },
    async update(t, fields) { return this.run({ action: 'updateTask', source: t.src, id: t.id, row: t.row, fields }, 60000); },
    async create(rows, pid) { return this.run({ action: 'bulkCreate', rows, pid }, 120000); },
    async note(ids, text, kind) { return this.run({ action: 'bulkNote', ids, text, kind }); },
    async history(ids) { return (await this.run({ action: 'bulkHistory', ids }, 90000)).events || []; }
  };

  /* Demo: fictional brands in the same shape as Tracker's tasks; changes stay in memory. */
  const Demo = {
    mode: 'demo', T: [], P: [], E: [], seq: 4100,
    init() {
      const as = 'lead'; // roles are previewed with View as, as in the live app
      this.build();
      return { name: as === 'lead' ? 'Creative Head' : as === 'client' ? 'Nova reviewer' : 'Riya', email: as + '@demo', role: as, perms: {}, clientBrand: as === 'client' ? 'Nova Mobile' : '' };
    },
    build() {
      const today = IST(), m0 = today.slice(0, 7) + '-01';
      const last = (() => { const [y, m] = today.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); })();
      const P = (o) => Array.from({ length: 7 }, (_, i) => o[i] || {});
      this.P = [
        { pid: 'SRAID-Novamobile01', brand: 'Nova Mobile', from: m0, to: last, cfg: { langs: ['Hindi', 'Tamil', 'Telugu', 'Kannada', 'Malayalam'], team: ['Riya', 'Kabir', 'Arjun'], notes: 'South creative plan',
          types: [{ name: 'Static', script: false, owner: 'Riya' }, { name: 'Video', script: true, owner: 'Kabir' }, { name: 'UGC', script: true, owner: 'Kabir' }, { name: 'Motion graphic', script: false, owner: 'Arjun' }],
          pattern: P({ 0: { _f: 'City 300 5G', Static: { q: 1 }, Video: { q: 1 } }, 1: { _f: 'Smart TV', Static: { q: 1 }, 'Motion graphic': { q: 1 } }, 2: { _f: 'City 300 5G + TV', Static: { q: 1 }, Video: { q: 1 }, UGC: { q: 1 } }, 3: { _f: 'Washing machine', Static: { q: 1 }, 'Motion graphic': { q: 1 } }, 4: { _f: 'Nano Pro', Static: { q: 1 }, Video: { q: 1 } }, 5: { _f: 'Weekend', Static: { q: 1 } } }) } },
        { pid: 'SRAID-Orbitfashion01', brand: 'Orbit Fashion', from: m0, to: last, cfg: { langs: [], team: ['Sana', 'Riya', 'Kabir'],
          types: [{ name: 'Static', script: false, owner: 'Sana' }, { name: 'Carousel', script: false, owner: 'Riya' }, { name: 'Reel', script: true, owner: 'Kabir' }],
          pattern: P(Object.fromEntries([0, 1, 2, 3, 4, 5].map(i => [i, { _f: ['New drop', 'Denim', 'Summer edit', 'Accessories', 'Weekend sale', 'Lookbook'][i], Static: { q: 30 }, Carousel: { q: 12 }, Reel: { q: 8 } }]))) } },
        { pid: 'SRAID-Leaforganics01', brand: 'Leaf Organics', from: m0, to: addDays(m0, 89), cfg: { langs: [], team: ['Sana', 'Kabir'], types: [{ name: 'Static', script: false, owner: 'Sana' }, { name: 'Video', script: true, owner: 'Kabir' }], pattern: P({ 0: { Static: { q: 2 }, Video: { q: 1 } }, 2: { Static: { q: 2 } }, 4: { Static: { q: 2 }, Video: { q: 1 } } }) } }
      ];
      let s = 2026; const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
      const T = [], E = [];
      this.P.forEach(p => {
        for (let d = p.from; d <= (p.to < addDays(today, 21) ? p.to : addDays(today, 21)); d = addDays(d, 1)) slotsFor(p, d).forEach(sl => {
          if (d > today && r() < .55) return;               // future requests not all created yet
          const lag = Math.round((Date.parse(today) - Date.parse(d)) / 864e5), id = 'SRAP' + (++this.seq);
          let stage = 'To be picked';
          if (sl.script && lag < -2) stage = 'Awaiting brief';
          else if (lag > 2) stage = r() < .82 ? 'Delivered' : r() < .5 ? 'Shared' : r() < .5 ? 'Changes requested' : 'WIP';
          else if (lag >= 0) stage = ['Delivered', 'Shared', 'Under review', 'WIP', 'Changes requested'][Math.floor(r() * 5)];
          else if (lag >= -2) stage = r() < .5 ? 'WIP' : 'To be picked';
          const t = { uid: 'paid:' + id, id, src: 'paid', row: null, source: 'External', brand: p.brand, topic: sl.topic, type: sl.type, designers: sl.designer, stage, eta: d, req: addDays(d, -5), link: stage === 'To be picked' || stage === 'WIP' || stage === 'Awaiting brief' ? '' : 'https://drive.google.com/demo/' + id, content_status: sl.script ? (stage === 'Awaiting brief' ? 'WIP' : 'DONE') : '' };
          T.push(t);
          const at = n => new Date(Date.parse(d + 'T06:00:00Z') - (3 - n) * 864e5 / 2).toISOString();
          if (['Under review', 'Shared', 'Changes requested', 'Delivered'].includes(stage)) E.push({ id, at: at(0), who: sl.designer, field: 'Design Status', before: 'WIP', after: 'Under review', action: 'Task updated' });
          if (['Shared', 'Changes requested', 'Delivered'].includes(stage)) E.push({ id, at: at(1), who: 'Creative Head', field: 'Design Status', before: 'Under review', after: 'Shared', action: 'Task updated' });
          if (stage === 'Changes requested' || (stage === 'Delivered' && r() < .2)) { E.push({ id, at: at(2), who: 'Client', field: 'Change request', after: ['Logo needs more space.', 'Use the new price card.', 'Tighten the first 3 seconds.'][Math.floor(r() * 3)], action: 'Bulk note' }); E.push({ id, at: at(2), who: 'Creative Head', field: 'Design Status', before: 'Shared', after: 'Changes requested', action: 'Task updated' }); }
          if (stage === 'Delivered') E.push({ id, at: at(3), who: 'Creative Head', field: 'Design Status', before: 'Shared', after: 'Delivered', action: 'Task updated' });
        });
      });
      this.T = T; this.E = E;
    },
    async data() { return { tasks: this.T, team: ['Riya', 'Kabir', 'Arjun', 'Sana', 'Meera'], ver: 'demo' }; },
    async ver() { return 'demo'; },
    async projects() { return this.P; },
    async saveProject(p) { if (!p.pid) { let n = 1; const base = 'SRAID-' + p.brand.replace(/[^A-Za-z0-9]/g, '').replace(/^./, c => c.toUpperCase()); while (this.P.some(x => x.pid === base + String(n).padStart(2, '0'))) n++; p.pid = base + String(n).padStart(2, '0'); this.P.push(p); } else this.P[this.P.findIndex(x => x.pid === p.pid)] = p; return { pid: p.pid, projects: this.P }; },
    async deleteProject(pid) { this.P = this.P.filter(p => p.pid !== pid); return { projects: this.P }; },
    async update(t, f) {
      const x = this.T.find(y => y.uid === t.uid); const was = x.stage;
      if (f.link) { x.link = f.link; if (!f.status) f = Object.assign({}, f, { status: 'Under review' }); }
      if (f.status) x.stage = f.status;
      if (f.cstatus) { x.content_status = f.cstatus; if (f.cstatus === 'Done' && x.stage === 'Awaiting brief') x.stage = 'To be picked'; }
      if (f.eta) x.eta = f.eta; if (f.designer != null) x.designers = f.designer;
      if (f.status) this.E.push({ id: x.id, at: new Date().toISOString(), who: 'You', field: 'Design Status', before: was, after: f.status, action: 'Task updated' });
      return { ok: true };
    },
    async create(rows) { const ids = rows.map(rw => { const id = 'SRAP' + (++this.seq); this.T.push({ uid: 'paid:' + id, id, src: 'paid', source: 'External', brand: rw.brand, topic: rw.topic, type: rw.type, designers: rw.designer, stage: rw.script ? 'Awaiting brief' : 'To be picked', eta: rw.date, req: IST(), link: '', content_status: '' }); return id; }); return { ids }; },
    async note(ids, text, kind) { ids.forEach(id => this.E.push({ id, at: new Date().toISOString(), who: 'You', field: kind === 'changes' ? 'Change request' : 'Note', after: text, action: 'Bulk note' })); return { ok: true }; },
    async history(ids) { const s = new Set(ids); return this.E.filter(e => s.has(e.id)); }
  };

  window.BK = { IST, addDays, dow, norm, LANES, laneOf, laneDef, counts, isDone, isLate, dayOf, MOVES, actionsFor, fieldsFor, inProject, slotsFor, planTotals, missing, bulkCandidates, learnPattern, timeline, GAS,
    api: GAS ? Live : /[?&]demo\b/.test(location.search) ? Demo : null, Demo };
})();
