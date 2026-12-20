/* Bulk deliveries — domain rules. Single source for stages, groups, permissions and the
   event reducer. db/schema.sql mirrors reduce() in SQL (bulk_fold) so the server enforces the same rules. */
(function () {
  'use strict';
  const STAGES = {
    planned:        { label: 'Planned',             g: 'plan' },
    script_wip:     { label: 'Script in progress',  g: 'work' },
    script_shared:  { label: 'Script with client',  g: 'client' },
    script_changes: { label: 'Script changes',      g: 'changes' },
    wip:            { label: 'In production',       g: 'work' },
    shared:         { label: 'With client',         g: 'client' },
    changes:        { label: 'Changes requested',   g: 'changes' },
    approved:       { label: 'Approved',            g: 'done' },
    delivered:      { label: 'Final delivered',     g: 'done' },
    hold:           { label: 'On hold',             g: 'hold' },
    dropped:        { label: 'Dropped',             g: 'hold' }
  };
  const GROUPS = {
    plan:    { label: 'Planned',         c: '--g-plan' },
    work:    { label: 'In production',   c: '--g-work' },
    client:  { label: 'With client',     c: '--g-client' },
    changes: { label: 'Changes',         c: '--g-changes' },
    done:    { label: 'Approved',        c: '--g-done' },
    hold:    { label: 'Hold / dropped',  c: '--g-hold' }
  };
  const ORDER = ['plan', 'work', 'client', 'changes', 'done', 'hold'];
  const LATE_STAGES = new Set(['planned', 'script_wip', 'script_changes', 'wip', 'changes']);
  const PALETTE = ['--t1', '--t2', '--t3', '--t4', '--t5', '--t6', '--t7', '--t8'];

  const stage = it => STAGES[it.st] || STAGES.planned;
  const group = it => stage(it).g;
  const isDone = it => group(it) === 'done';
  const counts = it => it.st !== 'dropped';                       // counts towards the plan
  const isLate = (it, today) => it.date < today && LATE_STAGES.has(it.st);
  const typeOf = (brand, id) => (brand.types || []).find(t => t.id === id) || { id, name: id, script: false, c: '--t8' };
  const needsScript = (brand, it) => !!typeOf(brand, it.type).script;

  /* What each role may do. Clients act only on their own brands (checked by caller + server). */
  const ACTIONS = {
    start:   { label: 'Start',               who: ['admin', 'team'],           from: ['planned'] },
    share:   { label: 'Share with client',   who: ['admin', 'team'],           from: ['planned', 'script_wip', 'script_changes', 'wip', 'changes'] },
    approve: { label: 'Approve',             who: ['admin', 'team', 'client'], from: ['script_shared', 'shared'] },
    changes: { label: 'Request changes',     who: ['admin', 'team', 'client'], from: ['script_shared', 'shared'] },
    deliver: { label: 'Mark final delivered', who: ['admin', 'team'],          from: ['approved'] },
    hold:    { label: 'Put on hold',         who: ['admin', 'team'],           from: ['planned', 'script_wip', 'script_shared', 'script_changes', 'wip', 'shared', 'changes'] },
    resume:  { label: 'Resume',              who: ['admin', 'team'],           from: ['hold'] },
    drop:    { label: 'Drop',                who: ['admin'],                   from: ['planned', 'script_wip', 'script_changes', 'wip', 'changes', 'hold'] },
    move:    { label: 'Move date',           who: ['admin', 'team'],           from: null },
    assign:  { label: 'Assign',              who: ['admin', 'team'],           from: null },
    comment: { label: 'Comment',             who: ['admin', 'team', 'client'], from: null }
  };
  const can = (role, k, it) => {
    const a = ACTIONS[k];
    return !!a && a.who.includes(role) && (!a.from || a.from.includes(it.st));
  };

  /* Pure reducer: item + event -> item. Derived dates and revision counts come only from here. */
  function reduce(it, ev, brand) {
    const d = ev.d || {}, at = ev.at;
    const x = Object.assign({}, it);
    switch (ev.k) {
      case 'start':
        if (x.st === 'planned') x.st = needsScript(brand, x) && !x.sa ? 'script_wip' : 'wip';
        break;
      case 'share': {
        const script = x.st === 'script_wip' || x.st === 'script_changes' || (x.st === 'planned' && needsScript(brand, x) && !x.sa);
        if (script) { x.st = 'script_shared'; x.sv = (x.sv || 0) + 1; x.sl = d.link || x.sl; x.fss = x.fss || at; }
        else { x.st = 'shared'; x.v = (x.v || 0) + 1; x.link = d.link || x.link; x.fs = x.fs || at; }
        x.ls = at;
        break;
      }
      case 'approve':
        if (x.st === 'script_shared') { x.st = 'wip'; x.sa = at; }
        else if (x.st === 'shared') { x.ap = at; if (brand.autoFinal) { x.st = 'delivered'; x.fd = at; } else x.st = 'approved'; }
        break;
      case 'changes':
        if (x.st === 'script_shared') { x.st = 'script_changes'; x.srv = (x.srv || 0) + 1; }
        else if (x.st === 'shared') { x.st = 'changes'; x.rv = (x.rv || 0) + 1; }
        break;
      case 'deliver':
        if (x.st === 'approved') { x.st = 'delivered'; x.fd = at; if (d.link) x.link = d.link; }
        break;
      case 'hold':   if (x.st !== 'hold') { x.hs = x.st; x.st = 'hold'; } break;
      case 'resume': if (x.st === 'hold') { x.st = x.hs || 'planned'; x.hs = null; } break;
      case 'drop':   x.st = 'dropped'; break;
      case 'move':   if (d.date) x.date = d.date; break;
      case 'assign': x.who = d.who || ''; break;
    }
    return x;
  }
  const fold = (base, evs, brand) => evs.reduce((it, e) => reduce(it, e, brand), Object.assign({}, base, { st: 'planned', v: 0, sv: 0, rv: 0, srv: 0, fs: null, fss: null, sa: null, ap: null, fd: null, ls: null }));

  /* Plan generation: weekday pattern -> slots. pattern[dow][typeId] = {q, f} ; dow 0=Mon. */
  function slotsFor(brand, date) {
    const dow = (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
    const row = (brand.pattern || [])[dow] || {};
    const langs = brand.langs && brand.langs.length ? brand.langs : [''];
    const out = [];
    (brand.types || []).forEach(t => {
      const c = row[t.id]; const q = c ? +c.q || 0 : 0;
      for (let i = 0; i < q; i++) langs.forEach(l => out.push({ type: t.id, sku: (c.f || row._f || '').trim(), lang: l }));
    });
    return out;
  }
  function periodOf(brand, ref) {
    const s = brand.start || ref.slice(0, 7) + '-01';
    const months = brand.cadence === 'year' ? 12 : brand.cadence === 'quarter' ? 3 : 1;
    // the period containing ref, stepping from the plan start
    const sd = new Date(s + 'T00:00:00Z'), rd = new Date(ref + 'T00:00:00Z');
    let k = Math.floor(((rd.getUTCFullYear() - sd.getUTCFullYear()) * 12 + rd.getUTCMonth() - sd.getUTCMonth()) / months);
    if (k < 0) k = 0;
    const a = new Date(Date.UTC(sd.getUTCFullYear(), sd.getUTCMonth() + k * months, 1));
    const b = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + months, 0));
    const iso = x => x.toISOString().slice(0, 10);
    return { from: iso(a) < s ? s : iso(a), to: iso(b), months };
  }

  /* Parse a weekly plan pasted from Google Sheets (tab-separated, like the sample South Creative Plan).
     Header: Day | <focus column> | <type columns…>. Cells like "1 (City 300)" or "—". */
  function parsePaste(text, brand) {
    const rows = text.trim().split(/\r?\n/).map(r => r.split('\t').map(c => c.trim()));
    if (rows.length < 2) return null;
    const head = rows[0].map(h => h.toLowerCase());
    const norm = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const colType = head.map(h => (brand.types || []).find(t => norm(h) && (norm(h).includes(norm(t.name)) || norm(t.name).includes(norm(h)))));
    const focusCol = head.findIndex(h => /focus|sku|product/.test(h));
    const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    const pattern = Array.from({ length: 7 }, () => ({}));
    let hit = 0;
    rows.slice(1).forEach(r => {
      const di = days.indexOf((r[0] || '').slice(0, 3).toLowerCase()); if (di < 0) return;
      if (focusCol >= 0) pattern[di]._f = r[focusCol] || '';
      colType.forEach((t, ci) => {
        if (!t) return;
        const m = (r[ci] || '').match(/^(\d+)\s*(?:\((.*)\))?/);
        if (m) { pattern[di][t.id] = { q: +m[1], f: m[2] || '' }; hit++; }
      });
    });
    return hit ? pattern : null;
  }

  window.BD = { STAGES, GROUPS, ORDER, ACTIONS, PALETTE, stage, group, isDone, counts, isLate, typeOf, can, reduce, fold, slotsFor, periodOf, parsePaste };
})();
