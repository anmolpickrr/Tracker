/* Creative Ops Tracker: views, filters and the connection to the Apps Script data API. */
(function () {
  'use strict';

  /* ================= Store, settings and rendering ================= */
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  };
  const DEFAULTS = { tab: 'today', src: '', designer: '', brand: '', type: '', stage: 'active', susort: 'urgent', who: 'active', rpreset: 'this-month', rfrom: '', rto: '', rchart: 'total' };
  const P = Object.assign({}, DEFAULTS);
  try { Object.assign(P, JSON.parse(LS.get('co.view', '{}'))); } catch (e) { /* ignore */ }
  let TASK_SAVE = null; // set by the task editor; also used by the assistant
  const TABS = ['mine', 'today', 'studio', 'standup', 'tasks', 'creatives', 'notes', 'whatsnew', 'team', 'reports', 'brands', 'health', 'issues', 'access'];
  /* The page filters (Sheet, Designer, Brand, Type) each section uses. A filter a section does not use is hidden there and
     never applied (My work is always the signed-in person's own work, so a Designer filter left on elsewhere cannot empty it). */
  const FKEYS = ['src', 'designer', 'brand', 'type'];
  const FILTER_USE = { studio: [], mine: [], today: FKEYS, standup: FKEYS, tasks: FKEYS, team: FKEYS, reports: FKEYS, brands: FKEYS, health: FKEYS, notes: [], issues: [], access: [], whatsnew: [] };
  const fUsed = (tab) => FILTER_USE[tab] || FKEYS;
  const fActive = (p) => fUsed(p.tab || 'today').filter((k) => p[k]);
  /* Access. 'auth': people sign in with Google and have a role. 'key': the older shared key (before sign-in is set up). */
  const CFG = window.CO_CONFIG || {};
  const RANK = { Viewer: 1, Editor: 2, Admin: 3 };
  const ROLE_LABEL = { Viewer: 'View only', Editor: 'Can edit', Admin: 'Admin' };
  const roleText = (u) => u && u.owner ? 'Admin' : (ROLE_LABEL[u && u.role] || (u && u.role) || '') + (u && u.custom ? ' (custom)' : '');
  const A = { mode: null, url: '', clientId: '', domains: [], session: LS.get('co.session', ''), user: null };
  const can = (need) => A.mode === 'key' || !!(A.user && RANK[A.user.role] >= RANK[need]);
  /* Permissions come from the web app (role defaults, fine-tuned per person by the owner). The owner (the Creative Head:
     Admin) has all of them and is the only one who manages access, the activity log, live activity and settings. */
  const isOwner = () => A.mode === 'key' || !!(A.user && A.user.owner);
  // Access management, the activity log and live team activity: the owner and everyone with the Admin role.
  const isAdmin = () => isOwner() || !!(A.user && A.user.role === 'Admin');
  // an element added in a recent release, or a detached stand-in when an older cached page does not have it yet
  const $s = (id) => document.getElementById(id) || Object.assign(document.createElement(/note|cnote$/.test(id) ? 'textarea' : 'div'), { hidden: true });
  const $as = (id) => $s('al-' + id);
  const perm = (k) => A.mode === 'key' || !!(A.user && (A.user.owner || (A.user.perms ? !!A.user.perms[k] : (k === 'edit' ? RANK[A.user.role] >= 2 : k === 'export' || k === 'fasty' ? true : RANK[A.user.role] >= 3))));
  const pageOk = (t) => { if (t === 'whatsnew') return true; if (t === 'creatives') t = 'tasks'; /* Creatives shows the same tasks as Tasks: same access */ /* What's new is for everyone, whatever their role */ if (t === 'studio') return false; /* the Studio page is retired (Nov 2026): the Hall of Fame lives beside the clock */ if (A.mode !== 'auth' || !A.user) return t !== 'notes' && t !== 'mine' && t !== 'access' && t !== 'issues'; if (t === 'access') return isAdmin(); if (t === 'issues' && isAdmin()) return true; if (A.user.owner) return true; const pg = A.user.perms && A.user.perms.pages; return pg ? pg.includes(t) : (t !== 'health' || RANK[A.user.role] >= 3); };
  if (TABS.includes(location.hash.slice(1))) P.tab = location.hash.slice(1);
  else if (window.CO_PAGE && TABS.includes(window.CO_PAGE)) P.tab = window.CO_PAGE; // opened in a new tab from the Apps Script address (?page=notes)

  const S = { status: 'idle', error: '', tasks: null, team: null, teamRaw: [], sources: {}, generatedAt: null, loadedAt: null };
  /* Task saves in flight (uid -> the task as it will be once saved). A refresh that arrives before the sheet has the
     change keeps showing the saved values, so nothing flickers back; cleared once the sheet confirms (or after 90 s). */
  const PEND = new Map();
  const SAVING = new Set();
  // Task saves leave this page one at a time: the web app writes one at a time anyway, so sending several together
  // (a bulk status update) only made the later ones give up waiting with "busy".
  let saveLine = Promise.resolve();
  const inTurn = (fn) => { const p = saveLine.then(fn); saveLine = p.catch(() => {}); return p; };
  addEventListener('beforeunload', (e) => { if (SAVING.size) { e.preventDefault(); e.returnValue = ''; } });
  const savingPill = () => requestAnimationFrame(() => document.querySelectorAll('[data-uid]').forEach((e) => e.classList.toggle('is-saving', SAVING.has(e.dataset.uid))));
  // Chart categories in a fixed, validated order (never cycled past the last slot: the tail folds into "Other").
  const colors = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c9)', 'var(--c10)', 'var(--c11)', 'var(--c12)'];
  const draws = new Map();
  const dash = {
    colors,
    params: () => P,
    setParams(o) {
      const wasTab = P.tab; const shownTabNow = () => wasTab;
      Object.assign(P, o);
      LS.set('co.view', JSON.stringify({ src: P.src, designer: P.designer, brand: P.brand, type: P.type, stage: P.stage, susort: P.susort, who: P.who, rpreset: P.rpreset, rfrom: P.rfrom, rto: P.rto, rchart: P.rchart }));
      if (o.tab) { try { history.replaceState(null, '', '#' + o.tab); } catch (e) { /* ignore */ } try { if (window.CO_GAS && window.google && google.script && google.script.history) google.script.history.replace(null, { page: o.tab }, o.tab); } catch (e) { /* address bar stays as it was */ } } // the browser's address bar shows the section (…/exec?page=notes#notes), so it can be copied or bookmarked
      if (o.tab === 'access') axRefresh(true);
      if (o.tab === 'issues') ISS.load();
      if (o.tab && o.tab !== 'tasks' && P.focus) P.focus = null;
      if (o.tab) { closeNav(); setTimeout(() => { if (window.CO_cgBar) window.CO_cgBar(); }, 0); } // the Creatives selection bar leaves with its page
      if (o.tab && o.tab !== shownTabNow()) window.scrollTo({ top: 0 }); // only a different page starts at the top; re-opening the same page keeps your place
      renderAll();
    },
    setLink(id) { try { history.replaceState(null, '', '#' + id); } catch (e) { /* ignore */ } },
    data(id) {
      if (id === 'tasks') return { status: S.status === 'ok' ? 'ok' : S.status === 'error' ? 'error' : 'loading', data: S.tasks };
      if (id === 'team') return { status: S.team ? 'ok' : (S.status === 'error' ? 'error' : 'loading'), data: S.team };
      return { status: 'missing' };
    },
    draw(name, fn) { if (fn) draws.set(name, fn); else runDraw(name); }
  };
  const visible = (el) => !el.closest('[hidden]');
  /* Smooth background updates: a section that redraws while you are reading keeps its height during the redraw, and
     the page scroll, every scrolled list or table inside it and any expanders you opened stay exactly where they were.
     A redraw that produces the same content changes nothing on screen. A redraw you caused (a click, a key, a filter)
     is left alone, so it can scroll as it should. */
  const USER = { at: 0 };
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => document.addEventListener(ev, () => { USER.at = Date.now(); }, { capture: true, passive: true }));
  const pathOf = (root, node) => { const p = []; for (let n = node; n && n !== root; n = n.parentElement) { const par = n.parentElement; p.unshift(par ? [...par.children].indexOf(n) : 0); } return p.join('.'); };
  const atPath = (root, path) => { let n = root; if (!path) return n; for (const i of path.split('.')) { n = n && n.children[+i]; if (!n) return null; } return n; };
  const keyOf = (n) => n.id || n.dataset.draw || n.dataset.k || n.dataset.tab || (typeof n.className === 'string' ? n.className.split(' ')[0] : '');
  function keepPlace(el, fn) {
    // Every redraw keeps the page where it is: the section holds its height while it is rebuilt, so the page never
    // collapses and the browser never pulls the scroll back to the top. (Before, a redraw within 0.7 s of a wheel or
    // key skipped this, which is exactly when someone is scrolling and reading.) Only focus is left alone then.
    const background = Date.now() - USER.at > 700;
    if (!el.isConnected) { fn(); return; }
    const before = el.innerHTML;
    const sx = window.scrollX, sy = window.scrollY, h = el.offsetHeight;
    const scrolled = [...el.querySelectorAll('*')].filter((n) => n.scrollTop > 0 || n.scrollLeft > 0).map((n) => ({ path: pathOf(el, n), key: keyOf(n), t: n.scrollTop, l: n.scrollLeft }));
    const opened = [...el.querySelectorAll('details[open]')].map((n) => ({ path: pathOf(el, n), key: keyOf(n) }));
    const focusPath = background && el.contains(document.activeElement) && document.activeElement !== el ? pathOf(el, document.activeElement) : null;
    if (h) el.style.minHeight = h + 'px';
    fn();
    el.querySelectorAll('.na-row.in, .tw-item.in').forEach((n) => n.classList.remove('in')); // no fade-in replay: updated rows just appear
    if (el.innerHTML === before.replace(/ class="((?:na-row|tw-item)[^"]*?) in"/g, ' class="$1"')) { el.style.minHeight = ''; window.scrollTo(sx, sy); return; } // nothing new
    const find = (x) => { const n = atPath(el, x.path); return n && keyOf(n) === x.key ? n : null; };
    scrolled.forEach((x) => { const n = find(x); if (n) { n.scrollTop = x.t; n.scrollLeft = x.l; } });
    opened.forEach((x) => { const n = find(x); if (n && n.tagName === 'DETAILS') n.open = true; });
    if (background && focusPath && !el.contains(document.activeElement)) { const n = atPath(el, focusPath); if (n && n.focus && /^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(n.tagName)) n.focus({ preventScroll: true }); }
    if (window.scrollX !== sx || window.scrollY !== sy) window.scrollTo(sx, sy);
    const ty = window.scrollY; requestAnimationFrame(() => { el.style.minHeight = ''; if (window.scrollY !== ty && Math.abs(window.scrollY - ty) > 40 && Date.now() - USER.at > 120) window.scrollTo(sx, ty); });
  }
  function runDraw(name) {
    const fn = draws.get(name); if (!fn) return;
    document.querySelectorAll('[data-draw="' + name + '"]').forEach((el) => { if (visible(el)) { try { keepPlace(el, () => fn(el)); } catch (err) { el.style.minHeight = ''; console.error(name, err); drawFailed(el, name, err); } } });
  }
  // A part of the page that fails to draw says so (with a way to reload) instead of staying blank, and the cause is
  // reported to the Issues page so it can be fixed.
  function drawFailed(el, name, err) {
    try {
      if (!el.querySelector(':scope > .draw-fail')) { const d = document.createElement('div'); d.className = 'draw-fail co-note'; d.textContent = 'This part could not be shown. '; const b = document.createElement('button'); b.type = 'button'; b.className = 'co-link'; b.textContent = 'Reload data'; b.addEventListener('click', () => load(true)); d.append(b); el.prepend(d); }
      if (typeof ISS !== 'undefined' && ISS.report) ISS.report('client|draw|' + name, 'Screen', 'A section could not be drawn: ' + name, String(err && err.stack || err).slice(0, 600));
    } catch (e) { /* never fail twice */ }
  }
  let raf = 0;
  window.CO_renderAll = () => renderAll(); // used by the automated checks
  function renderAll() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      syncControls();
      draws.forEach((_, name) => runDraw(name));
      if (SAVING.size) savingPill();
    });
  }
  let lastW = window.innerWidth;
  window.addEventListener('resize', () => { if (Math.abs(window.innerWidth - lastW) > 20) { lastW = window.innerWidth; renderAll(); } });

  /* ================= Data loading ================= */
  const conn = () => ({ url: LS.get('co.api', '') || CFG.webApp || '', key: LS.get('co.key', '') });
  class AuthLost extends Error {}
  const parse = (text) => {
    try { return JSON.parse(text); } catch (e) { throw new Error(/<html/i.test(text) ? 'The web app answered with a web page instead of data. Check that it is deployed with access set to "Anyone".' : 'The web app returned something that is not data.'); }
  };
  /* Inside Apps Script (the dashboard served by the web app itself) requests go through google.script.run instead of
     fetch: no "Anyone" access needed, and Google has already signed the person in. Same requests, same answers. */
  const GAS = !!(window.CO_GAS && window.google && google.script && google.script.run);
  // A new tab opened on the Apps Script address (…/exec?page=notes): read the section from the top window's address.
  // google.script.url sees the real address even inside Apps Script's frame, so this works before and after the
  // web app itself is updated.
  if (GAS && google.script.url && google.script.url.getLocation) {
    try { google.script.url.getLocation((l) => { const t = String((l && l.parameter && l.parameter.page) || (l && l.hash) || '').toLowerCase(); if (TABS.includes(t) && P.tab !== t) dash.setParams({ tab: t }); }); } catch (e) { /* stays on the default page */ }
  }
  const gasRun = (body, ms) => new Promise((res, rej) => {
    const t = setTimeout(() => rej(Object.assign(new Error('timeout'), { name: 'AbortError' })), ms || 30000);
    google.script.run.withSuccessHandler((txt) => { clearTimeout(t); res(String(txt)); }).withFailureHandler((e) => { clearTimeout(t); rej(new Error((e && e.message) || 'The web app could not be reached')); }).gasCall(JSON.stringify(body));
  });
  /* Signed-in requests: everything goes by POST with the session, never in the URL. */
  // quiet: background calls (the live-activity heartbeat) never sign anyone out; the 30-second check handles that with the right message.
  async function callApi(payload, quiet) {
    let res;
    // Nothing to ask before signing in (a part of the page that draws early would otherwise get 'sign in first' back).
    if (A.mode === 'auth' && !A.session && payload.action !== 'signout') throw new Error('Not signed in yet');
    const sentWith = A.session;
    // Every request has a time limit (a laptop waking up or a network switch can leave one hanging for ever, which used
    // to freeze the live updates until a manual refresh). Loading all the data gets longer than the small checks.
    const ctl = typeof AbortController === 'function' ? new AbortController() : null, lim = (payload.action === 'data' ? 90000 : /^(updateTask|noteSave|packageSave|setMember|setAccess)$/.test(payload.action) ? 60000 : 30000) * (GAS ? 2 : 1) /* Apps Script answers more slowly inside the company dashboard */, tm = ctl ? setTimeout(() => ctl.abort(), lim) : 0;
    try { res = GAS ? { text: await gasRun(Object.assign({ session: A.session }, payload), lim) } : await fetch(A.url, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ session: A.session }, payload)), signal: ctl ? ctl.signal : undefined }); }
    catch (e) { clearTimeout(tm); ISS.net(false); throw (e && e.name === 'AbortError' ? new Error('The web app took too long to answer; trying again shortly.') : e); }
    clearTimeout(tm);
    ISS.net(true);
    const body = parse(typeof res.text === 'string' ? res.text : await res.text());
    if (body.ok && window.__liveAct) { const f = payload.fields || {}, W = { updateTask: () => 'Updated ' + (payload.id || 'a task') + ': ' + Object.keys(f).map((k) => k + ' → ' + f[k]).join(', '), noteSave: () => 'Saved a note', noteDelete: () => 'Deleted a note', noteAction: () => 'Updated an action in a note', setMember: () => 'Changed the team list' }; if (W[payload.action]) window.__liveAct('update', W[payload.action]()); }
    // only the session this request carried can be 'lost' (a reply to an older request must not sign out a fresh sign-in)
    if (!quiet && !body.ok && ['signin_required', 'session_expired', 'no_access', 'no_tracker'].includes(body.error)) { if (sentWith === A.session) lostAccess(body); throw new AuthLost(body.error); }
    return body;
  }
  async function keyGet(params) {
    const { url, key } = conn();
    const u = new URL(url); u.searchParams.set('key', key);
    Object.keys(params).forEach((k) => u.searchParams.set(k, params[k]));
    return parse(await (await fetch(u.toString(), { redirect: 'follow' })).text());
  }
  /* The 30-second check also tells the web app which page you are on and which task you are editing (shown to admins). */
  const EDITING = { uid: '', label: '' };
  const probeVer = () => (A.mode === 'auth' ? callApi({ action: 'ver', alv: 2, at: { page: P.tab, task: EDITING.uid, taskLabel: EDITING.label } }) : keyGet({ mode: 'ver' }));
  const errText = (e) => (e === 'bad_key' ? 'The key was not accepted. Copy it again from the Apps Script execution log after running setup.' : e === 'forbidden' ? 'Your role does not allow this. Ask the admin for more access.' : 'The web app reported: ' + e);

  async function load(fresh) {
    if (A.mode === 'auth' && !A.user) return;
    if (A.mode !== 'auth') { const { url, key } = conn(); if (!url || !key) { S.status = 'unconfigured'; renderAll(); return; } }
    if (S.status !== 'ok') S.status = 'loading';
    // a refresh of data already on screen only updates the sync pill (the page redraws once, when the new data is in)
    const wasOk = S.status === 'ok'; S.refreshing = true; S.refreshAt = Date.now(); if (wasOk) { try { syncControls(); dash.draw('sync-text'); dash.draw('sync-dot'); } catch (e) { renderAll(); } } else renderAll();
    try {
      const body = A.mode === 'auth' ? await callApi(Object.assign({ action: 'data', fresh: fresh === true }, fresh === 'recent' ? { maxAge: 90 } : {})) : await keyGet(fresh === true ? { fresh: '1' } : {});
      if (!body.ok) throw new Error(errText(body.error));
      applyData(body);
      S.loadFails = 0; clearTimeout(S.retryT);
      if (A.mode === 'auth' && A.user) { DC.put(A.user.email, body); ISS.resolve('client|load|' + A.user.email.split('@')[0]); }
      loadHealth();
      if (P.tab === 'access') axRefresh(true);
      LS.set('co.cacheAt', S.generatedAt);
      afterFirstData();
    } catch (err) {
      if (err instanceof AuthLost) { S.refreshing = false; return; }
      S.error = err && err.message ? err.message : String(err);
      if (err instanceof TypeError || /failed to fetch|load failed|networkerror/i.test(S.error)) {
        let reachable = false;
        try { reachable = !!(await probeVer()).ok; } catch (e2) { /* unreachable */ }
        S.error = reachable
          ? 'The web app is connected but could not open the sheets. In Apps Script, signed in as the account the web app runs as (Deploy → Manage deployments shows it), run setup once and approve the permissions, then click Refresh.'
          : 'This browser could not reach the web app. Check your connection, turn off ad or privacy blockers for this page (or try a private window) and click Refresh.';
      }
      if (S.status !== 'ok') S.status = 'error';
      else S.staleError = S.error;
      S.loadFails = (S.loadFails || 0) + 1;
      // Never stuck: a page that could not load retries by itself (4 s, 8 s, 16 s, 32 s, then every minute);
      // a page showing older data retries on the next 30-second check.
      if (S.status === 'error' && !(err instanceof AuthLost)) { const wait = Math.min(60000, 4000 * Math.pow(2, Math.min(4, S.loadFails - 1))); clearTimeout(S.retryT); S.retryT = setTimeout(() => { if (S.status === 'error' && !S.refreshing) load(false); }, wait); S.error += ' Trying again in ' + Math.round(wait / 1000) + ' seconds.'; }
      if (S.loadFails >= 2 && A.mode === 'auth' && A.user && !/could not reach the web app/i.test(S.error)) ISS.report('client|load|' + A.user.email.split('@')[0], 'Sync', 'Tasks could not be loaded for ' + (A.user.name || A.user.email).split(' ')[0], S.error, null, 'retry-sync');
    }
    S.refreshing = false; S.cached = false;
    renderAll();
  }
  // Turn a data response (live, or the copy saved on this device) into the dashboard's tasks and team.
  function applyData(body) {
      const src = body.sources || {};
      const taskKeys = Object.keys(src).filter((k) => CODATA.kindOf(k, src[k].kind) !== 'team' && !src[k].optional);
      if (taskKeys.length && taskKeys.every((k) => src[k].error)) throw new Error('None of the task sheets could be opened by the web app: ' + src[taskKeys[0]].error);
      S.sources = src; S.ownNoMatch = !!(body && body.ownNoMatch);
      // Every task tab the web app reports, in its order (newest tab of each kind first).
      const keys = Object.keys(src).filter((k) => !src[k].error && CODATA.kindOf(k, src[k].kind) !== 'team');
      const teamKey = Object.keys(src).find((k) => CODATA.kindOf(k, src[k].kind) === 'team');
      S.teamRaw = CODATA.parseTeam(teamKey ? src[teamKey] : null);
      const known = S.teamRaw.flatMap((m) => [m.name].concat(String(m.aliases || '').split(',').map((x) => x.trim()).filter((x) => x.includes(' '))));
      S.tasks = CODATA.buildTasks(keys.map((k) => ({ kind: CODATA.kindOf(k, src[k].kind), rows: CODATA.parseSource(CODATA.kindOf(k, src[k].kind), src[k], k) })), undefined, known);
      if (PEND.size) { const ign = S.tasks.ignored, now = Date.now(); PEND.forEach((p, uid) => { if (now - p.at > 90000 && !SAVING.has(uid)) PEND.delete(uid); }); S.tasks = S.tasks.map((t) => { const p = PEND.get(t.uid); return p ? p.apply(t, p.fields) : t; }); S.tasks.ignored = ign; }
      S.ignored = S.tasks.ignored || [];
      S.team = S.teamRaw;
      S.cols = {}; Object.keys(src).forEach((k) => { S.cols[k] = CODATA.columnsOf(src[k]); });
      S.ver = body.ver || null;
      S.generatedAt = body.generatedAt; S.loadedAt = new Date();
      S.status = 'ok'; S.error = ''; S.staleError = '';
  }
  /* Data saved on this device (IndexedDB, per signed-in person) so the dashboard draws instantly on the next visit while
     the live data loads. Cleared on sign-out and when access ends. */
  const DC = (() => {
    const db = () => new Promise((res, rej) => { try { const r = indexedDB.open('co-data', 1); r.onupgradeneeded = () => r.result.createObjectStore('d'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); } });
    const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('d', mode); const out = fn(t.objectStore('d')); t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error); }); };
    return {
      put: (email, body) => tx('readwrite', (st) => st.put({ body, at: Date.now() }, email)).catch(() => {}),
      get: async (email) => { try { const d = await db(); return await new Promise((res) => { const r = d.transaction('d').objectStore('d').get(email); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); }); } catch (e) { return null; } },
      clear: () => tx('readwrite', (st) => st.clear()).catch(() => {})
    };
  })();
  // The secondary calls (notes, history, feed, settings, meetings) wait until the data has arrived, so they never slow it down.
  let firstDone = false;
  function afterFirstData() {
    if (firstDone || A.mode !== 'auth' || !A.user) return; firstDone = true;
    setTimeout(() => { NB.load(); loadHistory(); loadFeed(true); loadSettings(); dash.draw('cal'); checkForChanges(); if (pageOk('issues')) ISS.load(true); }, 50);
  }
  /* Integration health from the web app (account, change detection, edit access). Admins only. Best effort. */
  async function loadHealth() {
    if (!pageOk('health')) { S.health = null; return; }
    try {
      const body = A.mode === 'auth' ? await callApi({ action: 'health' }) : await keyGet({ mode: 'health' });
      S.health = body.ok ? body : null;
    } catch (e) { S.health = null; }
    dash.draw('integration');
  }
  // Every action shows it is working: the button that started a request (clicked just before it) gets a spinner and is
  // disabled until the answer arrives; success and errors are then shown as a toast at the top of the screen.
  const CLICK = { btn: null, at: 0 };
  document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button, .co-btn'); if (b) { CLICK.btn = b; CLICK.at = Date.now(); } }, true);
  async function post(payload) {
    const btn = CLICK.btn && Date.now() - CLICK.at < 800 && CLICK.btn.isConnected && !CLICK.btn.disabled && !/^(beat|ver|me|feed|presence|inbox|data|issues|meetings|music|studio|notes|domainRules|daily|dayplan|history)$/.test(payload.action) ? CLICK.btn : null;
    if (btn) { CLICK.btn = null; btn.disabled = true; btn.classList.add('is-busy'); btn.setAttribute('aria-busy', 'true'); }
    try { return await postNow(payload); }
    finally { if (btn) { btn.disabled = false; btn.classList.remove('is-busy'); btn.removeAttribute('aria-busy'); } }
  }
  async function postNow(payload) {
    let body;
    if (A.mode === 'auth') body = await callApi(payload);
    else {
      const { url, key } = conn();
      const res = await fetch(url, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ key }, payload)) });
      body = parse(await res.text());
    }
    if (!body.ok) { const er = new Error(body.error === 'forbidden' ? 'your role (' + (A.user ? A.user.role : '?') + ') cannot do this' : body.error === 'changed' ? 'Someone changed ' + body.field + ' in the sheet to "' + (body.now || 'blank') + '" since you opened this task. The dashboard has reloaded it: check and try again.' : body.error || 'save failed'); er.body = body; throw er; }
    return body;
  }
  /* ================= Errors & issues =================
     The dashboard reports what goes wrong on anyone's screen (a save that failed, lost connection, data that could not
     be loaded, an error in the page); the web app adds its own checks every 10 minutes (sheets that cannot be read,
     duplicate or missing IDs, updates). Admins see them all on the Issues page. Each issue is closed automatically
     when its check passes again (a later save of the same task, the connection back, a clean load), or by an Admin. */
  const ISS = { list: null, err: '', busy: false, f: 'open', area: '', q: '', at: 0, queue: [], timer: 0, open: 0, js: 0,
    mine: (() => { try { return JSON.parse(LS.get('co.issKeys', '[]')) || []; } catch (e) { return []; } })() };
  const browserName = () => { const u = navigator.userAgent, m = u.match(/(Edg|OPR|Firefox|Chrome|Version)\/(\d+)/); const n = !m ? 'Browser' : m[1] === 'Edg' ? 'Edge' : m[1] === 'OPR' ? 'Opera' : m[1] === 'Version' ? 'Safari' : m[1]; return n + (m ? ' ' + m[2] : '') + (/Mobi|Android|iPhone/.test(u) ? ' on a phone' : ''); };
  ISS.keep = () => LS.set('co.issKeys', JSON.stringify(ISS.mine.slice(-60)));
  ISS.flush = async () => {
    ISS.timer = 0; if (A.mode !== 'auth' || !A.user || !ISS.queue.length) return;
    const items = ISS.queue.splice(0, 40);
    try { await callApi({ action: 'issueReport', items }, true); if (isAdmin() && P.tab === 'issues') ISS.load(); } catch (e) { /* offline: the next report carries on */ }
  };
  const issQueue = (it) => { ISS.queue = ISS.queue.filter((x) => x.key !== it.key); ISS.queue.push(it); if (!ISS.timer) ISS.timer = setTimeout(ISS.flush, 1500); };
  ISS.report = (key, area, title, details, retry, fix) => {
    if (A.mode !== 'auth' || !A.user) return;
    if (!ISS.mine.includes(key)) { ISS.mine.push(key); ISS.keep(); }
    issQueue({ key, area, title, details: String(details || '').slice(0, 1500) + ' · Page: ' + (PAGES[P.tab] ? PAGES[P.tab][0] : P.tab || '') + ' · ' + browserName(), retry: retry || undefined, fix: fix || undefined, active: true });
  };
  // Only issues this browser reported are closed from here (the web app also allows only those to be closed by non-Admins).
  ISS.resolve = (key, any) => { if (!ISS.mine.includes(key)) { if (any && (ISS.list || []).some((x) => x.key === key && x.status === 'Open')) issQueue({ key, active: false }); return; } ISS.mine = ISS.mine.filter((k) => k !== key); ISS.keep(); issQueue({ key, active: false }); };
  ISS.load = async (force) => {
    if (A.mode !== 'auth' || !pageOk('issues') || ISS.busy || (!force && Date.now() - ISS.at < 20000 && ISS.list)) return;
    ISS.busy = true; if (!AX.users && isAdmin()) axRefresh(false); // names of who reported what
    try { const b = await callApi({ action: 'issues' }, true); if (b.ok) { ISS.list = b.issues; ISS.err = ''; ISS.at = Date.now(); } else ISS.err = errText(b.error); }
    catch (e) { if (!(e instanceof AuthLost)) ISS.err = e.message; }
    ISS.busy = false; ISS.open = (ISS.list || []).filter((x) => x.status === 'Open').length;
    syncControls(); dash.draw('issues');
  };
  // Checks Admins' screens run on data only they see (packages): opened when they fail, closed when they pass,
  // sent only when the result changes (or every 10 minutes).
  const ISS_LAST = {};
  ISS.check = (key, bad, area, title, details, fix) => {
    if (A.mode !== 'auth' || !isAdmin()) return;
    const sig = bad ? '1' + details : '0', l = ISS_LAST[key];
    if (l && l.sig === sig && Date.now() - l.at < 6e5) return; ISS_LAST[key] = { sig, at: Date.now() };
    issQueue(bad ? { key, area, title, details, fix, active: true } : { key, active: false });
  };
  // Errors in the page itself (not from browser add-ons), at most 5 per visit.
  const jsIssue = (msg, where) => {
    msg = String(msg || '').slice(0, 200); if (!msg || /ResizeObserver|Script error\.?$|AbortError|AuthLost|Transition was (aborted|skipped)|invalid state/i.test(msg) || ISS.js >= 5) return; ISS.js++;
    let h = 0; for (const c of msg) h = (h * 31 + c.charCodeAt(0)) | 0;
    ISS.report('client|js|' + (h >>> 0).toString(36), 'Screen', 'Error on the dashboard: ' + msg.slice(0, 90), msg + (where ? ' · ' + where : ''));
  };
  window.addEventListener('error', (e) => { if (e.filename && !e.filename.startsWith(location.origin)) return; jsIssue(e.message, (e.filename || '').split('/').pop() + ':' + (e.lineno || '')); });
  window.addEventListener('unhandledrejection', (e) => { const r = e.reason; if (r instanceof AuthLost) return; jsIssue(r && r.message ? r.message : r, 'promise'); });
  // Connection: a failed request starts the clock; when requests work again, an outage of 2 minutes or more is
  // recorded (it could not be sent while offline) and closed at once, so Admins see when and how long.
  const NET = { down: 0 };
  ISS.net = (ok) => {
    if (!ok) { if (!NET.down) NET.down = Date.now(); return; }
    if (!NET.down) return;
    const mins = Math.round((Date.now() - NET.down) / 60000), from = NET.down; NET.down = 0;
    if (mins < 2 || A.mode !== 'auth' || !A.user) return;
    const key = 'client|connection|' + A.user.email.split('@')[0];
    issQueue({ key, area: 'Connection', title: (A.user.name || A.user.email).split(' ')[0] + '\'s dashboard lost the connection', details: 'Could not reach the web app for ' + mins + ' min (from ' + CO.istDateTime(new Date(from)) + '). Changes made meanwhile were not saved; ask them to check.', active: true });
    issQueue({ key, active: false });
  };

  /* Live sync: every 30 s ask the web app whether a sheet changed (a tiny request), and reload only then.
     A full reload also runs every 10 minutes as a safety net, and on return to the tab. */
  let checking = false, checkingAt = 0;
  async function checkForChanges() {
    // a check or reload stuck for over 2 minutes no longer blocks the next ones
    if (checking && Date.now() - checkingAt > 120000) checking = false;
    if (S.refreshing && S.refreshAt && Date.now() - S.refreshAt > 150000) S.refreshing = false;
    if (S.status === 'ok' && S.staleError && !S.refreshing && document.visibilityState === 'visible') { load('recent'); return; } // the last refresh failed: try again now
    if (checking || S.refreshing || S.status !== 'ok' || document.visibilityState !== 'visible') return;
    checking = true; checkingAt = Date.now();
    try {
      const body = await probeVer();
      S.checkedAt = new Date();
      // Access changes made by the owner reach open dashboards on the next check (role and fine-grained permissions).
      if (A.mode === 'auth' && body.ok && A.user && body.perms && !A.user.owner && JSON.stringify(body.perms) !== JSON.stringify(A.user.perms) && body.role === A.user.role) {
        A.user.perms = body.perms; A.user.custom = !!body.custom; toast('Your access was updated.'); renderAll(); loadHealth(); ASH.show(perm('fasty'));
      }
      if (A.mode === 'auth' && body.ok && body.role && A.user && body.role !== A.user.role) {
        A.user.role = body.role; if (body.perms) { A.user.perms = body.perms; A.user.custom = !!body.custom; } toast('Your access is now: ' + roleText(A.user) + '.'); renderAll(); loadHealth();
      }
      if (A.mode === 'auth' && body.ok && typeof body.pending === 'number' && body.pending !== AX.pending) { AX.pending = body.pending; syncControls(); }
      if (P.tab === 'access') axRefresh(false);
      if (A.mode === 'auth' && body.ok) {
        S.verBody = body; dash.draw('syscheck');
        if (body.orderVer && body.orderVer !== S.orderVer) { const first = !S.orderVer; S.orderVer = body.orderVer; if (!first && window.CO_SQ) window.CO_SQ.load(true); } // someone changed a work order: fetch it now
        PRS.on = body.presenceOn !== false;
        if (body.remind) { const hm = (t) => { const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/); return m ? +m[1] * 60 + +m[2] : null; }; const a = hm(body.remind.morning), b = hm(body.remind.evening); if (a != null) REMIND_AT.morning = a; if (b != null) REMIND_AT.evening = b; REMIND_AT.label = body.remind; }
        if (body.presence) { PRS.list = body.presence; dash.draw('presence-mini'); dash.draw('presence'); }
        if (body.assist) ASH.setStatus(body.assist);
      }
      if (body.ok && body.ver && S.ver && body.ver !== S.ver) await load(false);
      dash.draw('sync-text'); dash.draw('sync-dot'); dash.draw('sync-detail');
    } catch (e) { /* a missed check is retried on the next tick */ }
    checking = false;
  }
  // Changes reach everyone within about 10 seconds (a light check: the data itself only reloads when something changed).
  setInterval(checkForChanges, 10 * 1000);
  window.addEventListener('focus', () => { if (S.loadedAt) checkForChanges(); });
  // Safety net every 2 minutes: data at most 90 seconds old, even for edits the change trigger never sees.
  setInterval(() => { if (document.visibilityState === 'visible' && S.status === 'ok' && !S.refreshing) load('recent'); }, 2 * 60 * 1000);
  // Back to the tab: anything older than a minute is reloaded (90 seconds at most), otherwise a quick change check.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.loadedAt) { if (Date.now() - S.loadedAt > 60000 && !S.refreshing) load('recent'); else checkForChanges(); } });
  // Keep the 'checked … ago' line current, and redraw everything when the date changes (overdue and due-today move at midnight).
  let shownDay = new Date().toDateString();
  setInterval(() => { const d = new Date().toDateString(); if (d !== shownDay) { shownDay = d; renderAll(); } else { dash.draw('sync-text'); dash.draw('sync-dot'); dash.draw('sync-detail'); } }, 15 * 1000);

  /* ================= Helpers ================= */
  const CO = (() => {
    const pad = (n) => String(n).padStart(2, '0');
    const isoOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    // "Today" is the date in India (IST), wherever the dashboard is opened.
    const istParts = (d) => { const o = {}; new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d || new Date()).forEach((p) => { o[p.type] = p.value; }); return o; };
    const today = () => { const o = istParts(); return o.year + '-' + o.month + '-' + o.day; };
    const toDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
    const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return isoOf(d); };
    const diffDays = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const fmtDate = (s, withYear) => { if (!s) return '—'; const [y, m, d] = s.split('-').map(Number); return d + ' ' + MON[m - 1] + (withYear || y !== Number(today().slice(0, 4)) ? ' ' + y : ''); };
    const thisMonth = () => today().slice(0, 7);
    const prevMonth = (k) => { const [y, m] = k.split('-').map(Number); return m === 1 ? (y - 1) + '-12' : y + '-' + pad(m - 1); };
    const fmtMonth = (k, long) => { if (!k) return '—'; const [y, m] = k.split('-').map(Number); return (long ? MONTHS[m - 1] : MON[m - 1]) + ' ' + y; };
    const monthStart = (k) => k + '-01';
    /* Working days: Monday to Friday. Saturdays and Sundays are never counted (no holiday calendar),
       so a month has 20 to 23 working days, usually 21 or 22. Used for every rate and every comparison of a period that is still running. */
    const isWorkday = (iso) => { const g = toDate(iso).getDay(); return g !== 0 && g !== 6; };
    const wdMemo = new Map();
    const workdays = (f, t) => {
      if (!f || !t || t < f) return 0; const k = f + t; if (wdMemo.has(k)) return wdMemo.get(k);
      const a = toDate(f), b = toDate(t); const days = Math.round((b - a) / 864e5) + 1, full = Math.floor(days / 7); let n = full * 5;
      for (let i = full * 7; i < days; i++) { const g = (a.getDay() + i) % 7; if (g !== 0 && g !== 6) n++; }
      wdMemo.set(k, n); return n;
    };
    const nthWorkday = (start, n, cap) => { let d = start, c = 0; while (d <= cap) { if (isWorkday(d)) { c++; if (c === n) return d; } d = addDays(d, 1); } return null; };
    // End of the window in an earlier period that has as many working days as have passed in the current one
    // (e.g. 1–10 Nov 2026 has 7 working days, so October is counted to its 7th working day, 9 Oct).
    const sameWorkdaysEnd = (curFrom, curTo, prevFrom, prevEnd) => {
      const n = workdays(curFrom, curTo); if (!n) return addDays(prevFrom, -1);
      if (isWorkday(curTo)) return nthWorkday(prevFrom, n, prevEnd) || prevEnd;
      const nx = nthWorkday(prevFrom, n + 1, prevEnd); return nx ? addDays(nx, -1) : prevEnd;
    };
    const monthEnd = (k) => { const [y, m] = k.split('-').map(Number); return isoOf(new Date(y, m, 0)); };
    const addMonths = (k, n) => { const [y, m] = k.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
    // Indian number format: 1,00,000 and 12,34,567. inr() for money: ₹1,25,000, or ₹2.4 L / ₹1.2 Cr when compact.
    const INNUM = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
    const num = (n) => INNUM.format(Math.round(n));
    const inr = (n, compact) => {
      if (n == null || isNaN(n)) return '—';
      if (compact && Math.abs(n) >= 1e7) return '₹' + (n / 1e7).toFixed(n >= 1e8 ? 0 : 1).replace(/\.0$/, '') + ' Cr';
      if (compact && Math.abs(n) >= 1e5) return '₹' + (n / 1e5).toFixed(n >= 1e6 ? 0 : 1).replace(/\.0$/, '') + ' L';
      return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);
    };
    const istHour = () => Number(istParts().hour);
    const istTime = (d) => new Date(d).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
    const istDateTime = (d, withYear) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: withYear ? 'numeric' : undefined, hour: 'numeric', minute: '2-digit' });
    const sumQty = (rs) => rs.reduce((a, r) => a + (r.qty || 1), 0);
    // Closed = completed (DONE, REJECTED) or no longer needed; everything else is still in play.
    const CLOSED = new Set(['Delivered', 'Rejected', 'Deprioritised']);
    const VIDEO = /video|gif|reel/i;

    let teamMemo = { data: undefined, out: null };
    const team = () => {
      const data = S.team;
      if (teamMemo.data === data && teamMemo.out) return teamMemo.out;
      const byKey = new Map(), alias = new Map(), first = new Map();
      (data || []).forEach((m) => {
        const rec = { name: m.name, status: m.status, role: m.role || '', listed: true };
        byKey.set(m.name.toLowerCase(), rec);
        (m.aliases || '').split(/[,;\/]/).map((a) => a.trim().toLowerCase()).filter(Boolean).forEach((a) => alias.set(a, rec));
        const f = m.name.split(' ')[0].toLowerCase(); first.set(f, first.has(f) ? null : rec);
      });
      const resolve = (n) => { const k = n.toLowerCase(); return byKey.get(k) || alias.get(k) || first.get(k.split(' ')[0]) || null; };
      teamMemo = { data, out: { ok: !!(data && data.length), byKey, resolve } };
      return teamMemo.out;
    };
    const canon = (n) => { const r = team().resolve(n); return r ? r.name : n; };
    const member = (n) => { const t = team(); const r = t.resolve(n); return r || { name: n, status: t.ok ? 'New' : 'Active', role: '', listed: false }; };
    const isActive = (n) => member(n).status !== 'Inactive';
    // Free text (content owner, activity log) with an inactive person's name: the name is replaced by their masked label.
    let maskMemo = { data: undefined, re: null, map: null };
    const maskText = (txt) => {
      if (!txt) return txt; const data = S.team;
      if (maskMemo.data !== data) { const map = new Map(); (data || []).filter((m) => m.key).forEach((m) => String(m.aliases || '').split(/\s*,\s*/).filter((a) => a && !/@/.test(a)).forEach((a) => map.set(a.toLowerCase(), m.name))); const keys = [...map.keys()].sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); maskMemo = { data, map, re: keys.length ? new RegExp('\\b(' + keys.join('|') + ')\\b', 'gi') : null }; }
      return maskMemo.re ? String(txt).replace(maskMemo.re, (w) => maskMemo.map.get(w.toLowerCase()) || w) : txt;
    };

    const due = (r, t) => {
      if (!r.open) return '';
      if (!r.eta) return 'noeta';
      const d = diffDays(t, r.eta);
      if (d < 0) return 'overdue';
      if (d === 0) return 'today';
      if (d <= 7) return 'week';
      return 'later';
    };
    let memo = { rows: null, team: null, key: '', out: null };
    const ownScope = () => A.mode === 'auth' && !!A.user && !isAdmin() && !!A.user.perms && A.user.perms.scope !== 'all';
    /* Is this task mine? Decided the same way as the web app (ownMatcher_), so a task someone may save is never shown to
       them as view-only: any of my names (team name, profile name, "also written as") inside the designer cell, or my
       first name as a word in the Content Owner cell. */
    let mineMemo = { key: '', team: null, v: null };
    const myKeys = () => {
      const u = A.user || {}, tm = team(), me = (typeof myDesigner === 'function' && myDesigner()) || '', key = [me, u.teamName, u.name, u.googleName].join('|');
      if (mineMemo.v && mineMemo.key === key && mineMemo.team === tm) return mineMemo.v;
      const rec = me ? tm.resolve(me) : null, names = [me, u.teamName, u.name, u.googleName];
      (S.team || []).filter((m) => rec && m.name === rec.name).forEach((m) => String(m.aliases || '').split(/[,;\n]/).forEach((a) => { if (a.indexOf('@') < 0) names.push(a); }));
      const keys = [...new Set(names.map((n) => String(n || '').toLowerCase().trim()).filter((n) => n.length > 2))];
      mineMemo = { key, team: tm, v: { keys, first: keys.length ? keys[0].split(' ')[0] : '', rec } };
      return mineMemo.v;
    };
    const iDesign = (r) => { const m = myKeys(); if (!m.keys.length) return false; const d = [].concat(r.list || [], r.designers || '').join(' + ').toLowerCase();
      return m.keys.some((n) => d.includes(n)) || (!!m.rec && (r.list || []).some((n) => team().resolve(n) === m.rec)); };
    const iOwnContent = (r) => { const m = myKeys(); return !!m.first && String(r.owner || '').toLowerCase().split(/[\s,;&\/+|]+/).includes(m.first); };
    const isMineRow = (r) => iDesign(r) || iOwnContent(r);
    const status = () => dash.data('tasks').status;
    const all = () => (S.status === 'ok' ? S.tasks : null);
    // rows(): tasks with the page filters applied. rows(true): every task (briefings and reminders ignore filters).
    const PRIV_TABS = new Set(['today', 'reports', 'brands']); // pages whose numbers include private work
    const rows = (unfiltered) => {
      const a = all(); if (!a) return null;
      const p0 = dash.params(), use = fUsed(p0.tab || 'today'), p = unfiltered ? { src: '', designer: '', brand: '', type: '' } : { src: use.includes('src') ? p0.src : '', designer: use.includes('designer') ? p0.designer : '', brand: use.includes('brand') ? p0.brand : '', type: use.includes('type') ? p0.type : '' }, tm = team();
      const key = [p.src, p.designer, p.brand, p.type, today(), p0.tab, unfiltered, ownScope()].join('|');
      if (memo.rows === a && memo.team === tm && memo.key === key) return memo.out;
      const t = today(), out = [];
      for (const r0 of a) {
        if (p.src && r0.source !== p.src) continue;
        if (p.brand && r0.brand !== p.brand) continue;
        if (p.type && r0.type !== p.type) continue;
        const list = r0.designers ? [...new Set(r0.designers.split(' + ').map(canon))] : [];
        if (p.designer && (p.designer === '__none' ? list.length : !list.includes(p.designer))) continue;
        const r = Object.assign({}, r0, { list, designers: list.join(' + '), owner: maskText(r0.owner) });
        r.due = due(r, t);
        // (Dec 2026) people who see "only their own tasks" get every task for the view-only Tasks page; everywhere else they still see only their own
        if (ownScope() && (p0.tab || 'today') !== 'tasks' && !isMineRow(r)) continue;
        // the Creative Head's own tasks arrive anonymised ("Private"): counted in totals, never listed
        if (list.includes('Private')) { r.private = true; r.list = []; r.designers = ''; if (!PRIV_TABS.has(p0.tab || 'today') || unfiltered === 'list') continue; }
        out.push(r);
      }
      memo = { rows: a, team: tm, key, out };
      return out;
    };
    const stageMatch = (r, s, ctx) => {
      switch (s) {
        case 'active': return !CLOSED.has(r.stage);
        case 'open': return r.open;
        case 'tbp': return r.stage === 'To be picked';
        case 'wip': return r.stage === 'WIP';
        case 'changes': return r.stage === 'Changes requested';
        case 'overdue': case 'today': case 'week': case 'noeta': return r.due === s;
        case 'review': return r.shared;
        case 'underreview': return r.review;
        case 'ofpending': return CO.ofState ? CO.ofState(r) === 'pending' : false;
        case 'awaiting': return r.awaiting;
        case 'hold': return r.stage === 'Hold';
        case 'delivered': return r.done;
        case 'approved': return r.stage === 'Delivered';
        case 'rejected': return r.stage === 'Rejected';
        case 'delivered-month': return r.done && r.month === thisMonth();
        case 'delivered-range': return r.done && r.ddate && r.ddate >= ctx.from && r.ddate <= ctx.to;
        case 'dropped': return r.stage === 'Deprioritised';
        default: return true;
      }
    };
    const stageColor = (s) => ({ 'WIP': 'var(--st-wip)', 'Shared': 'var(--st-review)', 'No update': 'var(--st-review)', 'Under review': 'var(--st-ureview)', 'To be picked': 'var(--st-plan)', 'Awaiting brief': 'var(--st-await)', 'Rejected': 'var(--worse-fill)', 'Hold': 'var(--st-hold)', 'Changes requested': 'var(--warn)', 'Delivered': 'var(--ok)' })[s];
    // plain: the row already shows how late it is (a "when" badge), so the chip shows only the status.
    const chip = (r, plain) => {
      const el = document.createElement('span');
      let cls = 's-mute', txt = r.stage;
      if (r.due === 'overdue') { cls = 's-bad'; if (!plain) txt = r.stage + ' · late'; }
      else if (r.due === 'today') { cls = 's-warn'; if (!plain) txt = r.stage + ' · today'; }
      else if (r.stage === 'Changes requested') cls = 's-warn';
      else if (r.stage === 'Delivered') cls = 's-ok';
      else if (r.stage === 'Rejected') cls = 's-warn';
      else if (r.stage === 'No update') cls = 's-st st-pending-approval';
      else if (r.stage === 'Under review') cls = 's-st st-under-review';
      else if (r.awaiting) cls = 's-st st-incomplete-brief';
      else if (stageColor(r.stage)) cls = 's-st st-' + r.stage.toLowerCase().replace(/[^a-z]+/g, '-');
      // Extra detail agreed with the Creative Head: why something counts as delivered, and how long a client has had it.
      if (r.awaiting && r.sub) txt = r.sub; // Awaiting brief: say what the brief is waiting for
      if (!plain && r.shared && r.eta && r.eta < today()) { const d = diffDays(r.eta, today()); txt += ' · ' + d + 'd'; el.title = 'With the client since about ' + fmtDate(r.eta) + ' (design ETA)'; }
      el.className = 'chip ' + cls; el.textContent = txt;
      return el;
    };
    const td = (tr, text, cls) => { const c = tr.insertCell(); if (cls) c.className = cls; if (text instanceof Node) c.append(text); else c.textContent = text == null || text === '' ? '—' : text; return c; };
    const safeUrl = (u) => /^https?:\/\//i.test(u || '');
    const links = (r) => {
      const span = document.createElement('span'); span.className = 'co-links';
      const add = (u, label) => { if (safeUrl(u)) { const a = document.createElement('a'); a.href = u; a.target = '_blank'; a.rel = 'noopener'; a.textContent = label; span.append(a); } };
      add(r.brief, 'Brief'); add(r.link, 'Creative'); add(r.file, 'Source file');
      if (!span.childNodes.length) span.textContent = '—';
      return span;
    };
    const topic = (r) => { if (!safeUrl(r.topic)) return r.topic; const a = document.createElement('a'); a.href = r.topic; a.target = '_blank'; a.rel = 'noopener'; a.className = 'co-muted'; a.textContent = /drive\.google/.test(r.topic) ? 'Reference folder' : 'Reference link'; return a; };
    const topicText = (r) => safeUrl(r.topic) ? 'Reference folder' : (r.topic || 'Untitled');
    /* Classification (display only; the sheets keep their own names): the Paid (client) sheet is External, the Marketing team sheet is Internal. */
    const cls = (r) => ((r && r.source) || r) === 'Paid' ? 'External' : 'Internal';
    const srcTag = (r) => { const s = document.createElement('span'); const c = cls(r); s.className = 'src ' + (c === 'External' ? 'ext' : 'int'); s.textContent = c; s.title = c === 'External' ? 'External: client work (Paid sheet)' : 'Internal: marketing team work'; return s; };
    const emptyRow = (tbody, cols, text) => { const tr = tbody.insertRow(); tr.className = 'co-empty'; const c = tr.insertCell(); c.colSpan = cols; c.textContent = text; };
    const notReady = (el, mode) => {
      const s = status();
      el.classList.toggle('is-refreshing', !!S.refreshing && s === 'ok');
      // data already on screen (from this device or the last load) is shown while a refresh or sign-in is still
      // going, or after one failed, instead of leaving the section blank
      if (s === 'ok' || (S.tasks && S.tasks.length && S.team)) { el.classList.remove('skeleton'); return false; }
      if (mode === 'text') el.textContent = '—';
      else el.replaceChildren();
      el.classList.toggle('skeleton', S.status === 'loading');
      return true;
    };
    // Jump to Tasks. A person or brand from a link ("+3 more", a chart bar, a brand row) is a one-off focus on the
    // Tasks page only, shown as a removable chip; the filters at the top change only when someone picks them.
    const goTasks = (stage, extra) => { const e = Object.assign({}, extra || {}), focus = {}; ['designer', 'brand'].forEach((k) => { if (k in e) { if (e[k]) focus[k] = e[k]; delete e[k]; } }); P.focus = Object.keys(focus).length ? focus : null; dash.setParams(Object.assign({ tab: 'tasks', stage }, e)); };
    const typeColors = (types) => { const m = new Map(); types.forEach((t, i) => m.set(t, t === 'Other' || i >= colors.length ? 'var(--chart-muted)' : colors[i])); return m; };
    /* People: initials avatar + name. Several designers show stacked avatars. */
    const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    // Everyone's character (Studio) is their avatar; initials until they make one.
    const av = (n, cls) => { const a = document.createElement('span'); a.className = 'av' + (cls ? ' ' + cls : ''); a.setAttribute('aria-hidden', 'true'); const f = n && n !== '?' && window.CO_FACE ? window.CO_FACE(n) : null; if (f) { a.classList.add('has-face'); const im = new Image(); im.src = f; im.alt = ''; im.decoding = 'async'; a.append(im); } else a.textContent = initials(n); return a; };
    const who = (r) => {
      const w = document.createElement('span'); w.className = 'who' + (r.list.length ? '' : ' none');
      if (!r.list.length) { w.append(av('?', 'none'), 'Unassigned'); return w; }
      r.list.slice(0, 2).forEach((n) => w.append(av(n)));
      const t = document.createElement('span'); t.textContent = r.list.length > 2 ? r.list[0] + ' +' + (r.list.length - 1) : r.list.join(' + '); w.append(t);
      return w;
    };
    /* Task: brand · creative, with ID, type, quantity, sheet and priority underneath. */
    const task = (r) => {
      const d = document.createElement('div'); d.className = 'tk';
      const t = document.createElement('span'); t.className = 'tk-t'; const b = document.createElement('b'); b.textContent = r.brand; t.append(b, ' · ' + topicText(r)); t.title = r.brand + ' · ' + topicText(r);
      const m = document.createElement('span'); m.className = 'tk-m';
      const id = document.createElement('span'); id.className = 'co-id'; id.textContent = r.id || 'no ID';
      m.append(id, '·', r.type + (r.qty > 1 ? ' ×' + r.qty : ''), srcTag(r));
      if (/^P[01]$/.test(r.priority || '')) { const p = document.createElement('span'); p.className = 'pri'; p.textContent = r.priority; m.append(p); }
      d.append(t, m); return d;
    };
    // Charts by type: every type with more than 5 creatives gets its own colour and legend entry (AI Catalogue, GIF,
    // In-House Video…), up to 10; smaller ones fold into "Other". Compact views ask for fewer (n < 5).
    const topTypes = (rs, n) => { const c = d3.rollups(rs, (v) => sumQty(v), (r) => r.type).sort((a, b) => b[1] - a[1]); const keep = n >= 5 ? Math.min(10, Math.max(n, c.filter((d) => d[1] > 5 && d[0] !== 'Unspecified').length)) : n; const top = c.slice(0, keep).map((d) => d[0]); return c.length > keep ? top.concat('Other') : top; };
    const typeOf = (r, top) => top.includes(r.type) ? r.type : 'Other';
    const tip = (host) => { const t = document.createElement('div'); t.className = 'co-tip'; t.hidden = true; host.append(t); return t; };
    const placeTip = (t, host, x, y) => { t.hidden = false; const w = t.offsetWidth, hw = host.clientWidth; t.style.left = Math.max(0, Math.min(hw - w, x - w / 2)) + 'px'; t.style.top = Math.max(0, y - t.offsetHeight - 10) + 'px'; };
    const sign = (d) => (d > 0 ? '+' : d < 0 ? '−' : '±') + num(Math.abs(d));
    /*
     * Direction-aware change colours, used everywhere a number is compared with an earlier one.
     * better: 'up' (more is better: deliveries), 'down' (less is better: overdue, unassigned), 'none' (neutral).
     * Green = improvement, red = worse; the shade deepens with the size of the change (full strength at ±50%).
     */
    const tone = (diff, base, better) => {
      if (!diff || better === 'none') return null;
      const good = better === 'down' ? diff < 0 : diff > 0;
      const pct = base ? Math.abs(diff) / Math.abs(base) : 1;
      return { good, k: Math.min(1, pct / 0.5), pct };
    };
    const toneInk = (t) => (t ? 'color-mix(in srgb, var(' + (t.good ? '--good' : '--worse') + ') ' + Math.round(55 + t.k * 45) + '%, var(--muted))' : '');
    const toneWash = (t) => (t ? 'color-mix(in srgb, var(' + (t.good ? '--good' : '--worse') + ') ' + Math.round(9 + t.k * 21) + '%, transparent)' : '');
    const toneFill = (t, rest) => (t ? 'color-mix(in srgb, var(' + (t.good ? '--good-fill' : '--worse-fill') + ') ' + Math.round(45 + t.k * 55) + '%, ' + (rest || 'var(--chart-muted)') + ')' : (rest || 'var(--chart-muted)'));
    const pctText = (d, prev) => (prev ? ' (' + (d >= 0 ? '+' : '−') + Math.round(Math.abs(d) / prev * 100) + '%)' : '');
    const delta = (cur, prev, better) => {
      const d = cur - prev, t = tone(d, prev, better || 'up'), s = document.createElement('span');
      s.className = 'dl' + (t ? (t.good ? ' good' : ' worse') : ' flat');
      s.textContent = (d > 0 ? '▲ ' : d < 0 ? '▼ ' : '') + sign(d) + pctText(d, prev);
      if (t) { s.style.color = toneInk(t); s.style.background = toneWash(t); }
      s.title = !d ? 'No change' : (t ? (t.good ? 'Better' : 'Worse') : 'Change') + ': ' + num(prev) + ' → ' + num(cur);
      return s;
    };
    const period = () => {
      const p = dash.params(), t = today(), m = thisMonth();
      const preset = p.rpreset || 'this-month';
      const qStart = (k) => { const [y, mm] = k.split('-').map(Number); return y + '-' + pad(Math.floor((mm - 1) / 3) * 3 + 1); };
      let from, to, pfrom = null, pto = null;
      const prevSpan = (startK, months, partial) => {
        const ps = addMonths(startK, -months);
        pfrom = monthStart(ps);
        if (partial) pto = sameWorkdaysEnd(from, to, pfrom, monthEnd(addMonths(startK, -1)));
        else pto = monthEnd(addMonths(startK, -1));
      };
      if (preset === 'custom' && p.rfrom && p.rto) {
        from = p.rfrom <= p.rto ? p.rfrom : p.rto; to = p.rfrom <= p.rto ? p.rto : p.rfrom;
        if (from.endsWith('-01') && to === monthEnd(to.slice(0, 7))) { const n = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1; prevSpan(from.slice(0, 7), n, false); }
        else { const len = diffDays(from, to); pto = addDays(from, -1); pfrom = addDays(pto, -len); }
      }
      else if (preset === 'last-month') { const k = prevMonth(m); from = monthStart(k); to = monthEnd(k); prevSpan(k, 1, false); }
      else if (preset === 'last-3') { const k = addMonths(m, -3); from = monthStart(k); to = monthEnd(prevMonth(m)); prevSpan(k, 3, false); }
      else if (preset === 'this-quarter') { const k = qStart(m); from = monthStart(k); to = t; prevSpan(k, 3, true); }
      else if (preset === 'last-quarter') { const k = addMonths(qStart(m), -3); from = monthStart(k); to = monthEnd(addMonths(k, 2)); prevSpan(k, 3, false); }
      else if (preset === 'ytd') { from = t.slice(0, 4) + '-01-01'; to = t; pfrom = (Number(t.slice(0, 4)) - 1) + '-01-01'; pto = sameWorkdaysEnd(from, to, pfrom, (Number(t.slice(0, 4)) - 1) + '-12-31'); }
      else if (preset === 'last-12') { const k = addMonths(m, -11); from = monthStart(k); to = t; prevSpan(k, 12, true); }
      else if (preset === 'all') { from = '2000-01-01'; to = '2099-12-31'; }
      else { from = monthStart(m); to = t; prevSpan(m, 1, true); }
      return { preset, from, to, pfrom, pto, all: preset === 'all' };
    };
    const label = (f, t) => {
      if (f === '2000-01-01') return 'all time';
      if (f.endsWith('-01') && f.slice(0, 7) === t.slice(0, 7)) return fmtMonth(f.slice(0, 7), true) + (t < monthEnd(f.slice(0, 7)) ? ' (1–' + Number(t.slice(8)) + ')' : '');
      if (f.endsWith('-01') && t === monthEnd(t.slice(0, 7))) return fmtMonth(f.slice(0, 7)) + ' – ' + fmtMonth(t.slice(0, 7));
      return fmtDate(f, true) + ' – ' + fmtDate(t, true);
    };
    const csv = (filename, header, rows) => {
      const q = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      const text = [header.map(q).join(',')].concat(rows.map((r) => r.map(q).join(','))).join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }));
      a.download = filename; document.body.append(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    };
    return { iDesign, iOwnContent, isMineRow, today, addDays, diffDays, fmtDate, fmtMonth, thisMonth, prevMonth, monthEnd, addMonths, num, sumQty, CLOSED, VIDEO, team, member, isActive, canon, maskText, all, rows, status, stageMatch, stageColor, chip, td, links, topic, topicText, srcTag, cls, emptyRow, isWorkday, workdays, nthWorkday, sameWorkdaysEnd, notReady, goTasks, typeColors, topTypes, typeOf, tip, placeTip, sign, delta, period, label, csv, av, who, task, initials, inr, istHour, istTime, istDateTime, istParts, tone, toneInk, toneWash, toneFill, pctText };
  })();

  /* ================= Controls ================= */
  let shownTab = null;
  // The loading screen stays until the FASTRR reveal has landed (or 2.5 s at most), then fades.
  const bootLanded = new Promise((res) => { if (matchMedia('(prefers-reduced-motion: reduce)').matches) return res(); setTimeout(res, Math.max(0, 950 - performance.now())); });
  // What the opening screen is doing, in words (so it never looks stuck); it steps aside as soon as there is a page to show.
  // each step moves the loading bar on, so people always see progress while the dashboard opens
  let bootStep = 1; const bootMsg = (t) => { const m = document.getElementById('boot-msg'); if (m) m.textContent = t; const b = document.getElementById('boot-bar'); if (b) { bootStep++; b.style.width = Math.min(92, 12 + bootStep * 22) + '%'; } };
  const hideBoot = () => { const b = document.getElementById('boot'); if (!b || b.dataset.leaving) return; b.dataset.leaving = '1'; bootLanded.then(() => { b.classList.add('done'); setTimeout(() => b.remove(), 500); }); };
  let landed = false;
  function syncControls() {
    const p = dash.params();
    const admin = A.mode === 'auth' && isAdmin();
    document.body.dataset.admin = A.mode === 'auth' && perm('load') ? '1' : '';
    document.body.dataset.owner = admin ? '1' : '';
    document.querySelectorAll('[data-owner-only]').forEach((x) => { x.hidden = !(A.mode === 'auth' && isOwner()); });
    { const pkc = document.querySelector('[data-draw="packages"]'); if (pkc) pkc.hidden = !pkPerm(); }
    { const can = A.mode === 'auth' && A.user && (A.user.owner || (A.user.perms && A.user.perms.pricing)); document.querySelectorAll('[data-draw="pricing"]').forEach((e) => { e.hidden = !can || (e.dataset.where === 'brands' && isAdmin()); }); } // brand packages: owner, or people given view/edit
    document.body.dataset.export = perm('export') ? '1' : '';
    const axTab = document.querySelector('.co-tab[data-tab="access"]');
    axTab.hidden = !admin;
    // Pages each person may see (set by the owner on the Access page).
    document.querySelectorAll('.co-tab[data-tab], .btabs .bt[data-tab]').forEach((b) => { if (b.dataset.tab === 'access' || b.dataset.tab === 'notes' || b.dataset.tab === 'mine') return; b.hidden = !pageOk(b.dataset.tab); });
    { const ib = document.getElementById('iss-badge'); ib.hidden = !(pageOk('issues') && ISS.open); ib.textContent = ISS.open ? ISS.open + ' open' : ''; }
    const badge = axTab.querySelector('.nav-badge'); badge.hidden = !AX.pending; badge.textContent = AX.pending ? AX.pending + ' waiting' : '';
    document.querySelector('.bt-dot').hidden = !(admin && AX.pending);
    const signed = A.mode === 'auth' && !!A.user;
    const bell = document.getElementById('btn-bell'); bell.hidden = !signed;
    const unread = NT.unread(); bell.querySelector('.bell-dot').hidden = !unread;
    bell.title = unread ? unread + ' new notification' + (unread === 1 ? '' : 's') : 'Notifications'; bell.setAttribute('aria-label', bell.title);
    document.querySelector('.co-tab[data-tab="notes"]').hidden = !signed || !pageOk('notes');
    // A sidebar group heading only shows when at least one of its pages does (same layout for every role otherwise).
    document.querySelectorAll('.side .nav-h').forEach((h) => { let n = h.nextElementSibling, any = false; while (n && !n.classList.contains('nav-h')) { if (n.matches('.co-tab') && !n.hidden) any = true; n = n.nextElementSibling; } h.hidden = !any; });
    document.querySelector('.bt[data-tab="notes"]').hidden = !signed;
    document.querySelector('.btabs').classList.toggle('four', !signed);
    document.body.classList.toggle('syncing', !!S.refreshing || S.status === 'loading');
    document.getElementById('add-member').hidden = !perm('team');
    document.querySelector('.co-tab[data-tab="mine"]').hidden = !signed;
    // Team members land on My work (admins on the Overview), unless the link names a page.
    if (!landed && signed && S.team && CO.status() === 'ok') { landed = true; if (!location.hash && !admin && (myDesigner() || !pageOk('today')) && p.tab === 'today') { dash.setParams({ tab: 'mine' }); return; } }
    // On phones the second tab is My work for team members and Stand-up for admins.
    { const bt2 = document.querySelector('.btabs .bt[data-tab="standup"], .btabs .bt[data-tab="mine"]'); const mineFirst = signed && !admin; bt2.dataset.tab = mineFirst ? 'mine' : 'standup'; bt2.querySelector('span').textContent = mineFirst ? 'My work' : 'Stand-up'; }
    const tab = TABS.includes(p.tab) && pageOk(p.tab) ? p.tab : pageOk('today') ? 'today' : 'mine';
    document.querySelectorAll('[data-panel]').forEach((s) => {
      const show = s.dataset.panel === tab;
      // A short entrance when the page changes (not on every refresh).
      if (show && s.hidden && shownTab !== tab) { s.classList.remove('enter'); void s.offsetWidth; s.classList.add('enter'); s.addEventListener('animationend', () => s.classList.remove('enter'), { once: true }); }
      s.hidden = !show;
    });
    shownTab = tab;
    if (tab === 'notes') NB.open();
    if (tab === 'brands') dash.draw('packages');
    if (tab === 'standup') { try { if (DP.view === 'plan') dpLoad(); } catch (e) { /* still starting up */ } }
    document.querySelectorAll('.co-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    document.querySelectorAll('.bt[data-tab]').forEach((b) => { if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    document.getElementById('bt-more').toggleAttribute('aria-current', !['today', document.querySelector('.btabs .bt[data-tab="mine"]') ? 'mine' : 'standup', 'tasks', 'notes'].includes(tab));
    document.getElementById('filter-bar').hidden = tab === 'access' || tab === 'notes' || tab === 'issues' || tab === 'whatsnew' || tab === 'studio' || tab === 'mine';
    { const use = fUsed(tab), act = fActive(Object.assign({}, p, { tab }));
      FKEYS.forEach((k) => { const el = document.querySelector('.co-f[data-param="' + k + '"]'); if (el) { el.hidden = !use.includes(k); el.classList.toggle('is-set', use.includes(k) && !!p[k]); } });
      document.getElementById('f-reset').hidden = true; // "Clear all" lives with the chips
      fChips(act, p); }
    // section filters that are not on their default stand out the same way
    [['#t-stage', 'active'], ['#team-who', 'active']].forEach(([sel, d]) => { const el = document.querySelector(sel); if (el) el.classList.toggle('is-set', !!el.value && el.value !== d); });
    document.querySelectorAll('[data-rchart]').forEach((b) => b.setAttribute('aria-pressed', String((p.rchart || 'total') === b.dataset.rchart)));
    const meta = PAGES[tab]; document.title = meta[0] + ' · Creative Ops Tracker';
    const val = (sel, v) => { const el = document.querySelector(sel); if (el && el !== document.activeElement) el.value = v; };
    val('#f-src', p.src || ''); val('#t-stage', p.stage || 'active'); val('#su-sort', p.susort || 'urgent'); val('#team-who', p.who || 'active'); val('#r-preset', p.rpreset || 'this-month');
    const pr = CO.period();
    val('#r-from', pr.all ? '' : pr.from); val('#r-to', pr.all ? '' : pr.to);
    const banner = document.getElementById('banner');
    banner.hidden = !(S.status === 'unconfigured' || S.status === 'error');
    if (S.status === 'ok' || S.status === 'error' || S.status === 'unconfigured') hideBoot();
    document.getElementById('btn-connect').hidden = A.mode === 'auth';
  }
  // Ctrl/Cmd + click (or a middle click) opens that section in a new browser tab, like a normal link.
  const tabUrl = (t) => (GAS && window.CO_GAS_URL ? window.CO_GAS_URL + '?page=' + encodeURIComponent(t) + '#' + t : location.href.split('#')[0] + '#' + t);
  const openInNewTab = (t) => { try { const w = window.open(tabUrl(t), '_blank', 'noopener'); if (!w) toast('Your browser blocked the new tab. Allow pop-ups for this site.', true); } catch (e) { /* blocked */ } };
  document.querySelectorAll('.co-tab, .bt[data-tab]').forEach((b) => {
    b.addEventListener('click', (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) { e.preventDefault(); openInNewTab(b.dataset.tab); return; } dash.setParams({ tab: b.dataset.tab }); });
    b.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); openInNewTab(b.dataset.tab); } });
    b.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // no autoscroll on a middle click
    b.title = b.title || 'Ctrl/⌘ + click to open in a new tab';
  });
  /* Navigation drawer (phones and narrow windows) */
  function closeNav() { document.body.classList.remove('nav-open'); document.getElementById('scrim').hidden = true; document.getElementById('btn-menu').setAttribute('aria-expanded', 'false'); }
  function openNav() { document.body.classList.add('nav-open'); document.getElementById('scrim').hidden = false; document.getElementById('btn-menu').setAttribute('aria-expanded', 'true'); }
  document.getElementById('btn-menu').addEventListener('click', openNav);
  document.getElementById('btn-bell').addEventListener('click', (e) => { e.stopPropagation(); NT.toggle(); });
  document.getElementById('bt-more').addEventListener('click', openNav);
  document.getElementById('scrim').addEventListener('click', closeNav);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('nav-open')) closeNav(); });
  document.getElementById('btn-filters').addEventListener('click', (e) => { const bar = document.getElementById('filter-bar'); bar.classList.toggle('open'); e.currentTarget.setAttribute('aria-expanded', String(bar.classList.contains('open'))); });
  document.querySelectorAll('[data-go-tasks]').forEach((b) => b.addEventListener('click', () => CO.goTasks(b.dataset.goTasks)));
  document.querySelectorAll('[data-rchart]').forEach((b) => b.addEventListener('click', () => dash.setParams({ rchart: b.dataset.rchart })));
  document.querySelectorAll('.co-f').forEach((s) => s.addEventListener('change', () => dash.setParams({ [s.dataset.param]: s.value })));
  document.getElementById('f-reset').addEventListener('click', () => dash.setParams({ src: '', designer: '', brand: '', type: '' }));
  document.querySelectorAll('.co-kpi[data-go]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.go === 'review') { dash.setParams({ tab: 'brands' }); setTimeout(() => { const w = document.getElementById('waiting'); if (w) w.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 120); } else CO.goTasks(b.dataset.go); }));
  document.getElementById('t-stage').addEventListener('change', (e) => dash.setParams({ stage: e.target.value }));
  document.getElementById('su-sort').addEventListener('change', (e) => dash.setParams({ susort: e.target.value }));
  document.getElementById('team-who').addEventListener('change', (e) => dash.setParams({ who: e.target.value }));
  document.getElementById('r-preset').addEventListener('change', (e) => {
    const v = e.target.value;
    if (v === 'custom') { const pr = CO.period(); dash.setParams({ rpreset: 'custom', rfrom: pr.all ? CO.today().slice(0, 4) + '-01-01' : pr.from, rto: pr.all ? CO.today() : pr.to }); }
    else dash.setParams({ rpreset: v });
  });
  [['#r-from', 'rfrom'], ['#r-to', 'rto']].forEach(([sel, key]) => {
    const inp = document.querySelector(sel);
    inp.addEventListener('change', () => {
      if (!inp.value || !inp.validity.valid) return;
      const pr = CO.period();
      const other = key === 'rfrom' ? { rto: pr.all ? CO.today() : pr.to } : { rfrom: pr.all ? CO.today().slice(0, 4) + '-01-01' : pr.from };
      dash.setParams(Object.assign({ rpreset: 'custom' }, other, { [key]: inp.value }));
    });
    inp.addEventListener('blur', () => { const pr = CO.period(); inp.value = pr.all ? '' : (key === 'rfrom' ? pr.from : pr.to); });
  });
  const themeLabel = () => { const root = document.documentElement; const dark = root.dataset.theme === 'dark'; const manual = !!LS.get('co.themeUntil', ''); const b = document.getElementById('btn-theme'); b.setAttribute('aria-label', (dark ? 'Switch to the Day theme' : 'Switch to the Night theme') + (manual ? ' (your choice, until the light changes)' : ' (automatic: Day after sunrise, Night after sunset)')); b.title = b.getAttribute('aria-label'); };
  /* Smooth theme change: a soft circular reveal from the clock (View Transitions), or a quick colour cross-fade. */
  function applyTheme(next, origin) {
    const root = document.documentElement; if (root.dataset.theme === next) return;
    const swap = () => { root.dataset.theme = next; themeLabel(); renderAll(); document.dispatchEvent(new Event('co-theme')); };
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduce && document.startViewTransition && origin) {
      const r = origin.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, rad = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      root.style.setProperty('--vt-x', x + 'px'); root.style.setProperty('--vt-y', y + 'px'); root.style.setProperty('--vt-r', rad + 'px');
      { const vt = document.startViewTransition(swap); [vt.ready, vt.finished, vt.updateCallbackDone].forEach((pr) => pr && pr.catch(() => {})); } // an interrupted page animation is harmless
    } else { root.classList.add('theme-fade'); swap(); setTimeout(() => root.classList.remove('theme-fade'), 700); }
  }
  // Follow sunrise and sunset automatically (checked every minute) unless someone chose a theme for now.
  setInterval(() => { const until = +LS.get('co.themeUntil', '0'); if (until && Date.now() > until) { LS.set('co.themeUntil', null); LS.set('co.theme', null); } if (!LS.get('co.themeUntil', '')) applyTheme(window.COTHEME ? COTHEME.autoTheme() : document.documentElement.dataset.theme, document.getElementById('clock')); }, 60 * 1000);
  themeLabel();
  document.getElementById('btn-refresh').addEventListener('click', () => (A.mode ? load(true) : start()));
  document.getElementById('btn-theme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    // A manual choice lasts until the next sunrise or sunset; choosing the automatic theme again clears it.
    if (window.COTHEME && next === COTHEME.autoTheme()) { LS.set('co.theme', null); LS.set('co.themeUntil', null); } else { LS.set('co.theme', next); LS.set('co.themeUntil', String(window.COTHEME ? COTHEME.nextChange() : Date.now() + 6 * 3600e3)); }
    applyTheme(next, document.getElementById('btn-theme'));
  });

  /* Connection dialog */
  const dlg = document.getElementById('settings');
  const openSettings = () => {
    const c = conn();
    document.getElementById('set-url').value = c.url; document.getElementById('set-key').value = c.key;
    document.getElementById('set-msg').textContent = S.error && S.status !== 'ok' ? S.error : '';
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  };
  document.getElementById('btn-settings').addEventListener('click', openSettings);
  document.getElementById('btn-connect').addEventListener('click', openSettings);
  document.getElementById('set-cancel').addEventListener('click', () => dlg.close());
  document.getElementById('set-forget').addEventListener('click', () => { LS.set('co.api', null); LS.set('co.key', null); S.tasks = null; S.team = null; S.status = 'unconfigured'; dlg.close(); renderAll(); });
  document.getElementById('settings-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = document.getElementById('set-url').value.trim(), key = document.getElementById('set-key').value.trim();
    if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { document.getElementById('set-msg').textContent = 'The URL should start with https://script.google.com/macros/s/ and end with /exec.'; return; }
    LS.set('co.api', url); LS.set('co.key', key); dlg.close(); S.status = 'loading'; load(true);
  });

  /* Team edits */
  async function setMember(name, status, role) {
    const prev = S.team;
    const next = (S.team || []).filter((m) => m.name.toLowerCase() !== name.toLowerCase());
    const old = (S.team || []).find((m) => m.name.toLowerCase() === name.toLowerCase());
    next.push(Object.assign({ name, aliases: '', notes: '' }, old || {}, { status, role: role != null ? role : (old ? old.role : '') }));
    S.team = next; renderAll();
    // inactive people are shown masked; the team sheet is updated by their real name (never displayed)
    try { await post({ action: 'setMember', name: (old && old.key) || name, status, role }); toast((status === 'Active' && old && old.key ? 'Team member' : name) + (old ? ' is now ' + status : ' added to the team list')); }
    catch (err) { S.team = prev; renderAll(); toast('Could not save: ' + err.message + '. Check the web app is redeployed with the latest code.', true); }
  }
  document.getElementById('add-member').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('add-name').value.replace(/\s+/g, ' ').trim(), role = document.getElementById('add-role').value.trim();
    if (!name) return;
    if (S.status !== 'ok') { document.getElementById('add-msg').textContent = 'Connect the dashboard first.'; return; }
    setMember(name, 'Active', role); e.target.reset(); document.getElementById('add-msg').textContent = '';
  });
  let toastTimer = 0;
  /* "Filtering by" chips under the filter bar: what is on, on this page, each removable in one click. */
  const F_LABEL = { src: 'Sheet', designer: 'Designer', brand: 'Brand', type: 'Type' };
  function fChips(act, p) {
    let box = document.getElementById('f-chips');
    if (!box) { box = document.createElement('div'); box.id = 'f-chips'; box.className = 'f-chips'; box.setAttribute('aria-live', 'polite'); document.getElementById('filter-bar').append(box); }
    box.replaceChildren(); box.hidden = !act.length; if (!act.length) return;
    const lab = document.createElement('span'); lab.className = 'f-chips-l'; lab.textContent = 'Filtering by'; box.append(lab);
    act.forEach((k) => {
      const v = p[k], txt = k === 'src' ? (v === 'Paid' ? 'External (client)' : 'Internal (marketing)') : k === 'designer' && v === '__none' ? 'Unassigned' : v;
      const c = document.createElement('button'); c.type = 'button'; c.className = 'f-chip'; c.setAttribute('aria-label', 'Remove filter ' + F_LABEL[k] + ': ' + txt);
      const a = document.createElement('small'); a.textContent = F_LABEL[k]; const b = document.createElement('b'); b.textContent = txt; const x = document.createElement('i'); x.setAttribute('aria-hidden', 'true'); x.textContent = '×';
      c.append(a, b, x); c.addEventListener('click', () => dash.setParams({ [k]: '' })); box.append(c);
    });
    { const all = document.createElement('button'); all.type = 'button'; all.className = 'co-link f-clear'; all.textContent = act.length > 1 ? 'Clear all' : 'Clear'; all.addEventListener('click', () => dash.setParams({ src: '', designer: '', brand: '', type: '' })); box.append(all); }
  }
  window.CO_toast = (t, b) => toast(t, b);
  function toast(text, bad, action) {
    let t = document.querySelector('.co-toast');
    if (!t) { t = document.createElement('div'); t.className = 'co-toast'; t.setAttribute('role', bad ? 'alert' : 'status'); t.setAttribute('aria-live', 'polite'); document.body.append(t); }
    t.replaceChildren(text); t.classList.toggle('bad', !!bad); t.hidden = false; t.setAttribute('role', bad ? 'alert' : 'status');
    // Always in front: shown in the browser's top layer (above any open pop-up); older browsers get it inside the open pop-up.
    const top = () => { if (t.popover !== undefined && typeof t.showPopover === 'function') { if (!t.hasAttribute('popover')) t.setAttribute('popover', 'manual'); try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); return; } catch (e) { /* fall through */ } } const dlg = [...document.querySelectorAll('dialog[open]')].pop(); (dlg || document.body).append(t); };
    top();
    if (action) { const b = document.createElement('button'); b.type = 'button'; b.className = 'co-toast-act'; b.textContent = action.label; b.addEventListener('click', () => { t.hidden = true; try { if (t.matches(':popover-open')) t.hidePopover(); } catch (e) { /* ignore */ } action.fn(); }); t.append(b); }
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; try { if (t.matches(':popover-open')) t.hidePopover(); } catch (e) { /* ignore */ } if (action && action.onTimeout) action.onTimeout(); }, action ? 6000 : bad ? 6000 : 4000);
  }

  /* ================= Everyone on the latest release =================
     The dashboard checks version.txt (never cached) every 2 minutes and when the tab comes back. When a newer release
     is out it reloads itself at a safe moment (nothing open or being typed; drafts are kept anyway), through a new
     address so no browser or GitHub Pages cache can serve the old page. What each person sees still comes from their
     own permissions, which the web app sends with every check. */
  const BUILD = ((document.querySelector('meta[name="co-build"]') || {}).content || '').trim();
  const REL = { next: '', asked: false };
  try { const u = new URL(location.href); if (u.searchParams.has('v')) { u.searchParams.delete('v'); history.replaceState(null, '', u.pathname + (u.search || '') + location.hash); } } catch (e) { /* ignore */ }
  const busyNow = () => SAVING.size > 0 || !!document.querySelector('dialog[open]') || (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && String(document.activeElement.value || '').trim() !== '');
  function goLatest() {
    try { sessionStorage.setItem('co.reloadFor', REL.next); } catch (e) { /* ignore */ }
    if (window.CO_GAS) { try { window.open(window.CO_GAS_URL || location.href, '_top'); } catch (e) { location.reload(); } return; }
    location.replace(location.pathname + '?v=' + encodeURIComponent(REL.next) + location.hash);
  }
  async function checkRelease() {
    if (!BUILD || document.visibilityState !== 'visible') return;
    let v = '';
    try { const r = await fetch('version.txt?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) return; v = (await r.text()).trim(); } catch (e) { return; }
    if (!/^\d{8}[a-z]{0,3}$/.test(v) || v <= BUILD) return; // only ever move forward
    REL.next = v;
    let tried = ''; try { tried = sessionStorage.getItem('co.reloadFor') || ''; } catch (e) { /* ignore */ }
    // Never reload under someone's eyes (it loses their place): a small "Update ready" button waits in the header, and
    // the page updates by itself only after the tab has been in the background for 10 minutes.
    REL.ready = true; relPill();
    if (tried === v) return;
  }
  function relPill() {
    let b = document.getElementById('rel-pill'); if (!REL.ready) { if (b) b.hidden = true; return; }
    if (!b) { b = document.createElement('button'); b.id = 'rel-pill'; b.type = 'button'; b.className = 'rel-pill'; b.title = 'A newer version of the dashboard is ready. Reload when it suits you; nothing you are doing is lost.'; b.innerHTML = '<i aria-hidden="true"></i><span>Update ready</span>'; b.addEventListener('click', goLatest); const r = document.getElementById('btn-refresh'); if (r && r.parentElement) r.parentElement.insertBefore(b, r); else document.body.append(b); }
    b.hidden = false;
  }
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') hiddenAt = Date.now(); else if (REL.ready && hiddenAt && Date.now() - hiddenAt > 10 * 60 * 1000 && !busyNow()) goLatest(); });
  setInterval(checkRelease, 2 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkRelease(); });
  setTimeout(checkRelease, 20 * 1000);

  /* ================= Header, sync state and filters ================= */
  const PAGES = {
    mine: ['My work', 'Everything assigned to you this week or month, by status and date. Only you see your own list.'],
    today: ['Overview', () => 'What needs attention today.'],
    brands: ['Brands', 'Every brand at a glance, and the work waiting on clients.'],
    studio: ['Studio', 'The team\'s Hall of Fame: awards, last week\'s stars, everyone\'s characters and fresh work.'],
    whatsnew: ['What\'s new', 'Every update to the dashboard: what changed, what it does and how to use it.'],
    notes: ['Notes', 'Quick notes for the team: tag people with @ to share, assign them and set reminders.'],
    creatives: ['Creatives', 'Every creative in one place: preview, compare and share, with its task details.'],
    standup: ['Daily stand-up', 'One card per active designer: what is late, due today, in progress and up next.'],
    tasks: ['Tasks', 'Every task from both sheets. Click a row to open or edit it.'],
    team: ['Team', 'Workload, output and who is on the team.'],
    reports: ['Delivery reports', 'Completed work (delivered + rejected) by month, brand, designer and creative type.'],
    health: ['Data health', 'Rows that make tracking less reliable, and the connection to the sheets.'],
    issues: ['Errors & issues', 'Anything that failed or does not match, found automatically: what went wrong, where, and how to fix it.'],
    access: ['Access & activity', 'Who can use the dashboard, and every change they made.']
  };
  const curTab = () => { const t = dash.params().tab; return PAGES[t] && pageOk(t) ? t : pageOk('today') ? 'today' : 'mine'; };
  const greeting = () => { const h = CO.istHour(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
  const firstName = () => (A.user && A.user.name ? A.user.name.split(' ')[0] : '');
  dash.draw('page-title', (el) => { const t = curTab(); el.textContent = t === 'today' && firstName() ? greeting() + ', ' + firstName() : PAGES[t][0]; });
  // Workspace label lives in the header (not beside the logo): "Creative Ops · Team tracker / <page>".
  dash.draw('page-eyebrow', (el) => {
    const t = curTab(); el.replaceChildren();
    const chip = document.createElement('span'); chip.className = 'ws-chip'; const dot = document.createElement('i'); const sm = document.createElement('small'); sm.textContent = 'Team tracker'; chip.append(dot, 'Creative Ops', sm);
    el.append(chip);
    if (t === 'today' && firstName()) { const sep = document.createElement('span'); sep.className = 'ws-sep'; sep.textContent = '/'; const pg = document.createElement('span'); pg.className = 'ws-page'; pg.textContent = 'Overview'; el.append(sep, pg); }
  });
  dash.draw('top-av', (el) => { el.replaceChildren(); if (A.user) { const a = CO.av(A.user.name || A.user.email); a.title = (A.user.name || A.user.email) + (isOwner() ? '' : ' · ' + roleText(A.user)); el.append(a); } });
  dash.draw('page-sub', (el) => { const s = PAGES[curTab()][1]; el.textContent = typeof s === 'function' ? s() : s; });
  dash.draw('filter-count', (el) => { const n = fActive(dash.params()).length; el.textContent = n ? String(n) : ''; el.closest('button').classList.toggle('has-f', !!n); });
  dash.draw('me-card', (el) => {
    el.replaceChildren(); if (!A.user) return;
    const w = document.createElement('span'); w.className = 'su-who';
    const b = document.createElement('b'); b.textContent = A.user.name || A.user.email;
    w.append(b);
    // The owner sees just their name; everyone else also sees their role and email.
    if (!isOwner()) { const sm = document.createElement('small'); sm.textContent = roleText(A.user) + ' · ' + A.user.email; w.append(sm); } const avw = document.createElement('span'); avw.className = 'su-av'; avw.append(CO.av(myDesigner() || A.user.name || A.user.email, 'lg')); const pen = document.createElement('span'); pen.className = 'su-edit'; pen.setAttribute('aria-hidden', 'true'); pen.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 20l4-1 11-11-3-3L5 16zM14 6l3 3"/></svg>'; avw.append(pen); const hint = document.createElement('small'); hint.className = 'su-hint'; hint.textContent = 'Edit character'; w.append(hint); el.append(avw, w); el.title = 'Edit your character'; el.setAttribute('aria-label', 'Edit your character'); el.setAttribute('role', 'button'); el.tabIndex = 0;
  });
  dash.draw('today-date', (el) => { el.textContent = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); });
  dash.draw('sync-dot', (el) => { const has = S.tasks && S.tasks.length; el.className = 'co-sync-dot ' + (S.status === 'ok' || has ? (S.staleError ? 'warn' : 'ok') : S.status === 'error' ? 'bad' : S.status === 'loading' ? 'busy' : '') + (S.refreshing ? ' pulse' : ''); });
  // The header shows only the state ("Live"); the details are in a small card on hover or keyboard focus.
  const syncInfo = () => {
    if (S.status !== 'ok' && !(S.tasks && S.tasks.length)) return { short: S.status === 'loading' ? 'Loading' : S.status === 'error' ? 'Offline' : 'Not connected', rows: [] };
    const at = new Date(S.generatedAt || S.loadedAt), live = S.ver && S.ver !== '0';
    const ago = S.checkedAt || S.loadedAt ? Math.max(0, Math.round((Date.now() - (S.checkedAt > S.loadedAt ? S.checkedAt : S.loadedAt)) / 1000)) : null;
    // routine background checks keep "Live" (the dot pulses softly); only a real problem changes the word
    const short = S.cached ? 'Updating' : S.staleError ? 'Delayed' : live ? 'Live' : 'Connected';
    const rows = [['Data from', CO.istTime(at) + ' IST'], ['Last checked', ago == null ? '—' : ago < 5 ? 'just now' : ago < 120 ? ago + ' seconds ago' : Math.round(ago / 60) + ' minutes ago'], ['Checks', live ? 'every 30 seconds for sheet changes' : 'when you refresh']];
    if (S.cached) rows.push(['Showing', 'the copy saved on this device while fresh data loads']);
    if (S.staleError) rows.push(['Last refresh failed', S.staleError]);
    return { short, rows };
  };
  dash.draw('sync-text', (el) => { const i = syncInfo(); el.textContent = i.short; el.title = i.rows.map((r) => r[0] + ': ' + r[1]).join('\n'); });
  dash.draw('sync-detail', (el) => {
    const i = syncInfo(); el.replaceChildren();
    const h = document.createElement('b'); h.textContent = i.short === 'Live' ? 'Live sync is on' : i.short; el.append(h);
    const dl = document.createElement('dl'); i.rows.forEach(([k, v]) => { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; dl.append(dt, dd); }); el.append(dl);
  });
  dash.draw('me', (el) => { el.textContent = A.user ? (A.user.name || A.user.email) + (isOwner() ? '' : ' · ' + roleText(A.user)) : ''; el.title = A.user ? A.user.email : ''; });
  dash.draw('banner-title', (el) => { el.textContent = S.status === 'error' ? 'The sheets could not be loaded' : 'Connect the dashboard to your sheets'; });
  dash.draw('banner-text', (el) => { el.textContent = S.status === 'error' ? S.error : 'Paste the web app URL and key from the Apps Script set-up (see the README). They are kept in this browser only.'; });
  dash.draw('foot', (el) => {
    const src = S.sources || {};
    const parts = Object.keys(src).map((k) => (src[k].error ? '⚠ ' : '') + (src[k].file ? src[k].file + ' / ' + src[k].tab : k) + (src[k].rows ? ' (' + CO.num(src[k].rows.length) + ' rows)' : ''));
    el.textContent = parts.length ? 'Sources: ' + parts.join(' · ') : 'Data is read live from the Google Sheets through your Apps Script web app.';
  });
  dash.draw('integration', (el) => {
    el.replaceChildren();
    const h = S.health; if (!h || S.status !== 'ok') return;
    const row = (k, v, cls) => { const r = document.createElement('div'); r.className = 'row'; const a = document.createElement('span'); a.className = 'k'; a.textContent = k; const b = document.createElement('span'); if (cls) b.className = cls; b.textContent = v; r.append(a, b); el.append(r); };
    row('Connected as', h.runsAs || 'unknown');
    row('Edits by scripts and integrations', h.driveCheck ? 'Detected within 30 seconds' : 'Not detected until the 5-minute refresh: add the Drive permission (README, Live sync)', h.driveCheck ? 'good' : 'warn');
    row('Live change detection', h.liveTriggers ? 'On: sheet edits show here within about 30 seconds' : 'Off: run setup in Apps Script to turn it on (until then, changes arrive every 10 minutes)', h.liveTriggers ? 'good' : 'warn');
    const label = new Proxy({}, { get: (_, k) => { const s = (h.sources || {})[k]; return s && s.file ? s.file + ' / ' + (s.tab || 'first tab') : k; } });
    Object.keys(h.sources || {}).forEach((k) => {
      const s = h.sources[k];
      if (!s.ok) return row(label[k] || k, (s.optional ? 'Not loaded (optional): ' : 'Cannot open: ') + s.error, s.optional ? 'warn' : 'bad');
      row(label[k] || k, (s.canEdit ? 'can read and edit' : 'read only: dashboard edits to this sheet will fail') + ' (tab size ' + CO.num(s.rows) + ' rows)', s.canEdit ? 'good' : 'warn');
    });
  });
  dash.draw('sources-note', (el) => {
    const src = S.sources || {};
    const bad = Object.keys(src).filter((k) => src[k] && src[k].error);
    el.textContent = bad.length ? 'Not loaded: ' + bad.map((k) => k + ' (' + src[k].error + ')').join('; ') : '';
  });

  const count = (key) => (el) => {
    if (CO.notReady(el, 'text')) return;
    const rs = CO.rows(), m = CO.thisMonth();
    const n = key === 'open' ? rs.filter((r) => r.open).length
      : key === 'wip' ? rs.filter((r) => r.stage === 'WIP').length
      : key === 'delivered' ? CO.sumQty(rs.filter((r) => r.done && r.month === m))
      : rs.filter((r) => r.due === key).length;
    el.textContent = CO.num(n);
  };
  dash.draw('t-open', count('open'));
  dash.draw('t-overdue', count('overdue'));
  dash.draw('t-today', count('today'));
  dash.draw('t-wip', count('wip'));
  dash.draw('t-delivered', count('delivered'));

  const fill = (sel, allLabel, values, current) => { sel.replaceChildren(new Option(allLabel, ''), ...values.map((v) => new Option(v, v))); sel.value = current || ''; };
  dash.draw('f-designer', (sel) => {
    if (sel === document.activeElement) return;
    const a = CO.all(); if (!a) { sel.replaceChildren(new Option('All designers', '')); return; }
    const c = new Map(); a.forEach((r) => r.designers && r.designers.split(' + ').forEach((d) => { const n = CO.canon(d); c.set(n, (c.get(n) || 0) + 1); }));
    CO.team().byKey.forEach((m) => { if (!c.has(m.name)) c.set(m.name, 0); });
    const names = [...c].sort((x, y) => y[1] - x[1]).map((d) => d[0]);
    const groups = [['Active', names.filter((n) => CO.member(n).status === 'Active')], ['New, not on team list', names.filter((n) => CO.member(n).status === 'New')], ['Inactive', names.filter((n) => CO.member(n).status === 'Inactive')]];
    const kids = [new Option('All designers', ''), new Option('Unassigned', '__none')];
    groups.forEach(([lab, list]) => { if (!list.length) return; const g = document.createElement('optgroup'); g.label = lab; list.forEach((n) => g.append(new Option(n, n))); kids.push(g); });
    sel.replaceChildren(...kids); sel.value = dash.params().designer || '';
  });
  dash.draw('f-brand', (sel) => {
    if (sel === document.activeElement) return;
    const a = CO.all(); if (!a) { sel.replaceChildren(new Option('All brands', '')); return; }
    fill(sel, 'All brands', [...new Set(a.map((r) => r.brand))].sort((x, y) => x.localeCompare(y)), dash.params().brand);
  });
  dash.draw('f-type', (sel) => {
    if (sel === document.activeElement) return;
    const a = CO.all(); if (!a) { sel.replaceChildren(new Option('All types', '')); return; }
    fill(sel, 'All types', d3.rollups(a, (v) => v.length, (r) => r.type).sort((x, y) => y[1] - x[1]).map((d) => d[0]), dash.params().type);
  });

  /* ================= Today ================= */
  const tiles = {
    open: (rs) => rs.filter((r) => r.open),
    wip: (rs) => rs.filter((r) => r.stage === 'WIP'),
    overdue: (rs) => rs.filter((r) => r.due === 'overdue'),
    today: (rs) => rs.filter((r) => r.due === 'today'),
    review: (rs) => rs.filter((r) => r.shared),
    delivered: (rs) => rs.filter((r) => r.done && r.month === CO.thisMonth())
  };
  /* Numbers count up to their new value when they change. */
  const countTo = (el, n) => {
    const from = el.__n == null ? 0 : el.__n; el.__n = n;
    if (REDUCED || from === n) { el.textContent = CO.num(n); return; }
    const t0 = performance.now(), dur = 700;
    const step = (t) => { const k = Math.min(1, (t - t0) / dur); el.textContent = CO.num(from + (n - from) * ease(k)); if (k < 1 && el.__n === n) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };
  dash.draw('kpi', (el) => {
    if (CO.notReady(el, 'text')) { el.__n = null; return; }
    const list = tiles[el.dataset.kpi](CO.rows());
    countTo(el, el.dataset.kpi === 'delivered' ? CO.sumQty(list) : list.length);
  });
  dash.draw('kpi-sub', (el) => {
    if (CO.notReady(el, 'text')) return;
    const rs = CO.rows(), k = el.dataset.kpi, list = tiles[k](rs);
    el.replaceChildren();
    // Point-in-time numbers compare with the daily snapshot (about a week back) the web app keeps: fewer is better.
    const hist = (key) => {
      const p = dash.params(); if (p.src || p.designer || p.brand || p.type) return null;
      const t = CO.today(), want = CO.addDays(t, -7);
      const past = (HS.days || []).filter((d) => d.date < t && d[key] != null).sort((a, b) => (Math.abs(CO.diffDays(a.date, want)) - Math.abs(CO.diffDays(b.date, want))));
      return past[0] || null;
    };
    const cmp = (now, key, better) => { const h = hist(key); if (!h) return; const line = document.createElement('span'); line.className = 'kpi-cmp'; line.append(CO.delta(now, h[key], better), ' vs ' + CO.fmtDate(h.date)); el.append(document.createElement('br'), line); };
    if (k === 'open') { const n = rs.filter((r) => r.due === 'noeta').length; el.textContent = CO.num(CO.sumQty(list)) + ' creatives' + (n ? ' · ' + n + ' without ETA' : ''); cmp(list.length, 'open', 'down'); }
    else if (k === 'wip') { el.textContent = rs.filter((r) => r.stage === 'To be picked').length + ' to be picked (TBP)'; }
    else if (k === 'overdue') { if (!list.length) el.textContent = 'Nothing late'; else { const worst = Math.max(...list.map((r) => CO.diffDays(r.eta, CO.today()))); el.textContent = 'Oldest ' + worst + (worst === 1 ? ' day' : ' days') + ' late'; } cmp(list.length, 'overdue', 'down'); }
    else if (k === 'today') { el.textContent = rs.filter((r) => r.due === 'week').length + ' more in the next 7 days'; }
    else if (k === 'review') { const t0 = CO.today(), ds = list.map((r) => r.eta && r.eta < t0 ? CO.diffDays(r.eta, t0) : 0).sort((a, b) => a - b); el.textContent = ds.length ? 'Typical wait ' + ds[Math.floor((ds.length - 1) / 2)] + 'd · ' + ds.filter((d) => d > 14).length + ' over 14 days' : 'Nothing with clients'; cmp(list.length, 'review', 'none'); }
    else if (k === 'delivered') {
      const m = CO.thisMonth(), pm = CO.prevMonth(m), pto = CO.sameWorkdaysEnd(m + '-01', CO.today(), pm + '-01', CO.monthEnd(pm));
      const prevSame = CO.sumQty(rs.filter((r) => r.done && r.ddate && r.ddate >= pm + '-01' && r.ddate <= pto));
      const wd = CO.workdays(m + '-01', CO.today());
      el.append(CO.delta(CO.sumQty(list), prevSame, 'up'), ' vs the first ' + wd + ' working days of ' + CO.fmtMonth(pm).split(' ')[0]);
      el.title = 'Working days are Monday to Friday. ' + wd + ' have passed this month; ' + CO.fmtMonth(pm, true) + ' is counted from the 1st to ' + CO.fmtDate(pto) + ', its ' + wd + 'th working day.';
      // Completed = approved (DONE) + rejected; say how many of each.
      const rej = CO.sumQty(list.filter((r) => r.stage === 'Rejected'));
      const sp = document.createElement('span'); sp.className = 'kpi-split'; sp.textContent = CO.num(CO.sumQty(list) - rej) + ' approved · ' + CO.num(rej) + ' rejected'; el.append(sp);
    }
  });
  const whenChip = (r) => { const s = document.createElement('span'); const d = r.eta ? CO.diffDays(CO.today(), r.eta) : null; s.className = 'when' + (d == null ? '' : d < 0 ? ' bad' : d <= 1 ? ' warn' : ''); s.textContent = d == null ? (r.eta_bad ? 'Check ETA' : 'No ETA') : d < 0 ? (-d) + 'd late' : d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : CO.fmtDate(r.eta); s.title = r.eta ? 'Design ETA ' + CO.fmtDate(r.eta, true) : r.eta_bad ? 'The sheet says ETA ' + CO.fmtDate(r.eta_bad, true) + ', before the request date ' + CO.fmtDate(r.req, true) + ': please correct the ETA' : 'No Design ETA'; return s; };
  const cells = (tr, r, cols) => {
    tr.dataset.uid = r.uid; tr.classList.add('click');
    for (const c of cols) {
      if (c === 'when') CO.td(tr, whenChip(r), 'co-nowrap');
      else if (c === 'task') CO.td(tr, CO.task(r));
      else if (c === 'who') CO.td(tr, CO.who(r));
      else if (c === 'id') CO.td(tr, r.id || '—', 'co-id');
      else if (c === 'topic') CO.td(tr, CO.topic(r), 'co-topic');
      else if (c === 'stage') CO.td(tr, CO.chip(r, true));
      else if (c === 'eta') CO.td(tr, CO.fmtDate(r.eta), 'co-nowrap');
      else if (c === 'qty') CO.td(tr, String(r.qty), 'n');
      else if (c === 'designers') CO.td(tr, r.designers || 'Unassigned', r.designers ? 'co-nowrap' : 'co-muted co-nowrap');
      else if (c === 'links') CO.td(tr, CO.links(r), 'co-hide-lg');
      else if (c === 'source') CO.td(tr, CO.srcTag(r));
      else CO.td(tr, r[c], 'co-nowrap');
    }
  };
  /* Needs attention: a composition bar and filter chips (all, overdue, due today, tomorrow, changes requested),
     then one compact row per task with a severity rail, the designer and how late or soon it is. */
  // Empty results caused by the page filters say so, with one click to clear them.
  const filterNote = () => { const p = dash.params(); return [p.src ? CO.cls(p.src) : '', p.designer === '__none' ? 'Unassigned' : p.designer, p.brand, p.type].filter(Boolean).join(', '); };
  const clearBtn = () => { const b = document.createElement('button'); b.type = 'button'; b.className = 'co-btn'; b.textContent = 'Clear filters'; b.addEventListener('click', () => dash.setParams({ src: '', designer: '', brand: '', type: '' })); return b; };
  const NA = { f: LS.get('co.naf', 'all'), all: false, min: LS.get('co.namin', '') === '1' };
  dash.draw('attn', (el) => {
    if (window.CO_SQ) window.CO_SQ.load(); // the shared work order (at most once a minute)
    if (CO.notReady(el, 'box')) return;
    const t = CO.today(), tm = CO.addDays(t, 1);
    const cat = (r) => r.due === 'overdue' ? 'late' : r.due === 'today' ? 'today' : (r.open && r.eta === tm) ? 'tomorrow' : 'changes';
    const rows = CO.rows().filter((r) => !r.private && (r.due === 'overdue' || r.due === 'today' || (r.open && r.eta === tm) || r.stage === 'Changes requested'))
      .sort((a, b) => (a.eta || '9999').localeCompare(b.eta || '9999') || (window.CO_SQ ? CO_SQ.rank(a) - CO_SQ.rank(b) : 0) || (a.priority || 'P9').localeCompare(b.priority || 'P9'));
    const F = [['all', 'All', () => true], ['late', 'Overdue', (r) => r.due === 'overdue'], ['today', 'Today', (r) => r.due === 'today'], ['tomorrow', 'Tomorrow', (r) => r.open && r.eta === tm], ['changes', 'Changes', (r) => r.stage === 'Changes requested']];
    if (!F.some((f) => f[0] === NA.f)) NA.f = 'all';
    const prevF = el._f; el._f = NA.f; const animate = prevF !== NA.f || !el._drawn; el._drawn = true;
    el.replaceChildren();
    const head = document.createElement('div'); head.className = 'na-head';
    const hl = document.createElement('div'); const h2 = document.createElement('h2'); h2.className = 'co-h2'; h2.textContent = 'Needs attention'; const cnt = document.createElement('span'); cnt.className = 'na-count' + (rows.length ? '' : ' ok'); cnt.textContent = rows.length; h2.append(cnt);
    const note = document.createElement('p'); note.className = 'co-note'; const fl = filterNote(); note.textContent = rows.length ? 'Oldest deadline first. Click a task to open it.' + (fl ? ' Filtered: ' + fl + '.' : '') : fl ? 'Nothing for ' + fl + '.' : 'Nothing overdue, due soon or waiting on changes.'; hl.append(h2, note);
    const go = document.createElement('button'); go.type = 'button'; go.className = 'co-link'; go.textContent = 'All overdue'; go.classList.add('na-go'); go.dataset.goTasks = 'overdue'; go.addEventListener('click', () => CO.goTasks('overdue'));
    // Minimise / expand: minimised, the card is one line with the counts and the column beside it reflows under it.
    const tog = document.createElement('button'); tog.type = 'button'; tog.className = 'na-tog'; tog.setAttribute('aria-expanded', String(!NA.min)); tog.setAttribute('aria-controls', 'na-body');
    tog.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'; tog.append(Object.assign(document.createElement('span'), { textContent: NA.min ? 'Expand' : 'Minimise' }));
    tog.title = NA.min ? 'Show the list' : 'Minimise to one line';
    tog.addEventListener('click', () => { flip(() => { NA.min = !NA.min; LS.set('co.namin', NA.min ? '1' : ''); el._drawn = false; dash.draw('attn'); }); const t2 = el.querySelector('.na-tog'); if (t2) t2.focus(); });
    const acts = document.createElement('div'); acts.className = 'na-acts'; acts.append(go, tog);
    head.append(hl, acts); el.append(head);
    el.classList.toggle('collapsed', NA.min); const grid = el.closest('.ov-grid'); if (grid) { grid.classList.toggle('na-min', NA.min); if (NA.min) grid.classList.remove('na-short'); requestAnimationFrame(naFit); }
    if (NA.min) {
      if (rows.length) {
        const parts = [[rows.filter((r) => r.due === 'overdue').length, 'overdue'], [rows.filter((r) => r.due === 'today').length, 'due today'], [rows.filter((r) => r.open && r.eta === tm).length, 'due tomorrow'], [rows.filter((r) => r.stage === 'Changes requested').length, 'changes requested']].filter((x) => x[0]);
        note.replaceChildren(); parts.forEach(([n2, l2], i) => { const b2 = document.createElement('b'); b2.textContent = n2; note.append(i ? ' · ' : '', b2, ' ' + l2); });
      }
      return;
    }
    if (!rows.length) { const ok = document.createElement('div'); ok.className = 'na-clear'; ok.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>'; const p = document.createElement('p'); p.textContent = fl ? 'Nothing needs attention with these filters.' : 'The team is on schedule.'; ok.append(p); if (fl) ok.append(clearBtn()); el.append(ok); return; }
    // composition bar (each task counted once, by its most urgent reason)
    const comp = { late: 0, today: 0, tomorrow: 0, changes: 0 }; rows.forEach((r) => comp[cat(r)]++);
    const bar = document.createElement('div'); bar.className = 'na-bar'; bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', Object.entries(comp).filter((x) => x[1]).map(([k, v]) => v + ' ' + k).join(', '));
    Object.entries(comp).forEach(([k, v]) => { if (!v) return; const seg = document.createElement('i'); seg.className = 'k-' + k; seg.style.flexGrow = '0'; seg.title = v + ' ' + ({ late: 'overdue', today: 'due today', tomorrow: 'due tomorrow', changes: 'changes requested' })[k]; bar.append(seg); requestAnimationFrame(() => requestAnimationFrame(() => { seg.style.flexGrow = String(v); })); });
    if (!animate) bar.querySelectorAll('i').forEach((i) => { i.style.transition = 'none'; });
    if (Object.values(comp).filter(Boolean).length > 1) el.append(bar);
    // filter chips
    const chips = document.createElement('div'); chips.className = 'na-chips'; chips.setAttribute('role', 'tablist'); chips.setAttribute('aria-label', 'Filter');
    F.forEach(([k, l, fn]) => {
      const c = rows.filter(fn).length; if (k !== 'all' && !c) return;
      const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'tab'); b.className = 'na-chip k-' + k; b.setAttribute('aria-selected', String(NA.f === k));
      const i = document.createElement('i'); const n = document.createElement('b'); n.textContent = c; b.append(i, l, n);
      b.addEventListener('click', () => { NA.f = k; NA.all = false; LS.set('co.naf', k); dash.draw('attn'); });
      chips.append(b);
    });
    const goM = document.createElement('button'); goM.type = 'button'; goM.className = 'na-chip na-go-m'; goM.textContent = 'All overdue ↗'; goM.addEventListener('click', () => CO.goTasks('overdue')); chips.append(goM);
    el.append(chips);
    const fn = (F.find((f) => f[0] === NA.f) || F[0])[2];
    const list = rows.filter(fn), LIM = matchMedia('(max-width: 640px)').matches ? 8 : 40;
    const ul = document.createElement('ul'); ul.className = 'na-list'; ul.id = 'na-body';
    (NA.all ? list : list.slice(0, LIM)).forEach((r, i) => {
      const k = cat(r), li = document.createElement('li'); li.className = 'na-row k-' + k + (animate ? ' in' : ''); li.style.setProperty('--i', Math.min(i, 12)); li.dataset.uid = r.uid; li.tabIndex = 0;
      const rail = document.createElement('i'); rail.className = 'na-rail';
      const main = document.createElement('div'); main.className = 'na-main';
      const t1 = document.createElement('span'); t1.className = 'na-t'; const bb = document.createElement('b'); bb.textContent = r.brand; t1.append(bb, ' ' + CO.topicText(r)); t1.title = r.brand + ' · ' + CO.topicText(r);
      const m = document.createElement('span'); m.className = 'na-m';
      const id = document.createElement('span'); id.className = 'co-id'; id.textContent = r.id || 'no ID';
      const st = document.createElement('span'); st.className = 'na-st' + (r.stage === 'Changes requested' ? ' ch' : ''); st.textContent = r.stage;
      m.append(id, r.type + (r.qty > 1 ? ' ×' + r.qty : ''), CO.srcTag(r), st);
      if (/^P[01]$/.test(r.priority || '')) { const p = document.createElement('span'); p.className = 'pri'; p.textContent = r.priority; m.append(p); }
      main.append(t1, m);
      const who = document.createElement('span'); who.className = 'na-who'; const nm = r.list.length ? r.list : ['Unassigned'];
      nm.slice(0, 2).forEach((x) => who.append(CO.av(x))); who.title = r.list.join(', ') || 'Unassigned';
      const wn = document.createElement('span'); wn.className = 'na-wn'; wn.textContent = r.list.length ? r.list[0].split(' ')[0] + (r.list.length > 1 ? ' +' + (r.list.length - 1) : '') : 'Unassigned'; who.append(wn);
      const d = r.eta ? CO.diffDays(t, r.eta) : null;
      const when = document.createElement('span'); when.className = 'na-when k-' + k; when.textContent = d == null ? (r.eta_bad ? 'Check ETA' : 'No ETA') : d < 0 ? (-d) + 'd late' : d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : CO.fmtDate(r.eta); when.title = r.eta ? 'Design ETA ' + CO.fmtDate(r.eta, true) : r.eta_bad ? 'The sheet says ETA ' + CO.fmtDate(r.eta_bad, true) + ', before the request date ' + CO.fmtDate(r.req, true) + ': please correct the ETA' : 'No Design ETA';
      const lk = CO.links(r); lk.classList.add('na-links'); if (lk.textContent === '—') lk.hidden = true;
      li.append(rail, main, lk, who, when); ul.append(li);
    });
    el.append(ul);
    if (list.length > LIM) {
      const more = document.createElement('button'); more.type = 'button'; more.className = 'na-more'; more.textContent = NA.all ? 'Show fewer' : 'Show all ' + list.length;
      more.addEventListener('click', () => { NA.all = !NA.all; dash.draw('attn'); }); const li = document.createElement('li'); li.className = 'na-more-li'; li.append(more); ul.append(li);
    }
  });
  dash.draw('upcoming', (tb) => {
    if (CO.notReady(tb, 'table')) return;
    tb.replaceChildren();
    const t = CO.today(), lim = CO.addDays(t, 14);
    // Dated work only: open tasks with no ETA are one click away (link in the card header), not 40 rows of noise.
    const list = CO.rows().filter((r) => r.open && r.eta && r.eta > t && r.eta <= lim).sort((a, b) => a.eta.localeCompare(b.eta) || (window.CO_SQ ? CO_SQ.rank(a) - CO_SQ.rank(b) : 0) || (a.priority || 'P9').localeCompare(b.priority || 'P9'));
    if (!list.length) {
      // Nothing dated in the next two weeks: show the open work that has no ETA yet (it needs a date), oldest request first.
      const noEta = CO.rows().filter((r) => r.due === 'noeta').sort((a, b) => (a.req || '9999').localeCompare(b.req || '9999'));
      CO.emptyRow(tb, 4, noEta.length ? 'Nothing due in the next two weeks. Open work with no ETA, oldest request first:' : 'No open work due in the next two weeks.');
      noEta.slice(0, 5).forEach((r) => {
        const tr = tb.insertRow(); tr.className = 'click up-mini'; tr.dataset.uid = r.uid; const td = tr.insertCell(); td.colSpan = 4;
        const row = document.createElement('div'); row.className = 'up-row';
        const chip = document.createElement('span'); chip.className = 'up-chip'; chip.textContent = 'No ETA';
        const tx = document.createElement('span'); tx.className = 'up-t'; const b = document.createElement('b'); b.textContent = r.brand; tx.append(b, ' · ' + CO.topicText(r)); tx.title = (r.id ? r.id + ' · ' : '') + r.brand + ' · ' + CO.topicText(r);
        const who = document.createElement('span'); who.className = 'up-who'; who.textContent = r.list.length ? r.list.join(', ') : 'Unassigned';
        row.append(chip, tx, who); td.append(row);
      });
      return;
    }
    list.forEach((r) => cells(tb.insertRow(), r, ['when', 'task', 'who', 'stage']));
  });
  dash.draw('upcoming-noeta', (el) => {
    if (CO.status() !== 'ok') { el.textContent = ''; return; }
    const n = CO.rows().filter((r) => r.due === 'noeta').length;
    el.textContent = n ? n + ' open with no ETA' : ''; el.hidden = !n;
  });
  /* Overview: work nobody has picked up yet. */
  dash.draw('unassigned', (el) => {
    if (CO.notReady(el, 'box')) return;
    el.replaceChildren();
    const open = CO.rows().filter((r) => r.open && !r.list.length);
    el.classList.toggle('accent-bad', open.length > 0); el.classList.toggle('accent-ok', !open.length);
    const head = document.createElement('div'); head.className = 'co-card-head';
    const hd = document.createElement('div'); const h = document.createElement('h2'); h.className = 'co-h2'; h.textContent = 'Unassigned'; const n = document.createElement('p'); n.className = 'co-note'; n.textContent = 'Open tasks with no designer yet.'; hd.append(h, n); head.append(hd);
    if (open.length) { const go = document.createElement('button'); go.type = 'button'; go.className = 'co-link'; go.textContent = 'Open queue'; go.addEventListener('click', () => CO.goTasks('open', { designer: '__none' })); head.append(go); }
    el.append(head); collapser(el, 'unassigned', 'Unassigned');
    if (!open.length) { const p = document.createElement('p'); p.className = 'su-free'; p.textContent = 'Every open task has a designer.'; el.append(p); return; }
    const late = open.filter((r) => r.due === 'overdue').length, noeta = open.filter((r) => r.due === 'noeta').length;
    const big = document.createElement('div'); big.className = 'uq-big';
    const b = document.createElement('b'); b.textContent = CO.num(CO.sumQty(open)); const sp = document.createElement('span');
    sp.textContent = (CO.sumQty(open) === 1 ? 'creative' : 'creatives') + ' waiting' + (late ? ' · ' : '') ; if (late) { const x = document.createElement('span'); x.className = 'bad'; x.textContent = late + ' overdue'; sp.append(x); } if (noeta) sp.append(' · ' + noeta + ' with no ETA');
    big.append(b, sp); el.append(big);
    const list = document.createElement('div'); list.className = 'uq-list'; list.dataset.fill = '1';
    open.slice().sort((a, b2) => (a.due === 'overdue' ? 0 : 1) - (b2.due === 'overdue' ? 0 : 1) || (a.eta || '9999').localeCompare(b2.eta || '9999') || String(a.req || '').localeCompare(String(b2.req || ''))).slice(0, 20).forEach((r, i) => {
      const row = document.createElement('div'); row.className = 'row click'; row.dataset.uid = r.uid; row.tabIndex = 0; if (i >= 5) row.hidden = true; // more show when the column has room
      row.append(CO.task(r), whenChip(r)); list.append(row);
    });
    el.append(list);
  });
  dash.draw('workload', (el) => {
    if (CO.notReady(el, 'box')) return;
    const m = new Map();
    const openRows = CO.rows().filter((r) => r.open);
    // Everyone holding open work is shown; an inactive person's work is labelled so it gets reassigned.
    openRows.forEach((r) => { r.list.forEach((d) => { if (EF.hidden(d)) return; const o = m.get(d) || { key: d, name: CO.isActive(d) ? d : d + ' (inactive, reassign)', overdue: 0, week: 0, later: 0 }; const q = r.qty || 1; if (r.due === 'overdue') o.overdue += q; else if (r.due === 'today' || r.due === 'week') o.week += q; else o.later += q; m.set(d, o); }); });
    const data = [...m.values()].map((d) => Object.assign(d, { total: d.overdue + d.week + d.later })).sort((a, b) => b.total - a.total);
    el.replaceChildren();
    if (!data.length) { const p = document.createElement('p'); p.className = 'co-note'; p.textContent = 'No open work assigned in this view.'; el.append(p); return; }
    const W = Math.max(280, el.clientWidth), rowH = 30, H = data.length * rowH + 24;
    const svg = d3.select(el).append('svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', 'Open creatives per designer: ' + data.map((d) => d.name + ' ' + d.total + (d.overdue ? ' (' + d.overdue + ' overdue)' : '')).join(', '));
    const meas = svg.append('text').attr('class', 'lbl').text(data.reduce((a, d) => d.name.length > a.length ? d.name : a, ''));
    const L = Math.min(W * 0.45, meas.node().getComputedTextLength() + 14); meas.remove();
    const x = d3.scaleLinear([0, d3.max(data, (d) => d.total)], [L, W - 34]);
    const y = d3.scaleBand(data.map((d) => d.name), [0, H - 24]).padding(0.42);
    const keys = [['overdue', 'var(--worse-fill)', 'Overdue'], ['week', 'var(--primary)', 'Due in 7 days'], ['later', 'var(--chart-later)', 'Later or no ETA']];
    const ticks = x.ticks(Math.max(2, Math.floor((W - L) / 70))).filter(Number.isInteger);
    svg.append('g').selectAll('line').data(ticks).join('line').attr('class', 'grid').attr('x1', x).attr('x2', x).attr('y1', 0).attr('y2', H - 24);
    svg.append('g').selectAll('text').data(ticks).join('text').attr('class', 'tick').attr('x', x).attr('y', H - 8).attr('text-anchor', 'middle').text((d) => d);
    const tipEl = CO.tip(el);
    const g = svg.append('g').selectAll('g').data(data).join('g').attr('class', 'bar')
      .on('click', (e, d) => CO.goTasks('open', { designer: d.key }))
      .on('mousemove', (e, d) => { tipEl.replaceChildren(); const k = document.createElement('div'); k.className = 'k'; k.textContent = d.name + ' · ' + d.total + ' open'; tipEl.append(k); keys.forEach(([key, c, lab]) => { const r = document.createElement('div'); const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = c; r.append(sw, lab + ': ' + d[key]); tipEl.append(r); }); const [px, py] = d3.pointer(e, el); CO.placeTip(tipEl, el, px, py); })
      .on('mouseleave', () => { tipEl.hidden = true; });
    g.append('text').attr('class', 'lbl').attr('x', L - 8).attr('y', (d) => y(d.name) + y.bandwidth() / 2).attr('dy', '0.35em').attr('text-anchor', 'end').text((d) => d.name);
    g.each(function (d) { let x0 = 0; const gg = d3.select(this); keys.forEach(([k, c]) => { if (!d[k]) return; gg.append('rect').attr('x', x(x0)).attr('y', y(d.name)).attr('width', Math.max(2, x(x0 + d[k]) - x(x0) - 2)).attr('height', y.bandwidth()).attr('rx', y.bandwidth() / 2).style('fill', c); x0 += d[k]; }); });
    // A full-width hit area per row, so the whole line is clickable, not just the bar.
    g.insert('rect', ':first-child').attr('class', 'hit').attr('x', 0).attr('width', W).attr('y', (d) => y(d.name) - y.step() * y.paddingInner() / 2).attr('height', y.step());
    g.append('text').attr('class', 'tick').attr('x', (d) => x(d.total) + 6).attr('y', (d) => y(d.name) + y.bandwidth() / 2).attr('dy', '0.35em').text((d) => d.total);
    g.classed('mk', true).on('mouseenter.dim', function () { el.classList.add('hovering'); d3.select(this).classed('on', true); }).on('mouseleave.dim', function () { el.classList.remove('hovering'); d3.select(this).classed('on', false); });
    if (freshSig(el, JSON.stringify(data.map((d) => [d.key, d.overdue, d.week, d.later])))) {
      g.selectAll('rect:not(.hit)').each(function () { const r = d3.select(this), w = +r.attr('width'), x0 = +r.attr('x'); r.attr('width', 0).attr('x', L).transition().duration(700).delay((d, i) => i * 40).ease(ease).attr('x', x0).attr('width', w); });
    }
  });
  dash.draw('pipeline', (el) => {
    if (CO.notReady(el, 'box')) return;
    const rs = CO.rows().filter((r) => !CO.CLOSED.has(r.stage));
    const base = [['To be picked', 'tbp'], ['WIP', 'wip'], ['Changes requested', 'changes'], ['Under review', 'underreview'], ['Shared', 'review'], ['No update', 'review'], ['Awaiting brief', 'awaiting'], ['Hold', 'hold']];
    const known = new Set(base.map((b) => b[0]));
    const other = [...new Set(rs.map((r) => r.stage).filter((s) => !known.has(s)))];
    const st = base.concat(other.map((s) => [s, 'active'])).map(([s, go]) => ({ s, go, c: CO.stageColor(s) || 'var(--chart-muted)', n: rs.filter((r) => r.stage === s).length })).filter((d) => d.n || known.has(d.s));
    const total = d3.sum(st, (d) => d.n), max = d3.max(st, (d) => d.n) || 1;
    el.replaceChildren();
    const box = document.createElement('div'); box.className = 'pipe';
    st.forEach((d) => {
      const b = document.createElement('button'); b.type = 'button'; b.title = d.s + ': ' + d.n + (total ? ' (' + Math.round(d.n / total * 100) + '%)' : '') + '. Click to list them.';
      const l = document.createElement('span'); l.className = 'l'; const i = document.createElement('i'); i.style.background = d.c; l.append(i, d.s);
      const tr = document.createElement('span'); tr.className = 'track'; const f = document.createElement('i'); f.style.width = (d.n / max * 100) + '%'; f.style.background = d.c; tr.append(f);
      const v = document.createElement('span'); v.className = 'v'; v.textContent = CO.num(d.n);
      b.append(l, tr, v); b.addEventListener('click', () => CO.goTasks(d.go)); box.append(b);
    });
    const t = document.createElement('div'); t.className = 'pipe-total'; t.append('Not yet delivered'); const tb = document.createElement('b'); tb.textContent = CO.num(total); t.append(tb);
    el.append(box, t);
  });
  /* Delivered tile: the last six months, current month (partial) as the end dot. */
  dash.draw('kpi-spark', (el) => {
    el.replaceChildren(); if (CO.status() !== 'ok') return;
    const m = CO.thisMonth(), ms = [-5, -4, -3, -2, -1, 0].map((k) => CO.addMonths(m, k));
    const rs = CO.rows().filter((r) => r.done && r.month);
    const v = ms.map((k) => CO.sumQty(rs.filter((r) => r.month === k)));
    const W = 72, H = 26, max = d3.max(v) || 1;
    const x = (i) => 2 + i * (W - 4) / (v.length - 1), y = (n) => H - 3 - n / max * (H - 6);
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', 'Delivered per month, last six months: ' + v.join(', '));
    svg.append('path').attr('d', d3.line().curve(d3.curveMonotoneX).x((d, i) => x(i)).y(y)(v)).attr('fill', 'none').attr('stroke', 'var(--spark)').attr('stroke-opacity', 0.45).attr('stroke-width', 2).attr('stroke-linejoin', 'round').attr('stroke-linecap', 'round');
    svg.append('circle').attr('cx', x(v.length - 1)).attr('cy', y(v[v.length - 1])).attr('r', 4).attr('fill', 'var(--spark)').attr('stroke', 'var(--panel)').attr('stroke-width', 2);
    el.title = ms.map((k, i) => CO.fmtMonth(k) + ': ' + v[i]).join(' · ');
  });


  /* ================= Time buckets for every time-based graph =================
     Each graph has its own Day / Week / Month / Quarter / Year / Custom control (remembered per browser).
     A bucket is keyed by its first day (ISO). Weeks run Monday to Sunday, quarters are calendar quarters, all in IST. */
  const weekStart = (iso) => { const d = new Date(iso + 'T00:00:00'); const k = (d.getDay() + 6) % 7; return CO.addDays(iso, -k); };
  const TB = (() => {
    const G = { day: { label: 'Day', noun: 'working day', n: 22 }, week: { label: 'Week', noun: 'week', n: 12 }, month: { label: 'Month', noun: 'month', n: 12 }, quarter: { label: 'Quarter', noun: 'quarter', n: 8 }, year: { label: 'Year', noun: 'year', n: 5 } };
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const key = (iso, g) => {
      // Day buckets are working days; anything dated on a Saturday or Sunday counts on the Friday before.
      if (g === 'day') { const w = new Date(iso + 'T00:00:00').getDay(); return w === 6 ? CO.addDays(iso, -1) : w === 0 ? CO.addDays(iso, -2) : iso; } if (g === 'week') return weekStart(iso);
      const y = iso.slice(0, 4), m = Number(iso.slice(5, 7));
      if (g === 'month') return iso.slice(0, 7) + '-01';
      if (g === 'quarter') return y + '-' + String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0') + '-01';
      return y + '-01-01';
    };
    const next = (k, g) => g === 'day' ? CO.addDays(k, new Date(k + 'T00:00:00').getDay() === 5 ? 3 : 1) : g === 'week' ? CO.addDays(k, 7) : CO.addMonths(k.slice(0, 7), g === 'month' ? 1 : g === 'quarter' ? 3 : 12) + '-01';
    const prev = (k, g) => g === 'day' ? CO.addDays(k, new Date(k + 'T00:00:00').getDay() === 1 ? -3 : -1) : g === 'week' ? CO.addDays(k, -7) : CO.addMonths(k.slice(0, 7), g === 'month' ? -1 : g === 'quarter' ? -3 : -12) + '-01';
    const end = (k, g) => CO.addDays(next(k, g), -1);
    const label = (k, g, long) => {
      const [y, m, d] = k.split('-').map(Number), yy = "'" + String(y).slice(2);
      if (g === 'day' || g === 'week') return (g === 'week' && long ? 'Week of ' : '') + d + ' ' + MON[m - 1] + (long ? ' ' + y : '');
      if (g === 'month') return long ? CO.fmtMonth(k.slice(0, 7), true) : MON[m - 1] + ' ' + yy;
      if (g === 'quarter') return 'Q' + ((m - 1) / 3 + 1) + (long ? ' ' + y : ' ' + yy);
      return String(y);
    };
    const curName = { day: 'Today', week: 'This week', month: 'This month', quarter: 'This quarter', year: 'This year' };
    const lastName = { day: 'the last working day', week: 'last week', month: 'last month', quarter: 'last quarter', year: 'last year' };
    const LS = (name) => 'co.gr.' + name;
    const state = (name, def) => { let s = null; try { s = JSON.parse(localStorage.getItem(LS(name)) || 'null'); } catch (e) { /* private mode */ } s = s && (G[s.g] || s.g === 'custom') ? s : { g: def }; s.def = def; return s; };
    const ST = {};
    const get = (name, def) => (ST[name] = ST[name] || state(name, def));
    const save = (name) => { try { localStorage.setItem(LS(name), JSON.stringify({ g: ST[name].g, from: ST[name].from, to: ST[name].to })); } catch (e) { /* ignore */ } };
    // For custom ranges, the grain follows the span: up to 45 days by day, 26 weeks by week, 3 years by month, else by quarter.
    const grainOf = (s) => {
      if (s.g !== 'custom') return s.g;
      const days = CO.diffDays(s.from, s.to) + 1;
      return days <= 45 ? 'day' : days <= 26 * 7 ? 'week' : days <= 3 * 366 ? 'month' : 'quarter';
    };
    const valid = (s) => s.g !== 'custom' || (s.from && s.to && s.from <= s.to);
    // Buckets to draw: the last N ending with the current one, or every bucket of a custom range.
    const buckets = (s, n) => {
      const g = grainOf(s), out = [];
      if (s.g === 'custom' && valid(s)) { for (let k = key(s.from, g); k <= s.to && out.length < 400; k = next(k, g)) out.push(k); return { g, keys: out, from: s.from, to: s.to < CO.today() ? s.to : CO.today() }; }
      let k = key(CO.today(), g); for (let i = 0; i < (n || G[g].n); i++) { out.unshift(k); k = prev(k, g); }
      return { g, keys: out, from: out[0], to: CO.today() };
    };
    // Sum delivered creatives per bucket; the current bucket is "so far".
    const sum = (rows, keys, g, from, to) => { const m = new Map(keys.map((k) => [k, 0])); rows.forEach((r) => { if (r.done && r.ddate && r.ddate >= from && r.ddate <= to) { const k = key(r.ddate, g); if (m.has(k)) m.set(k, m.get(k) + (r.qty || 1)); } }); return m; };
    // The window to compare a bucket with: the bucket before it, cut to the same number of elapsed days when the bucket is still running.
    // Running buckets are matched on working days elapsed (Mon–Fri), so a month 7 working days in is compared with the first 7 working days of the month before.
    const prevWindow = (k, g) => { const pk = prev(k, g), today = CO.today(); const running = end(k, g) >= today; return { from: pk, to: running ? (g === 'day' ? end(pk, g) : CO.sameWorkdaysEnd(k, today, pk, end(pk, g))) : end(pk, g), partial: running }; };
    const between = (rows, f, t) => CO.sumQty(rows.filter((r) => r.done && r.ddate && r.ddate >= f && r.ddate <= t));
    // Control: segmented buttons + custom dates. onChange redraws the graph.
    const control = (host, name, def, onChange, opts) => {
      const s = get(name, def); host.replaceChildren(); host.className = 'gr-ctl';
      const seg = document.createElement('div'); seg.className = 'seg small gr-seg'; seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Group by');
      const opt = (opts && opts.only) || ['day', 'week', 'month', 'quarter', 'year'];
      const custom = document.createElement('span'); custom.className = 'gr-custom';
      const f = Object.assign(document.createElement('input'), { type: 'date', className: 'co-input', value: s.from || CO.addDays(CO.today(), -29), min: '2020-01-01', max: CO.today() }); f.setAttribute('aria-label', 'From');
      const t = Object.assign(document.createElement('input'), { type: 'date', className: 'co-input', value: s.to || CO.today(), min: '2020-01-01', max: CO.today() }); t.setAttribute('aria-label', 'To');
      const dash2 = document.createElement('span'); dash2.textContent = 'to'; custom.append(f, dash2, t);
      const paint = () => { seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.g === s.g))); custom.hidden = s.g !== 'custom'; };
      [...opt, 'custom'].forEach((g) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.g = g; b.textContent = g === 'custom' ? 'Custom' : G[g].label; b.title = g === 'custom' ? 'Pick your own dates' : 'Show by ' + G[g].noun; b.addEventListener('click', () => { s.g = g; if (g === 'custom') { s.from = f.value; s.to = t.value; } save(name); paint(); onChange(); }); seg.append(b); });
      const upd = () => { if (f.value && t.value && f.value <= t.value) { s.from = f.value; s.to = t.value; save(name); onChange(); } };
      f.addEventListener('change', upd); t.addEventListener('change', upd);
      host.append(seg, custom); paint();
    };
    return { G, key, next, prev, end, label, curName, lastName, get, grainOf, buckets, sum, prevWindow, between, control, valid };
  })();
  document.querySelectorAll('[data-gr]').forEach((h) => TB.control(h, h.dataset.gr, h.dataset.grDefault || 'month', () => { (h.dataset.grDraw || '').split(' ').filter(Boolean).forEach((d) => dash.draw(d)); }));

  /* Overview: creatives delivered per day / week / month / quarter / year, with the average of the complete buckets. */
  const trendSeries = () => {
    const rs = CO.rows(); if (!rs) return null;
    const s = TB.get('trend', 'week'), b = TB.buckets(s), m = TB.sum(rs, b.keys, b.g, b.from, b.to);
    return { g: b.g, custom: s.g === 'custom', ser: b.keys.map((k) => ({ w: k, n: m.get(k), running: TB.end(k, b.g) >= CO.today() })) };
  };
  dash.draw('trend-note', (el) => {
    const s = TB.get('trend', 'week'), g = TB.grainOf(s);
    el.textContent = s.g === 'custom' ? 'Creatives completed per ' + TB.G[g].noun + ', ' + CO.fmtDate(s.from) + ' to ' + CO.fmtDate(s.to) + '. Hover for details.' : 'Creatives completed per ' + TB.G[g].noun + ', last ' + TB.G[g].n + ' ' + TB.G[g].noun + 's. Hover for details.';
  });
  dash.draw('trend-stat', (el) => {
    el.replaceChildren(); const T = CO.status() === 'ok' && trendSeries(); if (!T) return;
    const done = T.ser.filter((d) => !d.running); if (done.length < 2) return;
    // Compare complete buckets: the current one is still filling up.
    const a = done[done.length - 1], b = done[done.length - 2];
    const v = document.createElement('b'); v.textContent = CO.num(a.n);
    const lbl = T.custom ? TB.label(a.w, T.g, true) : TB.lastName[T.g];
    el.append(v, lbl + ' ', CO.delta(a.n, b.n, 'up'), ' vs the ' + TB.G[T.g].noun + ' before');
  });
  dash.draw('trend', (el) => {
    if (CO.notReady(el, 'box')) return;
    const T = trendSeries(), ser = T.ser, g = T.g; el.replaceChildren();
    if (ser.length < 2) { const p = document.createElement('p'); p.className = 'co-note'; p.textContent = 'Pick a range that covers at least two ' + TB.G[g].noun + 's.'; el.append(p); return; }
    // Taller when the card beside it (Top brands) is taller, so the two cards end together without blank space.
    let H = 230; { const card = el.closest('.co-card'), grid = card && card.parentElement, sib = grid && [...grid.children].find((c) => c !== card && c.classList.contains('co-card'));
      if (sib && getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length > 1) { const extra = sib.offsetHeight - card.offsetHeight; H = Math.max(230, Math.min(420, (el.offsetHeight || 230) + extra)); }
      if (sib && !el._ro) { let tm = 0; el._ro = new ResizeObserver(() => { clearTimeout(tm); tm = setTimeout(() => { const c2 = el.closest('.co-card'); if (Math.abs(sib.offsetHeight - c2.offsetHeight) > 12) { el._drawn = false; dash.draw('trend'); } }, 120); }); el._ro.observe(sib); } }
    const W = Math.max(300, el.clientWidth), mB = 26, mT = 16;
    const lastRunning = ser[ser.length - 1].running;
    const done = lastRunning ? ser.slice(0, -1) : ser, avg = d3.mean(done, (d) => d.n) || 0;
    const y = d3.scaleLinear([0, Math.max(4, d3.max(ser, (d) => d.n), avg) * 1.1], [H - mB, mT]).nice();
    const ticks = y.ticks(4);
    const svg = d3.select(el).append('svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', 'Creatives completed per ' + TB.G[g].noun + ': ' + ser.map((d) => TB.label(d.w, g) + ' ' + d.n).join(', '));
    const meas = svg.append('text').attr('class', 'tick').text(CO.num(d3.max(ticks))); const mL = meas.node().getComputedTextLength() + 12; meas.remove();
    const x = d3.scalePoint(ser.map((d) => d.w), [mL + 8, W - 14]);
    const defs = svg.append('defs'); const gr = defs.append('linearGradient').attr('id', 'trend-fill').attr('x1', 0).attr('x2', 0).attr('y1', 0).attr('y2', 1);
    gr.append('stop').attr('offset', '0%').style('stop-color', 'var(--bar)').style('stop-opacity', 0.32); gr.append('stop').attr('offset', '100%').style('stop-color', 'var(--bar)').style('stop-opacity', 0);
    svg.append('g').selectAll('line').data(ticks).join('line').attr('class', 'grid').attr('x1', mL).attr('x2', W - 4).attr('y1', y).attr('y2', y);
    svg.append('g').selectAll('text').data(ticks).join('text').attr('class', 'tick').attr('x', mL - 6).attr('y', y).attr('dy', '0.35em').attr('text-anchor', 'end').text((d) => CO.num(d));
    const every = Math.ceil(ser.length / Math.max(1, Math.floor((W - mL) / 64)));
    svg.append('g').selectAll('text').data(ser).join('text').attr('class', (d) => 'tick' + (d.running ? ' on' : '')).attr('x', (d) => x(d.w)).attr('y', H - 6).attr('text-anchor', 'middle').text((d, i) => d.running && !T.custom ? TB.curName[g] : (ser.length - 1 - i) % every === 0 ? TB.label(d.w, g) : '');
    svg.append('line').attr('class', 'ref').attr('x1', mL).attr('x2', W - 4).attr('y1', y(avg)).attr('y2', y(avg));
    svg.append('text').attr('class', 'ref-l').attr('x', mL + 6).attr('y', y(avg) - 6).text('avg ' + CO.num(Math.round(avg * 10) / 10) + ' / ' + TB.G[g].noun);
    const curve = d3.curveMonotoneX;
    const area = svg.append('path').datum(done).attr('class', 'area').attr('d', d3.area().curve(curve).x((d) => x(d.w)).y0(H - mB).y1((d) => y(d.n)));
    const line = svg.append('path').datum(done).attr('class', 'line').attr('d', d3.line().curve(curve).x((d) => x(d.w)).y((d) => y(d.n)));
    const prevW = done[done.length - 1];
    if (lastRunning) {
      // The running bucket is a faint continuation with a hollow dot, so an early-week dip never looks like a crash.
      const last = ser[ser.length - 1];
      // Not joined to the line: a part-week (or month) is not comparable with full ones, so it stands alone, labelled.
      svg.append('circle').attr('r', 4.5).attr('cx', x(last.w)).attr('cy', y(last.n)).style('fill', 'var(--panel)').style('stroke', 'var(--bar)').attr('stroke-width', 2).style('opacity', 0.8);
      const wd = Math.max(1, CO.workdays(last.w, CO.today()));
      svg.append('text').attr('class', 'ref-l').attr('x', x(last.w) - 8).attr('y', y(last.n) - 10).attr('text-anchor', 'end').text(CO.num(last.n) + ' so far (' + wd + ' working day' + (wd === 1 ? '' : 's') + ')');
    }
    const endDot = svg.append('circle').attr('class', 'dot').attr('r', 5).attr('cx', x(prevW.w)).attr('cy', y(prevW.n));
    if (freshSig(el, g + JSON.stringify(ser))) {
      const L = line.node().getTotalLength(); line.attr('stroke-dasharray', L + ' ' + L).attr('stroke-dashoffset', L).transition().duration(900).ease(ease).attr('stroke-dashoffset', 0).on('end', () => line.attr('stroke-dasharray', null));
      area.style('opacity', 0).transition().delay(250).duration(700).style('opacity', 1);
      endDot.attr('r', 0).transition().delay(800).duration(300).attr('r', 5);
    }
    const cross = svg.append('line').attr('class', 'cross').attr('y1', mT).attr('y2', H - mB).style('opacity', 0);
    const hov = svg.append('circle').attr('class', 'dot').attr('r', 5.5).style('opacity', 0);
    const tipEl = CO.tip(el);
    const ov = svg.append('rect').attr('x', mL).attr('y', 0).attr('width', W - mL).attr('height', H).style('fill', 'transparent');
    const show = (px) => {
      const step = x.step(), i = Math.max(0, Math.min(ser.length - 1, Math.round((px - x(ser[0].w)) / step))), d = ser[i];
      cross.attr('x1', x(d.w)).attr('x2', x(d.w)).style('opacity', 1); hov.attr('cx', x(d.w)).attr('cy', y(d.n)).style('opacity', 1);
      tipEl.replaceChildren(); const k = document.createElement('div'); k.className = 'k'; k.textContent = TB.label(d.w, g, true) + ' · ' + CO.num(d.n) + ' creatives' + (d.running ? ' so far' : ''); tipEl.append(k);
      if (i) { const pw = TB.prevWindow(d.w, g), pn = d.running ? TB.between(CO.rows(), pw.from, pw.to) : ser[i - 1].n; const r = document.createElement('div'); r.append(CO.delta(d.n, pn, 'up'), d.running ? (g === 'day' ? ' vs the working day before' : ' vs the same working days of the ' + TB.G[g].noun + ' before') : ' vs the ' + TB.G[g].noun + ' before'); tipEl.append(r); }
      if (g !== 'day') { const r2 = document.createElement('div'); r2.textContent = CO.fmtDate(d.w) + ' – ' + CO.fmtDate(TB.end(d.w, g)) + (d.running ? ' (so far)' : ''); r2.style.color = 'var(--muted)'; tipEl.append(r2); }
      CO.placeTip(tipEl, el, x(d.w) / W * el.clientWidth, y(d.n) / H * el.clientHeight);
    };
    ov.on('mousemove', (e) => show(d3.pointer(e, svg.node())[0])).on('mouseleave', () => { cross.style('opacity', 0); hov.style('opacity', 0); tipEl.hidden = true; })
      .on('touchstart', (e) => show(d3.pointer(e.touches[0], svg.node())[0]), { passive: true });
  });
  /* Overview: the brands with the most creatives delivered in the chosen period (today, this week … or custom),
     against the same elapsed days of the period before. Click one to filter the dashboard by it. */
  const brandWindow = () => {
    const s = TB.get('brands', 'month');
    if (s.g === 'custom' && TB.valid(s)) { const to = s.to < CO.today() ? s.to : CO.today(), len = CO.diffDays(s.from, to); return { from: s.from, to, pfrom: CO.addDays(s.from, -len - 1), pto: CO.addDays(s.from, -1), title: 'Top brands, ' + CO.fmtDate(s.from) + ' – ' + CO.fmtDate(to), cmp: 'the ' + (len + 1) + ' days before' }; }
    const g = s.g === 'custom' ? 'month' : s.g, k = TB.key(CO.today(), g), pw = TB.prevWindow(k, g);
    return { from: k, to: CO.today(), pfrom: pw.from, pto: pw.to, title: 'Top brands ' + TB.curName[g].toLowerCase(), cmp: g === 'day' ? 'the working day before' : 'the same working days of ' + TB.lastName[g] };
  };
  dash.draw('tb-title', (el) => { el.textContent = brandWindow().title; });
  dash.draw('top-brands', (el) => {
    if (CO.notReady(el, 'box')) return;
    const w = brandWindow(), del = CO.rows().filter((r) => r.done && r.ddate);
    const rs = del.filter((r) => r.ddate >= w.from && r.ddate <= w.to), prev = del.filter((r) => r.ddate >= w.pfrom && r.ddate <= w.pto);
    const top = d3.rollups(rs, (v) => CO.sumQty(v), (r) => r.brand).sort((a, b) => b[1] - a[1]).slice(0, 6);
    el.replaceChildren();
    if (!top.length) { const p = document.createElement('p'); p.className = 'co-note'; p.textContent = 'Nothing delivered in this period yet.'; el.append(p); return; }
    const max = top[0][1], box = document.createElement('div'); box.className = 'tb-list';
    const go = freshSig(el, w.from + JSON.stringify(top));
    top.forEach(([b, n], i) => {
      const bt = document.createElement('button'); bt.type = 'button'; bt.title = 'Filter the dashboard by ' + b;
      const rk = document.createElement('span'); rk.className = 'rk'; rk.textContent = String(i + 1).padStart(2, '0');
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = b;
      const v = document.createElement('span'); v.className = 'v'; v.textContent = CO.num(n);
      const pv = CO.sumQty(prev.filter((r) => r.brand === b)); v.title = CO.num(pv) + ' in ' + w.cmp;
      const dl = CO.delta(n, pv, 'up'); dl.classList.add('tb-dl'); dl.title += ' (vs ' + w.cmp + ')';
      const tr = document.createElement('span'); tr.className = 'tr'; const fi = document.createElement('i'); fi.style.width = go ? '0%' : (n / max * 100) + '%'; tr.append(fi);
      if (go) requestAnimationFrame(() => requestAnimationFrame(() => { fi.style.width = (n / max * 100) + '%'; }));
      bt.append(rk, nm, dl, v, tr); bt.addEventListener('click', () => dash.setParams({ brand: b })); box.append(bt);
    });
    el.append(box);
  });

  /* ================= Today: to-do and deliveries (Overview) ================= */
  const DY = { moves: [], at: 0, view: LS.get('co.dailyview', 'person'), open: new Set() };
  async function loadDaily(force) {
    if (A.mode !== 'auth' || !A.user || (!force && Date.now() - DY.at < 60 * 1000)) return;
    DY.at = Date.now();
    try { const b = await callApi({ action: 'daily' }); if (b.ok) { DY.moves = b.moves || []; dash.draw('tw'); } } catch (e) { /* older web app: ETA-based only */ }
  }
  setInterval(() => { if (document.visibilityState === 'visible') loadDaily(); }, 60 * 1000);
  const dailyBuckets = () => {
    const all = CO.rows() || [], t = CO.today();
    let next = CO.addDays(t, 1); while (!CO.isWorkday(next)) next = CO.addDays(next, 1);
    const lastTo = new Map(); DY.moves.slice().reverse().forEach((m) => lastTo.set(m.id, m));
    const deliveredLog = new Set(DY.moves.filter((m) => m.to === 'Delivered' || m.to === 'Rejected').map((m) => m.id));
    const startedLog = new Set(DY.moves.filter((m) => m.to === 'WIP').map((m) => m.id));
    const pick = all.filter((r) => (r.stage === 'To be picked' || r.stage === 'Changes requested') && r.eta && r.eta >= t && r.eta <= next);
    const wip = all.filter((r) => r.stage === 'WIP');
    const done = all.filter((r) => r.done && ((r.id && deliveredLog.has(r.id)) || r.ddate === t));
    const carried = all.filter((r) => r.due === 'overdue');
    return { pick, wip, done, carried, startedLog, deliveredLog };
  };
  /* Today widget (sidebar on desktop, top of the Overview on phones): a progress ring for the day, four tiles
     (pick up, in progress, delivered, carried forward) and the tasks behind the chosen tile. */
  const TW = { sel: LS.get('co.twsel', ''), open: LS.get('co.twopen', '0') === '1', pop: false };
  const TW_KINDS = [['pick', 'Pick up', 'To be picked or changes requested, due today or the next working day'], ['wip', 'In progress', 'WIP'], ['done', 'Completed', 'Completed today: status changed to DONE or REJECTED today (or Delivered On / ETA today)'], ['carried', 'Carried over', 'Open and past its ETA: the same tasks as the Overdue number']];
  const countUp = (node, to, from) => {
    if (from == null || from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) { node.textContent = CO.num(to); return; }
    const t0 = performance.now(), d = 450; const step = (t) => { const k = Math.min(1, (t - t0) / d), e = 1 - Math.pow(1 - k, 3); node.textContent = CO.num(Math.round(from + (to - from) * e)); if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step);
  };
  dash.draw('tw', (el) => {
    if (A.mode === 'auth' && !A.user) { el.replaceChildren(); return; }
    if (CO.status() !== 'ok') { if (!el.childElementCount) { el.classList.add('tw-loading'); el.innerHTML = '<span class="tw-sk"></span><span class="tw-sk"></span><span class="tw-sk"></span>'; } return; }
    el.classList.remove('tw-loading'); loadDaily();
    const b = dailyBuckets(), lists = { pick: b.pick, wip: b.wip, done: b.done, carried: b.carried };
    const n = (k) => lists[k].length;
    if (!TW.sel || !lists[TW.sel]) TW.sel = ['pick', 'wip', 'carried', 'done'].find((k) => n(k)) || 'pick';
    const planned = n('pick') + n('wip') + n('done'), pct = planned ? n('done') / planned : 0;
    const prev = el._prev || {}; const animList = el._sel !== TW.sel || !el.childElementCount; el._sel = TW.sel;
    el.replaceChildren();
    // head: ring + title + collapse
    const head = document.createElement('div'); head.className = 'tw-head';
    const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); ring.setAttribute('viewBox', '0 0 36 36'); ring.classList.add('tw-ring'); ring.setAttribute('aria-hidden', 'true');
    ring.innerHTML = '<circle cx="18" cy="18" r="15" class="tw-ring-bg"/><circle cx="18" cy="18" r="15" class="tw-ring-fg" pathLength="100" stroke-dasharray="100" stroke-dashoffset="' + (100 - (prev.pct != null ? prev.pct : 0) * 100) + '"/>';
    const fg = ring.querySelector('.tw-ring-fg'); requestAnimationFrame(() => requestAnimationFrame(() => fg.setAttribute('stroke-dashoffset', String(100 - pct * 100))));
    const rWrap = document.createElement('span'); rWrap.className = 'tw-ring-w'; const rN = document.createElement('b'); rN.textContent = Math.round(pct * 100) + '%'; rWrap.append(ring, rN);
    rWrap.title = n('done') + ' of ' + planned + ' delivered today (pick up + in progress + delivered)';
    const tt = document.createElement('div'); tt.className = 'tw-tt'; const h = document.createElement('b'); h.textContent = 'Today'; const sm = document.createElement('small'); sm.textContent = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'short' }); tt.append(h, sm);
    // In the sidebar the task list is a flyout beside it (TW.pop, not remembered); on phones it opens inline (TW.open).
    const side = el.classList.contains('tw-s'), isOpen = side ? TW.pop : TW.open;
    const tog = document.createElement('button'); tog.type = 'button'; tog.className = 'tw-tog'; tog.setAttribute('aria-expanded', String(isOpen)); tog.setAttribute('aria-label', isOpen ? 'Hide tasks' : 'Show tasks'); tog.innerHTML = side ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
    const setOpen = (v) => { if (side) TW.pop = v; else { TW.open = v; LS.set('co.twopen', v ? '1' : '0'); } };
    tog.addEventListener('click', (e) => { e.stopPropagation(); flip(() => { setOpen(!isOpen); dash.draw('tw'); }); });
    head.append(rWrap, tt, tog);
    // tiles
    const tiles = document.createElement('div'); tiles.className = 'tw-tiles'; tiles.setAttribute('role', 'tablist'); tiles.setAttribute('aria-label', 'Today');
    TW_KINDS.forEach(([k, l, tip]) => {
      const t = document.createElement('button'); t.type = 'button'; t.className = 'tw-tile k-' + k + (n(k) ? '' : ' zero'); t.setAttribute('role', 'tab'); t.setAttribute('aria-selected', String(TW.sel === k)); t.title = tip;
      const num = document.createElement('b'); const lab = document.createElement('span'); lab.textContent = l; t.append(num, lab); if (k === 'carried') { const sm2 = document.createElement('small'); sm2.className = 'tw-sub'; sm2.textContent = 'overdue'; t.append(sm2); }
      countUp(num, n(k), prev[k]);
      t.addEventListener('click', (e) => { e.stopPropagation(); if (TW.sel === k && isOpen) setOpen(false); else { TW.sel = k; setOpen(true); } LS.set('co.twsel', TW.sel); dash.draw('tw'); });
      tiles.append(t);
    });
    // list for the chosen tile
    const body = document.createElement('div'); body.className = 'tw-body' + (isOpen ? ' open' : '') + (side ? ' pop' : '');
    if (side && isOpen) {
      const k = TW_KINDS.find((x) => x[0] === TW.sel); const ph = document.createElement('div'); ph.className = 'tw-pop-h';
      const pt = document.createElement('b'); pt.textContent = k[1] + ' · ' + n(TW.sel); const ps = document.createElement('small'); ps.textContent = k[2];
      const px = document.createElement('button'); px.type = 'button'; px.className = 'tw-tog'; px.setAttribute('aria-label', 'Close'); px.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'; px.addEventListener('click', (e) => { e.stopPropagation(); TW.pop = false; dash.draw('tw'); });
      const pw = document.createElement('div'); pw.append(pt, ps); ph.append(pw, px); body.append(ph);
      if (!el._popWas) body.classList.add('enter');
      requestAnimationFrame(() => { const r = el.getBoundingClientRect(); body.style.left = (r.right + 12) + 'px'; body.style.bottom = Math.max(12, innerHeight - r.bottom) + 'px'; });
    }
    el._popWas = side && isOpen;
    const inner = document.createElement('div'); inner.className = 'tw-inner';
    const list = lists[TW.sel].filter((r) => !r.private).slice().sort((x, y) => (x.list[0] || '~').localeCompare(y.list[0] || '~') || (window.CO_SQ ? CO_SQ.rank(x) - CO_SQ.rank(y) : 0) || (x.eta || '').localeCompare(y.eta || ''));
    const ul = document.createElement('ul'); ul.className = 'tw-list'; ul.setAttribute('role', 'tabpanel');
    list.slice(0, 40).forEach((r, i) => {
      const li = document.createElement('li'); li.className = 'tw-item k-' + TW.sel + (animList ? ' in' : ''); li.style.setProperty('--i', Math.min(i, 10)); li.tabIndex = 0; li.dataset.twUid = r.uid;
      const who = r.list[0] || 'Unassigned'; const av = CO.av(who); av.title = r.list.join(', ') || 'Unassigned';
      const tx = document.createElement('span'); tx.className = 'tw-it';
      const t1 = document.createElement('span'); t1.className = 'tw-it1'; const bb = document.createElement('b'); bb.textContent = r.brand; t1.append(bb, ' ' + CO.topicText(r));
      const t2 = document.createElement('small'); t2.textContent = [who === 'Unassigned' ? 'Unassigned' : who.split(' ')[0], r.type, TW.sel === 'carried' ? CO.diffDays(r.eta, CO.today()) + 'd late' : TW.sel === 'done' ? (b.deliveredLog.has(r.id) ? 'done today' : 'ETA today') : r.eta ? (r.eta === CO.today() ? 'due today' : 'ETA ' + CO.fmtDate(r.eta)) : 'no ETA'].join(' · ');
      tx.append(t1, t2); li.append(av, tx); li.title = r.brand + ' · ' + CO.topicText(r) + (r.id ? ' (' + r.id + ')' : ''); ul.append(li);
    });
    if (list.length > 40) { const m = document.createElement('li'); m.className = 'tw-more'; m.textContent = '+' + (list.length - 40) + ' more in Tasks'; ul.append(m); }
    if (!list.length) { const m = document.createElement('li'); m.className = 'tw-empty'; const fl = filterNote(); m.textContent = (TW.sel === 'done' ? 'Nothing delivered yet today' : TW.sel === 'carried' ? 'Nothing carried over' : 'Nothing here right now') + (fl ? ' for ' + fl + '.' : '.'); if (fl) { m.append(document.createElement('br'), clearBtn()); } ul.append(m); }
    const foot = document.createElement('button'); foot.type = 'button'; foot.className = 'tw-foot'; foot.textContent = 'Open stand-up'; foot.addEventListener('click', () => dash.setParams({ tab: 'standup' }));
    inner.append(ul, foot); body.append(inner);
    el.append(head, tiles, body);
    el._prev = { pick: n('pick'), wip: n('wip'), done: n('done'), carried: n('carried'), pct };
  });
  // Close the sidebar flyout on Escape or a click outside it.
  document.addEventListener('pointerdown', (e) => { if (TW.pop && !e.target.closest('.tw-s') && !e.target.closest('dialog')) { TW.pop = false; dash.draw('tw'); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && TW.pop) { TW.pop = false; dash.draw('tw'); } });
  document.addEventListener('click', (e) => { const li = e.target.closest('[data-tw-uid]'); if (li && TW.pop) { TW.pop = false; dash.draw('tw'); } if (li) document.dispatchEvent(new CustomEvent('co-open-editor', { detail: li.dataset.twUid })); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-tw-uid]')) document.dispatchEvent(new CustomEvent('co-open-editor', { detail: e.target.dataset.twUid })); });

  /* ================= Shared task row (My work, Brands) ================= */
  const workRow = (r, opts) => {
    const o = opts || {}, t = CO.today(), d = r.eta ? CO.diffDays(t, r.eta) : null;
    const k = o.kind || (r.due === 'overdue' ? 'late' : r.due === 'today' ? 'today' : r.shared ? 'changes' : 'tomorrow');
    const li = document.createElement('li'); li.className = 'na-row k-' + k; li.dataset.uid = r.uid; li.tabIndex = 0;
    const rail = document.createElement('i'); rail.className = 'na-rail';
    const main = document.createElement('div'); main.className = 'na-main';
    const t1 = document.createElement('span'); t1.className = 'na-t'; const bb = document.createElement('b'); bb.textContent = r.brand; if (o.noBrand) t1.append(CO.topicText(r)); else t1.append(bb, ' ' + CO.topicText(r)); t1.title = r.brand + ' · ' + CO.topicText(r);
    const m = document.createElement('span'); m.className = 'na-m'; const id = document.createElement('span'); id.className = 'co-id'; id.textContent = r.id || 'no ID';
    m.append(id, r.type + (r.qty > 1 ? ' ×' + r.qty : ''), CO.srcTag(r)); if (!o.waiting) m.append(CO.chip(r, true));
    main.append(t1, m); li.append(rail, main);
    if (o.who !== false) { const w = document.createElement('span'); w.className = 'na-who'; (r.list.length ? r.list : ['Unassigned']).slice(0, 2).forEach((x) => w.append(CO.av(x))); const wn = document.createElement('span'); wn.className = 'na-wn'; wn.textContent = r.list.length ? r.list[0].split(' ')[0] + (r.list.length > 1 ? ' +' + (r.list.length - 1) : '') : 'Unassigned'; w.append(wn); li.append(w); }
    const when = document.createElement('span'); when.className = 'na-when k-' + k;
    if (o.waiting) { const wd = r.eta ? Math.max(0, CO.diffDays(r.eta, t)) : null; when.textContent = wd == null ? 'No date' : wd + 'd waiting'; when.title = r.eta ? 'Shared about ' + CO.fmtDate(r.eta, true) + ' (design ETA)' : ''; }
    else if (o.done) { when.textContent = r.ddate === t ? 'Today' : CO.fmtDate(r.ddate); when.title = r.date_basis === 'eta' ? 'Delivered ' + CO.fmtDate(r.ddate, true) + ' (Design ETA)' : 'No Design ETA: dated by request date'; }
    else { when.textContent = d == null ? (r.eta_bad ? 'Check ETA' : 'No ETA') : d < 0 ? (-d) + 'd late' : d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : CO.fmtDate(r.eta); when.title = r.eta ? 'Design ETA ' + CO.fmtDate(r.eta, true) : r.eta_bad ? 'The sheet says ETA ' + CO.fmtDate(r.eta_bad, true) + ', before the request date ' + CO.fmtDate(r.req, true) + ': please correct the ETA' : 'No Design ETA'; }
    li.append(when); return li;
  };
  const mondayOf = (iso) => { let d = iso; while (new Date(d + 'T00:00:00Z').getUTCDay() !== 1) d = CO.addDays(d, -1); return d; };
  const filterNote2 = () => { const p = dash.params(), u = fUsed(p.tab || 'today'); return [u.includes('src') && p.src ? CO.cls(p.src) : '', u.includes('designer') ? (p.designer === '__none' ? 'Unassigned' : p.designer) : '', u.includes('brand') ? p.brand : '', u.includes('type') ? p.type : ''].filter(Boolean).join(', '); };
  const clearBtn2 = () => { const b = document.createElement('button'); b.type = 'button'; b.className = 'co-btn'; b.textContent = 'Clear filters'; b.addEventListener('click', () => dash.setParams({ src: '', designer: '', brand: '', type: '' })); return b; };
  const card = (title, note, count) => { const c = document.createElement('section'); c.className = 'co-card'; const hd = document.createElement('div'); hd.className = 'na-head'; const l = document.createElement('div'); const h2 = document.createElement('h2'); h2.className = 'co-h2'; h2.textContent = title; if (count != null) { const n = document.createElement('span'); n.className = 'na-count' + (count ? '' : ' ok'); n.textContent = count; h2.append(n); } const p = document.createElement('p'); p.className = 'co-note'; p.textContent = note; l.append(h2, p); hd.append(l); c.append(hd); return c; };
  const emptyLine = (text) => { const p = document.createElement('p'); p.className = 'mw-empty'; p.textContent = text; return p; };

  /* ================= Overview: this month at a glance =================
     Extra numbers for the month and the team's workload, each defined in "How we count" (the same rules every page uses). */
  const OV_DEFS = [
    ['Open with designers', 'Tasks assigned to someone whose design status is To be picked (TBP), WIP, Changes requested or Under review. Counted once per task; the creatives figure adds the "No. of Creatives" column (1 when blank).'],
    ['Overdue', 'Open tasks whose Design ETA is before today (IST). Shared / with the client, Hold, Delivered, Rejected and Deprioritised are never overdue.'],
    ['Due today', 'Open tasks whose Design ETA is today (IST).'],
    ['WIP', 'Design status WIP. Changes requested is counted separately.'],
    ['Shared with client', 'Design status Shared (or No update): finished and with the client, waiting for approval. Not counted as late.'],
    ['Completed this month', 'Tasks whose design status is DONE (Delivered) with a delivery date in the current month (IST). The delivery date is the Delivered On column, else the Design ETA. Counted by creatives (No. of Creatives). Rejected and Deprioritised are not completed.'],
    ['Delivered this week', 'Same rule as Completed, with a delivery date from Monday of this week to today.'],
    ['Requested this month', 'Tasks whose request date (Req. Date) is in the current month, whatever their status.'],
    ['Waiting to be picked up', 'Assigned tasks not started yet: To be picked (TBP), plus Awaiting brief (content still being written). Unassigned work is shown separately.'],
    ['Unassigned', 'Open tasks with no designer / editor in the sheet.'],
    ['Creative link missing', 'Tasks Under review, Shared or Delivered this month with an empty Creative Link.'],
    ['Open File missing', 'Tasks delivered this month with an empty Open File (the editable source file).'],
    ['Rejected this month', 'Tasks marked REJECTED with a date in the current month.'],
    ['Both sheets', 'Every number combines the PAID (External) and Marketing (Internal) sheets, each task once. Rows without an ID or a date are left out and listed on Data health. The page filters (sheet, designer, brand, type) apply to every number.']
  ];
  function ovDefs() {
    let d = document.getElementById('ov-defs');
    if (!d) { d = document.createElement('dialog'); d.id = 'ov-defs'; d.className = 'co-dialog ov-defs'; d.setAttribute('aria-labelledby', 'ov-defs-t'); document.body.append(d); d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); }
    d.replaceChildren();
    const h = document.createElement('div'); h.className = 'ov-defs-h'; const t2 = document.createElement('h2'); t2.id = 'ov-defs-t'; t2.textContent = 'How we count'; const x = document.createElement('button'); x.type = 'button'; x.className = 'co-btn'; x.textContent = 'Close'; x.addEventListener('click', () => d.close()); h.append(t2, x);
    const dl = document.createElement('dl'); OV_DEFS.forEach(([k, v]) => { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; dl.append(dt, dd); });
    d.append(h, dl); d.showModal();
  }
  dash.draw('ov-month', (el) => {
    if (CO.notReady(el, 'box')) return;
    el.replaceChildren();
    const rs = CO.rows().filter((r) => !r.private), t = CO.today(), m0 = t.slice(0, 7) + '-01', wk = mondayOf(t);
    const inM = (d) => d && d >= m0 && d <= t;
    const delivered = (from) => rs.filter((r) => r.done && r.ddate && r.ddate >= from && r.ddate <= t);
    const M = [
      ['Requested this month', rs.filter((r) => inM(r.req)), 'tasks'],
      ['Delivered this week', delivered(wk), 'done', 'delivered-week'],
      ['Waiting to be picked up', rs.filter((r) => r.list.length && (r.stage === 'To be picked' || r.awaiting)), 'pick'],
      ['Unassigned', rs.filter((r) => (r.open || r.awaiting) && !r.list.length), 'warn'],
      ['Creative link missing', rs.filter((r) => !r.link && (r.review || r.shared || (r.done && inM(r.ddate)))), 'warn'],
      ['Open File missing', rs.filter((r) => r.done && inM(r.ddate) && !r.file), 'warn'],
      ['Rejected this month', rs.filter((r) => r.stage === 'Rejected' && inM(r.ddate || r.eta)), '']
    ];
    const head = document.createElement('div'); head.className = 'ov-m-h';
    const ht = document.createElement('div'); const h2 = document.createElement('h2'); h2.className = 'co-h2'; h2.textContent = 'This month at a glance'; const p = document.createElement('p'); p.className = 'co-note'; p.textContent = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', month: 'long', year: 'numeric' }) + ' · both sheets · tasks (creatives)'; ht.append(h2, p);
    const how = document.createElement('button'); how.type = 'button'; how.className = 'co-btn sm'; how.textContent = 'How we count'; how.addEventListener('click', ovDefs);
    head.append(ht, how); el.append(head);
    const grid = document.createElement('div'); grid.className = 'ov-m-grid';
    M.forEach(([label, list, tone]) => {
      const b = document.createElement('div'); b.className = 'ov-m-cell' + (tone ? ' t-' + tone : '') + (list.length ? '' : ' zero');
      const n = document.createElement('b'); n.textContent = CO.num(list.length); const q = CO.sumQty(list); if (q > list.length) { const sm = document.createElement('small'); sm.textContent = ' (' + CO.num(q) + ')'; n.append(sm); }
      const sp = document.createElement('span'); sp.textContent = label; b.title = (OV_DEFS.find((d) => d[0] === label) || [])[1] || '';
      b.append(n, sp); grid.append(b);
    });
    el.append(grid);
  });

  /* ================= My work =================
     One person's day: overdue and due today first, then what is next, what is with the client and what they delivered
     this week. Team members land here; admins can view any team member. */
  const MW = { per: LS.get('co.mwper3', 'today'), st: LS.get('co.mwst', 'all'), cst: LS.get('co.mwcst', '') };
  dash.draw('mine', (el) => {
    if (window.CO_SQ) window.CO_SQ.load(); // the shared work order (at most once a minute)
    if (A.mode !== 'auth' || !A.user) { el.replaceChildren(); return; }
    if (CO.notReady(el, 'box')) return;
    el.replaceChildren();
    const fn = String(A.user.name || '').toLowerCase().split(' ')[0];
    const admin = perm('load'), mine = myDesigner() || CT.writers().find((w) => w.toLowerCase().split(' ')[0] === fn) || null; // content writers not on the team list (Gul)
    const people = (S.team || []).filter((m) => m.status !== 'Inactive' && !EF.hidden(m.name)).map((m) => m.name).concat(CT.writers().filter((w) => !(S.team || []).some((m) => m.name === w))).sort((a, b) => a.localeCompare(b));
    // My work is always the signed-in person's own work first; "View as" (owner and managers) is a deliberate switch.
    if (mine && !people.includes(mine)) people.unshift(mine);
    const who = mine;
    const head = document.createElement('section'); head.className = 'co-card mw-head';
    if (!who) {
      const p = document.createElement('p'); p.className = 'co-note'; p.textContent = 'Your name (' + (A.user.name || A.user.email) + ') is not on the team list, so there is no personal view yet. Ask the admin to add it, or to add this spelling under "Also written as" in the team sheet.';
      head.append(p); el.append(head); return;
    }
    const all = CO.rows().filter((r) => r.list.includes(who));
    const t = CO.today(), wk = mondayOf(t);
    const open = all.filter((r) => r.open);
    const waiting = all.filter((r) => r.shared).sort((a, b) => (a.eta || '9999').localeCompare(b.eta || '9999'));
    const done = all.filter((r) => r.done && r.ddate && r.ddate >= wk && r.ddate <= t).sort((a, b) => b.ddate.localeCompare(a.ddate));
    // header: who, role, load; admins pick the person
    const id = document.createElement('div'); id.className = 'mw-id'; const av = CO.av(who); av.classList.add('lg');
    const nm = document.createElement('div'); const h2 = document.createElement('h2'); h2.className = 'co-h2'; h2.textContent = who === mine ? 'Your work, ' + who.split(' ')[0] : who; const rl = document.createElement('p'); rl.className = 'co-note';
    const L = EF.load(who), rTxt = String(EF.role(who) || '').replace(/\s*\(not shown\)\s*/i, '').trim(); rl.textContent = [who === mine && isOwner() ? '' : rTxt || 'Role not set', open.length ? open.length + ' open' : 'nothing open', L.hours ? 'about ' + (L.days < 1 ? Math.round(L.hours) + ' h' : L.days.toFixed(1) + ' working days') + ' of work' + (L.content && !open.length ? ' (content writing)' : '') : ''].filter(Boolean).join(' · ');
    nm.append(h2, rl); id.append(av, nm); head.append(id);
    // Everything assigned to this person in the chosen period, by status, then grouped by date (Design ETA).
    // Today (default) matches Stand-up: everything assigned with today's Design ETA, whatever its status (content still
    // pending included), plus open or waiting-on-content work that is overdue. Week and month: by Design ETA in the period.
    const per = MW.per === 'month' ? 'month' : MW.per === 'week' ? 'week' : 'today';
    const p0 = per === 'today' ? t : per === 'week' ? wk : t.slice(0, 7) + '-01', p1 = per === 'today' ? t : per === 'week' ? CO.addDays(wk, 6) : CO.monthEnd(t.slice(0, 7));
    const live = (r) => r.open || r.awaiting;
    const inPer = all.filter((r) => (r.eta && r.eta >= p0 && r.eta <= p1) || (live(r) && r.eta && r.eta < p0) || (per !== 'today' && ((live(r) && !r.eta) || (r.shared && r.eta && r.eta < p0))));
    const ST = [
      ['all', 'Assigned', () => true, 'everything assigned to you'],
      ['tbp', 'TBP', (r) => r.stage === 'To be picked' || r.stage === 'Awaiting brief', 'not started (incl. content pending)'],
      ['wip', 'WIP', (r) => r.stage === 'WIP' || r.stage === 'Changes requested', 'in progress, incl. changes'],
      ['review', 'Under review', (r) => r.stage === 'Under review', 'with the Creative Head'],
      ['shared', 'Shared', (r) => r.stage === 'Shared' || r.stage === 'No update', 'with the client'],
      ['rejected', 'Rejected', (r) => r.stage === 'Rejected', 'not approved']
    ];
    if (!ST.some((x) => x[0] === MW.st)) MW.st = 'all';
    const day = document.createElement('div'); day.className = 'mw-day';
    const dh = document.createElement('div'); dh.className = 'mw-day-h';
    const dt = document.createElement('b'); dt.textContent = per === 'today' ? 'Today, ' + new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'short' }) : (per === 'week' ? 'This week' : 'This month') + ', ' + CO.fmtDate(p0) + ' to ' + CO.fmtDate(p1);
    const dueToday = open.filter((r) => r.due === 'today').length, lateN = open.filter((r) => r.due === 'overdue').length;
    const ds = document.createElement('small'); ds.textContent = [dueToday ? dueToday + ' due today' : 'Nothing due today', lateN ? lateN + ' overdue' : ''].filter(Boolean).join(' · ');
    const dl = document.createElement('div'); dl.append(dt, ds); dh.append(dl);
    const sw = document.createElement('div'); sw.className = 'pm-seg mw-ds'; sw.setAttribute('role', 'radiogroup'); sw.setAttribute('aria-label', 'Period');
    [['today', 'Today'], ['week', 'This week'], ['month', 'This month']].forEach(([v, tx]) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'pm-opt' + (per === v ? ' on' : ''); b.textContent = tx; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(per === v)); b.addEventListener('click', () => { MW.per = v; LS.set('co.mwper3', v); dash.draw('mine'); }); sw.append(b); });
    dh.append(sw); day.append(dh);
    const tiles = document.createElement('div'); tiles.className = 'mw-tiles mw-tiles6'; tiles.setAttribute('role', 'tablist'); tiles.setAttribute('aria-label', 'Status');
    ST.forEach(([k, l, fn, sub]) => {
      const list = inPer.filter(fn);
      const b = document.createElement('button'); b.type = 'button'; b.className = 'mw-tile k-' + k + (list.length ? '' : ' zero') + (MW.st === k ? ' on' : ''); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(MW.st === k));
      const n = document.createElement('b'); n.textContent = CO.num(list.length); const sp = document.createElement('span'); sp.textContent = l; const sm = document.createElement('small'); const cq = CO.sumQty(list); sm.textContent = sub + (cq > list.length ? ' · ' + cq + ' creatives' : '');
      b.append(n, sp, sm); b.addEventListener('click', () => { MW.st = k; LS.set('co.mwst', k); dash.draw('mine'); }); tiles.append(b);
    });
    day.append(tiles); head.append(day); el.append(head);
    const grid = document.createElement('div'); grid.className = 'mw-grid mw-grid1';
    const cur = ST.find((x) => x[0] === MW.st), list = inPer.filter(cur[2]);
    const c = card(cur[0] === 'all' ? 'All your tasks' : cur[1], per === 'today' ? 'Everything assigned to you with today\'s Design ETA, whatever its status (content still pending included), and overdue work first. The same tasks the Creative Head sees for you in Stand-up.' : 'By Design ETA, ' + (per === 'week' ? 'this week' : 'this month') + '. Open work from earlier and tasks without a date are listed first.', list.length); c.classList.add('mw-bucket');
    if (!list.length) { const when = per === 'today' ? 'today.' : per === 'week' ? 'this week.' : 'this month.'; c.append(emptyLine(cur[0] === 'all' ? 'Nothing assigned to you ' + when : 'No ' + cur[1] + ' tasks ' + when)); }
    const groups = new Map(); const gk = (r) => !r.eta ? '0' : r.eta < p0 ? '1' : '2' + r.eta;
    list.slice().sort((a, b) => gk(a).localeCompare(gk(b)) || (window.CO_SQ ? CO_SQ.rank(a) - CO_SQ.rank(b) : 0) || (a.priority || 'P9').localeCompare(b.priority || 'P9')).forEach((r) => { const k = gk(r); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
    const gName = (k) => { if (k === '0') return 'No Design ETA'; if (k === '1') return per === 'today' ? 'Overdue' : 'Earlier, still open'; const d = k.slice(1); const w = new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }); return w + (d === t ? ' · Today' : d === CO.addDays(t, 1) ? ' · Tomorrow' : ''); };
    let i = 0;
    groups.forEach((rs, k) => {
      const g = document.createElement('div'); g.className = 'mw-grp' + (k.slice(1) === t ? ' today' : '') + (k === '1' ? ' late' : '');
      const h = document.createElement('h3'); h.className = 'mw-grp-h'; h.textContent = gName(k); const n = document.createElement('span'); n.textContent = rs.length; h.append(n);
      const ul = document.createElement('ul'); ul.className = 'na-list mw-list';
      rs.forEach((r) => { const li = workRow(r, { who: false, done: r.done, waiting: r.shared, kind: (r.due === 'overdue' || (r.awaiting && r.eta && r.eta < t)) ? 'late' : r.done ? 'done' : r.awaiting ? 'changes' : '' }); li.classList.add('in'); li.style.setProperty('--i', Math.min(i++, 10)); ul.append(li); });
      g.append(h, ul); c.append(g);
    });
    const cto = CT.of(who, CO.rows(true) || []), isWriter = CT.writers().some((w) => w === who) || CT.contentOnly(who);
    grid.append(c);
    if (isWriter || cto.open.length || cto.client.length) {
      // Content tasks by content status (Dec 2026): tiles filter the list, like the design tiles above.
      const by = cto.by || {}, m0 = t.slice(0, 7) + '-01', pick = (ks) => ks.flatMap((k) => by[k] || []);
      const known = ['WIP', 'UNDER REVIEW', 'CHANGES'];
      const CS = [
        ['pending', 'Pending', Object.keys(by).filter((k) => !known.includes(k)).flatMap((k) => by[k]), 'not started (TBP, brief incomplete)'],
        ['wip', 'WIP', pick(['WIP']), 'being written'],
        ['review', 'Under review', pick(['UNDER REVIEW']), 'submitted, waiting for review'],
        ['changes', 'Changes', pick(['CHANGES']), 'the reviewer asked for changes'],
        ['shared', 'Shared', cto.client, 'with the client'],
        ['done', 'Done', cto.doneIn(m0, t), 'approved this month']
      ];
      if (!CS.some((x) => x[0] === MW.cst)) MW.cst = CS.find((x) => x[0] === 'changes')[2].length ? 'changes' : 'pending';
      const cc = card('Content tasks', 'Your briefs and scripts by content status. Open one to submit or replace its doc link: it moves to Under review.', cto.open.length);
      const ct = document.createElement('div'); ct.className = 'mw-tiles mw-tiles6 mw-ctiles'; ct.setAttribute('role', 'tablist'); ct.setAttribute('aria-label', 'Content status');
      CS.forEach(([k, l, list, sub]) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'mw-tile k-c' + k + (list.length ? '' : ' zero') + (MW.cst === k ? ' on' : ''); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(MW.cst === k)); b.title = sub;
        const n = document.createElement('b'); n.textContent = CO.num(list.length); const sp = document.createElement('span'); sp.textContent = l; b.append(n, sp);
        b.addEventListener('click', () => { MW.cst = k; LS.set('co.mwcst', k); dash.draw('mine'); }); ct.append(b);
      });
      cc.append(ct);
      const cur = CS.find((x) => x[0] === MW.cst), list = cur[2].slice().sort((a, b) => (a.eta || '9999').localeCompare(b.eta || '9999'));
      const ul = document.createElement('ul'); ul.className = 'na-list mw-list';
      list.forEach((r) => ul.append(workRow(r, { who: false, kind: MW.cst === 'changes' || (r.eta && r.eta < t && MW.cst !== 'done') ? 'late' : MW.cst === 'done' ? 'done' : 'changes', waiting: MW.cst === 'shared', done: MW.cst === 'done' })));
      cc.append(list.length ? ul : emptyLine('No ' + cur[1].toLowerCase() + ' content tasks.'));
      if (cto.hold.length) { const h = document.createElement('h3'); h.className = 'mw-grp-h'; h.textContent = 'On hold'; const n = document.createElement('span'); n.textContent = cto.hold.length; h.append(n); const u2 = document.createElement('ul'); u2.className = 'na-list mw-list'; cto.hold.forEach((r) => u2.append(workRow(r, { who: false, waiting: true }))); cc.append(h, u2); }
      grid.append(cc); }
    el.append(grid);
  });

  /* ================= Brands ================= */
  const BR2 = { q: '', sort: LS.get('co.brsort', 'late'), dir: -1 };
  dash.draw('brands', (el) => {
    if (CO.notReady(el, 'box')) return;
    const keepFocus = document.activeElement && document.activeElement.classList.contains('br-search');
    el.replaceChildren();
    const rows = CO.rows(), t = CO.today(), m0 = t.slice(0, 7) + '-01', pm = CO.addMonths(t.slice(0, 7), -1), pm0 = pm + '-01';
    const lastSameEnd = CO.sameWorkdaysEnd(m0, t, pm0, CO.monthEnd(pm));
    const map = new Map();
    rows.forEach((r) => {
      const b = map.get(r.brand) || { brand: r.brand, src: new Set(), open: 0, late: 0, wait: 0, oldest: null, thisM: 0, lastSame: 0, last: '' };
      b.src.add(r.source);
      if (r.open) { b.open++; if (r.due === 'overdue') b.late++; }
      if (r.shared) { b.wait++; const wd = r.eta && r.eta < t ? CO.diffDays(r.eta, t) : 0; if (b.oldest == null || wd > b.oldest) b.oldest = wd; }
      if (r.done && r.ddate) { if (r.ddate >= m0 && r.ddate <= t) b.thisM += r.qty || 1; if (r.ddate >= pm0 && r.ddate <= lastSameEnd) b.lastSame += r.qty || 1; if (r.ddate > b.last) b.last = r.ddate; }
      map.set(r.brand, b);
    });
    let list = [...map.values()].filter((b) => b.open || b.wait || b.thisM || b.lastSame);
    const q = BR2.q.trim().toLowerCase(); if (q) list = list.filter((b) => b.brand.toLowerCase().includes(q));
    const key = { brand: (b) => b.brand.toLowerCase(), open: (b) => b.open, late: (b) => b.late * 1000 + b.open, wait: (b) => b.wait, thisM: (b) => b.thisM, last: (b) => b.last }[BR2.sort] || ((b) => b.late);
    list.sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * (BR2.sort === 'brand' ? 1 : -1) * (BR2.dir === 1 ? -1 : 1) || a.brand.localeCompare(b.brand); });
    const hd = document.createElement('div'); hd.className = 'na-head';
    const l = document.createElement('div'); const h2 = document.createElement('h2'); h2.className = 'co-h2'; h2.textContent = 'Brands'; const note = document.createElement('p'); note.className = 'co-note'; note.textContent = 'Brands with open work, work with a client or deliveries this month or last. Click a brand for its tasks.'; l.append(h2, note);
    const tools = document.createElement('div'); tools.className = 'br-tools';
    const search = document.createElement('input'); search.type = 'search'; search.className = 'co-input br-search'; search.placeholder = 'Search brands'; search.value = BR2.q; search.setAttribute('aria-label', 'Search brands');
    search.addEventListener('input', () => { BR2.q = search.value; dash.draw('brands'); });
    const count = document.createElement('span'); count.className = 'co-note'; count.textContent = list.length + (list.length === 1 ? ' brand' : ' brands');
    tools.append(search, count); hd.append(l, tools); el.append(hd); collapser(el, 'brands', 'Brands');
    if (!list.length) { const fl = filterNote2(); el.append(emptyLine(q ? 'No brand matches "' + BR2.q + '".' : fl ? 'No brands for ' + fl + '.' : 'No brand activity yet.')); if (fl) el.append(clearBtn2()); if (keepFocus) search.focus(); return; }
    const wrap = document.createElement('div'); wrap.className = 'co-tablewrap';
    const tb = document.createElement('table'); tb.className = 'co-table br-table';
    const cols = [['brand', 'Brand', ''], ['src', 'Int / Ext', 'co-hide-md'], ['open', 'Open', 'n'], ['late', 'Late', 'n'], ['wait', 'With client', 'n'], ['thisM', 'Completed this month', 'n'], ['vs', 'vs same days last month', 'n co-hide-md'], ['last', 'Last delivery', 'co-hide-md']];
    const thead = tb.createTHead().insertRow();
    cols.forEach(([k, label, cls]) => {
      const th = document.createElement('th'); th.className = cls; th.scope = 'col';
      if (['brand', 'open', 'late', 'wait', 'thisM', 'last'].includes(k)) { const b = document.createElement('button'); b.type = 'button'; b.className = 'th-sort'; b.textContent = label; th.setAttribute('aria-sort', BR2.sort === k ? (BR2.dir === -1 ? 'descending' : 'ascending') : 'none'); b.addEventListener('click', () => { if (BR2.sort === k) BR2.dir = -BR2.dir; else { BR2.sort = k; BR2.dir = -1; } LS.set('co.brsort', k); dash.draw('brands'); }); th.append(b); }
      else th.textContent = label;
      thead.append(th);
    });
    const body = tb.createTBody();
    list.forEach((b) => {
      const tr = body.insertRow(); tr.className = 'click'; tr.tabIndex = 0; tr.title = 'Open ' + b.brand + "'s tasks";
      const go = () => CO.goTasks('active', { brand: b.brand });
      tr.addEventListener('click', go); tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      const nb = document.createElement('b'); nb.textContent = b.brand; CO.td(tr, nb);
      CO.td(tr, [...b.src].map((x) => CO.cls(x)).join(' + '), 'co-hide-md co-muted');
      CO.td(tr, CO.num(b.open), 'n'); CO.td(tr, b.late ? CO.num(b.late) : '0', 'n' + (b.late ? ' bad' : ''));
      const w = CO.td(tr, b.wait ? b.wait + (b.oldest ? ' · ' + b.oldest + 'd' : '') : '0', 'n'); if (b.wait) w.title = 'Oldest has waited about ' + b.oldest + ' days';
      CO.td(tr, CO.num(b.thisM), 'n');
      const vs = document.createElement('span'); vs.append(CO.delta(b.thisM, b.lastSame, 'up')); CO.td(tr, vs, 'n co-hide-md');
      CO.td(tr, b.last ? CO.fmtDate(b.last) : '—', 'co-hide-md co-muted');
    });
    wrap.append(tb); el.append(wrap);
    if (keepFocus) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
  });

  /* Waiting on client (Nov 2026 revamp): every client dependency in one place, by brand.
     Two kinds: creatives shared for approval (Shared, No update) and briefs shared with the client for sign-off
     (design not started, content SHARED). Days waiting count from the design ETA (the day it was due to be shared);
     a brief without an ETA counts from its request date. A summary row, one age bar (click a band to filter), then a
     compact table: one row per brand, expand for each item, and a ready-to-send follow-up message per brand. */
  const WC = { band: '', kind: '', q: '', sort: 'wait', open: new Set() };
  /* Client follow-ups: up to 5 attempts per brand (1st to 5th), each with its date, logged by anyone who sees this
     section. Stored by the web app (its own "Follow-ups" tab), never in the task sheets. Copy follow-up works as before. */
  const FU = { brands: {}, max: 5, admin: false, at: 0, busy: false, off: '' };
  const fuOrd = (n) => n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n] || 'th');
  async function fuLoad(force) {
    if (A.mode !== 'auth' || FU.busy || (!force && Date.now() - FU.at < 60000)) return;
    FU.busy = true;
    try { const r = await post({ action: 'followups' }); FU.brands = r.brands || {}; FU.max = r.max || 5; FU.admin = !!r.admin; FU.off = ''; }
    catch (e) { FU.off = /unknown/i.test(e.message) ? 'Follow-up tracking switches on after the next web app update.' : ''; }
    FU.at = Date.now(); FU.busy = false; dash.draw('waiting');
  }
  const WAIT_BANDS = [['b7', 'Up to 7 days', (d) => d <= 7, 'fresh'], ['b14', '8–14 days', (d) => d > 7 && d <= 14, 'mid'], ['b30', '15–30 days', (d) => d > 14 && d <= 30, 'old'], ['b99', 'Over 30 days', (d) => d > 30, 'stale']];
  const wcEl = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  function fuPanel(brand, fl) {
    const box = wcEl('div', 'wc-fu'), hd = wcEl('div', 'wc-fu-hd');
    hd.append(wcEl('b', '', 'Client follow-ups'), wcEl('small', '', fl.length + ' of ' + FU.max + ' logged'));
    box.append(hd);
    const steps = wcEl('ol', 'wc-fu-steps');
    for (let i = 1; i <= FU.max; i++) {
      const x = fl.find((f) => f.n === i), li = wcEl('li', 'wc-fu-st' + (x ? ' done' : i === fl.length + 1 ? ' next' : ''));
      li.append(wcEl('span', 'wc-fu-n', fuOrd(i)));
      if (x) { li.append(wcEl('b', '', CO.fmtDate(x.date)), wcEl('small', '', x.by || '')); li.title = fuOrd(i) + ' follow-up on ' + CO.fmtDate(x.date) + (x.by ? ', logged by ' + x.by : '') + (x.note ? ': ' + x.note : ''); }
      else li.append(wcEl('small', '', i === fl.length + 1 ? 'Next' : '—'));
      steps.append(li);
    }
    box.append(steps);
    const act = wcEl('div', 'wc-fu-act');
    if (fl.length < FU.max) {
      const d = wcEl('input', 'co-input wc-fu-date'); d.type = 'date'; d.max = CO.today(); d.value = CO.today(); if (fl.length) d.min = fl[fl.length - 1].date; d.setAttribute('aria-label', 'Date of the ' + fuOrd(fl.length + 1) + ' follow-up for ' + brand);
      const b = wcEl('button', 'co-btn primary wc-fu-log', 'Log ' + fuOrd(fl.length + 1) + ' follow-up'); b.type = 'button';
      b.addEventListener('click', async () => {
        if (!d.value) { toast('Pick the date of the follow-up', true); return; }
        try { await post({ action: 'followupLog', brand, date: d.value }); toast(fuOrd(fl.length + 1) + ' follow-up for ' + brand + ' logged for ' + CO.fmtDate(d.value)); FU.brands[brand] = fl.concat([{ n: fl.length + 1, date: d.value, by: (A.user && A.user.name) || '', email: A.user && A.user.email }]); dash.draw('waiting'); fuLoad(true); }
        catch (e) { toast(e.message, true); }
      });
      act.append(d, b);
    } else act.append(wcEl('span', 'co-note', 'All ' + FU.max + ' follow-ups are logged.'));
    const z = fl[fl.length - 1];
    if (z && (FU.admin || (A.user && z.email === A.user.email))) {
      const u = wcEl('button', 'co-link wc-fu-undo', 'Remove the ' + fuOrd(z.n)); u.type = 'button';
      u.addEventListener('click', async () => { if (!confirm('Remove the ' + fuOrd(z.n) + ' follow-up for ' + brand + ' (' + CO.fmtDate(z.date) + ')?')) return; try { await post({ action: 'followupUndo', brand }); FU.brands[brand] = fl.slice(0, -1); dash.draw('waiting'); fuLoad(true); } catch (e) { toast(e.message, true); } });
      act.append(u);
    }
    if (FU.admin && fl.length) {
      const c = wcEl('button', 'co-link wc-fu-undo', 'Start over'); c.type = 'button'; c.title = 'Clear this brand\'s follow-up history (Admins)';
      c.addEventListener('click', async () => { if (!confirm('Clear all ' + fl.length + ' follow-ups for ' + brand + '?')) return; try { await post({ action: 'followupUndo', brand, all: true }); FU.brands[brand] = []; dash.draw('waiting'); fuLoad(true); } catch (e) { toast(e.message, true); } });
      act.append(c);
    }
    box.append(act);
    return box;
  }
  dash.draw('waiting', (el) => {
    if (CO.notReady(el, 'box')) return;
    fuLoad(false);
    el.replaceChildren();
    const t = CO.today();
    const isBrief = (r) => r.awaiting && /client/i.test(r.sub || '');
    const all = CO.rows().filter((r) => !r.private && (r.shared || isBrief(r)));
    const since = (r) => (r.eta && r.eta < t ? r.eta : (isBrief(r) || r.eta_bad) && !r.eta && r.req && r.req < t ? r.req : null); // an ETA before the request date is a typo: count from the request date
    const days = (r) => { const s0 = since(r); return s0 ? CO.diffDays(s0, t) : 0; };
    const bandOf = (d) => WAIT_BANDS.find((b) => b[2](d));
    const kindOf = (r) => (isBrief(r) ? 'brief' : r.stage === 'No update' ? 'noreply' : 'creative');
    const nCre = all.filter((r) => !isBrief(r)).length, nBrief = all.length - nCre, nNo = all.filter((r) => r.stage === 'No update').length;
    // header
    const hd = wcEl('div', 'na-head wc-hd'), l = wcEl('div'), h2 = wcEl('h2', 'co-h2', 'Waiting on client'), n = wcEl('span', 'na-count' + (all.length ? '' : ' ok'), String(all.length)); h2.append(n);
    l.append(h2, wcEl('p', 'co-note', all.length ? 'Work that cannot move until a client replies: creatives shared for approval and briefs shared for sign-off. Days count from the design ETA.' : 'Nothing is waiting on a client.'));
    const dl = wcEl('button', 'co-btn dl-csv', 'Download CSV'); dl.type = 'button'; dl.disabled = !all.length;
    dl.addEventListener('click', () => CO.csv('waiting-on-client-' + t + '.csv', ['Brand', 'ID', 'What', 'Creative / topic', 'Type', 'Creatives', 'Designer', 'Status', 'Waiting since', 'Days waiting', 'Link', 'Internal / External'],
      all.slice().sort((x, y) => x.brand.localeCompare(y.brand) || days(y) - days(x)).map((r) => [r.brand, r.id, isBrief(r) ? 'Brief' : 'Creative', CO.topicText(r), r.type, r.qty || 1, (r.list || []).join(', '), isBrief(r) ? 'Brief with client' : r.stage, since(r) || '', days(r), (isBrief(r) ? r.brief : r.link) || '', CO.cls(r)])));
    hd.append(l, dl); el.append(hd); collapser(el, 'waiting', 'Waiting on client');
    if (!all.length) { const fl = filterNote2(); if (fl) el.append(emptyLine('Nothing for ' + fl + '.'), clearBtn2()); else el.append(wcEl('p', 'wc-empty', 'All clear: no creative or brief is waiting on a client right now.')); return; }
    // summary row
    const ds = all.map(days).sort((x, y) => x - y), med = ds[Math.floor((ds.length - 1) / 2)], max = ds[ds.length - 1], over = all.filter((r) => days(r) > 14).length;
    const brands = new Set(all.map((r) => r.brand)).size, units = all.filter((r) => !isBrief(r)).reduce((x, r) => x + (r.qty || 1), 0);
    const kpis = wcEl('div', 'wc-kpis');
    const kpi = (cls, val, label, sub, act) => { const d = wcEl(act ? 'button' : 'div', 'wc-kpi ' + cls); if (act) { d.type = 'button'; d.addEventListener('click', act); } d.append(wcEl('b', '', val), wcEl('span', '', label), wcEl('small', '', sub)); kpis.append(d); };
    kpi('k-all', String(all.length), all.length === 1 ? 'item waiting' : 'items waiting', [nCre && units + (units === 1 ? ' creative' : ' creatives'), nBrief && nBrief + (nBrief === 1 ? ' brief' : ' briefs'), brands + (brands === 1 ? ' brand' : ' brands')].filter(Boolean).join(' · '));
    kpi('k-med', med + 'd', 'Typical wait', 'Median · longest ' + max + 'd');
    kpi('k-over' + (over ? ' hot' : ''), String(over), 'Over 14 days', over ? Math.round(over / all.length * 100) + '% of all waiting' : 'None', over ? () => { WC.band = WC.band === 'o14' ? '' : 'o14'; dash.draw('waiting'); } : null);
    kpi('k-no' + (nNo ? ' warm' : ''), String(nNo), 'No reply', nNo ? 'after follow-ups' : 'Every client has replied', nNo ? () => { WC.kind = WC.kind === 'noreply' ? '' : 'noreply'; dash.draw('waiting'); } : null);
    if (nBrief) kpi('k-brief', String(nBrief), nBrief === 1 ? 'Brief with client' : 'Briefs with client', 'Design starts once approved', () => { WC.kind = WC.kind === 'brief' ? '' : 'brief'; dash.draw('waiting'); });
    el.append(kpis);
    // age bar: one stacked bar, each band a filter
    const age = wcEl('div', 'wc-age'), bar = wcEl('div', 'wc-bar'), leg = wcEl('div', 'wc-leg');
    bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', 'How long items have waited: ' + WAIT_BANDS.map((b) => b[1] + ' ' + all.filter((r) => b[2](days(r))).length).join(', '));
    WAIT_BANDS.forEach(([k, lab, fn, tone]) => {
      const c = all.filter((r) => fn(days(r))).length; if (c) { const seg = wcEl('i', 'wc-seg t-' + tone + (WC.band && WC.band !== k ? ' dim' : '')); seg.style.flexGrow = c; seg.title = lab + ': ' + c; bar.append(seg); }
      const b = wcEl('button', 'wc-lg t-' + tone + (WC.band === k ? ' on' : '')); b.type = 'button'; b.disabled = !c && WC.band !== k; b.setAttribute('aria-pressed', String(WC.band === k)); b.dataset.band = k;
      b.append(wcEl('i'), wcEl('span', '', lab), wcEl('b', '', String(c)), wcEl('small', '', Math.round(c / all.length * 100) + '%'));
      b.addEventListener('click', () => { WC.band = WC.band === k ? '' : k; dash.draw('waiting'); const again = document.querySelector('.wc-lg[data-band="' + k + '"]'); if (again) again.focus(); });
      leg.append(b);
    });
    age.append(bar, leg); el.append(age);
    // toolbar: kind, search, sort
    const tb = wcEl('div', 'wc-tb'), seg = wcEl('div', 'wc-segs'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'What is waiting');
    [['', 'All', all.length], ['creative', 'Creatives', nCre - nNo], ['noreply', 'No reply', nNo], ['brief', 'Briefs', nBrief]].forEach(([k, lab, c]) => { if (k && !c) return; const b = wcEl('button', 'wc-sg' + (WC.kind === k ? ' on' : '')); b.type = 'button'; b.setAttribute('aria-pressed', String(WC.kind === k)); b.append(wcEl('span', '', lab), wcEl('small', '', String(c))); b.addEventListener('click', () => { WC.kind = k; dash.draw('waiting'); }); seg.append(b); });
    const q = wcEl('input', 'co-input co-search wc-q'); q.type = 'search'; q.placeholder = 'Search brand, creative or ID'; q.setAttribute('aria-label', 'Search waiting work'); q.value = WC.q;
    q.addEventListener('input', () => { WC.q = q.value; clearTimeout(WC.qt); WC.qt = setTimeout(() => { dash.draw('waiting'); const again = document.querySelector('.wc-q'); if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); } }, 200); });
    const so = wcEl('select', 'co-select wc-sort'); so.setAttribute('aria-label', 'Sort brands'); [['wait', 'Longest wait first'], ['count', 'Most waiting first'], ['name', 'Brand A–Z']].forEach(([v, x]) => so.append(new Option(x, v))); so.value = WC.sort; so.addEventListener('change', () => { WC.sort = so.value; dash.draw('waiting'); });
    tb.append(seg, q, so); el.append(tb);
    // filter
    const fq = WC.q.trim().toLowerCase(), band = WAIT_BANDS.find((b) => b[0] === WC.band);
    const shown = all.filter((r) => (!WC.kind || kindOf(r) === WC.kind || (WC.kind === 'creative' && kindOf(r) === 'creative'))
      && (!band || band[2](days(r))) && (WC.band !== 'o14' || days(r) > 14)
      && (!fq || [r.brand, r.id, CO.topicText(r), r.type, (r.list || []).join(' ')].join(' ').toLowerCase().includes(fq)));
    const by = new Map(); shown.forEach((r) => { const x = by.get(r.brand) || []; x.push(r); by.set(r.brand, x); });
    const groups = [...by].map(([brand, list]) => ({ brand, list: list.sort((x, y) => days(y) - days(x)), oldest: Math.max(...list.map(days)), cls: [...new Set(list.map((r) => CO.cls(r)))] }))
      .sort((x, y) => (WC.sort === 'name' ? x.brand.localeCompare(y.brand) : WC.sort === 'count' ? y.list.length - x.list.length || y.oldest - x.oldest : y.oldest - x.oldest || y.list.length - x.list.length));
    if (WC.band || WC.kind || fq) {
      const f = wcEl('p', 'co-note wc-f', 'Showing ' + shown.length + ' of ' + all.length + ' (' + groups.length + (groups.length === 1 ? ' brand' : ' brands') + '). ');
      const clr = wcEl('button', 'co-link', 'Show everything'); clr.type = 'button'; clr.addEventListener('click', () => { WC.band = ''; WC.kind = ''; WC.q = ''; dash.draw('waiting'); }); f.append(clr); el.append(f);
    }
    if (!groups.length) { el.append(wcEl('p', 'wc-empty', 'Nothing matches. Try another filter or clear the search.')); return; }
    // brand table
    const tbl = wcEl('div', 'wc-tbl'); tbl.setAttribute('role', 'list');
    const head = wcEl('div', 'wc-th'); ['Brand', 'Waiting', 'Age of each item', 'Oldest', ''].forEach((x) => head.append(wcEl('span', '', x))); tbl.append(head);
    const follow = (g) => {
      const lines = g.list.map((r, i) => (i + 1) + '. ' + (isBrief(r) ? 'Brief: ' : '') + CO.topicText(r) + ' (' + r.type + ((r.qty || 1) > 1 ? ' ×' + r.qty : '') + (r.id ? ', ' + r.id : '') + ')' + (since(r) ? ', shared ' + CO.fmtDate(since(r)) : '') + ((isBrief(r) ? r.brief : r.link) && /^https?:/.test(isBrief(r) ? r.brief : r.link) ? '\n   ' + (isBrief(r) ? r.brief : r.link) : ''));
      return 'Hi ' + g.brand + ' team,\n\nA quick reminder: ' + (g.list.length === 1 ? 'this is' : 'these ' + g.list.length + ' are') + ' waiting for your approval.\n\n' + lines.join('\n') + '\n\nCould you share your approval or any changes, so we can deliver on time? Thank you!';
    };
    groups.forEach((g) => {
      const row = wcEl('div', 'wc-br' + (WC.open.has(g.brand) ? ' open' : '')); row.setAttribute('role', 'listitem');
      const top = wcEl('div', 'wc-br-top');
      const tog = wcEl('button', 'wc-tog'); tog.type = 'button'; tog.setAttribute('aria-expanded', String(WC.open.has(g.brand)));
      const nm = wcEl('span', 'wc-nm'); nm.append(wcEl('b', '', g.brand)); g.cls.forEach((c) => nm.append(wcEl('span', 'wc-src ' + (c === 'External' ? 'ext' : 'int'), c)));
      tog.append(wcEl('span', 'wc-chev'), nm);
      const cnt = wcEl('span', 'wc-cnt'); const nb = g.list.filter(isBrief).length, nn = g.list.filter((r) => r.stage === 'No update').length, nc = g.list.length - nb;
      cnt.append(wcEl('b', '', String(g.list.length)), wcEl('span', '', [nc && (nc === 1 ? 'creative' : 'creatives'), nb && (nb === 1 ? 'brief' : 'briefs')].filter(Boolean).join(' + ')));
      if (nn) cnt.append(wcEl('em', 'wc-nr', nn + ' no reply'));
      const strip = wcEl('span', 'wc-strip'); strip.setAttribute('aria-hidden', 'true');
      g.list.slice(0, 24).forEach((r) => { const d0 = days(r); const dot = wcEl('i', 't-' + bandOf(d0)[3] + (isBrief(r) ? ' br' : '')); dot.title = CO.topicText(r) + ': ' + d0 + 'd'; strip.append(dot); }); if (g.list.length > 24) strip.append(wcEl('small', '', '+' + (g.list.length - 24)));
      const old = wcEl('span', 'wc-age-pill t-' + bandOf(g.oldest)[3], g.oldest + 'd');
      const cp = wcEl('button', 'wc-copy'); cp.type = 'button'; cp.title = 'Copy a follow-up message for ' + g.brand + ' with every pending item and its link';
      cp.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="3"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>'; cp.append(wcEl('span', '', 'Copy follow-up'));
      cp.addEventListener('click', async () => { const txt = follow(g); try { await navigator.clipboard.writeText(txt); toast('Follow-up for ' + g.brand + ' copied: paste it in WhatsApp, Slack or email'); } catch (e) { window.prompt('Copy this follow-up:', txt); } cp.classList.add('done'); setTimeout(() => cp.classList.remove('done'), 1600); });
      const fl = FU.brands[g.brand] || [], fz = fl[fl.length - 1];
      if (A.mode === 'auth' && !FU.off) { const fc = wcEl('span', 'wc-fu-chip' + (fl.length ? ' on' : '') + (fl.length >= FU.max ? ' max' : ''), fl.length ? fl.length + '/' + FU.max + ' follow-ups · last ' + CO.fmtDate(fz.date) : 'No follow-up yet'); fc.title = fl.length ? fl.map((x) => fuOrd(x.n) + ': ' + CO.fmtDate(x.date) + (x.by ? ' by ' + x.by : '')).join('\n') : 'Open the brand to log a follow-up'; cnt.append(fc); }
      top.append(tog, cnt, strip, old, cp);
      tog.addEventListener('click', () => { if (WC.open.has(g.brand)) WC.open.delete(g.brand); else WC.open.add(g.brand); row.classList.toggle('open'); tog.setAttribute('aria-expanded', String(WC.open.has(g.brand))); });
      const items = wcEl('div', 'wc-items');
      g.list.forEach((r) => {
        const d0 = days(r), it = wcEl('div', 'wc-it click'); it.dataset.uid = r.uid; it.tabIndex = 0; it.setAttribute('role', 'button'); it.setAttribute('aria-label', CO.topicText(r) + ', ' + d0 + ' days waiting. Open the task');
        const w = wcEl('span', 'wc-it-w'); w.append(wcEl('b', '', CO.topicText(r) || '—'), wcEl('small', '', [r.id, r.type + ((r.qty || 1) > 1 ? ' ×' + r.qty : ''), r.list && r.list.length ? r.list.join(', ') : 'Unassigned'].filter(Boolean).join(' · ')));
        const st = wcEl('span', 'wc-st ' + (isBrief(r) ? 'brief' : r.stage === 'No update' ? 'noreply' : 'shared'), isBrief(r) ? 'Brief with client' : r.stage === 'No update' ? 'No reply' : 'Shared');
        const when = wcEl('span', 'wc-when', since(r) ? 'since ' + CO.fmtDate(since(r)) : 'no date');
        const pill = wcEl('span', 'wc-age-pill t-' + bandOf(d0)[3], d0 + 'd');
        const url = isBrief(r) ? r.brief : r.link, op = wcEl(url && /^https?:/.test(url) ? 'a' : 'span', 'wc-open', url && /^https?:/.test(url) ? (isBrief(r) ? 'Brief ↗' : 'Creative ↗') : 'No link');
        if (op.tagName === 'A') { op.href = url; op.target = '_blank'; op.rel = 'noopener noreferrer'; } else op.classList.add('none');
        it.append(w, st, when, pill, op); items.append(it);
      });
      if (A.mode === 'auth' && !FU.off) items.prepend(fuPanel(g.brand, fl));
      row.append(top, items); tbl.append(row);
    });
    el.append(tbl);
  });

  /* ================= Creatives (Dec 2026, redesigned) =================
     Every task's creative in one place, showing the creatives themselves. Most creative links are Drive folders, so the
     web app lists the files inside (folderFiles) and each card shows them as a small fanned stack. One click opens the
     viewer straight on the first creative: large preview, a strip of every file, ← → through the files and on to the
     next task, task details beside it. Follows the filters at the top, like every page. */
  const CG = { q: '', type: '', st: '', sort: 'new', show: 48, list: [], i: -1, f: 0, ff: {}, asked: new Set(), off: false, pick: false, sel: new Set(), brief: false, bd: {} };
  // a Google Doc's exported HTML, reduced to plain formatting (no scripts, styles, images or attributes but links)
  function cgCleanDoc(html) {
    const src = new DOMParser().parseFromString(html, 'text/html').body, out = document.createElement('div');
    const OK = { P: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, UL: 1, OL: 1, LI: 1, B: 1, STRONG: 1, I: 1, EM: 1, U: 1, BR: 1, TABLE: 1, TBODY: 1, THEAD: 1, TR: 1, TD: 1, TH: 1, A: 1, HR: 1 };
    const walk = (from, to) => from.childNodes.forEach((n) => {
      if (n.nodeType === 3) { to.append(n.textContent); return; } if (n.nodeType !== 1) return;
      const t = n.tagName; if (/^(SCRIPT|STYLE|IMG|IFRAME|OBJECT|SVG|LINK|META)$/.test(t)) return;
      const st = n.getAttribute('style') || ''; let el = to;
      if (OK[t]) { el = document.createElement(t === 'STRONG' ? 'b' : t === 'EM' ? 'i' : t.toLowerCase()); if (t === 'A') { let h = n.getAttribute('href') || ''; try { const u = new URL(h, location.href); h = u.searchParams.get('q') && /google\.com\/url/.test(u.href) ? u.searchParams.get('q') : u.href; } catch (e) { h = ''; } if (/^https?:/i.test(h)) { el.href = h; el.target = '_blank'; el.rel = 'noopener noreferrer'; } } to.append(el); }
      else if (t === 'SPAN' && /font-weight:\s*(700|bold)/.test(st)) { el = document.createElement('b'); to.append(el); }
      else if (t === 'SPAN' && /font-style:\s*italic/.test(st)) { el = document.createElement('i'); to.append(el); }
      walk(n, el);
    });
    walk(src, out); out.querySelectorAll('p').forEach((p) => { if (!p.textContent.trim() && !p.querySelector('br')) p.remove(); });
    return out;
  }
  // the task's brief link, as something the viewer can show beside the creative (Google Docs / Drive files embed)
  function cgBrief(b) {
    b = String(b || '').trim(); if (!b) return null;
    const url = (b.match(/https?:\/\/\S+/) || [])[0];
    if (!url) return { text: b };
    let m = url.match(/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([\w-]{20,})/);
    if (m) return { url, embed: 'https://docs.google.com/' + m[1] + '/d/' + m[2] + '/preview', doc: m[1] === 'document' ? m[2] : '' };
    m = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]{20,})/);
    if (m) return { url, embed: 'https://drive.google.com/file/d/' + m[1] + '/preview' };
    return { url };
  }
  // bulk status and the WhatsApp update: the owner, Admins, and people allowed to change statuses and edit tasks
  const cgBulkOk = () => A.mode === 'key' || isOwner() || isAdmin() || (perm('status') && perm('edit'));
  const cgLink = (u) => {
    u = String(u || '').trim(); if (!/^https?:\/\//i.test(u)) return null;
    let m;
    if ((m = u.match(/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]{10,})/))) return { kind: 'folder', id: m[1], url: u, prev: 'https://drive.google.com/embeddedfolderview?id=' + m[1] + '#grid' };
    if ((m = u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]{10,})/))) return { kind: 'file', id: m[1], url: u, thumb: 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w640', prev: 'https://drive.google.com/file/d/' + m[1] + '/preview' };
    if ((m = u.match(/docs\.google\.com\/(document|presentation|spreadsheets)\/d\/([\w-]{10,})/))) return { kind: m[1] === 'presentation' ? 'slides' : 'doc', id: m[2], url: u, thumb: 'https://drive.google.com/thumbnail?id=' + m[2] + '&sz=w640', prev: 'https://docs.google.com/' + m[1] + '/d/' + m[2] + '/preview' };
    if ((m = u.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/)([\w-]{11})/))) return { kind: 'video', id: m[1], url: u, thumb: 'https://i.ytimg.com/vi/' + m[1] + '/hqdefault.jpg', prev: 'https://www.youtube-nocookie.com/embed/' + m[1] };
    const host = (() => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return 'link'; } })();
    return { kind: 'link', url: u, host };
  };
  const cgEl = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const CG_ST = [['', 'All'], ['review', 'Under review'], ['shared', 'With client'], ['changes', 'Changes'], ['done', 'Delivered'], ['open', 'In progress']];
  const cgStOk = (r, st) => !st || (st === 'review' ? r.review : st === 'shared' ? r.shared : st === 'done' ? r.done : st === 'changes' ? r.stage === 'Changes requested' : st === 'open' ? r.open && r.stage !== 'Changes requested' : true);
  const cgThumbUrl = (id, w) => 'https://drive.google.com/thumbnail?id=' + id + '&sz=w' + (w || 480);
  // the files of one creative: a folder's files (once known), else the single linked item
  const cgFiles = (r) => {
    const L = cgLink(r.link); if (!L) return [];
    if (L.kind === 'folder') { const f = CG.ff[L.id]; return Array.isArray(f) ? f.map((x) => ({ id: x.id, name: x.name, video: /^video\//.test(x.mime), img: /^image\//.test(x.mime), thumb: cgThumbUrl(x.id), prev: 'https://drive.google.com/file/d/' + x.id + '/preview', url: 'https://drive.google.com/file/d/' + x.id + '/view' })) : []; }
    if (L.kind === 'file') return [{ id: L.id, name: '', video: CO.VIDEO.test(r.type || ''), img: !CO.VIDEO.test(r.type || ''), thumb: L.thumb, prev: L.prev, url: L.url }];
    if (L.kind === 'video') return [{ id: L.id, name: '', video: true, thumb: L.thumb, prev: L.prev, url: L.url }];
    if (L.kind === 'doc' || L.kind === 'slides') return [{ id: L.id, name: '', doc: true, thumb: L.thumb, prev: L.prev, url: L.url }];
    return [];
  };
  // ask the web app for the files inside the folders on screen (40 at a time), then fill the cards in place
  async function cgFetch(ids) {
    ids = ids.filter((id) => !CG.asked.has(id)).slice(0, 40); if (!ids.length || CG.off) return;
    ids.forEach((id) => CG.asked.add(id));
    try { const b = await post({ action: 'folderFiles', ids }); Object.assign(CG.ff, b.folders || {}); }
    catch (e) { if (/unknown/i.test(e.message)) CG.off = true; ids.forEach((id) => CG.asked.delete(id)); return; }
    document.querySelectorAll('.cg-it[data-uid]').forEach((c) => { const r = CG.list.find((x) => x.uid === c.dataset.uid); if (r && ids.includes((cgLink(r.link) || {}).id)) c.querySelector('.cg-th').replaceWith(cgThumb(r)); });
    if (cgDlg && cgDlg.open) cgShow(CG.i, CG.f, true);
  }
  const cgImg = (src, cls) => { const im = new Image(); im.alt = ''; im.loading = 'lazy'; im.decoding = 'async'; im.referrerPolicy = 'no-referrer'; if (cls) im.className = cls; im.onload = () => im.classList.add('ok'); im.onerror = () => im.remove(); im.src = src; return im; };
  function cgThumb(r) {
    const L = cgLink(r.link), files = cgFiles(r), box = cgEl('div', 'cg-th k-' + L.kind);
    const ph = cgEl('span', 'cg-ph'); ph.innerHTML = L.kind === 'folder' ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 16l5-5 4 4 3-3 6 6"/></svg>';
    ph.append(cgEl('small', '', L.kind === 'folder' ? (CG.ff[L.id] === null ? 'Folder (no access)' : CG.ff[L.id] ? 'Empty folder' : 'Loading…') : L.kind === 'link' ? L.host : 'Preview'));
    box.append(ph);
    // no file list (the web app cannot read this folder, or it is still loading): a brand-coloured tile with the
    // brand's initials and what the creative is, never an empty page
    if (!files.length) {
      const hue = [...String(r.brand)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
      box.style.setProperty('--cg-h', hue); box.classList.add('is-tile');
      const vid = CO.VIDEO.test(r.type || ''), car = /carousel/i.test(r.type || '');
      const ic = cgEl('span', 'cg-glyph'); ic.innerHTML = vid ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.5v5l4.5-2.5z" fill="currentColor"/></svg>' : car ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="12" height="14" rx="2"/><path d="M3 8v8M21 8v8"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9.5" r="1.6"/><path d="M5 17l4.5-4.5 3 3 2.5-2.5 4 4"/></svg>';
      ph.replaceChildren(ic, cgEl('small', '', L.kind === 'folder' && CG.ff[L.id] === null ? 'Preview in viewer' : L.kind === 'folder' ? 'Open to preview' : 'Opens ' + (L.host || 'link').replace(/^www\./, '')));
      return box;
    }
    // one clean cover: the first file with a thumbnail fills the preview; the file count sits in a corner
    const first = files.find((f) => f.thumb);
    if (first) {
      const cv = cgEl('div', 'cg-cover'); cv.append(cgImg(first.thumb));
      if (first.video) cv.append(cgEl('i', 'cg-play', '▶'));
      box.append(cv); box.classList.add('has-stack');
    }
    if (files.length > 1) box.append(cgEl('span', 'cg-n', '+' + (files.length - 1)));
    return box;
  }
  dash.draw('creatives', (el) => {
    if (CO.notReady(el, 'box')) return;
    el.replaceChildren();
    const all = (CO.rows() || []).filter((r) => !r.private && cgLink(r.link)).sort((a, b) => (b.eta || b.req || '').localeCompare(a.eta || a.req || '') || String(b.id).localeCompare(String(a.id)));
    const hd = cgEl('div', 'na-head'), l = cgEl('div'), h2 = cgEl('h2', 'co-h2', 'Creatives'); h2.append(cgEl('span', 'na-count', CO.num(all.length)));
    l.append(h2, cgEl('p', 'co-note', 'Click any creative to view it large. ← → moves through its files and on to the next task.')); hd.append(l); el.append(hd);
    const tb = cgEl('div', 'cg-tb'), seg = cgEl('div', 'wc-segs'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Status');
    CG_ST.forEach(([k, lab]) => { const n = all.filter((r) => cgStOk(r, k)).length; if (k && !n && k !== 'changes') return; const bt = cgEl('button', 'wc-sg' + (CG.st === k ? ' on' : '')); bt.type = 'button'; bt.setAttribute('aria-pressed', String(CG.st === k)); bt.append(cgEl('span', '', lab), cgEl('small', '', CO.num(n))); bt.addEventListener('click', () => { CG.st = k; CG.show = 48; dash.draw('creatives'); }); seg.append(bt); });
    const types = [...new Set(all.map((r) => r.type).filter(Boolean))].sort();
    const ty = cgEl('select', 'co-select cg-type'); ty.setAttribute('aria-label', 'Creative type'); ty.append(new Option('All types', '')); types.forEach((t) => ty.append(new Option(t, t))); ty.value = CG.type; ty.addEventListener('change', () => { CG.type = ty.value; CG.show = 48; dash.draw('creatives'); });
    const q = cgEl('input', 'co-input co-search cg-q'); q.type = 'search'; q.placeholder = 'Search brand, creative, ID or designer'; q.setAttribute('aria-label', 'Search creatives'); q.value = CG.q;
    q.addEventListener('input', () => { CG.q = q.value; CG.show = 48; clearTimeout(CG.qt); CG.qt = setTimeout(() => { dash.draw('creatives'); const x = document.querySelector('.cg-q'); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 200); });
    const so = cgEl('select', 'co-select cg-sort'); so.setAttribute('aria-label', 'Sort'); [['new', 'Newest first'], ['old', 'Oldest first'], ['brand', 'Group by brand'], ['owner', 'Group by content owner']].forEach(([v, x]) => so.append(new Option(x, v))); so.value = CG.sort; so.addEventListener('change', () => { CG.sort = so.value; dash.draw('creatives'); });
    tb.append(seg, ty, q, so);
    if (cgBulkOk()) { const pk = cgEl('button', 'co-btn cg-pick' + (CG.pick ? ' on' : ''), CG.pick ? 'Done selecting' : 'Select'); pk.type = 'button'; pk.setAttribute('aria-pressed', String(CG.pick)); pk.addEventListener('click', () => { CG.pick = !CG.pick; if (!CG.pick) CG.sel.clear(); dash.draw('creatives'); cgBar(); }); tb.append(pk); }
    el.append(tb);
    const fq = CG.q.trim().toLowerCase();
    let list = all.filter((r) => cgStOk(r, CG.st) && (!CG.type || r.type === CG.type) && (!fq || [r.brand, r.id, CO.topicText(r), r.type, r.designers].join(' ').toLowerCase().includes(fq)));
    const ownerKey = (r) => cgOwners(r).join(', ') || '~';
    if (CG.sort === 'old') list = list.slice().reverse(); else if (CG.sort === 'brand') list = list.slice().sort((x, y) => x.brand.localeCompare(y.brand) || (y.eta || '').localeCompare(x.eta || '')); else if (CG.sort === 'owner') list = list.slice().sort((x, y) => ownerKey(x).localeCompare(ownerKey(y)) || x.brand.localeCompare(y.brand) || (y.eta || '').localeCompare(x.eta || ''));
    CG.list = list;
    if (!list.length) { el.append(cgEl('p', 'wc-empty', all.length ? 'No creative matches. Try another filter or clear the search.' : 'No creative links in the sheets yet for these filters.')); return; }
    const grid = cgEl('div', 'cg-grid'), shown = list.slice(0, CG.show);
    const grpOf = (r) => (CG.sort === 'brand' ? r.brand : CG.sort === 'owner' ? (cgOwners(r).length ? cgOwners(r).map((o) => '@' + o).join(' ') : 'No content owner') : '');
    let lastGrp = null;
    shown.forEach((r, i) => {
      const gk = grpOf(r);
      if (gk && gk !== lastGrp) { lastGrp = gk; const n = list.filter((x) => grpOf(x) === gk).length; const h = cgEl('div', 'cg-grp'); h.append(cgEl('b', '', gk), cgEl('small', '', n + (n === 1 ? ' creative' : ' creatives'))); grid.append(h); }
      const c = cgEl('button', 'cg-it'); c.type = 'button'; c.dataset.uid = r.uid; c.setAttribute('aria-label', 'View ' + r.brand + ' · ' + CO.topicText(r));
      const meta = cgEl('div', 'cg-m');
      const hue = [...String(r.brand)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
      const brand = cgEl('div', 'cg-brand'); const dot = cgEl('i', 'cg-bdot'); dot.style.setProperty('--cg-h', hue); brand.append(dot, cgEl('span', '', r.brand));
      brand.append(cgEl('em', 'cg-id', r.id || '—'));
      const who = cgEl('div', 'cg-who'); who.append(cgEl('span', '', r.designers || 'Unassigned'), cgEl('span', 'cg-d', [r.type, r.eta ? CO.fmtDate(r.eta) : ''].filter(Boolean).join(' · ')));
      const foot = cgEl('div', 'cg-f'); foot.append(CO.chip(r));
      meta.append(brand, cgEl('div', 'cg-t', CO.topicText(r) || '—'), who, foot);
      c.append(cgThumb(r), meta);
      if (CG.pick) { c.classList.add('pickable'); c.classList.toggle('picked', CG.sel.has(r.uid)); c.setAttribute('aria-pressed', String(CG.sel.has(r.uid))); const tick = cgEl('span', 'cg-tick'); tick.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'; c.append(tick); }
      c.addEventListener('click', () => { if (!CG.pick) return cgShow(i, 0); if (CG.sel.has(r.uid)) CG.sel.delete(r.uid); else CG.sel.add(r.uid); c.classList.toggle('picked', CG.sel.has(r.uid)); c.setAttribute('aria-pressed', String(CG.sel.has(r.uid))); cgBar(); });
      grid.append(c);
    });
    el.append(grid);
    if (list.length > CG.show) { const more = cgEl('button', 'co-btn cg-more', 'Show ' + Math.min(48, list.length - CG.show) + ' more (' + CO.num(list.length - CG.show) + ' left)'); more.type = 'button'; more.addEventListener('click', () => { CG.show += 48; dash.draw('creatives'); }); el.append(more); }
    cgFetch(shown.map((r) => cgLink(r.link)).filter((L) => L.kind === 'folder' && !(L.id in CG.ff)).map((L) => L.id));
  });
  /* Bulk actions (Dec 2026): with Select on, a bar at the bottom of the page: how many are picked, select all shown,
     set a status on all of them (the task editor's own save, one by one, with retries and the activity log), and a
     ready-to-paste WhatsApp update grouped by brand. */
  const cgOwners = (r) => String(r.owner || '').split(/\s*(?:,|;|&|\/|\+|\n| and )\s*/).map((x) => x.trim()).filter(Boolean);
  // The WhatsApp update: one block per brand (WhatsApp *bold*), its Content Owners tagged (@Name) with one line per ID
  // and the status word. Tasks with no owner come last within their brand.
  function cgWhatsApp(rows, word) {
    // brand by brand (A–Z), each brand once; inside it one @owner line per Content Owner, then their IDs in order
    const byId = (x, y) => String(x.id).localeCompare(String(y.id), undefined, { numeric: true });
    const brands = new Map();
    rows.forEach((r) => {
      const brand = String(r.brand || 'Other').trim(), bk = brand.toLowerCase(), os = cgOwners(r), ok = os.map((o) => o.toLowerCase()).sort().join(', ');
      if (!brands.has(bk)) brands.set(bk, { brand, owners: new Map() });
      const g = brands.get(bk).owners; if (!g.has(ok)) g.set(ok, { os, rows: [] }); g.get(ok).rows.push(r);
    });
    return [...brands.values()].sort((x, y) => x.brand.localeCompare(y.brand)).map((b) => {
      const groups = [...b.owners.entries()].sort((x, y) => (x[0] ? 0 : 1) - (y[0] ? 0 : 1) || x[0].localeCompare(y[0])).map(([, g]) =>
        [g.os.length ? g.os.map((o) => '@' + o).join(' ') : '@(no content owner)'].concat(g.rows.sort(byId).map((r) => (r.id || '—') + ' – *' + word + '*')).join('\n'));
      return '*' + b.brand + '*\n' + groups.join('\n\n');
    }).join('\n\n───────────\n\n');
  }
  function cgBar() {
    let bar = document.getElementById('cg-bar');
    if (!CG.pick || curTab() !== 'creatives') { if (bar) bar.remove(); return; }
    if (!bar) { bar = cgEl('div', 'cg-bar'); bar.id = 'cg-bar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Selected creatives'); document.body.append(bar); }
    bar.replaceChildren();
    const rows = CG.list.filter((r) => CG.sel.has(r.uid)), n = rows.length;
    const cnt = cgEl('b', 'cg-bar-n', n + (n === 1 ? ' selected' : ' selected'));
    const all = cgEl('button', 'co-link', 'Select all ' + Math.min(CG.show, CG.list.length) + ' shown'); all.type = 'button'; all.addEventListener('click', () => { CG.list.slice(0, CG.show).forEach((r) => CG.sel.add(r.uid)); dash.draw('creatives'); cgBar(); });
    const none = cgEl('button', 'co-link', 'Clear'); none.type = 'button'; none.disabled = !n; none.addEventListener('click', () => { CG.sel.clear(); dash.draw('creatives'); cgBar(); });
    const st = cgEl('select', 'co-select cg-bar-st'); st.setAttribute('aria-label', 'New status'); st.append(new Option('Set status…', '')); ['Delivered', 'Shared', 'Under review', 'Changes requested', 'WIP', 'To be picked', 'Hold', 'Rejected'].forEach((x) => st.append(new Option(x, x)));
    const ap = cgEl('button', 'co-btn', 'Update ' + n); ap.type = 'button'; ap.disabled = !n;
    ap.addEventListener('click', async () => {
      if (!st.value) { st.focus(); toast('Pick the new status first', true); return; }
      if (!confirm('Set ' + n + (n === 1 ? ' task' : ' tasks') + ' to ' + st.value + '?')) return;
      // every card changes on screen at once (the save is optimistic); the sheet writes go 4 at a time in the
      // background, so the page is free straight away and one summary appears when they are all in
      const to = st.value, todo = rows.map((r) => (S.tasks || []).find((x) => x.uid === r.uid) || r).filter((r) => r.stage !== to);
      let ok = rows.length - todo.length, bad = 0, i = 0;
      CG.sel.clear(); CG.pick = false; dash.draw('creatives'); cgBar();
      toast('Setting ' + n + (n === 1 ? ' task' : ' tasks') + ' to ' + to + '…');
      const worker = async () => { while (i < todo.length) { const r = todo[i++]; try { await TASK_SAVE(r, { status: to }, { status: r.stage }); ok++; } catch (e) { bad++; } } };
      await Promise.all(Array.from({ length: Math.min(4, todo.length) }, worker));
      toast(ok + (ok === 1 ? ' task' : ' tasks') + ' set to ' + to + (bad ? ' · ' + bad + ' not saved (see Issues to retry)' : ''), !!bad);
    });
    const wa = cgEl('button', 'co-btn primary', 'WhatsApp message'); wa.type = 'button'; wa.disabled = !n; wa.addEventListener('click', () => cgMsg(rows));
    bar.append(cnt, all, none, cgEl('span', 'cg-bar-sp'), st, ap, wa);
  }
  function cgMsg(rows) {
    let d = document.getElementById('cg-msg'); if (d) d.remove();
    d = document.createElement('dialog'); d.id = 'cg-msg'; d.className = 'cg-msg'; d.setAttribute('aria-label', 'WhatsApp message'); document.body.append(d);
    const h = cgEl('div', 'cg-msg-h'); h.append(cgEl('h2', 'co-h2', 'WhatsApp update'), cgEl('p', 'co-note', rows.length + (rows.length === 1 ? ' creative' : ' creatives') + ', grouped by brand. Edit if needed, then copy.'));
    const word = cgEl('select', 'co-select'); word.setAttribute('aria-label', 'Status word'); ['DONE', 'SHARED', 'CHANGES', 'APPROVED'].forEach((x) => word.append(new Option(x, x)));
    const ta = document.createElement('textarea'); ta.className = 'co-input cg-msg-t'; ta.spellcheck = false; ta.value = cgWhatsApp(rows, 'DONE');
    word.addEventListener('change', () => { ta.value = cgWhatsApp(rows, word.value); });
    const miss = rows.filter((r) => !cgOwners(r).length).length;
    const f = cgEl('div', 'cg-msg-f');
    const cp = cgEl('button', 'co-btn primary', 'Copy message'); cp.type = 'button'; cp.addEventListener('click', async () => { try { await navigator.clipboard.writeText(ta.value); } catch (e) { ta.select(); document.execCommand('copy'); } cp.textContent = 'Copied'; toast('Message copied: paste it in WhatsApp'); setTimeout(() => { cp.textContent = 'Copy message'; }, 1600); });
    const cl = cgEl('button', 'co-btn', 'Close'); cl.type = 'button'; cl.addEventListener('click', () => d.close());
    const left = cgEl('label', 'cg-msg-w'); left.append('Status word ', word);
    f.append(left, cgEl('span', 'cg-bar-sp'), cl, cp);
    d.append(h); if (miss) d.append(cgEl('p', 'co-note warn', miss + (miss === 1 ? ' task has' : ' tasks have') + ' no Content Owner in the sheet; they are listed under @(no content owner).'));
    d.append(ta, f); d.addEventListener('close', () => d.remove()); d.showModal(); ta.focus(); ta.setSelectionRange(0, 0);
  }
  window.CO_cgBar = cgBar;

  // the viewer: the creative large, a strip of its files, the task beside it; ← → through files, then the next task
  let cgDlg = null;
  function cgStep(d) {
    const files = cgFiles(CG.list[CG.i] || {}), n = Math.max(1, files.length);
    if (CG.f + d >= 0 && CG.f + d < n) return cgShow(CG.i, CG.f + d);
    const j = CG.i + d; if (j < 0 || j >= CG.list.length) return;
    cgShow(j, d > 0 ? 0 : Math.max(0, cgFiles(CG.list[j]).length - 1));
  }
  function cgShow(i, f, keepFocus) {
    if (!cgDlg) {
      cgDlg = document.createElement('dialog'); cgDlg.className = 'cg-dlg'; cgDlg.setAttribute('aria-label', 'Creative viewer'); document.body.append(cgDlg);
      cgDlg.addEventListener('click', (e) => { if (e.target === cgDlg) cgDlg.close(); });
      cgDlg.addEventListener('keydown', (e) => { if (e.target.closest('input, select, textarea')) return; if (e.key === 'ArrowRight') { e.preventDefault(); cgStep(1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); cgStep(-1); } else if (e.key === 'ArrowDown') { e.preventDefault(); cgShow(Math.min(CG.list.length - 1, CG.i + 1), 0); } else if (e.key === 'ArrowUp') { e.preventDefault(); cgShow(Math.max(0, CG.i - 1), 0); } else if ((e.key === 'b' || e.key === 'B') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); CG.brief = !CG.brief; cgShow(CG.i, CG.f, true); } });
      cgDlg.addEventListener('close', () => cgDlg.replaceChildren());
    }
    const r = CG.list[i]; if (!r) return; CG.i = i;
    const L = cgLink(r.link), files = cgFiles(r); CG.f = Math.max(0, Math.min(f || 0, Math.max(0, files.length - 1)));
    if (L.kind === 'folder' && !(L.id in CG.ff)) cgFetch([L.id]);
    [i + 1, i + 2].forEach((k) => { const n = CG.list[k] && cgLink(CG.list[k].link); if (n && n.kind === 'folder' && !(n.id in CG.ff)) cgFetch([n.id]); }); // ready before you get there
    cgDlg.replaceChildren();
    const main = cgEl('div', 'cg-main'), stage = cgEl('div', 'cg-stage'), cur = files[CG.f];
    if (cur && (cur.video || cur.doc)) { const fr = document.createElement('iframe'); fr.src = cur.prev; fr.title = 'Preview'; fr.allow = 'autoplay; fullscreen'; fr.referrerPolicy = 'strict-origin-when-cross-origin'; stage.append(fr); }
    else if (cur) { const big = cgImg(cur.thumb.replace(/sz=w\d+/, 'sz=w1800'), 'cg-big'); big.loading = 'eager'; big.addEventListener('error', () => { const fr = document.createElement('iframe'); fr.src = cur.prev; fr.title = 'Preview'; stage.replaceChildren(fr); }); stage.append(cgImg(cur.thumb, 'cg-blur'), big); }
    else if (L.kind === 'folder' && !(Array.isArray(CG.ff[L.id]) && CG.ff[L.id].length === 0)) {
      // the folder's creatives as Drive shows them, with your own Google access: no dead ends while the list loads or
      // when the web app cannot read the folder
      const sheet = cgEl('div', 'cg-sheet'), fr = document.createElement('iframe'); fr.src = L.prev; fr.title = 'Creatives in this folder'; fr.referrerPolicy = 'strict-origin-when-cross-origin'; sheet.append(fr); stage.append(sheet);
    }
    else if (L.kind === 'link') { const card = cgEl('div', 'cg-ext'); card.append(cgEl('b', '', L.host), cgEl('small', '', 'Previews from ' + L.host + ' open on its own site.')); const go = cgEl('a', 'co-btn primary', 'Open on ' + L.host); go.href = L.url; go.target = '_blank'; go.rel = 'noopener noreferrer'; card.append(go); stage.append(card); }
    else { const em = cgEl('div', 'cg-empty'); em.append(cgEl('b', '', 'No creatives in this folder yet'), cgEl('small', '', 'Upload the creative to the folder, or paste a new creative link on the task.')); const go = cgEl('a', 'co-btn primary', 'Open folder in Drive'); go.href = L.url; go.target = '_blank'; go.rel = 'noopener noreferrer'; em.append(go); stage.append(em); }
    const prev = cgEl('button', 'cg-arr l'); prev.type = 'button'; prev.setAttribute('aria-label', 'Previous'); prev.innerHTML = '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>'; prev.disabled = i === 0 && CG.f === 0; prev.addEventListener('click', () => cgStep(-1));
    const next = cgEl('button', 'cg-arr r'); next.type = 'button'; next.setAttribute('aria-label', 'Next'); next.innerHTML = '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>'; next.disabled = i === CG.list.length - 1 && CG.f >= files.length - 1; next.addEventListener('click', () => cgStep(1));
    stage.append(prev, next);
    main.append(stage);
    if (files.length > 1) { const strip = cgEl('div', 'cg-strip'); files.forEach((x, k) => { const t = cgEl('button', 'cg-st' + (k === CG.f ? ' on' : '')); t.type = 'button'; t.setAttribute('aria-label', 'File ' + (k + 1) + (x.name ? ': ' + x.name : '')); t.title = x.name || ''; t.append(cgImg(x.thumb)); if (x.video) t.append(cgEl('i', 'cg-play', '▶')); t.addEventListener('click', () => cgShow(i, k)); strip.append(t); }); main.append(strip); requestAnimationFrame(() => { const on = strip.querySelector('.on'); if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' }); }); }
    const side = cgEl('aside', 'cg-side');
    const top = cgEl('div', 'cg-side-h'); top.append(cgEl('small', '', 'Creative ' + (i + 1) + ' of ' + CG.list.length + (files.length > 1 ? ' · file ' + (CG.f + 1) + ' of ' + files.length : '')));
    const x = cgEl('button', 'cg-x'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'; x.addEventListener('click', () => cgDlg.close()); top.append(x);
    const ttl = cgEl('h2', 'cg-h'); ttl.append(cgEl('b', '', r.brand), cgEl('span', '', CO.topicText(r) || '—'));
    const tags = cgEl('div', 'cg-tags'); tags.append(CO.chip(r), cgEl('span', 'cg-tag', r.type || 'Creative'), cgEl('span', 'cg-tag', CO.cls(r)));
    const dl = cgEl('dl', 'cg-dl');
    [['Task', r.id], ['Designer', r.designers || 'Unassigned'], ['Design ETA', r.eta ? CO.fmtDate(r.eta, true) : '—'], ['Requested', r.req ? CO.fmtDate(r.req, true) : '—'], ['Content owner', r.owner || '—']].concat(cur && cur.name ? [['File', cur.name]] : []).forEach(([k, v]) => { dl.append(cgEl('dt', '', k), cgEl('dd', '', v || '—')); });
    const acts = cgEl('div', 'cg-acts');
    const op = cgEl('a', 'co-btn primary', cur && cur.url !== L.url ? 'Open this file in Drive' : L.kind === 'folder' ? 'Open folder in Drive' : 'Open creative'); op.href = cur ? cur.url : L.url; op.target = '_blank'; op.rel = 'noopener noreferrer';
    acts.append(op);
    if (L.kind === 'folder' && cur) { const fo = cgEl('a', 'co-btn', 'Open folder'); fo.href = L.url; fo.target = '_blank'; fo.rel = 'noopener noreferrer'; acts.append(fo); }
    const tk = cgEl('button', 'co-btn', 'Open task'); tk.type = 'button'; tk.addEventListener('click', () => { cgDlg.close(); document.dispatchEvent(new CustomEvent('co-open-task', { detail: r.uid })); });
    const cp = cgEl('button', 'co-btn', 'Copy link'); cp.type = 'button'; cp.addEventListener('click', async () => { try { await navigator.clipboard.writeText(L.url); toast('Link copied'); } catch (e) { window.prompt('Copy this link:', L.url); } });
    // Brief: opens beside the creative (and stays open as you move to the next task) without leaving the viewer
    const B = cgBrief(r.brief);
    const bb = cgEl('button', 'co-btn cg-bb' + (CG.brief && B ? ' on' : '')); bb.type = 'button';
    bb.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/></svg>';
    bb.append(cgEl('span', '', !B ? 'No brief linked' : CG.brief ? 'Hide brief' : 'Open brief doc'));
    bb.disabled = !B; bb.setAttribute('aria-pressed', String(!!(CG.brief && B))); bb.title = B ? 'Show the brief beside the creative (B)' : 'The task has no Creative brief in the sheet';
    bb.addEventListener('click', () => { CG.brief = !CG.brief; cgShow(i, CG.f, true); const n = cgDlg.querySelector('.cg-bb'); if (n) n.focus({ preventScroll: true }); });
    acts.prepend(bb);
    // Change status right here: saved like the task editor (optimistic, retried, logged) so every page updates at once
    let stw = null;
    if ((A.mode === 'key' || isOwner() || isAdmin() || perm('status')) && TASK_SAVE) {
      stw = cgEl('label', 'cg-stw'); stw.append(cgEl('span', '', 'Status'));
      const sel = cgEl('select', 'co-select cg-sts'); sel.setAttribute('aria-label', 'Change status');
      const L2 = ['To be picked', 'WIP', 'Under review', 'Changes requested', 'Shared', 'Delivered', 'Hold', 'Rejected'];
      if (r.stage && !L2.includes(r.stage)) sel.append(new Option(r.stage, r.stage));
      L2.forEach((x) => sel.append(new Option(x, x))); sel.value = r.stage || '';
      sel.addEventListener('keydown', (e) => e.stopPropagation());
      sel.addEventListener('change', async () => {
        const to = sel.value, cur = (S.tasks || []).find((x) => x.uid === r.uid) || r, was = cur.stage; if (to === was) return;
        sel.disabled = true; stw.classList.add('busy');
        const p = TASK_SAVE(cur, { status: to }, { status: was });
        CG.list[i] = (S.tasks || []).find((x) => x.uid === r.uid) || CG.list[i]; cgShow(i, CG.f, true);
        try { await p; toast((r.id || 'Task') + ' set to ' + to, false, { label: 'Undo', fn: async () => { const now = (S.tasks || []).find((x) => x.uid === r.uid); if (now) { try { await TASK_SAVE(now, { status: was }, { status: to }); toast('Back to ' + was); } catch (er) { toast(er.message, true); } } } }); }
        catch (e) { toast('Status not saved: ' + e.message, true); }
        if (cgDlg.open && CG.i === i) { CG.list[i] = (S.tasks || []).find((x) => x.uid === r.uid) || CG.list[i]; cgShow(i, CG.f, true); }
      });
      stw.append(sel);
    }
    acts.append(tk, cp);
    side.append(top, ttl, tags, dl); if (stw) side.append(stw); side.append(acts, cgEl('p', 'co-note cg-hint', '← → next creative · ↑ ↓ next task · B brief · Esc to close'));
    let pane = null;
    if (CG.brief && B) {
      pane = cgEl('section', 'cg-brief'); pane.setAttribute('aria-label', 'Creative brief');
      const ph = cgEl('div', 'cg-brief-h'); ph.append(cgEl('b', '', 'Brief'));
      if (B.url) { const o = cgEl('a', 'cg-brief-o', 'Open in new tab ↗'); o.href = B.url + (B.embed && A.user && A.user.email ? (B.url.includes('?') ? '&' : '?') + 'authuser=' + encodeURIComponent(A.user.email) : ''); o.target = '_blank'; o.rel = 'noopener noreferrer'; ph.append(o); }
      const bx = cgEl('button', 'cg-x'); bx.type = 'button'; bx.setAttribute('aria-label', 'Close brief'); bx.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'; bx.addEventListener('click', () => { CG.brief = false; cgShow(i, CG.f, true); const n = cgDlg.querySelector('.cg-bb'); if (n) n.focus({ preventScroll: true }); }); ph.append(bx);
      pane.append(ph);
      if (B.doc) {
        // read by the web app and shown as clean text; the embedded doc only if the web app cannot read it
        const box = cgEl('div', 'cg-brief-tx cg-brief-doc'); box.append(cgEl('p', 'co-note', 'Loading brief…')); pane.append(box);
        let tabQ = ((B.url || '').match(/[?&#]tab=(t\.[\w-]+)/) || [])[1] ? '&tab=' + B.url.match(/[?&#]tab=(t\.[\w-]+)/)[1] : '';
        const embed = (why) => { const fr = document.createElement('iframe'); const em = A.user && A.user.email; fr.src = B.embed + '?' + (em ? 'authuser=' + encodeURIComponent(em) : '') + tabQ; fr.title = 'Creative brief'; fr.referrerPolicy = 'strict-origin-when-cross-origin'; box.replaceWith(fr); if (why) { const n = cgEl('p', 'cg-brief-why', why); fr.before(n); } };
        const show = (html) => { if (!box.isConnected) return; box.replaceChildren(cgCleanDoc(html)); };
        // the task's own brief: the tab titled with this task ID (else the tab in the link), read by the web app
        const got = (res) => {
          if (!box.isConnected) return;
          if (res && res.html && !res.noAccess) { show(res.html); if (res.tabTitle) { const tl = pane.querySelector('.cg-brief-h b'); if (tl) tl.textContent = 'Brief · ' + res.tabTitle; } if (res.url) { const o = pane.querySelector('.cg-brief-o'); if (o) o.href = res.url; } return; }
          if (res && res.text) { box.replaceChildren(cgEl('div', '', res.text)); box.style.whiteSpace = 'pre-wrap'; return; }
          const m2 = res && res.url && res.url.match(/[?&]tab=(t\.[\w-]+)/); if (m2) tabQ = '&tab=' + m2[1];
          embed(res && res.noAccess ? 'The dashboard\'s Google account cannot open this brief. Share the doc, or the Drive it is in, with the dashboard account as Viewer.' : 'The dashboard could not read this brief' + (res && res.error ? ': ' + res.error : '.'));
        };
        if (CG.bd[r.uid]) got(CG.bd[r.uid]);
        else post({ action: 'brief', source: r.src, id: r.id, row: r.row }).then((res) => { if (res && res.html && !res.noAccess) CG.bd[r.uid] = res; got(res); }).catch((e) => got({ error: String(e && e.message || e).slice(0, 120) }));
      }
      else if (B.embed) { const fr = document.createElement('iframe'); const em = A.user && A.user.email; fr.src = B.embed + (em ? '?authuser=' + encodeURIComponent(em) : ''); fr.title = 'Creative brief'; fr.referrerPolicy = 'strict-origin-when-cross-origin'; pane.append(fr); }
      else if (B.text) pane.append(cgEl('div', 'cg-brief-tx', B.text));
      else { const ex = cgEl('div', 'cg-brief-tx'); ex.append(cgEl('p', '', 'This brief is on a site that cannot be shown here.')); const o = cgEl('a', 'co-btn primary', 'Open brief'); o.href = B.url; o.target = '_blank'; o.rel = 'noopener noreferrer'; ex.append(o); pane.append(ex); }
    }
    cgDlg.classList.toggle('with-brief', !!pane);
    cgDlg.append(main); if (pane) cgDlg.append(pane); cgDlg.append(side);
    if (!cgDlg.open) cgDlg.showModal();
    if (!keepFocus) next.focus({ preventScroll: true });
  }

  /* Reports: turnaround, from the request date to the Design ETA (the delivery date) of work completed in the period. */
  dash.draw('r-ontime', (el) => {
    if (CO.notReady(el, 'box')) return;
    el.replaceChildren();
    const pr = CO.period(), to = pr.to > CO.today() ? CO.today() : pr.to;
    const del = CO.rows().filter((r) => r.done && r.ddate && r.ddate >= pr.from && r.ddate <= to);
    const withReq = del.filter((r) => r.date_basis === 'eta' && r.req && r.req <= r.ddate), tat = withReq.map((r) => Math.max(0, CO.workdays(r.req, r.ddate) - 1)).sort((a, b) => a - b);
    const q = (p) => tat[Math.min(tat.length - 1, Math.ceil(tat.length * p) - 1)];
    const hd = document.createElement('div'); hd.className = 'na-head'; const l = document.createElement('div'); const h2 = document.createElement('h2'); h2.className = 'co-h2'; h2.textContent = 'Turnaround'; const note = document.createElement('p'); note.className = 'co-note';
    note.textContent = 'Working days from the request date to the Design ETA (the delivery date) of work completed in this period. ' + withReq.length + ' of ' + del.length + ' tasks have both dates.'; l.append(h2, note); hd.append(l); el.append(hd);
    const MIN = 10, days = (n) => n + (n === 1 ? ' day' : ' days');
    const tiles = document.createElement('div'); tiles.className = 'ot-tiles';
    const tile = (cls, val, label, sub) => { const d = document.createElement('div'); d.className = 'ot-tile ' + cls; const b = document.createElement('b'); b.textContent = val; const s1 = document.createElement('span'); s1.textContent = label; const s2 = document.createElement('small'); s2.textContent = sub; d.append(b, s1, s2); tiles.append(d); };
    if (tat.length >= MIN) {
      tile('k-pick', days(q(0.5)), 'Typical turnaround (median)', 'Half the tasks took this long or less');
      tile('k-wip', days(q(0.9)), '9 in 10 tasks within', 'The slowest tenth took longer');
      const fast = tat.filter((n) => n <= 3).length;
      tile('k-done', Math.round(fast / tat.length * 100) + '%', 'Within 3 working days', fast + ' of ' + tat.length + ' tasks');
    } else tile('k-wait', '—', 'Turnaround', 'Needs ' + MIN + ' completed tasks with both dates; ' + tat.length + ' so far');
    el.append(tiles);
  });

  /* ================= Stand-up ================= */
  const SU = { cards: null };
  dash.draw('su-summary', (el) => {
    el.replaceChildren(); const cs = SU.cards; if (!cs || CO.status() !== 'ok') return;
    const people = cs.filter((c) => c.name !== 'Unassigned'), un = cs.find((c) => c.name === 'Unassigned');
    const pill = (n, label, cls) => { const s = document.createElement('span'); if (cls) s.className = cls; const b = document.createElement('b'); b.textContent = CO.num(n); s.append(b, label); el.append(s); };
    pill(people.length, people.length === 1 ? 'person' : 'people');
    pill(d3.sum(cs, (c) => c.overdue.length), 'overdue', 'bad');
    pill(d3.sum(cs, (c) => c.today.length), 'due today');
    if (A.mode !== 'auth' || isAdmin()) pill(people.filter((c) => !c.all.length).length, 'free to take work'); // who is free: Admins only
    if (un) pill(un.all.length, 'unassigned', un.overdue.length ? 'bad' : '');
    const cOpen = new Set(cs.flatMap((c) => (c.content ? c.content.open.map((r) => r.uid) : []))).size; pill(cOpen, cOpen === 1 ? 'content task open' : 'content tasks open', 'ct');
  });
  (() => {
    const line = (r) => {
      const d = document.createElement('div'); d.className = 'su-item click'; d.dataset.uid = r.uid; d.tabIndex = 0;
      const t = document.createElement('span'); t.className = 't'; const b = document.createElement('b'); b.textContent = r.brand; t.append(b, ' · ' + CO.topicText(r));
      const m = document.createElement('span'); m.className = 'm';
      const dd = r.eta ? CO.diffDays(CO.today(), r.eta) : null;
      m.textContent = (r.qty > 1 ? r.qty + '× · ' : '') + (dd == null ? (r.eta_bad ? 'Check ETA' : 'No ETA') : dd < 0 ? (-dd) + 'd late' : dd === 0 ? 'Today' : dd === 1 ? 'Tomorrow' : CO.fmtDate(r.eta));
      if (dd != null && dd < 0) m.classList.add('bad'); else if (dd === 0) m.classList.add('warn');
      const meta = document.createElement('span'); meta.className = 'meta'; meta.textContent = [r.id, r.type, r.stage, r.priority, CO.cls(r)].filter(Boolean).join(' · ');
      d.append(t, m, meta);
      // still with the content team: shown so the day is complete, marked so it is not picked up too early
      if (r.awaiting) { d.classList.add('await'); meta.textContent = [r.id, r.type, r.priority, CO.cls(r)].filter(Boolean).join(' · '); const w = csChip(r.content_status, 'Content '); w.title = 'Still with the content team: pick it up once the content is ready'; d.append(w); }
      return d;
    };
    // A content status as the dashboard's usual status chip (same shape and colours as the chips on top of each card).
    const CS_CHIP = { 'UNDER REVIEW': ['s-warn', 'under review'], 'INCOMPLETE BRIEF': ['s-warn', 'incomplete brief'], INCOMPLETE: ['s-warn', 'incomplete brief'], TBP: ['s-content', 'ready to script'], WIP: ['s-lav', 'in progress'], CHANGES: ['s-lav', 'changes'], SHARED: ['s-mute', 'with client'], DONE: ['s-content', 'done'] };
    const csChip = (cs, pre) => { const k = String(cs || '').trim().toUpperCase().replace(/\s+/g, ' '), m = CS_CHIP[k] || ['s-mute', String(cs || 'not set').toLowerCase()]; const c = document.createElement('span'); c.className = 'chip su-chip ' + m[0]; const lab = (pre || '') + m[1]; c.textContent = lab.charAt(0).toUpperCase() + lab.slice(1); return c; };
    // Every task is listed (the card scrolls inside itself); ready work first, then work waiting on content.
    const section = (title, list) => {
      if (!list.length) return null;
      const s = document.createElement('div'); s.className = 'su-sec';
      const h = document.createElement('h3'); h.textContent = title + ' · ' + list.length; s.append(h);
      list.slice().sort((a, b) => (!!a.awaiting - !!b.awaiting)).forEach((r) => s.append(line(r)));
      return s;
    };
    const byEta = (a, b) => (a.eta || '9999').localeCompare(b.eta || '9999');
    // Content tasks block on a writer's card: its own count and breakdown, separate from design and editing.
    const CLAB = { 'UNDER REVIEW': 'Under review', WIP: 'WIP', CHANGES: 'Changes', 'INCOMPLETE BRIEF': 'Incomplete brief', TBP: 'TBP' };
    const cline = (r) => {
      const d = line(r); d.classList.remove('await'); d.querySelectorAll('.su-chip').forEach((x) => x.remove()); const m = d.querySelector('.meta'); m.textContent = [r.id, r.type, r.designers ? 'Design: ' + r.designers : '', CO.cls(r)].filter(Boolean).join(' · ');
      const mm = d.querySelector('.m'); mm.textContent = r.eta ? 'ETA ' + CO.fmtDate(r.eta) : r.eta_bad ? 'Check ETA' : 'No ETA'; mm.classList.remove('bad', 'warn'); return d;
    };
    function contentBlock(ct, name) {
      const box = document.createElement('div'); box.className = 'su-content';
      const h = document.createElement('h3'); h.className = 'su-ct-h'; h.append('Content tasks'); const n = document.createElement('b'); n.textContent = ct.open.length + ' open'; h.append(n); box.append(h);
      const chips = document.createElement('div'); chips.className = 'su-stats';
      CT.OPEN.forEach((k) => { const l = (ct.by[k] || []).length; if (l) { const s2 = document.createElement('span'); s2.className = 'chip s-content'; s2.textContent = l + ' ' + CLAB[k]; chips.append(s2); } });
      if (ct.client.length) { const s2 = document.createElement('span'); s2.className = 'chip s-lav'; s2.textContent = ct.client.length + ' with client'; chips.append(s2); }
      if (ct.hold.length) { const s2 = document.createElement('span'); s2.className = 'chip s-mute'; s2.textContent = ct.hold.length + ' on hold'; chips.append(s2); }
      if (chips.childNodes.length) box.append(chips);
      if (ct.open.length) { const sec = document.createElement('div'); sec.className = 'su-sec su-ct-list'; const tt = CO.today(); ct.open.slice().sort((a, b) => ((b.eta && b.eta <= tt) - (a.eta && a.eta <= tt)) || (a.eta || '9999').localeCompare(b.eta || '9999')).forEach((r) => { const d0 = cline(r); d0.append(csChip(r.content_status)); const mm = d0.querySelector('.m'); if (r.eta && r.eta < tt) { mm.classList.add('bad'); mm.textContent = CO.diffDays(r.eta, tt) + 'd late'; } else if (r.eta === tt) { mm.classList.add('warn'); mm.textContent = 'Today'; } sec.append(d0); }); box.append(sec); }
      if (!ct.open.length) { const f = document.createElement('p'); f.className = 'su-free'; f.textContent = 'No open content tasks.'; box.append(f); }
      const t = CO.today(), wk = ct.doneIn(CO.addDays(t, -6), t).length;
      if (wk) { const d = document.createElement('p'); d.className = 'su-done'; d.textContent = wk + (wk === 1 ? ' content task' : ' content tasks') + ' completed in the last 7 days (by ETA)'; box.append(d); }
      return box;
    }
    // a card with more tasks below fades at the bottom until scrolled to the end
    const suFade = (card) => { const f = () => card.classList.toggle('more-below', card.scrollHeight - card.scrollTop - card.clientHeight > 4); card.addEventListener('scroll', f, { passive: true }); requestAnimationFrame(f); };
    /* ---------- Work order (sequence) ----------
       Each card lists the person's ready tasks as one numbered queue: 1 = start here, 2-3 = next, the rest later.
       Automatic order: overdue (most late first), due today, changes requested (the client is waiting), WIP, then
       everything else; within each, priority (P0 first) then ETA. A lead, or the person themselves, can drag to set
       their own sequence; it is saved for the whole team (Studio sheet "Order" tab; the task sheets are never touched).
       New tasks join the saved order where the automatic order would put them. */
    const SQ = { orders: null, at: 0, busy: false, off: false };
    async function sqLoad(force) {
      if (A.mode !== 'auth') { SQ.off = true; return; } // the shared order needs sign-in
      if (SQ.busy || (!force && Date.now() - SQ.at < 60000)) return;
      SQ.busy = true; SQ.at = Date.now();
      try { const b = await callApi({ action: 'suOrder' }, true); if (b && b.ok) { SQ.orders = b.orders || {}; SQ.off = false; } else if (b && /unknown_action/.test(b.error || '')) SQ.off = true; } catch (e) { /* keeps the automatic order */ }
      SQ.busy = false; SQ.memo = null;
      if (SU.pd && SU.pd.on) SU.redraw = true; else if (curTab() === 'standup') dash.draw('standup');
      ['mine', 'attn', 'tw'].forEach((d) => dash.draw(d)); // Overview and My work follow the same order
    }
    /* One order for everyone: a task's place in its designer's work order (Stand-up), used by Overview and My work
       to order tasks inside their date groups. Lower = pick up first; tasks outside any queue go last. */
    function seqRank(r) {
      const rows = CO.rows() || [];
      if (!SQ.memo || SQ.memo.rows !== rows || SQ.memo.orders !== SQ.orders) SQ.memo = { rows, orders: SQ.orders, by: new Map() };
      let best = 1e6;
      (r.list || []).forEach((name) => {
        let m = SQ.memo.by.get(name);
        if (!m) { m = new Map(); sequence({ name, all: rows.filter((x) => x.list.includes(name) && (x.open || x.awaiting)) }).list.forEach((x, i) => m.set(x.uid, i)); SQ.memo.by.set(name, m); }
        if (m.has(r.uid)) best = Math.min(best, m.get(r.uid));
      });
      return best;
    }
    window.CO_SQ = { load: sqLoad, rank: seqRank };
    const PRI = (p) => { const m = String(p || '').match(/p\s*(\d)/i); return m ? +m[1] : 5; };
    const isLead = () => A.mode === 'key' || isOwner() || isAdmin() || perm('assign') || (pageOk('standup') && !!(A.user && A.user.perms && A.user.perms.scope === 'all'));
    const canReorder = (name) => !SQ.off && name !== 'Unassigned' && (isLead() || (A.user && myDesigner() === name));
    function sequence(c) {
      const t = CO.today(), tier = new Map();
      const ready = c.all.filter((r) => !r.awaiting);
      ready.forEach((r) => { const d = r.due; tier.set(r.uid, d === 'overdue' ? 0 : d === 'today' ? 1 : r.stage === 'Changes requested' ? 2 : r.stage === 'WIP' ? 3 : 4); });
      const cmp = (a, b) => tier.get(a.uid) - tier.get(b.uid) || (tier.get(a.uid) === 0 ? (a.eta || '').localeCompare(b.eta || '') : 0) || PRI(a.priority) - PRI(b.priority) || (a.eta || '9999').localeCompare(b.eta || '9999') || String(a.id).localeCompare(String(b.id)); // overdue: most late first
      const saved = SQ.orders && SQ.orders[c.name], ids = saved && saved.order && saved.order.length ? saved.order : null;
      if (!ids) return { list: ready.slice().sort(cmp), custom: null, tier, t };
      const pos = new Map(ids.map((u, i) => [u, i]));
      const known = ready.filter((r) => pos.has(r.uid)).sort((a, b) => pos.get(a.uid) - pos.get(b.uid));
      const list = known.slice();
      ready.filter((r) => !pos.has(r.uid)).sort(cmp).forEach((r) => { const i = list.findIndex((k) => cmp(r, k) < 0); if (i < 0) list.push(r); else list.splice(i, 0, r); });
      return { list, custom: saved, tier, t };
    }
    async function saveOrder(who, ids, label) {
      const prev = SQ.orders && SQ.orders[who] ? SQ.orders[who] : null;
      const sent = SQ.sent || (SQ.sent = {}), n = (SQ.n = (SQ.n || 0) + 1); // sent = the server's time of this page's last save per person
      SQ.orders = Object.assign({}, SQ.orders || {}, { [who]: { local: true, order: ids, by: (A.user && (myDesigner() || A.user.name)) || 'You', at: new Date().toISOString() } });
      dash.draw('standup');
      try {
        // in line behind other saves from this page; a busy sheet is tried again instead of failing at once
        const b = await inTurn(async () => {
          const base = prev && !prev.local ? prev.at || '' : sent[who] || '';
          for (let i = 0; ; i++) {
            let r, er;
            try { r = await callApi({ action: 'suOrder', set: true, who, order: ids, base }, true); } catch (e) { er = e; }
            const why = er ? String(er.message || er) : r && !r.ok && !r.conflict ? String(r.error || '') : '';
            if (i >= 4 || !/busy|try again|lock|timed? ?out|failed to fetch|network/i.test(why)) { if (er) throw er; if (r && r.ok && r.orders && r.orders[who]) sent[who] = r.orders[who].at || ''; return r; }
            if (i === 0) toast('Google Sheets is busy, still saving the order…');
            await new Promise((w) => setTimeout(w, [1500, 4000, 8000, 15000][i]));
          }
        });
        if (b && b.conflict) { SQ.orders = b.orders || SQ.orders; SQ.memo = null; SQ.at = Date.now(); dash.draw('standup'); ['mine', 'attn', 'tw'].forEach((d) => dash.draw(d)); toast((b.by ? b.by.split(' ')[0] : 'Someone') + ' changed ' + who.split(' ')[0] + '\'s order just now. Showing the latest; move it again if needed.', true); return; }
        if (!b || !b.ok) throw new Error((b && b.error) || 'not saved');
        if (n !== SQ.n && SQ.orders[who] && SQ.orders[who].local) return; // a newer move is on its way
        SQ.orders = b.orders || SQ.orders; SQ.at = Date.now(); SQ.memo = null; ['mine', 'attn', 'tw'].forEach((d) => dash.draw(d));
        toast(label || (ids.length ? 'Order saved for ' + who.split(' ')[0] : 'Back to the automatic order'), false, { label: 'Undo', fn: () => saveOrder(who, prev ? prev.order : [], 'Order restored') });
      } catch (er) {
        SQ.orders = Object.assign({}, SQ.orders, { [who]: prev }); if (!prev) delete SQ.orders[who];
        dash.draw('standup'); toast('Could not save the order: ' + er.message, true);
      }
    }
    function queueBlock(c) {
      const q = sequence(c); if (!q.list.length) return null;
      const box = document.createElement('div'); box.className = 'su-sec su-q';
      const h = document.createElement('div'); h.className = 'su-q-h';
      const ht = document.createElement('h3'); ht.textContent = 'Work order · ' + q.list.length; h.append(ht);
      if (q.custom) {
        const tag = document.createElement('span'); tag.className = 'su-q-tag'; tag.textContent = 'Set by ' + String(q.custom.by || '').split(' ')[0]; tag.title = 'Custom order' + (q.custom.at ? ', ' + CO.istDateTime(q.custom.at) : '') + '. New tasks join it by due date and priority.'; h.append(tag);
        if (canReorder(c.name)) { const rb = document.createElement('button'); rb.type = 'button'; rb.className = 'su-q-reset'; rb.textContent = 'Reset'; rb.title = 'Go back to the automatic order (due date, then priority)'; rb.addEventListener('click', () => saveOrder(c.name, [])); h.append(rb); }
      } else { const tag = document.createElement('span'); tag.className = 'su-q-tag auto'; tag.textContent = 'Auto'; tag.title = 'Overdue first, then due today, changes, WIP and the rest; P0 before P1; earliest ETA first.' + (canReorder(c.name) ? ' Drag to set your own order.' : ''); h.append(tag); }
      box.append(h);
      const ul = document.createElement('div'); ul.className = 'su-q-list'; ul.dataset.who = c.name;
      const band = (txt, cls) => { const b = document.createElement('div'); b.className = 'su-band ' + cls; b.textContent = txt; ul.append(b); };
      q.list.forEach((r, i) => {
        if (i === 0) band('Start here', 'b-now'); else if (i === 1) band('Next', 'b-next'); else if (i === 3) band('Later', 'b-later');
        const d = line(r); d.classList.add('qi', i === 0 ? 'q-now' : i < 3 ? 'q-next' : 'q-later');
        const n = document.createElement('span'); n.className = 'su-n'; n.textContent = i + 1; d.prepend(n);
        const tr = q.tier.get(r.uid); if (tr === 2) d.classList.add('q-chg'); if (tr === 3) d.classList.add('q-wip');
        ul.append(d);
      });
      box.append(ul);
      if (canReorder(c.name)) ul.addEventListener('keydown', (e) => {
        if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        const it = e.target.closest('.su-item[data-uid]'); if (!it) return; e.preventDefault(); e.stopPropagation();
        const ids = q.list.map((r) => r.uid), i = ids.indexOf(it.dataset.uid), j = i + (e.key === 'ArrowUp' ? -1 : 1);
        if (i < 0 || j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]]; SU.focus = it.dataset.uid; SU.blink = { uid: it.dataset.uid, at: Date.now() };
        saveOrder(c.name, ids, 'Moved to #' + (j + 1));
      });
      return box;
    }
    /* Pointer-based drag (mouse, pen and touch; touch drags from the grip). The task lifts into a floating copy, a gap
       opens where it will land, the card and page scroll near their edges, Esc cancels. Inside the same card it
       reorders; onto another person's card it reassigns (leads only). Redraws wait until the drop. */
    function suPointer(root, reassign) {
      if (root._suPtr) return; root._suPtr = true;
      root.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const it = e.target.closest('.su-item.dnd'); if (!it || e.target.closest('button, a, input, select')) return;
        if (e.pointerType !== 'mouse' && !e.target.closest('.su-grip')) return;
        const card = it.closest('.su'); if (!card || !card._c) return;
        const st = { it, card, c: card._c, uid: it.dataset.uid, kind: it.dataset.kind, inQ: !!it.closest('.su-q-list'), x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, id: e.pointerId, on: false };
        SU.pd = st;
        if (e.pointerType !== 'mouse') { e.preventDefault(); begin(st); }
        const move = (ev) => { if (ev.pointerId !== st.id) return; st.x = ev.clientX; st.y = ev.clientY; if (!st.on) { if (Math.hypot(st.x - st.x0, st.y - st.y0) < 5) return; begin(st); } ev.preventDefault(); track(st); };
        const up = (ev) => { if (ev.pointerId !== st.id) return; done(); if (st.on) finish(st, false); else SU.pd = null; };
        const cancel = () => { done(); if (st.on) finish(st, true); else SU.pd = null; };
        const key = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); cancel(); } };
        const done = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('keydown', key, true); };
        addEventListener('pointermove', move, { passive: false }); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('keydown', key, true);
      });
      function begin(st) {
        st.on = true; const r = st.it.getBoundingClientRect(); st.dx = st.x0 - r.left; st.dy = st.y0 - r.top;
        const f = st.it.cloneNode(true); f.classList.add('su-float'); f.classList.remove('saved', 'moving', 'lifted'); f.removeAttribute('tabindex'); f.style.width = r.width + 'px'; f.style.left = r.left + 'px'; f.style.top = r.top + 'px'; document.body.append(f); st.f = f;
        const ph = document.createElement('div'); ph.className = 'su-ph'; ph.style.height = r.height + 'px'; st.it.after(ph); st.ph = ph; st.home = { parent: ph.parentNode, next: ph.nextSibling };
        st.it.classList.add('lifted'); document.body.classList.add('su-dragging'); st.card.classList.add('drag-from');
        const loop = () => { if (!st.on) return; autoScroll(st); st.raf = requestAnimationFrame(loop); }; st.raf = requestAnimationFrame(loop);
        track(st);
      }
      function cardAt(x, y) { const el = document.elementFromPoint(x, y); return el ? el.closest('[data-draw="standup"] .su') : null; }
      function track(st) {
        st.f.style.transform = 'translate(' + (st.x - st.x0) + 'px,' + (st.y - st.y0) + 'px) rotate(.6deg)';
        const tc = cardAt(st.x, st.y);
        document.querySelectorAll('.su.drop-on, .su.drop-no').forEach((x) => { if (x !== tc) x.classList.remove('drop-on', 'drop-no'); });
        st.tc = tc; st.mode = '';
        if (tc === st.card && st.inQ && canReorder(st.c.name)) {
          const list = tc.querySelector('.su-q-list'); const sibs = [...list.querySelectorAll('.su-item:not(.lifted)')];
          const before = sibs.find((s0) => { const b = s0.getBoundingClientRect(); return st.y < b.top + b.height / 2; });
          if (before) { if (st.ph.nextSibling !== before) { const prevBand = before.previousElementSibling && before.previousElementSibling.classList.contains('su-band') && before !== sibs[0] ? before.previousElementSibling : null; list.insertBefore(st.ph, prevBand || before); } } else if (sibs.length) { const last = sibs[sibs.length - 1]; if (last.nextSibling !== st.ph) last.after(st.ph); }
          st.ph.hidden = false; st.mode = 'order';
        } else if (tc && tc !== st.card && tc.classList.contains('drop-ok') && isLead()) {
          st.ph.hidden = true; tc.classList.add('drop-on'); st.mode = 'move';
        } else {
          st.ph.hidden = false; if (st.ph.parentNode !== st.home.parent) st.home.parent.insertBefore(st.ph, st.home.next && st.home.next.parentNode === st.home.parent ? st.home.next : null);
          if (tc && tc !== st.card) tc.classList.add('drop-no');
        }
      }
      function autoScroll(st) {
        const E = 56, sp = (d) => Math.ceil((E - d) / 4);
        const sc = st.tc && st.tc.scrollHeight > st.tc.clientHeight + 2 ? st.tc : null;
        if (sc) { const b = sc.getBoundingClientRect(); if (st.y < b.top + E && sc.scrollTop > 0) { sc.scrollTop -= sp(st.y - b.top); track(st); } else if (st.y > b.bottom - E) { sc.scrollTop += sp(b.bottom - st.y); track(st); } }
        if (st.y < E) scrollBy(0, -sp(st.y)); else if (st.y > innerHeight - E) scrollBy(0, sp(innerHeight - st.y));
      }
      function finish(st, cancelled) {
        cancelAnimationFrame(st.raf); st.on = false;
        const list = st.ph.parentNode && st.ph.parentNode.classList.contains('su-q-list') ? st.ph.parentNode : null;
        let ids = null;
        if (!cancelled && st.mode === 'order' && list && !st.ph.hidden) {
          ids = []; [...list.children].forEach((n) => { if (n === st.ph) ids.push(st.uid); else if (n.classList.contains('su-item') && n !== st.it && n.dataset.uid) ids.push(n.dataset.uid); });
        }
        const fx = st.f; st.ph.remove(); st.it.classList.remove('lifted');
        document.body.classList.remove('su-dragging'); document.querySelectorAll('.su.drop-on, .su.drag-from, .su.drop-no').forEach((x) => x.classList.remove('drop-on', 'drag-from', 'drop-no'));
        // the click that ends a drag must not open the task
        const eat = (ev) => { ev.stopPropagation(); ev.preventDefault(); }; addEventListener('click', eat, true); setTimeout(() => removeEventListener('click', eat, true), 60);
        const was = st.c && SU.cards ? sequence(st.c).list.map((r) => r.uid) : [];
        SU.pd = null;
        if (ids && ids.join('|') !== was.join('|')) {
          fx.remove(); SU.blink = { uid: st.uid, at: Date.now() };
          saveOrder(st.c.name, ids, 'Moved to #' + (ids.indexOf(st.uid) + 1) + ' for ' + st.c.name.split(' ')[0]);
        } else if (!cancelled && st.mode === 'move' && st.tc && st.tc._c) {
          fx.remove(); reassign({ uid: st.uid, kind: st.kind, from: st.c.name }, st.tc, st.tc._c, st.x, st.y);
        } else {
          // back home: the floating copy glides to where the task is
          const r = st.it.getBoundingClientRect();
          if (!RM() && fx.animate) { fx.animate([{ transform: fx.style.transform }, { transform: 'translate(' + (r.left - parseFloat(fx.style.left)) + 'px,' + (r.top - parseFloat(fx.style.top)) + 'px)' }], { duration: 180, easing: 'ease-out' }).onfinish = () => fx.remove(); } else fx.remove();
        }
        if (SU.redraw) { SU.redraw = false; dash.draw('standup'); }
      }
    }
    dash.draw('standup', (el) => {
      if (SU.pd && SU.pd.on) { SU.redraw = true; return; } // never redraw under a drag
      if (CO.notReady(el, 'box')) return;
      sqLoad();
      const rs = CO.rows(), t = CO.today(), wkAgo = CO.addDays(t, -6);
      const people = new Map();
      CO.team().byKey.forEach((m) => { if (m.status === 'Active' && !EF.hidden(m.name)) people.set(m.name, []); });
      rs.forEach((r) => {
        const recentDone = r.done && r.ddate && r.ddate >= wkAgo && r.ddate <= t;
        if (CO.CLOSED.has(r.stage) && !recentDone) return;
        if (!r.list.length) { if (r.open || r.awaiting) { if (!people.has('Unassigned')) people.set('Unassigned', []); people.get('Unassigned').push(r); } return; }
        // Inactive people appear only while they still hold open work, so it can be reassigned.
        r.list.forEach((d) => { if (EF.hidden(d) || (!CO.isActive(d) && !r.open)) return; if (!people.has(d)) people.set(d, []); people.get(d).push(r); });
      });
      // Content-only writers have no design card unless they hold design work; every content writer gets a card.
      [...people.keys()].forEach((k) => { if (CT.contentOnly(k) && !people.get(k).length) people.delete(k); });
      CT.writers().forEach((w) => { if (!people.has(w)) people.set(w, []); });
      // The Creative Head is left out of the stand-up for now (owner's request, Nov 2026); set SU_HEAD to true to show them again.
      const SU_HEAD = false;
      if (!SU_HEAD) [...people.keys()].forEach((k) => { if (/creative head/i.test(EF.role(k) || '') || /^anmol\b/i.test(k)) people.delete(k); });
      const p = dash.params();
      if (p.designer && p.designer !== '__none') [...people.keys()].forEach((k) => { if (k !== p.designer) people.delete(k); });
      if (p.designer === '__none') [...people.keys()].forEach((k) => { if (k !== 'Unassigned') people.delete(k); });
      const notLateOrToday = (r) => r.due !== 'overdue' && r.due !== 'today';
      // Everything assigned counts: ready work and work still with the content team (shown and counted alike, the
      // latter marked). Overdue and due-today come from the ETA for both.
      const dueOf = (r) => (r.open ? r.due : !r.eta ? '' : r.eta < t ? 'overdue' : r.eta === t ? 'today' : '');
      const cards = [...people].map(([name, list]) => {
        const open = list.filter((r) => r.open), aw = list.filter((r) => r.awaiting), all = open.concat(aw);
        return { name, open, all, overdue: all.filter((r) => dueOf(r) === 'overdue').sort(byEta), today: all.filter((r) => dueOf(r) === 'today'),
          wip: open.filter((r) => r.stage === 'WIP' && notLateOrToday(r)).sort(byEta),
          changes: open.filter((r) => r.stage === 'Changes requested' && notLateOrToday(r)).sort(byEta),
          next: open.filter((r) => r.stage !== 'WIP' && r.stage !== 'Changes requested' && notLateOrToday(r)).sort(byEta),
          review: list.filter((r) => r.shared), done: list.filter((r) => r.done),
          await: aw.sort(byEta),
          content: CT.writers().includes(name) ? CT.of(name, rs) : null };
      });
      const sort = p.susort || 'urgent';
      cards.sort((a, b) => (a.name === 'Unassigned') - (b.name === 'Unassigned') || (sort === 'name' ? a.name.localeCompare(b.name)
        : sort === 'load' ? CO.sumQty(b.all) - CO.sumQty(a.all) || a.name.localeCompare(b.name)
        : b.overdue.length - a.overdue.length || b.today.length - a.today.length || CO.sumQty(b.all) - CO.sumQty(a.all) || a.name.localeCompare(b.name)));
      el.replaceChildren();
      SU.cards = cards;
      dash.draw('su-summary');
      if (!cards.length) { const n = document.createElement('p'); n.className = 'co-note'; n.textContent = 'No active team members match these filters.'; el.append(n); return; }
      /* Drag a task onto someone's card to reassign it (Admins and people allowed to reassign). The same save as the
         task editor's Designer field, so permissions, live sync, the activity log and retries all work as usual. */
      // anyone who sees the whole team's stand-up can drag (the web app checks the same rule)
      const canMove = () => A.mode === 'key' || isOwner() || isAdmin() || perm('assign') || (pageOk('standup') && !!(A.user && A.user.perms && A.user.perms.scope === 'all'));
      SU.moving = SU.moving || new Set();
      const blinkOn = (n) => { const B = SU.blink, el0 = B ? Date.now() - B.at : 9e9; if (el0 > 2400) return; n.classList.add('saved'); n.style.animationDelay = (-el0) + 'ms'; clearTimeout(n._bt); n._bt = setTimeout(() => { n.classList.remove('saved'); n.style.animationDelay = ''; }, 2400 - el0); };
      // reassign: drop a task on someone else's card (the same save as the task editor's Designer / Content Owner field)
      const reassign = async (D, card, c, x, y) => {
          const target = c.name === 'Unassigned' ? '' : c.name;
          const r = (S.tasks || []).find((x) => x.uid === D.uid); if (!r || !TASK_SAVE) return;
          // a content task dropped on a writer's card changes its Content Owner; every other drop changes the Designer
          const field = D.kind === 'owner' && card.dataset.writer === '1' ? 'owner' : 'designer', cur = field === 'owner' ? [String(r.owner || '').trim()].filter(Boolean) : (r.list && r.list.length ? r.list : String(r.designers || '').split(/\s*\+\s*/)).filter(Boolean), was = cur.join(', ');
          if ((cur.length === 1 && cur[0] === target) || (!target && !was)) return;
          const label = (r.id || r.brand) + ' · ' + CO.topicText(r), what = field === 'owner' ? 'content' : 'task';
          SU.land = { uid: D.uid, to: c.name, x, y, at: Date.now() };
          try {
            SU.moving.add(D.uid);
            try { await TASK_SAVE(r, { [field]: target }, field === 'designer' ? { designer: was } : { owner: was }); } finally { SU.moving.delete(D.uid); }
            // saved: only that task's edges glow and blink three times, softly (the member card is untouched)
            SU.blink = { uid: D.uid, at: Date.now() }; // drawn by suDnD, so it carries on through the refresh that follows a save
            requestAnimationFrame(() => document.querySelectorAll('[data-draw="standup"] .su-item[data-uid="' + CSS.escape(D.uid) + '"]').forEach(blinkOn));
            toast(label + (target ? ' · ' + what + ' moved to ' + target.split(' ')[0] : ' · unassigned'), false, { label: 'Undo', fn: async () => { const now = (S.tasks || []).find((x) => x.uid === D.uid); if (now) { SU.land = { uid: D.uid, to: D.from, x: innerWidth / 2, y: innerHeight / 2, at: Date.now() }; try { await TASK_SAVE(now, { [field]: was }, { [field]: target }); toast('Moved back to ' + (was || 'Unassigned')); } catch (er) { toast(er.message, true); } } } });
          } catch (er) { SU.land = null; toast('Could not move ' + label + ': ' + er.message, true); }
      };
      const suDnD = (card, c) => {
        card._c = c;
        const mayOrder = canReorder(c.name), mayMove = canMove();
        if (!mayOrder && !mayMove) return;
        card.querySelectorAll('.su-item[data-uid]').forEach((it) => {
          const kind = it.closest('.su-ct-list') ? 'owner' : 'designer', inQ = !!it.closest('.su-q-list');
          if (SU.moving && SU.moving.has(it.dataset.uid)) it.classList.add('moving');
          if (SU.blink && SU.blink.uid === it.dataset.uid) blinkOn(it);
          if (!mayMove && !inQ) return; // team members reorder their own queue only
          it.classList.add('dnd'); it.dataset.kind = kind;
          const g = document.createElement('span'); g.className = 'su-grip'; g.setAttribute('aria-hidden', 'true'); g.innerHTML = '<svg viewBox="0 0 12 18"><circle cx="3" cy="3" r="1.5"/><circle cx="9" cy="3" r="1.5"/><circle cx="3" cy="9" r="1.5"/><circle cx="9" cy="9" r="1.5"/><circle cx="3" cy="15" r="1.5"/><circle cx="9" cy="15" r="1.5"/></svg>'; it.append(g);
          if (inQ) it.title = 'Drag to change the order' + (mayMove ? ', or onto someone\'s card to reassign' : '') + ' · Alt + ↑ / ↓ moves it with the keyboard';
          if (SU.land && SU.land.uid === it.dataset.uid && SU.land.to === c.name && Date.now() - SU.land.at < 8000) {
            const L = SU.land; SU.land = null;
            requestAnimationFrame(() => {
              const r0 = it.getBoundingClientRect(), dx = L.x - (r0.left + r0.width / 2), dy = L.y - (r0.top + r0.height / 2);
              if (!RM()) it.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px) scale(.96)', opacity: .6 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
            });
          }
        });
        if (mayMove && !/– Inactive User$/.test(c.name)) { card.classList.add('drop-ok'); if (c.content) card.dataset.writer = '1'; }
      };
      cards.forEach((c) => {
        const cOnly = c.content && CT.contentOnly(c.name) && !c.all.length;
        const card = document.createElement('article'); card.className = 'su ' + (c.overdue.length ? 'late' : c.all.length || (cOnly && c.content.open.length) ? 'busy' : 'free') + (c.content ? ' has-content' : '');
        const head = document.createElement('div'); head.className = 'su-head';
        const nm = document.createElement('span'); nm.className = 'su-name'; nm.append(CO.av(c.name === 'Unassigned' ? '?' : c.name, 'lg' + (c.name === 'Unassigned' ? ' none' : '')), c.name);
        const mem = CO.member(c.name);
        if (mem.role) { const r = document.createElement('span'); r.className = 'su-role'; r.textContent = mem.role; nm.append(r); }
        if (mem.status === 'New' && c.name !== 'Unassigned') { const n = document.createElement('span'); n.className = 'tag-new'; n.textContent = 'New'; nm.append(n); }
        if (mem.status === 'Inactive') { const n = document.createElement('span'); n.className = 'tag-new'; n.textContent = 'Inactive · reassign'; nm.append(n); }
        const load = document.createElement('span'); load.className = 'su-load'; load.append(CO.num(cOnly ? c.content.open.length : CO.sumQty(c.all))); const sm = document.createElement('small'); sm.textContent = cOnly ? 'content open' : c.all.length === 1 ? 'task' : 'tasks'; load.title = cOnly ? '' : 'All assigned work: ' + c.open.length + ' ready, ' + c.await.length + ' waiting on content (with reviewers or done not counted)'; load.append(sm);
        head.append(nm, load); card.append(head);
        const stats = document.createElement('div'); stats.className = 'su-stats';
        const st = (n, lab, cls, color) => { if (!n) return; const s = document.createElement('span'); s.className = 'chip ' + cls; if (color) s.style.color = color; s.textContent = n + ' ' + lab; stats.append(s); };
        // when: overdue and due today; then every open task by status (they add up to the number on the right)
        st(c.overdue.length, 'overdue', 's-bad'); st(c.today.length, 'due today', 's-warn');
        st(c.open.filter((r) => r.stage === 'To be picked').length, 'TBP', 's-mute'); st(c.open.filter((r) => r.stage === 'WIP').length, 'WIP', '', CO.stageColor('WIP'));
        st(c.open.filter((r) => r.stage === 'Changes requested').length, 'Changes', 's-lav'); st(c.open.filter((r) => !['To be picked', 'WIP', 'Changes requested'].includes(r.stage)).length, 'other', 's-mute');
        st(c.await.length, 'content pending', 's-content'); st(c.review.length, 'pending approval', 's-lav');
        if (stats.childNodes.length) card.append(stats);
        // tasks still with the content team join the day they are due (overdue, today) or wait in their own list
        const awLater = c.await.filter((r) => !r.eta || r.eta > t);
        { const q = queueBlock(c); if (q) card.append(q); }
        { const w = section('Waiting on content · can\'t start yet', c.await); if (w) { w.classList.add('su-wait'); card.append(w); } }
        const onlyContent = c.content && CT.contentOnly(c.name) && !c.all.length && !c.review.length && !c.done.length;
        if (!c.all.length && !onlyContent) { const f = document.createElement('p'); f.className = 'su-free'; const adm0 = A.mode !== 'auth' || isAdmin(); f.textContent = (c.review.length ? 'No open design work, ' + c.review.length + ' with reviewers.' : 'No open design work.') + (adm0 ? ' Free to take new tasks.' : ''); card.append(f); }
        if (c.done.length) { const d = document.createElement('p'); d.className = 'su-done'; const nd = CO.sumQty(c.done); d.textContent = CO.num(nd) + (nd === 1 ? ' creative' : ' creatives') + ' delivered in the last 7 days (by ETA)'; card.append(d); }
        if (c.content) card.append(contentBlock(c.content, c.name));
        el.append(card); suFade(card); suDnD(card, c);
      });
      suPointer(el, reassign);
      if (SU.focus) { const f = el.querySelector('.su-item[data-uid="' + CSS.escape(SU.focus) + '"]'); SU.focus = null; if (f) f.focus({ preventScroll: true }); }
    });
  })();

  /* ================= Day plan (Stand-up) =================
     Each person's tasks for the day, saved by the web app at 10:00 IST (open tasks due today or overdue, and work in
     progress), plus tasks that come into scope during the day. Today's statuses are live; past days show their
     end-of-day status. Before 10:00 a preview from the live data is shown. */
  const DP = { view: LS.get('co.suview', 'cards'), date: '', data: null, busy: false, at: 0, open: new Set(), phase: '' };
  const DPG = [['done', 'Done', 'Delivered'], ['review', 'Under review', 'Under review'], ['client', 'With client', 'Shared'], ['wip', 'WIP', 'WIP'], ['changes', 'Changes', 'Changes requested'], ['tbp', 'To be picked', 'To be picked'], ['other', 'Other', '']];
  const dpGroup = (st) => st === 'Delivered' ? 'done' : st === 'Under review' ? 'review' : st === 'Shared' || st === 'No update' ? 'client' : st === 'WIP' ? 'wip' : st === 'Changes requested' ? 'changes' : st === 'To be picked' ? 'tbp' : 'other';
  function dpSetView(v) {
    DP.view = v; LS.set('co.suview', v);
    document.querySelectorAll('[data-suview]').forEach((b) => { const on = b.dataset.suview === v; b.setAttribute('aria-selected', String(on)); b.classList.toggle('on', on); });
    document.querySelector('[data-draw="standup"]').hidden = v === 'plan';
    document.querySelector('[data-draw="su-summary"]').hidden = v === 'plan';
    document.getElementById('su-sort').hidden = v === 'plan';
    document.querySelector('[data-draw="dayplan"]').hidden = v !== 'plan';
    if (v === 'plan') { dpLoad(); dash.draw('dayplan'); }
  }
  document.querySelectorAll('[data-suview]').forEach((b) => b.addEventListener('click', () => flip(() => dpSetView(b.dataset.suview))));
  async function dpLoad(force) {
    if (A.mode !== 'auth' || !A.user || DP.busy || (!force && DP.data && DP.data.date === (DP.date || DP.data.today) && Date.now() - DP.at < 60000)) return;
    DP.busy = true;
    try { const b = await callApi({ action: 'dayplan', date: DP.date || undefined }, true); if (b.ok) { DP.data = JSON.parse(JSON.stringify(b).replace(/"To be planned"/g, '"To be picked"')); DP.at = Date.now(); /* day plans saved before the rename say To be planned */ } else DP.err = b.error; } catch (e) { DP.err = e.message; }
    DP.busy = false; dash.draw('dayplan');
  }
  setInterval(() => { if (DP.view === 'plan' && curTab() === 'standup' && document.visibilityState === 'visible') dpLoad(true); }, 60 * 1000);
  // Live rows for today (and the preview before 10:00): the same rule the web app uses.
  const dpPreview = () => { const t = CO.today(), out = []; (CO.rows(true) || []).forEach((r) => { if (!(r.open && ((r.eta && r.eta <= t) || r.stage === 'WIP' || r.stage === 'Changes requested'))) return; r.list.forEach((p) => out.push({ person: p, uid: r.uid, id: r.id, brand: r.brand, topic: CO.topicText(r), type: r.type, qty: r.qty || 1, cls: CO.cls(r), start: r.stage, now: r.stage, added: 'Preview' })); }); return out; };
  /* Four phases a stand-up walks through (assigned, picked up, out for approval, delivered). The exact sheet status
     stays on each task. Layout: the day at a glance (the phase steps double as filters), then one lane per person with
     equal-size task cards that wrap, so the whole team fits on a screen or two. */
  const DPP = [['todo', 'Not started', 'Assigned, not picked up'], ['doing', 'In progress', 'WIP and changes'], ['review', 'In review', 'Review or with client'], ['done', 'Delivered', 'Done today']];
  const dpPhase = (st) => { if (st === 'Rejected') return 'done'; const g = dpGroup(st); return g === 'done' ? 'done' : g === 'review' || g === 'client' ? 'review' : g === 'wip' || g === 'changes' ? 'doing' : g === 'tbp' ? 'todo' : 'other'; };
  const dpEl = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const dpDays = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  const dpWords = (t, n) => { const w = String(t || '').trim().split(/\s+/).filter(Boolean); return w.length > n ? w.slice(0, n).join(' ') + '...' : w.join(' '); };
  const DP_ORDER = { doing: 0, review: 1, todo: 2, done: 3, moved: 4, other: 5 };
  dash.draw('dayplan', (el) => {
    if (DP.view !== 'plan') return;
    if (!DP.data && !DP.busy && A.mode === 'auth' && A.user && Date.now() - (DP.tried || 0) > 15000) { DP.tried = Date.now(); setTimeout(() => dpLoad(), 0); } // signed in after the view opened (at most every 15 s if it fails)
    el.replaceChildren();
    const d = DP.data, live = new Map((CO.rows(true) || []).map((r) => [r.uid, r]));
    const today = d ? d.today : CO.today(), future = !!DP.date && DP.date > today, day = future ? DP.date : d ? d.date : today, isToday = day === today;
    let rows = d && d.rows && !future ? d.rows.slice() : [];
    const preview = future || (isToday && (!d || d.waiting || !rows.length));
    // an upcoming day: the tasks due that day as the sheets stand now (rescheduled and reassigned work shows at once)
    if (future) rows = (CO.rows(true) || []).filter((r) => r.open && r.eta === day).flatMap((r) => r.list.map((p) => ({ person: p, uid: r.uid, id: r.id, brand: r.brand, topic: CO.topicText(r), type: r.type, qty: r.qty || 1, cls: CO.cls(r), start: r.stage, now: r.stage, added: 'Preview', eta: r.eta })));
    else if (preview) rows = dpPreview();
    // tasks that came into today since the last save (ETA moved to today, picked up) show at once
    if (isToday && !preview) { const have = new Set(rows.map((x) => x.person + '|' + x.uid)); dpPreview().forEach((y) => { if (!have.has(y.person + '|' + y.uid)) rows.push(Object.assign(y, { added: 'During the day', etaPlan: '' })); }); }
    if (isToday) rows = rows.map((x) => { const r = live.get(x.uid); return Object.assign({}, x, { now: !r ? 'Removed from the sheet' : r.list.includes(x.person) ? r.stage : 'Reassigned', to: r && !r.list.includes(x.person) ? r.list.join(', ') : '', eta: r ? r.eta : x.etaNow || '' }); });
    else rows = rows.map((x) => Object.assign({}, x, { eta: x.etaNow || '' }));
    const p = dash.params(); if (p.designer && p.designer !== '__none') rows = rows.filter((x) => x.person === p.designer);
    rows.forEach((x) => {
      x.ph = dpPhase(x.now);
      // ETA moved to a later day (in the sheet or here): the task has shifted out of this day's plan
      x.moved = x.ph !== 'done' && x.ph !== 'other' && !!x.eta && x.eta > day && (x.etaPlan ? x.eta !== x.etaPlan : !['WIP', 'Changes requested'].includes(x.start));
      if (x.moved) x.ph = 'moved';
      x.late = x.ph !== 'done' && x.ph !== 'other' && x.ph !== 'moved' && x.eta && x.eta < day ? dpDays(x.eta, day) : 0; x.picked = dpPhase(x.start) === 'todo' && ['doing', 'review', 'done'].includes(x.ph); x.isNew = x.added === 'During the day';
    });
    const active = rows.filter((x) => x.ph !== 'other' && x.ph !== 'moved');
    const cnt = (xs) => { const o = { todo: 0, doing: 0, review: 0, done: 0, other: 0, moved: 0 }; xs.forEach((x) => { o[x.ph]++; }); return o; };
    const tot = cnt(rows);
    if (DP.phase && !tot[DP.phase]) DP.phase = '';

    // ---- The day at a glance
    const hero = dpEl('div', 'co-card dp-hero');
    const top = dpEl('div', 'dp-hero-top');
    const tl = dpEl('div', 'dp-title');
    tl.append(dpEl('h2', 'co-h2', isToday ? 'Today’s plan' : future ? 'Coming up: ' + CO.fmtDate(day, true) : 'Plan for ' + CO.fmtDate(day, true)),
      dpEl('p', 'co-note', future ? 'Preview: the tasks due that day as the sheets stand now. The plan is saved at 10:00 IST on the day.' : preview ? (d && d.waiting ? 'Saved at 10:00 IST. Until then, a live preview from the sheets.' : 'Live preview from the sheets.') : isToday ? 'Saved at 10:00 IST · statuses update live' : 'How the day ended'));
    const sel = dpEl('select', 'co-select'); sel.setAttribute('aria-label', 'Day');
    const nextDays = []; { let x = today; while (nextDays.length < 2) { x = new Date(Date.parse(x) + 864e5).toISOString().slice(0, 10); if (![0, 6].includes(new Date(x + 'T00:00:00Z').getUTCDay())) nextDays.push(x); } }
    nextDays.slice().reverse().forEach((x) => sel.append(new Option('Coming up: ' + CO.fmtDate(x, true) + ' (preview)', x)));
    const days = [today].concat(((d && d.days) || []).filter((x) => x !== today && x < today));
    days.forEach((x) => sel.append(new Option(x === today ? 'Today, ' + CO.fmtDate(x) : CO.fmtDate(x, true), x)));
    sel.value = day; sel.addEventListener('change', () => { const v = sel.value; DP.date = v === today ? '' : v; DP.phase = ''; if (v > today) { dash.draw('dayplan'); return; } DP.data = null; dash.draw('dayplan'); dpLoad(true); });
    top.append(tl, sel); hero.append(top);
    if (!d && DP.busy) hero.append(dpEl('p', 'co-note', 'Loading the day’s plan…'));
    if (!active.length && !(DP.busy && !d)) { hero.append(dpEl('p', 'dp-empty', isToday ? 'Nothing is due, overdue or in progress for anyone today.' : 'No plan was saved for this day.')); el.append(hero); return; }
    const body = dpEl('div', 'dp-hero-body');
    const big = dpEl('div', 'dp-big');
    const bnw = dpEl('div', 'dp-big-n'); bnw.append(dpEl('b', '', CO.num(tot.done)), dpEl('span', 'dp-of', '/' + CO.num(active.length)));
    const pct = Math.round(tot.done / Math.max(1, active.length) * 100);
    const meter = dpEl('div', 'dp-meter'); meter.setAttribute('role', 'img'); meter.setAttribute('aria-label', pct + '% delivered');
    const fill = dpEl('i', ''); fill.style.width = Math.max(pct, 3) + '%'; const knob = dpEl('span', 'dp-knob', pct + '%'); fill.append(knob); meter.append(fill);
    big.append(bnw, dpEl('span', 'dp-big-l', isToday ? 'delivered so far' : 'delivered'), meter);
    // phase steps: also filters for the lanes below
    const steps = dpEl('div', 'dp-steps'); steps.setAttribute('role', 'group'); steps.setAttribute('aria-label', 'Show tasks by phase');
    const stepBtn = (k, label, hint, n) => {
      const b = dpEl('button', 'dp-step' + (k ? ' ph-' + k : ' ph-all') + ((DP.phase || '') === k ? ' on' : '') + (n ? '' : ' zero')); b.type = 'button'; b.setAttribute('aria-pressed', String((DP.phase || '') === k));
      b.append(dpEl('b', '', CO.num(n)), dpEl('span', '', label), dpEl('small', '', hint));
      if (k) { const bar = dpEl('i', 'dp-step-bar'); bar.style.setProperty('--w', Math.round(n / Math.max(1, active.length) * 100) + '%'); b.append(bar); }
      b.addEventListener('click', () => { DP.phase = DP.phase === k ? '' : k; dash.draw('dayplan'); });
      steps.append(b);
    };
    stepBtn('', 'All tasks', 'Everyone’s day', active.length);
    DPP.forEach(([k, l, hint]) => stepBtn(k, l, hint, tot[k]));
    body.append(big, steps); hero.append(body);
    const flags = [];
    const late = active.filter((x) => x.late).length, chg = rows.filter((x) => x.now === 'Changes requested').length, picked = rows.filter((x) => x.picked).length, added = rows.filter((x) => x.isNew).length;
    const byP = new Map(); rows.forEach((x) => { if (!byP.has(x.person)) byP.set(x.person, []); byP.get(x.person).push(x); });
    const idle = [...byP].filter(([, xs]) => xs.some((x) => x.ph === 'todo') && !xs.some((x) => x.ph === 'doing' || x.ph === 'review' || x.ph === 'done')).map(([n]) => n.split(' ')[0]);
    if (late) flags.push(['bad', late + (late === 1 ? ' task' : ' tasks') + ' past the ETA']);
    if (chg) flags.push(['warn', chg + ' waiting on changes']);
    if (idle.length) flags.push(['mute', idle.length === 1 ? idle[0] + ' hasn’t picked anything up yet' : idle.length + ' haven’t picked anything up: ' + idle.slice(0, 4).join(', ') + (idle.length > 4 ? '…' : '')]);
    if (picked && !preview) flags.push(['ok', picked + ' picked up since the morning']);
    if (added) flags.push(['info', added + ' added during the day']);
    if (tot.other) flags.push(['mute', tot.other + ' reassigned or removed']);
    const fl = dpEl('div', 'dp-flags'); flags.forEach(([c, t]) => fl.append(dpEl('span', 'dp-flag f-' + c, t)));
    if (tot.moved) { const mv = dpEl('button', 'dp-flag f-moved' + (DP.phase === 'moved' ? ' on' : ''), tot.moved + (tot.moved === 1 ? ' task' : ' tasks') + ' moved to another day'); mv.type = 'button'; mv.setAttribute('aria-pressed', String(DP.phase === 'moved')); mv.title = 'Their ETA was moved to a later day. Show them'; mv.addEventListener('click', () => { DP.phase = DP.phase === 'moved' ? '' : 'moved'; dash.draw('dayplan'); }); fl.append(mv); }
    if (fl.children.length) hero.append(fl);
    el.append(hero);

    // ---- Lanes: one per person, equal-size task cards
    const board = dpEl('div', 'co-card dp-lanes');
    const people = [...byP].map(([name, xs]) => [name, xs, xs.filter((x) => !DP.phase || x.ph === DP.phase)]).filter(([, , vis]) => vis.length)
      .sort((a, b) => { const ca = cnt(a[1]), cb = cnt(b[1]); return (cb.todo + cb.doing + cb.review) - (ca.todo + ca.doing + ca.review) || b[1].length - a[1].length || a[0].localeCompare(b[0]); });
    if (!people.length) board.append(dpEl('p', 'dp-empty', 'No tasks in this phase.'));
    const MAX = 8;
    people.forEach(([name, xs, vis]) => {
      const c = cnt(xs), act = xs.filter((x) => x.ph !== 'other'), open = DP.open.has(name);
      const lane = dpEl('section', 'dp-lane'); lane.setAttribute('aria-label', name);
      const who = dpEl('div', 'dp-lane-who'); const tm = CO.team().resolve(name);
      const nm = dpEl('div', 'dp-nm'); nm.append(dpEl('b', '', name), dpEl('span', '', (tm && tm.role) || 'Team'));
      const stat = dpEl('div', 'dp-lane-stat'); const sn = dpEl('b', '', c.done + '/' + act.length); stat.append(sn, dpEl('span', '', 'delivered'));
      const pb = dpEl('div', 'dp-pbar'); pb.setAttribute('role', 'img'); pb.setAttribute('aria-label', DPP.filter(([k]) => c[k]).map(([k, l]) => c[k] + ' ' + l).join(', '));
      DPP.forEach(([k]) => { if (!c[k]) return; const s2 = dpEl('i', 'ph-' + k); s2.style.flexGrow = c[k]; pb.append(s2); });
      const chips = dpEl('div', 'dp-lane-chips'); DPP.concat([['moved', 'Moved']]).forEach(([k, l]) => { if (c[k]) { const ch = dpEl('span', 'dp-mini ph-' + k); ch.append(dpEl('i', ''), document.createTextNode(c[k] + ' ' + l)); chips.append(ch); } });
      who.append(nm, stat, pb, chips);
      const grid = dpEl('div', 'dp-cards');
      const list = vis.slice().sort((a, b) => DP_ORDER[a.ph] - DP_ORDER[b.ph] || (b.late - a.late) || String(a.brand).localeCompare(String(b.brand)));
      const cap = open || list.length <= MAX + 1 ? list.length : MAX;
      list.slice(0, cap).forEach((x) => grid.append(dpTask(x, live)));
      if (list.length > cap || (open && list.length > MAX + 1)) {
        const more = dpEl('button', 'dp-card dp-morecard'); more.type = 'button'; more.setAttribute('aria-expanded', String(open));
        more.append(dpEl('b', '', open ? 'Show less' : '+' + (list.length - cap)), dpEl('span', '', open ? '' : 'more tasks'));
        more.addEventListener('click', () => flip(() => { if (open) DP.open.delete(name); else DP.open.add(name); dash.draw('dayplan'); }));
        grid.append(more);
      }
      lane.append(who, grid); board.append(lane);
    });
    el.append(board);
  });
  const DP_FINE = { 'Changes requested': 'Changes', 'Shared': 'With client', 'No update': 'Client: no update', 'To be picked': 'To be picked', 'WIP': 'WIP', 'Under review': 'Under review', 'Delivered': 'Delivered', 'Rejected': 'Rejected' };
  function dpTask(x, live) {
    const r = live.get(x.uid), chg = x.now === 'Changes requested';
    const t = dpEl('article', 'dp-card dp-tk ph-' + x.ph + (chg ? ' chg' : '') + (x.late ? ' is-late' : ''));
    if (r) { t.dataset.uid = x.uid; t.tabIndex = 0; t.setAttribute('role', 'button'); t.setAttribute('aria-label', [x.brand, x.id, x.type, DP_FINE[x.now] || x.now].filter(Boolean).join(', ') + '. Open to edit'); }
    const r1 = dpEl('div', 'dp-tk-r1');
    r1.append(dpEl('b', 'dp-brand', x.brand || 'No brand'));
    /* New / Picked up sits beside the brand, so the bottom row only holds status + Internal/External and never clips */
    if (x.isNew) r1.append(dpEl('span', 'dp-flag2', 'New'));
    else if (x.picked && x.ph !== 'done') r1.append(dpEl('span', 'dp-flag2', 'Picked up'));
    const go = dpEl('span', 'dp-go'); go.setAttribute('aria-hidden', 'true'); go.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 11.5 11.5 4.5M6 4.5h5.5V10"/></svg>'; r1.append(go);
    const r2 = dpEl('div', 'dp-tk-r2');
    if (x.id) r2.append(dpEl('span', 'dp-id', x.id));
    r2.append(dpEl('span', 'dp-type', (x.type || 'Unspecified') + (x.qty > 1 ? ' ×' + x.qty : '')));
    if (x.late) { const l = dpEl('span', 'dp-late', x.late + 'd late'); l.title = x.late + ' days past the ETA'; r2.append(l); }
    const desc = dpEl('p', 'dp-desc', dpWords(x.topic, 4) || '—'); if (x.topic) desc.title = x.topic;
    const r3 = dpEl('div', 'dp-tk-r3');
    const stTxt = x.ph === 'moved' ? 'Moved to ' + CO.fmtDate(x.eta) : x.now === 'Reassigned' && x.to ? 'Now with ' + x.to.split(',')[0].split(' ')[0] : DP_FINE[x.now] || x.now;
    const st = dpEl('span', 'dp-st'); st.append(dpEl('span', 'dp-st-t', stTxt)); st.title = stTxt; r3.append(st);
    r3.append(dpEl('span', 'dp-src ' + (x.cls === 'External' ? 'ext' : 'int'), x.cls === 'External' ? 'External' : 'Internal'));
    t.append(r1, r2, desc, r3);
    return t;
  }
  setTimeout(() => dpSetView(DP.view), 0);

  /* ================= Brand packages (Brands page) =================
     A brand buys a package (e.g. 5 AI UGC, 2 AI Catalogue, 3 Static). Delivered = completed (DONE) creatives of that
     brand and creative type from the purchase date, from the sheet(s) the package counts; they fill the oldest open
     package first, then the next. Remaining = purchased - delivered. Requests still open for the brand are shown
     against what is left, so nothing beyond the package is picked up. Owner only, unless the owner grants view/edit. */
  const PK = { list: null, busy: false, err: '', edit: null, form: { kind: 'Fixed', basis: 'creatives' } };
  const pkPerm = () => (A.mode !== 'auth' || !A.user ? '' : A.user.owner ? 'edit' : (A.user.perms && A.user.perms.packages) || '');
  const pkNorm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const pkBrand = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); // brands match whatever the spacing
  function pkSetPrices(pr) { PK.priceList = pr.prices || []; PK.gst = pr.gst; PK.prices = {}; PK.priceList.forEach((x) => { PK.prices[pkNorm(x.type)] = x.price; }); }
  async function pkLoad() {
    if (!pkPerm() || PK.busy) return; PK.busy = true;
    try {
      const [b, pr] = await Promise.all([callApi({ action: 'packages' }, true), callApi({ action: 'pricing' }, true).catch(() => ({ ok: false }))]);
      if (pr && pr.ok) pkSetPrices(pr);
      if (b.ok) { PK.list = b.packages; PK.err = ''; } else PK.err = b.error === 'forbidden' ? '' : (b.error || 'Packages could not load');
    } catch (e) { PK.err = e.message; }
    PK.busy = false; dash.draw('packages');
  }
  /* Package types. Fixed: creatives per type, bought once. Monthly plan: creatives per type each month, billed every
     month from the start date (a month that is not used up does not roll over). Custom: a number of creatives (any
     type, or per type) or an amount spent at a rate per creative type. */
  const PK_KIND = { Fixed: 'Fixed package', Monthly: 'Monthly plan', Custom: 'Custom package' };
  const pkKind = (p) => (p.kind === 'Monthly' || p.kind === 'Custom' ? p.kind : 'Fixed');
  const pkByAmount = (p) => (pkKind(p) === 'Custom' || pkKind(p) === 'Monthly') && p.basis === 'amount';
  const pkAddMonths = (d, n) => { const [y, m, dd] = d.split('-').map(Number), t = new Date(Date.UTC(y, m - 1 + n, 1)), last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(dd, last)); return t.toISOString().slice(0, 10); };
  const pkPrevDay = (d) => new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10);
  // A monthly plan's billing months, from the start date up to today (or the end date).
  function pkCycles(p) {
    const out = [], stop = p.end && p.end < CO.today() ? p.end : CO.today();
    for (let i = 0; i < 600; i++) { const from = pkAddMonths(p.date, i); if (from > stop) break; out.push({ n: i + 1, from, to: pkPrevDay(pkAddMonths(p.date, i + 1)) }); }
    return out;
  }
  const pkItems = (p) => p.items.map((it) => ({ type: it.type, key: pkNorm(it.type), qty: it.qty || 0, rate: it.rate || 0, used: 0, over: 0, open: 0, raw: 0, carryIn: 0, carryOut: 0 }));
  /* Delivered creatives (DONE, from the sheets) counted against a brand's packages: monthly plans first (that month's
     allowance), then fixed and custom packages, oldest first. What is delivered beyond a type's quantity is recorded as
     extra on that type; a creative type the package does not include is recorded as "not in the package". */
  // Price list (₹, excluding GST) and GST rate, from Access › Pricing.
  const pkPrice = (type) => { const m = PK.prices || {}; const v = m[pkNorm(type)]; return v == null ? null : v; };
  const pkGst = () => (PK.gst == null ? 18 : PK.gst);
  // What one creative costs in a budget package: the package's own rate for that type, else its "any type" rate, else the price list.
  const pkRateOf = (x, type) => { const k = pkNorm(type), it = x.items.find((i) => i.key === k && i.rate) || x.items.find((i) => i.key === 'any type' && i.rate); return it ? it.rate : pkPrice(type); };
  /* A budget ledger: the creatives delivered in order, each at its price. What goes past the budget is extra: in a
     monthly plan it counts toward the next month (value and creatives), otherwise it stays as extra. */
  function pkSettle(ledger, budget, inV, inN) {
    let run = inV, extraN = 0, unpriced = 0; const byType = new Map();
    ledger.sort((a, b) => a.date.localeCompare(b.date)).forEach((e) => {
      const b2 = byType.get(e.type) || { type: e.type, n: 0, cost: 0, unpriced: 0, extra: 0 }; byType.set(e.type, b2); b2.n++;
      if (e.cost == null) { unpriced++; b2.unpriced++; return; }
      b2.cost += e.cost; const before = run; run += e.cost; if (run > budget + 0.001) { extraN++; b2.extra++; if (before < budget) { /* the creative that crosses the line counts as extra */ } }
    });
    const spent = run, excess = Math.max(0, spent - budget);
    return { spent, used: Math.min(spent, budget), left: Math.max(0, budget - spent), excess, extraN: excess > 0 ? Math.max(1, extraN) : 0, inV, inN, unpriced, byType: [...byType.values()].sort((a, b) => b.cost - a.cost) };
  }
  function pkAlloc(pkgs) {
    const rows = CO.rows(true) || [], out = new Map(), byBrand = new Map();
    const ps = pkgs.map((p) => {
      const x = { p, kind: pkKind(p), amount: pkByAmount(p), items: pkItems(p), outside: new Map(), value: 0, overValue: 0, cycles: null, shared: 0, rejected: 0, ledger: [], openN: 0, openCost: 0 };
      if (x.kind === 'Monthly') x.cycles = pkCycles(p).map((c) => Object.assign(c, { items: pkItems(p), outside: new Map(), ledger: [] }));
      return x;
    }).sort((a, b) => (a.kind === 'Monthly' ? 0 : 1) - (b.kind === 'Monthly' ? 0 : 1) || a.p.date.localeCompare(b.p.date) || String(a.p.created || '').localeCompare(String(b.p.created || '')));
    ps.forEach((x) => { out.set(x.p.id, x); const k = pkBrand(x.p.brand); if (!byBrand.has(k)) byBrand.set(k, []); byBrand.get(k).push(x); });
    const clsOf = (r) => (r.source === 'Paid' ? 'External' : 'Internal');
    const itemFor = (items, tk) => items.find((i) => i.key === tk) || items.find((i) => i.key === 'any type');
    const fits = (x, tk) => x.amount || !!itemFor(x.items, tk); // a budget package takes any creative type
    const cycleOf = (x, d) => x.cycles && x.cycles.find((c) => c.from <= d && d <= c.to);
    // Shared with the client (awaiting approval) and rejected by the client, counted separately from delivered
    rows.forEach((r) => {
      const sh = r.stage === 'Shared' || r.stage === 'No update', rj = r.stage === 'Rejected'; if (!sh && !rj) return;
      const list = byBrand.get(pkBrand(r.brand)); if (!list) return; const d = r.eta || r.req || '', cls = clsOf(r), tk = pkNorm(r.type);
      list.forEach((x) => { if (x.p.status === 'Closed' || !pkCountsFrom(x.p, cls) || d < x.p.date || (x.p.end && d > x.p.end)) return; if (!fits(x, tk)) return; if (x.kind === 'Monthly') { const c = x.cycles[x.cycles.length - 1]; if (!c || d < c.from) return; } if (sh) x.shared++; else x.rejected++; });
    });
    rows.forEach((r) => {
      if (!r.open) return; const list = byBrand.get(pkBrand(r.brand)); if (!list) return;
      const tk = pkNorm(r.type), cls = clsOf(r);
      list.forEach((x) => {
        if (!pkCountsFrom(x.p, cls)) return;
        let items = x.items;
        if (x.kind === 'Monthly') { const c = x.cycles[x.cycles.length - 1]; if (!c || (r.req || '') < c.from) return; items = c.items; } else if ((r.req || '') < x.p.date) return;
        if (x.amount) { x.openN++; x.openCost += pkRateOf(x, r.type) || 0; return; }
        const it = itemFor(items, tk); if (it) it.open += r.qty || 1;
      });
    });
    rows.filter((r) => r.stage === 'Delivered' && r.ddate && byBrand.has(pkBrand(r.brand))).sort((a, b) => a.ddate.localeCompare(b.ddate)).forEach((r) => {
      const D = r.ddate, tk = pkNorm(r.type), cls = clsOf(r);
      const cands = byBrand.get(pkBrand(r.brand)).filter((x) => x.p.status !== 'Closed' && x.p.date <= D && (!x.p.end || D <= x.p.end) && pkCountsFrom(x.p, cls));
      let units = r.qty || 1, last = null;
      for (const x of cands) {
        const cyc = x.kind === 'Monthly' ? cycleOf(x, D) : null; if (x.kind === 'Monthly' && !cyc) continue;
        if (x.amount) { for (let i = 0; i < units; i++) (cyc ? cyc.ledger : x.ledger).push({ type: r.type || 'Unspecified', cost: pkRateOf(x, r.type), date: D, id: r.id }); units = 0; last = null; break; }
        const it = itemFor(cyc ? cyc.items : x.items, tk); if (!it) continue; last = { x, it };
        if (x.kind === 'Monthly') { it.raw += units; units = 0; break; } // a plan's extra carries to the next month (worked out below)
        const take = Math.min(units, it.qty - it.used);
        if (take > 0) { it.used += take; units -= take; }
        if (!units) break;
      }
      if (!units) return;
      if (last) last.it.over += units; // delivered beyond what was bought
      else if (cands.length) { const x = cands[cands.length - 1], cyc = x.kind === 'Monthly' ? cycleOf(x, D) : null, m = cyc ? cyc.outside : x.outside; m.set(r.type || 'Unspecified', (m.get(r.type || 'Unspecified') || 0) + units); } // a type the package does not include
    });
    ps.forEach((x) => {
      if (x.amount) {
        const budget = x.p.amount || 0;
        if (x.cycles) { let inV = 0, inN = 0; x.cycles.forEach((c, i) => { c.money = pkSettle(c.ledger, budget, inV, inN); const last2 = i === x.cycles.length - 1; c.money.carryV = last2 ? 0 : c.money.excess; c.money.carryN = last2 ? 0 : c.money.extraN; inV = c.money.carryV; inN = c.money.carryN; }); x.money = x.cycles.length ? x.cycles[x.cycles.length - 1].money : pkSettle([], budget, 0, 0); }
        else x.money = pkSettle(x.ledger, budget, 0, 0);
        return;
      }
      // Monthly plans by quantity: what is delivered beyond a month's quantity counts toward the next month.
      if (x.kind !== 'Monthly' || !x.cycles) return; const carry = new Map();
      x.cycles.forEach((c, i) => c.items.forEach((it) => { it.carryIn = carry.get(it.key) || 0; const tot = it.raw + it.carryIn; it.used = Math.min(tot, it.qty); const ex = Math.max(0, tot - it.qty); it.carryOut = ex; if (i < x.cycles.length - 1) carry.set(it.key, ex); else it.over = ex; }));
    });
    return out;
  }
  const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  /* Orders: 1st, 2nd, 3rd… per brand, by purchase date (then when added), worked out every time, so they stay right
     after edits and deletions. */
  const ordinal = (n) => { const v = n % 100; return n + (v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'); };
  function pkOrders(list) {
    const by = new Map(), out = new Map();
    list.slice().sort((a, b) => a.date.localeCompare(b.date) || String(a.created || '').localeCompare(String(b.created || '')) || a.id.localeCompare(b.id)).forEach((p) => { const k = pkBrand(p.brand); if (!by.has(k)) by.set(k, []); by.get(k).push(p); });
    by.forEach((ps) => ps.forEach((p, i) => out.set(p.id, { n: i + 1, of: ps.length, all: ps })));
    return out;
  }
  const PKV = Object.assign({ view: 'orders', status: '', from: '', when: '', kind: '', sort: 'new', size: 20 }, (() => { try { return JSON.parse(LS.get('co.pkv', '{}')) || {}; } catch (e) { return {}; } })(), { q: '', brand: '', page: 1, open: '' });
  const pkSaveView = () => LS.set('co.pkv', JSON.stringify({ view: PKV.view, status: PKV.status, from: PKV.from, when: PKV.when, kind: PKV.kind, sort: PKV.sort, size: PKV.size }));
  const pkEl = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  /* One order's numbers. For a monthly plan: this month's allowance (and the whole plan so far); for an amount-based
     custom package: rupees spent of the amount; otherwise creatives delivered of those bought. Extra = delivered beyond a
     type's quantity, plus creative types the package does not include. */
  function pkFacts(p, x) {
    const today = CO.today(), kind = pkKind(p), sumUsed = (its) => its.reduce((a, it) => a + Math.min(it.used, it.qty), 0), sumQty = (its) => its.reduce((a, it) => a + it.qty, 0);
    const outN = (m) => [...m.values()].reduce((a, n) => a + n, 0);
    let items = x.items, outside = x.outside, total, used, left, overUnits, unit = 'cr', cycle = null, lifeTotal, lifeUsed, billed = p.amount || 0, next = '', ended = false;
    if (kind === 'Monthly') {
      cycle = x.cycles[x.cycles.length - 1] || null; items = cycle ? cycle.items : x.items; outside = cycle ? cycle.outside : x.outside;
      ended = !!(p.end && p.end < today); billed = x.cycles.length * (p.amount || 0); next = ended || !cycle ? '' : pkAddMonths(p.date, cycle.n);
      if (next && p.end && next > p.end) next = '';
      lifeTotal = x.cycles.reduce((a, c) => a + sumQty(c.items), 0); lifeUsed = x.cycles.reduce((a, c) => a + sumUsed(c.items), 0);
    }
    if (x.amount) {
      const m = x.money || pkSettle([], p.amount || 0, 0, 0);
      unit = '₹'; total = p.amount || 0; used = m.used; left = m.left; overUnits = m.extraN; lifeTotal = 0; lifeUsed = 0;
      x.value = m.spent; x.overValue = m.excess;
    } else {
      total = sumQty(items); used = sumUsed(items); left = Math.max(0, total - used); overUnits = items.reduce((a, it) => a + it.over, 0) + outN(outside);
      if (kind !== 'Monthly') { lifeTotal = total; lifeUsed = used; }
    }
    const open = x.amount ? x.openN : items.reduce((a, it) => a + it.open, 0);
    const priced = (PK.priceList || []).map((pp) => pp.price).filter((v) => v > 0).concat(x.items.map((it) => it.rate).filter(Boolean)), minRate = x.amount ? (priced.length ? Math.min(...priced) : Infinity) : 0;
    const done = x.amount ? left < minRate : left === 0;
    const st = p.status === 'Closed' ? 'closed' : kind === 'Monthly' ? (ended ? 'ended' : 'running') : done ? 'complete' : 'running';
    const due = items.filter((it) => !x.amount && it.qty > it.used).map((it) => ({ type: it.type, n: it.qty - it.used }));
    const extra = x.amount ? (x.money && x.money.excess > 0 ? [{ type: x.money.extraN === 1 ? 'creative' : 'creatives', n: x.money.extraN, amount: x.money.excess }] : []) : items.filter((it) => it.over).map((it) => ({ type: it.type, n: it.over })).concat([...outside].map(([t, n]) => ({ type: t, n, outside: true })));
    const attention = st === 'running' && (x.amount ? open > 0 && x.openCost > left : kind !== 'Monthly' && open > left);
    const gst = pkGst();
    return { money: x.money, gst, gstOf: (v) => Math.round(v * gst) / 100, openCost: x.openCost, shared: x.shared, rejected: x.rejected, kind, unit, total, used, left, overUnits, over: overUnits, open, st, attention, pct: total ? Math.min(100, Math.round(used / total * 100)) : 0, items, outside, cycle, lifeTotal, lifeUsed, billed, next, ended, due, extra, value: x.value, overValue: x.overValue };
  }
  /* Creatives for this brand in the order's current window (this month for a plan) that the order does not count, and
     why: delivered but in the other sheet, or not delivered yet (in review, with the client, in progress). */
  // Every package counts deliveries for its brand from BOTH sheets (owner's rule, Nov 2026), whatever it was created with.
  const pkCountsFrom = (p, cls) => true; // eslint-disable-line no-unused-vars
  function pkMissed(p, f) {
    const from = f.cycle ? f.cycle.from : p.date, to = [p.end, f.cycle ? f.cycle.to : '', CO.today()].filter(Boolean).sort()[0];
    const out = { other: 0, otherIds: [], otherSheet: '', review: 0, shared: 0, wip: 0 };
    (CO.rows(true) || []).forEach((r) => {
      if (pkBrand(r.brand) !== pkBrand(p.brand)) return; const cls = r.source === 'Paid' ? 'External' : 'Internal', inSheet = pkCountsFrom(p, cls);
      if (r.stage === 'Delivered') { if (!inSheet && r.ddate >= from && r.ddate <= to) { out.other++; out.otherIds.push((r.id || 'No ID') + ' · ' + (r.type || '') + ' · Design ETA ' + (r.eta ? CO.fmtDate(r.eta) : 'blank')); out.otherSheet = cls; } return; }
      const d = r.eta || r.req || ''; if (!inSheet || d < from || (p.end && d > p.end)) return;
      if (r.stage === 'Under review') out.review++; else if (r.stage === 'Shared' || r.stage === 'No update') out.shared++; else if (r.open) out.wip++;
    });
    return out;
  }
  const pkNum = (f, n) => (f.unit === '₹' ? inr(n) : CO.num(n));
  const pkWhen = (w, d) => { if (!w) return true; const t = CO.today(); if (w === 'month') return d.slice(0, 7) === t.slice(0, 7); if (w === '3m') { const x = new Date(t); x.setMonth(x.getMonth() - 3); return d >= x.toISOString().slice(0, 10); } if (w === 'year') return d.slice(0, 4) === t.slice(0, 4); if (w === 'lastyear') return d.slice(0, 4) === String(+t.slice(0, 4) - 1); return true; };
  dash.draw('packages', (el) => {
    const perm = pkPerm(); el.hidden = !perm; if (!perm) { el.replaceChildren(); return; }
    if (PK.list === null && !PK.busy) pkLoad();
    const hadFocus = document.activeElement && document.activeElement.id === 'pk-q' ? document.activeElement.selectionStart : null;
    el.replaceChildren();
    const head = pkEl('div', 'co-card-head');
    const l = pkEl('div'); l.append(pkEl('h2', 'co-h2', 'Brand packages'), pkEl('p', 'co-note', 'Fixed packages, monthly plans and custom packages: what each brand has bought, delivered, still due and any extra. Delivered counts update automatically from the sheets.')); head.append(l);
    if (perm === 'edit') { const add = pkEl('button', 'co-btn primary', 'Add package'); add.type = 'button'; add.addEventListener('click', () => pkOpen(null)); head.append(add); }
    el.append(head); collapser(el, 'packages', 'Brand packages');
    if (PK.err) { el.append(pkEl('p', 'co-note bad', PK.err)); return; }
    if (PK.list === null) { el.append(pkEl('p', 'co-note', 'Loading packages…')); return; }
    if (CO.status() !== 'ok') return;
    const all = PK.list.slice(), al = pkAlloc(all), ord = pkOrders(all), F = new Map(all.map((p) => [p.id, pkFacts(p, al.get(p.id))]));
    { // Issues: deliveries a running package does not count (they are in the other sheet), and budget packages with
      // deliveries of a creative type that has no price.
      const run = all.filter((p) => F.get(p.id).st === 'running'), miss = run.filter((p) => pkMissed(p, F.get(p.id)).other > 0), unp = run.filter((p) => { const m = (al.get(p.id) || {}).money; return m && m.unpriced > 0; });
      ISS.check('data|pk-missed', miss.length > 0, 'Packages', 'Deliveries not counted in packages', miss.length + ' running package' + (miss.length === 1 ? '' : 's') + ' (' + miss.slice(0, 8).map((p) => p.brand).join(', ') + ') have deliveries in the other sheet that they do not count. Open the order and set "Counts work from" to Both if they belong to it.', 'open-brands');
      ISS.check('data|pk-unpriced', unp.length > 0, 'Packages', 'Creative types without a price', unp.length + ' budget package' + (unp.length === 1 ? '' : 's') + ' (' + unp.slice(0, 8).map((p) => p.brand).join(', ') + ') have deliveries of a creative type with no price, so the amount used is too low. Add the price under Access → Pricing.', 'open-pricing');
    }
    if (!all.length) { el.append(pkEl('p', 'qn-empty', perm === 'edit' ? 'No packages yet. Add one with Add package; deliveries are counted automatically.' : 'No packages yet.')); return; }
    // brands (lifetime) and brands that need a new order
    const brands = new Map();
    all.forEach((p) => {
      const k = pkBrand(p.brand), f = F.get(p.id);
      if (!brands.has(k)) brands.set(k, { brand: p.brand, orders: [], bought: 0, used: 0, value: 0, left: 0, last: '', running: 0, renews: false, extra: 0 });
      const b = brands.get(k); b.orders.push(p); b.bought += f.lifeTotal; b.used += f.lifeUsed; b.value += f.billed; b.extra += f.overUnits;
      if (p.date >= b.last) { b.last = p.date; b.brand = p.brand; }
      if (f.st === 'running') { b.running++; if (f.kind === 'Monthly' || (f.unit === '₹' && !f.attention)) b.renews = true; else b.left += f.left; }
    });
    const rowsNow = CO.rows(true) || [];
    brands.forEach((b) => {
      const act = b.orders.filter((p) => p.status !== 'Closed'), since = (act.length ? act : b.orders).reduce((m, p) => (p.date < m ? p.date : m), '9999'), froms = new Set(b.orders.map((p) => p.from));
      b.open = rowsNow.filter((r) => r.open && pkBrand(r.brand) === pkBrand(b.brand) && (r.req || '') >= since && (froms.has('Both') || froms.has(r.source === 'Paid' ? 'External' : 'Internal'))).reduce((a, r) => a + (r.qty || 1), 0);
      b.need = b.renews ? 0 : Math.max(0, b.open - b.left); // a running monthly plan renews every month
    });
    // summary tiles
    const runningP = all.filter((p) => F.get(p.id).st === 'running'), monthly = runningP.filter((p) => pkKind(p) === 'Monthly');
    const bought = all.reduce((a, p) => a + F.get(p.id).lifeTotal, 0), deliv = all.reduce((a, p) => a + F.get(p.id).lifeUsed, 0);
    const due = runningP.reduce((a, p) => a + (F.get(p.id).unit === '₹' ? 0 : F.get(p.id).left), 0), extra = all.reduce((a, p) => a + F.get(p.id).overUnits, 0);
    const value = all.reduce((a, p) => a + F.get(p.id).billed, 0), perMonth = monthly.reduce((a, p) => a + (p.amount || 0), 0), repeat = [...brands.values()].filter((b) => b.orders.length > 1).length;
    const tiles = pkEl('div', 'pk-tiles');
    [['Orders', CO.num(all.length), runningP.length + ' running · ' + brands.size + ' brands', ''], ['Repeat clients', CO.num(repeat), brands.size ? Math.round(repeat / brands.size * 100) + '% of brands ordered again' : '', ''],
      ['Creatives delivered', CO.num(deliv) + ' / ' + CO.num(bought), bought ? Math.round(deliv / bought * 100) + '% of creatives bought' : '', ''], ['Still due', CO.num(due), 'on running orders (this month for plans)', ''],
      ['Extra delivered', CO.num(extra), extra ? 'beyond what was bought: check the orders' : 'nothing beyond what was bought', extra ? 'warn' : ''], ['Value (excl. GST)', inr(value), '+ GST ' + pkGst() + '% = ' + inr(value * (1 + pkGst() / 100)) + (perMonth ? ' · ' + inr(perMonth) + ' a month from plans' : ''), '']].forEach(([lab, v, s2, cls]) => {
      const t = pkEl('div', 'pk-tile' + (cls ? ' ' + cls : '')); t.append(pkEl('b', '', v), pkEl('span', '', lab)); if (s2) t.append(pkEl('small', '', s2));
      if (lab === 'Extra delivered' && extra) { t.tabIndex = 0; t.setAttribute('role', 'button'); t.title = 'Show orders with extra creatives'; const go = () => { PKV.view = 'orders'; PKV.status = 'over'; PKV.page = 1; pkSaveView(); dash.draw('packages'); }; t.addEventListener('click', go); t.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }); }
      tiles.append(t);
    });
    el.append(tiles);
    const need = [...brands.values()].filter((b) => b.need > 0).sort((a, b) => b.need - a.need);
    if (need.length) {
      const box = pkEl('div', 'pk-need'); const hd = pkEl('div', 'pk-need-h'); hd.append(pkEl('b', '', need.length === 1 ? '1 brand needs a new order' : need.length + ' brands need a new order'), pkEl('span', 'co-note', 'New requests in the sheets go beyond what these brands have bought. Is this a new order?')); box.append(hd);
      const ul = pkEl('div', 'pk-need-list');
      need.slice(0, 4).forEach((b) => {
        const it = pkEl('div', 'pk-need-i'); const tx = pkEl('div', 'pk-need-tx'); tx.append(pkEl('b', '', b.brand), pkEl('span', '', b.open + ' open request' + (b.open === 1 ? '' : 's') + ' · ' + (b.running ? b.left + ' left on ' + (b.running === 1 ? 'its running order' : 'its running orders') : (b.orders.length === 1 ? 'its order is complete' : 'all its orders are complete')) + ' · ' + b.orders.length + ' order' + (b.orders.length === 1 ? '' : 's') + ' so far'));
        it.append(tx);
        const v = pkEl('button', 'co-btn', 'History'); v.type = 'button'; v.addEventListener('click', () => { PKV.brand = b.brand; PKV.view = 'orders'; PKV.page = 1; PKV.open = ''; dash.draw('packages'); }); it.append(v);
        if (perm === 'edit') { const n = pkEl('button', 'co-btn primary', 'Add ' + ordinal(b.orders.length + 1) + ' order'); n.type = 'button'; n.addEventListener('click', () => pkOpen(null, { brand: b.brand })); it.append(n); }
        ul.append(it);
      });
      if (need.length > 4) { const m = pkEl('button', 'co-link', 'Show all ' + need.length); m.type = 'button'; m.addEventListener('click', () => { PKV.view = 'brands'; PKV.status = 'attention'; PKV.page = 1; dash.draw('packages'); }); ul.append(m); }
      box.append(ul); el.append(box);
    }
    // toolbar
    const bar = pkEl('div', 'pk-bar2');
    const sw = pkEl('label', 'pk-search'); const q = pkEl('input', 'co-input'); q.id = 'pk-q'; q.type = 'search'; q.placeholder = PKV.view === 'brands' ? 'Search brands' : 'Search brand, order ID or notes'; q.value = PKV.q; q.setAttribute('aria-label', 'Search packages'); sw.append(q);
    const seg = pkEl('div', 'seg pk-view'); seg.setAttribute('role', 'tablist');
    [['orders', 'Orders'], ['brands', 'Brands']].forEach(([k, t]) => { const b = pkEl('button', PKV.view === k ? 'on' : '', t); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(PKV.view === k)); b.addEventListener('click', () => { PKV.q = q.value; PKV.view = k; PKV.page = 1; PKV.open = ''; pkSaveView(); dash.draw('packages'); }); seg.append(b); });
    const mkSel = (label, key, opts) => { const s2 = pkEl('select', 'co-select'); s2.setAttribute('aria-label', label); opts.forEach(([v, t]) => s2.append(new Option(t, v))); s2.value = String(PKV[key]); s2.addEventListener('change', () => { PKV.q = q.value; PKV[key] = key === 'size' ? +s2.value : s2.value; PKV.page = 1; pkSaveView(); dash.draw('packages'); }); return s2; };
    const kindSel = mkSel('Package type', 'kind', [['', 'All packages'], ['Fixed', 'Fixed packages'], ['Monthly', 'Monthly plans'], ['Custom', 'Custom packages']]);
    const stSel = mkSel('Status', 'status', PKV.view === 'brands' ? [['', 'All brands'], ['running', 'With a running order'], ['attention', 'Need a new order'], ['repeat', 'Repeat clients'], ['over', 'With extra delivered'], ['complete', 'All orders complete']] : [['', 'Any status'], ['running', 'Running'], ['attention', 'Requests beyond package'], ['over', 'Extra delivered'], ['missed', 'Deliveries not counted'], ['complete', 'Complete or ended'], ['closed', 'Closed']]);
    const fromSel = mkSel('Sheet', 'from', [['', 'Any sheet'], ['External', 'External'], ['Internal', 'Internal'], ['Both', 'Internal + External']]);
    const whenSel = mkSel('Purchased', 'when', [['', 'Any time'], ['month', 'This month'], ['3m', 'Last 3 months'], ['year', 'This year'], ['lastyear', 'Last year']]);
    const sortSel = mkSel('Sort', 'sort', PKV.view === 'brands' ? [['new', 'Latest order first'], ['orders', 'Most orders'], ['left', 'Most still due'], ['extra', 'Most extra'], ['value', 'Highest value'], ['az', 'Brand A to Z']] : [['new', 'Newest first'], ['old', 'Oldest first'], ['left', 'Most still due'], ['extra', 'Most extra'], ['value', 'Highest value'], ['az', 'Brand A to Z']]);
    if (![...stSel.options].some((o) => o.value === PKV.status)) { PKV.status = ''; stSel.value = ''; } // a filter only one view has
    if (![...sortSel.options].some((o) => o.value === PKV.sort)) { PKV.sort = 'new'; sortSel.value = 'new'; }
    bar.append(sw, seg, kindSel, stSel, fromSel, whenSel); el.append(bar); sortSel.classList.add('pk-sort');
    const chips = pkEl('div', 'pk-chips'); el.append(chips);
    const res = pkEl('div', 'pk-res'); el.append(res);
    const pager = pkEl('div', 'pk-pager'); el.append(pager);
    const isDone = (st) => st === 'complete' || st === 'ended';
    function results() {
      const ql = PKV.q.toLowerCase().trim();
      chips.replaceChildren(); res.replaceChildren(); pager.replaceChildren();
      const active = [];
      if (PKV.brand) active.push(['Brand: ' + PKV.brand, () => { PKV.brand = ''; }]);
      if (PKV.kind) active.push([kindSel.options[kindSel.selectedIndex].text, () => { PKV.kind = ''; }]);
      if (PKV.status) active.push([stSel.options[stSel.selectedIndex].text, () => { PKV.status = ''; }]);
      if (PKV.from) active.push([fromSel.options[fromSel.selectedIndex].text, () => { PKV.from = ''; }]);
      if (PKV.when) active.push(['Purchased: ' + whenSel.options[whenSel.selectedIndex].text, () => { PKV.when = ''; }]);
      if (ql) active.push(['“' + PKV.q.trim() + '”', () => { PKV.q = ''; }]);
      let items;
      if (PKV.view === 'brands') {
        items = [...brands.values()].filter((b) => (!PKV.brand || pkBrand(b.brand) === pkBrand(PKV.brand)) && (!ql || b.brand.toLowerCase().includes(ql))
          && (!PKV.kind || b.orders.some((p) => pkKind(p) === PKV.kind)) && (!PKV.from || b.orders.some((p) => p.from === PKV.from)) && (!PKV.when || b.orders.some((p) => pkWhen(PKV.when, p.date)))
          && (!PKV.status || (PKV.status === 'running' ? b.running > 0 : PKV.status === 'attention' ? b.need > 0 : PKV.status === 'repeat' ? b.orders.length > 1 : PKV.status === 'over' ? b.extra > 0 : b.running === 0)));
        const so = { new: (a, b) => b.last.localeCompare(a.last), orders: (a, b) => b.orders.length - a.orders.length, left: (a, b) => b.left - a.left, extra: (a, b) => b.extra - a.extra, value: (a, b) => b.value - a.value, az: (a, b) => a.brand.localeCompare(b.brand) }[PKV.sort] || ((a, b) => b.last.localeCompare(a.last));
        items.sort((a, b) => so(a, b) || a.brand.localeCompare(b.brand));
      } else {
        items = all.filter((p) => { const f = F.get(p.id); return (!PKV.brand || pkBrand(p.brand) === pkBrand(PKV.brand)) && (!ql || (p.brand + ' ' + p.id + ' ' + (p.notes || '')).toLowerCase().includes(ql))
          && (!PKV.kind || pkKind(p) === PKV.kind) && (!PKV.from || p.from === PKV.from) && pkWhen(PKV.when, p.date)
          && (!PKV.status || (PKV.status === 'over' ? f.overUnits > 0 : PKV.status === 'missed' ? f.st === 'running' && pkMissed(p, f).other > 0 : PKV.status === 'attention' ? f.attention : PKV.status === 'complete' ? isDone(f.st) : f.st === PKV.status)); });
        const so = { new: (a, b) => b.date.localeCompare(a.date), old: (a, b) => a.date.localeCompare(b.date), left: (a, b) => F.get(b.id).left - F.get(a.id).left, extra: (a, b) => F.get(b.id).overUnits - F.get(a.id).overUnits, value: (a, b) => F.get(b.id).billed - F.get(a.id).billed, az: (a, b) => a.brand.localeCompare(b.brand) || b.date.localeCompare(a.date) }[PKV.sort];
        items.sort((a, b) => so(a, b) || b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
      }
      active.forEach(([t, undo]) => { const c = pkEl('button', 'pk-chip2'); c.type = 'button'; c.append(document.createTextNode(t), pkEl('i', '', '×')); c.setAttribute('aria-label', 'Remove filter: ' + t); c.addEventListener('click', () => { undo(); PKV.page = 1; pkSaveView(); dash.draw('packages'); }); chips.append(c); });
      if (active.length > 1) { const c = pkEl('button', 'co-link', 'Clear all'); c.type = 'button'; c.addEventListener('click', () => { PKV.brand = ''; PKV.kind = ''; PKV.status = ''; PKV.from = ''; PKV.when = ''; PKV.q = ''; PKV.page = 1; pkSaveView(); dash.draw('packages'); }); chips.append(c); }
      const total = items.length, pages = Math.max(1, Math.ceil(total / PKV.size)); PKV.page = Math.min(Math.max(1, PKV.page), pages);
      const from = (PKV.page - 1) * PKV.size, slice = items.slice(from, from + PKV.size);
      chips.append(pkEl('span', 'pk-count', total ? 'Showing ' + CO.num(from + 1) + '–' + CO.num(from + slice.length) + ' of ' + CO.num(total) + (PKV.view === 'brands' ? (total === 1 ? ' brand' : ' brands') : total === 1 ? ' order' : ' orders') : '')); chips.append(sortSel);
      if (!total) { const e = pkEl('div', 'pk-empty'); e.append(pkEl('b', '', 'Nothing matches'), pkEl('span', '', 'Try another search, or clear the filters.')); res.append(e); return; }
      const tbl = pkEl('table', 'co-table pk-table' + (PKV.view === 'brands' ? ' is-brands' : '')); const thead = pkEl('thead'); const hr = pkEl('tr'); const tb = pkEl('tbody');
      const cols = PKV.view === 'brands' ? [['Brand'], ['Orders'], ['Last order'], ['Delivered'], ['Still due', 'num'], ['Open requests', 'num'], ['Value', 'num']] : [['Order'], ['Type'], ['Purchased'], ['Delivered'], ['Still due', 'num'], ['Value', 'num'], ['Status'], ['']];
      cols.forEach(([c, cls]) => { const th = pkEl('th', cls || '', c); th.scope = 'col'; hr.append(th); }); thead.append(hr); tbl.append(thead, tb);
      const td = (tr, label, cls) => { const c = pkEl('td', cls || ''); c.dataset.l = label; tr.append(c); return c; };
      const extraPill = (n, title) => { const x = pkEl('span', 'pk-extra', '+' + CO.num(n) + ' extra'); if (title) x.title = title; return x; };
      const prog = (f, used, tot2, st, label) => { const w = pkEl('div', 'pk-prog s-' + st + (f && f.overUnits ? ' has-extra' : '')); const b = pkEl('span', 'pk-pbar2'); const fi = pkEl('i'); fi.style.width = (tot2 ? Math.min(100, used / tot2 * 100) : 0) + '%'; b.append(fi); const t = pkEl('span', 'pk-pn'); if (label) t.append(pkEl('small', '', label + ' ')); t.append(document.createTextNode((f ? pkNum(f, used) : CO.num(used)) + ' / ' + (f ? pkNum(f, tot2) : CO.num(tot2)))); w.append(b, t); if (f && f.overUnits) w.append(extraPill(f.overUnits, f.extra.map((e) => e.n + ' ' + e.type + (e.outside ? ' (not in the package)' : '')).join(', '))); return w; };
      if (PKV.view === 'brands') slice.forEach((b) => {
        const tr = pkEl('tr', 'pk-row'); tr.tabIndex = 0; tr.setAttribute('role', 'button'); tr.setAttribute('aria-label', b.brand + ': show order history');
        const c1 = td(tr, 'Brand', 'pk-brand-c'); c1.append(pkEl('b', '', b.brand)); if (b.orders.length > 1) c1.append(pkEl('span', 'pk-ord rep', 'Repeat client'));
        const kinds = [...new Set(b.orders.map(pkKind))]; c1.append(pkEl('small', 'pk-id', kinds.map((k) => PK_KIND[k]).join(' · ')));
        td(tr, 'Orders').append(pkEl('b', 'pk-big', CO.num(b.orders.length)));
        td(tr, 'Last order', 'pk-muted').textContent = CO.fmtDate(b.last, true);
        const dc = td(tr, 'Delivered'); dc.append(prog(null, b.used, b.bought, b.running ? 'running' : 'complete')); if (b.extra) dc.firstChild.append(extraPill(b.extra));
        td(tr, 'Still due', 'num').textContent = b.running ? (b.renews && !b.left ? 'Monthly' : CO.num(b.left)) : '—';
        const oc = td(tr, 'Open requests', 'num'); oc.textContent = CO.num(b.open); if (b.need) oc.append(pkEl('span', 'pk-flagdot', '+' + b.need + ' beyond'));
        td(tr, 'Value', 'num').textContent = inr(b.value);
        const go = () => { PKV.brand = b.brand; PKV.view = 'orders'; PKV.page = 1; PKV.open = ''; pkSaveView(); dash.draw('packages'); };
        tr.addEventListener('click', go); tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        tb.append(tr);
      });
      else slice.forEach((p) => {
        const f = F.get(p.id), o = ord.get(p.id), open = PKV.open === p.id, kind = pkKind(p);
        const tr = pkEl('tr', 'pk-row' + (open ? ' open' : '') + (f.overUnits ? ' has-extra' : '')); tr.tabIndex = 0; tr.setAttribute('aria-expanded', String(open)); tr.setAttribute('aria-label', p.brand + ', ' + ordinal(o.n) + ' order: details');
        const c1 = td(tr, 'Order', 'pk-brand-c'); c1.append(pkEl('b', '', p.brand)); if (o.of > 1) c1.append(pkEl('span', 'pk-ord' + (o.n > 1 ? ' rep' : ''), ordinal(o.n) + ' order')); c1.append(pkEl('small', 'pk-id', p.id));
        const kc = td(tr, 'Type'); kc.append(pkEl('span', 'pk-kind k-' + kind.toLowerCase(), (kind === 'Custom' ? 'Custom' : kind === 'Monthly' ? 'Monthly' : 'Fixed') + (pkByAmount(p) ? ' · ₹' : ''))); kc.append(pkEl('small', 'pk-id', p.from === 'Both' ? 'Int + Ext' : p.from));
        td(tr, kind === 'Monthly' ? 'Started' : 'Purchased', 'pk-muted').textContent = CO.fmtDate(p.date, true) + (kind === 'Monthly' && p.end ? ' – ' + CO.fmtDate(p.end, true) : '');
        const dcell = td(tr, kind === 'Monthly' ? 'Delivered this month' : 'Delivered'); dcell.append(prog(f, f.used, f.total, f.st, kind === 'Monthly' && f.cycle ? 'Month ' + f.cycle.n + ':' : ''));
        if (f.st === 'running') { const ms = pkMissed(p, f); if (ms.other) { const w = pkEl('span', 'pk-miss', ms.other + ' not counted: ' + ms.otherSheet + ' sheet'); w.title = 'Delivered for ' + p.brand + ' in the ' + ms.otherSheet + ' sheet, but this order counts only the ' + p.from + ' sheet. Open the order to fix it.'; dcell.append(w); } }
        td(tr, 'Still due', 'num').textContent = f.st === 'closed' || f.st === 'ended' ? '—' : pkNum(f, f.left);
        td(tr, 'Value', 'num').textContent = kind === 'Monthly' ? inr(p.amount) + ' /mo' : p.amount ? inr(p.amount) : '—'; tr.lastChild.title = 'Excluding GST';
        const sc = td(tr, 'Status'); sc.append(pkEl('span', 'pk-chip s-' + (f.attention ? 'attention' : f.st), f.attention ? 'Beyond package' : f.st === 'complete' ? 'Complete' : f.st === 'ended' ? 'Ended' : f.st === 'closed' ? 'Closed' : kind === 'Monthly' && f.next ? 'Bills ' + CO.fmtDate(f.next) : 'Running'));
        const cv = td(tr, '', 'pk-chev-c'); cv.append(pkEl('span', 'pk-chev'));
        const tog = () => { PKV.open = open ? '' : p.id; results(); };
        tr.addEventListener('click', tog); tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tog(); } });
        tb.append(tr);
        if (open) tb.append(pkDetail(p, f, o, al.get(p.id), perm, cols.length));
      });
      res.append(tbl);
      if (total > 20) {
        const nav = pkEl('nav', 'pk-pages'); nav.setAttribute('aria-label', 'Pages');
        const btn = (t, pg, dis, cur) => { const b = pkEl('button', 'pk-pg' + (cur ? ' on' : ''), t); b.type = 'button'; b.disabled = !!dis; if (cur) b.setAttribute('aria-current', 'page'); b.addEventListener('click', () => { PKV.page = pg; PKV.open = ''; results(); el.querySelector('.pk-bar2').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }); nav.append(b); };
        btn('‹', PKV.page - 1, PKV.page === 1); const set = new Set([1, pages, PKV.page - 1, PKV.page, PKV.page + 1].filter((x) => x >= 1 && x <= pages)); let prev = 0;
        [...set].sort((a, b) => a - b).forEach((n) => { if (n - prev > 1) nav.append(pkEl('span', 'pk-gap', '…')); btn(String(n), n, false, n === PKV.page); prev = n; });
        btn('›', PKV.page + 1, PKV.page === pages);
        const sz = mkSel('Rows per page', 'size', [['20', '20 per page'], ['50', '50 per page'], ['100', '100 per page']]); sz.value = String(PKV.size);
        pager.append(nav, sz);
      }
    }
    clearTimeout(PKV.qt); q.addEventListener('input', () => { clearTimeout(PKV.qt); PKV.qt = setTimeout(() => { if (!q.isConnected) return; PKV.q = q.value; PKV.page = 1; PKV.open = ''; results(); }, 120); });
    results();
    if (hadFocus !== null) { q.focus(); try { q.setSelectionRange(hadFocus, hadFocus); } catch (e) { /* ignore */ } }
  });
  // An order's details: per creative type (delivered, still due, extra), billing, notes and the brand's order history.
  function pkDetail(p, f, o, x, perm, span) {
    const tr = pkEl('tr', 'pk-detail'); const c = pkEl('td'); c.colSpan = span; tr.append(c);
    const g = pkEl('div', 'pk-det');
    const left = pkEl('div', 'pk-det-main');
    const kind = pkKind(p);
    // the headline: what is still due and what is extra, by type
    const sumLine = pkEl('div', 'pk-sumline');
    const dueTxt = f.due.length ? f.due.map((d) => d.n + ' ' + d.type).join(', ') + ' still due' : f.unit === '₹' ? inr(f.left) + ' of ' + inr(f.total) + ' left (excl. GST)' : 'Nothing due';
    sumLine.append(pkEl('span', 'pk-sum-due' + (f.due.length || f.unit === '₹' ? '' : ' ok'), dueTxt));
    if (f.extra.length) sumLine.append(pkEl('span', 'pk-sum-extra', f.unit === '₹' ? f.extra[0].n + ' ' + f.extra[0].type + ' · ' + inr(f.extra[0].amount) + ' beyond the budget' + (kind === 'Monthly' ? ', counts toward next month' : '') : f.extra.map((e) => e.n + ' ' + e.type + (e.outside ? ' (not in the package)' : '')).join(', ') + ' extra'));
    left.append(pkEl('h3', 'pk-h3', kind === 'Monthly' ? (f.cycle ? 'Month ' + f.cycle.n + ': ' + CO.fmtDate(f.cycle.from, true) + ' – ' + CO.fmtDate(f.cycle.to, true) : 'Starts ' + CO.fmtDate(p.date, true)) : f.unit === '₹' ? 'Spent by creative type' : 'Creatives in this order'), sumLine);
    const types = pkEl('div', 'pk-types2');
    if (f.unit === '₹') {
      // money: base, GST and total kept apart; spend and balance always excluding GST
      const m = f.money, g2 = f.gst, gs = (v) => [inr(v), inr(f.gstOf(v)), inr(v + f.gstOf(v))];
      const mt = pkEl('table', 'pk-money'); const th = pkEl('tr'); ['', 'Base (excl. GST)', 'GST ' + g2 + '%', 'Total incl. GST'].forEach((h) => th.append(pkEl('th', '', h))); mt.append(th);
      const mrow = (l, v, cls) => { const r = pkEl('tr', cls || ''); r.append(pkEl('td', '', l)); gs(v).forEach((x2) => r.append(pkEl('td', 'num', x2))); mt.append(r); };
      mrow(kind === 'Monthly' ? 'Monthly budget' : 'Package amount', f.total);
      if (m.inV) mrow('Carried in from last month', m.inV, 'carry');
      mrow('Spent on delivered creatives', m.spent - m.inV); mrow('Balance', f.left, 'bal'); if (m.excess) mrow(kind === 'Monthly' ? 'Extra → next month' : 'Extra beyond the budget', m.excess, 'ext');
      left.append(mt);
      if (m.inV) left.append(pkEl('p', 'pk-carry', inr(m.inV) + ' (' + m.inN + ' creative' + (m.inN === 1 ? '' : 's') + ') delivered beyond last month’s budget is counted in this month.'));
      m.byType.forEach((t) => {
        const pr = pkRateOf(x, t.type), r = pkEl('div', 'pk-type2' + (t.extra ? ' over' : '') + (t.unpriced ? ' unpriced' : ''));
        r.append(pkEl('span', 'pk-tt', t.type)); const b = pkEl('span', 'pk-pbar2'); const fi = pkEl('i'); fi.style.width = (f.total ? Math.min(100, t.cost / f.total * 100) : 0) + '%'; b.append(fi);
        r.append(b, pkEl('span', 'pk-tn', t.n + ' × ' + (pr == null ? 'no price' : inr(pr)) + ' = ' + inr(t.cost)));
        const tl = pkEl('span', 'pk-tl'); if (t.unpriced) tl.append(pkEl('span', 'pk-noprice', 'Set a price')); else if (t.extra) tl.append(pkEl('span', 'pk-extra', '+' + t.extra + ' extra')); r.append(tl); types.append(r);
      });
      if (!m.byType.length) types.append(pkEl('p', 'co-note', 'Nothing delivered yet' + (kind === 'Monthly' ? ' this month.' : '.')));
      if (m.unpriced) left.append(pkEl('p', 'pk-warn', m.unpriced + ' delivered creative' + (m.unpriced === 1 ? ' has a type' : 's have types') + ' with no price yet, so ' + (m.unpriced === 1 ? 'it is' : 'they are') + ' not counted. Add the price in Access › Pricing.'));
      // what the balance still buys
      if (f.left > 0 && f.st === 'running') { const opts = (PK.priceList || []).filter((pp) => pp.price > 0).map((pp) => ({ type: pp.type, price: pkRateOf(x, pp.type) || pp.price })).sort((a, b) => b.price - a.price).slice(0, 6); if (opts.length) { const can = pkEl('div', 'pk-can'); can.append(pkEl('span', 'pk-h3', 'The balance covers about')); opts.forEach((o2) => can.append(pkEl('span', 'pk-can-i', Math.floor(f.left / o2.price) + ' × ' + o2.type))); left.append(can); } }
    }
    (f.unit === '₹' ? [] : f.items).forEach((it) => {
      const lf = Math.max(0, it.qty - it.used), r = pkEl('div', 'pk-type2' + (it.over ? ' over' : f.unit !== '₹' && !lf ? ' done' : ''));
      r.append(pkEl('span', 'pk-tt', it.type));
      const b = pkEl('span', 'pk-pbar2'); const fi = pkEl('i');
      if (f.unit === '₹') { fi.style.width = (f.total ? Math.min(100, it.used * it.rate / f.total * 100) : 0) + '%'; b.append(fi); r.append(b, pkEl('span', 'pk-tn', it.used + ' × ' + inr(it.rate) + ' = ' + inr(it.used * it.rate))); }
      else { fi.style.width = (it.qty ? Math.min(100, it.used / it.qty * 100) : 0) + '%'; b.append(fi); r.append(b, pkEl('span', 'pk-tn', Math.min(it.used, it.qty) + ' / ' + it.qty + (it.carryIn ? ' (' + it.carryIn + ' carried)' : ''))); }
      const tl = pkEl('span', 'pk-tl'); if (it.over) tl.append(pkEl('span', 'pk-extra', '+' + it.over + ' extra')); else tl.textContent = f.unit === '₹' ? '' : lf ? lf + ' due' : 'Done'; if (!it.over && !lf && f.unit !== '₹') tl.classList.add('ok');
      r.append(tl); types.append(r);
    });
    (f.extra.filter((e) => e.outside)).forEach((e) => { const r = pkEl('div', 'pk-type2 over outside'); r.append(pkEl('span', 'pk-tt', e.type), pkEl('span', 'pk-note2', 'Not in this package'), pkEl('span', 'pk-tn', e.n + ' delivered'), (() => { const t = pkEl('span', 'pk-tl'); t.append(pkEl('span', 'pk-extra', '+' + e.n + ' extra')); return t; })()); types.append(r); });
    left.append(types);
    const bd = pkEl('div', 'pk-breakdown'); bd.setAttribute('aria-label', 'Breakdown');
    [['Final delivered', f.unit === '₹' ? f.money.byType.reduce((a, t) => a + t.n, 0) + (f.money.inN || 0) : f.used, 'ok'], ['Shared, awaiting approval', f.shared, 'sh'], ['Rejected by client', f.rejected, 'rj']].forEach(([t2, v, c2]) => { const b2 = pkEl('div', 'pk-bd ' + c2); b2.append(pkEl('b', '', CO.num(v)), pkEl('span', '', t2)); bd.append(b2); });
    left.append(bd);
    const carried = f.items.reduce((a, it) => a + (it.carryIn || 0), 0);
    if (kind === 'Monthly' && carried) left.append(pkEl('p', 'pk-carry', carried + ' extra from last month counted in this month: ' + f.items.filter((it) => it.carryIn).map((it) => it.carryIn + ' ' + it.type).join(', ') + '.'));
    if (kind === 'Monthly' && f.overUnits && f.unit !== '₹') left.append(pkEl('p', 'pk-carry', f.overUnits + ' delivered beyond this month’s quantity: they will count toward next month.'));
    { const ms = pkMissed(p, f), win = kind === 'Monthly' ? 'this month' : 'since the purchase date';
      if (ms.other) {
        const box = pkEl('div', 'pk-warn pk-missbox'); box.append(pkEl('b', '', ms.other + ' delivered creative' + (ms.other === 1 ? ' is' : 's are') + ' not counted in this order'), pkEl('span', '', 'They are in the ' + ms.otherSheet + ' sheet, but this order counts only the ' + p.from + ' sheet. Delivery dates are taken from the Design ETA column:')); const ul = pkEl('ul', 'pk-misslist'); ms.otherIds.slice(0, 12).forEach((t) => ul.append(pkEl('li', '', t))); if (ms.otherIds.length > 12) ul.append(pkEl('li', 'co-note', '+ ' + (ms.otherIds.length - 12) + ' more')); box.append(ul);
        if (perm === 'edit') { const fx = pkEl('button', 'co-btn primary', 'Count both sheets'); fx.type = 'button'; fx.addEventListener('click', async (e) => { e.stopPropagation(); fx.disabled = true; try { const r = await callApi({ action: 'packageSave', id: p.id, repeatOk: true, pkg: Object.assign({}, p, { from: 'Both' }) }); if (!r.ok) throw new Error(r.error || 'Not saved'); toast('This order now counts both sheets'); PK.list = null; pkLoad(); } catch (er) { toast(er.message, true); fx.disabled = false; } }); box.append(fx); }
        left.append(box);
      }
      const notYet = [[ms.review, 'in review'], [ms.shared, 'with the client'], [ms.wip, 'in progress']].filter(([v]) => v);
      if (notYet.length) left.append(pkEl('p', 'pk-carry', 'Not delivered yet ' + win + ': ' + notYet.map(([v, l]) => v + ' ' + l).join(', ') + '. They count once their Design Status is DONE.'));
    }
    if (f.attention) left.append(pkEl('p', 'pk-warn', f.unit === '₹' ? f.open + ' requests are open for ' + p.brand + ' and only ' + inr(f.left) + ' is left in this package.' : f.left ? f.open + ' requests are open for ' + p.brand + ' but only ' + f.left + ' creatives are left in this order.' : 'This order is complete and ' + f.open + ' more request' + (f.open === 1 ? ' is' : 's are') + ' open. Is this a new order? Add it before the team picks them up.'));
    else if (f.st === 'complete' && !f.extra.length) left.append(pkEl('p', 'pk-ok', 'All purchased creatives delivered.'));
    if (kind === 'Monthly' && x.cycles && x.cycles.length) {
      const mh = pkEl('div', 'pk-months'); mh.append(pkEl('h3', 'pk-h3', 'Month by month'));
      const ml = pkEl('ol', 'pk-mlist');
      x.cycles.slice().reverse().slice(0, 12).forEach((cy) => { if (cy.money) { const mm = cy.money, li = pkEl('li'); li.append(pkEl('span', 'pk-m-n', 'Month ' + cy.n), pkEl('span', 'pk-m-d', CO.fmtDate(cy.from) + ' – ' + CO.fmtDate(cy.to)), pkEl('b', '', inr(mm.used) + ' / ' + inr(p.amount))); if (mm.inV) li.append(pkEl('span', 'pk-carry-in', inr(mm.inV) + ' carried in')); if (mm.carryV) li.append(pkEl('span', 'pk-extra', '+' + inr(mm.carryV) + ' · ' + mm.carryN + ' → next month')); else if (mm.excess) li.append(pkEl('span', 'pk-extra', '+' + inr(mm.excess) + ' extra')); else if (mm.left && cy !== f.cycle) li.append(pkEl('span', 'pk-m-short', inr(mm.left) + ' not used')); ml.append(li); return; } const q2 = cy.items.reduce((a, it) => a + it.qty, 0), u2 = cy.items.reduce((a, it) => a + Math.min(it.used, it.qty), 0), ov = cy.items.reduce((a, it) => a + it.over, 0) + [...cy.outside.values()].reduce((a, n) => a + n, 0), cin = cy.items.reduce((a, it) => a + it.carryIn, 0), cout = cy.items.reduce((a, it) => a + it.carryOut, 0); const li = pkEl('li'); li.append(pkEl('span', 'pk-m-n', 'Month ' + cy.n), pkEl('span', 'pk-m-d', CO.fmtDate(cy.from) + ' – ' + CO.fmtDate(cy.to)), pkEl('b', '', u2 + ' / ' + q2)); if (cin) li.append(pkEl('span', 'pk-carry-in', cin + ' carried in')); if (cout && cy !== f.cycle) li.append(pkEl('span', 'pk-extra', '+' + cout + ' → next month')); else if (ov) li.append(pkEl('span', 'pk-extra', '+' + ov + ' extra')); else if (u2 < q2 && cy !== f.cycle) li.append(pkEl('span', 'pk-m-short', (q2 - u2) + ' not used')); ml.append(li); });
      mh.append(ml); if (x.cycles.length > 12) mh.append(pkEl('p', 'co-note', 'Latest 12 of ' + x.cycles.length + ' months.')); left.append(mh);
    }
    const meta = pkEl('dl', 'pk-meta');
    const fact = (k, v) => { if (!v) return; meta.append(pkEl('dt', '', k), pkEl('dd', '', v)); };
    fact('Package type', PK_KIND[kind] + (pkByAmount(p) ? ', by budget (each creative at its price, excl. GST)' : kind === 'Custom' ? ', by number of creatives' : ''));
    fact('Order ID', p.id);
    if (kind === 'Monthly') { fact('Billing', inr(p.amount) + ' + GST ' + f.gst + '% (' + inr(f.gstOf(p.amount)) + ') = ' + inr(p.amount + f.gstOf(p.amount)) + ' a month, from ' + CO.fmtDate(p.date, true) + (p.end ? ' to ' + CO.fmtDate(p.end, true) : ' (no end date)')); fact('Billed so far', inr(f.billed) + ' + GST ' + inr(f.gstOf(f.billed)) + ' = ' + inr(f.billed + f.gstOf(f.billed)) + ' for ' + (x.cycles ? x.cycles.length : 0) + ' month' + ((x.cycles || []).length === 1 ? '' : 's')); fact('Next bill', f.next ? CO.fmtDate(f.next, true) : f.ended ? 'Plan ended' : ''); fact('Carry forward', 'Extra delivered in a month counts toward the next month; unused creatives do not carry over'); }
    else fact('Amount', p.amount ? inr(p.amount) + ' + GST ' + f.gst + '% (' + inr(f.gstOf(p.amount)) + ') = ' + inr(p.amount + f.gstOf(p.amount)) : '');
    fact('Counts from', 'Internal + External sheets (both, always)'); fact('Notes', p.notes); fact('Added', (p.createdBy ? p.createdBy.split('@')[0] : '') + (p.created ? ' · ' + CO.fmtDate(String(p.created).slice(0, 10), true) : ''));
    left.append(meta);
    const side = pkEl('div', 'pk-det-side');
    side.append(pkEl('h3', 'pk-h3', o.of > 1 ? 'Order history · ' + o.of + ' orders' : 'Order history'));
    const hl = pkEl('ol', 'pk-hist');
    o.all.map((q, i) => [q, i + 1]).reverse().forEach(([q, n]) => { const li = pkEl('li', q.id === p.id ? 'on' : ''); const b = pkEl('button', 'pk-hist-b'); b.type = 'button'; b.append(pkEl('span', 'pk-ord' + (n > 1 ? ' rep' : ''), ordinal(n))); const tx = pkEl('span', 'pk-hist-t'); const k2 = pkKind(q); tx.append(pkEl('b', '', CO.fmtDate(q.date, true)), pkEl('small', '', PK_KIND[k2] + ' · ' + (pkByAmount(q) ? inr(q.amount) : q.total + ' creatives' + (k2 === 'Monthly' ? ' a month' : '')) + (q.amount && !pkByAmount(q) ? ' · ' + inr(q.amount) + (k2 === 'Monthly' ? '/mo' : '') : '') + (q.status === 'Closed' ? ' · closed' : ''))); b.append(tx); b.addEventListener('click', (e) => { e.stopPropagation(); PKV.brand = q.brand; PKV.open = q.id; PKV.page = 1; dash.draw('packages'); }); li.append(b); hl.append(li); });
    side.append(hl);
    if (o.of > 1 && pkBrand(PKV.brand) !== pkBrand(p.brand)) { const all2 = pkEl('button', 'co-link', 'Show only ' + p.brand + '’s orders'); all2.type = 'button'; all2.addEventListener('click', (e) => { e.stopPropagation(); PKV.brand = p.brand; PKV.page = 1; dash.draw('packages'); }); side.append(all2); }
    const acts = pkEl('div', 'pk-acts');
    if (perm === 'edit') {
      const ed = pkEl('button', 'co-btn', 'Edit order'); ed.type = 'button'; ed.addEventListener('click', (e) => { e.stopPropagation(); pkOpen(p); });
      const nw = pkEl('button', 'co-btn primary', 'Add ' + ordinal(o.of + 1) + ' order'); nw.type = 'button'; nw.addEventListener('click', (e) => { e.stopPropagation(); pkOpen(null, { brand: p.brand }); });
      acts.append(ed, nw);
    }
    side.append(acts);
    g.append(left, side); c.append(g);
    return tr;
  }
  /* ================= Pricing (Access › Pricing; on Brands for people given Pricing who are not Admins) =================
     One price per creative type in ₹ excluding GST, and the GST rate. Budget packages charge each delivered creative at
     its price; changes apply to every calculation at once. Admins by default; the owner can give it to anyone. */
  const PRC = { draft: null, q: '', busy: false };
  dash.draw('pricing', (el) => {
    const can = A.mode === 'auth' && A.user && (A.user.owner || (A.user.perms && A.user.perms.pricing)); if (!can) { el.replaceChildren(); return; }
    if (!PK.priceList && !PRC.busy) { PRC.busy = true; callApi({ action: 'pricing' }, true).then((r) => { if (r.ok) pkSetPrices(r); else PK.priceList = []; }).catch(() => { PK.priceList = []; }).finally(() => { PRC.busy = false; document.querySelectorAll('[data-draw="pricing"]').forEach(() => {}); dash.draw('pricing'); dash.draw('packages'); }); }
    const focus = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset.pk : null;
    el.replaceChildren();
    const head = pkEl('div', 'co-card-head'); const l = pkEl('div'); l.append(pkEl('h2', 'co-h2', 'Pricing'), pkEl('p', 'co-note', 'The price of each creative type in ₹, excluding GST. Budget packages charge every delivered creative at its price; GST is worked out separately. Changes apply to every package at once and are in the activity log.')); head.append(l); el.append(head);
    if (!PK.priceList) { el.append(pkEl('p', 'co-note', 'Loading prices…')); return; }
    if (!PRC.draft) { PRC.draft = { gst: PK.gst == null ? 18 : PK.gst, rows: new Map() }; PK.priceList.forEach((p2) => PRC.draft.rows.set(pkNorm(p2.type), { type: p2.type, price: p2.price, updatedBy: p2.updatedBy, updated: p2.updated })); }
    const D = PRC.draft, used = new Map(); (CO.rows(true) || []).forEach((r) => { if (r.type) used.set(pkNorm(r.type), { type: r.type, n: ((used.get(pkNorm(r.type)) || {}).n || 0) + 1 }); });
    used.forEach((v, k) => { if (!D.rows.has(k)) D.rows.set(k, { type: v.type, price: null }); });
    const top = pkEl('div', 'prc-top');
    const gl = pkEl('label', 'prc-gst'); gl.append(pkEl('span', '', 'GST rate')); const gi = pkEl('input', 'co-input'); gi.type = 'number'; gi.min = '0'; gi.max = '50'; gi.step = '0.01'; gi.value = D.gst; gi.dataset.pk = 'gst'; gi.addEventListener('input', () => { D.gst = Number(gi.value); paintRows(); dirty(); }); gl.append(gi, pkEl('span', '', '%')); 
    const sw = pkEl('label', 'pk-search'); const q = pkEl('input', 'co-input'); q.type = 'search'; q.placeholder = 'Search creative types'; q.value = PRC.q; q.dataset.pk = 'q'; q.setAttribute('aria-label', 'Search creative types'); q.addEventListener('input', () => { PRC.q = q.value; paintRows(); }); sw.append(q);
    const addB = pkEl('button', 'co-btn', '+ Add a type'); addB.type = 'button'; addB.addEventListener('click', () => { const t = (prompt('Creative type, exactly as written in the sheets (e.g. AI Video - 30s):') || '').trim(); if (!t) return; if (!D.rows.has(pkNorm(t))) D.rows.set(pkNorm(t), { type: t, price: null }); PRC.q = t; dash.draw('pricing'); dirty(); });
    top.append(gl, sw, addB); el.append(top);
    const missing = [...D.rows.values()].filter((r) => r.price == null && used.has(pkNorm(r.type))).length;
    if (missing) el.append(pkEl('p', 'pk-warn', missing + ' creative type' + (missing === 1 ? ' used in the sheets has' : 's used in the sheets have') + ' no price yet. Budget packages skip them until a price is set.'));
    const tbl = pkEl('table', 'co-table prc-table'); const hr = pkEl('tr'); ['Creative type', 'Price (excl. GST)', 'GST', 'Total incl. GST', 'In the sheets', 'Last changed'].forEach((h, i) => { const th = pkEl('th', i && i < 5 ? 'num' : '', h); hr.append(th); }); const th0 = pkEl('thead'); th0.append(hr); const tb = pkEl('tbody'); tbl.append(th0, tb); el.append(tbl);
    const act = pkEl('div', 'pm-act'); const save = pkEl('button', 'co-btn primary', 'Save prices'); save.type = 'button'; const undo = pkEl('button', 'co-btn', 'Undo changes'); undo.type = 'button'; act.append(save, undo); el.append(act);
    const gstOf = (v) => Math.round(v * (Number(D.gst) || 0)) / 100;
    function paintRows() {
      tb.replaceChildren(); const ql = PRC.q.toLowerCase();
      [...D.rows.values()].filter((r) => !ql || r.type.toLowerCase().includes(ql)).sort((a, b) => (a.price == null) - (b.price == null) || a.type.localeCompare(b.type)).forEach((r) => {
        const tr = pkEl('tr', r.price == null ? 'noprice' : ''); tr.append(pkEl('td', '', r.type));
        const c = pkEl('td', 'num'); const inp = pkEl('input', 'co-input prc-in'); inp.type = 'number'; inp.min = '0'; inp.step = '1'; inp.placeholder = 'Set price'; inp.value = r.price == null ? '' : r.price; inp.dataset.pk = 'p:' + r.type; inp.setAttribute('aria-label', 'Price of ' + r.type + ', excluding GST');
        const g = pkEl('td', 'num'), t = pkEl('td', 'num'); const upd = () => { const v = r.price; g.textContent = v == null ? '—' : inr(gstOf(v)); t.textContent = v == null ? '—' : inr(v + gstOf(v)); };
        inp.addEventListener('input', () => { r.price = inp.value === '' ? null : Math.max(0, Number(inp.value) || 0); tr.classList.toggle('noprice', r.price == null); upd(); dirty(); }); c.append(inp); upd();
        tr.append(c, g, t, pkEl('td', 'num', used.has(pkNorm(r.type)) ? CO.num(used.get(pkNorm(r.type)).n) : '—'), pkEl('td', 'pk-muted', r.updatedBy ? r.updatedBy.split('@')[0] + (r.updated ? ' · ' + CO.fmtDate(String(r.updated).slice(0, 10)) : '') : ''));
        tb.append(tr);
      });
    }
    const snap = () => JSON.stringify([D.gst, [...D.rows.values()].filter((r) => r.price != null).map((r) => [r.type, r.price]).sort()]);
    const start = JSON.stringify([PK.gst == null ? 18 : PK.gst, (PK.priceList || []).map((r) => [r.type, r.price]).sort()]);
    function dirty() { const d = snap() !== start; save.disabled = !d; undo.hidden = !d; }
    undo.addEventListener('click', () => { PRC.draft = null; dash.draw('pricing'); });
    save.addEventListener('click', async () => {
      if (!(Number(D.gst) >= 0 && Number(D.gst) <= 50)) { toast('GST must be between 0 and 50%.', true); return; }
      save.disabled = true; save.textContent = 'Saving…';
      try { const r = await callApi({ action: 'pricingSave', gst: Number(D.gst), prices: [...D.rows.values()].filter((x) => x.price != null).map((x) => ({ type: x.type, price: x.price })) }); if (!r.ok) throw new Error(r.error === 'forbidden' ? 'You do not have Pricing access.' : r.error || 'Not saved'); pkSetPrices(r); PRC.draft = null; toast('Prices saved. Every package is recalculated.'); dash.draw('pricing'); dash.draw('packages'); }
      catch (e) { toast(e.message, true); save.disabled = false; save.textContent = 'Save prices'; }
    });
    paintRows(); dirty();
    if (focus) { const f2 = el.querySelector('[data-pk="' + CSS.escape(focus) + '"]'); if (f2) f2.focus(); }
  });

  // ---- add / edit ----
  const $p = (id) => document.getElementById(id), pkDlg = $p('pk-dlg');
  const pkBrands = () => { const s = new Set((CO.rows(true) || []).map((r) => r.brand).filter((b) => b && b !== 'No brand')); (PK.list || []).forEach((p) => s.add(p.brand)); return [...s].sort((a, b) => a.localeCompare(b)); };
  const pkTypes = () => { const s = new Set((CO.rows(true) || []).map((r) => r.type).filter(Boolean)); (PK.list || []).forEach((p) => p.items.forEach((it) => s.add(it.type))); return ['Any type'].concat([...s].filter((t) => t !== 'Any type').sort((a, b) => a.localeCompare(b))); };
  function pkItemRow(it) {
    const row = document.createElement('div'); row.className = 'pk-irow';
    const sel = document.createElement('select'); sel.className = 'co-select'; sel.setAttribute('aria-label', 'Creative type'); pkTypes().forEach((t) => sel.append(new Option(t, t))); sel.append(new Option('+ Other type…', '__new'));
    const other = document.createElement('input'); other.className = 'co-input'; other.placeholder = 'Type name'; other.maxLength = 60; other.hidden = true;
    const byAmt = PK.form && PK.form.basis === 'amount';
    const q = document.createElement('input'); q.className = 'co-input pk-q'; q.type = 'number'; q.min = '1'; q.step = byAmt ? '1' : '1'; q.setAttribute('aria-label', byAmt ? 'Rate per creative (₹)' : 'Quantity'); q.placeholder = byAmt ? (pkPrice(sel.value) != null ? 'List ₹' + pkPrice(sel.value) : '₹ each') : ''; q.value = it ? (byAmt ? it.rate || '' : it.qty || 1) : byAmt ? '' : 1;
    const x = document.createElement('button'); x.type = 'button'; x.className = 'icon-btn'; x.setAttribute('aria-label', 'Remove'); x.textContent = '×';
    if (it) { if ([...sel.options].some((o) => o.value === it.type)) sel.value = it.type; else { sel.value = '__new'; other.hidden = false; other.value = it.type; } } else sel.value = (pkTypes()[1] || 'Any type');
    sel.addEventListener('change', () => { other.hidden = sel.value !== '__new'; if (!other.hidden) other.focus(); pkSum(); });
    q.addEventListener('input', pkSum); x.addEventListener('click', () => { row.remove(); pkSum(); });
    row.read = () => { const t = sel.value === '__new' ? other.value.trim() : sel.value, v = Number(q.value) || 0; return PK.form.basis === 'amount' ? { type: t, rate: Math.round(v * 100) / 100, qty: 0 } : { type: t, qty: Math.round(v) }; };
    row.append(sel, other, q, x); return row;
  }
  const pkRows = () => [...$p('pk-items').children].map((r) => r.read());
  function pkSum() {
    const rows = pkRows(), n = rows.reduce((a, it) => a + (it.qty > 0 ? it.qty : 0), 0), F2 = PK.form;
    $p('pk-total').textContent = F2.basis === 'amount' ? (rows.filter((it) => it.rate > 0).length ? rows.filter((it) => it.rate > 0).length + ' own rate' + (rows.filter((it) => it.rate > 0).length === 1 ? '' : 's') + ', others from the price list' : 'All types at the price list') : n + (n === 1 ? ' creative' : ' creatives') + (F2.kind === 'Monthly' ? ' a month' : ' in total');
    pkRepeat();
  }
  /* The package type changes the labels and fields: a monthly plan has a monthly amount, an optional end date and
     creatives per month; a custom package is by number of creatives or by amount (a rate per creative type). */
  function pkSetKind(kind, basis, keep) {
    const before = PK.form ? PK.form.kind + PK.form.basis : '';
    PK.form = { kind, basis: kind === 'Fixed' ? 'creatives' : basis || 'creatives' };
    $p('pk-kind').querySelectorAll('[data-k]').forEach((b) => { const on = b.dataset.k === kind; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
    $p('pk-basis-row').hidden = kind === 'Fixed';
    $p('pk-basis').querySelectorAll('[data-b]').forEach((b) => { const on = b.dataset.b === PK.form.basis; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
    $p('pk-date-t').textContent = kind === 'Monthly' ? 'Starts on (billed every month from this date)' : 'Purchased on';
    $p('pk-end-l').hidden = kind !== 'Monthly'; if (kind !== 'Monthly') $p('pk-end').value = '';
    $p('pk-amount-t').textContent = (kind === 'Monthly' ? (PK.form.basis === 'amount' ? 'Monthly budget' : 'Monthly amount') : PK.form.basis === 'amount' ? 'Budget' : 'Total amount') + ' (₹, excl. GST)';
    $p('pk-amount').required = kind === 'Monthly' || PK.form.basis === 'amount';
    $p('pk-items-t').textContent = PK.form.basis === 'amount' ? 'Special rates for this brand (optional, excl. GST)' : kind === 'Monthly' ? 'Creatives every month' : 'Creatives in the package';
    pkGstLine();
    if (!keep && before && before !== PK.form.kind + PK.form.basis && (before.endsWith('amount') !== (PK.form.basis === 'amount'))) $p('pk-items').replaceChildren(pkItemRow(null)); // switching between rates and quantities
    pkSum();
  }
  $p('pk-kind').addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) pkSetKind(b.dataset.k, PK.form && PK.form.basis); });
  $p('pk-basis').addEventListener('click', (e) => { const b = e.target.closest('[data-b]'); if (b) pkSetKind(PK.form.kind, b.dataset.b); });
  // GST shown under the amount: base, GST and total, never mixed
  function pkGstLine() { const v = Number($p('pk-amount').value) || 0, g = pkGst(), t = Math.round(v * g) / 100; $p('pk-gst').textContent = v ? inr(v) + ' + GST ' + g + '% ' + inr(t) + ' = ' + inr(v + t) + (PK.form && PK.form.kind === 'Monthly' ? ' a month' : '') : 'Enter the amount excluding GST; GST (' + g + '%) is added separately.'; }
  $p('pk-amount').addEventListener('input', () => { pkGstLine(); if (PK.form && PK.form.basis === 'amount') pkSum(); });
  const pkBrandNow = () => ($p('pk-brand').value === '__new' ? $p('pk-newbrand').value.trim() : $p('pk-brand').value);
  /* A brand that already has orders: ask whether this is a new (repeat) order or an update to an existing one, so the
     same order is not entered twice and repeat orders are numbered correctly. Saving waits for the answer. */
  function pkRepeat() {
    const box = $p('pk-repeat'), save = $p('pk-save'), brand = pkBrandNow();
    if (PK.repeatFor !== pkBrand(brand)) { PK.repeatOk = false; PK.repeatFor = pkBrand(brand); }
    const prior = (PK.list || []).filter((q) => brand && pkBrand(q.brand) === pkBrand(brand) && (!PK.edit || q.id !== PK.edit.id));
    const ask = prior.length > 0 && (!PK.edit || pkBrand(PK.edit.brand) !== pkBrand(brand));
    if (!ask) { box.hidden = true; box.replaceChildren(); save.disabled = false; save.textContent = 'Save package'; return; }
    const ords = pkOrders(PK.list || []), al2 = pkAlloc(prior), next = prior.length + 1;
    box.hidden = false; box.replaceChildren(); box.classList.toggle('ok', !!PK.repeatOk);
    const h = pkEl('p', 'pk-repeat-h'); h.id = 'pk-repeat-h'; h.append(pkEl('b', '', 'An order already exists for ' + prior[0].brand + '. Is this a new order?')); box.append(h);
    box.append(pkEl('p', 'co-note', prior.length === 1 ? 'There is 1 order so far. If the client has bought again, save this as the 2nd order. If you meant to change the existing order, update it instead.' : 'There are ' + prior.length + ' orders so far. If the client has bought again, save this as the ' + ordinal(next) + ' order. If you meant to change an existing order, update it instead.'));
    const total = pkRows().reduce((a, it) => a + (it.qty > 0 ? it.qty : 0), 0), date = $p('pk-date').value;
    const dup = prior.find((q) => q.date === date && q.total === total);
    if (dup) box.append(pkEl('p', 'pk-warn', 'Possible duplicate: the ' + ordinal(ords.get(dup.id).n) + ' order has the same purchase date (' + CO.fmtDate(date, true) + ') and the same ' + total + ' creatives.'));
    const ul = pkEl('ul', 'pk-repeat-list');
    prior.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3).forEach((q) => {
      const f = pkFacts(q, al2.get(q.id)), li = pkEl('li'); const tx = pkEl('span', 'pk-repeat-t');
      tx.append(pkEl('span', 'pk-ord' + (ords.get(q.id).n > 1 ? ' rep' : ''), ordinal(ords.get(q.id).n) + ' order'), pkEl('b', '', CO.fmtDate(q.date, true)), pkEl('small', '', q.total + ' creatives · ' + f.used + ' delivered' + (f.st === 'closed' ? ' · closed' : f.left ? ' · ' + f.left + ' due' : ' · complete')));
      const up = pkEl('button', 'co-link', 'Update this order'); up.type = 'button'; up.addEventListener('click', () => pkOpen(q));
      li.append(tx, up); ul.append(li);
    });
    if (prior.length > 3) ul.append(pkEl('li', 'co-note', '+ ' + (prior.length - 3) + ' older'));
    box.append(ul);
    const yes = pkEl('button', 'pk-yes' + (PK.repeatOk ? ' on' : ''), PK.repeatOk ? '✓ Yes, this is the ' + ordinal(next) + ' order' : 'Yes, it’s a new order (' + ordinal(next) + ')'); yes.type = 'button'; yes.setAttribute('aria-pressed', String(!!PK.repeatOk));
    yes.addEventListener('click', () => { PK.repeatOk = !PK.repeatOk; pkRepeat(); });
    box.append(yes);
    save.disabled = !PK.repeatOk; save.textContent = PK.repeatOk ? 'Save as ' + ordinal(next) + ' order' : 'Save package';
  }
  function pkOpen(p, preset) {
    PK.edit = p; PK.repeatOk = false; PK.repeatFor = null; PK.form = { kind: p ? pkKind(p) : 'Fixed', basis: p && p.basis === 'amount' ? 'amount' : 'creatives' }; $p('pk-title').textContent = p ? 'Edit package' : 'Add a package'; $p('pk-err').textContent = '';
    const bs = $p('pk-brand'); bs.replaceChildren(new Option('Choose a brand…', '')); pkBrands().forEach((b) => bs.append(new Option(b, b))); bs.append(new Option('+ Add a new brand…', '__new'));
    const want = p ? p.brand : preset && preset.brand ? preset.brand : ''; $p('pk-newbrand-l').hidden = true; $p('pk-newbrand').value = '';
    if (want && ![...bs.options].some((o) => o.value === want)) { bs.value = '__new'; $p('pk-newbrand-l').hidden = false; $p('pk-newbrand').value = want; } else bs.value = want;
    $p('pk-date').value = p ? p.date : CO.today(); $p('pk-amount').value = p && p.amount ? p.amount : ''; $p('pk-from').value = p ? p.from : 'External'; $p('pk-notes').value = p ? p.notes : ''; $p('pk-closed').checked = !!(p && p.status === 'Closed');
    $p('pk-end').value = p && p.end ? p.end : '';
    $p('pk-items').replaceChildren(...(p ? p.items : [null]).map(pkItemRow)); pkSetKind(PK.form.kind, PK.form.basis, true); $p('pk-del').hidden = !p;
    if (pkDlg.open) pkDlg.scrollTop = 0;
    if (pkDlg.showModal) pkDlg.showModal(); else pkDlg.setAttribute('open', '');
  }
  $p('pk-brand').addEventListener('change', (e) => { const n = e.target.value === '__new'; $p('pk-newbrand-l').hidden = !n; if (n) $p('pk-newbrand').focus(); pkRepeat(); });
  $p('pk-newbrand').addEventListener('input', pkRepeat); $p('pk-date').addEventListener('change', pkRepeat);
  $p('pk-add-item').addEventListener('click', () => { $p('pk-items').append(pkItemRow(null)); pkSum(); });
  $p('pk-cancel').addEventListener('click', () => pkDlg.close());
  $p('pk-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const brand = $p('pk-brand').value === '__new' ? $p('pk-newbrand').value.trim() : $p('pk-brand').value;
    const byAmt = PK.form.basis === 'amount';
    const items = pkRows().filter((it) => it.type && (byAmt ? it.rate > 0 : it.qty > 0));
    const pkg = { brand, kind: PK.form.kind, basis: PK.form.basis, date: $p('pk-date').value, end: PK.form.kind === 'Monthly' ? $p('pk-end').value : '', amount: Number($p('pk-amount').value) || 0, from: $p('pk-from').value, items, notes: $p('pk-notes').value.trim(), status: $p('pk-closed').checked ? 'Closed' : 'Active' };
    const err = !brand ? 'Choose or type a brand.' : !pkg.date ? (PK.form.kind === 'Monthly' ? 'Add the start date.' : 'Add the purchase date.') : (byAmt || PK.form.kind === 'Monthly') && !pkg.amount ? (PK.form.kind === 'Monthly' ? 'Add the monthly amount.' : 'Add the package amount.') : pkg.end && pkg.end < pkg.date ? 'The end date is before the start date.' : !items.length && !byAmt ? 'Add at least one creative type with a quantity.' : '';
    if (err) { $p('pk-err').textContent = err; return; }
    $p('pk-save').disabled = true;
    let repeatAgain = false;
    try {
      const r = await callApi(Object.assign({ action: 'packageSave', pkg, repeatOk: !!PK.repeatOk }, PK.edit ? { id: PK.edit.id } : {}));
      if (!r.ok && r.error === 'repeat') { repeatAgain = true; const b2 = await callApi({ action: 'packages' }, true); if (b2.ok) PK.list = b2.packages; PK.repeatOk = false; pkRepeat(); throw new Error('Someone else has added an order for ' + brand + '. Check the orders above, then confirm.'); }
      if (!r.ok) throw new Error(r.error || 'Not saved');
      const nth = !PK.edit && PK.repeatOk ? ' (' + ordinal((PK.list || []).filter((q) => pkBrand(q.brand) === pkBrand(brand)).length + 1) + ' order)' : '';
      pkDlg.close(); toast(PK.edit ? 'Package saved' : 'Package added for ' + brand + nth); PK.list = null; pkLoad();
    } catch (er) { $p('pk-err').textContent = er.message; }
    if (!repeatAgain) $p('pk-save').disabled = false; pkRepeat();
  });
  $p('pk-del').addEventListener('click', async () => {
    if (!PK.edit || !confirm('Delete the ' + PK.edit.brand + ' package? Deliveries stay in the sheets; only the package is removed.')) return;
    try { const r = await callApi({ action: 'packageDelete', id: PK.edit.id }); if (!r.ok) throw new Error(r.error || 'Not deleted'); pkDlg.close(); toast('Package deleted'); PK.list = null; pkLoad(); } catch (er) { $p('pk-err').textContent = er.message; }
  });

  /* ================= All tasks ================= */
  (() => {
    let q = '', sortKey = 'eta', dir = 1, timer = null;
    document.getElementById('t-search').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { q = e.target.value.trim().toLowerCase(); dash.draw('tasks'); dash.draw('task-count'); }, 150); });
    { const st = document.querySelector('#task-table th[data-sort="stage"]'); if (st && !document.querySelector('#task-table th[data-sort="file"]')) { const th = document.createElement('th'); th.dataset.sort = 'file'; const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Open file'; th.append(b); st.after(th); } }
    document.querySelectorAll('#task-table th[data-sort]').forEach((th) => th.addEventListener('click', () => {
      const k = th.dataset.sort; if (sortKey === k) dir = -dir; else { sortKey = k; dir = 1; }
      document.querySelectorAll('#task-table th[data-sort]').forEach((h) => h.setAttribute('aria-sort', h.dataset.sort === sortKey ? (dir > 0 ? 'ascending' : 'descending') : 'none'));
      dash.draw('tasks');
    }));
    const filtered = () => {
      const s = dash.params().stage || 'active', ctx = CO.period();
      let rs = CO.rows().filter((r) => CO.stageMatch(r, s, ctx));
      const fo = P.focus; if (fo) rs = rs.filter((r) => (!fo.designer || (fo.designer === '__none' ? !r.list.length : r.list.includes(fo.designer))) && (!fo.brand || r.brand === fo.brand));
      if (q) rs = rs.filter((r) => [r.id, r.brand, r.topic, r.type, r.designers, r.owner, r.channel, r.stage].join(' ').toLowerCase().includes(q));
      const blank = dir > 0 ? '￿' : '';
      const val = (r) => sortKey === 'qty' ? String(r.qty).padStart(4, '0') : String(r[sortKey] || blank);
      return rs.sort((a, b) => val(a).localeCompare(val(b), undefined, { numeric: true }) * dir || String(a.eta || '￿').localeCompare(String(b.eta || '￿')));
    };
    document.getElementById('t-csv').addEventListener('click', () => {
      if (CO.status() !== 'ok') return;
      CO.csv('creative-tasks-' + CO.today() + '.csv', ['ID', 'Internal / External', 'Brand', 'Creative', 'Type', 'Qty', 'Designer', 'Priority', 'Requested', 'Design ETA', 'Status', 'Delivery date', 'Content owner', 'Channel', 'Live status', 'Brief', 'Creative link', 'Open file'],
        filtered().map((r) => [r.id, CO.cls(r), r.brand, r.topic, r.type, r.qty, r.designers, r.priority, r.req, r.eta, r.stage, r.ddate, r.owner, r.channel, r.live_status, r.brief, r.link, r.file || (ofState(r) === 'pending' ? 'Pending' : '')]));
    });
    dash.draw('task-count', (el) => { if (CO.notReady(el, 'text')) return; el.textContent = CO.num(filtered().length); });
    // One-click status views with live counts; the full list stays in the status menu.
    const CHIPS = [['active', 'Not completed'], ['open', 'Open'], ['overdue', 'Overdue'], ['week', 'Due this week'], ['noeta', 'No ETA'], ['underreview', 'Under review'], ['review', 'Shared'], ['awaiting', 'Awaiting brief'], ['ofpending', 'Open file pending'], ['delivered-month', 'Completed this month'], ['all', 'All']];
    dash.draw('t-chips', (el) => {
      if (CO.status() !== 'ok') { el.replaceChildren(); return; }
      const rs = CO.rows(), ctx = CO.period(), cur = dash.params().stage || 'active';
      el.replaceChildren(...CHIPS.map(([k, label]) => {
        const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-pressed', String(cur === k));
        const n = rs.filter((r) => CO.stageMatch(r, k, ctx)).length;
        if (k === 'overdue' && n) b.className = 'bad';
        const c = document.createElement('b'); c.textContent = CO.num(n); b.append(label, c);
        b.addEventListener('click', () => dash.setParams({ stage: k }));
        return b;
      }));
    });
    // the one-off focus from a link (a person or brand), shown beside the search with a way to clear it
    dash.draw('task-focus', (el) => {
      el.replaceChildren(); const fo = P.focus; if (!fo) return; // (an empty span takes no space; never hidden, so it is redrawn)
      const b = document.createElement('button'); b.type = 'button'; b.className = 'pk-chip2 t-focus';
      b.append(document.createTextNode('Showing ' + [fo.designer === '__none' ? 'unassigned work' : fo.designer ? fo.designer + '\'s tasks' : '', fo.brand || ''].filter(Boolean).join(' · ')), Object.assign(document.createElement('i'), { textContent: '×' }));
      b.setAttribute('aria-label', 'Show all tasks again'); b.addEventListener('click', () => { P.focus = null; renderAll(); }); el.append(b);
    });
    /* Open file (Dec 2026): uploaded = a link in the Open File column; pending = the creative is made (link in, under
       review, shared or delivered) but its open file is not; not yet = work still in progress. */
    // Uploaded = a link in Open File. Pending = the creative is made (creative link in, under review, shared or
    // delivered) and its sheet has an Open File column, but the cell is empty, whatever the date. Otherwise a dash
    // (work in progress, rejected or dropped, or a sheet tab without an Open File column).
    const ofState = (r) => {
      if (/^https?:/i.test(r.file || '')) return 'up';
      if (!r.fileCol || r.stage === 'Rejected' || r.stage === 'Deprioritised') return 'later';
      return (r.done || r.review || r.shared || /^https?:/i.test(r.link || '')) ? 'pending' : 'later';
    };
    const ofChip = (r) => {
      const st = ofState(r);
      if (st === 'up') { const a = document.createElement('a'); a.className = 'of-chip up'; a.href = r.file; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = '✓ Uploaded'; a.title = 'Open file uploaded: open it'; a.addEventListener('click', (e) => e.stopPropagation()); return a; }
      const sp = document.createElement('span'); sp.className = 'of-chip ' + st; sp.textContent = st === 'pending' ? 'Pending' : '—'; sp.title = st === 'pending' ? 'The creative is done but its open file is not uploaded yet' : r.fileCol ? 'No open file expected yet: the creative is still in progress' : 'This sheet tab has no Open File column'; return sp;
    };
    CO.ofState = ofState; CO.ofChip = ofChip;
    // the heading for Open file is ensured here too, so a page cached from before this column never misaligns
    const ofHead = () => { const st = document.querySelector('#task-table th[data-sort="stage"]'); if (st && !document.querySelector('#task-table th[data-sort="file"]')) { const th = document.createElement('th'); th.dataset.sort = 'file'; th.setAttribute('aria-sort', 'none'); const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Open file'; th.append(b); st.after(th); } };
    dash.draw('tasks', (tb) => {
      ofHead();
      if (CO.notReady(tb, 'table')) return;
      tb.replaceChildren();
      const rs = filtered();
      if (!rs.length) return CO.emptyRow(tb, 15, 'No tasks match these filters.');
      const LIMIT = 600;
      rs.slice(0, LIMIT).forEach((r) => {
        const tr = tb.insertRow(); tr.dataset.uid = r.uid; tr.className = 'click';
        CO.td(tr, r.id || '—', 'co-id'); CO.td(tr, r.brand, 'co-nowrap'); CO.td(tr, CO.topic(r), 'co-topic'); CO.td(tr, r.type, 'co-nowrap co-hide-md'); CO.td(tr, String(r.qty), 'n co-hide-lg');
        CO.td(tr, CO.who(r)); CO.td(tr, r.priority || '—', /^P[01]$/.test(r.priority || '') ? 'pri' : 'co-muted');
        CO.td(tr, r.open && r.eta ? whenChip(r) : CO.fmtDate(r.eta), 'co-nowrap'); CO.td(tr, CO.chip(r)); CO.td(tr, ofChip(r), 'co-nowrap'); CO.td(tr, CO.srcTag(r), 'co-hide-lg');
        CO.td(tr, CO.fmtDate(r.req), 'co-hide-xl co-nowrap'); CO.td(tr, r.owner, 'co-hide-xl co-nowrap'); CO.td(tr, r.live_status, 'co-hide-xxl co-nowrap'); CO.td(tr, CO.links(r), 'co-hide-xxl');
      });
      if (rs.length > LIMIT) CO.emptyRow(tb, 14, 'Showing the first ' + LIMIT + ' of ' + CO.num(rs.length) + '. Narrow it with search or filters, or download the CSV for all of them.');
    });
  })();

  /* ================= Roles and estimated workload (admin view) =================
     Roles come from the team list's Role column. "not shown" keeps someone out of team views and workload.
     Effort is a rough estimate per creative, by creative type (editing and video take longer than statics),
     adjusted for interns. Capacity is 7 productive hours a working day (Mon–Fri). For internal planning only. */
  const EF = (() => {
    const HOURS = { 'Static': 1.5, 'Banner': 1.5, 'Frame': 1.5, 'GIF': 2, 'Carousel': 2.5, 'A+ Content': 3, 'Infographic': 2.5, 'Video': 4, 'Video Edit': 4, 'Reel': 4, 'AI Video': 5, 'Animation': 5, 'In-House Video': 6, 'Unspecified': 2 };
    const CAP = 7;
    const role = (name) => (CO.member(name).role || '').trim();
    const hidden = (name) => name === 'Private' || (!isOwner() && (/creative head/i.test(role(name)) || /^anmol\b/i.test(name))) || /not shown/i.test(role(name)) && !/creative head/i.test(role(name)) && !/^anmol\b/i.test(name); // the Creative Head's own work is shown (Nov 2026)
    const intern = (name) => /intern/i.test(role(name));
    const writer = (name) => /content writer/i.test(role(name));
    const typeHours = (t) => HOURS[t] != null ? HOURS[t] : CO.VIDEO.test(t || '') ? 4 : 2;
    // Hours one task puts on one person: per creative, shared equally between the people on it; changes take about half.
    const hoursFor = (r, name) => {
      const share = Math.max(1, r.list.length), qty = r.qty || 1;
      let h = typeHours(r.type) * qty / share;
      if (r.stage === 'Changes requested') h *= 0.5;
      if (intern(name)) h *= 1.3;
      return h;
    };
    // Open work for a person: their open tasks; a content writer also carries "content in progress" rows they own.
    const load = (name, rows) => {
      const rs = rows || CO.rows(true) || [];
      const mine = rs.filter((r) => r.open && r.list.includes(name));
      let hours = mine.reduce((a, r) => a + hoursFor(r, name), 0);
      const first = name.toLowerCase().split(' ')[0];
      const content = rs.filter((r) => r.awaiting && ['Brief in progress', 'Brief ready for scripting', 'Brief changes requested'].includes(r.sub) && r.owner && r.owner.toLowerCase().split(/[ ,]/)[0] === first);
      hours += content.reduce((a, r) => a + 1 * (r.qty || 1) * (intern(name) ? 1.3 : 1), 0);
      return { hours, days: hours / CAP, tasks: mine.length + content.length, content: content.length };
    };
    return { HOURS, CAP, role, hidden, intern, writer, typeHours, hoursFor, load };
  })();

  /* ================= Content tasks (briefs, scripts, content) =================
     Counted separately from design and editing, never mixed with creatives. A content task belongs to everyone named in
     its Content Owner cell ("Anmol, Jahanvi" counts for both). Content Status decides where it is:
       open (the writer's bucket): UNDER REVIEW, WIP, CHANGES, INCOMPLETE BRIEF, TBP
       with the client: SHARED      completed: DONE (dated by Design ETA, else request date, never later than today)
       on hold: HOLD                 blank: not a content task
     Content writers: Jahanvi and Gul (content only), anyone with the "Content Writer" role, and the Creative Head
     (Anmol), who also does design work. Dropped tasks (Deprioritised) are not open content work. */
  const CT = (() => {
    const OPEN = ['UNDER REVIEW', 'WIP', 'CHANGES', 'INCOMPLETE BRIEF', 'TBP'];
    const ONLY = ['jahanvi', 'gul'], ALSO = ['anmol'];
    const first = (n) => String(n || '').toLowerCase().trim().split(/\s+/)[0];
    const isHead = (name) => /creative head/i.test(EF.role(name)) || ALSO.includes(first(name));
    const contentOnly = (name) => !isHead(name) && (ONLY.includes(first(name)) || EF.writer(name));
    const writers = () => {
      const out = [], seen = new Set();
      (S.team || []).filter((m) => m.status !== 'Inactive').forEach((m) => { if (contentOnly(m.name) || isHead(m.name)) { out.push(m.name); seen.add(first(m.name)); } });
      ONLY.concat(ALSO).forEach((f) => { if (!seen.has(f)) out.push(f.charAt(0).toUpperCase() + f.slice(1)); }); // e.g. Gul, who is not on the team list
      return out.filter((n) => isOwner() || !(isHead(n) || /^anmol\b/i.test(n))); // the Creative Head's own work is private
    };
    // Every name in the Content Owner cell counts: "Client, Gul", "Gul, Client", "Client,Gul", "Client / Gul", "Client & Gul", one per line…
    const owners = (r) => String(r.owner || '').toLowerCase().split(/\s*(?:,|;|&|\/|\+|\n|\r|\|| and )\s*/).map((x) => x.trim()).filter(Boolean);
    // A writer is counted when their full name, or their first name as a whole word, appears in any entry ("Client Gul" from a cell with a line break; never "Gulshan").
    const owns = (r, name) => { const f = first(name), full = String(name).toLowerCase().trim(); return owners(r).some((o) => o === full || o.split(/\s+/).includes(f)); };
    // Every spelling the sheets use maps to one content status; anything else that is not finished still counts as
    // open, so a task never silently drops out of a writer's list because of an unexpected word.
    const CS_ALIAS = { 'PENDING': 'UNDER REVIEW', 'IN REVIEW': 'UNDER REVIEW', 'REVIEW': 'UNDER REVIEW', 'IN PROGRESS': 'WIP', 'WORK IN PROGRESS': 'WIP', 'ONGOING': 'WIP',
      'CHANGES REQUESTED': 'CHANGES', 'CHANGE': 'CHANGES', 'REVISION': 'CHANGES', 'INCOMPLETE': 'INCOMPLETE BRIEF', 'TBD': 'TBP', 'TO BE PICKED': 'TBP', 'TO BE PLANNED': 'TBP',
      'COMPLETED': 'DONE', 'COMPLETE': 'DONE', 'APPROVED': 'DONE', 'SENT': 'SHARED', 'ON HOLD': 'HOLD', 'PAUSED': 'HOLD' };
    const csOf = (r) => { const c = String(r.content_status || '').trim().toUpperCase().replace(/\s+/g, ' '); return CS_ALIAS[c] || c; };
    const state = (r) => {
      const cs = csOf(r);
      if (!cs) return '';
      if (cs === 'DONE') return 'done';
      if (r.group === 'dropped') return '';
      if (cs === 'SHARED') return 'client';
      if (cs === 'HOLD') return 'hold';
      return 'open';
    };
    const cdate = (r) => { const d = r.eta || r.req || ''; const t = CO.today(); return d && d > t ? t : d; };
    const of = (name, rows) => {
      const rs = (rows || CO.rows() || []).filter((r) => owns(r, name)), o = { open: [], client: [], hold: [], done: [], by: {} };
      rs.forEach((r) => { const st = state(r); if (!st) return; o[st].push(r); if (st === 'open') { const k = csOf(r); (o.by[k] = o.by[k] || []).push(r); } });
      const byEta = (a, b) => (a.eta || '9999').localeCompare(b.eta || '9999');
      o.open.sort(byEta); o.client.sort(byEta);
      o.doneIn = (from, to) => o.done.filter((r) => { const d = cdate(r); return d && d >= from && d <= to; });
      return o;
    };
    return { OPEN, writers, contentOnly, isHead, owns, state, cdate, of };
  })();
  window.CO_ct = (name, brand) => { const o = CT.of(name, brand ? CO.rows().filter((r) => r.brand === brand) : undefined); return { open: o.open.length, by: Object.fromEntries(Object.entries(o.by).map(([k, v]) => [k, v.length])), client: o.client.length, hold: o.hold.length, done: o.done.length }; }; // read-only (tests)
  window.CO_writers = () => CT.writers();

  /* ================= Team ================= */
  (() => {
    const shown = (n) => !EF.hidden(n) && ((dash.params().who || 'active') === 'all' || CO.isActive(n)) && !(CT.contentOnly(n) && !(CO.rows() || []).some((r) => r.open && r.list.includes(n))); // content-only writers are in Content tasks (unless they hold open design work)
    const statusCell = (name) => {
      const m = CO.member(name);
      const wrap = document.createElement('span'); wrap.className = 'co-status';
      const tag = document.createElement('span');
      tag.className = m.status === 'New' ? 'tag-new' : m.status === 'Inactive' ? 'tag-off' : 'chip s-ok';
      tag.textContent = m.status === 'New' ? 'New · not on list' : m.status;
      if (!perm('team')) { wrap.append(tag); return wrap; }
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'co-link';
      btn.textContent = m.status === 'New' ? 'Add to team' : m.status === 'Active' ? 'Set inactive' : 'Set active';
      btn.addEventListener('click', (e) => { e.stopPropagation(); setMember(name, m.status === 'Active' ? 'Inactive' : 'Active'); });
      wrap.append(tag, btn); return wrap;
    };
    dash.draw('team-content', (tb) => {
      if (CO.notReady(tb, 'table')) return;
      tb.replaceChildren();
      const m = CO.thisMonth(), pm = CO.prevMonth(m), mEnd = CO.today(), rs = CO.rows();
      const monthRange = (mm) => [mm + '-01', CO.addDays((mm.slice(5) === '12' ? (+mm.slice(0, 4) + 1) + '-01' : mm.slice(0, 5) + String(+mm.slice(5) + 1).padStart(2, '0')) + '-01', -1)];
      const [pf, pt] = monthRange(pm);
      const total = { open: new Set(), done: new Set() };
      CT.writers().forEach((w) => {
        const ct = CT.of(w, rs), tr = tb.insertRow(); tr.className = 'click';
        const nm = tr.insertCell(); const b = document.createElement('span'); b.className = 'co-name'; b.append(CO.av(w), document.createTextNode(w)); nm.append(b);
        if (CT.isHead(w)) { const r2 = document.createElement('span'); r2.className = 'su-role'; r2.textContent = 'also design'; nm.append(' ', r2); }
        const num = (v, cls) => { const c = CO.td(tr, CO.num(v), 'n' + (cls ? ' ' + cls : '')); return c; };
        num(ct.open.length, ct.open.length ? 'ct-open' : '');
        ['UNDER REVIEW', 'WIP', 'CHANGES', 'INCOMPLETE BRIEF', 'TBP'].forEach((k) => num((ct.by[k] || []).length));
        num(ct.client.length); num(ct.hold.length);
        const dm = ct.doneIn(m + '-01', mEnd); num(dm.length); num(ct.doneIn(pf, pt).length);
        ct.open.forEach((r) => total.open.add(r.uid)); dm.forEach((r) => total.done.add(r.uid));
        tr.addEventListener('click', () => dash.setParams({ tab: 'tasks', designer: w }));
      });
      const tr = tb.insertRow(); tr.className = 'co-total';
      CO.td(tr, 'All content tasks (each counted once)'); CO.td(tr, CO.num(total.open.size), 'n');
      for (let i = 0; i < 7; i++) CO.td(tr, '', 'n');
      CO.td(tr, CO.num(total.done.size), 'n'); CO.td(tr, '', 'n');
    });
    dash.draw('team', (tb) => {
      if (CO.notReady(tb, 'table')) return;
      tb.replaceChildren();
      const rs = CO.rows(), m = CO.thisMonth(), pm = CO.prevMonth(m);
      const top = CO.topTypes(rs.filter((r) => r.done), 5), cmap = CO.typeColors(top);
      const by = new Map();
      CO.team().byKey.forEach((mm) => by.set(mm.name, []));
      rs.forEach((r) => r.list.forEach((d) => { if (!by.has(d)) by.set(d, []); by.get(d).push(r); }));
      const p = dash.params();
      const data = [...by].filter(([name]) => shown(name) && (!p.designer || p.designer === name)).map(([name, list]) => {
        const del = list.filter((r) => r.done);
        const ms = new Set(del.map((r) => r.month).filter(Boolean));
        const open = list.filter((r) => r.open);
        return {
          name, open: open.length, wip: open.filter((r) => r.stage === 'WIP').length, overdue: list.filter((r) => r.due === 'overdue').length,
          week: list.filter((r) => r.due === 'today' || r.due === 'week').length, review: list.filter((r) => r.shared).length,
          thisM: CO.sumQty(del.filter((r) => r.month === m)), lastM: CO.sumQty(del.filter((r) => r.month === pm)),
          lastSame: CO.sumQty(del.filter((r) => r.ddate && r.ddate >= pm + '-01' && r.ddate <= CO.sameWorkdaysEnd(m + '-01', CO.today(), pm + '-01', CO.monthEnd(pm)))),
          perDay: CO.workdays(m + '-01', CO.today()) ? CO.sumQty(del.filter((r) => r.month === m)) / CO.workdays(m + '-01', CO.today()) : 0,
          avg: ms.size ? CO.sumQty(del) / ms.size : 0, del,
          brands: d3.rollups(list, (v) => v.length, (r) => r.brand).sort((a, b) => b[1] - a[1]).slice(0, 3).map((d) => d[0]).join(', ')
        };
      }).sort((a, b) => (CO.member(a.name).status === 'Inactive') - (CO.member(b.name).status === 'Inactive') || b.open - a.open || b.thisM - a.thisM);
      if (!data.length) return CO.emptyRow(tb, 14, 'No team members in this view.');
      const maxOpen = d3.max(data, (d) => d.open) || 1;
      data.forEach((d) => {
        const tr = tb.insertRow();
        const nb = document.createElement('button'); nb.type = 'button'; nb.className = 'co-name'; const nt = document.createElement('span'); nt.textContent = d.name; nb.append(CO.av(d.name), nt); nb.title = 'Open ' + d.name + "'s tasks"; nb.addEventListener('click', () => CO.goTasks('active', { designer: d.name }));
        CO.td(tr, nb, 'co-nowrap'); CO.td(tr, statusCell(d.name), 'co-nowrap');
        CO.td(tr, String(EF.role(d.name) || '').replace(/\s*\(not shown\)\s*/i, '').trim() || '—', 'co-nowrap co-muted co-hide-xl');
        { const L = EF.load(d.name); const b2 = document.createElement('span'); b2.className = 'ef-load ' + (L.days > 5 ? 'hi' : L.days > 2.5 ? 'mid' : 'lo'); b2.textContent = L.hours ? (L.days < 1 ? Math.round(L.hours) + ' h' : L.days.toFixed(1) + ' d') : 'free'; const c = CO.td(tr, b2, 'n adm-only co-nowrap'); c.title = L.tasks + ' open tasks ≈ ' + Math.round(L.hours) + ' hours of work = ' + L.days.toFixed(1) + ' working days at ' + EF.CAP + ' h a day' + (L.content ? ' (incl. ' + L.content + ' content in progress)' : '') + '. Estimate by creative type and role.'; }
        const ob = document.createElement('span'); ob.className = 'co-inbar'; const bi = document.createElement('i'); bi.style.width = (d.open / maxOpen * 3) + 'rem'; ob.append(bi, String(d.open)); CO.td(tr, ob, 'n');
        CO.td(tr, String(d.wip), 'n co-hide-lg');
        CO.td(tr, String(d.overdue), 'n' + (d.overdue ? ' bad' : ''));
        CO.td(tr, String(d.week), 'n co-hide-lg'); CO.td(tr, String(d.review), 'n'); const tm = document.createElement('span'); tm.className = 'n-with-dl'; const tmb = document.createElement('b'); tmb.textContent = CO.num(d.thisM); tm.append(tmb, CO.delta(d.thisM, d.lastSame, 'up')); tm.lastChild.title += ' (vs the same number of working days last month)'; CO.td(tr, tm, 'n'); CO.td(tr, CO.num(d.lastM), 'n'); const pd = CO.td(tr, d.perDay ? d.perDay.toFixed(1) : '0', 'n'); pd.title = CO.num(d.thisM) + ' creatives ÷ ' + CO.workdays(m + '-01', CO.today()) + ' working days so far this month (Mon–Fri)';
        CO.td(tr, d.brands, 'co-hide-lg co-clip').title = d.brands;
        const mix = document.createElement('span'); mix.className = 'co-mix';
        const total = CO.sumQty(d.del);
        top.forEach((t) => { const c = CO.sumQty(d.del.filter((r) => CO.typeOf(r, top) === t)); if (!c) return; const i = document.createElement('i'); i.style.flex = c + ' 1 0'; i.style.background = cmap.get(t); i.title = t + ': ' + c; mix.append(i); });
        mix.title = top.map((t) => t + ': ' + CO.sumQty(d.del.filter((r) => CO.typeOf(r, top) === t))).filter((x) => !/: 0$/.test(x)).join(' · ');
        CO.td(tr, mix, 'co-hide-xl');
      });
      // Reconciliation: tasks with no designer are counted only here, and the last row counts every task once
      // (a task shared by two people appears in both of their rows above, but once in the total).
      if (!p.designer) {
        const sameEnd = CO.sameWorkdaysEnd(m + '-01', CO.today(), pm + '-01', CO.monthEnd(pm));
        const foot = (label, list, cls, title) => {
          const del = list.filter((r) => r.done), open = list.filter((r) => r.open);
          const tr = tb.insertRow(); tr.className = 'team-foot ' + cls; tr.title = title;
          const nb = document.createElement('b'); nb.textContent = label; CO.td(tr, nb, 'team-foot-l'); CO.td(tr, '', ''); CO.td(tr, '', 'co-hide-xl'); CO.td(tr, '', 'n adm-only');
          CO.td(tr, String(open.length), 'n'); CO.td(tr, String(open.filter((r) => r.stage === 'WIP').length), 'n co-hide-lg');
          CO.td(tr, String(list.filter((r) => r.due === 'overdue').length), 'n'); CO.td(tr, String(list.filter((r) => r.due === 'today' || r.due === 'week').length), 'n co-hide-lg');
          CO.td(tr, String(list.filter((r) => r.shared).length), 'n');
          const tm = document.createElement('span'); tm.className = 'n-with-dl'; const tmb = document.createElement('b'); tmb.textContent = CO.num(CO.sumQty(del.filter((r) => r.month === m))); tm.append(tmb, CO.delta(CO.sumQty(del.filter((r) => r.month === m)), CO.sumQty(del.filter((r) => r.ddate && r.ddate >= pm + '-01' && r.ddate <= sameEnd)), 'up')); CO.td(tr, tm, 'n');
          CO.td(tr, CO.num(CO.sumQty(del.filter((r) => r.month === pm))), 'n'); CO.td(tr, '', 'n'); CO.td(tr, '', 'co-hide-lg'); CO.td(tr, '', 'co-hide-xl');
        };
        foot('Unassigned (not allotted)', rs.filter((r) => !r.list.length), 'unassigned', 'Tasks with no designer/editor in the sheet. They are never counted for a person.');
        const others = rs.filter((r) => r.list.length && !r.list.some((n) => shown(n)));
        if (others.length) foot('Not shown here', others, 'others', 'Tasks assigned only to people not listed above (inactive people when hidden, the Creative Head, or names not on the team list).');
        foot('All tasks (each counted once)', rs, 'total', 'Every task once, whoever it is assigned to. Rows above can add up to more because a task shared by two people is counted for both.');
      }
    });
    dash.draw('team-wd', (el) => {
      const m = CO.thisMonth(), t = CO.today(), pm = CO.prevMonth(m), so = CO.workdays(m + '-01', t), all = CO.workdays(m + '-01', CO.monthEnd(m));
      el.textContent = 'Working days are Monday to Friday. ' + CO.fmtMonth(m, true) + ' has ' + all + ' working days; ' + so + ' so far. "This month" is compared with the first ' + so + ' working days of ' + CO.fmtMonth(pm, true).split(' ')[0] + ', and "Per work day" is this month\'s creatives ÷ ' + so + '.';
    });
    dash.draw('team-legend', (el) => {
      if (CO.notReady(el, 'list')) return;
      const top = CO.topTypes(CO.rows().filter((r) => r.done), 5), cmap = CO.typeColors(top);
      el.replaceChildren(...top.map((t) => { const s = document.createElement('span'); const i = document.createElement('i'); i.style.background = cmap.get(t); s.append(i, t); return s; }));
    });
    dash.draw('heat', (table) => {
      if (CO.notReady(table, 'table')) return;
      table.replaceChildren();
      const del = CO.rows().filter((r) => r.done && r.month);
      const room = table.parentElement.clientWidth, months = room < 700 ? 6 : room < 1050 ? 9 : 12; // as many recent months as fit
      const ms = [...new Set(del.map((r) => r.month))].sort().filter((m) => m <= CO.thisMonth()).slice(-months);
      const cell = new Map(); del.forEach((r) => r.list.forEach((d) => { const k = d + '|' + r.month; cell.set(k, (cell.get(k) || 0) + (r.qty || 1)); }));
      const names = [...new Set(del.flatMap((r) => r.list))].filter(shown);
      const tot = (d) => ms.reduce((a, m) => a + (cell.get(d + '|' + m) || 0), 0);
      names.sort((a, b) => tot(b) - tot(a));
      if (!names.length) { CO.emptyRow(table.createTBody(), 1, 'No deliveries in this view.'); return; }
      const max = d3.max(names, (d) => d3.max(ms, (m) => cell.get(d + '|' + m) || 0)) || 1;
      const th = table.createTHead().insertRow();
      const h0 = document.createElement('th'); h0.textContent = 'Designer'; th.append(h0);
      ms.forEach((m) => { const h = document.createElement('th'); h.className = 'n'; h.textContent = CO.fmtMonth(m).replace(' 20', " '"); th.append(h); });
      const ht = document.createElement('th'); ht.className = 'n'; ht.textContent = 'Total'; th.append(ht);
      const tb = table.createTBody();
      names.forEach((d) => {
        const tr = tb.insertRow(); CO.td(tr, d, 'co-nowrap');
        ms.forEach((m) => {
          const v = cell.get(d + '|' + m) || 0; const c = CO.td(tr, v ? String(v) : '·', 'h');
          if (v) { const a = 0.1 + 0.7 * (v / max); c.style.background = `color-mix(in srgb, var(--heat) ${Math.round(a * 100)}%, transparent)`; c.title = d + ', ' + CO.fmtMonth(m, true) + ': ' + v + ' creatives'; if (a > 0.5) c.classList.add('hot'); } else c.classList.add('co-muted');
          c.addEventListener('click', () => dash.setParams({ rpreset: 'custom', rfrom: m + '-01', rto: CO.monthEnd(m), tab: 'reports' })); // the month only: filters change only when picked
        });
        CO.td(tr, CO.num(tot(d)), 'n num-b');
      });
    });
  })();

  /* ================= Reports ================= */
  (() => {
    const inRange = (rs, f, t) => rs.filter((r) => r.done && r.ddate && r.ddate >= f && r.ddate <= t);
    const delivered = () => CO.rows().filter((r) => r.done && r.ddate);
    // Working days in the period up to today (Mon–Fri); for all time, from the first delivery.
    const wdIn = (f, t, rs) => { const a = f === '2000-01-01' ? (rs.map((r) => r.ddate).sort()[0] || CO.today()) : f; const b = t > CO.today() ? CO.today() : t; return CO.workdays(a, b); };
    const stats = (f, t) => {
      const rs = inRange(CO.rows(), f, t);
      const people = new Set(rs.flatMap((r) => r.list));
      const total = CO.sumQty(rs);
      return { rs, total, tasks: rs.length, paid: CO.sumQty(rs.filter((r) => r.source === 'Paid')), mkt: CO.sumQty(rs.filter((r) => r.source === 'Marketing')),
        brands: new Set(rs.map((r) => r.brand)).size, people: people.size, wd: wdIn(f, t, rs), per: people.size && wdIn(f, t, rs) ? total / people.size / wdIn(f, t, rs) : 0 };
    };
    dash.draw('r-period', (el) => { const pr = CO.period(); const to = pr.to > CO.today() ? CO.today() : pr.to; el.textContent = 'Reporting on ' + CO.label(pr.from, pr.to) + (pr.all ? '' : ' (' + CO.workdays(pr.from, to) + ' working days' + (pr.to > CO.today() ? ' so far' : '') + ')') + (pr.pfrom ? ', compared with ' + CO.label(pr.pfrom, pr.pto) + ' (' + CO.workdays(pr.pfrom, pr.pto) + ' working days)' : '') + '. How it is counted: each Creative ID is one creative; only DONE counts as completed (Rejected, Shared and Under review do not); a creative counts on its completion date, which is its Design ETA (or today, if the ETA is still ahead). The period is whatever you pick above (a day, week, month, quarter, year or custom range), and the Internal/External, designer, brand and type filters apply to every number.'; });
    dash.draw('rkpi', (el) => {
      if (CO.notReady(el, 'text')) return;
      const pr = CO.period(), s = stats(pr.from, pr.to), k = el.dataset.kpi;
      if (k === 'per') el.textContent = s.per ? s.per.toFixed(2) : '—'; else countTo(el, s[k]);
    });
    dash.draw('rkpi-sub', (el) => {
      if (CO.notReady(el, 'text')) return;
      const pr = CO.period(), s = stats(pr.from, pr.to), k = el.dataset.kpi;
      el.replaceChildren();
      if (k === 'paid' || k === 'mkt') { el.textContent = (s.total ? Math.round(s[k] / s.total * 100) : 0) + '% of the period'; return; }
      if (k === 'per') { el.textContent = s.people + (s.people === 1 ? ' person' : ' people') + ' · ' + s.wd + ' working days'; el.title = CO.num(s.total) + ' creatives ÷ ' + s.people + ' people ÷ ' + s.wd + ' working days (Mon–Fri)'; return; }
      if (!pr.pfrom) { el.textContent = k === 'total' ? CO.num(CO.sumQty(s.rs.filter((r) => CO.VIDEO.test(r.type)))) + ' video, reel or GIF' : ''; return; }
      el.append(CO.delta(s[k], stats(pr.pfrom, pr.pto)[k], 'up'), ' vs previous');
    });
    dash.draw('r-legend', (el) => {
      if (CO.notReady(el, 'list')) return;
      if ((dash.params().rchart || 'total') === 'total') {
        const sw = (good, k, label) => { const s = document.createElement('span'); const i = document.createElement('i'); i.style.background = CO.toneFill({ good, k }, 'var(--panel)'); s.append(i, label); return s; };
        const n = document.createElement('span'); const ni = document.createElement('i'); ni.style.background = 'var(--bar)'; n.append(ni, 'no earlier month');
        const sel = document.createElement('span'); const si = document.createElement('i'); si.style.background = 'var(--bar-on)'; sel.append(si, 'report period');
        const oth = document.createElement('span'); const oi = document.createElement('i'); oi.style.background = 'var(--bar-soft)'; oth.append(oi, 'other ' + TB.G[TB.get('rchart', 'month').g].noun + 's · hover a bar for the change');
        el.replaceChildren(sel, oth); void sw; void n;
        return;
      }
      const top = CO.topTypes(delivered(), 5), cmap = CO.typeColors(top);
      el.replaceChildren(...top.map((t) => { const s = document.createElement('span'); const i = document.createElement('i'); i.style.background = cmap.get(t); s.append(i, t); return s; }));
    });
    dash.draw('r-chart-note', (el) => { const s = TB.get('rchart', 'month'), g = TB.grainOf(s); el.textContent = 'Creatives completed per ' + TB.G[g].noun + '. The report period is highlighted; click a bar to report on it.'; });
    dash.draw('r-chart', (el) => {
      if (CO.notReady(el, 'box')) return;
      const del = delivered();
      el.replaceChildren();
      if (!del.length) { const p = document.createElement('p'); p.className = 'co-note'; p.textContent = 'No deliveries in this view.'; el.append(p); return; }
      const pr = CO.period();
      const byType = (dash.params().rchart || 'total') === 'type';
      const top = byType ? CO.topTypes(del, 5) : ['Total'], cmap = byType ? CO.typeColors(top) : new Map([['Total', 'var(--brand)']]);
      const S = TB.get('rchart', 'month'), B = TB.buckets(S, S.g === 'month' ? 18 : S.g === 'day' ? 22 : S.g === 'week' ? 16 : undefined), g = B.g, ms = B.keys;
      const inSel = (k) => pr.all || (k <= pr.to && TB.end(k, g) >= pr.from);
      const series = ms.map((m) => { const o = { m }; top.forEach((t) => { o[t] = 0; }); const e = TB.end(m, g); del.filter((r) => r.ddate >= m && r.ddate <= e && r.ddate >= B.from && r.ddate <= B.to).forEach((r) => { o[byType ? CO.typeOf(r, top) : 'Total'] += r.qty || 1; }); o.total = top.reduce((a, t) => a + o[t], 0); return o; });
      // Each bucket against the one before; the running bucket against the same elapsed days of the one before.
      series.forEach((o) => {
        const pw = TB.prevWindow(o.m, g);
        o.running = pw.partial;
        o.prev = del.some((r) => r.ddate <= pw.to) ? TB.between(del, pw.from, pw.to) : null;
        o.prevLabel = pw.partial ? (g === 'day' ? 'the working day before' : 'the same working days of the ' + TB.G[g].noun + ' before') : TB.label(TB.prev(o.m, g), g, true);
        o.tone = o.prev == null ? null : CO.tone(o.total - o.prev, o.prev, 'up');
      });
      const W = Math.max(300, el.clientWidth), H = 260, mB = 24, mT = 18;
      const svg = d3.select(el).append('svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', 'Creatives completed per ' + TB.G[g].noun + ': ' + series.map((d) => TB.label(d.m, g) + ' ' + d.total).join(', '));
      const yt = d3.scaleLinear([0, d3.max(series, (d) => d.total) || 1], [H - mB, mT]).nice();
      const ticks = yt.ticks(4);
      const meas = svg.append('text').attr('class', 'tick').text(CO.num(d3.max(ticks)));
      const mL = meas.node().getComputedTextLength() + 10; meas.remove();
      const x = d3.scaleBand(ms, [mL, W - 4]).padding(0.25);
      svg.append('g').selectAll('line').data(ticks).join('line').attr('class', 'grid').attr('x1', mL).attr('x2', W - 4).attr('y1', yt).attr('y2', yt);
      svg.append('g').selectAll('text').data(ticks).join('text').attr('class', 'tick').attr('x', mL - 6).attr('y', yt).attr('dy', '0.35em').attr('text-anchor', 'end').text((d) => CO.num(d));
      const every = Math.ceil(ms.length / Math.max(1, Math.floor((W - mL) / 52)));
      svg.append('g').selectAll('text').data(ms).join('text').attr('class', (m) => 'tick' + (inSel(m) && !pr.all ? ' on' : '')).attr('x', (m, i) => i === ms.length - 1 && x(m) + x.bandwidth() / 2 + 26 > W ? W - 2 : x(m) + x.bandwidth() / 2).attr('y', H - 6).attr('text-anchor', (m, i) => i === ms.length - 1 && x(m) + x.bandwidth() / 2 + 26 > W ? 'end' : 'middle')
        .text((m, i) => ((ms.length - 1 - i) % every === 0) ? TB.label(m, g) : '');
      if (!byType) {
        // Total: pill bars coloured by the change from the bucket before (green up, red down, deeper = bigger change).
        // Buckets outside the report period are striped and lighter, so the selection reads first.
        const pid = 'stripe-' + Math.random().toString(36).slice(2, 8);
        const pat = svg.append('defs').append('pattern').attr('id', pid).attr('width', 7).attr('height', 7).attr('patternUnits', 'userSpaceOnUse').attr('patternTransform', 'rotate(45)');
        pat.append('line').attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 7).style('stroke', 'var(--panel)').attr('stroke-width', 2.6).style('opacity', 0.55);
        const pw = Math.max(4, Math.min(46, x.bandwidth() * 0.78)), po = (x.bandwidth() - pw) / 2, base = yt(0);
        const on = (d) => pr.all || inSel(d.m);
        const g2 = svg.append('g').selectAll('g').data(series).join('g');
        const bar = (sel) => sel.attr('x', (d) => x(d.m) + po).attr('width', pw).attr('y', (d) => Math.min(yt(d.total), base - pw)).attr('height', (d) => d.total ? Math.max(pw, base - yt(d.total)) : 0).attr('rx', pw / 2).attr('data-m', (d) => d.m);
        // Plain bars: the report period in FASTRR blue, other months lavender; the change vs the month before is in the tooltip and tables.
        bar(g2.append('rect').attr('class', 'mk tone-bar')).style('fill', (d) => on(d) && !pr.all ? 'var(--bar-on)' : 'var(--bar-soft)').style('opacity', (d) => d.running ? 0.85 : 1);
        if (pw >= 10) svg.append('g').selectAll('circle').data(series.filter((d) => d.total)).join('circle').attr('class', 'mk').attr('data-m', (d) => d.m).attr('cx', (d) => x(d.m) + x.bandwidth() / 2).attr('cy', (d) => Math.min(yt(d.total), base - pw) + pw / 2).attr('r', Math.min(5, pw / 4))
          .style('fill', 'var(--panel)').style('opacity', (d) => on(d) ? 0.95 : 0.6);
      } else {
      const stack = d3.stack().keys(top)(series);
      const bw = Math.min(24, x.bandwidth()), off = (x.bandwidth() - bw) / 2;
      svg.append('g').selectAll('g').data(stack).join('g').style('fill', (s) => cmap.get(s.key))
        .selectAll('rect').data((s) => s).join('rect').attr('class', 'mk').attr('data-m', (d) => d.data.m).attr('x', (d) => x(d.data.m) + off).attr('width', bw)
        .attr('y', (d) => yt(d[1])).attr('height', (d) => Math.max(0, yt(d[0]) - yt(d[1]) - (d[1] > d[0] && d[0] > 0 ? 2 : 0))).attr('rx', Math.min(3, bw / 3))
        .style('opacity', (d) => inSel(d.data.m) ? 1 : 0.45);
      }
      const lw = byType ? Math.min(24, x.bandwidth()) : Math.min(46, x.bandwidth() * 0.78);
      svg.append('g').selectAll('text').data(series).join('text').attr('class', (d) => 'tick' + (inSel(d.m) ? ' on' : '')).attr('x', (d) => x(d.m) + x.bandwidth() / 2).attr('y', (d) => (byType ? yt(d.total) : Math.min(yt(d.total), yt(0) - lw)) - 7).attr('text-anchor', 'middle').text((d) => lw >= 16 && (x.bandwidth() >= 30 || inSel(d.m)) ? d.total : '');
      // Average of the complete buckets shown.
      const full = series.filter((d) => !d.running), avgM = d3.mean(full, (d) => d.total);
      if (avgM) { svg.append('line').attr('class', 'ref').attr('x1', mL).attr('x2', W - 4).attr('y1', yt(avgM)).attr('y2', yt(avgM)); svg.append('text').attr('class', 'ref-l').attr('x', mL + 4).attr('y', yt(avgM) - 6).text('avg ' + CO.num(Math.round(avgM * 10) / 10) + ' / ' + TB.G[g].noun); }
      if (freshSig(el, g + (byType ? 't' : 's') + JSON.stringify(series.map((d) => d.total)) + pr.from + pr.to)) {
        svg.selectAll('rect.mk').each(function (d, i) { const r = d3.select(this), y0 = +r.attr('y'), h = +r.attr('height'); r.attr('y', yt(0)).attr('height', 0).transition().duration(750).delay(Math.min(i, 40) * 18).ease(ease).attr('y', y0).attr('height', h); });
        svg.selectAll('circle.mk').style('opacity', 0).transition().delay(650).duration(300).style('opacity', 1);
      }
      const tipEl = CO.tip(el);
      const mark = (m) => { el.classList.toggle('hovering', !!m); svg.selectAll('.mk').classed('on', function () { return this.getAttribute('data-m') === m; }); };
      svg.append('g').selectAll('rect').data(series).join('rect').attr('class', 'bar hit').attr('x', (d) => x(d.m)).attr('width', x.bandwidth()).attr('y', mT).attr('height', H - mB - mT)
        .on('click', (e, d) => { const to = TB.end(d.m, g); dash.setParams({ rpreset: 'custom', rfrom: d.m, rto: to > CO.today() ? CO.today() : to }); })
        .on('mouseenter', (e, d) => mark(d.m))
        .on('mousemove', (e, d) => { tipEl.replaceChildren(); const k = document.createElement('div'); k.className = 'k'; k.textContent = TB.label(d.m, g, true) + ' · ' + CO.num(d.total) + ' creatives' + (d.running ? ' so far' : ''); tipEl.append(k);
          if (d.prev != null) { const r = document.createElement('div'); r.append(CO.delta(d.total, d.prev, 'up'), ' vs ' + d.prevLabel); tipEl.append(r); } (byType ? top.slice().reverse() : []).forEach((t) => { if (!d[t]) return; const r = document.createElement('div'); const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = cmap.get(t); r.append(sw, t + ': ' + d[t]); tipEl.append(r); }); const [px] = d3.pointer(e, el); CO.placeTip(tipEl, el, px, el.clientHeight * 0.3); })
        .on('mouseleave', () => { tipEl.hidden = true; mark(null); });
    });
    const crossTable = (table, keyFn, label, tag) => {
      if (CO.notReady(table, 'table')) return;
      table.replaceChildren();
      const pr = CO.period(), rs = inRange(CO.rows(), pr.from, pr.to);
      const prev = pr.pfrom ? inRange(CO.rows(), pr.pfrom, pr.pto) : null;
      const top = CO.topTypes(rs, 3);
      const groups = new Map();
      rs.forEach((r) => keyFn(r).forEach((k) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }));
      const hr = table.createTHead().insertRow();
      [label].concat(top, ['Total'], prev ? ['vs prev.'] : []).forEach((h, i) => { const th = document.createElement('th'); th.textContent = h; if (i) th.className = 'n'; hr.append(th); });
      const tb = table.createTBody();
      if (!groups.size) return CO.emptyRow(tb, top.length + 2 + (prev ? 1 : 0), 'Nothing delivered in this period for this view.');
      const data = [...groups].map(([k, list]) => [k, list, CO.sumQty(list)]).sort((a, b) => b[2] - a[2]);
      const max = data[0][2];
      data.forEach(([k, list, n]) => {
        const tr = tb.insertRow(); const c0 = CO.td(tr, k, 'co-nowrap'); if (tag) { const t = tag(k); if (t) c0.append(' ', t); }
        top.forEach((t) => { const v = CO.sumQty(list.filter((r) => CO.typeOf(r, top) === t)); CO.td(tr, v ? CO.num(v) : '·', v ? 'n' : 'n co-muted'); });
        const b = document.createElement('span'); b.className = 'co-inbar'; const i = document.createElement('i'); i.style.width = (n / max * 3.5) + 'rem'; b.append(i, CO.num(n)); CO.td(tr, b, 'n num-b');
        if (prev) { const p0 = CO.sumQty(prev.filter((r) => keyFn(r).includes(k))); CO.td(tr, CO.delta(n, p0, 'up'), 'n'); }
      });
      const tr = tb.insertRow(); tr.className = 'total'; CO.td(tr, 'All');
      top.forEach((t) => CO.td(tr, CO.num(CO.sumQty(rs.filter((r) => CO.typeOf(r, top) === t))), 'n'));
      CO.td(tr, CO.num(CO.sumQty(rs)), 'n');
      if (prev) CO.td(tr, CO.delta(CO.sumQty(rs), CO.sumQty(prev), 'up'), 'n');
      const shared = label === 'Designer' ? rs.filter((r) => r.list.length > 1).length : 0;
      if (shared) { const cap = table.createCaption(); cap.className = 'co-note r-cap'; cap.textContent = shared + ' creative' + (shared === 1 ? ' was' : 's were') + ' done by more than one designer and count for each of them, so the designer rows add up to more than the total (' + CO.num(CO.sumQty(rs)) + ').'; }
    };
    dash.draw('r-brand', (t) => crossTable(t, (r) => [r.brand], 'Brand'));
    dash.draw('r-designer', (t) => crossTable(t, (r) => r.list.length ? r.list : ['Unassigned'], 'Designer', (k) => { const m = CO.member(k); if (k === 'Unassigned' || m.status === 'Active') return null; const s = document.createElement('span'); s.className = m.status === 'New' ? 'tag-new' : 'tag-off'; s.textContent = m.status; return s; }));
    dash.draw('r-type', (table) => {
      if (CO.notReady(table, 'table')) return;
      table.replaceChildren();
      const pr = CO.period(), cur = inRange(CO.rows(), pr.from, pr.to), prev = pr.pfrom ? inRange(CO.rows(), pr.pfrom, pr.pto) : [];
      const hr = table.createTHead().insertRow();
      ['Creative type', 'This period', 'Share', 'Previous period', 'Change', 'External', 'Internal', 'Brands', 'Designers'].forEach((h, i) => { const th = document.createElement('th'); th.textContent = h; if (i) th.className = 'n'; hr.append(th); });
      const tb = table.createTBody();
      const types = [...new Set(cur.concat(prev).map((r) => r.type))];
      if (!types.length) return CO.emptyRow(tb, 9, 'Nothing delivered in this period or the one before.');
      const curTotal = CO.sumQty(cur);
      types.map((t) => { const c = cur.filter((r) => r.type === t); return { t, c, n: CO.sumQty(c), p: CO.sumQty(prev.filter((r) => r.type === t)) }; }).sort((a, b) => b.n - a.n || b.p - a.p).forEach((d) => {
        const tr = tb.insertRow(); CO.td(tr, d.t, 'co-nowrap');
        CO.td(tr, CO.num(d.n), 'n num-b'); CO.td(tr, curTotal ? Math.round(d.n / curTotal * 100) + '%' : '—', 'n'); CO.td(tr, pr.pfrom ? CO.num(d.p) : '—', 'n');
        CO.td(tr, pr.pfrom ? CO.delta(d.n, d.p, 'up') : '—', 'n');
        CO.td(tr, CO.num(CO.sumQty(d.c.filter((r) => r.source === 'Paid'))), 'n'); CO.td(tr, CO.num(CO.sumQty(d.c.filter((r) => r.source === 'Marketing'))), 'n');
        CO.td(tr, String(new Set(d.c.map((r) => r.brand)).size), 'n'); CO.td(tr, String(new Set(d.c.flatMap((r) => r.list)).size), 'n');
      });
    });
    document.getElementById('r-csv').addEventListener('click', () => {
      if (CO.status() !== 'ok') return;
      const pr = CO.period(), rs = inRange(CO.rows(), pr.from, pr.to), out = [];
      const add = (dim, keyFn) => { const m = new Map(); rs.forEach((r) => keyFn(r).forEach((k) => { const key = k + '\u0000' + r.type; m.set(key, (m.get(key) || 0) + (r.qty || 1)); })); [...m].sort().forEach(([key, n]) => { const [k, t] = key.split('\u0000'); out.push([CO.label(pr.from, pr.to), dim, k, t, n]); }); };
      add('Brand', (r) => [r.brand]); add('Designer', (r) => r.list.length ? r.list : ['Unassigned']); add('Internal / External', (r) => [CO.cls(r)]);
      CO.csv('creative-report-' + (pr.all ? 'all-time' : pr.from + '-to-' + pr.to) + '.csv', ['Period', 'Breakdown', 'Name', 'Creative type', 'Creatives completed'], out);
    });
  })();

  /* ================= Sheet health ================= */
  (() => {
    let pick = '';
    const ORDER = ['Duplicate ID', 'No Creative_ID', 'ID should start with SRAP (External sheet)', 'ID should start with SRA (Internal sheet)', 'Incomplete row, not counted', 'Design and content status blank', 'Unrecognised status', 'Open, no ETA', 'No designer assigned', 'Completed, no designer', 'Completed, no creative link', 'Design finished but brief not approved', 'ETA before request date', 'Request date year looks mistyped', 'ETA year looks mistyped', 'Request date unreadable', 'ETA unreadable', 'No brand'];
    // Rows too incomplete to be a task are listed here so nothing drops out unseen.
    const ignoredRows = () => (S.ignored || []).filter((x) => !dash.params().src || x.source === dash.params().src).map((x) => ({ uid: 'ignored:' + x.src + ':' + x.row, id: x.id, source: x.source, src: x.src, row: x.row, brand: '—', topic: 'Row ' + x.row + ' of ' + ((S.sources[x.src] && S.sources[x.src].tab) || x.src) + (x.owner ? ' · ' + x.owner : '') + (x.status ? ' · ' + x.status : ''), designers: '', list: [], stage: 'Not counted', req: x.req, eta: x.eta, flags: 'Incomplete row, not counted', open: false }));
    const flagged = () => CO.rows().filter((r) => r.flags).concat(dash.params().designer || dash.params().brand || dash.params().type ? [] : ignoredRows());
    dash.draw('health-sum', (el) => {
      if (CO.notReady(el, 'box')) return;
      const rs = flagged();
      el.replaceChildren(...ORDER.map((f) => {
        const n = rs.filter((r) => r.flags.split('; ').includes(f)).length;
        const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-pressed', String(pick === f));
        const s = document.createElement('span'); s.textContent = f; const v = document.createElement('b'); v.textContent = CO.num(n); if (n) v.className = /Open|No designer|Unrecognised/.test(f) ? 'bad' : 'warn';
        b.append(s, v); b.addEventListener('click', () => { pick = pick === f ? '' : f; dash.draw('health-sum'); dash.draw('health'); });
        return b;
      }));
    });
    dash.draw('health', (tb) => {
      if (CO.notReady(tb, 'table')) return;
      tb.replaceChildren();
      const rs = flagged().filter((r) => !pick || r.flags.split('; ').includes(pick)).sort((a, b) => (b.open - a.open) || String(b.req || '').localeCompare(String(a.req || '')));
      if (!rs.length) return CO.emptyRow(tb, 9, 'No issues found in this view.');
      rs.slice(0, 400).forEach((r) => {
        const tr = tb.insertRow(); tr.dataset.uid = r.uid; tr.className = 'click';
        CO.td(tr, r.id || '—', 'co-id'); CO.td(tr, CO.srcTag(r), 'co-hide-md'); CO.td(tr, r.brand, 'co-nowrap'); CO.td(tr, CO.topic(r), 'co-topic');
        CO.td(tr, r.designers || 'Unassigned', r.designers ? 'co-nowrap' : 'co-muted co-nowrap'); CO.td(tr, CO.chip(r));
        CO.td(tr, CO.fmtDate(r.req), 'co-nowrap co-hide-md'); CO.td(tr, CO.fmtDate(r.eta), 'co-nowrap'); CO.td(tr, r.flags);
      });
      if (rs.length > 400) CO.emptyRow(tb, 9, 'Showing 400 of ' + CO.num(rs.length) + '. Pick a check above to narrow the list.');
    });
  })();

  /* ================= Floating panels (calendar, people picker) =================
     Shown in the top layer (above open windows) and placed under the field, or above it when there is no room.
     Esc, a click outside or scrolling the page closes it; focus returns to the field. */
  const FLOAT = { cur: null };
  function floatOpen(anchor, panel, onClose) {
    floatClose();
    panel.classList.add('fl-pan');
    const canPop = typeof panel.showPopover === 'function';
    if (canPop) { panel.setAttribute('popover', 'manual'); (anchor.closest('dialog') || document.body).append(panel); panel.showPopover(); }
    else { panel.style.position = 'fixed'; panel.style.zIndex = '9999'; (anchor.closest('dialog') || document.body).append(panel); }
    const place = () => {
      const r = anchor.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = window.innerHeight, pw = panel.offsetWidth, ph = panel.offsetHeight;
      let top = r.bottom + 6; if (top + ph > vh - 8 && r.top - ph - 6 > 8) top = r.top - ph - 6; top = Math.max(8, Math.min(top, vh - ph - 8));
      let left = Math.min(r.left, vw - pw - 8); left = Math.max(8, left);
      panel.style.top = top + 'px'; panel.style.left = left + 'px';
    };
    place(); requestAnimationFrame(place);
    const outside = (e) => { if (!panel.contains(e.target) && !anchor.contains(e.target)) floatClose(); };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); floatClose(); anchor.focus(); } };
    // scrolling moves the panel with its field; it closes only once the field has left the screen
    const scr = (e) => { if (panel.contains(e.target)) return; const r = anchor.getBoundingClientRect(); if (r.bottom < 0 || r.top > window.innerHeight) floatClose(); else place(); };
    setTimeout(() => { document.addEventListener('pointerdown', outside, true); }, 0);
    document.addEventListener('keydown', key, true); window.addEventListener('scroll', scr, true); window.addEventListener('resize', place);
    FLOAT.cur = { panel, anchor, done: () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true); window.removeEventListener('scroll', scr, true); window.removeEventListener('resize', place); if (canPop && panel.matches(':popover-open')) panel.hidePopover(); panel.remove(); anchor.setAttribute('aria-expanded', 'false'); if (onClose) onClose(); } };
    anchor.setAttribute('aria-expanded', 'true');
    return panel;
  }
  function floatClose() { const c = FLOAT.cur; FLOAT.cur = null; if (c) c.done(); }

  /* ================= Calendar (every date field on the dashboard) =================
     The field still accepts typing; the calendar button (or a click on the field) opens a month view in the dashboard's
     own style: Monday first, today ringed, the chosen day filled, weekends muted, days outside min/max disabled, a
     From–To range shaded, and month/year jumps. Picking a day sets the field and fires its usual input/change events. */
  const cel = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const CALP = { MON: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] };
  const calIso = (y, m, d) => { const x = new Date(Date.UTC(y, m, d)); return x.toISOString().slice(0, 10); };
  const calPair = (inp) => { const id = inp.dataset.calFrom || inp.dataset.calTo; return id ? document.getElementById(id) || (inp.parentNode && inp.closest('.cal-range, .co-filters, form, div').querySelector('#' + CSS.escape(id))) : null; };
  function calOpen(inp, btn) {
    if (inp.disabled || inp.readOnly && !inp.dataset.calRo) return;
    if (FLOAT.cur && FLOAT.cur.anchor === btn) { floatClose(); return; }
    const today = CO.today(), min = inp.min || '0000-01-01', max = inp.max || '9999-12-31';
    let sel = /^\d{4}-\d{2}-\d{2}$/.test(inp.value) ? inp.value : '', base = sel || (today > max ? max : today < min ? min : today);
    let vy = +base.slice(0, 4), vm = +base.slice(5, 7) - 1, focus = base, mode = 'days';
    const pan = cel('div', 'cal-pan'); pan.setAttribute('role', 'dialog'); pan.setAttribute('aria-label', (inp.getAttribute('aria-label') || 'Date') + ': choose a date');
    const set = (iso) => {
      inp.value = iso; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true }));
      floatClose(); btn.focus();
    };
    const range = () => { const o = calPair(inp); if (!o || !/^\d{4}-/.test(o.value) || !sel) return null; return inp.dataset.calFrom ? [o.value, sel].sort() : [sel, o.value].sort(); };
    const paint = () => {
      pan.replaceChildren();
      const hd = cel('div', 'cal-hd');
      const prev = cel('button', 'cal-nav', ''); prev.type = 'button'; prev.setAttribute('aria-label', mode === 'days' ? 'Previous month' : 'Previous year'); prev.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5"/></svg>';
      const next = cel('button', 'cal-nav', ''); next.type = 'button'; next.setAttribute('aria-label', mode === 'days' ? 'Next month' : 'Next year'); next.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg>';
      const ttl = cel('button', 'cal-ttl'); ttl.type = 'button'; ttl.setAttribute('aria-label', mode === 'days' ? 'Choose month and year' : 'Back to days');
      ttl.append(cel('b', '', mode === 'days' ? CALP.MON[vm] : String(vy)), mode === 'days' ? cel('span', '', String(vy)) : cel('span', '', 'Pick a month'));
      prev.addEventListener('click', () => { if (mode === 'days') { vm--; if (vm < 0) { vm = 11; vy--; } } else vy--; paint(); });
      next.addEventListener('click', () => { if (mode === 'days') { vm++; if (vm > 11) { vm = 0; vy++; } } else vy++; paint(); });
      ttl.addEventListener('click', () => { mode = mode === 'days' ? 'months' : 'days'; paint(); });
      hd.append(prev, ttl, next); pan.append(hd);
      if (mode === 'months') {
        const g = cel('div', 'cal-months');
        CALP.MON.forEach((m, i) => { const b = cel('button', 'cal-m', m.slice(0, 3)); b.type = 'button'; const first = calIso(vy, i, 1), last = calIso(vy, i + 1, 0); b.disabled = last < min || first > max; if (vy === +today.slice(0, 4) && i === +today.slice(5, 7) - 1) b.classList.add('now'); if (sel && +sel.slice(0, 4) === vy && +sel.slice(5, 7) - 1 === i) b.classList.add('on'); b.addEventListener('click', () => { vm = i; mode = 'days'; paint(); }); g.append(b); });
        pan.append(g);
      } else {
        const wk = cel('div', 'cal-wk'); ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].forEach((d, i) => wk.append(cel('span', i > 4 ? 'we' : '', d))); pan.append(wk);
        const g = cel('div', 'cal-grid'); g.setAttribute('role', 'grid');
        const first = new Date(Date.UTC(vy, vm, 1)), lead = (first.getUTCDay() + 6) % 7, rg = range();
        if (!(focus.slice(0, 7) === calIso(vy, vm, 1).slice(0, 7))) focus = sel && sel.slice(0, 7) === calIso(vy, vm, 1).slice(0, 7) ? sel : calIso(vy, vm, 1);
        for (let i = 0; i < 42; i++) {
          const iso = calIso(vy, vm, 1 - lead + i), d = +iso.slice(8, 10), out = iso.slice(5, 7) !== calIso(vy, vm, 1).slice(5, 7), wd = i % 7;
          const b = cel('button', 'cal-d', String(d)); b.type = 'button'; b.dataset.iso = iso; b.setAttribute('role', 'gridcell');
          b.setAttribute('aria-label', new Date(iso + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }));
          if (out) b.classList.add('out'); if (wd > 4) b.classList.add('we'); if (iso === today) b.classList.add('now');
          if (iso === sel) { b.classList.add('on'); b.setAttribute('aria-selected', 'true'); }
          if (rg && iso >= rg[0] && iso <= rg[1]) { b.classList.add('in'); if (iso === rg[0]) b.classList.add('r0'); if (iso === rg[1]) b.classList.add('r1'); }
          b.disabled = iso < min || iso > max; b.tabIndex = iso === focus ? 0 : -1;
          b.addEventListener('click', () => set(iso));
          g.append(b);
        }
        g.addEventListener('keydown', (e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
          if (!step && !['PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          const cur = document.activeElement.dataset.iso || focus, dt = new Date(cur + 'T00:00:00Z');
          if (step) dt.setUTCDate(dt.getUTCDate() + step);
          else if (e.key === 'PageUp' || e.key === 'PageDown') dt.setUTCMonth(dt.getUTCMonth() + (e.key === 'PageUp' ? -1 : 1));
          else { const wd2 = (dt.getUTCDay() + 6) % 7; dt.setUTCDate(dt.getUTCDate() + (e.key === 'Home' ? -wd2 : 6 - wd2)); }
          focus = dt.toISOString().slice(0, 10); vy = dt.getUTCFullYear(); vm = dt.getUTCMonth(); paint();
          const f = pan.querySelector('.cal-d[data-iso="' + focus + '"]'); if (f) f.focus();
        });
        pan.append(g);
      }
      const ft = cel('div', 'cal-ft');
      const chip = (txt, iso) => { if (iso < min || iso > max) return; const b = cel('button', 'cal-q' + (iso === sel ? ' on' : ''), txt); b.type = 'button'; b.addEventListener('click', () => set(iso)); ft.append(b); };
      chip('Today', today);
      if (inp.dataset.calQuick != null) { const add = (n) => CO.addDays(today, n); let w = add(1); while ([0, 6].includes(new Date(w + 'T00:00:00Z').getUTCDay())) w = CO.addDays(w, 1); chip('Tomorrow', add(1)); if (w !== add(1)) chip('Next working day', w); chip('+1 week', add(7)); }
      if (!inp.required && sel) { const c = cel('button', 'cal-clear', 'Clear'); c.type = 'button'; c.addEventListener('click', () => { inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); floatClose(); btn.focus(); }); ft.append(c); }
      pan.append(ft);
    };
    paint();
    floatOpen(btn, pan);
    setTimeout(() => { const f = pan.querySelector('.cal-d[tabindex="0"]'); if (f && document.activeElement !== inp) f.focus(); }, 0);
  }
  function calEnhance(inp) {
    if (inp.dataset.cal) return; inp.dataset.cal = '1';
    const wrap = cel('span', 'cal-field'); inp.parentNode.insertBefore(wrap, inp); wrap.append(inp);
    const btn = cel('button', 'cal-btn'); btn.type = 'button'; btn.setAttribute('aria-label', 'Open calendar' + (inp.getAttribute('aria-label') ? ': ' + inp.getAttribute('aria-label') : '')); btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="12" cy="15" r="1.4" class="cal-dot"/></svg>';
    wrap.append(btn);
    const sync = () => { btn.disabled = inp.disabled; wrap.classList.toggle('is-off', inp.disabled); wrap.classList.toggle('has-v', !!inp.value); };
    new MutationObserver(sync).observe(inp, { attributes: true, attributeFilter: ['disabled'] }); inp.addEventListener('input', sync); inp.addEventListener('change', sync); sync();
    btn.addEventListener('click', () => calOpen(inp, btn));
    // A mouse click on the field opens it too (typing still works); phones get the dashboard calendar instead of the native wheel.
    inp.addEventListener('click', (e) => { if (e.pointerType === 'touch' || matchMedia('(pointer: coarse)').matches) e.preventDefault(); calOpen(inp, btn); });
    inp.addEventListener('keydown', (e) => { if ((e.key === 'ArrowDown' && e.altKey) || e.key === 'F4') { e.preventDefault(); calOpen(inp, btn); } });
  }
  const calScan = (root) => (root.querySelectorAll ? root : document).querySelectorAll('input[type="date"]:not([data-cal])').forEach(calEnhance);
  calScan(document);
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType !== 1) return; if (n.matches && n.matches('input[type="date"]')) calEnhance(n); else if (n.querySelector && n.querySelector('input[type="date"]:not([data-cal])')) calScan(n); }))).observe(document.body, { childList: true, subtree: true });

  /* ================= Edit a task (writes back to the sheet) ================= */
  (() => {
    const dlgE = document.getElementById('editor');
    const $ = (id) => document.getElementById(id);
    const SHEET = new Proxy({}, { get: (_, k) => { const s = S.sources && S.sources[k]; return s && s.file ? s.file + ' / ' + s.tab : null; } });
    let current = null, before = null;
    function openEditor(uid) {
      if (S.status !== 'ok' || !S.tasks) return;
      const r = S.tasks.find((t) => t.uid === uid); if (!r) return;
      current = r;
      EDITING.uid = r.src + ':' + (r.id || r.row); EDITING.label = (r.id ? r.id + ' · ' : '') + r.brand + ' · ' + CO.topicText(r).slice(0, 50);
      if (window.__liveAct) window.__liveAct('open', 'Opened task ' + EDITING.label);
      if (['status', 'eta', 'delivery', 'assign', 'details', 'links'].some(perm)) setTimeout(checkForChanges, 50);
      const list = r.designers ? [...new Set(r.designers.split(' + ').map(CO.canon))] : [];
      // the status the window shows (Design Status): a task still waiting on its brief is TBP there, so assigning it
      // never sends a status change nobody made
      before = { status: r.awaiting ? 'To be picked' : r.stage, eta: r.eta || '', designer: list.join(', '), priority: r.priority || '', qty: String(r.qty || 1), link: r.link || '', file: r.file || '', brief: r.brief || '' };
      $('ed-where').textContent = CO.cls(r) + ' · ' + (SHEET[r.src] || r.source) + (r.row ? ' · row ' + r.row : '') + (r.id ? ' · ' + r.id : '');
      $('ed-title').textContent = r.brand + ' · ' + r.type;
      $('ed-topic').textContent = CO.topicText(r);
      const st = $('ed-status'), stHint = () => { const o = st.selectedOptions[0]; $('ed-st-hint').textContent = o && o.dataset.hint || ''; };
      if (!st.dataset.hinted) { st.dataset.hinted = '1'; st.addEventListener('change', stHint); }
      [...st.querySelectorAll('option[data-extra]')].forEach((o) => o.remove());
      // The dropdown edits Design Status only, so a task awaiting its brief shows its design status (TBP or blank).
      const dStage = r.awaiting ? 'To be picked' : r.stage;
      if (![...st.options].some((o) => o.value === dStage)) { const o = new Option(dStage + ' (as in the sheet)', dStage); o.dataset.extra = '1'; o.disabled = true; st.append(o); }
      st.value = dStage; stHint();
      $('ed-eta').value = r.eta || ''; $('ed-quick').querySelectorAll('[data-d]').forEach((b) => b.classList.remove('on'));
      $('ed-designer').value = before.designer; whoPaint();
      $('ed-priority').value = /^P[0-3]$/.test(r.priority) ? r.priority : '';
      const cols = (S.cols && S.cols[r.src]) || {};
      $('ed-qty-wrap').hidden = !cols.qty; $('ed-qty').value = before.qty;
      $('ed-priority').disabled = cols.priority === false;
      $('ed-info').textContent = r.awaiting ? 'Awaiting brief (' + (r.sub || 'content not approved') + '): design has not started because the brief (content status ' + (r.content_status || 'blank') + ') is not approved yet.' : (r.done && !cols.delivered ? '' : '');
      const links = CO.links(r); $('ed-links').replaceChildren(links);
      $('ed-msg').textContent = r.id ? '' : 'This row has no ID in the sheet, so it can only be edited there.';
      $('ed-save').disabled = !r.id; $('ed-save').textContent = 'Save to sheet';
      // What this person can change here (the web app checks every field again): status, priority and quantity,
      // the creative link; rescheduling and reassigning are for Admins only.
      // Each task field is its own permission (set per person on the Access page; Admins have all of them):
      // status, Design ETA (open work), delivery date (the date of completed work), designer, requirement details.
      // (Dec 2026) someone else's task, for people who only manage their own: view-only (brief and links to look at, nothing to change)
      const ro = A.mode === 'auth' && !!A.user && !isAdmin() && !!A.user.perms && A.user.perms.scope !== 'all' && !CO.isMineRow(r);
      const canSt = !ro && perm('status'), canLink = !ro && perm('links'), canBrief = A.mode === 'auth' || perm('briefs'), done = !!(r.done || r.group === 'rejected');
      const canDate = !ro && (done ? perm('delivery') : perm('eta')), canAssign = !ro && perm('assign'), canDet = !ro && perm('details');
      const edit = canSt || canDate || canAssign || canDet, resch = canDate;
      $('ed-status').disabled = !canSt; $('ed-qty').disabled = !canDet; if (!canDet) $('ed-priority').disabled = true;
      $('ed-eta').disabled = !canDate; $('ed-eta').title = canDate ? '' : done ? 'You cannot change the delivery date of this task' : 'You cannot change the Design ETA';
      $('ed-designer').disabled = !canAssign; $('ed-who').disabled = !canAssign; $('ed-who').title = canAssign ? '' : 'You cannot reassign this task'; whoPaint();
      $('ed-eta-l').firstChild.textContent = done ? 'Delivery date' : 'Design ETA'; $('ed-who-l').textContent = /video|edit|reel|ugc/i.test(r.type || '') ? 'Editor' : 'Designer';
      $('ed-quick').hidden = !canDate; $('ed-lock').hidden = (canDate && canAssign && canSt && canDet) || !edit;
      // Team members finish work by submitting the link (which moves the task to Under review); the Manage section
      // (status, ETA, designer, priority) shows only for Admins and people the owner gave the status switch.
      const manage = edit;
      $('ed-manage').hidden = !manage; $('ed-save').hidden = !manage;
      $('ed-cancel').textContent = manage ? 'Cancel' : 'Close';
      if (!manage && !canLink && !(A.mode === 'auth' && meName() && CT.owns(r, meName()))) $('ed-msg').textContent = 'View only. Ask an Admin if you need to change this task.';
      wsBrief(r, canBrief); wsLink(r, canLink, canSt);
      if (cWriterView(r)) { $('ed-manage').hidden = true; $('ed-save').hidden = true; $('ed-cancel').textContent = 'Close'; $('ed-info').textContent = ''; $('ed-msg').textContent = ''; }
      edFacts(r, $('ed-deliver').hidden ? links : null);
      $('ed-manage-n').textContent = manage ? '' : '';
      $('ed-history').hidden = !(A.mode === 'auth' && isAdmin() && r.id);
      if (dlgE.showModal) dlgE.showModal(); else dlgE.setAttribute('open', '');
    }
    /* Designer / editor picker: search, photo initials, role, and (Admins only) how much open work each person has. */
    function whoPaint() {
      const b = $('ed-who'), v = $('ed-designer').value.trim(), names = v ? v.split(/\s*,\s*/) : [];
      b.replaceChildren();
      if (!names.length) { b.classList.add('none'); b.append(CO.av('?', 'none'), el('span', 'ed-who-n', b.disabled ? 'Unassigned' : 'Assign someone')); }
      else { b.classList.remove('none'); const avs = el('span', 'ed-who-avs'); names.slice(0, 3).forEach((n) => avs.append(CO.av(n))); const m = CO.member(names[0]); b.append(avs, el('span', 'ed-who-n', names.join(', ')), el('span', 'ed-who-role', names.length > 1 ? names.length + ' people' : (m.role || ''))); }
      b.classList.toggle('changed', !!before && v !== before.designer);
    }
    function whoOpen() {
      const b = $('ed-who'); if (b.disabled) return;
      if (FLOAT.cur && FLOAT.cur.anchor === b) { floatClose(); return; }
      const cur = $('ed-designer').value.trim().toLowerCase(), adm = isAdmin();
      const load = {}; (S.tasks || []).forEach((t) => { if (t.open) (t.list || []).forEach((n) => { load[n] = (load[n] || 0) + 1; }); });
      const team = (S.team || []).filter((m) => m.status !== 'Inactive' && m.name);
      const listed = new Set(team.map((m) => m.name.toLowerCase()));
      const others = [...new Set((S.tasks || []).flatMap((t) => t.list || []).map(CO.canon))].filter((n) => n && n !== 'Unassigned' && !listed.has(n.toLowerCase())).sort();
      const pan = el('div', 'who-pan'); pan.setAttribute('role', 'dialog'); pan.setAttribute('aria-label', 'Assign to');
      const q = el('input', 'co-input who-q'); q.type = 'search'; q.placeholder = 'Search people'; q.setAttribute('aria-label', 'Search people'); q.autocomplete = 'off';
      const ul = el('div', 'who-list'); ul.setAttribute('role', 'listbox');
      pan.append(q, ul);
      const pick = (name) => { $('ed-designer').value = name; whoPaint(); floatClose(); b.focus(); };
      const opt = (name, sub, extra) => {
        const o = el('button', 'who-opt'); o.type = 'button'; o.setAttribute('role', 'option'); o.dataset.name = name;
        const on = name.toLowerCase() === cur || (!name && !cur); o.setAttribute('aria-selected', String(on)); if (on) o.classList.add('on');
        o.append(name ? CO.av(name) : CO.av('?', 'none'), el('span', 'who-nm', name || 'Unassigned'));
        if (sub) o.append(el('span', 'who-sub', sub)); if (extra) o.append(extra);
        o.addEventListener('click', () => pick(name)); return o;
      };
      const paint = () => {
        const f = q.value.trim().toLowerCase(), hit = (n, r) => !f || n.toLowerCase().includes(f) || String(r || '').toLowerCase().includes(f);
        ul.replaceChildren();
        if (!f) ul.append(opt('', 'Nobody yet'));
        const tm = team.filter((m) => hit(m.name, m.role)).sort((a, c) => a.name.localeCompare(c.name));
        if (tm.length) { ul.append(el('p', 'who-h', 'Team')); tm.forEach((m) => { const n = load[m.name] || 0; ul.append(opt(m.name, m.role, adm ? el('span', 'who-load' + (n >= 8 ? ' hi' : !n ? ' free' : ''), n ? n + ' open' : 'Free') : null)); }); }
        const ot = others.filter((n) => hit(n));
        if (ot.length) { ul.append(el('p', 'who-h', 'Others in the sheets')); ot.forEach((n) => ul.append(opt(n, 'Not on the team list'))); }
        if (!ul.querySelector('.who-opt')) ul.append(el('p', 'who-empty', 'Nobody matches "' + q.value.trim() + '".'));
      };
      paint();
      q.addEventListener('input', paint);
      pan.addEventListener('keydown', (e) => {
        const os = [...ul.querySelectorAll('.who-opt')]; if (!os.length) return;
        const i = os.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') { e.preventDefault(); (os[i + 1] || os[0]).focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0) q.focus(); else os[i - 1].focus(); }
        else if (e.key === 'Enter' && document.activeElement === q) { e.preventDefault(); os[0].click(); }
      });
      floatOpen(b, pan); pan.style.width = Math.max(b.offsetWidth, 280) + 'px';
      setTimeout(() => { q.focus(); const on = ul.querySelector('.who-opt.on'); if (on) on.scrollIntoView({ block: 'nearest' }); }, 0);
    }
    $('ed-who').addEventListener('click', whoOpen);
    $('ed-who').addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); whoOpen(); } });
    dlgE.addEventListener('close', floatClose);
    const openFrom = (e) => {
      if (e.target.closest('a, button, input, select')) return;
      const el = e.target.closest('[data-uid]'); if (el) openEditor(el.dataset.uid);
    };
    document.querySelector('.co').addEventListener('click', openFrom);
    window.CO_openTask = openEditor; // used by the delivery alarm card
    // Read-only hook for the reconciliation checks (the same rows this page already shows; nothing new is exposed).
  window.CO_rows = () => (CO.rows() || []).map((r) => Object.assign({}, r));
  // Static cards (their content is drawn inside them): Overview charts and lists, Team and Reports sections.
  setTimeout(() => document.querySelectorAll('[data-panel="today"] .co-card:not([data-draw]), [data-panel="team"] .co-card:not([data-draw]), [data-panel="reports"] > .co-card:not([data-draw])').forEach((c) => { const h = c.querySelector(':scope > .co-card-head .co-h2'); if (h && !c.classList.contains('na') && !c.classList.contains('daily')) collapser(c, 'card:' + h.textContent.trim(), h.textContent.trim()); }), 0);
  document.addEventListener('co-open-editor', (e) => openEditor(e.detail));
    document.querySelector('.co').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-uid][tabindex]')) openEditor(e.target.dataset.uid); });
    $('ed-cancel').addEventListener('click', () => dlgE.close());
    $('ed-x').addEventListener('click', () => dlgE.close());
    // Admins: one-click rescheduling (Monday to Friday are working days, as everywhere on the dashboard)
    $('ed-quick').addEventListener('click', (e) => {
      const b = e.target.closest('[data-d]'); if (!b) return;
      const add = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10), t = CO.today();
      let d = b.dataset.d === 'w' ? add(t, 1) : add(t, +b.dataset.d);
      if (b.dataset.d === 'w') while ([0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay())) d = add(d, 1);
      $('ed-eta').value = d; $('ed-quick').querySelectorAll('[data-d]').forEach((x) => x.classList.toggle('on', x === b));
    });
    dlgE.addEventListener('close', () => { EDITING.uid = ''; EDITING.label = ''; });
    $('ed-history').addEventListener('click', () => { if (!current) return; dlgE.close(); AX.q = current.id; AX.kind = ''; document.getElementById('ax-q').value = current.id; document.getElementById('ax-kind').value = ''; dash.setParams({ tab: 'access' }); });
    $('editor-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = current; if (!r || $('ed-save').hidden) return;
      const now = { status: $('ed-status').value, eta: $('ed-eta').value, designer: $('ed-designer').value.replace(/\s*\+\s*/g, ', ').replace(/\s+/g, ' ').trim(), priority: $('ed-priority').value, qty: $('ed-qty').value };
      if ($('ed-eta').value && !$('ed-eta').validity.valid) { $('ed-msg').textContent = 'Pick a complete date.'; return; }
      const fields = {};
      if (now.status !== before.status) fields.status = now.status;
      if (now.eta !== before.eta) fields.eta = now.eta;
      if (now.designer !== before.designer) fields.designer = now.designer;
      if (now.priority !== before.priority && !$('ed-priority').disabled) fields.priority = now.priority;
      if (!$('ed-qty-wrap').hidden && now.qty !== before.qty) fields.qty = now.qty;
      if (!Object.keys(fields).length) { dlgE.close(); return; }
      // the change shows at once; the sheet write finishes in the background (Retry on the toast if it fails)
      dlgE.close(); saveInBackground(r, fields, before);
    });
    // One path for every task change (the editor and the assistant): write to the sheet, show it at once, then reload.
    // was: the values this screen showed when it opened. The web app refuses the change when the sheet has
    // changed since (someone edited it there), so nobody overwrites work they have not seen.
    /* Optimistic: the change shows everywhere at once (and the window can close), the sheet write runs in the background,
       and a failure puts the task back as it was with a clear message and a Retry. */
    function applyLocal(r, fields) {
      const t = Object.assign({}, r);
      if (fields.status) { t.stage = fields.status; t.open = CODATA.OPEN_STAGES.includes(fields.status); t.awaiting = false; }
      if ('eta' in fields) t.eta = fields.eta || null;
      if ('designer' in fields) { t.designers = fields.designer ? fields.designer.split(/\s*,\s*/).join(' + ') : ''; t.list = fields.designer ? fields.designer.split(/\s*,\s*/) : []; }
      if ('owner' in fields) t.owner = fields.owner || '';
      if ('priority' in fields) t.priority = fields.priority;
      if (fields.qty) t.qty = Number(fields.qty);
      if ('link' in fields) t.link = fields.link;
      if ('file' in fields) t.file = fields.file;
      if ('brief' in fields) t.brief = fields.brief;
      if (fields.cstatus) t.content_status = String(fields.cstatus).toUpperCase();
      { const G = CODATA.groupOf(t.stage); Object.assign(t, { group: G.group, done: G.done, shared: G.shared, review: G.review, awaiting: G.brief }); } if (t.done) { t.ddate = t.eta || t.req; if (t.ddate && t.ddate > CO.today()) t.ddate = CO.today(); t.month = t.ddate ? t.ddate.slice(0, 7) : ''; } else { t.ddate = null; t.month = ''; }
      return t;
    }
    const swap = (uid, t) => { if (S.tasks) { const ign = S.tasks.ignored; S.tasks = S.tasks.map((x) => (x.uid === uid ? t : x)); S.tasks.ignored = ign; } };
    async function saveFields(r, fields, was, extra) {
        const key = 'action|save|' + r.src + ':' + (r.id || r.row), payload = Object.assign({ action: 'updateTask', source: r.src, id: r.id, row: r.row, fields }, extra || {});
        // "To be planned" is the name every web app version knows for TBP (newer ones read it as To be picked)
        if (was) payload.before = { status: 'status' in fields ? (was.status === 'To be picked' || was.status === 'Awaiting brief' ? 'To be planned' : was.status) : undefined, link: 'link' in fields ? was.link : undefined, eta: 'eta' in fields ? was.eta : undefined, file: 'file' in fields ? was.file : undefined, brief: 'brief' in fields ? was.brief : undefined };
        const orig = r, t = applyLocal(r, fields);
        const mark = { fields, apply: applyLocal, at: Date.now() }; PEND.set(r.uid, mark); swap(r.uid, t); renderAll();
        SAVING.add(r.uid); savingPill();
        let res;
        // A busy sheet is retried by itself up to five times, a slow answer or network blip twice; the web app
        // treats a value already in the sheet as saved, so a retry after a slow first answer is safe.
        const temp = (e) => !(e instanceof AuthLost) && (e instanceof TypeError || /busy|try again|took too long|timed? ?out|failed to fetch|network|load failed|temporarily|unavailable|Service error|Internal error/i.test(String(e && e.message || e))) && !(e.body && e.body.error === 'changed');
        const WAITS = [1500, 4000, 8000, 15000, 20000];
        const tryPost = async () => { mark.at = Date.now(); for (let i = 0; ; i++) { try { return await post(payload); } catch (e) { if (i >= (/busy/i.test(String(e && e.message)) ? WAITS.length : 2) || !temp(e)) throw e; if (i === 0) toast('Google Sheets is busy, still saving…'); await new Promise((w) => setTimeout(w, WAITS[i])); } } };
        try { res = await inTurn(tryPost); if (res && res.warn) setTimeout(() => toast(res.warn, true), 1200); }
        catch (err) {
          SAVING.delete(r.uid); savingPill();
          // put the task back as it was, then re-read the sheet (unless the same task was saved again meanwhile)
          if (PEND.get(r.uid) === mark) { PEND.delete(r.uid); swap(r.uid, orig); renderAll(); if (!(err.body && err.body.error === 'changed')) setTimeout(() => load(true), 300); }
          if (err.body && err.body.error === 'changed') { load(true); throw err; }
          // Saving failed for another reason: keep it on the Issues page with a one-click retry (without the guard,
          // which an Admin retrying later would trip on).
          if (!(err instanceof AuthLost) && !(err.body && /permission|not assigned|forbidden|link must|not a link|only admins/i.test(err.body.error || ''))) ISS.report(key, 'Actions', 'Could not save ' + (r.id || 'row ' + r.row) + ' (' + Object.keys(fields).join(', ') + ')', err.message, { action: 'updateTask', source: r.src, id: r.id, row: r.row, fields });
          throw err;
        }
        SAVING.delete(r.uid); savingPill();
        ISS.resolve(key, true);
        // the sheet's own spellings (status, content status) and row, once confirmed
        if (res.written && res.written.cstatus) { mark.fields = Object.assign({}, fields, { cstatus: res.written.cstatus }); const cur = (S.tasks || []).find((x) => x.uid === r.uid); if (cur) cur.content_status = String(res.written.cstatus).toUpperCase(); }
        renderAll();
        // the web app cleared its copy when it saved, so a normal load reads the sheet once and shares it with everyone
        setTimeout(() => load(false).finally(() => { if (PEND.get(r.uid) === mark) PEND.delete(r.uid); }), 400);
        return res;
    }
    /* Run a save after the window has closed: a short "Saving…" note, then "Saved" or the reason with a Retry. */
    function saveInBackground(r, fields, was, okText, extra) {
      toast('Saving to the sheet…');
      return saveFields(r, fields, was, extra).then((res) => { toast(okText || ('Saved to the ' + (SHEET[r.src] || 'sheet') + ', row ' + (res.row || r.row))); return res; },
        (err) => {
          const changed = err.body && err.body.error === 'changed';
          toast('Not saved: ' + err.message + (changed ? ' Reopen the task to see the latest.' : ''), true,
            changed ? { label: 'Reopen', fn: () => openEditor(r.uid) } : { label: 'Retry', fn: () => { const cur = (S.tasks || []).find((x) => x.uid === r.uid) || r; saveInBackground(cur, fields, null, okText, extra); } });
        });
    }
    TASK_SAVE = saveFields;

    /* Workspace: read the brief and submit the creative link without opening the sheet. */
    const BR = { seq: 0 };
    const SAFE_TAG = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'B', 'STRONG', 'I', 'EM', 'U', 'A', 'IMG', 'TABLE', 'TBODY', 'THEAD', 'TR', 'TD', 'TH', 'BR', 'SPAN', 'HR', 'BLOCKQUOTE']);
    // Google's exported HTML, reduced to plain formatting: no scripts, styles, event handlers or outside requests
    // except Google's own image host. Google's redirect links are unwrapped.
    function cleanBrief(html) {
      const doc = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html'), out = document.createElement('div');
      const walk = (from, to) => from.childNodes.forEach((n) => {
        if (n.nodeType === 3) { to.append(n.textContent); return; }
        if (n.nodeType !== 1) return;
        if (!SAFE_TAG.has(n.tagName)) { if (!/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|svg|SVG|META|LINK|TITLE|HEAD)$/.test(n.tagName)) walk(n, to); return; }
        const e = document.createElement(n.tagName.toLowerCase());
        if (n.tagName === 'A') { let h = n.getAttribute('href') || ''; const g = h.match(/^https:\/\/www\.google\.com\/url\?q=([^&]+)/); if (g) { try { h = decodeURIComponent(g[1]); } catch (x) { /* keep */ } } if (/^https?:\/\//i.test(h)) { e.href = h; e.target = '_blank'; e.rel = 'noopener noreferrer'; } }
        if (n.tagName === 'IMG') { const src = n.getAttribute('src') || ''; if (!/^https:\/\/[a-z0-9-]+\.googleusercontent\.com\//i.test(src)) return; e.src = src; e.alt = n.getAttribute('alt') || ''; e.loading = 'lazy'; e.referrerPolicy = 'no-referrer'; }
        if (n.tagName === 'TD' || n.tagName === 'TH') { ['colspan', 'rowspan'].forEach((a) => { const v = n.getAttribute(a); if (/^\d{1,2}$/.test(v || '')) e.setAttribute(a, v); }); }
        const st = n.getAttribute('style') || '';
        if (/font-weight:\s*(700|bold)/.test(st)) e.style.fontWeight = '700';
        if (/font-style:\s*italic/.test(st)) e.style.fontStyle = 'italic';
        if (/text-decoration:[^;]*underline/.test(st) && n.tagName !== 'A') e.style.textDecoration = 'underline';
        walk(n, e);
        if (n.tagName === 'SPAN' && !e.getAttribute('style')) { to.append(...e.childNodes); return; }
        to.append(e);
      });
      walk(doc.body.firstChild || doc.body, out);
      // drop empty paragraphs Google adds between blocks
      out.querySelectorAll('p').forEach((p) => { if (!p.textContent.trim() && !p.querySelector('img')) p.remove(); });
      return out;
    }
    function wsBrief(r, can) {
      const box = $('ed-brief-box'), body = $('ed-brief'), open = $('ed-brief-open'), seq = ++BR.seq;
      const url = /^https?:\/\//i.test(r.brief || '') ? r.brief : '';
      box.hidden = !can || !r.brief && !r.id; open.hidden = !url; if (url) open.href = url;
      open.textContent = /docs\.google\.com\/document/.test(url) ? 'Open in Google Docs ↗' : 'Open the brief ↗';
      if (box.hidden) return;
      const note = (t, cls) => body.replaceChildren(el('p', 'co-note' + (cls ? ' ' + cls : ''), t));
      if (A.mode !== 'auth' || !r.id) { if (r.brief && !url) note(r.brief); else note(url ? 'Open the brief with the link above.' : 'No brief in the sheet yet.'); return; }
      note('Loading the brief…', 'ed-brief-wait');
      callApi({ action: 'brief', source: r.src, id: r.id, row: r.row }, true).then((b) => {
        if (seq !== BR.seq) return; // another task was opened meanwhile
        if (!b.ok) { note(b.error === 'forbidden' ? 'You cannot read briefs. Ask an Admin.' : 'The brief could not be loaded: ' + (b.error || 'unknown error'), 'warn'); return; }
        if (b.url) { open.href = b.url; open.hidden = false; }
        if (b.empty) { note('No brief in the sheet yet.'); return; }
        if (b.text) { body.replaceChildren(el('p', 'ed-brief-text', b.text)); return; }
        if (b.noAccess) {
          // Google's own preview, opened with the viewer's Google account (the person assigned can read their brief)
          const id = b.id || ((b.url || '').match(/\/d\/([A-Za-z0-9_-]{20,})/) || [])[1];
          if (b.kind === 'doc' && id) {
            const f = document.createElement('iframe'); f.className = 'ed-brief-frame'; f.src = 'https://docs.google.com/document/d/' + id + '/preview' + (b.tab ? '?tab=' + encodeURIComponent(b.tab) : ''); f.title = 'Creative brief'; f.loading = 'lazy'; f.referrerPolicy = 'no-referrer';
            const wrap = el('div', 'ed-brief-embed'); if (b.title) wrap.append(el('p', 'ed-brief-title', b.title)); wrap.append(f, el('p', 'co-note', 'Shown with your Google account. If it stays blank, open it in Google Docs.'));
            body.replaceChildren(wrap); return;
          }
          note(b.error || 'The brief could not be read here. Open it in Google Docs.', 'warn'); return;
        }
        if (b.kind !== 'doc') { note('This brief is not a Google Doc, so it opens in a new tab.'); return; }
        const doc = cleanBrief(b.html || ''); if (b.title) doc.prepend(el('p', 'ed-brief-title', b.title + (b.tabTitle ? ' › ' + b.tabTitle : '')));
        // a Doc with a tab per script: say which tab, or how to point the sheet at the right one
        if (!b.tab && /^api/.test(b.tabHow || '')) doc.prepend(el('p', 'co-note ed-brief-tip', 'Showing this Doc\'s first tab: the dashboard could not list its tabs to find ' + r.id + '. ' + (/has not been used|disabled|SERVICE_DISABLED|accessNotConfigured/i.test(b.tabHow) ? (isAdmin() ? 'The Google Docs API is not on yet: in Apps Script, open Services, click +, add Google Docs API. ' : 'An Admin needs to turn on the Google Docs API. ') : 'Google said: ' + b.tabHow.replace(/^api\s*/, '') + '. ') + 'Until then, use Open in Google Docs and pick the tab.'));
        if (!b.tab && b.tabHow === 'nomatch') doc.prepend(el('p', 'co-note ed-brief-tip', 'This Doc has several tabs and none is named with ' + r.id + ', so its first tab is shown. Name the tab with the ID, or link the tab in the sheet.'));
        if (!doc.textContent.trim()) { note('The brief is empty.'); return; }
        doc.className = 'ed-brief-doc'; body.replaceChildren(doc);
      }).catch((e) => { if (seq === BR.seq && !(e instanceof AuthLost)) note('The brief could not be loaded: ' + e.message, 'warn'); });
    }
    // Read-only summary under the title: status, ETA, designer, priority and the task's own links.
    function edFacts(r, links) {
      const box = $('ed-facts'); box.replaceChildren();
      const chip = (label, val, cls) => { if (!val) return; const c = el('span', 'ed-fact' + (cls ? ' ' + cls : '')); c.append(el('small', '', label), el('b', '', val)); box.append(c); };
      const t = CO.today(), late = r.open && r.eta && r.eta < t;
      if (cWriterView(r)) { const cs = String(r.content_status || '').trim().toUpperCase(); chip('Content status', CS_LABEL[cs] || (cs ? cs.charAt(0) + cs.slice(1).toLowerCase() : 'Not set'), 'st st-' + (cs === 'DONE' ? 'done' : cs === 'CHANGES' ? 'open late' : 'open')); chip('Due', r.eta ? CO.fmtDate(r.eta) + (late ? ' · late' : r.eta === t ? ' · today' : '') : 'No ETA', late ? 'late' : r.eta === t ? 'today' : ''); if (r.priority) chip('Priority', r.priority, 'pr pr-' + r.priority.toLowerCase()); return; }
      chip('Status', r.awaiting ? 'Awaiting brief' : r.stage, 'st st-' + String(r.group || 'open'));
      chip('Due', r.eta ? CO.fmtDate(r.eta) + (late ? ' · late' : r.eta === t ? ' · today' : '') : r.eta_bad ? 'Check ETA (sheet: ' + CO.fmtDate(r.eta_bad) + ')' : 'No ETA', late ? 'late' : r.eta === t ? 'today' : '');
      chip('Designer', r.designers ? r.designers.split(' + ').map(CO.canon).join(', ') : 'Unassigned');
      if (r.priority) chip('Priority', r.priority, 'pr pr-' + r.priority.toLowerCase());
      if (links && links.textContent && links.textContent !== '—') { const w = el('span', 'ed-fact links'); w.append(links); box.append(w); }
    }
    // Who does what on this task: the designer/editor submits the creative and its editable file; the Content Owner
    // (Jahanvi, Gul, Anmol or anyone named there) submits the content. Admins can do both.
    const meName = () => (A.user && (myDesigner() || A.user.name)) || '';
    const amOwner = (r) => !!meName() && (CT.owns(r, meName()) || CO.iOwnContent(r));
    const amDesigner = (r) => CO.iDesign(r);
    // Content reviewers: the owner, Admins and anyone with the status switch (Sagun, Abhist). A writer's view of a task:
    // its Content Owner who is not its designer and not a reviewer sees only the content step, nothing about design.
    const cReviewer = () => A.mode !== 'auth' || isAdmin() || (perm('status') && !!A.user && !!A.user.perms && A.user.perms.scope === 'all');
    const cWriterView = (r) => A.mode === 'auth' && !cReviewer() && amOwner(r) && !amDesigner(r);
    const CS_LABEL = { 'UNDER REVIEW': 'Under review', PENDING: 'Under review', WIP: 'WIP', CHANGES: 'Changes', DONE: 'Done', SHARED: 'Shared', TBP: 'Pending', 'INCOMPLETE BRIEF': 'Brief incomplete', HOLD: 'On hold' };
    /* Links: each one is a row. Missing = highlighted, with its input open. Added = a quiet row with the link's
       address, Open and Replace (Replace opens the input). */
    const prettyUrl = (u) => { try { const x = new URL(u), h = x.hostname.replace(/^www\./, ''); const kind = /docs\.google\.com\/document/.test(u) ? 'Google Doc' : /docs\.google\.com\/spreadsheets/.test(u) ? 'Google Sheet' : /docs\.google\.com\/presentation/.test(u) ? 'Google Slides' : /drive\.google\.com\/(drive\/(u\/\d+\/)?folders|open\?id)/.test(u) ? 'Drive folder' : /drive\.google\.com\/file/.test(u) ? 'Drive file' : /figma\.com/.test(u) ? 'Figma' : /canva\.com/.test(u) ? 'Canva' : h; return kind; } catch (e) { return 'Link'; } };
    function lkState(box, url, empty, extra) {
      const has = /^https?:\/\//i.test(url || '');
      box.classList.toggle('is-set', has); box.classList.toggle('is-missing', !has); box.classList.remove('is-editing');
      const cur = box.querySelector('.lk-cur'); cur.replaceChildren();
      if (has) { cur.append(el('span', 'lk-kind', prettyUrl(url)), el('span', 'lk-url', url.replace(/^https?:\/\/(www\.)?/, ''))); cur.title = url; } else if (String(url || '').trim()) { cur.append(el('span', '', 'Text only in the sheet, no link: '), el('span', 'lk-url', '“' + String(url).trim() + '”')); cur.title = String(url).trim(); } else { cur.textContent = empty; cur.removeAttribute('title'); }
      if (extra) cur.append(extra);
      const op = box.querySelector('.lk-open'); op.hidden = !has; if (has) op.href = url;
      box.querySelector('.lk-replace').hidden = !has; box.querySelector('.lk-cancel').hidden = true;
      const inp = box.querySelector('.lk-form input[type="url"]'); inp.value = '';
    }
    function lkCount() {
      const rows = [...$('ed-deliver').querySelectorAll('.lk')].filter((x) => !x.hidden), n = rows.filter((x) => x.classList.contains('is-set')).length;
      $('ed-deliver').hidden = !rows.length;
      const c = $('ed-deliver-n'); c.textContent = rows.length ? (n === rows.length ? 'All added' : n + ' of ' + rows.length + ' added') : ''; c.classList.toggle('done', !!rows.length && n === rows.length);
    }
    $('ed-deliver').addEventListener('click', (e) => {
      const box = e.target.closest('.lk'); if (!box) return;
      if (e.target.closest('.lk-replace')) { box.classList.add('is-editing'); box.querySelector('.lk-cancel').hidden = false; const i = box.querySelector('.lk-form input[type="url"]'); i.focus(); }
      else if (e.target.closest('.lk-cancel')) { box.classList.remove('is-editing'); box.querySelector('.lk-cancel').hidden = true; box.querySelector('.lk-form input[type="url"]').value = ''; $('ed-msg').textContent = ''; }
    });
    function wsContent(r, can) {
      const box = $('ed-content-box'), adm = cReviewer();
      box.hidden = !can || !r.id || !(adm || amOwner(r));
      if (box.hidden) return;
      const cs = String(r.content_status || '').trim().toUpperCase();
      const chip = cs ? el('span', 'lk-st' + (cs === 'DONE' ? ' ok' : ''), cs.charAt(0) + cs.slice(1).toLowerCase()) : null;
      lkState(box, r.brief, 'Not submitted yet', chip);
      $('ed-content-save').textContent = /^https?:/i.test(r.brief || '') ? 'Replace' : 'Submit';
      // writers submit (always Under review); Admins review: pick a status, with feedback for Changes
      // reviewers: every content status; writers: WIP or Under review (submitting a link always means Under review)
      const rev = adm && A.mode === 'auth';
      $s('ed-cst').hidden = false; $s('ed-cst-auto').hidden = rev;
      box.querySelectorAll('input[name="ed-cst"]').forEach((i) => { i.parentElement.hidden = !rev && !['WIP', 'Under review'].includes(i.value); });
      const cur = { 'UNDER REVIEW': 'Under review', PENDING: 'Under review', WIP: 'WIP', CHANGES: 'Changes', DONE: 'Done', SHARED: 'Shared' }[cs] || 'Under review';
      (box.querySelector('input[name="ed-cst"][value="' + cur + '"]') || {}).checked = true; $s('ed-cnote').value = ''; $s('ed-cnote-l').hidden = !(adm && A.mode === 'auth' && cur === 'Changes');
      if (!rev && !['WIP', 'Under review'].includes(cur)) (box.querySelector('input[name="ed-cst"][value="Under review"]') || {}).checked = true;
      $('ed-content-save').textContent = /^https?:/i.test(r.brief || '') ? 'Save' : 'Submit';
      box.classList.add('is-editing'); // the status choice and the link field are always open
      cHist(r);
    }
    // Submission history and the latest feedback, from the Content log (newest first)
    async function cHist(r) {
      const fb = $s('ed-cfb'), dt = $s('ed-chist'); fb.hidden = true; dt.hidden = true; if (A.mode !== 'auth' || !r.id) return;
      let b = null; try { b = await callApi({ action: 'contentLog', id: r.id }, true); } catch (e) { return; }
      if (!b || !b.ok || current !== r) return;
      const items = b.items || [], when = (x) => x.at ? new Date(x.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
      const ch = items.find((x) => x.status && x.status !== 'Under review'), csNow = String(r.content_status || '').toUpperCase();
      if (ch && ch.status === 'Changes' && /CHANGE|REVISION/.test(csNow)) { fb.replaceChildren(el('b', '', 'Changes requested by ' + ch.by), el('span', '', ch.note || 'No details given.'), el('small', '', when(ch))); fb.hidden = false; }
      if (!items.length) return;
      $s('ed-chist-n').textContent = items.length; const ol = $s('ed-chist-l'); ol.replaceChildren();
      items.forEach((x) => {
        const li = document.createElement('li'); const top = el('div', '', ''); top.append(el('b', '', x.link ? (x.status === 'Under review' ? 'Submitted' : 'Link saved · ' + x.status) : x.status || 'Updated'), el('small', '', x.by + ' · ' + when(x)));
        li.append(top);
        if (x.link) { const a = document.createElement('a'); a.href = x.link; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = x.link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60) + (x.link.length > 70 ? '…' : ''); li.append(a); }
        if (x.note) li.append(el('p', '', x.note));
        ol.append(li);
      });
      dt.hidden = false;
    }
    document.addEventListener('change', (e) => { if (e.target && e.target.name === 'ed-cst') $s('ed-cnote-l').hidden = e.target.value !== 'Changes'; });
    function wsLink(r, can, canSt) {
      const box = $('ed-link-box'), adm = A.mode !== 'auth' || isAdmin();
      // content writers who are not the designer see only their content step
      box.hidden = !can || !r.id || cWriterView(r) || (!adm && amOwner(r) && !amDesigner(r) && CT.contentOnly(meName()));
      $('ed-file-wrap').hidden = box.hidden;
      wsContent(r, can || cReviewer() || (A.mode === 'auth' && amOwner(r))); // a Content Owner always submits their own content; reviewers review
      lkState($('ed-file-wrap'), r.file, 'Not added yet: the editable PSD, AI or project file'); $('ed-file-save').textContent = r.file ? 'Replace' : 'Save';
      if (!box.hidden) {
        lkState(box, r.link, r.open ? 'Not submitted yet' : 'No link in the sheet');
        $('ed-link-save').textContent = r.link ? 'Replace' : 'Submit';
        // Submitting a finished creative moves open work to Under review (if they may change the status).
        // Rule (Nov 2026): submitting or replacing the creative link always moves the task to Under review.
        $('ed-link-rv-l').hidden = true; $('ed-link-rv').checked = true;
        $('ed-link-auto').hidden = r.stage === 'Under review'; box.dataset.auto = '1';
      }
      lkCount();
    }
    $('ed-link-save').addEventListener('click', async () => {
      const r = current; if (!r) return;
      const v = $('ed-link').value.trim();
      if (!/^https:\/\/\S+\.\S+/i.test(v)) { $('ed-msg').textContent = 'Paste a full link that starts with https://'; $('ed-link').focus(); return; }
      if (v === before.link) { $('ed-msg').textContent = 'That is already the link in the sheet.'; return; }
      const fields = { link: v, status: 'Under review' };
      $('ed-msg').textContent = ''; dlgE.close();
      // A creative link always moves the task to Under review, whatever its status was, so the previous status is not
      // sent as a guard (an older web app named TBP differently and refused the save); the link itself is still guarded.
      saveInBackground(r, fields, Object.assign({}, before, { status: undefined }), r.stage === 'Under review' ? 'Link saved (already Under review)' : 'Link saved and moved to Under review');
    });
    $('ed-link').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('ed-link-save').click(); } });
    // One handler for the other two links: the editable file (Open File) and the content (Creative Brief + content status).
    const linkSave = (btnId, inputId, field, label, extra) => $(btnId).addEventListener('click', async () => {
      const r = current; if (!r) return;
      const v = $(inputId).value.trim();
      if (!/^https:\/\/\S+\.\S+/i.test(v)) { $('ed-msg').textContent = 'Paste a full link that starts with https://'; $(inputId).focus(); return; }
      const fields = Object.assign({ [field]: v }, extra ? extra() : {});
      if (v === before[field] && !extra) { $('ed-msg').textContent = 'That is already the link in the sheet.'; return; }
      $('ed-msg').textContent = ''; dlgE.close();
      saveInBackground(r, fields, before, label(fields));
    });
    linkSave('ed-file-save', 'ed-file', 'file', () => 'Open File link saved to the sheet');
    $('ed-content-save').addEventListener('click', () => {
      const r = current; if (!r) return;
      const v = $('ed-content').value.trim(), rev = $s('ed-cst-auto').hidden, st0 = (document.querySelector('input[name="ed-cst"]:checked') || {}).value || 'Under review', st = v && !rev ? 'Under review' : st0;
      const note = rev && st === 'Changes' ? $s('ed-cnote').value.trim() : '';
      if (v && !/^https:\/\/\S+\.\S+/i.test(v)) { $('ed-msg').textContent = 'Paste a full link that starts with https://'; $('ed-content').focus(); return; }
      if (!v && !rev && st === 'Under review' && !/^https?:/i.test(r.brief || '')) { $('ed-msg').textContent = 'Paste your script or content doc link to send it for review.'; $('ed-content').focus(); return; }
      if (rev && st === 'Changes' && !note) { $('ed-msg').textContent = 'Say what should change, so the writer knows.'; $s('ed-cnote').focus(); return; }
      const fields = v ? { brief: v, cstatus: st } : { cstatus: st };
      $('ed-msg').textContent = ''; dlgE.close();
      saveInBackground(r, fields, before, v ? (rev ? 'Content link saved and marked ' + st : 'Content submitted: now Under review') : 'Content marked ' + st + (note ? ' with your feedback' : ''), note ? { note } : undefined);
    });
    $('ed-file').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('ed-file-save').click(); } });
    $('ed-content').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('ed-content-save').click(); } });
  })();

  /* ================= What's new (its own tab, for everyone) =================
     Every update (assets/whatsnew.js), newest first. Everyone sees every update; one about a part someone cannot open
     says who it is for and has no Open button. What each person has seen is remembered on this device; unseen updates
     show a lime count in the menu and a dot on the top button. Motion: one staggered entrance, a smooth swap when an
     update is picked, a counting number in the hero; all switched off with reduced motion. */
  const WN = { f: '', sel: '', toasted: false, fresh: new Set(), entered: false };
  const wnEl = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const wnKey = () => 'co.wnSeen.' + ((A.user && A.user.email) || 'anon');
  const wnSeen = () => { try { return new Set(JSON.parse(LS.get(wnKey(), '[]')) || []); } catch (e) { return new Set(); } };
  const wnCan = (it) => { const w = it.who || 'all'; if (w === 'all') return true; if (w === 'admin') return isAdmin(); if (w.startsWith('page:')) return pageOk(w.slice(5)); if (w.startsWith('perm:')) return isAdmin() || perm(w.slice(5)); return true; };
  const WN_WHO = { 'page:issues': 'For people with Issues', 'page:access': 'For Admins', 'perm:assign': 'For people who assign tasks', 'perm:briefs': 'For people who read briefs', 'page:brands': 'For people with Brands', 'page:notes': 'For people with Notes', admin: 'For Admins' };
  const wnItems = () => (window.CO_WHATSNEW || []).filter((x) => wnCan(x)).slice().sort((a, b) => b.date.localeCompare(a.date)); // each person sees only the updates that apply to them
  const WN_KIND = { new: ['New', 'k-new'], improved: ['Improved', 'k-imp'], fixed: ['Fixed', 'k-fix'] };
  const WN_IC = {
    what: '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/></svg>',
    does: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/></svg>',
    how: '<svg viewBox="0 0 24 24"><path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V10m0-1.5a1.5 1.5 0 0 1 3 0V11m0-1a1.5 1.5 0 0 1 3 0v4.5a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.7-2.3L4 14.4a1.6 1.6 0 0 1 2.4-2.1L9 14"/></svg>',
    changed: '<svg viewBox="0 0 24 24"><path d="M4 8h13l-3-3M20 16H7l3 3"/></svg>'
  };
  const RM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const anim = (el, kf, o) => { if (RM() || !el) return; /* never leave something invisible: if the animation stalls (tab in the background, throttled timers), put the end state back */ setTimeout(() => { try { el.getAnimations().forEach((a) => a.finish()); } catch (e) { /* ignore */ } if (el.style.opacity !== '' && el.style.opacity !== '1') el.style.opacity = ''; if (el.style.transform && el.style.transform !== 'none') el.style.transform = ''; }, 1200 + ((o && o.delay) || 0) * 1000); try { if (window.Motion && window.Motion.animate) window.Motion.animate(el, kf, Object.assign({ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }, o || {})); else el.animate(Object.fromEntries ? kf : kf, Object.assign({ duration: 350, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o && o.delay ? { delay: o.delay * 1000 } : {})); } catch (e) { /* motion is optional */ } };
  function wnPaint() {
    const seen = wnSeen(), unseen = wnItems().filter((x) => !seen.has(x.id)).length;
    const d = document.querySelector('#btn-new .wn-dot'); if (d) d.hidden = !unseen;
    const b = document.getElementById('btn-new'); if (b) { b.title = unseen ? "What's new (" + unseen + ' new)' : "What's new"; b.setAttribute('aria-label', b.title); }
    document.querySelectorAll('.wn-badge').forEach((x) => { x.hidden = !unseen; x.textContent = unseen ? unseen + ' new' : ''; });
    return unseen;
  }
  function wnDetail(it, box) {
    box.replaceChildren();
    if (!it) { box.append(wnEl('p', 'co-note', 'Pick an update to read about it.')); return; }
    const kd = WN_KIND[it.kind] || WN_KIND.improved, can = wnCan(it);
    const top = wnEl('div', 'wnd-top'); top.append(wnEl('span', 'wn-kind ' + kd[1], kd[0]), wnEl('span', 'wnd-date', CO.fmtDate(it.date, true)));
    if (it.who && it.who !== 'all') top.append(wnEl('span', 'wn-for', WN_WHO[it.who] || 'For some roles'));
    box.append(top, wnEl('h2', 'wnd-title', it.title));
    const secs = wnEl('div', 'wnd-secs');
    [['what', "What's new", it.what], ['does', 'What it does', it.does], ['how', 'How to use it', it.how], ['changed', 'What changed', it.changed]].forEach(([k, t, v], i) => {
      if (!v) return; const sec = wnEl('section', 'wnd-sec s-' + k); const ic = wnEl('span', 'wnd-ic'); ic.innerHTML = WN_IC[k]; sec.append(ic); const tx = wnEl('div'); tx.append(wnEl('h3', '', t), wnEl('p', '', v)); sec.append(tx); secs.append(sec);
      anim(sec, { opacity: [0, 1], transform: ['translateY(8px)', 'none'] }, { delay: 0.04 * i });
    });
    box.append(secs);
    const foot = wnEl('div', 'wnd-foot');
    if (it.go && TABS.includes(it.go) && pageOk(it.go) && can) { const g = wnEl('button', 'co-btn primary wnd-go', 'Open ' + (PAGES[it.go] ? PAGES[it.go][0] : it.go)); g.type = 'button'; g.addEventListener('click', () => dash.setParams({ tab: it.go })); foot.append(g); }
    else if (!can) foot.append(wnEl('p', 'co-note wnd-cant', 'This one is for a part of the dashboard you do not have. Ask an Admin if you need it.'));
    if (A.mode === 'auth' && A.user) { const sh = wnEl('button', 'co-btn wnd-share', 'Share with a teammate'); sh.type = 'button'; sh.addEventListener('click', () => msgCompose({ tab: 'whatsnew', id: it.id, title: it.title })); foot.append(sh); }
    const list = wnShown(), i = list.findIndex((x) => x.id === it.id);
    const nav = wnEl('div', 'wnd-nav');
    [['prev', 'Newer', i - 1], ['next', 'Older', i + 1]].forEach(([k, l, j]) => { const b = wnEl('button', 'co-btn sm wnd-' + k, l); b.type = 'button'; b.disabled = j < 0 || j >= list.length; b.addEventListener('click', () => wnPick(list[j].id, true)); nav.append(b); });
    foot.append(nav); box.append(foot);
  }
  const wnShown = () => wnItems().filter((x) => !WN.f || x.kind === WN.f);
  function wnPick(id, focus) {
    WN.sel = id;
    document.querySelectorAll('.wnc').forEach((c) => { const on = c.dataset.id === id; c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on)); });
    const box = document.querySelector('.wnd-in'); if (!box) return;
    const it = wnItems().find((x) => x.id === id);
    if (matchMedia('(max-width: 900px)').matches) { const c = document.querySelector('.wnc[data-id="' + CSS.escape(id) + '"]'); document.querySelectorAll('.wnc-more').forEach((m) => m.remove()); if (c) { const m = wnEl('div', 'wnc-more'); wnDetail(it, m); c.after(m); anim(m, { opacity: [0, 1], transform: ['translateY(-6px)', 'none'] }); if (focus) c.scrollIntoView({ block: 'nearest', behavior: RM() ? 'auto' : 'smooth' }); } return; }
    wnDetail(it, box); anim(box, { opacity: [0.4, 1], transform: ['translateX(10px)', 'none'] });
    if (focus) { const c = document.querySelector('.wnc[data-id="' + CSS.escape(id) + '"]'); if (c) { c.focus({ preventScroll: true }); c.scrollIntoView({ block: 'nearest', behavior: RM() ? 'auto' : 'smooth' }); } }
  }
  dash.draw('wn-page', (root) => {
    if (WN.entered && !WN.dirty && root.childElementCount) return; // not data-driven: no redraw on every data refresh
    WN.dirty = false;
    const all = wnItems(), seen = wnSeen();
    if (!WN.entered) WN.fresh = new Set(all.filter((x) => !seen.has(x.id)).map((x) => x.id));
    root.replaceChildren();
    // hero: the one bold moment
    const hero = wnEl('section', 'wnh co-card'); const hl = wnEl('div', 'wnh-l');
    const newN = WN.fresh.size, last = all[0];
    hl.append(wnEl('span', 'wnh-eyebrow', newN ? newN + (newN === 1 ? ' update' : ' updates') + ' new for you' : "You're all caught up"));
    const big = wnEl('h2', 'wnh-title'); big.append(document.createTextNode('Fresh on the dashboard'), wnEl('span', 'wnh-spark', '✦')); hl.append(big);
    hl.append(wnEl('p', 'wnh-sub', 'Every change to the dashboard in plain words: what it is, what it does and how to use it.'));
    if (last) { const lb = wnEl('button', 'wnh-latest'); lb.type = 'button'; lb.append(wnEl('small', '', 'Latest'), wnEl('b', '', last.title), wnEl('span', 'wnh-arrow', '')); lb.addEventListener('click', () => wnPick(last.id, true)); hl.append(lb); }
    const hr = wnEl('div', 'wnh-r');
    const stat = (n, l, cls) => { const d = wnEl('div', 'wnh-stat ' + (cls || '')); const b = wnEl('b', '', '0'); b.dataset.to = String(n); d.append(b, wnEl('span', '', l)); hr.append(d); };
    const days14 = CO.addDays(CO.today(), -14);
    stat(all.filter((x) => x.date >= days14).length, 'updates in 2 weeks', 'big'); stat(all.filter((x) => x.kind === 'new').length, 'new features', 'k-new'); stat(all.filter((x) => x.kind === 'improved').length, 'improvements', 'k-imp'); stat(all.filter((x) => x.kind === 'fixed').length, 'fixes', 'k-fix');
    hero.append(hl, hr); root.append(hero);
    // filters
    const bar = wnEl('div', 'wn-bar'); const tabs = wnEl('div', 'wn-tabs'); tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', 'Show');
    [['', 'Everything'], ['new', 'New'], ['improved', 'Improved'], ['fixed', 'Fixed']].forEach(([k, l]) => { const n = k ? all.filter((x) => x.kind === k).length : all.length; const b = wnEl('button', 'wn-tab' + (WN.f === k ? ' on' : '')); b.type = 'button'; b.setAttribute('aria-pressed', String(WN.f === k)); b.append(wnEl('span', '', l), wnEl('small', '', String(n))); b.addEventListener('click', () => { WN.f = k; WN.sel = ''; WN.dirty = true; dash.draw('wn-page'); const L = document.querySelectorAll('.wnc'); L.forEach((c, i) => anim(c, { opacity: [0, 1], transform: ['translateY(8px)', 'none'] }, { delay: Math.min(i, 8) * 0.03 })); }); tabs.append(b); });
    bar.append(tabs, wnEl('span', 'co-note wn-kbd', 'Tip: ↑ ↓ to move between updates')); root.append(bar);
    // timeline + detail
    const grid = wnEl('div', 'wn-grid'), tl = wnEl('div', 'wn-tl'), det = wnEl('aside', 'wn-det co-card'), din = wnEl('div', 'wnd-in'); det.append(din); det.setAttribute('aria-live', 'polite');
    const rows = wnShown(); let day = '';
    rows.forEach((it, i) => {
      if (it.date !== day) { day = it.date; const dh = wnEl('div', 'wn-day'); dh.append(wnEl('i'), wnEl('span', '', CO.fmtDate(it.date, true))); tl.append(dh); }
      const kd = WN_KIND[it.kind] || WN_KIND.improved;
      const c = wnEl('button', 'wnc ' + kd[1] + (WN.fresh.has(it.id) ? ' fresh' : '')); c.type = 'button'; c.dataset.id = it.id;
      const h = wnEl('span', 'wnc-h'); h.append(wnEl('span', 'wn-kind ' + kd[1], kd[0])); if (WN.fresh.has(it.id)) h.append(wnEl('span', 'wn-fresh', 'New for you')); if (it.who && it.who !== 'all') h.append(wnEl('span', 'wn-for', WN_WHO[it.who] || 'For some roles'));
      c.append(h, wnEl('b', 'wnc-t', it.title), wnEl('span', 'wnc-s', it.what));
      c.addEventListener('click', () => wnPick(it.id, false));
      c.addEventListener('keydown', (e) => { const L = wnShown(), j = L.findIndex((x) => x.id === it.id); if (e.key === 'ArrowDown' && L[j + 1]) { e.preventDefault(); wnPick(L[j + 1].id, true); } if (e.key === 'ArrowUp' && L[j - 1]) { e.preventDefault(); wnPick(L[j - 1].id, true); } });
      tl.append(c);
      if (!WN.entered) anim(c, { opacity: [0, 1], transform: ['translateY(12px)', 'none'] }, { delay: Math.min(i, 10) * 0.04 });
    });
    if (!rows.length) tl.append(wnEl('p', 'co-note', 'Nothing here yet.'));
    grid.append(tl, det); root.append(grid);
    // count up the hero numbers once
    root.querySelectorAll('.wnh-stat b').forEach((b) => { const to = +b.dataset.to; if (RM() || WN.entered) { b.textContent = String(to); return; } const t0 = performance.now(); const step = (t) => { const k = Math.min(1, (t - t0) / 700); b.textContent = String(Math.round(to * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); });
    if (!WN.entered) { anim(hero, { transform: ['translateY(10px)', 'none'] }); }
    const pick = rows.find((x) => x.id === WN.sel) || rows[0];
    if (pick) { WN.sel = pick.id; setTimeout(() => wnPick(pick.id, false), 0); }
    WN.entered = true;
    // reading the page marks everything seen (the "New for you" marks stay until you leave)
    LS.set(wnKey(), JSON.stringify([...new Set([...seen, ...all.map((x) => x.id)])])); wnPaint();
  });
  const wnOpen = () => dash.setParams({ tab: 'whatsnew' });
  document.getElementById('btn-new').addEventListener('click', wnOpen);
  // leaving the tab: next visit starts fresh (entrance motion again, "New for you" for anything newer)
  window.addEventListener('hashchange', () => { if (location.hash !== '#whatsnew') WN.entered = false; });
  /* A small callout from the sparkle button when something is new: points at the button, names the newest update,
     never takes focus or blocks the page. It closes on "See what's new", on ×, or by itself after 12 seconds; the
     button keeps pulsing and its dot stays until the updates are read. */
  function wnCallout(items) {
    if (document.querySelector('.wn-pop') || P.tab === 'whatsnew') return;
    const btn = document.getElementById('btn-new'); if (!btn || !btn.offsetParent) return;
    const pop = wnEl('div', 'wn-pop'); pop.setAttribute('role', 'status'); pop.setAttribute('aria-live', 'polite');
    const head = wnEl('div', 'wn-pop-h'); head.append(wnEl('span', 'wn-pop-spark', '✦'), wnEl('b', '', items.length === 1 ? 'New on the dashboard' : items.length + ' new updates'));
    const x = wnEl('button', 'wn-pop-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Dismiss'); head.append(x);
    const t = wnEl('p', 'wn-pop-t', items[0].title + (items.length > 1 ? ' and ' + (items.length - 1) + ' more' : ''));
    const go = wnEl('button', 'wn-pop-go', "See what's new"); go.type = 'button';
    pop.append(head, t, go); document.body.append(pop);
    const place = () => { const r = btn.getBoundingClientRect(), w = pop.offsetWidth; pop.style.top = (r.bottom + 12) + 'px'; pop.style.left = Math.max(12, Math.min(r.left + r.width / 2 - w + 34, document.documentElement.clientWidth - w - 12)) + 'px'; pop.style.setProperty('--ax', (r.left + r.width / 2 - parseFloat(pop.style.left)) + 'px'); };
    place(); window.addEventListener('resize', place);
    const close = () => { pop.classList.add('out'); window.removeEventListener('resize', place); setTimeout(() => pop.remove(), 220); };
    x.addEventListener('click', close); go.addEventListener('click', () => { close(); wnOpen(); });
    let tm = setTimeout(close, 12000); pop.addEventListener('mouseenter', () => clearTimeout(tm)); pop.addEventListener('mouseleave', () => { tm = setTimeout(close, 4000); });
  }
  setInterval(() => {
    const n = wnPaint(); document.getElementById('btn-new').classList.toggle('has-new', !!n);
    if (WN.toasted || !A.user || S.status !== 'ok') return;
    WN.toasted = true; if (!n) return;
    const seen = wnSeen(); wnCallout(wnItems().filter((x) => !seen.has(x.id)));
  }, 3000);
  window.CO_whatsnew = { open: wnOpen, items: wnItems, unseen: () => wnPaint() };

  /* ================= Start ================= */
  window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (TABS.includes(h) && h !== P.tab) dash.setParams({ tab: h }); });
  /* ================= Issues page (Admins) ================= */
  const ISS_FIX = {
    'retry-sync': ['Reload from the sheets', () => { load(true); ISS.load(true); }],
    'open-health': ['Open Data health', () => dash.setParams({ tab: 'health' })],
    'open-brands': ['Open Brands', () => dash.setParams({ tab: 'brands' })],
    'open-pricing': ['Open Pricing', () => { dash.setParams({ tab: 'access' }); setTimeout(() => { const c = document.querySelector('[data-panel="access"] [data-draw="pricing"]'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 120); }]
  };
  // What a retry would change, in words (shown before it runs: the request came from someone's screen).
  const retryText = (r) => { const f = r.fields || {}; return (r.id || 'row ' + r.row) + ': ' + Object.keys(f).map((k) => (k === 'link' ? 'creative link' : k) + ' → ' + (f[k] === '' ? '(blank)' : f[k])).join(', '); };
  async function issAct(x, act) {
    try { await post({ action: 'issueAct', key: x.key, act }); toast(act === 'resolve' ? 'Marked resolved' : act === 'reopen' ? 'Reopened' : 'Removed'); }
    catch (e) { toast('Not changed: ' + e.message, true); }
    ISS.load(true);
  }
  async function issRetry(x, btn) {
    let r; try { r = JSON.parse(x.retry); } catch (e) { r = null; }
    if (!r || r.action !== 'updateTask' || !r.fields) { toast('This issue has nothing to retry.', true); return; }
    if (!confirm('Retry this change in the sheet?\n\n' + retryText(r) + '\n\nReported by ' + (x.by || 'someone') + '.')) return;
    btn.disabled = true; btn.textContent = 'Retrying…';
    try {
      const t = (S.tasks || []).find((y) => y.src === r.source && y.id === r.id);
      if (t && TASK_SAVE) await TASK_SAVE(t, r.fields); else await post({ action: 'updateTask', source: r.source, id: r.id, row: r.row, fields: r.fields });
      await post({ action: 'issueAct', key: x.key, act: 'resolve' }); toast('Saved. Issue resolved.');
    } catch (e) { toast('Still failing: ' + e.message, true); }
    ISS.load(true);
  }
  // Each area has its own colour and icon, used on the summary, the area filter and every issue.
  const ISS_AREA = {
    Actions: ['#685bc7', 'M13 2 4 14h7l-1 8 9-12h-7z'], Sync: ['#685bc7', 'M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4'],
    Data: ['#8a877f', 'M4 5h16v14H4zM4 10h16M10 10v9'], Packages: ['#ff5a26', 'M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10'],
    Connection: ['#8aa000', 'M2 9a15 15 0 0 1 20 0M5 13a10 10 0 0 1 14 0M8.5 16.5a5 5 0 0 1 7 0M12 20h.01'], Screen: ['#8aa000', 'M3 4h18v12H3zM8 20h8M12 16v4'],
    Server: ['#ff5a26', 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01'], 'Background jobs': ['#8a877f', 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'],
    'Stand-up': ['#685bc7', 'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4'], 'Web app': ['#685bc7', 'M8 9l-4 3 4 3M16 9l4 3-4 3M13 6l-2 12'],
    'Creative brief': ['#8aa000', 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5'],
    Studio: ['#685bc7', 'M3 5h18v12H3zM8 21h8M12 17v4']
  };
  const issArea = (a) => ISS_AREA[a] || ['#9a978f', 'M12 3 2 20h20L12 3zM12 10v4M12 17h.01'];
  const issIcon = (a, cls) => { const [c, d] = issArea(a), w = el('span', 'iss-ic' + (cls ? ' ' + cls : '')); w.style.setProperty('--ac', c); w.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>'; return w; };
  const ISS_RF = document.getElementById('iss-refresh'); // the Check now button lives in the toolbar (kept across redraws)
  /* ================= Issues (Nov 2026 redesign): grouped by what you need to do =================
     Three lanes: Needs your action (failed saves: Retry), Fix in the sheets or settings (data, packages, Google
     settings), Fixing itself (temporary server and screen errors). Each issue is one compact row: a plain headline
     naming the task, what it tried to save, who and when, and its action on the right; click the row for the full
     explanation and technical details. Failed saves can be retried all at once. */
  const ISS_LANE = {
    action: ['Needs your action', 'Changes that did not reach the sheet. Retry them, or resolve if the sheet is already right.'],
    sheet: ['Fix in the sheets or settings', 'Something in the sheets or a Google setting needs a change; each says what.'],
    auto: ['Fixing itself', 'Temporary errors. The dashboard retries and closes these on its own.']
  };
  const issLane = (x) => (x.retry || /^Could not save/.test(x.title) || x.area === 'Actions' ? 'action' : /^(Data|Sheets|Packages|Creative brief|Web app|Studio)$/.test(x.area) || x.fix === 'open-health' || x.fix === 'open-brands' || x.fix === 'open-pricing' ? 'sheet' : 'auto');
  const ISS_F = { status: 'Status', eta: 'Design ETA', designer: 'Designer', link: 'Creative link', file: 'Open File', brief: 'Content', cstatus: 'Content status', priority: 'Priority', qty: 'Creatives' };
  const issRetryOf = (x) => { try { const r = JSON.parse(x.retry || ''); return r && r.action === 'updateTask' && r.fields ? r : null; } catch (e) { return null; } };
  const issVal = (k, v) => (v === '' || v == null ? '(blank)' : k === 'eta' ? CO.fmtDate(String(v)) : /^https?:\/\//.test(String(v)) ? String(v).replace(/^https?:\/\/(www\.)?/, '').slice(0, 34) + (String(v).length > 40 ? '…' : '') : String(v));
  // Why a save failed, in plain words (the technical text stays under the row).
  function issWhy(x) {
    const d = String(x.details || '').split(' · Page:')[0].trim(); if (!d || d === 'x') return '';
    if (/protected/i.test(d)) return 'That column is protected in the sheet, so the web app cannot write to it. Remove the protection or add the dashboard\'s account as an editor of the range.';
    if (/data validation|violates|dropdown|not one of|Invalid entry/i.test(d)) return 'The sheet\'s dropdown does not accept this value: ' + d.slice(0, 140);
    if (/not found|no row|could not find/i.test(d)) return 'The task could not be found in the sheet (its ID or row may have changed).';
    if (/took too long|timed? ?out|timeout/i.test(d)) return 'The web app took too long to answer.';
    if (/busy|lock|try again/i.test(d)) return 'Google Sheets was busy with other saves.';
    if (/failed to fetch|network|load failed|offline/i.test(d)) return 'The connection dropped while saving.';
    if (/quota|too many|rate/i.test(d)) return 'Google\'s daily limit for the web app was reached.';
    return d.slice(0, 160);
  }
  // A failed save whose values are in the sheet now (saved later by anyone) needs nothing more.
  function issAlreadySaved(r) {
    const t = r && (S.tasks || []).find((y) => y.src === r.source && y.id === r.id); if (!t) return false;
    const f = r.fields, n = (v) => String(v == null ? '' : v).trim().toLowerCase();
    return Object.keys(f).every((k) => k === 'status' ? n(t.stage) === n(f.status) || (f.status === 'To be picked' && t.awaiting)
      : k === 'eta' ? n(t.eta) === n(f.eta) : k === 'designer' ? n((t.list || []).join(',')) === n(String(f.designer || '').split(/\s*,\s*/).join(','))
      : k === 'cstatus' ? n(t.content_status) === n(f.cstatus) : k === 'qty' ? Number(t.qty) === Number(f.qty) : n(t[k]) === n(f[k]));
  }
  ISS.sweep = () => {
    if (!ISS.list || !S.tasks || !(isAdmin() || perm('issueFix'))) return;
    ISS.swept = ISS.swept || new Set();
    const done = ISS.list.filter((x) => x.status === 'Open' && !ISS.swept.has(x.key) && issAlreadySaved(issRetryOf(x)));
    if (!done.length) return; done.forEach((x) => { ISS.swept.add(x.key); x.status = 'Resolved'; x.resolvedOn = new Date().toISOString(); x.resolvedBy = 'Automatic check'; });
    Promise.all(done.map((x) => post({ action: 'issueAct', key: x.key, act: 'resolve' }).catch(() => ISS.swept.delete(x.key)))).then(() => ISS.load(true));
  };
  function issHead(x) {
    const r = issRetryOf(x), id = (r && r.id) || ((x.title.match(/\b(SRAP?\d+[_\d]*)\b/) || [])[1]);
    const t = id && (S.tasks || []).find((y) => y.id === id);
    const ctx = t ? t.brand + ' · ' + CO.topicText(t).slice(0, 48) : '';
    if (/^Could not save/.test(x.title)) return { h: (id || 'A task') + ' didn\'t save', ctx, what: 'A change made on the dashboard did not reach the sheet.' };
    if (/^Request failed: updateTask/.test(x.title)) return { h: 'A task save stopped on the server', ctx: '', what: 'The web app stopped while saving. Saves now retry by themselves; resolve this once new saves go through.' };
    if (/^Request failed: (\w+)/.test(x.title)) return { h: 'The web app hit an error (' + x.title.replace(/^Request failed: /, '') + ')', ctx: '', what: 'Usually temporary. If it keeps coming back, check the technical details.' };
    const m = x.title.match(/^Tasks could not be loaded for (.+)$/); if (m) return { h: m[1] + '\'s dashboard couldn\'t load tasks', ctx: '', what: 'Usually a network hiccup. It closes itself on their next good load.' };
    if (/Duplicate task IDs/.test(x.title)) return { h: x.title, ctx: '', what: 'Give each row its own ID in the sheet; the dashboard cannot save to these rows until then.' };
    if (/not counted in packages/.test(x.title)) return { h: x.title, ctx: '', what: 'Some delivered work could not be matched to a brand package. Check the package types and dates on Brands.' };
    if (/^Error on the dashboard/.test(x.title)) return { h: 'A screen failed to draw', ctx: '', what: 'Usually harmless after a reload. Check the details if it repeats.' };
    return { h: x.title, ctx: '', what: String(x.details || '').split(/(?<=\.)\s/)[0].slice(0, 180) };
  }
  async function issRetryAll(list, btn) {
    if (!list.length) return;
    if (!confirm('Retry ' + list.length + (list.length === 1 ? ' save' : ' saves') + ' in the sheet?\n\n' + list.map((x) => '• ' + retryText(issRetryOf(x))).join('\n'))) return;
    btn.disabled = true; let ok = 0, bad = 0;
    for (const x of list) {
      btn.textContent = 'Retrying ' + (ok + bad + 1) + ' of ' + list.length + '…';
      const r = issRetryOf(x);
      try { const t = (S.tasks || []).find((y) => y.src === r.source && y.id === r.id); if (t && TASK_SAVE) await TASK_SAVE(t, r.fields); else await post({ action: 'updateTask', source: r.source, id: r.id, row: r.row, fields: r.fields }); await post({ action: 'issueAct', key: x.key, act: 'resolve' }); ok++; } catch (e) { bad++; }
    }
    toast(ok + ' saved' + (bad ? ', ' + bad + ' still failing (they stay in the list)' : '. All resolved.'), !!bad);
    ISS.load(true);
  }
  async function issResolveAll(list, btn) { if (!list.length || !confirm('Mark ' + list.length + ' issues resolved?')) return; btn.disabled = true; for (const x of list) { try { await post({ action: 'issueAct', key: x.key, act: 'resolve' }); } catch (e) { /* next */ } } toast('Marked resolved'); ISS.load(true); }
  ISS.exp = ISS.exp || new Set(); ISS.lane = ISS.lane || ''; ISS.showAuto = !!ISS.showAuto;
  dash.draw('issues', (box) => {
    box.replaceChildren();
    if (!ISS.list) { box.append(el('p', 'co-note', ISS.err || 'Loading issues…')); if (!ISS.busy) ISS.load(); return; }
    ISS.sweep();
    const L = ISS.list, open = L.filter((x) => x.status === 'Open'), wk = Date.now() - 7 * 864e5, fixed7 = L.filter((x) => x.status !== 'Open' && x.resolvedOn && new Date(x.resolvedOn) > wk);
    const canFix = isAdmin() || perm('issueFix');
    // lanes: the summary and the filter in one
    const lanes = el('div', 'is-lanes');
    ['action', 'sheet', 'auto'].forEach((k) => {
      const n = open.filter((x) => issLane(x) === k).length, b = el('button', 'is-lane k-' + k + (ISS.lane === k ? ' on' : '') + (n ? '' : ' zero'));
      b.type = 'button'; b.setAttribute('aria-pressed', String(ISS.lane === k));
      b.append(el('b', '', String(n)), el('span', 'is-lane-t', ISS_LANE[k][0]), el('small', '', k === 'action' ? (n ? 'Retry or resolve' : 'Nothing waiting on you') : k === 'sheet' ? (n ? 'Each says what to change' : 'Sheets look fine') : (n ? 'Closes on its own' : 'All quiet')));
      b.addEventListener('click', () => { ISS.lane = ISS.lane === k ? '' : k; ISS.f = 'open'; if (k === 'auto') ISS.showAuto = true; dash.draw('issues'); });
      lanes.append(b);
    });
    const done = el('div', 'is-done'); done.append(el('b', '', String(fixed7.length)), el('span', '', 'resolved in the last 7 days'));
    lanes.append(done); box.append(lanes);
    if (ISS.err) box.append(el('p', 'co-note warn', 'Could not refresh: ' + ISS.err));
    // toolbar
    const fl = el('div', 'iss-bar');
    const seg = el('div', 'pm-seg iss-seg'); seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', 'Show');
    [['open', 'Active', open.length], ['resolved', 'Resolved', L.length - open.length], ['all', 'All', L.length]].forEach(([v, t, n]) => { const b = el('button', 'pm-opt' + (ISS.f === v ? ' on' : '')); b.type = 'button'; b.append(document.createTextNode(t + ' '), el('small', '', String(n))); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(ISS.f === v)); b.addEventListener('click', () => { ISS.f = v; dash.draw('issues'); }); seg.append(b); });
    const sw = el('label', 'iss-search'); sw.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
    const q = el('input', 'co-input'); q.type = 'search'; q.placeholder = 'Search by task ID, brand or person'; q.value = ISS.q; q.setAttribute('aria-label', 'Search issues'); q.id = 'iss-q'; sw.append(q);
    q.addEventListener('input', () => { clearTimeout(ISS.qt); ISS.qt = setTimeout(() => { ISS.q = q.value; dash.draw('issues'); const n = document.getElementById('iss-q'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); });
    fl.append(seg, sw, ISS_RF); box.append(fl);
    const qq = ISS.q.trim().toLowerCase();
    const rows = L.filter((x) => (ISS.f === 'all' || (ISS.f === 'open' ? x.status === 'Open' : x.status !== 'Open')) && (!ISS.lane || issLane(x) === ISS.lane) && (!qq || (x.area + ' ' + x.title + ' ' + x.details + ' ' + x.by + ' ' + issHead(x).ctx).toLowerCase().includes(qq)));
    if (ISS.lane || qq) { const f = el('p', 'co-note iss-f', 'Showing ' + rows.length + (ISS.lane ? ' in "' + ISS_LANE[ISS.lane][0] + '"' : '') + (qq ? ' matching "' + ISS.q.trim() + '"' : '') + '. '); const c = el('button', 'co-link', 'Show all'); c.type = 'button'; c.addEventListener('click', () => { ISS.lane = ''; ISS.q = ''; dash.draw('issues'); }); f.append(c); box.append(f); }
    if (!rows.length) { const e = el('div', 'iss-empty'); e.append(el('b', '', ISS.f === 'open' && !qq && !ISS.lane ? 'Nothing needs attention' : 'No issues match'), el('span', '', ISS.f === 'open' && !qq && !ISS.lane ? 'Every check passed. New problems appear here within a minute.' : 'Try another filter or clear the search.')); box.append(e); return; }
    // one row per issue
    const row = (x) => {
      const on = x.status === 'Open', hd = issHead(x), r = issRetryOf(x), li = el('li', 'iss-item is-row' + (on ? ' open' : ' done') + (ISS.exp.has(x.key) ? ' exp' : '')); li.style.setProperty('--ac', issArea(x.area)[0]);
      const top = el('div', 'is-top');
      const tog = el('button', 'is-tog'); tog.type = 'button'; tog.setAttribute('aria-expanded', String(ISS.exp.has(x.key)));
      const main = el('span', 'is-main'); const hl = el('span', 'is-hl'); hl.append(el('b', 'is-h', hd.h)); if (!on) hl.append(el('span', 'is-done-pill', 'Resolved')); main.append(hl);
      const sub = el('span', 'is-sub'); if (hd.ctx) sub.append(el('span', 'is-ctx', hd.ctx));
      if (r) Object.keys(r.fields).forEach((k) => { const c = el('span', 'is-chg'); c.append(el('small', '', ISS_F[k] || k), el('span', '', '→ ' + issVal(k, r.fields[k]))); sub.append(c); });
      if (sub.childNodes.length) main.append(sub);
      const why = on && issLane(x) === 'action' ? issWhy(x) : ''; if (why) { const w = el('span', 'is-why'); w.append(el('b', '', 'Why: '), document.createTextNode(why)); main.append(w); }
      const meta = el('span', 'is-meta'); const who = x.by && !/^(Automatic check|schedule|web app)$/.test(x.by) ? nameOf(x.by) : 'Found automatically';
      meta.append(el('span', '', who), el('span', '', on ? agoText(x.last) : 'resolved ' + when(x.resolvedOn)));
      if (x.count > 1) meta.append(el('span', 'is-count', x.count + ' times'));
      main.append(meta);
      tog.append(issIcon(x.area), main, el('span', 'is-chev'));
      tog.addEventListener('click', () => { if (ISS.exp.has(x.key)) ISS.exp.delete(x.key); else ISS.exp.add(x.key); li.classList.toggle('exp'); tog.setAttribute('aria-expanded', String(ISS.exp.has(x.key))); });
      const acts = el('div', 'iss-acts2');
      const btn = (t, cls, fn) => { const b = el('button', 'co-btn sm' + (cls ? ' ' + cls : ''), t); b.type = 'button'; b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); }); acts.append(b); return b; };
      if (canFix && on && r) btn('Retry', 'primary', (b) => issRetry(x, b));
      const gurl = (String(x.details || '').match(/https:\/\/console\.cloud\.google\.com\/[^\s'")]+/) || [])[0];
      if (on && gurl && isAdmin()) btn('Turn on in Google Cloud', 'primary', () => window.open(gurl.replace(/[.,]+$/, ''), '_blank', 'noopener'));
      if (canFix && on && ISS_FIX[x.fix] && (x.fix !== 'open-pricing' || isAdmin()) && (x.fix !== 'open-health' || pageOk('health'))) btn(ISS_FIX[x.fix][0], r ? '' : 'primary', ISS_FIX[x.fix][1]);
      if (canFix) { if (on) btn('Mark resolved', 'ghost', () => issAct(x, 'resolve')); else { btn('Reopen', 'ghost', () => issAct(x, 'reopen')); btn('Remove', 'ghost', () => { if (confirm('Remove this issue from the list?')) issAct(x, 'delete'); }); } }
      top.append(tog); if (acts.childNodes.length) top.append(acts); li.append(top);
      const more = el('div', 'is-more');
      more.append(el('p', 'is-what', hd.what));
      if (r) { const p = el('p', 'is-retry'); p.append(el('b', '', 'Retry will save: '), document.createTextNode(Object.keys(r.fields).map((k) => (ISS_F[k] || k) + ' → ' + (r.fields[k] === '' ? '(blank)' : r.fields[k])).join(' · '))); more.append(p); }
      const facts = el('p', 'is-facts', [x.area, 'first seen ' + when(x.first), on ? 'last seen ' + when(x.last) : 'resolved ' + when(x.resolvedOn) + (x.resolvedBy ? ' by ' + (/Automatic/.test(x.resolvedBy) ? 'its check' : nameOf(x.resolvedBy)) : '')].join(' · ')); more.append(facts);
      if (x.details) more.append(el('pre', 'iss-tech', CO.maskText(x.details)));
      li.append(more);
      return li;
    };
    const groups = ISS.f === 'open' ? ['action', 'sheet', 'auto'].filter((k) => !ISS.lane || ISS.lane === k) : [''];
    groups.forEach((k) => {
      const list = k ? rows.filter((x) => issLane(x) === k) : rows; if (!list.length) return;
      const g = el('section', 'is-group' + (k ? ' k-' + k : ''));
      if (k) {
        const gh = el('div', 'is-gh'); const ht = el('div'); ht.append(el('h3', '', ISS_LANE[k][0] + ' · ' + list.length), el('p', 'co-note', ISS_LANE[k][1])); gh.append(ht);
        const retryable = list.filter((x) => issRetryOf(x));
        if (k === 'action' && canFix && retryable.length > 1) { const b = el('button', 'co-btn sm primary', 'Retry all ' + retryable.length); b.type = 'button'; b.addEventListener('click', () => issRetryAll(retryable, b)); gh.append(b); }
        if (k === 'auto' && canFix && list.length > 1) { const b = el('button', 'co-btn sm', 'Resolve all ' + list.length); b.type = 'button'; b.addEventListener('click', () => issResolveAll(list, b)); gh.append(b); }
        if (k === 'auto' && !ISS.lane && rows.some((x) => issLane(x) !== 'auto')) { const t = el('button', 'co-link is-show', ISS.showAuto ? 'Hide' : 'Show'); t.type = 'button'; t.addEventListener('click', () => { ISS.showAuto = !ISS.showAuto; dash.draw('issues'); }); gh.append(t); }
        g.append(gh);
      }
      const autoOpen = ISS.showAuto || !rows.some((x) => issLane(x) !== 'auto'); // nothing else to do: show them
      if (!(k === 'auto' && !ISS.lane && !autoOpen)) { const ul = el('ul', 'iss-list2 is-list'); list.slice(0, 200).forEach((x) => ul.append(row(x))); g.append(ul); }
      box.append(g);
    });
  });
  document.getElementById('iss-refresh').addEventListener('click', () => ISS.load(true));
  // Admins: the open count (sidebar badge, bell) stays current; the page refreshes every minute while open.
  setInterval(() => { if (A.mode === 'auth' && A.user && pageOk('issues') && document.visibilityState === 'visible') { if (P.tab === 'issues' || Date.now() - ISS.at > 5 * 6e4) ISS.load(true); } }, 6e4);

  /* ================= Access (admins): requests, people, activity log ================= */
  const AX = { users: null, you: '', log: null, next: null, total: 0, q: '', kind: '', who: '', err: '', busy: false, pending: 0 };
  async function axRefresh(withLog) {
    if (A.mode !== 'auth' || !isAdmin()) return;
    try {
      const b = await callApi({ action: 'users' });
      if (b.ok) { AX.users = b.users; AX.you = b.you; AX.err = ''; AX.pending = b.users.filter((u) => u.status === 'Pending').length; syncControls(); fillWho(); if (PR.email) drawPerson(); } else AX.err = errText(b.error);
    } catch (e) { if (e instanceof AuthLost) return; AX.err = e.message; }
    dash.draw('ax-pending'); dash.draw('ax-seg'); dash.draw('ax-users');
    // On the 30-second tick the log is refreshed only while it shows the newest page, so "Load older" is not undone.
    if (withLog || !AX.log || AX.log.length <= 200) axLog(false);
  }
  async function axLog(more) {
    if (AX.busy) return; AX.busy = true;
    try {
      const b = await callApi({ action: 'audit', limit: 200, q: AX.q, kind: AX.kind, who: AX.who, before: more ? AX.next : undefined });
      if (b.ok) { AX.log = more ? (AX.log || []).concat(b.entries) : b.entries; AX.next = b.next; AX.total = b.total; AX.err = ''; } else AX.err = errText(b.error);
    } catch (e) { if (!(e instanceof AuthLost)) AX.err = e.message; }
    AX.busy = false;
    dash.draw('ax-log'); dash.draw('ax-count');
  }
  async function setAccess(email, patch, okText) {
    try { await post(Object.assign({ action: 'setAccess', email }, patch)); toast(okText); }
    catch (err) { toast('Not saved: ' + err.message, true); }
    axRefresh(true);
  }
  const when = (iso) => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? iso : CO.istDateTime(d, d.getFullYear() !== new Date().getFullYear()); };
  const nameOf = (email) => { const u = (AX.users || []).find((x) => x.email === String(email).toLowerCase()); return u && u.name ? u.name : email; };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  /* Section picker: which parts of the dashboard a person can open (one, several or all). A dropdown with checkboxes;
     My work is always included. Used when adding someone, approving a request, giving access back and editing access. */
  const SECTIONS = [['mine', 'My work'], ['today', 'Overview'], ['standup', 'Stand-up'], ['tasks', 'Tasks'], ['notes', 'Notes'], ['team', 'Team'], ['reports', 'Reports'], ['brands', 'Brands'], ['health', 'Data health'], ['issues', 'Issues']];
  const DEF_PAGES = (role) => SECTIONS.map((x) => x[0]).filter((k) => role === 'Admin' || (k !== 'health' && k !== 'issues'));
  const samePages = (a, b) => a.length === b.length && a.every((k) => b.includes(k));
  function secPicker(pages, onChange) {
    const d = el('details', 'sec-dd'), sm = el('summary', 'sec-sum'), pan = el('div', 'sec-pan');
    sm.setAttribute('aria-label', 'Sections they can open'); d.append(sm, pan);
    const allL = el('label', 'sec-all'), allC = document.createElement('input'); allC.type = 'checkbox'; allL.append(allC, el('span', '', 'All sections')); pan.append(allL);
    const boxes = SECTIONS.map(([k, l]) => { const lab = el('label', 'sec-opt'), cb = document.createElement('input'); cb.type = 'checkbox'; cb.value = k; if (k === 'mine') { cb.disabled = true; lab.title = 'Everyone keeps their own work page'; } lab.append(cb, el('span', '', l)); pan.append(lab); return cb; });
    const paint = () => { const on = boxes.filter((b) => b.checked); allC.checked = on.length === boxes.length; allC.indeterminate = on.length > 1 && on.length < boxes.length; sm.textContent = on.length === boxes.length ? 'All sections' : on.length === 1 ? 'My work only' : on.length + ' sections: ' + on.filter((b) => b.value !== 'mine').map((b) => SECTIONS.find((x) => x[0] === b.value)[1]).join(', '); };
    d.set = (pg) => { boxes.forEach((b) => { b.checked = b.value === 'mine' || pg.includes(b.value); }); paint(); };
    d.read = () => boxes.filter((b) => b.checked).map((b) => b.value);
    boxes.forEach((b) => b.addEventListener('change', () => { d.touched = true; paint(); if (onChange) onChange(d.read()); }));
    allC.addEventListener('change', () => { d.touched = true; boxes.forEach((b) => { if (!b.disabled) b.checked = allC.checked; }); paint(); if (onChange) onChange(d.read()); });
    document.addEventListener('click', (e) => { if (d.open && !d.contains(e.target)) d.open = false; });
    d.set(pages); return d;
  }
  // Only send permissions when they differ from the role's defaults (so "defaults" stay defaults).
  const permsFor = (role, pages) => (samePages(pages, DEF_PAGES(role)) ? undefined : { pages });
  const roleSelect = (value) => { const s = el('select', 'co-select'); ['Viewer', 'Editor', 'Admin'].forEach((r) => s.append(new Option(ROLE_LABEL[r], r))); s.value = value || 'Viewer'; s.setAttribute('aria-label', 'Access level'); return s; };
  const STATUS_LABEL = { Approved: 'Has access', Pending: 'Waiting for approval', Revoked: 'Revoked', Denied: 'Declined' };
  /* Google profile photo, or the person's initial. */
  const avatar = (u, size) => {
    const box = el('span', 'ax-avatar' + (size ? ' ' + size : ''));
    if (u.photo && /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\//i.test(u.photo)) { const i = document.createElement('img'); i.src = u.photo; i.alt = ''; i.referrerPolicy = 'no-referrer'; i.loading = 'lazy'; i.onerror = () => { i.remove(); box.textContent = (u.name || u.email).charAt(0).toUpperCase(); }; box.append(i); }
    else box.textContent = (u.name || u.email || '?').charAt(0).toUpperCase();
    return box;
  };
  const personLink = (u) => {
    const b = el('button', 'ax-person'); b.type = 'button';
    b.append(avatar(u), el('span', '', (u.name || u.email) + (u.owner ? ' (owner)' : u.email === AX.you ? ' (you)' : '')));
    b.addEventListener('click', () => openPerson(u.email));
    return b;
  };
  function fillWho() {
    const sel = document.getElementById('ax-who'); if (!sel || sel === document.activeElement) return;
    const cur = AX.who;
    sel.replaceChildren(new Option('Everyone', ''), ...(AX.users || []).slice().sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email)).map((u) => new Option((u.name || u.email) + (u.name ? ' · ' + u.email : ''), u.email)));
    sel.value = cur;
  }
  const showActivityOf = (email) => { AX.who = email; AX.q = ''; AX.kind = ''; document.getElementById('ax-q').value = ''; document.getElementById('ax-kind').value = ''; fillWho(); document.getElementById('ax-who').value = email; axLog(false); document.getElementById('ax-log-card').scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  /* Person profile: details, access controls and their own activity. */
  const PR = { email: '', log: null, busy: false };
  const dlgP = document.getElementById('person');
  async function openPerson(email, toPerms) {
    PR.email = email; PR.log = null; PR.draft = null; drawPerson();
    if (dlgP.showModal && !dlgP.open) dlgP.showModal(); else dlgP.setAttribute('open', '');
    if (toPerms) setTimeout(() => { const b = document.getElementById('pm-box'); if (b) { b.scrollIntoView({ block: 'start', behavior: 'smooth' }); b.classList.add('pm-flash'); setTimeout(() => b.classList.remove('pm-flash'), 1400); } }, 60);
    try { const b = await callApi({ action: 'audit', who: email, limit: 50 }); PR.log = b.ok ? b.entries : []; PR.total = b.ok ? b.entries.length : 0; PR.more = b.ok && !!b.next; } catch (e) { if (!(e instanceof AuthLost)) PR.log = []; }
    if (PR.email === email) drawPerson();
  }
  function drawPerson() {
    const u = (AX.users || []).find((x) => x.email === PR.email);
    const head = document.getElementById('pr-head'), facts = document.getElementById('pr-facts'), act = document.getElementById('pr-actions'), log = document.getElementById('pr-log');
    const permEl = document.getElementById('pr-perm'); permEl.replaceChildren();
    head.replaceChildren(); facts.replaceChildren(); act.replaceChildren(); log.replaceChildren();
    if (!u) { head.append(el('p', 'co-note', 'Not on the access list.')); return; }
    const who = el('div', 'pr-who');
    who.append(el('h2', 'co-h2', u.name || u.email), el('span', 'co-note', u.email));
    const chip = el('span', 'chip ' + (u.status === 'Approved' ? 's-ok' : u.status === 'Pending' ? 's-warn' : 's-mute'), STATUS_LABEL[u.status] + (u.status === 'Approved' ? ' · ' + roleText(u) : ''));
    who.append(chip);
    head.append(avatar(u, 'lg'), who);
    const fact = (k, v) => { if (!v) return; facts.append(el('dt', '', k), el('dd', '', v)); };
    fact('Team / role', u.team); fact('Note to admin', u.note); fact('First asked', when(u.requestedOn));
    fact('Decided by', u.decidedBy ? nameOf(u.decidedBy) + ' · ' + when(u.decidedOn) : ''); fact('Last sign-in', when(u.lastSignIn));
    const locked = u.owner || u.email === AX.you;
    if (locked) act.append(el('p', 'co-note', u.owner ? 'The owner (Admin) always has every permission.' : 'You cannot change your own access.'));
    else {
      const sel = roleSelect(u.role);
      const lab = el('label', 'co-field', 'Access level'); lab.append(sel);
      act.append(lab);
      let pick = null;
      if (u.status !== 'Approved') {
        pick = secPicker(DEF_PAGES(u.role)); const pl = el('div', 'co-field'); pl.append(el('span', '', 'Sections they can open'), pick); act.append(pl);
        sel.addEventListener('change', () => { if (!pick.touched) pick.set(DEF_PAGES(sel.value)); });
        const w2 = el('p', 'co-note warn pm-warn', (u.name || u.email).split(' ')[0] + ' is not on the team list, so they would see no tasks (everyone but Admins sees only the work assigned to them). Add them to the team list, or set All tasks after approving.'); act.append(w2);
        const pw = () => { w2.hidden = !(sel.value !== 'Admin' && u.onTeam === false); }; sel.addEventListener('change', pw); pw();
      }
      const withPerms = (o) => { const pm = pick ? permsFor(sel.value, pick.read()) : undefined; return pm ? Object.assign(o, { perms: pm }) : o; };
      const btn = (text, cls, fn) => { const b = el('button', 'co-btn' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.addEventListener('click', fn); act.append(b); };
      if (u.status === 'Pending') {
        btn('Approve', 'primary', () => setAccess(u.email, withPerms({ status: 'Approved', role: sel.value }), (u.name || u.email) + ' approved: ' + ROLE_LABEL[sel.value]));
        btn('Reject', '', () => { if (confirm('Reject the request from ' + u.email + '?')) setAccess(u.email, { status: 'Denied' }, 'Request from ' + u.email + ' rejected'); });
      } else if (u.status === 'Approved') {
        sel.addEventListener('change', () => setAccess(u.email, { role: sel.value }, (u.name || u.email) + ': ' + ROLE_LABEL[sel.value]));
        btn('Revoke access', 'danger', () => { if (confirm('Revoke access for ' + (u.name || u.email) + '? They are signed out within 30 seconds. Their past changes stay in the log.')) setAccess(u.email, { status: 'Revoked' }, 'Access revoked for ' + (u.name || u.email)); });
      } else {
        btn('Give access', 'primary', () => setAccess(u.email, withPerms({ status: 'Approved', role: sel.value }), (u.name || u.email) + ' has access: ' + ROLE_LABEL[sel.value]));
      }
    }
    // Section-by-section access (owner and Admins, any time after access is given): Hidden / View / Edit per section,
    // plus which tasks they see and the extra abilities. Saved together; every change is logged.
    if (!locked && u.status === 'Approved') {
      const P0 = u.perms || {}, first = (u.name || u.email).split(' ')[0];
      const box = el('div', 'pm-box pm-tabs'); box.id = 'pm-box'; const bh = el('div', 'pm-head'); bh.append(el('h3', 'co-h2', 'What ' + first + ' can see and do')); box.append(bh);
      const base = { hof: P0.hof || '', pages: new Set(P0.pages || DEF_PAGES(u.role)), edit: !!P0.edit, team: !!P0.team, packages: P0.packages || '', scope: P0.scope || (u.role === 'Viewer' ? 'own' : 'all'), export: !!P0.export, load: !!P0.load, fasty: !!P0.fasty, pricing: !!P0.pricing, status: !!P0.status, briefs: P0.briefs !== false, links: P0.links !== false, eta: !!P0.eta, delivery: !!P0.delivery, assign: !!P0.assign, details: !!P0.details, issueFix: !!P0.issueFix };
      base.pages.add('mine');
      const snapOf = (o) => JSON.stringify({ hf: o.hof, p: [...o.pages].sort(), e: o.edit, t: o.team, k: o.packages, s: o.scope, x: o.export, l: o.load, f: o.fasty, pr: o.pricing, st: o.status, br: o.briefs, li: o.links, et: o.eta, dl: o.delivery, as: o.assign, dt: o.details, ix: o.issueFix });
      // unsaved changes survive the 30-second refresh of the access list
      const st = PR.draft && PR.draft.email === u.email ? PR.draft.st : Object.assign({}, base, { pages: new Set(base.pages) });
      const snap = () => snapOf(st), start = snapOf(base);
      const sum = el('p', 'pm-sum');
      // [key, label, what View means, what Edit means (or '' when there is nothing to edit)]
      const ROWS = [['mine', 'My work', 'Their own tasks and to-dos (always on)', ''], ['today', 'Overview', 'Team numbers, Needs attention and charts', ''], ['standup', 'Stand-up', 'Stand-up cards and the Day plan', ''],
        ['tasks', 'Tasks', 'The task list (what they can edit: Tasks tab)', ''], ['notes', 'Notes', 'Notes they write or are tagged in', ''], ['team', 'Team', 'Scorecards and workload', 'Add people and set them active or inactive'],
        ['reports', 'Reports', 'Reports and trends', ''], ['brands', 'Brands', 'Brand performance', ''], ['packages', 'Brand packages', 'Packages and what is left', 'Add, change and close packages'], ['hof', 'Hall of Fame', 'See it, cheer and react (everyone)', 'Feature: give and remove awards. Full control: also edit awards and their creatives'], ['pricing', 'Pricing', '', 'Set the price of each creative type and the GST rate (used by every budget package)'], ['health', 'Data health', 'Sheet checks and fixes needed', ''], ['issues', 'Issues', 'Errors and issues found automatically', 'Retry, fix and resolve issues']];
      const level = (k) => k === 'hof' ? (st.hof === 'edit' ? 'edit' : st.hof === 'award' ? 'award' : 'view') : k === 'pricing' ? (st.pricing ? 'edit' : 'hidden') : k === 'packages' ? (st.pages.has('brands') ? (st.packages === 'edit' ? 'edit' : st.packages === 'view' ? 'view' : 'hidden') : 'hidden')
        : !st.pages.has(k) ? 'hidden' : (k === 'team' && st.team) || (k === 'issues' && st.issueFix) ? 'edit' : 'view';
      const setLevel = (k, v) => {
        if (k === 'mine') return;
        if (k === 'pricing') { st.pricing = v === 'edit'; return; }
        if (k === 'hof') { st.hof = v === 'view' ? '' : v; return; }
        if (k === 'packages') { st.packages = v === 'hidden' ? '' : v; if (v !== 'hidden') st.pages.add('brands'); return; }
        if (v === 'hidden') { st.pages.delete(k); if (k === 'tasks') st.edit = false; if (k === 'team') st.team = false; if (k === 'issues') st.issueFix = false; if (k === 'brands') st.packages = ''; return; }
        st.pages.add(k); if (k === 'tasks') st.edit = v === 'edit'; if (k === 'team') st.team = v === 'edit'; if (k === 'issues') st.issueFix = v === 'edit';
      };
      const grid = el('div', 'pm-grid'); grid.setAttribute('role', 'table'); grid.setAttribute('aria-label', 'Access by section');
      const gh = el('div', 'pm-gh'); gh.setAttribute('role', 'row'); gh.append(el('span', '', 'Section'), el('span', '', 'Access')); grid.append(gh);
      const segs = [];
      ROWS.forEach(([k, label, vHint, eHint]) => {
        const r = el('div', 'pm-row' + (k === 'packages' ? ' sub' : '')); r.setAttribute('role', 'row');
        const nm = el('div', 'pm-nm'); nm.append(el('b', '', label)); const hint = el('small', '', ''); nm.append(hint);
        const seg = el('div', 'pm-seg'); seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', label + ' access');
        const opts = k === 'hof' ? [['view', 'View'], ['award', 'Feature'], ['edit', 'Full control']] : k === 'pricing' ? [['hidden', 'No access'], ['edit', 'Manage']] : k === 'mine' ? [['view', 'View']] : eHint ? [['hidden', 'Hidden'], ['view', 'View'], ['edit', 'Edit']] : [['hidden', 'Hidden'], ['view', 'View']];
        const btns = opts.map(([v, t]) => { const b = el('button', 'pm-opt o-' + v, t); b.type = 'button'; b.setAttribute('role', 'radio'); b.dataset.v = v; b.addEventListener('click', () => { setLevel(k, v); paint(); }); seg.append(b); return b; });
        segs.push({ k, btns, hint, vHint, eHint, r });
        r.append(nm, seg); grid.append(r);
      });
      // three tabs instead of one long list; the tab stays as you switch people
      const TABS2 = [['sections', 'Sections'], ['tasks', 'Tasks'], ['abilities', 'Abilities']];
      PR.tab = TABS2.some((t) => t[0] === PR.tab) ? PR.tab : 'sections';
      const tabsEl = el('div', 'pm-tabbar'); tabsEl.setAttribute('role', 'tablist');
      const panels = {}; TABS2.forEach(([k]) => { panels[k] = el('div', 'pm-panel'); panels[k].setAttribute('role', 'tabpanel'); panels[k].hidden = PR.tab !== k; });
      TABS2.forEach(([k, l]) => { const b = el('button', 'pm-tab' + (PR.tab === k ? ' on' : ''), l); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(PR.tab === k)); b.dataset.tab = k; b.addEventListener('click', () => { PR.tab = k; tabsEl.querySelectorAll('.pm-tab').forEach((x) => { const on = x.dataset.tab === k; x.classList.toggle('on', on); x.setAttribute('aria-selected', String(on)); }); Object.keys(panels).forEach((q) => { panels[q].hidden = q !== k; }); }); tabsEl.append(b); });
      bh.append(sum); box.append(tabsEl, panels.sections, panels.tasks, panels.abilities);
      panels.sections.append(grid);
      // which tasks + extra abilities
      const more = el('div', 'pm-more');
      const sc = el('label', 'co-field', 'Tasks they can see'); const scs = el('select', 'co-select'); scs.append(new Option('Only tasks assigned to them (or whose brief they own)', 'own'), new Option('All tasks (others\' tasks too)', 'all')); scs.value = st.scope; sc.append(scs);
      const ownWarn = el('p', 'co-note warn pm-warn', first + ' is not on the team list, so "only tasks assigned to them" would show nothing. Choose All tasks, or add them to the team list first.');
      scs.addEventListener('change', () => { st.scope = scs.value; paint(); });
      panels.tasks.append(sc, ownWarn);
      const TF = [['status', 'Task status', 'Change the design status by hand (submitting a link moves work to Under review anyway)'], ['eta', 'Design ETA', 'Reschedule open work'], ['delivery', 'Delivery date', 'Change the date of completed work (its Design ETA)'], ['assign', 'Designer', 'Reassign tasks to someone else'], ['details', 'Brand requirement details', 'Priority and number of creatives']];
      const AB = [ ['briefs', 'Read briefs', 'Open the Creative Brief inside the dashboard'], ['links', 'Submit creative links', 'Paste the finished creative\'s link; it is written to the sheet'], ['load', 'See workload and others\' work', 'Workload estimates and "View as" on My work'], ['export', 'Download data', 'CSV downloads on Tasks, Reports and Brands'], ['fasty', 'Use Fasty', 'The voice and chat assistant']];
      const ab = el('div', 'pm-abs');
      AB.forEach(([k, l, hint]) => { const lab = el('label', 'sw'); const cb = document.createElement('input'); cb.type = 'checkbox'; cb.dataset.k = k; cb.checked = st[k]; cb.addEventListener('change', () => { st[k] = cb.checked; paint(); }); const ui = el('span', 'sw-ui'); const tx = el('span', ''); tx.append(el('b', '', l), el('small', 'co-note', hint)); lab.append(cb, ui, tx); ab.append(lab); });
      panels.abilities.append(ab);
      // Task fields they may edit, one switch each (written to the sheets; the web app checks every change)
      const tf = el('div', 'pm-abs pm-tf'); tf.append(el('p', 'pm-tf-h', 'Task fields they can edit'));
      TF.forEach(([k, l, hint]) => { const lab = el('label', 'sw'); const cb = document.createElement('input'); cb.type = 'checkbox'; cb.dataset.k = k; cb.checked = !!st[k]; cb.addEventListener('change', () => { st[k] = cb.checked; paint(); }); const ui = el('span', 'sw-ui'); const tx = el('span', ''); tx.append(el('b', '', l), el('small', 'co-note', hint)); lab.append(cb, ui, tx); tf.append(lab); });
      panels.tasks.append(tf);
      const foot = el('div', 'pm-foot'); foot.append(el('p', 'co-note pm-note', 'Only you and Admins: giving access, the activity log and live team activity. Only you: settings. Changes apply within 30 seconds, without signing out.' + (u.custom ? '' : ' Now using the defaults for ' + ROLE_LABEL[u.role] + '.')));
      const row = el('div', 'pm-act');
      const save = el('button', 'co-btn primary', 'Save changes'); save.type = 'button';
      const undo = el('button', 'co-btn', 'Undo changes'); undo.type = 'button'; undo.addEventListener('click', () => { PR.draft = null; drawPerson(); });
      save.addEventListener('click', () => { PR.draft = null; const perms = { hof: st.hof, pages: [...st.pages], scope: st.scope, packages: st.packages, edit: st.edit, team: st.team, export: st.export, load: st.load, fasty: st.fasty, pricing: st.pricing, status: st.status, briefs: st.briefs, links: st.links, eta: st.eta, delivery: st.delivery, assign: st.assign, details: st.details, issueFix: st.issueFix, tracker: (u.perms || {}).tracker !== false, bulk: (u.perms || {}).bulk !== false }; setAccess(u.email, { perms }, 'Access saved for ' + (u.name || u.email)); });
      row.append(save, undo);
      if (u.custom) { const rs = el('button', 'co-btn ghost', 'Reset to ' + ROLE_LABEL[u.role] + ' defaults'); rs.type = 'button'; rs.addEventListener('click', () => setAccess(u.email, { perms: null }, (u.name || u.email) + ': back to ' + ROLE_LABEL[u.role] + ' defaults')); row.append(rs); }
      foot.append(row); box.append(foot); permEl.append(box);
      function paint() {
        segs.forEach(({ k, btns, hint, vHint, eHint, r }) => {
          const lv = level(k); btns.forEach((b) => { const on = b.dataset.v === lv; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
          hint.textContent = lv === 'edit' ? 'Can see and ' + eHint.charAt(0).toLowerCase() + eHint.slice(1) : lv === 'view' ? vHint + (eHint ? ' · view only' : '') : 'Not shown to ' + first; hint.title = hint.textContent;
          r.classList.toggle('off', lv === 'hidden');
        });
        const n = SECTIONS.filter(([k]) => st.pages.has(k)).length, edits = [st.status && 'status', st.eta && 'ETA', st.delivery && 'delivery date', st.assign && 'designer', st.details && 'requirement details', st.links && 'links', st.team && 'the team list', st.packages === 'edit' && 'brand packages', st.hof === 'edit' ? 'the Hall of Fame (full control)' : st.hof === 'award' && 'Hall of Fame awards'].filter(Boolean);
        sum.textContent = 'Opens ' + n + ' of ' + SECTIONS.length + ' sections · ' + (edits.length ? 'can edit ' + edits.join(', ') : 'view only') + ' · sees ' + (st.scope === 'own' ? 'only their own tasks' : 'all tasks');
        ownWarn.hidden = !(st.scope === 'own' && u.onTeam === false);
        const dirty = snap() !== start; PR.draft = dirty ? { email: u.email, st } : null; save.disabled = !dirty; undo.hidden = !dirty; box.classList.toggle('dirty', dirty);
      }
      paint();
    }
    if (!permEl.childNodes.length) { const e = el('div', 'pm-empty'); e.append(el('h3', 'co-h2', u.owner ? 'The owner has every permission' : u.email === AX.you ? 'This is you' : u.status === 'Pending' ? 'Waiting for approval' : 'No access right now'), el('p', 'co-note', u.owner ? 'Nothing to set here.' : u.email === AX.you ? 'You cannot change your own access; another Admin or the owner can.' : u.status === 'Pending' ? 'Choose an access level and the sections on the left, then Approve. Everything else can be fine-tuned here afterwards.' : 'Give access on the left; what they can see and do is set here afterwards.')); permEl.append(e); }
    if (!PR.log) { log.append(el('p', 'co-note', 'Loading activity…')); return; }
    if (!PR.log.length) { log.append(el('p', 'co-note', 'No activity yet.')); return; }
    const ul = el('ul', 'pr-list');
    PR.log.forEach((e) => {
      const li = el('li');
      li.append(el('span', 'pr-when', when(e.when)));
      const what = el('span', 'pr-what');
      what.append(el('b', '', e.action));
      if (e.record) what.append(document.createTextNode(' · ' + e.record));
      if (e.field) what.append(document.createTextNode(' · ' + e.field + ': '), el('span', 'ax-before', e.before === '' ? '(blank)' : CO.maskText(e.before)), document.createTextNode(' → '), el('span', '', e.after === '' ? '(blank)' : CO.maskText(e.after)));
      else if (e.details) what.append(document.createTextNode(' · ' + e.details));
      li.append(what); ul.append(li);
    });
    log.append(ul);
    if (PR.more) log.append(el('p', 'co-note', 'Showing the latest 50. Use "Full activity" for everything.'));
  }
  document.getElementById('pr-close').addEventListener('click', () => { dlgP.close(); });
  dlgP.addEventListener('close', () => { PR.email = ''; PR.draft = null; });
  document.getElementById('pr-all').addEventListener('click', () => { const e = PR.email; dlgP.close(); showActivityOf(e); });

  dash.draw('ax-pending', (box) => {
    box.replaceChildren();
    if (!AX.users) { box.append(el('p', 'co-note', AX.err || 'Loading…')); return; }
    const list = AX.users.filter((u) => u.status === 'Pending').sort((a, b) => String(b.requestedOn).localeCompare(String(a.requestedOn)));
    if (!list.length) { box.append(el('p', 'co-note', 'No requests waiting.')); return; }
    list.forEach((u) => {
      const card = el('div', 'ax-req-item');
      const info = el('div', 'ax-req-info');
      info.append(personLink(u), el('span', 'co-note', u.email + ' · asked ' + when(u.requestedOn) + (u.lastSignIn && u.lastSignIn !== u.requestedOn ? ' · last tried ' + when(u.lastSignIn) : '')));
      if (u.team) info.append(el('span', '', 'Team / role: ' + u.team));
      if (u.note) info.append(el('span', 'co-note', '“' + u.note + '”'));
      const act = el('div', 'ax-req-act');
      const sel = roleSelect('Viewer');
      const ok = el('button', 'co-btn primary', 'Approve'); ok.type = 'button';
      ok.addEventListener('click', () => setAccess(u.email, { status: 'Approved', role: sel.value }, (u.name || u.email) + ' approved: ' + ROLE_LABEL[sel.value]));
      const no = el('button', 'co-btn', 'Reject'); no.type = 'button';
      no.addEventListener('click', () => { if (confirm('Reject the request from ' + u.email + '?')) setAccess(u.email, { status: 'Denied' }, 'Request from ' + u.email + ' rejected'); });
      act.append(sel, ok, no);
      card.append(info, act); box.append(card);
    });
  });
  /* Whole-domain access: everyone from a chosen domain gets in without a request (owner switches it; Admins see it). */
  const DOMR = { rules: null, domains: [], busy: false, err: '' };
  const domLoad = () => { if (DOMR.busy) return; DOMR.busy = true; post({ action: 'domainRules' }).then((r) => { DOMR.rules = r.rules || []; DOMR.domains = r.domains || []; DOMR.err = ''; }).catch((e) => { DOMR.rules = DOMR.rules || []; DOMR.err = /unknown/i.test(e.message) ? 'Switches on after the next web app update.' : e.message; }).finally(() => { DOMR.busy = false; dash.draw('ax-domain'); }); };
  dash.draw('ax-domain', (el) => {
    el.replaceChildren(); if (A.mode !== 'auth' || !isAdmin()) return;
    if (DOMR.rules == null) { domLoad(); return; }
    const mk = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
    const head = mk('div', 'ax-dom-h'); head.append(mk('b', '', 'Whole-domain access'), mk('small', '', 'Everyone signing in with these work accounts gets in straight away, no request needed. People you removed or declined stay out; you can still change anyone one by one below.'));
    el.append(head);
    if (DOMR.err) el.append(mk('p', 'co-note', DOMR.err));
    (DOMR.domains.length ? DOMR.domains : A.domains).forEach((d) => {
      const cur = (DOMR.rules.find((r) => r.domain === d) || {}).role || '';
      const row = mk('div', 'ax-dom-row'); row.append(mk('span', 'ax-dom-d', '@' + d));
      const seg = mk('div', 'pm-seg'); seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', 'Access for everyone at @' + d);
      [['', 'Off'], ['Viewer', 'View only'], ['Editor', 'Can edit']].forEach(([v, t]) => {
        const b = mk('button', 'pm-opt' + (cur === v ? ' on' : ''), t); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(cur === v)); b.disabled = !isOwner();
        b.addEventListener('click', async () => { if (cur === v) return; if (v && !confirm('Give everyone with an @' + d + ' Google account ' + t + ' access to the dashboard?')) return; try { const r = await post({ action: 'domainRuleSave', domain: d, role: v }); DOMR.rules = r.rules || []; toast(v ? 'Everyone at @' + d + ' can now get in (' + t + ').' : 'Whole-domain access for @' + d + ' is off; new people send a request again.'); } catch (e) { toast('Not saved: ' + e.message, true); } dash.draw('ax-domain'); });
        seg.append(b);
      });
      row.append(seg); if (!isOwner()) row.append(mk('small', 'co-note', 'Only the Creative Head can change this.')); el.append(row);
    });
  });
  /* People with access: filter by level or search, then one row per person (no access at the bottom). */
  const AXU = { lv: '', q: '' };
  const axLevel = (u) => (u.status !== 'Approved' ? 'none' : u.owner ? 'Admin' : u.role);
  const SEG = [['', 'Everyone'], ['Admin', 'Admin'], ['Editor', 'Can edit'], ['Viewer', 'View only'], ['none', 'No access']];
  dash.draw('ax-seg', (box) => {
    box.replaceChildren();
    const all = (AX.users || []).filter((u) => u.status !== 'Pending');
    SEG.forEach(([k, l]) => {
      const n = k ? all.filter((u) => axLevel(u) === k).length : all.length;
      if (k === 'none' && !n) return;
      const b = el('button', 'ax-seg-b' + (AXU.lv === k ? ' on' : '')); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(AXU.lv === k));
      b.append(el('span', '', l), el('small', '', String(n)));
      b.addEventListener('click', () => { AXU.lv = AXU.lv === k ? '' : k; dash.draw('ax-seg'); dash.draw('ax-users'); });
      box.append(b);
    });
  });
  document.getElementById('ax-uq').addEventListener('input', (e) => { AXU.q = e.target.value.trim().toLowerCase(); dash.draw('ax-users'); });
  const AX_IC = {
    perm: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
    act: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>',
    off: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M6.5 6.5l11 11"/></svg>',
    on: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4"/></svg>'
  };
  const axBtn = (cls, ic, txt, tip) => { const b = el('button', 'co-link ax-b ' + cls); b.type = 'button'; b.innerHTML = AX_IC[ic]; b.append(el('span', '', txt)); if (tip) b.title = tip; return b; };
  dash.draw('ax-users', (box) => {
    box.replaceChildren();
    if (!AX.users) { box.append(el('p', 'co-note ax-empty', AX.err || 'Loading…')); return; }
    const order = { Approved: 0, Revoked: 1, Denied: 2 };
    let list = AX.users.filter((u) => u.status !== 'Pending').sort((a, b) => (order[a.status] - order[b.status]) || ((b.owner ? 9 : RANK[b.role]) - (a.owner ? 9 : RANK[a.role])) || (a.name || a.email).localeCompare(b.name || b.email));
    if (AXU.lv) list = list.filter((u) => axLevel(u) === AXU.lv);
    if (AXU.q) list = list.filter((u) => ((u.name || '') + ' ' + u.email + ' ' + (u.team || '') + ' ' + ((u.perms || {}).tracker !== false ? 'tracker' : '') + ' ' + ((u.perms || {}).bulk !== false ? 'bulk' : '')).toLowerCase().includes(AXU.q));
    if (!list.length) { box.append(el('p', 'co-note ax-empty', AXU.q || AXU.lv ? 'Nobody matches. Clear the search or pick Everyone.' : 'Nobody yet. Add someone above.')); return; }
    let lastGroup = '';
    list.forEach((u) => {
      const g = u.status === 'Approved' ? 'in' : 'out';
      if (g !== lastGroup && g === 'out') box.append(el('div', 'ax-grp', 'No access'));
      lastGroup = g;
      const row = el('div', 'ax-row' + (g === 'out' ? ' is-off' : '')); row.dataset.email = u.email;
      const locked = u.owner || u.email === AX.you;
      /* who */
      const who = el('div', 'ax-who-c');
      const pl = el('button', 'ax-person'); pl.type = 'button'; pl.title = 'Open profile and permissions';
      const nm2 = el('span', 'ax-nm'); nm2.append(el('b', '', (u.name || u.email.split('@')[0]) + (u.owner ? ' (owner)' : u.email === AX.you ? ' (you)' : '')), el('span', 'ax-mail', u.email));
      pl.append(avatar(u), nm2); pl.addEventListener('click', () => openPerson(u.email)); who.append(pl);
      /* access level */
      const lv = el('div', 'ax-lv-c');
      if (locked || u.status !== 'Approved') { const pill = el('span', 'ax-pill r-' + (u.owner ? 'Admin' : u.role), u.owner ? 'Admin' : ROLE_LABEL[u.role]); lv.append(pill); }
      else { const s = roleSelect(u.role); s.classList.add('ax-rsel', 'r-' + u.role); s.addEventListener('change', () => setAccess(u.email, { role: s.value }, (u.name || u.email) + ': ' + ROLE_LABEL[s.value])); lv.append(s); }
      if (u.custom && u.status === 'Approved' && !u.owner) lv.append(el('span', 'ax-tag', 'Custom'));
      if (u.status === 'Approved') { // Dashboard access: Tracker and Bulk deliveries, switched on or off separately
        const P0 = u.perms || {}, ar = el('div', 'ax-areas');
        [['tracker', 'Tracker'], ['bulk', 'Bulk']].forEach(([k, l]) => {
          const on = u.owner || P0[k] !== false, b = el('button', 'ax-area ' + (on ? 'on' : 'off'), l); b.type = 'button';
          b.title = locked ? l + ' access' : (on ? 'Has ' : 'No ') + l + ' access. Click to ' + (on ? 'remove' : 'give') + ' it.'; b.setAttribute('aria-pressed', on ? 'true' : 'false');
          if (locked) b.disabled = true;
          else b.addEventListener('click', () => {
            const other = k === 'tracker' ? 'bulk' : 'tracker';
            if (on && P0[other] === false && !confirm((u.name || u.email) + ' will have no dashboard access at all. Continue?')) return;
            setAccess(u.email, { areas: { [k]: !on } }, (u.name || u.email) + ': ' + l + ' access ' + (on ? 'removed' : 'given'));
          });
          ar.append(b);
        });
        lv.append(ar);
      }
      /* what they can open */
      const cv = el('div', 'ax-can');
      if (u.owner) cv.append(el('span', 'ax-can-n', 'Everything'), el('small', '', 'Owner'));
      else if (u.status === 'Approved') {
        const P = u.perms || {}, n = (P.pages || []).length, ed = [P.edit && 'tasks', P.team && 'team', P.packages === 'edit' && 'packages'].filter(Boolean);
        const meter = el('span', 'ax-meter'); meter.style.setProperty('--p', Math.round(n / SECTIONS.length * 100) + '%'); meter.title = (P.pages || []).map((k) => (SECTIONS.find((x) => x[0] === k) || [k, k])[1]).join(', ');
        cv.append(el('span', 'ax-can-n', n + ' of ' + SECTIONS.length + ' sections'), meter, el('small', 'ax-psum', (ed.length ? 'Edits ' + ed.join(', ') : 'View only') + (P.packages === 'view' ? ' · sees packages' : '')));
      } else cv.append(el('span', 'ax-can-n co-muted', '—'));
      /* status + last seen */
      const st = el('div', 'ax-seen');
      const chip = el('span', 'ax-st ' + (u.status === 'Approved' ? 's-ok' : 's-mute'), STATUS_LABEL[u.status]); st.append(chip);
      st.append(el('small', '', u.lastSignIn ? 'Signed in ' + when(u.lastSignIn) : 'Never signed in'));
      if (u.decidedBy) st.title = 'Decided by ' + nameOf(u.decidedBy) + ' · ' + when(u.decidedOn);
      /* actions */
      const ac = el('div', 'ax-acts');
      if (!locked && u.status === 'Approved') { const pb = axBtn('ax-perm', 'perm', 'Permissions', 'Sections, task fields and abilities'); pb.addEventListener('click', () => openPerson(u.email, true)); ac.append(pb); }
      const actv = axBtn('ax-actv', 'act', 'Activity', 'Everything ' + (u.name || u.email) + ' changed'); actv.addEventListener('click', () => showActivityOf(u.email)); ac.append(actv);
      if (!locked) {
        const on = u.status === 'Approved';
        const b = axBtn(on ? 'ax-revoke' : 'ax-restore', on ? 'off' : 'on', on ? 'Revoke' : 'Give access again');
        b.addEventListener('click', () => {
          if (on) { if (confirm('Remove access for ' + (u.name || u.email) + '? They are signed out within 30 seconds, and their past changes stay in the log.')) setAccess(u.email, { status: 'Revoked' }, 'Access removed for ' + (u.name || u.email)); }
          else setAccess(u.email, { status: 'Approved' }, (u.name || u.email) + ' has access again (' + u.role + ')');
        });
        ac.append(b);
      }
      row.append(who, lv, cv, st, ac); box.append(row);
    });
  });
  dash.draw('ax-log', (tb) => {
    tb.replaceChildren();
    if (!AX.log) { CO.emptyRow(tb, 5, AX.err || 'Loading…'); return; }
    if (!AX.log.length) { CO.emptyRow(tb, 5, AX.q || AX.kind || AX.who ? 'Nothing matches.' : 'No activity recorded yet.'); return; }
    AX.log.forEach((e) => {
      const tr = tb.insertRow();
      const mk = (tag, cls, txt) => { const x = document.createElement(tag); if (cls) x.className = cls; if (txt != null) x.textContent = txt; return x; };
      CO.td(tr, when(e.when), 'ax-when');
      const w = CO.td(tr, e.who.includes('@') ? nameOf(e.who) : e.who, 'ax-who'); w.title = e.who + (e.role ? ' · ' + (ROLE_LABEL[e.role] || e.role) : '');
      const ac = tr.insertCell(); ac.className = 'ax-act'; ac.append(mk('b', '', e.action)); if (e.record) ac.append(mk('span', 'ax-rec', e.record));
      const ch = tr.insertCell(); ch.className = 'ax-chg';
      if (e.field) {
        ch.append(mk('span', 'ax-field', e.field));
        const line = mk('span', 'ax-line');
        const bf = mk('span', 'ax-before', e.before === '' ? '(blank)' : CO.maskText(e.before)), af = mk('span', 'ax-after', e.after === '' ? '(blank)' : CO.maskText(e.after));
        line.append(bf, mk('span', 'ax-arrow', '→'), af); ch.append(line); ch.title = e.field + ': ' + (e.before || '(blank)') + ' → ' + (e.after || '(blank)');
      } else ch.append(mk('span', 'ax-after', e.after || e.details || '—'));
      if (e.field && e.details) ch.append(mk('span', 'ax-det', e.details));
      CO.td(tr, [[e.sheet, e.tab].filter(Boolean).join(' / '), e.row ? 'row ' + e.row : '', e.via].filter(Boolean).join(' · '), 'ax-where');
    });
  });
  dash.draw('ax-count', (n) => {
    const older = document.getElementById('ax-older');
    older.hidden = !AX.next; older.disabled = AX.busy;
    n.textContent = AX.log ? 'Showing ' + CO.num(AX.log.length) + (AX.q || AX.kind || AX.who ? ' matching' : '') + ' of ' + CO.num(AX.total) + ' entries.' : '';
  });
  let axTimer = 0;
  document.getElementById('ax-q').addEventListener('input', (e) => { clearTimeout(axTimer); axTimer = setTimeout(() => { AX.q = e.target.value.trim(); axLog(false); }, 400); });
  document.getElementById('ax-kind').addEventListener('change', (e) => { AX.kind = e.target.value; axLog(false); });
  document.getElementById('ax-who').addEventListener('change', (e) => { AX.who = e.target.value; axLog(false); });
  document.getElementById('ax-older').addEventListener('click', () => axLog(true));
  document.getElementById('ax-csv').addEventListener('click', () => {
    CO.csv('activity-log-' + CO.today() + '.csv', ['When', 'Who', 'Their role', 'Action', 'Sheet', 'Tab', 'Task / record', 'Row', 'Field', 'Before', 'After', 'Details', 'Via'],
      (AX.log || []).map((e) => [e.when, e.who, e.role, e.action, e.sheet, e.tab, e.record, e.row, e.field, e.before, e.after, e.details, e.via]));
  });
  // Section picker on the "add a person" form; follows the chosen access level until changed by hand.
  const TEAM_PAGES = ['mine', 'today', 'tasks', 'notes', 'brands']; // the team default (server: TEAM_PERMS)
  const AXP = secPicker(TEAM_PAGES);
  document.getElementById('ax-role').after(AXP);
  const AXA = el('div', 'ax-areas-pick'); AXA.append(el('span', 'ax-areas-l', 'Dashboards'));
  [['tracker', 'Tracker'], ['bulk', 'Bulk deliveries']].forEach(([k, l]) => { const lab = el('label', 'ax-area-ck'), c = document.createElement('input'); c.type = 'checkbox'; c.checked = true; c.dataset.area = k; lab.append(c, document.createTextNode(' ' + l)); AXA.append(lab); });
  AXP.after(AXA);
  document.getElementById('ax-role').addEventListener('change', (e) => { if (!AXP.touched) AXP.set(e.target.value === 'Viewer' ? TEAM_PAGES : DEF_PAGES(e.target.value)); });
  document.getElementById('ax-add').addEventListener('submit', (e) => {
    e.preventDefault();
    const email = document.getElementById('ax-email').value.trim().toLowerCase(), role = document.getElementById('ax-role').value, perms = permsFor(role, AXP.read());
    const msg = document.getElementById('ax-msg');
    if (!A.domains.some((d) => email.endsWith('@' + d))) { msg.textContent = 'Use a ' + A.domains.map((d) => '@' + d).join(' or ') + ' address.'; return; }
    const exists = (AX.users || []).find((u) => u.email === email);
    const areas = {}; AXA.querySelectorAll('[data-area]').forEach((c) => { areas[c.dataset.area] = c.checked; });
    if (!areas.tracker && !areas.bulk) { msg.textContent = 'Tick Tracker, Bulk deliveries or both.'; return; }
    msg.textContent = '';
    const tag = areas.tracker && areas.bulk ? 'Tracker + Bulk' : areas.tracker ? 'Tracker only' : 'Bulk only';
    setAccess(email, Object.assign({ status: 'Approved', role, areas }, perms ? { perms } : {}), email + ' can now sign in: ' + ROLE_LABEL[role] + ' · ' + tag);
    e.target.reset(); AXP.touched = false; AXP.set(TEAM_PAGES); AXA.querySelectorAll('[data-area]').forEach((c) => { c.checked = true; });
  });

  /* Reminder times (IST minutes since midnight); the web app sends the admin's settings with every check. */
  const REMIND_AT = { morning: 600, evening: 1080, label: { morning: '10:00', evening: '18:00' } };
  /* Presence: who is online (admins only see the list; everyone is told it is visible). */
  const PRS = { on: true, list: [] };
  const PAGE_NAME = { mine: 'My work', today: 'Overview', standup: 'Stand-up', tasks: 'Tasks', creatives: 'Creatives', notes: 'Notes', team: 'Team', reports: 'Reports', brands: 'Brands', studio: 'Studio', health: 'Data health', access: 'Access' };
  const agoText = (iso) => { if (!iso) return 'never'; const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : CO.istDateTime(iso); };
  dash.draw('presence-mini', (el) => {
    el.replaceChildren(); if (A.mode !== 'auth' || !PRS.on) return;
    const on = PRS.list.filter((p) => p.online && !p.me && (!A.user || p.email !== A.user.email));
    if (!on.length) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'pm-mini'; b.title = isAdmin() ? on.map((p) => p.name + ' · ' + (p.doing || PAGE_NAME[p.page] || 'dashboard')).join('\n') : 'Online now:\n' + on.map((p) => p.name).join('\n');
    on.slice(0, 4).forEach((p) => { const a = CO.av(p.name); a.classList.add('live'); b.append(a); });
    const n = document.createElement('span'); n.textContent = on.length + ' online'; b.append(n);
    if (!isAdmin()) b.classList.add('slim'); // everyone else: who is online, never what they are doing
    if (isAdmin()) b.addEventListener('click', () => { dash.setParams({ tab: 'today' }); setTimeout(() => { const c = document.querySelector('.la-card'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 150); }); el.append(b);
  });
  dash.draw('presence', (el) => {
    el.replaceChildren();
    if (!PRS.on) { const p = document.createElement('p'); p.className = 'co-note'; p.textContent = 'Presence is switched off in the reminder settings below.'; el.append(p); return; }
    const list = PRS.list.slice().sort((a, b) => (b.online - a.online) || String(b.at).localeCompare(String(a.at)));
    if (!list.length) { const p = document.createElement('p'); p.className = 'co-note'; p.textContent = 'Checking who is online…'; el.append(p); return; }
    const box = document.createElement('div'); box.className = 'la-list'; list.forEach((p) => box.append(liveRow(p))); el.append(box);
  });

  /* ============ Live team activity ============
     Everyone's dashboard reports, every 15 seconds and a few seconds after anything they do: the page, a one-line
     description of what they are doing, whether they are idle, and their recent actions on the dashboard (pages opened,
     buttons clicked, boxes ticked, filters chosen, searches, tasks opened and updates saved; never what they type in notes).
     The owner's dashboard shows who is online, where, and a live feed of those actions. Kept 30 minutes in the server cache. */
  const LIVE = { lastInput: Date.now(), acts: [], since: Date.now(), soon: 0, lastSent: 0, page: '', feed: LS.get('co.lafeed', 'all'), more: false };
  ['keydown', 'scroll', 'pointerdown', 'pointermove'].forEach((ev) => addEventListener(ev, () => { LIVE.lastInput = Date.now(); }, { passive: true }));
  const cleanT = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const labelOf = (el) => cleanT(el.getAttribute('aria-label') || (el.matches('.co-kpi') ? (el.querySelector('.co-kpi-label') || el).textContent : '') || el.textContent || el.title).replace(/[↗→↓↑]/g, '').trim().slice(0, 60);
  function liveAct(kind, text) {
    if (!text || A.mode !== 'auth' || !A.user) return;
    const last = LIVE.acts[LIVE.acts.length - 1];
    if (last && last.x === text && Date.now() - last.t < 4000) return;
    LIVE.acts.push({ t: Date.now(), k: kind, x: String(text).slice(0, 110), p: curTab() });
    if (LIVE.acts.length > 25) LIVE.acts.shift();
    clearTimeout(LIVE.soon); LIVE.soon = setTimeout(sendBeat, Math.max(1200, 4000 - (Date.now() - LIVE.lastSent)));
  }
  window.__liveAct = liveAct;
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button, a[href], [role="tab"], [role="radio"], [role="button"], summary, .co-kpi');
    if (!t || t.closest('.ash, .la-card, #gate') || t.matches('input, label')) return;
    const x = labelOf(t); if (!x || x.length < 2) return;
    liveAct('click', 'Clicked “' + x + '”');
  }, true);
  document.addEventListener('change', (e) => {
    const t = e.target; if (!t || !t.matches || t.closest('.ash, .la-card, #gate')) return;
    const lab = cleanT((t.labels && t.labels[0] && t.labels[0].textContent) || t.getAttribute('aria-label') || t.name || '').slice(0, 50);
    if (t.type === 'checkbox' || t.type === 'radio') liveAct('check', (t.checked ? 'Ticked ' : 'Unticked ') + '“' + (lab || 'a box') + '”');
    else if (t.tagName === 'SELECT') { const o = t.selectedOptions && t.selectedOptions[0]; liveAct('filter', 'Chose “' + cleanT(o ? o.textContent : t.value).slice(0, 40) + '”' + (lab ? ' in ' + lab : '')); }
    else if (t.type === 'date') liveAct('filter', 'Set ' + (lab || 'a date') + ' to ' + t.value);
  }, true);
  let liveQ = 0;
  document.addEventListener('input', (e) => { const t = e.target; if (!t || t.type !== 'search' || t.closest('.ash')) return; clearTimeout(liveQ); liveQ = setTimeout(() => { if (t.value.trim()) liveAct('search', 'Searched “' + t.value.trim().slice(0, 40) + '”'); }, 1200); }, true);
  setInterval(() => { const t = curTab(); if (A.mode === 'auth' && A.user && t !== LIVE.page) { if (LIVE.page) liveAct('view', 'Opened ' + (PAGE_NAME[t] || t)); LIVE.page = t; } }, 1000);
  const describeActivity = () => {
    const p = dash.params(), tab = curTab(), parts = [];
    if (EDITING.uid) return 'Editing ' + EDITING.label;
    const fy = document.querySelector('.ash:not([hidden])'); if (fy) return 'Asking Fasty';
    const dlg = document.querySelector('dialog[open]'); if (dlg) { const t = (dlg.querySelector('h2, .co-h2, [id$="title"]') || {}).textContent; if (tab === 'notes' || /note/i.test(dlg.id)) return 'Writing a note'; if (t) return 'Viewing ' + t.trim().slice(0, 60); }
    const f = [p.src ? CO.cls(p.src) : '', p.designer === '__none' ? 'Unassigned' : p.designer, p.brand, p.type].filter(Boolean);
    if (tab === 'tasks') parts.push('Tasks' + (p.stage && p.stage !== 'active' ? ': ' + p.stage.replace(/-/g, ' ') : ''));
    else if (tab === 'reports') parts.push('Reports: ' + (p.rpreset || 'this month').replace(/-/g, ' '));
    else parts.push(PAGE_NAME[tab] || 'Dashboard');
    if (f.length) parts.push('filtered by ' + f.join(', '));
    return 'Viewing ' + parts.join(' · ');
  };
  function sendBeat() {
    if (A.mode !== 'auth' || !A.user || document.visibilityState !== 'visible') return;
    clearTimeout(LIVE.soon); LIVE.lastSent = Date.now();
    const idle = Date.now() - LIVE.lastInput > 2 * 60 * 1000, acts = LIVE.acts.splice(0);
    callApi({ action: 'beat', at: { page: curTab(), task: EDITING.uid, taskLabel: EDITING.label, doing: describeActivity(), idle, away: false, since: LIVE.since, now: Date.now(), acts } }, true)
      .then((b) => { if (!b || !b.ok) LIVE.acts.unshift(...acts.slice(-10)); }).catch(() => { LIVE.acts.unshift(...acts.slice(-10)); });
  }
  setInterval(sendBeat, 15 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { LIVE.since = LIVE.since || Date.now(); sendBeat(); } });
  async function pollPresence() {
    if (A.mode !== 'auth' || document.visibilityState !== 'visible') return;
    try { const b = await callApi({ action: 'presence' }, true); if (b.ok) { PRS.on = b.on !== false; PRS.list = b.presence || []; PRS.at = Date.now(); PRS.skew = b.now ? Date.now() - b.now : 0; dash.draw('presence'); dash.draw('presence-mini'); dash.draw('live-activity'); } } catch (e) { /* next time */ }
  }
  // Faster while the live card is on screen (Overview or Access), slower otherwise (just the "online" pill).
  let presTick = 0;
  setInterval(() => { presTick++; const fast = isAdmin() && ['today', 'access'].includes(curTab()); if (fast || presTick % (isAdmin() ? 3 : 6) === 0) pollPresence(); }, 5 * 1000);
  // A colour per person, from the brand palette, so they are recognisable at a glance.
  const HUES = ['#6037d7', '#b83d12', '#24707e', '#5c6a00', '#c2410c', '#5a4abd', '#0b7566', '#b8357a']; // deep enough for white initials (4.5:1)
  const hueOf = (email) => { let h = 0; for (const c of String(email)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return HUES[h % HUES.length]; };
  const identity = (p, size) => {
    const w = document.createElement('span'); w.className = 'la-id' + (size ? ' ' + size : ''); w.style.setProperty('--hue', hueOf(p.email));
    const av = document.createElement('span'); av.className = 'la-av';
    if (p.photo) { const im = document.createElement('img'); im.src = p.photo; im.alt = ''; im.referrerPolicy = 'no-referrer'; im.onerror = () => { im.remove(); av.textContent = CO.initials(p.name); }; av.append(im); } else av.textContent = CO.initials(p.name);
    const dot = document.createElement('i'); dot.className = 'la-dot'; w.append(av, dot); return w;
  };
  const stateOf = (p) => !p.online ? 'offline' : p.away ? 'away' : p.idle ? 'idle' : p.taskLabel ? 'editing' : 'active';
  const STATE_L = { active: 'Active', editing: 'Editing', idle: 'Idle', away: 'Away', offline: 'Offline' };
  const srvNow = () => Date.now() - (PRS.skew || 0);
  const secsAgo = (t) => { const s = Math.max(0, Math.round((srvNow() - new Date(t)) / 1000)); return s < 10 ? 'just now' : s < 60 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago'; };
  const durText = (ms) => { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60 ? (m % 60) + ' min' : ''); };
  const KIND = { view: 'Page', click: 'Click', check: 'Tick', filter: 'Filter', search: 'Search', open: 'Task', update: 'Update' };
  const el2 = (tag, cls, txt) => { const x = document.createElement(tag); if (cls) x.className = cls; if (txt != null) x.textContent = txt; return x; };
  const liveRow = (p) => {
    const st = stateOf(p), r = el2('div', 'la-row s-' + st);
    const tx = el2('div', 'la-tx');
    const top = el2('div', 'la-top'); top.append(el2('b', '', p.name)); if (p.online) top.append(el2('span', 'la-page', PAGE_NAME[p.page] || 'Dashboard'));
    tx.append(top, el2('small', 'la-doing', p.online ? (p.doing || (p.taskLabel ? 'Editing ' + p.taskLabel : 'On ' + (PAGE_NAME[p.page] || 'the dashboard'))) : 'Last active ' + agoText(p.at)));
    const lastA = (p.acts || [])[0];
    if (p.online && lastA) tx.append(el2('small', 'la-last', lastA.x + ' · ' + secsAgo(lastA.t)));
    const side = el2('div', 'la-side'); side.append(el2('span', 'la-state', STATE_L[st]));
    if (p.online && p.since) side.append(el2('small', 'la-for', 'online ' + durText(srvNow() - p.since)));
    r.append(identity(p), tx, side); return r;
  };
  dash.draw('live-activity', (el) => {
    const show = A.mode === 'auth' && isAdmin() && PRS.on;
    el.classList.toggle('la-off', !show); if (!show) { el.replaceChildren(); return; }
    const others = PRS.list.filter((p) => !A.user || p.email !== A.user.email);
    const rank = { editing: 0, active: 1, idle: 2, away: 3, offline: 4 };
    const on = others.filter((p) => p.online).sort((a, b) => rank[stateOf(a)] - rank[stateOf(b)] || a.name.localeCompare(b.name));
    const off = others.filter((p) => !p.online).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    el.replaceChildren();
    const hd = el2('div', 'na-head');
    const l = el2('div'); const h2 = el2('h2', 'co-h2'); h2.append(el2('i', 'la-pulse'), 'Live team activity'); h2.append(el2('span', 'na-count' + (on.length ? '' : ' ok'), on.length + ' online'));
    l.append(h2, el2('p', 'co-note', on.length ? 'Who is on the dashboard, where, and what they are doing. Only Admins see this.' : 'Nobody else is on the dashboard right now. Their actions show here as soon as they open it.'));
    hd.append(l); el.append(hd); collapser(el, 'live', 'Live team activity');
    const body = el2('div', 'la-body');
    if (on.length) { const list = el2('div', 'la-list'); on.forEach((p) => list.append(liveRow(p))); body.append(list); }
    if (off.length) {
      const d = el2('details', 'la-offline'); const sm = el2('summary'); const avs = el2('span', 'la-avs'); off.slice(0, 6).forEach((p) => avs.append(identity(Object.assign({}, p, { online: false }), 'sm')));
      sm.append(avs, el2('span', '', off.length + ' offline' + (off[0].at ? ' · last seen ' + off[0].name.split(' ')[0] + ' ' + agoText(off[0].at) : ''))); d.append(sm);
      const ol = el2('div', 'la-list'); off.forEach((p) => ol.append(liveRow(p))); d.append(ol); body.append(d);
    }
    // Activity feed: every recent action across the team, newest first.
    const all = [];
    others.forEach((p) => (p.acts || []).forEach((a) => all.push(Object.assign({ who: p }, a))));
    all.sort((a, b) => b.t - a.t);
    const feedHd = el2('div', 'la-feed-hd'); feedHd.append(el2('h3', '', 'Activity'));
    const seg = el2('div', 'la-seg'); [['all', 'Everything'], ['update', 'Updates only']].forEach(([k, t]) => { const bt = el2('button', k === LIVE.feed ? 'on' : '', t); bt.type = 'button'; bt.setAttribute('aria-pressed', String(k === LIVE.feed)); bt.addEventListener('click', () => { LIVE.feed = k; LS.set('co.lafeed', k); flip(() => dash.draw('live-activity')); }); seg.append(bt); });
    feedHd.append(seg); body.append(feedHd);
    const rows = all.filter((a) => LIVE.feed === 'all' || a.k === 'update' || a.k === 'check');
    const lim = LIVE.more ? 40 : 8, ul = el2('ul', 'la-feed');
    if (!rows.length) ul.append(el2('li', 'la-empty', LIVE.feed === 'all' ? 'Actions appear here as people use the dashboard.' : 'No updates in the last 30 minutes.'));
    rows.slice(0, lim).forEach((a) => {
      const li = el2('li', 'k-' + a.k); li.style.setProperty('--hue', hueOf(a.who.email));
      const tm = el2('span', 'la-t', secsAgo(a.t)); tm.title = new Date(a.t).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' });
      const tx = el2('span', 'la-ft'); tx.append(el2('b', '', a.who.name.split(' ')[0]), ' ' + a.x.charAt(0).toLowerCase() + a.x.slice(1));
      const meta = el2('span', 'la-fm'); meta.append(el2('span', 'la-kind', KIND[a.k] || 'Action'), el2('span', '', PAGE_NAME[a.p] || ''));
      li.append(el2('i', 'la-fdot'), tm, tx, meta); ul.append(li);
    });
    body.append(ul);
    if (rows.length > 8) { const mb = el2('button', 'co-link cal-more-btn'); mb.textContent = LIVE.more ? 'Show fewer' : 'Show ' + (Math.min(40, rows.length) - 8) + ' more'; mb.type = 'button'; mb.addEventListener('click', () => flip(() => { LIVE.more = !LIVE.more; dash.draw('live-activity'); })); body.append(mb); }
    el.append(body);
  });

  /* Daily snapshots kept by the web app (open, overdue… per day, IST), for exact before/after comparisons. */
  const HS = { days: [], at: 0 };
  async function loadHistory() {
    if (A.mode !== 'auth' || !A.user || Date.now() - HS.at < 30 * 60 * 1000) return;
    HS.at = Date.now();
    try { const b = await callApi({ action: 'history' }); if (b.ok) { HS.days = b.days || []; dash.draw('kpi-sub'); } } catch (e) { /* older web app: no comparisons */ }
  }

  /* ================= Dropdown menus =================
     Every dropdown (select.co-select and Fasty's language) opens the same menu: aligned to the control's left edge, at
     least as wide as it, a tick on the current choice, a search box for long lists, full keyboard support. The native
     select stays the source of truth (same layout, same change events). Phones keep the native picker. */
  (() => {
    if (!matchMedia('(pointer: fine)').matches) return;
    const SEL = 'select.co-select, select.ash-lang';
    let cur = null;
    const menu = document.createElement('div'); menu.className = 'cs-menu'; menu.hidden = true; menu.setAttribute('role', 'listbox'); document.body.append(menu);
    // The menu goes in the browser's top layer, so it shows above open dialogs (Add package, task editor, person) too.
    const POP = typeof menu.showPopover === 'function'; if (POP) menu.setAttribute('popover', 'manual');
    const popShow = (s) => {
      // inside an open dialog the rest of the page is inert (cannot be clicked), so the menu moves into that dialog
      const host = (s && s.closest('dialog[open]')) || document.body;
      if (menu.parentNode !== host) { popHide(); host.append(menu); }
      if (!POP) return; try { if (menu.matches(':popover-open')) menu.hidePopover(); menu.showPopover(); } catch (e) { /* older browser: z-index */ }
    };
    const popHide = () => { if (POP) try { if (menu.matches(':popover-open')) menu.hidePopover(); } catch (e) { /* ignore */ } };
    const close = (refocus) => { if (!cur) return; const s = cur.sel; menu.hidden = true; popHide(); s.setAttribute('aria-expanded', 'false'); s.classList.remove('cs-open'); cur = null; if (refocus) s.focus(); };
    const place = () => {
      if (!cur) return; const r = cur.sel.getBoundingClientRect(), vh = innerHeight, vw = document.documentElement.clientWidth;
      menu.style.minWidth = Math.max(r.width, 180) + 'px'; menu.style.maxWidth = Math.max(r.width, Math.min(360, vw - 24)) + 'px';
      const h = Math.min(menu.scrollHeight, 340), below = vh - r.bottom - 12, up = below < Math.min(h, 220) && r.top > below;
      menu.style.maxHeight = Math.max(160, (up ? r.top : below) - 8) + 'px';
      menu.style.top = (up ? Math.max(8, r.top - Math.min(h, r.top - 16) - 6) : r.bottom + 6) + 'px';
      const left = Math.min(r.left, vw - menu.offsetWidth - 12); menu.style.left = Math.max(12, left) + 'px';
    };
    function build(q) {
      const s = cur.sel, items = [], ql = String(q || '').toLowerCase().trim();
      menu.querySelectorAll('.cs-opt, .cs-group, .cs-none').forEach((x) => x.remove());
      [...s.children].forEach((ch) => {
        const opts = ch.tagName === 'OPTGROUP' ? [...ch.children] : [ch];
        if (ch.tagName === 'OPTGROUP') { const g = document.createElement('div'); g.className = 'cs-group'; g.textContent = ch.label; menu.append(g); }
        opts.forEach((o) => {
          if (o.hidden || (ql && !o.textContent.toLowerCase().includes(ql))) return;
          const b = document.createElement('div'); b.className = 'cs-opt' + (o.selected ? ' on' : '') + (o.disabled ? ' off' : ''); b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(o.selected)); b.textContent = o.textContent; b.dataset.v = o.value;
          b.addEventListener('mousedown', (e) => e.preventDefault()); b.addEventListener('click', () => { if (!o.disabled) choose(o.value); });
          menu.append(b); items.push(b);
        });
      });
      if (!items.length) { const n = document.createElement('div'); n.className = 'cs-none'; n.textContent = 'Nothing matches'; menu.append(n); }
      cur.items = items; cur.hi = Math.max(0, items.findIndex((x) => x.classList.contains('on'))); paint();
    }
    const paint = () => { cur.items.forEach((x, i) => x.classList.toggle('hi', i === cur.hi)); const h = cur.items[cur.hi]; if (h) h.scrollIntoView({ block: 'nearest' }); };
    function choose(v) { const s = cur.sel; if (s.value !== v) { s.value = v; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); } close(true); }
    function open(s) {
      if (cur && cur.sel === s) { close(true); return; } close(); if (s.disabled) return;
      cur = { sel: s, items: [], hi: 0 }; menu.replaceChildren(); menu.classList.toggle('cs-ash', s.matches('.ash-lang'));
      if (s.options.length > 10) { const f = document.createElement('input'); f.className = 'cs-find'; f.type = 'search'; f.placeholder = 'Search'; f.setAttribute('aria-label', 'Search options'); f.addEventListener('input', () => { build(f.value); place(); }); f.addEventListener('keydown', key); menu.append(f); setTimeout(() => f.focus(), 0); }
      build(''); menu.hidden = false; popShow(s); s.setAttribute('aria-expanded', 'true'); s.classList.add('cs-open'); place();
    }
    function key(e) {
      if (!cur) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!cur.items.length) return; cur.hi = (cur.hi + (e.key === 'ArrowDown' ? 1 : -1) + cur.items.length) % cur.items.length; paint(); }
      else if (e.key === 'Enter') { e.preventDefault(); const h = cur.items[cur.hi]; if (h && !h.classList.contains('off')) choose(h.dataset.v); }
      else if (e.key === 'Escape' || e.key === 'Tab') { if (e.key === 'Escape') e.preventDefault(); close(e.key === 'Escape'); }
    }
    document.addEventListener('mousedown', (e) => {
      const s = e.target.closest && e.target.closest(SEL);
      if (s && e.button === 0) { e.preventDefault(); s.focus(); open(s); return; }
      if (cur && !menu.contains(e.target)) close();
    }, true);
    document.addEventListener('keydown', (e) => {
      const s = e.target.closest && e.target.closest(SEL);
      if (s && !cur && (e.key === 'Enter' || e.key === ' ' || (e.altKey && e.key === 'ArrowDown'))) { e.preventDefault(); open(s); return; }
      if (cur && (e.target === cur.sel || menu.contains(e.target))) key(e);
    }, true);
    addEventListener('resize', () => close()); addEventListener('scroll', (e) => { if (cur && !menu.contains(e.target)) place(); }, true);
  })();

  /* ================= Motion helpers ================= */
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  /* Smooth layout (FLIP): note where every card is, make the change, then glide each card from its old place and size to
     the new one, so minimising or expanding anything never makes the page jump, overlap or leave a gap. */
  /* Masonry: a stack of cards shown in two or more columns (the Overview side column when Needs attention is minimised,
     or on tablets) packs each card under the shortest column instead of leaving row gaps. CSS grid with 1px rows: each card
     spans its own height. One column = normal flow. */
  const MAS = { list: [], ro: null, queued: false, mos: [] };
  /* Needs attention beside the side cards only when its list is at least as tall as them; otherwise it goes full
     width on top and the side cards pack in two columns below, so neither column leaves blank space. */
  function naFit() {
    const na = document.querySelector('.ov-grid.fill > .co-card.na'), grid = na && na.closest('.ov-grid'), side = grid && grid.querySelector('.ov-side');
    if (!na || !side || !na.offsetParent || NA.min || innerWidth <= 1100) { if (grid && innerWidth <= 1100) grid.classList.remove('na-short'); return; }
    const list = na.querySelector('.na-list');
    const naNeed = [...na.children].reduce((h, c) => h + (c === list ? c.scrollHeight : c.offsetHeight), 0) + 60;
    const kids = [...side.children].filter((k) => getComputedStyle(k).display !== 'none'), gap = 16;
    const short = grid.classList.contains('na-short');
    // the side column's single-column height (cards keep similar heights; hysteresis avoids flipping back and forth)
    const sideNeed = kids.reduce((h, k) => h + k.scrollHeight + gap, 0) * (short ? 1.15 : 1);
    const want = naNeed < sideNeed * (short ? 1 : 0.92);
    if (want !== short) { grid.classList.toggle('na-short', want); masQueue(); }
  }
  addEventListener('resize', () => requestAnimationFrame(naFit));
  function masLayout(c) {
    const all = [...c.children];
    all.forEach((k) => { k.style.gridColumn = ''; k.style.gridRowStart = ''; k.style.gridRowEnd = ''; k.style.minHeight = ''; k.style.maxHeight = ''; k.classList.remove('mas-wide'); });
    const cs = getComputedStyle(c), cols = cs.gridTemplateColumns.split(' ').filter(Boolean).length;
    if (cols < 2) { c.classList.remove('mas-on'); all.forEach((k) => k.classList.remove('mas-wide')); return; }
    c.classList.add('mas-on');
    const gap = parseFloat(cs.columnGap) || 16, STRETCH = 56; // small bottom differences only: no tall empty space inside a card
    const kids = all.filter((k) => getComputedStyle(k).display !== 'none');
    // .mas-flex cards (Pipeline) may run full width or sit in a column: whichever leaves less empty space.
    // the height the card takes on screen (a card that scrolls inside a fixed height counts at that height)
    const items = kids.map((k) => ({ k, flex: k.classList.contains('mas-flex'), h: Math.ceil(/auto|scroll/.test(getComputedStyle(k).overflowY) ? k.getBoundingClientRect().height + 2 : k.scrollHeight + 2) }));
    const planSeg = (seg) => {
      const n = seg.length, hs = seg.map((x) => x.h + gap), fixed = Math.min(cols, n), restN = n - fixed;
      const score = (asg) => { const ch = new Array(cols).fill(0); asg.forEach((col, i) => { ch[col] += hs[i]; }); return Math.max(...ch) * 1000 + asg.reduce((s2, col, i) => s2 + col * (n - i), 0) / 1e3; };
      let best = null;
      if (Math.pow(cols, restN) <= 6561) {
        const asg = seg.map((_, i) => (i < fixed ? i : 0));
        const rec = (i) => { if (i === n) { const sc = score(asg); if (!best || sc < best.sc) best = { sc, asg: asg.slice() }; return; } for (let col = 0; col < cols; col++) { asg[i] = col; rec(i + 1); } };
        rec(fixed);
      } else { const ch = new Array(cols).fill(0), asg = []; hs.forEach((h, i) => { const col = i < fixed ? i : ch.indexOf(Math.min(...ch)); asg.push(col); ch[col] += h; }); best = { asg }; }
      const off = new Array(cols).fill(0), last = new Array(cols).fill(-1), pos = [];
      seg.forEach((x, i) => { const col = best.asg[i]; pos.push({ x, col, top: off[col], span: hs[i], grow: 0 }); off[col] += hs[i]; last[col] = i; });
      const maxH = n ? Math.max(...off) : 0; let voidPx = 0;
      const notes = c.classList.contains('qn-grid'); /* notes keep their own height */
      last.forEach((i, col) => {
        let d = maxH - off[col]; if (i < 0) { voidPx += maxH; return; } if (d <= 0) return;
        /* cards in this column that scroll inside a capped height and have rows hidden: grow them (most hidden first) */
        const inCol = pos.filter((q) => q.col === col);
        if (!notes) inCol.map((q) => ({ q, more: /auto|scroll/.test(getComputedStyle(q.x.k).overflowY) ? q.x.k.scrollHeight - q.x.k.clientHeight : 0 })).filter((o) => o.more > 8).sort((a2, b2) => b2.more - a2.more)
          .forEach((o) => { if (d <= 0) return; const g2 = Math.min(d, o.more); o.q.grow = g2; o.q.unc = true; d -= g2; });
        if (d > 0 && d <= STRETCH && !notes) { pos[i].grow += d; d = 0; }
        voidPx += d;
        let t = inCol.length ? inCol[0].top : 0; inCol.forEach((q) => { q.top = t; t += q.span + q.grow; });
      });
      return { pos, height: maxH, voidPx };
    };
    const plan = (fullFlex) => {
      let base = 0, voidPx = 0, seg = []; const out = [];
      const flush = () => { if (!seg.length) return; const r = planSeg(seg); r.pos.forEach((q) => out.push(Object.assign(q, { top: q.top + base }))); base += r.height; voidPx += r.voidPx; seg = []; };
      items.forEach((x) => { if (x.flex && fullFlex) { flush(); out.push({ x, col: -1, top: base, span: x.h + gap, grow: 0 }); base += x.h + gap; } else seg.push(x); });
      flush(); return { out, voidPx, height: base };
    };
    const hasFlex = items.some((x) => x.flex);
    let best = plan(false);
    if (hasFlex) {
      // Measure the full-width height of the flex card first (its content reflows to two columns).
      items.forEach((x) => { if (x.flex) { x.k.classList.add('mas-wide'); x.hw = Math.ceil(x.k.scrollHeight + 2); x.k.classList.remove('mas-wide'); } });
      const hN = items.map((x) => x.h); items.forEach((x) => { if (x.flex) x.h = x.hw; });
      const wide = plan(true); items.forEach((x, i) => { x.h = hN[i]; });
      if (wide.voidPx + wide.height * 0.02 < best.voidPx + best.height * 0.02) { best = wide; items.forEach((x) => { if (x.flex) x.h = x.hw; }); }
    }
    // A column that ends short: if its last card has more rows to show ([data-fill]), show as many as fit.
    const lastIn = {}; best.out.forEach((q) => { if (q.col >= 0 && (!lastIn[q.col] || q.top > lastIn[q.col].top)) lastIn[q.col] = q; });
    let filled = false;
    Object.values(lastIn).forEach((q) => {
      const end = q.top + q.span, segEnd = best.out.filter((o) => o.col >= 0 && o.top < end + 1 && o.top + o.span > q.top).reduce((m, o) => Math.max(m, o.top + o.span), 0), room = segEnd - end;
      const fl = room > 40 && q.x.k.querySelector('[data-fill]'); if (!fl) return;
      const hid = [...fl.children].filter((c) => c.hidden), shown = [...fl.children].find((c) => !c.hidden);
      const rh = shown ? shown.offsetHeight + 8 : 60; let n = Math.floor(room / rh);
      hid.slice(0, n).forEach((c) => { c.hidden = false; filled = true; });
    });
    if (filled) { MAS.mos.forEach((o) => o.takeRecords()); return masLayout(c); }
    best.out.forEach((q) => {
      const k = q.x.k; k.classList.toggle('mas-wide', q.col < 0);
      k.style.gridColumn = q.col < 0 ? '1 / -1' : String(q.col + 1);
      k.style.gridRowStart = String(q.top + 1);
      k.style.gridRowEnd = 'span ' + Math.max(1, q.span + q.grow);
      if (q.grow) { const h0 = k.getBoundingClientRect().height; if (q.unc) k.style.maxHeight = (h0 + q.grow) + 'px'; k.style.minHeight = (h0 + q.grow) + 'px'; }
    });
  }
  const masAll = () => { MAS.queued = false; naFit(); MAS.list.forEach((c) => { if (c.isConnected && c.offsetParent) masLayout(c); }); MAS.mos.forEach((o) => o.takeRecords()); };
  const masQueue = () => { if (MAS.queued) return; MAS.queued = true; requestAnimationFrame(masAll); };
  function masonry(c) {
    if (!c || MAS.list.includes(c)) return; MAS.list = MAS.list.filter((x) => x.isConnected); MAS.list.push(c);
    if (!MAS.ro) MAS.ro = new ResizeObserver(masQueue);
    MAS.ro.observe(c); [...c.children].forEach((k) => MAS.ro.observe(k));
    const mo = new MutationObserver(() => { [...c.children].forEach((k) => MAS.ro.observe(k)); masQueue(); });
    mo.observe(c, { childList: true }); mo.observe(c, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] }); MAS.mos.push(mo);
    masQueue();
  }
  setTimeout(() => document.querySelectorAll('[data-masonry]').forEach(masonry), 0);
  function flip(mutate) {
    const root = document.querySelector('.co-panel:not([hidden])') || document.body;
    const items = REDUCED ? [] : [...root.querySelectorAll('.co-card, .su, .co-kpi, .sys, .brief-card')].filter((e) => e.offsetParent);
    const before = new Map(items.map((e) => [e, e.getBoundingClientRect()]));
    mutate(); masAll();
    items.forEach((e) => {
      if (!e.isConnected || !e.offsetParent) return;
      const a = before.get(e), b = e.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top, dh = a.height - b.height;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(dh) < 1) return;
      const opts = { duration: 420, easing: 'cubic-bezier(.2, .8, .2, 1)' };
      if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) e.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], opts);
      if (Math.abs(dh) >= 1) { e.style.overflow = 'hidden'; const an = e.animate([{ height: a.height + 'px' }, { height: b.height + 'px' }], opts); an.onfinish = an.oncancel = () => { e.style.overflow = ''; }; }
    });
  }
  /* Minimise / expand for any card with a header: one consistent control, remembered per device, animated with flip(). */
  const MIN = new Set((() => { try { return JSON.parse(LS.get('co.min', '[]')) || []; } catch (e) { return []; } })());
  function collapser(card, key, label) {
    const head = card && card.querySelector(':scope > .co-card-head, :scope > .na-head'); if (!head) return;
    const min = MIN.has(key); card.classList.toggle('is-min', min);
    let b = head.querySelector(':scope > .min-tog');
    if (!b) {
      b = document.createElement('button'); b.type = 'button'; b.className = 'min-tog'; b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
      b.addEventListener('click', () => { flip(() => { if (MIN.has(key)) MIN.delete(key); else MIN.add(key); LS.set('co.min', JSON.stringify([...MIN])); card.classList.toggle('is-min', MIN.has(key)); sync(); }); });
      head.append(b);
    }
    const sync = () => { const m = MIN.has(key); b.setAttribute('aria-expanded', String(!m)); b.setAttribute('aria-label', (m ? 'Expand ' : 'Minimise ') + label); b.title = m ? 'Expand' : 'Minimise'; };
    sync();
  }
  // Animate a chart only when what it shows changed (not on every 30-second check).
  const freshSig = (el, sig) => { const go = !REDUCED && el.__sig !== sig; el.__sig = sig; return go; };
  const ease = (t) => 1 - Math.pow(1 - t, 3); // cubic ease-out; no dependency on d3 being loaded

  /* ================= Daily briefings and notifications (IST) ================= */
  const ICONS = {
    mega: 'M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15 9a3 3 0 0 1 0 6M18 6a7 7 0 0 1 0 12', trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 21h8M10 17h4', send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
    sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
    moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
    user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
    bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0', alert: 'M12 3 2 20h20L12 3zM12 10v4M12 17h.01',
    check: 'M20 6L9 17l-5-5', at: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1',
    clock: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', cal: 'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4', plus: 'M12 5v14M5 12h14', edit: 'M4 20l4-1 11-11-3-3L5 16z', video: 'M3 7h12v10H3zM15 10l6-3v10l-6-3'
  };
  const svgIcon = (d) => { const ns = 'http://www.w3.org/2000/svg'; const s = document.createElementNS(ns, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); s.append(p); return s; };
  const myDesigner = () => { if (!A.user) return null; if (A.user.teamName && CO.team().resolve(A.user.teamName)) return CO.team().resolve(A.user.teamName).name; if (!A.user.name) return null; const r = CO.team().resolve(A.user.name); return r ? r.name : null; };
  /* The briefing: the same numbers for everyone, plus "yours" when the signed-in person is on the team list. */
  function briefing(kind) {
    const all = CO.rows(true); if (!all) return null;
    const t = CO.today(), tm = CO.addDays(t, 1), me = myDesigner();
    const open = all.filter((r) => r.open);
    const b = {
      kind, me, overdue: open.filter((r) => r.due === 'overdue'), today: open.filter((r) => r.due === 'today'), tomorrow: open.filter((r) => r.eta === tm),
      unassigned: open.filter((r) => !r.list.length), review: all.filter((r) => r.shared), delivered: all.filter((r) => r.done && r.ddate === t)
    };
    b.mine = me ? open.filter((r) => r.list.includes(me)) : [];
    b.actions = NB.myActions().filter((a) => !a.done);
    return b;
  }
  const istMins = () => { const o = CO.istParts(); return +o.hour * 60 + +o.minute; };
  const briefKind = () => { const m = istMins(); return m >= REMIND_AT.evening ? 'evening' : m >= REMIND_AT.morning ? 'morning' : null; };
  const BR = { dlg: document.getElementById('brief'), kind: 'morning' };
  dash.draw('brief-body', (el) => {
    el.replaceChildren(); const b = briefing(BR.kind); if (!b) return;
    const first = A.user && A.user.name ? A.user.name.split(' ')[0] : '';
    const hero = document.createElement('div'); hero.className = 'brief-hero';
    const sm = document.createElement('small'); sm.textContent = b.kind === 'morning' ? 'Morning briefing · 10:00 IST' : 'Evening wrap-up · 18:00 IST';
    const h = document.createElement('h2'); h.id = 'brief-title'; h.textContent = (b.kind === 'morning' ? 'Good morning' : 'Good evening') + (first ? ', ' + first : '');
    const p = document.createElement('p'); p.textContent = b.kind === 'morning' ? 'Review today\'s tasks, assignments and priorities.' : 'Review completed work, what is pending, delivery status and tomorrow\'s priorities.';
    hero.append(sm, h, p); el.append(hero);
    const st = document.createElement('div'); st.className = 'brief-stats';
    const stat = (n, l) => { const d = document.createElement('div'); const v = document.createElement('b'); v.textContent = CO.num(n); d.append(v, l); st.append(d); };
    stat(b.overdue.length, 'overdue'); stat(b.today.length, 'due today');
    if (b.kind === 'evening') { stat(CO.sumQty(b.delivered), 'delivered today'); stat(b.tomorrow.length, 'due tomorrow'); } else { stat(b.unassigned.length, 'unassigned'); stat(b.review.length, 'pending approval'); }
    el.append(st);
    const list = (title, rs, max) => {
      if (!rs.length) return;
      const box = document.createElement('div'); box.className = 'brief-list';
      const hh = document.createElement('h3'); hh.textContent = title + ' · ' + rs.length; box.append(hh);
      const ul = document.createElement('ul');
      rs.slice(0, max || 5).forEach((r) => { const li = document.createElement('li'); const a = document.createElement('span'); a.textContent = r.brand + ' · ' + CO.topicText(r); const z = document.createElement('span'); z.textContent = (r.list.join(', ') || 'Unassigned') + ' · ' + (r.eta ? CO.fmtDate(r.eta) : 'No ETA'); li.append(a, z); li.addEventListener('click', () => { BR.dlg.close(); document.dispatchEvent(new CustomEvent('co-open-task', { detail: r.uid })); }); ul.append(li); });
      box.append(ul); el.append(box);
    };
    if (b.me) { list('Your overdue work', b.mine.filter((r) => r.due === 'overdue')); list('Yours, due today', b.mine.filter((r) => r.due === 'today')); if (b.kind === 'evening') list('Yours, due tomorrow', b.mine.filter((r) => r.eta === CO.addDays(CO.today(), 1))); }
    if (b.actions.length) { const box = document.createElement('div'); box.className = 'brief-list'; const hh = document.createElement('h3'); hh.textContent = 'Your action items from notes · ' + b.actions.length; const ul = document.createElement('ul'); b.actions.slice(0, 6).forEach((a) => { const li = document.createElement('li'); const x = document.createElement('span'); x.textContent = a.text; const y = document.createElement('span'); y.textContent = a.note + (a.due ? ' · ' + CO.fmtDate(a.due) : ''); li.append(x, y); li.addEventListener('click', () => { BR.dlg.close(); dash.setParams({ tab: 'notes' }); NB.select(a.noteId); }); ul.append(li); }); box.append(hh, ul); el.append(box); }
    list('Team: overdue', b.overdue);
    if (b.kind === 'morning') list('Team: due today', b.today); else { list('Delivered today', b.delivered); list('Team: due tomorrow', b.tomorrow); }
  });
  function openBriefing(kind) { BR.kind = kind || briefKind() || 'morning'; dash.draw('brief-body'); if (BR.dlg.showModal && !BR.dlg.open) BR.dlg.showModal(); NT.markRead('brief-' + BR.kind + '-' + CO.today()); }
  document.getElementById('brief-close').addEventListener('click', () => BR.dlg.close());
  document.getElementById('brief-go').addEventListener('click', () => { BR.dlg.close(); CO.goTasks(BR.kind === 'morning' ? 'overdue' : 'open', myDesigner() ? { designer: myDesigner() } : {}); });
  /* Overview card: today's briefing, until dismissed. */
  dash.draw('brief-card', (el) => {
    const k = briefKind(), key = k && k + '-' + CO.today();
    el.replaceChildren();
    if (!k || A.mode !== 'auth' || !A.user || CO.status() !== 'ok' || LS.get('co.briefDismissed', '') === key) return;
    // After 2 pm the unopened morning briefing shrinks to one line, so the afternoon starts with the work.
    el.classList.toggle('compact', k === 'morning' && istMins() >= 14 * 60);
    const b = briefing(k); if (!b) return;
    const ico = document.createElement('span'); ico.className = 'bc-ico'; ico.append(svgIcon(k === 'morning' ? ICONS.sun : ICONS.moon));
    const tx = document.createElement('div'); const t = document.createElement('div'); t.className = 'bc-t'; t.textContent = k === 'morning' ? 'Your morning briefing is ready' : 'Your evening wrap-up is ready';
    const s2 = document.createElement('div'); s2.className = 'bc-s';
    const bits = k === 'morning' ? [[b.overdue.length, 'overdue'], [b.today.length, 'due today'], [b.unassigned.length, 'unassigned']] : [[CO.sumQty(b.delivered), 'delivered today'], [b.overdue.length, 'overdue'], [b.tomorrow.length, 'due tomorrow']];
    bits.forEach(([n, l], i) => { const x = document.createElement('b'); x.textContent = CO.num(n); s2.append(i ? ' · ' : '', x, ' ' + l); });
    if (b.me && b.mine.length) s2.append(' · ', Object.assign(document.createElement('b'), { textContent: CO.num(b.mine.length) }), ' with you');
    tx.append(t, s2);
    const act = document.createElement('div'); act.className = 'bc-act';
    const open = document.createElement('button'); open.type = 'button'; open.className = 'co-btn primary'; open.textContent = 'Open briefing'; open.addEventListener('click', () => openBriefing(k));
    const no = document.createElement('button'); no.type = 'button'; no.className = 'co-btn'; no.textContent = 'Dismiss'; no.addEventListener('click', () => { LS.set('co.briefDismissed', key); el.replaceChildren(); });
    act.append(open, no); el.append(ico, tx, act);
  });

  /* Notification centre: briefings, access requests, note reminders, action items, mentions. */
  /* ================= Messages: mentions, announcements, achievements (Nov 2026) =================
     People tag each other from the bell (Write), from any notification (Mention) and from What's New (Share). Admins
     can send an announcement to everyone; awards arrive as achievements. Kept by the web app (Notify tab). */
  const MSG = { items: [], at: 0, busy: false, people: null };
  MSG.load = async (force) => {
    if (A.mode !== 'auth' || !A.user || MSG.busy || (!force && Date.now() - MSG.at < 60000)) return;
    MSG.busy = true; try { const b = await callApi({ action: 'inbox' }, true); if (b.ok) { MSG.items = b.items || []; MSG.at = Date.now(); } } catch (e) { /* next time */ }
    MSG.busy = false; try { NT.arrivals(); } catch (e) { /* still starting */ } dash.draw('np-list'); syncControls();
  };
  setInterval(() => { if (document.visibilityState === 'visible') MSG.load(); }, 20000);
  const msgPeople = async () => { if (MSG.people) return MSG.people; try { const b = await post({ action: 'directory' }); MSG.people = (b.people || []).filter((x) => A.user && x.email !== A.user.email).sort((a, b2) => String(a.name || a.email).localeCompare(String(b2.name || b2.email))); } catch (e) { MSG.people = []; } return MSG.people; };
  // Where a message points: a page, an update in What's new, a task
  const msgGo = (ref) => {
    if (!ref || !ref.tab) return;
    if (ref.tab === 'studio') { if (window.CO_HOF) window.CO_HOF.open(); return; } // the Studio page is retired: open the Hall of Fame pop-up
    if (ref.tab === 'whatsnew' && ref.id) { dash.setParams({ tab: 'whatsnew' }); setTimeout(() => { try { wnPick(ref.id, true); } catch (e) { /* gone */ } }, 300); return; }
    if (ref.tab === 'tasks' && ref.id) { const r = (CO.rows(true) || []).find((x) => x.id === ref.id); if (r) { document.dispatchEvent(new CustomEvent('co-open-task', { detail: r.uid })); return; } }
    if (TABS.includes(ref.tab) && pageOk(ref.tab)) dash.setParams({ tab: ref.tab });
  };
  /* Compose: pick people (or everyone, Admins), write, send. ref: what it is about. */
  async function msgCompose(ref, preset) {
    let d = document.getElementById('msg-dlg');
    if (!d) { d = document.createElement('dialog'); d.id = 'msg-dlg'; d.className = 'co-dialog msg-dlg'; d.setAttribute('aria-label', 'Mention someone'); document.body.append(d); }
    const W = { to: new Set(preset || []), all: false, text: '', q: '' };
    const people = await msgPeople();
    const mk = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
    const paint = () => {
      d.replaceChildren();
      const h = mk('div', 'msg-h'); h.append(mk('h2', '', W.all ? 'Announcement to everyone' : 'Mention someone'));
      const x = mk('button', 'stu-x'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'; x.addEventListener('click', () => d.close()); h.append(x); d.append(h);
      if (ref && ref.title) { const r = mk('p', 'msg-ref'); r.append(mk('small', '', 'About'), mk('b', '', ref.title)); d.append(r); }
      if (isAdmin()) { const l = mk('label', 'sw msg-all'); const i = document.createElement('input'); i.type = 'checkbox'; i.checked = W.all; i.addEventListener('change', () => { W.all = i.checked; paint(); }); l.append(i, mk('span', 'sw-ui'), mk('span', '', 'Send to everyone as an announcement')); d.append(l); }
      if (!W.all) {
        const chips = mk('div', 'msg-chips');
        [...W.to].forEach((e) => { const p = people.find((y) => y.email === e); const c = mk('button', 'msg-chip'); c.type = 'button'; c.append(CO.av(p ? p.name : e), mk('span', '', '@' + (p && p.name ? p.name.split(' ')[0] : e)), mk('i', '', '×')); c.setAttribute('aria-label', 'Remove ' + (p ? p.name : e)); c.addEventListener('click', () => { W.to.delete(e); paint(); }); chips.append(c); });
        const q = mk('input', 'co-input msg-q'); q.placeholder = W.to.size ? 'Add someone else…' : 'Type a name to tag…'; q.value = W.q; q.setAttribute('aria-label', 'Tag people');
        const list = mk('div', 'msg-list');
        const fill = () => { list.replaceChildren(); const qq = W.q.trim().toLowerCase(); people.filter((p) => !W.to.has(p.email) && (!qq || (p.name + ' ' + p.email).toLowerCase().includes(qq))).slice(0, qq ? 8 : 6).forEach((p) => { const b = mk('button', 'msg-pick'); b.type = 'button'; b.append(CO.av(p.name || p.email), mk('span', '', p.name || p.email)); b.addEventListener('click', () => { W.to.add(p.email); W.q = ''; paint(); setTimeout(() => { const n = d.querySelector('.msg-q'); if (n) n.focus(); }, 0); }); list.append(b); }); };
        q.addEventListener('input', () => { W.q = q.value; fill(); });
        q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const f = list.querySelector('.msg-pick'); if (f) f.click(); } });
        chips.append(q); d.append(chips, list); fill();
      }
      const ta = mk('textarea', 'co-input msg-text'); ta.rows = 3; ta.maxLength = 400; ta.placeholder = W.all ? 'What should everyone know?' : 'Write a short note…'; ta.value = W.text; ta.addEventListener('input', () => { W.text = ta.value; }); d.append(ta);
      const f = mk('div', 'msg-f'); const cancel = mk('button', 'co-btn ghost', 'Cancel'); cancel.type = 'button'; cancel.addEventListener('click', () => d.close());
      const send = mk('button', 'co-btn primary', W.all ? 'Send to everyone' : 'Send'); send.type = 'button';
      send.addEventListener('click', async () => {
        if (!W.all && !W.to.size) { toast('Tag at least one person.', true); return; }
        if (!W.text.trim()) { toast('Write a message.', true); return; }
        send.disabled = true;
        try { await post({ action: 'notifySend', type: W.all ? 'announcement' : 'mention', to: [...W.to], text: W.text.trim(), ref: ref || null }); d.close(); toast(W.all ? 'Announcement sent to everyone' : 'Sent to ' + [...W.to].map((e) => { const p = people.find((y) => y.email === e); return p && p.name ? p.name.split(' ')[0] : e; }).join(', ')); MSG.load(true); }
        catch (e) { send.disabled = false; toast('Not sent: ' + e.message, true); }
      });
      f.append(cancel, send); d.append(f);
    };
    paint(); if (!d.open) d.showModal(); setTimeout(() => { const n = d.querySelector('.msg-q') || d.querySelector('.msg-text'); if (n) n.focus(); }, 30);
  }
  window.CO_msg = { compose: msgCompose, load: MSG.load, state: MSG };

  const NT = (() => {
    const panel = document.getElementById('np');
    let seen = []; try { seen = JSON.parse(LS.get('co.seen', '[]')) || []; } catch (e) { seen = []; }
    const save = () => LS.set('co.seen', JSON.stringify(seen.slice(-400)));
    const items = () => {
      if (A.mode !== 'auth' || !A.user) return [];
      const out = [], t = CO.today(), nowLocal = istNowKey();
      const k = briefKind();
      if (k === 'evening' || k === 'morning') out.push({ id: 'brief-morning-' + t, icon: 'sun', tone: 'lime', t: 'Morning briefing', s: REMIND_AT.label.morning + ' IST · today\'s tasks, assignments and priorities', go: () => openBriefing('morning') });
      if (k === 'evening') out.unshift({ id: 'brief-evening-' + t, icon: 'moon', tone: 'lime', t: 'Evening wrap-up', s: REMIND_AT.label.evening + ' IST · completed, pending and tomorrow', go: () => openBriefing('evening') });
      // Tasks: your own deadlines (or, for admins, the team totals), and new requirements nobody has picked up.
      const all = CO.status() === 'ok' ? CO.rows(true) : null;
      if (all) {
        const me = myDesigner(), tm = CO.addDays(t, 1);
        const openTask = (r) => () => document.dispatchEvent(new CustomEvent('co-open-task', { detail: r.uid }));
        if (me) {
          all.filter((r) => r.open && r.list.includes(me) && r.due === 'overdue').slice(0, 6).forEach((r) => out.push({ id: 'od-' + r.uid + '-' + t, icon: 'clock', tone: 'bad', t: 'Overdue: ' + r.brand + ' · ' + CO.topicText(r), s: (r.id || '') + ' · ' + CO.diffDays(r.eta, t) + 'd late · ' + r.stage, go: openTask(r) }));
          all.filter((r) => r.open && r.list.includes(me) && (r.eta === t || r.eta === tm)).slice(0, 6).forEach((r) => out.push({ id: 'due-' + r.uid + '-' + r.eta, icon: 'cal', tone: 'warn', t: (r.eta === t ? 'Due today: ' : 'Due tomorrow: ') + r.brand + ' · ' + CO.topicText(r), s: (r.id || '') + ' · ' + r.type + ' · ' + r.stage, go: openTask(r) }));
        }
        if (isOwner()) { // team-wide numbers are the Creative Head's, not everyone's
          const od = all.filter((r) => r.due === 'overdue').length, dt = all.filter((r) => r.due === 'today').length;
          if (od) out.push({ id: 'team-od-' + t + '-' + od, icon: 'clock', tone: 'bad', t: od + ' tasks overdue across the team', s: 'Oldest ' + Math.max(...all.filter((r) => r.due === 'overdue').map((r) => CO.diffDays(r.eta, t))) + ' days late', go: () => CO.goTasks('overdue', { designer: '' }) });
          if (dt) out.push({ id: 'team-dt-' + t + '-' + dt, icon: 'cal', tone: 'warn', t: dt + ' tasks due today', s: 'Across the team', go: () => CO.goTasks('today', { designer: '' }) });
        }
        const fresh = all.filter((r) => r.open && r.req && r.req >= CO.addDays(t, -1));
        if (fresh.length) { const un = fresh.filter((r) => !r.list.length).length; out.push({ id: 'new-' + t + '-' + fresh.length, icon: 'plus', tone: 'violet', t: fresh.length + ' new requirement' + (fresh.length === 1 ? '' : 's') + ' since yesterday', s: un ? un + ' not assigned yet' : 'All assigned', go: () => CO.goTasks('open', un ? { designer: '__none' } : {}) }); }
      }
      // Team updates from the activity log: task status and detail changes made by others, team list changes.
      FD.entries.forEach((e) => {
        const task = all && e.record ? all.find((r) => r.id === e.record) : null;
        const who = e.who.includes('@') ? e.who.split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Someone';
        const what = /^Task|^Sheet/.test(e.action) ? (e.field ? e.field + ': ' + (e.before || '(blank)') + ' → ' + (e.after || '(blank)') : e.action) : e.action + (e.field ? ' · ' + e.field : '');
        out.push({ id: 'fd-' + e.when + '-' + e.record + '-' + e.field, icon: /^Team/.test(e.action) ? 'user' : 'edit', tone: '', t: who + ' updated ' + (e.record || e.sheet || 'a record'), s: what.slice(0, 90) + ' · ' + agoText(e.when), go: task ? () => document.dispatchEvent(new CustomEvent('co-open-task', { detail: task.uid })) : () => dash.setParams({ tab: isOwner() ? 'access' : 'tasks' }) });
      });
      // Meetings starting within 15 minutes (connected Google Calendar).
      (CAL.events || []).forEach((ev) => { const m = (new Date(ev.start) - Date.now()) / 60000; if (m <= 15 && m > -5) out.unshift({ id: 'mtg-' + ev.id + '-' + ev.start, icon: 'video', tone: 'lime', t: (m > 0 ? 'Starts ' + untilText(ev.start) + ': ' : 'Now: ') + ev.title, s: fmtRange(ev.start, ev.end) + (ev.people.length ? ' · ' + ev.people.length + ' people' : ''), go: () => { if (ev.meet) window.open(ev.meet, '_blank', 'noopener'); else dash.setParams({ tab: 'today' }); } }); });
      // Open issues: only for the Creative Head, listed quietly (no dot, no sound, not counted as new).
      if (isOwner() && ISS.open) { const top = (ISS.list || []).filter((x) => x.status === 'Open')[0]; out.push({ quiet: true, id: 'iss-' + ISS.open + '-' + (top ? top.key + top.last : ''), icon: 'alert', tone: 'bad', t: ISS.open + (ISS.open === 1 ? ' open issue' : ' open issues'), s: top ? top.area + ': ' + top.title : 'See the Issues page', go: () => dash.setParams({ tab: 'issues' }) }); }
      if (isAdmin() && AX.pending) out.unshift({ id: 'access-' + AX.pending + '-' + t, icon: 'user', tone: 'violet', t: AX.pending + (AX.pending === 1 ? ' access request' : ' access requests') + ' waiting', s: 'Approve or reject on the Access page', go: () => dash.setParams({ tab: 'access' }) });
      NB.notes.forEach((n) => {
        if (n.reminder && n.reminder <= nowLocal && n.reminder.slice(0, 10) >= CO.addDays(t, -2) && (n.createdBy === A.user.email || (n.actions || []).some((a) => !a.done && a.email === A.user.email))) out.unshift({ id: 'rem-' + n.id + '-' + n.reminder, icon: 'bell', tone: 'bad', t: 'Reminder: ' + n.title, s: CO.istDateTime(n.reminder + ':00+05:30') + (n.followUps ? ' · ' + n.followUps.slice(0, 60) : ''), go: () => { dash.setParams({ tab: 'notes' }); NB.select(n.id); } });
        (n.actions || []).forEach((a) => { if (!a.done && a.email === A.user.email && (!a.due || a.due <= CO.addDays(t, 1))) out.push({ id: 'act-' + n.id + '-' + a.id + '-' + (a.due || ''), icon: 'check', tone: a.due && a.due < t ? 'bad' : '', t: /^as-/.test(a.id || '') ? (n.createdBy === A.user.email ? 'Your note: ' : (n.createdByName || n.createdBy).split(' ')[0] + ' assigned you: ') + n.title : a.text, s: /^as-/.test(a.id || '') ? 'Tick it off on the note when done' : 'Action item · ' + n.title + (a.due ? ' · due ' + CO.fmtDate(a.due) : ''), go: () => { dash.setParams({ tab: 'notes' }); NB.select(n.id); } }); });
        if (n.createdBy !== A.user.email && (n.mentions || []).some((m) => m.email === A.user.email) && n.updatedAt && Date.now() - new Date(n.updatedAt) < 3 * 864e5) out.push({ id: 'men-' + n.id + '-' + n.updatedAt, icon: 'at', tone: 'violet', t: (n.createdByName || n.createdBy) + ' mentioned you', s: n.title, go: () => { dash.setParams({ tab: 'notes' }); NB.select(n.id); } });
      });
      // Messages: mentions, announcements and achievements (newest first, last 30 days)
      MSG.items.filter((m) => !m.mine).forEach((m) => {
        const ty = m.type === 'announcement' ? ['mega', 'lime', 'Announcement from ' + m.fromName] : m.type === 'achievement' ? ['trophy', 'lime', 'Achievement'] : ['at', 'violet', m.fromName + ' mentioned you'];
        out.unshift({ id: 'msg-' + m.id, kind: m.type === 'mention' ? 'mention' : m.type, icon: ty[0], tone: ty[1], t: ty[2], s: m.text + (m.ref && m.ref.title ? ' · ' + m.ref.title : '') + ' · ' + agoText(m.at), at: m.at, go: () => msgGo(m.ref || (m.type === 'achievement' ? { tab: 'studio' } : null)), ref: m.ref });
      });
      out.forEach((i) => { if (!i.kind) i.kind = /^(rem|act|od|due|brief|mtg)-/.test(i.id) ? 'reminder' : /^men-/.test(i.id) ? 'mention' : 'task'; });
      return out;
    };
    const unread = () => items().filter((i) => !i.quiet && !seen.includes(i.id)).length;
    /* New arrivals: a soft sound for its type (if the person allowed sounds), the bell rings and a small card slides in.
       What was already there when the page opened stays quiet. */
    const PRIO = ['achievement', 'mention', 'announcement', 'reminder', 'task'];
    let heard = null; const fresh = new Set();
    // Every notification pops up at most once per device: shown ids are kept (co.popped), whatever happens next
    // (opened, dismissed with ×, faded out, page reloaded, or the inbox arriving after the first check).
    let popped = []; try { popped = JSON.parse(LS.get('co.popped', '[]')) || []; } catch (e) { popped = []; }
    const keepPopped = (ids) => { ids.forEach((id) => { if (!popped.includes(id)) popped.push(id); }); LS.set('co.popped', JSON.stringify(popped.slice(-600))); };
    const recent = (i) => !i.at || Date.now() - new Date(i.at).getTime() < 2 * 864e5; // older messages wait quietly in the bell
    const arrivals = () => {
      if (A.mode !== 'auth' || !A.user || CO.status() !== 'ok') return;
      const list = items().filter((i) => !i.quiet && !seen.includes(i.id));
      if (!heard) { heard = new Set(list.map((i) => i.id)); keepPopped(list.map((i) => i.id)); return; }
      const nu0 = list.filter((i) => !heard.has(i.id)); nu0.forEach((i) => heard.add(i.id));
      const nu = nu0.filter((i) => !popped.includes(i.id) && recent(i)); keepPopped(nu0.map((i) => i.id)); if (!nu.length) return;
      nu.forEach((i) => fresh.add(i.id));
      nu.sort((a, b) => PRIO.indexOf(a.kind) - PRIO.indexOf(b.kind));
      const top = nu[0];
      if (window.CO_SOUND) { if (!window.CO_SOUND.prefs().asked) setTimeout(() => window.CO_SOUND.ask('notify').then((ok) => { if (ok) window.CO_SOUND.play(top.kind); }), 600); else window.CO_SOUND.play(top.kind); }
      const bell = document.getElementById('btn-bell'); bell.classList.remove('ring'); void bell.offsetWidth; bell.classList.add('ring');
      pop(top, nu.length - 1);
      syncControls(); dash.draw('np-list');
    };
    function pop(i, more) {
      document.querySelectorAll('.np-pop').forEach((x) => x.remove());
      const c = document.createElement('div'); c.className = 'np-pop k-' + i.kind; c.setAttribute('role', 'status');
      const ic = document.createElement('span'); ic.className = 'np-ico ' + (i.tone || ''); ic.append(svgIcon(ICONS[i.icon] || ICONS.bell));
      const tx = document.createElement('div'); tx.className = 'np-pop-tx'; const a = document.createElement('b'); a.textContent = i.t; const z = document.createElement('span'); z.textContent = i.s; tx.append(a, z);
      if (more > 0) { const m = document.createElement('small'); m.textContent = '+' + more + ' more in the bell'; tx.append(m); }
      const go = document.createElement('button'); go.type = 'button'; go.className = 'co-btn sm primary'; go.textContent = 'Open'; go.addEventListener('click', () => { markRead(i.id); c.remove(); i.go(); });
      const x = document.createElement('button'); x.type = 'button'; x.className = 'np-pop-x'; x.setAttribute('aria-label', 'Dismiss'); x.textContent = '×'; x.addEventListener('click', () => { markRead(i.id); c.remove(); }); // dismissed = read
      c.append(ic, tx, go, x); document.body.append(c); requestAnimationFrame(() => c.classList.add('in'));
      let t = setTimeout(() => { c.classList.remove('in'); setTimeout(() => c.remove(), 400); }, 7000);
      c.addEventListener('mouseenter', () => clearTimeout(t)); c.addEventListener('mouseleave', () => { t = setTimeout(() => { c.classList.remove('in'); setTimeout(() => c.remove(), 400); }, 2500); });
    }
    const markRead = (id) => { if (!seen.includes(id)) { seen.push(id); save(); syncControls(); dash.draw('np-list'); } };
    dash.draw('np-list', (el) => {
      el.replaceChildren(); const list = items();
      if (!list.length) { const e = document.createElement('p'); e.className = 'np-empty'; e.textContent = 'You are all caught up.'; el.append(e); return; }
      list.forEach((i) => {
        const row = document.createElement('div'); row.className = 'np-row k-' + i.kind + (NT.fresh.has(i.id) ? ' fresh' : '');
        const b = document.createElement('button'); b.type = 'button'; b.className = 'np-item' + (i.quiet || seen.includes(i.id) ? '' : ' unread');
        const ic = document.createElement('span'); ic.className = 'np-ico ' + (i.tone || ''); ic.append(svgIcon(ICONS[i.icon] || ICONS.bell));
        const tx = document.createElement('span'); const a = document.createElement('div'); a.className = 'np-t'; a.textContent = i.t; const z = document.createElement('div'); z.className = 'np-s'; z.textContent = String(i.s || '').replace(/https?:\/\/(?:www\.)?([a-z0-9.-]+)\S*/gi, (m, h) => (/drive|docs\.google/.test(h) ? 'Drive link' : /figma/.test(h) ? 'Figma link' : /canva/.test(h) ? 'Canva link' : /youtu/.test(h) ? 'YouTube link' : h + ' link')); z.title = i.s || ''; tx.append(a, z);
        b.append(ic, tx); b.addEventListener('click', () => { markRead(i.id); close(); i.go(); });
        const m = document.createElement('button'); m.type = 'button'; m.className = 'np-men'; m.title = 'Mention someone about this'; m.setAttribute('aria-label', 'Mention someone about: ' + i.t); m.append(svgIcon(ICONS.at));
        m.addEventListener('click', (e) => { e.stopPropagation(); close(); msgCompose(i.ref || { tab: P.tab, title: i.t }); });
        row.append(b, m); el.append(row);
      });
    });
    const desk = document.getElementById('np-desktop'), mail = document.getElementById('np-email');
    // Desktop alerts are on by default (Nov 2026). Browsers only let a page ask for permission after a click, so ask on the first one.
    if (!LS.get('co.deskv2', '')) { LS.set('co.deskv2', '1'); LS.set('co.desktop', '1'); }
    if ('Notification' in window && Notification.permission === 'default' && LS.get('co.desktop', '') === '1') document.addEventListener('pointerdown', () => { try { Notification.requestPermission(); } catch (e) { /* old browser */ } }, { once: true });
    const privacy = document.getElementById('np-privacy');
    const close = () => { panel.hidden = true; document.getElementById('btn-bell').setAttribute('aria-expanded', 'false'); };
    const toggle = () => {
      if (!panel.hidden) return close();
      panel.hidden = false; document.getElementById('btn-bell').setAttribute('aria-expanded', 'true');
      desk.checked = LS.get('co.desktop', '') === '1' && 'Notification' in window && Notification.permission === 'granted';
      desk.disabled = !('Notification' in window);
      mail.checked = !A.user || A.user.reminders !== false;
      privacy.hidden = !PRS.on;
      fresh.clear(); MSG.load(true);
      const sp = document.getElementById('np-sound');
      if (sp && window.CO_SOUND) {
        const SP = window.CO_SOUND.prefs(); sp.replaceChildren();
        const d = document.createElement('details'); d.className = 'snd-det'; const sm = document.createElement('summary');
        sm.append(Object.assign(document.createElement('b'), { textContent: 'Sounds & music' }), Object.assign(document.createElement('span'), { textContent: (SP.notify ? 'Sounds on' : 'Sounds off') + ' · ' + (SP.music ? 'radio on' : 'radio off') }));
        const body = document.createElement('div'); d.append(sm, body); window.CO_SOUND.panel(body); body.querySelector('.snd-h').remove(); sp.append(d);
      }
      dash.draw('np-list');
    };
    document.addEventListener('click', (e) => { if (!panel.hidden && !panel.contains(e.target) && !e.target.closest('#btn-bell')) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) close(); });
    document.getElementById('np-write').addEventListener('click', () => { close(); msgCompose(null); });
    document.getElementById('np-read').addEventListener('click', () => { items().forEach((i) => { if (!seen.includes(i.id)) seen.push(i.id); }); save(); dash.draw('np-list'); syncControls(); });
    desk.addEventListener('change', async () => {
      if (!desk.checked) { LS.set('co.desktop', null); return; }
      const perm = await Notification.requestPermission();
      if (perm === 'granted') { LS.set('co.desktop', '1'); toast('Desktop alerts on: 10:00 and 18:00 IST, and note reminders, while the dashboard is open in a tab.'); }
      else { desk.checked = false; toast('Your browser blocked notifications for this site. Allow them in the site settings to turn this on.', true); }
    });
    mail.addEventListener('change', async () => {
      try { const r = await post({ action: 'prefs', reminders: mail.checked }); A.user.reminders = r.reminders; toast(mail.checked ? 'You will get the 10:00 and 18:00 IST briefings by email.' : 'Daily briefing emails turned off.'); }
      catch (err) { mail.checked = !mail.checked; toast('Not saved: ' + err.message + '. The web app may need the latest Code.gs.', true); }
    });
    /* Every 30 s: at 10:00 and 18:00 IST show the briefing (and a desktop alert); note reminders when due. */
    const alerted = new Set((LS.get('co.alerted', '') || '').split('|').filter(Boolean));
    const alertOnce = (id, title, body, onClick) => {
      if (alerted.has(id)) return false; alerted.add(id); LS.set('co.alerted', [...alerted].slice(-200).join('|'));
      if (LS.get('co.desktop', '') === '1' && 'Notification' in window && Notification.permission === 'granted') {
        try { const n = new Notification(title, { body, icon: 'assets/logo.svg', tag: id }); n.onclick = () => { window.focus(); onClick(); n.close(); }; } catch (e) { /* some browsers only allow this from a service worker */ }
      }
      return true;
    };
    const tick = () => {
      if (A.mode !== 'auth' || !A.user || CO.status() !== 'ok') return;
      const k = briefKind(), key = k && 'brief-' + k + '-' + CO.today();
      if (k && istMins() < REMIND_AT[k] + 180 && alertOnce(key, k === 'morning' ? 'Morning briefing' : 'Evening wrap-up', k === 'morning' ? 'Review today\'s tasks, assignments and priorities.' : 'Review completed work, pending tasks and tomorrow\'s priorities.', () => openBriefing(k))) {
        toast(k === 'morning' ? 'Good morning. Your 10:00 briefing is ready.' : 'Your 18:00 wrap-up is ready.');
        // never on top of something the person is working in (a task, a package, a person): the bell keeps it
        if (document.visibilityState === 'visible' && !document.querySelector('dialog[open]')) openBriefing(k);
      }
      items().filter((i) => /^(rem|mtg)-/.test(i.id)).forEach((i) => { if (alertOnce(i.id, i.t, i.s, i.go)) toast(i.t); });
      syncControls(); dash.draw('brief-card'); arrivals();
    };
    setInterval(tick, 30 * 1000);
    return { unread, markRead, toggle, close, tick, arrivals, fresh };
  })();
  function istNowKey() { const o = CO.istParts(); return o.year + '-' + o.month + '-' + o.day + 'T' + o.hour + ':' + o.minute; }

  /* ================= Notes: quick stickies =================
     One composer: write, @tag people (the note is shared with them), assign it to teammates (each gets a tick box and a
     bell notification), set a reminder (bell + email). Who can see a note follows from that: only you, the people tagged
     or assigned, or everyone. Your own notes are edited in place; assignees tick theirs off. Same data as before. */
  const NB = (() => {
    const $n = (id) => document.getElementById(id);
    const st = { notes: [], people: [], loaded: false, loading: false, q: '', f: LS.get('co.qnf', 'all'), editing: '', busy: false };
    const me = () => (A.user ? A.user.email : '');
    const mk = (tag, cls, txt) => { const x = document.createElement(tag); if (cls) x.className = cls; if (txt != null) x.textContent = txt; return x; };
    const norm = (x) => String(x || '').toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim();
    const nameOf2 = (email) => { const p = st.people.find((x) => x.email === email); return p && p.name ? p.name : (A.user && email === A.user.email ? A.user.name || email : email); };
    const first = (n) => String(n || '').split(' ')[0];
    /* People you can tag or assign: everyone with dashboard access, joined to their team-list name. */
    const people = () => {
      const users = st.people.map((p) => ({ name: p.name || '', email: p.email, local: norm(p.email.split('@')[0]) }));
      const used = new Set(), out = [];
      (S.team || []).filter((m) => m.status !== 'Inactive').forEach((m) => {
        const n = norm(m.name), f = n.split(' ')[0];
        const firsts = users.filter((u) => norm(u.name || u.local).split(' ')[0] === f);
        const u = users.find((x) => norm(x.name) === n || x.local === n) || (firsts.length === 1 ? firsts[0] : null);
        if (u && !used.has(u.email)) { used.add(u.email); out.push({ name: m.name, email: u.email }); }
      });
      users.forEach((u) => { if (!used.has(u.email)) out.push({ name: u.name || u.email, email: u.email }); });
      return out.filter((p) => p.email !== me()).sort((a, b) => a.name.localeCompare(b.name));
    };
    async function load(force) {
      if (A.mode !== 'auth' || !A.user || st.loading || (st.loaded && !force)) return;
      st.loading = true;
      try {
        const [n, d] = await Promise.all([callApi({ action: 'notes' }, true), st.people.length && !force ? Promise.resolve({ ok: true, people: st.people }) : callApi({ action: 'directory' }, true)]);
        if (n.ok) { st.notes = n.notes; st.loaded = true; }
        if (d.ok) st.people = d.people;
      } catch (e) {
        // background refreshes retry quietly; only someone looking at an empty Notes page is told, and it tries again by itself
        if (!(e instanceof AuthLost)) { if (!st.loaded && curTab() === 'notes') toast('Notes are taking a while to load. Trying again…'); setTimeout(() => { st.loading = false; load(true); }, 8000); }
      }
      st.at = Date.now();
      st.loading = false;
      if (!st.editing) dash.draw('qn-board');
      dash.draw('qn-tabs'); dash.draw('qn-filters'); dash.draw('qn-hero'); syncControls(); dash.draw('np-list');
      if (VIEW.id && !st.editing) drawView();
    }
    const open = () => { if (!$n('qn-new').firstChild) mountComposer(); if (!st.loaded || Date.now() - (st.at || 0) > 20000) load(st.loaded); };
    // Others' changes show up while Notes is open (every 30 s) and in the background (every 2 min).
    setInterval(() => { if (A.mode === 'auth' && A.user && !st.editing && !st.busy && document.visibilityState === 'visible' && curTab() === 'notes') load(true); }, 30 * 1000);
    setInterval(() => { if (A.mode === 'auth' && A.user && !st.editing && !st.busy && curTab() !== 'notes') load(true); }, 2 * 60 * 1000);

    /* ---- reading a note ---- */
    const isAssign = (a) => /^as-/.test(a.id || '');
    const assignees = (n) => (n.actions || []).filter(isAssign);
    const kindOf = (n) => (n.createdBy === me() ? 'mine' : assignees(n).some((a) => a.email === me()) ? 'assigned' : n.viaAdmin ? 'team' : 'shared');
    const textOf = (n) => [n.title && n.title !== 'Untitled note' ? n.title : '', n.body || ''].filter(Boolean).join('\n');
    const istStamp = (d) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 16);
    const remindText = (r) => { if (!r) return ''; const d = r.slice(0, 10), t = CO.today(); const hm = new Date('2000-01-01T' + r.slice(11, 16)).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); return (d === t ? 'Today' : d === CO.addDays(t, 1) ? 'Tomorrow' : CO.fmtDate(d)) + ', ' + hm; };
    const visText = (n) => {
      if (n.visibility === 'team') return 'Everyone';
      const who = new Set(); (n.mentions || []).forEach((m) => m.email && who.add(m.email)); assignees(n).forEach((a) => a.email && who.add(a.email)); (n.sharedWith || []).forEach((e) => who.add(e));
      who.delete(n.createdBy);
      if (n.visibility !== 'people' || !who.size) return 'Only ' + (n.createdBy === me() ? 'you' : first(nameOf2(n.createdBy))) + ' and Admins';
      const names = [...who].map((e) => (e === me() ? 'you' : first(nameOf2(e))));
      return (n.createdBy === me() ? 'You, ' : first(nameOf2(n.createdBy)) + ', ') + (names.length > 2 ? names.slice(0, 2).join(', ') + ' +' + (names.length - 2) : names.join(' and '));
    };
    const ago = (iso) => { if (!iso) return ''; const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : CO.fmtDate(new Date(new Date(iso).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10)); };

    /* ---- look and feel: colours, stickers, rich text ---- */
    // Neutral, editorial palette (keys unchanged so existing notes keep their colour)
    const COLOURS = [['paper', 'White'], ['lemon', 'Lime'], ['mint', 'Sage'], ['sand', 'Stone'], ['sky', 'Blue'], ['peach', 'Orange'], ['pink', 'Graphite'], ['lilac', 'Ink']];
    const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Motion (springs) and Anime.js (path drawing), loaded from jsdelivr; the browser's own animations if they are missing.
    const enter = (el, i) => { if (REDUCE) return; const M = window.Motion; if (M && M.animate) { el.style.opacity = '0'; M.animate(el, { opacity: [0, 1], y: [16, 0], scale: [0.97, 1] }, { type: 'spring', stiffness: 260, damping: 22, delay: i * 0.035 }); } else if (el.animate) el.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: i * 35, easing: 'cubic-bezier(.2,.9,.3,1.1)', fill: 'backwards' }); };
    const drawOn = (svg) => { if (REDUCE || !window.anime) return; const ps = svg.querySelectorAll('path'); ps.forEach((p) => { try { const L = p.getTotalLength(); p.style.strokeDasharray = L; p.style.strokeDashoffset = L; } catch (e) { /* not rendered yet */ } }); window.anime({ targets: ps, strokeDashoffset: [window.anime.setDashoffset, 0], easing: 'easeInOutSine', duration: 900, delay: window.anime.stagger(120) }); };
    const press = (el) => { if (REDUCE) return; const M = window.Motion; if (M && M.animate) M.animate(el, { scale: [1, 0.94, 1] }, { type: 'spring', stiffness: 500, damping: 15 }); };
    // Geometric icon stickers and status labels (no faces). "a" = subtle motion: spin, pulse, nudge, float, none.
    // Tags: one pill shape for priority, category and status (icon + bold label, dark outline), width from the text.
    const TAG_IC = {
      dot: (c) => '<circle cx="15" cy="16" r="4.5" fill="' + c + '"/>',
      flame: (c) => '<path d="M15 7c1 3.5 5 5 5 9.5a5 5 0 0 1-10 0c0-2 1-3.2 2.3-4.3.2 1.4.9 2.3 2 2.6-.6-2.7.2-5.3.7-7.8z" fill="' + c + '"/>',
      bang: (c) => '<circle cx="15" cy="16" r="7" fill="' + c + '"/><path d="M15 12v5M15 19.6v.4" stroke="#141414" stroke-width="2.2" stroke-linecap="round"/>',
      star: (c) => '<path d="M15 8.5l2.2 4.6 5 .6-3.7 3.4 1 5-4.5-2.5-4.5 2.5 1-5-3.7-3.4 5-.6z" fill="' + c + '"/>',
      house: (c) => '<path d="M9.5 16.5L15 11l5.5 5.5V22h-11z" fill="' + c + '"/>',
      globe: (c) => '<circle cx="15" cy="16" r="6" fill="none" stroke="' + c + '" stroke-width="2"/><path d="M9 16h12M15 10c2 2 2 10 0 12M15 10c-2 2-2 10 0 12" fill="none" stroke="' + c + '" stroke-width="1.6"/>',
      group: (c) => '<circle cx="12.5" cy="13.5" r="2.6" fill="' + c + '"/><circle cx="18.5" cy="13.5" r="2.6" fill="' + c + '"/><path d="M8 21.5a4.5 4.5 0 0 1 9 0zM14 21.5a4.5 4.5 0 0 1 9 0z" fill="' + c + '"/>',
      eye: (c) => '<path d="M8 16s3-5 7-5 7 5 7 5-3 5-7 5-7-5-7-5z" fill="none" stroke="' + c + '" stroke-width="2"/><circle cx="15" cy="16" r="2.2" fill="' + c + '"/>',
      pause: (c) => '<rect x="11" y="11" width="2.8" height="10" rx="1" fill="' + c + '"/><rect x="16.2" y="11" width="2.8" height="10" rx="1" fill="' + c + '"/>',
      stop: (c) => '<circle cx="15" cy="16" r="6.5" fill="none" stroke="' + c + '" stroke-width="2.2"/><path d="M10.5 20.5l9-9" stroke="' + c + '" stroke-width="2.2"/>',
      check: (c) => '<path d="M10 16.5l3.3 3.3L20 12.5" fill="none" stroke="' + c + '" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
      q: (c) => '<path d="M12.2 13.3a2.9 2.9 0 1 1 4.3 2.5c-.9.5-1.4 1.1-1.4 2.1" fill="none" stroke="' + c + '" stroke-width="2.2" stroke-linecap="round"/><circle cx="15.1" cy="21" r="1.2" fill="' + c + '"/>',
      pen: (c) => '<path d="M10 21l1-4 7-7 3 3-7 7z" fill="' + c + '"/>',
      spark: (c) => '<path d="M15 9c.8 4 2 5.2 6 7-4 1.8-5.2 3-6 7-.8-4-2-5.2-6-7 4-1.8 5.2-3 6-7z" fill="' + c + '"/>'
    };
    const T = (txt, bg, fg, ic, dashed) => { const w = Math.round(34 + txt.length * 8.6); return '<svg viewBox="0 0 ' + w + ' 32"><rect x="1.5" y="1.5" width="' + (w - 3) + '" height="29" rx="14.5" fill="' + bg + '" stroke="#141414" stroke-width="2"' + (dashed ? ' stroke-dasharray="4 3"' : '') + '/>' + (TAG_IC[ic] || TAG_IC.dot)(fg) + '<text x="' + (25 + (w - 31) / 2) + '" y="20.6" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-weight="800" font-size="12.5" letter-spacing=".3" fill="' + fg + '">' + txt + '</text></svg>'; };
    const L = (txt, bg, fg) => '<svg viewBox="0 0 84 32"><rect x="1.5" y="1.5" width="81" height="29" rx="14.5" fill="' + bg + '" stroke="#141414" stroke-width="2"/><text x="42" y="21" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-weight="700" font-size="13" fill="' + fg + '">' + txt + '</text></svg>';
    const STK = {
      flower: ['Asterisk', 'spin', '<svg viewBox="0 0 48 48"><rect x="3" y="3" width="42" height="42" rx="11" fill="#ddff00" stroke="#141414" stroke-width="2"/><path d="M24 11v26M11 24h26M15 15l18 18M33 15L15 33" stroke="#141414" stroke-width="5" stroke-linecap="round"/></svg>'],
      star: ['Burst', 'spin', '<svg viewBox="0 0 48 48"><path d="M24 2l4.3 9.6 10.2-3.4-3.4 10.2L44.7 22.7 35.1 27l3.4 10.2-10.2-3.4L24 43.4l-4.3-9.6-10.2 3.4 3.4-10.2L3.3 22.7l9.6-4.3L9.5 8.2l10.2 3.4z" fill="#ff6b2c" stroke="#141414" stroke-width="2" stroke-linejoin="round"/></svg>'],
      rocket: ['Ship it', 'nudge', '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" fill="#ddff00" stroke="#141414" stroke-width="2"/><path d="M16 32L32 16M19 16h13v13" fill="none" stroke="#141414" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'],
      check: ['Approved', 'none', '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" fill="#141414"/><path d="M14 24.5l7 7 13-15" fill="none" stroke="#ddff00" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>'],
      bolt: ['Quick', 'pulse', '<svg viewBox="0 0 48 48"><rect x="3" y="3" width="42" height="42" rx="11" fill="#2f6bff" stroke="#141414" stroke-width="2"/><path d="M27 9L14 27h10l-3 12 13-18H24z" fill="#fff" stroke="#141414" stroke-width="1.5" stroke-linejoin="round"/></svg>'],
      heart: ['+1', 'pulse', '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" fill="#2f6bff" stroke="#141414" stroke-width="2"/><text x="24" y="30.5" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-weight="800" font-size="17" fill="#fff">+1</text></svg>'],
      sparkle: ['Spark', 'pulse', '<svg viewBox="0 0 48 48"><path d="M24 3c2 11 5 15 18 21-13 6-16 10-18 21-2-11-5-15-18-21 13-6 16-10 18-21z" fill="#fff" stroke="#141414" stroke-width="2" stroke-linejoin="round"/></svg>'],
      eyes: ['Look here', 'nudge', '<svg viewBox="0 0 48 48"><path d="M10 6l28 15-12 3.5 8 14-5.5 3-8-14L12 37z" fill="#fff" stroke="#141414" stroke-width="2.5" stroke-linejoin="round"/></svg>'],
      bulb: ['Idea', 'none', '<svg viewBox="0 0 48 48"><rect x="3" y="3" width="42" height="42" rx="11" fill="#fff" stroke="#141414" stroke-width="2"/><path d="M24 11a9 9 0 0 0-5 16.5V31h10v-3.5A9 9 0 0 0 24 11zM20 35h8" fill="#ddff00" stroke="#141414" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round"/></svg>'],
      coffee: ['Break', 'none', '<svg viewBox="0 0 48 48"><rect x="3" y="3" width="42" height="42" rx="11" fill="#e9e7e1" stroke="#141414" stroke-width="2"/><path d="M13 18h18v8a8 8 0 0 1-8 8h-2a8 8 0 0 1-8-8zM31 21h3a3.5 3.5 0 0 1 0 7h-3" fill="none" stroke="#141414" stroke-width="2.4" stroke-linejoin="round"/></svg>'],
      sun: ['Ring', 'spin', '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="19" fill="none" stroke="#2f6bff" stroke-width="7" stroke-dasharray="70 50" stroke-linecap="round"/><circle cx="24" cy="24" r="8" fill="#141414"/></svg>'],
      pin: ['Pin', 'none', '<svg viewBox="0 0 48 48"><path d="M18 5h12l-2 12 6 7H14l6-7zM24 24v19" fill="#141414" stroke="#141414" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/></svg>'],
      // priority
      p0: ['Priority P0', 'pulse', T('P0', '#ff4d2e', '#ffffff', 'flame'), 'Priority'],
      p1: ['Priority P1', 'none', T('P1', '#ff8a3d', '#141414', 'flame'), 'Priority'],
      p2: ['Priority P2', 'none', T('P2', '#ddff00', '#141414', 'dot'), 'Priority'],
      p3: ['Priority P3', 'none', T('P3', '#e9e7e1', '#141414', 'dot'), 'Priority'],
      // category
      internal: ['Internal', 'none', T('INTERNAL', '#6f50f0', '#ffffff', 'house'), 'Category'],
      external: ['External', 'none', T('EXTERNAL', '#2f6bff', '#ffffff', 'globe'), 'Category'],
      vas: ['VAS Group', 'none', T('VAS GROUP', '#141414', '#ddff00', 'group'), 'Category'],
      client: ['Client', 'none', T('CLIENT', '#f6efe0', '#141414', 'star'), 'Category'],
      // status
      fire: ['Urgent', 'pulse', T('URGENT', '#ff6b2c', '#141414', 'flame'), 'Status'],
      important: ['Important', 'nudge', T('IMPORTANT', '#ffd84d', '#141414', 'bang'), 'Status'],
      wow: ['New', 'shine', T('NEW', '#ddff00', '#141414', 'spark'), 'Status'],
      tbd: ['TBD', 'none', T('TBD', '#ffffff', '#141414', 'q', true), 'Status'],
      review: ['In review', 'none', T('IN REVIEW', '#e6defe', '#3d2a9c', 'eye'), 'Status'],
      hold: ['On hold', 'none', T('ON HOLD', '#d9dbe0', '#141414', 'pause'), 'Status'],
      blocked: ['Blocked', 'none', T('BLOCKED', '#2a2a2e', '#ff8a3d', 'stop'), 'Status'],
      approved: ['Approved', 'none', T('APPROVED', '#3ddc97', '#0d2018', 'check'), 'Status'],
      nice: ['Done', 'none', T('DONE', '#141414', '#ddff00', 'check'), 'Status'],
      cloud: ['Draft', 'none', T('DRAFT', '#e9e7e1', '#141414', 'pen'), 'Status']
    };
    const stickerEl = (k, cls) => { const d = STK[k]; if (!d) return null; const s = mk('span', 'stk stk-' + d[1] + (/^<svg viewBox="0 0 \d+ 32"/.test(d[2]) ? ' stk-label' : '') + (cls ? ' ' + cls : '')); s.innerHTML = d[2]; s.title = d[0]; s.setAttribute('role', 'img'); s.setAttribute('aria-label', d[0] + ' sticker'); return s; };
    // ==highlight== and **bold**, @people and #tags shown as soft pills
    const rich = (txt) => {
      const frag = document.createDocumentFragment();
      String(txt).split(/(==[^=\n]{1,300}==|\*\*[^*\n]{1,300}\*\*|@[A-Z][\w.]*(?: [A-Z][\w.]*)?|#[\p{L}\p{N}_-]{1,30})/gu).forEach((s) => {
        if (/^==.*==$/.test(s)) frag.append(mk('mark', 'qn-hl', s.slice(2, -2)));
        else if (/^\*\*.*\*\*$/.test(s)) frag.append(mk('b', '', s.slice(2, -2)));
        else if (/^@/.test(s)) frag.append(mk('span', 'qn-tag', s));
        else if (/^#/.test(s)) frag.append(mk('span', 'qn-ht t' + tagHue(s.slice(1)), s));
        else if (s) frag.append(document.createTextNode(s));
      });
      return frag;
    };
    const tagHue = (t) => { let h = 0; for (const c of String(t).toLowerCase()) h = (h * 31 + c.charCodeAt(0)) % 8; return h; };
    const hashtags = (txt) => [...new Set((String(txt).match(/#[\p{L}\p{N}_-]{1,30}/gu) || []).map((x) => x.slice(1).toLowerCase()))].slice(0, 15);
    const sizeText = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
    const fileKind = (t) => (/^image\//.test(t) ? 'img' : t === 'application/pdf' ? 'pdf' : /^video\//.test(t) ? 'video' : /^audio\//.test(t) ? 'audio' : /sheet|excel|csv/.test(t) ? 'sheet' : /presentation|powerpoint/.test(t) ? 'slides' : /word|document|text/.test(t) ? 'doc' : 'file');
    const FILE_ICON = { pdf: 'PDF', video: 'VID', audio: 'AUD', sheet: 'XLS', slides: 'PPT', doc: 'DOC', file: 'FILE', img: 'IMG' };
    const sparkle = (el) => {
      if (REDUCE || !el || !el.animate) return; const r = el.getBoundingClientRect();
      for (let i = 0; i < 10; i++) { const d = mk('i', 'qn-spark'); d.style.left = (r.left + r.width / 2) + 'px'; d.style.top = (r.top + r.height / 2) + 'px'; d.style.background = ['#ffd43b', '#ff8fab', '#b8a4ff', '#7ee2a8', '#8ec5ff'][i % 5]; document.body.append(d); const a = (i / 10) * Math.PI * 2, dist = 36 + Math.random() * 30; d.animate([{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(a) * dist}px), calc(-50% + ${Math.sin(a) * dist}px)) scale(.2)`, opacity: 0 }], { duration: 650, easing: 'cubic-bezier(.2,.8,.2,1)' }).onfinish = () => d.remove(); }
    };

    /* ---- files: upload (paste, drop or pick), cached previews, a preview dialog ---- */
    const FILES = new Map(); // id -> { url, type, name } (object URLs, this session only)
    const b64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('The file could not be read.')); r.readAsDataURL(blob); });
    async function shrink(file) {
      // Large photos are resized (longest side 2400 px) so they upload fast; SVG, GIF and small images are kept as they are.
      if (!/^image\/(png|jpe?g|webp)$/.test(file.type) || file.size < 1.5 * 1048576) return file;
      try { const bmp = await createImageBitmap(file); const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height)); const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); const out = await new Promise((r) => c.toBlob(r, file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.86)); return out && out.size < file.size ? new File([out], file.name, { type: out.type }) : file; } catch (e) { return file; }
    }
    async function upload(file) {
      if (file.size > 10 * 1048576) throw new Error(file.name + ' is over 10 MB.');
      const f2 = await shrink(file); const type = f2.type || 'application/octet-stream';
      const r = await callApi({ action: 'noteFileUpload', name: file.name, type, data: await b64(f2) });
      if (!r.ok) throw new Error(r.error || 'Upload failed');
      FILES.set(r.file.id, { url: URL.createObjectURL(f2), type, name: r.file.name });
      return r.file;
    }
    async function fileUrl(f) {
      if (FILES.has(f.id)) return FILES.get(f.id).url;
      const r = await callApi({ action: 'noteFile', id: f.id }, true); if (!r.ok) throw new Error(r.error || 'File not available');
      const bin = atob(r.data), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([u8], { type: r.type })); FILES.set(f.id, { url, type: r.type, name: r.name }); return url;
    }
    const fdlg = $n('qn-file-dlg');
    async function preview(f) {
      $n('qn-file-t').textContent = f.name; const body = $n('qn-file-body'); body.replaceChildren(mk('p', 'co-note', 'Opening…')); const dl = $n('qn-file-dl'); dl.removeAttribute('href');
      if (!fdlg.open) fdlg.showModal();
      try {
        const url = await fileUrl(f), k = fileKind(f.type); dl.href = url; dl.download = f.name; body.replaceChildren();
        if (k === 'img') { const i = mk('img', 'qn-pv-img'); i.src = url; i.alt = f.name; body.append(i); }
        else if (k === 'pdf') { const fr = mk('iframe', 'qn-pv-pdf'); fr.src = url; fr.title = f.name; body.append(fr); }
        else if (k === 'video') { const v = mk('video', 'qn-pv-img'); v.src = url; v.controls = true; body.append(v); }
        else if (k === 'audio') { const v = mk('audio'); v.src = url; v.controls = true; body.append(v); }
        else if (/^text\//.test(f.type)) { const t = await (await fetch(url)).text(); body.append(mk('pre', 'qn-pv-txt', t.slice(0, 200000))); }
        else { const box = mk('div', 'qn-pv-none'); box.append(mk('b', 'qn-fi k-' + k, FILE_ICON[k]), mk('p', '', f.name + ' · ' + sizeText(f.size)), mk('p', 'co-note', 'No preview for this kind of file. Download it to open it.')); body.append(box); }
      } catch (e) { body.replaceChildren(mk('p', 'co-note bad', e.message)); }
    }
    $n('qn-file-x').addEventListener('click', () => fdlg.close());
    // A file tile: a lazily loaded thumbnail for images, an icon for everything else.
    const thumbIO = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => { if (!e.isIntersecting) return; thumbIO.unobserve(e.target); const f = e.target._f; fileUrl(f).then((u) => { e.target.style.backgroundImage = 'url("' + u + '")'; e.target.classList.add('ld'); }).catch(() => e.target.classList.add('err')); }), { rootMargin: '200px' }) : null;
    function fileTile(f, onRemove) {
      const k = fileKind(f.type), t = mk('button', 'qn-file k-' + k); t.type = 'button'; t.title = f.name + ' · ' + sizeText(f.size); t.setAttribute('aria-label', 'Open ' + f.name);
      if (k === 'img') { const th = mk('span', 'qn-thumb'); th._f = f; if (FILES.has(f.id)) { th.style.backgroundImage = 'url("' + FILES.get(f.id).url + '")'; th.classList.add('ld'); } else if (thumbIO) thumbIO.observe(th); t.append(th); }
      else t.append(mk('b', 'qn-fi k-' + k, FILE_ICON[k]));
      t.append(mk('span', 'qn-fn', f.name));
      t.addEventListener('click', (e) => { e.stopPropagation(); preview(f); });
      if (onRemove) { const x = mk('span', 'qn-fx', '×'); x.setAttribute('role', 'button'); x.setAttribute('aria-label', 'Remove ' + f.name); x.tabIndex = 0; x.addEventListener('click', (e) => { e.stopPropagation(); onRemove(); }); t.append(x); }
      return t;
    }

    /* ---- doodles: a drawing pad (pens, highlighter, eraser by undo), saved as smooth SVG paths ---- */
    const PENS = [['#1e1e1e', 'Ink'], ['#6f50f0', 'Violet'], ['#2f6bff', 'Blue'], ['#ff5d8f', 'Pink'], ['#22a06b', 'Green'], ['#ff9b54', 'Orange']];
    const pad = { strokes: [], cur: null, pen: PENS[0][0], w: 4, hl: false, done: null };
    const cv = $n('qn-pad'), ctx2 = cv.getContext('2d'), ddlg = $n('qn-doodle-dlg');
    const pathOf = (pts) => { if (!pts.length) return ''; let d = 'M' + pts[0][0] + ' ' + pts[0][1]; for (let i = 1; i < pts.length - 1; i++) { const mx = ((pts[i][0] + pts[i + 1][0]) / 2).toFixed(1), my = ((pts[i][1] + pts[i + 1][1]) / 2).toFixed(1); d += ' Q' + pts[i][0] + ' ' + pts[i][1] + ' ' + mx + ' ' + my; } const l = pts[pts.length - 1]; d += ' L' + l[0] + ' ' + l[1]; return d; };
    const redraw = () => { ctx2.clearRect(0, 0, cv.width, cv.height); pad.strokes.concat(pad.cur ? [pad.cur] : []).forEach((s) => { const p = new Path2D(s.d || pathOf(s.pts)); ctx2.lineCap = 'round'; ctx2.lineJoin = 'round'; ctx2.strokeStyle = s.c; ctx2.globalAlpha = s.hl ? 0.35 : 1; ctx2.lineWidth = s.w * 2; ctx2.stroke(p); }); ctx2.globalAlpha = 1; };
    const ptOf = (e) => { const r = cv.getBoundingClientRect(); return [Math.round((e.clientX - r.left) / r.width * 600 * 10) / 10, Math.round((e.clientY - r.top) / r.height * 360 * 10) / 10]; };
    ctx2.setTransform(2, 0, 0, 2, 0, 0);
    cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); pad.cur = { c: pad.pen, w: pad.hl ? 10 : pad.w, hl: pad.hl, pts: [ptOf(e)] }; redraw(); });
    cv.addEventListener('pointermove', (e) => { if (!pad.cur) return; const p = ptOf(e), l = pad.cur.pts[pad.cur.pts.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) > 1.5) { pad.cur.pts.push(p); redraw(); } });
    const end = () => { if (!pad.cur) return; if (pad.cur.pts.length === 1) pad.cur.pts.push([pad.cur.pts[0][0] + 0.1, pad.cur.pts[0][1]]); pad.strokes.push({ c: pad.cur.c, w: pad.cur.w, hl: pad.cur.hl, d: pathOf(pad.cur.pts) }); pad.cur = null; redraw(); };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    function padTools() {
      const t = $n('qn-pad-tools'); t.replaceChildren();
      PENS.forEach(([c, l]) => { const b = mk('button', 'qn-pen' + (pad.pen === c && !pad.hl ? ' on' : '')); b.type = 'button'; b.style.setProperty('--c', c); b.title = l; b.setAttribute('aria-label', l + ' pen'); b.addEventListener('click', () => { pad.pen = c; pad.hl = false; padTools(); }); t.append(b); });
      const hl = mk('button', 'qn-tool' + (pad.hl ? ' on' : ''), 'Highlighter'); hl.type = 'button'; hl.addEventListener('click', () => { pad.hl = !pad.hl; if (pad.hl && pad.pen === '#1e1e1e') pad.pen = '#ffd43b'; padTools(); }); t.append(hl);
      [[2, 'Fine'], [4, 'Medium'], [8, 'Bold']].forEach(([w, l]) => { const b = mk('button', 'qn-tool' + (pad.w === w ? ' on' : ''), l); b.type = 'button'; b.addEventListener('click', () => { pad.w = w; padTools(); }); t.append(b); });
      const u = mk('button', 'qn-tool', 'Undo'); u.type = 'button'; u.addEventListener('click', () => { pad.strokes.pop(); redraw(); }); t.append(u);
    }
    function openPad(doodle, done) { pad.strokes = doodle ? doodle.strokes.slice() : []; pad.done = done; padTools(); redraw(); ddlg.showModal(); }
    $n('qn-pad-clear').addEventListener('click', () => { pad.strokes = []; redraw(); });
    $n('qn-pad-cancel').addEventListener('click', () => ddlg.close());
    $n('qn-pad-save').addEventListener('click', () => { const d = pad.strokes.length ? { w: 600, h: 360, strokes: pad.strokes.slice() } : null; ddlg.close(); if (pad.done) pad.done(d); });
    document.addEventListener('keydown', (e) => { if (ddlg.open && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); pad.strokes.pop(); redraw(); } });
    const doodleSvg = (d) => { const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 ' + d.w + ' ' + d.h); s.setAttribute('class', 'qn-doodle'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', 'Doodle'); d.strokes.forEach((st2) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', st2.d); p.setAttribute('stroke', st2.c); p.setAttribute('stroke-width', st2.w); p.setAttribute('fill', 'none'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round'); if (st2.hl) p.setAttribute('opacity', '0.35'); s.append(p); }); return s; };

    /* ---- drafts: what you are writing is kept in this browser until it is saved, so nothing is lost on a refresh ---- */
    const draftKey = (id) => 'co.qn.draft.' + me() + '.' + (id || 'new');
    const draftGet = (id) => { try { return JSON.parse(localStorage.getItem(draftKey(id)) || 'null'); } catch (e) { return null; } };
    const draftSet = (id, v) => { try { if (v) localStorage.setItem(draftKey(id), JSON.stringify(v)); else localStorage.removeItem(draftKey(id)); } catch (e) { /* storage full or blocked */ } };

    /* ---- the composer (new note and editing) ---- */
    function editor(n, done) {
      const f = mk('form', 'qn-ed'); f.autocomplete = 'off';
      const dr = draftGet(n && n.id);
      const S2 = { assign: n ? assignees(n).map((a) => ({ name: a.assignee || nameOf2(a.email), email: a.email, done: a.done, id: a.id, doneBy: a.doneBy, doneAt: a.doneAt })) : [], reminder: n ? n.reminder || '' : '', team: n ? n.visibility === 'team' : false,
        colour: n ? n.colour || '' : 'paper', stickers: n ? (n.stickers || []).slice() : [], files: n ? (n.files || []).slice() : [], doodle: n ? n.doodle || null : null, uploading: 0 };
      if (dr && (!n || dr.from === n.updatedAt)) Object.assign(S2, dr.s);
      f.classList.add('c-' + (S2.colour || 'paper'));
      const ta = mk('textarea', 'qn-ta'); ta.rows = n ? 4 : 2; ta.maxLength = 45000; ta.placeholder = 'Write a note… first line is the title · @ to tag · #tag · ==highlight== · paste or drop files'; ta.setAttribute('aria-label', 'Note'); ta.value = dr && (!n || dr.from === n.updatedAt) ? dr.text : n ? textOf(n) : '';
      const pop = mk('div', 'qn-pop'); pop.hidden = true; pop.setAttribute('role', 'listbox');
      const field = mk('div', 'qn-field'); field.append(ta, pop);
      const colours = mk('div', 'qn-colours'); colours.setAttribute('role', 'radiogroup'); colours.setAttribute('aria-label', 'Note colour');
      COLOURS.forEach(([k, l]) => { const b = mk('button', 'qn-cdot c-' + k); b.type = 'button'; b.setAttribute('role', 'radio'); b.title = l; b.setAttribute('aria-label', l); b.addEventListener('click', () => { S2.colour = k; paint(); }); colours.append(b); });
      const tools = mk('div', 'qn-tools');
      const tool = (label, svg, fn, key) => { const b = mk('button', 'qn-tb'); b.type = 'button'; b.title = label + (key ? ' (' + key + ')' : ''); b.setAttribute('aria-label', label); b.innerHTML = svg; b.addEventListener('click', fn); tools.append(b); return b; };
      const wrap = (a, z) => { const s0 = ta.selectionStart, e0 = ta.selectionEnd, v = ta.value, sel2 = v.slice(s0, e0) || 'text'; ta.value = v.slice(0, s0) + a + sel2 + z + v.slice(e0); ta.focus(); ta.setSelectionRange(s0 + a.length, s0 + a.length + sel2.length); ta.dispatchEvent(new Event('input')); };
      tool('Highlight', '<svg viewBox="0 0 24 24"><path d="M14 4l6 6-8.5 8.5H6v-5.5z"/><path d="M3 21h8" stroke-width="3" stroke="#ffd43b"/></svg>', () => wrap('==', '=='), 'Ctrl+Shift+H');
      tool('Bold', '<svg viewBox="0 0 24 24"><path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/></svg>', () => wrap('**', '**'), 'Ctrl+B');
      tool('Add a #tag', '<svg viewBox="0 0 24 24"><path d="M9 4L7 20M17 4l-2 16M4 9h16M3 15h16"/></svg>', () => { const p = ta.selectionStart, v = ta.value, pre = p && !/\s/.test(v[p - 1]) ? ' #' : '#'; ta.value = v.slice(0, p) + pre + v.slice(p); ta.focus(); ta.setSelectionRange(p + pre.length, p + pre.length); ta.dispatchEvent(new Event('input')); });
      const stkBtn = tool('Stickers', '<svg viewBox="0 0 24 24"><path d="M4 4h12l4 4v12H4z"/><path d="M16 4v4h4"/><circle cx="9.5" cy="11" r="1"/><circle cx="14.5" cy="11" r="1"/><path d="M9 15c1.7 1.5 4.3 1.5 6 0"/></svg>', () => { tray.hidden = !tray.hidden; stkBtn.setAttribute('aria-expanded', String(!tray.hidden)); });
      tool('Sketch', '<svg viewBox="0 0 24 24"><path d="M3 17c3-6 5 3 8-3s4-7 7-2 1 6 3 5"/></svg>', () => openPad(S2.doodle, (d) => { S2.doodle = d; paint(); }));
      const fileIn = mk('input'); fileIn.type = 'file'; fileIn.multiple = true; fileIn.hidden = true; fileIn.accept = 'image/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.md,.zip,video/mp4,video/quicktime,video/webm,audio/*';
      tool('Attach files', '<svg viewBox="0 0 24 24"><path d="M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7"/></svg>', () => fileIn.click());
      fileIn.addEventListener('change', () => { addFiles([...fileIn.files]); fileIn.value = ''; });
      const tray = mk('div', 'qn-tray'); tray.hidden = true; tray.setAttribute('aria-label', 'Stickers');
      const trayGroups = {}; ['Priority', 'Category', 'Status', 'Fun'].forEach((gname) => { const gw = mk('div', 'qn-tray-g'); gw.append(mk('span', 'qn-tray-h', gname)); const gl = mk('div', 'qn-tray-l'); gw.append(gl); trayGroups[gname] = gl; tray.append(gw); });
      Object.keys(STK).forEach((k) => { const b = mk('button', 'qn-tray-b'); b.type = 'button'; b.dataset.k = k; b.append(stickerEl(k)); b.setAttribute('aria-label', 'Add ' + STK[k][0] + ' sticker'); b.addEventListener('click', () => { if (S2.stickers.includes(k)) S2.stickers = S2.stickers.filter((x) => x !== k); else if (S2.stickers.length < 4) S2.stickers.push(k); else toast('Up to 4 stickers a note.'); paint(); if (b.animate && !REDUCE) b.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25) rotate(-8deg)' }, { transform: 'scale(1)' }], { duration: 320, easing: 'cubic-bezier(.3,1.6,.5,1)' }); }); (trayGroups[STK[k][3] || 'Fun'] || tray).append(b); });
      const extras = mk('div', 'qn-extras');
      const chips = mk('div', 'qn-chips');
      const row = mk('div', 'qn-row');
      const dd = (label, icon, build) => {
        const w = mk('div', 'qn-dd'), b = mk('button', 'qn-dd-btn'); b.type = 'button'; b.setAttribute('aria-haspopup', 'true'); b.setAttribute('aria-expanded', 'false');
        b.innerHTML = icon; b.append(mk('span', 'qn-dd-l', label)); const pan = mk('div', 'qn-dd-pan'); pan.hidden = true;
        b.addEventListener('click', () => { const on = pan.hidden; document.querySelectorAll('.qn-dd-pan').forEach((p) => { p.hidden = true; p.previousSibling.setAttribute('aria-expanded', 'false'); }); if (on) { pan.replaceChildren(); build(pan, () => { pan.hidden = true; b.setAttribute('aria-expanded', 'false'); }); pan.hidden = false; b.setAttribute('aria-expanded', 'true'); requestAnimationFrame(() => pan.scrollIntoView({ block: 'nearest', behavior: 'smooth' })); } });
        w.append(b, pan); w.btn = b; return w;
      };
      const ICON_USER = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5M17 8v6M14 11h6"/></svg>';
      const ICON_BELL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/></svg>';
      const assignDd = dd('Assign', ICON_USER, (pan, close) => {
        const list = people(); if (!list.length) { pan.append(mk('p', 'qn-dd-empty', 'Nobody else has dashboard access yet.')); return; }
        list.forEach((p) => { const l = mk('label', 'qn-opt'), cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = S2.assign.some((a) => a.email === p.email); cb.addEventListener('change', () => { if (cb.checked) S2.assign.push({ name: p.name, email: p.email, done: false }); else S2.assign = S2.assign.filter((a) => a.email !== p.email); paint(); }); l.append(cb, CO.av(p.name), mk('span', '', p.name)); pan.append(l); });
        const ok = mk('button', 'qn-dd-done', 'Done'); ok.type = 'button'; ok.addEventListener('click', close); pan.append(ok);
      });
      const remindDd = dd('Remind', ICON_BELL, (pan, close) => {
        const now = new Date(), t = CO.today(), at = (day, hm) => day + 'T' + hm;
        const dow = new Date(t + 'T12:00:00Z').getUTCDay(), mon = CO.addDays(t, ((8 - dow) % 7) || 7);
        const opts = [['In 1 hour', istStamp(new Date(now.getTime() + 3600e3))], ['Today, 6 pm', at(t, '18:00')], ['Tomorrow, 10 am', at(CO.addDays(t, 1), '10:00')], ['Monday, 10 am', at(mon, '10:00')]].filter(([, v]) => v > istStamp(now));
        opts.forEach(([l, v]) => { const b = mk('button', 'qn-opt' + (S2.reminder === v ? ' on' : ''), l); b.type = 'button'; b.addEventListener('click', () => { S2.reminder = v; paint(); close(); }); pan.append(b); });
        const cl = mk('label', 'qn-opt qn-custom'); cl.append(mk('span', '', 'Pick a time (IST)')); const inp = mk('input', 'co-input'); inp.type = 'datetime-local'; inp.value = S2.reminder || ''; inp.min = istStamp(now); inp.addEventListener('change', () => { S2.reminder = inp.value; paint(); }); cl.append(inp); pan.append(cl);
        if (S2.reminder) { const x = mk('button', 'qn-opt qn-clear', 'No reminder'); x.type = 'button'; x.addEventListener('click', () => { S2.reminder = ''; paint(); close(); }); pan.append(x); }
      });
      const share = mk('label', 'qn-share'); const scb = document.createElement('input'); scb.type = 'checkbox'; scb.checked = S2.team; scb.addEventListener('change', () => { S2.team = scb.checked; paint(); }); share.append(scb, mk('span', '', 'Everyone can see'));
      const asA = !!(n && n.asAssignee); // editing a note assigned to me: visibility and assignees stay the author's
      if (asA) { scb.disabled = true; share.title = 'Who can see this note stays as ' + first(nameOf2(n.createdBy)) + ' set it'; share.classList.add('locked'); }
      const vis = mk('span', 'qn-vis');
      const acts = mk('div', 'qn-acts');
      const save = mk('button', 'co-btn primary qn-save', n ? 'Save' : 'Add note'); save.type = 'submit';
      if (n) {
        const del = mk('button', 'icon-btn qn-del'); del.type = 'button'; del.setAttribute('aria-label', 'Move to trash'); del.title = 'Move to trash (restore within 30 days)'; del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
        del.addEventListener('click', async () => { if (!confirm('Move this note to the trash? It disappears for everyone it was shared with; you can restore it from Trash for 30 days.')) return; st.busy = true; try { const r = await callApi({ action: 'noteDelete', id: n.id }); if (!r.ok) throw new Error(r.error || 'Not deleted'); st.notes = st.notes.filter((x) => x.id !== n.id); st.trash = null; draftSet(n.id, null); toast('Moved to trash · restore it from Trash'); done(null); } catch (e) { toast(e.message, true); } st.busy = false; });
        if (n.canDelete !== false) acts.append(del);
      }
      // Discard: throw away what is being written (and its saved draft) and start fresh
      const discard = mk('button', 'co-btn ghost qn-discard', n ? 'Discard changes' : 'Discard'); discard.type = 'button';
      discard.addEventListener('click', () => {
        const has = ta.value.trim() || S2.files.length || S2.doodle || S2.stickers.length || S2.assign.length || S2.reminder;
        if (has && !confirm(n ? 'Discard your changes to this note?' : 'Discard this note? What you wrote will be lost.')) return;
        clearTimeout(dT); draftSet(n && n.id, null);
        if (n) { done(null); return; }
        ta.value = ''; Object.assign(S2, { assign: [], reminder: '', team: false, stickers: [], files: [], doodle: null, colour: 'paper' }); scb.checked = false; ta.style.height = ''; tray.hidden = true; paint(); clearTimeout(dT); draftSet(null, null); f.classList.add('collapsed'); toast('Discarded');
      });
      acts.append(discard, save);
      row.append(assignDd, remindDd, share, vis, acts);
      const bar = mk('div', 'qn-edbar'); bar.append(colours, tools);
      f.append(bar, field, tray, extras, chips, row, fileIn);
      if (asA) f.prepend(mk('p', 'qn-asg-note', 'Assigned to you: you can edit this note and tag people. Who can see it and who it is assigned to stay as ' + first(nameOf2(n.createdBy)) + ' set them.'));
      // files: pick, paste (Ctrl/Cmd+V) or drop
      async function addFiles(list) {
        list = list.filter(Boolean); if (!list.length) return;
        if (S2.files.length + list.length > 12) { toast('Up to 12 files a note.', true); list = list.slice(0, Math.max(0, 12 - S2.files.length)); }
        for (const file of list) {
          S2.uploading++; paint();
          try { const meta = await upload(file); S2.files.push(meta); toast('Attached ' + meta.name); } catch (e) { toast(e.message, true); }
          S2.uploading--; paint();
        }
      }
      ta.addEventListener('paste', (e) => { const fl = [...((e.clipboardData && e.clipboardData.files) || [])]; if (fl.length) { e.preventDefault(); addFiles(fl); } });
      f.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); f.classList.add('drop'); } });
      f.addEventListener('dragleave', (e) => { if (!f.contains(e.relatedTarget)) f.classList.remove('drop'); });
      f.addEventListener('drop', (e) => { if (!e.dataTransfer || !e.dataTransfer.files.length) return; e.preventDefault(); f.classList.remove('drop'); addFiles([...e.dataTransfer.files]); });
      const tagged = () => {
        const txt = ta.value, out = [], seen = new Set(), ps = people();
        ps.forEach((p) => { const full = new RegExp('@' + p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w])', 'i'); const f1 = first(p.name); const uniq = ps.filter((x) => first(x.name).toLowerCase() === f1.toLowerCase()).length === 1;
          if ((full.test(txt) || (uniq && new RegExp('@' + f1 + '(?![\\w])', 'i').test(txt))) && !seen.has(p.email)) { seen.add(p.email); out.push({ name: p.name, email: p.email }); } });
        return out;
      };
      let dT = 0;
      function paint() {
        f.className = 'qn-ed c-' + (S2.colour || 'paper') + (f.classList.contains('drop') ? ' drop' : '');
        colours.querySelectorAll('.qn-cdot').forEach((b, i) => { const on = COLOURS[i][0] === S2.colour; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
        tray.querySelectorAll('.qn-tray-b').forEach((b) => b.classList.toggle('on', S2.stickers.includes(b.dataset.k)));
        extras.replaceChildren();
        if (S2.stickers.length) { const s2 = mk('div', 'qn-stk-row'); S2.stickers.forEach((k) => { const e2 = stickerEl(k, 'sm'); if (e2) s2.append(e2); }); extras.append(s2); }
        const tg = hashtags(ta.value); if (tg.length) { const r2 = mk('div', 'qn-tags'); tg.forEach((t) => r2.append(mk('span', 'qn-ht t' + tagHue(t), '#' + t))); extras.append(r2); }
        if (S2.files.length || S2.uploading) { const fr = mk('div', 'qn-files'); S2.files.forEach((fl, i) => fr.append(fileTile(fl, () => { S2.files.splice(i, 1); paint(); }))); if (S2.uploading) { const u = mk('span', 'qn-file up'); u.append(mk('i', 'qn-spin'), mk('span', 'qn-fn', 'Uploading ' + S2.uploading + '…')); fr.append(u); } extras.append(fr); }
        if (S2.doodle) { const dw = mk('div', 'qn-dwrap'); dw.append(doodleSvg(S2.doodle)); const ed2 = mk('button', 'qn-mini', 'Edit doodle'); ed2.type = 'button'; ed2.addEventListener('click', () => openPad(S2.doodle, (d) => { S2.doodle = d; paint(); })); const rm = mk('button', 'qn-mini', 'Remove'); rm.type = 'button'; rm.addEventListener('click', () => { S2.doodle = null; paint(); }); dw.append(ed2, rm); extras.append(dw); }
        extras.hidden = !extras.childElementCount;
        chips.replaceChildren();
        S2.assign.forEach((a) => { const c = mk('span', 'qn-chip as'); c.append(CO.av(a.name), mk('span', '', a.name)); const x = mk('button', 'qn-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Remove ' + a.name); x.addEventListener('click', () => { S2.assign = S2.assign.filter((y) => y.email !== a.email); paint(); }); if (!asA) c.append(x); chips.append(c); });
        if (S2.reminder) { const c = mk('span', 'qn-chip rm'); c.innerHTML = ICON_BELL; c.append(mk('span', '', remindText(S2.reminder))); const x = mk('button', 'qn-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Remove reminder'); x.addEventListener('click', () => { S2.reminder = ''; paint(); }); c.append(x); chips.append(c); }
        chips.hidden = !chips.childElementCount;
        assignDd.btn.querySelector('.qn-dd-l').textContent = S2.assign.length ? 'Assigned · ' + S2.assign.length : 'Assign';
        if (asA) { assignDd.btn.disabled = true; assignDd.btn.title = 'Only ' + first(nameOf2(n.createdBy)) + ' changes who it is assigned to'; }
        remindDd.btn.querySelector('.qn-dd-l').textContent = S2.reminder ? 'Reminder set' : 'Remind';
        const tg2 = tagged(), who = new Set([...tg2.map((p) => p.email), ...S2.assign.map((a) => a.email)]);
        vis.textContent = S2.team ? 'Everyone with access can see this' : who.size ? 'Visible to you, ' + [...who].map((e) => first(nameOf2(e))).slice(0, 3).join(', ') + (who.size > 3 ? ' +' + (who.size - 3) : '') + ' and Admins' : 'Only you and Admins can see this';
        save.disabled = (!ta.value.trim() && !S2.files.length && !S2.doodle) || S2.uploading > 0;
        clearTimeout(dT); dT = setTimeout(() => { const empty = !ta.value.trim() && !S2.files.length && !S2.doodle; draftSet(n && n.id, empty && !n ? null : { from: n ? n.updatedAt : '', text: ta.value, s: { colour: S2.colour, stickers: S2.stickers, files: S2.files, doodle: S2.doodle, reminder: S2.reminder, team: S2.team, assign: S2.assign } }); }, 400);
      }
      let sel = 0, match = null;
      const closePop = () => { pop.hidden = true; match = null; };
      const showPop = () => {
        const upto = ta.value.slice(0, ta.selectionStart), m = upto.match(/(^|\s)@([\w.\- ]{0,20})$/);
        if (!m) { closePop(); return; }
        const q = norm(m[2]), list = people().filter((p) => !q || norm(p.name).startsWith(q) || norm(p.name).split(' ').some((w) => w.startsWith(q))).slice(0, 6);
        if (!list.length || (m[2].endsWith(' ') && !list.some((p) => norm(p.name).startsWith(q)))) { closePop(); return; }
        match = { start: upto.length - m[2].length - 1, list }; sel = Math.min(sel, list.length - 1);
        pop.replaceChildren(); list.forEach((p, i) => { const o = mk('button', 'qn-pop-o' + (i === sel ? ' on' : '')); o.type = 'button'; o.setAttribute('role', 'option'); o.append(CO.av(p.name), mk('span', '', p.name)); o.addEventListener('mousedown', (e) => { e.preventDefault(); pick(i); }); pop.append(o); });
        pop.hidden = false;
      };
      const pick = (i) => { const p = match.list[i], v = ta.value, end2 = ta.selectionStart; ta.value = v.slice(0, match.start) + '@' + p.name + ' ' + v.slice(end2); const c = match.start + p.name.length + 2; ta.setSelectionRange(c, c); closePop(); paint(); ta.focus(); };
      const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(420, ta.scrollHeight + 2) + 'px'; };
      ta.addEventListener('input', () => { sel = 0; showPop(); paint(); grow(); });
      ta.addEventListener('keydown', (e) => {
        if (match && !pop.hidden) {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + match.list.length) % match.list.length; showPop(); return; }
          if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(sel); return; }
          if (e.key === 'Escape') { closePop(); return; }
        }
        const mod = e.metaKey || e.ctrlKey;
        if (mod && e.shiftKey && e.key.toLowerCase() === 'h') { e.preventDefault(); wrap('==', '=='); return; }
        if (mod && !e.shiftKey && e.key.toLowerCase() === 'b') { e.preventDefault(); wrap('**', '**'); return; }
        if (e.key === 'Enter' && mod) { e.preventDefault(); f.requestSubmit(); return; }
        if (e.key === 'Escape' && n) done(null);
      });
      ta.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== ta) closePop(); }, 150)); // keep the list if focus came straight back
      f.addEventListener('submit', async (e) => {
        e.preventDefault(); const txt = ta.value.trim(); if ((!txt && !S2.files.length && !S2.doodle) || st.busy || S2.uploading) return;
        const lines = txt.split('\n'), title = (lines[0] || '').trim().slice(0, 160) || (S2.files.length ? S2.files[0].name : 'Doodle'), body = lines.slice(1).join('\n').trim();
        // @names are matched against the people list: make sure it has loaded, or a tag would be dropped silently
        if (!st.people.length && /@/.test(txt)) { try { const d = await callApi({ action: 'directory' }, true); if (d.ok) st.people = d.people; } catch (e2) { /* saved without the tag; the text keeps it */ } }
        const mentions = tagged();
        const keep = n ? (n.actions || []).filter((a) => !isAssign(a)) : [];
        const actions = keep.concat(S2.assign.map((a) => ({ id: a.id || ('as-' + a.email.split('@')[0]).slice(0, 40), text: title, assignee: a.name, email: a.email, done: !!a.done, doneBy: a.doneBy || '', doneAt: a.doneAt || '' })));
        const visibility = S2.team ? 'team' : (mentions.length || S2.assign.length || (n && (n.sharedWith || []).length)) ? 'people' : 'private';
        const note = { title, body, mentions, actions, visibility, reminder: S2.reminder, sharedWith: n ? n.sharedWith || [] : [], type: n ? n.type : 'Discussion', date: n ? n.date : CO.today(), brand: n ? n.brand : '', category: n ? n.category : '', followUps: n ? n.followUps : '', pinned: n ? !!n.pinned : false,
          tags: hashtags(txt), colour: S2.colour, stickers: S2.stickers, files: S2.files, doodle: S2.doodle };
        st.busy = true; save.disabled = true; save.textContent = 'Saving…';
        try {
          const r = await callApi(Object.assign({ action: 'noteSave', note }, n ? { id: n.id, updatedAt: n.updatedAt } : {}));
          if (!r.ok) { if (r.error === 'stale') { toast('Someone changed this note meanwhile. Your text is kept as a draft; showing the latest version.', true); await load(true); done(null); st.busy = false; return; } throw new Error(r.error || 'Not saved'); }
          const saved = r.note || Object.assign({ id: r.id, createdBy: me(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), canEdit: true }, note);
          st.notes = [saved].concat(st.notes.filter((x) => x.id !== saved.id));
          clearTimeout(dT); draftSet(n && n.id, null); press(save);
          const shared = new Set([...mentions.map((m) => m.email), ...S2.assign.map((a) => a.email)]);
          toast(n ? 'Note saved' : shared.size ? 'Note added and shared with ' + [...shared].map((x) => first(nameOf2(x))).join(', ') : 'Note added');
          if (!n) { ta.value = ''; Object.assign(S2, { assign: [], reminder: '', team: false, stickers: [], files: [], doodle: null }); scb.checked = false; ta.style.height = ''; paint(); clearTimeout(dT); draftSet(null, null); f.classList.add('collapsed'); }
          done(saved);
        } catch (err) { toast('Not saved: ' + err.message + ' Your text is kept as a draft in this browser.', true); }
        st.busy = false; save.textContent = n ? 'Save' : 'Add note'; paint();
      });
      paint(); if (ta.value) setTimeout(grow, 0);
      // a new note starts as a single line; the tools open when you start writing
      if (!n) {
        const empty = () => !ta.value.trim() && !S2.files.length && !S2.doodle && !S2.stickers.length && !S2.assign.length && !S2.reminder && !S2.uploading;
        if (empty()) f.classList.add('collapsed');
        f.addEventListener('focusin', () => f.classList.remove('collapsed'));
        f.addEventListener('focusout', () => setTimeout(() => { if (!f.contains(document.activeElement) && empty() && tray.hidden && !document.querySelector('dialog[open]')) f.classList.add('collapsed'); }, 150));
      }
      if (dr && (!n || dr.from === n.updatedAt) && dr.text) setTimeout(() => toast(n ? 'Unsaved changes restored' : 'Your unsaved note was restored'), 300);
      f.focusText = () => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); };
      f.setText = (v) => { ta.value = v; ta.dispatchEvent(new Event('input')); };
      return f;
    }
    let composer = null;
    function mountComposer() { const host = $n('qn-new'); composer = editor(null, () => { flip(() => dash.draw('qn-board')); dash.draw('qn-tabs'); dash.draw('qn-filters'); dash.draw('qn-hero'); dash.draw('np-list'); }); host.replaceChildren(composer); }
    document.addEventListener('click', (e) => { if (!e.target.closest('.qn-dd')) document.querySelectorAll('.qn-dd-pan').forEach((p) => { p.hidden = true; p.previousSibling.setAttribute('aria-expanded', 'false'); }); });

    /* ---- hero, tabs, filters ---- */
    const F = Object.assign({ colour: '', tag: '', files: false, doodle: false, pinned: false, author: '', when: '', sort: 'edited', trash: false }, (() => { try { return Object.assign(JSON.parse(LS.get('co.qnF', '{}')) || {}, { trash: false }); } catch (e) { return {}; } })());
    const saveF = () => LS.set('co.qnF', JSON.stringify(Object.assign({}, F, { trash: false })));
    const redrawAll = () => { saveF(); dash.draw('qn-filters'); flip(() => dash.draw('qn-board')); };
    // A slim summary under the page title: each number opens the matching list.
    dash.draw('qn-hero', (el) => {
      el.replaceChildren(); el.hidden = true; return; // the counts are on the view tabs now (one row, not two)
      // eslint-disable-next-line no-unreachable
      const mine = st.notes.filter((n) => n.createdBy === me()).length, shared = st.notes.filter((n) => n.createdBy !== me() && !n.viaAdmin).length, files = st.notes.reduce((a, n) => a + (n.files || []).length, 0), todo = myActions().filter((a) => !a.done).length;
      [[mine, 'Your notes', 'mine', null], [shared, 'Shared with you', 'shared', null], [todo, 'To-dos for you', 'assigned', null], [files, 'Files', 'all', 'files']].forEach(([v, l, tab, flag]) => {
        const b2 = mk('button', 'qn-stat2'); b2.type = 'button'; b2.append(mk('b', '', CO.num(v)), mk('span', '', l)); b2.title = 'Show ' + l.toLowerCase();
        b2.addEventListener('click', () => { st.f = tab; F.trash = false; if (flag) F[flag] = true; LS.set('co.qnf', tab); dash.draw('qn-tabs'); redrawAll(); }); el.append(b2);
      });
    });
    const TABS = [['all', 'All'], ['mine', 'Mine'], ['shared', 'Shared with me'], ['assigned', 'Assigned to me'], ['reminders', 'Reminders'], ['team', 'Team notes'], ['done', 'Done']];
    // Notes marked done leave every other tab and wait in Done (they can be reopened from there).
    const inTab = (n, t) => t === 'done' ? !!n.doneAt : n.doneAt ? false : t === 'all' || (t === 'mine' ? n.createdBy === me() : t === 'shared' ? n.createdBy !== me() && !n.viaAdmin : t === 'assigned' ? assignees(n).some((a) => a.email === me()) : t === 'team' ? n.createdBy !== me() : !!n.reminder);
    const matches = (n) => { const q = norm(st.q); if (!q) return true; return norm([n.title, n.body, nameOf2(n.createdBy), ...(n.mentions || []).map((m) => m.name), ...assignees(n).map((a) => a.assignee), ...(n.tags || []).map((t) => '#' + t), ...(n.files || []).map((x) => x.name)].join(' ')).includes(q.replace(/^#/, '#')) || (q.startsWith('#') && (n.tags || []).some((t) => t.startsWith(q.slice(1)))); };
    const whenOk = (n) => { if (!F.when) return true; const d = String(n.updatedAt || n.createdAt).slice(0, 10), t = CO.today(); if (F.when === 'today') return d === t; if (F.when === 'week') return d >= CO.addDays(t, -6); if (F.when === 'month') return d.slice(0, 7) === t.slice(0, 7); return true; };
    const filtered = () => st.notes.filter((n) => inTab(n, st.f) && matches(n) && (!F.colour || (n.colour || 'paper') === F.colour) && (!F.tag || (n.tags || []).includes(F.tag)) && (!F.files || (n.files || []).length) && (!F.doodle || n.doodle) && (!F.pinned || n.pinned) && (!F.author || n.createdBy === F.author) && whenOk(n));
    dash.draw('qn-tabs', (el) => {
      el.replaceChildren();
      if (st.f === 'team' && !isAdmin()) st.f = 'all';
      TABS.filter(([k]) => k !== 'team' || isAdmin()).forEach(([k, l]) => {
        const n = st.notes.filter((x) => inTab(x, k)).length, b = mk('button', 'qn-tab' + (st.f === k && !F.trash ? ' on' : '')); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(st.f === k && !F.trash));
        b.append(mk('span', '', l)); b.append(mk('span', 'qn-n' + (n ? '' : ' zero'), String(n)));
        b.addEventListener('click', () => { st.f = k; F.trash = false; LS.set('co.qnf', k); dash.draw('qn-tabs'); redrawAll(); }); el.append(b);
      });
    });
    // Filters: one slim row (Filters, the active filters as removable chips, sort, Trash); the options open in a panel.
    dash.draw('qn-filters', (el) => {
      el.replaceChildren(); if (!st.loaded) return;
      const KEYS = ['colour', 'tag', 'files', 'doodle', 'pinned', 'author', 'when'], on = KEYS.filter((k) => F[k]).length;
      const row = mk('div', 'qn-frow');
      if (!F.trash) { const shown = filtered().length; row.append(mk('span', 'qn-count', shown + (shown === 1 ? ' note' : ' notes'))); }
      const fb = mk('button', 'qn-fbtn' + (st.fOpen ? ' open' : '') + (on ? ' active' : '')); fb.type = 'button'; fb.setAttribute('aria-expanded', String(!!st.fOpen));
      fb.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>'; fb.append(mk('span', '', 'Filters'), on ? mk('b', 'qn-fcount', String(on)) : '');
      fb.addEventListener('click', () => { st.fOpen = !st.fOpen; dash.draw('qn-filters'); }); row.append(fb);
      const chipsW = mk('div', 'qn-achips');
      const authorsAll = [...new Set(st.notes.map((n) => n.createdBy))].map((e) => [e, e === me() ? 'You' : nameOf2(e)]).sort((a, b) => a[1].localeCompare(b[1]));
      const label = { colour: () => (COLOURS.find((c) => c[0] === F.colour) || ['', F.colour])[1] + ' notes', tag: () => '#' + F.tag, files: () => 'With files', doodle: () => 'With sketches', pinned: () => 'Pinned', author: () => 'By ' + ((authorsAll.find((x) => x[0] === F.author) || [0, F.author])[1]), when: () => ({ today: 'Edited today', week: 'Last 7 days', month: 'This month' })[F.when] };
      KEYS.filter((k) => F[k]).forEach((k) => { const c = mk('button', 'pk-chip2'); c.type = 'button'; c.append(document.createTextNode(label[k]()), mk('i', '', '×')); c.setAttribute('aria-label', 'Remove filter: ' + label[k]()); c.addEventListener('click', () => { F[k] = typeof F[k] === 'boolean' ? false : ''; redrawAll(); }); chipsW.append(c); });
      if (on > 1) { const c = mk('button', 'co-link', 'Clear all'); c.type = 'button'; c.addEventListener('click', () => { Object.assign(F, { colour: '', tag: '', files: false, doodle: false, pinned: false, author: '', when: '' }); redrawAll(); }); chipsW.append(c); }
      row.append(chipsW);
      const sel = (key, label2, opts) => { const s2 = mk('select', 'co-select qn-fsel'); s2.setAttribute('aria-label', label2); opts.forEach(([v, t]) => s2.append(new Option(t, v))); s2.value = F[key]; s2.addEventListener('change', () => { F[key] = s2.value; redrawAll(); }); return s2; };
      const right = mk('div', 'qn-fright');
      right.append(sel('sort', 'Sort', [['edited', 'Recently edited'], ['new', 'Newest first'], ['old', 'Oldest first'], ['az', 'A to Z']]));
      const tr = mk('button', 'qn-fchip trash' + (F.trash ? ' on' : ''), F.trash ? 'Back to notes' : 'Trash'); tr.type = 'button'; tr.setAttribute('aria-pressed', String(F.trash)); tr.addEventListener('click', () => { F.trash = !F.trash; dash.draw('qn-tabs'); redrawAll(); if (F.trash) loadTrash(); }); right.append(tr);
      row.append(right); el.append(row);
      if (!st.fOpen) return;
      const pan = mk('div', 'qn-fpanel');
      const grp = (title, ...kids) => { const g2 = mk('div', 'qn-fgrp'); g2.append(mk('span', 'qn-flab', title), ...kids); pan.append(g2); };
      const cl = mk('div', 'qn-fcolours'); cl.setAttribute('role', 'group'); cl.setAttribute('aria-label', 'Colour');
      COLOURS.forEach(([k, l]) => { const b2 = mk('button', 'qn-cdot sm c-' + k + (F.colour === k ? ' on' : '')); b2.type = 'button'; b2.title = l + ' notes'; b2.setAttribute('aria-pressed', String(F.colour === k)); b2.setAttribute('aria-label', l + ' notes'); b2.addEventListener('click', () => { F.colour = F.colour === k ? '' : k; redrawAll(); }); cl.append(b2); });
      const tog = (k, l) => { const b2 = mk('button', 'qn-fchip' + (F[k] ? ' on' : ''), l); b2.type = 'button'; b2.setAttribute('aria-pressed', String(!!F[k])); b2.addEventListener('click', () => { F[k] = !F[k]; redrawAll(); }); return b2; };
      grp('Colour', cl);
      grp('Show only', tog('pinned', 'Pinned'), tog('files', 'With files'), tog('doodle', 'With sketches'));
      grp('Written by', sel('author', 'Written by', [['', 'Anyone']].concat(authorsAll)));
      grp('Edited', sel('when', 'Edited', [['', 'Any time'], ['today', 'Today'], ['week', 'Last 7 days'], ['month', 'This month']]));
      const tags = new Map(); st.notes.forEach((n) => (n.tags || []).forEach((t) => tags.set(t, (tags.get(t) || 0) + 1)));
      if (tags.size) { const tw = mk('div', 'qn-ftags'); [...tags].sort((a, b) => b[1] - a[1]).slice(0, 30).forEach(([t, c]) => { const b2 = mk('button', 'qn-ht t' + tagHue(t) + (F.tag === t ? ' on' : '')); b2.type = 'button'; b2.append(document.createTextNode('#' + t), mk('small', '', String(c))); b2.setAttribute('aria-pressed', String(F.tag === t)); b2.addEventListener('click', () => { F.tag = F.tag === t ? '' : t; redrawAll(); }); tw.append(b2); }); grp('Tags', tw); }
      el.append(pan);
    });
    async function loadTrash() { try { const r = await callApi({ action: 'noteTrash' }, true); st.trash = r.ok ? r.notes : []; } catch (e) { st.trash = []; } dash.draw('qn-board'); }

    /* ---- the board ---- */
    function card(n, i) {
      const c = mk('article', 'qn-note c-' + (n.colour || 'paper') + ' ac' + (tagHue(n.id) % 6) + ' k-' + kindOf(n) + (n.pinned ? ' pinned' : '')); c.dataset.id = n.id; c.style.setProperty('--tilt', ((tagHue(n.id) - 3.5) * 0.35).toFixed(2) + 'deg');
      (n.stickers || []).slice(0, 4).forEach((k, j) => { const s = stickerEl(k, 'on-card p' + j); if (s) c.append(s); });
      if (n.pinned) c.append(mk('span', 'qn-pinmark', 'Pinned'));
      if (n.doneAt) { c.classList.add('is-done'); c.append(mk('span', 'qn-donemark', 'Done')); }
      const t = mk('div', 'qn-text'); if (n.title && n.title !== 'Untitled note') { const tt = mk('h3', 'qn-title'); tt.append(rich(n.title)); t.append(tt); }
      if (n.body) { const bd = mk('p', 'qn-body'); bd.append(rich(n.body.length > 3000 ? n.body.slice(0, 3000) + '…' : n.body)); t.append(bd); }
      c.append(t);
      if (n.doodle) c.append(doodleSvg(n.doodle));
      if ((n.files || []).length) { const fr = mk('div', 'qn-files'); n.files.forEach((fl) => fr.append(fileTile(fl))); c.append(fr); }
      if ((n.tags || []).length) { const tg = mk('div', 'qn-tags'); n.tags.forEach((x) => { const b = mk('button', 'qn-ht t' + tagHue(x), '#' + x); b.type = 'button'; b.title = 'Show notes tagged #' + x; b.addEventListener('click', (e) => { e.stopPropagation(); F.tag = x; redrawAll(); }); tg.append(b); }); c.append(tg); }
      { const ul = todoList(n, 2); if (ul) c.append(ul); }
      // footer: who and when, then quiet icons for the reminder and who can see it (actions are in the pop-up)
      const ft = mk('footer', 'qn-foot'); ft.append(CO.av(nameOf2(n.createdBy)), mk('span', 'qn-who', (n.createdBy === me() ? 'You' : first(nameOf2(n.createdBy))) + ' · ' + ago(n.updatedAt || n.createdAt)));
      ft.append(infoIcons(n, true));
      c.append(ft);
      // Any note opens in a pop-up (read it in full; edit it there if you may).
      c.tabIndex = 0; c.classList.add('can'); if (n.createdBy === me() || n.canEdit) c.classList.add('editable'); c.setAttribute('role', 'button'); c.setAttribute('aria-label', 'Open note: ' + (n.title || 'Untitled note'));
      c.addEventListener('click', (e) => { if (e.target.closest('input, a, button, .qn-file')) return; openNote(n.id); });
      c.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === c) { e.preventDefault(); openNote(n.id); } });
      if (i < 24 && !st.seen.has(n.id)) { st.seen.add(n.id); requestAnimationFrame(() => { enter(c, i); const dv = c.querySelector('.qn-doodle'); if (dv) drawOn(dv); }); }
      return c;
    }
    function infoIcons(n, short) {
      const info = mk('span', 'qn-info');
      if (n.reminder) { const past = n.reminder <= istStamp(new Date()); const r = mk('span', 'qn-ico rm' + (past ? ' past' : ''), remindText(n.reminder)); r.title = (past ? 'Reminder was ' : 'Reminder ') + remindText(n.reminder); r.setAttribute('aria-label', r.title); info.append(r); }
      const vis = mk('span', 'qn-ico vis v-' + (n.visibility || 'private'), short ? '' : visText(n)); vis.title = 'Who can see it: ' + visText(n) + (n.viaAdmin ? ' (you see it as Admin)' : ''); vis.setAttribute('aria-label', vis.title); info.append(vis);
      if (n.viaAdmin) info.append(mk('span', 'qn-ico adm', 'Admin view'));
      return info;
    }
    // People assigned and action items, with working checkboxes. limit: how many to show (the rest as "+N more").
    function todoList(n, limit) {
      const as = assignees(n), other = (n.actions || []).filter((a) => !isAssign(a)), all = as.concat(other);
      if (!all.length) return null;
      const ul = mk('ul', 'qn-todo');
      {
        all.forEach((a, ai) => {
          if (limit && ai >= limit) return;
          const li = mk('li', (a.done ? 'done' : '')), can = n.createdBy === me() || a.email === me();
          const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!a.done; cb.disabled = !can; cb.setAttribute('aria-label', (isAssign(a) ? a.assignee : a.text) + (a.done ? ': done' : ': open'));
          cb.addEventListener('click', (e) => e.stopPropagation());
          cb.addEventListener('change', async () => { const was = a.done; a.done = cb.checked; li.classList.toggle('done', a.done); if (a.done) press(li); try { const r = await callApi({ action: 'noteAction', id: n.id, actionId: a.id, done: a.done }); if (!r.ok) throw new Error(r.error || 'Not saved'); n.actions = r.actions; dash.draw('np-list'); if (VIEW.id) flip(() => dash.draw('qn-board')); } catch (e) { a.done = was; cb.checked = was; li.classList.toggle('done', was); toast(e.message, true); } });
          li.append(cb); if (isAssign(a)) { li.append(CO.av(a.assignee || nameOf2(a.email)), mk('span', 'qn-tdt', (a.email === me() ? 'You' : a.assignee || nameOf2(a.email)) + (a.done ? ' · done' : ''))); } else li.append(mk('span', 'qn-tdt', a.text + (a.assignee ? ' · ' + a.assignee : '')));
          ul.append(li);
        });
        if (limit && all.length > limit) ul.append(mk('li', 'qn-tdmore', '+' + (all.length - limit) + ' more'));
      }
      return ul;
    }
    st.seen = new Set(); st.show = 60; st.open = new Set();
    dash.draw('qn-board', (el) => {
      el.replaceChildren();
      if (!st.loaded) { el.append(mk('p', 'qn-empty', A.mode === 'auth' ? 'Loading notes…' : 'Sign in to use notes.')); return; }
      if (F.trash) {
        const head = mk('div', 'qn-trash-h'); head.append(mk('b', '', 'Trash'), mk('span', 'co-note', 'Your deleted notes stay here for 30 days. Restore brings a note back for everyone it was shared with.')); el.append(head);
        if (!st.trash) { el.append(mk('p', 'qn-empty', 'Loading…')); return; }
        if (!st.trash.length) { el.append(mk('p', 'qn-empty', 'Trash is empty.')); return; }
        const g = mk('div', 'qn-grid'); st.trash.forEach((n) => { const c = mk('article', 'qn-note trashed c-' + (n.colour || 'paper')); c.append(mk('h3', 'qn-title', n.title || 'Untitled note')); if (n.body) c.append(mk('p', 'qn-body', n.body.slice(0, 200))); const ft = mk('footer', 'qn-foot'); ft.append(mk('span', '', 'Deleted ' + ago(n.deletedOn || n.updatedAt))); const rb = mk('button', 'co-btn primary', 'Restore'); rb.type = 'button'; rb.addEventListener('click', async () => { try { const r = await callApi({ action: 'noteRestore', id: n.id }); if (!r.ok) throw new Error(r.error || 'Not restored'); st.trash = st.trash.filter((x) => x.id !== n.id); if (r.note) st.notes = [r.note].concat(st.notes); toast('Note restored'); dash.draw('qn-board'); dash.draw('qn-hero'); } catch (e) { toast(e.message, true); } }); ft.append(rb); c.append(ft); g.append(c); }); el.append(g); return;
      }
      const so = { edited: (a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)), new: (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)), old: (a, b) => String(a.createdAt).localeCompare(String(b.createdAt)), az: (a, b) => String(a.title).localeCompare(String(b.title)) }[F.sort] || ((a, b) => 0);
      const list = filtered().sort((a, b) => (b.pinned - a.pinned) || so(a, b));
      if (!list.length) { const e = mk('div', 'qn-emptybox'); const s = stickerEl('flower', 'big'); if (s) e.append(s); e.append(mk('p', 'qn-empty', st.q || F.tag || F.colour ? 'No notes match these filters.' : st.f === 'all' ? 'No notes yet. Write one above: tag someone with @ to share it, add #tags, stickers, a doodle or files.' : st.f === 'assigned' ? 'Nothing assigned to you.' : st.f === 'reminders' ? 'No reminders set.' : st.f === 'shared' ? 'Nobody has shared a note with you yet.' : st.f === 'team' ? 'No notes from the team yet.' : 'You have not written a note yet.')); el.append(e); return; }
      const g = mk('div', 'qn-grid'); list.slice(0, st.show).forEach((n, i) => g.append(card(n, i))); el.append(g); masonry(g); // packed columns, no gaps under short notes
      el.append(mk('p', 'qn-count', 'Showing ' + Math.min(st.show, list.length) + ' of ' + list.length + ' notes'));
      if (list.length > st.show) { const m = mk('button', 'co-btn qn-more', 'Show 60 more'); m.type = 'button'; m.addEventListener('click', () => { st.show += 60; dash.draw('qn-board'); }); el.append(m); }
    });
    let qT = 0; $n('qn-q').addEventListener('input', (e) => { clearTimeout(qT); qT = setTimeout(() => { st.q = e.target.value.trim(); st.show = 60; dash.draw('qn-board'); }, 200); });

    /* Start a note from elsewhere (Meetings "Take notes"): opens Notes with the composer filled in. */
    function startNew(kind, preset) {
      dash.setParams({ tab: 'notes' });
      setTimeout(() => { if (!composer) mountComposer(); if (preset) composer.setText(preset); composer.focusText(); }, 120);
    }
    const select = (id) => { dash.setParams({ tab: 'notes' }); setTimeout(() => { if (st.notes.some((x) => x.id === id)) openNote(id); }, 300); };

    /* ---- one note in a pop-up: read in full, tick to-dos, pin, edit; the page stays behind it (blurred) ---- */
    const VIEW = { id: '' }, dlgV = $n('qn-view');
    function openNote(id, edit) { VIEW.id = id; st.editing = edit ? id : ''; drawView(); if (!dlgV.open) { if (dlgV.showModal) dlgV.showModal(); else dlgV.setAttribute('open', ''); } if (!edit) setTimeout(() => { const x = $n('qn-v-x'); if (x) x.focus(); }, 30); }
    const afterChange = () => { flip(() => dash.draw('qn-board')); dash.draw('qn-tabs'); dash.draw('qn-filters'); dash.draw('np-list'); };
    function drawView() {
      const box = $n('qn-v-card'), n = st.notes.find((x) => x.id === VIEW.id);
      if (!n) { VIEW.id = ''; st.editing = ''; if (dlgV.open) dlgV.close(); return; }
      const can = n.createdBy === me() || n.canEdit, editing = st.editing === n.id && can;
      box.className = 'qn-v-card c-' + (n.colour || 'paper') + ' ac' + (tagHue(n.id) % 6) + (editing ? ' editing' : ''); box.replaceChildren();
      const head = mk('header', 'qn-v-head'), ht = mk('div', 'qn-v-ht');
      const who = mk('p', 'qn-v-meta'); who.append(CO.av(nameOf2(n.createdBy)), mk('span', '', (n.createdBy === me() ? 'You' : nameOf2(n.createdBy)) + ' · ' + (n.updatedAt && n.updatedAt !== n.createdAt ? 'edited ' : '') + ago(n.updatedAt || n.createdAt)));
      ht.append(who);
      if (n.doneAt) ht.append(mk('p', 'qn-v-done', 'Done · ' + (n.doneBy === me() ? 'you' : first(nameOf2(n.doneBy))) + ' · ' + ago(n.doneAt)));
      if (!editing) { const h = mk('h2', 'qn-v-title'); h.id = 'qn-v-title'; h.append(rich(n.title || 'Untitled note')); ht.append(h); }
      else { const h = mk('h2', 'qn-v-title sm', 'Edit note'); h.id = 'qn-v-title'; ht.append(h); }
      const x = mk('button', 'icon-btn qn-v-x'); x.type = 'button'; x.id = 'qn-v-x'; x.setAttribute('aria-label', 'Close'); x.title = 'Close (Esc)'; x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'; x.addEventListener('click', () => dlgV.close());
      head.append(ht, x); box.append(head);
      if (editing) {
        const ed = editor(n, (saved) => { st.editing = ''; afterChange(); if (!saved && !st.notes.some((y) => y.id === n.id)) { dlgV.close(); return; } drawView(); });
        ed.classList.add('in-view'); box.append(ed); setTimeout(() => ed.focusText(), 30); return;
      }
      const body = mk('div', 'qn-v-body');
      if (n.body) { const bd = mk('div', 'qn-v-text'); bd.append(rich(n.body)); body.append(bd); }
      if (n.doodle) body.append(doodleSvg(n.doodle));
      if ((n.files || []).length) { const fr = mk('div', 'qn-files'); n.files.forEach((fl) => fr.append(fileTile(fl))); body.append(fr); }
      if ((n.tags || []).length) { const tg = mk('div', 'qn-tags'); n.tags.forEach((t) => { const b = mk('button', 'qn-ht t' + tagHue(t), '#' + t); b.type = 'button'; b.title = 'Show notes tagged #' + t; b.addEventListener('click', () => { dlgV.close(); F.tag = t; redrawAll(); }); tg.append(b); }); body.append(tg); }
      const td = todoList(n, 0); if (td) { const sec = mk('section', 'qn-v-sec'); sec.append(mk('h3', '', 'Assigned and to-dos'), td); body.append(sec); }
      if (!body.childNodes.length) body.append(mk('p', 'co-note', 'No details.'));
      box.append(body);
      const ft = mk('footer', 'qn-v-foot'); ft.append(infoIcons(n, false));
      const acts = mk('div', 'qn-v-acts');
      if (n.createdBy === me()) {
        const pb = mk('button', 'co-btn', n.pinned ? 'Unpin' : 'Pin to top'); pb.type = 'button'; pb.setAttribute('aria-pressed', String(!!n.pinned));
        pb.addEventListener('click', async () => { const note = Object.assign({}, n, { pinned: !n.pinned }); pb.disabled = true; try { const r = await callApi({ action: 'noteSave', id: n.id, updatedAt: n.updatedAt, note }); if (!r.ok) throw new Error(r.error === 'stale' ? 'Someone changed this note; refresh and try again.' : r.error || 'Not saved'); const sv = r.note || note; st.notes = st.notes.map((y) => (y.id === n.id ? sv : y)); afterChange(); drawView(); toast(sv.pinned ? 'Pinned' : 'Unpinned'); } catch (er) { toast(er.message, true); pb.disabled = false; } });
        acts.append(pb);
      }
      { const db = mk('button', 'co-btn' + (n.doneAt ? '' : ' qn-donebtn'), n.doneAt ? 'Reopen' : 'Mark done'); db.type = 'button';
        db.addEventListener('click', async () => { db.disabled = true; try { const r = await callApi({ action: 'noteDone', id: n.id, done: !n.doneAt }); if (!r.ok) throw new Error(r.error === 'forbidden' ? 'You cannot change this note.' : r.error || 'Not saved'); const sv = r.note || Object.assign({}, n, { doneAt: n.doneAt ? '' : new Date().toISOString(), doneBy: me() }); st.notes = st.notes.map((y) => (y.id === n.id ? sv : y)); afterChange(); dash.draw('qn-tabs'); toast(sv.doneAt ? 'Marked done · find it under the Done tab' : 'Reopened'); dlgV.close(); } catch (er) { toast(er.message, true); db.disabled = false; } });
        acts.prepend(db); }
      if (can) { const eb = mk('button', 'co-btn primary', 'Edit'); eb.type = 'button'; eb.addEventListener('click', () => { st.editing = n.id; drawView(); }); acts.append(eb); }
      else { const cb = mk('button', 'co-btn', 'Close'); cb.type = 'button'; cb.addEventListener('click', () => dlgV.close()); acts.append(cb); }
      ft.append(acts); box.append(ft);
      const dv = box.querySelector('.qn-doodle'); if (dv) drawOn(dv);
    }
    if (dlgV) {
      dlgV.addEventListener('close', () => { VIEW.id = ''; if (st.editing) { st.editing = ''; afterChange(); } $n('qn-v-card').replaceChildren(); });
      // a click on the blurred page around the note closes it (not while editing, so nothing typed is lost by accident)
      dlgV.addEventListener('click', (e) => { if (e.target === dlgV && !st.editing) dlgV.close(); });
    }
    const myActions = () => {
      const out = []; if (!A.user) return out;
      st.notes.forEach((n) => (n.actions || []).forEach((a) => { if (a.email === A.user.email) out.push(Object.assign({ note: n.title, noteId: n.id }, a)); }));
      return out;
    };
    return { open, load, select, startNew, myActions, get notes() { return st.notes; } };
  })();
  document.addEventListener('co-open-task', (e) => { const el = document.querySelector('[data-uid="' + CSS.escape(e.detail) + '"]'); if (el) el.click(); else { dash.setParams({ tab: 'tasks', stage: 'all' }); setTimeout(() => { const x = document.querySelector('[data-uid="' + CSS.escape(e.detail) + '"]'); if (x) x.click(); }, 300); } });

  /* ================= Live IST clock (header) ================= */
  (() => {
    const el = document.getElementById('clock'); if (!el) return;
    const digits = el.querySelector('.clk-t'), date = el.querySelector('.clk-d'), ring = el.querySelector('.clk-ring');
    let h24 = LS.get('co.clock24', '') === '1', last = '';
    const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const parts = () => { const o = {}; new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).forEach((p) => { o[p.type] = p.value; }); return o; };
    const paint = () => {
      const o = parts(), H = +o.hour, M = o.minute, S2 = +o.second;
      const hh = h24 ? String(H).padStart(2, '0') : String(H % 12 || 12).padStart(2, '0');
      const txt = hh + ':' + M;
      if (txt !== last) {
        // Each changed digit flips in.
        const prev = last; last = txt;
        digits.replaceChildren(...txt.split('').map((c, i) => { const sp = document.createElement('span'); sp.className = c === ':' ? 'clk-colon' : 'clk-dg'; sp.textContent = c; if (prev && prev[i] !== c && !REDUCED) sp.classList.add('flip'); return sp; }));
        if (!h24) { const ap = document.createElement('span'); ap.className = 'clk-ap'; ap.textContent = H < 12 ? 'AM' : 'PM'; digits.append(ap); }
        date.replaceChildren(Object.assign(document.createElement('b'), { textContent: o.weekday }), ' ' + o.day + ' ' + MON[+o.month - 1]);
        el.setAttribute('aria-label', 'India Standard Time ' + txt + (h24 ? '' : (H < 12 ? ' AM' : ' PM')) + ', ' + o.weekday + ' ' + o.day + ' ' + MON[+o.month - 1]);
      }
      ring.style.setProperty('--s', S2 / 60);
    };
    el.addEventListener('click', () => { h24 = !h24; LS.set('co.clock24', h24 ? '1' : null); last = ''; paint(); toast(h24 ? '24-hour clock' : '12-hour clock'); });
    paint(); setInterval(paint, 1000);
  })();

  /* ================= Admin: reminder and presence settings ================= */
  const ST = { s: null };
  async function loadSettings() {
    if (A.mode !== 'auth' || !isOwner()) return;
    try { const b = await callApi({ action: 'settings' }); if (b.ok) { ST.s = b.settings; fillSettings(); } } catch (e) { /* older web app */ }
  }
  function fillSettings() {
    const s2 = ST.s; if (!s2) return;
    const $s = (id) => document.getElementById(id);
    $s('st-morning').value = s2.morning; $s('st-evening').value = s2.evening; $s('st-email').checked = !!s2.email; $s('st-presence').checked = s2.presence !== false; $s('st-model').value = s2.model || 'auto';
    $s('st-chat').value = ''; $s('st-chat').placeholder = s2.chat ? 'Connected. Paste a new link to replace it, or clear below.' : 'https://chat.googleapis.com/v1/spaces/…';
    $s('st-chat-clear').hidden = !s2.chat;
    if (AL.fill) AL.fill();
  }
  document.getElementById('st-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const $s = (id) => document.getElementById(id), body = { action: 'saveSettings', morning: $s('st-morning').value, evening: $s('st-evening').value, email: $s('st-email').checked, presence: $s('st-presence').checked, model: $s('st-model').value };
    if ($s('st-chat').value.trim()) body.chat = $s('st-chat').value.trim();
    try { const r = await post(body); ST.s = r.settings; fillSettings(); toast('Reminder settings saved. They apply from the next check (within 10 minutes).'); }
    catch (err) { toast('Not saved: ' + err.message, true); }
  });
  document.getElementById('st-chat-clear').addEventListener('click', async () => {
    try { const r = await post({ action: 'saveSettings', chat: '' }); ST.s = r.settings; fillSettings(); toast('Google Chat reminders turned off.'); } catch (err) { toast('Not saved: ' + err.message, true); }
  });

  /* ================= Delivery alarms =================
     Four daily deadlines (IST): content and creative, each External and Internal. Settings come from the web app
     ("ver", every 30 s), so the owner's changes reach everyone. Each person gets the alarms for work they hold that is
     due today or late; the listed people get all four with the team's numbers. The alarm rings `lead` minutes before
     the deadline, once per deadline per day (a page opened during that window catches up). Only the people listed see or
     hear any of it (header clock, pop-up, sound, vibration). The ringtone is assets/alarm.mp3; if it cannot be loaded, a
     bell made with Web Audio rings instead. */
  const AL = { tick: 0, cur: null, ctx: null, ring: null, snooze: {}, asked: false };
  const AL_DEF = { contentExt: '15:30', contentInt: '18:00', creativeExt: '18:00', creativeInt: '19:00', lead: 15, days: [1, 2, 3, 4, 5], tone: 'vintage', volume: 80, style: 'full', always: ['Sagun', 'Abhist'], only: true };
  const AL_KINDS = [['contentExt', 'Content', 'External'], ['contentInt', 'Content', 'Internal'], ['creativeExt', 'Creative', 'External'], ['creativeInt', 'Creative', 'Internal']];
  const alCfg = () => Object.assign({}, AL_DEF, (S.verBody && S.verBody.alarms) || {}, AL.preview || {});
  const alMin = (t) => { const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/); return m ? +m[1] * 60 + +m[2] : null; };
  const alNow = () => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()); const g = (k) => (p.find((x) => x.type === k) || {}).value; return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday')), min: +g('hour') * 60 + +g('minute'), sec: +g('second') }; };
  const alFmt = (t) => { const m = alMin(t); if (m == null) return t; const h = Math.floor(m / 60), mm = m % 60; return (h % 12 || 12) + ':' + String(mm).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM'); };
  const alFirst = (n) => String(n || '').toLowerCase().trim().split(/[\s@._-]+/)[0];
  const alRings = () => alCfg().only === false || alListed();
  // only = true (Dec 2026): alarms ring only on the dashboards of the people listed (the owner adds more later)
  function alListed() {
    if (!A.user) return false;
    const mine = [alFirst(A.user.name), alFirst(A.user.email), alFirst(myDesigner())].filter(Boolean);
    return (alCfg().always || []).some((n) => mine.includes(alFirst(n)));
  }
  function alSpecial() {
    if (!A.user) return false; if (isOwner()) return true;
    const mine = [alFirst(A.user.name), alFirst(A.user.email), alFirst(myDesigner())].filter(Boolean);
    return (alCfg().always || []).some((n) => mine.includes(alFirst(n)));
  }
  // the tasks behind one deadline: mine (due today or late, not delivered), or the whole team's for the special accounts
  function alTasks(kind, cls) {
    const rs = CO.rows() || [], t = CO.today(), me = myDesigner(), team = alSpecial();
    const due = (r) => r.eta && r.eta <= t && CO.cls(r) === cls;
    if (kind === 'Creative') return rs.filter((r) => r.open && !r.private && due(r) && (team || (me && r.list.includes(me))));
    if (team) return rs.filter((r) => !r.private && due(r) && CT.state(r) === 'open');
    return me ? CT.of(me, rs).open.filter(due) : [];
  }
  function alList() {
    const c = alCfg(), n = alNow(), out = [];
    if (A.mode !== 'auth' || !A.user || !S.tasks || !(c.days || []).includes(n.day) || !alRings()) return out;
    AL_KINDS.forEach(([k, kind, cls]) => { const at = alMin(c[k]); if (at == null) return; const tasks = alTasks(kind, cls); if (!tasks.length && !alSpecial()) return; out.push({ k, kind, cls, at, time: c[k], ring: at - c.lead, tasks }); });
    return out.sort((a, b) => a.at - b.at);
  }
  const alKey = (k) => 'co.al.' + CO.today() + '.' + k;
  const alDone = (k) => { try { return !!localStorage.getItem(alKey(k)); } catch (e) { return !!AL['d' + k]; } };
  const alMark = (k) => { AL['d' + k] = 1; try { localStorage.setItem(alKey(k), '1'); } catch (e) { /* this tab remembers */ } };
  function alCheck() {
    // a card that has finished ringing (or never rings) makes way for the next deadline, so none is missed
    const busy = AL.cur && Date.now() - AL.cur.at0 < 120000;
    if (busy) { alPaint(); return; }
    const n = alNow(), list = alList();
    for (const a of list) {
      const sn = AL.snooze[a.k];
      if (n.min >= a.ring && n.min < a.at && (!alDone(a.k) || (sn && Date.now() >= sn))) { delete AL.snooze[a.k]; alMark(a.k); alFire(a); break; }
    }
    dash.draw('alarm-next');
  }
  setInterval(alCheck, 15000); setTimeout(alCheck, 4000);
  // permissions: sound and system notifications start on the first click or key press (browsers require one)
  const alUnlock = () => {
    try { const AC = window.AudioContext || window.webkitAudioContext; if (AC && !AL.ctx) AL.ctx = new AC(); if (AL.ctx && AL.ctx.state === 'suspended') AL.ctx.resume(); } catch (e) { /* no audio */ }
    if (!AL.asked && 'Notification' in window && Notification.permission === 'default' && A.mode === 'auth') { AL.asked = true; try { Notification.requestPermission(); } catch (e) { /* not supported */ } }
    if (AL.cur && AL.cur.muted && AL.cur.ringing) { AL.cur.muted = false; alSound(true); alPaint(); }
  };
  ['pointerdown', 'keydown'].forEach((ev) => addEventListener(ev, () => { alUnlock(); alTune(); }, { passive: true }));

  /* ---------- the sound ---------- */
  // the ringtone file, fetched and decoded once, only on the dashboards that ring
  const alTune = () => {
    if (!AL.tune && AL.ctx && (alRings() || isOwner())) AL.tune = fetch('assets/alarm.mp3').then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then((b) => new Promise((ok, bad) => AL.ctx.decodeAudioData(b, ok, bad))).catch(() => { AL.tune = null; return null; });
    return AL.tune || Promise.resolve(null);
  };
  function alSound(on) {
    if (AL.ring) { clearInterval(AL.ring.iv); try { if (AL.ring.src) AL.ring.src.stop(AL.ctx.currentTime + 0.3); AL.ring.g.gain.setTargetAtTime(0.0001, AL.ctx.currentTime, 0.05); setTimeout(((g) => () => g.disconnect())(AL.ring.g), 400); } catch (e) { /* stopped */ } AL.ring = null; }
    if (!on) return true;
    const c = alCfg(), ctx = AL.ctx; if (!ctx || ctx.state !== 'running') return false;
    const g = ctx.createGain(); g.gain.value = Math.pow(c.volume / 100, 1.4) * 0.9; const comp = ctx.createDynamicsCompressor(); g.connect(comp); comp.connect(ctx.destination);
    // one strike of a small brass bell: a few inharmonic partials and a metallic tick
    const strike = (t, f, amp, dec) => {
      [[1, 1], [2.32, .5], [4.25, .28], [6.63, .14]].forEach(([r, a]) => { const o = ctx.createOscillator(), e = ctx.createGain(); o.type = 'sine'; o.frequency.value = f * r; e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(amp * a, t + 0.002); e.gain.exponentialRampToValueAtTime(0.0001, t + dec / r * 1.6); o.connect(e); e.connect(g); o.start(t); o.stop(t + dec * 1.7); });
      const len = Math.floor(ctx.sampleRate * 0.012), nb = ctx.createBuffer(1, len, ctx.sampleRate), d = nb.getChannelData(0); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const ns = ctx.createBufferSource(), hp = ctx.createBiquadFilter(), ne = ctx.createGain(); hp.type = 'highpass'; hp.frequency.value = 3500; ne.gain.value = amp * 0.35; ns.buffer = nb; ns.connect(hp); hp.connect(ne); ne.connect(g); ns.start(t);
    };
    const beep = (t, f, dur, amp) => { const o = ctx.createOscillator(), e = ctx.createGain(); o.type = 'square'; o.frequency.value = f; e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(amp, t + 0.005); e.gain.setValueAtTime(amp, t + dur - 0.01); e.gain.exponentialRampToValueAtTime(0.0001, t + dur); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4000; o.connect(lp); lp.connect(e); e.connect(g); o.start(t); o.stop(t + dur + 0.02); };
    // each tone is a pattern that repeats: [length of one cycle in seconds, function scheduling one cycle at t]
    const P = {
      vintage: [3, (t) => { for (let i = 0; i < 36; i++) strike(t + i * 0.058, i % 2 ? 2093 : 1865, 0.55, 0.32); }], // brrring: the hammer between two bells, ~17 strikes a second, then a breath
      school: [2.6, (t) => { for (let i = 0; i < 22; i++) strike(t + i * 0.085, 988, 0.6, 0.6); }],
      chime: [2.4, (t) => { strike(t, 1319, 0.7, 1.4); strike(t + 0.42, 1047, 0.7, 1.6); strike(t + 0.84, 784, 0.7, 2); }],
      digital: [1.6, (t) => { for (let i = 0; i < 4; i++) beep(t + i * 0.14, 2048, 0.08, 0.22); }]
    };
        const ring = AL.ring = { g, iv: 0, src: null };
    alTune().then((buf) => {
      if (AL.ring !== ring) return; // answered or snoozed while the file was loading
      if (buf) { const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.connect(g); src.start(); ring.src = src; return; }
      const [len, play] = P.vintage; let next = ctx.currentTime + 0.05; const sched = () => { while (next < ctx.currentTime + 0.6) { play(next); next += len; } };
      sched(); ring.iv = setInterval(sched, 200);
    });
    return true;
  }

  /* ---------- the alarm clock ---------- */
  const AL_CLOCK = '<svg class="al-clock" viewBox="0 0 120 130" aria-hidden="true"><g class="al-bells"><path class="al-bell l" d="M22 30a20 20 0 0 1 30-14z"/><path class="al-bell r" d="M98 30a20 20 0 0 0-30-14z"/><path class="al-ham" d="M60 8v14"/><circle class="al-hamh" cx="60" cy="7" r="3.5"/></g><path class="al-leg" d="M30 112l-8 12M90 112l8 12"/><circle class="al-rim" cx="60" cy="70" r="44"/><circle class="al-face" cx="60" cy="70" r="37"/><g class="al-ticks"></g><path class="al-hh" d="M60 70V48"/><path class="al-mh" d="M60 70V38"/><circle class="al-pin" cx="60" cy="70" r="3.5"/><g class="al-waves"><path d="M8 40q-6 12 0 24"/><path d="M112 40q6 12 0 24"/><path d="M1 34q-8 18 0 36"/><path d="M119 34q8 18 0 36"/></g></svg>';
  function alClock(time) {
    const w = document.createElement('div'); w.innerHTML = AL_CLOCK; const svg = w.firstChild, m = alMin(time) || 0;
    const tk = svg.querySelector('.al-ticks'); for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6, l = document.createElementNS('http://www.w3.org/2000/svg', 'line'); l.setAttribute('x1', 60 + Math.sin(a) * 31); l.setAttribute('y1', 70 - Math.cos(a) * 31); l.setAttribute('x2', 60 + Math.sin(a) * (i % 3 ? 34 : 35.5)); l.setAttribute('y2', 70 - Math.cos(a) * (i % 3 ? 34 : 35.5)); if (!(i % 3)) l.setAttribute('class', 'q'); tk.append(l); }
    svg.querySelector('.al-hh').style.transform = 'rotate(' + ((m % 720) / 2) + 'deg)'; svg.querySelector('.al-mh').style.transform = 'rotate(' + ((m % 60) * 6) + 'deg)';
    return svg;
  }
  function alFire(a, test) {
    if (!alRings() && !(test && isOwner())) return; // the owner may preview from the Access page
    const rings = true;
    alSound(false); clearTimeout(AL.stopT);
    AL.cur = Object.assign({}, a, { test: !!test, at0: Date.now(), ringing: rings, quiet: !rings });
    AL.cur.muted = !alSound(true);
    alPaint(true);
    if (rings) try { if (navigator.vibrate) navigator.vibrate([400, 150, 400, 150, 400]); } catch (e) { /* none */ }
    if (!test && 'Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
      try { const nt = new Notification('⏰ ' + a.kind + ' delivery · ' + a.cls + ' · due ' + alFmt(a.time), { body: a.tasks.length ? a.tasks.length + (a.tasks.length === 1 ? ' task' : ' tasks') + ' to deliver: ' + a.tasks.slice(0, 3).map((r) => r.brand + ' ' + (r.id || '')).join(', ') : 'Check the team\'s deliveries.', tag: 'co-alarm-' + a.k, requireInteraction: true, silent: !rings, icon: 'assets/favicon.png' }); nt.onclick = () => { focus(); nt.close(); }; } catch (e) { /* not allowed here */ }
    }
    clearInterval(AL.title); const t0 = document.title; let f = 0; AL.title = setInterval(() => { document.title = (f++ % 2) ? t0 : '⏰ ' + a.kind + ' due ' + alFmt(a.time); if (!AL.cur) { clearInterval(AL.title); document.title = t0; } }, 1000);
    // keeps ringing for two minutes at most; the card stays until answered
    clearTimeout(AL.stopT); AL.stopT = setTimeout(() => { alSound(false); if (AL.cur) { AL.cur.quiet = true; alPaint(); } }, 120000);
  }
  function alStop(snooze) {
    const a = AL.cur; if (!a) return; alSound(false); clearTimeout(AL.stopT); AL.cur = null;
    if (snooze && !a.test) { const n = alNow(); if (n.min + 5 < a.at) AL.snooze[a.k] = Date.now() + 5 * 60000; }
    const el = document.getElementById('al-pop'); if (el) { el.classList.remove('in'); setTimeout(() => el.remove(), 250); }
    dash.draw('alarm-next');
  }
  function alPaint(first) {
    const a = AL.cur; if (!a) return; const c = alCfg();
    let el = document.getElementById('al-pop');
    if (!el || first) {
      if (el) el.remove(); el = document.createElement('div'); el.id = 'al-pop'; el.className = 'al-pop ' + (c.style === 'banner' ? 'banner' : 'full'); el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-live', 'assertive'); el.setAttribute('aria-label', a.kind + ' delivery alarm');
      const card = document.createElement('div'); card.className = 'al-card'; card.style.setProperty('--al', a.kind === 'Content' ? '#ff5a26' : 'var(--primary)');
      const stage = document.createElement('div'); stage.className = 'al-stage'; stage.append(alClock(a.time));
      const body = document.createElement('div'); body.className = 'al-body';
      const tag = document.createElement('div'); tag.className = 'al-tags'; [a.kind, a.cls].forEach((x) => { const s0 = document.createElement('span'); s0.textContent = x; tag.append(s0); }); if (a.test) { const s0 = document.createElement('span'); s0.className = 'test'; s0.textContent = 'Test'; tag.append(s0); }
      const h = document.createElement('h2'); h.textContent = a.kind + ' delivery due at ' + alFmt(a.time);
      const cd = document.createElement('p'); cd.className = 'al-cd';
      const ul = document.createElement('ul'); ul.className = 'al-list';
      const team = alSpecial(), rows = a.tasks || [];
      if (rows.length) {
        const sub = document.createElement('p'); sub.className = 'al-sub'; sub.textContent = (team ? 'Still open across the team: ' : 'Yours to deliver: ') + rows.length + (rows.length === 1 ? ' task' : ' tasks'); body.append(tag, h, cd, sub);
        rows.slice(0, 5).forEach((r) => { const li = document.createElement('li'); li.dataset.uid = r.uid; li.tabIndex = 0; const b = document.createElement('b'); b.textContent = r.brand; const sp = document.createElement('span'); sp.textContent = ' · ' + CO.topicText(r); const m = document.createElement('small'); const dd = CO.diffDays(CO.today(), r.eta); m.textContent = [r.id, team && r.list && r.list.length ? r.list.join(', ') : (kindOwner(r, a.kind)), dd < 0 ? (-dd) + 'd late' : 'due today'].filter(Boolean).join(' · '); li.append(b, sp, m); li.addEventListener('click', () => { alStop(true); if (window.CO_openTask) window.CO_openTask(r.uid); }); li.addEventListener('keydown', (e) => { if (e.key === 'Enter') li.click(); }); ul.append(li); });
        if (rows.length > 5) { const li = document.createElement('li'); li.className = 'more'; li.textContent = '+ ' + (rows.length - 5) + ' more'; ul.append(li); }
        body.append(ul);
      } else { const sub = document.createElement('p'); sub.className = 'al-sub'; sub.textContent = team ? 'Nothing open for this deadline. All clear.' : 'Check your deliveries for this deadline.'; body.append(tag, h, cd, sub); }
      const act = document.createElement('div'); act.className = 'al-act';
      const go = document.createElement('button'); go.type = 'button'; go.className = 'co-btn'; go.textContent = team ? 'Open tasks' : 'Open my work'; go.addEventListener('click', () => { alStop(true); dash.setParams({ tab: team ? 'tasks' : 'mine' }); });
      const sz = document.createElement('button'); sz.type = 'button'; sz.className = 'co-btn al-snz'; sz.textContent = 'Snooze 5 min'; sz.addEventListener('click', () => alStop(true));
      const okb = document.createElement('button'); okb.type = 'button'; okb.className = 'co-btn primary al-ok'; okb.textContent = 'I\'m on it'; okb.addEventListener('click', () => alStop(false));
      act.append(go, sz, okb); body.append(act);
      const mute = document.createElement('p'); mute.className = 'al-tap'; mute.textContent = 'Tap anywhere to hear the alarm'; body.append(mute);
      card.append(stage, body); el.append(card); document.body.append(el);
      el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); alStop(true); } });
      requestAnimationFrame(() => { el.classList.add('in'); okb.focus({ preventScroll: true }); });
    }
    const n = alNow(), left = Math.max(0, (a.at - n.min) * 60 - n.sec);
    el.querySelector('.al-cd').textContent = left > 0 ? 'In ' + Math.floor(left / 60) + ' min ' + String(left % 60).padStart(2, '0') + ' s' : 'Due now';
    el.classList.toggle('muted', !!a.muted); el.classList.toggle('quiet', !!a.quiet || !!a.muted);
    const sn = el.querySelector('.al-snz'); if (sn) sn.hidden = !a.test && n.min + 5 >= a.at;
    clearTimeout(AL.cdT); AL.cdT = setTimeout(() => { if (AL.cur === a) alPaint(); }, 1000);
  }
  const kindOwner = (r, kind) => (kind === 'Content' ? r.owner : '') || '';
  // the next deadline in the header: hidden when nothing is left today; pulses during the alarm window
  dash.draw('alarm-next', (el) => {
    el.replaceChildren(); const n = alNow(), list = alList().filter((a) => a.at > n.min); if (!list.length) return;
    const a = list[0], mins = a.at - n.min, b = document.createElement('button'); b.type = 'button'; b.className = 'al-next' + (n.min >= a.ring ? ' hot' : '');
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="7"/><path d="M12 9.5V13l2.2 1.6M5 5l2.5-2M19 5l-2.5-2M8 20l-1.5 2M16 20l1.5 2"/></svg>';
    const t = document.createElement('span'); t.innerHTML = ''; const k = document.createElement('small'); k.textContent = a.kind + ' · ' + (a.cls === 'External' ? 'Ext' : 'Int'); const v = document.createElement('b'); v.textContent = mins >= 60 ? alFmt(a.time) : 'in ' + mins + ' min'; t.append(k, v); b.append(t);
    b.title = 'Next delivery deadline: ' + a.kind + ' (' + a.cls + ') at ' + alFmt(a.time) + (a.tasks.length ? ', ' + a.tasks.length + (a.tasks.length === 1 ? ' task' : ' tasks') : '') + '. The alarm rings ' + alCfg().lead + ' minutes before.' + (list.length > 1 ? '\nThen: ' + list.slice(1).map((x) => x.kind + ' ' + x.cls + ' ' + alFmt(x.time)).join(', ') : '');
    b.addEventListener('click', () => { alUnlock(); alFire(a, true); AL.cur.quiet = true; AL.cur.muted = false; alSound(false); alPaint(); });
    el.append(b);
  });

  /* ---------- the owner's controls (Access page) ---------- */
  (() => {
    const f = document.getElementById('al-form'); if (!f) return;
    const $a = (id) => document.getElementById('al-' + id), DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    DAYS.forEach((d, i) => { const l = document.createElement('label'); l.className = 'al-day'; const c = document.createElement('input'); c.type = 'checkbox'; c.value = i; l.append(c, document.createTextNode(d)); $a('days').append(l); });
    const read = () => ({ only: $as('only').checked, remote: $as('remote').value, contentExt: $a('contentExt').value, contentInt: $a('contentInt').value, creativeExt: $a('creativeExt').value, creativeInt: $a('creativeInt').value, lead: +$a('lead').value, days: [...$a('days').querySelectorAll('input:checked')].map((x) => +x.value), tone: $a('tone').value, volume: +$a('volume').value, style: $a('style').value, always: $a('always').value.split(',').map((x) => x.trim()).filter(Boolean) });
    const fill = () => { const c = Object.assign({}, AL_DEF, (ST.s && ST.s.alarms) || (S.verBody && S.verBody.alarms) || {}); ['contentExt', 'contentInt', 'creativeExt', 'creativeInt', 'lead', 'tone', 'volume', 'style'].forEach((k) => { $a(k).value = c[k]; }); $a('always').value = (c.always || []).join(', '); $a('vol-o').textContent = c.volume + '%'; $a('days').querySelectorAll('input').forEach((x) => { x.checked = (c.days || []).includes(+x.value); }); };
    const fillRemote = () => { const c = Object.assign({ remote: 'chat' }, (ST.s && ST.s.alarms) || (S.verBody && S.verBody.alarms) || {}); $as('remote').value = c.remote || 'chat'; $as('chat-st').textContent = ST.s ? (ST.s.chatApp ? '· connected' : '· not connected yet, alarms go by email') : ''; };
    AL.fill = () => { fill(); fillRemote(); const c = Object.assign({}, AL_DEF, (ST.s && ST.s.alarms) || (S.verBody && S.verBody.alarms) || {}); $as('only').checked = c.only !== false; }; setTimeout(AL.fill, 0);
    $as('push-test').addEventListener('click', async () => {
      try { const r = await post({ action: 'alarmPushTest' }); toast(r.via === 'chat' ? 'Test sent to your Google Chat.' : 'Test sent to your email. ' + (r.note || '')); }
      catch (err) { toast('Test not sent: ' + err.message + (/unknown_action/.test(err.message) ? '. The web app needs the latest Code.gs.' : ''), true); }
    });
    $a('volume').addEventListener('input', () => { $a('vol-o').textContent = $a('volume').value + '%'; });
    $a('test').addEventListener('click', () => { alUnlock(); AL.preview = read(); const n = alNow(), c = AL.preview, a = { k: 'creativeExt', kind: 'Creative', cls: 'External', time: c.creativeExt, at: alMin(c.creativeExt), tasks: alTasks('Creative', 'External') }; alFire(a, true); setTimeout(() => { AL.preview = null; }, 200); void n; });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { const r = await post({ action: 'saveSettings', alarms: read() }); ST.s = r.settings; if (S.verBody) S.verBody.alarms = Object.assign({}, AL_DEF, r.settings.alarms || {}); fill(); dash.draw('alarm-next'); toast('Delivery alarms saved. Everyone\'s dashboard picks them up within a minute.'); }
      catch (err) { toast('Not saved: ' + err.message, true); }
    });
  })();

  /* ================= Team activity feed (for the bell) ================= */
  const FD = { entries: [], at: 0 };
  async function loadFeed(force) {
    if (A.mode !== 'auth' || !A.user || (!force && Date.now() - FD.at < 110 * 1000)) return;
    FD.at = Date.now();
    try { const b = await callApi({ action: 'feed' }); if (b.ok) { FD.entries = b.entries || []; syncControls(); dash.draw('np-list'); } } catch (e) { /* older web app */ }
  }
  setInterval(() => { if (document.visibilityState === 'visible') loadFeed(); }, 60 * 1000);

  /* ================= Google Calendar and Meet ================= */
  /*
   * Each person connects their own calendar, read-only, in their own browser (Google's consent screen).
   * The access token stays in this browser tab (session storage, about an hour) and is never sent to the web app.
   */
  const CAL = { token: '', exp: 0, events: null, err: '', busy: false };
  try { const t = JSON.parse(sessionStorage.getItem('co.calToken') || 'null'); if (t && t.exp > Date.now() + 60000) { CAL.token = t.token; CAL.exp = t.exp; } } catch (e) { /* none */ }
  const CAL_SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly';
  function calConnect() {
    gis().then(() => {
      if (!google.accounts.oauth2) throw new Error('Google sign-in did not load');
      const client = google.accounts.oauth2.initTokenClient({
        client_id: A.clientId, scope: CAL_SCOPE, hint: A.user ? A.user.email : undefined, prompt: LS.get('co.cal', '') === '1' ? '' : 'consent',
        callback: (r) => {
          if (!r || r.error || !r.access_token) { CAL.err = r && r.error === 'access_denied' ? 'Calendar access was not allowed.' : 'Google Calendar did not connect' + (r && r.error ? ' (' + r.error + ')' : '') + '.'; dash.draw('cal'); return; }
          CAL.token = r.access_token; CAL.exp = Date.now() + (Number(r.expires_in) || 3600) * 1000; CAL.err = '';
          try { sessionStorage.setItem('co.calToken', JSON.stringify({ token: CAL.token, exp: CAL.exp })); } catch (e) { /* ignore */ }
          LS.set('co.cal', '1'); calLoad(true);
        },
        error_callback: (e) => { CAL.err = e && e.type === 'popup_closed' ? '' : 'Google Calendar did not connect. Allow pop-ups for this page and try again.'; dash.draw('cal'); }
      });
      client.requestAccessToken();
    }).catch((e) => { CAL.err = e.message; dash.draw('cal'); });
  }
  // First choice: the web app reads the signed-in person's own calendar, so nobody has to connect anything.
  async function calServer(force) {
    if (A.mode !== 'auth' || CAL.busy || (!force && CAL.via === 'server' && Date.now() - CAL.at < 2 * 60 * 1000)) return;
    CAL.busy = true;
    try {
      const b = await callApi({ action: 'meetings' });
      if (b.ok) { const now = new Date(); CAL.events = (b.events || []).filter((e) => new Date(e.end) > now).map((e) => Object.assign({ allDay: false }, e)); CAL.limited = CAL.events.some((e) => e.limited || /^(Private event|Busy \(details hidden\))$/.test(e.title)); if (CAL.token) { CAL.busy = false; return calLoad(true); } CAL.via = 'server'; CAL.server = true; CAL.err = ''; CAL.at = Date.now(); }
      else { CAL.server = false; CAL.serverErr = b.error || 'error'; }
    } catch (e) { if (e instanceof AuthLost) return; CAL.server = false; CAL.serverErr = 'error'; }
    CAL.busy = false; dash.draw('cal'); syncControls(); dash.draw('np-list');
  }
  async function calLoad(force) {
    if (CAL.via === 'server' && !CAL.token) return calServer(force);
    // When the personal connection expires (about an hour), go back to the automatic copy instead of an empty card.
    if (!CAL.token || CAL.exp < Date.now() + 30000) { CAL.token = ''; if (CAL.via === 'token') { CAL.via = ''; CAL.server = undefined; CAL.events = null; } dash.draw('cal'); return; }
    if (CAL.busy || (!force && CAL.events && Date.now() - CAL.at < 4 * 60 * 1000)) return;
    CAL.busy = true;
    try {
      const now = new Date(), u = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
      u.searchParams.set('timeMin', new Date(now - 60 * 60 * 1000).toISOString()); u.searchParams.set('timeMax', new Date(+now + 14 * 864e5).toISOString());
      u.searchParams.set('singleEvents', 'true'); u.searchParams.set('orderBy', 'startTime'); u.searchParams.set('maxResults', '25');
      const res = await fetch(u.toString(), { headers: { Authorization: 'Bearer ' + CAL.token } });
      if (res.status === 401) { CAL.token = ''; sessionStorage.removeItem('co.calToken'); throw new Error('expired'); }
      if (res.status === 403) {
        // Google says which project and gives the link to switch the API on; keep only a Google Cloud link.
        let msg = ''; try { msg = ((await res.json()).error || {}).message || ''; } catch (e2) { /* no body */ }
        const m = msg.match(/https:\/\/console\.(?:developers|cloud)\.google\.com\/apis\/api\/calendar-json\.googleapis\.com\/overview\?project=\d+/);
        CAL.off = true; CAL.enableUrl = m ? m[0] : 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com';
        throw new Error(isOwner() ? 'The Google Calendar API is switched off in the Google Cloud project, so meetings cannot load. Switch it on, wait a minute, then press Try again.' : 'Meetings will show here once the admin switches on the Google Calendar API.');
      }
      CAL.off = false;
      const body = await res.json();
      CAL.events = (body.items || []).filter((e) => e.status !== 'cancelled' && !(e.attendees || []).some((a) => a.self && a.responseStatus === 'declined')).map((e) => {
        const meet = e.hangoutLink || ((e.conferenceData && e.conferenceData.entryPoints) || []).filter((p) => p.entryPointType === 'video').map((p) => p.uri)[0] || '';
        return { id: e.id, title: e.summary || '(No title)', start: e.start.dateTime || e.start.date, end: e.end.dateTime || e.end.date, allDay: !e.start.dateTime, meet: /^https:\/\/meet\.google\.com\//.test(meet) ? meet : '', link: /^https:\/\/www\.google\.com\/calendar\//.test(e.htmlLink || '') ? e.htmlLink : '',
          people: (e.attendees || []).filter((a) => !a.resource).map((a) => ({ name: a.displayName || a.email.split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), email: a.email, self: !!a.self, rsvp: a.responseStatus })) };
      }).filter((e) => !e.allDay && new Date(e.end) > now);
      CAL.err = ''; CAL.at = Date.now(); CAL.via = 'token'; CAL.limited = false;
    } catch (e) { if (e.message !== 'expired') CAL.err = e.message; if (CAL.via === 'token' && !CAL.token) { CAL.via = ''; CAL.server = undefined; } }
    CAL.busy = false; dash.draw('cal'); syncControls(); dash.draw('np-list');
  }
  setInterval(() => { if ((CAL.token || CAL.via === 'server') && document.visibilityState === 'visible') calLoad(); }, 60 * 1000);
  const fmtRange = (a, b) => CO.istTime(a) + ' – ' + CO.istTime(b);
  const untilText = (iso) => { const m = Math.round((new Date(iso) - Date.now()) / 60000); if (m <= 0) return 'Now'; if (m < 60) return 'in ' + m + ' min'; const h = Math.floor(m / 60); return m < 24 * 60 ? 'in ' + h + ' h ' + (m % 60 ? (m % 60) + ' min' : '') : CO.istDateTime(iso); };
  function meetingNote(ev) {
    NB.startNew('meeting', ev.title + ' · ' + CO.fmtDate(CO.today()) + '\n' + ev.people.filter((p) => !p.self).slice(0, 8).map((p) => '@' + p.name).join(' ') + '\n');
  }

  dash.draw('cal', (el) => {
    el.replaceChildren();
    const head = document.createElement('div'); head.className = 'co-card-head';
    const hd = document.createElement('div'); const h = document.createElement('h2'); h.className = 'co-h2'; h.textContent = 'Meetings'; const n = document.createElement('p'); n.className = 'co-note'; n.textContent = 'Your Google Calendar, today and the next two days.'; hd.append(h, n); head.append(hd);
    el.append(head); collapser(el, 'cal', 'Meetings');
    if (A.mode !== 'auth') return;
    if (CAL.server === undefined && !CAL.token) { const p = document.createElement('p'); p.className = 'co-note'; p.textContent = 'Loading your meetings…'; el.append(p); calServer(); return; }
    if (!CAL.token && CAL.via !== 'server') {
      const box = document.createElement('div'); box.className = 'cal-empty';
      const p = document.createElement('p'); p.textContent = (CAL.serverErr === 'not_shared' ? 'Your calendar is not shared inside the company, so connect it here (or ask the admin to turn on company-wide calendar sharing). ' : '') + (LS.get('co.cal', '') === '1' ? 'Reconnect to show your next meetings (Google asks again every hour or so).' : 'See your next meeting, who is in it and a Join button for Google Meet. Read-only; only you see your calendar.');
      const b = document.createElement('button'); b.type = 'button'; b.className = 'co-btn primary'; b.textContent = LS.get('co.cal', '') === '1' ? 'Show my meetings' : 'Connect Google Calendar'; b.addEventListener('click', calConnect);
      if (GAS) { p.textContent = CAL.serverErr === 'not_shared' ? 'Your calendar is not shared inside the company, so meetings cannot be shown here. Ask the admin to turn on company-wide calendar sharing.' : 'Your meetings could not be read from Google Calendar right now. They will appear here once they can.'; box.append(p); el.append(box); return; } // the connect button needs Google sign-in, which cannot run inside Apps Script
      box.append(p, b); if (CAL.err) { const e = document.createElement('p'); e.className = 'co-note bad'; e.textContent = CAL.err; box.append(e); }
      el.append(box); return;
    }
    if (CAL.off) {
      const box = document.createElement('div'); box.className = 'cal-empty'; const p = document.createElement('p'); p.className = 'bad'; p.textContent = CAL.err; box.append(p);
      const row = document.createElement('div'); row.className = 'cal-acts';
      if (isOwner()) { const a = document.createElement('a'); a.className = 'co-btn primary'; a.href = CAL.enableUrl; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Switch on in Google Cloud'; row.append(a); }
      const r = document.createElement('button'); r.type = 'button'; r.className = 'co-btn'; r.textContent = 'Try again'; r.addEventListener('click', () => calLoad(true)); row.append(r); box.append(row);
      el.append(box); return;
    }
    if (!CAL.events) { const p = document.createElement('p'); p.className = 'co-note'; p.textContent = CAL.err || 'Loading your calendar…'; el.append(p); calLoad(); return; }
    if (CAL.err) { const p = document.createElement('p'); p.className = 'co-note bad'; p.textContent = CAL.err; el.append(p); }
    const evs = CAL.events; if (!evs.length) { const p = document.createElement('p'); p.className = 'cal-free'; p.textContent = 'No meetings in the next three days.'; el.append(p); return; }
    // When the calendar only shares busy times with the dashboard, offer the person's own read-only connection (names + Meet links).
    if (CAL.limited && CAL.via !== 'token' && !GAS) {
      const tip = document.createElement('div'); tip.className = 'cal-limited';
      const tx = document.createElement('p'); tx.textContent = 'Meeting names and Meet links are hidden by your calendar sharing.';
      const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'co-btn primary'; bt.textContent = 'Show names & Meet links'; bt.addEventListener('click', calConnect);
      tip.append(tx, bt); el.append(tip);
    }
    const dur = (e) => { const m = Math.round((new Date(e.end) - new Date(e.start)) / 60000); return m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min'; };
    const day = (iso) => { const d = new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), t = CO.today(); return d === t ? 'Today' : d === CO.addDays(t, 1) ? 'Tomorrow' : new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }); };
    const next = evs[0], live = new Date(next.start) <= new Date();
    const card = document.createElement('div'); card.className = 'cal-next' + (live ? ' live' : '');
    const when = document.createElement('span'); when.className = 'cal-when'; when.textContent = live ? 'Happening now' : 'Next · ' + untilText(next.start);
    const t = document.createElement('b'); t.className = 'cal-title'; t.textContent = next.title;
    const tm = document.createElement('span'); tm.className = 'cal-time'; tm.textContent = day(next.start) + ' · ' + fmtRange(next.start, next.end) + ' IST · ' + dur(next);
    const ppl = document.createElement('span'); ppl.className = 'cal-ppl';
    next.people.slice(0, 5).forEach((p) => { const a = CO.av(p.name); a.title = p.name + (p.rsvp === 'accepted' ? ' · going' : p.rsvp === 'tentative' ? ' · maybe' : ''); ppl.append(a); });
    if (next.people.length > 5) ppl.append(Object.assign(document.createElement('span'), { className: 'cal-more', textContent: '+' + (next.people.length - 5) }));
    const acts = document.createElement('div'); acts.className = 'cal-acts';
    if (next.meet) { const j = document.createElement('a'); j.className = 'co-btn primary'; j.href = next.meet; j.target = '_blank'; j.rel = 'noopener'; j.textContent = 'Join Google Meet'; acts.append(j); }
    const nt = document.createElement('button'); nt.type = 'button'; nt.className = 'co-btn'; nt.textContent = 'Take notes'; nt.addEventListener('click', () => meetingNote(next)); acts.append(nt);
    card.append(when, t, tm); if (next.people.length) card.append(ppl); card.append(acts); el.append(card);
    // Today and the next two days by default; later meetings (up to two weeks) behind "Show more".
    const limit = CO.addDays(CO.today(), 2), dayOf = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const near = evs.slice(1).filter((e) => dayOf(e.start) <= limit), later = evs.slice(1).filter((e) => dayOf(e.start) > limit);
    const SHOW = 4, every = near.concat(later), rest = CAL.more ? every : near.slice(0, SHOW), hiddenN = every.length - rest.length;
    const moreBtn = () => { if (!hiddenN && !CAL.more) return; const b = document.createElement('button'); b.type = 'button'; b.className = 'co-link cal-more-btn'; b.textContent = CAL.more ? 'Show fewer' : 'Show ' + hiddenN + ' more meeting' + (hiddenN === 1 ? '' : 's') + (later.length ? ' (next 2 weeks)' : ''); b.setAttribute('aria-expanded', String(!!CAL.more)); b.addEventListener('click', () => { flip(() => { CAL.more = !CAL.more; dash.draw('cal'); }); }); el.append(b); };
    if (rest.length) {
      const ul = document.createElement('ul'); ul.className = 'cal-list';
      let lastDay = day(next.start);
      rest.forEach((e) => {
        const d = day(e.start);
        if (d !== lastDay) { const h = document.createElement('li'); h.className = 'cal-day'; h.textContent = d; ul.append(h); lastDay = d; }
        const li = document.createElement('li');
        const a = document.createElement('span'); a.className = 'cal-li-t'; a.textContent = CO.istTime(e.start);
        const b2 = document.createElement('span'); b2.className = 'cal-li-n'; const nm = document.createElement('b'); nm.textContent = e.title; const sm = document.createElement('small'); sm.textContent = dur(e) + (e.people.length ? ' · ' + e.people.length + ' people' : ''); b2.append(nm, sm); b2.title = e.people.map((p) => p.name).join(', ');
        li.append(a, b2);
        if (e.meet) { const j = document.createElement('a'); j.href = e.meet; j.target = '_blank'; j.rel = 'noopener'; j.className = 'cal-join'; j.textContent = 'Join'; li.append(j); }
        ul.append(li);
      });
      el.append(ul);
    }
    if (CAL.more || hiddenN) moreBtn();
  });

  /* ================= Sign-in ================= */
  const gate = document.getElementById('gate');
  const $g = (id) => document.getElementById(id);
  const G = { tab: 'login', cred: null, credAt: 0, unknown: null };
  let gisReady = null;
  function gis() {
    if (!gisReady) {
      gisReady = new Promise((res, rej) => {
        if (window.google && google.accounts && google.accounts.id) return res();
        const sc = document.createElement('script');
        sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true;
        sc.onload = () => res(); sc.onerror = () => { gisReady = null; rej(new Error('Google sign-in could not load. Turn off ad or privacy blockers for this page and reload.')); };
        document.head.append(sc);
      }).then(() => {
        google.accounts.id.initialize({ client_id: A.clientId, callback: (r) => onCredential(r.credential), auto_select: true, cancel_on_tap_outside: true, itp_support: true, use_fedcm_for_prompt: true });
      });
    }
    return gisReady;
  }
  const gateMsg = (text, bad) => { const m = $g('gate-msg'); m.textContent = text || ''; m.classList.toggle('bad', !!bad); };
  function gateTab(t) {
    G.tab = t;
    $g('gate-state').hidden = true; $g('gate-tabs').hidden = false;
    document.querySelectorAll('[data-gtab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.gtab === t)));
    document.querySelectorAll('[data-gpanel]').forEach((p) => { p.hidden = p.dataset.gpanel !== t; });
    const asMe = !!(G.cred && G.unknown && t === 'signup');
    $g('gate-asme').hidden = !asMe; $g('g-signup').hidden = asMe;
    if (asMe) $g('gate-asme').textContent = 'Request access as ' + G.unknown.email;
  }
  function gateState(title, text, again, go) {
    $g('gate-tabs').hidden = true; document.querySelectorAll('[data-gpanel]').forEach((p) => { p.hidden = true; });
    $g('gate-state').hidden = false; $g('gs-title').textContent = title; $g('gs-text').textContent = text; $g('gs-again').hidden = !again;
    const old = document.getElementById('gs-go'); if (old) old.remove();
    if (go === 'bulk') { const a = document.createElement('a'); a.id = 'gs-go'; a.className = 'co-btn primary'; a.textContent = 'Open Bulk deliveries'; a.target = '_top'; a.href = (window.CO_GAS_URL ? window.CO_GAS_URL + '?page=bulk' : 'bulk/'); $g('gs-text').after(a); }
    gateMsg('');
  }
  let gateNote = '';
  async function showGate(msg) {
    document.body.dataset.gate = '1'; gate.hidden = false; hideBoot();
    // The one-off message (e.g. 'You are signed out.') is read once per page and kept, so a second draw of the gate cannot blank it.
    try { const g0 = sessionStorage.getItem('co.gatemsg'); if (g0) { gateNote = g0; sessionStorage.removeItem('co.gatemsg'); } } catch (e) { /* ignore */ }
    const m = msg || gateNote;
    gateTab(G.tab); gateMsg(m);
    $g('gate-domains').textContent = A.domains.map((d) => '@' + d).join(' or ');
    if (GAS) { // inside Apps Script Google has already signed the person in: one button instead of Google's
      ['g-login', 'g-signup'].forEach((id) => { const host = $g(id); if (!host) return; host.replaceChildren(); if (id === 'g-signup') return; const b = document.createElement('button'); b.type = 'button'; b.className = 'co-btn primary gas-go'; b.textContent = 'Continue with my Google account'; b.addEventListener('click', () => gasSignin('login')); host.append(b); });
      return;
    }
    try {
      await gis();
      const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
      const opts = (text) => ({ type: 'standard', theme: dark ? 'filled_black' : 'outline', size: 'large', text, shape: 'pill', logo_alignment: 'left', width: 280 });
      google.accounts.id.renderButton($g('g-login'), opts('signin_with'));
      google.accounts.id.renderButton($g('g-signup'), opts('signup_with'));
      if (!m) google.accounts.id.prompt();
    } catch (e) { gateMsg(e.message, true); }
  }
  function onCredential(cred) { if (!cred) return; G.cred = cred; G.credAt = Date.now(); signin(G.tab === 'signup' ? 'signup' : 'login'); }
  async function signin(intent) {
    if (!G.cred || Date.now() - G.credAt > 50 * 60 * 1000) { G.cred = null; gateTab(intent === 'signup' ? 'signup' : 'login'); gateMsg('Click the Google button to continue.'); return; }
    gateMsg('Checking your access…');
    let body;
    try {
      const res = await fetch(A.url, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'signin', idToken: G.cred, intent, profile: intent === 'signup' ? { team: $g('gate-team').value, note: $g('gate-note').value } : undefined }) });
      body = parse(await res.text());
    } catch (e) { gateMsg('Could not reach the dashboard server. Check your connection and try again.', true); return; }
    signinResult(body);
  }
  // What the web app said about a sign-in (Google button, or Apps Script's own sign-in), shown the same way.
  function signinResult(body) {
    const domains = A.domains.map((d) => '@' + d).join(' or ');
    if (!body.ok) {
      if (body.error === 'domain') { G.cred = null; gateMsg(body.email + ' cannot be used here. Sign in with your company Google account (' + domains + ').', true); try { google.accounts.id.disableAutoSelect(); } catch (e) { /* ignore */ } return; }
      if (body.error === 'bad_token') { G.cred = null; gateMsg('Google sign-in did not complete. Try again.', true); return; }
      if (body.error === 'no_email') { gateMsg('Google did not tell the dashboard who you are. Open it while signed in to your company Google account (' + domains + ').', true); return; }
      gateMsg('Sign-in failed: ' + body.error, true); return;
    }
    const who = body.user || {}, first = who.name ? ' ' + who.name.split(' ')[0] : '';
    if (body.status === 'approved') {
      A.session = body.session; LS.set('co.session', body.session);
      G.cred = null; signedIn(body.user); return;
    }
    if (body.status === 'unknown') { G.unknown = who; gateTab('signup'); gateMsg(who.email + ' does not have access yet. Tell us your team and request access.'); return; }
    if (body.status === 'pending') return gateState(body.isNew ? 'Request sent' : 'Waiting for approval', (body.isNew ? 'Thanks' + first + '. ' + who.email + ' does not have access yet, so a request has been sent to the Creative Head.' : 'Your request for ' + who.email + ' is still with the Creative Head.') + ' You will get an email once it is approved, then log in here. Until then the dashboard shows no data.', true);
    if (body.status === 'area') return gateState('No Tracker access', who.email + ' has access to Bulk deliveries only. Open Bulk deliveries, or ask an admin for Tracker access.', false, 'bulk');
    if (body.status === 'denied') return gateState('Request declined', 'The request for ' + who.email + ' was declined. Talk to the Creative Head if you need access.', false);
    return gateState('Access removed', 'Access for ' + who.email + ' has been removed. Talk to the Creative Head if you need it back.', false);
  }
  async function gasSignin(intent, quiet) {
    if (quiet) bootMsg('Signing you in with your Google account…'); else gateMsg('Checking your access…');
    let body;
    try { body = parse(await gasRun({ action: 'gasSignin', intent: intent || 'login', profile: intent === 'signup' ? { team: $g('gate-team').value, note: ($g('gate-note') || {}).value || '' } : undefined }, 60000)); }
    catch (e) { if (quiet) await showGate(); gateMsg('Could not reach the dashboard server. Reload the page to try again.', true); return; }
    if (quiet && !(body.ok && body.status === 'approved')) await showGate(); // a request to send, waiting, declined: show the card
    signinResult(body);
  }
  document.querySelectorAll('[data-gtab]').forEach((b) => b.addEventListener('click', () => { gateTab(b.dataset.gtab); gateMsg(''); }));
  $g('gate-signup').addEventListener('submit', (e) => { e.preventDefault(); if (GAS) gasSignin('signup'); else if (G.cred) signin('signup'); });
  $g('gs-again').addEventListener('click', () => (GAS ? gasSignin('login') : signin('login')));
  $g('gs-other').addEventListener('click', () => { G.cred = null; G.unknown = null; try { google.accounts.id.disableAutoSelect(); } catch (e) { /* ignore */ } gateTab('login'); });

  function signedIn(user) {
    A.user = user; gate.hidden = true; delete document.body.dataset.gate;
    // Signed in: show the dashboard straight away (sections show their own loading state, or the copy saved on this device)
    bootMsg('Loading your tasks…'); setTimeout(hideBoot, 600);
    LS.set('co.me', JSON.stringify(user));
    renderAll();
    DC.get(user.email).then((c) => { if (c && c.body && c.body.ok && S.status !== 'ok') { try { applyData(c.body); S.cached = true; S.refreshing = true; renderAll(); } catch (e) { /* ignore a bad copy */ } } });
    load(false);
    ASH.show(perm('fasty'));
    // Admins see how many access requests are waiting as soon as they open the dashboard.
    if (isAdmin()) callApi({ action: 'ver' }).then((b) => { if (b.ok && typeof b.pending === 'number') { AX.pending = b.pending; syncControls(); } }).catch(() => {});
  }
  /* The session ended or access was removed: forget it and clear the page, so no data stays on screen. */
  let signingOut = false; // a background check that ends during sign-out must not replace the 'signed out' message
  function lostAccess(body) {
    if (signingOut) return;
    const msg = body.error === 'session_expired' ? 'Your sign-in has ended. Log in again to continue.'
      : body.error === 'no_access' ? (body.status === 'Pending' ? 'Your access request is still waiting for approval.' : 'Your access to this dashboard has been removed. Talk to the Creative Head if you need it back.')
      : body.error === 'no_tracker' ? 'Your access is for Bulk deliveries only. Ask an admin if you need Tracker too.'
      : '';
    A.session = ''; LS.set('co.session', null); LS.set('co.me', null); DC.clear();
    if (A.user) { try { sessionStorage.setItem('co.gatemsg', msg); } catch (e) { /* ignore */ } A.user = null; location.reload(); return; }
    showGate(msg);
  }
  document.getElementById('btn-signout').addEventListener('click', async () => {
    signingOut = true;
    try { await callApi({ action: 'signout' }); } catch (e) { /* signing out locally is what matters */ }
    A.session = ''; LS.set('co.session', null); LS.set('co.me', null); DC.clear();
    try { if (window.google && google.accounts) google.accounts.id.disableAutoSelect(); } catch (e) { /* ignore */ }
    try { sessionStorage.setItem('co.gatemsg', 'You are signed out.'); if (GAS) sessionStorage.setItem('co.gasOut', '1'); } catch (e) { /* ignore */ }
    location.reload();
  });

  async function start() {
    if (GAS) {
      A.url = 'gas'; A.mode = 'auth'; A.domains = ['pickrr.com', 'shiprocket.com']; document.body.dataset.mode = 'auth'; document.body.dataset.gas = '1'; if (S.status !== 'ok') S.status = 'loading'; renderAll(); bootMsg('Signing you in with your Google account…');
      // Signed in before on this device: show the dashboard at once (saved person and data), and check the session meanwhile.
      let me0 = null; try { me0 = JSON.parse(LS.get('co.me', 'null')); } catch (e) { me0 = null; }
      if (A.session && me0 && me0.email) {
        signedIn(me0);
        callApi({ action: 'me' }).then((r) => { if (r.ok && JSON.stringify(r.user) !== JSON.stringify(me0)) { A.user = r.user; LS.set('co.me', JSON.stringify(r.user)); renderAll(); } }).catch(() => { /* an ended session is handled by lostAccess */ });
        return;
      }
      if (A.session) { try { const me = await callApi({ action: 'me' }); if (me.ok) { signedIn(me.user); return; } } catch (e) { if (e instanceof AuthLost) return; } }
      let out = false; try { out = sessionStorage.getItem('co.gasOut') === '1'; sessionStorage.removeItem('co.gasOut'); } catch (e) { /* ignore */ }
      if (out) { showGate('You are signed out.'); return; }
      gasSignin('login', true); return; // the opening screen says "Signing you in"; the sign-in card only appears if it is needed
    }
    const url = conn().url;
    if (!url) { A.mode = 'key'; document.body.dataset.mode = 'key'; S.status = 'unconfigured'; renderAll(); return; }
    A.url = url; S.status = 'loading'; renderAll();
    // Fast path: this device has signed in before. Use the saved settings and person at once; the data request itself checks the session.
    let saved = null, me = null; try { saved = JSON.parse(LS.get('co.cfg', 'null')); me = JSON.parse(LS.get('co.me', 'null')); } catch (e) { saved = null; }
    if (saved && saved.auth && A.session && me && me.email) {
      A.mode = 'auth'; A.clientId = saved.clientId; A.domains = saved.domains || []; document.body.dataset.mode = 'auth';
      signedIn(me);
      callApi({ action: 'me' }).then((r) => { if (r.ok && JSON.stringify(r.user) !== JSON.stringify(me)) { A.user = r.user; LS.set('co.me', JSON.stringify(r.user)); renderAll(); } }).catch(() => {});
      return;
    }
    let cfg = null, reached = false;
    try {
      const u = new URL(url); u.searchParams.set('mode', 'config');
      const text = await (await fetch(u.toString(), { redirect: 'follow' })).text(); reached = true;
      cfg = JSON.parse(text);
    } catch (e) { /* unreachable, or an older web app */ }
    if (cfg && cfg.ok && cfg.auth) {
      A.mode = 'auth'; A.clientId = cfg.clientId; A.domains = cfg.domains || []; document.body.dataset.mode = 'auth';
      LS.set('co.cfg', JSON.stringify({ auth: true, clientId: cfg.clientId, domains: cfg.domains || [] }));
      if (A.session) {
        try { const me = await callApi({ action: 'me' }); if (me.ok) { signedIn(me.user); return; } }
        catch (e) { if (e instanceof AuthLost) return; S.status = 'error'; S.error = 'This browser could not reach the web app. Check your connection and click Refresh.'; A.mode = null; renderAll(); return; }
      }
      showGate(); return;
    }
    if (!reached) { S.status = 'error'; S.error = 'This browser could not reach the web app. Check your connection, turn off ad or privacy blockers for this page and click Refresh.'; renderAll(); return; }
    A.mode = 'key'; document.body.dataset.mode = 'key'; load(false);
  }

  /* ================= Fasty: voice assistant =================
     Listens in the browser (Web Speech API: English-India or Hindi), understands with Claude through the web app
     (Script property ANTHROPIC_API_KEY), answers from tools that run here on the live data this person can already see,
     and speaks back (Google natural voice when GOOGLE_TTS_KEY is set, else the best female voice the device has).
     Changes to tasks need Editor access and an on-screen confirmation, and go through the same save as the editor. */
  const ASH = (() => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const st = { msgs: [], busy: false, listening: false, speaking: false, viaVoice: false, ai: null, tts: false, rec: null, audio: null,
      lang: LS.get('co.ashlang', 'en-IN'), style: LS.get('co.ashstyle', 'english'), voiceOn: LS.get('co.ashvoice', '1') !== '0', confirm: null };
    /* Languages: detected from what the person says or types (script, then common words), kept for the conversation
       until they switch; the reply, the voice and the microphone all follow it. */
    const LANGS = [['en-IN', 'English', 'English'], ['hi-IN', 'हिन्दी', 'Hindi'], ['mr-IN', 'मराठी', 'Marathi'], ['bn-IN', 'বাংলা', 'Bengali'], ['ta-IN', 'தமிழ்', 'Tamil'], ['te-IN', 'తెలుగు', 'Telugu'], ['gu-IN', 'ગુજરાતી', 'Gujarati'], ['kn-IN', 'ಕನ್ನಡ', 'Kannada'], ['ml-IN', 'മലയാളം', 'Malayalam'], ['pa-IN', 'ਪੰਜਾਬੀ', 'Punjabi']];
    const HINGLISH = /\b(hai|hain|ho|ka|ke|ki|ko|kitne|kitna|kya|kyun|kyu|kaun|kab|kaise|dikhao|kholo|batao|bata|mera|mere|meri|aaj|kal|mahine|hafte|chalo|karo|kar|do|nahi|nahin|haan|bhi|aur|wala|wali|abhi|sab|kuch|pending|chahiye)\b/gi;
    const MARATHI = /(आहे|आहेत|काय|मला|तुम्ही|किती|कोण|आज|उद्या|झाले|नाही|करा|दाखवा)/;
    function detectLang(t) {
      const x = String(t || '');
      const scripts = [[/[\u0980-\u09FF]/, 'bn-IN'], [/[\u0B80-\u0BFF]/, 'ta-IN'], [/[\u0C00-\u0C7F]/, 'te-IN'], [/[\u0A80-\u0AFF]/, 'gu-IN'], [/[\u0C80-\u0CFF]/, 'kn-IN'], [/[\u0D00-\u0D7F]/, 'ml-IN'], [/[\u0A00-\u0A7F]/, 'pa-IN']];
      for (const [re, code] of scripts) if (re.test(x)) return { lang: code, style: 'native' };
      if (/[\u0900-\u097F]/.test(x)) return { lang: MARATHI.test(x) ? 'mr-IN' : 'hi-IN', style: 'native' };
      const words = x.toLowerCase().match(/[a-z]+/g) || []; if (words.length < 2) return null;
      const hi = (x.match(HINGLISH) || []).length;
      return hi >= 1 && hi / words.length >= 0.15 ? { lang: 'hi-IN', style: 'hinglish' } : { lang: 'en-IN', style: 'english' };
    }
    const replyName = () => (st.style === 'hinglish' ? 'Hinglish (Hindi in Latin script)' : (LANGS.find((l) => l[0] === st.lang) || LANGS[0])[2]);
    const setLang = (lang, style) => { if (lang === st.lang && style === st.style) return; st.lang = lang; st.style = style; LS.set('co.ashlang', lang); LS.set('co.ashstyle', style); if (typeof paintHead === 'function') paintHead(); };
    const el = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; };
    const ICON = {
      mic: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
      send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6"/></svg>',
      x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
      vol: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
      mute: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6"/></svg>'
    };
    const orb = (size) => { const o = el('span', 'orb ' + (size || '')); o.setAttribute('aria-hidden', 'true'); o.innerHTML = '<span class="orb-core"></span><span class="orb-shine"></span><span class="orb-face"><i class="orb-eye"></i><i class="orb-eye"></i><span class="orb-mouth"><i></i><i></i><i></i><i></i></span></span>'; return o; };

    /* ---- UI ---- */
    const fab = el('button', 'ash-fab'); fab.type = 'button'; fab.setAttribute('aria-label', 'Ask Fasty, your dashboard assistant (Alt+A)'); fab.title = 'Ask Fasty (Alt+A)';
    fab.append(el('span', 'fy-glow'), orb(), el('span', 'ash-halo'), el('i', 'fy-spark s1'), el('i', 'fy-spark s2'), el('i', 'fy-spark s3'));
    // Small speech-bubble tips next to Fasty: one pops up every ~2.5 s and stays ~2.5 s. Paused while the assistant is
    // open, while the pointer is on a tip or the tab is in the background. The × hides tips for the rest of the day.
    const hint = el('div', 'fy-hint'); hint.setAttribute('role', 'status'); const hintT = el('button', 'fy-hint-t'); hintT.type = 'button';
    const hintX = el('button', 'fy-hint-x'); hintX.type = 'button'; hintX.setAttribute('aria-label', 'Hide tips for today'); hintX.title = 'Hide tips for today'; hintX.innerHTML = ICON.x;
    hint.append(hintT, hintX); hint.hidden = true;
    // Tips about one's own work for everyone; tips about other people or who is free only for Admins and the owner.
    const TIPS_ALL = ['Need help? Ask me anything', 'Try: “What’s due today for me?”', 'Hindi mein bhi pooch sakte ho', 'Press Alt+A to talk to me', 'Tap the mic and just speak', 'I can open any section for you', 'Ask me for today’s summary'];
    const TIPS_ADMIN = ['Try: “What is Sagun working on?”', 'Try: “Delivered this month?”', 'Try: “Kaun free hai?”', 'Try: “What’s overdue today?”'];
    const tipsNow = () => (A.mode === 'auth' && isAdmin() ? TIPS_ALL.concat(TIPS_ADMIN) : TIPS_ALL);
    const liveTip = () => {
      try {
        const all = CO.status() === 'ok' ? CO.rows() || [] : [];
        const late = all.filter((r) => r.due === 'overdue').length, today = all.filter((r) => r.due === 'today').length;
        const pool = []; if (late) pool.push(late + (late === 1 ? ' task is' : ' tasks are') + ' overdue. Ask me which');
        if (today) pool.push(today + (today === 1 ? ' task is' : ' tasks are') + ' due today'); return pool;
      } catch (e) { return []; }
    };
    const tip = { i: 0, timer: 0, hover: false };
    const tipsOff = () => LS.get('co.fyhint', '') === CO.today();
    const tipCycle = () => {
      clearTimeout(tip.timer);
      if (fab.hidden || tipsOff()) { hint.hidden = true; return; }
      const idle = !panel.hidden || tip.hover || document.visibilityState !== 'visible';
      if (hint.hidden && !idle) {
        const pool = tipsNow().concat(A.mode === 'auth' && isAdmin() ? liveTip() : []); const text = pool[tip.i++ % pool.length];
        hintT.textContent = text; hint.hidden = false; hint.classList.remove('out');
        tip.timer = setTimeout(() => { if (tip.hover) return tipCycle(); hint.classList.add('out'); tip.timer = setTimeout(() => { hint.hidden = true; hint.classList.remove('out'); tip.timer = setTimeout(tipCycle, 2300); }, 260); }, 2500);
        return;
      }
      tip.timer = setTimeout(tipCycle, hint.hidden ? 2500 : 600);
    };
    hint.addEventListener('pointerenter', () => { tip.hover = true; });
    hint.addEventListener('pointerleave', () => { tip.hover = false; tipCycle(); });
    hintT.addEventListener('click', () => { hint.hidden = true; open(); });
    hintX.addEventListener('click', () => { hint.hidden = true; clearTimeout(tip.timer); LS.set('co.fyhint', CO.today()); });
    const panel = el('section', 'ash'); panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Fasty, dashboard assistant'); panel.hidden = true;
    const head = el('header', 'ash-head'); const hOrb = orb('sm');
    const hT = el('div', 'ash-title'); hT.append(el('b', '', 'Fasty'), el('small', '', 'Your dashboard helper'));
    const langB = el('select', 'ash-lang'); langB.setAttribute('aria-label', 'Language');
    [['auto-hinglish', 'Hinglish']].concat(LANGS.map((l) => [l[0], l[1]])).forEach(([v, t]) => langB.append(new Option(t, v)));
    const voiceB = el('button', 'ash-ib'); voiceB.type = 'button';
    const closeB = el('button', 'ash-ib'); closeB.type = 'button'; closeB.innerHTML = ICON.x; closeB.setAttribute('aria-label', 'Close assistant');
    head.append(hOrb, hT, langB, voiceB, closeB);
    const log = el('div', 'ash-log'); log.setAttribute('aria-live', 'polite');
    const sugg = el('div', 'ash-sugg');
    const caption = el('div', 'ash-caption'); caption.hidden = true;
    const foot = el('form', 'ash-foot'); foot.autocomplete = 'off';
    const micB = el('button', 'ash-mic'); micB.type = 'button'; micB.innerHTML = ICON.mic + '<span class="ash-wave"><i></i><i></i><i></i><i></i><i></i></span>';
    const input = el('input', 'ash-in'); input.placeholder = 'Ask anything, in Hindi or English…'; input.setAttribute('aria-label', 'Type a question'); input.maxLength = 500;
    const sendB = el('button', 'ash-send'); sendB.type = 'submit'; sendB.innerHTML = ICON.send; sendB.setAttribute('aria-label', 'Send');
    foot.append(micB, input, sendB);
    const note = el('p', 'ash-note');
    panel.append(head, log, caption, sugg, foot, note);
    document.body.append(fab, hint, panel);

    const paintHead = () => {
      langB.value = st.style === 'hinglish' ? 'auto-hinglish' : st.lang; langB.title = 'Fasty replies and listens in ' + replyName() + '. It switches automatically when you use another language.';
      input.placeholder = st.style === 'hinglish' ? 'Kuch bhi poocho…' : st.lang === 'hi-IN' ? 'कुछ भी पूछिए…' : 'Ask anything, in any Indian language…';
      voiceB.innerHTML = st.voiceOn ? ICON.vol : ICON.mute; voiceB.setAttribute('aria-label', st.voiceOn ? 'Turn voice replies off' : 'Turn voice replies on'); voiceB.setAttribute('aria-pressed', String(st.voiceOn));
      micB.setAttribute('aria-label', st.listening ? 'Stop listening' : 'Speak'); micB.disabled = !SR;
      if (!SR) micB.title = 'Voice input needs Chrome, Edge or Safari. You can type instead.';
      note.textContent = st.ai === false ? 'Basic mode: the admin can connect an AI service for full conversations (README, Fasty).' : 'Answers use ' + (st.provider === 'gemini' ? 'Google Gemini' : st.provider ? 'Claude (Anthropic)' : 'AI') + ' on the data you can see. Speech is turned into text by your browser.';
    };
    const setMood = (m) => { [fab, panel].forEach((x) => { x.dataset.mood = m; }); };
    const mood = () => setMood(st.listening ? 'listening' : st.busy ? 'thinking' : st.speaking ? 'speaking' : 'idle');
    const scroll = () => { log.scrollTop = log.scrollHeight; };
    const bubble = (who, text) => { const b = el('div', 'ash-b ' + who); if (text) b.append(el('p', '', text)); log.append(b); scroll(); return b; };
    const firstName = () => { const t = (S.team || []).find((m) => m.status !== 'Inactive'); return t ? t.name.split(' ')[0] : 'Yashika'; };
    const drawSugg = () => {
      sugg.replaceChildren();
      if (st.msgs.length) return;
      const list = ["What's overdue right now?", firstName() + ' ke kitne tasks pending hain?', 'Is mahine kitne creatives deliver hue?', 'Who has the most work this week?', 'How do I add an action item to a note?'];
      list.forEach((q) => { const b = el('button', 'ash-chip', q); b.type = 'button'; b.addEventListener('click', () => ask(q, false)); sugg.append(b); });
    };
    const greet = () => {
      if (log.childElementCount) return;
      const h = Number(CO.istParts ? CO.istParts().hour : new Date().getHours());
      const part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
      bubble('bot', part + (A.user && A.user.name ? ', ' + A.user.name.split(' ')[0] : '') + '! I am Fasty. Ask me about tasks, deadlines, the team or reports, or tell me where to go. Speak or type in English, Hindi, Hinglish or any Indian language, and I will reply in the same one.');
    };
    let warmAt = 0; const warm = () => { if (A.mode === 'auth' && Date.now() - warmAt > 90 * 1000) { warmAt = Date.now(); callApi({ action: 'me' }).catch(() => {}); } };
    function open() { warm(); hint.hidden = true; panel.hidden = false; fab.classList.add('on'); paintHead(); greet(); drawSugg(); mood(); setTimeout(() => input.focus(), 60); }
    function close() { panel.hidden = true; fab.classList.remove('on'); stopListening(); stopSpeaking(); }
    fab.addEventListener('click', () => (panel.hidden ? open() : close()));
    closeB.addEventListener('click', close);
    langB.addEventListener('change', () => { const v = langB.value; if (v === 'auto-hinglish') setLang('hi-IN', 'hinglish'); else setLang(v, v === 'en-IN' ? 'english' : 'native'); });
    voiceB.addEventListener('click', () => { st.voiceOn = !st.voiceOn; LS.set('co.ashvoice', st.voiceOn ? '1' : '0'); if (!st.voiceOn) stopSpeaking(); paintHead(); });
    document.addEventListener('keydown', (e) => {
      if (e.altKey && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); if (panel.hidden) open(); else close(); }
      else if (e.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open]')) close();
    });
    foot.addEventListener('submit', (e) => { e.preventDefault(); const q = input.value.trim(); if (q) { input.value = ''; ask(q, false); } });
    micB.addEventListener('click', () => (st.listening ? stopListening() : listen()));

    /* ---- listening ---- */
    function listen() { warm();
      if (!SR || st.busy) return;
      stopSpeaking();
      const rec = new SR(); st.rec = rec; rec.lang = st.lang; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
      let finalText = '';
      rec.onresult = (e) => { let interim = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) finalText += t; else interim += t; } caption.textContent = (finalText + ' ' + interim).trim() || 'Listening…'; };
      rec.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') bubble('bot err', 'I need microphone access. Allow the microphone for this site in the browser bar, or type your question.'); else if (e.error === 'no-speech') caption.textContent = 'I did not hear anything.'; };
      rec.onend = () => { st.listening = false; st.rec = null; micB.classList.remove('on'); mood(); setTimeout(() => { caption.hidden = true; }, finalText ? 0 : 900); if (finalText.trim()) ask(finalText.trim(), true); };
      try { rec.start(); st.listening = true; micB.classList.add('on'); caption.hidden = false; caption.textContent = 'Listening…'; mood(); } catch (e) { st.listening = false; }
    }
    function stopListening() { if (st.rec) { try { st.rec.stop(); } catch (e) { /* already stopped */ } } }

    /* ---- speaking ---- */
    const plain = (t) => String(t).replace(/[*_#`>|]/g, '').replace(/\s+/g, ' ').trim();
    const langOf = (t) => { const d = detectLang(t); return d && d.style === 'native' ? (d.lang === 'hi-IN' && st.lang === 'mr-IN' ? 'mr-IN' : d.lang) : 'en-IN'; };
    let voices = []; const loadVoices = () => { try { voices = window.speechSynthesis ? speechSynthesis.getVoices() : []; } catch (e) { voices = []; } };
    if (window.speechSynthesis) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
    // Same female voice character everywhere: natural speech uses Aoede in every language; the device fallback picks a female voice.
    const FEMALE = /neerja|swara|heera|kalpana|veena|lekha|aditi|raveena|aarohi|tanishaa|pallavi|shruti|dhwani|sapna|sobhana|vaani|female|zira|samantha|ava|allison|susan|serena|karen|moira|tessa|fiona|google uk english female|google हिन्दी|google hindi|google বাংলা|google தமிழ்|google తెలుగు|google ગુજરાતી|google ಕನ್ನಡ|google മലയാളം|google मराठी/i;
    const MALE = /\b(madhur|prabhat|manohar|bashkar|valluvar|mohan|niranjan|gagan|midhun|ravi|hemant|kunal|prateek|aarav|male|david|mark|guy|daniel|alex|fred|rishi)\b/i;
    const chosen = new Map();
    const pickVoice = (lang) => {
      if (chosen.has(lang) && voices.includes(chosen.get(lang))) return chosen.get(lang); // one voice per language for the whole session
      const base = lang.slice(0, 2), score = (v) => (v.lang === lang ? 40 : v.lang.startsWith(base) ? 25 : v.lang.startsWith('en') ? 5 : -100) + (FEMALE.test(v.name) ? 60 : 0) - (MALE.test(v.name) && !FEMALE.test(v.name) ? 90 : 0) + (/natural|online|neural|premium|enhanced/i.test(v.name) ? 20 : 0) + (/google/i.test(v.name) ? 6 : 0);
      const v = voices.slice().sort((a, b) => score(b) - score(a))[0] || null; if (v) chosen.set(lang, v); return v;
    };
    function done() { st.speaking = false; mood(); if (st.viaVoice && st.lastAskedQuestion && !panel.hidden) setTimeout(listen, 250); }
    // Gemini returns raw 16-bit PCM; wrap it in a WAV header so the browser can play it. Chirp returns MP3.
    const audioUrl = (b64, mime) => {
      if (!/L16|pcm/i.test(mime || '')) return 'data:' + (mime || 'audio/mp3') + ';base64,' + b64;
      const rate = Number(((mime || '').match(/rate=(\d+)/) || [])[1]) || 24000, pcm = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const h = new DataView(new ArrayBuffer(44)), w = (o, str) => [...str].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
      w(0, 'RIFF'); h.setUint32(4, 36 + pcm.length, true); w(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
      h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); w(36, 'data'); h.setUint32(40, pcm.length, true);
      return URL.createObjectURL(new Blob([h.buffer, pcm], { type: 'audio/wav' }));
    };
    /* Voice in parts: the first part plays the moment the answer appears (its audio comes with the answer), the rest is
       fetched in parallel while it plays, so there is no gap. If natural speech is unavailable the device voice starts at once. */
    let vtok = 0;
    const splitVoice = (t) => { const ss = String(t).split(/(?<=[.!?।])\s+/).filter(Boolean), out = []; let cur = ''; ss.forEach((x) => { const cap = out.length ? 420 : 170, j = (cur ? cur + ' ' : '') + x; if (!cur || (out.length ? j.length <= cap : cur.length < 25 && j.length <= cap)) cur = j; else { out.push(cur); cur = x; } }); if (cur) out.push(cur); return out.slice(0, 5); };
    function deviceSpeak(text, lang, my) {
      if (!window.speechSynthesis || my !== vtok) { if (my === vtok) done(); return; }
      speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); const v = pickVoice(lang); if (v) u.voice = v; u.lang = v ? v.lang : lang; u.rate = 1.02; u.pitch = 1.08;
      u.onend = () => { if (my === vtok) done(); }; u.onerror = () => { if (my === vtok) { st.speaking = false; mood(); } }; speechSynthesis.speak(u);
    }
    const playAudio = (item, my) => new Promise((resolve) => {
      if (my !== vtok) return resolve(false);
      const a = new Audio(audioUrl(item.audio, item.mime)); st.audio = a; a.preload = 'auto';
      a.onended = () => resolve(true); a.onerror = () => resolve(false);
      a.play().catch(() => resolve(false));
    });
    async function voicePlay(v) {
      stopSpeaking(true); const my = ++vtok;
      const chunks = (v.chunks || []).filter(Boolean), lang = v.lang || langOf(chunks.join(' '));
      if (!chunks.length) { st.speaking = false; mood(); return; }
      st.speaking = true; mood();
      if (v.off || !st.tts || A.mode !== 'auth') return deviceSpeak(chunks.join(' '), lang, my);
      const fetchVoice = (list) => callApi({ action: 'speak', texts: list, lang }).then((r) => (r.ok && r.items ? r.items : r.ok && r.audio ? [{ audio: r.audio, mime: r.mime }] : [])).catch(() => []);
      const first = v.a0 !== undefined ? Promise.resolve([v.a0]) : fetchVoice([chunks[0]]);
      const rest = chunks.length > 1 ? fetchVoice(chunks.slice(1)) : Promise.resolve([]);
      for (let i = 0; i < chunks.length; i++) {
        const item = i === 0 ? (await first)[0] : (await rest)[i - 1];
        if (my !== vtok) return;
        if (!item || !item.audio) return deviceSpeak(chunks.slice(i).join(' '), lang, my);
        const ok = await playAudio(item, my);
        if (my !== vtok) return;
        if (!ok) return deviceSpeak(chunks.slice(i).join(' '), lang, my);
      }
      st.audio = null; done();
    }
    function speak(text, voice) {
      if (!st.voiceOn || !text) return;
      if (voice && voice.chunks && voice.chunks.length) return voicePlay(voice);
      const t = plain(text).slice(0, 900); return voicePlay({ chunks: splitVoice(t), lang: langOf(t) });
    }
    function stopSpeaking(keep) { vtok++; if (st.audio) { st.audio.pause(); st.audio = null; } try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) { /* ignore */ } if (!keep) { st.speaking = false; mood(); } }

    /* ---- data helpers (all on the live data this person can see) ---- */
    const norm = (x) => String(x || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
    const allRows = () => CO.rows(true) || [];
    const people = () => { const s = new Set(); (S.team || []).forEach((m) => s.add(m.name)); allRows().forEach((r) => r.list.forEach((n) => s.add(n))); return [...s].filter(Boolean); };
    // Fuzzy person match: full name, first name, or a spoken spelling close to it. Returns {name} or {ambiguous:[...]} or {none}.
    const lev = (a, b) => { const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i]); for (let j = 1; j <= n; j++) d[0][j] = j; for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; };
    const findPerson = (q) => {
      const k = norm(q); if (!k) return null; const ps = people();
      const exact = ps.filter((p) => norm(p) === k); if (exact.length) return { name: exact[0] };
      const part = ps.filter((p) => norm(p).split(' ').some((w) => w === k) || norm(p).startsWith(k) || norm(p).includes(k));
      if (part.length === 1) return { name: part[0] }; if (part.length > 1) return { ambiguous: part.slice(0, 6) };
      const close = ps.map((p) => [p, Math.min(...norm(p).split(' ').map((w) => lev(w, k.split(' ')[0])))]).filter(([, d]) => d <= Math.max(1, Math.floor(k.length / 4))).sort((a, b) => a[1] - b[1]);
      if (close.length === 1 || (close.length > 1 && close[0][1] < close[1][1])) return { name: close[0][0] };
      return close.length ? { ambiguous: close.slice(0, 6).map((c) => c[0]) } : { none: q };
    };
    const brands = () => [...new Set(allRows().map((r) => r.brand).filter(Boolean))];
    const findBrand = (q) => { const k = norm(q); if (!k) return null; const bs = brands(); const ex = bs.find((b) => norm(b) === k); if (ex) return { name: ex }; const p = bs.filter((b) => norm(b).includes(k) || k.includes(norm(b))); if (p.length === 1) return { name: p[0] }; if (p.length > 1) return { ambiguous: p.slice(0, 6) }; const c = bs.filter((b) => lev(norm(b), k) <= 2); return c.length === 1 ? { name: c[0] } : c.length ? { ambiguous: c } : { none: q }; };
    const clsOk = (r, c) => !c || c === 'any' || CO.cls(r).toLowerCase() === c;
    const weekStartOf = (iso) => TB.key(iso, 'week');
    const period = (p, from, to) => {
      const t = CO.today(); let f, e, label = p || 'this month';
      const span = (g, back) => { let k = TB.key(t, g); for (let i = 0; i < back; i++) k = TB.prev(k, g); return [k, back ? TB.end(k, g) : t]; };
      switch (label) {
        case 'today': [f, e] = [t, t]; break;
        case 'yesterday': [f, e] = [CO.addDays(t, -1), CO.addDays(t, -1)]; break;
        case 'this week': [f, e] = span('week', 0); break; case 'last week': [f, e] = span('week', 1); break;
        case 'last month': [f, e] = span('month', 1); break;
        case 'this quarter': [f, e] = span('quarter', 0); break; case 'last quarter': [f, e] = span('quarter', 1); break;
        case 'this year': [f, e] = span('year', 0); break;
        case 'custom': f = /^\d{4}-\d{2}-\d{2}$/.test(from || '') ? from : t; e = /^\d{4}-\d{2}-\d{2}$/.test(to || '') ? to : t; break;
        default: label = 'this month'; [f, e] = span('month', 0);
      }
      const len = CO.diffDays(f, e); return { from: f, to: e, label, pfrom: CO.addDays(f, -len - 1), pto: CO.addDays(f, -1) };
    };
    const brief = (r) => ({ id: r.id || '(no ID, row ' + r.row + ')', brand: r.brand, creative: CO.topicText(r).slice(0, 80), type: r.type, qty: r.qty || 1, designer: r.list.join(', ') || 'Unassigned', status: r.stage, eta: r.eta || 'none', late_days: r.due === 'overdue' ? CO.diffDays(r.eta, CO.today()) : undefined, delivered: r.ddate || undefined, classification: CO.cls(r) });
    const countBy = (rs, f) => { const m = {}; rs.forEach((r) => { const k = f(r); m[k] = (m[k] || 0) + (r.qty || 1); }); return m; };

    /* ---- tools ---- */
    let shown = null; // tasks to show on screen with the next answer
    const TOOLS = {
      search_tasks(a) {
        let rs = allRows(); const t = CO.today(), tm = CO.addDays(t, 1), notes = [];
        if (a.designer) { if (/^unassigned|none|nobody|koi nahi$/i.test(a.designer)) rs = rs.filter((r) => !r.list.length); else { const p = findPerson(a.designer); if (!p || p.none) return { error: 'No designer called "' + a.designer + '".', designers: people().slice(0, 30) }; if (p.ambiguous) return { ambiguous: p.ambiguous, ask: 'Which person did they mean?' }; rs = rs.filter((r) => r.list.includes(p.name)); notes.push('designer = ' + p.name); } }
        if (a.brand) { const b = findBrand(a.brand); if (!b || b.none) return { error: 'No brand called "' + a.brand + '".' }; if (b.ambiguous) return { ambiguous: b.ambiguous }; rs = rs.filter((r) => r.brand === b.name); notes.push('brand = ' + b.name); }
        if (a.type) rs = rs.filter((r) => norm(r.type).includes(norm(a.type)));
        rs = rs.filter((r) => clsOk(r, a.classification));
        const s = (a.status || (a.due && a.due !== 'any' ? 'open' : a.delivered_from ? 'delivered' : 'active')).toLowerCase();
        if (s === 'open') rs = rs.filter((r) => r.open); else if (s === 'active') rs = rs.filter((r) => !CO.CLOSED.has(r.stage)); else if (s === 'delivered' || s === 'completed') rs = rs.filter((r) => r.done); else if (s === 'shared' || s === 'pending approval') rs = rs.filter((r) => r.shared); else if (s === 'awaiting brief') rs = rs.filter((r) => r.awaiting); else if (s !== 'any') rs = rs.filter((r) => r.stage.toLowerCase() === s);
        const we = CO.addDays(weekStartOf(t), 6);
        const D = { overdue: (r) => r.due === 'overdue', today: (r) => r.open && r.eta === t, tomorrow: (r) => r.open && r.eta === tm, 'this week': (r) => r.open && r.eta && r.eta >= t && r.eta <= we, 'next 7 days': (r) => r.open && r.eta && r.eta >= t && r.eta <= CO.addDays(t, 7), 'no eta': (r) => r.open && !r.eta };
        if (a.due && D[a.due]) rs = rs.filter(D[a.due]);
        if (a.delivered_from) rs = rs.filter((r) => r.ddate && r.ddate >= a.delivered_from && r.ddate <= (a.delivered_to || t));
        if (a.text) { const words = norm(a.text).split(' ').filter(Boolean); rs = rs.filter((r) => { const h = norm([r.id, r.brand, CO.topicText(r), r.type, r.list.join(' ')].join(' ')); return words.every((w) => h.includes(w)); }); }
        rs = rs.slice().sort((x, y) => String(x.eta || '9999').localeCompare(String(y.eta || '9999')));
        const lim = Math.max(1, Math.min(20, a.limit || 8)); shown = rs.slice(0, lim);
        return { matched_tasks: rs.length, creatives: CO.sumQty(rs), by_status: countBy(rs, (r) => r.stage), overdue_among_them: rs.filter((r) => r.due === 'overdue').length, applied: notes, tasks: rs.slice(0, lim).map(brief), more_not_listed: Math.max(0, rs.length - lim), note: 'Status filter used: ' + s };
      },
      get_summary(a) {
        let rs = allRows(); const lab = [];
        if (a.designer) { const p = findPerson(a.designer); if (!p || p.none) return { error: 'No designer called "' + a.designer + '".' }; if (p.ambiguous) return { ambiguous: p.ambiguous }; rs = rs.filter((r) => r.list.includes(p.name)); lab.push(p.name); }
        if (a.brand) { const b = findBrand(a.brand); if (!b || b.none) return { error: 'No brand called "' + a.brand + '".' }; if (b.ambiguous) return { ambiguous: b.ambiguous }; rs = rs.filter((r) => r.brand === b.name); lab.push(b.name); }
        rs = rs.filter((r) => clsOk(r, a.classification));
        const t = CO.today(), open = rs.filter((r) => r.open), m = CO.thisMonth(), pm = CO.prevMonth(m), pto = CO.sameWorkdaysEnd(m + '-01', t, pm + '-01', CO.monthEnd(pm));
        const del = rs.filter((r) => r.done && r.ddate);
        return { for: lab.join(', ') || 'everyone', open_tasks: open.length, open_creatives: CO.sumQty(open), overdue: open.filter((r) => r.due === 'overdue').length, due_today: open.filter((r) => r.eta === t).length, due_tomorrow: open.filter((r) => r.eta === CO.addDays(t, 1)).length, no_eta: open.filter((r) => !r.eta).length,
          in_progress: rs.filter((r) => r.stage === 'WIP').length, to_be_planned: rs.filter((r) => r.stage === 'To be picked').length, changes_requested: rs.filter((r) => r.stage === 'Changes requested').length, under_review_by_creative_head: rs.filter((r) => r.review).length, shared_with_client: rs.filter((r) => r.shared).length, of_which_no_update: rs.filter((r) => r.stage === 'No update').length, awaiting_brief: rs.filter((r) => r.awaiting).length, on_hold: rs.filter((r) => r.stage === 'Hold').length,
          unassigned_open: open.filter((r) => !r.list.length).length, delivered_this_month_creatives: CO.sumQty(del.filter((r) => r.month === m)), delivered_same_working_days_last_month: CO.sumQty(del.filter((r) => r.ddate >= pm + '-01' && r.ddate <= pto)), working_days_so_far_this_month: CO.workdays(m + '-01', t), working_days_in_month: CO.workdays(m + '-01', CO.monthEnd(m)), oldest_overdue_days: open.filter((r) => r.due === 'overdue').reduce((x, r) => Math.max(x, CO.diffDays(r.eta, t)), 0) };
      },
      team_progress(a) {
        const P = period(a.period, a.from, a.to), rs = allRows(), t = CO.today();
        const names = new Set((S.team || []).filter((m) => m.status !== 'Inactive').map((m) => m.name)); rs.forEach((r) => { if (r.open) r.list.forEach((n) => names.add(n)); });
        const rows = [...names].map((n) => { const mine = rs.filter((r) => r.list.includes(n)), op = mine.filter((r) => r.open), dl = mine.filter((r) => r.done && r.ddate);
          return { designer: n, open: op.length, overdue: op.filter((r) => r.due === 'overdue').length, due_today: op.filter((r) => r.eta === t).length, under_review_by_creative_head: mine.filter((r) => r.review).length, shared_with_client: mine.filter((r) => r.shared).length, delivered: CO.sumQty(dl.filter((r) => r.ddate >= P.from && r.ddate <= P.to)), delivered_previous_period: CO.sumQty(dl.filter((r) => r.ddate >= P.pfrom && r.ddate <= P.pto)) }; })
          .sort((x, y) => y.open - x.open);
        const un = rs.filter((r) => r.open && !r.list.length).length;
        return { period: P.label + ' (' + P.from + ' to ' + P.to + ')', previous_period: P.pfrom + ' to ' + P.pto, designers: rows, unassigned_open_tasks: un };
      },
      delivery_report(a) {
        const P = period(a.period, a.from, a.to); let rs = allRows().filter((r) => r.done && r.ddate);
        if (a.designer) { const p = findPerson(a.designer); if (!p || p.none) return { error: 'No designer called "' + a.designer + '".' }; if (p.ambiguous) return { ambiguous: p.ambiguous }; rs = rs.filter((r) => r.list.includes(p.name)); }
        if (a.brand) { const b = findBrand(a.brand); if (!b || b.none) return { error: 'No brand called "' + a.brand + '".' }; if (b.ambiguous) return { ambiguous: b.ambiguous }; rs = rs.filter((r) => r.brand === b.name); }
        rs = rs.filter((r) => clsOk(r, a.classification));
        const cur = rs.filter((r) => r.ddate >= P.from && r.ddate <= P.to), prev = rs.filter((r) => r.ddate >= P.pfrom && r.ddate <= P.pto);
        const key = { designer: (r) => r.list.join(', ') || 'Unassigned', brand: (r) => r.brand, type: (r) => r.type, classification: (r) => CO.cls(r), day: (r) => r.ddate, week: (r) => 'week of ' + TB.key(r.ddate, 'week'), month: (r) => r.ddate.slice(0, 7) }[a.group_by] || ((r) => r.brand);
        const groups = Object.entries(countBy(cur, key)).sort((x, y) => y[1] - x[1]).slice(0, 25).map(([k, v]) => ({ name: k, creatives: v }));
        return { period: P.label + ' (' + P.from + ' to ' + P.to + ')', total_creatives: CO.sumQty(cur), tasks: cur.length, previous_period_total: CO.sumQty(prev), previous_period: P.pfrom + ' to ' + P.pto, groups };
      },
      my_notes(a) {
        const ns = NB.notes || []; const k = norm(a.text || '');
        const list = ns.filter((n) => !k || norm([n.title, n.body, n.brand, n.category].join(' ')).includes(k)).slice(0, 8).map((n) => ({ title: n.title, date: n.date, type: n.type, open_actions: (n.actions || []).filter((x) => !x.done).length }));
        const acts = NB.myActions().filter((x) => !x.done).slice(0, 10).map((x) => ({ action: x.text, note: x.note, due: x.due || 'no date' }));
        return a.open_actions_only ? { my_open_action_items: acts } : { notes: list, my_open_action_items: acts, total_notes_visible: ns.length };
      },
      navigate(a) {
        const tab = { overview: 'today', standup: 'standup', tasks: 'tasks', notes: 'notes', team: 'team', reports: 'reports', health: 'health', access: 'access' }[a.section] || 'today';
        if (!pageOk(tab)) return { error: 'not_allowed', detail: 'This person does not have access to ' + PAGE_NAME[tab] + '.' };
        const p = { tab }; const said = [];
        if (a.clear_filters) Object.assign(p, { src: '', designer: '', brand: '', type: '' });
        if (a.designer) { const x = findPerson(a.designer); if (x && x.ambiguous) return { ambiguous: x.ambiguous }; if (x && x.name) { p.designer = x.name; said.push(x.name); } }
        if (a.brand) { const x = findBrand(a.brand); if (x && x.ambiguous) return { ambiguous: x.ambiguous }; if (x && x.name) { p.brand = x.name; said.push(x.name); } }
        if (a.type) { const ty = [...new Set(allRows().map((r) => r.type))].find((x) => norm(x) === norm(a.type)); if (ty) { p.type = ty; said.push(ty); } }
        if (a.classification) { p.src = a.classification === 'external' ? 'Paid' : a.classification === 'internal' ? 'Marketing' : ''; if (p.src) said.push(a.classification); }
        if (a.report_period) p.rpreset = a.report_period;
        dash.setParams(p); return { opened: PAGE_NAME[tab], filters_set: said };
      },
      open_task(a) {
        const r = allRows().find((x) => String(x.id).toLowerCase() === String(a.id).toLowerCase().replace(/\s+/g, ''));
        if (!r) return { error: 'No task with ID ' + a.id + '.' };
        document.dispatchEvent(new CustomEvent('co-open-task', { detail: r.uid })); return { opened: brief(r) };
      },
      async update_task(a) {
        if (A.mode === 'auth' && !['status', 'eta', 'delivery', 'assign', 'details'].some(perm)) return { error: 'not_allowed', detail: 'This person has view-only access. An Editor or the Admin can change tasks.' };
        if (!TASK_SAVE) return { error: 'Editing is not available right now.' };
        const r = allRows().find((x) => String(x.id).toLowerCase() === String(a.id).toLowerCase().replace(/\s+/g, ''));
        if (!r) return { error: 'No task with ID ' + a.id + '.' };
        const fields = {}, lines = [];
        if (a.status && a.status !== r.stage) { fields.status = a.status; lines.push(['Status', r.stage, a.status]); }
        if (a.eta && /^\d{4}-\d{2}-\d{2}$/.test(a.eta) && a.eta !== r.eta) { fields.eta = a.eta; lines.push(['Design ETA', r.eta ? CO.fmtDate(r.eta, true) : 'none', CO.fmtDate(a.eta, true)]); }
        if (a.designer) { const names = String(a.designer).split(/\s*(?:,|\+| and | aur )\s*/i).filter(Boolean).map((n) => findPerson(n)); const bad = names.find((x) => !x || !x.name); if (bad) return bad && bad.ambiguous ? { ambiguous: bad.ambiguous } : { error: 'Unknown designer "' + a.designer + '".' }; const v = names.map((x) => x.name).join(', '); if (v !== r.list.join(', ')) { fields.designer = v; lines.push(['Designer', r.list.join(', ') || 'Unassigned', v]); } }
        if (a.priority && a.priority !== r.priority) { fields.priority = a.priority; lines.push(['Priority', r.priority || 'none', a.priority]); }
        if (!lines.length) return { result: 'Nothing to change: the task already has those values.', task: brief(r) };
        const ok = await confirmCard(r, lines);
        if (!ok) return { result: 'cancelled', detail: 'The person cancelled the change on screen. Nothing was saved.' };
        try { const res = await TASK_SAVE(r, fields); return { result: 'saved', row: res.row || r.row, changes: lines.map((l) => l[0] + ': ' + l[1] + ' to ' + l[2]) }; }
        catch (e) { return { error: 'Not saved: ' + e.message }; }
      }
    };
    function confirmCard(r, lines) {
      return new Promise((resolve) => {
        const b = bubble('bot card'); b.append(el('b', '', 'Change ' + (r.id || 'this task') + '?'), el('span', 'ash-sub', r.brand + ' · ' + CO.topicText(r).slice(0, 60)));
        const ul = el('ul', 'ash-diff'); lines.forEach(([k, x, y]) => { const li = el('li'); li.append(el('span', '', k), el('s', '', x), el('b', '', y)); ul.append(li); }); b.append(ul);
        const row = el('div', 'ash-acts'); const yes = el('button', 'co-btn primary', 'Save change'), no = el('button', 'co-btn', 'Cancel'); yes.type = no.type = 'button'; row.append(yes, no); b.append(row); scroll();
        const fin = (v) => { yes.disabled = no.disabled = true; row.replaceChildren(el('span', 'ash-sub', v ? 'Saving…' : 'Cancelled')); resolve(v); };
        yes.addEventListener('click', () => fin(true)); no.addEventListener('click', () => fin(false)); yes.focus();
      });
    }
    const showTasks = (b, rs) => {
      if (!rs || !rs.length) return;
      const ul = el('ul', 'ash-tasks'); rs.forEach((r) => { const li = el('li'); li.tabIndex = 0; li.setAttribute('role', 'button'); const a = el('span', 'ash-t'); a.append(el('b', '', r.brand), ' ' + CO.topicText(r).slice(0, 60)); const z = el('span', 'ash-sub', [r.id, r.list.join(', ') || 'Unassigned', r.stage, r.eta ? (r.due === 'overdue' ? CO.diffDays(r.eta, CO.today()) + 'd late' : CO.fmtDate(r.eta)) : 'No ETA'].filter(Boolean).join(' · ')); li.append(a, z); const go = () => document.dispatchEvent(new CustomEvent('co-open-task', { detail: r.uid })); li.addEventListener('click', go); li.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }); ul.append(li); });
      b.append(ul); scroll();
    };

    /* ---- the conversation ---- */
    // Headline numbers go with every question, so simple counts need no extra round trip for a tool call.
    const snap = () => {
      try {
        const rs = CO.rows(); if (!rs) return '';
        const t = CO.today(), m = t.slice(0, 7), open = rs.filter((r) => r.open), by = new Map();
        open.forEach((r) => r.list.forEach((d) => { const o = by.get(d) || [0, 0]; o[0]++; if (r.due === 'overdue') o[1]++; by.set(d, o); }));
        const done = rs.filter((r) => r.done && r.month === m);
        return 'open ' + open.length + ', overdue ' + rs.filter((r) => r.due === 'overdue').length + ', due today ' + open.filter((r) => r.eta === t).length + ', due tomorrow ' + open.filter((r) => r.eta === CO.addDays(t, 1)).length +
          ', WIP ' + rs.filter((r) => r.stage === 'WIP').length + ', under review ' + rs.filter((r) => r.review).length + ', shared with client ' + rs.filter((r) => r.shared).length + ', unassigned open ' + open.filter((r) => !r.list.length).length +
          ', creatives completed this month ' + CO.sumQty(done) + '. Open content tasks (briefs/scripts, separate from design) by writer: ' + CT.writers().map((w) => w + ' ' + CT.of(w, rs).open.length).join(', ') + '. Open (overdue) by designer: ' + [...by].sort((a, b) => b[1][0] - a[1][0]).slice(0, 14).map(([d, o]) => d + ' ' + o[0] + (o[1] ? ' (' + o[1] + ')' : '')).join(', ');
      } catch (e) { return ''; }
    };
    const ctx = () => { const p = dash.params(); return { page: PAGE_NAME[p.tab] || 'Overview', filters: [p.src ? CO.cls(p.src) : '', p.designer, p.brand, p.type].filter(Boolean).join(', '), lang: st.lang, reply: replyName(), snap: snap() }; };
    /* Instant answers: clear, simple questions (what is overdue / due today / tomorrow, someone's open work, deliveries this
       period, "open Tasks") are answered from the data already in the browser, with no round trip to the AI. */
    const QUICK_OK = new Set(('what whats s is are the a an how many much show me list which tasks task there any kitne kitna kya hai hain ka ke ki ko mere my mera meri ' +
      'open overdue late due today tomorrow aaj kal delivered deliver deliveries this month week last mahine hafte pichle pending working on kaam go to take ' +
      'kholo dikhao chalo jao le page section tab overview home standup stand up notes note team reports report health access brands please pls batao bata do for of has have abhi now creatives right').split(' '));
    const quick = (q) => {
      const k = norm(q), toks = k.split(/\s+/).filter(Boolean);
      if (!toks.length || toks.length > 9) return null;
      const person = people().find((pp) => k.includes(norm(pp)) || norm(pp).split(' ').some((w) => w.length > 2 && new RegExp('\\b' + w + '\\b').test(k)));
      const pTok = new Set(person ? norm(person).split(' ') : []);
      // Only when every word is understood: anything more specific (a brand, a period, "why", "external"...) goes to the AI.
      if (!toks.every((t) => QUICK_OK.has(t) || pTok.has(t) || [...pTok].some((w) => w.startsWith(t) && t.length > 2))) return null;
      const nav = /\b(open|show|go|take|kholo|dikhao|chalo|jao)\b/.test(k) && /\b(overview|home|stand ?up|tasks?|notes?|team|reports?|health|access|brands?)\b/.test(k);
      const dueQ = /\b(overdue|late|due today|due tomorrow|aaj|kal)\b/.test(k);
      const delQ = /\bdeliver/.test(k);
      const personQ = person && /\b(open|pending|working|kaam|tasks?)\b/.test(k);
      if (!(nav || dueQ || delQ || personQ)) return null;
      return local(q);
    };
    // Keep the conversation short enough to send, cutting only at a question the person asked (never between a tool call and its result).
    // Older tool results are cut short before sending (the model already answered from them): smaller requests, faster replies.
    const slim = () => { let lastQ = -1; st.msgs.forEach((m, i) => { if (m.role === 'user' && m.content.some((c) => c.type === 'text')) lastQ = i; });
      return st.msgs.map((m, i) => i >= lastQ || m.role !== 'user' ? m : { role: m.role, content: m.content.map((c) => c.type === 'tool_result' && c.content.length > 400 ? Object.assign({}, c, { content: c.content.slice(0, 400) + '…' }) : c) }); };
    const trim = () => { while (st.msgs.length > 24) { st.msgs.shift(); while (st.msgs.length && !(st.msgs[0].role === 'user' && st.msgs[0].content.some((c) => c.type === 'text'))) st.msgs.shift(); } };
    async function ask(q, viaVoice) {
      if (st.busy) return;
      st.viaVoice = viaVoice; stopSpeaking(); sugg.replaceChildren();
      { const d = detectLang(q); if (d) setLang(d.lang, d.style); }
      bubble('me', q); st.busy = true; mood(); shown = null;
      const wait = bubble('bot wait'); wait.append(el('span', 'dots', '')); wait.setAttribute('aria-label', 'Fasty is thinking');
      let answer = '', voice = null;
      try {
        const fast = st.ai === false || A.mode !== 'auth' ? null : quick(q);
        if (st.ai === false || A.mode !== 'auth') answer = local(q);
        else if (fast) { answer = fast; st.msgs.push({ role: 'user', content: [{ type: 'text', text: q }] }, { role: 'assistant', content: [{ type: 'text', text: fast }] }); trim(); }
        else {
          if (window.__liveAct) window.__liveAct('click', 'Asked Fasty a question');
          st.msgs.push({ role: 'user', content: [{ type: 'text', text: q }] }); trim();
          for (let hop = 0; hop < 7; hop++) {
            // Never wait forever: after 30 seconds answer in basic mode and say why.
            const res = await Promise.race([callApi({ action: 'assist', messages: slim(), context: ctx(), voice: st.voiceOn && st.tts ? { lang: st.lang } : null }), new Promise((r) => setTimeout(() => r({ ok: false, error: 'busy', slow: true }), 20000))]);
            if (!res.ok && res.error === 'busy') { st.msgs.pop(); answer = local(q) + (res.slow ? ' (Quick answer: the AI service did not reply in 20 seconds, so I used basic mode.)' : ' (Quick answer: the AI service is busy right now, so I used basic mode.)'); break; }
            if (!res.ok) { if (res.error === 'not_configured') { st.ai = false; paintHead(); st.msgs.pop(); answer = local(q); } else answer = res.error || 'Something went wrong. Try again.'; break; }
            if (res.stop_reason === 'refusal') { st.msgs.pop(); answer = 'I can not help with that one. Ask me about tasks, the team or reports.'; break; }
            st.msgs.push({ role: 'assistant', content: res.content });
            const text = res.content.filter((c) => c.type === 'text').map((c) => c.text).join(' ').trim(); voice = res.voice || null;
            const calls = res.content.filter((c) => c.type === 'tool_use');
            if (res.stop_reason !== 'tool_use' || !calls.length) { answer = text || 'Done.'; break; }
            const results = [];
            wait.setAttribute('aria-label', 'Fasty is looking it up'); wait.dataset.step = calls.some((c) => c.name === 'navigate') ? 'Opening it…' : 'Looking it up…';
            for (const c of calls) {
              let out; try { out = TOOLS[c.name] ? await TOOLS[c.name](c.input || {}) : { error: 'Unknown tool ' + c.name }; } catch (e) { out = { error: String(e.message || e) }; }
              results.push({ type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(out).slice(0, 8000), is_error: !!(out && out.error && out.error !== 'not_allowed') });
            }
            st.msgs.push({ role: 'user', content: results });
            if (hop === 6) answer = 'That took too many steps. Could you ask in a simpler way?';
          }
        }
      } catch (e) { if (e instanceof AuthLost) return; answer = 'I could not reach the dashboard service. Check the connection and try again.'; }
      wait.remove(); st.busy = false;
      // The AI adds "<<say>>" + a Devanagari version for Hindi/Hinglish replies: show the first part, speak the second (correct pronunciation).
      const [shownText, spoken] = String(answer).split(/\s*<<say>>\s*/);
      const b = bubble('bot', shownText.trim()); showTasks(b, shown); st.lastAskedQuestion = /\?\s*$|\?\s*["”]?$/.test(shownText.trim());
      mood(); speak((spoken || shownText).trim(), voice);
    }

    /* ---- basic mode (no Claude key): understands the common questions in English and Hinglish ---- */
    function local(q) {
      const k = norm(q), hi = /\b(hai|hain|ka|ke|ki|kitne|kitna|kya|dikhao|kholo|mera|mere|aaj|kal|mahine|batao|chalo)\b|[ऀ-ॿ]/.test(q);
      const say = (en, hn) => (hi ? hn : en);
      const sec = [['overview', /\b(overview|home|dashboard)\b/], ['standup', /stand ?up/], ['tasks', /\btasks?\b|kaam/], ['notes', /\bnotes?\b/], ['team', /\bteam\b/], ['reports', /\breports?\b/], ['health', /\bhealth\b/], ['access', /\baccess\b/]].find(([, re]) => re.test(k));
      const person = people().find((p) => k.includes(norm(p)) || norm(p).split(' ').some((w) => w.length > 2 && new RegExp('\\b' + w + '\\b').test(k)));
      if (sec && /(open|show|go|take me|kholo|dikhao|chalo|le chalo|jao)/.test(k)) { const r = TOOLS.navigate({ section: sec[0], designer: person }); return r.error ? r.detail : say('Opened ' + r.opened + '.', r.opened + ' khol diya.'); }
      if (/deliver/.test(k)) { const r = TOOLS.delivery_report({ period: /last month|pichle mahine/.test(k) ? 'last month' : /week|hafte/.test(k) ? 'this week' : /today|aaj/.test(k) ? 'today' : 'this month', group_by: 'designer', designer: person }); return say(CO.num(r.total_creatives) + ' creatives delivered ' + r.period.split(' (')[0] + (person ? ' by ' + person : '') + '.', (person ? person + ' ne ' : '') + r.period.split(' (')[0] + ' ' + CO.num(r.total_creatives) + ' creatives deliver kiye.'); }
      const due = /overdue|late|der|delay/.test(k) ? 'overdue' : /\btoday\b|\baaj\b/.test(k) ? 'today' : /tomorrow|\bkal\b/.test(k) ? 'tomorrow' : '';
      if (due || person || /pending|open|kitne|how many/.test(k)) {
        const r = TOOLS.search_tasks({ designer: person, due: due || undefined, status: due ? undefined : 'open' });
        if (r.error || r.ambiguous) return say('Which person do you mean?', 'Kaun se person ki baat kar rahe ho?');
        const what = due === 'overdue' ? say('overdue', 'overdue') : due === 'today' ? say('due today', 'aaj due') : due === 'tomorrow' ? say('due tomorrow', 'kal due') : say('open', 'open');
        return say((person ? person + ' has ' : 'There are ') + r.matched_tasks + ' ' + what + ' tasks' + (r.matched_tasks ? '. I have put them on screen.' : '.'), (person ? person + ' ke ' : 'Total ') + r.matched_tasks + ' tasks ' + what + ' hain' + (r.matched_tasks ? ', screen par dikha diye.' : '.'));
      }
      return say('I can tell you what is overdue, due today or open for anyone, what was delivered this month, and open any section. For full conversations, the admin can connect Claude.', 'Main overdue, aaj due ya open tasks, is mahine ki delivery, aur koi bhi section khol sakti hoon. Poori baatcheet ke liye admin Claude connect kar sakte hain.');
    }
    function setStatus(s) { if (!s) return; st.ai = !!s.ai; st.tts = !!s.tts; st.provider = s.provider; if (!panel.hidden) paintHead(); }
    // On phones Fasty slides away while the page scrolls down (it would cover content) and comes back on scrolling up or stopping.
    { let lastY = scrollY, idle = 0; addEventListener('scroll', () => { if (innerWidth > 960 || !panel.hidden) return; const y = scrollY; if (y > lastY + 6) { fab.classList.add('away'); hint.hidden = true; } else if (y < lastY - 6) fab.classList.remove('away'); lastY = y; clearTimeout(idle); idle = setTimeout(() => fab.classList.remove('away'), 900); }, { passive: true }); }
    fab.hidden = true;
    const show = (on) => { fab.hidden = !on; if (!on) { close(); hint.hidden = true; clearTimeout(tip.timer); } else { clearTimeout(tip.timer); tip.timer = setTimeout(tipCycle, 2500); } };
    return { open, close, ask, setStatus, show, get state() { return st; }, _tools: TOOLS, _local: local };
  })();

  /* ================= System check (Overview) =================
     Every refresh, the dashboard checks its own data, connections and calculations, and lists anything wrong at the top
     of the Overview with what to do about it. People who cannot fix a setting see only what affects them. */
  const SYS = (() => {
    const last = { ok: 0, at: null };
    const checks = () => {
      const out = [], admin = isOwner(), t = CO.today();
      const add = (level, title, detail, act) => out.push({ level, title, detail, act });
      // 0. "Only their own work" for someone the team list does not know: say why the dashboard is empty.
      if (A.mode === 'auth' && S.ownNoMatch) add('warn', 'You see only tasks assigned to you, and none are', 'Your name' + (A.user && A.user.name ? ' (' + A.user.name + ')' : '') + ' is not on the team list, so no task matches you. Ask an Admin to give you access to all tasks, or to add you to the team list.');
      // 1. Data loading and sheets
      if (S.status === 'error') add('bad', 'The data could not load', S.error);
      if (S.staleError) add('warn', 'The last refresh failed', 'Showing data from ' + (S.loadedAt ? CO.istTime(S.loadedAt) : 'earlier') + '. ' + S.staleError, ['Try again', () => load(true)]);
      const src = S.sources || {};
      Object.keys(src).forEach((k) => { const s = src[k]; if (s && s.error && (!s.optional || admin)) add(s.optional ? 'warn' : 'bad', 'A sheet could not be read: ' + (s.file ? s.file + ' / ' + s.tab : k), s.error + (admin ? ' Check the link in Config.gs and that design.tools can open the sheet.' : ' The admin has to fix the sheet link or sharing.')); });
      if (S.loadedAt && document.visibilityState === 'visible' && Date.now() - S.loadedAt > 15 * 60 * 1000) add('warn', 'The data is ' + Math.round((Date.now() - S.loadedAt) / 60000) + ' minutes old', 'Live sync has not refreshed it. Check the internet connection.', ['Refresh now', () => load(true)]);
      // 2. Web app and integrations (admins can fix these)
      if (A.mode === 'auth' && S.verBody) {
        if (admin && S.verBody.update && S.verBody.update.err) add('warn', 'Automatic updates need attention', S.verBody.update.err);
        if (admin && S.verBody.calOff) add('warn', 'Meetings are switched off for everyone', 'Enable the Google Calendar API in the web app\'s Google Cloud project, then everyone\'s meetings load automatically.', ['Enable Calendar API', () => window.open(S.verBody.calOff, '_blank', 'noopener')]);
        if (!('assist' in S.verBody)) add('warn', admin ? 'The web app is running an older Code.gs' : 'Some features are waiting for an update', admin ? 'Paste the latest Code.gs from GitHub into Apps Script, run setup, and deploy a new version. Until then the assistant, history comparisons and reminder settings may not work.' : 'The admin needs to update the web app. Everything else works.');
        else if (admin && S.verBody.assist && !S.verBody.assist.ai) add('info', 'Fasty is in basic mode', 'Add a free GEMINI_API_KEY script property in Apps Script for full conversations in Hindi, English and Hinglish (README, Fasty).');
      }
      if (admin && S.health) {
        if (!S.health.liveTriggers) add('warn', 'Live change detection is off', 'Run setup in Apps Script once. Until then sheet edits arrive every 10 minutes instead of 30 seconds.');
        Object.keys(S.health.sources || {}).forEach((k) => { const h = S.health.sources[k]; if (h.ok && h.canEdit === false) add('warn', 'Read-only sheet: ' + (h.file || k), 'Edits from the dashboard to this sheet will fail. Give design.tools edit access.'); });
      }
      if (CAL.off) add(admin ? 'warn' : 'info', 'Google Calendar is switched off', admin ? 'Meetings cannot load until the Google Calendar API is switched on in the Google Cloud project.' : 'Meetings will show once the admin switches it on.', admin ? ['Switch on in Google Cloud', () => window.open(CAL.enableUrl, '_blank', 'noopener')] : null);
      if (admin && A.mode === 'auth' && S.verBody && 'assist' in S.verBody && HS.at && !HS.days.length) add('info', 'No daily snapshots yet', 'Week-on-week comparisons for open and overdue work start after a few days of snapshots. Run setup once if this stays for more than a day.');
      // 3. Data quality (admins: fixes are in the sheets)
      if (admin && S.status === 'ok') {
        const all = CO.rows(true) || [], skipped = (S.ignored || []).length, unknown = all.filter((r) => /Unrecognised status/.test(String(r.flags || ''))).length;
        const noEta = all.filter((r) => r.open && !r.eta).length, noDes = all.filter((r) => r.open && !r.list.length).length;
        if (skipped || unknown) add('warn', skipped && !unknown ? skipped + ' incomplete rows left out of the counts' : (skipped + unknown) + ' rows left out of the counts', [skipped ? skipped + ' incomplete rows are left out' : '', unknown ? unknown + ' have a status the dashboard does not recognise' : ''].filter(Boolean).join('; ') + '. Fix them in the sheets.', ['Open Data health', () => dash.setParams({ tab: 'health' })]);
        if (noEta > 20 || noDes > 20) add('info', 'Open work missing details', noEta + ' open tasks have no Design ETA and ' + noDes + ' have no designer, so they cannot count as overdue or in anyone\'s workload.', ['Open Data health', () => dash.setParams({ tab: 'health' })]);
      }
      // 4. Calculation self-check: the same numbers worked out two independent ways must agree.
      if (S.status === 'ok') {
        const all = CO.rows(true) || [], fails = [];
        const stageSum = all.reduce((n, r) => n + (r.stage ? 1 : 0), 0); if (stageSum !== all.length) fails.push('every task has a status');
        if (all.some((r) => r.open !== CODATA.OPEN_STAGES.includes(r.stage))) fails.push('open work matches the open statuses');
        if (all.some((r) => r.done && (!r.ddate || r.ddate > t || r.month !== r.ddate.slice(0, 7)))) fails.push('delivery dates are set and not in the future');
        const od1 = all.filter((r) => r.due === 'overdue').length, od2 = all.filter((r) => r.open && r.eta && r.eta < t).length; if (od1 !== od2) fails.push('overdue count (' + od1 + ' vs ' + od2 + ')');
        const m = CO.thisMonth(), d1 = CO.sumQty(all.filter((r) => r.done && r.month === m)), b = TB.sum(all, [m + '-01'], 'month', m + '-01', t).get(m + '-01');
        if (d1 !== b) fails.push('delivered this month (' + d1 + ' vs ' + b + ')');
        const wd = CO.workdays(m + '-01', CO.monthEnd(m)); if (wd < 20 || wd > 23) fails.push('working days in the month (' + wd + ')');
        const withDes = all.filter((r) => r.open && r.list.length).length, perDes = [...new Set(all.flatMap((r) => r.list))].reduce((n, d) => n + all.filter((r) => r.open && r.list.includes(d)).length, 0);
        if (perDes < withDes) fails.push('designer workloads add up');
        last.ok = 7 - fails.length;
        if (fails.length) add('bad', 'A calculation check failed', 'These numbers did not agree: ' + fails.join('; ') + '. Please tell the admin; refreshing may fix it.', ['Refresh now', () => load(true)]);
      }
      last.at = new Date();
      return out;
    };
    dash.draw('syscheck', (el) => {
      if (S.status === 'loading' && !S.tasks) { el.replaceChildren(); return; }
      const list = checks(), order = { bad: 0, warn: 1, info: 2 }; list.sort((a, b) => order[a.level] - order[b.level]);
      el.replaceChildren(); el.className = 'sys ' + (list.some((x) => x.level === 'bad') ? 'bad' : list.some((x) => x.level === 'warn') ? 'warn' : 'ok');
      const head = document.createElement('button'); head.type = 'button'; head.className = 'sys-head';
      const dot = document.createElement('span'); dot.className = 'sys-dot';
      const tx = document.createElement('span'); tx.className = 'sys-t';
      const real = list.filter((x) => x.level !== 'info').length;
      tx.textContent = !list.length ? 'All systems working: data, sheets, live sync and ' + last.ok + ' calculation checks passed' : real ? real + (real === 1 ? ' thing needs' : ' things need') + ' attention' : 'Working, with ' + list.length + (list.length === 1 ? ' note' : ' notes');
      if (real === 1) tx.textContent = list.find((x) => x.level !== 'info').title; // one issue: say what it is
      const when = document.createElement('span'); when.className = 'sys-when'; when.textContent = 'Checked ' + CO.istTime(last.at);
      head.append(dot, tx, when);
      el.append(head);
      if (!list.length) return;
      const open = el.dataset.open === '1' || (el.dataset.open !== '0' && (list.some((x) => x.level === 'bad') || S.ownNoMatch));
      const more = document.createElement('span'); more.className = 'sys-more'; more.textContent = open ? 'Hide' : 'Details'; head.insertBefore(more, when);
      head.setAttribute('aria-expanded', String(open));
      head.addEventListener('click', () => { el.dataset.open = open ? '0' : '1'; dash.draw('syscheck'); });
      if (!open) return;
      const ul = document.createElement('ul'); ul.className = 'sys-list';
      list.forEach((x) => { const li = document.createElement('li'); li.className = x.level; const b = document.createElement('b'); b.textContent = x.title; const p = document.createElement('span'); p.textContent = x.detail; li.append(b, p); if (x.act) { const a = document.createElement('button'); a.type = 'button'; a.className = 'co-btn'; a.textContent = x.act[0]; a.addEventListener('click', x.act[1]); li.append(a); } ul.append(li); });
      el.append(ul);
    });
    setInterval(() => { if (P.tab === 'today' && document.visibilityState === 'visible') dash.draw('syscheck'); }, 60 * 1000);
    return { checks };
  })();

  // Studio: characters, Hall of Fame and awards (assets/studio.js)
  if (window.CO_STUDIO) { try { window.CO_STUDIO({ A, S, dash, CO, post, toast, LS, isAdmin, pageOk, myDesigner, EF, renderAll }); } catch (e) { console.error('studio', e); } }
  if (window.CO_HOFINIT) { try { window.CO_HOFINIT({ A, S, dash, CO, post, toast, LS, isAdmin, pageOk, myDesigner, EF, renderAll }); } catch (e) { console.error('hof', e); } }
  renderAll();
  start();
})();
