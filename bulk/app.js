/* Bulk deliveries — single view, adapted to the person's role (lead, team member, client). */
(function () {
  'use strict';
  const BK = window.BK, api = BK.api;
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('en-IN'), N = n => nf.format(Math.round(n || 0));
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const dl = iso => iso ? `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]}` : '—';
  const tl = at => at ? new Date(at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  const lastDay = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
  const today = () => BK.IST();
  const LS = { get: (k, d) => { try { const v = localStorage.getItem('bulk.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem('bulk.' + k, JSON.stringify(v)); } catch (e) { /* full */ } } };
  const TCOL = ['--t1', '--t2', '--t3', '--t4', '--t5', '--t6', '--t7', '--t8'];

  const S = { me: null, role: 'member', tasks: [], team: [], projects: [], pid: LS.get('pid', ''), month: today().slice(0, 7), week: '', view: LS.get('view', 'week'), cview: LS.get('cview', 'appr'), ev: [], evFor: '', sel: new Set(), sort: ['eta', 1], page: 1, sync: 'live', ver: '' };
  const F = { q: '', types: new Set(), lanes: new Set(), who: '', late: false, mine: false };
  const P = () => S.projects.find(p => p.pid === S.pid) || null;
  const lead = () => S.role === 'lead', client = () => S.role === 'client';
  const typeColor = name => { const p = P(); const i = p ? (p.cfg.types || []).findIndex(t => BK.norm(t.name) === BK.norm(name)) : -1; return TCOL[(i < 0 ? 7 : i) % 8]; };
  const isMine = t => { const me = BK.norm(S.me.name); return String(t.designers || '').split(/\s*\+\s*|,\s*/).some(n => { const x = BK.norm(n); return x && (x === me || me.startsWith(x) || x.startsWith(me.split(/\s/)[0])); }); };

  /* ---------- tracker logo (same mark and animation as Tracker) ---------- */
  const LOGO = id => `<svg class="logo mark" viewBox="30 140 452 212" aria-hidden="true"><defs><clipPath id="mk-c-${id}"><path d="M434 150H233C212 150 195 167 195 188C195 209 212 226 233 226H434C455 226 472 209 472 188C472 167 455 150 434 150Z"/><path d="M314 266H78C57 266 40 283 40 304C40 325 57 342 78 342H314C335 342 352 325 352 304C352 283 335 266 314 266Z"/></clipPath><linearGradient id="mk-t-${id}" x1="0" x2="1"><stop offset="0" class="mk-s0"/><stop offset="1" class="mk-s1"/></linearGradient><linearGradient id="mk-h-${id}" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".8"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect class="sl sl1" x="-170" y="160" width="300" height="9" rx="4.5" fill="url(#mk-t-${id})"/><rect class="sl sl2" x="-230" y="244" width="360" height="7" rx="3.5" fill="url(#mk-t-${id})"/><rect class="sl sl3 lime" x="-120" y="214" width="220" height="6" rx="3"/><rect class="sl sl4" x="-260" y="350" width="330" height="8" rx="4" fill="url(#mk-t-${id})"/><rect class="lt lt1" x="20" y="176" width="190" height="24" rx="12" fill="url(#mk-t-${id})"/><rect class="lt lt2" x="-150" y="292" width="200" height="24" rx="12" fill="url(#mk-t-${id})"/><path class="lb lb1" d="M434 150H233C212 150 195 167 195 188C195 209 212 226 233 226H434C455 226 472 209 472 188C472 167 455 150 434 150Z"/><path class="lb lb2" d="M314 266H78C57 266 40 283 40 304C40 325 57 342 78 342H314C335 342 352 325 352 304C352 283 335 266 314 266Z"/><g clip-path="url(#mk-c-${id})"><rect class="mk-shine" x="0" y="140" width="130" height="212" fill="url(#mk-h-${id})"/></g></svg>`;
  const ICON = {
    sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    moon: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
    left: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>',
    right: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/></svg>',
    shield: '<svg viewBox="0 0 24 24"><path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z"/><path d="m9 12 2 2 4-4"/></svg>',
    users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/></svg>',
    brief: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="3"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/></svg>',
    key: '<svg viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    link: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
    help: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    filter: '<svg viewBox="0 0 24 24"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="M12 4v12M6 10l6 6 6-6M5 20h14"/></svg>',
    radar: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12l6-6"/></svg>',
    spark: '<svg viewBox="0 0 24 24"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>'
  };

  /* ---------- hover help: every control explains itself after a short pause ---------- */
  const TIPS = {
    projects: ['Bulk projects', 'Each brand with a monthly, quarterly or yearly bulk order gets a project ID (like SRAID-Itel01). Its requests stay in Tracker with their own SRA IDs.'],
    find: ['Find bulk brands', 'Scans Tracker requests in a date range and lists brands with high daily volume, so you can turn them into a bulk project in one click.'],
    newp: ['New project', 'Set the brand, period, creative types and weekly plan. Totals for the whole period are worked out as you type.'],
    month: ['Month', 'Move between months of the project. The calendar and the cards above follow the month.'],
    views: ['Views', 'Calendar: day-by-day plan against requests. Board: every request by stage; drag cards to move them. Table: sort, select and export.'],
    search: ['Search', 'Find by SRA ID, topic, language, creative type or person. Press / to jump here.'],
    types: ['Creative types', 'Filter by one or more creative types. The numbers are requests this month.'],
    filters: ['Filters', 'Narrow by stage, person, or late requests.'],
    mine: ['Only mine', 'Show only the requests assigned to you.'],
    setup: ['Project setup', 'Change the period, creative types, weekly plan and team. Requests already in Tracker are never changed by this.'],
    create: ['Create requests in Tracker', 'Adds the planned requests that don’t exist yet as new rows in the External sheet, with new SRAP IDs, so the team can pick them up in Tracker too.'],
    export: ['Export CSV', 'Downloads the requests you see, with dates and revision counts.'],
    hero: ['Plan progress', 'Approved requests against the plan for this month. Each dot is 1% of the plan; dim dots are waiting on the client.'],
    k_due: ['Due today', 'Requests with today’s Design ETA, and how many are already approved.'],
    k_review: ['Internal review', 'Submitted by the team and waiting for the Creative Head before going to the client.'],
    k_client: ['With client', 'Shared and waiting for the client. Never counted as late.'],
    k_changes: ['Changes', 'Requests sent back for changes, with the total number of revisions this month.'],
    k_late: ['Late', 'Past their Design ETA and not yet submitted (To be picked, In design or Creative changes).'],
    k_missing: ['Not created yet', 'Planned in this project but not yet a request in Tracker. Use “Create requests” to add them.'],
    k_ftr: ['First-time right', 'Share of approved requests that needed no changes.'],
    cal: ['Delivery calendar', 'Each day shows approved / planned per creative type. Click a day for its requests; drag a request onto another day to move its ETA.'],
    activity: ['Activity', 'Every status change, link and comment on this project, newest first. It comes from Tracker’s change log, so edits made in Tracker show here too.'],
    teamload: ['Team load', 'Open requests, due today and late per person, for this project and month.'],
    queue: ['My queue', 'Your requests for today and anything late, in the order to do them.'],
    theme: ['Day / night', 'Switch between light and dark.'],
    views: ['View as', 'Preview the dashboard as an admin, a team member or a client brand. You see only what they see and can do only what they can.'],
    access: ['Views and access', 'What each role can see and do, with a one-click preview of each.'],
    walk: ['Workflow walkthrough', 'Follow one sample request from plan to approved delivery, through the Admin, Team and Client views.'],
    demo: ['Try the demo', 'A sample project with fictional brands and requests. Nothing you do there touches Tracker.'],
    tour: ['Guided tour', 'A short walkthrough of this view for your role.'],
    rail: ['Collapse sidebar', 'Hide the project list to give the calendar more room.'],
    side: ['Collapse panel', 'Hide the activity panel. Bring it back with the button on the right edge.'],
    sync: ['Sync with Tracker', 'Live: this view matches Tracker and the sheets. It checks for changes every 45 seconds and after every update.']
  };
  const Tip = {
    t: 0, el: null, cur: null,
    init() {
      this.el = document.createElement('div'); this.el.className = 'tip'; this.el.setAttribute('role', 'tooltip'); document.body.appendChild(this.el);
      document.addEventListener('pointerover', e => { const h = e.target.closest('[data-tip]'); if (h === this.cur) return; this.hide(); if (!h || Drag.on) return; this.cur = h; this.t = setTimeout(() => this.show(h), 650); });
      document.addEventListener('focusin', e => { const h = e.target.closest('[data-tip]'); if (h && e.target.matches(':focus-visible')) { this.cur = h; this.t = setTimeout(() => this.show(h), 300); } });
      ['pointerdown', 'scroll', 'keydown', 'focusout'].forEach(ev => document.addEventListener(ev, () => this.hide(), true));
    },
    show(h) {
      const d = TIPS[h.dataset.tip] || h.dataset.tip.split('|'); if (!d || !d[0]) return;
      this.el.innerHTML = `<b>${esc(d[0])}</b>${d[1] ? `<p>${esc(d[1])}</p>` : ''}`;
      const r = h.getBoundingClientRect(), w = 280; this.el.style.width = w + 'px';
      const below = r.bottom + 160 < innerHeight;
      this.el.style.left = Math.max(10, Math.min(innerWidth - w - 10, r.left + r.width / 2 - w / 2)) + 'px';
      this.el.style.top = (below ? r.bottom + 10 : r.top - 10) + 'px';
      this.el.dataset.pos = below ? 'b' : 't'; this.el.classList.add('on');
    },
    hide() { clearTimeout(this.t); this.cur = null; if (this.el) this.el.classList.remove('on'); }
  };

  /* ---------- guided tour ---------- */
  const TOURS = {
    lead: [['.rail', 'Bulk projects', 'Every brand with a bulk order has a project here, with its own project ID and progress. Search, or find new bulk brands from Tracker data.'],
      ['.kpis', 'Where things stand', 'Plan progress for the month, what is due today, what is with the client, changes and late work. Click a card to see those requests.'],
      ['#views', 'Four views', 'Week to plan deliveries day by day (drag to reschedule), Month for the overview, Board to move work between stages, Table to sort, select and export.'],
      ['.cal,.board,.tbl', 'Day by day', 'Each day shows approved / planned per creative type. Click a day to open its requests; select several to update them at once.'],
      ['#setupBtn', 'Project setup', 'Set the period, creative types and the weekly plan. Paste your plan straight from Google Sheets.'],
      ['.side', 'Activity and team', 'Every change from here or from Tracker, and each person’s load for the project.']],
    member: [['.kpis', 'Your work', 'What is due today, late, or sent back for changes, for you.'],
      ['#mineChip', 'Only mine', 'On by default. Turn it off to see the whole project.'],
      ['.cal,.board,.tbl', 'Your plan', 'Open a day or a request to start it, submit a link for review, or add a note. Everything saves to Tracker.'],
      ['#views', 'Board', 'Drag a card to the next stage. Submitting for review asks for the creative link.'],
      ['.side', 'My queue', 'Today’s requests and anything late, in order.']],
    client: [['.asum,.kpis', 'Your deliveries', 'What needs your approval, what is in progress and what is approved. Scripts and creatives both come here.'],
      ['.alist,.weekg,.cal', 'Review', 'Approve or ask for changes straight from the list, or open an item to see its progress and history.'],
      ['.side', 'Activity', 'What was shared, approved and changed.']]
  };
  const Tour = {
    i: 0, steps: [],
    start() { this.steps = TOURS[S.role] || TOURS.member; this.i = 0; if (!$('.tour')) { document.body.insertAdjacentHTML('beforeend', '<div class="tour"><div class="tour-hole"></div><div class="tour-card" role="dialog" aria-live="polite"></div></div>'); } $('.tour').classList.add('on'); this.go(0); },
    go(i) {
      this.i = i; const s = this.steps[i]; if (!s) return this.end();
      const el = s[0].split(',').map(x => $(x.trim())).find(x => x && x.offsetParent !== null);
      if (!el) return this.go(i + 1);
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      setTimeout(() => {
        const r = el.getBoundingClientRect(), pad = 8, h = $('.tour-hole'), c = $('.tour-card');
        Object.assign(h.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: Math.min(r.height, innerHeight - 40) + pad * 2 + 'px' });
        c.innerHTML = `<div class="row"><span class="cap muted num">${i + 1} of ${this.steps.length}</span><span class="grow"></span><button class="ib" data-tx aria-label="Close tour">${ICON.x}</button></div><h4>${esc(s[1])}</h4><p>${esc(s[2])}</p><div class="row"><div class="tdots">${this.steps.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div><span class="grow"></span>${i ? '<button class="btn sm ghost" data-tb>Back</button>' : ''}<button class="btn sm pri" data-tn>${i === this.steps.length - 1 ? 'Done' : 'Next'}</button></div>`;
        const cw = 320, ch = c.offsetHeight || 180;
        let left = r.right + 18, top = r.top;
        if (left + cw > innerWidth - 12) { left = r.left - cw - 18; }
        if (left < 12) { left = Math.max(12, Math.min(innerWidth - cw - 12, r.left)); top = r.bottom + 18 > innerHeight - ch ? r.top - ch - 18 : r.bottom + 18; }
        Object.assign(c.style, { left: left + 'px', top: Math.max(12, Math.min(innerHeight - ch - 12, top)) + 'px' });
        c.onclick = e => { if (e.target.closest('[data-tn]')) this.go(this.i + 1); if (e.target.closest('[data-tb]')) this.go(this.i - 1); if (e.target.closest('[data-tx]')) this.end(); };
        $('[data-tn]', c).focus();
      }, 260);
    },
    end() { const t = $('.tour'); if (t) t.classList.remove('on'); LS.set('toured.' + S.role, 1); }
  };

  /* ---------- drag and drop (board cards and day rows) ---------- */
  const Drag = {
    on: false, moved: false,
    init() {
      document.addEventListener('pointerdown', e => {
        const src = e.target.closest('[data-drag]'); if (!src || e.button !== 0 || e.target.closest('input,button:not([data-drag]),a,select,textarea') || client()) return;
        const sx = e.clientX, sy = e.clientY, r = src.getBoundingClientRect(); let ghost = null, zone = null;
        const move = ev => {
          if (!ghost && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
          if (!ghost) {
            this.on = true; this.moved = true; Tip.hide();
            const ids = S.sel.has(src.dataset.drag) ? [...S.sel] : [src.dataset.drag];
            ghost = src.cloneNode(true); ghost.className += ' ghost'; ghost.style.width = r.width + 'px';
            if (ids.length > 1) ghost.insertAdjacentHTML('beforeend', `<span class="gcount">${ids.length}</span>`);
            ghost.dataset.ids = ids.join(','); document.body.appendChild(ghost);
            const min = ids.map(id => BK.addedOf(S.tasks.find(t => t.uid === id) || {})).sort().pop() || '';
            $$('[data-day]').forEach(z => z.classList.toggle('off', !!min && z.dataset.day < min)); src.classList.add('dragging'); document.body.classList.add('is-drag');
          }
          ghost.style.transform = `translate(${ev.clientX - (sx - r.left)}px,${ev.clientY - (sy - r.top)}px) rotate(2deg) scale(1.03)`;
          const z = document.elementFromPoint(ev.clientX, ev.clientY); let nz = z && z.closest('[data-lane],[data-day]'); if (nz && nz.classList.contains('off')) nz = null;
          if (nz !== zone) { if (zone) zone.classList.remove('over'); zone = nz; if (zone) zone.classList.add('over'); }
        };
        const up = () => {
          removeEventListener('pointermove', move); removeEventListener('pointerup', up);
          if (!ghost) return;
          src.classList.remove('dragging'); document.body.classList.remove('is-drag'); $$('[data-day].off').forEach(z => z.classList.remove('off'));
          const ids = ghost.dataset.ids.split(',');
          if (zone) {
            const zr = zone.getBoundingClientRect(); ghost.style.transition = 'transform .28s cubic-bezier(.2,.8,.2,1), opacity .28s';
            ghost.style.transform = `translate(${zr.left + zr.width / 2 - r.width / 2}px,${zr.top + 16}px) scale(.6)`; ghost.style.opacity = '0';
            zone.classList.remove('over');
            const ts = ids.map(id => S.tasks.find(t => t.uid === id)).filter(Boolean);
            if (zone.dataset.lane) moveTo(ts, zone.dataset.lane); else if (zone.dataset.day) act(ts, 'eta', { eta: zone.dataset.day });
          } else { ghost.style.transition = 'transform .3s cubic-bezier(.2,.8,.2,1)'; ghost.style.transform = `translate(${r.left}px,${r.top}px)`; }
          setTimeout(() => ghost.remove(), 300); setTimeout(() => { this.on = false; this.moved = false; }, 50);
        };
        addEventListener('pointermove', move); addEventListener('pointerup', up);
      });
      document.addEventListener('click', e => { if (this.moved) { e.stopPropagation(); e.preventDefault(); } }, true);
    }
  };

  /* ---------- boot ---------- */
  document.documentElement.dataset.theme = LS.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  async function boot() {
    if (!api) return landing();
    document.body.innerHTML = `<div class="boot">${LOGO('boot')}<p id="bootmsg">Opening Bulk deliveries…</p></div>`;
    const say = t => { const m = document.getElementById('bootmsg'); if (m) m.textContent = t; };
    // Saved copy from the last visit: draw it at once, then sign in and load live data in the background.
    if (api.mode === 'live') {
      const who = LS.get('who', ''), c = who && await BK.Store.get(who);
      if (c && c.body && c.me && Date.now() - c.at < 7 * 864e5) {
        try {
          S.me = c.me; S.role = S.realRole = c.me.role; S.realMe = Object.assign({}, c.me); BK.setWf(c.wf || {});
          const d = api.parse(c.body); Object.assign(S, { tasks: d.tasks, team: d.team, ver: d.ver, projects: c.ps || [], all: c.ps || [] }); BK.setSheet(d.tabs, d.tasks); spanSheets();
          if (!P()) S.pid = (S.projects[0] || {}).pid || '';
          applyView(canSwitch() ? LS.get('preview', null) : null, true);
          S.sync = 'loading'; shell(); render();
          return liveBoot(true);
        } catch (e) { /* fall back to a normal load */ }
      }
    }
    return liveBoot(false, say);
  }
  async function liveBoot(warm, say = () => {}) {
    try {
      say('Signing in…');
      const me = await api.init();
      if (warm && me.email !== S.me.email) { await BK.Store.clear(); LS.set('who', ''); return location.reload(); }
      S.me = me; S.role = S.realRole = me.role; S.realMe = Object.assign({}, me); LS.set('who', me.email);
      say('Loading requests from Tracker…');
      const old = e => /unknown_action|unknown action/i.test(e && e.message || '');
      const [d, ps, wf] = await Promise.all([api.data(), api.projects().catch(e => { if (old(e)) throw new Error('This company’s Tracker copy has not been updated for Bulk deliveries yet. A Tracker admin needs to open its Apps Script project, paste the latest Code.gs and deploy a new version (Deploy → Manage deployments → Edit → New version).'); throw e; }), api.workflow().catch(() => ({}))]);
      BK.setWf(wf);
      Object.assign(S, { tasks: d.tasks, team: d.team, ver: d.ver, projects: ps, all: ps }); BK.setSheet(d.tabs, d.tasks); spanSheets(); setTimeout(checkDeploys, 4000);
      if (api.mode === 'live' && api.lastBody) BK.Store.put(me.email, { body: api.lastBody, me, ps, wf });
      if (!P() || !S.projects.some(p => p.pid === S.pid)) S.pid = (S.projects[0] || {}).pid || '';
      if (!warm) applyView(canSwitch() ? LS.get('preview', null) : null, true);
    } catch (e) {
      if (/access is|permissions|Bulk deliveries access/i.test(e.message || '')) { BK.Store.clear(); LS.set('who', ''); }
      if (warm) { S.sync = 'delayed'; syncPill(); toast('Showing your last saved copy — live data could not load: ' + (e.message || e), true); setInterval(poll, 45000); return; }
      return fatal(e.message || String(e));
    }
    S.sync = 'live'; if (warm) { render(true); syncPill(); } else { shell(); render(); }
    loadEvents();
    if (api.mode === 'demo' && (/[?&]walk\b/.test(location.search) || !LS.get('walked', 0))) setTimeout(() => Walk.start(), 700);
    else if (!LS.get('toured.' + S.role, 0)) setTimeout(() => Tour.start(), 900);
    setInterval(poll, 45000);
  }
  function landing() {
    const orgs = [['Pickrr', 'pickrr.com', 'https://script.google.com/a/macros/pickrr.com/s/AKfycbx8xvohhaB7jNREyFxOT-7hC5tza6-iQUqTDNOlHcKPmQVchiph_fPlIXeorFmxEX0D/exec'], ['Shiprocket', 'shiprocket.com', 'https://script.google.com/a/macros/shiprocket.com/s/AKfycbxzeJ9hQqM6d-BB4F8FfMbqMlxhJTqwMBJsrsrLbovwi0WAlxXs2IJyL1jG6xcOObR9/exec']];
    let saved = ''; try { saved = localStorage.getItem('co.org') || ''; } catch (e) { /* none */ }
    const hit = orgs.find(o => o[1] === saved);
    if (hit && !/[?&](stay|switch)\b/.test(location.search)) { location.replace(hit[2] + '?page=bulk'); return; }
    document.body.innerHTML = `<div class="gate"><div class="gate-card"><div class="brandline">${LOGO('gate')}<b>Bulk deliveries</b></div><p class="muted">Sign in with the Google account you use for Tracker. Bulk deliveries shows the same requests, synced with Tracker.</p><div class="col2">${orgs.map(o => `<a class="btn pri big" href="${o[2]}?page=bulk" data-org="${o[1]}">${o[0]} <span class="muted2">@${o[1]}</span></a>`).join('')}</div><a class="btn ghost" href="?demo">Explore the demo instead</a></div></div>`;
    $$('[data-org]').forEach(a => a.onclick = () => { try { localStorage.setItem('co.org', a.dataset.org); } catch (e) { /* ignore */ } });
  }
  function fatal(msg) { document.body.innerHTML = `<div class="gate"><div class="gate-card"><div class="brandline">${LOGO('err')}<b>Bulk deliveries</b></div><p>${esc(msg)}</p><button class="btn pri" onclick="location.reload()">Try again</button><p class="muted cap"><a class="lnk" href="https://anmolpickrr.github.io/Tracker/bulk/?switch" target="_top">Signed in with the wrong company account? Choose again</a></p></div></div>`; }
  async function poll() {
    if (document.hidden || api.mode === 'demo') return;
    try { const v = await api.ver(); if (v !== S.ver) await reload(); S.sync = 'live'; } catch (e) { S.sync = 'delayed'; }
    syncPill();
  }
  async function reload(fresh) {
    try { const [d, wf] = await Promise.all([api.data(fresh), api.workflow().catch(() => null)]); if (wf) BK.setWf(wf); Object.assign(S, { tasks: d.tasks, team: d.team, ver: d.ver }); BK.setSheet(d.tabs, d.tasks); spanSheets(); if (api.mode === 'live' && api.lastBody && S.me) BK.Store.put(S.me.email, { body: api.lastBody, me: S.me, ps: S.all, wf: BK.wfAll() }); S.sync = 'live'; render(true); loadEvents(); } catch (e) { S.sync = 'delayed'; syncPill(); }
  }

  /* Admins: both Apps Script copies must run the newest code. Shown once per session when they do not. */
  async function checkDeploys() {
    if (!lead() || api.mode === 'demo' || S.deployChecked) return; S.deployChecked = true;
    try { const r = await api.deployCheck(); const bad = ((r && r.copies) || []).filter(c => !c.ok && !/only one copy has reported/.test((c.problems || []).join(' ')));
      const key = 'deployWarn', day = today(); if (bad.length && LS.get(key, '') !== day) { LS.set(key, day); toast(`Server copies out of sync — ${bad.map(c => `${c.copy}: ${c.problems.join('; ')}`).join(' · ')}`, true); } }
    catch (e) { /* an older server without this check: nothing to show */ }
  }

  /* ---------- derived lists ---------- */
  const projTasks = () => { const p = P(); return p ? S.tasks.filter(t => BK.inProject(t, p)) : []; };
  const monday = d => BK.addDays(d, -BK.dow(d));
  const wk = () => S.week || (S.week = monday(today() >= (P() || {}).from && today() <= (P() || {}).to || !P() ? today() : P().from));
  const VIEWS = () => client() ? [['appr', 'Approvals'], ['week', 'Week'], ['cal', 'Month']] : [['week', 'Week'], ['cal', 'Month'], ['board', 'Board'], ['table', 'Table']];
  const view = () => { const k = client() ? S.cview : S.view, v = VIEWS(); return v.some(x => x[0] === k) ? k : v[0][0]; };
  const setView = k => { if (client()) { S.cview = k; LS.set('cview', k); } else { S.view = k; LS.set('view', k); } };
  const monthTasks = () => {
    const v = view(); if (v === 'appr') return projTasks();
    const a = v === 'week' ? wk() : S.month + '-01', b = v === 'week' ? BK.addDays(wk(), 6) : lastDay(S.month);
    return projTasks().filter(t => BK.dayOf(t) >= a && BK.dayOf(t) <= b);
  };
  const match = (t, skip) => {
    if (F.types.size && !F.types.has(t.type)) return false;
    if (skip !== 'lane' && F.lanes.size && !F.lanes.has(BK.laneOf(t))) return false;
    if (F.who && !String(t.designers).includes(F.who)) return false;
    if (F.mine && !isMine(t)) return false;
    if (F.late && !BK.isLate(t, today())) return false;
    if (client() && ['script', 'plan', 'work', 'review'].includes(BK.laneOf(t)) && skip !== 'all') return skip === 'cal';
    if (F.q) { const q = F.q.toLowerCase(); if (![t.id, t.topic, t.type, t.designers, t.stage].join(' ').toLowerCase().includes(q)) return false; }
    return true;
  };
  const visible = skip => monthTasks().filter(t => match(t, skip));
  const summaries = () => { const m = {}; S.ev.forEach(e => (m[e.id] = m[e.id] || []).push(e)); const out = {}; Object.keys(m).forEach(id => (out[id] = BK.timeline(id, m[id]))); return out; };
  let SUM = {};

  async function loadEvents() {
    const p = P(); if (!p) return;
    const ids = projTasks().map(t => t.id).filter(Boolean);
    try { S.ev = await api.history(ids.slice(-5000)); S.evFor = p.pid; SUM = summaries(); renderSide(); if (view() === 'table' || view() === 'appr') renderBody(); } catch (e) { /* history is optional */ }
  }

  /* ---------- views: admin, team member, client ---------- */
  const ROLES = {
    lead: { label: 'Admin', icon: 'shield', who: 'Leads and admins', desc: 'Every project, setup and weekly plans, creating requests in Tracker, every status change, team load.' },
    member: { label: 'Team', icon: 'users', who: 'Designers, editors, writers', desc: 'Their own requests first (Only mine): start work, submit links for review, notes, My queue.' },
    client: { label: 'Client', icon: 'brief', who: 'Brand reviewers', desc: 'Only their brand. Shared creatives to approve or send back with comments; internal stages stay hidden.' }
  };
  const canSwitch = () => S.realRole === 'lead';
  /* Sheet-driven projects follow their tab: the period is the first to last Design ETA in it, so new rows need no setup. */
  function spanSheets() { BK.setProjs(S.all); (S.all || []).forEach(p => { const sp = BK.sheetSrc(p) && BK.sheetSpan(p); if (sp) { p.from = sp.from; p.to = sp.to; } }); }
  function setProjects(list) {
    S.all = list || []; spanSheets();
    S.projects = client() ? S.all.filter(p => BK.norm(p.brand) === BK.norm(S.me.clientBrand)) : S.all;
    if (!P()) S.pid = (S.projects[0] || {}).pid || '';
  }
  function applyView(v, quiet) {
    if (!canSwitch() || !v || !ROLES[v.role]) v = { role: S.realRole };
    S.role = v.role; S.me = Object.assign({}, S.realMe);
    if (v.role === 'member' && canSwitch()) S.me.name = v.person && S.team.includes(v.person) ? v.person : (S.team.includes(S.realMe.name) ? S.realMe.name : S.team[0] || S.realMe.name);
    if (v.role === 'client') { const p = S.all.find(x => x.pid === v.pid) || P() || S.all[0]; S.me.clientBrand = p ? p.brand : ''; v.pid = p ? p.pid : ''; S.me.name = (p ? p.brand : 'Brand') + ' reviewer'; }
    if (v.role === 'member') v.person = S.me.name;
    S.preview = v.role !== S.realRole ? v : null;
    F.mine = S.role === 'member' ? LS.get('mine', true) : false; F.lanes.clear(); S.sel.clear();
    setProjects(S.all); if (v.role === 'client' && v.pid) S.pid = v.pid;
    LS.set('preview', S.preview);
    if (quiet) return;
    D.close(); shell(); render(); loadEvents(); if (Walk.on()) Walk.draw();
    toast(S.preview ? `Viewing as ${viewName()}` : 'Back to your own view');
  }
  const viewName = () => S.role === 'lead' ? 'Admin' : S.role === 'member' ? `Team · ${S.me.name}` : `Client · ${S.me.clientBrand || 'no brand'}`;
  function viewSwitch() {
    if (!canSwitch()) return `<button class="vbadge" id="accessBtn" data-tip="access">${ICON[ROLES[S.role].icon]}<span><small>Your view</small><b>${ROLES[S.role].label}</b></span></button>`;
    const sub = S.role === 'member' ? `<select class="sel sm" id="vPerson" aria-label="Team member">${S.team.map(n => `<option ${n === S.me.name ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`
      : S.role === 'client' ? `<select class="sel sm" id="vBrand" aria-label="Client brand">${S.all.map(p => `<option value="${esc(p.pid)}" ${p.brand === S.me.clientBrand ? 'selected' : ''}>${esc(p.brand)}</option>`).join('') || '<option>No projects yet</option>'}</select>` : '';
    return `<div class="vsw" data-tip="views"><div class="vhead"><span>View as</span><button class="lnk" id="accessBtn" data-tip="access">${ICON.key}<span>Access</span></button></div>
      <div class="vseg" role="radiogroup" aria-label="View as">${Object.entries(ROLES).map(([k, r]) => `<button role="radio" aria-checked="${S.role === k}" class="${S.role === k ? 'on' : ''}" data-vr="${k}" title="${r.label}">${ICON[r.icon]}<span>${r.label}</span></button>`).join('')}</div>${sub}</div>`;
  }
  function accessDlg() {
    const Y = '<i class="yes">✓</i>', NO = '<i class="no">–</i>', O = t => `<span class="part">${t}</span>`;
    const rows = [['See projects', 'All', 'All', O('Own brand')], ['Create and edit projects and weekly plans', Y, NO, NO], ['Create requests in Tracker', Y, NO, NO], ['Calendar, board and table', Y, Y, O('Shared and approved')], ['Start work, submit links, add notes', Y, O('Own requests'), NO], ['Approve scripts, share with client, send back', Y, NO, NO], ['Approve or request changes', Y, NO, Y], ['Team load', Y, NO, NO], ['Activity and revision history', Y, Y, O('Own brand')]];
    const html = `<div class="dwrap">${dhead('Bulk deliveries', 'Views and access', 'Each role gets a view made for them. Tracker’s own permissions still apply to every change.')}
      <div class="db"><div class="rcards">${Object.entries(ROLES).map(([k, r]) => `<div class="rcard ${S.role === k ? 'on' : ''}"><span class="ric">${ICON[r.icon]}</span><b>${r.label}</b><small>${r.who}</small><p>${r.desc}</p>${canSwitch() ? `<button type="button" class="btn sm ${S.role === k ? '' : 'pri'}" data-pv="${k}" ${S.role === k ? 'disabled' : ''}>${S.role === k ? 'Current view' : 'Preview'}</button>` : S.role === k ? '<span class="pill">Your view</span>' : ''}</div>`).join('')}</div>
      <div class="tblw"><table class="tbl amx"><thead><tr><th>Can…</th><th>Admin</th><th>Team</th><th>Client</th></tr></thead><tbody>${rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join('')}</tbody></table></div>
      <p class="hint">Who is an admin or a team member comes from Tracker’s Settings, so access is managed in one place. Clients will sign in through the client portal (next phase); until then, admins can preview exactly what a brand will see.</p></div>
      <div class="df"><span class="grow"></span><button type="button" class="btn" data-close>Close</button></div></div>`;
    modal(html, { cls: 'mid', onClick: e => { const b = e.target.closest('[data-pv]'); if (!b) return; $('#dlg').close(); applyView({ role: b.dataset.pv }); } });
  }
  function pvBanner() {
    const el = $('#pvb'); if (!el) return;
    el.innerHTML = S.preview ? `<div class="pvb">${ICON[ROLES[S.role].icon]}<span>Previewing as <b>${esc(viewName())}</b>. You see only what they see; changes still save as you.</span><span class="grow"></span><button class="btn sm" id="pvExit">Back to Admin</button></div>` : '';
    if ($('#pvExit')) $('#pvExit').onclick = () => applyView(null);
  }

  /* ---------- workflow walkthrough (demo): one sample request, from plan to approved delivery ---------- */
  const Walk = {
    i: 0, t: null, done: {},
    steps: [
      { role: 'lead', title: 'Welcome to the sample project', body: 'Nova Mobile has a monthly bulk order: statics, videos, UGC and motion graphics in 5 languages. You will follow one sample request, <b>Diwali offer · Hindi</b>, from plan to approved delivery, switching between the Admin, Team and Client views on the way.', go: 'Open the project', run() { Walk.home(); } },
      { role: 'lead', title: '1 · The monthly plan', body: 'Setup holds the period, creative types, owners and the weekly plan (how many of each type, each weekday). The totals panel shows the month, per-day numbers and what is already in Tracker.', go: 'Open setup', run() { setup(P()); }, spot: '#setupBtn' },
      { role: 'lead', title: '2 · Requirements come from the brand tab', body: 'Requirements are added only as rows in the brand’s Tracker tab (for example Itel-27). Link the project to that tab in <b>Setup</b> and every row appears here by its date. Here we add one sample request.', go: 'Add the sample request', async run() { await Walk.make(); }, spot: '.cal' },
      { role: 'member', title: '3 · Team: start work', body: 'Now you are <b>Riya</b>, the designer. Her view puts her own work first: My queue on the right, Only mine on. She opens the request and presses Start.', go: 'Start as Riya', async run() { await Walk.act('work'); } },
      { role: 'member', title: '4 · Team: submit for review', body: 'When the creative is ready, Riya adds the Drive link. That moves it to <b>Internal review</b> in Tracker too, so nobody updates two places.', go: 'Submit the link', async run() { await Walk.act('review', { link: 'https://drive.google.com/demo/diwali-v1' }); } },
      { role: 'lead', title: '5 · Admin: review and share', body: 'Back as the Creative Head. Internal review is the check before the client sees anything. It looks good, so it is shared with the client.', go: 'Share with client', async run() { await Walk.act('client'); } },
      { role: 'client', title: '6 · Client: ask for changes', body: 'Now you are the <b>Nova Mobile</b> reviewer. Clients only see their brand and what was shared with them. They approve, or ask for changes with a comment. That comment is revision 1.', go: 'Request changes', async run() { await Walk.act('changes', { note: 'Make the offer price bigger and add the Diwali greeting.' }); } },
      { role: 'member', title: '7 · Team: rework', body: 'Riya sees the request back in <b>Changes</b> with the client’s comment at the top of its history. She reworks it and submits version 2.', go: 'Submit version 2', async run() { await Walk.act('review', { link: 'https://drive.google.com/demo/diwali-v2' }); } },
      { role: 'lead', title: '8 · Admin: share again', body: 'The Creative Head checks version 2 and shares it again.', go: 'Share version 2', async run() { await Walk.act('client'); } },
      { role: 'client', title: '9 · Client: approve', body: 'The client approves. The request is <b>Delivered</b> in Tracker, and the day’s approved count goes up.', go: 'Approve', async run() { await Walk.act('done'); } },
      { role: 'lead', title: '10 · Delivery tracking and history', body: 'The request’s history shows every step with who and when: first shared, 1 revision, approved. The Table view has Revisions, First shared and Approved columns for every request, ready to export.', go: 'Open the table', run() { S.view = 'table'; LS.set('view', 'table'); render(); D.showItem(Walk.t.uid); } },
      { role: 'lead', title: 'You know the whole flow', body: 'Try it yourself: drag cards on the Board to change stage, drag a request onto another day in the calendar to change its ETA, select several to update them at once, and hover any control for a tip. Use <b>View as</b> in the sidebar to switch views at any time.', go: 'Finish', run() { Walk.close(); } }
    ],
    home() { const p = S.all.find(x => x.brand === 'Nova Mobile'); if (p) { S.pid = p.pid; LS.set('pid', p.pid); } S.month = today().slice(0, 7); S.view = 'cal'; render(); },
    async make() {
      if (!Walk.t) { const r = await api.create([{ brand: 'Nova Mobile', topic: 'Diwali offer · Hindi', type: 'Static', designer: 'Riya', date: today() }]); Walk.t = S.tasks.find(x => x.id === r.ids[0]); }
      Walk.home(); D.showDay(today());
    },
    async act(k, extra) {
      if (!Walk.t) await Walk.make();
      const step = Walk.steps[Walk.i]; if (S.role !== step.role) Walk.view(step.role);
      S.view = 'board'; render(); D.showItem(Walk.t.uid);
      await new Promise(r => setTimeout(r, 450));
      await act([Walk.t], k, extra || {});
      D.showItem(Walk.t.uid);
    },
    view(role) { const p = S.all.find(x => x.brand === 'Nova Mobile'); applyView({ role, person: 'Riya', pid: p && p.pid }); Walk.draw(); },
    on: () => !!$('#walk'),
    start() { Walk.i = 0; Walk.done = {}; LS.set('walked', 1); if ($('.tour.on')) Tour.end(); Walk.draw(); },
    close() { const el = $('#walk'); if (el) el.remove(); },
    draw() {
      let el = $('#walk'); if (!el) { el = document.createElement('section'); el.id = 'walk'; el.className = 'walk'; el.setAttribute('aria-label', 'Workflow walkthrough'); document.body.appendChild(el); }
      const s = Walk.steps[Walk.i], R = ROLES[s.role], n = Walk.steps.length, did = Walk.done[Walk.i];
      el.innerHTML = `<div class="wh"><span class="wrole">${ICON[R.icon]}${R.label} view</span><span class="grow"></span><span class="cap muted num">${Walk.i + 1} / ${n}</span><button class="ib" data-w="x" aria-label="Close walkthrough">${ICON.x}</button></div>
        <div class="wbar"><i style="width:${(Walk.i + (did ? 1 : 0)) / n * 100}%"></i></div>
        <h4>${s.title}</h4><p>${s.body}</p>
        <div class="row"><button class="btn sm ghost" data-w="back" ${Walk.i ? '' : 'disabled'}>Back</button><span class="grow"></span>${did && Walk.i < n - 1 ? '<button class="btn sm pri" data-w="next">Next step</button>' : `<button class="btn sm vio" data-w="go">${ICON.play}<span>${s.go}</span></button>`}</div>`;
      el.onclick = async e => {
        const b = e.target.closest('[data-w]'); if (!b || b.disabled) return; const w = b.dataset.w;
        if (w === 'x') return Walk.close();
        if (w === 'back') { Walk.i--; return Walk.draw(); }
        if (w === 'next') { Walk.i++; const nx = Walk.steps[Walk.i]; if (S.role !== nx.role) Walk.view(nx.role); return Walk.draw(); }
        b.disabled = true;
        try { if (S.role !== s.role) Walk.view(s.role); await s.run(); } catch (er) { toast(er.message || String(er), true); }
        if (Walk.i === n - 1) return; Walk.done[Walk.i] = 1; Walk.draw();
        if (s.spot) { const sp = $(s.spot); if (sp) { sp.classList.add('wspot'); setTimeout(() => sp.classList.remove('wspot'), 2200); } }
      };
    }
  };

  /* ---------- shell ---------- */
  function shell() {
    const railMin = LS.get('railMin', false), sideMin = LS.get('sideMin', false);
    document.body.innerHTML = `
    <div class="app ${railMin ? 'rail-min' : ''} ${sideMin ? 'side-min' : ''}" id="app">
      <aside class="rail" aria-label="Projects">
        <div class="rail-top"><a class="brandline" href="${BK.GAS ? (window.CO_GAS_URL || '#') : /^\/tracker(\/|$)/.test(location.pathname) ? '/tracker/team/' : '../'}" target="_top" data-tip="Tracker|Open the main Tracker dashboard.">${LOGO('side')}<span><b>Bulk deliveries</b><small>Creative Ops</small></span></a><button class="ib" id="railBtn" data-tip="rail" aria-label="Collapse sidebar">${ICON.left}</button></div>
        <label class="search"><span>${ICON.search}</span><input id="pq" placeholder="Find a project" aria-label="Find a project"></label>
        <div class="rail-h"><span>${client() ? 'Your brand' : 'Bulk projects'}</span><span class="num" id="pcount">${S.projects.length}</span></div>
        <nav class="plist" id="plist" data-tip="projects"></nav>
        ${lead() ? `<div class="rail-act"><button class="btn sm" id="newP" data-tip="newp">${ICON.plus}<span>New project</span></button><button class="btn sm ghost" id="findB" data-tip="find">${ICON.radar}<span>Find bulk brands</span></button></div>` : ''}
        <div class="me">
          ${viewSwitch()}
          <div class="who"><span class="av">${esc((S.me.name || '?')[0])}</span><span><b>${esc(S.me.name)}</b><small>${S.preview ? 'Previewing · ' + ROLES[S.role].label : { lead: 'Admin · full access', member: 'Team member', client: 'Client reviewer' }[S.role]}</small></span></div>
          <div class="row"><button class="theme" id="themeBtn" data-tip="theme" aria-label="Switch day or night"><span class="knob">${ICON.sun}${ICON.moon}</span></button><span class="grow"></span>${api.mode === 'demo' ? `<button class="ib" id="walkBtn" data-tip="walk" aria-label="Workflow walkthrough">${ICON.play}</button>` : `<a class="ib" href="./?demo&amp;walk" target="_blank" rel="noopener" data-tip="demo" aria-label="Try the demo">${ICON.play}</a>`}<button class="ib" id="tourBtn" data-tip="tour" aria-label="Guided tour">${ICON.help}</button></div>
        </div>
      </aside>
      <main class="main"><div id="pvb"></div><header class="head" id="head"></header><div class="body" id="body"></div></main>
      <aside class="side" id="side" aria-label="Activity"></aside>
      <button class="side-open" id="sideOpen" aria-label="Show panel" data-tip="side">${ICON.right}</button>
    </div>
    <div class="scrim" id="scrim"></div><section class="drawer" id="drawer" role="dialog" aria-label="Details"></section>
    <dialog class="dlg" id="dlg"></dialog><div class="toast" id="toast" role="status"></div>`;
    $$('[data-vr]').forEach(b => b.onclick = () => { if (b.dataset.vr !== S.role) applyView({ role: b.dataset.vr }); });
    if ($('#vPerson')) $('#vPerson').onchange = e => applyView({ role: 'member', person: e.target.value });
    if ($('#vBrand')) $('#vBrand').onchange = e => applyView({ role: 'client', pid: e.target.value });
    if ($('#accessBtn')) $('#accessBtn').onclick = accessDlg;
    $('#pq').oninput = renderRail;
    $('#railBtn').onclick = () => { const m = $('#app').classList.toggle('rail-min'); LS.set('railMin', m); };
    $('#sideOpen').onclick = () => { $('#app').classList.remove('side-min'); LS.set('sideMin', false); };
    $('#themeBtn').onclick = () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.classList.add('theming'); document.documentElement.dataset.theme = t; LS.set('theme', t); setTimeout(() => document.documentElement.classList.remove('theming'), 500); };
    $('#tourBtn').onclick = () => Tour.start();
    if ($('#walkBtn')) $('#walkBtn').onclick = () => Walk.start();
    if ($('#newP')) $('#newP').onclick = () => setup(null);
    if ($('#findB')) $('#findB').onclick = finder;
    $('#scrim').onclick = () => D.close();
    document.onkeydown = e => {
      if (e.key === 'Escape') { if ($('.tour.on')) return Tour.end(); if (D.open && !$('#dlg').open) D.close(); }
      if (e.target.matches('input,textarea,select')) return;
      if (e.key === '/') { e.preventDefault(); const q = $('#q'); if (q) q.focus(); }
      if (D.open && D.uid && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); D.step(e.key === 'ArrowDown' ? 1 : -1); }
    };
  }
  function render(quiet) { pvBanner(); renderRail(); renderHead(); renderBody(); renderSide(); if (D.open && quiet) D.refresh(); }
  function syncPill() { const s = $('#sync'); if (s) { s.className = 'pill sync ' + S.sync; s.innerHTML = `<i></i>${api.mode === 'demo' ? 'Demo data' : S.sync === 'live' ? 'Synced with Tracker' : S.sync === 'loading' ? 'Updating…' : 'Delayed'}`; } }

  function renderRail() {
    const q = ($('#pq') && $('#pq').value || '').toLowerCase(), t = today();
    if ($('#pcount')) $('#pcount').textContent = S.projects.length;
    $('#plist').innerHTML = S.projects.filter(p => (p.brand + ' ' + p.pid).toLowerCase().includes(q)).map((p, i) => {
      const L = S.tasks.filter(x => BK.inProject(x, p) && BK.counts(x)), pl = BK.planTotals(p, p.from, p.to).total, done = L.filter(BK.isDone).length, v = pct(done, Math.max(pl, L.length));
      const active = t >= p.from && t <= p.to;
      return `<button class="proj ${p.pid === S.pid ? 'on' : ''}" data-p="${esc(p.pid)}" title="${esc(p.brand)}"><span class="ring" style="--v:${v};--c:var(${TCOL[i % 8]})"><span>${esc(p.brand.slice(0, 2).toUpperCase())}</span></span><span class="pt"><b>${esc(p.brand)}</b><small class="num">${esc(p.pid)}</small><small>${dl(p.from)} – ${dl(p.to)}${active ? '' : ' · ' + (t < p.from ? 'upcoming' : 'ended')}</small></span><span class="pv num">${v}%</span></button>`;
    }).join('') || `<p class="empty-s rail-empty">${lead() ? 'No projects yet.' : 'You are not on a bulk project yet.'}</p>`;
    $('#plist').onclick = e => { const b = e.target.closest('[data-p]'); if (!b) return; S.pid = b.dataset.p; LS.set('pid', S.pid); S.sel.clear(); D.close(); const p = P(); if (S.month < p.from.slice(0, 7) || S.month > p.to.slice(0, 7)) S.month = today() >= p.from && today() <= p.to ? today().slice(0, 7) : p.from.slice(0, 7); render(); loadEvents(); };
  }

  /* ---------- header ---------- */
  function renderHead() {
    const p = P(), h = $('#head');
    if (!p) { h.innerHTML = `<div class="row"><h1 class="title">Bulk deliveries</h1><span class="grow"></span><span id="sync"></span></div>`; syncPill(); return; }
    const [y, m] = S.month.split('-'), all = view() === 'appr' ? projTasks().filter(BK.counts) : visible('lane');
    const tc = {}; all.forEach(t => (tc[t.type] = (tc[t.type] || 0) + 1));
    const types = [...new Set((p.cfg.types || []).map(t => t.name).concat(Object.keys(tc)))].filter(t => tc[t] || !/^unspecified$/i.test(t));
    const nf = F.lanes.size + (F.who ? 1 : 0) + (F.late ? 1 : 0);
    h.innerHTML = `
      <div class="row hrow">
        <div class="ttl"><div class="crumb"><span class="pid num">${esc(p.pid)}</span><span>${dl(p.from)} – ${dl(p.to)}</span>${p.cfg.langs && p.cfg.langs.length ? `<span>${p.cfg.langs.length} languages</span>` : ''}</div><h1 class="title">${esc(p.brand)}</h1></div>
        <span class="grow"></span>
        <span id="sync" data-tip="sync"></span>
        ${lead() ? `<button class="btn sm" id="setupBtn" data-tip="setup">${ICON.gear}<span>Setup</span></button>${BK.sheetSrc(p) ? `<span class="pill" title="Rows come straight from this tab">${ICON.down}<span>From ${esc(BK.tabName(BK.sheetSrc(p)))} tab</span></span>` : ''}` : ''}
        <button class="ib" id="csvBtn" data-tip="export" aria-label="Export CSV">${ICON.down}</button>
      </div>
      <div class="row">
        ${view() === 'appr' ? `<p class="muted hsub">Everything shared with you, in one place. Approve or ask for changes.</p>` : `<div class="mnav" data-tip="month"><button class="ib" data-mv="-1" aria-label="Previous">‹</button><b class="num">${view() === 'week' ? weekLabel() : `${MON[m - 1]} ${y}`}</b><button class="ib" data-mv="1" aria-label="Next">›</button></div>
        <button class="btn sm ghost" data-mv="0">Today</button>`}
        <span class="grow"></span>
        <div class="seg" id="views" data-tip="views">${VIEWS().map(([k, l]) => `<button data-v="${k}" class="${view() === k ? 'on' : ''}">${l}</button>`).join('')}<i class="seg-ind"></i></div>
      </div>
      <div class="row fbar">
        <label class="search grow1" data-tip="search"><span>${ICON.search}</span><input id="q" placeholder="Search SRA ID, topic, person" value="${esc(F.q)}" aria-label="Search requests"><kbd>/</kbd></label>
        <div class="chips" id="types" data-tip="types"><button class="chip ${F.types.size ? '' : 'on'}" data-t="">All <span class="n">${N(all.length)}</span></button>${types.map(t => `<button class="chip ${F.types.has(t) ? 'on' : ''}" data-t="${esc(t)}"><i class="d" style="background:var(${typeColor(t)})"></i>${esc(t)} <span class="n">${N(tc[t] || 0)}</span></button>`).join('')}</div>
        ${S.role === 'member' ? `<button class="chip ${F.mine ? 'on' : ''}" id="mineChip" data-tip="mine">Only mine</button>` : ''}
        ${!client() ? `<div class="pop-wrap"><button class="btn sm ${nf ? 'pri' : ''}" id="fBtn" data-tip="filters" aria-expanded="false">${ICON.filter}<span>Filters${nf ? ' · ' + nf : ''}</span></button><div class="pop" id="fPop" hidden></div></div>` : ''}
      </div>`;
    syncPill();
    $$('[data-mv]', h).forEach(b => b.onclick = () => { const d = +b.dataset.mv; if (view() === 'week') { S.week = d ? BK.addDays(wk(), 7 * d) : monday(today()); S.month = S.week.slice(0, 7); S.sel.clear(); renderHead(); renderBody(); renderSide(); return; } if (!d) S.month = today().slice(0, 7); else { let [yy, mm] = S.month.split('-').map(Number); mm += d; if (mm < 1) { mm = 12; yy--; } if (mm > 12) { mm = 1; yy++; } S.month = `${yy}-${String(mm).padStart(2, '0')}`; } S.sel.clear(); renderHead(); renderBody(); renderSide(); });
    $$('[data-v]', h).forEach(b => b.onclick = () => { setView(b.dataset.v); S.page = 1; renderHead(); renderBody(); });
    $('#q').oninput = e => { F.q = e.target.value; S.page = 1; renderBody(); };
    $('#types').onclick = e => { const c = e.target.closest('[data-t]'); if (!c) return; const t = c.dataset.t; if (!t) F.types.clear(); else F.types.has(t) ? F.types.delete(t) : F.types.add(t); renderHead(); renderBody(); };
    if ($('#mineChip')) $('#mineChip').onclick = () => { F.mine = !F.mine; LS.set('mine', F.mine); renderHead(); renderBody(); };
    if ($('#fBtn')) $('#fBtn').onclick = e => { e.stopPropagation(); const pop = $('#fPop'); pop.hidden ? openFilters() : (pop.hidden = true); };
    if ($('#setupBtn')) $('#setupBtn').onclick = () => setup(P());
    if ($('#importBtn')) $('#importBtn').onclick = importDlg;
    $('#csvBtn').onclick = exportCsv;
    { const on = $('#views .on'), ind = $('#views .seg-ind'); if (on && ind) { const x = S.segX, nx = on.offsetLeft - 3; ind.style.transition = 'none'; ind.style.width = on.offsetWidth + 'px'; ind.style.transform = `translateX(${x == null ? nx : x}px)`; if (x != null && x !== nx) { void ind.offsetWidth; ind.style.transition = ''; ind.style.transform = `translateX(${nx}px)`; } S.segX = nx; } }
  }
  const weekLabel = () => { const a = wk(), b = BK.addDays(a, 6); return `${dl(a)} – ${dl(b)} ${b.slice(0, 4)}`; };
  function openFilters() {
    const pop = $('#fPop'), people = [...new Set(projTasks().flatMap(t => String(t.designers || '').split(/\s*\+\s*/)).filter(Boolean))].sort();
    const lanes = BK.LANES.filter(l => !client() || ['client', 'changes', 'done'].includes(l.k));
    pop.innerHTML = `<h5>Stage</h5><div class="chips wrap">${lanes.map(l => `<button class="chip ${F.lanes.has(l.k) ? 'on' : ''}" data-l="${l.k}"><i class="d" style="background:var(${l.c})"></i>${l.label}</button>`).join('')}</div>
      <h5>Person</h5><select class="sel" id="fWho"><option value="">Everyone</option>${people.map(n => `<option ${F.who === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
      <label class="switch"><input type="checkbox" id="fLate" ${F.late ? 'checked' : ''}><i></i>Only late requests</label>
      <div class="row"><button class="btn sm ghost" id="fClr">Clear all</button><span class="grow"></span><button class="btn sm pri" id="fDone">Done</button></div>`;
    pop.hidden = false;
    pop.onclick = e => { e.stopPropagation(); const c = e.target.closest('[data-l]'); if (c) { F.lanes.has(c.dataset.l) ? F.lanes.delete(c.dataset.l) : F.lanes.add(c.dataset.l); c.classList.toggle('on'); renderBody(); } if (e.target.id === 'fClr') { F.lanes.clear(); F.who = ''; F.late = false; renderHead(); renderBody(); } if (e.target.id === 'fDone') { renderHead(); } };
    $('#fWho').onchange = e => { F.who = e.target.value; renderBody(); };
    $('#fLate').onchange = e => { F.late = e.target.checked; renderBody(); };
    setTimeout(() => document.addEventListener('click', function off(e) { if (!e.target.closest('.pop-wrap')) { if ($('#fPop')) $('#fPop').hidden = true; renderHead(); document.removeEventListener('click', off); } }), 0);
  }

  /* ---------- body ---------- */
  function renderBody() {
    const b = $('#body'), p = P(); if (!b) return;
    if (!p) {
      if (!lead()) { b.innerHTML = `<div class="onb"><div class="onb-hero">${LOGO('e')}<h2>No bulk project yet</h2><p>You will see your brand’s plan, deliveries and approvals here once a lead adds you to a project.</p></div></div>`; b.onclick = null; return; }
      const t = today(), c = BK.bulkCandidates(S.tasks, BK.addDays(t, -30), t, 1).sort((a, z) => z.n - a.n).slice(0, 6), max = Math.max(1, ...c.map(x => x.n));
      b.innerHTML = `<div class="onb fade">
        <div class="onb-hero">${LOGO('e')}<h2>Plan and track bulk orders, day by day</h2><p>A bulk project groups one brand’s requests for a period, sets a daily plan per creative type and tracks scripts, creatives and client approvals against it. Requests stay in Tracker.</p>
          <div class="row c"><button class="btn pri lg" data-go="find">${ICON.radar}<span>Find bulk brands</span></button><button class="btn lg" data-go="new">${ICON.plus}<span>New project</span></button></div><a class="lnk" href="./?demo&amp;walk" target="_blank" rel="noopener">${ICON.play}<span>See a sample project and the full workflow</span></a></div>
        <div class="onb-steps">${[['1', 'Pick a brand and period', 'Monthly, quarterly or yearly. Gets its own ID like SRAID-Brand01.'], ['2', 'Set the weekly plan', 'Requests per creative type for each weekday, or learnt from past requests.'], ['3', 'Create and track', 'Missing requests are added to Tracker. Watch progress, approvals and revisions here.']].map(([n, h, d]) => `<div class="ostep"><span class="sn">${n}</span><b>${h}</b><p>${d}</p></div>`).join('')}</div>
        ${c.length ? `<div class="onb-list"><div class="row"><h3>Busiest brands, last 30 days</h3><span class="grow"></span><button class="btn sm ghost" data-go="find">See all</button></div>${c.map(x => `<div class="orow"><b>${esc(x.brand)}</b><div class="vbar"><i style="width:${x.n / max * 100}%"></i></div><span class="num muted cap">${N(x.n)} requests · ${x.perDay.toFixed(1)}/day</span><button class="btn sm" data-mk="${esc(x.brand)}">Set up</button></div>`).join('')}</div>` : ''}
      </div>`;
      b.onclick = e => { const g = e.target.closest('[data-go]'); if (g) return g.dataset.go === 'find' ? finder() : setup(null); const m = e.target.closest('[data-mk]'); if (m) { const brand = m.dataset.mk, pat = BK.learnPattern(S.tasks, brand, BK.addDays(today(), -30), today()), tys = [...new Set(pat.flatMap(r => Object.keys(r).filter(k => k !== '_f')))]; setup(null, { brand, cfg: { types: (tys.length ? tys : ['Static']).map(n => ({ name: n, script: false, owner: '' })), pattern: pat, langs: [], team: [], notes: '' } }); } };
      return;
    }
    const top = b.scrollTop;
    const v = view();
    b.innerHTML = (v === 'appr' ? '' : kpis()) + `<section class="view fade">${v === 'appr' ? approvals() : v === 'week' ? week() : v === 'cal' ? calendar() : v === 'board' ? board() : table()}</section>` + bulkBar([...S.sel]);
    b.scrollTop = top; b.onclick = onBody; b.onchange = onBodyChange;
  }

  function kpis() {
    const t = today(), p = P(), M = monthTasks().filter(BK.counts), mine = S.role === 'member' && F.mine ? M.filter(isMine) : M;
    const L = client() ? M : mine;
    const W = view() === 'week', ra = W ? wk() : S.month + '-01', rz = W ? BK.addDays(wk(), 6) : lastDay(S.month);
    const plan = BK.planTotals(p, ra, rz).total, done = L.filter(BK.isDone).length;
    const base = S.role === 'member' && F.mine ? L.length : Math.max(plan, L.length);
    const inClient = L.filter(x => BK.laneOf(x) === 'client').length;
    const fill = pct(done, base), aw = pct(done + inClient, base);
    const dots = Array.from({ length: 100 }, (_, i) => `<i class="${i < fill ? 'f' : i < aw ? 'a' : ''}" style="--i:${i}"></i>`).join('');
    const due = L.filter(x => x.eta === t), lane = k => L.filter(x => BK.laneOf(x) === k).length;
    const revs = L.reduce((a, x) => a + ((SUM[x.id] || {}).revs || 0), 0), appr = L.filter(BK.isDone), ftr = appr.filter(x => !(SUM[x.id] || {}).revs).length;
    const late = L.filter(x => BK.isLate(x, t)).length, miss = lead() ? BK.missing(p, projTasks(), S.month + '-01').filter(s => s.date <= lastDay(S.month)).length : 0;
    const k = (tip, lanek, label, v, sub, c) => `<button class="kpi ${lanek && F.lanes.size === 1 && F.lanes.has(lanek) ? 'on' : ''}" data-tip="${tip}" ${lanek ? `data-kl="${lanek}"` : ''}><div class="l"><i class="d" style="background:var(${c})"></i>${label}</div><div class="v num">${v}</div><div class="s">${sub}</div></button>`;
    const pp = BK.planTotals(p, p.from, p.to).total, pdone = projTasks().filter(BK.isDone).length;
    const hero = `<div class="kpi hero" data-tip="hero"><div class="l">${S.role === 'member' && F.mine ? 'My requests approved' : client() ? (W ? 'Approved this week' : 'Approved this month') : W ? 'This week · ' + dl(ra) + ' – ' + dl(rz) : 'Plan progress · ' + MON[+S.month.slice(5) - 1]}</div><div class="hv"><div class="v num">${N(done)}<small> / ${N(base)}</small></div><b class="num big">${fill}%</b></div><div class="hbar" aria-hidden="true"><i style="width:${Math.min(100, fill)}%"></i></div><div class="s">${p.to.slice(0, 7) !== p.from.slice(0, 7) ? `Whole project: <b class="num">${N(pdone)} / ${N(pp)}</b> · ` : ''}${N(inClient)} waiting on the client</div></div>`;
    if (client()) return `<div class="kpis">${hero}${k('k_client', 'client', 'Waiting for your review', N(inClient), inClient ? 'open them to approve' : 'all caught up', '--g-client')}${k('k_changes', 'changes', 'Changes you asked for', N(lane('changes')), 'being reworked', '--g-changes')}${k('k_due', '', 'Due today', `${N(due.filter(BK.isDone).length)}<small>/${N(due.length)}</small>`, 'approved / planned', '--fg')}</div>`;
    if (S.role === 'member') return `<div class="kpis">${hero}${k('k_due', '', F.mine ? 'My due today' : 'Due today', `${N(due.filter(BK.isDone).length)}<small>/${N(due.length)}</small>`, 'approved / due', '--fg')}${k('k_changes', 'changes', 'Changes', N(lane('changes')), 'sent back to rework', '--g-changes')}${k('k_late', '', 'Late', N(late), 'past ETA, not submitted', '--bad')}</div>`;
    return `<div class="kpis">${hero}${k('k_due', '', 'Due today', `${N(due.filter(BK.isDone).length)}<small>/${N(due.length)}</small>`, 'approved / due', '--fg')}${k('k_client', 'client', 'With client', N(inClient), 'waiting for approval', '--g-client')}${k('k_late', '', 'Needs attention', N(late + lane('changes')), `${N(late)} late · ${N(lane('changes'))} changes`, '--bad')}</div>`;
  }

  function calendar() {
    const p = P(), first = S.month + '-01', last = lastDay(S.month), t = today(), lead0 = BK.dow(first);
    const by = {}; visible('cal').forEach(x => (by[BK.dayOf(x)] = by[BK.dayOf(x)] || []).push(x));
    let h = WD.map((w, i) => `<div class="wd ${i >= 5 ? 'off' : ''}">${w}</div>`).join(''); for (let i = 0; i < lead0; i++) h += '<div class="pad"></div>';
    for (let d = first; d <= last; d = BK.addDays(d, 1)) {
      const L = (by[d] || []).filter(BK.counts), slots = d >= p.from && d <= p.to ? BK.slotsFor(p, d) : [];
      const per = {}; slots.forEach(s => { (per[s.type] = per[s.type] || [0, 0, 0])[1]++; });
      L.forEach(x => { const r = per[x.type] = per[x.type] || [0, 0, 0]; r[2]++; if (BK.isDone(x)) r[0]++; });
      const plan = Object.values(per).reduce((a, r) => a + Math.max(r[1], r[2]), 0), done = L.filter(BK.isDone).length, late = L.filter(x => BK.isLate(x, t)).length;
      const flags = ['client', 'changes', 'review'].filter(g => L.some(x => BK.laneOf(x) === g));
      const out = d < p.from || d > p.to, off = BK.isWeekend(d), hol = BK.holiday(d);
      if (off && !L.length) { h += `<div class="day off ${d === t ? 'today' : ''}" aria-label="${dl(d)}: weekly off"><div class="top"><span class="dn">${+d.slice(8)}</span></div>${hol ? `<span class="hol-t">${esc(hol)}</span>` : ''}</div>`; continue; }
      h += `<button class="day ${d === t ? 'today' : ''} ${d < t ? 'past' : ''} ${out ? 'out' : ''} ${off ? 'off' : ''} ${hol ? 'hol' : ''} ${D.day === d && D.open ? 'sel' : ''}" data-day="${d}" aria-label="${dl(d)}${hol ? ' (' + esc(hol) + ')' : ''}: ${done} of ${plan} approved">
        <div class="top"><span class="dn">${+d.slice(8)}</span><span class="grow"></span>${plan ? `<span class="ct num ${done >= plan ? 'ok' : ''}">${done}<small>/${plan}</small></span>` : ''}</div>
        ${hol ? `<span class="hol-t" title="Public holiday">${esc(hol)}</span>` : ''}
        <div class="tls">${Object.keys(per).slice(0, Object.keys(per).length > 3 ? 2 : 3).map(ty => { const r = per[ty], tot = Math.max(r[1], r[2]); return `<div class="tl"><i class="d" style="background:var(${typeColor(ty)})"></i><span>${esc(ty)}</span><em class="num ${r[0] >= tot && tot ? 'ok' : r[2] < r[1] ? 'miss' : ''}">${r[0]}/${tot}</em></div>`; }).join('')}${Object.keys(per).length > 3 ? `<div class="tl more">+${Object.keys(per).length - 2} more types</div>` : ''}</div>
        <div class="foot">${late ? `<b class="lt num">${late} late</b>` : ''}<span class="grow"></span>${flags.map(g => `<i class="fl" style="background:var(${BK.laneDef(g).c})"></i>`).join('')}</div>
        ${plan ? `<div class="pb"><i style="width:${pct(done, plan)}%"></i></div>` : ''}
      </button>`;
    }
    return `<div class="cal" data-tip="cal">${h}</div>${calLegend()}`;
  }

  const calLegend = () => `<div class="cal-key" aria-hidden="true"><span><i class="k-today"></i>Today</span><span><i class="k-hol"></i>Public holiday</span><span><i class="k-off"></i>Weekly off (Sat, Sun)</span><span class="grow"></span>${BK.STEPS.filter(s => s.n && !['reviewed', 'script_changes'].includes(s.k)).map(s => `<span><i class="d" style="background:var(${s.c})"></i>${esc(s.short)}</span>`).join('')}</div>`;

  /* ---------- week: seven columns with every request, drag to reschedule ---------- */
  function week() {
    const p = P(), a = wk(), t = today(), by = {}, CAP = 24;
    visible('cal').filter(BK.counts).forEach(x => (by[BK.dayOf(x)] = by[BK.dayOf(x)] || []).push(x));
    const rank = x => BK.isDone(x) ? 9 : BK.isLate(x, t) ? 0 : BK.STEP[BK.stepOf(x)].n;
    let h = '';
    for (let i = 0; i < 7; i++) {
      const d = BK.addDays(a, i), L = (by[d] || []).sort((x, y) => rank(x) - rank(y)), done = L.filter(BK.isDone).length, late = L.filter(x => BK.isLate(x, t)).length;
      const out = d < p.from || d > p.to, off = i >= 5, hol = BK.holiday(d);
      h += `<div class="wcol ${d === t ? 'today' : ''} ${d < t ? 'past' : ''} ${out ? 'out' : ''} ${off && !L.length ? 'off' : ''} ${hol ? 'hol' : ''}" data-day="${d}">
        <button class="wh" data-dayh="${d}" aria-label="Open ${WD[i]} ${dl(d)}"><span class="wdn">${WD[i]}</span><span class="wdd num">${dl(d)}</span><span class="grow"></span>${L.length ? `<span class="wct num ${done === L.length ? 'ok' : ''}">${done}<small>/${L.length}</small></span>` : ''}</button>
        ${hol ? `<div class="hol-t">${esc(hol)}</div>` : ''}
        ${L.length ? `<div class="pb"><i style="width:${pct(done, L.length)}%"></i></div>` : ''}
        <div class="wl">${L.slice(0, CAP).map(wcard).join('')}${L.length > CAP ? `<button class="btn sm ghost w" data-dayh="${d}">+ ${N(L.length - CAP)} more</button>` : ''}${L.length ? '' : `<p class="wempty">${off ? 'Weekly off' : hol ? 'Holiday' : out ? 'Outside the project' : 'Nothing scheduled'}</p>`}</div>
        ${late ? `<div class="wfoot"><b class="lt num">${late} late</b></div>` : ''}
      </div>`;
    }
    const wkEndBusy = [5, 6].some(i => (by[BK.addDays(a, i)] || []).length);
    return `<div class="weekg ${wkEndBusy ? '' : 'slim-off'}" data-tip="week">${h}</div>`;
  }
  const stepPill = t => { const st = BK.STEP[BK.stepOf(t)]; return `<span class="pill st" style="--c:var(${st.c})"><i></i>${esc(st.short)}</span>`; };
  const wcard = t => {
    const done = BK.isDone(t), late = BK.isLate(t, today()), parts = String(t.topic || '').split(/\s*·\s*/), lang = parts.length > 1 ? parts.pop() : '', title = parts.join(' · ') || t.type;
    return `<button class="wcard ${done ? 'done' : ''} ${late ? 'is-late' : ''} ${S.sel.has(t.uid) ? 'sel' : ''}" data-it="${esc(t.uid)}" ${client() ? '' : `data-drag="${esc(t.uid)}"`} style="--c:var(${typeColor(t.type)});--s:var(${BK.STEP[BK.stepOf(t)].c})">
      <span class="wt"><i></i>${esc(t.type)}${lang ? ` · ${esc(lang)}` : ''}</span><b title="${esc(t.topic || '')}">${esc(title)}</b>
      <span class="wm">${done ? `<span class="okc">${ICON.check || '✓'} Delivered</span>` : stepPill(t)}<span class="grow"></span><span class="cid num">${esc(t.id)}</span></span></button>`;
  };

  /* ---------- client: what needs approval, what is in progress, what is done ---------- */
  function approvals() {
    const L = projTasks().filter(BK.counts).filter(t => match(t, 'all')), t0 = today();
    const need = L.filter(t => ['script_shared', 'shared'].includes(BK.stepOf(t))).sort((a, b) => (a.eta || '') < (b.eta || '') ? -1 : 1);
    const prog = L.filter(t => !need.includes(t) && !BK.isDone(t)).sort((a, b) => (a.eta || '') < (b.eta || '') ? -1 : 1);
    const done = L.filter(BK.isDone).sort((a, b) => (a.eta || '') > (b.eta || '') ? -1 : 1);
    const tab = S.atab || (need.length ? 'need' : 'prog'), lim = S.page * 40;
    const list = { need, prog, done }[tab];
    const scripts = need.filter(t => BK.stepOf(t) === 'script_shared').length;
    const row = t => {
      const st = BK.STEP[BK.stepOf(t)], acts = tab === 'need' ? BK.actionsFor(t, 'client') : [];
      return `<div class="arow" data-it="${esc(t.uid)}" style="--c:var(${typeColor(t.type)})">
        <div class="am"><span class="wt"><i></i>${esc(t.type)}</span><b>${esc(t.topic || t.type)}</b><small class="muted num">${esc(t.id)} · due ${dl(t.eta)}</small></div>
        <div class="as">${dots(t)}<small class="${st.warn ? 'warn' : ''}">${esc(tab === 'need' ? st.client : st.label)}</small></div>
        <div class="aa">${t.link && tab !== 'prog' ? `<a class="btn sm ghost" href="${esc(t.link)}" target="_blank" rel="noopener">Open</a>` : ''}${acts.map(a => `<button class="btn sm ${a.cls}" data-qa="${a.k}" data-u="${esc(t.uid)}">${esc(a.label.replace(/ (creative|script)$/, ''))}</button>`).join('')}</div></div>`;
    };
    return `<div class="appr">
      <div class="asum">${[['need', 'Needs your approval', need.length, scripts ? `${scripts} script${scripts > 1 ? 's' : ''} · ${need.length - scripts} creative${need.length - scripts === 1 ? '' : 's'}` : 'creatives shared with you'], ['prog', 'In progress', prog.length, 'being written or designed'], ['done', 'Approved', done.length, 'delivered to you']].map(([k, l, n, sub]) => `<button class="acard ${tab === k ? 'on' : ''} ${k}" data-atab="${k}"><small>${l}</small><b class="num">${N(n)}</b><span class="muted">${sub}</span></button>`).join('')}</div>
      <div class="alist">${list.slice(0, lim).map(row).join('') || `<div class="empty">${tab === 'need' ? 'Nothing waiting for you. New scripts and creatives appear here as soon as they are shared.' : 'Nothing here yet.'}</div>`}
      ${list.length > lim ? `<div class="more"><button class="btn sm" data-more>Show more</button></div>` : ''}</div></div>`;
  }
  const dots = t => { const st = BK.STEP[BK.stepOf(t)], n = st.n; return `<span class="dots8" title="${esc(st.label)}">${BK.DOTS.map((l, i) => `<i class="${i + 1 < n ? 'd' : i + 1 === n ? (st.warn ? 'w' : 'c') : ''}" title="${esc(l)}"></i>`).join('')}</span>`; };
  function stepper(t) {
    const st = BK.STEP[BK.stepOf(t)], n = st.n;
    if (!n) return `<p class="muted cap">${esc(st.label)}</p>`;
    // Every type follows the same 8 steps. A type without a script (e.g. Static) shows the script steps as skipped.
    const ty = (P() && P().cfg.types || []).find(x => BK.norm(x.name) === BK.norm(t.type)), noScript = ty && ty.script === false;
    return `<ol class="stepper">${BK.DOTS.map((l, i) => { const k = i + 1, cls = noScript && k >= 3 && k <= 4 ? 'skip' : k < n ? 'd' : k === n ? (st.warn ? 'w' : 'c') : '';
      if (cls === 'skip') return `<li class="skip" title="${esc(t.type)} has no script step"><i>–</i><span>${esc(l)}</span></li>`; return `<li class="${cls}"><i>${k < n || (k === n && k === 8) ? '✓' : k}</i><span>${k === n && st.warn ? esc(st.label) : esc(l)}</span></li>`; }).join('')}</ol>`;
  }

  function board() {
    const L = visible('lane'), CAP = 40;
    const lanes = BK.LANES.filter(l => (!F.lanes.size || F.lanes.has(l.k)) && (!client() || ['client', 'changes', 'done'].includes(l.k)));
    return `<div class="board">${lanes.map(l => {
      const col = L.filter(t => BK.laneOf(t) === l.k).sort((a, b) => (a.eta || '') < (b.eta || '') ? -1 : 1);
      return `<div class="col" data-lane="${l.k}"><div class="colh" data-tip="${esc(l.label)}|${esc(l.tip)}"><i class="d" style="background:var(${l.c})"></i><b>${l.label}</b><span class="n num">${N(col.length)}</span></div>
        <div class="cards">${col.slice(0, CAP).map(card).join('')}${col.length > CAP ? `<button class="btn sm ghost w" data-g2t="${l.k}">+ ${N(col.length - CAP)} more in table</button>` : ''}${col.length ? '' : '<div class="drop-hint">Drop here</div>'}</div></div>`;
    }).join('')}</div>`;
  }
  const card = t => {
    const td = today(), late = BK.isLate(t, td), parts = String(t.topic || '').split(/\s*·\s*/), lang = parts.length > 1 ? parts.pop() : '', title = parts.join(' · ') || 'No topic';
    const due = !t.eta ? '' : late ? `<span class="due late" title="Late: Design ETA ${dl(t.eta)}">${ICON.clock}${dl(t.eta)}</span>` : t.eta === td && !BK.isDone(t) ? `<span class="due today">${ICON.clock}Today</span>` : `<span class="due">${dl(t.eta)}</span>`;
    const rv = (SUM[t.id] || {}).revs, who = t.designers || '';
    return `<button class="card ${S.sel.has(t.uid) ? 'sel' : ''} ${late ? 'is-late' : ''}" data-it="${esc(t.uid)}" data-drag="${esc(t.uid)}" style="--c:var(${typeColor(t.type)});--s:var(${BK.STEP[BK.stepOf(t)].c})">
      <div class="ch"><span class="ctype"><i></i>${esc(t.type)}</span>${due}</div>
      <div class="ct" title="${esc(t.topic || '')}">${esc(title)}</div>
      <div class="ctags">${lang ? `<span>${esc(lang)}</span>` : ''}${stepPill(t)}</div>
      <div class="cf"><span class="cwho">${who ? `<span class="av xs">${esc(who[0])}</span>${esc(who)}` : '<span class="av xs un">?</span><em>Unassigned</em>'}</span><span class="cmeta">${rv ? `<span class="rv num" title="${rv} revision${rv > 1 ? 's' : ''}">R${rv}</span>` : ''}${t.link ? `<span class="lk" title="Creative linked">${ICON.link}</span>` : ''}<span class="cid num">${esc(t.id)}</span></span></div></button>`;
  };

  const COLS = [['id', 'SRA ID'], ['eta', 'Design ETA'], ['type', 'Type'], ['topic', 'Topic'], ['stage', 'Stage'], ['designers', 'Owner'], ['rv', 'Revisions']];
  function table() {
    const [k, dir] = S.sort, val = t => k === 'fs' ? (SUM[t.id] || {}).firstShared || '' : k === 'ap' ? (SUM[t.id] || {}).approved || '' : k === 'rv' ? (SUM[t.id] || {}).revs || 0 : k === 'stage' ? BK.LANES.findIndex(l => l.k === BK.laneOf(t)) : t[k] || '';
    const L = visible('lane').sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * dir), shown = L.slice(0, S.page * 150);
    if (!L.length) return '<div class="empty">No requests match. Clear a filter or pick another month.</div>';
    const all = shown.every(t => S.sel.has(t.uid));
    return `<div class="tblw"><table class="tbl"><thead><tr><th class="ck"><input type="checkbox" data-selall ${all ? 'checked' : ''} aria-label="Select all shown"></th>${COLS.map(([c, l]) => `<th data-sort="${c}" class="${k === c ? 'sorted' : ''}">${l}<span class="sa">${k === c ? (dir > 0 ? '↑' : '↓') : ''}</span></th>`).join('')}</tr></thead><tbody>
      ${shown.map(t => { const s = SUM[t.id] || {}; return `<tr class="it ${S.sel.has(t.uid) ? 'sel' : ''}" data-it="${esc(t.uid)}"><td class="ck"><input type="checkbox" data-sel="${esc(t.uid)}" ${S.sel.has(t.uid) ? 'checked' : ''} aria-label="Select ${esc(t.id)}"></td>
        <td class="mono">${esc(t.id)}</td><td class="num ${BK.isLate(t, today()) ? 'late' : ''}">${dl(t.eta)}</td><td><span class="tpill"><i class="d" style="background:var(${typeColor(t.type)})"></i>${esc(t.type)}</span></td><td class="clip">${esc(t.topic || '—')}</td><td>${stPill(t)}</td><td>${esc(t.designers || '—')}</td><td class="num">${s.revs || 0}</td></tr>`; }).join('')}
      </tbody></table></div>${L.length > shown.length ? `<div class="more"><button class="btn sm" data-more>Show ${N(Math.min(150, L.length - shown.length))} more of ${N(L.length - shown.length)}</button></div>` : ''}`;
  }
  const stPill = t => stepPill(t); // one status vocabulary everywhere (calendar, week, board, table, panel)

  function onBody(e) {
    const t = e.target; if (t.matches('input[type=checkbox]')) return;
    const kl = t.closest('[data-kl]'); if (kl) { const l = kl.dataset.kl; const only = F.lanes.size === 1 && F.lanes.has(l); F.lanes.clear(); if (!only) { F.lanes.add(l); if (!client() && ['cal', 'week'].includes(view())) S.view = 'board'; } renderHead(); return renderBody(); }
    const at = t.closest('[data-atab]'); if (at) { S.atab = at.dataset.atab; S.page = 1; return renderBody(); }
    const qa = t.closest('[data-qa]'); if (qa) { e.stopPropagation(); const task = S.tasks.find(x => x.uid === qa.dataset.u); return task && doAction([task], qa.dataset.qa); }
    if (t.closest('a')) return;
    const dh = t.closest('[data-dayh]'); if (dh) return D.showDay(dh.dataset.dayh);
    const it0 = t.closest('[data-it]'); if (it0 && t.closest('.wcol,.alist')) { if (e.shiftKey || e.metaKey || e.ctrlKey) { toggleSel(it0.dataset.it); return renderBody(); } return D.showItem(it0.dataset.it); }
    const d = t.closest('[data-day]'); if (d) return D.showDay(d.dataset.day);
    const it = t.closest('[data-it]'); if (it) { if (e.shiftKey || e.metaKey || e.ctrlKey) { toggleSel(it.dataset.it); return renderBody(); } return D.showItem(it.dataset.it); }
    const so = t.closest('[data-sort]'); if (so) { S.sort = [so.dataset.sort, S.sort[0] === so.dataset.sort ? -S.sort[1] : 1]; return renderBody(); }
    if (t.closest('[data-more]')) { S.page++; return renderBody(); }
    const g = t.closest('[data-g2t]'); if (g) { F.lanes = new Set([g.dataset.g2t]); S.view = 'table'; renderHead(); return renderBody(); }
    const ba = t.closest('[data-bulk]'); if (ba) return bulkAct(ba.dataset.bulk, [...S.sel]);
    if (t.closest('[data-clear]')) { S.sel.clear(); renderBody(); }
  }
  const toggleSel = uid => S.sel.has(uid) ? S.sel.delete(uid) : S.sel.add(uid);
  function onBodyChange(e) {
    const t = e.target;
    if (t.dataset.sel) { toggleSel(t.dataset.sel); renderBody(); }
    if (t.hasAttribute('data-selall')) { $$('[data-sel]').forEach(c => t.checked ? S.sel.add(c.dataset.sel) : S.sel.delete(c.dataset.sel)); renderBody(); }
  }

  /* ---------- actions (all through Tracker) ---------- */
  function bulkBar(uids, where) {
    if (!uids.length) return '';
    const ts = uids.map(u => S.tasks.find(t => t.uid === u)).filter(Boolean), counts = {};
    ts.forEach(t => BK.actionsFor(t, S.role).forEach(a => { counts[a.k] = counts[a.k] || { n: 0, a }; counts[a.k].n++; }));
    return `<div class="bulkbar" ${where ? `data-where="${where}"` : ''}><b class="num">${N(ts.length)} selected</b><span class="grow"></span>${Object.values(counts).map(c => `<button class="btn sm ${c.a.cls}" data-bulk="${c.a.k}">${esc(c.a.label)} · ${c.n}</button>`).join('')}${!client() ? '<button class="btn sm" data-bulk="eta">Move date</button>' : ''}${lead() ? '<button class="btn sm" data-bulk="designer">Assign</button>' : ''}<button class="ib" data-clear aria-label="Clear selection">${ICON.x}</button></div>`;
  }
  async function bulkAct(k, uids) {
    const ts = uids.map(u => S.tasks.find(t => t.uid === u)).filter(Boolean);
    const ok = k === 'eta' || k === 'designer' ? ts : ts.filter(t => BK.actionsFor(t, S.role).some(a => a.k === k));
    if (k === 'eta') { const v = await ask('Move to date', 'New Design ETA for ' + ts.length + ' request(s)', 'date'); if (!v) return; return act(ok, 'eta', { eta: v }); }
    if (k === 'designer') { const v = await ask('Assign', 'Owner for ' + ts.length + ' request(s)', 'person'); if (v == null) return; return act(ok, 'designer', { designer: v }); }
    return doAction(ok, k);
  }
  async function doAction(ts, k) {
    if (!ts.length) return toast('None of the selected requests are at that stage', true);
    let extra = {};
    if (k === 'review') { const link = await ask('Submit for review', `Creative link${ts.length > 1 ? ' (used for all ' + ts.length + ')' : ''}. It moves the request to Under review in Tracker.`, 'url'); if (!link) return; extra.link = link; }
    if (k === 'scriptChanges') { const note = await ask('Script changes', 'What should change in the script? The note is saved with the request’s history.', 'textarea'); if (!note) return; extra.note = note; }
    if (k === 'changes') { const note = await ask(ts.length > 1 ? `Changes for ${ts.length} requests` : 'Request changes', 'What should change? The note is saved with each request’s history.', 'textarea'); if (!note) return; extra.note = note; }
    if (k === 'drop' && !confirm(`Drop ${ts.length} request(s)? They will be marked Deprioritised in Tracker.`)) return;
    return act(ts, k, extra);
  }
  function moveTo(ts, lane) {
    const map = { plan: 'plan', work: 'work', review: 'review', client: 'client', changes: 'changes', done: 'done', closed: 'closed' };
    const k = map[lane]; if (!k) return toast('Requests move into Brief & script from the sheet’s content status', true);
    if (lane === 'client' && !lead()) return toast('Only a lead shares with the client', true);
    const ts2 = ts.filter(t => BK.laneOf(t) !== lane); if (!ts2.length) return;
    doAction(ts2, k);
  }
  const POOL = 4;
  async function act(ts, k, extra = {}) {
    const fields = k === 'eta' ? { eta: extra.eta } : k === 'designer' ? { designer: extra.designer } : BK.fieldsFor(k, extra);
    const label = k === 'eta' ? 'Moved' : k === 'designer' ? 'Assigned' : (BK.MOVES[k] || {}).label || { briefReviewed: 'Brief reviewed', scriptShared: 'Script shared', scriptChanges: 'Script changes requested', scriptDone: 'Script approved', drop: 'Dropped' }[k] || 'Updated';
    if (k === 'eta') { const bad = ts.filter(t => BK.addedOf(t) && extra.eta < BK.addedOf(t)); if (bad.length) { toast(`${bad.length === 1 ? 'This request was' : bad.length + ' requests were'} added on ${dl(BK.addedOf(bad[0]))}; pick that day or later`, true); ts = ts.filter(t => !bad.includes(t)); if (!ts.length) return; } }
    const wstep = BK.wfStepFor(k);
    if (wstep) { try { await api.step(ts.map(t => t.id), wstep, (P() || {}).pid, k === 'scriptChanges' ? extra.note : ''); ts.forEach(t => { const w = BK.wfAll()[t.id] = Object.assign({}, BK.wfAll()[t.id]); w.step = wstep; }); } catch (e) { return toast(e.message, true); } }
    const fieldsOf = t => BK.clientFields(k, t, fields);
    if (!ts.some(t => Object.keys(fieldsOf(t)).length)) { ts.forEach(t => S.sel.delete(t.uid)); toast(`${label}: ${N(ts.length)} request${ts.length === 1 ? '' : 's'}`); render(true); setTimeout(loadEvents, 800); return; }
    const before = ts.map(t => ({ t, s: Object.assign({}, t) }));
    ts.forEach(t => applyLocal(t, fields)); ts.forEach(t => S.sel.delete(t.uid)); render(true);
    let okN = 0; const fails = []; const q = ts.slice();
    const prog = ts.length > 3 ? toast(`${label}: 0 of ${ts.length}…`, false, null, true) : null;
    await Promise.all(Array.from({ length: Math.min(POOL, q.length) }, async () => { while (q.length) { const t = q.shift(); try { const ft = fieldsOf(t); if (Object.keys(ft).length) await api.update(t, ft); okN++; if (prog) prog(`${label}: ${okN} of ${ts.length}…`); } catch (e) { fails.push([t, e.message]); } } }));
    if (extra.note && k !== 'scriptChanges') try { await api.note(ts.map(t => t.id), extra.note, k === 'changes' ? 'changes' : 'note'); } catch (e) { /* the status still saved */ }
    fails.forEach(([t]) => { const b = before.find(x => x.t === t); Object.assign(t, b.s); });
    const undoable = okN && !fields.link && !wstep && api.mode !== 'client' && !ts.some(t => t.has_client_cols);
    toast(fails.length ? `${label}: ${okN} saved, ${fails.length} failed — ${fails[0][1]}` : `${label}: ${N(okN)} request${okN === 1 ? '' : 's'} · saved to Tracker`, !!fails.length,
      undoable ? { label: 'Undo', fn: () => undo(before.filter(b => !fails.some(f => f[0] === b.t))) } : null);
    render(true); setTimeout(() => { loadEvents(); if (api.mode !== 'demo') reload(); }, 2500);
  }
  async function undo(list) {
    const groups = {}; list.forEach(({ t, s }) => { const f = {}; if (s.stage !== t.stage) f.status = s.stage === 'Awaiting brief' ? 'To be picked' : s.stage; if (s.eta !== t.eta) f.eta = s.eta; if (s.designers !== t.designers) f.designer = s.designers; const key = JSON.stringify(f); (groups[key] = groups[key] || { f, ts: [] }).ts.push(t); });
    for (const g of Object.values(groups)) { if (!Object.keys(g.f).length) continue; g.ts.forEach(t => applyLocal(t, g.f)); for (const t of g.ts) { try { await api.update(t, g.f); } catch (e) { toast('Undo failed: ' + e.message, true); } } }
    toast('Undone'); render(true); loadEvents();
  }
  function applyLocal(t, f) {
    if (f.link) { t.link = f.link; if (!f.status) t.stage = 'Under review'; }
    if (f.status) t.stage = f.status;
    if (f.cstatus) { t.content_status = f.cstatus; if (f.cstatus === 'Done' && t.stage === 'Awaiting brief') t.stage = 'To be picked'; }
    if (f.eta) t.eta = f.eta; if (f.designer != null) t.designers = f.designer;
  }

  /* ---------- drawer: a day, or one request ---------- */
  const D = {
    open: false, day: null, uid: null, list: [], dsel: new Set(),
    el: () => $('#drawer'),
    show() { this.open = true; this.el().classList.add('on'); $('#scrim').classList.add('on'); },
    close() { this.open = false; this.uid = null; const el = this.el(); if (!el) return; el.classList.remove('on'); $('#scrim').classList.remove('on'); $$('.day.sel').forEach(x => x.classList.remove('sel')); },
    refresh() { this.uid ? this.showItem(this.uid, true) : this.day && this.showDay(this.day, true); },
    step(n) { const i = this.list.indexOf(this.uid), nx = this.list[i + n]; if (nx) this.showItem(nx); },
    showDay(d, keep) {
      this.day = d; this.uid = null; if (!keep) this.dsel = new Set();
      const p = P(), L = visible('cal').filter(t => BK.dayOf(t) === d), slots = BK.slotsFor(p, d), byT = {};
      L.forEach(t => (byT[t.type] = byT[t.type] || []).push(t)); this.list = L.map(t => t.uid);
      const plan = {}; slots.forEach(s => (plan[s.type] = (plan[s.type] || 0) + 1));
      const types = [...new Set(Object.keys(plan).concat(Object.keys(byT)))], done = L.filter(BK.isDone).length;
      const focus = ((p.cfg.pattern || [])[BK.dow(d)] || {})._f;
      this.el().innerHTML = `<div class="dh"><div class="row"><span class="crumb">${esc(p.brand)} · ${esc(p.pid)}</span><span class="grow"></span>${!client() ? '<button class="btn sm ghost" data-wa>Copy WhatsApp update</button>' : ''}<button class="ib" data-x aria-label="Close">${ICON.x}</button></div>
        <div class="row"><h2 class="title sm">${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][BK.dow(d)]}, ${dl(d)}</h2><span class="grow"></span><span class="bigv num">${done}<small class="muted">/${Math.max(slots.length, L.length)} approved</small></span></div>
        ${focus ? `<p class="muted">Focus: ${esc(focus)}</p>` : ''}
        <div class="chips">${BK.LANES.map(l => { const n = L.filter(t => BK.laneOf(t) === l.k).length; return n ? `<span class="pill st" style="--c:var(${l.c})"><i></i>${l.label} ${n}</span>` : ''; }).join('')}</div></div>
        <div class="db">${types.map(ty => { const l = byT[ty] || [], miss = Math.max(0, (plan[ty] || 0) - l.length); return `<section><div class="row sh"><i class="d" style="background:var(${typeColor(ty)})"></i><b>${esc(ty)}</b><span class="muted num">${l.filter(BK.isDone).length}/${Math.max(plan[ty] || 0, l.length)}</span><span class="grow"></span>${l.length && !client() ? `<label class="cap muted ck"><input type="checkbox" data-dall="${esc(ty)}"> Select all</label>` : ''}</div>
          <div class="ilist">${l.map(t => `<div class="irow ${this.dsel.has(t.uid) ? 'sel' : ''}" data-drag="${esc(t.uid)}"><input type="checkbox" data-dsel="${esc(t.uid)}" ${this.dsel.has(t.uid) ? 'checked' : ''} aria-label="Select ${esc(t.id)}"><button class="t" data-it="${esc(t.uid)}"><b class="mono">${esc(t.id)}</b><small>${esc(t.topic || '—')} · ${esc(t.designers || 'Unassigned')}</small></button>${stepPill(t)}</div>`).join('')}
          ${miss ? `<div class="irow ghosty"><span></span><span class="muted">${miss} planned in setup, not in the requirements sheet yet</span></div>` : ''}</div></section>`; }).join('') || '<div class="empty">Nothing planned on this day.</div>'}
        ${!client() && L.length ? '<p class="hint">Tip: drag a request onto another day in the calendar to move its Design ETA.</p>' : ''}
        ${bulkBar([...this.dsel], 'drawer')}</div>`;
      if (!keep || !this.open) this.show(); this.wire();
      $$('.day').forEach(x => x.classList.toggle('sel', x.dataset.day === d));
    },
    async showItem(uid, keep) {
      const t = S.tasks.find(x => x.uid === uid); if (!t) return this.close();
      this.uid = uid; if (!this.list.includes(uid)) this.list = visible('lane').map(x => x.uid);
      const s = SUM[t.id] || BK.timeline(t.id, []), acts = BK.actionsFor(t, S.role), p = P();
      const evs = (s.events || []).filter(e => !(client() && e.field === 'Note')).slice().reverse();
      const label = e => e.field === 'Change request' ? 'Changes requested' : e.field === 'Note' ? 'Comment' : /status/i.test(e.field) ? `${/content/i.test(e.field) ? 'Script' : 'Status'}: ${e.after || 'blank'}` : `${e.field}: ${e.after || 'cleared'}`;
      const col = e => /change/i.test(e.after) || e.field === 'Change request' ? '--g-changes' : /done|deliver/i.test(e.after) ? '--g-done' : /shared/i.test(e.after) ? '--g-client' : /review/i.test(e.after) ? '--g-review' : '--muted';
      this.el().innerHTML = `<div class="dh"><div class="row">${this.day ? '<button class="btn sm ghost" data-back>‹ Day</button>' : ''}<span class="crumb mono">${esc(t.id)} · ${esc(p ? p.pid : '')}</span><span class="grow"></span><span class="cap muted">↑ ↓ next</span><button class="ib" data-x aria-label="Close">${ICON.x}</button></div>
        <div class="row"><h2 class="title sm">${esc(t.type)}</h2><span class="grow"></span>${stepPill(t)}</div>
        <p class="muted">${esc(t.topic || 'No topic')} · Design ETA ${dl(t.eta)}${BK.isLate(t, today()) ? ' · <span class="late">late</span>' : ''}</p>
        ${stepper(t)}
        <div class="row acts">${acts.map(a => `<button class="btn sm ${a.cls}" data-act="${a.k}">${esc(a.label)}</button>`).join('') || '<span class="muted cap">No action needed from you right now.</span>'}</div></div>
        <div class="db">
          <div class="blk"><div class="meta">
            <div><small>Owner</small><b>${esc(t.designers || 'Unassigned')}</b></div><div><small>Added</small><b class="num">${BK.addedOf(t) ? dl(BK.addedOf(t)) : '<span class="muted" title="This tab has no request date column">Not in sheet</span>'}</b></div><div><small>Design ETA</small><b class="num">${dl(t.eta)}</b></div>
            <div><small>First shared</small><b class="num">${tl(s.firstShared)}</b></div><div><small>Approved</small><b class="num">${tl(s.approved)}</b></div><div><small>Revisions</small><b class="num">${s.revs || 0}${s.scriptRevs ? ` <small class="muted">+${s.scriptRevs} script</small>` : ''}</b></div></div>
            <div class="row links">${t.link ? `<a class="btn sm" href="${esc(t.link)}" target="_blank" rel="noopener">Open creative</a>` : ''}${t.brief ? `<a class="btn sm ghost" href="${esc(t.brief)}" target="_blank" rel="noopener">Open brief</a>` : ''}</div></div>
          ${!client() ? `<div class="blk"><h5>Plan</h5><div class="grid2"><label class="fld">Design ETA<input class="inp" type="date" id="mvd" value="${esc(t.eta || '')}" min="${esc(BK.addedOf(t))}"></label>${lead() ? `<label class="fld">Owner<select class="sel" id="asg"><option value="">Unassigned</option>${S.team.map(n => `<option ${t.designers === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : ''}</div></div>` : ''}
          <div class="blk"><h5>Comment</h5><textarea class="inp" id="cm" rows="2" placeholder="${client() ? 'Note for the creative team' : 'Note on this request, saved to its history'}"></textarea><div class="row"><span class="grow"></span><button class="btn sm pri" data-act="note">Post</button></div></div>
          <div class="blk"><h5>History · ${evs.length}</h5>${evs.length ? `<div class="tline">${evs.map(e => `<div class="ti" style="--c:var(${col(e)})"><i></i><div><p><b>${esc(label(e))}</b> <span class="muted">by ${esc(String(e.who).split('@')[0])}</span></p>${e.field === 'Change request' || e.field === 'Note' ? `<p class="q">“${esc(e.after)}”</p>` : ''}<small class="num muted">${tl(e.at)}</small></div></div>`).join('')}</div>` : '<p class="muted cap">No changes recorded yet. Changes made from now on, here or in Tracker, appear here.</p>'}</div>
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
        const mk = t.closest('[data-mk]'); if (mk) return createMissing(this.day, mk.dataset.mk);
        const it = t.closest('[data-it]'); if (it) return this.showItem(it.dataset.it);
        const ba = t.closest('[data-bulk]'); if (ba) { await bulkAct(ba.dataset.bulk, [...this.dsel]); this.dsel.clear(); return this.refresh(); }
        if (t.closest('[data-clear]')) { this.dsel.clear(); return this.refresh(); }
        const a = t.closest('[data-act]'); if (!a) return;
        const task = S.tasks.find(x => x.uid === this.uid);
        if (a.dataset.act === 'note') { const v = $('#cm').value.trim(); if (!v) return $('#cm').focus(); try { await api.note([task.id], v, 'note'); toast('Comment saved'); loadEvents().then(() => this.refresh()); } catch (er) { toast(er.message, true); } return; }
        await doAction([task], a.dataset.act); this.refresh();
      };
      el.onchange = e => {
        const t = e.target, task = S.tasks.find(x => x.uid === this.uid);
        if (t.dataset.dsel) { this.dsel.has(t.dataset.dsel) ? this.dsel.delete(t.dataset.dsel) : this.dsel.add(t.dataset.dsel); this.refresh(); }
        if (t.dataset.dall) { visible('cal').filter(x => BK.dayOf(x) === this.day && x.type === t.dataset.dall).forEach(x => t.checked ? this.dsel.add(x.uid) : this.dsel.delete(x.uid)); this.refresh(); }
        if (t.id === 'mvd' && t.value) act([task], 'eta', { eta: t.value });
        if (t.id === 'asg') act([task], 'designer', { designer: t.value });
      };
    }
  };

  /* ---------- side panel: activity, team load, my queue ---------- */
  let sideTab = '';
  function renderSide() {
    const s = $('#side'); if (!s) return;
    const tabs = lead() ? [['act', 'Activity'], ['team', 'Team load']] : S.role === 'member' ? [['queue', 'My queue'], ['act', 'Activity']] : [['act', 'Activity']];
    if (!tabs.some(t => t[0] === sideTab)) sideTab = tabs[0][0];
    s.innerHTML = `<div class="row sideh"><div class="seg sm">${tabs.map(([k, l]) => `<button data-st="${k}" class="${sideTab === k ? 'on' : ''}" data-tip="${k === 'act' ? 'activity' : k === 'team' ? 'teamload' : 'queue'}">${l}</button>`).join('')}</div><span class="grow"></span><button class="ib" id="sideBtn" data-tip="side" aria-label="Collapse panel">${ICON.right}</button></div><div class="sideb">${sideTab === 'team' ? teamLoad() : sideTab === 'queue' ? queue() : activity()}</div>`;
    $$('[data-st]', s).forEach(b => b.onclick = () => { sideTab = b.dataset.st; renderSide(); });
    $('#sideBtn').onclick = () => { $('#app').classList.add('side-min'); LS.set('sideMin', true); };
    s.onclick = e => { const it = e.target.closest('[data-it]'); if (it) { D.day = null; D.showItem(it.dataset.it); } };
  }
  function activity() {
    const ids = new Map(projTasks().map(t => [t.id, t])), t0 = today(), y0 = BK.addDays(t0, -1);
    let E = S.ev.filter(e => ids.has(e.id)); if (client()) E = E.filter(e => e.field === 'Change request' || /shared|done|deliver|change/i.test(e.after));
    E = E.sort((a, b) => a.at < b.at ? 1 : -1).slice(0, 300);
    const groups = []; E.forEach(e => { const g = groups[groups.length - 1], key = e.who + '|' + e.field + '|' + e.after; if (g && g.key === key && Math.abs(Date.parse(g.at) - Date.parse(e.at)) < 36e5) g.items.push(e); else groups.push({ key, at: e.at, e, items: [e] }); });
    let lastDay0 = '', out = '';
    groups.slice(0, 80).forEach(g => {
      const d = BK.IST(new Date(g.at)); if (d !== lastDay0) { out += `<h6 class="dayh">${d === t0 ? 'Today' : d === y0 ? 'Yesterday' : dl(d)}</h6>`; lastDay0 = d; }
      const e = g.e, n = g.items.length, who = String(e.who).split('@')[0];
      const verb = e.field === 'Change request' ? 'asked for changes on' : e.field === 'Note' ? 'commented on' : /status/i.test(e.field) ? `moved to <b>${esc(e.after || 'blank')}</b>` : `changed ${esc(e.field.toLowerCase())} on`;
      const c = /change/i.test(e.after) || e.field === 'Change request' ? '--g-changes' : /done|deliver/i.test(e.after) ? '--g-done' : /shared/i.test(e.after) ? '--g-client' : /review/i.test(e.after) ? '--g-review' : '--muted';
      const t = ids.get(e.id);
      out += `<button class="ev" style="--c:var(${c})" ${t ? `data-it="${esc(t.uid)}"` : ''}><span class="av sm">${esc(who[0] || '?').toUpperCase()}</span><span><p><b>${esc(who)}</b> ${verb} ${n > 1 ? `<b class="num">${n} requests</b>` : `<span class="mono">${esc(e.id)}</span>`}</p>${(e.field === 'Change request' || e.field === 'Note') && e.after ? `<q>${esc(String(e.after).slice(0, 100))}</q>` : ''}<small class="num">${new Date(g.at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}</small></span></button>`;
    });
    return out || '<p class="empty-s">No activity yet. Status changes, links and comments from here and from Tracker show up here.</p>';
  }
  function teamLoad() {
    const t = today(), M = monthTasks().filter(BK.counts), by = {};
    M.forEach(x => String(x.designers || 'Unassigned').split(/\s*\+\s*/).forEach(n => { const r = by[n] = by[n] || { n, open: 0, due: 0, late: 0, done: 0 }; const l = BK.laneOf(x); if (['plan', 'work', 'changes'].includes(l)) r.open++; if (x.eta === t && !BK.isDone(x)) r.due++; if (BK.isLate(x, t)) r.late++; if (BK.isDone(x)) r.done++; }));
    const rows = Object.values(by).sort((a, b) => b.open - a.open), max = Math.max(1, ...rows.map(r => r.open + r.done));
    return `<div class="load">${rows.map(r => `<button class="lrow" data-who="${esc(r.n)}"><div class="row"><span class="av sm">${esc(r.n[0])}</span><b>${esc(r.n)}</b><span class="grow"></span>${r.late ? `<span class="late cap num">${r.late} late</span>` : ''}<span class="cap muted num">${r.due} today</span></div><div class="bar"><i class="d1" style="width:${r.done / max * 100}%"></i><i class="d2" style="width:${r.open / max * 100}%"></i></div><div class="row cap muted"><span class="num">${r.done} approved</span><span class="grow"></span><span class="num">${r.open} open</span></div></button>`).join('') || '<p class="empty-s">No requests this month.</p>'}</div>`;
  }
  function queue() {
    const t = today(), L = projTasks().filter(x => isMine(x) && ['plan', 'work', 'changes', 'script'].includes(BK.laneOf(x)) && x.eta && x.eta <= BK.addDays(t, 1)).sort((a, b) => (BK.laneOf(a) === 'changes' ? -1 : 0) - (BK.laneOf(b) === 'changes' ? -1 : 0) || (a.eta < b.eta ? -1 : 1));
    return L.length ? `<div class="ilist">${L.slice(0, 60).map(x => `<button class="qrow" data-it="${esc(x.uid)}" style="--c:var(${typeColor(x.type)})"><span><b>${esc(x.type)}</b><small>${esc(x.id)} · ${esc(x.topic || '')}</small></span><span class="cap num ${BK.isLate(x, t) ? 'late' : 'muted'}">${x.eta < t ? 'late' : x.eta === t ? 'today' : 'tomorrow'}</span></button>`).join('')}</div>` : '<p class="empty-s">Nothing due today or tomorrow. Nice.</p>';
  }

  /* ---------- dialogs: one helper, explicit buttons (no logic in close events, which fire late) ---------- */
  function modal(html, o = {}) {
    const dlg = $('#dlg'); dlg.className = 'dlg ' + (o.cls || ''); dlg.innerHTML = html;
    dlg.onclick = e => { if (e.target === dlg || e.target.closest('[data-close]')) { if (o.onCancel) o.onCancel(); return dlg.close(); } if (o.onClick) o.onClick(e); };
    dlg.oninput = o.onInput || null; dlg.onchange = o.onChange || null; dlg.onclose = null;
    dlg.oncancel = () => { if (o.onCancel) o.onCancel(); };
    dlg.onsubmit = e => { e.preventDefault(); const b = $('[data-ok]', dlg); if (b && !b.disabled) b.click(); };
    if (!dlg.open) dlg.showModal(); return dlg;
  }
  const dhead = (crumb, title, sub) => `<div class="dh"><div class="row nowrap"><div class="grow"><span class="crumb">${crumb}</span><h3>${title}</h3>${sub ? `<p class="muted cap">${sub}</p>` : ''}</div><button type="button" class="ib" data-close aria-label="Close">${ICON.x}</button></div></div>`;
  function busy(btn, on, label) { if (!btn) return; if (on) { btn.dataset.l = btn.innerHTML; btn.disabled = true; btn.innerHTML = `<span class="spin"></span>${esc(label || 'Saving…')}`; } else { btn.disabled = false; if (btn.dataset.l) btn.innerHTML = btn.dataset.l; } }

  /* ---------- import requirements from the linked Google Sheet ---------- */
  function importDlg() {
    const p0 = P(), st = { url: (p0 && p0.cfg.src) || LS.get('src', ''), book: null, groups: [], skipped: [], err: '' };
    const have = () => new Set(Object.values(BK.wfAll()).map(w => w.key).filter(Boolean));
    const groupsOf = reqs => {
      const H = have(), by = {};
      reqs.forEach(r => { const k = BK.norm(r.brand) + '|' + BK.norm(r.project); const g = by[k] = by[k] || { k, brand: r.brand, project: r.project, all: [], on: true }; g.all.push(r); });
      return Object.values(by).map(g => {
        g.fresh = g.all.filter(r => !H.has(r.key)); g.dup = g.all.length - g.fresh.length;
        const ds = g.all.map(r => r.due).filter(Boolean).sort(), ss = g.all.map(r => r.start).filter(Boolean).sort();
        g.from = ss[0] || today(); g.to = ds[ds.length - 1] || BK.addDays(g.from, 6);
        g.p = BK.projectFor({ brand: g.brand, project: g.project, due: g.to }, S.all || S.projects);
        g.types = [...new Set(g.all.map(r => r.type))]; g.on = g.fresh.length > 0;
        return g;
      }).sort((a, b) => b.fresh.length - a.fresh.length);
    };
    const draw = () => {
      const sel = st.groups.filter(g => g.on && g.fresh.length), n = sel.reduce((a, g) => a + g.fresh.length, 0);
      return `<form class="dwrap">${dhead('Bulk deliveries', 'Import requirements', 'Requirements are added only in the linked Google Sheet. The sheet is read, never changed.')}
        <div class="db">
          <div class="row nowrap"><label class="fld grow">Requirements sheet link<input class="inp" id="iurl" placeholder="https://docs.google.com/spreadsheets/d/…" value="${esc(st.url)}" ${api.mode === 'demo' ? 'readonly' : ''}></label><button type="button" class="btn" data-load>${st.book ? 'Reload' : 'Read sheet'}</button></div>
          <span class="ferr" id="ferr">${esc(st.err)}</span>
          ${st.book ? `<p class="muted cap">${esc(st.book.title)} · ${N(st.groups.reduce((a, g) => a + g.all.length, 0))} creatives in ${st.groups.length} brand/project group${st.groups.length === 1 ? '' : 's'}${st.skipped.length ? ` · <span class="warn">${st.skipped.length} rows skipped</span>` : ''}</p>
          <div class="igroups">${st.groups.map((g, i) => `<label class="ig ${g.fresh.length ? '' : 'none'}"><input type="checkbox" data-g="${i}" ${g.on ? 'checked' : ''} ${g.fresh.length ? '' : 'disabled'}>
            <span class="igm"><b>${esc(g.brand)}${g.project ? ` · ${esc(g.project)}` : ''}</b><small class="muted">${g.types.map(esc).join(', ')} · due ${dl(g.from)} – ${dl(g.to)}</small><small class="${g.p ? '' : 'vio-t'}">${g.p ? `Adds to ${esc(g.p.pid)}` : 'Creates a new project'}</small></span>
            <span class="ign"><b class="num">${N(g.fresh.length)}</b><small class="muted">new${g.dup ? ` · ${N(g.dup)} already imported` : ''}</small></span></label>`).join('') || '<div class="empty">No requirements found. The sheet needs a header row with at least a Creative type column.</div>'}</div>
          ${st.skipped.length ? `<details class="skip"><summary class="cap muted">Rows skipped</summary>${st.skipped.slice(0, 30).map(x => `<p class="cap">${esc(x.tab)} row ${x.row}: ${esc(x.why)}</p>`).join('')}</details>` : ''}
          <p class="hint">Each new requirement becomes one request in Tracker (one per language and quantity) and is spread over working days, from today or its start date up to its due date. Days before it was added stay locked. Importing again only adds new rows.</p>`
          : `<div class="ihelp"><b>Sheet format</b><p class="muted cap">One header row per tab. Columns: <b>Brand</b>, <b>Creative type</b>, Topic / SKU, Project, Language (comma separated), Quantity, Start date, Due date, Script needed (Yes/No), Owner, Brief, Requirement ID. A tab without a Brand column uses the tab name as the brand. Share the sheet with the account that runs Tracker (Viewer is enough).</p></div>`}
        </div>
        <div class="df"><span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn pri" data-ok ${n ? '' : 'disabled'}>${n ? `Import ${N(n)} requirement${n === 1 ? '' : 's'}` : 'Import'}</button></div></form>`;
    };
    const paint = () => { const dlg = $('#dlg'), f = $('#iurl', dlg), v = f ? f.value : st.url; st.url = v; dlg.innerHTML = draw(); };
    const load = async btn => {
      st.url = ($('#iurl') || {}).value || st.url; st.err = '';
      if (api.mode !== 'demo' && !/docs\.google\.com\/spreadsheets\/d\//.test(st.url)) { st.err = 'Paste the link of a Google Sheet.'; return paint(); }
      busy(btn, true, 'Reading…');
      try { st.book = await api.readSheet(st.url); const r = BK.parseReqs(st.book); st.groups = groupsOf(r.reqs); st.skipped = r.skipped; LS.set('src', st.url); }
      catch (e) { st.err = e.message || String(e); }
      paint();
    };
    const run = async btn => {
      const sel = st.groups.filter(g => g.on && g.fresh.length); if (!sel.length) return;
      busy(btn, true, 'Importing…'); let made = 0, dup = 0; const errs = [];
      for (const g of sel) {
        try {
          let p = g.p;
          if (!p) {
            const types = g.types.map(n => ({ name: n, script: g.all.some(r => r.type === n && r.script), owner: (g.all.find(r => r.type === n && r.owner) || {}).owner || '' }));
            const r = await api.saveProject({ brand: g.brand, from: g.from < today() ? g.from : today(), to: g.to, cfg: { name: g.project || '', src: st.url, types, pattern: Array.from({ length: 7 }, () => ({})), langs: [...new Set(g.all.map(x => x.lang).filter(Boolean))], team: [...new Set(g.all.map(x => x.owner).filter(Boolean))], notes: 'Imported from ' + (st.book.title || 'the requirements sheet') } });
            setProjects(r.projects || await api.projects()); p = (S.all || S.projects).find(x => x.pid === r.pid) || (S.all || S.projects).find(x => BK.norm(x.brand) === BK.norm(g.brand));
          } else if (g.to > p.to || p.cfg.src !== st.url) {
            const q = JSON.parse(JSON.stringify(p)); q.to = g.to > p.to ? g.to : p.to; q.cfg.src = st.url; await api.saveProject(q); setProjects(await api.projects()); p = (S.all || S.projects).find(x => x.pid === q.pid) || q;
          }
          const load0 = {}; S.tasks.filter(t => BK.inProject(t, p) && BK.counts(t)).forEach(t => (load0[BK.dayOf(t)] = (load0[BK.dayOf(t)] || 0) + 1));
          const plan = BK.distribute(g.fresh, { added: today(), to: p.to, load: load0 });
          const rows = plan.map(r => ({ key: r.key, brand: p.brand, type: r.type, topic: r.topic, date: r.date, script: r.script, designer: r.owner }));
          for (let i = 0; i < rows.length; i += 250) { const res = await api.importReqs(p.pid, rows.slice(i, i + 250)); made += (res.ids || []).length; dup += res.skipped || 0; }
          S.pid = p.pid; LS.set('pid', p.pid);
        } catch (e) { errs.push(g.brand + ': ' + (e.message || e)); }
      }
      busy(btn, false);
      if (errs.length) { st.err = errs.join(' · '); paint(); } else $('#dlg').close();
      toast(`${N(made)} requirement${made === 1 ? '' : 's'} imported and scheduled${dup ? ` · ${N(dup)} already there` : ''}`, !!errs.length);
      S.week = monday(today()); setView(client() ? 'week' : 'week');
      if (api.mode === 'demo') { BK.setWf(await api.workflow()); const d = await api.data(); S.tasks = d.tasks; render(); } else { await reload(true); render(); }
      loadEvents();
    };
    modal(draw(), { cls: 'wide imp', onClick: e => {
      if (e.target.closest('[data-load]')) return load(e.target.closest('[data-load]'));
      if (e.target.closest('[data-ok]')) return run(e.target.closest('[data-ok]'));
    }, onChange: e => { const c = e.target.closest('[data-g]'); if (c) { st.groups[+c.dataset.g].on = c.checked; paint(); } } });
    if (api.mode === 'demo') setTimeout(() => load($('[data-load]')), 50);
  }

  /* ---------- project setup ---------- */
  function setup(p0, prefill) {
    const isNew = !p0, t = today();
    const brands = [...new Set(S.tasks.map(x => x.brand).filter(b => b && b !== 'No brand'))].sort(), types = [...new Set(S.tasks.map(x => x.type).filter(Boolean))].sort();
    const base = { pid: '', brand: '', from: t.slice(0, 7) + '-01', to: lastDay(t.slice(0, 7)), cfg: { types: [{ name: 'Static', script: false, owner: '' }], pattern: Array.from({ length: 7 }, () => ({})), langs: [], team: [], notes: '' } };
    const p = JSON.parse(JSON.stringify(p0 || Object.assign(base, prefill || {})));
    p.cfg = Object.assign({ types: [], pattern: [], langs: [], team: [], notes: '' }, p.cfg); while (p.cfg.pattern.length < 7) p.cfg.pattern.push({});
    if (!p.cfg.types.length) p.cfg.types.push({ name: '', script: false, owner: '' });
    let dlg, saving = false;
    const col = i => `var(${TCOL[i % 8]})`;
    const presets = [['m', 'This month'], ['q', 'This quarter'], ['n3', 'Next 3 months'], ['y', 'This year']];
    /* A brand with its own tab (e.g. Itel-27) is set up from that tab: types and period come from its rows. */
    const linkTab = () => {
      const k = p.brand ? BK.tabFor(p.brand) : '';
      if (!k) { if (p.cfg.src && isNew) delete p.cfg.src; return; }
      p.cfg.src = k; const sp = BK.sheetSpan(p); if (sp) { p.from = sp.from; p.to = sp.to; }
      const seen = new Set(p.cfg.types.filter(x => x.name).map(x => BK.norm(x.name)));
      [...new Set(BK.tabTasks(k).map(x => x.type).filter(Boolean))].forEach(n => { if (!seen.has(BK.norm(n))) { seen.add(BK.norm(n)); p.cfg.types.push({ name: n, script: !/static/i.test(n), owner: '' }); } });
      p.cfg.types = p.cfg.types.filter(x => x.name); if (!p.cfg.types.length) p.cfg.types.push({ name: '', script: false, owner: '' });
      p.cfg.pattern = Array.from({ length: 7 }, () => ({})); p.cfg.langs = [];
    };
    linkTab();
    /* Pick any Google Sheet and the tab that holds this brand's requests. */
    let pick = { url: '', title: (p.cfg.sheet || {}).title || '', tabs: null, busy: false, msg: '' };
    const pickBox = () => `<div class="sheetpick"><span class="plbl">Requests sheet <em>· optional, pick the Google Sheet tab that holds this brand’s requests</em></span>
      <div class="row"><input class="inp grow" name="sheetUrl" value="${esc(pick.url)}" placeholder="${p.cfg.sheet ? esc((p.cfg.sheet.title || 'Linked sheet') + ' · ' + p.cfg.sheet.tab) : 'Paste a Google Sheet link to pick its tab'}" aria-label="Google Sheet link">
      <button type="button" class="btn sm" data-tabs ${pick.busy ? 'disabled' : ''}>${pick.busy ? 'Reading…' : 'Show tabs'}</button>
      ${p.cfg.src ? '<button type="button" class="btn sm ghost" data-unlink>Unlink</button>' : ''}</div>
      ${pick.tabs ? `<label class="fld">Tab in ${esc(pick.title)}<select class="sel" name="sheetTab"><option value="">Choose the tab with this brand’s requests</option>${pick.tabs.map(t => `<option value="${esc(t.name)}" ${p.cfg.sheet && p.cfg.sheet.tab === t.name ? 'selected' : ''}>${esc(t.name)} · ${N(t.rows)} rows${t.fits ? '' : ' · no ETA/Type columns'}</option>`).join('')}</select></label>` : ''}
      ${pick.msg ? `<p class="cap ${/cannot|Paste/.test(pick.msg) ? 'warn' : 'muted'}">${esc(pick.msg)}</p>` : '<p class="cap muted">The tab needs Tracker’s request columns (Type, Design ETA, statuses). Share the sheet with the account that runs Tracker; Viewer is enough to read, Editor to save status changes.</p>'}</div>`;
    function applySheet(id, tab, title) {
      p.cfg.sheet = { id, tab, title }; const k = Object.keys(BK.tabsAll()).find(x => BK.tabName(x).toLowerCase() === tab.toLowerCase()) || BK.projKey(id, tab);
      p.cfg.src = k; const sp = BK.sheetSpan(p); if (sp) { p.from = sp.from; p.to = sp.to; }
      const seen = new Set(p.cfg.types.filter(x => x.name).map(x => BK.norm(x.name)));
      [...new Set(BK.tabTasks(k).map(x => x.type).filter(Boolean))].forEach(n => { if (!seen.has(BK.norm(n))) { seen.add(BK.norm(n)); p.cfg.types.push({ name: n, script: !/static/i.test(n), owner: '' }); } });
      p.cfg.types = p.cfg.types.filter(x => x.name); if (!p.cfg.types.length) p.cfg.types.push({ name: '', script: false, owner: '' });
      p.cfg.pattern = Array.from({ length: 7 }, () => ({})); p.cfg.langs = [];
      if (!p.brand) p.brand = tab.replace(/[-_ ]?\d{2,4}$/, '').trim();
    }
    if (prefill && prefill.pick) { Object.assign(pick, prefill.pick); delete p.pick; applySheet(prefill.pick.id, prefill.pick.tab, prefill.pick.title); }
    const sheetBox = () => `<div class="sheetsrc"><b>${ICON.check || ''}Fetched from the ${esc(BK.tabName(p.cfg.src) || (p.cfg.sheet || {}).tab || '')} tab</b><span>Every row in that tab belongs to this project, and nothing else does. Dates, types and statuses come from the sheet; new rows show on their Design ETA day after the next sync. Nothing is created in other tabs.</span><span class="num muted">${BK.tabTasks(p.cfg.src).length ? `${N(BK.tabTasks(p.cfg.src).length)} rows · ${dl(p.from)} – ${dl(p.to)}` : 'Rows appear after you save (the tab is read on the next sync).'}</span></div></section>`;
    const sumHtml = () => {
      const tot = BK.planTotals(p, p.from, p.to), inP = p.brand ? S.tasks.filter(x => BK.inProject(x, p)) : [], have = inP.filter(BK.counts).length, miss = p.brand ? BK.missing(p, inP, t).length : 0;
      return `<span class="eyebrow">Project totals</span><div class="bignum num">${N(tot.total)}</div><p class="sub">${p.cfg.src ? `rows in the ${esc(BK.tabName(p.cfg.src))} tab` : 'creatives planned'} · ${dl(p.from)} – ${dl(p.to)}</p>
        <div class="sstats"><div><span>Working days</span><b class="num">${N(tot.days)}</b></div><div><span>Per day</span><b class="num">${tot.avg.toFixed(1)}</b></div><div><span>In Tracker</span><b class="num">${N(have)}</b></div><div><span>${p.cfg.src ? 'Delivered' : 'To create'}</span><b class="num">${N(p.cfg.src ? inP.filter(BK.isDone).length : miss)}</b></div></div>
        <span class="eyebrow">By type</span>${Object.entries(tot.per).map(([k, v]) => { const i = Math.max(0, p.cfg.types.findIndex(x => x.name === k)); return `<div class="tb"><span><i class="d" style="background:${col(i)}"></i>${esc(k)}</span><b class="num">${N(v)}</b><div class="bar"><i style="width:${pct(v, tot.total)}%;background:${col(i)}"></i></div></div>`; }).join('') || '<p class="sub">Add numbers to the weekly plan to see totals.</p>'}
        ${p.brand && !p.pid ? '' : ''}`;
    };
    const L = () => p.cfg.langs.length || 1;
    const draw = () => {
      const sc = dlg ? ($('.smain', dlg) || {}).scrollTop : 0;
      const html = `<div class="dwrap">${dhead(p.pid ? `<span class="pid mono">${esc(p.pid)}</span>` : 'New bulk project', isNew ? (p.brand ? `Set up ${esc(p.brand)}` : 'New bulk project') : 'Project setup', isNew ? 'A project ID like SRAID-Brand01 is created when you save. Requests stay in Tracker.' : '')}
      <div class="sbody"><div class="smain">
        <section class="step"><header><span class="sn">1</span><div><h4>Brand and period</h4><p>Requests for this brand with a Design ETA in the period count towards the project.</p></div></header>
          <div class="g2"><label class="fld">Brand<input class="inp" name="brand" list="brandList" value="${esc(p.brand)}" placeholder="Type to search Tracker brands" ${isNew ? '' : 'readonly'}><datalist id="brandList">${brands.map(b => `<option value="${esc(b)}">`).join('')}</datalist></label>
          ${p.cfg.src ? '<span></span>' : `<label class="fld"><span>Languages <em>· optional, each plan item is made in every language</em></span><input class="inp" name="langs" value="${esc(p.cfg.langs.join(', '))}" placeholder="e.g. Hindi, Tamil"></label>`}</div>
          ${pickBox()}
          ${p.cfg.src ? sheetBox() : `          <div class="g2 period"><label class="fld">From<input class="inp" type="date" name="from" value="${p.from}"></label><label class="fld">To<input class="inp" type="date" name="to" value="${p.to}"></label></div>
          <div class="chips">${presets.map(([k, l]) => `<button type="button" class="chip" data-pre="${k}">${l}</button>`).join('')}</div></section>`}
        <section class="step"><header><span class="sn">2</span><div><h4>Creative types</h4><p>Use Tracker’s type names so requests match. Script means a script or brief is approved first.</p></div></header>
          <datalist id="typeList">${types.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
          <div class="trows">${p.cfg.types.map((ty, i) => `<div class="trow"><i class="sw" style="background:${col(i)}"></i><input class="inp" data-tn="${i}" list="typeList" value="${esc(ty.name)}" placeholder="Creative type" aria-label="Creative type"><label class="switch sm" data-tip="Needs a script|Turn on if the client approves a script or brief before design starts."><input type="checkbox" data-ts="${i}" ${ty.script ? 'checked' : ''}><i></i>Script</label><select class="sel" data-to="${i}" aria-label="Default owner"><option value="">No default owner</option>${S.team.map(n => `<option ${n === ty.owner ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select><button type="button" class="ib" data-tdel="${i}" aria-label="Remove type" ${p.cfg.types.length < 2 ? 'disabled' : ''}>${ICON.x}</button></div>`).join('')}</div>
          <button type="button" class="btn sm ghost add" data-tadd>${ICON.plus}<span>Add creative type</span></button></section>
${p.cfg.src ? '' : `        <section class="step"><header><span class="sn">3</span><div><h4>Weekly plan</h4><p>Requests per type on each weekday${L() > 1 ? `, before × ${L()} languages` : ''}. Leave a day empty for no deliveries.</p></div>
          <div class="hact">${p.brand ? '<button type="button" class="btn sm" data-learn data-tip="Learn from past requests|Fills the plan from this brand’s last 8 weeks in Tracker.">Learn from Tracker</button>' : ''}<button type="button" class="btn sm" data-pastebtn>Paste from Sheets</button></div></header>
          <div class="paste" hidden><textarea class="inp" id="paste" rows="3" placeholder="Paste a table: Day, Focus, then one column per creative type. Cells like “2 (City 300)” become quantity and product."></textarea><div class="row"><span class="grow"></span><button type="button" class="btn sm pri" data-paste>Fill plan</button></div></div>
          <div class="patw"><table class="pat"><thead><tr><th></th>${WD.map(w => `<th>${w}</th>`).join('')}<th class="r">Week</th></tr></thead><tbody>
            ${p.cfg.types.map((ty, i) => `<tr><th><i class="d" style="background:${col(i)}"></i>${esc(ty.name || 'Untitled')}</th>${WD.map((w, di) => `<td><input class="cell num" type="number" min="0" max="500" inputmode="numeric" data-pq="${di}|${esc(ty.name)}" value="${(p.cfg.pattern[di][ty.name] || {}).q || ''}" placeholder="–" aria-label="${w} ${esc(ty.name)}"></td>`).join('')}<td class="r num" data-tt="${i}"></td></tr>`).join('')}
            <tr class="foc"><th>Focus</th>${WD.map((w, di) => `<td><input class="cell txt" data-pf="${di}" value="${esc(p.cfg.pattern[di]._f || '')}" placeholder="—" title="${w} focus or product" aria-label="${w} focus"></td>`).join('')}<td></td></tr>
            <tr class="tot"><th>Per day</th>${WD.map((w, di) => `<td class="num" data-dt="${di}"></td>`).join('')}<td class="r num" data-wt></td></tr></tbody></table></div></section>`}
        <section class="step"><header><span class="sn">${p.cfg.src ? 3 : 4}</span><div><h4>Team and notes</h4><p>People working on this brand. They see it first in their list.</p></div><div class="hact"><span class="cap muted num" id="tmc"></span></div></header>
          <div class="people">${S.team.map(n => `<label class="person"><input type="checkbox" data-tm="${esc(n)}" ${p.cfg.team.includes(n) ? 'checked' : ''}><span class="av xs">${esc(n[0] || '?')}</span>${esc(n)}</label>`).join('') || '<span class="muted cap">Team names come from Tracker’s team list.</span>'}</div>
          <label class="fld"><span>Notes <em>· optional</em></span><textarea class="inp" name="notes" rows="2" placeholder="Brand guidelines, approvers, anything the team should know">${esc(p.cfg.notes || '')}</textarea></label></section>
      </div><aside class="ssum" id="ssum">${sumHtml()}</aside></div>
      <div class="df">${!isNew ? '<button type="button" class="btn ghost warn" data-del>Delete project</button>' : ''}<span class="ferr" id="ferr" role="alert"></span><span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn pri" data-ok>${isNew ? 'Create project' : 'Save changes'}</button></div></div>`;
      dlg = modal(html, { cls: 'wide', onClick: click, onInput: input, onChange: change });
      const m = $('.smain', dlg); if (m) m.scrollTop = sc || 0; totals();
    };
    const read = () => {
      const v = n => (($(`[name="${n}"]`, dlg) || {}).value || '').trim();
      p.brand = v('brand'); if (!p.cfg.src) { p.from = v('from'); p.to = v('to'); } p.cfg.notes = v('notes');
      p.cfg.langs = p.cfg.src ? [] : v('langs').split(',').map(s => s.trim()).filter(Boolean);
      const renames = {};
      $$('[data-tn]', dlg).forEach(x => { const ty = p.cfg.types[x.dataset.tn], nv = x.value.trim(); if (ty.name !== nv && ty.name) renames[ty.name] = nv; ty.name = nv; });
      $$('[data-pq]', dlg).forEach(x => { const [di, ty] = x.dataset.pq.split('|'); const r = p.cfg.pattern[di]; const q = Math.max(0, Math.round(+x.value || 0)); if (q) r[ty] = Object.assign(r[ty] || {}, { q }); else delete r[ty]; });
      if (Object.keys(renames).length) p.cfg.pattern.forEach(r => Object.keys(renames).forEach(o => { if (r[o]) { if (renames[o]) r[renames[o]] = r[o]; delete r[o]; } }));
      $$('[data-ts]', dlg).forEach(x => p.cfg.types[x.dataset.ts].script = x.checked);
      $$('[data-to]', dlg).forEach(x => p.cfg.types[x.dataset.to].owner = x.value);
      $$('[data-pf]', dlg).forEach(x => { const s = x.value.trim(); if (s) p.cfg.pattern[x.dataset.pf]._f = s; else delete p.cfg.pattern[x.dataset.pf]._f; });
      p.cfg.team = $$('[data-tm]:checked', dlg).map(x => x.dataset.tm);
    };
    const totals = () => {
      const q = (di, n) => +(p.cfg.pattern[di][n] || {}).q || 0; let wk = 0;
      p.cfg.types.forEach((ty, i) => { const s = WD.reduce((a, w, di) => a + q(di, ty.name), 0) * L(); const c = $(`[data-tt="${i}"]`, dlg); if (c) c.textContent = s || '–'; });
      WD.forEach((w, di) => { const s = p.cfg.types.reduce((a, ty) => a + q(di, ty.name), 0) * L(); wk += s; const c = $(`[data-dt="${di}"]`, dlg); if (c) c.textContent = s || '–'; });
      const w = $('[data-wt]', dlg); if (w) w.textContent = wk || '–';
      const s = $('#ssum', dlg); if (s) s.innerHTML = sumHtml();
      const tc = $('#tmc', dlg); if (tc) tc.textContent = p.cfg.team.length ? `${p.cfg.team.length} selected` : '';
      err('');
    };
    const err = m => { const e = $('#ferr', dlg); if (e) e.textContent = m; };
    function input(e) { const d = e.target.dataset; if (d.tn) return; read(); totals(); }
    function change(e) {
      if (e.target.name === 'sheetTab') {
        read(); const tab = e.target.value; if (!tab) { delete p.cfg.sheet; if (p.cfg.src && /X[A-Za-z0-9]{1,6}$/.test(p.cfg.src)) delete p.cfg.src; return void setTimeout(draw); }
        applySheet(pick.id, tab, pick.title);
        return void setTimeout(draw);
      }
      if (e.target.name === 'brand' && isNew) { const was = p.cfg.src || ''; read(); linkTab(); if ((p.cfg.src || '') !== was || p.cfg.src) return void setTimeout(draw); totals(); return; } if (e.target.dataset.tn) { read(); draw(); } else { read(); totals(); } }
    async function click(e) {
      const t2 = e.target;
      if (t2.closest('[data-tadd]')) { read(); p.cfg.types.push({ name: '', script: false, owner: '' }); draw(); const ins = $$('[data-tn]', dlg); ins[ins.length - 1].focus(); return; }
      const del = t2.closest('[data-tdel]'); if (del) { read(); if (p.cfg.types.length > 1) { const [x] = p.cfg.types.splice(+del.dataset.tdel, 1); p.cfg.pattern.forEach(r => delete r[x.name]); } draw(); return; }
      const pre = t2.closest('[data-pre]'); if (pre) { read(); const [y, m] = t.split('-').map(Number), k = pre.dataset.pre; const ms = k === 'q' ? Math.floor((m - 1) / 3) * 3 + 1 : k === 'y' ? 1 : m; const len = k === 'm' ? 1 : k === 'y' ? 12 : 3; p.from = `${y}-${String(ms).padStart(2, '0')}-01`; p.to = new Date(Date.UTC(y, ms - 1 + len, 0)).toISOString().slice(0, 10); $('[name="from"]', dlg).value = p.from; $('[name="to"]', dlg).value = p.to; $$('[data-pre]', dlg).forEach(b => b.classList.toggle('on', b === pre)); totals(); return; }
      if (t2.closest('[data-tabs]')) {
        read(); pick.url = (($('[name="sheetUrl"]', dlg) || {}).value || '').trim(); if (!pick.url) { pick.msg = 'Paste the Google Sheet link first.'; return draw(); }
        pick.busy = true; pick.msg = ''; draw();
        try { const r = await api.sheetTabs(pick.url); Object.assign(pick, { tabs: r.tabs || [], title: r.title || 'the sheet', id: r.id, msg: (r.tabs || []).length ? '' : 'This sheet has no visible tabs.' }); }
        catch (er) { pick.msg = er.message || 'This sheet cannot be opened.'; pick.tabs = null; }
        pick.busy = false; return draw();
      }
      if (t2.closest('[data-unlink]')) { read(); delete p.cfg.src; delete p.cfg.sheet; pick = { url: '', title: '', tabs: null, busy: false, msg: '' }; return draw(); }
      if (t2.closest('[data-pastebtn]')) { const b = $('.paste', dlg); b.hidden = !b.hidden; if (!b.hidden) $('#paste', dlg).focus(); return; }
      if (t2.closest('[data-paste]')) { read(); const pat = parsePaste($('#paste', dlg).value, p.cfg.types); if (pat) { p.cfg.pattern = pat; draw(); toast('Weekly plan filled from the sheet'); } else err('No column matched a creative type. Check the type names match the sheet headers.'); return; }
      if (t2.closest('[data-learn]')) { read(); const a = BK.addDays(t, -56); const pat = BK.learnPattern(S.tasks, p.brand, a, t); if (!pat.some(r => Object.keys(r).some(k => k !== '_f'))) return err(`No requests for ${p.brand} in the last 8 weeks.`); p.cfg.pattern = pat; const seen = new Set(p.cfg.types.map(x => x.name).filter(Boolean)); p.cfg.types = p.cfg.types.filter(x => x.name); pat.forEach(r => Object.keys(r).forEach(k => { if (k !== '_f' && !seen.has(k)) { seen.add(k); p.cfg.types.push({ name: k, script: false, owner: '' }); } })); draw(); toast('Plan learnt from the last 8 weeks of requests'); return; }
      if (t2.closest('[data-del]')) { const ok = await confirmBox(`Delete ${p.pid}?`, '<p>Its requests stay in Tracker. Only the project and its plan are removed.</p>', 'Delete project', true); if (!ok) return draw(); try { const r = await api.deleteProject(p.pid); setProjects(r.projects || []); S.pid = (S.projects[0] || {}).pid || ''; LS.set('pid', S.pid); render(); toast('Project deleted'); } catch (er) { toast(er.message, true); } return; }
      const ok = t2.closest('[data-ok]'); if (!ok || saving) return;
      read();
      if (!p.brand) return err('Pick the brand first.'), $('[name="brand"]', dlg).focus();
      if (!p.from || !p.to || p.to < p.from) return err('Pick a valid period: the end date must be after the start.');
      if (p.cfg.types.some(x => !x.name)) return err('Name every creative type, or remove the empty one.');
      if (new Set(p.cfg.types.map(x => BK.norm(x.name))).size < p.cfg.types.length) return err('Each creative type can only be listed once.');
      if (isNew && S.projects.some(x => BK.norm(x.brand) === BK.norm(p.brand) && x.from <= p.to && x.to >= p.from)) return err(`${p.brand} already has a project in this period.`);
      saving = true; busy(ok, true, isNew ? 'Creating…' : 'Saving…');
      try {
        const was = p0 && p0.cfg && p0.cfg.sheet ? p0.cfg.sheet.id + '|' + p0.cfg.sheet.tab : '', now = p.cfg.sheet ? p.cfg.sheet.id + '|' + p.cfg.sheet.tab : '';
        const r = await api.saveProject(p);
        if (now && now !== was && api.mode === 'live') setTimeout(() => reload(true), 300); // read the newly linked tab
        setProjects(r.projects || (await api.projects())); S.pid = r.pid || p.pid; LS.set('pid', S.pid);
        if (S.month < p.from.slice(0, 7) || S.month > p.to.slice(0, 7)) S.month = p.from.slice(0, 7);
        dlg.close(); render(); loadEvents(); toast(isNew ? `Project ${S.pid} created` : 'Project saved');
        const miss = BK.missing(P(), projTasks(), today()).length; if (miss && isNew) setTimeout(() => createMissing(), 700);
      } catch (er) { busy(ok, false); err(er.message || 'Could not save. Try again.'); }
      finally { saving = false; }
    }
    draw();
  }
  function parsePaste(text, types) {
    const rows = text.trim().split(/\r?\n/).map(r => r.split('\t').map(c => c.trim())); if (rows.length < 2) return null;
    const head = rows[0].map(h => BK.norm(h)), days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    const colType = head.map(h => types.find(t => h && BK.norm(t.name) && (h.includes(BK.norm(t.name)) || BK.norm(t.name).includes(h))));
    const fc = rows[0].findIndex(h => /focus|sku|product/i.test(h)), pat = Array.from({ length: 7 }, () => ({})); let hit = 0;
    rows.slice(1).forEach(r => { const di = days.indexOf((r[0] || '').slice(0, 3).toLowerCase()); if (di < 0) return; if (fc >= 0) pat[di]._f = r[fc]; colType.forEach((t, ci) => { if (!t) return; const m = (r[ci] || '').match(/^(\d+)\s*(?:\((.*)\))?/); if (m && +m[1]) { pat[di][t.name] = { q: +m[1], f: m[2] || '' }; hit++; } }); });
    return hit ? pat : null;
  }

  /* ---------- create planned requests in Tracker ---------- */
  async function createMissing(day, type) {
    const p = P(); if (!p) return; let list = BK.missing(p, projTasks(), today());
    if (day) list = list.filter(s => s.date === day && (!type || s.type === type));
    if (!list.length) return toast('Every planned slot already has a request');
    const per = {}; list.forEach(s => (per[s.type] = (per[s.type] || 0) + 1));
    const go = await confirmBox(`Create ${N(list.length)} request${list.length === 1 ? '' : 's'} in Tracker?`, `<p>New rows go into the newest External sheet tab with new SRAP IDs, brand <b>${esc(p.brand)}</b>, the planned Design ETA, status To be picked and each type’s default owner. Your team sees them in Tracker straight away.</p><div class="chips wrap">${Object.entries(per).map(([k, v]) => `<span class="pill">${esc(k)} · ${v}</span>`).join('')}</div><p class="muted cap">${dl(list[0].date)} – ${dl(list[list.length - 1].date)}. Nothing else in the sheet changes.</p>`, 'Create requests');
    if (!go) return;
    let made = 0; const prog = toast(`Creating 0 of ${list.length}…`, false, null, true);
    try { for (let i = 0; i < list.length; i += 300) { const r = await api.create(list.slice(i, i + 300), p.pid); made += (r.ids || []).length; prog(`Creating ${made} of ${list.length}…`); } toast(`${N(made)} requests created in Tracker`); }
    catch (e) { toast(`Created ${made}, then stopped: ${e.message}`, true); }
    await reload(true);
  }

  /* ---------- find bulk brands ---------- */
  function finder() {
    const t = today(); let from = BK.addDays(t, -30), to = t, min = 1, q = '', sort = 'n';
    const draw = (keep) => {
      const known = new Map(S.projects.map(p => [BK.norm(p.brand), p]));
      let rows = BK.bulkCandidates(S.tasks, from, to, min); if (q) rows = rows.filter(b => BK.norm(b.brand).includes(BK.norm(q)));
      rows.sort((a, b) => sort === 'pd' ? b.perDay - a.perDay : sort === 'ap' ? pct(b.done, b.n) - pct(a.done, a.n) : b.n - a.n);
      const max = Math.max(1, ...rows.map(b => b.n)), tot = rows.reduce((a, b) => a + b.n, 0);
      const list = rows.slice(0, 200).map(b => { const pr = known.get(BK.norm(b.brand)), ap = pct(b.done, b.n); return `<div class="frow">
          <div class="fb"><b>${esc(b.brand)}</b><div class="ft">${Object.entries(b.types).sort((a, c) => c[1] - a[1]).slice(0, 3).map(([k, v]) => `<span>${esc(k)} <em class="num">${v}</em></span>`).join('')}${Object.keys(b.types).length > 3 ? `<span class="muted">+${Object.keys(b.types).length - 3}</span>` : ''}</div></div>
          <div class="fv"><div class="vbar"><i style="width:${b.n / max * 100}%"></i></div><span class="num"><b>${N(b.n)}</b> requests</span></div>
          <div class="fs num"><b>${b.perDay.toFixed(1)}</b><span>per day · ${b.activeDays}d</span></div>
          <div class="fs num"><b class="${ap >= 80 ? 'okc' : ap < 40 ? 'warnc' : ''}">${ap}%</b><span>approved</span></div>
          <div class="fa">${pr ? `<button type="button" class="btn sm" data-open="${esc(pr.pid)}">Open project</button>` : `<button type="button" class="btn sm vio" data-mkp="${esc(b.brand)}">${ICON.plus}<span>Set up</span></button>`}</div></div>`; }).join('');
      const html = `<div class="dwrap">${dhead('From Tracker requests', 'Find bulk brands', 'Brands with the most requests in a period. Set one up as a bulk project to plan and track it day by day.')}
        <div class="fctl"><label class="search"><span>${ICON.search}</span><input id="fq" value="${esc(q)}" placeholder="Search brand" aria-label="Search brand"></label>
          <div class="frange"><input class="inp" type="date" id="ff" value="${from}" aria-label="From"><span class="muted">→</span><input class="inp" type="date" id="ft" value="${to}" aria-label="To"></div>
          <div class="chips">${[[7, '7 days'], [30, '30 days'], [90, '90 days']].map(([d, l]) => `<button type="button" class="chip ${BK.addDays(t, -d) === from && to === t ? 'on' : ''}" data-rng="${d}">${l}</button>`).join('')}</div>
          <span class="grow"></span><select class="sel auto" id="fs" aria-label="Sort"><option value="n" ${sort === 'n' ? 'selected' : ''}>Most requests</option><option value="pd" ${sort === 'pd' ? 'selected' : ''}>Most per day</option><option value="ap" ${sort === 'ap' ? 'selected' : ''}>Highest approval</option></select>
          <select class="sel auto" id="fm" aria-label="Minimum per day">${[1, 2, 3, 5, 10].map(n => `<option value="${n}" ${n === min ? 'selected' : ''}>${n}+ per active day</option>`).join('')}</select></div>
        <div class="fsheet"><span class="plbl">Set up from a sheet tab</span><input class="inp grow" id="fsu" value="${esc(sp.url)}" placeholder="Paste a Google Sheet link" aria-label="Google Sheet link"><button type="button" class="btn sm" data-ftabs ${sp.busy ? 'disabled' : ''}>${sp.busy ? 'Reading…' : 'Show tabs'}</button>
          ${sp.tabs ? `<select class="sel auto" id="fst" aria-label="Tab"><option value="">Choose a tab in ${esc(sp.title)}</option>${sp.tabs.map(x => `<option value="${esc(x.name)}">${esc(x.name)} · ${N(x.rows)} rows${x.fits ? '' : ' · no ETA/Type columns'}</option>`).join('')}</select>` : ''}${sp.msg ? `<span class="cap warnc">${esc(sp.msg)}</span>` : ''}</div>
        <div class="fhead"><span>Brand</span><span>Volume</span><span>Pace</span><span>Approval</span><span class="num">${N(rows.length)} brands · ${N(tot)} requests</span></div>
        <div class="db flist">${list || `<div class="empty"><b>No brand matches</b><p class="muted cap">Widen the dates or lower the minimum per day.</p></div>`}</div></div>`;
      const el = modal(html, { cls: 'wide', onClick: click, onChange: change, onInput: e => { if (e.target.id === 'fq') { clearTimeout(ft); ft = setTimeout(() => { q = e.target.value; draw(true); }, 180); } } });
      if (keep) { const i = $('#fq', el); i.focus(); i.setSelectionRange(q.length, q.length); }
    };
    let ft; const sp = { url: '', tabs: null, title: '', id: '', busy: false, msg: '' };
    function change(e) { const id = e.target.id;
      if (id === 'fst') { const tab = e.target.value; if (!tab) return; const ex = S.all.find(x => x.cfg && x.cfg.sheet && x.cfg.sheet.id === sp.id && x.cfg.sheet.tab === tab); if (ex) { S.pid = ex.pid; LS.set('pid', S.pid); $('#dlg').close(); render(); return toast(`${tab} is already set up as ${ex.pid}`); }
        return setup(null, { pick: { id: sp.id, tab, title: sp.title, tabs: sp.tabs, url: sp.url } }); }
      if (id === 'ff') from = e.target.value; else if (id === 'ft') to = e.target.value; else if (id === 'fm') min = +e.target.value || 1; else if (id === 'fs') sort = e.target.value; else return; draw(); }
    async function click(e) {
      if (e.target.closest('[data-ftabs]')) { sp.url = ($('#fsu') || {}).value.trim(); if (!sp.url) { sp.msg = 'Paste the Google Sheet link first.'; return draw(); } sp.busy = true; sp.msg = ''; draw();
        try { const r2 = await api.sheetTabs(sp.url); Object.assign(sp, { tabs: r2.tabs || [], title: r2.title || 'the sheet', id: r2.id }); } catch (er) { sp.msg = er.message || 'This sheet cannot be opened.'; sp.tabs = null; }
        sp.busy = false; return draw(); }
      const r = e.target.closest('[data-rng]'); if (r) { from = BK.addDays(t, -+r.dataset.rng); to = t; return draw(); }
      const o = e.target.closest('[data-open]'); if (o) { S.pid = o.dataset.open; LS.set('pid', S.pid); $('#dlg').close(); render(); return; }
      const b = e.target.closest('[data-mkp]'); if (!b) return;
      const brand = b.dataset.mkp, pat = BK.learnPattern(S.tasks, brand, from, to), tys = [...new Set(pat.flatMap(r2 => Object.keys(r2).filter(k => k !== '_f')))];
      setup(null, { brand, cfg: { types: (tys.length ? tys : ['Static']).map(n => ({ name: n, script: false, owner: '' })), pattern: pat, langs: [], team: [], notes: '' } });
    }
    draw();
  }

  /* ---------- small helpers ---------- */
  function ask(title, label, kind) {
    return new Promise(res => {
      const f = kind === 'textarea' ? '<textarea class="inp" id="av" rows="4"></textarea>' : kind === 'person' ? `<select class="sel" id="av"><option value="">Unassigned</option>${S.team.map(n => `<option>${esc(n)}</option>`).join('')}</select>` : `<input class="inp" id="av" type="${kind}" ${kind === 'url' ? 'placeholder="https://drive.google.com/…"' : ''}>`;
      let done = false; const fin = v => { if (done) return; done = true; res(v); };
      const dlg = modal(`<form class="dwrap">${dhead('', esc(title))}<div class="db"><label class="fld">${esc(label)}${f}</label><span class="ferr" id="ferr"></span></div><div class="df"><span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn pri" data-ok>Confirm</button></div></form>`, {
        cls: 'narrow', onCancel: () => fin(null),
        onClick: e => { if (!e.target.closest('[data-ok]')) return; const v = $('#av', dlg).value.trim(); if (!v && kind !== 'person') { $('#ferr', dlg).textContent = 'This can’t be empty.'; return; } if (kind === 'url' && !/^https?:\/\//i.test(v)) { $('#ferr', dlg).textContent = 'Paste a full link starting with https://'; return; } fin(v); dlg.close(); }
      });
      $('#av', dlg).focus();
    });
  }
  function confirmBox(title, html, okLabel, danger) {
    return new Promise(res => {
      let done = false; const fin = v => { if (done) return; done = true; res(v); };
      const dlg = modal(`<div class="dwrap">${dhead('', esc(title))}<div class="db">${html}</div><div class="df"><span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn ${danger ? 'danger' : 'pri'}" data-ok>${esc(okLabel)}</button></div></div>`, {
        cls: 'narrow', onCancel: () => fin(false), onClick: e => { if (e.target.closest('[data-ok]')) { fin(true); dlg.close(); } }
      });
    });
  }
  let tt;
  function toast(msg, bad, action, sticky) {
    const t = $('#toast'); if (!t) return () => {};
    t.className = 'toast on' + (bad ? ' bad' : ''); t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
    if (action) t.querySelector('button').onclick = () => { t.classList.remove('on'); action.fn(); };
    clearTimeout(tt); if (!sticky) tt = setTimeout(() => t.classList.remove('on'), action ? 8000 : 3800);
    return m => { $('span', t).textContent = m; };
  }
  function exportCsv() {
    const L = visible('lane'), q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`, p = P();
    const rows = [['Project ID', 'SRA ID', 'Brand', 'Design ETA', 'Requested', 'Type', 'Topic', 'Stage', 'Owner', 'First shared', 'Approved', 'Revisions', 'Script revisions', 'Creative link']]
      .concat(L.map(t => { const s = SUM[t.id] || {}; return [p.pid, t.id, t.brand, t.eta, t.req, t.type, t.topic, t.stage, t.designers, s.firstShared ? tl(s.firstShared) : '', s.approved ? tl(s.approved) : '', s.revs || 0, s.scriptRevs || 0, t.link]; }));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' })); a.download = `${p.pid}-${S.month}.csv`; a.click(); toast(`Exported ${N(L.length)} rows`);
  }
  function copyWa(d) {
    const p = P(), L = projTasks().filter(t => BK.dayOf(t) === d && BK.counts(t)), types = [...new Set(L.map(t => t.type))];
    const lines = [`*${p.brand}* · ${dl(d)} · ${p.pid}`, ''].concat(types.map(ty => { const l = L.filter(t => t.type === ty); return `${ty}: ${l.filter(BK.isDone).length}/${l.length} approved`; }));
    const sh = L.filter(t => BK.laneOf(t) === 'client'); if (sh.length) lines.push('', '*Waiting for your review*', ...sh.map(t => `${t.id} – ${t.type}${t.topic ? ' (' + t.topic + ')' : ''}`));
    navigator.clipboard.writeText(lines.join('\n')).then(() => toast('WhatsApp update copied'), () => toast('Could not copy', true));
  }

  Tip.init(); Drag.init(); boot();
})();
