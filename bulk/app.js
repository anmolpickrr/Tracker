/* Bulk deliveries — single-view UI. */
(function () {
  'use strict';
  const BD = window.BD, { istDay, addDays } = window.BDB, DB = window.BDB.adapter;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('en-IN');
  const N = n => nf.format(n || 0);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const dLabel = iso => { const [y, m, d] = iso.split('-'); return `${+d} ${MON[m - 1]}`; };
  const tLabel = at => at ? new Date(at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
  const ago = at => { const s = (Date.now() - Date.parse(at)) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; };
  const days = (a, b) => a && b ? Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 864e5 * 10) / 10) : null;
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;

  const S = { me: null, people: [], brands: [], brand: null, month: istDay().slice(0, 7), items: [], period: null, feed: [], view: localStorage.getItem('bulk.view') || 'cal', sel: new Set(), sort: ['date', 1], page: 1 };
  const F = { q: '', types: new Set(), g: '', who: '', late: false };
  const today = () => istDay();
  const role = () => S.me.role;
  const person = id => S.people.find(p => p.id === id) || { name: id || '—' };
  const tname = id => BD.typeOf(S.brand, id).name;
  const tcol = id => BD.typeOf(S.brand, id).c || '--t8';
  const gcol = g => BD.GROUPS[g].c;

  /* ---------- boot ---------- */
  document.documentElement.dataset.theme = localStorage.getItem('bulk.theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  async function boot() {
    let r;
    try { r = await DB.init(window.BDB.cfg); } catch (e) { return fatal('Could not connect. ' + e.message); }
    if (r.needLogin) return loginScreen();
    if (r.noAccess) return fatal(`${esc(r.email)} doesn't have access yet. Ask the Creative Head to add you.`);
    Object.assign(S, { me: r.me, people: r.people, brands: r.brands });
    const want = new URLSearchParams(location.search).get('brand') || localStorage.getItem('bulk.brand');
    S.brand = S.brands.find(b => b.id === want) || S.brands[0] || null;
    DB.onChange = () => { clearTimeout(S._rt); S._rt = setTimeout(() => loadMonth(true), 600); };
    renderShell(); await loadMonth();
    if (DB.mode === 'live') setInterval(() => !document.hidden && loadMonth(true), 60000);
  }
  function fatal(msg) { document.body.innerHTML = `<div class="login"><div class="logo"><i></i>Bulk deliveries</div><p>${msg}</p><button class="btn" onclick="location.reload()">Try again</button></div>`; }
  function loginScreen() {
    document.body.innerHTML = `<form class="login" id="lg"><div class="logo"><i></i>Bulk deliveries</div><p class="muted">Sign in with your work email. We'll send you a one-time link.</p><input class="inp" type="email" required placeholder="you@company.com" id="em"><button class="btn pri">Send sign-in link</button><p class="muted cap" id="lgm"></p></form>`;
    $('#lg').onsubmit = async e => { e.preventDefault(); const { error } = await DB.login($('#em').value.trim()); $('#lgm').textContent = error ? error.message : 'Check your inbox for the sign-in link.'; };
  }

  async function loadMonth(quiet) {
    if (!S.brand) { renderMain(); return; }
    const from = S.month + '-01', to = lastDay(S.month);
    try {
      const p = BD.periodOf(S.brand, from > today() || to < today() ? from : today());
      const [items, st, feed] = await Promise.all([DB.items(S.brand.id, from, to), DB.stats(S.brand.id, p.from, p.to), DB.feed(S.brand.id)]);
      Object.assign(S, { items, period: Object.assign(p, st), feed });
      S.sel.forEach(id => !items.some(i => i.id === id) && S.sel.delete(id));
    } catch (e) { toast('Could not load: ' + e.message, true); }
    renderMain(quiet); renderFeed();
    if (D.open) D.refresh();
  }
  const lastDay = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

  /* ---------- filters ---------- */
  const match = (it, skipG) => {
    if (F.types.size && !F.types.has(it.type)) return false;
    if (!skipG && F.g && BD.group(it) !== F.g) return false;
    if (F.who && it.who !== F.who) return false;
    if (F.late && !BD.isLate(it, today())) return false;
    if (F.q) { const q = F.q.toLowerCase(); if (![it.id, it.sku, it.lang, tname(it.type), person(it.who).name, BD.stage(it).label].join(' ').toLowerCase().includes(q)) return false; }
    return true;
  };
  const filtered = skipG => S.items.filter(i => match(i, skipG));

  /* ---------- shell ---------- */
  function renderShell() {
    const client = role() === 'client';
    document.body.innerHTML = `
    <div class="app">
      <aside class="rail">
        <div class="logo"><i></i>Bulk deliveries</div>
        <div class="search"><input class="inp" id="bq" placeholder="Find a brand" style="width:100%" aria-label="Find a brand"></div>
        <h6>${client ? 'Your brands' : 'Brands'} <span class="num">· ${S.brands.length}</span></h6>
        <div class="brands" id="brands"></div>
        ${role() === 'admin' ? '<button class="btn sm" id="newb" style="margin:8px 4px">+ New brand</button>' : ''}
        <div class="me">
          ${DB.mode === 'demo' ? `<label class="fld">View as (demo)<select class="inp" id="as">${S.people.map(p => `<option value="${p.id}" ${p.id === S.me.id ? 'selected' : ''}>${esc(p.name)}${p.role === 'client' ? '' : p.role === 'admin' ? ' · Admin' : ' · Team'}</option>`).join('')}</select></label>` : `<div class="row"><b>${esc(S.me.name)}</b><span class="pill">${esc(S.me.role)}</span></div>`}
          <div class="row"><button class="btn sm" id="theme">Theme</button>${DB.mode === 'demo' ? '<button class="btn sm ghost" id="reset">Reset demo</button>' : '<button class="btn sm ghost" id="out">Sign out</button>'}</div>
          ${DB.mode === 'demo' ? '<div class="demo">Demo data, saved only on this device. Connect Supabase to go live (see bulk/README.md).</div>' : ''}
        </div>
      </aside>
      <main class="main"><div class="head" id="head"></div><div class="body" id="body"></div></main>
      <aside class="side"><div class="row"><h6 style="margin:4px 4px 8px">Activity</h6><span class="grow"></span><span class="pill"><span class="d" style="color:var(--ok)"></span>${DB.mode === 'live' ? 'Live' : 'Demo'}</span></div><div class="feed" id="feed"></div></aside>
    </div>
    <div class="scrim" id="scrim"></div><section class="drawer" id="drawer" aria-label="Details" role="dialog"></section>
    <dialog class="dlg" id="dlg"></dialog><div class="toast" id="toast" role="status"></div>`;
    renderBrands();
    $('#bq').oninput = renderBrands;
    $('#theme').onclick = () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; localStorage.setItem('bulk.theme', t); };
    if ($('#as')) $('#as').onchange = e => { DB.setAs(e.target.value); location.reload(); };
    if ($('#reset')) $('#reset').onclick = async () => { if (confirm('Reset all demo data on this device?')) { await DB.reset(); location.reload(); } };
    if ($('#out')) $('#out').onclick = () => DB.logout();
    if ($('#newb')) $('#newb').onclick = () => setup(null);
    $('#scrim').onclick = () => D.close();
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && D.open && !$('#dlg').open) D.close();
      if (e.target.matches('input,textarea,select')) return;
      if (e.key === '/') { e.preventDefault(); $('#q') && $('#q').focus(); }
      if (D.open && D.item && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); D.step(e.key === 'ArrowDown' ? 1 : -1); }
    });
  }
  function renderBrands() {
    const q = ($('#bq') && $('#bq').value || '').toLowerCase();
    $('#brands').innerHTML = S.brands.filter(b => b.name.toLowerCase().includes(q)).map(b => `
      <button class="brand ${S.brand && b.id === S.brand.id ? 'on' : ''}" data-b="${b.id}">
        <span class="av" style="background:var(${b.c || '--t1'})">${esc(b.code.slice(0, 2))}</span>
        <span style="min-width:0"><b>${esc(b.name)}</b><small>${{ month: 'Monthly', quarter: 'Quarterly', year: 'Yearly' }[b.cadence]} · ${b.types.length} types</small></span>
      </button>`).join('') || '<p class="muted cap" style="padding:8px">No brands match.</p>';
    $('#brands').onclick = e => { const b = e.target.closest('[data-b]'); if (!b) return; S.brand = S.brands.find(x => x.id === b.dataset.b); localStorage.setItem('bulk.brand', S.brand.id); F.types.clear(); F.who = ''; S.sel.clear(); renderBrands(); D.close(); loadMonth(); };
  }

  /* ---------- header + body ---------- */
  function renderMain(quiet) {
    if (!S.brand) { $('#head').innerHTML = '<h1 class="title">No brands yet</h1>'; $('#body').innerHTML = `<div class="empty">${role() === 'admin' ? 'Add your first brand to start planning deliveries.' : 'You have not been added to a brand yet.'}</div>`; return; }
    const b = S.brand, [y, m] = S.month.split('-'), admin = role() === 'admin', client = role() === 'client';
    const tc = {}; filtered().forEach(i => tc[i.type] = (tc[i.type] || 0) + 1);
    const team = [...new Set(S.items.map(i => i.who).filter(Boolean))];
    if (!quiet || !$('#q')) $('#head').innerHTML = `
      <div class="row"><span class="crumb">${client ? 'Your deliveries' : 'Brands'} › ${{ month: 'Monthly', quarter: 'Quarterly', year: 'Yearly' }[b.cadence]} plan${b.langs.length ? ` · ${b.langs.length} languages` : ''}</span><span class="grow"></span>
        ${admin ? '<button class="btn sm" id="setup">Brand setup</button>' : ''}
        ${!client ? '<button class="btn sm" id="add1">+ Add delivery</button>' : ''}
        <button class="btn sm" id="csv">Export CSV</button></div>
      <div class="row">
        <h1 class="title">${esc(b.name)}</h1><span class="grow"></span>
        <button class="btn sm ghost" data-mv="-1" aria-label="Previous month">‹</button>
        <b style="font:500 16px var(--fd);min-width:92px;text-align:center">${MON[m - 1]} ${y}</b>
        <button class="btn sm ghost" data-mv="1" aria-label="Next month">›</button>
        <button class="btn sm" data-mv="0">Today</button>
        <div class="seg" id="views">${[['cal', 'Calendar'], ['board', 'Board'], ['table', 'Table']].map(([k, l]) => `<button data-v="${k}" class="${S.view === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      </div>
      <div class="row">
        <div class="search"><input class="inp" id="q" placeholder="Search ID, product, language, person" value="${esc(F.q)}" aria-label="Search deliveries"></div>
        <div class="types" id="types"><button class="chip ${F.types.size ? '' : 'on'}" data-t="">All <span class="n">${N(Object.values(tc).reduce((a, c) => a + c, 0))}</span></button>${b.types.map(t => `<button class="chip ${F.types.has(t.id) ? 'on' : ''}" data-t="${t.id}"><span class="d" style="background:var(${t.c})"></span>${esc(t.name)} <span class="n">${N(tc[t.id] || 0)}</span></button>`).join('')}</div>
        <span class="grow"></span>
        <select class="inp" id="g" aria-label="Stage"><option value="">All stages</option>${BD.ORDER.map(g => `<option value="${g}" ${F.g === g ? 'selected' : ''}>${BD.GROUPS[g].label}</option>`).join('')}</select>
        ${!client ? `<select class="inp" id="who" aria-label="Person"><option value="">Everyone</option>${team.map(w => `<option value="${w}" ${F.who === w ? 'selected' : ''}>${esc(person(w).name)}</option>`).join('')}</select>` : ''}
        <button class="chip ${F.late ? 'on' : ''}" id="late"><span class="d" style="background:var(--bad)"></span>Late</button>
      </div>`;
    wireHead();
    renderBody();
  }
  function wireHead() {
    const h = $('#head');
    h.querySelectorAll('[data-mv]').forEach(x => x.onclick = () => { const d = +x.dataset.mv; if (!d) S.month = today().slice(0, 7); else { let [y, m] = S.month.split('-').map(Number); m += d; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } S.month = `${y}-${String(m).padStart(2, '0')}`; } S.sel.clear(); loadMonth(); });
    h.querySelectorAll('[data-v]').forEach(x => x.onclick = () => { S.view = x.dataset.v; localStorage.setItem('bulk.view', S.view); S.page = 1; renderMain(); });
    $('#q').oninput = e => { F.q = e.target.value; S.page = 1; renderBody(); };
    $('#types').onclick = e => { const c = e.target.closest('[data-t]'); if (!c) return; const t = c.dataset.t; if (!t) F.types.clear(); else F.types.has(t) ? F.types.delete(t) : F.types.add(t); renderMain(); };
    $('#g').onchange = e => { F.g = e.target.value; renderMain(); };
    if ($('#who')) $('#who').onchange = e => { F.who = e.target.value; renderMain(); };
    $('#late').onclick = () => { F.late = !F.late; renderMain(); };
    if ($('#setup')) $('#setup').onclick = () => setup(S.brand);
    if ($('#add1')) $('#add1').onclick = addOne;
    $('#csv').onclick = exportCsv;
  }
  function renderBody() {
    const body = $('#body'), top = body.scrollTop;
    body.innerHTML = kpis() + `<div class="fade">${S.view === 'cal' ? calendar() : S.view === 'board' ? board() : table()}</div>` + bulkBar();
    body.scrollTop = top;
    body.onclick = onBodyClick; body.onchange = onBodyChange;
  }

  /* ---------- KPIs ---------- */
  function kpis() {
    const L = filtered(true).filter(BD.counts), t = today(), client = role() === 'client';
    const done = L.filter(BD.isDone).length, total = L.length;
    const dueToday = L.filter(i => i.date === t), dtDone = dueToday.filter(BD.isDone).length;
    const withClient = L.filter(i => BD.group(i) === 'client');
    const oldest = withClient.reduce((m, i) => Math.max(m, days(i.ls, new Date().toISOString()) || 0), 0);
    const oldestD = Math.round(oldest);
    const ch = L.filter(i => BD.group(i) === 'changes').length;
    const revs = L.reduce((a, i) => a + (i.rv || 0), 0), srevs = L.reduce((a, i) => a + (i.srv || 0), 0);
    const late = L.filter(i => BD.isLate(i, t)).length;
    const appr = L.filter(i => i.ap), ftr = appr.filter(i => !i.rv).length;
    const p = S.period || {};
    const fill = Math.round(pct(done, total)), aw = Math.round(pct(done + withClient.length, total));
    const dots = Array.from({ length: 100 }, (_, i) => `<i class="${i < fill ? 'f' : i < aw ? 'a' : ''}"></i>`).join('');
    const k = (g, label, v, sub, c) => `<button class="kpi ${F.g === g ? 'on' : ''}" data-kg="${g}"><div class="l"><span class="d" style="background:var(${c})"></span>${label}</div><div class="v num">${v}</div><div class="s">${sub}</div></button>`;
    return `<div class="kpis">
      <div class="kpi hero"><div class="l">Approved this month</div><div class="row" style="align-items:baseline"><div class="v num">${N(done)}<span style="font-size:18px;opacity:.6"> / ${N(total)}</span></div><span class="grow"></span><b class="num" style="font:500 22px var(--fd)">${pct(done, total)}%</b></div>
        <div class="dots" aria-hidden="true">${dots}</div>
        <div class="s">${S.brand.cadence !== 'month' ? `${S.brand.cadence === 'quarter' ? 'Quarter' : 'Year'} ${dLabel(p.from || t)} – ${dLabel(p.to || t)}: <b class="num">${N(p.done)} / ${N(p.planned)}</b> · ` : ''}${N(withClient.length)} more waiting on review</div></div>
      ${k('', 'Due today', `${N(dtDone)}<span style="font-size:16px;color:var(--muted)">/${N(dueToday.length)}</span>`, 'approved / planned', '--fg')}
      ${k('client', client ? 'Waiting for your review' : 'With client', N(withClient.length), withClient.length ? `oldest ${oldestD} day${oldestD === 1 ? '' : 's'}` : 'nothing waiting', '--g-client')}
      ${k('changes', 'Changes requested', N(ch), `${N(revs)} creative · ${N(srevs)} script revisions`, '--g-changes')}
      ${k('late', 'Late', N(late), 'past date, not yet shared', '--bad')}
      <div class="kpi"><div class="l"><span class="d" style="background:var(--ok)"></span>First-time right</div><div class="v num">${appr.length ? pct(ftr, appr.length) + '%' : '—'}</div><div class="s">${appr.length ? (revs / appr.length).toFixed(1) + ' revisions per approval' : 'no approvals yet'}</div></div>
    </div>`;
  }

  /* ---------- calendar ---------- */
  function calendar() {
    const [y, m] = S.month.split('-').map(Number), first = `${S.month}-01`, last = lastDay(S.month), t = today();
    const lead = (new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7;
    const byDay = {}; filtered().forEach(i => (byDay[i.date] = byDay[i.date] || []).push(i));
    let html = WD.map(w => `<div class="wd">${w}</div>`).join('');
    for (let i = 0; i < lead; i++) html += '<div></div>';
    for (let d = first; d <= last; d = addDays(d, 1)) {
      const L = (byDay[d] || []).filter(BD.counts), done = L.filter(BD.isDone).length, late = L.filter(i => BD.isLate(i, t)).length;
      const per = {}; L.forEach(i => { const p = per[i.type] = per[i.type] || [0, 0]; p[1]++; if (BD.isDone(i)) p[0]++; });
      const fl = ['client', 'changes'].filter(g => L.some(i => BD.group(i) === g));
      html += `<button class="day ${d === t ? 'today' : ''} ${D.day === d && D.open ? 'sel' : ''}" data-day="${d}" aria-label="${dLabel(d)}: ${done} of ${L.length} approved">
        <div class="top"><span class="dn">${+d.slice(8)}</span>${L.length ? `<span class="ct num">${done}/${L.length}</span>` : ''}</div>
        ${S.brand.types.filter(tp => per[tp.id]).map(tp => `<div class="tl"><i class="d" style="background:var(${tp.c})"></i><span>${esc(tp.name)}</span><em class="${per[tp.id][0] === per[tp.id][1] ? 'done' : ''}">${per[tp.id][0]}/${per[tp.id][1]}</em></div>`).join('')}
        <div class="flags">${late ? `<b class="lt num">${late} late</b>` : ''}${fl.map(g => `<i style="background:var(${gcol(g)})" title="${BD.GROUPS[g].label}"></i>`).join('')}</div>
        ${L.length ? `<div class="pb"><i style="width:${pct(done, L.length)}%"></i></div>` : ''}
      </button>`;
    }
    return `<div class="cal">${html}</div>`;
  }

  /* ---------- board ---------- */
  function board() {
    const L = filtered(), CAP = 40;
    return `<div class="board">${BD.ORDER.filter(g => !F.g || F.g === g).map(g => {
      const col = L.filter(i => BD.group(i) === g).sort((a, b) => a.date < b.date ? -1 : 1);
      return `<div class="col"><h4><span class="pill st" style="--c:var(${gcol(g)})"><span class="d"></span>${BD.GROUPS[g].label}</span><span class="n">${N(col.length)}</span></h4>
        ${col.slice(0, CAP).map(card).join('')}${col.length > CAP ? `<button class="btn sm ghost" data-g2t="${g}">+ ${N(col.length - CAP)} more in table</button>` : ''}
        ${!col.length ? '<div class="more">Nothing here</div>' : ''}</div>`;
    }).join('')}</div>`;
  }
  const card = i => `<button class="card" data-it="${i.id}" style="--c:var(${tcol(i.type)})">
      <div class="r"><span class="num">${dLabel(i.date)}${BD.isLate(i, today()) ? ' · <span class="late">late</span>' : ''}</span><span class="num">${i.id}</span></div>
      <b>${esc(tname(i.type))}${i.lang ? ' · ' + esc(i.lang) : ''}</b>
      <div class="r"><span>${esc(i.sku || '—')}</span><span>${esc(person(i.who).name)}${i.rv ? ` · R${i.rv}` : ''}</span></div></button>`;

  /* ---------- table ---------- */
  const COLS = [['id', 'ID'], ['date', 'Planned'], ['type', 'Type'], ['lang', 'Language'], ['sku', 'Product / focus'], ['st', 'Stage'], ['who', 'Owner'], ['fs', 'First shared'], ['ap', 'Approved'], ['fd', 'Final'], ['rv', 'Revisions']];
  function table() {
    const [k, dir] = S.sort, val = i => k === 'type' ? tname(i.type) : k === 'who' ? person(i.who).name : k === 'st' ? BD.ORDER.indexOf(BD.group(i)) : i[k] || '';
    const L = filtered().sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * dir);
    const shown = L.slice(0, S.page * 150), allSel = shown.length && shown.every(i => S.sel.has(i.id));
    if (!L.length) return '<div class="empty">No deliveries match these filters.</div>';
    return `<table class="tbl"><thead><tr><th><input type="checkbox" data-selall ${allSel ? 'checked' : ''} aria-label="Select all shown"></th>${COLS.map(([c, l]) => `<th data-sort="${c}">${l}${k === c ? (dir > 0 ? ' ↑' : ' ↓') : ''}</th>`).join('')}</tr></thead><tbody>
      ${shown.map(i => `<tr class="it ${S.sel.has(i.id) ? 'sel' : ''}" data-it="${i.id}"><td><input type="checkbox" data-sel="${i.id}" ${S.sel.has(i.id) ? 'checked' : ''} aria-label="Select ${i.id}"></td>
        <td class="id">${i.id}</td><td class="num ${BD.isLate(i, today()) ? 'late' : ''}">${dLabel(i.date)}</td>
        <td><span class="pill" style="background:none;padding:0"><span class="d" style="color:var(${tcol(i.type)})"></span>${esc(tname(i.type))}</span></td>
        <td>${esc(i.lang || '—')}</td><td>${esc(i.sku || '—')}</td><td>${stPill(i)}</td><td>${esc(person(i.who).name)}</td>
        <td class="num">${i.fs ? tLabel(i.fs) : '—'}</td><td class="num">${i.ap ? tLabel(i.ap) : '—'}</td><td class="num">${i.fd ? tLabel(i.fd) : '—'}</td>
        <td class="num">${i.rv || 0}${i.srv ? ` <span class="muted">+${i.srv}s</span>` : ''}</td></tr>`).join('')}
      </tbody></table>${L.length > shown.length ? `<div style="text-align:center;padding:12px"><button class="btn sm" data-more>Show ${N(Math.min(150, L.length - shown.length))} more of ${N(L.length - shown.length)}</button></div>` : ''}`;
  }
  const stPill = i => `<span class="pill st" style="--c:var(${gcol(BD.group(i))})"><span class="d"></span>${BD.stage(i).label}</span>`;

  /* ---------- body events ---------- */
  function onBodyClick(e) {
    const t = e.target;
    if (t.matches('input[type=checkbox]')) return;
    const kg = t.closest('[data-kg]'); if (kg) { const g = kg.dataset.kg; if (g === 'late') { F.late = !F.late; F.g = ''; } else { F.g = F.g === g ? '' : g; F.late = false; } if (S.view === 'cal' && (F.g || F.late)) S.view = 'table'; return renderMain(); }
    const d = t.closest('[data-day]'); if (d) return D.showDay(d.dataset.day);
    const it = t.closest('[data-it]'); if (it) return D.showItem(it.dataset.it);
    const so = t.closest('[data-sort]'); if (so) { S.sort = [so.dataset.sort, S.sort[0] === so.dataset.sort ? -S.sort[1] : 1]; return renderBody(); }
    if (t.closest('[data-more]')) { S.page++; return renderBody(); }
    const g2 = t.closest('[data-g2t]'); if (g2) { F.g = g2.dataset.g2t; S.view = 'table'; return renderMain(); }
    const ba = t.closest('[data-bulk]'); if (ba) return bulk(ba.dataset.bulk, [...S.sel]);
    if (t.closest('[data-clear]')) { S.sel.clear(); renderBody(); }
  }
  function onBodyChange(e) {
    const t = e.target;
    if (t.dataset.sel) { t.checked ? S.sel.add(t.dataset.sel) : S.sel.delete(t.dataset.sel); renderBody(); }
    if (t.hasAttribute('data-selall')) { const ids = $('#body').querySelectorAll('[data-sel]'); ids.forEach(c => t.checked ? S.sel.add(c.dataset.sel) : S.sel.delete(c.dataset.sel)); renderBody(); }
  }

  /* ---------- bulk actions ---------- */
  function bulkBar(ids = [...S.sel], scope = 'body') {
    if (!ids.length) return '';
    const items = ids.map(id => S.items.find(i => i.id === id)).filter(Boolean), r = role();
    const n = k => items.filter(i => BD.can(r, k, i)).length;
    const b = (k, l, cls = '') => n(k) ? `<button class="btn sm ${cls}" data-bulk="${k}" data-scope="${scope}">${l} · ${n(k)}</button>` : '';
    return `<div class="bulkbar"><b class="num">${N(ids.length)} selected</b><span class="grow"></span>
      ${b('start', 'Start')}${b('share', 'Share')}${b('approve', 'Approve', 'ok')}${b('changes', 'Request changes')}${b('deliver', 'Final delivered')}${r !== 'client' && items.length ? '<button class="btn sm" data-bulk="move">Move date</button><button class="btn sm" data-bulk="assign">Assign</button>' : ''}
      <button class="btn sm" data-clear aria-label="Clear selection">✕</button></div>`;
  }
  async function bulk(k, ids) {
    let d = {};
    if (k === 'changes') { const text = await ask('Request changes', `What should change? This note goes on all ${ids.length} selected items.`, 'textarea'); if (!text) return; d.text = text; }
    if (k === 'share') { const link = await ask('Share with client', 'Drive folder or file link (optional)', 'url', true); if (link === null) return; d.link = link; }
    if (k === 'deliver') { const link = await ask('Final delivery', 'Final files link (optional)', 'url', true); if (link === null) return; d.link = link; }
    if (k === 'move') { const date = await ask('Move to date', 'New planned date', 'date'); if (!date) return; d.date = date; }
    if (k === 'assign') { const who = await ask('Assign to', 'Owner', 'person'); if (who == null) return; d.who = who; }
    await run(ids, k, d);
  }
  async function run(ids, k, d) {
    const label = (BD.ACTIONS[k] || {}).label || k;
    let r;
    try { r = await DB.act(ids, k, d); } catch (e) { return toast(`${label} failed: ${e.message}`, true); }
    r.done.forEach(u => { const i = S.items.findIndex(x => x.id === u.id); if (i >= 0) S.items[i] = u; });
    ids.forEach(id => S.sel.delete(id));
    const msg = r.done.length === 1 && ids.length === 1 ? `${label}: ${r.done[0].id}` : `${label}: ${N(r.done.length)} updated${r.skipped.length ? `, ${N(r.skipped.length)} skipped (not at that stage)` : ''}`;
    toast(r.done.length ? msg : `Nothing to ${label.toLowerCase()} in the selection`, !r.done.length, r.done.length && k !== 'comment' ? { label: 'Undo', fn: async () => { await DB.undo(r.undo); loadMonth(true); } } : null);
    renderMain(true); refreshPeriod(); DB.feed(S.brand.id).then(f => { S.feed = f; renderFeed(); });
    if (D.open) D.refresh();
  }
  async function refreshPeriod() { if (!S.period) return; try { Object.assign(S.period, await DB.stats(S.brand.id, S.period.from, S.period.to)); } catch (e) { } }

  /* ---------- drawer (day / item) ---------- */
  const D = {
    open: false, day: null, item: null, list: [],
    el: () => $('#drawer'),
    show() { this.open = true; this.el().classList.add('on'); $('#scrim').classList.add('on'); },
    close() { this.open = false; this.item = null; if (!this.el()) return; this.el().classList.remove('on'); $('#scrim').classList.remove('on'); if (S.view === 'cal') document.querySelectorAll('.day.sel').forEach(x => x.classList.remove('sel')); },
    refresh() { this.item ? this.showItem(this.item, true) : this.day && this.showDay(this.day, true); },
    step(n) { const i = this.list.indexOf(this.item); const nx = this.list[i + n]; if (nx) this.showItem(nx); },
    showDay(d, keep) {
      this.day = d; this.item = null; if (!keep) this.dsel = new Set();
      const L = filtered().filter(i => i.date === d), r = role();
      this.list = L.map(i => i.id);
      const done = L.filter(BD.isDone).length;
      const byT = S.brand.types.map(t => [t, L.filter(i => i.type === t.id)]).filter(x => x[1].length);
      const focus = ((S.brand.pattern || [])[(new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7] || {})._f;
      this.el().innerHTML = `<div class="dh"><div class="row"><span class="crumb">${esc(S.brand.name)}</span><span class="grow"></span><button class="x" data-x aria-label="Close">×</button></div>
        <div class="row"><h2 class="title" style="font-size:24px">${WD[(new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7]}, ${dLabel(d)}</h2><span class="grow"></span><b class="num">${done}/${L.length} approved</b></div>
        ${focus ? `<div class="muted cap">Focus: ${esc(focus)}</div>` : ''}
        <div class="row">${BD.ORDER.map(g => { const n = L.filter(i => BD.group(i) === g).length; return n ? `<span class="pill st" style="--c:var(${gcol(g)})"><span class="d"></span>${BD.GROUPS[g].label} ${n}</span>` : ''; }).join('')}<span class="grow"></span>${r !== 'client' ? '<button class="btn sm" data-wa>Copy WhatsApp update</button>' : ''}</div></div>
        <div class="db">${byT.map(([t, l]) => `<div><div class="row" style="margin-bottom:6px"><span class="pill" style="background:none;padding:0"><span class="d" style="color:var(${t.c})"></span><b>${esc(t.name)}</b></span><span class="muted cap num">${l.filter(BD.isDone).length}/${l.length}</span><span class="grow"></span><label class="cap muted"><input type="checkbox" data-dall="${t.id}"> Select all</label></div>
          <div class="ilist">${l.map(i => `<div class="irow"><input type="checkbox" data-dsel="${i.id}" ${this.dsel.has(i.id) ? 'checked' : ''} aria-label="Select ${i.id}"><button class="t" data-it="${i.id}" style="border:0;background:none;text-align:left;padding:0"><b class="num" style="font-weight:500">${i.id}${i.lang ? ' · ' + esc(i.lang) : ''}</b><small>${esc(i.sku || '—')} · ${esc(person(i.who).name)}${i.rv ? ` · ${i.rv} revision${i.rv > 1 ? 's' : ''}` : ''}</small></button>${stPill(i)}</div>`).join('')}</div></div>`).join('') || '<div class="empty">Nothing planned on this day.</div>'}
        ${bulkBar([...this.dsel], 'drawer')}</div>`;
      this.show(); this.wire();
      if (S.view === 'cal') document.querySelectorAll('.day').forEach(x => x.classList.toggle('sel', x.dataset.day === d));
    },
    async showItem(id, keep) {
      const it = S.items.find(i => i.id === id); if (!it) return this.close();
      this.item = id; if (!this.list.includes(id)) this.list = filtered().map(i => i.id);
      const evs = await DB.itemEvents(id), r = role(), t = BD.typeOf(S.brand, it.type);
      const acts = ['start', 'share', 'approve', 'changes', 'deliver', 'hold', 'resume', 'drop'].filter(k => BD.can(r, k, it));
      const ev2 = e => ({ create: 'Planned', start: 'Started', share: 'Shared with client', approve: 'Approved', changes: 'Changes requested', deliver: 'Final delivered', hold: 'Put on hold', resume: 'Resumed', drop: 'Dropped', move: 'Moved', assign: 'Assigned', comment: 'Comment' }[e.k] || e.k);
      const evc = k => ({ approve: '--g-done', deliver: '--g-done', changes: '--g-changes', share: '--g-client', start: '--g-work', comment: '--muted' }[k] || '--g-plan');
      const turn = days(it.fss || it.fs, it.fd || it.ap);
      this.el().innerHTML = `<div class="dh"><div class="row">${this.day ? '<button class="btn sm ghost" data-back>‹ Day</button>' : ''}<span class="crumb num">${it.id}</span><span class="grow"></span><span class="muted cap">↑ ↓ to move</span><button class="x" data-x aria-label="Close">×</button></div>
        <div class="row"><h2 class="title" style="font-size:24px">${esc(t.name)}${it.lang ? ' · ' + esc(it.lang) : ''}</h2><span class="grow"></span>${stPill(it)}</div>
        <div class="muted">${esc(it.sku || 'No product focus')} · planned ${dLabel(it.date)}${BD.isLate(it, today()) ? ' · <span class="late">late</span>' : ''}</div>
        <div class="row">${acts.map(k => `<button class="btn sm ${k === 'approve' ? 'ok' : k === 'share' ? 'vio' : k === 'changes' ? 'warn' : ''}" data-act="${k}">${BD.ACTIONS[k].label}</button>`).join('')}</div></div>
        <div class="db">
          <div class="blk"><h5>Dates and revisions</h5><div class="meta">
            <div><small>Owner</small><b>${esc(person(it.who).name)}</b></div>
            <div><small>Script approved</small><b class="num">${t.script ? tLabel(it.sa) : 'Not needed'}</b></div>
            <div><small>First shared</small><b class="num">${tLabel(it.fs)}</b></div>
            <div><small>Approved</small><b class="num">${tLabel(it.ap)}</b></div>
            <div><small>Final delivered</small><b class="num">${tLabel(it.fd)}</b></div>
            <div><small>Turnaround</small><b class="num">${turn == null ? '—' : turn + ' days'}</b></div>
            <div><small>Creative revisions</small><b class="num">${it.rv || 0}</b></div>
            <div><small>Script revisions</small><b class="num">${t.script ? it.srv || 0 : '—'}</b></div>
            <div><small>Versions sent</small><b class="num">${(it.v || 0) + (it.sv || 0)}</b></div></div>
            <div class="row" style="margin-top:10px">${it.sl ? `<a class="btn sm" href="${esc(it.sl)}" target="_blank" rel="noopener">Open script</a>` : ''}${it.link ? `<a class="btn sm" href="${esc(it.link)}" target="_blank" rel="noopener">Open creative</a>` : ''}</div></div>
          ${r !== 'client' ? `<div class="blk"><h5>Plan</h5><div class="row"><label class="fld">Planned date<input class="inp" type="date" id="mvd" value="${it.date}"></label><label class="fld">Owner<select class="inp" id="asg">${S.people.filter(p => p.role !== 'client').map(p => `<option value="${p.id}" ${p.id === it.who ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label></div></div>` : ''}
          <div class="blk"><h5>Comment</h5><textarea class="inp" id="cm" rows="2" placeholder="${r === 'client' ? 'Note for the creative team' : 'Note on this delivery'}"></textarea>
            <div class="row" style="margin-top:8px">${r !== 'client' ? '<label class="cap muted"><input type="checkbox" id="cmi"> Team only (hidden from client)</label>' : ''}<span class="grow"></span><button class="btn sm pri" data-act="comment">Post</button></div></div>
          <div class="blk"><h5>History · ${evs.length} events</h5><div class="tline">${evs.slice().reverse().map(e => `<div class="ti" style="--c:var(${evc(e.k)})"><i></i><div><p><b style="font-weight:500">${ev2(e)}</b> by ${esc(person(e.by).name)}${e.k === 'move' ? ' to ' + dLabel(e.d.date) : ''}${e.k === 'assign' ? ' to ' + esc(person(e.d.who).name) : ''}${e.d && e.d.internal ? ' <span class="pill">team only</span>' : ''}</p>${e.d && e.d.text ? `<p class="muted">“${esc(e.d.text)}”</p>` : ''}${e.d && e.d.link ? `<p><a href="${esc(e.d.link)}" target="_blank" rel="noopener" class="cap">Link</a></p>` : ''}<small class="num">${tLabel(e.at)}</small></div></div>`).join('')}</div></div>
        </div>`;
      if (!keep || !this.open) this.show(); this.wire();
    },
    wire() {
      const el = this.el();
      el.onclick = async e => {
        const t = e.target;
        if (t.closest('[data-x]')) return this.close();
        if (t.closest('[data-back]')) return this.showDay(this.day);
        if (t.closest('[data-wa]')) return copyWa(this.day);
        const it = t.closest('[data-it]'); if (it) return this.showItem(it.dataset.it);
        const ba = t.closest('[data-bulk]'); if (ba) { await bulk(ba.dataset.bulk, [...this.dsel]); this.dsel.clear(); return this.refresh(); }
        if (t.closest('[data-clear]')) { this.dsel.clear(); return this.refresh(); }
        const a = t.closest('[data-act]'); if (!a) return;
        const k = a.dataset.act; let d = {};
        if (k === 'comment') { const text = $('#cm').value.trim(); if (!text) return $('#cm').focus(); d = { text, internal: !!($('#cmi') && $('#cmi').checked) }; }
        if (k === 'changes') { const text = await ask('Request changes', 'What should change? Be specific so the next version is right.', 'textarea'); if (!text) return; d.text = text; }
        if (k === 'share') { const link = await ask('Share with client', 'Drive link to the file or folder (optional)', 'url', true); if (link === null) return; d.link = link; }
        if (k === 'deliver') { const link = await ask('Final delivery', 'Final files link (optional)', 'url', true); if (link === null) return; d.link = link; }
        if (k === 'drop' && !confirm('Drop this delivery? It will no longer count towards the plan.')) return;
        await run([this.item], k, d);
      };
      el.onchange = e => {
        const t = e.target;
        if (t.dataset.dsel) { t.checked ? this.dsel.add(t.dataset.dsel) : this.dsel.delete(t.dataset.dsel); this.refresh(); }
        if (t.dataset.dall) { filtered().filter(i => i.date === this.day && i.type === t.dataset.dall).forEach(i => t.checked ? this.dsel.add(i.id) : this.dsel.delete(i.id)); this.refresh(); }
        if (t.id === 'mvd' && t.value) run([this.item], 'move', { date: t.value });
        if (t.id === 'asg') run([this.item], 'assign', { who: t.value });
      };
    }
  };

  /* ---------- activity feed ---------- */
  function renderFeed() {
    const f = $('#feed'); if (!f) return;
    const verb = { start: 'started', share: 'shared', approve: 'approved', changes: 'asked for changes on', deliver: 'delivered', hold: 'paused', resume: 'resumed', drop: 'dropped', move: 'moved', assign: 'reassigned', comment: 'commented on' };
    const col = { approve: '--g-done', deliver: '--g-done', changes: '--g-changes', share: '--g-client', start: '--g-work' };
    f.innerHTML = S.feed.map(e => `<button class="ev" data-fit="${e.item}" style="--c:var(${col[e.k] || '--muted'})"><span class="ic">${esc(person(e.by).name[0] || '?')}</span><span><p><b style="font-weight:500">${esc(person(e.by).name)}</b> ${verb[e.k] || e.k} <span class="num">${e.item}</span></p>${e.d && e.d.text ? `<q>${esc(e.d.text.slice(0, 90))}</q>` : ''}<small>${ago(e.at)}</small></span></button>`).join('') || '<p class="muted cap">No activity yet.</p>';
    f.onclick = e => { const b = e.target.closest('[data-fit]'); if (!b) return; const it = S.items.find(i => i.id === b.dataset.fit); if (it) { D.day = it.date; D.showItem(it.id); } else toast('That item is in another month.'); };
  }

  /* ---------- helpers: dialogs, toast, export ---------- */
  function ask(title, label, kind, optional) {
    return new Promise(res => {
      const dlg = $('#dlg');
      const field = kind === 'textarea' ? '<textarea class="inp" id="av" rows="4" required></textarea>' : kind === 'person' ? `<select class="inp box" id="av">${S.people.filter(p => p.role !== 'client').map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>` : `<input class="inp box" id="av" type="${kind}" ${optional ? '' : 'required'} ${kind === 'url' ? 'placeholder="https://drive.google.com/…"' : ''}>`;
      dlg.style.width = 'min(460px,calc(100vw - 24px))';
      dlg.innerHTML = `<form method="dialog"><div class="dh"><h3>${title}</h3></div><div class="db"><label class="fld">${label}${field}</label></div><div class="df"><button class="btn" value="x" formnovalidate>Cancel</button><button class="btn pri" value="ok">Confirm</button></div></form>`;
      dlg.onclose = () => { dlg.style.width = ''; res(dlg.returnValue === 'ok' ? $('#av').value.trim() : null); };
      dlg.showModal(); $('#av').focus();
    });
  }
  let tt;
  function toast(msg, bad, action) {
    const t = $('#toast'); if (!t) return;
    t.className = 'toast on' + (bad ? ' bad' : ''); t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${action.label}</button>` : ''}`;
    if (action) t.querySelector('button').onclick = () => { t.classList.remove('on'); action.fn(); };
    clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), action ? 7000 : 3500);
  }
  function exportCsv() {
    const L = filtered(), q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const rows = [['ID', 'Brand', 'Planned date', 'Type', 'Language', 'Product / focus', 'Stage', 'Owner', 'Script approved', 'First shared', 'Approved', 'Final delivered', 'Creative revisions', 'Script revisions', 'Link']]
      .concat(L.map(i => [i.id, S.brand.name, i.date, tname(i.type), i.lang, i.sku, BD.stage(i).label, person(i.who).name, tLabel(i.sa), tLabel(i.fs), tLabel(i.ap), tLabel(i.fd), i.rv || 0, i.srv || 0, i.link || '']));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' }));
    a.download = `${S.brand.code}-${S.month}.csv`; a.click(); toast(`Exported ${N(L.length)} rows`);
  }
  function copyWa(d) {
    const L = S.items.filter(i => i.date === d && BD.counts(i));
    const lines = [`*${S.brand.name}* · ${dLabel(d)}`, ''].concat(S.brand.types.map(t => { const l = L.filter(i => i.type === t.id); return l.length ? `${t.name}: ${l.filter(BD.isDone).length}/${l.length} approved` : null; }).filter(Boolean));
    const sh = L.filter(i => i.st === 'shared' || i.st === 'script_shared');
    if (sh.length) lines.push('', '*Waiting for your review*', ...sh.map(i => `${i.id} – ${tname(i.type)}${i.lang ? ' (' + i.lang + ')' : ''}`));
    navigator.clipboard.writeText(lines.join('\n')).then(() => toast('WhatsApp update copied'), () => toast('Copy failed', true));
  }
  async function addOne() {
    const dlg = $('#dlg');
    dlg.style.width = 'min(460px,calc(100vw - 24px))';
    dlg.innerHTML = `<form method="dialog"><div class="dh"><h3>Add a delivery</h3></div><div class="db"><div class="grid2"><label class="fld">Date<input class="inp box" type="date" id="ad" value="${S.month === today().slice(0, 7) ? today() : S.month + '-01'}" required></label><label class="fld">Type<select class="inp box" id="at">${S.brand.types.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label></div><label class="fld">Product / focus<input class="inp box" id="as2"></label><label class="fld">How many<input class="inp box" type="number" id="an" min="1" max="200" value="1"></label></div><div class="df"><button class="btn" value="x" formnovalidate>Cancel</button><button class="btn pri" value="ok">Add</button></div></form>`;
    dlg.onclose = async () => { dlg.style.width = ''; if (dlg.returnValue !== 'ok') return; const n = Math.min(200, +$('#an').value || 1); try { for (let i = 0; i < n; i++) await DB.addOne(S.brand.id, $('#ad').value, $('#at').value, $('#as2').value); toast(`Added ${n}`); loadMonth(true); } catch (e) { toast(e.message, true); } };
    dlg.showModal();
  }

  /* ---------- brand setup (admin): types, cadence, approvals, weekly pattern, team, clients ---------- */
  function setup(b0) {
    const isNew = !b0;
    const b = JSON.parse(JSON.stringify(b0 || { id: 'b' + Date.now().toString(36), name: '', code: '', cadence: 'month', start: today().slice(0, 7) + '-01', c: BD.PALETTE[S.brands.length % 8], autoFinal: false, langs: [], types: [{ id: 'st', name: 'Static', script: false, owner: '', c: '--t1' }], pattern: Array.from({ length: 7 }, () => ({})), team: [], clients: [] }));
    const dlg = $('#dlg'), staff = S.people.filter(p => p.role !== 'client'), clients = S.people.filter(p => p.role === 'client');
    const draw = () => {
      dlg.innerHTML = `<form method="dialog" id="sf"><div class="dh"><div class="row"><h3>${isNew ? 'New brand' : 'Brand setup'}</h3><span class="grow"></span><button class="x" value="x" formnovalidate aria-label="Close">×</button></div></div>
      <div class="db">
        <div class="grid2"><label class="fld">Brand name<input class="inp box" name="name" value="${esc(b.name)}" required></label><label class="fld">Short code (used in IDs)<input class="inp box" name="code" value="${esc(b.code)}" maxlength="4" required ${isNew ? '' : 'readonly'}></label>
        <label class="fld">Plan cadence<select class="inp box" name="cadence">${[['month', 'Monthly'], ['quarter', 'Quarterly'], ['year', 'Yearly']].map(([v, l]) => `<option value="${v}" ${b.cadence === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label class="fld">Plan starts<input class="inp box" type="date" name="start" value="${b.start}"></label>
        <label class="fld">Languages (each planned item is made in every language)<input class="inp box" name="langs" value="${esc(b.langs.join(', '))}" placeholder="Hindi, Tamil, Telugu"></label>
        <label class="fld">Approval<select class="inp box" name="autoFinal"><option value="0" ${b.autoFinal ? '' : 'selected'}>Client approves, then team marks final delivery</option><option value="1" ${b.autoFinal ? 'selected' : ''}>Client approval is the final delivery</option></select></label></div>
        <div class="blk"><h5>Creative types · a script step can be turned on per type</h5>
          ${b.types.map((t, i) => `<div class="trow"><span class="sw" style="background:var(${t.c})"></span><input class="inp box" data-tn="${i}" value="${esc(t.name)}" placeholder="Type name"><label class="cap"><input type="checkbox" data-ts="${i}" ${t.script ? 'checked' : ''}> Script</label><select class="inp box" data-to="${i}"><option value="">Owner</option>${staff.map(p => `<option value="${p.id}" ${p.id === t.owner ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select><button class="x" type="button" data-tdel="${i}" aria-label="Remove type">−</button></div>`).join('')}
          <button class="btn sm" type="button" data-tadd>+ Add type</button></div>
        <div class="blk"><h5>Weekly delivery pattern · quantity per type per day${b.langs.length ? ` (× ${b.langs.length} languages)` : ''}</h5>
          <table class="pat"><tr><th></th><th>Product / focus</th>${b.types.map(t => `<th>${esc(t.name)}</th>`).join('')}<th>Daily</th></tr>
          ${WD.map((w, di) => { const r = b.pattern[di] || {}; const tot = b.types.reduce((a, t) => a + (+(r[t.id] || {}).q || 0), 0) * Math.max(1, b.langs.length); return `<tr><th>${w}</th><td><input data-pf="${di}" value="${esc(r._f || '')}"></td>${b.types.map(t => `<td><input class="q" type="number" min="0" data-pq="${di}:${t.id}" value="${(r[t.id] || {}).q || ''}" placeholder="0"></td>`).join('')}<td class="num"><b>${tot}</b></td></tr>`; }).join('')}
          </table>
          <details style="margin-top:10px"><summary class="cap">Paste a weekly plan from Google Sheets</summary><p class="muted cap">Copy the table (Day, focus and one column per creative type) and paste it here. Cells like “1 (City 300)” become a quantity and product.</p><textarea class="inp" id="paste" rows="4"></textarea><button class="btn sm" type="button" data-paste style="margin-top:6px">Fill pattern</button></details></div>
        <div class="grid2"><div class="blk"><h5>Team on this brand</h5>${staff.filter(p => p.role === 'team').map(p => `<label class="row cap"><input type="checkbox" data-tm="${p.id}" ${b.team.includes(p.id) ? 'checked' : ''}>${esc(p.name)} <span class="muted">${esc(p.title || '')}</span></label>`).join('')}</div>
        <div class="blk"><h5>Client reviewers (see only this brand)</h5>${clients.map(p => `<label class="row cap"><input type="checkbox" data-cl="${p.id}" ${b.clients.includes(p.id) ? 'checked' : ''}>${esc(p.name)}</label>`).join('') || '<p class="muted cap">No client accounts yet.</p>'}${DB.mode === 'live' ? '<p class="muted cap">Add client emails in Supabase → bulk_people (see README).</p>' : ''}</div></div>
      </div>
      <div class="df"><span class="muted cap grow" style="align-self:center">Applying the plan adds missing deliveries from today to the end of the period and removes extra untouched ones. Work in progress is never removed.</span><button class="btn" value="save">Save</button><button class="btn pri" value="apply">Save and apply plan</button></div></form>`;
    };
    const read = () => {
      const f = $('#sf'); if (!f) return;
      b.name = f.name.value.trim(); b.code = f.code.value.trim().toUpperCase(); b.cadence = f.cadence.value; b.start = f.start.value; b.autoFinal = f.autoFinal.value === '1';
      b.langs = f.langs.value.split(',').map(s => s.trim()).filter(Boolean);
      dlg.querySelectorAll('[data-tn]').forEach(x => b.types[x.dataset.tn].name = x.value.trim());
      dlg.querySelectorAll('[data-ts]').forEach(x => b.types[x.dataset.ts].script = x.checked);
      dlg.querySelectorAll('[data-to]').forEach(x => b.types[x.dataset.to].owner = x.value);
      dlg.querySelectorAll('[data-pf]').forEach(x => { (b.pattern[x.dataset.pf] = b.pattern[x.dataset.pf] || {})._f = x.value; });
      dlg.querySelectorAll('[data-pq]').forEach(x => { const [di, tid] = x.dataset.pq.split(':'); const r = b.pattern[di] = b.pattern[di] || {}; const q = +x.value || 0; if (q) r[tid] = Object.assign(r[tid] || {}, { q }); else delete r[tid]; });
      b.team = [...dlg.querySelectorAll('[data-tm]:checked')].map(x => x.dataset.tm);
      b.clients = [...dlg.querySelectorAll('[data-cl]:checked')].map(x => x.dataset.cl);
    };
    draw();
    dlg.oninput = e => { if (e.target.dataset.pq || e.target.name === 'langs') { read(); const keep = e.target.dataset.pq; const pos = e.target.selectionStart; draw(); const el = keep ? dlg.querySelector(`[data-pq="${keep}"]`) : dlg.querySelector('[name=langs]'); el && el.focus(); if (!keep && el) el.setSelectionRange(pos, pos); } };
    dlg.onclick = e => {
      const t = e.target;
      if (t.closest('[data-tadd]')) { read(); const used = b.types.map(x => x.c); b.types.push({ id: 't' + Date.now().toString(36), name: '', script: false, owner: '', c: BD.PALETTE.find(c => !used.includes(c)) || '--t8' }); draw(); }
      const del = t.closest('[data-tdel]'); if (del) { read(); if (b.types.length > 1) { const [x] = b.types.splice(+del.dataset.tdel, 1); b.pattern.forEach(r => delete r[x.id]); } draw(); }
      if (t.closest('[data-paste]')) { read(); const p = BD.parsePaste($('#paste').value, b); if (p) { b.pattern = p; draw(); toast('Pattern filled from the sheet'); } else toast('Could not match any creative type columns. Check the type names match the sheet headers.', true); }
    };
    dlg.onclose = async () => {
      const v = dlg.returnValue; dlg.onclose = dlg.oninput = dlg.onclick = null;
      if (v !== 'save' && v !== 'apply') return;
      if (!b.name || !b.code || b.types.some(t => !t.name)) return toast('Name, code and every type name are required', true);
      try {
        S.brands = await DB.saveBrand(b); S.brand = S.brands.find(x => x.id === b.id);
        let msg = 'Brand saved';
        if (v === 'apply') { const r = await DB.applyPlan(b.id); msg = `Plan applied: ${N(r.added)} added, ${N(r.removed)} removed`; }
        toast(msg); renderBrands(); loadMonth();
      } catch (e) { toast(e.message, true); }
    };
    dlg.addEventListener('submit', read, { once: true, capture: true });
    dlg.querySelector('form').addEventListener('click', e => { if (e.target.value === 'save' || e.target.value === 'apply') read(); }, true);
    dlg.showModal();
  }

  boot();
})();
