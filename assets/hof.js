/* Hall of Fame (Nov 2026, v3): a small animated character beside the clock and a compact pop-up to browse every
   teammate and their achievements. Characters come from a library of original personas (inspired by the general
   flavour of 2000–2020 cartoons, never copies), each drawn for three professions as glossy 3D-style art
   (assets/chars/, made free with Pollinations.ai and cut out). Motion is CSS: each person picks a move.
   Started by app.js after studio.js (window.CO_HOFINIT(api)); uses Studio's data (awards, cheers, profiles). */
window.CO_HOFINIT = function (api) {
  'use strict';
  const { A, dash, CO, post, toast, isAdmin, myDesigner, EF, renderAll } = api;
  const SD = () => window.CO_studio || {};
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const btn = (t, c, fn) => { const b = el('button', c, t); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; };
  const ibtn = (label, path, fn) => { const b = btn('', 'hof2-ib', fn); b.setAttribute('aria-label', label); b.title = label; b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + path + '</svg>'; return b; };
  const first = (n) => String(n || '').split(' ')[0];
  const reduce = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- the personas ---------- */
  const PERSONAS = [
    ['hoodiekid', 'Hoodie Kid', 'Comfy, cool, always shipping', 'groove'],
    ['grumpy', 'Grumpy Genius', 'Unimpressed until it is perfect', 'nod'],
    ['nerd', 'Big Specs', 'Notices every pixel', 'shake'],
    ['beanie', 'Beanie Boss', 'Sleepy look, sharp work', 'strut'],
    ['capkid', 'Coffee Cap', 'Runs on caffeine and ideas', 'bounce'],
    ['bluehood', 'Track Star', 'Fast, friendly, rosy cheeks', 'zoom'],
    ['orangepuff', 'Puffer Pro', 'Smug for a reason', 'strut'],
    ['streetgirl', 'Street Style', 'Effortlessly on trend', 'groove'],
    ['frog', 'Groovy Kid', 'Peace, love and deadlines', 'jump'],
    ['gorilla', 'Baby Gorilla', 'Soft heart, big muscles', 'stomp'],
    ['bunny', 'Snuggle Bunny', 'Cute but focused', 'bounce'],
    ['bear', 'Fuzzy Bear', 'Winks at every brief', 'wiggle'],
    ['penguin', 'Pip Penguin', 'Happy flapper', 'wiggle'],
    ['duckling', 'Smart Duck', 'Glasses on, quacks ideas', 'nod'],
    ['panda', 'Panda Pal', 'Kicks deadlines', 'powerup'],
    ['dragon', 'Little Dragon', 'Small but fiery', 'flip'],
    ['squirrel', 'Sporty Squirrel', 'Quick on its feet', 'shuffle'],
    ['blob', 'Lilac Blob', 'Pure good vibes', 'float'],
    ['thumbsguy', 'Thumbs Up', 'Always says yes', 'bounce'],
    ['dj', 'DJ Chill', 'Vibing to the timeline', 'nod']
  ];
  const PROFS = [['designer', 'Designer'], ['video', 'Video editor'], ['writer', 'Copywriter']];
  const MOVES = [['bounce', 'Bounce'], ['wiggle', 'Wiggle'], ['jump', 'Jump for joy'], ['groove', 'Groove'], ['shuffle', 'Side shuffle'], ['flip', 'Backflip'], ['spin', 'Turnaround'], ['shake', 'Happy shake'], ['float', 'Float'], ['stomp', 'Power stomp'], ['strut', 'Strut'], ['nod', 'Nod along'], ['zoom', 'Zoom'], ['powerup', 'Power up']];
  const P = (k) => PERSONAS.find((x) => x[0] === k) || PERSONAS[0];
  // personal touches: a glow colour and a backdrop behind the character (the drawings themselves are never recoloured)
  const GLOWS = [['', 'Award colour'], ['#7c5cff', 'Violet'], ['#ddff00', 'Lime'], ['#ff7a1a', 'Orange'], ['#2bd4c5', 'Teal'], ['#ff5fa2', 'Pink'], ['#5aa9ff', 'Sky']];
  const BGS = [['', 'Plain'], ['dots', 'Dots'], ['confetti', 'Confetti'], ['stripes', 'Stripes'], ['grid', 'Grid'], ['rings', 'Rings']];
  const dress = (stage, c, fallback) => { const g = GLOWS.some((x) => x[0] && x[0] === c.glow) ? c.glow : fallback; if (g) stage.style.setProperty('--hc', g); if (BGS.some((x) => x[0] && x[0] === c.bg)) stage.dataset.bg = c.bg; else delete stage.dataset.bg; };
  // drawings with visible defects (stray pieces, broken hands or limbs), checked by eye Dec 2026: never offered or shown;
  // anyone who had one gets the same character in another craft
  const BROKEN = new Set(['orangepuff-writer', 'bear-video', 'dragon-writer', 'frog-writer', 'squirrel-writer', 'streetgirl-designer', 'streetgirl-writer', 'thumbsguy-video', 'nerd-designer', 'blob-video', 'dj-writer']);
  const isBroken = (c) => BROKEN.has(c.persona + '-' + c.prof);
  const clean = (c) => { if (!isBroken(c)) return c; const pr = ['designer', 'video', 'writer'].find((x) => !BROKEN.has(c.persona + '-' + x)); return Object.assign({}, c, { prof: pr || 'designer' }); };
  const profOfRole = (role) => (/video|editor|motion|film|reel|animat/i.test(role || '') ? 'video' : /copy|writer|content|script/i.test(role || '') ? 'writer' : 'designer');
  const hash = (s) => { let h = 0; for (const c of String(s || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
  const ART = 'assets/chars/';
  const artUrl = (c0) => { const c = clean(c0); return ART + c.persona + '-' + c.prof + '.webp'; };
  const faceUrl = (c0) => { const c = clean(c0); return ART + (PERSONAS.some((x) => x[0] === c.persona) ? c.persona : (charOf ? 'hoodiekid' : c.persona)) + '-' + c.prof + '-face.webp'; };
  // everyone has a character: their own pick, or one chosen for them until they pick
  function charOf(name) {
    const p = SD().profOf ? SD().profOf(name) : null;
    // characters from the earlier set move to their closest new one
    const OLD = { gadget: 'nerd', rascal: 'hoodiekid', villager: 'bluehood', ninja: 'beanie', snacky: 'bear', brainy: 'grumpy', spiky: 'orangepuff', astro: 'blob', bot: 'blob', octo: 'blob', cat: 'dj', mad: 'nerd', panda: 'panda', cop: 'capkid', star: 'streetgirl', racer: 'squirrel', monk: 'dragon', pirate: 'thumbsguy', supergirl: 'streetgirl' };
    if (p && p.char && p.char.persona) { const c = Object.assign({ chosen: true }, p.char); if (!PERSONAS.some((x) => x[0] === c.persona)) c.persona = OLD[c.persona] || PERSONAS[0][0]; return clean(c); }
    const role = EF.role(name) || '';
    const k = PERSONAS[hash(name) % PERSONAS.length];
    return clean({ persona: k[0], prof: profOfRole(role), move: k[3], chosen: false });
  }
  // a character, animated
  function figure(c, opts) {
    const o = opts || {}, w = el('span', 'pf mv-' + (c.move || 'bounce') + (o.still ? ' still' : '') + (o.cls ? ' ' + o.cls : ''));
    const im = new Image(); im.src = artUrl(c); im.alt = o.label || ''; im.decoding = 'async'; im.draggable = false; im.className = 'pf-img';
    im.onerror = () => { w.classList.add('missing'); };
    const tilt = el('span', 'pf-tilt'); tilt.append(im); w.append(el('i', 'pf-shadow'), tilt);
    // 3D feel: the character turns toward your pointer and hops when you arrive
    if (!o.still) {
      w.addEventListener('pointermove', (e) => { const r = w.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5; w.style.setProperty('--ry', (x * 30).toFixed(1) + 'deg'); w.style.setProperty('--rx', (-y * 16).toFixed(1) + 'deg'); });
      w.addEventListener('pointerleave', () => { w.style.setProperty('--ry', '0deg'); w.style.setProperty('--rx', '0deg'); });
      w.addEventListener('pointerenter', () => { if (reduce()) return; w.classList.remove('hop'); void w.offsetWidth; w.classList.add('hop'); setTimeout(() => w.classList.remove('hop'), 750); });
    }
    if (o.crown) { const cr = el('span', 'pf-crown'); cr.innerHTML = '<svg viewBox="0 0 32 22" aria-hidden="true"><path d="M2 20h28l-2-14-7 6-5-10-5 10-7-6z" fill="#f5c542" stroke="#b8860b" stroke-width="1.2" stroke-linejoin="round"/><circle cx="16" cy="3" r="2.4" fill="#ff5a26"/><circle cx="4" cy="6" r="2" fill="#685bc7"/><circle cx="28" cy="6" r="2" fill="#2fb37a"/></svg>'; w.append(cr); }
    if (o.sparkle) { const sp = el('span', 'pf-sp'); sp.style.setProperty('--hc', o.sparkle); for (let k = 0; k < 5; k++) sp.append(el('i')); w.append(sp); }
    return w;
  }

  /* ---------- who is celebrated ---------- */
  const tagOf = (k) => (SD().tagOf ? SD().tagOf(k) : ['Award', '#ddff00', '#1e1e1e', '']);
  function spotlights() { const ch = SD().channels ? SD().channels() : { list: [] }; return ch.list || []; }
  function members() {
    const S2 = SD(), st = S2.state || {}, people = S2.people ? S2.people() : [], t = CO.today();
    const wk = S2.weekStats && S2.mondayOf ? S2.weekStats(S2.mondayOf(t), t) : { people: [] };
    const last = S2.stars ? S2.stars() : { list: [], podium: [] };
    const lastWk = S2.weekStats && S2.mondayOf ? S2.weekStats(CO.addDays(S2.mondayOf(t), -7), CO.addDays(S2.mondayOf(t), -1)) : { people: [] };
    const out = people.map((n) => {
      const awards = (st.awards || []).filter((a) => a.who === n).sort((a, b) => String(b.at).localeCompare(String(a.at)));
      const stars = [];
      const tw = wk.people.find((x) => x.name === n), lw = lastWk.people.find((x) => x.name === n);
      return { name: n, role: String(EF.role(n) || '').replace(/\s*\(not shown\)\s*/i, ''), awards, stars, week: tw ? tw.qty : 0, last: lw ? lw.qty : 0, rank: awards.length ? 0 : stars.length ? 1 : 2 };
    });
    return out.filter((m) => m.awards.length).sort((a, b) => a.rank - b.rank || (b.awards[0] ? String(b.awards[0].at) : '').localeCompare(a.awards[0] ? String(a.awards[0].at) : '') || b.week - a.week || a.name.localeCompare(b.name));
    return out;
  }

  /* ---------- the widget ---------- */
  const W = { i: 0, el: null, timer: 0, key: '', pop: null, at: 0 };
  function wItems() {
    const L = spotlights(); if (L.length) return L;
    const me = myDesigner() || (A.user && A.user.name) || 'You';
    return [{ key: 'hi', kind: 'hi', title: 'Hall of Fame', who: me, tag: 'star' }];
  }
  function wPaint(anim) {
    if (!W.el) return;
    const L = wItems(); if (W.i >= L.length) W.i = 0; const c = L[W.i], tg = tagOf(c.tag), ch = charOf(c.who);
    const color = c.kind === 'award' ? tg[1] : '#ddff00';
    const key = c.key + '|' + JSON.stringify(ch);
    W.el.style.setProperty('--hc', color); W.el.classList.toggle('is-award', c.kind === 'award');
    W.el.setAttribute('aria-label', 'Hall of Fame: ' + (c.kind === 'hi' ? 'see everyone' : c.title + ', ' + c.who) + '. Click to browse the team.');
    if (key !== W.key) {
      W.key = key;
      if (c.kind === 'hi') { W.fig.innerHTML = '<svg class="hof-trophy" viewBox="0 0 48 48" aria-hidden="true"><path d="M16 8h16v10a8 8 0 0 1-16 0z" fill="#f5c542" stroke="#b8860b" stroke-width="1.5"/><path d="M16 11h-6a6 6 0 0 0 7 7M32 11h6a6 6 0 0 1-7 7" fill="none" stroke="#b8860b" stroke-width="2"/><path d="M24 26v6M17 40h14l-2-8H19z" fill="#f5c542" stroke="#b8860b" stroke-width="1.5"/></svg>'; }
      else { const f = figure(ch, { label: c.who, crown: c.kind === 'award' && c.tag === 'best-performer', cls: 'pf-mini' + (c.kind === 'award' ? ' cheer' : '') }); W.fig.replaceChildren(f); }
      if (anim && !reduce()) { W.el.classList.remove('swap'); void W.el.offsetWidth; W.el.classList.add('swap'); }
    }
    W.tag.textContent = c.kind === 'hi' ? 'Hall of Fame' : c.title; W.name.textContent = c.kind === 'hi' ? 'No one featured' : c.who;
    W.dots.replaceChildren(); if (L.length > 1) for (let k = 0; k < Math.min(L.length, 6); k++) W.dots.append(el('i', k === W.i % 6 ? 'on' : ''));
  }
  function wNext(d) { const n = wItems().length; if (n < 2) return; W.i = (W.i + (d || 1) + n) % n; wPaint(true); }
  dash.draw('hof', (box) => {
    if (A.mode !== 'auth' || !A.user) { box.replaceChildren(); W.el = null; W.key = ''; return; }
    const st = SD().state; if (st && !st.loaded && st.load) st.load();
    if (!W.el) {
      W.el = el('button', 'hof-w'); W.el.type = 'button';
      W.fig = el('span', 'hof-fig');
      const tx = el('span', 'hof-tx'); W.tag = el('small', 'hof-tag'); W.name = el('b', 'hof-name'); W.dots = el('span', 'hof-dots'); tx.append(W.tag, W.name, W.dots);
      W.el.append(W.fig, tx);
      W.el.addEventListener('click', (e) => { e.stopPropagation(); popToggle(); });
      clearInterval(W.timer); W.timer = setInterval(() => { if (document.hidden || reduce() || W.pop || (W.el && W.el.matches(':hover'))) return; wNext(1); }, 6500);
    }
    if (W.el.parentElement !== box) box.replaceChildren(W.el);
    wPaint(false);
    if (W.pop) popPaint(false);
  });

  /* ---------- the pop-up: every teammate, one card at a time ---------- */
  let warmed = false;
  const warmPlayer = () => { if (warmed) return; warmed = true; ['https://www.youtube-nocookie.com', 'https://www.youtube.com', 'https://i.ytimg.com', 'https://open.spotify.com'].forEach((h) => { const l = document.createElement('link'); l.rel = 'preconnect'; l.href = h; l.crossOrigin = ''; document.head.append(l); }); };
  function popToggle(startName) {
    warmPlayer(); if (!PL.list) plLoad().then(() => { if (W.pop) popPaint(); });
    if (W.pop) { popClose(); return; }
    W.pop = el('div', 'hof2'); W.pop.setAttribute('role', 'dialog'); W.pop.setAttribute('aria-label', 'Hall of Fame: the team and their achievements');
    document.body.append(W.pop);
    const L = wItems(), c = L[W.i]; W.start = startName || (c && c.kind !== 'hi' ? c.who : myDesigner());
    popPaint(true); requestAnimationFrame(() => W.pop && W.pop.classList.add('in'));
    setTimeout(() => { const t = W.pop && W.pop.querySelector('.hof2-track'); if (t) t.focus({ preventScroll: true }); }, 60);
  }
  function popClose() { hpStop(); HP.opened = ''; W.ded = ''; W.dedQ = ''; W.fix = ''; if (W.pop) { const p = W.pop; p.classList.remove('in'); setTimeout(() => p.remove(), 200); } W.pop = null; }
  document.addEventListener('click', (e) => { if (W.pop && e.target.isConnected && !W.pop.contains(e.target) && !e.target.closest('.hof-w') && !e.target.closest('dialog')) popClose(); });
  document.addEventListener('keydown', (e) => { if (!W.pop) return; if (e.key === 'Escape') popClose(); else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.target.closest('input,textarea')) { e.preventDefault(); go(e.key === 'ArrowRight' ? 1 : -1); } });
  window.addEventListener('resize', () => { if (W.pop) place(); });
  function place() { const r = W.el.getBoundingClientRect(), w = Math.min(440, window.innerWidth - 24); W.pop.style.width = w + 'px'; W.pop.style.top = (r.bottom + 8) + 'px'; W.pop.style.maxHeight = (window.innerHeight - r.bottom - 20) + 'px'; W.pop.style.left = Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - w / 2)) + 'px'; }
  let curIdx = 0;
  function go(d) { HP.nav = Date.now(); const t = W.pop && W.pop.querySelector('.hof2-track'); if (!t) return; const n = t.children.length; curIdx = Math.max(0, Math.min(n - 1, curIdx + d)); t.children[curIdx].scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth', inline: 'center', block: 'nearest' }); mark(); }
  function mark() { const t = W.pop && W.pop.querySelector('.hof2-track'); if (!t) return; setTimeout(hpAuto, 0); [...t.children].forEach((c, i) => c.classList.toggle('on', i === curIdx)); W.pop.querySelectorAll('.hof2-face').forEach((f, i) => { f.classList.toggle('on', i === curIdx); f.setAttribute('aria-current', String(i === curIdx)); }); const ctr = W.pop.querySelector('.hof2-ctr'); if (ctr) { ctr.replaceChildren(); [...t.children].forEach((_, i) => { const d = el('i', i === curIdx ? 'on' : ''); ctr.append(d); }); ctr.setAttribute('aria-label', (curIdx + 1) + ' of ' + t.children.length); } const pv = W.pop.querySelector('.hof2-prev'), nx = W.pop.querySelector('.hof2-next'); if (pv) pv.disabled = curIdx === 0; if (nx) nx.disabled = curIdx >= t.children.length - 1; }
  /* "For you": what is relevant to the person looking. People with Hall of Fame access (the owner, or Feature / Full
     control on the Access page) see who to feature next and team milestones to cheer, only among the people who can be
     featured. Everyone else sees only their own numbers and cheers, never other people's counts. */
  const SUG_IC = {
    star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z"/></svg>',
    up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17l6-6 4 4 6-7"/><path d="M15 8h5v5"/></svg>',
    heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>'
  };
  function sugRow(kind, icon, title, sub, action) {
    const r = el('div', 'hof2-sug ' + kind); const ic = el('span', 'hof2-sug-i'); ic.innerHTML = SUG_IC[icon];
    const tx = el('span', 'hof2-sug-t'); tx.append(el('b', '', title), el('small', '', sub)); r.append(ic, tx); if (action) r.append(action); return r;
  }
  function suggestions(list) {
    const S2 = SD(), st = S2.state || {}, t = CO.today(); if (!S2.weekStats || !S2.mondayOf) return null;
    const mon = S2.mondayOf(t), me = myDesigner(), lead = !!st.canAward;
    const ok = new Set(S2.people ? S2.people() : []); // only people who can be featured
    const month = S2.weekStats(t.slice(0, 8) + '01', t).people || [], C = st.cheers || {}, STEPS = [100, 50, 25, 10];
    const q = (arr, n) => (arr.find((x) => x.name === n) || {}).qty || 0;
    const featured = new Set(list.map((m) => m.name)), rows = [], pills = [];
    if (lead) {
      const lastWk = S2.weekStats(CO.addDays(mon, -7), CO.addDays(mon, -1)).people || [], thisWk = S2.weekStats(mon, t).people || [];
      if (false) { // "Feature X?" suggestion hidden: nobody is named here until they are featured
        const pick = [...ok].filter((n) => !featured.has(n)).map((n) => ({ n, lw: q(lastWk, n), tw: q(thisWk, n) })).filter((x) => x.lw + x.tw > 0).sort((a, b) => b.lw - a.lw || b.tw - a.tw)[0];
        if (pick) rows.push(sugRow('feat', 'star', 'Feature ' + first(pick.n) + '?', pick.lw ? pick.lw + ' delivered last week' + (pick.tw ? ' · ' + pick.tw + ' this week' : '') : pick.tw + ' delivered this week', btn('Feature', 'co-btn sm hof2-sug-go', () => { popClose(); S2.award({ who: pick.n }); })));
      }
      month.filter((x) => x.qty >= 10 && featured.has(x.name) /* featured people only */ && x.name !== me).sort((a, b) => b.qty - a.qty).slice(0, 2).forEach((x) => {
        const step = STEPS.find((v) => x.qty >= v); rows.push(sugRow('ms', 'up', first(x.name) + ' crossed ' + step + ' this month', x.qty + ' creatives since the 1st', S2.cheerBtn ? S2.cheerBtn('pw:' + x.name + ':' + mon, true) : null));
      });
      let cheers = 0, songs = 0; const ids = new Set((st.awards || []).map((a) => a.id));
      Object.keys(C).forEach((k) => { if (k.indexOf('pw:') === 0 && k.endsWith(':' + mon)) cheers += C[k].n || 0; else if (k.indexOf('dd:') === 0 && ids.has(k.split(':')[1])) songs += C[k].n || 0; });
      if (cheers) pills.push(cheers + (cheers === 1 ? ' cheer' : ' cheers')); if (songs) pills.push(songs + (songs === 1 ? ' song' : ' songs'));
    } else if (me) {
      const mine = q(month, me), step = STEPS.find((v) => mine >= v);
      if (step) rows.push(sugRow('ms', 'up', 'You crossed ' + step + ' this month', mine + ' creatives since the 1st. Keep going!'));
      const got = (C['pw:' + me + ':' + mon] || {}).n || 0;
      if (got) rows.push(sugRow('love', 'heart', got + (got === 1 ? ' person cheered' : ' people cheered') + ' for you', 'This week'));
      if (mine && !step) pills.push(mine + ' delivered this month');
    }
    if (!rows.length && !pills.length) return null;
    const box = el('section', 'hof2-for'); const h = el('div', 'hof2-for-h'); h.append(el('b', '', 'For you'));
    if (pills.length) { const pw = el('span', 'hof2-for-p'); pills.forEach((x) => pw.append(el('small', '', x))); h.append(pw); }
    box.append(h, ...rows); return box;
  }
  function popPaint(first0) {
    const pop = W.pop; if (!pop) return; place();
    const keepScroll = !first0 && pop.querySelector('.hof2-track') ? curIdx : null;
    pop.replaceChildren(); requestAnimationFrame(hpMark);
    const S2 = SD(), t = CO.today(), mon = S2.mondayOf ? S2.mondayOf(t) : t;
    const head = el('div', 'hof2-h'); const ht = el('div'); ht.append(el('b', '', 'Hall of Fame'));
    const x = btn('', 'hof2-x', popClose); x.setAttribute('aria-label', 'Close'); x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    head.append(ht, x); pop.append(head);
    const list = members();
    ht.append(el('small', '', list.length ? list.length + ' of 3 featured this week' : 'Nobody featured right now'));
    if (!list.length) { const e = el('div', 'hof2-empty'); e.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M16 8h16v10a8 8 0 0 1-16 0z" fill="#f5c542" stroke="#b8860b" stroke-width="1.5"/><path d="M16 11h-6a6 6 0 0 0 7 7M32 11h6a6 6 0 0 1-7 7" fill="none" stroke="#b8860b" stroke-width="2"/><path d="M24 26v6M17 40h14l-2-8H19z" fill="#f5c542" stroke="#b8860b" stroke-width="1.5"/></svg>'; e.append(el('b', '', 'No one featured right now'), el('small', '', S2.state && S2.state.canAward ? 'Pick up to 3 people to celebrate.' : 'The Creative Head picks who is featured here.')); pop.append(e); }
    if (list.length > 1) { const fs = el('div', 'hof2-faces'); fs.setAttribute('aria-label', 'Jump to a person'); list.forEach((m, i) => { const fb = btn('', 'hof2-face'); fb.title = m.name; fb.setAttribute('aria-label', m.name); const im = new Image(); im.alt = ''; im.src = faceUrl(charOf(m.name)); im.onerror = () => im.remove(); fb.append(im, el('small', '', first(m.name))); fb.addEventListener('click', () => go(i - curIdx)); fs.append(fb); }); pop.append(fs); }
    const wrap = el('div', 'hof2-wrap'), track = el('div', 'hof2-track'); track.tabIndex = 0; track.setAttribute('aria-label', 'Team members');
    list.forEach((m) => {
      const ch = charOf(m.name), aw = m.awards[0], tg = aw ? tagOf(aw.tag) : null, color = aw ? tg[1] : m.stars.length ? '#ddff00' : '#c9b6ff';
      const card = el('article', 'hof2-card'); card.dataset.name = m.name; if (aw) card.dataset.aw = aw.id; card.style.setProperty('--hc', color); card.setAttribute('aria-label', m.name);
      const stage = el('div', 'hof2-stage');
      dress(stage, ch, ''); stage.append(figure(ch, { label: m.name, crown: !!m.awards.find((a) => a.tag === 'best-performer'), sparkle: aw || m.stars.length ? color : '' }));
      stage.addEventListener('click', () => { const f = stage.querySelector('.pf'); const mv = MOVES[(MOVES.findIndex((v) => f.classList.contains('mv-' + v[0])) + 1) % MOVES.length][0]; f.className = f.className.replace(/mv-\w+/, 'mv-' + mv); });
      const body = el('div', 'hof2-b');
      const nm = el('b', 'hof2-name', m.name); const per = P(ch.persona); const sub = el('small', 'hof2-sub', (m.role || 'Team') + ' · ' + per[1]);
      const tools = el('div', 'hof2-tools'); body.append(tools, nm, sub);
      if (aw && aw.by) { const fb = el('small', 'hof2-by'); fb.append('Featured by ', hl(aw.by)); if (aw.at) fb.title = 'Featured on ' + CO.fmtDate(String(aw.at).slice(0, 10), true); body.append(fb); }
      const badges = el('div', 'hof2-badges');
      m.awards.slice(0, 3).forEach((a) => { const t2 = tagOf(a.tag), b = el('span', 'hof2-badge', a.title); b.style.setProperty('--bc', t2[1]); b.title = a.note || ''; badges.append(b); });
      m.stars.slice(0, 2).forEach((s) => { const b = el('span', 'hof2-badge star', s.title); b.style.setProperty('--bc', '#ddff00'); b.title = s.line; badges.append(b); });
      if (!badges.childNodes.length) badges.append(el('span', 'hof2-quiet', 'No badges yet this week'));
      body.append(badges);
      if (aw && aw.note) { const q = el('figure', 'hof2-quote'); q.style.setProperty('--qc', tagOf(aw.tag)[1]); const mk = el('span', 'hof2-qm', '“'); mk.setAttribute('aria-hidden', 'true'); const bq = el('blockquote', '', aw.note); const cap = el('figcaption', '', aw.at ? 'Awarded ' + CO.fmtDate(String(aw.at).slice(0, 10)) : ''); const rb = reactBar('rx:' + aw.id + ':m'); const qf = el('div', 'hof2-qf'); qf.append(cap, rb); q.append(mk, bq, qf); q.addEventListener('dblclick', (e) => { e.preventDefault(); rb.react('❤️', true, e); }); body.append(q); }
      const stats = el('div', 'hof2-stats');
      (S2.state && S2.state.canAward || m.name === myDesigner() ? [[m.week, 'this week'], [m.last, 'last week']] : []).concat([[m.awards.length, m.awards.length === 1 ? 'award' : 'awards'], [(S2.state && S2.state.cheers && (S2.state.cheers['pw:' + m.name + ':' + mon] || {}).n) || 0, 'cheers']]).forEach(([v, l]) => { const s2 = el('span'); s2.append(el('b', '', String(v)), el('small', '', l)); stats.append(s2); });
      body.append(stats);
      const row = el('div', 'hof2-row');
      if (S2.cheerBtn) { const cb = S2.cheerBtn('pw:' + m.name + ':' + mon, true); cb.addEventListener('click', () => { const k = 'pw:' + m.name + ':' + mon, c = S2.state && S2.state.cheers && S2.state.cheers[k], me = A.user && String(A.user.email).toLowerCase(); if (c && me) c.who = c.mine ? (c.who || []).filter((w) => w !== me).concat(me) : (c.who || []).filter((w) => w !== me); setTimeout(() => { if (W.pop) popPaint(); }, 30); }); row.append(cb); }
      if (S2.state && S2.state.canAward) {
        const live = (S2.state.awards || []).length;
        if (aw) tools.append(ibtn('Remove from Hall of Fame', '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',  async () => { if (!confirm('Remove ' + m.name + ' from the Hall of Fame?')) return; try { await post({ action: 'awardDelete', id: aw.id }); S2.state.awards = S2.state.awards.filter((y) => y.id !== aw.id); W.key = ''; renderAll(); toast('Removed'); } catch (e) { toast(e.message, true); } }));
        else if (live < 3) row.append(btn('Feature in Hall of Fame', 'co-btn sm primary', () => { popClose(); S2.award({ who: m.name }); }));
      }
      if (aw) { const L2 = S2.awLinks ? S2.awLinks(aw) : [aw.link].filter(Boolean); if (L2.length) { const sc = el('div', 'hof2-shows n' + L2.length); L2.forEach((u, k) => { const t = el('div', 'hof2-show'); const a = el('a', 'hof2-show-a'); a.href = u; a.target = '_blank'; a.rel = 'noopener'; a.title = 'Open ' + host(u); const tx2 = el('span', 'hof2-show-tx'); tx2.append(el('b', '', L2.length > 1 ? 'Creative ' + (k + 1) : 'Creative'), el('small', '', host(u) + ' ↗')); a.append(el('span', 'hof2-show-ic', linkIcon(u)), tx2); t.append(a, reactBar('rx:' + aw.id + ':c' + (k + 1))); sc.append(t); }); body.append(sc); } }
      if (aw && S2.state && S2.state.canEditAward && S2.award) tools.prepend(ibtn('Edit award', '<path d="M4 20h4L19 9l-4-4L4 16z"/>', () => { popClose(); S2.award(aw); }));
      // hero (character + who they are) and three tabs: Cheers, Songs, Work
      const q0 = body.querySelector(':scope > .hof2-quote'), sc0 = body.querySelector(':scope > .hof2-shows'); if (q0) q0.remove(); if (sc0) sc0.remove();
      const cr = credits(m, aw, mon), cheersLine = cr.firstChild; if (cheersLine) cheersLine.remove();
      const pCheers = el('div', 'hof2-pane'), pSongs = el('div', 'hof2-pane'), pWork = el('div', 'hof2-pane');
      if (q0) pCheers.append(q0); if (cheersLine) pCheers.append(cheersLine); pCheers.append(row);
      pSongs.append(...cr.childNodes); if (!pSongs.querySelector('.hof2-song') && !pSongs.querySelector('.hof2-ded-box')) pSongs.prepend(el('p', 'hof2-quiet', 'No songs yet. Dedicate one to ' + first(m.name) + '.'));
      if (sc0) pWork.append(sc0); else pWork.append(el('p', 'hof2-quiet', aw ? 'No creative linked to this award.' : 'Creatives linked to an award show here.'));
      const counts = { cheers: cheersLine ? cheersLine.querySelectorAll('.hof2-hl').length : 0, songs: pSongs.querySelectorAll('.hof2-song').length, work: sc0 ? sc0.querySelectorAll('.hof2-show').length : 0 };
      { const add = (t, tip) => { const q = badges.querySelector('.hof2-quiet'); if (q) q.remove(); const b = el('span', 'hof2-badge ms', t); b.title = tip; badges.append(b); };
        if (counts.songs) add('♫ ' + counts.songs + (counts.songs === 1 ? ' song' : ' songs'), 'Songs dedicated to ' + first(m.name));
        if (counts.cheers >= 3) add('👏 Crowd favourite', counts.cheers + ' people cheered ' + first(m.name));
        if (m.awards.length >= 2) add('🏆 Multi-award', m.awards.length + ' awards at once'); }
      const want = (W.ded === (aw && aw.id) || (W.fix && pSongs.querySelector('.hof2-ded-box'))) ? 'songs' : (W.tab || 'cheers');
      const tabs = el('div', 'hof2-tabs'); tabs.setAttribute('role', 'tablist');
      const panes = { cheers: pCheers, songs: pSongs, work: pWork };
      [['cheers', 'Cheers'], ['songs', 'Songs'], ['work', 'Work']].forEach(([k, lab]) => {
        const tb = btn('', 'hof2-tab' + (k === want ? ' on' : '')); tb.setAttribute('role', 'tab'); tb.setAttribute('aria-selected', String(k === want)); tb.append(el('span', '', lab)); if (counts[k]) tb.append(el('i', '', String(counts[k])));
        tb.addEventListener('click', () => { W.tab = k; tabs.querySelectorAll('.hof2-tab').forEach((x) => { const on = x === tb; x.classList.toggle('on', on); x.setAttribute('aria-selected', String(on)); }); Object.entries(panes).forEach(([kk, pn]) => { pn.hidden = kk !== k; }); });
        tabs.append(tb);
      });
      Object.entries(panes).forEach(([k, pn]) => { pn.hidden = k !== want; pn.setAttribute('role', 'tabpanel'); });
      const hero = el('div', 'hof2-hero'); hero.append(stage, body);
      card.append(hero, tabs, pCheers, pSongs, pWork); track.append(card);
    });
    const pv = btn('', 'hof2-arr hof2-prev', () => go(-1)); pv.setAttribute('aria-label', 'Previous teammate'); pv.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
    const nx = btn('', 'hof2-arr hof2-next', () => go(1)); nx.setAttribute('aria-label', 'Next teammate'); nx.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
    wrap.append(track, pv, nx); pop.append(wrap);
    let st0 = 0; track.addEventListener('scroll', () => { clearTimeout(st0); st0 = setTimeout(() => { const w = track.clientWidth; if (!w) return; const i = Math.round(track.scrollLeft / w); if (!Number.isFinite(i) || i === curIdx || i < 0 || i >= track.children.length) return; curIdx = i; mark(); }, 80); }, { passive: true });
    ['pointerdown', 'wheel', 'touchstart'].forEach((ev) => track.addEventListener(ev, () => { HP.nav = Date.now(); }, { passive: true }));
    // "For you": who to feature next (people who can award), monthly milestones to cheer, and this week in numbers
    { const sug = suggestions(list); if (sug) pop.append(sug); }
    const foot = el('div', 'hof2-f');
    const ctr = el('span', 'hof2-ctr', ''); if (list.length < 2) ctr.hidden = true; foot.append(ctr);
    const mine = charOf(myDesigner() || (A.user && A.user.name));
    if (S2.state && S2.state.canAward && list.length < 3) foot.append(btn('+ Feature', 'co-btn sm', () => { popClose(); S2.award(); }));
    { const pb = btn('♫', 'co-btn sm hof2-plb', () => { popClose(); playlist(); }); pb.setAttribute('aria-label', 'Team playlist'); pb.title = 'Team playlist: suggest trending songs'; foot.append(pb); }
    foot.append(btn(mine.chosen ? 'My character' : 'Pick my character', 'co-btn sm primary', () => { popClose(); pick(); }));
    
    pop.append(foot);
    const start = keepScroll != null ? keepScroll : Math.max(0, list.findIndex((m) => m.name === W.start));
    curIdx = start; requestAnimationFrame(() => { track.scrollLeft = start * track.clientWidth; mark(); });
  }

  /* ---------- who recognised whom: featured by, cheers and songs dedicated, tied to this Hall of Fame entry ---------- */
  const hl = (email) => { const me = A.user && String(A.user.email).toLowerCase(); return el('b', 'hof2-hl', email === me ? 'You' : nameOf(email)); };
  const people = (box, emails) => { emails.slice(0, 3).forEach((w, i) => { if (i) box.append(i === emails.length - 1 ? ' and ' : ', '); box.append(hl(w)); }); if (emails.length > 3) box.append(' +' + (emails.length - 3)); };
  function credits(m, aw, mon) {
    const S2 = SD(), C = (S2.state && S2.state.cheers) || {}, box = el('div', 'hof2-credit');
    const line = (ic, label) => { const r = el('div', 'hof2-cr'); r.append(el('span', 'hof2-cr-i', ic), el('span', 'hof2-cr-l', label)); box.append(r); return r; };
    // cheers: this week's cheer on the person, and reactions on the featured creatives
    const cw = []; Object.keys(C).forEach((k) => { if (k.indexOf('pw:' + m.name + ':' + mon) === 0 || (aw && k.indexOf('rx:' + aw.id + ':') === 0)) { const me = A.user && String(A.user.email).toLowerCase(); (C[k].who || []).concat(C[k].mine && me ? [me] : []).forEach((w) => { if (!cw.includes(w)) cw.push(w); }); } });
    { const r = line('👏', ''); if (cw.length) { r.lastChild.append('Cheers from '); people(r.lastChild, cw); } else { r.classList.add('muted'); r.lastChild.append('No cheers yet: tap Cheer below to be the first'); } }
    if (!aw) return box;
    // songs dedicated to this entry: a cheer with the key "dd:<award>:<song>" (who dedicated it is who cheered)
    const ded = Object.keys(C).filter((k) => k.indexOf('dd:' + aw.id + ':') === 0 && C[k].n).map((k) => ({ id: k.split(':')[2], who: C[k].who || [], mine: !!C[k].mine }));
    ded.forEach((d) => {
      const song = (PL.list || []).find((x) => x.id === d.id); if (!song) return;
      const r = line('♫', ''); r.classList.add('hof2-song');
      const t = r.lastChild, nm0 = el(song.link && /^https:/.test(song.link) ? 'a' : 'b', 'hof2-song-n', song.song + (song.artist ? ' · ' + song.artist : '')); if (nm0.tagName === 'A') { nm0.href = song.link; nm0.target = '_blank'; nm0.rel = 'noopener noreferrer'; nm0.title = 'Open the exact song: ' + song.link; }
      t.append(nm0, el('br'), 'Dedicated by '); people(t, d.who);
      r.dataset.song = song.id; r.append(miniBtn(song));
      if (!song.link && A.user) {
        if (W.fix === song.id) {
          const fx = el('div', 'hof2-ded-box'); const hd = el('div', 'hof2-ded-h'); hd.append(el('b', '', 'Pick the exact song'), btn('Cancel', 'co-link', () => { W.fix = ''; popPaint(); }));
          fx.append(hd, songSearch({ value: song.song + (song.artist ? ' ' + song.artist : ''), onPick: async (x) => {
            try { await post({ action: 'musicLink', id: song.id, link: x.link, artist: x.artist }); song.link = x.link; if (!song.artist) song.artist = x.artist; W.fix = ''; hpStop(); HP.opened = ''; toast('Saved: ' + x.song + ' · ' + x.artist); popPaint(); }
            catch (e) { toast(/unknown/i.test(e.message) ? 'This needs the latest web app. It switches on after the next update.' : e.message, true); }
          } }));
          box.append(fx);
        } else { const fb = btn('Pick the exact song', 'co-link hof2-fix', () => { W.fix = song.id; popPaint(); }); fb.title = 'This song has no link yet. Choose the exact track so it always plays the right one.'; t.append(' · ', fb); }
      }
    });
    if (A.user) {
      // the song picker stays open across live repaints of the Hall of Fame (W.ded remembers which entry it is for)
      const dedicate = async (x, inList) => {
        let id = inList ? x.id : ((PL.list || []).find((y) => y.link === x.link) || {}).id;
        try {
          if (!id) { const rr = await post({ action: 'musicAdd', song: x.song, artist: x.artist, lang: PL.f || 'Other', link: x.link }); id = rr && rr.id; await plLoad(); }
          if (!id) throw new Error('Could not add the song. Try again.');
          const k = 'dd:' + aw.id + ':' + id, cur = C[k] || { n: 0, mine: false, who: [] };
          if (cur.mine) { toast('You already dedicated this song'); return; }
          await post({ action: 'cheer', key: k }); const me = String(A.user.email).toLowerCase(); C[k] = { n: cur.n + 1, mine: true, who: cur.who.concat(me) }; if (S2.state) S2.state.cheers = C;
          W.ded = ''; W.dedQ = ''; HP.opened = ''; hpStop(); toast('♫ ' + x.song + ' dedicated to ' + first(m.name)); popPaint();
        } catch (e) { toast(/unknown/i.test(e.message) ? 'The playlist switches on after the next web app update.' : e.message, true); }
      };
      const picker = () => {
        const wrap = el('div', 'hof2-ded-box'); const hd = el('div', 'hof2-ded-h'); hd.append(el('b', '', 'Dedicate a song to ' + first(m.name)), btn('Cancel', 'co-link', () => { W.ded = ''; popPaint(); }));
        wrap.append(hd, songSearch({ playlist: true, placeholder: 'Search any song or artist', value: W.dedQ || '', onInput: (v) => { W.dedQ = v; }, onPick: dedicate })); return wrap;
      };
      if (W.ded === aw.id) box.append(picker());
      else box.append(btn('♫ Dedicate a song', 'co-link hof2-ded', async () => { W.ded = aw.id; if (!PL.list) await plLoad(); popPaint(); const s0 = W.pop && W.pop.querySelector('.hof2-ded-box .ss-q'); if (s0) s0.focus(); }));
    }
    return box;
  }

  /* Compact Hall of Fame player: one round play/stop button with a 15-second progress ring; the YouTube player itself
     is kept out of sight (Spotify shows its slim 80px bar, it cannot autoplay). Autoplays the first song dedicated to
     the entry you are looking at, unless music is switched off in Sound settings. */
  /* Hall of Fame player. One song at a time, always exactly the video in the song's own link. It lives outside the
     pop-up (a hidden holder), so repaints, cheers and live syncing never touch it. Play / Pause control that same
     song through YouTube's player API (no reload, no track change); it plays for 20 seconds of listening in total.
     It autoplays once when the Hall of Fame opens, and again only when YOU move to another person. */
  const HP = { cur: null, holder: null, SECS: 20, opened: '', nav: 0 };
  const hpHolder = () => { if (!HP.holder || !HP.holder.isConnected) { HP.holder = el('div', 'hof2-holder'); HP.holder.setAttribute('aria-hidden', 'true'); document.body.append(HP.holder); } return HP.holder; };
  const ytCmd = (f, func) => { try { f.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*'); } catch (e) { /* player not ready */ } };
  /* Strict: only the exact song in the added link plays. Apple Music links play their own 30-second clip (looked up by
     the track id in the link); YouTube / Spotify links play that exact video or track; nothing is ever searched by name.
     (Older note) Ad-free first: Apple's free iTunes search gives a 30-second preview clip of most songs (Hindi, Punjabi and other
     languages included). When the result clearly is this song, it plays in a plain <audio> player: no ads, no video
     page, nothing to load first. Otherwise the song's own YouTube / Spotify link plays as before. Looked up once per song
     and remembered on this device. */
  const IT = (() => { try { return JSON.parse(localStorage.getItem('co.itp') || '{}'); } catch (e) { return {}; } })();
  const norm = (x) => String(x || '').toLowerCase().replace(/\(.*?\)|\[.*?\]|feat\..*$|from\s+".*$/g, '').replace(/[^a-z0-9\u0900-\u097f]+/g, ' ').trim();
  const appleId = (u) => { const m = String(u || '').match(/music\.apple\.com\/.*(?:[?&]i=|\/song\/[^/?]+\/)(\d{5,})/); return m ? m[1] : ''; };
  async function itGet(url) { const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 3000); try { const r = await fetch(url, { signal: ctl.signal }); return ((await r.json()) || {}).results || []; } finally { clearTimeout(to); } }
  // songs found by name for the search boxes: title, artist, cover, exact Apple link and its preview
  async function itSearch(term) {
    const res = await itGet('https://itunes.apple.com/search?media=music&entity=song&limit=12&country=IN&term=' + encodeURIComponent(term));
    return res.filter((x) => x.previewUrl && !dirty(x.trackName + ' ' + x.artistName) && x.trackExplicitness !== 'explicit').map((x) => ({ id: 'it' + x.trackId, song: x.trackName.replace(/\s*\((?:From|feat)[^)]*\)/i, ''), artist: x.artistName, link: x.trackViewUrl, art: x.artworkUrl100, pv: x.previewUrl }));
  }
  async function itPreview(song) {
    const aid = appleId(song.link);
    if (aid) { if (('id:' + aid) in IT) return IT['id:' + aid]; try { const r = await itGet('https://itunes.apple.com/lookup?country=IN&id=' + aid); const u = (r[0] && r[0].previewUrl) || ''; IT['id:' + aid] = u; try { localStorage.setItem('co.itp', JSON.stringify(IT)); } catch (e) { /* only a speed-up */ } return u; } catch (e) { return ''; } }
    return ''; // strict: only the song's own link is ever played, never a song found by name
  }
  function hpStop() { if (!HP.cur) return; const c = HP.cur; clearTimeout(c.t); if (c.a) { c.a.pause(); c.a.removeAttribute('src'); c.a.load(); } if (c.f) c.f.remove(); HP.cur = null; hpMark(); }
  function hpTick() { const c = HP.cur; if (!c || c.paused) return; clearTimeout(c.t); c.t = setTimeout(hpStop, Math.max(0, HP.SECS * 1000 - c.used) + 300); }
  async function hpPlay(song, byClick) {
    if (HP.cur && HP.cur.song.id === song.id) { if (HP.cur.paused) hpResume(); return; }
    hpStop(); try { stopPreview(); } catch (e) { /* playlist preview not open */ }
    const yt = ytId(song.link), sp = spId(song.link);
    const token = HP.tok = (HP.tok || 0) + 1; document.querySelectorAll('.hof2-play[data-song="' + CSS.escape(song.id) + '"]').forEach((x) => x.classList.add('loading'));
    const pv = await itPreview(song);
    document.querySelectorAll('.hof2-play.loading').forEach((x) => x.classList.remove('loading'));
    if (token !== HP.tok) return; // another song was chosen meanwhile
    if (pv) {
      const a = new Audio(); a.preload = 'auto'; a.src = pv; a.volume = 0.85;
      HP.cur = { song, a, paused: false, used: 0, from: Date.now(), t: 0 };
      a.addEventListener('ended', () => { if (HP.cur && HP.cur.a === a) hpStop(); });
      a.play().then(() => { if (HP.cur && HP.cur.a === a) { HP.cur.from = Date.now(); hpTick(); hpMark(); } })
        .catch(() => { if (HP.cur && HP.cur.a === a) { HP.cur.paused = true; hpMark(); } }); // the browser wants a tap first: the button shows Play
      hpMark(); return;
    }
    if (!yt && !sp) { if (byClick && /^https:\/\//.test(song.link || '')) window.open(song.link, '_blank', 'noopener'); return; } // other services can't be embedded: open the exact link itself
    const f = document.createElement('iframe'); f.title = 'Playing: ' + song.song; f.allow = 'autoplay; encrypted-media'; f.loading = 'eager'; f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.className = yt ? 'hof2-yt' : 'hof2-sp';
    f.src = yt ? 'https://www.youtube-nocookie.com/embed/' + yt + '?autoplay=1&start=0&controls=0&modestbranding=1&rel=0&playsinline=1&iv_load_policy=3&disablekb=1&enablejsapi=1&origin=' + encodeURIComponent(location.origin)
      : 'https://open.spotify.com/embed/track/' + sp + '?utm_source=generator&theme=0';
    if (yt) hpHolder().append(f); else { const row = document.querySelector('.hof2-song[data-song="' + CSS.escape(song.id) + '"]'); (row ? row.parentNode : hpHolder()).append(f); }
    HP.cur = { song, f, yt: !!yt, paused: false, used: 0, from: Date.now(), t: 0 };
    if (yt) { f.addEventListener('load', () => ytCmd(f, 'playVideo')); hpTick(); } else HP.cur.t = setTimeout(hpStop, 30000);
    hpMark();
  }
  function hpPause() { const c = HP.cur; if (!c || c.paused) return; if (!c.a && !c.yt) { hpStop(); return; } c.used += Date.now() - c.from; c.paused = true; clearTimeout(c.t); if (c.a) c.a.pause(); else ytCmd(c.f, 'pauseVideo'); hpMark(); }
  function hpResume() { const c = HP.cur; if (!c || !c.paused) return; c.paused = false; c.from = Date.now(); if (c.a) c.a.play().catch(() => { c.paused = true; hpMark(); }); else ytCmd(c.f, 'playVideo'); hpTick(); hpMark(); }
  // every button for the song on screen shows the same state (survives repaints)
  // the slim "now playing" bar at the bottom of the Hall of Fame (or the playlist): song, 20-second progress, pause, stop
  function nowBar() {
    const host = (W.pop && W.pop.isConnected && W.pop) || (document.getElementById('hof-pl') && document.getElementById('hof-pl').open && document.getElementById('hof-pl'));
    document.querySelectorAll('.hof2-now').forEach((x) => { if (!host || x.parentNode !== host || !HP.cur) x.remove(); });
    const c = HP.cur; if (!host || !c) return;
    let bar = host.querySelector(':scope > .hof2-now');
    if (!bar || bar.dataset.song !== c.song.id) {
      if (bar) bar.remove(); bar = el('div', 'hof2-now'); bar.dataset.song = c.song.id; bar.setAttribute('role', 'status');
      const eq = el('span', 'hof2-eq'); eq.innerHTML = '<i></i><i></i><i></i>'; eq.setAttribute('aria-hidden', 'true');
      const tx = el('span', 'hof2-now-t'); tx.append(el('b', '', c.song.song), el('small', '', c.song.artist || 'Now playing'));
      const pp = btn('', 'hof2-now-pp', () => { const k = HP.cur; if (!k) return; if (k.paused) hpResume(); else hpPause(); });
      const x = btn('', 'hof2-now-x', () => hpStop()); x.setAttribute('aria-label', 'Stop'); x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      bar.append(eq, tx, pp, x, el('span', 'hof2-now-bar')); host.append(bar);
    }
    const used = c.used + (c.paused ? 0 : Date.now() - c.from);
    bar.classList.toggle('paused', !!c.paused); bar.style.setProperty('--dur', HP.SECS + 's'); bar.style.setProperty('--el', (-used) + 'ms');
    const pp = bar.querySelector('.hof2-now-pp'); pp.setAttribute('aria-label', c.paused ? 'Resume' : 'Pause'); pp.innerHTML = c.paused ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="6" width="3.5" height="12" rx="1"/><rect x="13.5" y="6" width="3.5" height="12" rx="1"/></svg>';
  }
  function hpMark() {
    nowBar();
    document.querySelectorAll('.hof2-play[data-song]').forEach((x) => {
      const c = HP.cur, me = c && c.song.id === x.dataset.song;
      x.classList.toggle('on', !!(me && !c.paused)); x.classList.toggle('paused', !!(me && c.paused));
      if (me) { const used = c.used + (c.paused ? 0 : Date.now() - c.from); x.style.setProperty('--dur', HP.SECS + 's'); x.style.setProperty('--el', (-used) + 'ms'); }
      x.setAttribute('aria-label', (me && !c.paused ? 'Pause ' : 'Play ') + x.dataset.name); x.title = me && !c.paused ? 'Pause' : me ? 'Resume' : 'Play ' + HP.SECS + ' seconds of ' + x.dataset.name;
    });
  }
  function miniBtn(song) {
    if (!/^https:\/\//.test(song.link || '')) { const sp0 = el('span', 'hof2-play find'); sp0.title = 'No link added yet, so nothing plays'; sp0.setAttribute('aria-label', sp0.title); sp0.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/></svg>'; return sp0; }
    const b = btn('', 'hof2-play'); b.dataset.song = song.id; b.dataset.name = song.song;
    b.innerHTML = '<svg class="pl" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg><svg class="st" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="6" width="3.5" height="12" rx="1"/><rect x="13.5" y="6" width="3.5" height="12" rx="1"/></svg><svg class="ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16"/></svg>';
    b.addEventListener('click', (e) => { e.stopPropagation(); const c = HP.cur; if (c && c.song.id === song.id) { if (c.paused) hpResume(); else hpPause(); } else hpPlay(song, true); });
    requestAnimationFrame(hpMark);
    return b;
  }
  function hpAuto() {
    const card = W.pop && W.pop.querySelector('.hof2-card.on'); if (!card) return;
    const key = card.dataset.name || '';
    const first = HP.opened === '', userMoved = Date.now() - HP.nav < 1500;
    if (!first && !userMoved) return; // repaints, syncing and stray scroll events never change the song
    if (HP.opened === key && !first) return;
    if (!PL.list) return; // the playlist is still loading: autoplay runs when it arrives
    HP.opened = key;
    const row = card.querySelector('.hof2-song[data-song]');
    if (!row) { if (userMoved) hpStop(); return; }
    const snd = window.CO_SOUND && window.CO_SOUND.prefs ? window.CO_SOUND.prefs() : null; if (snd && snd.music === false) return;
    const song = (PL.list || []).find((x) => x.id === row.dataset.song); if (!song) return;
    if (!(HP.cur && HP.cur.song.id === song.id)) hpPlay(song);
  }

  /* ---------- choose your character ---------- */
  let K = null;
  function pick() {
    const me = myDesigner() || (A.user && A.user.name) || '', cur = charOf(me), prof0 = SD().myProf && SD().myProf();
    K = { c: { persona: cur.persona, prof: cur.prof, move: cur.move || P(cur.persona)[3], glow: cur.glow || '', bg: cur.bg || '' }, tagline: prof0 && prof0.tagline || '' };
    let d = document.getElementById('hof-pick');
    if (!d) { d = el('dialog', 'co-dialog hof-pick'); d.id = 'hof-pick'; d.setAttribute('aria-label', 'Choose your character'); document.body.append(d); }
    paintPick(); if (!d.open) d.showModal();
  }
  function paintPick() {
    const d = document.getElementById('hof-pick'); if (!d || !K) return;
    d.replaceChildren();
    const head = el('div', 'hp-h'); const ht = el('div'); ht.append(el('h2', '', 'Choose your character'), el('p', 'co-note', 'Original characters for our team. Pick one, your craft and your move.'));
    const x = btn('', 'hof2-x', () => d.close()); x.setAttribute('aria-label', 'Close'); x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    head.append(ht, x);
    const body = el('div', 'hp-b');
    const pv = el('div', 'hp-pv'); const stage = el('div', 'hof2-stage big'); stage.style.setProperty('--hc', '#ddff00'); dress(stage, K.c, '#ddff00'); stage.append(figure(K.c, { label: 'Your character', sparkle: K.c.glow || '#ddff00' }));
    const per = P(K.c.persona); pv.append(stage, el('b', 'hp-name', per[1]), el('small', 'hp-vibe', per[2]));
    const tl = el('input', 'co-input'); tl.placeholder = 'Your tagline (e.g. "Kerning is my cardio")'; tl.maxLength = 80; tl.value = K.tagline; tl.setAttribute('aria-label', 'Tagline'); tl.addEventListener('input', () => { K.tagline = tl.value; }); pv.append(tl);
    const ctl = el('div', 'hp-ctl');
    const seg = el('div', 'pm-seg'); seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', 'Your craft');
    PROFS.forEach(([v, t]) => { const b = btn(t, 'pm-opt' + (K.c.prof === v ? ' on' : ''), () => { K.c.prof = v; if (isBroken(K.c)) { const k2 = PERSONAS.find(([x]) => !BROKEN.has(x + '-' + v)); K.c.persona = k2[0]; K.c.move = k2[3]; } paintPick(); }); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(K.c.prof === v)); seg.append(b); });
    ctl.append(el('h4', '', 'Your craft'), seg, el('h4', '', 'Character'));
    const grid = el('div', 'hp-grid');
    PERSONAS.forEach(([k, n]) => { if (BROKEN.has(k + '-' + K.c.prof)) return; const b = btn('', 'hp-opt' + (K.c.persona === k ? ' on' : ''), () => { K.c.persona = k; K.c.move = P(k)[3]; paintPick(); }); b.setAttribute('aria-pressed', String(K.c.persona === k)); b.append(figure({ persona: k, prof: K.c.prof, move: P(k)[3] }, { label: '', still: true }), el('small', '', n)); grid.append(b); });
    ctl.append(grid, el('h4', '', 'Your move'));
    const mv = el('div', 'hp-moves');
    MOVES.forEach(([v, t]) => { const b = btn(t, 'stu-chip' + (K.c.move === v ? ' on' : ''), () => { K.c.move = v; paintPick(); }); b.setAttribute('aria-pressed', String(K.c.move === v)); mv.append(b); });
    ctl.append(mv);
    const gl = el('div', 'hp-sw'); gl.setAttribute('role', 'radiogroup'); gl.setAttribute('aria-label', 'Glow colour');
    GLOWS.forEach(([v, t]) => { const b = btn('', 'hp-swatch' + ((K.c.glow || '') === v ? ' on' : '') + (v ? '' : ' auto'), () => { K.c.glow = v; paintPick(); }); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String((K.c.glow || '') === v)); b.setAttribute('aria-label', t); b.title = t; if (v) b.style.setProperty('--sw', v); gl.append(b); });
    const bgs = el('div', 'hp-bgs'); bgs.setAttribute('role', 'radiogroup'); bgs.setAttribute('aria-label', 'Backdrop');
    BGS.forEach(([v, t]) => { const b = btn('', 'hp-bg' + ((K.c.bg || '') === v ? ' on' : ''), () => { K.c.bg = v; paintPick(); }); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String((K.c.bg || '') === v)); const tile = el('span', 'hof2-stage hp-bgt'); tile.style.setProperty('--hc', K.c.glow || '#7c5cff'); if (v) tile.dataset.bg = v; b.append(tile, el('small', '', t)); bgs.append(b); });
    ctl.append(el('h4', '', 'Glow'), gl, el('h4', '', 'Backdrop'), bgs);
    body.append(pv, ctl);
    const foot = el('div', 'hp-f');
    foot.append(el('small', 'co-note', 'Original characters, art made free with Pollinations.ai.'), btn('Cancel', 'co-btn ghost', () => d.close()));
    const save = btn('Save my character', 'co-btn primary', async () => {
      save.disabled = true; save.textContent = 'Saving…';
      try {
        const r = await post({ action: 'profileSave', who: myDesigner() || A.user.name || '', char: Object.assign({ v: 3 }, K.c), tagline: K.tagline || '', image: 'remove' });
        const st = SD().state; if (st) { const i = st.profiles.findIndex((y) => y.email === A.user.email); const np = Object.assign({ email: A.user.email }, r.profile); if (i >= 0) st.profiles[i] = np; else st.profiles.push(np); }
        if (SD().burst) SD().burst(save, 30); if (window.CO_SOUND) window.CO_SOUND.play('achievement');
        toast('Say hi to ' + P(K.c.persona)[1] + '!'); d.close(); W.key = ''; renderAll();
      } catch (e) { save.disabled = false; save.textContent = 'Save my character'; toast('Could not save: ' + e.message, true); }
    });
    foot.append(save);
    d.append(head, body, foot);
  }



  /* ---------- emoji reactions (on award messages and creatives) ----------
     Stored with cheers: one key per target and emoji ("rx:<award>:<m|c1|c2>:<emoji>"), toggled per person. */
  // a person's name from their email (team names first), for "who reacted" and "who suggested"
  // a person's name: their saved Studio name, else their team-list name (by first name), else from their email
  const nameOf = (email) => { const pr = ((SD().state || {}).profiles || []).find((x) => x.email === String(email || '').toLowerCase() && x.who); if (pr) return pr.who; const loc = String(email || '').split('@')[0]; const f = loc.split(/[._-]/)[0].toLowerCase(); const t = (SD().people ? SD().people() : []).find((n) => n.toLowerCase().split(' ')[0] === f); return t || loc.split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' '); };
  const EMO = ['❤️', '🔥', '😂', '😍', '👏', '🎉', '💯', '🙌'];
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').replace(/^(drive|docs)\.google\.com$/, 'Google Drive'); } catch (e) { return 'link'; } };
  const linkIcon = (u) => /figma/i.test(u) ? '◆' : /youtu|vimeo|\.mp4/i.test(u) ? '▶' : /drive|docs\.google/i.test(u) ? '▲' : /canva/i.test(u) ? '●' : '↗';
  let pickerOpen = null;
  function reactBar(base) {
    const S2 = SD(), C = () => (S2.state && S2.state.cheers) || {};
    const bar = el('div', 'rx'); bar.dataset.k = base;
    const pills = el('div', 'rx-pills'), add = btn('', 'rx-add'); add.setAttribute('aria-label', 'Add a reaction'); add.setAttribute('aria-haspopup', 'true');
    add.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/></svg><i>+</i>';
    const paint = (bump) => {
      pills.replaceChildren();
      const ppl = [];
      EMO.forEach((e) => { const c = C()[base + ':' + e]; if (c && c.n) (c.who || []).forEach((w) => { if (!ppl.some((x) => x.w === w)) ppl.push({ w, e }); }); if (c && c.mine && A.user && !(c.who || []).includes(String(A.user.email).toLowerCase()) && !ppl.some((x) => x.w === 'me')) ppl.push({ w: 'me', e }); });
      who.replaceChildren(); who.hidden = !ppl.length;
      if (ppl.length) { const me = A.user && String(A.user.email).toLowerCase(); ppl.slice(0, 3).forEach((x, i) => { const n = el('b', 'rx-who-n' + (bump && (x.w === me || x.w === 'me') ? ' hl' : ''), x.w === me || x.w === 'me' ? 'You' : nameOf(x.w)); if (i) who.append(i === Math.min(ppl.length, 3) - 1 && ppl.length <= 3 ? ' and ' : ', '); who.append(n); }); who.append(ppl.length > 3 ? ' +' + (ppl.length - 3) + ' reacted' : ' reacted'); }
      EMO.forEach((e) => { const c = C()[base + ':' + e]; if (!c || !c.n) return; const p = btn('', 'rx-pill' + (c.mine ? ' on' : '') + (bump === e ? ' bump' : '')); p.append(el('span', 'rx-e', e), el('b', '', String(c.n))); p.setAttribute('aria-pressed', String(!!c.mine)); p.setAttribute('aria-label', e + ' ' + c.n + (c.mine ? ', you reacted' : '')); p.title = c.mine ? 'You reacted. Tap to undo.' : 'Tap to react ' + e; p.addEventListener('click', (ev) => bar.react(e, false, ev)); pills.append(p); });
    };
    bar.react = async (e, onlyOn, ev) => {
      const k = base + ':' + e, all = C(), cur = all[k] || { n: 0, mine: false, who: [] };
      if (onlyOn && cur.mine) { fly(e, ev, bar); return; }
      const on = !cur.mine; all[k] = Object.assign({}, cur, { mine: on, n: Math.max(0, cur.n + (on ? 1 : -1)) });
      if (S2.state) S2.state.cheers = all;
      paint(on ? e : ''); if (on) { fly(e, ev, bar); try { if (navigator.vibrate) navigator.vibrate(12); } catch (x) { /* ignore */ } }
      try { await post({ action: 'cheer', key: k }); } catch (err) { all[k] = cur; paint(); toast('Reaction not saved: ' + err.message, true); }
    };
    add.addEventListener('click', (ev) => { ev.stopPropagation(); openPicker(add, bar); });
    const who = el('div', 'rx-who'); who.hidden = true;
    bar.append(pills, add, who); paint(); return bar;
  }
  function openPicker(anchor, bar) {
    if (pickerOpen) { const was = pickerOpen.bar; closePicker(); if (was === bar) return; }
    const pk = el('div', 'rx-pick'); pk.setAttribute('role', 'menu'); pk.setAttribute('aria-label', 'React');
    EMO.forEach((e, i) => { const b = btn(e, 'rx-opt'); b.style.setProperty('--i', i); b.setAttribute('role', 'menuitem'); b.setAttribute('aria-label', 'React ' + e); b.addEventListener('click', (ev) => { ev.stopPropagation(); bar.react(e, false, ev); closePicker(); }); pk.append(b); });
    document.body.append(pk);
    const r = anchor.getBoundingClientRect(), w = pk.offsetWidth, h = pk.offsetHeight;
    pk.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
    pk.style.top = (r.top - h - 8 > 8 ? r.top - h - 8 : r.bottom + 8) + 'px';
    requestAnimationFrame(() => pk.classList.add('in'));
    const off = (ev) => { if (!pk.contains(ev.target)) closePicker(); }, key = (ev) => { if (ev.key === 'Escape') closePicker(); };
    setTimeout(() => { document.addEventListener('pointerdown', off, true); document.addEventListener('keydown', key); }, 0);
    pickerOpen = { pk, bar, off, key }; const f = pk.querySelector('.rx-opt'); if (f) f.focus({ preventScroll: true });
  }
  function closePicker() { if (!pickerOpen) return; const { pk, off, key } = pickerOpen; document.removeEventListener('pointerdown', off, true); document.removeEventListener('keydown', key); pk.classList.remove('in'); setTimeout(() => pk.remove(), 180); pickerOpen = null; }
  // the emoji floats up from where you tapped (a few copies for a burst)
  function fly(e, ev, near) {
    if (reduce()) return;
    const r = near.getBoundingClientRect(), x = ev && ev.clientX ? ev.clientX : r.left + 20, y = ev && ev.clientY ? ev.clientY : r.top;
    for (let i = 0; i < 5; i++) { const f = el('span', 'rx-fly', e); f.style.left = x + 'px'; f.style.top = y + 'px'; f.style.setProperty('--dx', ((Math.random() - 0.5) * 80).toFixed(0) + 'px'); f.style.setProperty('--d', (i * 60) + 'ms'); f.style.setProperty('--s', (i ? 0.6 + Math.random() * 0.5 : 1.5).toFixed(2)); document.body.append(f); setTimeout(() => f.remove(), 1300 + i * 60); }
  }


  // Clean songs only: explicit, vulgar or adult words in English, Hindi and Punjabi (transliterated) are refused.
  const BAD = /\b(f+u+c*k+\w*|sh[i1]t\w*|b[i1]tch\w*|sexy?|sexual|nud(e|ity)|porn\w*|d[i1]ck|puss(y|ies)|asshole|bastard|slut|whore|horny|explicit|nsfw|18\+|xxx|boobs?|naked|kiss me all over|chut\w*|chu+t[i1]y\w*|madarc\w*|bh?en ?ch\w*|bc|mc|bsdk|gaa?nd\w*|lu+nd|randi|harami|kamin[ae]|saal[ia]|daaru|daru|sharaab?|peg|nasha|bottle|tharki|jawani|choli)\b/i;
  const dirty = (t) => BAD.test(String(t || '').normalize('NFKD').replace(/[̀-ͯ]/g, ''));
  // 15-second previews: YouTube links play their first 15 seconds in a small player; Spotify links open Spotify's own preview player.
  const ytId = (u) => { const m = String(u).match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})(?![\w-])/); return m ? m[1] : ''; };
  const spId = (u) => { const m = String(u).match(/open\.spotify\.com\/(?:intl-\w+\/)?track\/(\w+)/); return m ? m[1] : ''; };
  let playing = null;
  function stopPreview() { if (!playing) return; clearTimeout(playing.t); playing.box.remove(); playing.b.classList.remove('on'); playing.b.setAttribute('aria-label', 'Preview ' + playing.m.song); playing = null; }
  function previewBtn(m) {
    const b = btn('', 'pl-prev hof2-play'); b.dataset.song = m.id; b.dataset.name = m.song;
    b.innerHTML = '<svg class="pl" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg><svg class="st" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="6" width="3.5" height="12" rx="1"/><rect x="13.5" y="6" width="3.5" height="12" rx="1"/></svg><svg class="ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16"/></svg>';
    b.addEventListener('click', () => { const c = HP.cur; if (c && c.song.id === m.id) { if (c.paused) hpResume(); else hpPause(); } else hpPlay(m, true); });
    requestAnimationFrame(hpMark);
    return b;
  }

  /* One song search for suggesting, dedicating and fixing songs: team playlist matches first, then songs found on
     Apple Music (title, artist, cover). Each result has a ▶ to hear it before choosing. onPick(song, fromPlaylist). */
  function songSearch(opts) {
    const o = opts || {}, w = el('div', 'ss'), inp = el('input', 'co-input ss-q'); inp.type = 'search'; inp.placeholder = o.placeholder || 'Search a song or artist'; inp.setAttribute('aria-label', inp.placeholder); inp.autocomplete = 'off'; inp.value = o.value || ''; if (o.onInput) inp.addEventListener('input', () => o.onInput(inp.value));
    const ul = el('ul', 'ss-list'); ul.setAttribute('role', 'listbox'); const st = el('p', 'ss-st'); w.append(inp, st, ul);
    let tk = 0, timer = 0;
    const row = (x, mine) => {
      const li = el('li', 'ss-row'); li.setAttribute('role', 'option');
      const cov = el('span', 'ss-cov'); if (x.art) { const im = new Image(); im.alt = ''; im.loading = 'lazy'; im.src = x.art; cov.append(im); } else cov.textContent = '♫';
      const tx = el('span', 'ss-tx'); tx.append(el('b', '', x.song), el('small', '', [x.artist, mine ? 'In team playlist' : ''].filter(Boolean).join(' · ')));
      const pick = btn('', 'ss-pick'); pick.append(cov, tx); pick.addEventListener('click', () => o.onPick && o.onPick(x, mine));
      li.append(pick, previewBtn(x)); return li;
    };
    const run = async () => {
      const q = inp.value.trim(), my = ++tk; ul.replaceChildren();
      const pl = (o.playlist ? (PL.list || []).filter((x) => !dirty(x.song + ' ' + x.artist)) : []).filter((x) => !q || norm(x.song + ' ' + x.artist).includes(norm(q))).slice(0, q ? 4 : 6);
      pl.forEach((x) => ul.append(row(x, true)));
      if (q.length < 2) { st.textContent = pl.length ? '' : 'Type a song name to search.'; return; }
      st.textContent = 'Searching…';
      let res = []; try { res = await itSearch(q); } catch (e) { if (my === tk) st.textContent = 'Search is not reachable right now. Try again in a moment.'; return; }
      if (my !== tk) return;
      const have = new Set((PL.list || []).map((x) => x.link)); res.filter((x) => !have.has(x.link)).slice(0, 8).forEach((x) => ul.append(row(x, false)));
      st.textContent = ul.children.length ? '' : 'No clean match. Try the song with its artist.';
    };
    inp.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 280); });
    inp.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
    setTimeout(run, 0);
    return w;
  }

  /* ---------- team playlist: anyone suggests trending songs (any language), others like them ---------- */
  const PL = { list: null, langs: ['Hindi', 'Punjabi', 'English', 'Tamil', 'Telugu', 'Bengali', 'Marathi', 'Haryanvi', 'Bhojpuri', 'Gujarati', 'Malayalam', 'Kannada', 'K-pop', 'Lo-fi', 'Instrumental', 'Other'], f: '', err: '' };
  const linkKind = (u) => /youtu/i.test(u) ? 'YouTube' : /spotify/i.test(u) ? 'Spotify' : /music\.apple/i.test(u) ? 'Apple Music' : /jiosaavn|saavn/i.test(u) ? 'JioSaavn' : /gaana/i.test(u) ? 'Gaana' : /wynk/i.test(u) ? 'Wynk' : 'Listen';
  async function plLoad() { try { const r = await post({ action: 'music' }); PL.list = r.list || []; if (r.langs) PL.langs = r.langs; PL.err = ''; } catch (e) { PL.list = PL.list || []; PL.err = /unknown/i.test(e.message) ? 'The playlist needs the latest web app. It switches on after the next automatic update.' : e.message; } }
  async function playlist() {
    let d = document.getElementById('hof-pl'); if (!d) { d = el('dialog', 'co-dialog pl-dlg'); d.id = 'hof-pl'; d.setAttribute('aria-labelledby', 'pl-t'); document.body.append(d); d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); }
    if (!d.dataset.wired) { d.dataset.wired = '1'; d.addEventListener('close', stopPreview); }
    const paint = () => {
      stopPreview(); d.replaceChildren();
      const h = el('div', 'pl-h'); const ht = el('div'); const t = el('h2', '', 'Team playlist'); t.id = 'pl-t'; ht.append(t, el('p', 'co-note', 'Clean, trending songs the team is into, in any language. Tap ▶ for a 15-second preview (YouTube links); songs without a link open a YouTube search; full songs open on YouTube, Spotify and others under their own licences.'));
      const x = btn('', 'hof2-x', () => d.close()); x.setAttribute('aria-label', 'Close'); x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'; h.append(ht, x);
      // suggest
      const form = el('form', 'pl-form'); form.noValidate = true;
      const song = el('input', 'co-input'); song.placeholder = 'Song'; song.maxLength = 80; song.required = true; song.setAttribute('aria-label', 'Song');
      const art = el('input', 'co-input'); art.placeholder = 'Artist'; art.maxLength = 60; art.setAttribute('aria-label', 'Artist');
      const lang = el('select', 'co-select'); lang.setAttribute('aria-label', 'Language or genre'); PL.langs.forEach((l) => lang.append(new Option(l, l))); lang.value = 'Hindi';
      const link = el('input', 'co-input'); link.type = 'url'; link.placeholder = 'Link (YouTube, Spotify…), optional'; link.setAttribute('aria-label', 'Link');
      const add = el('button', 'co-btn primary', 'Suggest'); add.type = 'submit';
      form.append(song, art, lang, link, add);
      const finder = songSearch({ placeholder: 'Find the song (fills in the details below)', value: PL.q || '', onInput: (v) => { PL.q = v; }, onPick: (x) => { song.value = x.song; art.value = x.artist; link.value = x.link; PL.q = ''; finder.querySelector('.ss-list').replaceChildren(); finder.querySelector('.ss-q').value = ''; add.focus(); toast('Filled in: ' + x.song + '. Pick the language, then Suggest.'); } });
      form.addEventListener('submit', async (e) => { e.preventDefault(); if (!song.value.trim()) { song.focus(); return; } if (link.value.trim() && !/^https:\/\/\S+\.\S+/i.test(link.value.trim())) { toast('Paste a full link that starts with https://', true); link.focus(); return; } add.disabled = true;
        const bad = dirty(song.value + ' ' + art.value); if (bad) { toast('Please suggest clean songs only: no explicit, vulgar or adult content.', true); song.focus(); return; }
        try { const rr = await post({ action: 'musicAdd', song: song.value, artist: art.value, lang: lang.value, link: link.value.trim() }); PL.justAdded = rr && rr.id; toast('Added to the team playlist'); await plLoad(); paint(); } catch (err) { add.disabled = false; toast(/unknown/i.test(err.message) ? 'The playlist switches on after the next web app update.' : err.message, true); } });
      // language filter
      const langsUsed = [...new Set((PL.list || []).map((m) => m.lang))];
      const fl = el('div', 'pl-chips'); [''].concat(PL.langs.filter((l) => langsUsed.includes(l))).forEach((l) => { const b = btn(l || 'All', 'pl-chip' + (PL.f === l ? ' on' : ''), () => { PL.f = l; paint(); }); b.setAttribute('aria-pressed', String(PL.f === l)); fl.append(b); });
      // list: most liked first, then newest
      const ul = el('ol', 'pl-list');
      const L = (PL.list || []).filter((m) => !dirty(m.song + ' ' + m.artist)).filter((m) => !PL.f || m.lang === PL.f).sort((a, b) => b.likes - a.likes || String(b.at).localeCompare(String(a.at)));
      L.forEach((m, i) => {
        const li = el('li', 'pl-row'); li.append(el('span', 'pl-n', String(i + 1)));
        const tx = el('div', 'pl-tx'); const meta = el('small', '', [m.artist, m.lang].filter(Boolean).join(' · ')); const by = el('span', 'pl-by' + (m.id === PL.justAdded ? ' hl' : '')); const bav = CO.av(m.by || '?'); by.append(bav, el('b', '', m.mine ? 'You' : first(m.by))); tx.append(el('b', '', m.song), meta, by); li.append(tx);
        li.append(previewBtn(m));
        if (m.link) { const a = el('a', 'pl-play', linkKind(m.link)); a.href = m.link; a.target = '_blank'; a.rel = 'noopener'; li.append(a); }
        const lk = btn('', 'pl-like' + (m.liked ? ' on' : ''), async () => { m.liked = !m.liked; m.likes += m.liked ? 1 : -1; paint(); try { await post({ action: 'cheer', key: 'mu:' + m.id }); } catch (e) { m.liked = !m.liked; m.likes += m.liked ? 1 : -1; paint(); toast(e.message, true); } });
        lk.setAttribute('aria-pressed', String(m.liked)); lk.setAttribute('aria-label', (m.liked ? 'Unlike ' : 'Like ') + m.song); lk.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/></svg>'; lk.append(el('span', '', String(m.likes))); li.append(lk);
        if (m.canDel) { const del = btn('', 'pl-del', async () => { if (!confirm('Remove "' + m.song + '" from the playlist?')) return; try { await post({ action: 'musicDel', id: m.id }); PL.list = PL.list.filter((y) => y.id !== m.id); paint(); } catch (e) { toast(e.message, true); } }); del.setAttribute('aria-label', 'Remove ' + m.song); del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'; li.append(del); }
        ul.append(li);
      });
      const body = el('div', 'pl-b'); body.append(finder, form);
      if (PL.err) body.append(el('p', 'pl-empty', PL.err));
      else if (PL.list == null) body.append(el('p', 'pl-empty', 'Loading…'));
      else if (!L.length) body.append(el('p', 'pl-empty', PL.f ? 'No ' + PL.f + ' songs yet. Suggest one above.' : 'No songs yet. Be the first to suggest one.'));
      else { if (fl.childNodes.length > 2) body.append(fl); body.append(ul); }
      d.append(h, body);
    };
    paint(); if (!d.open) d.showModal(); await plLoad(); if (d.open) paint();
  }
  window.CO_HOF = { playlist, pick, open: popToggle, faceUrl, artUrl, charOf, PERSONAS, MOVES };
};
