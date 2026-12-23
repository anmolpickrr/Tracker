/* Bulk deliveries — data and rules. Tracker's Google Sheets stay the source of truth:
   tasks come from Tracker's `data` action (parsed by Tracker's own assets/data.js), changes go through `updateTask`,
   and only bulk projects (ID, period, plan) are stored separately (Tracker server: bulk_ actions, tab "Bulk projects"). */
(function () {
  'use strict';
  const IST = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d || new Date());
  const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dow = iso => (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7; // 0 = Monday
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  /* ---------- working days: Saturday and Sunday are weekly offs; Indian public holidays are marked ----------
     National holidays are fixed dates. Festival dates move each year: these follow the published central-government
     lists as far as known and should be checked against the official list each January (edit here). */
  const HOLIDAYS = {
    '2026-01-26': 'Republic Day', '2026-03-04': 'Holi', '2026-03-21': 'Eid ul-Fitr', '2026-04-03': 'Good Friday',
    '2026-05-01': 'Labour Day', '2026-08-15': 'Independence Day', '2026-10-02': 'Gandhi Jayanti', '2026-10-20': 'Dussehra',
    '2026-11-08': 'Diwali', '2026-11-24': 'Guru Nanak Jayanti', '2026-12-25': 'Christmas',
    '2027-01-01': "New Year's Day", '2027-01-14': 'Makar Sankranti / Pongal', '2027-01-26': 'Republic Day', '2027-03-10': 'Eid ul-Fitr',
    '2027-03-22': 'Holi', '2027-03-26': 'Good Friday', '2027-05-01': 'Labour Day', '2027-08-15': 'Independence Day',
    '2027-10-02': 'Gandhi Jayanti', '2027-10-09': 'Dussehra', '2027-10-29': 'Diwali', '2027-11-14': 'Guru Nanak Jayanti', '2027-12-25': 'Christmas'
  };
  const holiday = iso => HOLIDAYS[iso] || '';
  const isWeekend = iso => dow(iso) >= 5;

  /* ---------- lanes: Tracker stages grouped for bulk work ---------- */
  const LANES = [
    { k: 'script',  label: 'Brief & script',  c: '--g-script',  stages: ['Awaiting brief'], tip: 'Brief or script not ready yet. Design can start once the content status is Done.' },
    { k: 'plan',    label: 'To be picked',    c: '--g-plan',    stages: ['To be picked'], tip: 'Ready for a designer to start.' },
    { k: 'work',    label: 'In design',   c: '--g-work',    stages: ['WIP'], tip: 'Being designed or edited.' },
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
  /* ---------- the 8-step creative workflow ----------
     Design onwards comes from Tracker's own stages. The script steps before design are kept in the dashboard's
     "Bulk workflow" tab (wf), so Tracker's sheets are not changed; Script shared / approved also set Tracker's content status as before. */
  const STEPS = [
    { k: 'brief', n: 1, label: 'Brief received', short: 'Brief received', c: '--g-script' },
    { k: 'reviewed', n: 2, label: 'Brief reviewed', short: 'Brief reviewed', c: '--g-script' },
    { k: 'script_shared', n: 3, label: 'Script shared', short: 'Script shared', c: '--g-client', client: 'Script to approve' },
    { k: 'script_changes', n: 4, label: 'Script changes required', short: 'Script changes', c: '--g-changes', warn: true },
    { k: 'ready', n: 5, label: 'Ready for design', short: 'To be picked', c: '--g-plan' },
    { k: 'design', n: 5, label: 'In design', short: 'In design', c: '--g-work' },
    { k: 'review', n: 5, label: 'Internal review', short: 'Internal review', c: '--g-review' },
    { k: 'shared', n: 6, label: 'Creative shared', short: 'Creative shared', c: '--g-client', client: 'Creative to approve' },
    { k: 'changes', n: 7, label: 'Creative changes required', short: 'Creative changes', c: '--g-changes', warn: true },
    { k: 'done', n: 8, label: 'Approved & delivered', short: 'Approved', c: '--g-done' },
    { k: 'closed', n: 0, label: 'On hold / dropped', short: 'On hold', c: '--g-hold' }
  ];
  const DOTS = ['Brief received', 'Brief reviewed', 'Script shared', 'Script approved', 'Design', 'Creative shared', 'Client approval', 'Delivered'];
  const STEP = {}; STEPS.forEach(x => (STEP[x.k] = x));
  let WF = {}; // SRA ID -> { step, pid, key, added }
  const setWf = m => (WF = m || {});
  function stepOf(t) {
    const l = laneOf(t);
    if (l === 'closed') return 'closed';
    if (l === 'done') return 'done';
    if (l === 'changes') return 'changes';
    if (l === 'client') return 'shared';
    if (l === 'plan') return 'ready';
    if (l === 'review') return 'review';
    if (l !== 'script') return 'design';
    const w = (WF[t.id] || {}).step;
    if (['brief', 'reviewed', 'script_shared', 'script_changes'].includes(w)) return w;
    return /shared/i.test(t.content_status || '') ? 'script_shared' : 'brief';
  }
  const addedOf = t => (WF[t.id] || {}).added || t.req || '';
  /* Buttons shown on a task, by step and role. */
  function actionsFor(t, role) {
    const l = laneOf(t), st = stepOf(t), out = [];
    const add = (k, label, cls) => out.push({ k, label, cls: cls || '' });
    if (role === 'client') {
      if (st === 'script_shared') { add('scriptDone', 'Approve script', 'ok'); add('scriptChanges', 'Request script changes', 'warn'); }
      if (l === 'client') { add('done', 'Approve creative', 'ok'); add('changes', 'Request changes', 'warn'); }
      return out;
    }
    if (st === 'brief') add('briefReviewed', 'Brief reviewed', 'vio');
    if (st === 'reviewed' || st === 'script_changes') add('scriptShared', 'Share script with client', 'vio');
    if (st === 'script_shared' && role === 'lead') { add('scriptDone', 'Script approved', 'ok'); add('scriptChanges', 'Script changes required', 'warn'); }
    if (l === 'plan') add('work', 'Start', 'vio');
    if (l === 'work' || l === 'changes') add('review', 'Submit for review', 'vio');
    if (l === 'review' && role === 'lead') { add('client', 'Share with client', 'vio'); add('changes', 'Send back', 'warn'); }
    if (l === 'client') { add('done', 'Client approved', 'ok'); add('changes', 'Client asked for changes', 'warn'); }
    if (l === 'closed' && t.stage === 'Hold') add('work', 'Resume');
    if (['plan', 'work', 'changes', 'script'].includes(l)) add('closed', 'Hold');
    if (role === 'lead' && l !== 'closed' && l !== 'done') add('drop', 'Drop');
    return out;
  }
  /* The workflow step an action records in the Bulk workflow tab (script steps only). */
  const wfStepFor = k => ({ briefReviewed: 'reviewed', scriptShared: 'script_shared', scriptChanges: 'script_changes', scriptDone: 'design' })[k] || '';
  function fieldsFor(k, extra) {
    if (k === 'briefReviewed' || k === 'scriptChanges') return {};
    if (k === 'scriptShared') return { cstatus: 'Shared' };
    if (k === 'scriptDone') return { cstatus: 'Done' };
    if (k === 'drop') return { status: 'Deprioritised' };
    if (k === 'review') return { link: extra.link };
    return Object.assign({}, (MOVES[k] || {}).fields);
  }

  /* Tabs with client columns (Itel-27): the client's approval or change request is written to the (CLIENT) column,
     not over our own status, and sharing again resets it. Tabs without them get the usual fields. */
  function clientFields(k, t, f) {
    if (!t || !t.has_client_cols) return f;
    if (k === 'done') return { dclient: 'Delivered' };
    if (k === 'changes') return { dclient: 'Changes requested' };
    if (k === 'client') return Object.assign({}, f, { dclient: 'To be picked' });
    if (k === 'scriptDone') return { cclient: 'Delivered' };
    if (k === 'scriptChanges') return { cclient: 'Changes requested' };
    if (k === 'scriptShared') return Object.assign({}, f, { cclient: 'To be picked' });
    return f;
  }

  /* ---------- projects ---------- */
  /* Sheet-driven projects (Dec 2026): a brand with its own tab in the paid workbook (e.g. Itel-27). The project reads
     only that tab: every row there belongs to it, the plan is the rows themselves (no weekly pattern, nothing to create),
     and the period follows the tab's Design ETAs, so new rows show up on their day with no setup. */
  let TABS = {}, ALL = [];
  const setSheet = (tabs, tasks) => { TABS = tabs || {}; ALL = tasks || []; };
  const sheetSrc = p => (p && p.cfg && /^paid/.test(p.cfg.src || '') && p.cfg.src) || '';
  // Same key as projKey_ in Code.gs, for a sheet + tab picked in Setup.
  const projKey = (id, tab) => 'paid' + String(tab).replace(/[^A-Za-z0-9]/g, '').slice(0, 24) + 'X' + String(id).replace(/[^A-Za-z0-9]/g, '').slice(0, 6);
  const tabName = k => TABS[k] || (ALLP.find(p => p.cfg && p.cfg.src === k && p.cfg.sheet) || { cfg: { sheet: {} } }).cfg.sheet.tab || '';
  let ALLP = []; const setProjs = ps => { ALLP = ps || []; };
  const tabFor = brand => { const b = norm(brand); if (!b) return ''; const ks = Object.keys(TABS); return ks.find(k => ALL.some(t => t.src === k && norm(t.brand) === b)) || ks.find(k => norm(TABS[k]).startsWith(b)) || ''; };
  const isReq = t => !!String(t.id || '').trim(); // a row with no Creative ID is a blank or stray row, not a request
  const tabTasks = k => ALL.filter(t => t.src === k && isReq(t));
  function sheetSpan(p) { const ds = tabTasks(sheetSrc(p)).map(dayOf).filter(Boolean).sort(); return ds.length ? { from: ds[0], to: ds[ds.length - 1] } : null; }
  const inProject = (t, p) => !isReq(t) ? false : sheetSrc(p) ? t.src === p.cfg.src : norm(t.brand) === norm(p.brand) && dayOf(t) >= p.from && dayOf(t) <= p.to;
  function slotsFor(p, date) {
    if (sheetSrc(p)) return [];
    const cfg = p.cfg || {}, row = (cfg.pattern || [])[dow(date)] || {};
    const langs = cfg.langs && cfg.langs.length ? cfg.langs : [''];
    const out = [];
    (cfg.types || []).forEach(ty => { const c = row[ty.name]; const q = c ? +c.q || 0 : 0; for (let i = 0; i < q; i++) langs.forEach(l => out.push({ type: ty.name, topic: [c.f || row._f || '', l].filter(Boolean).join(' · '), script: !!ty.script, designer: ty.owner || '' })); });
    return out;
  }
  function planTotals(p, from, to) {
    const per = {}; let total = 0, days = 0;
    if (sheetSrc(p)) { const ds = new Set(); tabTasks(sheetSrc(p)).forEach(t => { const d = dayOf(t); if (!counts(t) || !d || d < from || d > to) return; ds.add(d); total++; per[t.type] = (per[t.type] || 0) + 1; }); days = ds.size; return { per, total, days, avg: days ? total / days : 0 }; }
    for (let d = from; d <= to; d = addDays(d, 1)) { const s = slotsFor(p, d); if (s.length) days++; total += s.length; s.forEach(x => (per[x.type] = (per[x.type] || 0) + 1)); }
    return { per, total, days, avg: days ? total / days : 0 };
  }
  /* Planned slots with no request yet, from `from` to the project end. Matched per day and type. */
  function missing(p, tasks, from) {
    if (sheetSrc(p)) return [];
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

  /* ---------- requirements from the linked Google Sheet (read only) ----------
     One header row per tab. Recognised columns (any order, any case): Brand, Project, Creative type, Topic / SKU,
     Language, Quantity, Start date, Due date, Script needed, Owner, Brief / notes, Requirement ID. A tab without a
     Brand column uses the tab name as the brand. Each creative gets a stable key, so importing again never duplicates. */
  const MONS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function parseDate(v) {
    const s = String(v || '').trim(); let m;
    if (!s) return '';
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return ymd(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/))) return ymd(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2], +m[1]); // Indian dd/mm/yyyy
    if ((m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-,]*(\d{2,4})?$/))) return MONS[m[2].toLowerCase()] ? ymd(m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : +IST().slice(0, 4), MONS[m[2].toLowerCase()], +m[1]) : '';
    if ((m = s.match(/^([A-Za-z]{3})[A-Za-z]*\s+(\d{1,2}),?\s*(\d{4})?$/))) return MONS[m[1].toLowerCase()] ? ymd(m[3] ? +m[3] : +IST().slice(0, 4), MONS[m[1].toLowerCase()], +m[2]) : '';
    return '';
  }
  function ymd(y, m, d) { if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return ''; return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; }
  const yes = v => /^(y|yes|true|1|needed|required)$/i.test(String(v || '').trim());
  function hashStr(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); }
  function parseReqs(book) {
    const out = [], skipped = [];
    (book.tabs || []).forEach(tab => {
      const V = tab.values || []; let hr = -1;
      for (let i = 0; i < Math.min(10, V.length); i++) if (V[i].some(c => /^(creative\s*)?type$|format|brand/i.test(String(c).trim()))) { hr = i; break; }
      if (hr < 0) return;
      const H = V[hr].map(c => String(c).trim().toLowerCase()), used = new Set();
      const col = (re, not) => { const i = H.findIndex((h, j) => !used.has(j) && re.test(h) && !(not && not.test(h))); if (i >= 0) used.add(i); return i; };
      const c = {};
      c.ref = col(/^(req(uirement)?\.?\s*(id|no|#)|ref(erence)?(\s*id)?|id)$/);
      c.brand = col(/brand|client/);
      c.project = col(/project|campaign/);
      c.script = col(/script/);
      c.type = col(/(creative\s*)?type|format/);
      c.lang = col(/lang/);
      c.qty = col(/qty|quantity|count|no\.?\s*of|number/);
      c.start = col(/start|from|week|added|received/);
      c.due = col(/due|deadline|deliver|eta|end|^to$|date/);
      c.owner = col(/owner|designer|assign|editor/);
      c.brief = col(/brief|note|comment|link|remark/);
      c.topic = col(/topic|sku|product|title|requirement|description|concept|theme|name/);
      if (c.type < 0) return;
      const seen = {};
      for (let i = hr + 1; i < V.length; i++) {
        const r = V[i], g = k => c[k] >= 0 ? String(r[c[k]] == null ? '' : r[c[k]]).trim() : '';
        const brand = g('brand') || (c.brand < 0 ? tab.name : ''), type = g('type');
        if (!type && !g('topic')) continue;
        if (!brand || !type) { skipped.push({ tab: tab.name, row: i + 1, why: !brand ? 'no brand' : 'no creative type' }); continue; }
        const due = parseDate(g('due')), start = parseDate(g('start'));
        if (g('due') && !due) { skipped.push({ tab: tab.name, row: i + 1, why: 'due date not readable: ' + g('due') }); continue; }
        const langs = g('lang') ? g('lang').split(/\s*[,/+]\s*/).filter(Boolean) : [''];
        const qty = Math.max(1, Math.min(200, parseInt(g('qty'), 10) || 1));
        const base = g('ref') ? 'ref:' + norm(brand) + ':' + g('ref') : 'r:' + hashStr([book.id || '', tab.name, norm(brand), norm(g('project')), norm(type), norm(g('topic'))].join('|'));
        const occ = seen[base] = (seen[base] || 0) + 1; // identical rows are separate requirements
        langs.forEach(lang => { for (let n = 1; n <= qty; n++) out.push({
          key: base + (occ > 1 ? '~' + occ : '') + (lang ? '@' + norm(lang) : '') + (qty > 1 ? '#' + n : ''),
          brand, project: g('project'), type, topic: [g('topic'), lang].filter(Boolean).join(' · '), lang, start, due,
          script: c.script >= 0 ? yes(g('script')) : /video|ugc|reel|script/i.test(type), owner: g('owner'), brief: g('brief'), tab: tab.name, row: i + 1 }); });
      }
    });
    return { reqs: out, skipped };
  }
  /* Spread requirements over working days: never before the day they were added (or today), never after their due date.
     Each one goes to the least busy allowed day, counting what is already scheduled. workdays: 0 = Monday … 6 = Sunday. */
  function distribute(reqs, o) {
    const load = Object.assign({}, o.load || {}), wd = o.workdays || [0, 1, 2, 3, 4, 5], out = [];
    const sorted = reqs.slice().sort((a, b) => (a.due || o.to || '') < (b.due || o.to || '') ? -1 : 1);
    sorted.forEach(r => {
      const lo = [r.start, o.from, o.added].filter(Boolean).sort().pop();
      let hi = r.due || o.to || addDays(lo, 6); if (hi < lo) hi = lo;
      let best = '', bl = Infinity;
      for (let d = lo; d <= hi; d = addDays(d, 1)) { if (!wd.includes(dow(d))) continue; const l = load[d] || 0; if (l < bl) { bl = l; best = d; } }
      best = best || hi; load[best] = (load[best] || 0) + 1;
      out.push(Object.assign({}, r, { date: best, min: lo }));
    });
    return out;
  }
  /* Which project each requirement belongs to: same brand, and the same project name when the sheet gives one. */
  function projectFor(r, projects) {
    const same = projects.filter(p => norm(p.brand) === norm(r.brand));
    if (r.project) return same.find(p => norm((p.cfg || {}).name) === norm(r.project)) || null;
    return same.find(p => !(p.cfg || {}).name && (!r.due || (r.due >= p.from && r.due <= p.to))) || same.find(p => !(p.cfg || {}).name) || null;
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

  /* Last loaded data kept on this device (IndexedDB, per signed-in person) so the page draws at once on the next
     visit while the live data loads. Replaced on every load; cleared when access is refused. */
  const Store = (() => {
    const db = () => new Promise((res, rej) => { try { const r = indexedDB.open('co-bulk', 1); r.onupgradeneeded = () => r.result.createObjectStore('d'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); } });
    return {
      put: async (k, v) => { try { const d = await db(); d.transaction('d', 'readwrite').objectStore('d').put(Object.assign({ at: Date.now() }, v), k); } catch (e) { /* only a speed-up */ } },
      get: async k => { try { const d = await db(); return await new Promise(res => { const r = d.transaction('d').objectStore('d').get(k); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); }); } catch (e) { return null; } },
      clear: async () => { try { const d = await db(); d.transaction('d', 'readwrite').objectStore('d').clear(); } catch (e) { /* none */ } }
    };
  })();

  /* ---------- transport: Tracker's server (inside Apps Script) or the demo ---------- */
  const GAS = !!window.CO_GAS;
  const Live = {
    mode: 'live', session: '',
    run(payload, ms) {
      return new Promise((ok, no) => {
        const tm = setTimeout(() => no(new Error('The server took too long to answer. Try again.')), ms || 60000);
        google.script.run.withSuccessHandler(t => { clearTimeout(tm); try { const b = JSON.parse(t); b.ok === false ? no(Object.assign(new Error(b.error === 'forbidden' ? 'Your Tracker permissions do not allow this.' : b.error === 'no_bulk' ? 'You do not have Bulk deliveries access. Ask an admin to give it to you.' : b.error || 'Failed'), { body: b })) : ok(b); } catch (e) { no(e); } })
          .withFailureHandler(e => { clearTimeout(tm); no(e); }).gasCall(JSON.stringify(Object.assign({ session: this.session, app: 'bulk' }, payload)));
      });
    },
    async init() {
      const b = await this.run({ action: 'gasSignin', intent: 'login' }, 60000);
      if (b.status === 'area') throw new Error('You do not have Bulk deliveries access. Ask an admin to give it to you in Tracker → Access.');
      if (b.status && b.status !== 'approved') throw new Error('Your Tracker access is ' + b.status + '. Open Tracker to request access.');
      this.session = b.session || '';
      const u = b.user || {};
      return { name: u.name || u.email, email: u.email, role: u.owner || u.role === 'Admin' ? 'lead' : 'member', perms: u.perms || {}, photo: u.photo || '' };
    },
    async data(fresh) { const body = await this.run({ action: 'data', fresh: !!fresh }, 120000); this.lastBody = body; return this.parse(body); },
    parse(body) {
      const src = body.sources || {};
      const keys = Object.keys(src).filter(k => !src[k].error && CODATA.kindOf(k, src[k].kind) !== 'team');
      const teamKey = Object.keys(src).find(k => CODATA.kindOf(k, src[k].kind) === 'team');
      const team = CODATA.parseTeam(teamKey ? src[teamKey] : null);
      const known = team.flatMap(m => [m.name].concat(String(m.aliases || '').split(',').map(x => x.trim()).filter(x => x.includes(' '))));
      const tasks = CODATA.buildTasks(keys.map(k => ({ kind: CODATA.kindOf(k, src[k].kind), rows: CODATA.parseSource(CODATA.kindOf(k, src[k].kind), src[k], k) })), undefined, known);
      const tabs = {}; keys.forEach(k => { if (k !== 'paid' && CODATA.kindOf(k, src[k].kind) === 'paid' && src[k].tab) tabs[k] = src[k].tab; });
      return { tabs, tasks: Array.from(tasks), team: team.filter(m => !/inactive|left/i.test(m.status || '')).map(m => m.name), ver: body.ver };
    },
    async ver() { const b = await this.run({ action: 'ver' }, 20000); return b.ver; },
    async deployCheck() { return this.run({ action: 'bulkDeployCheck' }, 60000); },
    async projects() { return (await this.run({ action: 'bulkProjects' })).projects || []; },
    async saveProject(p) { return this.run({ action: 'bulkProjectSave', p }); },
    async deleteProject(pid) { return this.run({ action: 'bulkProjectDelete', p: { pid } }); },
    async update(t, fields) { return this.run({ action: 'updateTask', source: t.src, id: t.id, row: t.row, fields }, 60000); },
    async create(rows, pid) { return this.run({ action: 'bulkCreate', rows, pid }, 120000); },
    async note(ids, text, kind) { return this.run({ action: 'bulkNote', ids, text, kind }); },
    async history(ids) { return (await this.run({ action: 'bulkHistory', ids }, 90000)).events || []; },
    async workflow() { return (await this.run({ action: 'bulkWorkflow' }, 60000)).wf || {}; },
    async step(ids, step, pid, note) { return this.run({ action: 'bulkStep', ids, step, pid, note }); },
    async sheetTabs(url) { return this.run({ action: 'bulkSheetTabs', url }, 60000); },
    async readSheet(url) { return this.run({ action: 'bulkSheetRead', url }, 120000); },
    async importReqs(pid, rows) { return this.run({ action: 'bulkImport', pid, rows }, 240000); }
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
    async deployCheck() { return { ok: true, inSync: true, copies: [] }; },
    async projects() { return this.P; },
    async saveProject(p) { if (p.cfg && p.cfg.sheet) p.cfg.src = p.cfg.sheet.tab === 'Nova-27' && TABS.paidNova27 ? 'paidNova27' : projKey(p.cfg.sheet.id, p.cfg.sheet.tab); if (!p.pid) { let n = 1; const base = 'SRAID-' + p.brand.replace(/[^A-Za-z0-9]/g, '').replace(/^./, c => c.toUpperCase()); while (this.P.some(x => x.pid === base + String(n).padStart(2, '0'))) n++; p.pid = base + String(n).padStart(2, '0'); this.P.push(p); } else this.P[this.P.findIndex(x => x.pid === p.pid)] = p; return { pid: p.pid, projects: this.P }; },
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
    async history(ids) { const s = new Set(ids); return this.E.filter(e => s.has(e.id)); },
    W: null,
    async workflow() {
      if (!this.W) { this.W = {}; let k = 7; this.T.forEach(t => { if (laneOf(t) === 'script') this.W[t.id] = { step: ['brief', 'reviewed', 'script_shared', 'script_shared', 'script_changes'][(k = (k * 31 + 7) % 97) % 5], added: t.req }; }); }
      return this.W;
    },
    async step(ids, step) { ids.forEach(id => { this.W[id] = Object.assign({}, this.W[id], { step }); this.E.push({ id, at: new Date().toISOString(), who: 'You', field: 'Script step', after: (STEP[step] || {}).label || step, action: 'Task updated' }); }); return { ok: true }; },
    async sheetTabs() { return { id: 'demoSheet0123456789abcdef', title: 'Demo · Brand requests', tabs: [{ name: 'Nova-27', rows: 24, fits: true }, { name: 'Notes', rows: 3, fits: false }] }; },
    async readSheet() {
      const t = IST(), d = n => { const [y, m, dd] = addDays(t, n).split('-'); return `${dd}/${m}/${y}`; };
      return { title: 'Demo · Bulk requirements', id: 'demo', tabs: [
        { name: 'Requirements', values: [
          ['Req ID', 'Brand', 'Project', 'Creative type', 'Topic / SKU', 'Language', 'Qty', 'Start date', 'Due date', 'Script needed', 'Owner', 'Brief'],
          ['NM-101', 'Nova Mobile', '', 'Static', 'Year-end sale banner', 'Hindi, Tamil', '2', d(0), d(4), 'No', 'Riya', ''],
          ['NM-102', 'Nova Mobile', '', 'Video', 'Nano Pro unboxing', 'Hindi', '1', d(0), d(6), 'Yes', 'Kabir', ''],
          ['PF-001', 'Pebble Foods', 'Winter menu', 'Static', 'Hot chocolate launch', '', '6', d(0), d(6), 'No', 'Sana', ''],
          ['PF-002', 'Pebble Foods', 'Winter menu', 'Reel', 'Kitchen behind the scenes', '', '3', d(1), d(10), 'Yes', 'Kabir', ''],
          ['PF-003', 'Pebble Foods', 'Winter menu', 'Carousel', 'Soup range', '', '4', d(2), d(9), '', 'Riya', '']] }] };
    },
    async importReqs(pid, rows) {
      this.W = this.W || {}; const have = new Set(Object.values(this.W).map(w => w.key).filter(Boolean));
      const fresh = rows.filter(r => !have.has(r.key)), { ids } = await this.create(fresh, pid);
      ids.forEach((id, i) => (this.W[id] = { step: fresh[i].script ? 'brief' : 'design', pid, key: fresh[i].key, added: IST() }));
      return { ok: true, ids, skipped: rows.length - fresh.length };
    }
  };

  window.BK = { holiday, isWeekend, HOLIDAYS, tabsAll: () => TABS, projKey, setProjs, clientFields, setSheet, sheetSrc, tabName, tabFor, tabTasks, sheetSpan, wfAll: () => WF, STEPS, STEP, DOTS, stepOf, setWf, addedOf, wfStepFor, parseReqs, parseDate, distribute, projectFor, IST, addDays, dow, norm, LANES, laneOf, laneDef, counts, isDone, isLate, dayOf, MOVES, actionsFor, fieldsFor, inProject, slotsFor, planTotals, missing, bulkCandidates, learnPattern, timeline, GAS,
    Store, api: GAS ? Live : /[?&]demo\b/.test(location.search) ? Demo : null, Demo };
})();
