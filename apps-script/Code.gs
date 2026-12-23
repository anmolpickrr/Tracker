/**
 * Creative Ops Tracker – data API
 *
 * A Google Apps Script web app that reads the creative requirement sheets and
 * the team list, serves them as JSON to the Tracker dashboard
 * (https://anmolpickrr.github.io/Tracker/), and writes edits made on the
 * dashboard back into the sheets. It runs as the person who deploys it, so it
 * can read and edit sheets that are shared only inside the company.
 *
 * Setup (once): see README.md → "Connect the dashboard to the sheets".
 *   1. Put your sheet links in Config.gs (a second file in the same project).
 *   2. Run setup() once. It turns on change detection, creates the access list
 *      and audit log, and checks every sheet opens.
 *   3. Deploy → New deployment → Web app, Execute as: Me, Who has access: Anyone within your organisation.
 *
 * Access: once CONFIG.access.clientId is filled in, nobody gets any data without
 * signing in with an approved Google work account (see README → "Access and sign-in").
 * Until then the dashboard uses the older shared key.
 */

/* Your settings (sheet links, sign-in, owners) are in Config.gs, so this file can be replaced with a newer version without touching them. */

/* Roles, lowest first. Viewer: sees everything. Editor: also edits tasks. Admin: also team list, access and the audit log. */
const ROLES = { Viewer: 1, Editor: 2, Admin: 3 };
/* ============================ Access model ============================
 * The OWNER (CONFIG.access.owners: the Creative Head, Admin) has every permission and is the only
 * person who can grant or change access, read the activity log, see live team activity and change settings.
 * Everyone else gets a role (View only / Can edit / Admin) whose defaults the owner and Admins can fine-tune per person:
 * which pages they see, and whether they can edit tasks, download data, see workload estimates and other people's
 * work, manage the team list and use Fasty, and whether they see all tasks or only their own. */
const PAGE_KEYS = ['mine', 'today', 'standup', 'tasks', 'notes', 'team', 'reports', 'brands', 'studio', 'health', 'issues'];
const OWNER_ONLY = { alarmPushTest: 1, settings: 1, saveSettings: 1, domainRuleSave: 1 };
// The owner and everyone with the Admin role manage access and see the activity log and live team activity.
const ADMIN_ONLY = { users: 1, setAccess: 1, audit: 1 };
function isAdminUser_(u) { return !!u && (u.owner || isOwner_(u.email) || u.role === 'Admin'); }
function defaultPerms_(role) {
  // View only sees only their own work by default; Can edit and Admin see everyone's work (Creative Head, Nov 2026:
  // edit access means working with all tasks, brands and people, e.g. KAMs who are not on the designer team list).
  // Workspace (Nov 2026): everyone except Admins sees and manages only the tasks assigned to them; on those tasks they
  // can change the status, read the brief and submit the creative link. The owner can switch each of these per person,
  // and give access to others' tasks (scope "all").
  const p = { pages: PAGE_KEYS.filter(function (k) { return k !== 'health' && k !== 'issues'; }), edit: false, export: true, load: false, team: false, fasty: true, scope: 'own', packages: '', pricing: false, status: false, briefs: true, links: true, eta: false, delivery: false, assign: false, details: false, issueFix: false, tracker: true, bulk: true };
  // Areas (Dec 2026): Tracker and Bulk deliveries are switched on or off per person; both on unless the owner changes it.
  // Task fields, each switched on per person (Nov 2026): eta = Design ETA of open work, delivery = the date of
  // completed work (its Design ETA), status, assign = designer, details = brand requirement details (priority,
  // number of creatives). Admins have all of them.
  // (Nov 2026) Team members finish a task by submitting its creative link, which moves it to Under review; changing the
  // status by hand, the ETA, the designer and the priority stay with Admins unless the owner switches one on.
  if (role === 'Editor') { p.edit = true; }
  if (role === 'Admin') { p.pages = PAGE_KEYS.slice(); p.edit = true; p.load = true; p.team = true; p.scope = 'all'; p.pricing = true; p.status = true; p.eta = true; p.delivery = true; p.assign = true; p.details = true; p.issueFix = true; }
  return p;
}
function permsOf_(u) {
  if (!u) return defaultPerms_('Viewer');
  if (u.owner || isOwner_(u.email)) { const all = defaultPerms_('Admin'); all.owner = true; all.tracker = true; all.bulk = true; all.packages = 'edit'; all.pricing = true; all.hof = 'edit'; return all; }
  const p = defaultPerms_(u.role), o = u.perms || {};
  if (Array.isArray(o.pages)) p.pages = o.pages.filter(function (k) { return PAGE_KEYS.indexOf(k) >= 0; });
  ['edit', 'export', 'load', 'team', 'fasty', 'pricing', 'status', 'briefs', 'links', 'eta', 'delivery', 'assign', 'details', 'issueFix', 'tracker', 'bulk'].forEach(function (k) { if (typeof o[k] === 'boolean') p[k] = o[k]; });
  if (o.scope === 'own' || o.scope === 'all') p.scope = o.scope;
  if (o.packages === 'view' || o.packages === 'edit' || o.packages === '') p.packages = o.packages;
  p.hof = o.hof === 'award' || o.hof === 'edit' ? o.hof : '';
  if (Array.isArray(o.pages) && !o.studioSet && p.pages.indexOf('studio') < 0) p.pages.push('studio'); // Studio (Nov 2026) is on until the owner turns it off
  if (p.pages.indexOf('mine') < 0) p.pages.unshift('mine'); // everyone keeps their own work page
  if (p.pages.indexOf('tasks') < 0) p.pages.push('tasks'); // everyone sees every task on the Tasks page, view-only (Dec 2026)
  return p;
}
function cleanPerms_(o) {
  if (!o || typeof o !== 'object') return null;
  const out = {};
  if (Array.isArray(o.pages)) out.pages = o.pages.map(String).filter(function (k, i, a) { return PAGE_KEYS.indexOf(k) >= 0 && a.indexOf(k) === i; });
  if (out.pages && o.studioSet === true) out.studioSet = true; // the owner has set this person's sections since Studio arrived
  ['edit', 'export', 'load', 'team', 'fasty', 'pricing', 'status', 'briefs', 'links', 'eta', 'delivery', 'assign', 'details', 'issueFix', 'tracker', 'bulk'].forEach(function (k) { if (typeof o[k] === 'boolean') out[k] = o[k]; });
  if (o.scope === 'own' || o.scope === 'all') out.scope = o.scope;
  if (o.packages === 'view' || o.packages === 'edit' || o.packages === '') out.packages = o.packages;
  if (o.hof === 'award' || o.hof === 'edit' || o.hof === '') out.hof = o.hof;
  return out;
}
/* Which dashboard a request is for: Bulk deliveries sends app 'bulk'; bulk actions always count as Bulk. */
function areaOf_(body) { return body && (body.app === 'bulk' || /^bulk/.test(String(body.action || ''))) ? 'bulk' : 'tracker'; }
function areaOk_(u, area) { if (!u) return false; if (u.owner || isOwner_(u.email)) return true; const p = permsOf_(u); return area === 'bulk' ? p.bulk !== false : p.tracker !== false; }
const AREA_FREE = { me: 1, signout: 1, beat: 1, ver: 1 }; // harmless calls either page makes while showing "no access here"
function allowed_(u, action) {
  if (!NEEDS[action]) return false;
  if (OWNER_ONLY[action]) return !!(u.owner || isOwner_(u.email));
  if (ADMIN_ONLY[action]) return isAdminUser_(u);
  const p = permsOf_(u);
  if (action === 'updateTask') return true; // every field is checked in the updateTask handler and updateTask_ (a Content Owner may submit their own content link without other switches, Dec 2026)
  if (action === 'brief') return true; // everyone may read any task's brief or script, view-only (Dec 2026)
  // Issues: Admins, or anyone given the section (View) and, to retry and resolve, Edit (issueFix)
  if (action === 'issues') return isAdminUser_(u) || p.pages.indexOf('issues') >= 0;
  if (action === 'issueAct') return isAdminUser_(u) || (p.pages.indexOf('issues') >= 0 && !!p.issueFix);
  // Studio: everyone shows their own character; the page (awards, cheers) follows the section switch; awards are Admins'.
  if (action === 'awardSave' || action === 'awardDelete') return p.hof === 'award' || p.hof === 'edit';
  if (action === 'setMember') return p.team;
  if (action === 'health') return p.pages.indexOf('health') >= 0;
  if (action === 'assist' || action === 'speak') return p.fasty;
  // Brand packages: only the owner by default; the owner grants view or edit per person.
  if (action === 'packages') return p.packages === 'view' || p.packages === 'edit';
  if (action === 'pricing') return p.packages === 'view' || p.packages === 'edit' || !!p.pricing;
  if (action === 'pricingSave') return !!p.pricing;
  if (action === 'packageSave' || action === 'packageDelete') return p.packages === 'edit';
  return true;
}
const NEEDS = { contentLog: 'Viewer', alarmPushTest: 'Viewer', inbox: 'Viewer', soundPrefs: 'Viewer', notifySend: 'Viewer', studio: 'Viewer', charImage: 'Viewer', charMake: 'Viewer', profileSave: 'Viewer', awardSave: 'Viewer', awardDelete: 'Viewer', cheer: 'Viewer', domainRules: 'Admin', domainRuleSave: 'Admin', music: 'Viewer', musicAdd: 'Viewer', musicDel: 'Viewer', musicLink: 'Viewer', followups: 'Viewer', folderFiles: 'Viewer', followupLog: 'Viewer', followupUndo: 'Viewer', me: 'Viewer', ver: 'Viewer', data: 'Viewer', signout: 'Viewer', directory: 'Viewer', notes: 'Viewer', noteSave: 'Viewer', noteDelete: 'Viewer', noteRestore: 'Viewer', noteTrash: 'Viewer', noteFile: 'Viewer', noteFileUpload: 'Viewer', noteAction: 'Viewer', noteDone: 'Viewer', prefs: 'Viewer', feed: 'Viewer', history: 'Viewer', assist: 'Viewer', speak: 'Viewer', meetings: 'Viewer', daily: 'Viewer', beat: 'Viewer', dayplan: 'Viewer', packages: 'Viewer', pricing: 'Viewer', pricingSave: 'Viewer', packageSave: 'Viewer', packageDelete: 'Viewer', presence: 'Viewer', suOrder: 'Viewer', updateTask: 'Viewer', brief: 'Viewer', issueReport: 'Viewer', issues: 'Viewer', issueAct: 'Viewer', settings: 'Admin', saveSettings: 'Admin', setMember: 'Admin', health: 'Admin', users: 'Admin', setAccess: 'Admin', audit: 'Admin', bulkProjects: 'Viewer', bulkHistory: 'Viewer', bulkNote: 'Viewer', bulkProjectSave: 'Admin', bulkProjectDelete: 'Admin', bulkCreate: 'Admin', bulkWorkflow: 'Viewer', bulkStep: 'Viewer', bulkSheetRead: 'Admin', bulkImport: 'Admin', bulkDeployCheck: 'Admin', bulkSheetTabs: 'Admin' };
/* Daily reminders (IST). Optional overrides in Config.gs: reminders: { morning: 10, evening: 18, email: true } */
/* Admin settings (saved from the dashboard's Access page) override Config.gs, which overrides these defaults. */
const SETTING_DEFAULTS = { morning: '10:00', evening: '18:00', email: true, chat: '', presence: true, model: 'auto' };
/* Delivery alarms (Dec 2026): the four daily deadlines (IST), how early the alarm rings, the days, and the sound and
   style. Set by the owner on the Access page; every signed-in page reads them from "ver", so a change reaches everyone
   within a minute. The owner and the names in `always` get all four alarms whatever they are assigned. */
const ALARM_DEFAULTS = { contentExt: '15:30', contentInt: '18:00', creativeExt: '18:00', creativeInt: '19:00', lead: 15, days: [1, 2, 3, 4, 5], tone: 'vintage', volume: 80, style: 'full', always: ['Sagun', 'Abhist'], remote: 'chat', only: true };
const ALARM_TONES = ['vintage', 'school', 'chime', 'digital'];
/* The alarm settings one person's dashboard gets. People who are not listed (while "only listed people" is on) get no
   alarm days: they see and hear nothing. */
function alarmsFor_(user, set) {
  const a = Object.assign({}, ALARM_DEFAULTS, (set || settings_()).alarms || {});
  if (a.only === false) return a;
  const f = function (x) { return String(x || '').toLowerCase().split(/[\s@.]+/)[0]; };
  const mine = [f(displayName_(user)), f(user.name), f(user.email)].filter(Boolean);
  const listed = (a.always || []).some(function (n) { return mine.indexOf(f(n)) >= 0; });
  return listed ? a : Object.assign({}, a, { days: [], off: true });
}
function alarms_() { const a = settings_().alarms || {}; return Object.assign({}, ALARM_DEFAULTS, a); }
function alarmsClean_(a, cur) {
  const n = Object.assign({}, cur);
  ['contentExt', 'contentInt', 'creativeExt', 'creativeInt'].forEach(function (k) { if (a[k] != null) { if (hhmm_(a[k]) == null) throw new Error('Alarm times look like 18:00'); n[k] = String(a[k]); } });
  if (a.lead != null) { const l = Math.round(Number(a.lead)); if (!(l >= 5 && l <= 60)) throw new Error('Ring between 5 and 60 minutes before'); n.lead = l; }
  if (a.days != null) { const d = (Array.isArray(a.days) ? a.days : []).map(Number).filter(function (x) { return x >= 0 && x <= 6; }); if (!d.length) throw new Error('Pick at least one day'); n.days = d.filter(function (x, i) { return d.indexOf(x) === i; }).sort(); }
  if (a.tone != null) { if (ALARM_TONES.indexOf(String(a.tone)) < 0) throw new Error('Unknown ringtone'); n.tone = String(a.tone); }
  if (a.volume != null) { const v = Math.round(Number(a.volume)); if (!(v >= 10 && v <= 100)) throw new Error('Volume is 10 to 100'); n.volume = v; }
  if (a.style != null) { if (['full', 'banner'].indexOf(String(a.style)) < 0) throw new Error('Unknown alarm style'); n.style = String(a.style); }
  if (a.only != null) n.only = !!a.only;
  if (a.remote != null) { if (['chat', 'email', 'off'].indexOf(String(a.remote)) < 0) throw new Error('Unknown delivery channel'); n.remote = String(a.remote); }
  if (a.always != null) n.always = (Array.isArray(a.always) ? a.always : String(a.always).split(',')).map(function (x) { return clean_(x).slice(0, 40); }).filter(Boolean).slice(0, 20);
  return n;
}
function settings_() {
  const cfg = (typeof CONFIG !== 'undefined' && CONFIG.reminders) || {};
  const fromCfg = {}; ['morning', 'evening'].forEach(function (k) { if (cfg[k] != null) fromCfg[k] = typeof cfg[k] === 'number' ? (cfg[k] < 10 ? '0' : '') + cfg[k] + ':00' : String(cfg[k]); });
  if (cfg.email != null) fromCfg.email = !!cfg.email;
  let saved = {}; try { saved = JSON.parse(PropertiesService.getScriptProperties().getProperty('SETTINGS') || '{}'); } catch (err) { saved = {}; }
  return Object.assign({}, SETTING_DEFAULTS, fromCfg, saved);
}
const hhmm_ = function (t) { const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/* Kept for the setup log; the reminder check reads settings_() each time. */
const REMIND = { get morning() { return settings_().morning; }, get evening() { return settings_().evening; }, get email() { return settings_().email; } };
const IST = 'Asia/Kolkata';

/* The source's layout: its `kind`, else guessed from its name. */
function kindOf_(name) {
  const s = CONFIG.sources[name] || {};
  if (s.kind) return s.kind;
  return name === 'team' ? 'team' : /^paid/.test(name) ? 'paid' : 'mkt';
}
function teamSource_() {
  const names = Object.keys(CONFIG.sources).filter(function (n) { return kindOf_(n) === 'team'; });
  if (!names.length) throw new Error('No team list in CONFIG');
  return CONFIG.sources[names[0]];
}

/* ================= One-time setup ================= */

/** Run once from the editor: creates the key, installs change detection, checks the sheets. */
function setup() {
  try { brandTabs_(); } catch (e) { /* keep Config.gs as is */ }
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('API_KEY');
  if (!key && !authOn_()) key = createKey();
  if (!props.getProperty('SESSION_SECRET')) props.setProperty('SESSION_SECRET', newSecret_());
  // Change detection: any edit in a source sheet bumps the data version, so open dashboards reload within ~30 s.
  // Edits typed into the sheets are also written to the audit log.
  ScriptApp.getProjectTriggers().forEach(function (t) { if (TRIGGER_FNS.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
  const seen = {}, ok = [], viewOnly = [];
  Object.keys(CONFIG.sources).forEach(function (name) {
    const id = sheetId_(CONFIG.sources[name].sheet);
    if (seen[id]) return; seen[id] = true;
    try {
      ScriptApp.newTrigger('onSheetEdit').forSpreadsheet(id).onEdit().create();
      ScriptApp.newTrigger('onSheetChange').forSpreadsheet(id).onChange().create();
      ok.push(name);
    } catch (err) {
      // Google only allows these triggers on sheets this account can edit.
      viewOnly.push(name);
    }
  });
  bumpVersion_();
  testRead();
  Logger.log('Web app runs as: ' + Session.getEffectiveUser().getEmail());
  Logger.log('Change detection is on for: ' + (ok.join(', ') || 'none'));
  Logger.log('Edits by other scripts and integrations: ' + (driveCheckWorks_() ? 'detected too (Drive check works)' : 'NOT detected: add the Drive scope in appsscript.json (see README)'));
  if (viewOnly.length) Logger.log('NEEDS EDIT ACCESS: ' + viewOnly.join(', ') + '. This account can only view those sheets, so the dashboard can read them but cannot detect edits instantly or save changes to them. Ask the owner to make ' + Session.getEffectiveUser().getEmail() + ' an Editor, then run setup() again.');
  const book = ensureAccessBook_();
  Logger.log('Access list, notes and audit log: ' + book.getUrl());
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'remindersTick' || t.getHandlerFunction() === 'updateTick') ScriptApp.deleteTrigger(t); });
  if (secondary_()) {
    ScriptApp.newTrigger('updateTick').timeBased().everyMinutes(10).create();
    Logger.log('Second copy: serves this organisation with the shared sheets and access list. No emails or reminders are sent from here; it updates itself from GitHub every 10 minutes.');
  } else if (authOn_()) {
    ScriptApp.newTrigger('remindersTick').timeBased().everyMinutes(10).create();
    snapshot_(Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd'));
    Logger.log('Daily reminders: ' + REMIND.morning + ' and ' + REMIND.evening + ' IST' + (REMIND.email ? ', by email and on the dashboard' : ', on the dashboard only') + '. Note reminders are emailed within 10 minutes of their time.');
  }
  if (authOn_()) {
    Logger.log('Sign-in is ON. Only approved ' + CONFIG.access.domains.map(function (d) { return '@' + d; }).join(' / ') + ' accounts can use the dashboard. Owner (always Admin): ' + owners_().join(', '));
    if (!owners_().length) Logger.log('ADD YOUR EMAIL to CONFIG.access.owners, or nobody can approve access.');
  } else {
    Logger.log('Sign-in is OFF (CONFIG.access.clientId is not filled in), so the shared key is used. Your dashboard key: ' + key);
  }
}

/** Signs everyone out of the dashboard at once (they sign in again with Google). */
function signOutEveryone() {
  PropertiesService.getScriptProperties().setProperty('SESSION_SECRET', newSecret_());
  audit_([{ who: Session.getEffectiveUser().getEmail(), role: 'Script owner', action: 'Signed everyone out', via: 'Apps Script' }]);
  Logger.log('Done: every dashboard session has ended.');
}

/** Creates a new key (old keys stop working). The key is printed in the execution log. */
function createKey() {
  const key = Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('API_KEY', key);
  Logger.log('Your dashboard key: ' + key);
  return key;
}

const TRIGGER_FNS = ['onSheetChange', 'onSheetEdit'];
/* A second copy of this project, owned by an account in another Google organisation (Shiprocket), serves that
   organisation's people with the same sheets and access list: CONFIG.secondary = true in its Config.gs, plus
   CONFIG.access.book = the link of the main copy's "Access & Audit Log" sheet. It sends no emails or reminders and
   does not log sheet edits (the main copy does), and keeps itself updated from GitHub. */
function secondary_() { return typeof CONFIG !== 'undefined' && !!CONFIG.secondary; }

/** Trigger handler: a person edited one of the sheets. Moves the data version and records the edit in the audit log. */
function onSheetEdit(e) {
  bumpVersion_(); clearCache_();
  if (secondary_()) return; // the main copy logs edits
  try { auditSheetEdit_(e); } catch (err) { console.error('audit: ' + err); }
  try { sheetLinkRule_(e); } catch (err) { console.error('link rule: ' + err); }
}

/* Owner's rule (Dec 2026): a creative link typed or pasted into a task sheet moves the task to Under review, like a
   link saved from the dashboard. Left alone: an emptied or unchanged cell, anything that is not a web link, an edit that
   also sets the status (whole rows pasted), and, for pastes over several rows (Google gives no old values, so a re-paste
   looks new), tasks already Done or Shared. */
function sheetLinkRule_(e) {
  if (!e || !e.range) return;
  const range = e.range, sheet = range.getSheet(), ss = sheet.getParent();
  const name = sourceFor_(ss, sheet);
  if (!name || kindOf_(name) === 'team') return;
  const head = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getDisplayValues()[0].map(function (h) { return clean_(h).toLowerCase(); });
  const c = taskColumns_(kindOf_(name), head);
  if (!(c.link >= 0 && c.status >= 0 && c.id >= 0)) return;
  const from = range.getColumn() - 1, to = from + range.getNumColumns() - 1;
  if (c.link < from || c.link > to || (c.status >= from && c.status <= to)) return;
  const first = Math.max(2, range.getRow()), last = Math.min(range.getRow() + range.getNumRows() - 1, first + 49);
  const single = range.getNumRows() === 1 && range.getNumColumns() === 1;
  let who = ''; try { who = e.user && e.user.getEmail ? e.user.getEmail() : ''; } catch (x) { /* not shared by Google */ }
  const changes = [];
  for (let row = first; row <= last; row++) {
    const url = clean_(cellUrl_(sheet.getRange(row, c.link + 1)));
    if (!/^https?:\/\/\S+\.\S+/i.test(url) || (single && clean_(e.oldValue) === url)) continue;
    const id = clean_(sheet.getRange(row, c.id + 1).getDisplayValue());
    if (!id) continue;
    // a sheet with a Backend tab is written there, the same as a save from the dashboard
    const b = backendRow_(sheet, id);
    if (b && b.error) { console.log('link rule ' + id + ': ' + b.error); continue; }
    const wS = b ? b.sheet : sheet, wR = b ? b.row : row, col = b ? taskColumns_('mkt', b.head).status : c.status;
    if (!(col >= 0)) continue;
    const cell = wS.getRange(wR, col + 1), was = clean_(sheet.getRange(row, c.status + 1).getDisplayValue());
    const stage = CODATA.stageOf(was, '')[0];
    if (stage === 'Under review' || (!single && /^(DONE|SHARED)$/i.test(was))) continue;
    try {
      const value = statusValue_(wS, cell, col, 'Under review');
      cell.setValue(value);
      changes.push({ who: who || UNKNOWN_EDITOR, role: 'Sheet editor', action: 'Task updated', sheet: ss.getName(), tab: wS.getName(), record: id, row: wR, field: 'Design Status', before: was, after: value, details: 'A creative link was added in the sheet', via: 'Sheet rule' });
    } catch (err) { console.log('link rule ' + id + ': ' + err); }
  }
  if (!changes.length) return;
  SpreadsheetApp.flush(); bumpVersion_(); clearCache_();
  audit_(changes);
}

/** Trigger handler: rows or columns added or removed, or other changes. */
function onSheetChange(e) {
  bumpVersion_(); clearCache_();
  if (secondary_()) return;
  try {
    const t = e && e.changeType;
    const what = { INSERT_ROW: 'Rows added in sheet', REMOVE_ROW: 'Rows deleted in sheet', INSERT_COLUMN: 'Columns added in sheet', REMOVE_COLUMN: 'Columns deleted in sheet', INSERT_GRID: 'Tab added in sheet', REMOVE_GRID: 'Tab deleted in sheet' }[t];
    if (!what || !hasAccessBook_()) return;
    let who = ''; try { who = e.user && e.user.getEmail ? e.user.getEmail() : ''; } catch (x) { /* not shared by Google */ }
    let file = ''; try { file = e.source.getName(); } catch (x) { /* ignore */ }
    audit_([{ who: who || UNKNOWN_EDITOR, role: 'Sheet editor', action: what, sheet: file, details: 'Google does not report which rows or columns. The sheet\'s version history (File → Version history) shows them.', via: 'Google Sheets' }]);
  } catch (err) { console.error('audit: ' + err); }
}

/* ================= Reads ================= */

function doGet(e) {
  try { brandTabs_(); } catch (e) { /* keep Config.gs as is */ }
  const p = (e && e.parameter) || {};
  // Public: tells the dashboard whether to show Google sign-in. Contains no data.
  // Visiting the web app's own address opens the dashboard, served by Apps Script (works with "Anyone within" the
  // organisation: Google signs people in, no "Anyone" access needed). The data API below is unchanged.
  if (p.page === 'bulk' && !p.mode && !p.key) return bulkPage_(); // Bulk deliveries view (added; see bulk_)
  if (!p.mode && !p.key && !p.fresh) return appPage_(p.page);
  if (p.mode === 'config') return json_({ ok: true, api: 5, auth: authOn_(), clientId: authOn_() ? CONFIG.access.clientId : '', domains: CONFIG.access.domains });
  if (authOn_()) return json_({ ok: false, error: 'signin_required' });
  // Older shared-key access, used only while sign-in is not set up.
  if (!checkKey_(p.key)) return json_({ ok: false, error: 'bad_key' });
  if (p.mode === 'ver') return json_({ ok: true, ver: liveVersion_() });
  if (p.mode === 'health') return json_(health_());
  return text_(dataText_(!!p.fresh));
}

/* All the sheets as JSON text. The cached copy is served only while the sheets are unchanged since it was read. */
// maxAge (seconds): also re-read when the cached copy is older than this. Edits the change trigger never sees (other
// scripts, forms, imports, the Sheets API) and Drive's late "last modified" time then still arrive within minutes.
function dataText_(fresh, maxAge) {
  const cache = CacheService.getScriptCache();
  const ver = liveVersion_();
  if (!fresh) {
    const hit = readCache_(cache, ver, maxAge);
    if (hit) return hit;
    // Someone is already reading the sheets for this version: wait for that copy (up to 20 s) instead of reading again,
    // so a save does not make every open dashboard read the sheets at the same moment.
    const b0 = Number(cache.get('building:' + ver) || 0);
    if (b0 && Date.now() - b0 < 30000) {
      for (let i = 0; i < 40; i++) { Utilities.sleep(500); const h2 = readCache_(cache, ver, 0); if (h2) return h2; if (!cache.get('building:' + ver)) break; }
    }
  }
  try { cache.put('building:' + ver, String(Date.now()), 60); } catch (e) { /* only a speed-up */ }
  const body = JSON.stringify(readAll_(ver));
  writeCache_(cache, body, ver);
  try { cache.remove('building:' + ver); } catch (e) { /* ignore */ }
  return body;
}

function readAll_(ver) {
  try { brandTabs_(); } catch (e) { /* keep Config.gs as is */ }
  const out = { ok: true, generatedAt: new Date().toISOString(), ver: ver || liveVersion_(), sources: {} };
  Object.keys(CONFIG.sources).forEach(function (name) {
    const s = CONFIG.sources[name];
    try {
      out.sources[name] = readTab_(s, name);
      out.sources[name].kind = kindOf_(name);
      out.sources[name].tab = s.tab || '';
    } catch (err) {
      out.sources[name] = { error: String(err && err.message || err), optional: !!s.optional, kind: kindOf_(name) };
    }
  });
  return out;
}

/* Link cells often show a label ("Meta - Polo (SRAP23)") with the address behind it: a hyperlink, a Drive file chip or
   =HYPERLINK(). The address is what the dashboard needs, so for these columns it is read from behind the label. */
const LINK_HEAD_ = /^(creative link|open file|creative brief)$/;
function cellLink_(rich, formula) {
  if (rich) {
    try { const u = rich.getLinkUrl(); if (u) return u; } catch (e) { /* no single link */ }
    try { const runs = rich.getRuns(); for (let i = 0; i < runs.length; i++) { const u = runs[i].getLinkUrl(); if (u) return u; } } catch (e) { /* no runs */ }
  }
  const m = String(formula || '').match(/^=\s*HYPERLINK\(\s*"([^"]+)"/i);
  return m ? m[1] : '';
}
/* The link map: for each task tab, the cells whose label hides a link ({ row: { col: [label, url] } }). Built by the
   10-minute job (linkMapBuild_), kept in the script cache for 6 hours, and applied to every data read in no time. A link
   is used only while the cell still shows the same label, so a stale map never shows a wrong link. */
function linkMapKey_(name) { return 'lkmap:' + name; }
function linkMapGet_(name) {
  try {
    const c = CacheService.getScriptCache(), n = Number(c.get(linkMapKey_(name) + ':n') || 0); if (!n) return null;
    const keys = []; for (let i = 0; i < n; i++) keys.push(linkMapKey_(name) + ':' + i);
    const got = c.getAll(keys); let str = ''; for (let i = 0; i < n; i++) { if (got[keys[i]] == null) return null; str += got[keys[i]]; }
    return JSON.parse(str);
  } catch (e) { return null; }
}
function linkApply_(name, values) {
  const map = linkMapGet_(name); if (!map) return 0;
  let n = 0;
  Object.keys(map).forEach(function (r) {
    const row = values[Number(r) - 1]; if (!row) return;
    const cols = map[r]; Object.keys(cols).forEach(function (j) { const lab = cols[j][0], url = cols[j][1]; if (String(row[j] || '').trim() === lab) { row[j] = url; n++; } });
  });
  return n;
}
function linkMapBuild_() {
  let changed = false;
  Object.keys(CONFIG.sources).forEach(function (name) {
    if (kindOf_(name) === 'team') return;
    try {
      const sheet = openTab_(CONFIG.sources[name]), lastRow = sheet.getLastRow(), lastCol = sheet.getLastColumn(); if (lastRow < 2) return;
      const head = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0], map = {};
      head.forEach(function (h, j) {
        if (!LINK_HEAD_.test(clean_(h).toLowerCase())) return;
        const rg = sheet.getRange(2, j + 1, lastRow - 1, 1), shown = rg.getDisplayValues();
        if (!shown.some(function (x) { const v = String(x[0] || '').trim(); return v && !/^https?:\/\//i.test(v); })) return; // only plain addresses here
        let rich = null, form = null;
        try { rich = rg.getRichTextValues(); } catch (e) { rich = null; }
        try { form = rg.getFormulas(); } catch (e) { form = null; }
        for (let i = 0; i < shown.length; i++) {
          const lab = String(shown[i][0] || '').trim(); if (!lab || /^https?:\/\//i.test(lab)) continue;
          const u = cellLink_(rich && rich[i] && rich[i][0], form && form[i] && form[i][0]);
          if (/^https?:\/\//i.test(u)) { const r = String(i + 2); (map[r] = map[r] || {})[j] = [lab, u]; }
        }
      });
      const str = JSON.stringify(map), c = CacheService.getScriptCache(), old = linkMapGet_(name);
      const parts = {}, CH = 90000, n = Math.max(1, Math.ceil(str.length / CH));
      for (let i = 0; i < n; i++) parts[linkMapKey_(name) + ':' + i] = str.slice(i * CH, (i + 1) * CH);
      parts[linkMapKey_(name) + ':n'] = String(n);
      c.putAll(parts, 21600);
      if (JSON.stringify(old) !== str) changed = true;
    } catch (e) { console.log('link map ' + name + ': ' + e); }
  });
  // new or changed links: dashboards pick them up on their next check
  if (changed) { clearCache_(); bumpVersion_(); }
  return changed;
}
// one cell: its link address when it has one, else what it shows
function cellUrl_(cell) {
  const shown = clean_(cell.getDisplayValue());
  if (!shown || /^https?:\/\//i.test(shown)) return shown;
  let rich = null, f = '';
  try { rich = cell.getRichTextValue(); } catch (e) { rich = null; }
  try { f = cell.getFormula(); } catch (e) { f = ''; }
  const u = cellLink_(rich, f);
  return /^https?:\/\//i.test(u) ? u : shown;
}


/* Sheets with a Backend tab: the dashboard (and the team) edit Backend, and the sheet's own script copies the values to the
   locked main tab only on typed edits. So when reading, Backend's value wins for the columns people edit, matched by ID:
   a link or status saved a moment ago shows straight away, whatever the copy script does. */
const BACKEND_COLS = ['creative link', 'open file', 'design status', 'design eta', 'creator', 'designer/editor', 'designer', 'priority', 'creative brief', 'content status', 'content owner'];
function backendOverlay_(mainSheet, values, name) {
  const bs = mainSheet.getParent().getSheets().filter(function (t) { return /^\s*backend\s*$/i.test(t.getName()); })[0];
  if (!bs || !values.length) return;
  const bv = bs.getDataRange().getDisplayValues(); if (bv.length < 2) return;
  let hr = -1, bid = -1;
  for (let r = 0; r < Math.min(5, bv.length) && hr < 0; r++) { const h = bv[r].map(function (x) { return clean_(x).toLowerCase(); }); ['creative_id', 'creative id', 'req. id', 'req id', 'id'].some(function (n) { const k = h.indexOf(n); if (k >= 0) { bid = k; hr = r; return true; } return false; }); }
  if (hr < 0) return;
  const bh = bv[hr].map(function (x) { return clean_(x).toLowerCase(); }), mh = values[0].map(function (x) { return clean_(x).toLowerCase(); });
  const mc = taskColumns_(kindOf_(name), mh); if (!(mc.id >= 0)) return;
  const pairs = []; BACKEND_COLS.forEach(function (n) { const a = mh.indexOf(n), b = bh.indexOf(n); if (a >= 0 && b >= 0) pairs.push([a, b]); });
  if (!pairs.length) return;
  const byId = {}; for (let r = hr + 1; r < bv.length; r++) { const k = clean_(bv[r][bid]); if (k) byId[k] = bv[r]; }
  for (let r = 1; r < values.length; r++) {
    const brow = byId[clean_(values[r][mc.id])]; if (!brow) continue;
    pairs.forEach(function (p) { const v = brow[p[1]]; if (clean_(v) !== '') values[r][p[0]] = v; });
  }
}

function readTab_(s, name) {
  const sheet = openTab_(s);
  const values = sheet.getDataRange().getDisplayValues();
  const headers = values.length ? values[0] : [];
  // links behind labels come from the map the 10-minute job keeps (reading cell formatting here made every sync slow)
  if (name) linkApply_(name, values);
  if (name && kindOf_(name) !== 'team') { try { backendOverlay_(sheet, values, name); } catch (e) { console.log('backend overlay ' + name + ': ' + e); } }
  const rows = [], rowNums = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    let hasContent = false;
    for (let j = 1; j < r.length; j++) if (String(r[j]).trim() !== '') { hasContent = true; break; }
    if (!hasContent) continue; // skip empty and ID-only placeholder rows
    let end = r.length;
    while (end > 0 && String(r[end - 1]).trim() === '') end--;
    rows.push(r.slice(0, end));
    rowNums.push(i + 1);
  }
  return { file: sheet.getParent().getName(), tab: sheet.getName(), headers: headers, rows: rows, rowNums: rowNums };
}

/* Integration health: which account the web app runs as, whether change detection is on,
   and whether that account can open and edit each sheet. Shown on the dashboard's Sheet health tab. */
function health_() {
  const me = Session.getEffectiveUser().getEmail();
  const triggers = ScriptApp.getProjectTriggers().filter(function (t) { return TRIGGER_FNS.indexOf(t.getHandlerFunction()) >= 0; }).length;
  const out = { ok: true, runsAs: me, ver: liveVersion_(), liveTriggers: triggers, driveCheck: driveCheckWorks_(), checkedAt: new Date().toISOString(), sources: {} };
  out.access = { signIn: authOn_(), auditLog: hasAccessBook_() };
  try { if (hasAccessBook_()) out.access.auditRows = Math.max(0, accessBook_().getSheetByName('Audit').getLastRow() - 1); } catch (err) { /* ignore */ }
  Object.keys(CONFIG.sources).forEach(function (name) {
    const s = CONFIG.sources[name];
    try {
      const sheet = openTab_(s), ss = sheet.getParent();
      let canEdit = false;
      try {
        const owner = ss.getOwner();
        canEdit = (owner && owner.getEmail() === me) || ss.getEditors().some(function (u) { return u.getEmail() === me; });
      } catch (err) { canEdit = false; }
      out.sources[name] = { ok: true, kind: kindOf_(name), file: ss.getName(), tab: sheet.getName(), rows: Math.max(0, sheet.getLastRow() - 1), canEdit: canEdit };
    } catch (err) {
      out.sources[name] = { ok: false, kind: kindOf_(name), error: String(err && err.message || err), optional: !!s.optional };
    }
  });
  return out;
}

/* ================= Writes ================= */

function doPost(e) {
  try { brandTabs_(); } catch (e) { /* keep Config.gs as is */ }
  TEAM_MEMO_ = null; // the team list is read fresh for every request
  let body = {};
  try { body = JSON.parse(e.postData.contents || '{}'); } catch (err) { return json_({ ok: false, error: 'bad_json' }); }
  try {
    if (!authOn_()) return keyPost_(body);
    if (body.action === 'signin') return json_(signin_(body));
    const who = sessionUser_(body.session);
    if (!who.ok) return json_(who);
    const user = who.user, need = NEEDS[body.action];
    if (!need) return json_({ ok: false, error: 'unknown_action' });
    if (!AREA_FREE[body.action] && !areaOk_(user, areaOf_(body))) return json_({ ok: false, error: areaOf_(body) === 'bulk' ? 'no_bulk' : 'no_tracker' });
    if (!allowed_(user, body.action)) return json_({ ok: false, error: 'forbidden', need: OWNER_ONLY[body.action] ? 'Owner' : need, role: user.role });
    // Reads
    if (body.action === 'me') return json_({ ok: true, user: publicUser_(user) });
    if (body.action === 'beat') { if (settings_().presence) presenceBeat_(user, body.at); return json_({ ok: true }); }
    if (body.action === 'presence') { // Admins see the full live activity; everyone else only who is online (name and photo), nothing they are doing
      const on = !!settings_().presence, all = on ? presenceList_() : [];
      const list = isAdminUser_(user) ? all : all.filter(function (p) { return p.online && !p.away; }).map(function (p) { return { name: p.name, photo: p.photo, online: true, me: p.email === user.email }; });
      return json_({ ok: true, now: Date.now(), presence: list, on: on, slim: !isAdminUser_(user) });
    }
    if (body.action === 'ver') {
      const set = settings_();
      const out = { ok: true, ver: liveVersion_(), role: user.role, perms: permsOf_(user), custom: !!(user.perms && Object.keys(user.perms).length), update: updateStatus_(), calOff: isOwner_(user.email) ? PropertiesService.getScriptProperties().getProperty('CAL_API_OFF') || '' : '', remind: { morning: set.morning, evening: set.evening }, alarms: alarmsFor_(user, set), presenceOn: set.presence, orderVer: PropertiesService.getScriptProperties().getProperty('ORDER_VER') || '', assist: assistStatus_() };
      if (set.presence) presenceBeat_(user, body.at);
      if (isAdminUser_(user)) { out.pending = users_().list.filter(function (u) { return u.status === 'Pending'; }).length; if (set.presence) out.presence = presenceList_(); }
      return json_(out);
    }
    if (body.action === 'feed') return json_(feed_(user));
    if (/^bulk[A-Z]/.test(body.action)) return json_(bulk_(body, user));
    if (body.action === 'brief') { const r = brief_(body, user); if (!r.ok) issueLog_('Creative brief', 'Brief could not open', r.error + ' (task ' + clean_(body.id) + ')', user.email); return json_(r); }
    if (body.action === 'issues') return json_(issuesList_());
    if (body.action === 'issueReport') return json_(issueReport_(body, user));
    if (body.action === 'noteTrash') return json_(noteTrash_(user));
    if (body.action === 'noteFile') return json_(noteFile_(body, user));
    if (body.action === 'meetings') return json_(meetings_(user));
    if (body.action === 'daily') return json_(daily_());
    if (body.action === 'assist') { const r = assist_(user, body); if (r.ok && r.stop_reason !== 'tool_use' && body.voice) attachVoice_(user, r, body.voice); return json_(r); }
    if (body.action === 'speak') return json_(speak_(user, body));
    if (body.action === 'history') return json_({ ok: true, days: history_() });
    if (body.action === 'dayplan') return json_(dayPlanGet_(user, body));
    if (body.action === 'suOrder') return json_(suOrder_(body, user));
    if (body.action === 'folderFiles') return json_(folderFiles_(body));
    if (body.action === 'packages') return json_(pkgList_());
    if (body.action === 'pricing') return json_(pricingGet_());
    if (body.action === 'alarmPushTest') return json_(alarmPushTest_(user));
    if (body.action === 'contentLog') return json_(contentLog_(body, user));
    if (body.action === 'settings') { const st = settings_(); return json_({ ok: true, settings: Object.assign({}, st, { chat: st.chat ? 'set' : '', chatApp: chatAppKey_() ? 'set' : '', alarms: Object.assign({}, ALARM_DEFAULTS, st.alarms || {}) }) }); }
    if (body.action === 'data') { const pm = permsOf_(user), age = Math.max(30, Math.min(900, Number(body.maxAge) || 0)) || 0; return text_(privateText_(dataText_(!!body.fresh, body.maxAge ? age : 0), user)); } // (Dec 2026) everyone gets every task for the view-only Tasks page; the page shows own-scope people only their own elsewhere, and edits stay limited to their own tasks
    if (body.action === 'health') return json_(health_());
    if (body.action === 'users') { let all = null; try { all = JSON.parse(dataText_(false)); } catch (e) { all = null; } return json_({ ok: true, users: users_().list.map(function (u) { return publicUser_(u, all); }), you: user.email, owners: owners_() }); }
    if (body.action === 'audit') return json_(auditRead_(body));
    if (body.action === 'directory') return json_({ ok: true, people: users_().list.filter(function (u) { return u.status === 'Approved'; }).map(function (u) { return { email: u.email, name: displayName_(u), photo: photo_(u.photo) }; }) });
    if (body.action === 'notes') return json_(notesList_(user));
    if (body.action === 'studio') return json_(studio_(user));
    if (body.action === 'inbox') return json_(inbox_(user));
    if (body.action === 'charImage') return json_(charImage_(body));
    if (body.action === 'charMake') return json_(charMake_(body, user));
    if (body.action === 'signout') { audit_([{ who: user.email, role: user.role, action: 'Signed out' }]); return json_({ ok: true }); }
    // Writes: one at a time, each recorded in the audit log with before and after values.
    return json_(write_(body, user));
  } catch (err) {
    try { if (!transient_(err && err.message || err) && !/^That column is protected/.test(String(err && err.message || ''))) issueLog_('Server', 'Request failed: ' + clean_(body.action || 'unknown'), String(err && err.message || err), 'web app'); } catch (e2) { /* never fail twice */ }
    return json_({ ok: false, error: plainError_(String(err && err.message || err)) });
  }
}

/* Older shared-key access (only while sign-in is not set up). */
function keyPost_(body) {
  if (!checkKey_(body.key)) return json_({ ok: false, error: 'bad_key' });
  return json_(write_(body, { email: 'Shared dashboard key', role: 'Key' }));
}

function write_(body, user) {
  const lock = LockService.getScriptLock();
  // every write is one at a time; wait up to 25 s for the one before (the dashboard retries a busy answer by itself)
  if (!lock.tryLock(25000)) return { ok: false, error: 'busy, try again' };
  try {
    let out;
    if (body.action === 'setMember') out = setMember_(body);
    else if (body.action === 'updateTask') {
      // Rescheduling (ETA) and reassigning (designer) are for Admins only; status, creative link, priority and quantity
      // follow the person's switches; outside Admins, only tasks assigned to them (unless given access to others').
      const ff = body.fields || {}, pm = permsOf_(user), adm = isAdminUser_(user);
      // Reassigning from the Stand-up (drag and drop, Dec 2026): anyone who sees the whole team's stand-up may move a
      // task to another person; only the designer / Content Owner changes in that case.
      const standupMove = pm.pages.indexOf('standup') >= 0 && pm.scope === 'all' && Object.keys(ff).every(function (k) { return k === 'designer' || k === 'owner'; });
      out = (ff.designer != null || ff.owner != null) && !pm.assign && !standupMove ? { ok: false, error: 'You do not have permission to reassign tasks. Ask an Admin.' }
        : ff.eta != null && !pm.eta && !pm.delivery ? { ok: false, error: 'You do not have permission to change dates. Ask an Admin.' }
        // submitting the finished creative's link may move the task to Under review in the same step
        : ff.status != null && !pm.status && !(ff.status === 'Under review' && ff.link && pm.links && Object.keys(ff).every(function (k) { return ['status', 'link', 'file'].indexOf(k) >= 0; })) ? { ok: false, error: 'You do not have permission to change task status. Ask an Admin.' }
        : (ff.link != null || ff.file != null) && !pm.links ? { ok: false, error: 'You do not have permission to submit links. Ask an Admin.' }
        // content status: Admins review (any status); the Content Owner submits a content link, which moves it to Under review
        // content reviewers (Admins and the status switch) set any content status; the Content Owner sets WIP or Under review
        : ff.cstatus != null && !adm && !pm.status && ['WIP', 'Under review'].indexOf(String(ff.cstatus)) < 0 ? { ok: false, error: 'You can set your content to WIP or Under review. A reviewer marks it Changes, Done or Shared.' }
        : ff.brief != null && !adm && !String(ff.brief).trim() ? { ok: false, error: 'Paste your content link to submit it.' }
        : (ff.priority != null || ff.qty != null) && !pm.details ? { ok: false, error: 'You do not have permission to change brand requirement details (priority, number of creatives). Ask an Admin.' }
        : updateTask_(body, adm || pm.scope === 'all' ? null : ownMatcher_(user), pm, adm || (pm.status && Object.keys(ff).every(function (k) { return k === 'cstatus' || k === 'brief'; })) ? null : (function (m) { return function (o) { return m('', o); }; })(ownMatcher_(user)));
      if (out && out.ok && (ff.brief != null || ff.cstatus != null)) { try { contentLogAdd_(body, out, user); } catch (e) { console.log('content log: ' + e); } }
    }
    else if (body.action === 'setAccess') out = setAccess_(body, user);
    else if (body.action === 'noteSave') out = noteSave_(body, user);
    else if (body.action === 'noteDelete') out = noteDelete_(body, user);
    else if (body.action === 'noteRestore') out = noteRestore_(body, user);
    else if (body.action === 'noteFileUpload') out = noteFileUpload_(body, user);
    else if (body.action === 'packageSave') out = pkgSave_(body, user);
    else if (body.action === 'pricingSave') out = pricingSave_(body, user);
    else if (body.action === 'issueAct') out = issueAct_(body, user);
    else if (body.action === 'packageDelete') out = pkgDelete_(body, user);
    else if (body.action === 'noteAction') out = noteAction_(body, user);
    else if (body.action === 'noteDone') out = noteDone_(body, user);
    else if (body.action === 'profileSave') out = profileSave_(body, user);
    else if (body.action === 'awardSave') out = awardSave_(body, user);
    else if (body.action === 'awardDelete') out = awardDelete_(body, user);
    else if (body.action === 'cheer') out = cheer_(body, user);
    else if (body.action === 'music') out = music_(user);
    else if (body.action === 'domainRules') out = { ok: true, rules: domainRules_(), domains: CONFIG.access.domains };
    else if (body.action === 'domainRuleSave') out = domainRuleSave_(body, user);
    else if (body.action === 'musicAdd') out = musicAdd_(body, user);
    else if (body.action === 'musicDel') out = musicDel_(body, user);
    else if (body.action === 'musicLink') out = musicLink_(body, user);
    else if (body.action === 'followups') out = followups_(user);
    else if (body.action === 'followupLog') out = followupLog_(body, user);
    else if (body.action === 'followupUndo') out = followupUndo_(body, user);
    else if (body.action === 'soundPrefs') out = soundPrefs_(body, user);
    else if (body.action === 'notifySend') out = notifySend_(body, user);
    else if (body.action === 'prefs') out = prefs_(body, user);
    else if (body.action === 'saveSettings') out = saveSettings_(body, user);
    else out = { ok: false, error: 'unknown_action' };
    // Only edits to the task sheets change the dashboard's data version.
    if (out.ok && (body.action === 'setMember' || body.action === 'updateTask')) { SpreadsheetApp.flush(); bumpVersion_(); clearCache_(); }
    if (out.ok && out.changes && out.changes.length) {
      audit_(out.changes.map(function (c) { return Object.assign({ who: user.email, role: user.role }, c); }));
      delete out.changes;
    }
    return out;
  } finally {
    lock.releaseLock();
  }
}

function setMember_(body) {
  const name = clean_(body.name);
  if (!name || name.length > 80) return { ok: false, error: 'bad_name' };
  const status = body.status === 'Inactive' ? 'Inactive' : 'Active';
  const sheet = openTab_(teamSource_());
  const values = sheet.getDataRange().getValues();
  const head = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
  const col = function (re) { for (let i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; };
  const cName = col(/^name/), cStatus = col(/^status/), cRole = col(/^role/), cAlias = col(/also|alias/), cNotes = col(/^notes?/);
  if (cName < 0 || cStatus < 0) return { ok: false, error: 'The team sheet needs Name and Status columns' };
  if (!plain_(name) || (body.role && !plain_(body.role)) || (body.aliases && !plain_(body.aliases))) return { ok: false, error: 'Names cannot start with = + - or @' };
  let rowIndex = -1;
  for (let i = 1; i < values.length; i++) if (String(values[i][cName]).trim().toLowerCase() === name.toLowerCase()) { rowIndex = i; break; }
  const where = { action: '', sheet: sheet.getParent().getName(), tab: sheet.getName(), record: name };
  const changes = [];
  if (rowIndex < 0) {
    const row = new Array(head.length).fill('');
    row[cName] = name; row[cStatus] = status;
    if (cRole >= 0 && body.role) row[cRole] = String(body.role).slice(0, 60);
    if (cAlias >= 0 && body.aliases) row[cAlias] = String(body.aliases).slice(0, 120);
    if (cNotes >= 0) row[cNotes] = 'Added from the dashboard on ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'd MMM yyyy');
    sheet.appendRow(row);
    changes.push(Object.assign({}, where, { action: 'Team member added', row: sheet.getLastRow(), field: 'Status', before: '', after: status, details: [cRole >= 0 && body.role ? 'Role: ' + body.role : '', cAlias >= 0 && body.aliases ? 'Also written as: ' + body.aliases : ''].filter(String).join('; ') }));
  } else {
    const was = String(values[rowIndex][cStatus]).trim();
    sheet.getRange(rowIndex + 1, cStatus + 1).setValue(status);
    if (was !== status) changes.push(Object.assign({}, where, { action: 'Team member updated', row: rowIndex + 1, field: 'Status', before: was, after: status }));
    if (cRole >= 0 && typeof body.role === 'string') {
      const wasRole = String(values[rowIndex][cRole]).trim(), role = body.role.slice(0, 60);
      sheet.getRange(rowIndex + 1, cRole + 1).setValue(role);
      if (wasRole !== role) changes.push(Object.assign({}, where, { action: 'Team member updated', row: rowIndex + 1, field: 'Role', before: wasRole, after: role }));
    }
  }
  return { ok: true, name: name, status: status, changes: changes };
}

/* Status names used on the dashboard → spellings the sheets may use, preferred first. */
const STATUS_WORDS = {
  'To be picked': ['TBP', 'To be picked', 'To be planned', 'Not started'],
  'WIP': ['WIP', 'In Progress', 'Work in progress'],
  'Under review': ['UNDER REVIEW', 'Under Review', 'In Review', 'Review'],
  'Shared': ['SHARED', 'Shared'],
  'Changes requested': ['CHANGES', 'Changes', 'Changes Requested', 'Revision'],
  'Delivered': ['DONE', 'Delivered', 'Completed'],
  'Rejected': ['REJECTED', 'Rejected'],
  'No update': ['NO UPDATE', 'No Update'],
  'Hold': ['HOLD', 'On Hold'],
  'Deprioritised': ['DEPRIORITIZED', 'Deprioritized', 'Cancelled']
};
const QTY_HEADER = /^(no\.?\s*of\s*creatives?|number of creatives?|qty|quantity|creatives?\s*count|count of creatives?)$/;

/**
 * body: { source: a name from CONFIG.sources, id, row, fields: { status?, eta?, designer?, owner?, priority?, qty? } }
 * Finds the row by its ID (using `row` as a hint), then writes only the fields given.
 */
/* The sheet's own spelling of a person in a dropdown: exact (any case), else the one option that is their first name or
   starts with it ("Yashika" for "Yashika Agrawal", "Shivam Rana" for "Shivam"), else their spellings on the team list. */
function dropdownPick_(opts, name) {
  const n = String(name).toLowerCase().trim(), f = n.split(' ')[0];
  const exact = opts.filter(function (o) { return o.toLowerCase().trim() === n; }); if (exact.length) return exact[0];
  const near = opts.filter(function (o) { const x = o.toLowerCase().trim(); return x === f || x.split(' ')[0] === f; }); if (near.length === 1) return near[0];
  try { const me = (teamMembers_() || []).filter(function (m) { return String(m.name).toLowerCase() === n || String(m.key || '').toLowerCase() === n; })[0];
    if (me) { const al = [me.name, me.key].concat(String(me.aliases || '').split(/[,;\n]/)).map(function (a) { return String(a || '').toLowerCase().trim(); }).filter(function (a) { return a && a.indexOf('@') < 0; });
      const hit = opts.filter(function (o) { return al.indexOf(o.toLowerCase().trim()) >= 0; }); if (hit.length) return hit[0]; } } catch (e) { /* no team list */ }
  return '';
}
function updateTask_(body, mine, pm, contentMine) {
  const src = CONFIG.sources[body.source];
  if (!src || kindOf_(body.source) === 'team') return { ok: false, error: 'unknown sheet' };
  const id = clean_(body.id);
  if (!id) return { ok: false, error: 'This task has no ID in the sheet, so it can only be edited there.' };
  const f = body.fields || {};
  // Rule: a new or replaced creative link always moves the task to Under review.
  if (f.link != null && String(f.link).trim() !== '' && f.status == null) f.status = 'Under review';
  const sheet = openTab_(src);
  let lastCol = sheet.getLastColumn();
  const lastRow = sheet.getLastRow();
  const head = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return clean_(h).toLowerCase(); });
  const c = taskColumns_(kindOf_(body.source), head);
  // Sheets with a "Backend" tab (the Mkt sheet, whose main tab is locked): every edit goes to this task's row on Backend,
  // in the column with the same heading; the sheet's own script copies it to the main tab. The main tab is only read.
  const BKR = backendRow_(sheet, id);
  if (BKR && BKR.error) return { ok: false, error: BKR.error };
  // The dashboard never adds or changes columns in the sheets (owner's rule): a missing column is reported, not created.

  // Locate the row: trust the hint only if the ID there still matches.
  let row = Number(body.row) || 0;
  const idAt = function (r) { return clean_(sheet.getRange(r, c.id + 1).getDisplayValue()); };
  if (!(row >= 2 && row <= lastRow && idAt(row) === id)) {
    const ids = sheet.getRange(2, c.id + 1, Math.max(1, lastRow - 1), 1).getDisplayValues();
    const hits = [];
    for (let i = 0; i < ids.length; i++) if (clean_(ids[i][0]) === id) hits.push(i + 2);
    if (hits.length !== 1) return { ok: false, error: hits.length ? 'ID ' + id + ' appears ' + hits.length + ' times in the sheet. Edit it there.' : 'ID ' + id + ' was not found in the sheet any more.' };
    row = hits[0];
  }

  // The whole row in one read (display text and raw values): every check below uses it, instead of a call per cell.
  const rowRange = sheet.getRange(row, 1, 1, lastCol), rowD = rowRange.getDisplayValues()[0], rowV = rowRange.getValues()[0];
  const disp = function (ci) { return ci >= 0 ? rowD[ci] : ''; };
  // Check every field first, so a task is never left half-saved.
  if (f.status != null && c.status < 0) return { ok: false, error: 'No design status column found' };
  if (f.eta != null && c.eta < 0) return { ok: false, error: 'No Design ETA column found' };
  if (f.eta != null && f.eta !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(String(f.eta))) return { ok: false, error: 'bad date' };
  if (f.designer != null && c.designer < 0) return { ok: false, error: 'No designer column found' };
  if (f.designer != null && !plain_(f.designer)) return { ok: false, error: 'Designer names cannot start with = + - or @' };
  if (f.owner != null && c.owner < 0) return { ok: false, error: 'No Content Owner column found' };
  if (f.owner != null && !plain_(f.owner)) return { ok: false, error: 'Names cannot start with = + - or @' };
  if (f.priority != null && c.priority < 0) return { ok: false, error: 'No Priority column found' };
  if (f.priority != null && clean_(f.priority) && !/^P[0-3]$/.test(clean_(f.priority).toUpperCase())) return { ok: false, error: 'bad priority' };
  if (f.qty != null && c.qty < 0) return { ok: false, error: 'Add a "No. of Creatives" column to the sheet first' };
  if (f.qty != null && !(parseInt(f.qty, 10) >= 1 && parseInt(f.qty, 10) <= 999)) return { ok: false, error: 'bad quantity' };
  if (f.link != null && c.link < 0) return { ok: false, error: 'No Creative Link column found in this sheet' };
  if (f.link != null && f.link !== '' && !/^https:\/\/[^\s"'<>]{4,1990}$/i.test(String(f.link).trim())) return { ok: false, error: 'The creative link must be a full https:// address.' };
  if (f.file != null && c.file < 0) return { ok: false, error: 'No Open File column found in this sheet' };
  if (f.file != null && f.file !== '' && !/^https:\/\/[^\s"'<>]{4,1990}$/i.test(String(f.file).trim())) return { ok: false, error: 'The Open File link must be a full https:// address.' };
  if (f.brief != null && c.brief < 0) return { ok: false, error: 'No Creative Brief column found in this sheet' };
  if (f.brief != null && f.brief !== '' && !/^https:\/\/[^\s"'<>]{4,1990}$/i.test(String(f.brief).trim())) return { ok: false, error: 'The content link must be a full https:// address.' };
  if (f.cstatus != null && c.cstatus < 0) return { ok: false, error: 'No Content Status column found in this sheet' };
  // Rule (Dec 2026): a new or replaced content link always moves the content to Under review, like a creative link.
  if (f.brief != null && String(f.brief).trim() !== '' && f.cstatus == null) f.cstatus = 'Under review';
  if (f.cstatus != null && CS_WRITE_.hasOwnProperty(String(f.cstatus)) === false) return { ok: false, error: 'Content status can be Under review, WIP, Changes, Done or Shared here.' };
  // Only the person's own tasks (unless they may work on others').
  if (mine && !mine(disp(c.designer), disp(c.owner))) return { ok: false, error: 'This task is not assigned to you, so you cannot change it. Ask an Admin if you need access.' };
  // The content link (Creative Brief) and content status belong to the task's Content Owner (or an Admin).
  if (contentMine && (f.brief != null || f.cstatus != null) && !contentMine(disp(c.owner))) return { ok: false, error: 'Only the task\'s Content Owner can submit its content link or content status.' };
  // Dates: the Design ETA of open work and the delivery date of completed work are separate permissions.
  if (pm && f.eta != null && c.status >= 0) {
    const g = CODATA.groupOf(CODATA.stageOf(disp(c.status), '')[0]), done = g.done || g.group === 'rejected';
    if (done && !pm.delivery) return { ok: false, error: 'This task is completed: changing its delivery date needs the Delivery date permission. Ask an Admin.' };
    if (!done && !pm.eta) return { ok: false, error: 'You do not have permission to change the Design ETA. Ask an Admin.' };
  }
  // Changed in the sheet since the dashboard last loaded it? Refuse, so nothing is overwritten without being seen.
  const was = body.before || {};
  const asDesign = function (st) { return st === 'Awaiting brief' || st === 'To be planned' ? 'To be picked' : st; }; // To be planned = the old name
  if (was.status != null && f.status != null && c.status >= 0 && !(f.link != null && f.status === 'Under review')) { const cur = asDesign(CODATA.stageOf(c.dclient >= 0 ? CODATA.withClient(disp(c.status), disp(c.dclient), true) : disp(c.status), '')[0]); if (cur !== asDesign(was.status) && cur !== f.status) return { ok: false, error: 'changed', field: 'Design status', now: cur }; }
  if (was.file != null && f.file != null && c.file >= 0) { const cur = clean_(cellUrl_(sheet.getRange(row, c.file + 1))); if (cur !== clean_(was.file) && cur !== clean_(f.file)) return { ok: false, error: 'changed', field: 'Open File', now: cur }; }
  if (was.brief != null && f.brief != null && c.brief >= 0) { const cur = clean_(cellUrl_(sheet.getRange(row, c.brief + 1))); if (cur !== clean_(was.brief) && cur !== clean_(f.brief)) return { ok: false, error: 'changed', field: 'Creative Brief', now: cur }; }
  if (was.link != null && f.link != null && c.link >= 0) { const cur = clean_(cellUrl_(sheet.getRange(row, c.link + 1))); if (cur !== clean_(was.link) && cur !== clean_(f.link)) return { ok: false, error: 'changed', field: 'Creative link', now: cur }; }
  if (was.eta != null && f.eta != null && c.eta >= 0) { const v = rowV[c.eta]; const cur = v instanceof Date ? Utilities.formatDate(v, IST, 'yyyy-MM-dd') : (CODATA.parseDate(clean_(v)) || ''); if (cur !== was.eta && cur !== String(f.eta)) return { ok: false, error: 'changed', field: 'Design ETA', now: cur }; }

  // Where the edits are written: the task's row on the Backend tab when there is one, else the task's own row.
  const wS = BKR ? BKR.sheet : sheet, wR = BKR ? BKR.row : row, wc = BKR ? taskColumns_('mkt', BKR.head) : c, wHr = BKR ? BKR.hr : 1;
  const wLast = BKR ? wS.getLastColumn() : lastCol, wRowD = BKR ? wS.getRange(wR, 1, 1, wLast).getDisplayValues()[0] : rowD;
  if (BKR) {
    const NAMES = { status: 'Design Status', eta: 'Design ETA', designer: 'Creator (designer)', priority: 'Priority', link: 'Creative Link', file: 'Open File', brief: 'Creative Brief', cstatus: 'Content Status', qty: 'No. of Creatives' };
    const lack = Object.keys(f).filter(function (k) { return NAMES[k] && !(wc[k] >= 0); });
    if (lack.length) return { ok: false, error: 'The Backend tab has no ' + lack.map(function (k) { return '"' + NAMES[k] + '"'; }).join(' or ') + ' column, so this cannot be saved there. Add the column to Backend (same heading as the main tab).' };
  }
  const statusVal = f.status != null ? statusValue_(wS, wS.getRange(wR, wc.status + 1), wc.status, String(f.status)) : null;
  // Sharing again (design or script) starts a new client round: the client column goes back to TBP, so an old
  // "Changes" does not stick to the new version. Only when that column holds Changes or Rejected.
  if (f.status === 'Shared' && f.dclient == null && wc.dclient >= 0 && /^(changes|changes requested|revision|rejected)$/i.test(clean_(wS.getRange(wR, wc.dclient + 1).getDisplayValue()))) f.dclient = 'To be picked';
  if (f.cstatus === 'Shared' && f.cclient == null && wc.cclient >= 0 && /^(changes|changes requested|revision|rejected)$/i.test(clean_(wS.getRange(wR, wc.cclient + 1).getDisplayValue()))) f.cclient = 'To be picked';
  // Client approval columns: only 'To be picked' (reset), 'Changes requested' or 'Delivered' (approved).
  const CLIENT_OK = ['To be picked', 'Changes requested', 'Delivered'];
  if (f.dclient != null && (!(wc.dclient >= 0) || CLIENT_OK.indexOf(String(f.dclient)) < 0)) return { ok: false, error: !(wc.dclient >= 0) ? 'No Design Status (CLIENT) column in this tab' : 'Unknown client status' };
  if (f.cclient != null && (!(wc.cclient >= 0) || CLIENT_OK.indexOf(String(f.cclient)) < 0)) return { ok: false, error: !(wc.cclient >= 0) ? 'No Content Status (CLIENT) column in this tab' : 'Unknown client status' };
  const dclientVal = f.dclient != null ? statusValue_(wS, wS.getRange(wR, wc.dclient + 1), wc.dclient, String(f.dclient)) : null;
  const cclientVal = f.cclient != null ? statusValue_(wS, wS.getRange(wR, wc.cclient + 1), wc.cclient, String(f.cclient)) : null;

  // Every cell written is recorded with its value before and after.
  const changes = [];
  const where = { action: 'Task updated', sheet: wS.getParent().getName(), tab: wS.getName(), record: id, row: wR };
  const headers = wS.getRange(wHr, 1, 1, wLast).getDisplayValues()[0];
  const touched = [];
  // a write the sheet refuses (a protected column) says exactly where, so the owner knows which range to open up
  const where_ = function (sh, col) { return sh.getParent().getName() + ' › ' + sh.getName() + ', column ' + colName_(col) + ' (' + (clean_(sh.getRange(wHr, col + 1).getDisplayValue()) || 'no heading') + '), row ' + row + ', task ' + id; };
  const track = function (colIndex, fn) { const cell = wS.getRange(wR, colIndex + 1); try { fn(cell); } catch (e) { throw protectedErr_(e, where_(wS, colIndex), cell); } touched.push(colIndex); };
  const written = {};
  let warn = '';
  if (f.designer != null) {
    // Checked before anything is written: a name outside the sheet's dropdown is refused.
    const name = clean_(f.designer).slice(0, 120);
    const opts = listOptions_(wS.getRange(wR, wc.designer + 1));
    let value = name;
    if (name && opts.length && opts.indexOf(name) < 0) {
      value = dropdownPick_(opts, name);
      if (!value) return { ok: false, error: '"' + name + '" is not in the sheet\'s designer dropdown' };
    }
    f.designer = value;
  }
  if (f.owner != null) {
    // Content Owner (drag on Stand-up, Dec 2026): same rule as the designer, a name outside the dropdown is refused.
    if (!(wc.owner >= 0)) return { ok: false, error: 'No Content Owner column found' };
    const nameO = clean_(f.owner).slice(0, 120), optsO = listOptions_(wS.getRange(wR, wc.owner + 1));
    let valO = nameO;
    if (nameO && optsO.length && optsO.indexOf(nameO) < 0) { valO = dropdownPick_(optsO, nameO); if (!valO) return { ok: false, error: '"' + nameO + '" is not in the sheet\'s Content Owner dropdown' }; }
    f.owner = valO;
  }
  if (f.status != null) {
    // A creative link moves the task to Under review on its way; if the status column is protected, the link is still
    // saved (the protected column is reported to the owner) instead of losing the whole save.
    try { track(wc.status, function (cell) { cell.setValue(statusVal); written.status = statusVal; }); }
    catch (e) { if (f.link != null && /That column is protected/.test(String(e && e.message))) { warn = 'The link is saved, but the status column is protected, so the task could not move to Under review. The Creative Head has been told.'; } else throw e; }
  }
  if (f.eta != null) {
    track(wc.eta, function (cell) {
      if (f.eta === '') cell.clearContent();
      else {
        const m = String(f.eta).match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!/[dmy]/i.test(cell.getNumberFormat())) cell.setNumberFormat('d-mmm-yyyy');
        cell.setValue(new Date(+m[1], +m[2] - 1, +m[3]));
      }
    });
    written.eta = f.eta;
  }
  if (f.designer != null) { track(wc.designer, function (cell) { cell.setValue(f.designer); }); written.designer = f.designer; }
  if (f.owner != null) { track(wc.owner, function (cell) { cell.setValue(f.owner); }); written.owner = f.owner; }
  if (f.priority != null) { const p = clean_(f.priority).toUpperCase(); track(wc.priority, function (cell) { cell.setValue(p); }); written.priority = p; }
  if (f.link != null) { const l = String(f.link).trim(); track(wc.link, function (cell) { cell.setValue(l); }); written.link = l; }
  if (f.file != null) { const l = String(f.file).trim(); track(wc.file, function (cell) { cell.setValue(l); }); written.file = l; }
  if (f.brief != null) { const l = String(f.brief).trim(); track(wc.brief, function (cell) { cell.setValue(l); }); written.brief = l; }
  if (f.cstatus != null) {
    // the spelling the sheet already uses (its dropdown first, then the words the team writes)
    const cell0 = wS.getRange(wR, wc.cstatus + 1), opts = listOptions_(cell0).map(String), want = CS_WRITE_[f.cstatus];
    let v = ''; for (let i = 0; i < want.length && !v; i++) { const k = opts.map(function (o) { return o.trim().toLowerCase(); }).indexOf(want[i].toLowerCase()); if (k >= 0) v = opts[k].trim(); }
    v = v || want[0];
    track(wc.cstatus, function (cell) { cell.setValue(v); }); written.cstatus = v;
  }
  if (f.dclient != null) { track(wc.dclient, function (cell) { cell.setValue(dclientVal); }); written.dclient = dclientVal; }
  if (f.cclient != null) { track(wc.cclient, function (cell) { cell.setValue(cclientVal); }); written.cclient = cclientVal; }
  if (f.qty != null) { const q = parseInt(f.qty, 10); track(wc.qty, function (cell) { cell.setValue(q); }); written.qty = q; }
  // what each written cell shows now (one read), for the activity log
  if (touched.length) {
    const after = wS.getRange(wR, 1, 1, wLast).getDisplayValues()[0];
    touched.forEach(function (ci) { if (wRowD[ci] !== after[ci]) changes.push(Object.assign({}, where, { field: clean_(headers[ci]) || ('Column ' + (ci + 1)), before: wRowD[ci], after: after[ci] })); });
  }
  return { ok: true, row: row, written: written, changes: changes, warn: warn || undefined };
}



/** Open File links that the dashboard itself wrote straight into a task tab (they are in the activity log: field
 *  "Open File", newest per task) are copied to that task's row on the Backend tab, only where Backend's Open File cell
 *  is still empty. Nothing else in any sheet changes. Runs once by itself; can also be run from the editor. */
function moveOpenFilesToBackend() {
  const report = [];
  if (!hasAccessBook_()) return report;
  const au = accessBook_().getSheetByName('Audit'); if (!au || au.getLastRow() < 2) return report;
  const rows = au.getRange(2, 1, au.getLastRow() - 1, AUDIT_HEAD.length).getValues();
  const latest = {}; // "tab|id" -> link, newest wins (the log is in time order)
  rows.forEach(function (r) { if (String(r[8]).toLowerCase() === 'open file' && String(r[6]) && /^https?:\/\//i.test(String(r[10] || ''))) latest[String(r[5]) + '|' + String(r[6])] = String(r[10]).trim(); });
  Object.keys(CONFIG.sources).forEach(function (name) {
    if (kindOf_(name) === 'team') return;
    let sheet; try { sheet = openTab_(CONFIG.sources[name]); } catch (e) { return; }
    let moved = 0, kept = 0; const missing = [];
    Object.keys(latest).forEach(function (k) {
      const tab = k.split('|')[0], id = k.slice(tab.length + 1); if (tab !== sheet.getName()) return;
      const bk = backendFile_(sheet, id); if (!bk) return;
      if (bk.error) { missing.push(id); return; }
      const cell = bk.sheet.getRange(bk.row, bk.col + 1);
      if (clean_(cellUrl_(cell))) { kept++; return; }
      cell.setValue(latest[k]); moved++;
    });
    if (moved || kept || missing.length) report.push(sheet.getName() + ': ' + moved + ' copied to Backend, ' + kept + ' already had a link' + (missing.length ? ', not on Backend: ' + missing.join(', ') : ''));
  });
  Logger.log(report.join('\n') || 'Nothing to move.');
  return report;
}


function colName_(i) { let n = i + 1, s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
/* A refused write on a protected range becomes a clear issue in the "fix in the sheets" group, naming the range. */
function protectedErr_(e, where, cell) {
  const m = String(e && e.message || e);
  if (!/protected cell|protected range|trying to edit a protected/i.test(m)) return e;
  // which protection it is (name, range, who may edit), so the owner knows exactly what to open up
  let info = '';
  try {
    if (cell) {
      const sh = cell.getSheet(), r0 = cell.getRow(), c0 = cell.getColumn();
      const hits = sh.getProtections(SpreadsheetApp.ProtectionType.RANGE).filter(function (p) { const g = p.getRange(); return g && r0 >= g.getRow() && r0 <= g.getLastRow() && c0 >= g.getColumn() && c0 <= g.getLastColumn(); })
        .concat(sh.getProtections(SpreadsheetApp.ProtectionType.SHEET));
      info = hits.slice(0, 3).map(function (p) { const g = p.getRange(); let eds = []; try { eds = p.getEditors().map(function (u) { return u.getEmail(); }); } catch (x) { /* not allowed to read */ } return '"' + (p.getDescription() || 'no name') + '" on ' + (p.getProtectionType() === SpreadsheetApp.ProtectionType.SHEET ? 'the whole tab' : g.getA1Notation()) + (eds.length ? ' (editors: ' + eds.slice(0, 6).join(', ') + ')' : ''); }).join('; ');
    }
  } catch (x) { info = ''; }
  if (info) where = where + ' · protection ' + info;
  let me = ''; try { me = Session.getEffectiveUser().getEmail(); } catch (x) { me = 'the dashboard\'s account'; }
  try { issueLog_('Sheets', 'Protected column blocks saves: ' + where.split(', row')[0], 'The dashboard saves as ' + me + ', which is not allowed to edit ' + where + '. In the sheet: Data > Protect sheets and ranges > open the range covering that column > Set permissions > add ' + me + ' as an editor (or choose "Show a warning").', 'web app', { key: 'protected|' + where.split(', row')[0] }); } catch (x) { /* the save error still reaches the person */ }
  return new Error('That column is protected in the sheet (' + where.split(', task')[0] + '), so the dashboard cannot save it. The Creative Head has been told which range to open up.');
}

/* The "Backend" tab next to a task tab: { sheet, row, hr, head } for this task's row (hr = header row, head = its headings
   in lower case), null when the spreadsheet has no Backend tab, or { error } when this ID is not on it (or twice). */
function backendRow_(mainSheet, id) {
  const bs = mainSheet.getParent().getSheets().filter(function (t) { return /^\s*backend\s*$/i.test(t.getName()); })[0];
  if (!bs || bs.getSheetId() === mainSheet.getSheetId()) return null;
  const lastCol = bs.getLastColumn(), lastRow = bs.getLastRow();
  if (lastCol < 1 || lastRow < 1) return null;
  // the header row: the first of the top 5 rows that has an ID heading
  const top = bs.getRange(1, 1, Math.min(5, lastRow), lastCol).getDisplayValues();
  let hr = -1, idCol = -1, head = null;
  for (let r = 0; r < top.length && hr < 0; r++) {
    const h = top[r].map(function (x) { return clean_(x).toLowerCase(); });
    ['creative_id', 'creative id', 'req. id', 'req id', 'id'].some(function (n) { const k = h.indexOf(n); if (k >= 0) { idCol = k; return true; } return false; });
    if (idCol >= 0) { hr = r; head = h; }
  }
  if (hr < 0) return { error: 'The Backend tab has no ID column (Creative_id), so changes cannot be matched to this task.' };
  const ids = bs.getRange(hr + 2, idCol + 1, Math.max(1, lastRow - hr - 1), 1).getDisplayValues();
  const hits = []; for (let i = 0; i < ids.length; i++) if (clean_(ids[i][0]) === id) hits.push(hr + 2 + i);
  if (!hits.length) return { error: 'ID ' + id + ' is not on the Backend tab yet, so this cannot be saved. Add the task there first.' };
  if (hits.length > 1) return { error: 'ID ' + id + ' appears ' + hits.length + ' times on the Backend tab. Fix it there.' };
  return { sheet: bs, row: hits[0], hr: hr + 1, head: head };
}
/* The Open File cell of a task on the Backend tab (for moveOpenFilesToBackend). */
function backendFile_(mainSheet, id) {
  const b = backendRow_(mainSheet, id); if (!b || b.error) return b;
  const col = b.head.indexOf('open file'); return col < 0 ? null : { sheet: b.sheet, row: b.row, col: col };
}
/* The Creative Brief of a task, for people allowed to read briefs (and who can see the task). A Google Doc is read
   through the dashboard's Google account (export as HTML, read-only access it already has) and returned for a clean
   in-dashboard view; any other link is returned as a link. Cached for 10 minutes. */
function brief_(body, user) {
  const src = CONFIG.sources[body.source]; if (!src || kindOf_(body.source) === 'team') return { ok: false, error: 'unknown sheet' };
  const id = clean_(body.id); if (!id) return { ok: false, error: 'This task has no ID.' };
  const sheet = openTab_(src), lastCol = sheet.getLastColumn(), lastRow = sheet.getLastRow();
  const head = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return clean_(h).toLowerCase(); });
  const c = taskColumns_(kindOf_(body.source), head);
  let row = Number(body.row) || 0; const idAt = function (r) { return clean_(sheet.getRange(r, c.id + 1).getDisplayValue()); };
  if (!(row >= 2 && row <= lastRow && idAt(row) === id)) { const ids = sheet.getRange(2, c.id + 1, Math.max(1, lastRow - 1), 1).getDisplayValues(); row = 0; for (let i = 0; i < ids.length; i++) if (clean_(ids[i][0]) === id) { row = i + 2; break; } }
  if (!row) return { ok: false, error: 'ID ' + id + ' was not found in the sheet.' };
  const pm = permsOf_(user);
  // (Dec 2026) any task's brief can be read by everyone signed in: view-only; the owner's private work stays private
  if (!isOwner_(user.email) && ownerOnly_(sheet.getRange(row, c.designer + 1).getDisplayValue())) return { ok: false, error: 'This task is private.' };
  if (c.brief < 0) return { ok: false, error: 'No Creative Brief column in this sheet.' };
  let url = clean_(cellUrl_(sheet.getRange(row, c.brief + 1))); // a label with the link behind it counts as the link
  const m = url.match(/^https:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})/);
  if (!url) return { ok: true, empty: true };
  if (!/^https?:\/\//i.test(url)) return { ok: true, text: url }; // a brief typed into the cell
  if (!m) return { ok: true, url: url, kind: /drive\.google\.com|docs\.google\.com/.test(url) ? 'google' : 'link' };
  // Docs with a tab per script: the tab named in the link (…?tab=t.xxxx), else the tab whose title has this task's ID.
  const auth0 = { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true };
  // The tab titled with this task's ID wins (tab titles carry the script IDs); then the tab in the link; then the first.
  const linkTab = (url.match(/[?&#]tab=(t\.[A-Za-z0-9_-]+)/) || [])[1] || '';
  let tab = '', tabTitle = '', tabHow = '';
  const t = docTabFor_(m[1], id, auth0);
  if (t.tab) { tab = t.tab; tabTitle = t.title; tabHow = 'title'; } else if (linkTab) { tab = linkTab; tabHow = 'link'; } else tabHow = t.how;
  const openUrl = tab ? 'https://docs.google.com/document/d/' + m[1] + '/edit?tab=' + tab : url;
  const cache = CacheService.getScriptCache(), key = 'brief:' + m[1] + (tab ? ':' + tab : ''), hit = cache.get(key);
  const tabInfo = { tab: tab, tabTitle: tabTitle, tabHow: tabHow };
  if (hit) return Object.assign({ ok: true, url: openUrl, kind: 'doc', id: m[1], title: hit.split('\u0000')[0], html: hit.split('\u0000')[1] }, tabInfo);
  // Read the Doc as the web app's account. The Drive service (DriveApp) and the Docs export link need no Google Cloud
  // API switched on (the Drive REST API answered 403 where it is not enabled); the REST API is only a last resort.
  const auth = { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true };
  // The export link first (works whenever this account can read the Doc, no Cloud API needed); then the Drive service
  // to name the reason. When the web app's account cannot read it, the dashboard shows Google's own preview instead,
  // which opens with the viewer's Google account.
  let title = '', why = '';
  try {
    const res = UrlFetchApp.fetch('https://docs.google.com/document/d/' + m[1] + '/export?format=html' + (tab ? '&tab=' + tab : ''), auth), code = res.getResponseCode();
    if (code === 200 && !/<title>\s*Google Docs\s*<\/title>[\s\S]*accounts\.google/i.test(res.getContentText().slice(0, 4000))) {
      let html = res.getContentText(); const t = html.match(/<title>([^<]*)<\/title>/i); try { title = DriveApp.getFileById(m[1]).getName(); } catch (e) { title = t ? t[1] : ''; }
      const b = html.match(/<body[^>]*>([\s\S]*)<\/body>/i); html = (b ? b[1] : html).slice(0, 400000); title = title || 'Creative brief';
      try { cache.put(key, title + '\u0000' + html, 600); } catch (e) { /* too large to cache */ }
      return Object.assign({ ok: true, url: openUrl, kind: 'doc', id: m[1], title: title, html: html }, tabInfo);
    }
    why = 'export ' + code;
  } catch (e) { why = String(e.message || e); }
  try { title = DriveApp.getFileById(m[1]).getName(); } catch (e) { why += '; Drive: ' + String(e.message || e).slice(0, 120); }
  return Object.assign({ ok: true, url: openUrl, kind: 'doc', id: m[1], title: title, noAccess: true, why: why }, tabInfo, { error: 'The dashboard\'s Google account cannot read this Doc, so it is shown with your own Google account below.' });
}

/* The tab of a Google Doc whose title names this task (e.g. "SRAP591 : 4th ugc"), read with the Docs API using the
   read-only Drive access the web app already has. { tab, title } when found; { how } says why not. Cached 10 minutes. */
function docTabFor_(docId, taskId, auth) {
  const cache = CacheService.getScriptCache(), key = 'doctabs:' + docId;
  let tabs = null; const hit = cache.get(key);
  if (hit) { try { tabs = JSON.parse(hit); } catch (e) { tabs = null; } }
  if (!tabs && cache.get('docs-api-off')) return { how: 'Docs API is off for this copy' };
  if (!tabs) {
    try {
      const res = UrlFetchApp.fetch('https://docs.googleapis.com/v1/documents/' + docId + '?includeTabsContent=true&fields=tabs(tabProperties(tabId,title),childTabs(tabProperties(tabId,title),childTabs(tabProperties(tabId,title))))', auth);
      if (res.getResponseCode() !== 200) {
        const txt = res.getContentText(), proj = (txt.match(/project[s/ ]+(\d{6,})/) || [])[1];
        // the Docs API is off for the web app's Google Cloud project: one issue for the owner, with the switch
        if (/has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(txt)) { try { const dc = CacheService.getScriptCache(); dc.put('docs-api-off', '1', 21600); if (!secondary_() && !dc.get('iss:docs-api-6h')) { dc.put('iss:docs-api-6h', '1', 21600); issueLog_('Creative brief', 'Turn on the Google Docs API to show the right tab of each brief', 'Brief Docs with a tab per task (for example "SRAP591 : 4th ugc") need the Google Docs API to find the tab for each task ID. It is off for the web app\'s Google Cloud project. Turn it on once' + (proj ? ': https://console.cloud.google.com/apis/library/docs.googleapis.com?project=' + proj : ' in that project\'s APIs & Services') + '. Until then, a tab linked in the sheet (a link ending in ?tab=…) is still shown.', 'web app', { key: 'brief|docs-api' }); } } catch (e) { /* never fail the brief */ } }
        let gm = ''; try { gm = (JSON.parse(txt).error || {}).message || ''; } catch (e) { gm = ''; }
        return { how: 'api ' + res.getResponseCode() + (gm ? ': ' + String(gm).slice(0, 160) : '') };
      }
      tabs = [];
      const walk = function (list) { (list || []).forEach(function (t) { if (t.tabProperties) tabs.push({ id: t.tabProperties.tabId, title: t.tabProperties.title || '' }); walk(t.childTabs); }); };
      walk(JSON.parse(res.getContentText()).tabs);
      try { issueResolveKey_('brief|docs-api', 'Automatic check'); } catch (e) { /* ignore */ }
      try { cache.put(key, JSON.stringify(tabs), 600); } catch (e) { /* ignore */ }
    } catch (e) { return { how: 'api ' + String(e.message || e).slice(0, 80) }; }
  }
  if (tabs.length < 2) return { how: 'single' };
  const re = new RegExp('(^|[^A-Za-z0-9])' + String(taskId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![0-9])', 'i');
  const hits = tabs.filter(function (t) { return re.test(t.title); });
  return hits.length ? { tab: hits[0].id, title: hits[0].title } : { how: 'nomatch' };
}

function taskColumns_(kind, head) {
  const col = function (n, nth) { let seen = 0; for (let i = 0; i < head.length; i++) if (head[i] === n) { if (seen === (nth || 0)) return i; seen++; } return -1; };
  const any = function () { for (let i = 0; i < arguments.length; i++) { const k = col(arguments[i]); if (k >= 0) return k; } return -1; };
  const find = function (re) { for (let i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; };
  const c = { priority: col('priority'), qty: find(QTY_HEADER), link: col('creative link'), brief: col('creative brief'), owner: find(/content owner|^owner$/), file: col('open file'), cstatus: col('content status') >= 0 ? col('content status') : col('content status (our)') >= 0 ? col('content status (our)') : col('content') >= 0 ? col('content') : col('status') };
  if (kind === 'paid') {
    // Paid sheet: column A holds the ID; the second "Design ETA" column holds the design status.
    c.id = 0; c.eta = col('design eta', 0);
    c.status = col('design eta', 1) >= 0 ? col('design eta', 1) : any('design status', 'design status (our)');
    c.designer = any('designer/editor', 'designer', 'creator');
  } else {
    const idc = any('creative_id', 'req. id', 'id');
    c.id = idc >= 0 ? idc : 0; c.eta = any('design eta'); c.status = any('design status', 'design status (our)');
    c.designer = any('creator', 'designer/editor', 'designer');
  }
  // Client columns (brand tabs such as Itel-27): the client's own approval, kept apart from our status.
  c.dclient = col('design status (client)'); c.cclient = col('content status (client)');
  return c;
}

/* Picks the spelling of a status that the sheet already uses (its dropdown first, then existing values). */
function statusValue_(sheet, cell, colIndex, stage) {
  const words = STATUS_WORDS[stage];
  if (!words) throw new Error('Unknown status "' + stage + '"');
  const opts = listOptions_(cell);
  const pick = function (pool) {
    const lower = pool.map(function (o) { return String(o).trim().toLowerCase(); });
    for (let i = 0; i < words.length; i++) { const k = lower.indexOf(words[i].toLowerCase()); if (k >= 0) return String(pool[k]).trim(); }
    return null;
  };
  if (opts.length) {
    const hit = pick(opts);
    if (!hit) throw new Error('The sheet\'s status dropdown has no option for "' + stage + '" (options: ' + opts.join(', ') + ')');
    return hit;
  }
  const used = sheet.getRange(2, colIndex + 1, Math.max(1, sheet.getLastRow() - 1), 1).getDisplayValues().map(function (r) { return r[0]; }).filter(String);
  return pick(used) || words[0];
}

function listOptions_(cell) {
  const rule = cell.getDataValidation();
  if (!rule) return [];
  const type = rule.getCriteriaType(), args = rule.getCriteriaValues();
  if (type === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) return (args[0] || []).map(String);
  if (type === SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE) return [].concat.apply([], args[0].getDisplayValues()).filter(String);
  return [];
}

/* ================= Access: Google sign-in, roles, audit log ================= */
/*
 * How sign-in works:
 *  1. The dashboard shows Google's own sign-in button. Google gives the browser a signed ID token.
 *  2. signin_ checks that token with Google (right app, not expired, verified work email from an allowed domain).
 *  3. If the person is Approved in the access list, they get a session for CONFIG.access.sessionHours,
 *     signed with a secret only this script knows. Every request re-checks their current role and status,
 *     so revoking someone takes effect on their next request (within 30 seconds on an open dashboard).
 * The access list and the audit log live in a spreadsheet owned by the account the web app runs as.
 * Nobody else can edit it; owners get view access.
 */
const UNKNOWN_EDITOR = 'Not reported by Google';
const USER_HEAD = ['Email', 'Name', 'Role', 'Status', 'Team / role', 'Note', 'Requested on', 'Decided by', 'Decided on', 'Last sign-in', 'Sessions valid from', 'Photo', 'Email reminders', 'Last active', 'Permissions'];
const AUDIT_HEAD = ['When', 'Who', 'Their role', 'Action', 'Sheet', 'Tab', 'Task / record', 'Row', 'Field', 'Before', 'After', 'Details', 'Via'];

function authOn_() { const id = String(CONFIG.access && CONFIG.access.clientId || ''); return !!id && !/^PASTE_/.test(id); }
function owners_() { return (CONFIG.access.owners || []).map(function (e) { return String(e).trim().toLowerCase(); }).filter(function (e) { return /@/.test(e) && !/^paste_/.test(e); }); }
function isOwner_(email) { return owners_().indexOf(String(email || '').toLowerCase()) >= 0; }
function domainOk_(email) { const d = String(email || '').split('@')[1] || ''; return CONFIG.access.domains.map(function (x) { return x.toLowerCase(); }).indexOf(d.toLowerCase()) >= 0; }

/* ---- sessions ---- */
function newSecret_() { return Utilities.getUuid() + Utilities.getUuid(); }
function secret_() {
  const props = PropertiesService.getScriptProperties();
  let s = props.getProperty('SESSION_SECRET');
  if (!s) { s = newSecret_(); props.setProperty('SESSION_SECRET', s); }
  return s;
}
function sign_(payload) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, secret_())); }
function sameText_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function makeSession_(email) {
  const now = Date.now();
  const payload = Utilities.base64EncodeWebSafe(JSON.stringify({ e: email, i: now, x: now + (Number(CONFIG.access.sessionHours) || 12) * 3600 * 1000 }));
  return payload + '.' + sign_(payload);
}
function sessionUser_(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2 || !parts[0] || !sameText_(sign_(parts[0]), parts[1])) return { ok: false, error: 'signin_required' };
  let p;
  try { p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString()); } catch (err) { return { ok: false, error: 'signin_required' }; }
  if (!p || !p.e || !(p.x > Date.now())) return { ok: false, error: 'session_expired' };
  const u = userByEmail_(p.e);
  if (!u || u.status !== 'Approved') return { ok: false, error: 'no_access', status: u ? u.status : 'none' };
  if (u.validFrom && p.i <= u.validFrom) return { ok: false, error: 'session_expired' };
  return { ok: true, user: u };
}

/* ---- Google ID token ---- */
function verifyIdToken_(t) {
  if (typeof t !== 'string' || t.length < 20 || t.length > 8192) return null;
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(t), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return null;
  const c = JSON.parse(res.getContentText());
  if (c.aud !== CONFIG.access.clientId) return null;
  if (c.iss !== 'accounts.google.com' && c.iss !== 'https://accounts.google.com') return null;
  if (!(Number(c.exp) * 1000 > Date.now())) return null;
  if (String(c.email_verified) !== 'true' || !c.email) return null;
  return { email: String(c.email).toLowerCase(), name: clean_(c.name || ''), hd: String(c.hd || '').toLowerCase(), picture: String(c.picture || '') };
}

/* body: { idToken, intent: 'login' | 'signup', profile: { team, note } } */
function signin_(body, trusted) {
  const g = trusted || verifyIdToken_(body.idToken);
  if (!g) return { ok: false, error: 'bad_token' };
  const dom = g.email.split('@')[1];
  if (!domainOk_(g.email) || (CONFIG.access.workspaceOnly && g.hd !== dom)) {
    audit_([{ who: g.email, action: 'Sign-in refused', details: domainOk_(g.email) ? 'Not a company-managed Google Workspace account' : 'Not an allowed domain' }]);
    return { ok: false, error: 'domain', email: g.email, domains: CONFIG.access.domains };
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { ok: false, error: 'busy, try again' };
  try {
    let u = userByEmail_(g.email);
    const now = new Date();
    if (!u && isOwner_(g.email)) {
      appendUser_({ email: g.email, name: g.name, role: 'Admin', status: 'Approved', note: 'Owner (CONFIG.access.owners)', requestedOn: now, decidedBy: 'Owner', decidedOn: now });
      u = userByEmail_(g.email);
    }
    const photo = photo_(g.picture);
    if (u) {
      // Every sign-in attempt refreshes the profile shown to admins (name, photo, last sign-in).
      const patch = { lastSignIn: now };
      if (g.name && g.name !== u.name) patch.name = g.name;
      if (photo && photo !== u.photo) patch.photo = photo;
      if (u.status === 'Pending' && body.intent === 'signup' && body.profile) {
        const pr = profile_(body.profile);
        if (pr.team) patch.team = pr.team;
        if (pr.note) patch.note = pr.note;
      }
      updateUser_(u, patch);
      u = Object.assign({}, u, patch);
    }
    if (u && u.status === 'Approved') {
      if (!areaOk_(u, areaOf_(body))) { audit_([{ who: u.email, role: u.role, action: 'Sign-in blocked', record: u.email, details: 'No ' + (areaOf_(body) === 'bulk' ? 'Bulk' : 'Tracker') + ' access' }]); return { ok: true, status: 'area', area: areaOf_(body), user: publicUser_(u) }; }
      audit_([{ who: u.email, role: u.role, action: 'Signed in' + (areaOf_(body) === 'bulk' ? ' (Bulk)' : '') }]);
      return { ok: true, status: 'approved', session: makeSession_(u.email), user: publicUser_(u) };
    }
    // Whole-domain access: a waiting request from a domain the owner opened up is approved at once.
    if (u && u.status === 'Pending' && domainRule_(u.email)) {
      const rr = domainRule_(u.email); updateUser_(u, { status: 'Approved', role: rr.role, decidedBy: 'Whole-domain access (@' + rr.domain + ')', decidedOn: now });
      u = userByEmail_(u.email); audit_([{ who: u.email, role: rr.role, action: 'Access approved', record: u.email, details: 'Automatically: everyone at @' + rr.domain + ' has access' }]);
      return { ok: true, status: 'approved', session: makeSession_(u.email), user: publicUser_(u) };
    }
    if (u && u.status === 'Pending') return { ok: true, status: 'pending', user: publicUser_(u) };
    if (u) {
      audit_([{ who: u.email, role: 'No access', action: 'Sign-in blocked', record: u.email, details: u.status === 'Denied' ? 'Request was declined' : 'Access was revoked' }]);
      return { ok: true, status: u.status === 'Denied' ? 'denied' : 'revoked', user: publicUser_(u) };
    }
    // Whole-domain access: someone new from a domain the owner opened up gets in straight away, with that domain's role.
    const rule = domainRule_(g.email);
    if (rule) {
      appendUser_({ email: g.email, name: g.name, role: rule.role, status: 'Approved', note: 'Whole-domain access (@' + rule.domain + ')', requestedOn: now, decidedBy: 'Whole-domain access (@' + rule.domain + ')', decidedOn: now, lastSignIn: now, photo: photo });
      const nu = userByEmail_(g.email);
      audit_([{ who: g.email, role: rule.role, action: 'Access approved', record: g.email, details: 'Automatically: everyone at @' + rule.domain + ' has access' }]);
      return { ok: true, status: 'approved', session: makeSession_(g.email), user: publicUser_(nu) };
    }
    // Someone new, from an allowed domain: whether they chose Log in or Sign up, they become a
    // pending request. They get no session and no data until an admin approves them.
    const pr = profile_(body.profile || {});
    appendUser_({ email: g.email, name: g.name, role: 'Viewer', status: 'Pending', team: pr.team || '', note: pr.note || '', requestedOn: now, lastSignIn: now, photo: photo });
    audit_([{ who: g.email, action: 'Access requested', record: g.email, details: [body.intent === 'signup' ? 'Signed up' : 'Logged in without access', pr.team ? 'Team / role: ' + pr.team : '', pr.note ? 'Note: ' + pr.note : ''].filter(String).join('; ') }]);
    notifyAdmins_(g, pr);
    return { ok: true, status: 'pending', isNew: true, user: publicUser_(userByEmail_(g.email) || { email: g.email, name: g.name, role: 'Viewer', status: 'Pending' }) };
  } finally {
    lock.releaseLock();
  }
}

/* ============================ Dashboard served by Apps Script ============================
 * The page is the same one GitHub Pages serves (fetched from there and cached for a minute), with its files still
 * loading from GitHub Pages. Inside Apps Script the page talks to this script through google.script.run (gasCall),
 * and people are recognised by their signed-in Google account (gasSignin_), so the web app can be shared with
 * "Anyone within <organisation>" only. Every request still goes through doPost's checks (session, role, permissions). */
const PAGES_URL = 'https://anmolpickrr.github.io/Tracker/';
/* The page, kept ready on Google's side (refreshed by the 10-minute job), so opening the dashboard never waits for GitHub. */
function appPageWarm_() {
  const r = UrlFetchApp.fetch(PAGES_URL + 'index.html?t=' + Date.now(), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return '';
  const html = r.getContentText();
  try { CacheService.getScriptCache().put('apppage', html, 21600); CacheService.getScriptCache().put('apppage-fresh', '1', 600); } catch (e) { /* too big for the cache: fetched on each visit */ }
  return html;
}
function appPage_(page) {
  // a stored page older than 10 minutes is fetched again, so a new release reaches everyone even if the timer is late
  // The stored page is used only while it matches the published release (version.txt, checked at most once a
  // minute), so a new release reaches everyone on their next load instead of waiting for the page cache to expire.
  const C0 = CacheService.getScriptCache(); let html = C0.get('apppage') || '';
  let ver = C0.get('pagever');
  if (!ver) { try { const r = UrlFetchApp.fetch(PAGES_URL + 'version.txt?t=' + Date.now(), { muteHttpExceptions: true }); if (r.getResponseCode() === 200) { ver = r.getContentText().trim(); C0.put('pagever', ver, 60); } } catch (e) { ver = ''; } }
  const built = (html.match(/name="co-build" content="([0-9a-z]+)"/) || [])[1] || '';
  if (!html || (ver && /^\d{8}[a-z]{0,3}$/.test(ver) && built !== ver)) html = appPageWarm_() || html;
  if (!html) return HtmlService.createHtmlOutput('<p style="font:16px sans-serif;padding:40px">The dashboard could not be loaded from GitHub Pages. Reload in a minute.</p>');
  let url = ''; try { url = ScriptApp.getService().getUrl(); } catch (e) { url = ''; }
  html = html
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '') // Apps Script serves the page in its own sandbox
    .replace(/<head>/i, '<head><base href="' + PAGES_URL + '" target="_top"><script>window.CO_GAS=1;window.CO_GAS_URL=' + JSON.stringify(url) + ';window.CO_PAGE=' + JSON.stringify(/^[a-z]{2,12}$/.test(String(page || '')) ? String(page) : '') + ';</script>');
  const out = HtmlService.createHtmlOutput(html).setTitle('Creative Ops Tracker').addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
  try { out.setFaviconUrl(PAGES_URL + 'assets/favicon.png'); } catch (e) { /* optional */ }
  return out;
}
/** Called by the page with google.script.run: the same request doPost handles, as text. */
function gasCall(text) {
  try { brandTabs_(); } catch (e) { /* keep Config.gs as is */ }
  let body = {}; try { body = JSON.parse(text || '{}'); } catch (e) { return JSON.stringify({ ok: false, error: 'bad_json' }); }
  if (body.action === 'gasSignin') { TEAM_MEMO_ = null; return JSON.stringify(gasSignin_(body)); }
  if (body.action === 'signin') return JSON.stringify({ ok: false, error: 'bad_token' }); // Google sign-in is not used inside Apps Script
  const out = doPost({ postData: { contents: text } });
  return typeof out === 'string' ? out : out.getContent();
}
/* Who is visiting, as Google knows them (only people in the organisation can open the page at all). */
function gasSignin_(body) {
  let email = '';
  try { email = String(Session.getActiveUser().getEmail() || '').toLowerCase(); } catch (e) { email = ''; }
  if (!email) return { ok: false, error: 'no_email' };
  const u0 = userByEmail_(email);
  return signin_(body || {}, { email: email, name: (u0 && u0.name) || email.split('@')[0].split(/[._-]+/).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' '), hd: email.split('@')[1], picture: '' });
}

/* ---- Whole-domain access: everyone signing in from a chosen domain is approved with that domain's role. Stored in the
   shared access list (tab "Domain access"), so every copy of the web app follows it. People the owner removed or
   declined stay out. Only the owner changes it. ---- */
const DOMAIN_HEAD = ['Domain', 'Role', 'Changed by', 'Changed on'];
function domainRules_() {
  const cache = CacheService.getScriptCache(), hit = cache.get('domrules'); if (hit) { try { return JSON.parse(hit); } catch (e) { /* read again */ } }
  let out = [];
  try { out = studioRows_('Domain access', DOMAIN_HEAD).rows.filter(function (r) { return r[0] && ROLES[String(r[1])]; }).map(function (r) { return { domain: String(r[0]).toLowerCase().trim(), role: String(r[1]), by: String(r[2] || ''), on: iso_(r[3]) }; }); } catch (e) { out = []; }
  try { cache.put('domrules', JSON.stringify(out), 60); } catch (e) { /* only a speed-up */ }
  return out;
}
function domainRule_(email) {
  const d = String(email || '').split('@')[1] || ''; if (!d || !domainOk_(email)) return null;
  return domainRules_().filter(function (r) { return r.domain === d.toLowerCase() && r.role !== 'Admin'; })[0] || null;
}
function domainRuleSave_(b, u) {
  const domain = clean_(b.domain).toLowerCase().replace(/^@/, ''), role = String(b.role || '');
  if (CONFIG.access.domains.map(function (x) { return x.toLowerCase(); }).indexOf(domain) < 0) return { ok: false, error: 'Only ' + CONFIG.access.domains.join(' and ') + ' can be opened up.' };
  if (role && ['Viewer', 'Editor'].indexOf(role) < 0) return { ok: false, error: 'Whole-domain access can be View only or Can edit (Admins are added one by one).' };
  const T = studioRows_('Domain access', DOMAIN_HEAD), i = T.rows.findIndex(function (r) { return String(r[0]).toLowerCase().trim() === domain; });
  const before = i >= 0 ? String(T.rows[i][1]) : '';
  if (i >= 0) T.sh.getRange(i + 2, 1, 1, 4).setValues([[domain, role || 'Off', u.email, new Date()]]); // "Off" keeps who switched it off, and when
  else if (role) T.sh.appendRow([domain, role, u.email, new Date()]);
  try { CacheService.getScriptCache().remove('domrules'); } catch (e) { /* ignore */ }
  return { ok: true, rules: domainRules_(), changes: [{ action: role ? 'Whole-domain access on' : 'Whole-domain access off', sheet: 'Domain access', record: '@' + domain, field: 'Role', before: before || 'Off', after: role || 'Off' }] };
}

/* ---- Team default access (owner's rule, Nov 2026) ----
   Every team member gets this unless the owner set them up differently: My work, Overview, Tasks, Notes and Brands
   (view); only their own tasks; no task fields to edit by hand (submitting a creative link still moves work to Under
   review); read briefs, submit creative links and use Fasty. New joiners get it when approved or added; the current
   team got it once (TEAM_PERMS_2026_11_27). The owner and the people in TEAM_EXCEPT keep their own access. */
const TEAM_PERMS = { pages: ['mine', 'today', 'tasks', 'notes', 'brands'], scope: 'own', edit: false, team: false, export: false, load: false, fasty: true, pricing: false, status: false, briefs: true, links: true, eta: false, delivery: false, assign: false, details: false, issueFix: false, packages: '', hof: '', studioSet: true };
const TEAM_EXCEPT = /^(abhist|sagun|manuj|manorama|manorma)\b/i;
function teamExcept_(u) { const nm = clean_(u && u.name), loc = String(u && u.email || '').split('@')[0].replace(/[._-]+/g, ' '); return isOwner_(u && u.email) || TEAM_EXCEPT.test(nm) || TEAM_EXCEPT.test(loc); }
function teamPerms_(pages) { const p = JSON.parse(JSON.stringify(TEAM_PERMS)); if (Array.isArray(pages) && pages.length) p.pages = pages; return cleanPerms_(p); }
function applyTeamDefaults_(only) {
  const done = [];
  (users_().list || []).forEach(function (u) {
    if (u.status !== 'Approved' || teamExcept_(u) || u.role === 'Admin') return;
    if (only && !only.test(clean_(u.name)) && !only.test(String(u.email).split('@')[0])) return;
    updateUser_(u, { perms: JSON.stringify(teamPerms_()) }); done.push(u.name || u.email);
  });
  try { CacheService.getScriptCache().remove('users'); } catch (e) { /* ignore */ }
  audit_([{ who: 'Automatic change', role: 'System', action: 'Permissions changed', field: 'Team default access', details: 'Applied to ' + done.length + ': ' + done.join(', ') + '. Kept as they were: the owner, Abhist, Sagun, Manuj, Manorama.' }]);
  return done;
}
function profile_(p) {
  const t = clean_(p && p.team).slice(0, 80), n = clean_(p && p.note).slice(0, 300);
  return { team: t, note: n };
}

/* body: { email, role?, status? ('Approved' | 'Revoked' | 'Denied'), name? } — Admin only. */
function setAccess_(body, admin) {
  const email = clean_(body.email).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'Enter a full email address' };
  if (!domainOk_(email)) return { ok: false, error: 'Only ' + CONFIG.access.domains.map(function (d) { return '@' + d; }).join(' and ') + ' addresses can be given access' };
  if (isOwner_(email)) return { ok: false, error: 'The owner always has Admin access' };
  if (email === admin.email) return { ok: false, error: 'You cannot change your own access' };
  const role = body.role == null ? null : String(body.role);
  if (role != null && !ROLES[role]) return { ok: false, error: 'Unknown role' };
  const status = body.status == null ? null : String(body.status);
  if (status != null && ['Approved', 'Revoked', 'Denied'].indexOf(status) < 0) return { ok: false, error: 'Unknown status' };
  const now = new Date();
  let u = userByEmail_(email);
  const base = { who: admin.email, role: admin.role, record: email, sheet: 'Access list' };
  const changes = [];
  if (!u) {
    const name = clean_(body.name).slice(0, 80);
    if (name && !plain_(name)) return { ok: false, error: 'Names cannot start with = + - or @' };
    appendUser_({ email: email, name: name, role: role || 'Viewer', status: status || 'Approved', note: 'Added by ' + admin.email, requestedOn: now, decidedBy: admin.email, decidedOn: now });
    if ((role || 'Viewer') !== 'Admin' && !teamExcept_({ email: email, name: name })) { const nu0 = userByEmail_(email); if (nu0) updateUser_(nu0, { perms: JSON.stringify(teamPerms_(body.perms && body.perms.pages)) }); }
    else if (body.perms) { const nu = userByEmail_(email); if (nu) updateUser_(nu, { perms: JSON.stringify(cleanPerms_(Object.assign({}, body.perms, { studioSet: true })) || {}) }); }
    // Tracker / Bulk access chosen when adding (both on when not given)
    const ar = body.areas || body.perms || {}, areas = {}; ['tracker', 'bulk'].forEach(function (k) { if (typeof ar[k] === 'boolean') areas[k] = ar[k]; });
    if (Object.keys(areas).length) { const nu2 = userByEmail_(email); if (nu2) { let cur = {}; try { cur = nu2.perms ? (typeof nu2.perms === 'string' ? JSON.parse(nu2.perms) : nu2.perms) : {}; } catch (e) { cur = {}; } updateUser_(nu2, { perms: JSON.stringify(Object.assign({}, cur, areas)) }); } }
    changes.push(Object.assign({}, base, { action: 'User added by admin', field: 'Access', before: '', after: (role || 'Viewer') + ', ' + (status || 'Approved') + (areas.tracker === false ? ', Bulk only' : areas.bulk === false ? ', Tracker only' : '') }));
    u = userByEmail_(email);
    if ((status || 'Approved') === 'Approved') notifyApproved_(u);
  } else {
    const patch = {};
    if (role && role !== u.role) { patch.role = role; changes.push(Object.assign({}, base, { action: 'Access changed', field: 'Role', before: u.role, after: role })); }
    if (status && status !== u.status) {
      patch.status = status;
      const action = status === 'Approved' ? (u.status === 'Pending' ? 'Access approved' : 'Access restored') : status === 'Denied' ? 'Access denied' : 'Access revoked';
      changes.push(Object.assign({}, base, { action: action, field: 'Status', before: u.status, after: status }));
      if (status !== 'Approved') patch.validFrom = now.getTime(); // ends every session they have
      if (status === 'Approved' && u.status === 'Pending' && !u.perms && body.perms === undefined && (role || u.role) !== 'Admin' && !teamExcept_(u)) patch.perms = JSON.stringify(teamPerms_());
    }
    if (body.perms !== undefined) {
      const np = body.perms === null ? null : cleanPerms_(Object.assign({}, body.perms, { studioSet: true }));
      const before = JSON.stringify(permsOf_(u)), after = JSON.stringify(permsOf_(Object.assign({}, u, { perms: np })));
      if (before !== after || (body.perms === null && u.perms)) { patch.perms = np ? JSON.stringify(np) : ''; changes.push(Object.assign({}, base, { action: 'Permissions changed', field: 'Permissions', before: permText_(permsOf_(u)), after: permText_(permsOf_(Object.assign({}, u, { perms: np }))) })); }
    }
    if (body.areas && typeof body.areas === 'object') { // Tracker / Bulk switches only; the rest of their permissions stay as they are
      const cur = Object.assign({}, patch.perms !== undefined ? (patch.perms ? JSON.parse(patch.perms) : {}) : (u.perms || {})), was = permsOf_(u);
      ['tracker', 'bulk'].forEach(function (k) { if (typeof body.areas[k] === 'boolean') cur[k] = body.areas[k]; });
      const now2 = permsOf_(Object.assign({}, u, { perms: cur }));
      if (now2.tracker !== was.tracker || now2.bulk !== was.bulk) {
        patch.perms = JSON.stringify(cur);
        const lbl = function (p) { return [p.tracker !== false ? 'Tracker' : '', p.bulk !== false ? 'Bulk' : ''].filter(String).join(' + ') || 'None'; };
        changes.push(Object.assign({}, base, { action: 'Permissions changed', field: 'Dashboard access', before: lbl(was), after: lbl(now2) }));
        if (now2.tracker === false && now2.bulk === false) patch.validFrom = now.getTime();
      }
    }
    if (!changes.length) return { ok: true, user: publicUser_(u) };
    patch.decidedBy = admin.email; patch.decidedOn = now;
    updateUser_(u, patch);
    if (patch.status === 'Approved') notifyApproved_(Object.assign({}, u, patch));
    u = userByEmail_(email);
  }
  audit_(changes);
  return { ok: true, user: publicUser_(u) };
}

/* ---- the access list ---- */
function users_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('users');
  if (hit) { try { return JSON.parse(hit); } catch (err) { /* re-read */ } }
  const out = { list: [] };
  if (hasAccessBook_()) {
    const sh = accessBook_().getSheetByName('Users');
    const v = sh.getDataRange().getValues();
    for (let i = 1; i < v.length; i++) {
      const email = clean_(v[i][0]).toLowerCase();
      if (!email) continue;
      const u = {
        row: i + 1, email: email, name: clean_(v[i][1]), role: ROLES[clean_(v[i][2])] ? clean_(v[i][2]) : 'Viewer',
        status: ['Approved', 'Pending', 'Revoked', 'Denied'].indexOf(clean_(v[i][3])) >= 0 ? clean_(v[i][3]) : 'Pending',
        team: clean_(v[i][4]), note: clean_(v[i][5]), requestedOn: iso_(v[i][6]), decidedBy: clean_(v[i][7]), decidedOn: iso_(v[i][8]), lastSignIn: iso_(v[i][9]),
        validFrom: Number(v[i][10]) || 0, photo: photo_(v[i][11]), reminders: clean_(v[i][12]) !== 'Off', lastActive: iso_(v[i][13]), perms: (function () { try { return cleanPerms_(JSON.parse(String(v[i][14] || '') || 'null')); } catch (e) { return null; } })()
      };
      if (isOwner_(email)) { u.role = 'Admin'; u.status = 'Approved'; u.owner = true; }
      out.list.push(u);
    }
  }
  try { cache.put('users', JSON.stringify(out), 30); } catch (err) { /* only a speed-up */ }
  return out;
}
function userByEmail_(email) {
  email = String(email || '').toLowerCase();
  return users_().list.filter(function (u) { return u.email === email; })[0] || null;
}
function publicUser_(u, all) {
  const te = teamEntryOf_(u, all);
  return { onTeam: !!te, teamName: te ? te.name : '', email: u.email, name: te ? te.name : (u.name || ''), googleName: u.name || '', role: u.role, status: u.status, team: u.team || '', note: u.note || '', requestedOn: u.requestedOn || '', decidedBy: u.decidedBy || '', decidedOn: u.decidedOn || '', lastSignIn: u.lastSignIn || '', photo: photo_(u.photo), reminders: u.reminders !== false, lastActive: u.lastActive || '', owner: !!u.owner || isOwner_(u.email), perms: permsOf_(u), custom: !!(u.perms && Object.keys(u.perms).length) };
}
/* Only Google profile photos are kept and shown. */
function photo_(url) { const s = String(url || ''); return /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\/[^\s"'<>]+$/i.test(s) ? s.slice(0, 500) : ''; }
function userHeader_(sh) {
  if (String(sh.getRange(1, 12).getValue()) !== 'Photo') sh.getRange(1, 12).setValue('Photo');
  if (String(sh.getRange(1, 13).getValue()) !== 'Email reminders') sh.getRange(1, 13).setValue('Email reminders');
  if (String(sh.getRange(1, 14).getValue()) !== 'Last active') sh.getRange(1, 14).setValue('Last active');
  if (String(sh.getRange(1, 15).getValue()) !== 'Permissions') sh.getRange(1, 15).setValue('Permissions');
}
function appendUser_(u) {
  const sh = accessBook_().getSheetByName('Users');
  userHeader_(sh);
  sh.appendRow([u.email, u.name || '', u.role, u.status, u.team || '', u.note || '', u.requestedOn || '', u.decidedBy || '', u.decidedOn || '', u.lastSignIn || '', '', u.photo || ''].map(safe_));
  CacheService.getScriptCache().remove('users');
}
function updateUser_(u, patch) {
  const sh = accessBook_().getSheetByName('Users');
  // Find the row again by email, in case rows moved since the list was cached.
  const emails = sh.getRange(1, 1, Math.max(1, sh.getLastRow()), 1).getValues().map(function (r) { return clean_(r[0]).toLowerCase(); });
  const row = emails.indexOf(u.email) + 1;
  if (row < 2) throw new Error('User ' + u.email + ' is no longer in the access list');
  userHeader_(sh);
  const cols = { name: 2, role: 3, status: 4, team: 5, note: 6, decidedBy: 8, decidedOn: 9, lastSignIn: 10, validFrom: 11, photo: 12, reminders: 13, lastActive: 14, perms: 15 };
  Object.keys(patch).forEach(function (k) { if (cols[k] && patch[k] != null) sh.getRange(row, cols[k]).setValue(safe_(patch[k])); });
  CacheService.getScriptCache().remove('users');
}

/* ---- the audit log (append-only) ---- */
function hasAccessBook_() { return !!PropertiesService.getScriptProperties().getProperty('ACCESS_SHEET_ID'); }
function accessBook_() {
  const id = sharedBookId_() || PropertiesService.getScriptProperties().getProperty('ACCESS_SHEET_ID');
  if (!id) throw new Error('Run setup() once in Apps Script to create the access list.');
  return SpreadsheetApp.openById(id);
}
function sharedBookId_() { const b = typeof CONFIG !== 'undefined' && CONFIG.access && CONFIG.access.book; return b ? sheetId_(b) : ''; }
function ensureAccessBook_() {
  const props = PropertiesService.getScriptProperties();
  let ss = null;
  if (sharedBookId_()) { // the second copy uses the main copy's access list, never a new one
    try { ss = SpreadsheetApp.openById(sharedBookId_()); } catch (err) { throw new Error('This account cannot open the shared "Access & Audit Log" sheet (CONFIG.access.book). Ask its owner to share it with you as Editor, then run setup again.'); }
    props.setProperty('ACCESS_SHEET_ID', ss.getId());
    return ss;
  }
  const id = props.getProperty('ACCESS_SHEET_ID');
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (err) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('Creative Ops Tracker – Access & Audit Log');
    props.setProperty('ACCESS_SHEET_ID', ss.getId());
  }
  const tab = function (name, head, widths) {
    let sh = ss.getSheetByName(name);
    if (!sh) { const first = ss.getSheets()[0]; sh = (first && first.getLastRow() === 0 && !ss.getSheetByName('Users') && name === 'Users') ? first.setName(name) : ss.insertSheet(name); }
    if (sh.getLastRow() === 0) sh.appendRow(head);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, head.length).setFontWeight('bold');
    return sh;
  };
  tab('Users', USER_HEAD);
  tab('Notes', NOTE_HEAD);
  tab('History', HIST_HEAD);
  const audit = tab('Audit', AUDIT_HEAD);
  audit.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm:ss');
  // Only the account the web app runs as may edit either tab: no one can rewrite history.
  [ss.getSheetByName('Users'), ss.getSheetByName('Notes'), audit].forEach(function (sh) {
    try {
      const prot = sh.getProtections(SpreadsheetApp.ProtectionType.SHEET)[0] || sh.protect();
      prot.setDescription('Written only by the Creative Ops Tracker web app');
      prot.removeEditors(prot.getEditors());
      if (prot.canDomainEdit()) prot.setDomainEdit(false);
    } catch (err) { /* protection is a second safeguard: the file is not shared for editing */ }
  });
  owners_().forEach(function (o) {
    try { ss.addViewer(o); } catch (err) { /* sharing may be restricted; the owner can still use the dashboard */ }
    if (!userByEmail_(o)) appendUser_({ email: o, name: '', role: 'Admin', status: 'Approved', note: 'Owner (CONFIG.access.owners)', requestedOn: new Date(), decidedBy: 'Owner', decidedOn: new Date() });
  });
  CacheService.getScriptCache().remove('users');
  return ss;
}

/* entries: [{ who, role, action, sheet, tab, record, row, field, before, after, details, via }] */
function audit_(entries) {
  if (!entries || !entries.length || !hasAccessBook_()) return;
  const sh = accessBook_().getSheetByName('Audit');
  const now = new Date();
  entries.forEach(function (o) {
    // appendRow is atomic, so entries written at the same moment never overwrite each other.
    sh.appendRow([now, o.who || '', o.role || '', o.action || '', o.sheet || '', o.tab || '', o.record || '', o.row || '', o.field || '', o.before == null ? '' : o.before, o.after == null ? '' : o.after, o.details || '', o.via || 'Dashboard'].map(function (v, i) { return i === 0 ? v : safe_(v); }));
  });
}

/* Newest first. body: { before: row number to continue from, limit, q (text), kind ('tasks'|'team'|'access'|'signins'), who } */
const AUDIT_KINDS = { tasks: /^(Task|Sheet|Rows|Columns|Tab)/, team: /^Team/, access: /^(Access|User|Signed everyone|Settings|Reminder setting)/, signins: /^Sign/, notes: /^Note/ };
function auditRead_(body) {
  if (!hasAccessBook_()) return { ok: true, entries: [], next: null, total: 0 };
  const sh = accessBook_().getSheetByName('Audit');
  const last = sh.getLastRow();
  const limit = Math.min(500, Math.max(1, Number(body.limit) || 200));
  const q = clean_(body.q).toLowerCase(), who = clean_(body.who).toLowerCase(), kind = AUDIT_KINDS[body.kind] || null;
  let r = Number(body.before) > 0 ? Math.min(Number(body.before) - 1, last) : last; // next row to look at, going up
  const out = [];
  let scanned = 0;
  while (r >= 2 && out.length < limit && scanned < 20000) {
    const start = Math.max(2, r - 999);
    const vals = sh.getRange(start, 1, r - start + 1, AUDIT_HEAD.length).getValues();
    let i;
    for (i = vals.length - 1; i >= 0; i--) {
      const v = vals[i];
      const e = { n: start + i, when: iso_(v[0]), who: String(v[1]), role: String(v[2]), action: String(v[3]), sheet: String(v[4]), tab: String(v[5]), record: String(v[6]), row: String(v[7]), field: String(v[8]), before: String(v[9]), after: String(v[10]), details: String(v[11]), via: String(v[12]) };
      const hit = (!kind || kind.test(e.action)) && (!who || e.who.toLowerCase() === who) &&
        (!q || [e.who, e.action, e.sheet, e.tab, e.record, e.field, e.before, e.after, e.details].join(' ').toLowerCase().indexOf(q) >= 0);
      if (hit) out.push(e);
      if (out.length >= limit) { i--; break; }
    }
    scanned += vals.length - 1 - i;
    r = start + i;
  }
  // `next` continues the listing: send it back as `before` to get older entries.
  const next = r >= 2 ? r + 1 : null;
  return { ok: true, entries: out, next: next, total: Math.max(0, last - 1) };
}

/* An edit typed into a tab the dashboard reads: who, which task, which column, value before and after. */
function auditSheetEdit_(e) {
  if (!e || !e.range || !hasAccessBook_()) return;
  const range = e.range, sheet = range.getSheet(), ss = sheet.getParent();
  const name = sourceFor_(ss, sheet);
  if (!name) return;
  const kind = kindOf_(name);
  let who = ''; try { who = e.user && e.user.getEmail ? e.user.getEmail() : ''; } catch (x) { /* not shared by Google */ }
  const lastCol = Math.max(1, sheet.getLastColumn());
  const head = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  const c = kind === 'team' ? { id: 0 } : taskColumns_(kind, head.map(function (h) { return clean_(h).toLowerCase(); }));
  const r0 = range.getRow(), c0 = range.getColumn(), nr = range.getNumRows(), nc = range.getNumColumns();
  const base = { who: who || UNKNOWN_EDITOR, role: 'Sheet editor', action: 'Sheet edited', sheet: ss.getName(), tab: sheet.getName(), via: 'Google Sheets' };
  const colName = function (k) { return clean_(head[k - 1]) || ('Column ' + k); };
  if (nr === 1 && nc === 1) {
    const after = range.getDisplayValue();
    const before = serialToDate_(e.oldValue == null ? '' : String(e.oldValue), after);
    if (before === after) return;
    const id = r0 > 1 ? clean_(sheet.getRange(r0, c.id + 1).getDisplayValue()) : '(header row)';
    audit_([Object.assign(base, { record: id, row: r0, field: colName(c0), before: before, after: after })]);
    return;
  }
  // Pastes, fills and multi-cell deletes: Google does not give the old values, so record the new ones per row.
  const vals = range.getDisplayValues();
  const rows = Math.min(nr, 50), entries = [];
  const ids = sheet.getRange(r0, c.id + 1, rows, 1).getDisplayValues();
  for (let i = 0; i < rows; i++) {
    const parts = [];
    for (let j = 0; j < nc && parts.join('; ').length < 800; j++) parts.push(colName(c0 + j) + ': ' + (vals[i][j] === '' ? '(blank)' : vals[i][j]));
    entries.push(Object.assign({}, base, { record: r0 + i === 1 ? '(header row)' : clean_(ids[i][0]), row: r0 + i, field: nc === 1 ? colName(c0) : nc + ' columns', before: '(not reported by Google for multi-cell edits: see the sheet\'s version history)', after: parts.join('; ').slice(0, 1000) }));
  }
  if (nr > rows) entries.push(Object.assign({}, base, { record: '', row: (r0 + rows) + '–' + (r0 + nr - 1), field: nc + ' columns', details: (nr - rows) + ' more rows changed in the same edit (range ' + range.getA1Notation() + ')' }));
  audit_(entries);
}
function sourceFor_(ss, sheet) {
  const id = ss.getId(), tab = sheet.getName();
  const names = Object.keys(CONFIG.sources);
  for (let i = 0; i < names.length; i++) {
    const s = CONFIG.sources[names[i]];
    let sid; try { sid = sheetId_(s.sheet); } catch (err) { continue; }
    if (sid !== id) continue;
    if (s.tab ? s.tab === tab : ss.getSheets()[0].getName() === tab) return names[i];
  }
  return null;
}
/* Google gives the old value of a date cell as a day number (e.g. 46295): show it as a date. */
function serialToDate_(before, after) {
  if (!/^\d{5}(\.\d+)?$/.test(before) || !/[a-z]{3}|\d{1,4}[-\/.]\d{1,2}[-\/.]\d{1,4}/i.test(after)) return before;
  const d = new Date(Math.round((Number(before) - 25569) * 86400000));
  return Utilities.formatDate(d, 'UTC', 'd-MMM-yyyy');
}

/* ---- emails ---- */
/* Owner's rule (Dec 2026): automated emails go only to the owners (Config.gs), the account the web app runs as, and
   Sagun and Abhist. Every email the dashboard sends goes through mail_, which drops every other address. */
const MAIL_NAMES = ['sagun', 'abhist'];
function mailOk_(email) {
  const e = String(email || '').trim().toLowerCase(); if (!e) return false;
  if (isOwner_(e)) return true;
  try { if (e === String(Session.getEffectiveUser().getEmail()).toLowerCase()) return true; } catch (x) { /* not available */ }
  const u = userByEmail_(e); if (!u || u.status !== 'Approved') return false;
  return MAIL_NAMES.indexOf(String(displayName_(u) || '').trim().toLowerCase().split(/\s+/)[0]) >= 0;
}
/* true when sent to at least one allowed address. No cc or bcc is passed on. */
function mail_(o) {
  const to = String(o.to || '').split(',').filter(mailOk_);
  if (!to.length) return false;
  MailApp.sendEmail({ to: to.join(','), subject: o.subject, body: o.body, htmlBody: o.htmlBody, name: o.name });
  return true;
}
function notifyAdmins_(g, pr) {
  if (!CONFIG.access.emailAdmins) return;
  try {
    const to = owners_();
    if (!to.length) return;
    mail_({
      to: to.join(','), subject: 'Creative Ops Tracker: ' + (g.name || g.email) + ' asked for access',
      body: (g.name || g.email) + ' (' + g.email + ') asked for access to the Creative Ops Tracker.\n' + (pr.team ? '\nTeam / role: ' + pr.team : '') + (pr.note ? '\nNote: ' + pr.note : '') +
        '\n\nApprove or decline it on the Access tab: ' + CONFIG.access.dashboardUrl + '#access\n\nNobody gets any access until an admin approves it.'
    });
  } catch (err) { console.error('mail: ' + err); }
}
function notifyApproved_(u) {
  if (!CONFIG.access.emailAdmins || !u) return;
  try {
    mail_({ to: u.email, subject: 'You now have access to the Creative Ops Tracker', body: 'Hi' + (u.name ? ' ' + u.name.split(' ')[0] : '') + ',\n\nYou have ' + u.role + ' access to the Creative Ops Tracker. Sign in with this Google account: ' + CONFIG.access.dashboardUrl });
  } catch (err) { console.error('mail: ' + err); }
}

/* Text that a spreadsheet would read as a formula is stored as plain text. */
function safe_(v) {
  if (v instanceof Date || typeof v === 'number' || typeof v === 'boolean' || v == null) return v == null ? '' : v;
  const s = String(v).slice(0, 2000);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
function plain_(s) { return !/^[=+\-@]/.test(clean_(s)); }
function iso_(v) { return v instanceof Date && !isNaN(v) ? v.toISOString() : (v ? String(v) : ''); }

/* ================= Notes: meeting minutes and personal notes ================= */
/*
 * Stored in the Notes tab of the access book (owned by the web app account, not shared for editing).
 * Who sees a note:
 *   private – its author (and the owner and Admins, who see every note)   team – everyone with dashboard access
 *   people  – its author, the people it is shared with, everyone @mentioned and everyone it is assigned to
 * Who changes it: its author or an admin. Anyone with an action item can tick that item.
 * Every create, edit and delete is in the audit log; deleted notes are kept, marked deleted.
 */
const NOTE_HEAD = ['ID', 'Created', 'Created by', 'Updated', 'Updated by', 'Title', 'Meeting date', 'Type', 'Brand', 'Category', 'Visibility', 'Shared with', 'Mentions', 'Body', 'Action items', 'Reminder', 'Follow-ups', 'Reminder sent', 'Deleted', 'Deleted by', 'Pinned', 'Tags', 'Colour', 'Stickers', 'Files', 'Doodle', 'Deleted on', 'Done'];
const NOTE_COLOURS = ['lemon', 'peach', 'pink', 'lilac', 'sky', 'mint', 'sand', 'paper'];
const NOTE_TYPES = ['Meeting', 'Discussion', 'Personal'];
function notesSheet_() {
  const ss = accessBook_();
  let sh = ss.getSheetByName('Notes');
  if (!sh) { sh = ss.insertSheet('Notes'); sh.appendRow(NOTE_HEAD); sh.setFrozenRows(1); }
  else if (String(sh.getRange(1, 22).getValue()) !== 'Tags') sh.getRange(1, 22, 1, 6).setValues([NOTE_HEAD.slice(21, 27)]); // tabs made before tags, colours, stickers, files and doodles
  // (Nov 2026) the Done column: when a note was marked done and by whom
  while (sh.getMaxColumns() < NOTE_HEAD.length) sh.insertColumnAfter(sh.getMaxColumns());
  if (String(sh.getRange(1, NOTE_HEAD.length).getValue()) !== 'Done') sh.getRange(1, NOTE_HEAD.length).setValue('Done');
  return sh;
}
function parseJson_(s, d) { try { const v = JSON.parse(String(s || '')); return v == null ? d : v; } catch (err) { return d; } }
function noteFromRow_(v, row) {
  return {
    row: row, id: String(v[0]), createdAt: iso_(v[1]), createdBy: clean_(v[2]).toLowerCase(), updatedAt: iso_(v[3]), updatedBy: clean_(v[4]).toLowerCase(),
    title: String(v[5] || ''), date: v[6] instanceof Date ? Utilities.formatDate(v[6], IST, 'yyyy-MM-dd') : clean_(v[6]), type: clean_(v[7]) || 'Meeting', brand: clean_(v[8]), category: clean_(v[9]),
    visibility: ['private', 'team', 'people'].indexOf(clean_(v[10])) >= 0 ? clean_(v[10]) : 'private', sharedWith: parseJson_(v[11], []), mentions: parseJson_(v[12], []),
    body: String(v[13] || ''), actions: parseJson_(v[14], []), reminder: clean_(v[15]), followUps: String(v[16] || ''), reminderSent: clean_(v[17]), deleted: v[18] === true || clean_(v[18]) === 'TRUE', deletedBy: clean_(v[19]).toLowerCase(), pinned: v[20] === true || clean_(v[20]) === 'TRUE',
    tags: parseJson_(v[21], []), colour: NOTE_COLOURS.indexOf(clean_(v[22])) >= 0 ? clean_(v[22]) : '', stickers: parseJson_(v[23], []), files: parseJson_(v[24], []), doodle: parseJson_(v[25], null), deletedOn: iso_(v[26]),
    doneAt: String(v[27] || '').split('|')[0], doneBy: String(v[27] || '').split('|')[1] || ''
  };
}
function noteReaders_(n) {
  const out = {}; out[n.createdBy] = 1;
  (n.sharedWith || []).forEach(function (e) { out[String(e).toLowerCase()] = 1; });
  (n.mentions || []).forEach(function (m) { if (m && m.email) out[String(m.email).toLowerCase()] = 1; });
  (n.actions || []).forEach(function (a) { if (a && a.email) out[String(a.email).toLowerCase()] = 1; });
  return out;
}
// As a team member: their own notes, notes for everyone, and shared notes they are tagged in, assigned or added to.
function memberCanSee_(n, u) {
  if (n.deleted) return false;
  if (n.createdBy === u.email || n.visibility === 'team') return true;
  return n.visibility === 'people' && !!noteReaders_(n)[u.email];
}
// The owner and Admins see every note on the team (Creative Head, Nov 2026); everyone is told so in the composer.
function canSeeNote_(n, u) { return !n.deleted && (memberCanSee_(n, u) || isAdminUser_(u)); }
// Who may change a note: its author, anyone it is assigned to (an action item in their name), and the owner for notes
// shared with them. Notes seen only as Admin are read-only. Only the author (or the owner) deletes it.
const isNoteAssignee_ = function (n, u) { return (n.actions || []).some(function (a) { return a && String(a.email || '').toLowerCase() === u.email; }); };
function canDeleteNote_(n, u) { return n.createdBy === u.email || (isOwner_(u.email) && memberCanSee_(n, u)); }
function canEditNote_(n, u) { return canDeleteNote_(n, u) || (memberCanSee_(n, u) && isNoteAssignee_(n, u)); }
function allNotes_() {
  if (!hasAccessBook_()) return [];
  const sh = notesSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  const v = sh.getRange(2, 1, last - 1, NOTE_HEAD.length).getValues();
  return v.map(function (r, i) { return noteFromRow_(r, i + 2); }).filter(function (n) { return n.id; });
}
function publicNote_(n, u) {
  const o = Object.assign({}, n); delete o.row; delete o.reminderSent; delete o.deleted;
  o.canEdit = canEditNote_(n, u); o.canDelete = canDeleteNote_(n, u); o.asAssignee = o.canEdit && !o.canDelete;
  if (!memberCanSee_(n, u)) o.viaAdmin = true; // visible only because they are an Admin
  return o;
}
function notesList_(u) {
  const names = {}; users_().list.forEach(function (x) { names[x.email] = x.name || x.email; });
  const list = allNotes_().filter(function (n) { return canSeeNote_(n, u); })
    .sort(function (a, b) { return String(b.date || b.createdAt).localeCompare(String(a.date || a.createdAt)) || String(b.updatedAt).localeCompare(String(a.updatedAt)); })
    .map(function (n) { const o = publicNote_(n, u); o.createdByName = names[n.createdBy] || n.createdBy; o.updatedByName = names[n.updatedBy] || n.updatedBy; return o; });
  return { ok: true, notes: list };
}
/* Cleans what the browser sent: lengths, known values, and people who actually have access. */
function noteInput_(b) {
  const approved = {}; users_().list.forEach(function (x) { if (x.status === 'Approved') approved[x.email] = x; });
  const emailOk = function (e) { e = clean_(e).toLowerCase(); return approved[e] ? e : ''; };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd');
  const reminder = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(b.reminder || '')) ? String(b.reminder) : '';
  const actions = (Array.isArray(b.actions) ? b.actions : []).slice(0, 100).map(function (a) {
    return { id: clean_(a.id).slice(0, 40) || Utilities.getUuid().slice(0, 8), text: clean_(a.text).slice(0, 300), assignee: clean_(a.assignee).slice(0, 80), email: emailOk(a.email),
      due: /^\d{4}-\d{2}-\d{2}$/.test(String(a.due || '')) ? String(a.due) : '', done: !!a.done, doneBy: clean_(a.doneBy).slice(0, 120), doneAt: clean_(a.doneAt).slice(0, 40) };
  }).filter(function (a) { return a.text; });
  const mentions = (Array.isArray(b.mentions) ? b.mentions : []).slice(0, 50).map(function (m) { return { name: clean_(m.name).slice(0, 80), email: emailOk(m.email) }; }).filter(function (m) { return m.name || m.email; });
  return {
    title: clean_(b.title).slice(0, 160) || 'Untitled note', date: date, type: NOTE_TYPES.indexOf(b.type) >= 0 ? b.type : 'Meeting',
    brand: clean_(b.brand).slice(0, 80), category: clean_(b.category).slice(0, 60), visibility: ['private', 'team', 'people'].indexOf(b.visibility) >= 0 ? b.visibility : 'private',
    sharedWith: (Array.isArray(b.sharedWith) ? b.sharedWith : []).map(emailOk).filter(String).slice(0, 50), mentions: mentions,
    body: String(b.body == null ? '' : b.body).slice(0, 45000), actions: actions, reminder: reminder, followUps: String(b.followUps == null ? '' : b.followUps).slice(0, 4000), pinned: !!b.pinned,
    tags: (Array.isArray(b.tags) ? b.tags : []).map(function (t) { return clean_(t).toLowerCase().replace(/^#+/, '').replace(/[^\p{L}\p{N}_-]+/gu, '').slice(0, 30); }).filter(function (t, i, a) { return t && a.indexOf(t) === i; }).slice(0, 15),
    colour: NOTE_COLOURS.indexOf(String(b.colour)) >= 0 ? String(b.colour) : '',
    stickers: (Array.isArray(b.stickers) ? b.stickers : []).slice(0, 6).map(function (k) { return clean_(k).slice(0, 20); }).filter(function (k) { return /^[a-z0-9-]+$/.test(k); }),
    files: (Array.isArray(b.files) ? b.files : []).slice(0, 12).map(function (f) { return { id: clean_(f && f.id).slice(0, 40), name: clean_(f && f.name).slice(0, 120), type: clean_(f && f.type).slice(0, 80), size: Math.max(0, Number(f && f.size) || 0) }; }).filter(function (f) { return /^F[0-9a-z-]+$/i.test(f.id); }),
    doodle: noteDoodle_(b.doodle)
  };
}
/* A doodle: up to 300 strokes of simplified points, kept as SVG path data (well under a cell's 50,000 characters). */
function noteDoodle_(d) {
  if (!d || !Array.isArray(d.strokes) || !d.strokes.length) return null;
  const strokes = d.strokes.slice(0, 300).map(function (s) { return { c: /^#[0-9a-f]{6}$/i.test(String(s.c)) ? String(s.c) : '#1e1e1e', w: Math.max(1, Math.min(24, Number(s.w) || 3)), hl: !!s.hl, d: String(s.d || '').replace(/[^MLQ0-9., -]/g, '').slice(0, 4000) }; }).filter(function (s) { return s.d; });
  const out = { w: Math.max(100, Math.min(2000, Number(d.w) || 600)), h: Math.max(100, Math.min(2000, Number(d.h) || 360)), strokes: strokes };
  while (JSON.stringify(out).length > 45000 && out.strokes.length) out.strokes.pop();
  return out.strokes.length ? out : null;
}
function noteRowValues_(id, created, createdBy, n, now, by, reminderSent) {
  return [id, created, createdBy, now, by, n.title, n.date, n.type, n.brand, n.category, n.visibility, JSON.stringify(n.sharedWith), JSON.stringify(n.mentions), n.body, JSON.stringify(n.actions), n.reminder, n.followUps, reminderSent || '', false, '', n.pinned, JSON.stringify(n.tags || []), n.colour || '', JSON.stringify(n.stickers || []), JSON.stringify(n.files || []), n.doodle ? JSON.stringify(n.doodle) : '', '', n.doneAt ? n.doneAt + '|' + (n.doneBy || '') : '']
    // Dates and times are kept as plain text (IST), so Sheets never turns them into another time zone.
    .map(function (v, i) { return i === 1 || i === 3 || typeof v === 'boolean' ? v : (i === 6 || i === 15 || i === 17) && v ? "'" + v : safe_(v); });
}
// The note as stored after a save (new updatedAt, to-do ids), so the dashboard can update in place without reloading every note.
function savedNote_(id, u) { try { SpreadsheetApp.flush(); const n = allNotes_().filter(function (x) { return x.id === id; })[0]; return n ? publicNote_(n, u) : null; } catch (e) { return null; } }
// Mark a note done (it moves to the Done tab for everyone who can see it) or open it again. The writer, anyone it is
// shared with or assigned to, and Admins can do this; it is recorded in the activity log.
function noteDone_(b, u) {
  const sh = notesSheet_(), cur = allNotes_().filter(function (x) { return x.id === String(b.id); })[0];
  if (!cur || cur.deleted) return { ok: false, error: 'This note no longer exists.' };
  if (!(canEditNote_(cur, u) || noteReaders_(cur)[u.email] || isAdminUser_(u))) return { ok: false, error: 'forbidden' };
  const val = b.done ? new Date().toISOString() + '|' + u.email : '';
  sh.getRange(cur.row, NOTE_HEAD.length).setValue(val);
  return { ok: true, note: savedNote_(cur.id, u), changes: [{ action: b.done ? 'Note marked done' : 'Note reopened', sheet: 'Notes', record: cur.title }] };
}
function noteSave_(b, u) {
  const n = noteInput_(b.note || {}), now = new Date(), sh = notesSheet_();
  const prevFiles = b.id ? ((allNotes_().filter(function (x) { return x.id === String(b.id); })[0] || {}).files || []) : [];
  const mine = noteFilesMeta_(); n.files = n.files.filter(function (f) { const m = mine[f.id]; return m && (m.by === u.email || prevFiles.some(function (p) { return p.id === f.id; })); }).map(function (f) { const m = mine[f.id]; return { id: f.id, name: m.name, type: m.type, size: m.size }; });
  if (!b.id) {
    const id = 'N' + Utilities.formatDate(now, IST, 'yyMMdd') + '-' + Utilities.getUuid().slice(0, 6);
    sh.appendRow(noteRowValues_(id, now, u.email, n, now, u.email, ''));
    return { ok: true, id: id, note: savedNote_(id, u), changes: [{ action: 'Note created', sheet: 'Notes', record: n.title, field: 'Visibility', after: n.visibility, details: n.type + (n.brand ? ' · ' + n.brand : '') + ' · ' + n.actions.length + ' action items' }] };
  }
  const cur = allNotes_().filter(function (x) { return x.id === String(b.id); })[0];
  if (!cur || cur.deleted) return { ok: false, error: 'This note no longer exists.' };
  if (!canEditNote_(cur, u)) return { ok: false, error: 'Only the person who wrote this note, the people it is assigned to, or the owner can change it.' };
  // An assignee edits the note itself (text, checklist, reminder, colour, files) and can tag more people; who can see
  // it and who it is assigned to stay as the author set them (their own item is ticked as before).
  if (!canDeleteNote_(cur, u)) {
    n.visibility = cur.visibility; n.sharedWith = cur.sharedWith || [];
    n.actions = (cur.actions || []).map(function (a) { const m = (n.actions || []).filter(function (x) { return x && x.id === a.id; })[0]; return m && String(a.email || '').toLowerCase() === u.email ? Object.assign({}, a, { done: !!m.done, doneBy: m.done ? (a.done ? a.doneBy : u.email) : '', doneAt: m.done ? (a.done ? a.doneAt : new Date().toISOString()) : '' }) : a; });
    const had = {}; (cur.mentions || []).forEach(function (x) { if (x && x.email) had[String(x.email).toLowerCase()] = 1; });
    n.mentions = (cur.mentions || []).concat((n.mentions || []).filter(function (x) { return x && x.email && !had[String(x.email).toLowerCase()]; }));
    if (n.visibility === 'private' && n.mentions.length) n.visibility = 'people';
  }
  if (b.updatedAt && cur.updatedAt && b.updatedAt !== cur.updatedAt) return { ok: false, error: 'stale', note: publicNote_(cur, u) };
  // A changed reminder time is sent again.
  const sent = n.reminder && n.reminder === cur.reminder ? cur.reminderSent : '';
  n.doneAt = cur.doneAt; n.doneBy = cur.doneBy; // editing keeps a note's done state
  sh.getRange(cur.row, 1, 1, NOTE_HEAD.length).setValues([noteRowValues_(cur.id, new Date(cur.createdAt), cur.createdBy, n, now, u.email, sent)]);
  const changed = ['title', 'date', 'type', 'brand', 'category', 'visibility', 'body', 'reminder', 'followUps'].filter(function (k) { return String(cur[k] || '') !== String(n[k] || ''); });
  if (JSON.stringify(cur.actions) !== JSON.stringify(n.actions)) changed.push('action items');
  if (JSON.stringify(cur.sharedWith) !== JSON.stringify(n.sharedWith)) changed.push('shared with');
  return { ok: true, id: cur.id, note: savedNote_(cur.id, u), changes: changed.length ? [{ action: 'Note edited', sheet: 'Notes', record: n.title, field: changed.join(', '), before: cur.visibility === n.visibility ? '' : cur.visibility, after: cur.visibility === n.visibility ? '' : n.visibility, details: cur.createdBy === u.email ? '' : 'Note by ' + cur.createdBy }] : [] };
}
function noteDelete_(b, u) {
  const cur = allNotes_().filter(function (x) { return x.id === String(b.id); })[0];
  if (!cur || cur.deleted) return { ok: false, error: 'This note no longer exists.' };
  if (!canDeleteNote_(cur, u)) return { ok: false, error: 'Only the person who wrote this note (or the owner) can delete it.' };
  const sh = notesSheet_();
  sh.getRange(cur.row, 19, 1, 2).setValues([[true, u.email]]);
  sh.getRange(cur.row, 27).setValue(new Date());
  return { ok: true, changes: [{ action: 'Note moved to trash', sheet: 'Notes', record: cur.title, details: cur.createdBy === u.email ? '' : 'Note by ' + cur.createdBy }] };
}
/* Trash: the author's deleted notes stay for 30 days and can be restored (nothing is ever erased from the sheet). */
function noteTrash_(u) {
  const cut = Date.now() - 30 * 864e5;
  return { ok: true, notes: allNotes_().filter(function (n) { return n.deleted && n.createdBy === u.email && (!n.deletedOn || new Date(n.deletedOn).getTime() > cut); }).map(function (n) { const o = publicNote_(n, u); o.deletedOn = n.deletedOn; return o; }) };
}
function noteRestore_(b, u) {
  const cur = allNotes_().filter(function (x) { return x.id === String(b.id); })[0];
  if (!cur || !cur.deleted || cur.createdBy !== u.email) return { ok: false, error: 'Only your own notes in the trash can be restored.' };
  const sh = notesSheet_(); sh.getRange(cur.row, 19, 1, 2).setValues([[false, '']]); sh.getRange(cur.row, 27).setValue('');
  return { ok: true, note: savedNote_(cur.id, u), changes: [{ action: 'Note restored', sheet: 'Notes', record: cur.title }] };
}

/* Files on notes (images, PDFs, documents…), kept in the private access spreadsheet: each file is split into
   45,000-character pieces of base64 (a cell holds up to 50,000), one piece per row. Up to 10 MB a file. Only people
   who can see the note (and whoever uploaded it) can open a file. Nothing needs extra Google permissions. */
const NFILE_HEAD = ['File', 'Note', 'Name', 'Type', 'Size', 'Piece', 'Pieces', 'Data', 'Uploaded by', 'Uploaded'];
function noteFilesSheet_() { const ss = accessBook_(); let sh = ss.getSheetByName('Note files'); if (!sh) { sh = ss.insertSheet('Note files'); sh.appendRow(NFILE_HEAD); sh.setFrozenRows(1); sh.hideSheet(); } return sh; }
function noteFilesMeta_() {
  const sh = noteFilesSheet_(), last = sh.getLastRow(), out = {}; if (last < 2) return out;
  sh.getRange(2, 1, last - 1, 7).getValues().forEach(function (r, i) { if (String(r[5]) === '1' || r[5] === 1) out[String(r[0])] = { name: String(r[2]), type: String(r[3]), size: Number(r[4]) || 0, pieces: Number(r[6]) || 1, row: i + 2 }; });
  const by = sh.getRange(2, 9, last - 1, 1).getValues(); Object.keys(out).forEach(function (k) { out[k].by = String(by[out[k].row - 2][0]).toLowerCase(); });
  return out;
}
const NFILE_OK = /^(image\/(png|jpe?g|gif|webp|svg\+xml|heic|avif)|application\/(pdf|zip|json|msword|vnd\.openxmlformats-officedocument\.[a-z.]+|vnd\.ms-(excel|powerpoint))|text\/(plain|csv|markdown)|video\/(mp4|quicktime|webm)|audio\/(mpeg|wav|mp4|webm))$/;
function noteFileUpload_(b, u) {
  const name = clean_(b.name).slice(0, 120) || 'file', type = clean_(b.type).toLowerCase().slice(0, 80), data = String(b.data || '');
  if (!NFILE_OK.test(type)) return { ok: false, error: 'This kind of file can’t be attached (' + (type || 'unknown') + '). Images, PDFs, Office files, text, CSV, ZIP, short videos and audio are fine.' };
  if (!/^[A-Za-z0-9+/=]+$/.test(data)) return { ok: false, error: 'The file could not be read.' };
  const size = Math.floor(data.length * 3 / 4);
  if (size > 10 * 1024 * 1024) return { ok: false, error: 'Files can be up to 10 MB.' };
  const id = 'F' + Utilities.formatDate(new Date(), IST, 'yyMMdd') + '-' + Utilities.getUuid().slice(0, 8), now = new Date(), P = 45000, n = Math.max(1, Math.ceil(data.length / P)), rows = [];
  for (let i = 0; i < n; i++) rows.push([id, '', safe_(name), type, size, i + 1, n, data.slice(i * P, (i + 1) * P), u.email, now]);
  const sh = noteFilesSheet_(); sh.getRange(sh.getLastRow() + 1, 1, rows.length, NFILE_HEAD.length).setValues(rows);
  return { ok: true, file: { id: id, name: name, type: type, size: size }, changes: [{ action: 'File added to notes', sheet: 'Note files', record: name, details: Math.round(size / 1024) + ' KB' }] };
}
function noteFile_(b, u) {
  const id = String(b.id || ''); if (!/^F[0-9a-z-]+$/i.test(id)) return { ok: false, error: 'not found' };
  const meta = noteFilesMeta_()[id]; if (!meta) return { ok: false, error: 'This file is no longer there.' };
  const can = meta.by === u.email || allNotes_().some(function (n) { return canSeeNote_(n, u) && (n.files || []).some(function (f) { return f.id === id; }); });
  if (!can) return { ok: false, error: 'forbidden' };
  const v = noteFilesSheet_().getRange(meta.row, 8, meta.pieces, 1).getValues().map(function (r) { return String(r[0]); }).join('');
  return { ok: true, id: id, name: meta.name, type: meta.type, size: meta.size, data: v };
}
/* A daily copy of the Notes tab (values only) in a hidden "Notes backup" tab, so notes can always be recovered. */
function notesBackup_() {
  const ss = accessBook_(), src = notesSheet_(), last = src.getLastRow(), cols = NOTE_HEAD.length; if (last < 2) return;
  let bk = ss.getSheetByName('Notes backup'); if (!bk) { bk = ss.insertSheet('Notes backup'); bk.hideSheet(); }
  const v = src.getRange(1, 1, last, cols).getValues(); bk.clear(); bk.getRange(1, 1, v.length, cols).setValues(v); bk.getRange(1, cols + 1).setValue('Copied ' + Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd HH:mm') + ' IST');
}
function noteAction_(b, u) {
  const cur = allNotes_().filter(function (x) { return x.id === String(b.id); })[0];
  if (!cur || !canSeeNote_(cur, u)) return { ok: false, error: 'This note no longer exists.' };
  const a = (cur.actions || []).filter(function (x) { return x.id === String(b.actionId); })[0];
  if (!a) return { ok: false, error: 'That action item is gone.' };
  if (!canEditNote_(cur, u) && a.email !== u.email) return { ok: false, error: 'Only the person it is assigned to or the author can tick this.' };
  a.done = !!b.done; a.doneBy = a.done ? u.email : ''; a.doneAt = a.done ? new Date().toISOString() : '';
  notesSheet_().getRange(cur.row, 15).setValue(JSON.stringify(cur.actions));
  return { ok: true, actions: cur.actions, changes: [{ action: 'Note action item ' + (a.done ? 'done' : 'reopened'), sheet: 'Notes', record: cur.title, field: 'Action item', before: a.done ? 'Open' : 'Done', after: a.done ? 'Done' : 'Open', details: a.text }] };
}
function prefs_(b, u) {
  updateUser_(u, { reminders: b.reminders ? 'On' : 'Off' });
  return { ok: true, reminders: !!b.reminders, changes: [{ action: 'Reminder setting changed', record: u.email, field: 'Email reminders', before: u.reminders === false ? 'Off' : 'On', after: b.reminders ? 'On' : 'Off' }] };
}

/* ================= Daily reminders (IST) ================= */
/* Runs every 10 minutes (setup installs it). Sends the 10:00 and 18:00 IST emails once a day each, and note reminders when due. */
function remindersTick() {
  TEAM_MEMO_ = null;
  try { appPageWarm_(); } catch (e) { console.log('page warm: ' + e); } // keeps the dashboard page ready for the next visitor
  // once: Open File links the dashboard had written into task tabs are copied to the Backend tab (Nov 2026)
  try {
    const P = PropertiesService.getScriptProperties();
    if (!P.getProperty('OPENFILE_BACKEND_V2')) { const rep = moveOpenFilesToBackend(); P.setProperty('OPENFILE_BACKEND_V2', new Date().toISOString()); audit_([{ who: 'Automatic change', role: 'System', action: 'Open File links moved to Backend', details: (rep || []).join(' | ') || 'nothing to move' }]); }
  } catch (e) { console.log('open file move: ' + e); }
  try { linkMapBuild_(); } catch (e) { console.log('link map: ' + e); }
  try { maintenance_(); persistent_('jobs|maint', false); issueResolveKey_('Background jobs|Maintenance failed'); } catch (e) { console.log('maintenance: ' + e); try { if (persistent_('jobs|maint', true, transient_(e.message || e) ? 3 : 1)) issueLog_('Background jobs', 'Maintenance failed', String(e.message || e), 'schedule'); } catch (e2) { /* ignore */ } }
  if (!authOn_() || !hasAccessBook_()) return;
  const now = new Date(), day = Utilities.formatDate(now, IST, 'yyyy-MM-dd');
  const mins = Number(Utilities.formatDate(now, IST, 'H')) * 60 + Number(Utilities.formatDate(now, IST, 'mm'));
  const props = PropertiesService.getScriptProperties(), set = settings_();
  const lock = LockService.getScriptLock(); if (!lock.tryLock(20000)) return;
  try {
    try { alarmPush_(now); } catch (e) { console.log('alarm push: ' + e); }
    ['morning', 'evening'].forEach(function (k) {
      const at = hhmm_(set[k]); if (at == null) return;
      const key = 'SENT_' + k.toUpperCase();
      if (mins >= at && mins < at + 180 && props.getProperty(key) !== day) {
        props.setProperty(key, day);
        if (set.email) sendDigests_(k);
        if (set.chat) postChat_(k, set.chat);
      }
    });
    // One snapshot a day of the point-in-time numbers (open, overdue…), so later comparisons are exact.
    if (mins >= 9 * 60 && props.getProperty('SNAP_DAY') !== day) { props.setProperty('SNAP_DAY', day); snapshot_(day); }
    sendNoteReminders_(now);
    try { dayPlanTick_(day, mins); persistent_('jobs|dayplan', false); issueResolveKey_('Stand-up|Day plan could not be saved'); } catch (e) { console.log('day plan: ' + e); if (persistent_('jobs|dayplan', true, transient_(e.message || e) ? 3 : 1)) issueLog_('Stand-up', 'Day plan could not be saved', String(e.message || e), 'schedule'); }
    try { serverChecks_(); } catch (e) { console.log('checks: ' + e); }
  } finally { lock.releaseLock(); }
}
/* ================= Delivery alarms when the dashboard is closed (Dec 2026) =================
   Every 10 minutes (remindersTick) the server checks the owner's alarm settings. 10 to 20 minutes before each deadline
   it sends every person the tasks they hold for it as a Google Chat direct message from the Tracker's Chat app, which
   Chat shows as a desktop and phone notification with its own sound, whether or not the dashboard is open. The owner,
   and the "Always ring for" names, get the whole team's list. When the Chat app is not connected, or Chat cannot reach
   someone (the app is not installed for them), that person gets an email instead. Each person gets each alarm once a day.
   Set-up (once, by the Workspace admin): docs/alarm-setup.md. The Chat app's service-account key is kept only in Script
   properties (CHAT_APP_KEY), never in the code. */
const ALARM_KINDS_ = [['contentExt', 'Content', 'External'], ['contentInt', 'Content', 'Internal'], ['creativeExt', 'Creative', 'External'], ['creativeInt', 'Creative', 'Internal']];
function chatAppKey_() { try { const k = PropertiesService.getScriptProperties().getProperty('CHAT_APP_KEY'); return k ? JSON.parse(k) : null; } catch (e) { return null; } }
function chatAppToken_() {
  const c = CacheService.getScriptCache(), hit = c.get('chatapp_tok'); if (hit) return hit;
  const key = chatAppKey_(); if (!key || !key.private_key || !key.client_email) throw new Error('Chat app not connected');
  const b64 = function (x) { return Utilities.base64EncodeWebSafe(x).replace(/=+$/, ''); }, now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' })), claim = b64(JSON.stringify({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/chat.bot', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = b64(Utilities.computeRsaSha256Signature(head + '.' + claim, key.private_key));
  const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', { method: 'post', payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: head + '.' + claim + '.' + sig }, muteHttpExceptions: true });
  const j = JSON.parse(r.getContentText() || '{}'); if (!j.access_token) throw new Error('Chat sign-in failed: ' + (j.error_description || j.error || r.getResponseCode()));
  c.put('chatapp_tok', j.access_token, 3000); return j.access_token;
}
/* Sends text to a person's direct message with the Chat app. Returns '' when sent, or the reason it was not. */
function chatAppSend_(email, text) {
  try {
    const tok = chatAppToken_(), h = { Authorization: 'Bearer ' + tok };
    const f = UrlFetchApp.fetch('https://chat.googleapis.com/v1/spaces:findDirectMessage?name=' + encodeURIComponent('users/' + email), { headers: h, muteHttpExceptions: true });
    if (f.getResponseCode() !== 200) return f.getResponseCode() === 404 ? 'the Tracker Chat app is not installed for ' + email : 'Chat said ' + f.getResponseCode();
    const sp = JSON.parse(f.getContentText()).name;
    const m = UrlFetchApp.fetch('https://chat.googleapis.com/v1/' + sp + '/messages', { method: 'post', contentType: 'application/json; charset=UTF-8', headers: h, payload: JSON.stringify({ text: text }), muteHttpExceptions: true });
    return m.getResponseCode() === 200 ? '' : 'Chat said ' + m.getResponseCode();
  } catch (e) { return String(e.message || e); }
}
function alarmTasks_(t, a, kind, cls, name, team, owner) {
  const today = Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd'), first = String(name || '').toLowerCase().split(/\s+/)[0];
  return t.tasks.filter(function (r) {
    if (!(r.eta && r.eta <= today && (r.source === 'Paid' ? 'External' : 'Internal') === cls)) return false;
    if (!owner && ownerOnly_(r.designers || '')) return false;
    if (kind === 'Creative') return r.open && (team || r.list.indexOf(name) >= 0);
    const cs = String(r.content_status || '').trim().toUpperCase(); if (!cs || /^(DONE|COMPLETED?|APPROVED|SHARED|SENT|HOLD|ON HOLD|PAUSED)$/.test(cs) || r.group === 'dropped') return false;
    if (team) return true;
    return String(r.owner || '').toLowerCase().split(/\s*(?:,|;|&|\/|\+|\n|\r|\|| and )\s*/).some(function (o) { return o && (o === String(name).toLowerCase() || o.split(/\s+/).indexOf(first) >= 0); });
  });
}
function alarmText_(kind, cls, time, lead, tasks, team) {
  const lines = tasks.slice(0, 12).map(function (r) { return '• ' + (r.id ? r.id + ' · ' : '') + (r.brand || '') + (r.topic ? ' · ' + String(r.topic).slice(0, 60) : '') + (team && r.list && r.list.length ? ' (' + r.list.join(', ') + ')' : ''); });
  return '⏰ *' + kind + ' delivery (' + cls + ') due at ' + time + '*, in about ' + lead + ' minutes.\n' + (tasks.length ? (team ? 'Team' : 'Yours') + ': ' + tasks.length + (tasks.length === 1 ? ' task' : ' tasks') + '\n' + lines.join('\n') + (tasks.length > 12 ? '\n+' + (tasks.length - 12) + ' more' : '') : 'Nothing is due for this deadline right now.') + '\nOpen the tracker: ' + CONFIG.access.dashboardUrl;
}
function alarmDeliver_(u, text, subject, mode) {
  if (mode === 'chat' && chatAppKey_()) { const why = chatAppSend_(u.email, text); if (!why) return 'chat'; console.log('alarm chat ' + u.email + ': ' + why); }
  try { return mail_({ to: u.email, subject: subject, body: text.replace(/\*/g, ''), name: 'Creative Ops Tracker' }) ? 'email' : ''; } catch (e) { console.log('alarm mail: ' + e); return ''; }
}
function alarmPush_(now) {
  const a = alarms_(); if (a.remote === 'off') return;
  const day = Utilities.formatDate(now, IST, 'yyyy-MM-dd'), dow = Number(Utilities.formatDate(now, IST, 'u')) % 7;
  if ((a.days || []).indexOf(dow) < 0) return;
  const mins = Number(Utilities.formatDate(now, IST, 'H')) * 60 + Number(Utilities.formatDate(now, IST, 'mm'));
  const due = ALARM_KINDS_.filter(function (k) { const at = hhmm_(a[k[0]]); return at != null && mins >= at - a.lead - 5 && mins < at; });
  if (!due.length) return;
  const props = PropertiesService.getScriptProperties(), t = tasksNow_(), always = (a.always || []).map(function (x) { return String(x).toLowerCase().split(/\s+/)[0]; });
  const users = users_().list.filter(function (u) { return u.status === 'Approved'; });
  due.forEach(function (k) {
    const pk = 'ALP_' + day + '_' + k[0], sent = parseJson_(props.getProperty(pk), []);
    users.forEach(function (u) {
      if (sent.indexOf(u.email) >= 0) return;
      const name = displayName_(u), me = t.resolve(name), listed = always.indexOf(String(name).toLowerCase().split(/\s+/)[0]) >= 0, owner = isOwner_(u.email), team = owner || listed;
      if (a.only !== false && !listed) return; // only the listed people get alarms (owner's setting)
      const tasks = alarmTasks_(t, a, k[1], k[2], me ? me.name : name, team, owner);
      if (!tasks.length && !team) return;
      const via = alarmDeliver_(u, alarmText_(k[1], k[2], a[k[0]], Math.max(0, hhmm_(a[k[0]]) - mins), tasks, team), '⏰ ' + k[1] + ' (' + k[2] + ') delivery due at ' + a[k[0]] + ' · Creative Ops', a.remote);
      if (via) { sent.push(u.email); props.setProperty(pk, JSON.stringify(sent)); }
    });
  });
  // keep only today's markers
  props.getKeys().forEach(function (x) { if (/^ALP_/.test(x) && x.indexOf('ALP_' + day) !== 0) props.deleteProperty(x); });
}
function alarmPushTest_(user) {
  const a = alarms_(), u = { email: user.email };
  if (!chatAppKey_()) { const via = alarmDeliver_(u, '⏰ Test: this is how delivery alarms arrive when the dashboard is closed. The Chat app is not connected yet, so this came by email.', '⏰ Test delivery alarm · Creative Ops', 'email'); return { ok: !!via, via: via, note: 'Chat app not connected: sent by email.' }; }
  const why = chatAppSend_(user.email, '⏰ *Test delivery alarm.* This is how alarms arrive when the dashboard is closed: ' + a.lead + ' minutes before each deadline.');
  return why ? { ok: false, error: why } : { ok: true, via: 'chat' };
}
/* ================= Errors & issues =================
   One row per issue in the hidden "Issues" tab of the access spreadsheet: where (area), what, details, first and last
   seen, how many times, and whether it is still open. The same issue is counted, not repeated. Checks that pass again
   resolve their issue automatically; Admins see everything on the Issues page and can retry, fix or close items. */
const ISSUE_HEAD = ['Key', 'Area', 'Issue', 'Details', 'First seen', 'Last seen', 'Count', 'Status', 'Resolved by', 'Resolved on', 'Reported by', 'Retry', 'Fix'];
function issuesSheet_() { const ss = accessBook_(); let sh = ss.getSheetByName('Issues'); if (!sh) { sh = ss.insertSheet('Issues'); sh.appendRow(ISSUE_HEAD); sh.setFrozenRows(1); sh.hideSheet(); } return sh; }
function issueRows_() { const sh = issuesSheet_(), last = sh.getLastRow(); if (last < 2) return []; return sh.getRange(2, 1, last - 1, ISSUE_HEAD.length).getValues().map(function (v, i) { return { row: i + 2, key: String(v[0]), area: String(v[1]), title: String(v[2]), details: String(v[3]), first: iso_(v[4]), last: iso_(v[5]), count: Number(v[6]) || 1, status: String(v[7] || 'Open'), resolvedBy: String(v[8] || ''), resolvedOn: iso_(v[9]), by: String(v[10] || ''), retry: String(v[11] || ''), fix: String(v[12] || '') }; }); }
function issueLog_(area, title, details, by, extra) {
  if (!hasAccessBook_()) return;
  area = clean_(area).slice(0, 60) || 'Dashboard'; title = clean_(title).slice(0, 160) || 'Something went wrong'; const key = (extra && extra.key ? clean_(extra.key) : area + '|' + title).slice(0, 200);
  const cache = CacheService.getScriptCache(), ck = 'iss:' + Utilities.base64EncodeWebSafe(key).slice(0, 200); if (cache.get(ck)) return; cache.put(ck, '1', 60); // the same issue at most once a minute
  const sh = issuesSheet_(), now = new Date(), cur = issueRows_().filter(function (x) { return x.key === key; })[0];
  const retry = extra && extra.retry ? JSON.stringify(extra.retry).slice(0, 4000) : '', fix = extra && extra.fix ? String(extra.fix).slice(0, 60) : '';
  if (cur) sh.getRange(cur.row, 4, 1, 10).setValues([[safe_(String(details || cur.details).slice(0, 2000)), cur.first ? new Date(cur.first) : now, now, cur.count + 1, 'Open', '', '', safe_(by || cur.by), retry || cur.retry, fix || cur.fix]]);
  else sh.appendRow([safe_(key), safe_(area), safe_(title), safe_(String(details || '').slice(0, 2000)), now, now, 1, 'Open', '', '', safe_(by || ''), retry, fix]);
}
function issueResolveKey_(key, by) {
  if (!hasAccessBook_()) return; const cur = issueRows_().filter(function (x) { return x.key === key && x.status === 'Open'; })[0];
  if (cur) issuesSheet_().getRange(cur.row, 8, 1, 3).setValues([['Resolved', by || 'Automatic check', new Date()]]);
}
function issuesList_() {
  if (!hasAccessBook_()) return { ok: false, error: 'not set up' };
  const rows = issueRows_().sort(function (a, b) { return (a.status === 'Open' ? 0 : 1) - (b.status === 'Open' ? 0 : 1) || String(b.last).localeCompare(String(a.last)); }).slice(0, 500);
  return { ok: true, issues: rows.map(function (x) { const o = Object.assign({}, x); delete o.row; return o; }) };
}
// The dashboard reports what it detects (failed actions, sync and data checks) and which of its checks now pass.
function issueReport_(b, u) {
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 40);
  items.forEach(function (it) {
    const key = clean_(it && it.key).slice(0, 200); if (!key) return;
    if (it.active === false) { const isAdmin = isAdminUser_(u); if (isAdmin || /^(action|client)\|/.test(key)) issueResolveKey_(key, 'Automatic check'); return; }
    issueLog_(it.area, it.title, it.details, u.email, { key: key, retry: retryOk_(it.retry, u), fix: /^(retry-sync|open-health|open-brands|open-pricing)$/.test(String(it.fix || '')) ? it.fix : '' });
  });
  return { ok: true };
}
// A retry an Admin can run later from the Issues page: only a task change, and only the fields the person who
// reported it was allowed to change themselves (an Admin's click must not carry more than that person could do).
function retryOk_(r, u) {
  if (!r || typeof r !== 'object' || r.action !== 'updateTask' || !r.fields || typeof r.fields !== 'object') return null;
  const pm = permsOf_(u), f = {}, may = { owner: pm.assign || (pm.pages.indexOf('standup') >= 0 && pm.scope === 'all'), status: pm.status || (r.fields.status === 'Under review' && !!r.fields.link && pm.links), link: pm.links, file: pm.links, brief: pm.links, cstatus: !!r.fields.brief && pm.links, priority: pm.details, qty: pm.details, eta: pm.eta || pm.delivery, designer: pm.assign || (pm.pages.indexOf('standup') >= 0 && pm.scope === 'all') };
  Object.keys(r.fields).forEach(function (k) { if (may[k]) f[k] = String(r.fields[k]).slice(0, 2000); });
  if (!Object.keys(f).length) return null;
  return { action: 'updateTask', source: String(r.source || '').slice(0, 40), id: String(r.id || '').slice(0, 60), row: Number(r.row) || 0, fields: f };
}
function issueAct_(b, u) {
  const cur = issueRows_().filter(function (x) { return x.key === String(b.key); })[0]; if (!cur) return { ok: false, error: 'This issue is no longer there.' };
  const sh = issuesSheet_();
  if (b.act === 'resolve') sh.getRange(cur.row, 8, 1, 3).setValues([['Resolved', u.email, new Date()]]);
  else if (b.act === 'reopen') sh.getRange(cur.row, 8, 1, 3).setValues([['Open', '', '']]);
  else if (b.act === 'delete') sh.deleteRow(cur.row);
  else return { ok: false, error: 'unknown' };
  return { ok: true, changes: [{ action: 'Issue ' + (b.act === 'resolve' ? 'resolved' : b.act === 'reopen' ? 'reopened' : 'removed'), sheet: 'Issues', record: cur.title, details: cur.area }] };
}
/* Every 10 minutes: can each sheet be read, are there duplicate or missing IDs (they break saving), does the web app
   need the owner, are prices missing for budget packages. Each check opens or resolves its issue. */
function serverChecks_() {
  const set = function (key, area, title, bad, details, fix) { if (/^sync\|/.test(key) ? persistent_(key, bad, 2) : bad) issueLog_(area, title, details, 'Automatic check', { key: key, fix: fix }); else if (!bad) issueResolveKey_(key); };
  let all = null; try { all = JSON.parse(dataText_(true)); } catch (e) { set('sync|data', 'Sync', 'The sheets could not be read', true, String(e.message || e), 'retry-sync'); return; }
  set('sync|data', 'Sync', 'The sheets could not be read', false);
  Object.keys(all.sources || {}).forEach(function (k) { const x = all.sources[k]; set('sync|' + k, 'Sync', 'Sheet "' + k + '" could not be read', !!(x && x.error && !x.optional), x && x.error ? x.error : '', 'retry-sync'); });
  try {
    const t = tasksNow_().tasks, dup = t.filter(function (r) { return /Duplicate ID/.test(r.flags || ''); }).map(function (r) { return r.id; }), noId = t.filter(function (r) { return /No Creative_ID/.test(r.flags || ''); }).length;
    set('data|duplicate-ids', 'Data', 'Duplicate task IDs in the sheets', dup.length > 0, dup.length + ' rows share an ID (' + dup.filter(function (v, i, a) { return a.indexOf(v) === i; }).slice(0, 10).join(', ') + '). The dashboard cannot save to these rows until each ID is unique.', 'open-health');
    set('data|missing-ids', 'Data', 'Tasks without an ID', noId > 0, noId + ' rows have no Creative_ID, so they can only be changed in the sheet.', 'open-health');
  } catch (e) { issueLog_('Data', 'Data checks failed', String(e.message || e), 'Automatic check'); }
  try { const up = updateStatus_(); set('update|owner', 'Web app', 'Automatic updates need attention', !!(up && up.err), up && up.err ? String(up.err) : '', ''); } catch (e) { /* older versions */ }
}

/** Run from the editor to email yourself today's morning briefing (nothing else is sent). */
function sendTestReminder() { sendDigests_('morning', Session.getEffectiveUser().getEmail()); Logger.log('Sent a test morning briefing to ' + Session.getEffectiveUser().getEmail()); }

/* The task list, built exactly as the dashboard builds it (CODATA below is the dashboard's own data.js). */
function tasksNow_() {
  const body = JSON.parse(dataText_(false)), src = body.sources || {};
  const keys = Object.keys(src).filter(function (k) { return !src[k].error && CODATA.kindOf(k, src[k].kind) !== 'team'; });
  const tasks = CODATA.buildTasks(keys.map(function (k) { return { kind: CODATA.kindOf(k, src[k].kind), rows: CODATA.parseSource(CODATA.kindOf(k, src[k].kind), src[k], k) }; }));
  const teamKey = Object.keys(src).filter(function (k) { return CODATA.kindOf(k, src[k].kind) === 'team'; })[0];
  const team = CODATA.parseTeam(teamKey ? src[teamKey] : null) || [];
  const byKey = {}, alias = {}, first = {};
  team.forEach(function (m) {
    byKey[m.name.toLowerCase()] = m;
    String(m.aliases || '').split(/[,;\/]/).map(function (a) { return a.trim().toLowerCase(); }).filter(String).forEach(function (a) { alias[a] = m; });
    const f = m.name.split(' ')[0].toLowerCase(); first[f] = first.hasOwnProperty(f) ? null : m;
  });
  const resolve = function (n) { const k = String(n || '').toLowerCase(); return byKey[k] || alias[k] || first[k.split(' ')[0]] || null; };
  tasks.forEach(function (t) { t.list = t.designers ? t.designers.split(' + ').map(function (d) { const r = resolve(d); return r ? r.name : d; }) : []; });
  return { tasks: tasks, resolve: resolve };
}
function sendDigests_(kind, onlyTo) {
  const t = tasksNow_(), today = Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd');
  const tomorrow = Utilities.formatDate(new Date(Date.now() + 864e5), IST, 'yyyy-MM-dd');
  const open = t.tasks.filter(function (r) { return r.open; });
  const team = {
    overdue: open.filter(function (r) { return r.eta && r.eta < today; }), today: open.filter(function (r) { return r.eta === today; }),
    tomorrow: open.filter(function (r) { return r.eta === tomorrow; }), unassigned: open.filter(function (r) { return !r.list.length; }),
    review: t.tasks.filter(function (r) { return r.shared; }), deliveredToday: t.tasks.filter(function (r) { return r.done && r.ddate === today; })
  };
  const notes = allNotes_().filter(function (n) { return !n.deleted; });
  users_().list.filter(function (u) { return u.status === 'Approved' && u.reminders !== false && (!onlyTo || u.email === onlyTo); }).forEach(function (u) {
    const me = t.resolve(displayName_(u)) ; const mine = me ? open.filter(function (r) { return r.list.indexOf(me.name) >= 0; }) : [];
    const myActions = [];
    notes.forEach(function (n) { (n.actions || []).forEach(function (a) { if (!a.done && a.email === u.email) myActions.push({ note: n.title, text: a.text, due: a.due }); }); });
    const html = digestHtml_(kind, u, team, mine, myActions, today);
    try {
      mail_({ to: u.email, subject: (kind === 'morning' ? 'Morning briefing' : 'Evening wrap-up') + ' · ' + team.overdue.length + ' overdue, ' + team.today.length + ' due today · Creative Ops', htmlBody: html, name: 'Creative Ops Tracker' });
    } catch (err) { console.error('mail: ' + err); }
  });
}
function esc_(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function digestHtml_(kind, u, team, mine, myActions, today) {
  const fmt = function (d) { return d ? Utilities.formatDate(new Date(d + 'T00:00:00+05:30'), IST, 'd MMM') : 'No ETA'; };
  const row = function (r) { return '<tr><td style="padding:6px 10px 6px 0;color:#111"><b>' + esc_(r.brand) + '</b> · ' + esc_(String(r.topic || '').slice(0, 70)) + '</td><td style="padding:6px 0;color:#666;white-space:nowrap;text-align:right">' + esc_(r.id || '') + ' · ' + fmt(r.eta) + '</td></tr>'; };
  const list = function (title, rs, max) { if (!rs.length) return ''; return '<h3 style="font:600 14px Arial;margin:22px 0 6px">' + esc_(title) + ' (' + rs.length + ')</h3><table style="font:13px Arial;border-collapse:collapse;width:100%">' + rs.slice(0, max || 8).map(row).join('') + '</table>' + (rs.length > (max || 8) ? '<p style="font:12px Arial;color:#666">+' + (rs.length - (max || 8)) + ' more on the dashboard</p>' : ''); };
  const stat = function (n, label, color) { return '<td style="padding:12px 14px;background:#f4f4f1;border-radius:12px;font:12px Arial;color:#555"><div style="font:600 24px Arial;color:' + (color || '#111') + '">' + n + '</div>' + label + '</td><td style="width:8px"></td>'; };
  const first = displayName_(u).split(' ')[0];
  const intro = kind === 'morning'
    ? 'Good morning' + (first ? ', ' + esc_(first) : '') + '. Here is what needs attention today: review your tasks, assignments and priorities.'
    : 'Good evening' + (first ? ', ' + esc_(first) : '') + '. Here is today\'s wrap-up: completed work, what is still pending, and tomorrow\'s priorities.';
  let h = '<div style="max-width:640px;margin:auto;font:14px/1.5 Arial;color:#111">';
  h += '<div style="background:#111;color:#fff;border-radius:18px;padding:22px 24px"><div style="font:12px Arial;color:#d6f36b;letter-spacing:.1em;text-transform:uppercase">' + (kind === 'morning' ? 'Morning briefing · ' + REMIND.morning + ' IST' : 'Evening wrap-up · ' + REMIND.evening + ' IST') + '</div><div style="font:600 22px Arial;margin-top:6px">' + Utilities.formatDate(new Date(), IST, 'EEEE, d MMMM') + '</div><p style="color:#ccc;margin:8px 0 0">' + intro + '</p></div>';
  h += '<table style="margin:16px 0;border-collapse:separate"><tr>' + stat(team.overdue.length, 'overdue', '#c2413b') + stat(team.today.length, 'due today', '#a96500') + (kind === 'evening' ? stat(team.deliveredToday.length, 'delivered today', '#1d8a5b') : stat(team.unassigned.length, 'unassigned')) + stat(team.review.length, 'in review') + '</tr></table>';
  if (mine.length) {
    h += list('Your overdue work', mine.filter(function (r) { return r.eta && r.eta < today; }));
    h += list('Yours, due today', mine.filter(function (r) { return r.eta === today; }));
    if (kind === 'evening') h += list('Yours, due tomorrow', mine.filter(function (r) { return r.eta > today; }).sort(function (a, b) { return a.eta.localeCompare(b.eta); }), 5);
  }
  if (myActions.length) h += '<h3 style="font:600 14px Arial;margin:22px 0 6px">Your action items from meeting notes (' + myActions.length + ')</h3><ul style="font:13px Arial;padding-left:18px;margin:0">' + myActions.slice(0, 10).map(function (a) { return '<li style="margin:4px 0">' + esc_(a.text) + ' <span style="color:#666">· ' + esc_(a.note) + (a.due ? ' · due ' + fmt(a.due) : '') + '</span></li>'; }).join('') + '</ul>';
  if (permsOf_(u).load || !mine.length) {
    h += list('Team: overdue', team.overdue);
    h += list(kind === 'morning' ? 'Team: due today' : 'Team: due tomorrow', kind === 'morning' ? team.today : team.tomorrow);
    if (kind === 'evening') h += list('Delivered today', team.deliveredToday, 10);
    else h += list('Unassigned', team.unassigned, 5);
  }
  h += '<p style="margin:26px 0 0"><a href="' + esc_(CONFIG.access.dashboardUrl) + '" style="background:#d6f36b;color:#111;text-decoration:none;padding:11px 20px;border-radius:999px;font:600 14px Arial">Open the dashboard</a></p>';
  h += '<p style="font:11px Arial;color:#888;margin-top:22px">You get this at ' + REMIND.morning + ' and ' + REMIND.evening + ' IST. Turn it off in the dashboard menu (Daily emails).</p></div>';
  return h;
}
/* Note reminders: emailed to the note's author (and its action-item owners) once, at the time set (IST). */
function sendNoteReminders_(now) {
  const due = allNotes_().filter(function (n) {
    if (n.deleted || !n.reminder || n.reminderSent === n.reminder) return false;
    const at = new Date(n.reminder + ':00+05:30');
    return at <= now && now - at < 2 * 864e5;
  });
  if (!due.length) return;
  const sh = notesSheet_();
  due.forEach(function (n) {
    const to = {}; to[n.createdBy] = 1; (n.actions || []).forEach(function (a) { if (!a.done && a.email) to[a.email] = 1; });
    const open = (n.actions || []).filter(function (a) { return !a.done; });
    const html = '<div style="max-width:600px;margin:auto;font:14px/1.5 Arial;color:#111"><div style="background:#111;color:#fff;border-radius:18px;padding:20px 22px"><div style="font:12px Arial;color:#d6f36b;letter-spacing:.1em;text-transform:uppercase">Note reminder</div><div style="font:600 20px Arial;margin-top:6px">' + esc_(n.title) + '</div></div>' +
      (n.followUps ? '<h3 style="font:600 14px Arial;margin:18px 0 6px">Follow-ups</h3><p style="white-space:pre-wrap;margin:0">' + esc_(n.followUps) + '</p>' : '') +
      (open.length ? '<h3 style="font:600 14px Arial;margin:18px 0 6px">Open action items</h3><ul style="padding-left:18px;margin:0">' + open.map(function (a) { return '<li>' + esc_(a.text) + (a.assignee ? ' <span style="color:#666">· ' + esc_(a.assignee) + '</span>' : '') + '</li>'; }).join('') + '</ul>' : '') +
      '<p style="margin:22px 0 0"><a href="' + esc_(CONFIG.access.dashboardUrl) + '#notes" style="background:#d6f36b;color:#111;text-decoration:none;padding:10px 18px;border-radius:999px;font:600 14px Arial">Open notes</a></p></div>';
    Object.keys(to).forEach(function (e) { const u = userByEmail_(e); if (!u || u.status !== 'Approved') return; try { mail_({ to: e, subject: 'Reminder: ' + n.title, htmlBody: html, name: 'Creative Ops Tracker' }); } catch (err) { console.error('mail: ' + err); } });
    sh.getRange(n.row, 18).setValue("'" + n.reminder);
  });
}


/* ================= Presence, activity feed, history, admin settings ================= */
/*
 * Presence (transparent: every user is told the owner can see it): while the dashboard is open it reports, every 15
 * seconds and shortly after an action, the page in use, what they are doing, and their recent dashboard actions
 * (pages opened, clicks, ticks, filters, searches, tasks opened, updates saved; never note text). Kept 30 minutes in
 * the cache; "Last active" is written to the access list at most every 10 minutes. Nothing else is collected.
 */
const PAGES_OK = ['mine', 'today', 'standup', 'tasks', 'notes', 'team', 'reports', 'brands', 'health', 'access'];
const ACT_KINDS = ['view', 'click', 'check', 'filter', 'search', 'open', 'update'];
function presenceBeat_(u, at) {
  at = at || {};
  const cache = CacheService.getScriptCache(), now = Date.now();
  let prev = null; try { prev = JSON.parse(cache.get('pres:' + u.email) || 'null'); } catch (err) { prev = null; }
  // Client clocks can be wrong: convert their times to the server's clock using the time they sent.
  const cnow = Number(at.now), skew = isFinite(cnow) && cnow > 0 ? now - cnow : 0;
  const since = Number(at.since) + skew;
  const rec = { email: u.email, name: displayName_(u) || u.email, photo: photo_(u.photo), at: now, page: PAGES_OK.indexOf(at.page) >= 0 ? at.page : '', task: clean_(at.task).slice(0, 40), taskLabel: clean_(at.taskLabel).slice(0, 90), doing: clean_(at.doing).slice(0, 100), idle: !!at.idle, away: !!at.away,
    since: isFinite(since) && since > now - 864e5 && since <= now ? since : (prev && now - prev.at < 180000 && prev.since ? prev.since : now) };
  cache.put('pres:' + u.email, JSON.stringify(rec), 180);
  const acts = (Array.isArray(at.acts) ? at.acts : []).slice(-25).map(function (a) { a = a || {}; const t = Number(a.t) + skew; return { t: isFinite(t) ? Math.min(now, Math.max(now - 600000, t)) : now, k: ACT_KINDS.indexOf(a.k) >= 0 ? a.k : 'click', x: clean_(a.x).slice(0, 110), p: PAGES_OK.indexOf(a.p) >= 0 ? a.p : '' }; }).filter(function (a) { return a.x; });
  if (acts.length) {
    let old = []; try { old = JSON.parse(cache.get('pact:' + u.email) || '[]'); } catch (err) { old = []; }
    const keep = old.concat(acts).filter(function (a) { return now - a.t < 30 * 60 * 1000; }).slice(-40);
    cache.put('pact:' + u.email, JSON.stringify(keep), 1800);
  }
  const last = Number(cache.get('pres-saved:' + u.email) || 0);
  if (now - last > 10 * 60 * 1000) {
    cache.put('pres-saved:' + u.email, String(now), 21600);
    try { updateUser_(u, { lastActive: new Date() }); } catch (err) { /* best effort */ }
  }
}
function presenceList_() {
  const users = users_().list.filter(function (u) { return u.status === 'Approved'; });
  const keys = []; users.forEach(function (u) { keys.push('pres:' + u.email, 'pact:' + u.email); });
  const got = CacheService.getScriptCache().getAll(keys);
  return users.map(function (u) {
    let p = null, acts = []; try { p = JSON.parse(got['pres:' + u.email] || 'null'); } catch (err) { p = null; } try { acts = JSON.parse(got['pact:' + u.email] || '[]'); } catch (err) { acts = []; }
    return { email: u.email, name: displayName_(u) || u.email, role: u.role, online: !!p && Date.now() - p.at < 90 * 1000, at: p ? new Date(p.at).toISOString() : (u.lastActive || u.lastSignIn || ''), photo: photo_(u.photo), doing: p ? p.doing || '' : '', idle: !!(p && p.idle), away: !!(p && p.away), page: p ? p.page : '', task: p ? p.task : '', taskLabel: p ? p.taskLabel : '', since: p ? p.since || p.at : null, acts: acts.slice(-20).reverse() };
  });
}
/* Recent changes for the notification bell: task and team changes for everyone; notes and access only for admins. */
function feed_(u) {
  const r = auditRead_({ limit: 60 }), since = Date.now() - 2 * 864e5, admin = isAdminUser_(u);
  return { ok: true, entries: (r.entries || []).filter(function (e) {
    if (new Date(e.when) < since || e.who === u.email) return false;
    if (/^(Task updated|Sheet edited|Rows (added|deleted)|Team member)/.test(e.action)) return true;
    return admin && /^Access requested/.test(e.action); // note activity reaches people through their own notes, never someone else's
  }).slice(0, 30).map(function (e) { return { when: e.when, who: e.who, action: e.action, record: e.record, field: e.field, before: e.before, after: e.after, sheet: e.sheet }; }) };
}
/* ================= Day plan =================
 * From 10:00 IST each person's day is saved in the "Day plans" tab: their open tasks due today or earlier (overdue)
 * and anything they are working on (WIP, Changes requested). Tasks that come into scope later in the day are added
 * ("During the day"). Every 10-minute check updates each planned task's current status, so a past day keeps its
 * end-of-day status. One row per person and task. */
const DAYPLAN_HEAD = ['Date', 'Person', 'Task', 'ID', 'Brand', 'Topic', 'Type', 'Qty', 'Source', 'Start status', 'Status now', 'Added', 'Updated', 'Planned ETA', 'ETA now'];
function dayPlanSheet_() {
  const ss = accessBook_(); let sh = ss.getSheetByName('Day plans');
  if (!sh) { sh = ss.insertSheet('Day plans'); sh.appendRow(DAYPLAN_HEAD); sh.setFrozenRows(1); }
  else if (String(sh.getRange(1, 14).getValue()) !== 'Planned ETA') sh.getRange(1, 14, 1, 2).setValues([['Planned ETA', 'ETA now']]); // tabs made before ETAs were kept
  return sh;
}
function dvd_(v) { return v instanceof Date ? Utilities.formatDate(v, IST, 'yyyy-MM-dd') : String(v == null ? '' : v).replace(/^'/, ''); }
function inDay_(t, today) { return t.open && ((t.eta && t.eta <= today) || t.stage === 'WIP' || t.stage === 'Changes requested'); }
function dayRows_(sh, day) {
  const last = sh.getLastRow(); if (last < 2) return { first: 0, rows: [] };
  const n = Math.min(last - 1, 4000), start = last - n + 1, v = sh.getRange(start, 1, n, DAYPLAN_HEAD.length).getValues();
  const out = []; let first = 0;
  v.forEach(function (r, i) { const d = r[0] instanceof Date ? Utilities.formatDate(r[0], IST, 'yyyy-MM-dd') : String(r[0]); if (d === day) { if (!first) first = start + i; out.push(r); } });
  return { first: first, rows: out };
}
function dayPlanTick_(day, mins) {
  if (mins < 10 * 60) return { ok: true, waiting: true };
  const t = tasksNow_(), sh = dayPlanSheet_(), cur = dayRows_(sh, day), now = new Date();
  const have = {}; cur.rows.forEach(function (r) { have[String(r[1]) + '|' + String(r[2])] = 1; });
  const byUid = {}; t.tasks.forEach(function (x) { byUid[x.uid] = x; });
  const label = cur.rows.length ? 'During the day' : 'Morning plan', add = [];
  t.tasks.forEach(function (x) { if (!inDay_(x, day)) return; x.list.forEach(function (p) { const k = p + '|' + x.uid; if (have[k]) return; have[k] = 1;
    add.push(["'" + day, p, x.uid, x.id, x.brand, String(x.topic || '').slice(0, 120), x.type, x.qty || 1, x.source === 'Paid' ? 'External' : 'Internal', x.stage, x.stage, label, now, "'" + (x.eta || ''), "'" + (x.eta || '')]); }); });
  // current status of everything planned today (one write for the day's block)
  if (cur.first && cur.rows.length) {
    const upd = cur.rows.map(function (r) { const x = byUid[String(r[2])]; return [!x ? 'Removed from the sheet' : x.list.indexOf(String(r[1])) < 0 ? 'Reassigned' : x.stage]; });
    if (upd.some(function (u, i) { return String(cur.rows[i][10]) !== u[0]; })) sh.getRange(cur.first, 11, upd.length, 1).setValues(upd);
    // the ETA now: a task whose ETA was moved to a later day has shifted out of this day's plan
    const etas = cur.rows.map(function (r) { const x = byUid[String(r[2])]; return [x ? "'" + (x.eta || '') : "'" + dvd_(r[14])]; });
    if (etas.some(function (u, i) { return u[0].slice(1) !== dvd_(cur.rows[i][14]); })) sh.getRange(cur.first, 15, etas.length, 1).setValues(etas);
  }
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, DAYPLAN_HEAD.length).setValues(add);
  return { ok: true, added: add.length };
}
// A day's plan. Everyone sees their own; the owner, Admins and people allowed to see others' work see everyone's.
function dayPlanGet_(user, b) {
  if (!hasAccessBook_()) return { ok: false, error: 'not set up' };
  const today = Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd');
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : today;
  const mins = Number(Utilities.formatDate(new Date(), IST, 'H')) * 60 + Number(Utilities.formatDate(new Date(), IST, 'mm'));
  const sh = dayPlanSheet_();
  let cur = dayRows_(sh, day);
  if (day === today && !cur.rows.length && mins >= 10 * 60) { const lock = LockService.getScriptLock(); if (lock.tryLock(15000)) { try { dayPlanTick_(day, mins); } finally { lock.releaseLock(); } cur = dayRows_(sh, day); } }
  const p = permsOf_(user), all = isAdminUser_(user) || (p.load && p.scope !== 'own');
  let mine = null; if (!all) { const te = teamEntryOf_(user); if (te) mine = te.name; else { const t = tasksNow_(); const m = t.resolve(user.name || ''); mine = m ? m.name : String(user.name || ''); } }
  const rows = cur.rows.filter(function (r) { return all || String(r[1]) === mine; }).map(function (r) { return { person: String(r[1]), uid: String(r[2]), id: String(r[3]), brand: String(r[4]), topic: String(r[5]), type: String(r[6]), qty: Number(r[7]) || 1, cls: String(r[8]), start: String(r[9]), now: String(r[10]), added: String(r[11]), etaPlan: dvd_(r[13]), etaNow: dvd_(r[14]) }; });
  const days = {}; const last = sh.getLastRow();
  if (last > 1) { const n = Math.min(last - 1, 4000); sh.getRange(last - n + 1, 1, n, 1).getValues().forEach(function (r) { const d = r[0] instanceof Date ? Utilities.formatDate(r[0], IST, 'yyyy-MM-dd') : String(r[0]); if (/^\d{4}-/.test(d)) days[d] = 1; }); }
  return { ok: true, date: day, today: today, startsAt: '10:00', waiting: day === today && mins < 10 * 60, rows: rows, days: Object.keys(days).sort().reverse().slice(0, 60), all: all };
}

/* ================= Brand packages =================
 * A brand buys a package of creatives (e.g. 5 AI UGC, 2 AI Catalogue, 3 Static). Kept in the "Packages" tab of the
 * access book. Delivered and remaining quantities are worked out by the dashboard from completed (DONE) tasks of that
 * brand and creative type, from the purchase date, filling the oldest open package first. Owner only by default; the
 * owner grants view or edit per person. */
const PKG_HEAD = ['ID', 'Brand', 'Purchased on', 'Amount (incl. tax)', 'Count from', 'Items', 'Total creatives', 'Notes', 'Status', 'Created by', 'Created', 'Updated by', 'Updated', 'Deleted', 'Package type', 'Ends on', 'Based on'];
function pkgSheet_() { const ss = accessBook_(); let sh = ss.getSheetByName('Packages'); if (!sh) { sh = ss.insertSheet('Packages'); sh.appendRow(PKG_HEAD); sh.setFrozenRows(1); } else if (String(sh.getRange(1, 15).getValue()) !== 'Package type') sh.getRange(1, 15, 1, 3).setValues([['Package type', 'Ends on', 'Based on']]); return sh; }
function pkgAll_() {
  const sh = pkgSheet_(), last = sh.getLastRow(); if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, PKG_HEAD.length).getValues().map(function (v, i) {
    let items = []; try { items = JSON.parse(String(v[5] || '[]')); } catch (e) { items = []; }
    return { row: i + 2, id: String(v[0]), brand: String(v[1]), date: v[2] instanceof Date ? Utilities.formatDate(v[2], IST, 'yyyy-MM-dd') : String(v[2]), amount: Number(v[3]) || 0, from: String(v[4] || 'Both'), items: items, total: Number(v[6]) || 0, notes: String(v[7] || ''), status: String(v[8] || 'Active'), createdBy: String(v[9]), created: iso_(v[10]), updatedBy: String(v[11]), updated: iso_(v[12]), deleted: v[13] === true || String(v[13]) === 'TRUE', kind: ['Monthly', 'Custom'].indexOf(String(v[14])) >= 0 ? String(v[14]) : 'Fixed', end: dvd_(v[15]), basis: String(v[16]) === 'amount' ? 'amount' : 'creatives' };
  }).filter(function (x) { return x.id && !x.deleted; });
}
function pkgList_() { if (!hasAccessBook_()) return { ok: false, error: 'not set up' }; return { ok: true, packages: pkgAll_().map(function (x) { const o = Object.assign({}, x); delete o.row; delete o.deleted; return o; }) }; }
function pkgInput_(b) {
  const p = b.pkg || {}, brand = clean_(p.brand).slice(0, 80);
  if (!brand || !plain_(brand)) return { error: 'Choose or type a brand.' };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(p.date || '')) ? String(p.date) : '';
  if (!date) return { error: 'Add the purchase date.' };
  // Fixed package: creatives per type. Monthly plan: creatives per type each month, billed monthly from the start date
  // (optional end date). Custom: a number of creatives, or an amount (budget) spent at a rate per creative type.
  const kind = ['Monthly', 'Custom'].indexOf(String(p.kind)) >= 0 ? String(p.kind) : 'Fixed';
  const basis = (kind === 'Custom' || kind === 'Monthly') && p.basis === 'amount' ? 'amount' : 'creatives'; // amount = a budget spent at the price list (or the package's own rates)
  const items = (Array.isArray(p.items) ? p.items : []).slice(0, 30).map(function (it) { return { type: clean_(it && it.type).slice(0, 60), qty: Math.max(0, Math.min(10000, Math.round(Number(it && it.qty) || 0))), rate: Math.max(0, Math.min(10000000, Math.round((Number(it && it.rate) || 0) * 100) / 100)) }; })
    .filter(function (it) { return it.type && plain_(it.type) && (basis === 'amount' ? it.rate > 0 : it.qty > 0); })
    .map(function (it) { return basis === 'amount' ? { type: it.type, rate: it.rate } : { type: it.type, qty: it.qty }; });
  if (!items.length && basis !== 'amount') return { error: 'Add at least one creative type with a quantity.' };
  const amount = Math.max(0, Math.round((Number(p.amount) || 0) * 100) / 100);
  if (basis === 'amount' && !amount) return { error: 'Add the package amount.' };
  if (kind === 'Monthly' && !amount) return { error: 'Add the monthly amount.' };
  const end = kind === 'Monthly' && /^\d{4}-\d{2}-\d{2}$/.test(String(p.end || '')) ? String(p.end) : '';
  if (end && end < date) return { error: 'The end date is before the start date.' };
  return { brand: brand, date: date, amount: amount, from: ['Both', 'External', 'Internal'].indexOf(p.from) >= 0 ? p.from : 'Both', items: items, total: items.reduce(function (a, it) { return a + (it.qty || 0); }, 0), notes: clean_(p.notes).slice(0, 500), status: p.status === 'Closed' ? 'Closed' : 'Active', kind: kind, end: end, basis: basis };
}
/* Pricing: one price per creative type, in ₹ excluding GST, and the GST rate (18% unless changed). Kept in the
   "Pricing" tab of the access spreadsheet; every change is in the activity log. */
const PRICE_HEAD = ['Creative type', 'Price (₹, excl. GST)', 'Updated by', 'Updated'];
function pricingSheet_() { const ss = accessBook_(); let sh = ss.getSheetByName('Pricing'); if (!sh) { sh = ss.insertSheet('Pricing'); sh.appendRow(PRICE_HEAD); sh.setFrozenRows(1); } return sh; }
function gstRate_() { const v = Number(PropertiesService.getScriptProperties().getProperty('GST_RATE')); return isFinite(v) && v >= 0 && v <= 50 && PropertiesService.getScriptProperties().getProperty('GST_RATE') !== null ? v : 18; }
function pricingGet_() {
  if (!hasAccessBook_()) return { ok: false, error: 'not set up' };
  const sh = pricingSheet_(), last = sh.getLastRow();
  const prices = last < 2 ? [] : sh.getRange(2, 1, last - 1, 4).getValues().filter(function (r) { return clean_(r[0]); }).map(function (r) { return { type: clean_(r[0]), price: Number(r[1]) || 0, updatedBy: String(r[2] || ''), updated: iso_(r[3]) }; });
  return { ok: true, gst: gstRate_(), prices: prices };
}
function pricingSave_(b, u) {
  const before = pricingGet_(), old = {}; (before.prices || []).forEach(function (p) { old[p.type.toLowerCase()] = p; });
  const seen = {}, rows = [], changes = [], now = new Date();
  (Array.isArray(b.prices) ? b.prices : []).slice(0, 300).forEach(function (p) {
    const t = clean_(p && p.type).slice(0, 60), price = Math.round(Math.max(0, Math.min(10000000, Number(p && p.price) || 0)) * 100) / 100, k = t.toLowerCase();
    if (!t || !plain_(t) || seen[k]) return; seen[k] = 1;
    const o = old[k], same = o && o.price === price;
    rows.push([safe_(t), price, same ? o.updatedBy : u.email, same && o.updated ? new Date(o.updated) : now]);
    if (!same) changes.push({ action: 'Price changed', sheet: 'Pricing', record: t, field: 'Price (excl. GST)', before: o ? '₹' + o.price : '(none)', after: '₹' + price });
  });
  Object.keys(old).forEach(function (k) { if (!seen[k]) changes.push({ action: 'Price removed', sheet: 'Pricing', record: old[k].type, field: 'Price (excl. GST)', before: '₹' + old[k].price, after: '(none)' }); });
  const sh = pricingSheet_(), last = sh.getLastRow(); if (last > 1) sh.getRange(2, 1, last - 1, 4).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, 4).setValues(rows);
  if (b.gst != null) { const g = Math.round(Number(b.gst) * 100) / 100; if (!(g >= 0 && g <= 50)) return { ok: false, error: 'GST must be between 0 and 50%.' }; if (g !== before.gst) { PropertiesService.getScriptProperties().setProperty('GST_RATE', String(g)); changes.push({ action: 'GST rate changed', sheet: 'Pricing', record: 'GST', field: 'Rate', before: before.gst + '%', after: g + '%' }); } }
  return Object.assign(pricingGet_(), { changes: changes });
}
function pkgSave_(b, u) {
  const x = pkgInput_(b); if (x.error) return { ok: false, error: x.error };
  const sh = pkgSheet_(), now = new Date(), vals = function (id, createdBy, created) { return [id, safe_(x.brand), "'" + x.date, x.amount, x.from, JSON.stringify(x.items), x.total, safe_(x.notes), x.status, createdBy, created, u.email, now, false, x.kind, x.end ? "'" + x.end : '', x.basis]; };
  const desc = x.brand + ' (' + (x.kind === 'Monthly' ? 'monthly plan' : x.kind === 'Custom' ? 'custom package' : 'fixed package') + '): ' + (x.basis === 'amount' ? 'budget ₹' + x.amount + ' excl. GST' + (x.kind === 'Monthly' ? ' a month' : '') + ', ' + (x.items.length ? 'own rates: ' + x.items.map(function (it) { return it.type + ' ₹' + it.rate; }).join(', ') + ', others at the price list' : 'creatives at the price list') : x.total + ' creatives' + (x.kind === 'Monthly' ? ' a month' : '') + ' (' + x.items.map(function (it) { return it.qty + ' ' + it.type; }).join(', ') + '), ₹' + x.amount + ' excl. GST' + (x.kind === 'Monthly' ? ' a month' : '')) + ', from ' + x.date + (x.end ? ' to ' + x.end : '');
  // A brand that already has orders: the person confirms this is a new (repeat) order, so an existing order is not
  // entered twice by mistake. Order numbers (1st, 2nd, 3rd…) follow from the purchase dates.
  const bkey = function (t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }; // brands match whatever the spacing
  const prior = pkgAll_().filter(function (p) { return bkey(p.brand) === bkey(x.brand) && p.id !== String(b.id || ''); });
  const curBrand = b.id ? (pkgAll_().filter(function (p) { return p.id === String(b.id); })[0] || {}).brand : '';
  if (prior.length && !b.repeatOk && (!b.id || bkey(curBrand) !== bkey(x.brand))) {
    const last = prior.slice().sort(function (a, c) { return String(c.date).localeCompare(String(a.date)); })[0];
    return { ok: false, error: 'repeat', orders: prior.length, latest: { id: last.id, date: last.date, total: last.total } };
  }
  if (!b.id) {
    const id = 'P' + Utilities.formatDate(now, IST, 'yyMMdd') + '-' + Utilities.getUuid().slice(0, 4);
    sh.appendRow(vals(id, u.email, now));
    return { ok: true, id: id, changes: [{ action: 'Package added', sheet: 'Packages', record: x.brand, field: 'Package', after: desc }] };
  }
  const cur = pkgAll_().filter(function (p) { return p.id === String(b.id); })[0];
  if (!cur) return { ok: false, error: 'This package no longer exists.' };
  sh.getRange(cur.row, 1, 1, PKG_HEAD.length).setValues([vals(cur.id, cur.createdBy, cur.created ? new Date(cur.created) : now)]);
  return { ok: true, id: cur.id, changes: [{ action: 'Package changed', sheet: 'Packages', record: x.brand, field: 'Package', before: cur.brand + ': ' + cur.total + ' creatives, ₹' + cur.amount + (cur.status === 'Closed' ? ' (closed)' : ''), after: desc + (x.status === 'Closed' ? ' (closed)' : '') }] };
}
function pkgDelete_(b, u) {
  const cur = pkgAll_().filter(function (p) { return p.id === String(b.id); })[0];
  if (!cur) return { ok: false, error: 'This package no longer exists.' };
  pkgSheet_().getRange(cur.row, 12, 1, 3).setValues([[u.email, new Date(), true]]);
  return { ok: true, changes: [{ action: 'Package deleted', sheet: 'Packages', record: cur.brand, field: 'Package', before: cur.total + ' creatives, ₹' + cur.amount }] };
}

/* Daily snapshots (IST), kept in the History tab: the numbers that have no history in the sheets themselves. */
const HIST_HEAD = ['Date', 'Open', 'Overdue', 'Due today', 'Under review', 'Unassigned', 'Awaiting brief', 'Delivered this month'];
function histSheet_() { const ss = accessBook_(); let sh = ss.getSheetByName('History'); if (!sh) { sh = ss.insertSheet('History'); sh.appendRow(HIST_HEAD); sh.setFrozenRows(1); } return sh; }
function snapshot_(day) {
  try {
    const t = tasksNow_().tasks, open = t.filter(function (r) { return r.open; }), m = day.slice(0, 7);
    const sum = function (rs) { return rs.reduce(function (a, r) { return a + (r.qty || 1); }, 0); };
    const row = ["'" + day, open.length, open.filter(function (r) { return r.eta && r.eta < day; }).length, open.filter(function (r) { return r.eta === day; }).length,
      t.filter(function (r) { return r.shared; }).length, open.filter(function (r) { return !r.designers; }).length, t.filter(function (r) { return r.awaiting; }).length,
      sum(t.filter(function (r) { return r.done && r.month === m; }))];
    const sh = histSheet_(), last = sh.getLastRow();
    const days = last > 1 ? sh.getRange(2, 1, last - 1, 1).getDisplayValues().map(function (x) { return x[0]; }) : [];
    const at = days.indexOf(day);
    if (at >= 0) sh.getRange(at + 2, 1, 1, row.length).setValues([row]); else sh.appendRow(row);
  } catch (err) { console.error('snapshot: ' + err); }
}
function history_() {
  if (!hasAccessBook_()) return [];
  const sh = accessBook_().getSheetByName('History'); if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getRange(Math.max(2, sh.getLastRow() - 119), 1, Math.min(120, sh.getLastRow() - 1), HIST_HEAD.length).getDisplayValues();
  return v.map(function (r) { return { date: r[0], open: +r[1], overdue: +r[2], today: +r[3], review: +r[4], unassigned: +r[5], awaiting: +r[6], deliveredMonth: +r[7] }; });
}
function saveSettings_(b, u) {
  const cur = settings_(), next = Object.assign({}, cur), changes = [];
  ['morning', 'evening'].forEach(function (k) { if (b[k] != null) { if (hhmm_(b[k]) == null) throw new Error('Times look like 10:00'); next[k] = String(b[k]); } });
  if (b.email != null) next.email = !!b.email;
  if (b.presence != null) next.presence = !!b.presence;
  if (b.alarms != null) { const before = JSON.stringify(Object.assign({}, ALARM_DEFAULTS, cur.alarms || {})); next.alarms = alarmsClean_(b.alarms, Object.assign({}, ALARM_DEFAULTS, cur.alarms || {})); if (JSON.stringify(next.alarms) !== before) changes.push({ action: 'Settings changed', record: 'Delivery alarms', field: 'alarms', before: before, after: JSON.stringify(next.alarms) }); }
  if (b.model != null) { if (!ASSIST_MODELS[b.model]) throw new Error('Unknown assistant model'); next.model = b.model; }
  if (b.chat != null) {
    const c = String(b.chat).trim();
    if (c && !/^https:\/\/chat\.googleapis\.com\/v1\/spaces\/[^\s]+$/.test(c)) throw new Error('Paste a Google Chat webhook link (it starts with https://chat.googleapis.com/v1/spaces/)');
    next.chat = c;
  }
  ['morning', 'evening', 'email', 'presence', 'model'].forEach(function (k) { if (String(cur[k]) !== String(next[k])) changes.push({ action: 'Settings changed', record: k === 'model' ? 'Fasty' : 'Reminders', field: k, before: String(cur[k]), after: String(next[k]) }); });
  if (cur.chat !== next.chat) changes.push({ action: 'Settings changed', record: 'Reminders', field: 'Google Chat', before: cur.chat ? 'set' : 'off', after: next.chat ? 'set' : 'off' });
  PropertiesService.getScriptProperties().setProperty('SETTINGS', JSON.stringify({ morning: next.morning, evening: next.evening, email: next.email, presence: next.presence, chat: next.chat, model: next.model, alarms: next.alarms }));
  return { ok: true, settings: Object.assign({}, next, { chat: next.chat ? 'set' : '' }), changes: changes };
}
/* Google Chat: one message to the team space at the briefing times (arrives as a phone notification in the Chat app). */
function postChat_(kind, url) {
  try {
    const t = tasksNow_(), today = Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd'), tm = Utilities.formatDate(new Date(Date.now() + 864e5), IST, 'yyyy-MM-dd');
    const open = t.tasks.filter(function (r) { return r.open; });
    const n = { overdue: open.filter(function (r) { return r.eta && r.eta < today; }).length, today: open.filter(function (r) { return r.eta === today; }).length, unassigned: open.filter(function (r) { return !r.list.length; }).length, delivered: t.tasks.filter(function (r) { return r.stage === 'Delivered' && r.ddate === today; }).length, tomorrow: open.filter(function (r) { return r.eta === tm; }).length };
    const text = kind === 'morning'
      ? '*Morning briefing* · ' + n.overdue + ' overdue, ' + n.today + ' due today, ' + n.unassigned + ' unassigned. Review today\'s tasks and priorities: ' + CONFIG.access.dashboardUrl
      : '*Evening wrap-up* · ' + n.delivered + ' delivered today, ' + n.overdue + ' overdue, ' + n.tomorrow + ' due tomorrow: ' + CONFIG.access.dashboardUrl;
    UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json; charset=UTF-8', payload: JSON.stringify({ text: text }), muteHttpExceptions: true });
  } catch (err) { console.error('chat: ' + err); }
}

/* ================= Helpers ================= */

/* Brand tabs in the paid workbook (Dec 2026). Config.gs is never replaced by auto-update, so a tab added to the
   paid sheet would stay invisible until someone edits Config.gs by hand. Each tab listed here (or in CONFIG.brandTabs)
   is read from the same workbook as the main paid source, unless Config.gs already gives it a real link. Read-only:
   nothing in the sheet is added, renamed or moved. A tab that does not exist shows as a sync note, never an error. */
const BRAND_TABS_ = ['Itel-27'];
function brandTabs_() {
  const src = CONFIG.sources || {}, paid = src.paid;
  if (!paid || /^PASTE_/.test(String(paid.sheet || ''))) return;
  (CONFIG.brandTabs || BRAND_TABS_).forEach(function (tab) {
    let key = null;
    Object.keys(src).forEach(function (k) { if (String(src[k].tab || '').toLowerCase() === String(tab).toLowerCase() && kindOf_(k) === 'paid') key = k; });
    if (key && !/^PASTE_/.test(String(src[key].sheet || ''))) return;
    if (!key) key = 'paid' + String(tab).replace(/[^A-Za-z0-9]/g, '');
    src[key] = Object.assign({}, src[key] || {}, { sheet: paid.sheet, tab: tab, kind: 'paid', optional: true });
  });
  // Tabs picked in a bulk project's Setup (any Google Sheet the script account can open), read like the tabs above.
  projectTabs_().forEach(function (t) {
    if (Object.keys(src).some(function (k) { return kindOf_(k) === 'paid' && String(src[k].tab || '').toLowerCase() === t.tab.toLowerCase() && sheetIdOr_(src[k].sheet) === t.id; })) return;
    if (!src[t.key]) src[t.key] = { sheet: t.id, tab: t.tab, kind: 'paid', optional: true };
  });
}
/** Run from the editor (once per brand tab): tidies a brand tab such as Itel-27 so people and the dashboard read it
 * the same way. It only sets formatting, dropdowns and a filter; no column, tab or value is added, moved or renamed.
 * Header frozen, a filter on the filled rows, dates shown as 4-Jan-2027, Week as a dropdown, and the creative types
 * already used in the tab added to the Creative Type dropdown (the existing options are kept). */
function formatBrandTab(tabName) {
  tabName = tabName || BRAND_TABS_[0];
  const s = CONFIG.sources.paid; const sh = SpreadsheetApp.openById(sheetId_(s.sheet)).getSheetByName(tabName);
  if (!sh) throw new Error('Tab "' + tabName + '" not found');
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(function (h) { return String(h).trim().toLowerCase(); });
  const col = function (n) { return head.indexOf(n) + 1; };
  const last = Math.max(2, sh.getRange('A:A').getDisplayValues().filter(function (r) { return r[0]; }).length);
  const rows = sh.getMaxRows() - 1, done = [];
  /* A tab turned into a Sheets table has typed columns whose type, format and dropdown only the table controls:
     those steps are skipped (the table already has its own filter and dropdowns) instead of stopping the run. */
  const step = function (label, fn) { try { fn(); } catch (e) { done.push(label + ' skipped (' + String(e.message || e).replace(/^Exception: /, '') + ')'); } };
  sh.setFrozenRows(1); done.push('header row frozen');
  const width = head.filter(String).length;
  step('filter', function () { if (!sh.getFilter()) { sh.getRange(1, 1, last, width).createFilter(); done.push('filter on A1:' + sh.getRange(1, width).getA1Notation().replace(/\d+/, '') + last); } });
  ['content eta', 'design eta', 'delivery date'].forEach(function (n) { const c = col(n); if (c) step(n + ' date format', function () { sh.getRange(2, c, rows, 1).setNumberFormat('d-mmm-yyyy'); done.push(n + ' as dates'); }); });
  const wk = col('week'); if (wk) step('Week dropdown', function () { if (sh.getRange(2, wk).getDataValidation()) return; /* keeps a Week dropdown the owner already made */ sh.getRange(2, wk, rows, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['Week 1', 'Week 2', 'Week 3', 'Week 4', 'Week 5', 'Week 6', 'Week 7', 'Week 8'], true).setAllowInvalid(true).build()); done.push('Week dropdown'); });
  const ty = col('creative type');
  if (ty) step('Creative Type dropdown', function () {
    const r = sh.getRange(2, ty), dv = r.getDataValidation(); let opts = [];
    if (dv && dv.getCriteriaType() === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) opts = dv.getCriteriaValues()[0].slice();
    sh.getRange(2, ty, last - 1, 1).getDisplayValues().forEach(function (v) { const t = String(v[0]).trim(); if (t && opts.indexOf(t) < 0) opts.push(t); });
    sh.getRange(2, ty, rows, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(opts, true).setAllowInvalid(true).build()); done.push('Creative Type dropdown (' + opts.length + ' options)');
  });
  Logger.log(tabName + ': ' + done.join('; '));
  return done;
}
/** Run from the editor after adding rows to a brand tab such as Itel-27. Fills only EMPTY cells, never changes a
 * filled one, so the dashboard reads every row the same way:
 *   Brand           <- the brand in the tab name (Itel-27 -> Itel)
 *   Design ETA      <- Delivery Date (the planned date; change it per row when a delivery moves)
 *   Design Status (OUR) / (CLIENT)   <- TBP
 *   Content Status (OUR) / (CLIENT)  <- DONE for Static (no script needed), TBP for every other type
 * The changes are written to the activity log. Pass preview=true to only log what it would fill. */
function fillBrandTab(tabName, preview) {
  tabName = tabName || BRAND_TABS_[0];
  const sh = SpreadsheetApp.openById(sheetId_(CONFIG.sources.paid.sheet)).getSheetByName(tabName);
  if (!sh) throw new Error('Tab "' + tabName + '" not found');
  const v = sh.getDataRange().getDisplayValues(), head = v[0].map(function (h) { return String(h).trim().toLowerCase(); });
  const c = function (n) { return head.indexOf(n); };
  const C = { brand: c('brand'), eta: c('design eta'), del: c('delivery date'), type: c('creative type'), dso: c('design status (our)'), dsc: c('design status (client)'), cso: c('content status (our)'), csc: c('content status (client)') };
  const brand = tabName.replace(/[-_ ]*\d{2,4}$/, '').trim(), fills = {}; let n = 0;
  const put = function (r, ci, val) { if (ci < 0 || !val || String(v[r][ci]).trim() !== '') return; (fills[ci] = fills[ci] || []).push([r, val]); n++; };
  for (let r = 1; r < v.length; r++) {
    if (!String(v[r][0]).trim() || !String(v[r][C.type] || '').trim()) continue; // only rows with an ID and a creative type
    const stat = /static/i.test(v[r][C.type]);
    put(r, C.brand, brand); if (C.del >= 0) put(r, C.eta, v[r][C.del]);
    put(r, C.dso, 'TBP'); put(r, C.dsc, 'TBP'); put(r, C.cso, stat ? 'DONE' : 'TBP'); put(r, C.csc, stat ? 'DONE' : 'TBP');
  }
  const summary = Object.keys(fills).map(function (ci) { return v[0][ci] + ': ' + fills[ci].length; }).join(', ');
  if (!preview) {
    Object.keys(fills).forEach(function (ci) { fills[ci].forEach(function (f) { sh.getRange(f[0] + 1, Number(ci) + 1).setValue(f[1]); }); });
    if (n) audit_([{ who: 'Editor run', role: 'System', action: 'Brand tab filled', sheet: 'Design Requirements (PAID)', tab: tabName, details: 'Empty cells filled: ' + summary }]);
    try { CacheService.getScriptCache().remove('data'); } catch (e) { /* the next sync picks it up */ }
  }
  Logger.log((preview ? 'Would fill ' : 'Filled ') + n + ' empty cells in ' + tabName + (summary ? ' (' + summary + ')' : ''));
  return n;
}
/* Source key for a sheet + tab picked in Setup. The page computes the same key (bulk/core.js projKey). */
function projKey_(id, tab) { return 'paid' + String(tab).replace(/[^A-Za-z0-9]/g, '').slice(0, 24) + 'X' + String(id).replace(/[^A-Za-z0-9]/g, '').slice(0, 6); }
function sheetIdOr_(link) { const m = String(link || '').match(/\/d\/([a-zA-Z0-9_-]{20,})/) || String(link || '').match(/^([a-zA-Z0-9_-]{20,})$/); return m ? m[1] : ''; }
function projectTabs_() {
  const C = CacheService.getScriptCache(), hit = C.get('projtabs');
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* read again */ } }
  let out = [];
  try {
    if (hasAccessBook_()) {
      const sh = accessBook_().getSheetByName('Bulk projects');
      if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 10).getValues().forEach(function (r) {
        if (String(r[9]) === 'TRUE' || r[9] === true) return;
        let c = {}; try { c = JSON.parse(r[4] || '{}'); } catch (e) { return; }
        const s = c.sheet || {}; if (/^[A-Za-z0-9_-]{20,}$/.test(String(s.id || '')) && s.tab) out.push({ id: String(s.id), tab: String(s.tab), key: projKey_(s.id, s.tab) });
      });
    }
  } catch (e) { out = []; }
  try { C.put('projtabs', JSON.stringify(out), 600); } catch (e) { /* only a speed-up */ }
  return out;
}
/* Setup: the tabs of a Google Sheet, so an admin can pick the one that holds a brand's requests. */
function bulkSheetTabs_(body) {
  const id = sheetIdOr_(String(body.url || '').trim());
  if (!id) return { ok: false, error: 'Paste the link of a Google Sheet' };
  let ss; try { ss = SpreadsheetApp.openById(id); } catch (e) { return { ok: false, error: 'This sheet cannot be opened. Share it (Viewer is enough) with the account that runs Tracker.' }; }
  const tabs = ss.getSheets().filter(function (sh) { return !sh.isSheetHidden(); }).map(function (sh) {
    const n = Math.max(0, sh.getLastRow() - 1), head = sh.getLastColumn() ? sh.getRange(1, 1, 1, Math.min(sh.getLastColumn(), 40)).getDisplayValues()[0].join('|').toLowerCase() : '';
    return { name: sh.getName(), rows: n, fits: /eta/.test(head) && /type/.test(head) };
  });
  return { ok: true, id: id, title: ss.getName(), tabs: tabs };
}

function sheetId_(link) {
  if (/^PASTE_/.test(String(link || ''))) throw new Error('Paste the sheet link into CONFIG at the top of the script (still says ' + link + ').');
  const m = String(link || '').match(/\/d\/([a-zA-Z0-9_-]{20,})/) || String(link || '').match(/^([a-zA-Z0-9_-]{20,})$/);
  if (!m) throw new Error('Paste the sheet link into CONFIG at the top of the script (found "' + link + '").');
  return m[1];
}
function openTab_(s) {
  const ss = SpreadsheetApp.openById(sheetId_(s.sheet));
  const sheet = s.tab ? ss.getSheetByName(s.tab) : ss.getSheets()[0];
  if (!sheet) throw new Error('Tab "' + s.tab + '" not found in ' + ss.getName());
  return sheet;
}
function clean_(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
function today_() { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function version_() { return PropertiesService.getScriptProperties().getProperty('DATA_VER') || '0'; }
function bumpVersion_() { PropertiesService.getScriptProperties().setProperty('DATA_VER', String(Date.now())); try { CacheService.getScriptCache().remove('livever'); } catch (err) {} }

/*
 * The data version open dashboards poll every 30 seconds. It moves when:
 *  - someone edits a sheet (the edit triggers installed by setup), or
 *  - Google Drive's "last modified" time of any source sheet changes, which also covers edits by
 *    other scripts, forms and integrations that edit triggers never see.
 * Checked at most every 10 seconds, however many dashboards are open.
 */
function liveVersion_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('livever');
  if (hit) return hit;
  let v = Number(version_()) || 0;
  const seen = {};
  Object.keys(CONFIG.sources).forEach(function (name) {
    let id;
    try { id = sheetId_(CONFIG.sources[name].sheet); } catch (err) { return; }
    if (seen[id]) return; seen[id] = true;
    try { v = Math.max(v, DriveApp.getFileById(id).getLastUpdated().getTime()); } catch (err) { /* without Drive access, edit triggers still work */ }
  });
  const s = String(v);
  cache.put('livever', s, 10);
  return s;
}
function driveCheckWorks_() {
  try { DriveApp.getFileById(sheetId_(CONFIG.sources[Object.keys(CONFIG.sources)[0]].sheet)).getLastUpdated(); return true; } catch (err) { return false; }
}

function checkKey_(k) {
  const key = PropertiesService.getScriptProperties().getProperty('API_KEY');
  return !!key && typeof k === 'string' && k === key;
}

function json_(o) { return text_(JSON.stringify(o)); }
function text_(s) { return ContentService.createTextOutput(s).setMimeType(ContentService.MimeType.JSON); }

const CHUNK = 90000;
function writeCache_(cache, body, ver) {
  try {
    const parts = {}; const n = Math.ceil(body.length / CHUNK);
    for (let i = 0; i < n; i++) parts['d' + i] = body.slice(i * CHUNK, (i + 1) * CHUNK);
    parts.meta = n + '|' + ver + '|' + Date.now();
    cache.putAll(parts, CONFIG.cacheSeconds);
  } catch (err) { /* the cache is only a speed-up */ }
}
function readCache_(cache, ver, maxAge) {
  const meta = String(cache.get('meta') || '').split('|');
  const n = Number(meta[0] || 0);
  if (!n || meta[1] !== String(ver)) return null;
  if (maxAge && (!meta[2] || Date.now() - Number(meta[2]) > maxAge * 1000)) return null;
  const keys = []; for (let i = 0; i < n; i++) keys.push('d' + i);
  const got = cache.getAll(keys);
  let s = ''; for (let i = 0; i < n; i++) { if (got['d' + i] == null) return null; s += got['d' + i]; }
  return s;
}
function clearCache_() { try { CacheService.getScriptCache().remove('meta'); } catch (err) {} }

/** Run from the editor to check every source opens. */
function testRead() {
  const o = readAll_();
  Object.keys(o.sources).forEach(function (k) {
    const s = o.sources[k];
    Logger.log(k + ': ' + (s.error ? 'ERROR ' + s.error : s.rows.length + ' rows from "' + s.file + '" / ' + s.tab));
  });
}

/* ================= Bulk deliveries (bulk/ page) =================
   Added for the Bulk deliveries view. Nothing above is changed by it: it reads tasks through the normal `data` action,
   updates them through `updateTask`, and keeps its own records only in the dashboard's own sheet (tab "Bulk projects").
   New requests are added as rows to the newest External (paid) tab, using the columns that already exist. */
const BULK_HEAD = ['Project ID', 'Brand', 'From', 'To', 'Config', 'Created by', 'Created on', 'Updated by', 'Updated on', 'Deleted'];
function bulkPage_() {
  const C = CacheService.getScriptCache(); let html = C.get('bulkpage') || '';
  if (!html || !C.get('bulkpage-fresh')) {
    try { const r = UrlFetchApp.fetch(PAGES_URL + 'bulk/index.html?t=' + Date.now(), { muteHttpExceptions: true }); if (r.getResponseCode() === 200) { html = r.getContentText(); try { C.put('bulkpage', html, 21600); C.put('bulkpage-fresh', '1', 300); } catch (e) { /* fetched each visit */ } } } catch (e) { /* keep the stored copy */ }
  }
  if (!html) return HtmlService.createHtmlOutput('<p style="font:16px sans-serif;padding:40px">Bulk deliveries could not be loaded from GitHub Pages. Reload in a minute.</p>');
  let url = ''; try { url = ScriptApp.getService().getUrl(); } catch (e) { url = ''; }
  html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '')
    .replace(/<head>/i, '<head><base href="' + PAGES_URL + 'bulk/" target="_top"><script>window.CO_GAS=1;window.CO_GAS_URL=' + JSON.stringify(url) + ';</script>');
  const out = HtmlService.createHtmlOutput(html).setTitle('Bulk deliveries · Creative Ops Tracker').addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
  try { out.setFaviconUrl(PAGES_URL + 'assets/favicon.png'); } catch (e) { /* optional */ }
  return out;
}
function bulkSheet_() {
  const ss = accessBook_(); let sh = ss.getSheetByName('Bulk projects');
  if (!sh) { sh = ss.insertSheet('Bulk projects'); sh.appendRow(BULK_HEAD); sh.setFrozenRows(1); }
  return sh;
}
function bulkList_() {
  if (!hasAccessBook_()) return [];
  const sh = bulkSheet_(); if (sh.getLastRow() < 2) return [];
  const d = function (v) { return v instanceof Date ? Utilities.formatDate(v, IST, 'yyyy-MM-dd') : clean_(v); };
  return sh.getRange(2, 1, sh.getLastRow() - 1, BULK_HEAD.length).getValues()
    .filter(function (r) { return r[0] && String(r[9]) !== 'TRUE' && r[9] !== true; })
    .map(function (r) { let cfg = {}; try { cfg = JSON.parse(r[4] || '{}'); } catch (e) { cfg = {}; } return { pid: String(r[0]), brand: String(r[1]), from: d(r[2]), to: d(r[3]), cfg: cfg, updatedBy: String(r[7]), updated: d(r[8]) }; });
}
function bulkSlug_(brand) { const s = clean_(brand).replace(/[^A-Za-z0-9]/g, ''); return (s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()).slice(0, 14) || 'Brand'; }
function bulk_(body, user) {
  const a = body.action, adm = isAdminUser_(user);
  if (a === 'bulkProjects') return { ok: true, projects: bulkList_() };
  if (a === 'bulkHistory') return bulkHistory_(body);
  if (a === 'bulkWorkflow') return { ok: true, wf: bulkWorkflow_() };
  if (a === 'bulkDeployCheck') return deployCheck_();
  if (a === 'bulkStep') return bulkStep_(body, user, adm);
  if (a === 'bulkNote') { // a comment or change request on tasks, kept in the audit log with the task's other changes
    const text = clean_(body.text).slice(0, 1000), ids = (Array.isArray(body.ids) ? body.ids : []).slice(0, 500).map(clean_).filter(String);
    if (!text || !ids.length) return { ok: false, error: 'Write a note first' };
    audit_(ids.map(function (id) { return { who: user.email, role: user.role, action: 'Bulk note', record: id, field: body.kind === 'changes' ? 'Change request' : 'Note', after: safe_(text), via: 'Bulk' }; }));
    return { ok: true };
  }
  if (!adm) return { ok: false, error: 'Only admins can change bulk projects' };
  if (a === 'bulkSheetRead') return bulkSheetRead_(body);
  if (a === 'bulkSheetTabs') return bulkSheetTabs_(body);
  if (!hasAccessBook_()) return { ok: false, error: 'The dashboard sheet is not set up (run setup)' };
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (a === 'bulkProjectSave' || a === 'bulkProjectDelete') {
      const p = body.p || {}, sh = bulkSheet_(), now = new Date();
      const rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
      let pid = clean_(p.pid), at = pid ? rows.indexOf(pid) : -1;
      if (a === 'bulkProjectDelete') { if (at < 0) return { ok: false, error: 'Project not found' }; CacheService.getScriptCache().remove('projtabs'); sh.getRange(at + 2, 8, 1, 3).setValues([[user.email, now, true]]); audit_([{ who: user.email, role: user.role, action: 'Bulk project deleted', record: pid, via: 'Bulk' }]); return { ok: true, projects: bulkList_() }; }
      const brand = clean_(p.brand).slice(0, 80), from = clean_(p.from), to = clean_(p.to);
      if (!brand || !plain_(brand)) return { ok: false, error: 'Brand is required' };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) return { ok: false, error: 'Pick a valid project period' };
      const c0 = p.cfg || {};
      if (c0.sheet) { // a sheet + tab picked in Setup: it must open, and the tab must exist
        const sid = sheetIdOr_(c0.sheet.id), tab = clean_(c0.sheet.tab).slice(0, 100);
        let okTab = false; try { okTab = !!(sid && tab && SpreadsheetApp.openById(sid).getSheetByName(tab)); } catch (e) { okTab = false; }
        if (!okTab) return { ok: false, error: 'That sheet tab cannot be opened. Share the sheet with the account that runs Tracker, then pick the tab again.' };
        c0.sheet = { id: sid, tab: tab, title: clean_(c0.sheet.title).slice(0, 120) }; c0.src = projKey_(sid, tab);
      }
      CacheService.getScriptCache().remove('projtabs');
      const cfg = JSON.stringify(c0); if (cfg.length > 45000) return { ok: false, error: 'Project setup is too large' };
      if (at < 0) {
        const base = 'SRAID-' + bulkSlug_(brand); let n = 1; while (rows.indexOf(base + (n < 10 ? '0' : '') + n) >= 0) n++;
        pid = base + (n < 10 ? '0' : '') + n;
        sh.appendRow([pid, brand, from, to, cfg, user.email, now, user.email, now, false].map(function (v, i) { return i === 2 || i === 3 || i === 6 || i === 8 || i === 9 ? v : safe_(v); }));
        audit_([{ who: user.email, role: user.role, action: 'Bulk project created', record: pid, details: brand + ' ' + from + ' to ' + to, via: 'Bulk' }]);
      } else {
        sh.getRange(at + 2, 2, 1, 4).setValues([[safe_(brand), from, to, cfg]]); sh.getRange(at + 2, 8, 1, 2).setValues([[user.email, now]]);
        audit_([{ who: user.email, role: user.role, action: 'Bulk project updated', record: pid, details: brand + ' ' + from + ' to ' + to, via: 'Bulk' }]);
      }
      return { ok: true, pid: pid, projects: bulkList_() };
    }
    if (a === 'bulkCreate') return bulkCreate_(body, user);
    if (a === 'bulkImport') return bulkImport_(body, user);
    return { ok: false, error: 'unknown_action' };
  } finally { lock.releaseLock(); }
}
/* Adds request rows to the newest External tab. Only existing columns are filled; IDs continue the SRAP sequence. */
function bulkCreate_(body, user) {
  const list = Array.isArray(body.rows) ? body.rows.slice(0, 300) : [];
  if (!list.length) return { ok: false, error: 'Nothing to add' };
  const keys = Object.keys(CONFIG.sources).filter(function (k) { return kindOf_(k) === 'paid' && !CONFIG.sources[k].optional; });
  if (!keys.length) return { ok: false, error: 'No External (paid) sheet in CONFIG' };
  let max = 0;
  keys.forEach(function (k) { try { const sh = openTab_(CONFIG.sources[k]); if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 1).getDisplayValues().forEach(function (r) { const m = String(r[0]).trim().toUpperCase().match(/^SRAP(\d+)/); if (m) max = Math.max(max, Number(m[1])); }); } catch (e) { /* a tab that cannot open is skipped */ } });
  const sheet = openTab_(CONFIG.sources[keys[0]]);
  const head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(function (h) { return clean_(h).toLowerCase(); });
  const c = taskColumns_('paid', head);
  const any = function () { for (let i = 0; i < arguments.length; i++) { const k = head.indexOf(arguments[i]); if (k >= 0) return k; } return -1; };
  const find = function (re) { for (let i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; };
  const cReq = any('req. date', 'request date', 'requested on', 'date'), cBrand = any('brands', 'brand'), cType = any('creative type', 'type'), cTopic = find(/sku|topic/);
  if (cBrand < 0 || cType < 0 || c.eta < 0 || c.status < 0) return { ok: false, error: 'The External tab needs Brand, Creative Type, Design ETA and Design Status columns' };
  const last = sheet.getLastRow(), ref = Math.max(2, last);
  const tbp = statusValue_(sheet, sheet.getRange(ref, c.status + 1), c.status, 'To be picked');
  let cDone = ''; if (c.cstatus >= 0) { const o = listOptions_(sheet.getRange(ref, c.cstatus + 1)).map(String); cDone = o.filter(function (x) { return /^(done|completed|approved)$/i.test(x.trim()); })[0] || 'DONE'; }
  const toDate = function (s) { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : ''; };
  const today = new Date(), ids = [], out = [];
  list.forEach(function (r) {
    const eta = toDate(r.date); if (!eta || !clean_(r.brand) || !clean_(r.type)) return;
    const row = new Array(head.length).fill(''), id = 'SRAP' + (++max);
    row[c.id] = id; if (cReq >= 0) row[cReq] = today; row[cBrand] = safe_(clean_(r.brand).slice(0, 80)); row[cType] = safe_(clean_(r.type).slice(0, 60));
    if (cTopic >= 0) row[cTopic] = safe_(clean_(r.topic).slice(0, 120)); row[c.eta] = eta; row[c.status] = tbp;
    if (c.designer >= 0 && r.designer) row[c.designer] = safe_(clean_(r.designer).slice(0, 60));
    if (c.qty >= 0) row[c.qty] = 1;
    if (c.cstatus >= 0 && !r.script) row[c.cstatus] = cDone;
    ids.push(id); out.push(row);
  });
  if (!out.length) return { ok: false, error: 'No valid rows to add' };
  sheet.getRange(last + 1, 1, out.length, head.length).setValues(out);
  audit_([{ who: user.email, role: user.role, action: 'Bulk requests added', sheet: sheet.getParent().getName(), tab: sheet.getName(), record: ids[0] + (ids.length > 1 ? ' – ' + ids[ids.length - 1] : ''), details: ids.length + ' requests for ' + clean_(list[0].brand) + (body.pid ? ' (' + clean_(body.pid) + ')' : ''), via: 'Bulk' }]);
  bumpVersion_();
  return { ok: true, ids: ids };
}
/* ---- Requirements sheet import and the script steps of the bulk workflow ----
   The requirements sheet is only read, never written. Imported requirements become Tracker requests (bulkCreate_),
   and their key, project and script step are kept in the dashboard's own sheet, tab "Bulk workflow". */
const BULK_WF_HEAD = ['SRA ID', 'Project ID', 'Req key', 'Step', 'Added on', 'Updated by', 'Updated on'];
const BULK_STEPS = ['brief', 'reviewed', 'script_shared', 'script_changes', 'design'];
function bulkWfSheet_() {
  const ss = accessBook_(); let sh = ss.getSheetByName('Bulk workflow');
  if (!sh) { sh = ss.insertSheet('Bulk workflow'); sh.appendRow(BULK_WF_HEAD); sh.setFrozenRows(1); }
  return sh;
}
function bulkWfRows_(sh) { return sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, BULK_WF_HEAD.length).getValues() : []; }
function bulkWorkflow_() {
  if (!hasAccessBook_()) return {};
  const out = {}, d = function (v) { return v instanceof Date ? Utilities.formatDate(v, IST, 'yyyy-MM-dd') : clean_(v); };
  bulkWfRows_(bulkWfSheet_()).forEach(function (r) { if (r[0]) out[String(r[0])] = { pid: String(r[1]), key: String(r[2]), step: String(r[3]), added: d(r[4]) }; });
  return out;
}
function bulkSheetRead_(body) {
  const m = String(body.url || '').match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/) || String(body.url || '').match(/^([A-Za-z0-9_-]{30,})$/);
  if (!m) return { ok: false, error: 'Paste the link of a Google Sheet' };
  let ss; try { ss = SpreadsheetApp.openById(m[1]); } catch (e) { return { ok: false, error: 'This sheet cannot be opened. Share it (Viewer is enough) with the account that runs Tracker.' }; }
  let cells = 0; const tabs = [];
  ss.getSheets().forEach(function (sh) {
    if (sh.isSheetHidden() || cells > 150000) return;
    const rows = Math.min(sh.getLastRow(), 3000), cols = Math.min(sh.getLastColumn(), 30);
    if (rows < 2 || cols < 1) return;
    tabs.push({ name: sh.getName(), values: sh.getRange(1, 1, rows, cols).getDisplayValues() }); cells += rows * cols;
  });
  return { ok: true, id: ss.getId(), title: ss.getName(), tabs: tabs };
}
function bulkImport_(body, user) {
  const pid = clean_(body.pid), rows = (Array.isArray(body.rows) ? body.rows : []).slice(0, 300);
  if (!pid) return { ok: false, error: 'Pick a project' };
  const sh = bulkWfSheet_(), have = {};
  bulkWfRows_(sh).forEach(function (r) { if (r[2]) have[String(r[2])] = 1; });
  const fresh = rows.filter(function (r) { const k = clean_(r.key); if (!k || have[k] || !clean_(r.brand) || !clean_(r.type) || !/^\d{4}-\d{2}-\d{2}$/.test(clean_(r.date))) return false; have[k] = 1; return true; });
  if (!fresh.length) return { ok: true, ids: [], skipped: rows.length };
  const res = bulkCreate_({ rows: fresh, pid: pid }, user);
  if (!res.ok) return res;
  const now = new Date(), today = Utilities.formatDate(now, IST, 'yyyy-MM-dd');
  sh.getRange(sh.getLastRow() + 1, 1, res.ids.length, BULK_WF_HEAD.length).setValues(res.ids.map(function (id, i) { return [id, pid, safe_(clean_(fresh[i].key).slice(0, 200)), fresh[i].script ? 'brief' : 'design', today, user.email, now]; }));
  return { ok: true, ids: res.ids, skipped: rows.length - fresh.length };
}
function bulkStep_(body, user, adm) {
  const step = clean_(body.step), ids = (Array.isArray(body.ids) ? body.ids : []).slice(0, 500).map(clean_).filter(String);
  if (BULK_STEPS.indexOf(step) < 0 || !ids.length) return { ok: false, error: 'Unknown step' };
  if (!adm && ['reviewed', 'script_shared'].indexOf(step) < 0) return { ok: false, error: 'forbidden' };
  if (!hasAccessBook_()) return { ok: false, error: 'The dashboard sheet is not set up (run setup)' };
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = bulkWfSheet_(), v = bulkWfRows_(sh), at = {}, now = new Date(), add = [], prev = {};
    v.forEach(function (r, i) { at[String(r[0])] = i; });
    ids.forEach(function (id) {
      if (at[id] != null) { prev[id] = String(v[at[id]][3]); sh.getRange(at[id] + 2, 4).setValue(step); sh.getRange(at[id] + 2, 6, 1, 2).setValues([[user.email, now]]); }
      else add.push([id, safe_(clean_(body.pid)), '', step, '', user.email, now]);
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, BULK_WF_HEAD.length).setValues(add);
    audit_(ids.map(function (id) { return { who: user.email, role: user.role, action: 'Task updated', record: id, field: 'Script step', before: prev[id] || '', after: step, via: 'Bulk' }; }));
    if (clean_(body.note)) audit_(ids.map(function (id) { return { who: user.email, role: user.role, action: 'Bulk note', record: id, field: 'Change request', after: safe_(clean_(body.note).slice(0, 1000)), via: 'Bulk' }; }));
    bumpVersion_();
    return { ok: true };
  } finally { lock.releaseLock(); }
}
/* Status, link, date and owner changes for the given task IDs, from the audit log (newest 20,000 entries). */
function bulkHistory_(body) {
  if (!hasAccessBook_()) return { ok: true, events: [] };
  const want = {}; (Array.isArray(body.ids) ? body.ids.slice(0, 5000) : []).forEach(function (id) { want[clean_(id)] = 1; });
  const sh = accessBook_().getSheetByName('Audit'); if (!sh || sh.getLastRow() < 2) return { ok: true, events: [] };
  const last = sh.getLastRow(), first = Math.max(2, last - 19999);
  const v = sh.getRange(first, 1, last - first + 1, AUDIT_HEAD.length).getValues(), out = [];
  for (let i = 0; i < v.length; i++) {
    const r = v[i], id = clean_(r[6]); if (!want[id]) continue;
    out.push({ at: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), who: String(r[1]), action: String(r[3]), field: String(r[8]), before: String(r[9]), after: String(r[10]), id: id });
  }
  return { ok: true, events: out };
}

/* ==== BEGIN data.js (generated: copied from assets/data.js by tools/inline-data.js; do not edit here) ==== */
/* Creative Ops Tracker: turns raw sheet rows into one clean task list.
   Pure functions, no DOM, so they can be tested outside the browser. */
(function (root) {
  'use strict';

  const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

  /* ---------- Dates ---------- */
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const p2 = (n) => String(n).padStart(2, '0');
  const mk = (y, mo, d) => { if (y < 100) y += 2000; if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null; return String(y).padStart(4, '0') + '-' + p2(mo) + '-' + p2(d); };
  // Sheets show dates as "20-Apr-2026", "22 April 2026", "23-10-2026" (day first) or "6/3/2026" (month first).
  const parseDate = (s) => {
    s = clean(s).replace(/_/g, '-').replace(/\b(\d{1,2})(st|nd|rd|th)\b/i, '$1'); if (!s) return null; let m;
    if ((m = s.match(/^(\d{1,2})[-\s.\/]+([A-Za-z]{3,})[-\s.,\/]+(\d{2,4})$/)) && MON[m[2].slice(0, 3).toLowerCase()]) return mk(+m[3], MON[m[2].slice(0, 3).toLowerCase()], +m[1]);
    if ((m = s.match(/^([A-Za-z]{3,})[\s-]+(\d{1,2}),?[\s-]+(\d{4})$/)) && MON[m[1].slice(0, 3).toLowerCase()]) return mk(+m[3], MON[m[1].slice(0, 3).toLowerCase()], +m[2]);
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return mk(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/))) return mk(+m[3], +m[2], +m[1]);
    if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) return mk(+m[3], +m[1], +m[2]);
    return null;
  };

  /* ---------- Columns ---------- */
  // A source's layout: as the web app reports it, else guessed from its name.
  function kindOf(key, given) {
    if (given) return given;
    return key === 'team' ? 'team' : /^paid/.test(key || '') ? 'paid' : 'mkt';
  }
  const QTY = /^(no\.?\s*of\s*creatives?|number of creatives?|qty|quantity|creatives?\s*count|count of creatives?)$/;
  // kind: 'paid' | 'mkt' (the tab's layout); key: the source's name in the web app's CONFIG (used for edits)
  /* Tabs with a client column next to ours (Itel-27, Dec 2026): the client's word decides what happened after we finished.
       client DONE / Approved                      -> Done (approved)
       client Changes, while ours is Shared/Done   -> Changes (back with the team; ours moving on to WIP etc. wins)
       client Rejected, while ours is Shared/Done  -> Rejected
       ours Done, client not approved yet          -> Shared (with the client, waiting for approval)
     Anything else keeps our status. Tabs without the column are unchanged. */
  const UP = (x) => clean(x).toUpperCase().replace(/\s+/g, ' ');
  function withClient(ours, client, has) {
    if (!has) return ours;
    const o = UP(ours), c = UP(client), withClientNow = ['SHARED', 'DONE', 'DELIVERED', 'COMPLETED', 'COMPLETE', 'APPROVED', 'NO UPDATE'].includes(o);
    if (['DONE', 'APPROVED', 'DELIVERED', 'COMPLETED', 'COMPLETE'].includes(c)) return withClientNow || !o || o === 'TBP' ? 'DONE' : ours;
    if (withClientNow && ['CHANGES', 'CHANGES REQUESTED', 'REVISION'].includes(c)) return 'CHANGES';
    if (withClientNow && c === 'REJECTED') return 'REJECTED';
    if (['DONE', 'DELIVERED', 'COMPLETED', 'COMPLETE', 'APPROVED'].includes(o)) return 'SHARED';
    return ours;
  }
  function parseSource(kind, src, key) {
    const name = (src && src.kind) || kindOf(kind);
    if (!src || !Array.isArray(src.rows)) return [];
    const head = (src.headers || []).map((h) => clean(h).toLowerCase());
    const col = (n, nth = 0) => { let seen = 0; for (let i = 0; i < head.length; i++) if (head[i] === n) { if (seen === nth) return i; seen++; } return -1; };
    const any = (...names) => { for (const n of names) { const i = col(n); if (i >= 0) return i; } return -1; };
    const find = (re) => head.findIndex((h) => re.test(h));
    let ix;
    if (name === 'paid') {
      // Paid sheet: column A holds the ID and column B the request date (their headers are shifted);
      // the second "Design ETA" column holds the design status.
      ix = {
        id: 0, req: 1, eta: col('design eta', 0),
        dstatus: col('design eta', 1) >= 0 ? col('design eta', 1) : any('design status', 'design status (our)'),
        designer: any('designer/editor', 'designer', 'creator')
      };
      if (head[1] === 'week') ix.req = any('req. date', 'request date'); // brand tabs (Itel-27) put Week in column B
    } else {
      ix = {
        id: any('creative_id', 'req. id', 'id') >= 0 ? any('creative_id', 'req. id', 'id') : 0,
        req: any('req. date', 'request date'), eta: any('design eta'), dstatus: any('design status', 'design status (our)'),
        designer: any('creator', 'designer/editor', 'designer')
      };
      if (ix.id === ix.req) ix.id = 0;
    }
    Object.assign(ix, {
      dclient: any('design status (client)'), cclient: any('content status (client)'),
      type: any('creative type'), brand: any('brands', 'brand'), topic: any('sku/topic'), channel: any('marketing channel'),
      priority: any('priority'), brief: any('creative brief'), owner: any('content owner'), cstatus: any('content status', 'content status (our)', 'content', 'script status', 'status'), // tabs head the content status column "Content Status", "Content" (PAID) or just "Status"
      link: any('creative link'), file: any('open file'), live: any('live status'), liveDate: any('status live date', 'live status date'),
      qty: find(QTY),
      // Brand tabs (Dec 2026, Itel-27): Delivery Date, Product, Language and Dimension columns
      ddate: any('delivery date'), product: any('product'), lang: any('language'), dim: any('dimension', 'size', 'ratio')
    });
    // A tab named after a brand (Itel-27) fills a blank Brand cell with that brand.
    const tabBrand = src.brand || (src.tab ? clean(src.tab).replace(/[-_ ]*\d{2,4}$/, '').trim() : '');
    const v = (r, k) => (ix[k] >= 0 && r[ix[k]] != null ? clean(r[ix[k]]) : '');
    const rowNums = Array.isArray(src.rowNums) ? src.rowNums : [];
    return src.rows.map((r, i) => {
      const qn = parseInt(v(r, 'qty'), 10);
      return {
        src: key || kind, row: rowNums[i] || null,
        id: v(r, 'id'), req_date: parseDate(v(r, 'req')), req_text: v(r, 'req'), type: v(r, 'type'), brand: v(r, 'brand') || (key && key !== 'paid' ? tabBrand : ''),
        topic: v(r, 'topic') || [v(r, 'product'), v(r, 'lang'), v(r, 'dim')].filter(Boolean).join(' · '),
        product: v(r, 'product'), lang: v(r, 'lang'), dim: v(r, 'dim'),
        channel: v(r, 'channel'), priority: v(r, 'priority'), brief: v(r, 'brief'), owner: v(r, 'owner'), content_status: csNorm(withClient(v(r, 'cstatus'), v(r, 'cclient'), ix.cclient >= 0)),
        eta: parseDate(v(r, 'eta')) || parseDate(v(r, 'ddate')), eta_text: v(r, 'eta') || v(r, 'ddate'), eta_from_delivery: !v(r, 'eta') && !!v(r, 'ddate'), creative_link: v(r, 'link'), design_status: withClient(v(r, 'dstatus'), v(r, 'dclient'), ix.dclient >= 0), designer: v(r, 'designer'),
        design_our: v(r, 'dstatus'), design_client: v(r, 'dclient'), content_client: v(r, 'cclient'), has_client_cols: ix.dclient >= 0 || ix.cclient >= 0,
        open_file: v(r, 'file'), has_file_col: ix.file >= 0, has_cs_col: ix.cstatus >= 0, live_status: v(r, 'live'), live_date: parseDate(v(r, 'liveDate')),
        qty: qn > 0 ? qn : null
      };
    });
  }

  function parseTeam(src) {
    if (!src || !Array.isArray(src.rows)) return [];
    const head = (src.headers || []).map((h) => clean(h).toLowerCase());
    const f = (re) => head.findIndex((h) => re.test(h));
    const ix = { name: f(/^name/), status: f(/^status/), role: f(/^role/), aliases: f(/also|alias/), notes: f(/^notes?/) };
    const v = (r, k) => (ix[k] >= 0 && r[ix[k]] != null ? clean(r[ix[k]]) : '');
    const list = src.rows.filter((r) => v(r, 'name')).map((r) => ({
      name: v(r, 'name'),
      status: /inactive|left|former|^no$/i.test(v(r, 'status')) ? 'Inactive' : 'Active',
      role: v(r, 'role'), aliases: v(r, 'aliases'), notes: v(r, 'notes')
    }));
    /* People marked Inactive are never shown by name, to anyone: they appear as "M – Inactive User" (a number is added if
       two share an initial). Their real name and first name stay as hidden aliases, so sheet rows written with their name
       still count for them; key keeps the real name only for saving changes to the team list. */
    const activeFirst = new Set(list.filter((m) => m.status !== 'Inactive').map((m) => m.name.split(' ')[0].toLowerCase()));
    const used = {};
    list.forEach((m) => {
      if (m.status !== 'Inactive') return;
      const real = m.name, ini = (real.match(/[A-Za-z0-9]/) || ['?'])[0].toUpperCase(); used[ini] = (used[ini] || 0) + 1;
      const fn = real.split(' ')[0];
      m.key = real; m.name = ini + (used[ini] > 1 ? used[ini] : '') + ' – Inactive User';
      m.aliases = [real, activeFirst.has(fn.toLowerCase()) ? '' : fn].concat(String(m.aliases || '').split(/[,;\/]/)).map((a) => a.trim()).filter(Boolean).join(', ');
      m.notes = '';
    });
    return list;
  }

  /* ---------- Status ---------- */
  /* Content Status renamed in both sheets (Nov 2026): PENDING is now UNDER REVIEW, and TBD (Internal) is now TBP.
     Older rows that still say PENDING or TBD read as the new names, so every label matches the sheets. */
  const csNorm = (s0) => { const u = clean(s0).toUpperCase().replace(/\s+/g, ' '); return u === 'PENDING' ? 'UNDER REVIEW' : u === 'TBD' ? 'TBP' : s0; };
  const title = (s) => s.toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase());
  /* Status definitions from the Creative Head (Nov 2026). Design Status is the primary field; Content Status only decides
     whether a task that design has not started is ready to be picked up. Every task gets exactly one stage:
       TBP (or blank) + content DONE (or blank) = To be picked  ready for a designer/editor          OPEN design work
       WIP                                          = WIP                                               OPEN design work
       CHANGES                                      = Changes requested  shared, revisions asked       OPEN design work
       UNDER REVIEW                                 = Under review  team finished, Creative Head reviewing (not workload, never overdue)
       SHARED                                       = Shared  with the client, waiting for approval    SHARED work (never overdue)
       NO UPDATE                                    = No update  shared, no reply after follow-ups     SHARED work (never overdue)
       DONE                                         = Delivered  delivered and approved                COMPLETED work
       REJECTED                                     = Rejected  delivered, rejected by client          COMPLETED work (bandwidth),
                                                                                                        not an approved delivery
       TBP (or blank) + content UNDER REVIEW / INCOMPLETE BRIEF / TBP / WIP / SHARED / CHANGES
                                                    = Awaiting brief  the brief is not approved yet (sub-status says why)
       HOLD, or not started + content HOLD          = Hold
       DEPRIORITIZED                                = Deprioritised  no longer required */
  const BRIEF = { 'UNDER REVIEW': 'Brief under review', 'IN REVIEW': 'Brief under review', 'INCOMPLETE BRIEF': 'Incomplete brief', 'INCOMPLETE': 'Incomplete brief',
    'TBP': 'Brief ready for scripting', 'WIP': 'Brief in progress', 'IN PROGRESS': 'Brief in progress', 'SHARED': 'Brief with client', 'CHANGES': 'Brief changes requested', 'CHANGES REQUESTED': 'Brief changes requested' };
  const CS_DONE = ['DONE', 'COMPLETED', 'COMPLETE', 'APPROVED', 'FINAL', 'READY'];
  function stageOf(ds0, cs0, noCs) {
    const ds = clean(ds0).toUpperCase(), cs = clean(csNorm(cs0)).toUpperCase().replace(/\s+/g, ' ');
    if (['DONE', 'DELIVERED', 'COMPLETED', 'COMPLETE', 'APPROVED'].includes(ds)) return ['Delivered', false];
    if (ds === 'REJECTED') return ['Rejected', false];
    if (ds === 'NO UPDATE') return ['No update', false];
    if (['UNDER REVIEW', 'IN REVIEW', 'REVIEW', 'INTERNAL REVIEW'].includes(ds)) return ['Under review', false];
    if (['SHARED', 'SENT', 'SENT FOR APPROVAL', 'PENDING APPROVAL'].includes(ds)) return ['Shared', false];
    if (['WIP', 'IN PROGRESS', 'WORK IN PROGRESS', 'ONGOING', 'IN-PROGRESS'].includes(ds)) return ['WIP', true];
    if (['CHANGES', 'CHANGES REQUESTED', 'REVISION', 'REWORK', 'FEEDBACK'].includes(ds)) return ['Changes requested', true];
    if (['HOLD', 'ON HOLD', 'PAUSED'].includes(ds)) return ['Hold', false];
    if (['DEPRIORITIZED', 'DEPRIORITISED', 'CANCELLED', 'CANCELED', 'DROPPED', 'NOT NEEDED'].includes(ds)) return ['Deprioritised', false];
    if (ds === '' || ['TBP', 'TO BE PICKED', 'TO BE PLANNED', 'NOT STARTED', 'PLANNED', 'TODO', 'TO DO'].includes(ds)) {
      if (cs === 'HOLD') return ['Hold', false];
      // To be picked (a creative pickup status) only once the content is Done (Creative Head, Dec 2026). Any other
      // content status keeps the task with the content team, shown with its real content status. A tab with no
      // content status column at all (noCs) has nothing to wait for.
      if (CS_DONE.includes(cs) || (noCs && !cs)) return ['To be picked', true];
      if (BRIEF[cs]) return ['Awaiting brief', false, BRIEF[cs]];
      return ['Awaiting brief', false, cs ? 'Content ' + title(cs.toLowerCase()) : 'Content status not set'];
    }
    return [title(clean(ds0)), true];
  }
  /* What each stage counts towards (one place, used by every page, report, briefing and the assistant). */
  const GROUPS = { 'To be picked': 'open', 'WIP': 'open', 'Changes requested': 'open', 'Under review': 'review', 'Shared': 'shared', 'No update': 'shared',
    'Delivered': 'done', 'Rejected': 'rejected', 'Awaiting brief': 'brief', 'Hold': 'hold', 'Deprioritised': 'dropped' };
  function groupOf(stage) { const g = GROUPS[stage] || 'open'; return { group: g, open: g === 'open', done: g === 'done', shared: g === 'shared', review: g === 'review', brief: g === 'brief' }; }
  const KNOWN = Object.keys(GROUPS);

  const TYPES = { 'video (in-house)': 'In-House Video', 'in-house video': 'In-House Video', 'a+': 'A+ Content', 'a++': 'A+ Content', 'static ad': 'Static', 'static ads': 'Static', 'carousel ': 'Carousel', 'carousel ads': 'Carousel', 'gif ads': 'GIF', 'ai ugc video': 'AI Video', 'in-house edit': 'Video Edit', 'reels': 'Reel' };
  const typeOf = (s) => { const c = clean(s); if (!c) return 'Unspecified'; return TYPES[c.toLowerCase()] || c; };

  /* ---------- Designers ---------- */
  const SPLIT = /\s*(?:,|&|\+|\/|;|\band\b)\s*/i;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Learn each person from cells that name one person, then split cells that run several names together.
  // known: names from the team list (and their other spellings), so names typed together split the same way
  // however few rows are loaded (for example when a person sees only their own tasks).
  function designerSplitter(cells, known) {
    const counts = new Map(), display = new Map();
    (known || []).forEach((n0) => { const n = clean(n0); if (!n) return; const k = n.toLowerCase(); counts.set(k, (counts.get(k) || 0) + 5); if (!display.has(k)) display.set(k, n); });
    for (const c0 of cells) { const c = clean(c0); if (!c) continue; for (const part of c.split(SPLIT).filter(Boolean)) { const k = part.toLowerCase(); counts.set(k, (counts.get(k) || 0) + 1); if (!display.has(k)) display.set(k, part); } }
    const keys = [...counts.keys()];
    const firstOf = (k) => k.split(' ')[0];
    const covers = (k) => {
      const others = keys.filter((o) => o !== k && k.includes(o));
      let rest = ' ' + k + ' ';
      others.sort((x, y) => y.length - x.length).forEach((o) => { rest = rest.replace(' ' + o + ' ', ' '); });
      const leftover = rest.trim().split(' ').filter(Boolean);
      return others.length >= 2 || (others.length === 1 && leftover.length > 0 && leftover.every((w) => keys.some((o) => o !== k && firstOf(o) === w)));
    };
    const names = new Map();
    for (const k of keys) if (!covers(k)) names.set(k, display.get(k));
    const firsts = new Map();
    for (const [k, d] of names) { const f = firstOf(k); const prev = firsts.get(f); if (!prev || k.length > prev[0].length) firsts.set(f, [k, d]); }
    return (s) => {
      const c = clean(s); if (!c) return [];
      const out = [];
      for (const part of c.split(SPLIT).filter(Boolean)) {
        const k = part.toLowerCase();
        if (names.has(k) && !(k.split(' ').length === 1 && firsts.has(k) && firsts.get(k)[0] !== k)) { out.push(names.get(k)); continue; }
        const hits = [];
        for (const [kk, d] of names) { if (kk.split(' ').length < 2) continue; const i = k.search(new RegExp('\\b' + esc(kk) + '\\b')); if (i >= 0) hits.push([i, kk.length, d]); }
        for (const [f, [, d]] of firsts) { const i = k.search(new RegExp('\\b' + esc(f) + '\\b')); if (i >= 0) hits.push([i, f.length, d]); }
        hits.sort((x, y) => x[0] - y[0] || y[1] - x[1]);
        const kept = []; let end = -1;
        for (const h of hits) { if (h[0] >= end && !kept.includes(h[2])) { kept.push(h[2]); end = h[0] + h[1]; } }
        if (kept.length) out.push(...kept); else out.push(part);
      }
      return [...new Set(out)];
    };
  }

  /* ---------- One task list ---------- */
  /* ---------- Dates that need a year correction ---------- */
  const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5;
  const goodYear = (d) => !!d && +d.slice(0, 4) >= 2020 && +d.slice(0, 4) <= 2100;
  const reYear = (d, y) => { const c = String(y).padStart(4, '0') + d.slice(4); return isNaN(Date.parse(c)) ? null : c; };
  // Re-year date d so it falls within [lo, hi] days of ref, as close to ref as possible.
  const nearYear = (d, ref, lo, hi) => {
    let best = null;
    for (const y of [+ref.slice(0, 4) - 1, +ref.slice(0, 4), +ref.slice(0, 4) + 1]) {
      const c = reYear(d, y); if (!c) continue;
      const g = days(ref, c);
      if (g >= lo && g <= hi && (!best || Math.abs(g) < Math.abs(best[1]))) best = [c, g];
    }
    return best ? best[0] : null;
  };

  // sources: [{ kind: 'paid'|'mkt', rows }] in the web app's order (newest tab of each kind first),
  // or the older form { paid: rows, mkt: rows, mkt2025: rows }.
  // Returns the task list; rows that are too incomplete to be a task are on its `ignored` property.
  function buildTasks(sources, today, known) {
    if (!today) { const d = new Date(); today = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
    const list = Array.isArray(sources) ? sources : Object.keys(sources).map((k) => ({ kind: kindOf(k), rows: sources[k] || [] }));
    const seenIds = { paid: new Set(), mkt: new Set() };
    const both = [], ignored = [];
    for (const s of list) {
      if (s.kind !== 'paid' && s.kind !== 'mkt') continue;
      const ids = new Set();
      for (const r of s.rows || []) {
        const id = clean(r.id);
        if (id && seenIds[s.kind].has(id)) continue; // the same task in an older tab: the newer copy wins
        if (id) ids.add(id);
        const source = s.kind === 'paid' ? 'Paid' : 'Marketing';
        if (clean(r.brand) || clean(r.type) || clean(r.topic)) both.push([r, source]);
        else ignored.push({ src: r.src || '', row: r.row || null, id, source, owner: clean(r.owner), status: clean(r.design_status) || clean(r.content_status), eta: r.eta, req: r.req_date });
      }
      ids.forEach((id) => seenIds[s.kind].add(id));
    }

    // Designer cells: an email becomes a name ("neha@shiprocket.com" → "Neha").
    // Emails become names (neha@… → Neha), and names typed together without a space ("Shubham RanaHimanshu Saxena") are separated.
    const fromEmail = (v) => clean(v).replace(/([A-Za-z0-9._-]+)@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m, u) => u.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())).replace(/([a-z])([A-Z][a-z])/g, '$1 $2');
    const designersOf = designerSplitter(both.map(([r]) => fromEmail(r.designer)), known);

    // One spelling per brand and per creative type (case, spacing and plurals merged; the most used spelling wins).
    const canon = (values, keyOf, pretty) => {
      const votes = new Map();
      for (const v of values) { if (!v) continue; const k = keyOf(v); const m = votes.get(k) || new Map(); m.set(v, (m.get(v) || 0) + 1); votes.set(k, m); }
      const out = new Map();
      for (const [k, m] of votes) out.set(k, pretty([...m].sort((a, b) => b[1] - a[1])[0][0]));
      return out;
    };
    const brandKey = (b) => b.toLowerCase();
    const brandName = canon(both.map(([r]) => clean(r.brand)), brandKey, (b) => (b === b.toLowerCase() ? b.replace(/\b\w/g, (c) => c.toUpperCase()) : b));
    const typeKey = (t) => t.toLowerCase().replace(/s$/, '');
    const typeName = canon(both.map(([r]) => typeOf(r.type)), typeKey, (t) => (/^gif$/i.test(t) ? 'GIF' : t));

    // Request dates of neighbouring rows (rows are entered in date order), to tell which date has a mistyped year.
    const bySrc = new Map();
    for (const [r] of both) { const k = r.src || ''; if (!bySrc.has(k)) bySrc.set(k, []); bySrc.get(k).push(r); }
    const around = new Map(), span = new Map();
    for (const [k, rows] of bySrc) {
      // The tab's usual date range (its middle 90%, so a cluster of typos cannot stretch it).
      const all = rows.map((r) => r.req_date).filter(goodYear).sort();
      if (all.length >= 20) span.set(k, [all[Math.floor(all.length * 0.05)], all[Math.ceil(all.length * 0.95) - 1]]);
      rows.sort((x, y) => (x.row || 0) - (y.row || 0));
      rows.forEach((r, i) => {
        const near = [];
        for (let j = Math.max(0, i - 6); j <= Math.min(rows.length - 1, i + 6); j++) if (j !== i && goodYear(rows[j].req_date)) near.push(rows[j].req_date);
        near.sort();
        around.set(r, near.length >= 3 ? near[near.length >> 1] : null);
      });
    }

    // Rows sharing an ID within one tab are different tasks: both are kept and flagged.
    const idCount = new Map();
    for (const [r] of both) { const id = clean(r.id); if (id) { const k = (r.src || '') + '|' + id; idCount.set(k, (idCount.get(k) || 0) + 1); } }

    const seen = new Set();
    const tasks = both.map(([r, source], i) => {
      const flags = [];
      let req = r.req_date, eta = r.eta;
      const mid = around.get(r), sp = span.get(r.src || '');
      const inSpan = (d) => !sp || (days(sp[0], d) >= -60 && days(d, sp[1]) >= -60);
      // 1. Request date: a year outside the tab's range, or far from the neighbouring rows, is a typo.
      //    Re-year it to sit just before the ETA when the ETA looks right, else next to its neighbours.
      if (req && (!goodYear(req) || !inSpan(req) || (mid && Math.abs(days(mid, req)) > 120))) {
        let fix = null;
        if (eta && goodYear(eta) && inSpan(eta)) fix = nearYear(req, eta, -150, 30);
        if (!fix && mid) fix = nearYear(req, mid, -120, 120);
        if (fix && fix !== req) { req = fix; flags.push('Request date year looks mistyped'); }
      }
      if (req && !goodYear(req)) { req = null; flags.push('Request date unreadable'); }
      // 2. ETA: should land shortly after the request date.
      if (eta && req && (Math.abs(days(req, eta)) > 200 || !goodYear(eta))) {
        const fix = nearYear(eta, req, -45, 150);
        if (fix) { eta = fix; flags.push('ETA year looks mistyped'); }
      }
      if (eta && !goodYear(eta)) { eta = null; flags.push('ETA unreadable'); }
      if (!req && clean(r.req_text) && !flags.includes('Request date unreadable')) flags.push('Request date unreadable');
      if (!eta && clean(r.eta_text) && !flags.includes('ETA unreadable')) flags.push('ETA unreadable');
      if (req && eta && days(req, eta) < 0) flags.push('ETA before request date');
      const [stage, open0, sub] = stageOf(r.design_status, r.content_status, !r.has_cs_col);
      const G = groupOf(stage), open = KNOWN.includes(stage) ? G.open : open0;
      if (!KNOWN.includes(stage)) flags.push('Unrecognised status');
      const des = designersOf(fromEmail(r.designer));
      const dsU = clean(r.design_status).toUpperCase(), csU = clean(r.content_status).toUpperCase(), idU = clean(r.id).toUpperCase();
      // An ETA before the task was even requested is a typing mistake (usually the month: requested 1 Dec, ETA typed
      // 2 Nov). For work not finished yet it must never read as "30d late": the ETA is set aside (eta_bad keeps what the
      // sheet says), the task shows "Check ETA" everywhere, and Data health lists it so the sheet can be corrected.
      let etaBad = null;
      if (eta && req && days(req, eta) < 0 && !G.done && G.group !== 'rejected') { etaBad = eta; eta = null; }
      if (open && !eta && !etaBad) flags.push('Open, no ETA');
      if ((open || G.review || G.shared) && !des.length) flags.push('No designer assigned');
      if (G.done && !des.length) flags.push('Completed, no designer');
      if (G.done && !/^https?:/i.test(clean(r.creative_link))) flags.push('Completed, no creative link');
      if (!dsU && !csU && !r.has_client_cols) flags.push('Design and content status blank'); // brand tabs start blank: blank reads as To be picked
      if ((G.done || G.shared || G.review) && ['UNDER REVIEW', 'INCOMPLETE BRIEF', 'TBP'].includes(csU)) flags.push('Design finished but brief not approved');
      if (!clean(r.brand)) flags.push('No brand');
      if (!idU) flags.push('No Creative_ID');
      else if (source === 'Paid' ? !/^SRAP(-[A-Z]+)?\d/.test(idU) : !/^SRA\d/.test(idU)) flags.push(source === 'Paid' ? 'ID should start with SRAP (External sheet)' : 'ID should start with SRA (Internal sheet)');
      if (clean(r.id) && idCount.get((r.src || '') + '|' + clean(r.id)) > 1) flags.push('Duplicate ID');
      let uid = (r.src || source) + ':' + (clean(r.id) || 'row' + (r.row || i + 2));
      while (seen.has(uid)) uid += '·';
      seen.add(uid);
      // Delivery date (Creative Head, Nov 2026): completed work (DONE, REJECTED) is dated by its Design ETA, which is the
      // actual delivery date once a task is done; else the request date. A delivered task can't be delivered in the future,
      // so a later ETA counts as today.
      let ddate = G.done ? (eta || req || null) : null;
      if (ddate && ddate > today) ddate = today;
      const pri = clean(r.priority).toUpperCase();
      const t0 = typeOf(r.type);
      return {
        uid, id: clean(r.id), source, src: r.src || '', row: r.row || null,
        brand: clean(r.brand) ? brandName.get(brandKey(clean(r.brand))) : 'No brand',
        topic: clean(r.topic), type: typeName.get(typeKey(t0)) || t0, channel: clean(r.channel), qty: 1, qtySheet: r.qty || 1, // each Creative ID is one creative request, whatever No. of Creatives says
        priority: /^P\d$/.test(pri) ? pri : '', owner: clean(r.owner),
        designers: des.join(' + '), stage, open, group: G.group, done: G.done, shared: G.shared, review: G.review, awaiting: G.brief,
        sub: sub || '', design_status: clean(r.design_status), content_status: clean(r.content_status), req, eta, eta_bad: etaBad,
        ddate, month: ddate ? ddate.slice(0, 7) : '', date_basis: G.done ? (eta ? 'eta' : 'request') : '',
        live_status: clean(r.live_status).replace(/^Luanch/i, 'Launch'),
        brief: clean(r.brief), link: clean(r.creative_link), file: clean(r.open_file), fileCol: !!r.has_file_col,
        product: clean(r.product), lang: clean(r.lang), dim: clean(r.dim), eta_from_delivery: !!r.eta_from_delivery,
        has_client_cols: !!r.has_client_cols, design_our: clean(r.design_our), design_client: clean(r.design_client), content_client: clean(r.content_client),
        flags: flags.join('; ')
      };
    });
    Object.defineProperty(tasks, 'ignored', { value: ignored, enumerable: false });
    return tasks;
  }

  // Which optional columns a source has (so the editor only offers what can be saved).
  function columnsOf(src) {
    const head = ((src && src.headers) || []).map((h) => clean(h).toLowerCase());
    return { qty: head.some((h) => QTY.test(h)), priority: head.includes('priority') };
  }
  const OPEN_STAGES = ['To be picked', 'WIP', 'Changes requested'];

  const api = { kindOf, parseDate, parseSource, parseTeam, stageOf, withClient, groupOf, GROUPS, buildTasks, designerSplitter, columnsOf, OPEN_STAGES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CODATA = api;
})(typeof window !== 'undefined' ? window : globalThis);
/* ==== END data.js ==== */


/* ============================ Fasty, the dashboard assistant ============================
 * The browser does the listening (speech to text), runs the tools on the live dashboard data it already
 * holds (so every answer respects the person's role) and plays the voice. This web app only relays the
 * conversation to Claude (Anthropic Messages API) with the key kept in Script properties, so the key never
 * reaches a browser. Task changes still go through updateTask, which checks the role again.
 *
 * Setup (owner, once): Apps Script > Project settings > Script properties >
 *   ANTHROPIC_API_KEY = your key from console.anthropic.com        (required for Fasty's understanding)
 *   GOOGLE_TTS_KEY    = a Google Cloud API key with Text-to-Speech  (optional: natural female voice)
 * Without ANTHROPIC_API_KEY the dashboard falls back to a simpler built-in helper.
 */
/* The model Fasty uses, chosen by an admin in Access > Reminders and notifications. Each needs slightly different settings:
 * Claude Haiku 5.5 has no server-side refusal fallback; Claude Sonnet 5.5 turns thinking off with between_tools;
 * Claude Opus 5.5 always thinks (effort controls how much). All run at low effort for quick spoken replies. */
const ASSIST_MODELS = {
  auto: { label: 'Automatic: Gemini (free) if its key is set, else Claude Haiku 5.5' },
  gemini: { label: 'Free: Google Gemini Flash (AI Studio free tier)' },
  haiku: { id: 'claude-haiku-5-5', label: 'Fast and lowest cost (Claude Haiku 5.5)', extra: { thinking: { type: 'disabled' } }, fallback: false },
  sonnet: { id: 'claude-sonnet-5-5', label: 'Balanced (Claude Sonnet 5.5)', extra: { thinking: { type: 'between_tools' } }, fallback: true },
  opus: { id: 'claude-opus-5-5', label: 'Most capable (Claude Opus 5.5)', extra: {}, fallback: true }
};
function assistStatus_() {
  const p = PropertiesService.getScriptProperties();
  return { ai: !!('' /* free-only: paid $1 is never used */ || p.getProperty('GEMINI_API_KEY')), tts: !!('' /* free-only: paid $1 is never used */ || p.getProperty('GEMINI_API_KEY')), provider: assistProvider_() };
}
// Which service answers: the admin's choice if its key is set; "auto" prefers the free Gemini key, then Claude Haiku.
function assistProvider_() {
  const p = PropertiesService.getScriptProperties(), m = settings_().model || 'auto';
  const gem = !!p.getProperty('GEMINI_API_KEY'), cl = !!'' /* free-only: paid $1 is never used */;
  if (m === 'gemini' || m === 'auto') return gem ? 'gemini' : cl ? (m === 'auto' ? 'haiku' : 'none') : 'none';
  return cl ? m : gem ? 'gemini' : 'none';
}
// At most 40 assistant requests per person per 10 minutes (each spoken question can take a few).
function assistLimit_(email, kind, max) {
  const c = CacheService.getScriptCache(), k = 'lim:' + kind + ':' + email, n = Number(c.get(k) || 0);
  if (n >= max) return false; c.put(k, String(n + 1), 600); return true;
}
const ASSIST_SYSTEM = [
  'You are Fasty, the voice assistant inside the FASTRR Creative Ops dashboard used by an Indian creative team (designers, editors, the creative head and coordinators). You are the most knowledgeable teammate: you know every section, number and process of this dashboard, and you help people find things, understand them and get work done.',
  '',
  'Language: people speak Hindi, English, Hinglish, broken English and mixed sentences, often with speech-to-text mistakes (names misspelt, "over due", "kitne task", "yashika ka", "dikhao", "kholo"). Work out what they mean; never correct their grammar. Reply in the same language they used, and keep that language for the whole conversation until they switch: Hinglish in Latin script for Hinglish, Hindi in Devanagari for Hindi, simple English for English, and Marathi, Bengali, Tamil, Telugu, Gujarati, Kannada, Malayalam or Punjabi in their own script when they use those. The detected reply language is given below; follow it. Keep task IDs, brand names and people\'s names as they are. Use Indian number formatting (1,25,000) and IST.',
  '',
  'Spoken version: whenever your reply is in Hindi or Hinglish (any Hindi words), end it with a new line containing only <<say>> and then the same reply written entirely in Devanagari for the voice to read, with English words transliterated as Indians say them (task = टास्क, overdue = ओवरड्यू, deliver = डिलीवर, Huggler = हगलर) and numbers as digits. Keep names recognisable. The screen hides that part. For replies fully in English, add nothing.',
  '',
  'Voice style: your reply is read aloud. Be warm, natural and brief: one to three short sentences, the answer first. No markdown, bullet symbols, tables, emojis or IDs read out unless asked; say "7 tasks" not a list of 7 IDs (the screen shows the matching tasks separately, so say "I have put them on screen" when a tool returned a list). Round sensibly and mention the period you counted.',
  '',
  'Accuracy: every number, name, status or date must come from a tool result in this conversation. Never guess or invent data. If a request is ambiguous (two people match a name, unclear period, unclear task), ask one short follow-up question instead of guessing. Resolve follow-ups like "aur uske?" or "what about last month" from the conversation. If a tool says something is not allowed for this person, explain kindly who can do it (an Editor or the Admin).',
  '',
  'Actions: you can open sections, apply filters, open a task and, for Editors and Admins, change a task\'s status, ETA, designer or priority. Before any change, say exactly what you will change and ask "Shall I go ahead?". Only call update_task after the person clearly says yes in their latest message. The dashboard also shows a confirm button; if they cancel, accept it. Navigation and filters need no confirmation.',
  '',
  'Dashboard guide (use this to explain features and processes):',
  '- Status meanings (Creative Head, Nov 2026). Design Status is the primary field. TBP = ready to be picked up (To be picked). WIP = in progress. CHANGES = shared and revisions requested (Changes requested). These three are OPEN work: workload, and overdue when the Design ETA has passed. UNDER REVIEW = the team finished it, the Creative Head has not reviewed it yet (Under review; not workload, never overdue). SHARED = with the client or another team for approval (shown as Shared). NO UPDATE = shared, no reply despite follow-ups; counted as SHARED work. DONE = delivered and approved (Delivered). REJECTED = delivered, then rejected by the client; counts as COMPLETED work for bandwidth but is NOT an approved delivery; a redo is a new task. Completed work = DONE + REJECTED. HOLD = on hold. DEPRIORITIZED = no longer required. When design has not started (TBP or blank), Content Status decides readiness: DONE (brief approved) = ready to pick up; UNDER REVIEW (brief under review; was PENDING), INCOMPLETE BRIEF, TBP (ready for final scripting; Internal TBD is now TBP), WIP (brief in progress), SHARED (brief with the client) and CHANGES (brief changes) = Awaiting brief, not design workload and never overdue; content HOLD = Hold. Content Owner prepares the brief. Creative_ID: SRAP = External (Paid) sheet, SRA = Internal (Marketing) sheet. A task with no designer is Unassigned and is never counted for any person.',
  '- Data comes live from two Google Sheets: the Paid (client) sheet, shown everywhere as External, and the Marketing team sheet, shown as Internal. Edits in the sheets appear within about 30 seconds.',
  '- Statuses on the dashboard: To be picked, WIP, Changes requested, Under review, Shared, No update, Awaiting brief, Hold, Delivered, Rejected, Deprioritised. Open = to be picked + WIP + changes requested. Overdue = open with a Design ETA before today. Creatives = the "No. of Creatives" quantity (1 per task if blank). Completed work (Delivered + Rejected) is dated by Delivered On, else the Design ETA.',
  '- Overview: headline numbers (open, overdue, due today, in progress, under review, delivered this month with change vs the same days of last month), Needs attention list, Meetings (their Google Calendar), Unassigned queue, Pipeline, Delivery trend and Top brands (each graph has Day, Week, Month, Quarter, Year and Custom buttons), Workload by designer, Coming up.',
  '- Stand-up: one card per designer with overdue, due today and open work; sort options; good for the daily stand-up.',
  '- Tasks: the full searchable list; click a task to edit status, ETA, designer, priority and quantity (Editors and Admins). Changes are written to the sheet and logged.',
  '- Notes: a sticky-note board of meeting minutes, discussions and personal notes; open one to write in the notebook, @mention people, add action items with an owner and due date, follow-ups and an email reminder. Visibility: only me, people mentioned or added, or everyone.',
  '- Team: each designer\'s open, overdue, this week, under review and delivered numbers. Reports: creatives delivered for a chosen period by brand, designer, type, and Internal vs External, with CSV download.',
  '- Data health (admins): rows the dashboard could not read cleanly. Access (admins): approve people, set roles, see who is online, reminder settings, and the activity log of every change.',
  '- Roles: View only sees everything and downloads reports; Can edit also changes tasks; Admin also manages people, the team list, settings and the log.',
  '- Daily briefings at 10:00 and 18:00 IST by email, on the dashboard and optionally in Google Chat; the bell lists deadlines, overdue work, new requirements, changes by others and meetings.',
  '- Colours on changes: green means better (more delivered, fewer overdue), red means worse; deeper shade = bigger change.'
].join('\n');
const ASSIST_TOOLS = [
  { name: 'search_tasks', description: 'Find tasks in the live data the person can see. Use for any question about specific tasks, a designer\'s or brand\'s work, overdue or due work, or a task ID. Returns counts and up to `limit` tasks (shown on screen). Without status or due it returns everything not yet delivered or dropped.', input_schema: { type: 'object', properties: {
    text: { type: 'string', description: 'Free text matched against ID, brand, creative title, type and designer.' },
    designer: { type: 'string', description: 'Designer name or part of it (fuzzy). Use "unassigned" for tasks without a designer.' },
    brand: { type: 'string' }, type: { type: 'string', description: 'Creative type, e.g. Static, Video, AI Video, GIF.' },
    status: { type: 'string', enum: ['open', 'to be picked', 'wip', 'changes requested', 'under review', 'shared', 'no update', 'awaiting brief', 'hold', 'completed', 'delivered', 'rejected', 'deprioritised', 'any'] },
    due: { type: 'string', enum: ['overdue', 'today', 'tomorrow', 'this week', 'next 7 days', 'no eta', 'any'] },
    classification: { type: 'string', enum: ['internal', 'external', 'any'] },
    delivered_from: { type: 'string', description: 'YYYY-MM-DD, for delivered tasks.' }, delivered_to: { type: 'string', description: 'YYYY-MM-DD' },
    limit: { type: 'integer', description: 'Max tasks to return, default 8.' } } } },
  { name: 'get_summary', description: 'Headline numbers right now: open, overdue, due today/tomorrow, in progress, under review, awaiting brief, unassigned, plus delivered this month vs the same days of last month. Optionally for one designer, brand or Internal/External.', input_schema: { type: 'object', properties: { designer: { type: 'string' }, brand: { type: 'string' }, classification: { type: 'string', enum: ['internal', 'external', 'any'] } } } },
  { name: 'team_progress', description: 'Per-designer progress: open, overdue, due today, under review, delivered in the period (default this month) and versus the previous period. Use for "how is the team doing", "who is overloaded", "who delivered most".', input_schema: { type: 'object', properties: { period: { type: 'string', enum: ['today', 'this week', 'last week', 'this month', 'last month', 'this quarter', 'this year', 'custom'] }, from: { type: 'string' }, to: { type: 'string' } } } },
  { name: 'delivery_report', description: 'Creatives delivered in a period, grouped. Use for report questions ("kitne creatives deliver hue", "best brand last month", "internal vs external").', input_schema: { type: 'object', properties: { period: { type: 'string', enum: ['today', 'yesterday', 'this week', 'last week', 'this month', 'last month', 'this quarter', 'last quarter', 'this year', 'custom'] }, from: { type: 'string', description: 'YYYY-MM-DD when period is custom' }, to: { type: 'string' }, group_by: { type: 'string', enum: ['designer', 'brand', 'type', 'classification', 'day', 'week', 'month'] }, designer: { type: 'string' }, brand: { type: 'string' }, classification: { type: 'string', enum: ['internal', 'external', 'any'] } }, required: ['group_by'] } },
  { name: 'my_notes', description: 'Search the notes this person can see, and list open action items (theirs by default).', input_schema: { type: 'object', properties: { text: { type: 'string' }, open_actions_only: { type: 'boolean' } } } },
  { name: 'navigate', description: 'Open a dashboard section and optionally set the filters (designer, brand, creative type, Internal/External), or the Reports period. Use when the person asks to see, show, open or go to something.', input_schema: { type: 'object', properties: { section: { type: 'string', enum: ['overview', 'standup', 'tasks', 'notes', 'team', 'reports', 'health', 'access'] }, designer: { type: 'string' }, brand: { type: 'string' }, type: { type: 'string' }, classification: { type: 'string', enum: ['internal', 'external', 'any'] }, clear_filters: { type: 'boolean' }, report_period: { type: 'string', enum: ['this-month', 'last-month', 'this-quarter', 'last-quarter', 'ytd', 'last-12', 'all'] } }, required: ['section'] } },
  { name: 'open_task', description: 'Open one task\'s detail window on screen.', input_schema: { type: 'object', properties: { id: { type: 'string', description: 'Task ID such as SRAP372.' } }, required: ['id'] } },
  { name: 'update_task', description: 'Change a task in the sheet. Only after the person explicitly confirmed this exact change. Editors and Admins only; the screen asks them to confirm too.', input_schema: { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string', enum: ['To be picked', 'WIP', 'Under review', 'Shared', 'Changes requested', 'Delivered', 'Rejected', 'No update', 'Hold', 'Deprioritised'] }, eta: { type: 'string', description: 'YYYY-MM-DD' }, designer: { type: 'string' }, priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'P3'] } }, required: ['id'] } }
];
ASSIST_TOOLS[ASSIST_TOOLS.length - 1].cache_control = { type: 'ephemeral' };
// Only text, tool calls, tool results and the model's own thinking blocks are relayed; anything else is dropped.
function assistClean_(messages) {
  if (!Array.isArray(messages)) return null;
  const ok = { text: 1, tool_use: 1, tool_result: 1, thinking: 1, redacted_thinking: 1 };
  const out = messages.slice(-40).map(function (m) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) return null;
    if (typeof m.content === 'string') return { role: m.role, content: m.content.slice(0, 4000) };
    if (!Array.isArray(m.content)) return null;
    return { role: m.role, content: m.content.filter(function (b) { return b && ok[b.type]; }) };
  }).filter(function (m) { return m && (typeof m.content === 'string' ? m.content : m.content.length); });
  // Start at a question the person typed or said, never at a tool result whose call was cut off.
  while (out.length && !(out[0].role === 'user' && (typeof out[0].content === 'string' || out[0].content.some(function (b) { return b.type === 'text'; }) && !out[0].content.some(function (b) { return b.type === 'tool_result'; })))) out.shift();
  return JSON.stringify(out).length > 120000 ? null : out;
}
function assist_(user, body) {
  const prov = assistProvider_();
  if (prov === 'none') return { ok: false, error: 'not_configured' };
  const key = '' /* free-only: paid $1 is never used */;
  const M = ASSIST_MODELS[prov];
  if (!assistLimit_(user.email, 'ast', 40)) return { ok: false, error: 'Too many questions in a short time. Try again in a few minutes.' };
  const messages = assistClean_(body.messages);
  if (!messages || !messages.length) return { ok: false, error: 'Nothing to answer.' };
  const ctx = body.context || {};
  const who = 'Signed-in person: ' + (displayName_(user) || user.email) + ' (' + user.email + '), role ' + user.role + (user.role === 'Viewer' ? ' (view only: cannot change tasks)' : user.role === 'Editor' ? ' (can edit tasks)' : ' (admin)') + '.\n' +
    'Now: ' + Utilities.formatDate(new Date(), 'Asia/Kolkata', "EEEE d MMMM yyyy, h:mm a") + ' IST.\n' +
    'On screen: ' + String(ctx.page || 'overview').slice(0, 40) + (ctx.filters ? '; filters: ' + String(ctx.filters).slice(0, 200) : '') + '.' +
    (ctx.reply ? '\nReply language: ' + String(ctx.reply).replace(/[^A-Za-z ()-]/g, '').slice(0, 40) + '.' : '') +
    (ctx.snap ? '\nLive numbers for the current filters (answer simple count questions from these directly; call a tool only for task lists, names, dates or anything not here): ' + String(ctx.snap).slice(0, 1500) : '');
  if (prov === 'gemini') return gemini_(messages, who);
  // Gemini-only fields are dropped if the admin switched to Claude mid-conversation.
  messages.forEach(function (m) { if (Array.isArray(m.content)) m.content.forEach(function (b) { delete b.sig; }); });
  const req = {
    model: M.id, max_tokens: 4000,
    output_config: { effort: 'low' },
    system: [{ type: 'text', text: ASSIST_SYSTEM, cache_control: { type: 'ephemeral' } }, { type: 'text', text: who }],
    tools: ASSIST_TOOLS,
    messages: messages
  };
  Object.assign(req, M.extra); if (M.fallback) req.fallbacks = 'default';
  let res;
  try {
    res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: Object.assign({ 'x-api-key': key, 'anthropic-version': '2026-10-21' }, M.fallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}), payload: JSON.stringify(req) });
  } catch (err) { return { ok: false, error: 'Could not reach the assistant service.' }; }
  const code = res.getResponseCode(); let out = {};
  try { out = JSON.parse(res.getContentText()); } catch (err) { out = {}; }
  if (code !== 200) {
    const m = out.error && out.error.message ? String(out.error.message).slice(0, 200) : 'HTTP ' + code;
    return { ok: false, error: code === 429 || code === 529 ? 'The assistant is busy. Try again in a moment.' : code === 401 ? 'The assistant key in Script properties is not valid.' : 'Assistant error: ' + m };
  }
  if (out.stop_reason === 'refusal') return { ok: true, stop_reason: 'refusal', content: [] };
  return { ok: true, stop_reason: out.stop_reason, content: out.content || [] };
}
/* ---- Voice ----
 * Speech is made in parts so it can start at once: the first sentence is synthesised inside the same request as the
 * answer (attachVoice_), so the text and the voice arrive together, and the rest is fetched by the browser while the
 * first part plays. Several parts are synthesised in parallel (UrlFetchApp.fetchAll). Voices: Google Cloud Chirp 3 HD
 * when GOOGLE_TTS_KEY is set (fastest), else Gemini text-to-speech with the free GEMINI_API_KEY. */
/* The voice's language follows the script of what is read out (Devanagari is Marathi when the conversation is Marathi). */
const VOICE_LANGS = { 'en-IN': 'Indian English', 'hi-IN': 'Hindi', 'mr-IN': 'Marathi', 'bn-IN': 'Bengali', 'ta-IN': 'Tamil', 'te-IN': 'Telugu', 'gu-IN': 'Gujarati', 'kn-IN': 'Kannada', 'ml-IN': 'Malayalam', 'pa-IN': 'Punjabi' };
function voiceLang_(text, pref) {
  const t = String(text || '');
  if (/[\u0980-\u09FF]/.test(t)) return 'bn-IN'; if (/[\u0B80-\u0BFF]/.test(t)) return 'ta-IN'; if (/[\u0C00-\u0C7F]/.test(t)) return 'te-IN';
  if (/[\u0A80-\u0AFF]/.test(t)) return 'gu-IN'; if (/[\u0C80-\u0CFF]/.test(t)) return 'kn-IN'; if (/[\u0D00-\u0D7F]/.test(t)) return 'ml-IN'; if (/[\u0A00-\u0A7F]/.test(t)) return 'pa-IN';
  if (/[\u0900-\u097F]/.test(t)) return pref === 'mr-IN' ? 'mr-IN' : 'hi-IN';
  return 'en-IN';
}
function spokenOf_(text) {
  const parts = String(text || '').split(/\s*<<say>>\s*/);
  return String(parts[1] || parts[0] || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_#`>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 900);
}
// First part: just the first sentence (joined with the next only if under 25 characters) so it is quick to make; then parts of up to ~420.
function voiceChunks_(text) {
  const sentences = String(text).split(/(?<=[.!?।])\s+/).filter(Boolean), out = []; let cur = '';
  sentences.forEach(function (x) {
    const cap = out.length ? 420 : 170, joined = (cur ? cur + ' ' : '') + x;
    if (!cur || (out.length ? joined.length <= cap : cur.length < 25 && joined.length <= cap)) cur = joined; else { out.push(cur); cur = x; }
  });
  if (cur) out.push(cur);
  return out.slice(0, 5);
}
function ttsReady_() {
  const p = PropertiesService.getScriptProperties();
  return !!('' /* free-only: paid $1 is never used */ || (p.getProperty('GEMINI_API_KEY') && !CacheService.getScriptCache().get('tts-off')));
}
function ttsKey_(lang, text) { return 'tts2:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, lang + text)); }
// Synthesises several texts at once; returns [{ a, m } | null] in the same order.
function ttsMany_(texts, lang) {
  const props = PropertiesService.getScriptProperties(), key = '' /* free-only: paid $1 is never used */, gk = props.getProperty('GEMINI_API_KEY');
  const cache = CacheService.getScriptCache(), out = texts.map(function () { return null; }), todo = [];
  texts.forEach(function (t, i) { const hit = cache.get(ttsKey_(lang, t)); if (hit) { try { out[i] = JSON.parse(hit); return; } catch (e) { /* re-make */ } } todo.push(i); });
  if (!todo.length) return out;
  let reqs, model = '';
  if (key) {
    reqs = todo.map(function (i) { return { url: 'https://texttospeech.googleapis.com/v1/text:synthesize?key=' + encodeURIComponent(key), method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ input: { text: texts[i] }, voice: { languageCode: lang, name: lang + '-Chirp3-HD-Aoede' }, audioConfig: { audioEncoding: 'MP3', speakingRate: 1.0 } }) }; });
  } else if (gk && !cache.get('tts-off')) {
    model = props.getProperty('GEMINI_TTS_MODEL') || props.getProperty('GEMINI_TTS_OK') || 'gemini-2.5-flash-preview-tts';
    reqs = todo.map(function (i) { return { url: 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { 'x-goog-api-key': gk },
      payload: JSON.stringify(geminiTtsBody_(texts[i], lang)) }; });
  } else return out;
  let res = []; try { res = UrlFetchApp.fetchAll(reqs); } catch (e) { res = []; }
  let limited = 0;
  todo.forEach(function (i, j) {
    const r = res[j]; let got = null;
    if (r && r.getResponseCode() === 200) {
      try {
        const body = JSON.parse(r.getContentText());
        if (key) got = body.audioContent ? { a: body.audioContent, m: 'audio/mp3' } : null;
        else { const part = ((((body.candidates || [])[0] || {}).content || {}).parts || []).filter(function (x) { return x.inlineData; })[0]; if (part) got = { a: part.inlineData.data, m: part.inlineData.mimeType || 'audio/L16;rate=24000' }; }
      } catch (e) { got = null; }
    } else if (r && r.getResponseCode() === 429) limited++;
    else if (!key && gk) got = geminiSpeak_(gk, texts[i], lang); // model not available: try the others one by one
    if (got && got.a) { out[i] = got; if (got.a.length < 95000) cache.put(ttsKey_(lang, texts[i]), JSON.stringify(got), 21600); }
  });
  if (limited && !key && limited === todo.length && out.every(function (x) { return !x; })) cache.put('tts-off', '1', 900);
  return out;
}
// Adds the spoken parts of a final answer and the audio of the first part to the assist reply.
function attachVoice_(user, r, pref) {
  const text = (r.content || []).filter(function (c) { return c.type === 'text'; }).map(function (c) { return c.text; }).join(' ');
  const spoken = spokenOf_(text); if (!spoken) return;
  const lang = voiceLang_(spoken, pref && pref.lang), chunks = voiceChunks_(spoken);
  r.voice = { lang: lang, chunks: chunks, a0: null, off: !ttsReady_() };
  if (r.voice.off || !assistLimit_(user.email, 'tts', 80)) return;
  const a0 = ttsMany_([chunks[0]], lang)[0];
  if (a0) r.voice.a0 = { audio: a0.a, mime: a0.m }; else r.voice.off = !ttsReady_();
}
function speak_(user, body) {
  const props = PropertiesService.getScriptProperties();
  if (!'' /* free-only: paid $1 is never used */ && !props.getProperty('GEMINI_API_KEY')) return { ok: false, error: 'not_configured' };
  const many = Array.isArray(body.texts), texts = (many ? body.texts : [body.text]).map(function (t) { return String(t || '').slice(0, 700); }).filter(Boolean).slice(0, 5);
  if (!texts.length) return { ok: false };
  for (let i = 0; i < texts.length; i++) if (!assistLimit_(user.email, 'tts', 80)) return { ok: false, error: 'limit' };
  const lang = voiceLang_(texts.join(' '), body.lang);
  const res = ttsMany_(texts, lang);
  if (many) return { ok: true, items: res.map(function (x) { return x ? { audio: x.a, mime: x.m } : null; }) };
  if (!res[0]) return { ok: false, error: 'tts unavailable' };
  return { ok: true, audio: res[0].a, mime: res[0].m };
}
function geminiTtsBody_(text, lang) {
  const style = 'Read this aloud in natural, conversational ' + (VOICE_LANGS[lang] || 'Indian English') + ' as a warm, friendly young Indian woman talking to a colleague (always the same calm, clear voice); pronounce English words and names the Indian way: ';
  return { contents: [{ role: 'user', parts: [{ text: style + text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } } } };
}
function geminiSpeak_(gk, text, lang) {
  const props = PropertiesService.getScriptProperties();
  const models = [props.getProperty('GEMINI_TTS_MODEL'), props.getProperty('GEMINI_TTS_OK'), 'gemini-2.5-flash-preview-tts', 'gemini-2.5-flash-tts', 'gemini-flash-tts-latest', 'gemini-2.5-pro-preview-tts'].filter(function (m, i, a) { return m && a.indexOf(m) === i; });
  const style = 'Read this aloud in natural, conversational ' + (VOICE_LANGS[lang] || 'Indian English') + ' as a warm, friendly young Indian woman talking to a colleague (always the same calm, clear voice); pronounce English words and names the Indian way: ';
  for (let i = 0; i < models.length; i++) {
    const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + models[i] + ':generateContent', { method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { 'x-goog-api-key': gk },
      payload: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: style + text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } } } }) });
    if (res.getResponseCode() === 429) return null;
    if (res.getResponseCode() !== 200) continue;
    const part = ((((JSON.parse(res.getContentText()).candidates || [])[0] || {}).content || {}).parts || []).filter(function (p) { return p.inlineData; })[0];
    if (part) { props.setProperty('GEMINI_TTS_OK', models[i]); return { a: part.inlineData.data, m: part.inlineData.mimeType || 'audio/L16;rate=24000' }; }
  }
  return null;
}

/* ---- Google Gemini (free tier from aistudio.google.com) ----
 * The browser keeps the conversation in the same shape for every provider; here it is translated to Gemini's
 * format and back. GEMINI_MODEL (script property) can pin a model; the default alias follows Google's current Flash model.
 * Note: on the free tier Google may use requests to improve its products. */
function geminiSchema_(x) {
  if (Array.isArray(x)) return x.map(geminiSchema_);
  if (!x || typeof x !== 'object') return x;
  const o = {}; Object.keys(x).forEach(function (k) { if (k !== 'cache_control' && k !== 'additionalProperties') o[k] = geminiSchema_(x[k]); }); return o;
}
function gemini_(messages, who) {
  const props = PropertiesService.getScriptProperties(), key = props.getProperty('GEMINI_API_KEY');
  // testFasty() times the free models and saves the fastest that works (GEMINI_TUNE); GEMINI_MODEL overrides it.
  let tune = {}; try { tune = JSON.parse(props.getProperty('GEMINI_TUNE') || '{}'); } catch (e) { tune = {}; }
  const model = props.getProperty('GEMINI_MODEL') || tune.model || 'gemini-flash-lite-latest';
  const names = {};
  const contents = messages.map(function (m) {
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content, parts = [];
    blocks.forEach(function (b) {
      if (b.type === 'text' && b.text) parts.push({ text: b.text });
      else if (b.type === 'tool_use') { names[b.id] = b.name; const fc = { functionCall: { name: b.name, args: b.input || {} } }; if (b.sig) fc.thoughtSignature = b.sig; parts.push(fc); }
      else if (b.type === 'tool_result') { let r; try { r = JSON.parse(b.content); } catch (e) { r = { result: String(b.content) }; } parts.push({ functionResponse: { name: names[b.tool_use_id] || String(b.tool_use_id).split('__')[1] || 'tool', response: Array.isArray(r) ? { result: r } : r } }); }
    });
    return parts.length ? { role: m.role === 'assistant' ? 'model' : 'user', parts: parts } : null;
  }).filter(Boolean);
  const req = {
    systemInstruction: { parts: [{ text: ASSIST_SYSTEM + '\n\n' + who }] },
    contents: contents,
    tools: [{ functionDeclarations: ASSIST_TOOLS.map(function (t) { return { name: t.name, description: t.description, parameters: geminiSchema_(t.input_schema) }; }) }],
    generationConfig: Object.assign({ temperature: 0.3, maxOutputTokens: 900 }, tune.model === model && tune.thinking ? { thinkingConfig: tune.thinking } : {})
  };
  let res;
  try { res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', { method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { 'x-goog-api-key': key }, payload: JSON.stringify(req) }); }
  catch (err) { return { ok: false, error: 'busy' }; }
  const code = res.getResponseCode(); let out = {}; try { out = JSON.parse(res.getContentText()); } catch (e) { out = {}; }
  if (code === 429 || code >= 500) return { ok: false, error: 'busy' };
  if (code !== 200) return { ok: false, error: code === 400 || code === 403 ? 'The Gemini key or model in Script properties is not valid (' + String((out.error || {}).message || code).slice(0, 120) + ').' : 'Assistant error ' + code };
  const cand = (out.candidates || [])[0];
  if (!cand || !cand.content) return { ok: true, stop_reason: (out.promptFeedback || {}).blockReason || (cand && cand.finishReason === 'SAFETY') ? 'refusal' : 'end_turn', content: [] };
  const content = [], n = Utilities.getUuid().slice(0, 8);
  (cand.content.parts || []).forEach(function (pt, i) {
    if (pt.functionCall) { const b = { type: 'tool_use', id: 'g' + n + i + '__' + pt.functionCall.name, name: pt.functionCall.name, input: pt.functionCall.args || {} }; if (pt.thoughtSignature) b.sig = pt.thoughtSignature; content.push(b); }
    else if (pt.text && !pt.thought) content.push({ type: 'text', text: pt.text });
  });
  return { ok: true, stop_reason: content.some(function (b) { return b.type === 'tool_use'; }) ? 'tool_use' : 'end_turn', content: content };
}

/** Run from the Apps Script editor (choose testFasty, then Run). It checks the key, times the free Gemini models
 *  (with thinking off where the model allows), saves the fastest that works for Fasty, then runs a full Fasty request. */
function testFasty() {
  const p = PropertiesService.getScriptProperties(), prov = assistProvider_(), gk = p.getProperty('GEMINI_API_KEY') || '';
  console.log('1. Provider: ' + prov + ' | GEMINI_API_KEY set: ' + !!gk + ' (' + gk.length + ' characters) | model setting: ' + settings_().model);
  if (prov === 'none') { console.log('No AI key found. Add GEMINI_API_KEY under Project Settings > Script properties.'); return; }
  if (prov === 'gemini') { const best = tuneGemini_(true); if (!best) return; console.log('3. Saved for Fasty: ' + best.model + (best.thinking ? ' ' + JSON.stringify(best.thinking) : '') + ' (' + best.ms + ' ms)'); }

  const t0 = Date.now();
  const res = assist_({ email: 'test@local', name: 'Test', role: 'Viewer' }, { messages: [{ role: 'user', content: [{ type: 'text', text: 'aaj kitne tasks overdue hain?' }] }] });
  console.log('4. Full Fasty request: ' + (Date.now() - t0) + ' ms: ' + JSON.stringify(res).slice(0, 400));
  console.log(res.ok ? 'Fasty is working.' : 'Fasty is NOT working: ' + res.error);
}

/* Times the free Gemini models (thinking off where allowed) and saves the fastest that works as GEMINI_TUNE. */
function tuneGemini_(log) {
  const p = PropertiesService.getScriptProperties(), gk = p.getProperty('GEMINI_API_KEY'); if (!gk) return null;
  const tries = [
    ['gemini-flash-lite-latest', { thinkingBudget: 0 }], ['gemini-flash-lite-latest', null],
    ['gemini-2.5-flash-lite', { thinkingBudget: 0 }], ['gemini-flash-latest', { thinkingBudget: 0 }],
    ['gemini-flash-latest', { thinkingLevel: 'low' }], ['gemini-2.5-flash', { thinkingBudget: 0 }], ['gemini-flash-latest', null]];
  let best = null;
  tries.forEach(function (tr) {
    if (best && best.ms < 4000) return;
    const body = { contents: [{ role: 'user', parts: [{ text: 'Reply with: ok' }] }], generationConfig: tr[1] ? { thinkingConfig: tr[1] } : {} };
    const t = Date.now(); let code = 0, txt = '';
    try { const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + tr[0] + ':generateContent', { method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': gk }, muteHttpExceptions: true, payload: JSON.stringify(body) }); code = r.getResponseCode(); txt = r.getContentText(); } catch (e) { txt = String(e); }
    const ms = Date.now() - t;
    if (log) console.log('2. ' + tr[0] + (tr[1] ? ' ' + JSON.stringify(tr[1]) : ' (default thinking)') + ': HTTP ' + code + ' in ' + ms + ' ms' + (code === 200 ? '' : ' ' + txt.slice(0, 160)));
    if (code === 200 && (!best || ms < best.ms)) best = { model: tr[0], thinking: tr[1], ms: ms };
  });
  if (best) p.setProperty('GEMINI_TUNE', JSON.stringify({ model: best.model, thinking: best.thinking, at: Date.now(), ms: best.ms }));
  else if (log) console.log('No Gemini model answered. Check the key in AI Studio (it should start with AIza) and the Rate Limit page.');
  return best;
}
/* One-time, asked for by the owner on 27 Nov 2026: Trishla (trishla.raj@shiprocket.com) on the team list as an
 * Editor, also written as "Trishla Raj" and her email, with the team's default access. Her Google profile name reads
 * "T - Inactive User"; the team-list name is shown instead. */
function trishlaSetup_() {
  const email = 'trishla.raj@shiprocket.com', name = 'Trishla', aliases = 'Trishla Raj, ' + email;
  { // the owner asked for "Trishla": rename a "Trishla Raj" row from the first run instead of adding a second one
    const sh = openTab_(teamSource_()), w = sh.getDataRange().getValues(), hd = w[0].map(function (h) { return String(h).trim().toLowerCase(); });
    const cn = hd.findIndex(function (h) { return /^name/.test(h); });
    const has = w.some(function (r, i) { return i > 0 && String(r[cn]).trim().toLowerCase() === 'trishla'; });
    if (cn >= 0 && !has) for (let i = 1; i < w.length; i++) if (String(w[i][cn]).trim().toLowerCase() === 'trishla raj') { sh.getRange(i + 1, cn + 1).setValue(name); break; }
  }
  const out = setMember_({ name: name, status: 'Active', role: 'Editor', aliases: aliases });
  if (!out.ok) throw new Error(out.error);
  const sheet = openTab_(teamSource_()), v = sheet.getDataRange().getValues();
  const head = v[0].map(function (h) { return String(h).trim().toLowerCase(); });
  const cN = head.findIndex(function (h) { return /^name/.test(h); }), cA = head.findIndex(function (h) { return /also|alias/.test(h); });
  for (let i = 1; i < v.length; i++) if (cA >= 0 && String(v[i][cN]).trim().toLowerCase() === name.toLowerCase() && String(v[i][cA]).trim() !== aliases) sheet.getRange(i + 1, cA + 1).setValue(aliases);
  const u = userByEmail_(email);
  if (u) updateUser_(u, { name: name, role: 'Editor', status: 'Approved', perms: JSON.stringify(teamPerms_()) });
  audit_([Object.assign({ who: 'system', role: 'Admin', action: 'Team member set up', record: name, details: 'Editor; also written as ' + aliases + '; team default access' })]);
}
/* One-time, asked for by the owner on 27 Nov 2026: delete the old Inactive team-list row "T - Inactive User" (Trishla's
 * Google profile name, so she was matched to it). Only that exact row, only when it is Inactive and no task names it. */
function dropOldTrishla_() {
  const sh = openTab_(teamSource_()), v = sh.getDataRange().getValues(), hd = v[0].map(function (h) { return String(h).trim().toLowerCase(); });
  const cn = hd.findIndex(function (h) { return /^name/.test(h); }), cs = hd.findIndex(function (h) { return /^status/.test(h); });
  const norm = function (x) { return String(x).replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase(); };
  for (let i = v.length - 1; i >= 1; i--) {
    if (norm(v[i][cn]) !== 't - inactive user' || !/inactive/i.test(String(v[i][cs]))) continue;
    const used = (norm(JSON.stringify(readAll_().sources)).split('t - inactive user').length - 1) > 1; // once is the team list itself
    if (used) throw new Error('tasks still name T - Inactive User');
    sh.deleteRow(i + 1);
    audit_([{ who: 'system', role: 'Admin', action: 'Team member removed', sheet: sh.getParent().getName(), tab: sh.getName(), record: 'T - Inactive User', row: i + 1, details: 'Old inactive row for Trishla, removed at the owner\'s request' }]);
  }
  clearCache_(); bumpVersion_();
}
/* One-time, asked for by the owner (27 and 30 Nov 2026): remove Trishla's old Inactive team-list row(s). The dashboard
 * hides inactive people's names, so the row showed as "T - Inactive User"; its real name is Trishla / Trishla Raj or it
 * lists trishla.raj@shiprocket.com. Only Inactive rows are removed; her Active "Trishla" row is kept. */
function dropInactiveTrishla_() {
  const sh = openTab_(teamSource_()), v = sh.getDataRange().getValues(), hd = v[0].map(function (h) { return String(h).trim().toLowerCase(); });
  const cn = hd.findIndex(function (h) { return /^name/.test(h); }), cs = hd.findIndex(function (h) { return /^status/.test(h); }), ca = hd.findIndex(function (h) { return /also|alias/.test(h); });
  if (cn < 0 || cs < 0) throw new Error('team list needs Name and Status columns');
  let active = false; const gone = [];
  for (let i = 1; i < v.length; i++) { const n = String(v[i][cn]).trim().toLowerCase(); if (/^trishla\b/.test(n) && !/inactive|left|former|^no$/i.test(String(v[i][cs]).trim())) active = true; }
  if (!active) throw new Error('no Active Trishla row yet; nothing removed');
  for (let i = v.length - 1; i >= 1; i--) {
    const n = String(v[i][cn]).trim(), st = String(v[i][cs]).trim(), al = ca >= 0 ? String(v[i][ca]).toLowerCase() : '';
    if (!/inactive|left|former|^no$/i.test(st)) continue;
    if (!/^trishla\b/i.test(n) && al.indexOf('trishla.raj@shiprocket.com') < 0) continue;
    sh.deleteRow(i + 1); gone.push(n + ' (row ' + (i + 1) + ')');
  }
  if (gone.length) audit_([{ who: 'system', role: 'Admin', action: 'Team member removed', sheet: sh.getParent().getName(), tab: sh.getName(), record: 'Trishla', details: 'Old Inactive row(s) removed at the owner\'s request: ' + gone.join(', ') }]);
  clearCache_(); bumpVersion_(); try { CacheService.getScriptCache().remove('users'); } catch (e) {}
}
/* Housekeeping on the 10-minute timer, so nobody has to run anything by hand:
 * - once: replace SESSION_SECRET and API_KEY (their values were shared in a screenshot on 10 Nov 2026; everyone signs in again);
 * - pick the fastest working Gemini model when there is none yet, then once a week. */
function maintenance_() {
  const p = PropertiesService.getScriptProperties();
  if (!secondary_() && !p.getProperty('TRISHLA_2026_11_30')) { try { dropInactiveTrishla_(); p.setProperty('TRISHLA_2026_11_30', new Date().toISOString()); } catch (e) { console.log('trishla inactive rows: ' + e); } }
  if (!secondary_() && !p.getProperty('TRISHLA_2026_11_27c')) { try { dropOldTrishla_(); p.setProperty('TRISHLA_2026_11_27c', new Date().toISOString()); } catch (e) { console.log('trishla old row: ' + e); } }
  if (!secondary_() && !p.getProperty('TRISHLA_2026_11_27b')) { try { trishlaSetup_(); p.setProperty('TRISHLA_2026_11_27b', new Date().toISOString()); } catch (e) { console.log('trishla: ' + e); } }
  if (!secondary_() && p.getProperty('TEAM_PERMS_2026_11_27') && !p.getProperty('TEAM_PERMS_2026_11_27b')) { try { applyTeamDefaults_(/^(trishla|shivam)/i); p.setProperty('TEAM_PERMS_2026_11_27b', new Date().toISOString()); } catch (e) { console.log('team defaults b: ' + e); } }
  if (!secondary_() && !p.getProperty('TEAM_PERMS_2026_11_27')) { try { applyTeamDefaults_(); p.setProperty('TEAM_PERMS_2026_11_27', new Date().toISOString()); } catch (e) { console.log('team defaults: ' + e); } }
  // server errors that have not come back for 3 hours are fixed (usually by an update): close them
  try { const cut = Date.now() - 3 * 3600e3; issueRows_().forEach(function (x) { if (x.status === 'Open' && x.area === 'Server' && /^Request failed/.test(x.title) && x.last && new Date(x.last).getTime() < cut) issueResolveKey_(x.key, 'Automatic check: not seen for 3 hours'); }); } catch (e) { console.log('stale issues: ' + e); }
  if (!p.getProperty('ROLES_2026_11_10')) { try { seedRoles_(); p.setProperty('ROLES_2026_11_10', new Date().toISOString()); } catch (e) { console.log('roles: ' + e); } }
  if (!p.getProperty('ROTATED_2026_11_10')) {
    p.setProperty('SESSION_SECRET', newSecret_());
    p.setProperty('API_KEY', Utilities.getUuid().replace(/-/g, ''));
    p.setProperty('ROTATED_2026_11_10', new Date().toISOString());
    try { audit_([{ who: Session.getEffectiveUser().getEmail(), role: 'Script owner', action: 'Signed everyone out', details: 'Secrets replaced automatically after they were shared in a screenshot', via: 'Apps Script' }]); } catch (e) { /* log optional */ }
  }
  if (!p.getProperty('DELIV_REMOVED_2026_11_10')) { try { const r = removeDeliveredOn_(); if (r.ok) p.setProperty('DELIV_REMOVED_2026_11_10', new Date().toISOString()); console.log('delivered on removed: ' + JSON.stringify(r)); } catch (e) { console.log('delivered on removed: ' + e); } }
  if (p.getProperty('GEMINI_API_KEY')) {
    let tune = {}; try { tune = JSON.parse(p.getProperty('GEMINI_TUNE') || '{}'); } catch (e) { tune = {}; }
    if (!tune.model || !tune.at || Date.now() - tune.at > 7 * 864e5) tuneGemini_(false);
  }
  if (p.getProperty('NOTES_BACKUP_DAY') !== Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd') && hasAccessBook_()) { try { notesBackup_(); p.setProperty('NOTES_BACKUP_DAY', Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd')); } catch (e) { console.log('notes backup: ' + e); } }
  if (!p.getProperty('OWN_TASKS_2026_11_15') && hasAccessBook_()) {
    try { const moved = []; users_().list.forEach(function (u) { if (u.role === 'Admin' || u.owner || isOwner_(u.email)) return; const o = u.perms || null; if (o && o.scope === 'all') { const np = Object.assign({}, o); delete np.scope; updateUser_(u, { perms: JSON.stringify(np) }); moved.push(u.email); } });
      p.setProperty('OWN_TASKS_2026_11_15', new Date().toISOString()); if (moved.length) audit_([{ who: 'Automatic change', role: 'System', action: 'Permissions changed', field: 'Tasks they can see', before: 'All tasks', after: 'Only their own', details: moved.join(', ') }]); } catch (e) { console.log('own tasks: ' + e); }
  }
  // One time (Nov 2026): close issues caused by a bug now fixed (updating a repeated issue wrote one column too many)
  // and harmless page-animation interruptions.
  if (!p.getProperty('ISSUE_CLEANUP_2026_11_16') && hasAccessBook_()) {
    try { issueRows_().forEach(function (x) { if (x.status === 'Open' && (/number of columns in the data does not match/i.test(x.details) || /Transition was aborted|invalid state/i.test(x.title))) issueResolveKey_(x.key, 'Automatic fix (16 Nov)'); }); p.setProperty('ISSUE_CLEANUP_2026_11_16', new Date().toISOString()); } catch (e) { console.log('issue cleanup: ' + e); }
  }
  // One time (Nov 2026): status switches saved with the old default (on) go back to the new default (off) for non-Admins.
  if (!p.getProperty('STATUS_DEFAULT_2026_11_15') && hasAccessBook_()) {
    try { const moved = []; users_().list.forEach(function (u) { if (u.role === 'Admin' || u.owner || isOwner_(u.email)) return; const o = u.perms || null; if (o && o.status === true) { const np = Object.assign({}, o); delete np.status; updateUser_(u, { perms: JSON.stringify(np) }); moved.push(u.email); } });
      p.setProperty('STATUS_DEFAULT_2026_11_15', new Date().toISOString()); if (moved.length) audit_([{ who: 'Automatic change', role: 'System', action: 'Permissions changed', field: 'Change design status', before: 'On', after: 'Off (submitting the link moves the task to Under review)', details: moved.join(', ') }]); } catch (e) { console.log('status default: ' + e); }
  }
  autoUpdate_(false);
}

/* ============================ Automatic updates ============================
 * Every 10 minutes the web app checks GitHub for a newer Code.gs (and appsscript.json). If there is one, it checks the
 * code parses, installs it with the Apps Script API (Config.gs, with the private links, is never touched), saves a new
 * version and points the live web app deployment at it. Nobody has to copy, paste or deploy again.
 * Needs, once: the Apps Script API switched on at script.google.com/home/usersettings, and the two script.* permissions.
 * If GitHub's appsscript.json asks for new permissions, it is not installed automatically: the System check asks the owner. */
const UPDATE_SRC = 'https://raw.githubusercontent.com/anmolpickrr/Tracker/main/apps-script/';
// Google's own services sometimes answer "busy" or "unavailable" for a few seconds (HTTP 429, 500, 502, 503, 504,
// timeouts). These are not faults in the dashboard: they are retried, and only reported when they keep happening.
/* Google's own error text, said plainly for the person who saw it (the Issues page keeps the original). */
function plainError_(m) {
  if (/violates the data validation/i.test(m)) return 'The sheet\'s dropdown in that column does not accept this value. Pick one of its options, or add it to the dropdown in the sheet. (' + m.slice(0, 160) + ')';
  if (/protected cell|protected range|trying to edit a protected/i.test(m)) return 'That column is protected in the sheet, so the dashboard cannot write to it. In the sheet, let the dashboard\'s Google account edit it (Data → Protect sheets and ranges).';
  if (/do not have permission|don.t have permission|access denied/i.test(m)) return 'The dashboard\'s Google account cannot edit this sheet. Share the sheet with it as an editor.';
  if (transient_(m)) return 'Google Sheets was busy for a moment. The dashboard retries by itself; if it keeps happening, try again in a minute.';
  return m;
}
function transient_(m) { return /HTTP (429|500|502|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|Service (is currently )?unavailable|temporarily|try again|timed? ?out|Address unavailable|Service error|Internal error|backendError|rateLimit/i.test(String(m || '')); }
// Run fn up to 3 times while it fails with a temporary error (waits 2 s, then 6 s).
function withRetry_(fn) { let last; for (let i = 0; i < 3; i++) { try { return fn(); } catch (e) { last = e; if (!transient_(e && e.message || e) || i === 2) throw e; Utilities.sleep(i ? 6000 : 2000); } } throw last; }
// A check that fails only counts after it failed `times` runs in a row (a run every 10 minutes); a pass resets it.
function persistent_(key, bad, times) { const c = CacheService.getScriptCache(), k = 'pf:' + key, n = bad ? (Number(c.get(k)) || 0) + 1 : 0; if (bad) c.put(k, String(n), 21600); else c.remove(k); return bad && n >= (times || 2); }
function updateStatus_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('UPDATE_STATUS') || '{}'); } catch (e) { return {}; } }
function hash_(t) { return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, t)); }
function autoUpdate_(log) {
  let ghHash = '';
  try { autoUpdateRun_(log, function (h) { ghHash = h; }); } finally { reportDeploy_(ghHash); }
}
function autoUpdateRun_(log, seen) {
  const p = PropertiesService.getScriptProperties(), st = updateStatus_(), say = function (m) { if (log) console.log(m); };
  const save = function (o) { p.setProperty('UPDATE_STATUS', JSON.stringify(Object.assign(st, o, { checked: Date.now() }))); };
  if (p.getProperty('AUTO_UPDATE') === 'off') { say('Automatic updates are off (script property AUTO_UPDATE = off).'); return; }
  try {
    const get = function (f) { return withRetry_(function () { const r = UrlFetchApp.fetch(UPDATE_SRC + f + '?t=' + Date.now(), { muteHttpExceptions: true }); if (r.getResponseCode() !== 200) throw new Error('GitHub ' + f + ': HTTP ' + r.getResponseCode()); return r.getContentText(); }); };
    const code = get('Code.gs'), manifest = get('appsscript.json'), h = hash_(code + manifest); seen(h);
    if (h === st.hash) {
      // Waiting for the one-click switch: clear the note once the live web app runs the installed version.
      if (/needs one click/.test(st.err || '')) { try { const r = UrlFetchApp.fetch('https://script.googleapis.com/v1/projects/' + ScriptApp.getScriptId() + '/deployments', { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true }); const ds = (JSON.parse(r.getContentText()).deployments || []).filter(function (d) { return d.deploymentConfig && d.deploymentConfig.versionNumber; }); if (ds.some(function (d) { return d.deploymentConfig.versionNumber >= st.version; })) { save({ err: '', busy: 0 }); say('Live on version ' + st.version + '.'); } else say(st.err); } catch (e) { /* try again next run */ } return; }
      say('Already up to date (' + (st.version ? 'version ' + st.version : 'no version yet') + ').'); save({ err: '', busy: 0 }); return; }
    // Pushes often come in bursts and every install uses one of the 200 versions Google allows: install a new
    // GitHub code only once it has stayed the same for 15 minutes (updateNow installs at once).
    if (!log) { if (st.pending !== h) { save({ pending: h, pendingAt: Date.now(), busy: 0 }); say('New code on GitHub; installing once it is unchanged for 15 minutes.'); return; }
      if (Date.now() - (st.pendingAt || 0) < 15 * 60e3) { say('Waiting for the GitHub code to settle.'); return; } }
    // Safety: the new code must parse and still be the dashboard's web app.
    try { new Function(code); } catch (e) { if (e instanceof SyntaxError) { save({ err: 'The newest Code.gs on GitHub has an error and was not installed: ' + e.message }); say(st.err); return; } }
    if (!/function doPost\(/.test(code) || !/function doGet\(/.test(code)) { save({ err: 'The newest Code.gs on GitHub does not look complete; not installed.' }); return; }
    const token = ScriptApp.getOAuthToken(), id = ScriptApp.getScriptId(), api = 'https://script.googleapis.com/v1/projects/' + id;
    const call = function (method, path, body) { return withRetry_(function () {
      const r = UrlFetchApp.fetch(api + path, { method: method, contentType: 'application/json', headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true, payload: body ? JSON.stringify(body) : undefined });
      const t = r.getContentText(); if (r.getResponseCode() >= 300) throw new Error('Apps Script API ' + path + ': HTTP ' + r.getResponseCode() + ' ' + t.slice(0, 220)); return t ? JSON.parse(t) : {};
    }); };
    const content = call('get', '/content');
    const files = content.files.map(function (f) { return { name: f.name, type: f.type, source: f.source }; });
    const cur = files.filter(function (f) { return f.name === 'appsscript'; })[0];
    const scopes = function (m) { try { return (JSON.parse(m).oauthScopes || []).slice().sort().join(' '); } catch (e) { return ''; } };
    let newManifest = manifest, needsOwner = '';
    if (cur && scopes(cur.source) !== scopes(manifest)) { newManifest = cur.source; needsOwner = 'GitHub asks for new permissions. Paste appsscript.json from GitHub into Apps Script once and approve, then updates continue.'; }
    files.forEach(function (f) { if (f.name === 'Code') f.source = code; if (f.name === 'appsscript') f.source = newManifest; });
    call('put', '/content', { files: files });
    const ver = call('post', '/versions', { description: 'Automatic update from GitHub ' + Utilities.formatDate(new Date(), IST, 'd MMM yyyy, HH:mm') });
    // Point the live web app deployment (the one the dashboard uses) at the new version; the URL does not change.
    const deps = (call('get', '/deployments').deployments || []).filter(function (d) { return d.deploymentConfig && d.deploymentConfig.versionNumber && (d.entryPoints || []).some(function (e) { return e.entryPointType === 'WEB_APP'; }); });
    // Each web app deployment on its own: the old "Anyone" one can no longer be updated (Workspace rule) and is skipped,
    // while the company-only one ("Anyone within" the organisation) keeps updating itself.
    let moved = 0, refused = 0;
    deps.forEach(function (d) {
      try { call('put', '/deployments/' + d.deploymentId, { deploymentConfig: { scriptId: id, versionNumber: ver.versionNumber, manifestFileName: 'appsscript', description: 'Automatic update' } }); moved++; }
      catch (de) { if (/ANYONE access has been disabled/i.test(String(de.message || de))) refused++; else throw de; }
    });
    if (!moved && refused) {
      save({ hash: h, version: ver.versionNumber, at: Date.now(), busy: 0, err: 'New code is installed as version ' + ver.versionNumber + ' but no web app could be switched to it: the only deployment is shared with "Anyone", which your Workspace no longer allows. Use the company-only deployment (Deploy > New deployment > Web app > Who has access: Anyone within your organisation).' });
      say('Installed version ' + ver.versionNumber + '; no deployment could be updated.'); return; }
    save({ hash: needsOwner ? '' : h, version: ver.versionNumber, at: Date.now(), err: needsOwner, deployments: moved, busy: 0 });
    say('Installed version ' + ver.versionNumber + ' and updated ' + moved + ' web app deployment(s)' + (refused ? ' (' + refused + ' old "Anyone" one skipped)' : '') + '.' + (needsOwner ? ' ' + needsOwner : ''));
  } catch (e) {
    const m = String(e.message || e);
    const proj = (m.match(/project (\d+)/) || [])[1];
    // Google keeps at most 200 versions per script. Not a busy moment: it stays until old versions are deleted.
    if (/Cannot create more versions/i.test(m)) { save({ busy: 0, err: 'This script has reached Google\'s limit of 200 saved versions, so new code cannot go live. In Apps Script open Project history (clock icon), delete old versions (keep the newest few), then run updateNow once.' }); say('Version limit reached.'); return; }
    // Google's API busy for a moment: try again on the next run (10 minutes); only a problem if it lasts an hour.
    if (transient_(m) && !/has not been used|disabled|SERVICE_DISABLED/i.test(m)) { const n = (st.busy || 0) + 1; save({ busy: n, err: n >= 6 ? 'Google\'s Apps Script service has not answered for about an hour (' + m.slice(0, 120) + '). Updates continue by themselves when it is back; nothing to do unless this stays.' : '' }); say('Google was busy (' + n + ' in a row); trying again next run: ' + m); return; }
    // The code and a new version were installed, but Google refuses to re-point a web app shared with "Anyone"
    // because the domain admin has since restricted that. The live deployment keeps working; it just needs moving to the new version by hand.
    if (/ANYONE access has been disabled/i.test(m)) { save({ busy: 0, err: 'The new code is installed, but your Google Workspace admin no longer allows web apps shared with "Anyone", so it cannot be switched on automatically. In Apps Script: Deploy > Manage deployments > pencil > Version: New version > Deploy. If that is refused too, ask the Workspace admin to allow "Anyone" access for Apps Script web apps.' }); say('Automatic update failed: ' + m); return; }
    save({ busy: 0, err: proj && /has not been used|disabled|SERVICE_DISABLED/i.test(m) ? 'Enable the Apps Script API in this script\'s Google Cloud project: https://console.cloud.google.com/apis/library/script.googleapis.com?project=' + proj + ' (click Enable, wait 2 minutes, run updateNow).' : /has not been used|disabled|SERVICE_DISABLED|User has not enabled/i.test(m) ? 'Switch on "Google Apps Script API" at script.google.com/home/usersettings so updates can install themselves.' : /insufficient|PERMISSION_DENIED|scope/i.test(m) ? 'Automatic updates need permission: open Apps Script, run updateNow once and approve.' : 'Automatic update failed: ' + m.slice(0, 200) });
    say('Automatic update failed: ' + m);
  }
}
/* ============================ Both copies in sync ============================
 * Every update run (10 minutes) each copy writes one row about itself to the "Deployments" tab of the shared access
 * book: the code it has installed, the version the live web app serves, and the newest code on GitHub. The Bulk
 * dashboard and the deployCheck action compare the rows, so nobody has to open Deploy > Manage deployments. */
const DEPLOY_HEAD = ['Copy', 'Script ID', 'Installed code', 'GitHub code', 'Installed version', 'Live version', 'Updated at', 'Checked at', 'Note'];
function deploySheet_() {
  const ss = accessBook_(); let sh = ss.getSheetByName('Deployments');
  if (!sh) { sh = ss.insertSheet('Deployments'); sh.appendRow(DEPLOY_HEAD); sh.setFrozenRows(1); }
  return sh;
}
function liveVersion2_() {
  const r = UrlFetchApp.fetch('https://script.googleapis.com/v1/projects/' + ScriptApp.getScriptId() + '/deployments', { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) return '';
  // the company-only web app (the old "Anyone" one can no longer move, so it is left out)
  const deps = (JSON.parse(r.getContentText() || '{}').deployments || []).filter(function (d) { return d.deploymentConfig && d.deploymentConfig.versionNumber && (d.entryPoints || []).some(function (e) { const acc = String(((e.webApp || {}).entryPointConfig || {}).access || ''); return e.entryPointType === 'WEB_APP' && !/^ANYONE(_ANONYMOUS)?$/.test(acc); }); });
  return deps.length ? Math.max.apply(null, deps.map(function (d) { return d.deploymentConfig.versionNumber; })) : '';
}
function reportDeploy_(githubHash) {
  try {
    if (!hasAccessBook_() && !sharedBookId_()) return;
    const st = updateStatus_(), id = ScriptApp.getScriptId(), sh = deploySheet_();
    const copy = secondary_() ? 'Second copy' : 'Main copy';
    let live = ''; try { live = liveVersion2_(); } catch (e) { live = ''; }
    const row = [copy, id, st.hash || '', githubHash || '', st.version || '', live, st.at ? new Date(st.at) : '', new Date(), st.err || ''];
    const ids = sh.getLastRow() > 1 ? sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
    const i = ids.indexOf(id);
    if (i >= 0) sh.getRange(i + 2, 1, 1, row.length).setValues([row]); else sh.appendRow(row);
  } catch (e) { console.log('deploy report: ' + e); }
}
/* Both copies, compared: each must run the newest GitHub code, its live web app must serve that version, and its
   row must be fresh (a copy whose 10-minute timer stopped goes stale). */
function deployCheck_() {
  let gh = ''; try { const g = function (f) { return UrlFetchApp.fetch(UPDATE_SRC + f + '?t=' + Date.now(), { muteHttpExceptions: true }).getContentText(); }; gh = hash_(g('Code.gs') + g('appsscript.json')); } catch (e) { gh = ''; }
  const sh = deploySheet_(), n = sh.getLastRow() - 1, rows = n > 0 ? sh.getRange(2, 1, n, DEPLOY_HEAD.length).getValues() : [];
  const now = Date.now();
  const copies = rows.map(function (r) {
    const checked = r[7] instanceof Date ? r[7].getTime() : 0, problems = [];
    if (gh && r[2] !== gh) problems.push(r[2] === r[3] && r[3] !== gh ? 'GitHub has newer code; it installs on the next run' : 'not on the newest GitHub code');
    if (r[4] && r[5] && Number(r[5]) !== Number(r[4])) problems.push('live web app serves version ' + r[5] + ', installed is ' + r[4]);
    if (!checked || now - checked > 45 * 60e3) problems.push('no update run for ' + (checked ? Math.round((now - checked) / 60e3) + ' minutes' : 'ever') + ' (its timer may be off: run setup() in that copy)');
    if (r[8]) problems.push(String(r[8]));
    return { copy: r[0], installed: r[4], live: r[5], updatedAt: r[6] instanceof Date ? r[6].toISOString() : '', checkedAt: checked ? new Date(checked).toISOString() : '', ok: !problems.length, problems: problems };
  });
  /* A copy that has never reported is not assumed to exist (the second deployment may be retired): only copies with a row are checked. */
  if (!copies.length) copies.push({ copy: copies.length ? 'Other copy' : 'Copies', ok: false, problems: [copies.length ? 'only one copy has reported; the other needs one update run with this code (paste Code.gs once, or wait for its timer)' : 'no copy has reported yet'] });
  return { ok: true, github: gh, inSync: copies.every(function (c) { return c.ok; }), copies: copies };
}
/** Run from the editor to see both copies side by side in the log. */
function checkDeployments() { reportDeploy_(''); console.log(JSON.stringify(deployCheck_(), null, 2)); }

/** The second copy's 10-minute job: only keeps itself up to date. */
function updateTick() { try { appPageWarm_(); } catch (e) { /* next time */ } autoUpdate_(false); }
/** Run from the editor (choose updateNow, then Run) to install the newest version from GitHub straight away. */
function updateNow() { autoUpdate_(true); }

/* ============================ Meetings for everyone ============================
 * The web app (running as the deploying account) reads the signed-in person's own Google Calendar, so nobody has to
 * connect anything. It works for everyone whose calendar shares event details inside the company (the usual Workspace
 * setting); anyone else gets "not_shared" and the dashboard offers its personal Connect button instead.
 * Only the signed-in person's own calendar is ever read for them. */
function meetings_(user) {
  const c = CacheService.getScriptCache(), k = 'mtg:' + user.email, hit = c.get(k); if (hit) return JSON.parse(hit);
  let out;
  try {
    if (typeof Calendar === 'undefined') throw new Error('service_off');
    const now = new Date(), r = Calendar.Events.list(user.email, { timeMin: new Date(now - 3600e3).toISOString(), timeMax: new Date(+now + 14 * 864e5).toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: 100 });
    const me = user.email.toLowerCase();
    const events = (r.items || []).filter(function (e) { return e.status !== 'cancelled' && e.start && e.start.dateTime && !(e.attendees || []).some(function (a) { return String(a.email).toLowerCase() === me && a.responseStatus === 'declined'; }); }).map(function (e) {
      const meet = e.hangoutLink || ((e.conferenceData && e.conferenceData.entryPoints) || []).filter(function (p) { return p.entryPointType === 'video'; }).map(function (p) { return p.uri; })[0] || '';
      return { id: e.id, limited: !e.summary, title: e.summary || 'Busy (details hidden)', start: e.start.dateTime, end: e.end.dateTime, meet: /^https:\/\/meet\.google\.com\//.test(meet) ? meet : '', link: /^https:\/\/www\.google\.com\/calendar\//.test(e.htmlLink || '') ? e.htmlLink : '',
        people: (e.attendees || []).filter(function (a) { return !a.resource; }).map(function (a) { return { name: a.displayName || String(a.email).split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, function (x) { return x.toUpperCase(); }), email: a.email, self: String(a.email).toLowerCase() === me, rsvp: a.responseStatus }; }) };
    });
    out = { ok: true, events: events };
  } catch (e) {
    const m = String(e.message || e);
    const proj = (m.match(/project (\d+)/) || [])[1];
    out = { ok: false, error: m === 'service_off' ? 'service_off' : proj && /has not been used|disabled/i.test(m) ? 'api_off' : /not ?found|forbidden|403|404|insufficient|access/i.test(m) ? 'not_shared' : 'error', detail: m.slice(0, 160) };
    if (out.error === 'api_off') { out.enable = 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=' + proj; PropertiesService.getScriptProperties().setProperty('CAL_API_OFF', out.enable); }
  }
  try { if (out.ok) PropertiesService.getScriptProperties().deleteProperty('CAL_API_OFF'); } catch (e) { /* ignore */ }
  c.put(k, JSON.stringify(out), out.ok ? 120 : out.error === 'api_off' ? 60 : 900);
  return out;
}
/** Run from the editor (choose testMeetings, then Run): shows whose meetings the dashboard can show automatically. */
function testMeetings() {
  const people = users_().list.filter(function (u) { return u.status === 'Approved'; });
  let okN = 0;
  people.forEach(function (u) { CacheService.getScriptCache().remove('mtg:' + u.email); const r = meetings_(u); if (r.ok) okN++; console.log((r.ok ? 'OK   ' : 'NO   ') + u.email + (r.ok ? ': ' + r.events.length + ' meetings in the next 3 days' : ': ' + r.error + ' (' + (r.detail || '') + ')')); });
  const off = PropertiesService.getScriptProperties().getProperty('CAL_API_OFF'); if (off) { console.log('The Google Calendar API is switched off in this script\'s Google Cloud project. Open ' + off + ', click Enable, wait 2 minutes and run testMeetings again.'); return; }
  console.log(okN + ' of ' + people.length + ' people get their meetings automatically.' + (okN < people.length ? ' For the rest: in the Google Admin console, Apps > Google Workspace > Calendar > Sharing settings > Internal sharing: "Share all information", or each person shares their calendar with this account.' : ''));
}

/* One-time: the roles the Creative Head gave on 10 Nov 2026, written into the team list's Role column (only where it is
 * empty), and the two people not yet on the list added. "Not shown" keeps someone out of team views and workload. */
const ROLE_SEED = [
  ['Sagun', 'Designer/Editor'], ['Shubham', 'Editor'], ['Himanshu', 'Editor'], ['Ramesh', 'Editor'], ['Aman', 'Editor'], ['Rajnish', 'Editor'],
  ['Gurleen', 'Editor (Intern)'], ['Gul', 'Content Writer (Intern)'], ['Jahanvi', 'Content Writer'], ['Yashika', 'Designer'], ['Abhist', 'KAM (Design)'],
  ['Anmol Sharma', 'Creative Head (not shown)']
];
function seedRoles_() {
  const sheet = openTab_(teamSource_());
  const values = sheet.getDataRange().getValues();
  const head = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
  const col = function (re) { for (let i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; };
  const cName = col(/^name/), cStatus = col(/^status/), cAlias = col(/also|alias/);
  let cRole = col(/^role/);
  if (cName < 0) return;
  if (cRole < 0) { cRole = head.length; sheet.getRange(1, cRole + 1).setValue('Role'); }
  const changes = [];
  ROLE_SEED.forEach(function (pair) {
    const want = pair[0].toLowerCase(), role = pair[1];
    let idx = -1;
    for (let i = 1; i < values.length; i++) {
      const nm = String(values[i][cName]).trim().toLowerCase(), first = nm.split(/\s+/)[0];
      const al = cAlias >= 0 ? String(values[i][cAlias]).toLowerCase().split(/\s*,\s*/) : [];
      if (nm === want || first === want || al.indexOf(want) >= 0) { idx = i; break; }
    }
    if (idx < 0) {
      const row = new Array(Math.max(head.length, cRole + 1)).fill('');
      row[cName] = pair[0]; if (cStatus >= 0) row[cStatus] = 'Active'; row[cRole] = role;
      sheet.appendRow(row);
      changes.push({ action: 'Team member added', record: pair[0], field: 'Role', before: '', after: role, via: 'Apps Script' });
    } else if (!String(values[idx][cRole] || '').trim()) {
      sheet.getRange(idx + 1, cRole + 1).setValue(role);
      changes.push({ action: 'Team member updated', record: String(values[idx][cName]), field: 'Role', before: '', after: role, via: 'Apps Script' });
    }
  });
  if (changes.length) { try { audit_(changes.map(function (c) { return Object.assign({ who: Session.getEffectiveUser().getEmail(), role: 'Script owner', sheet: sheet.getParent().getName(), tab: sheet.getName() }, c); })); } catch (e) { /* log optional */ } bumpVersion_(); }
}

/* Today's status changes (IST), from the activity log: design status edits made in the sheets and task edits made on the
 * dashboard. This is how the Daily To-Do knows what was delivered or started today. */
function daily_() {
  const c = CacheService.getScriptCache(), hit = c.get('daily'); if (hit) return JSON.parse(hit);
  const today = Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd'), moves = [];
  const r = auditRead_({ limit: 500 });
  (r.entries || []).forEach(function (e) {
    if (Utilities.formatDate(new Date(e.when), IST, 'yyyy-MM-dd') !== today) return;
    if (!/status/i.test(e.field || '') || /content|live/i.test(e.field || '') || !e.record) return;
    const st = CODATA.stageOf(e.after || '', '')[0];
    moves.push({ id: String(e.record), to: st, raw: String(e.after || ''), at: e.when, who: e.who });
  });
  const out = { ok: true, date: today, moves: moves };
  c.put('daily', JSON.stringify(out), 60);
  return out;
}

/* ============================ Delivered On (removed) ============================
 * A "Delivered On" column was added to the task tabs on 10 Nov 2026 and removed the same day: the Creative Head confirmed
 * that the Design ETA is the delivery date of completed work. This one-time clean-up (run by maintenance_) deletes the
 * column the web app added (header exactly "Delivered On"; no other column is touched), the hidden "Delivery dates"
 * state tab and its setting, and logs it in the activity log. */
function removeDeliveredOn_() {
  if (!hasAccessBook_()) return { ok: false };
  const lock = LockService.getScriptLock(); if (!lock.tryLock(30000)) return { ok: false, error: 'busy' };
  try {
    const report = [];
    Object.keys(CONFIG.sources).forEach(function (name) {
      if (kindOf_(name) === 'team') return;
      let sheet; try { sheet = openTab_(CONFIG.sources[name]); } catch (e) { return; }
      const lastCol = sheet.getLastColumn(); if (lastCol < 1) return;
      const head = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
      for (let i = head.length - 1; i >= 0; i--) {
        if (clean_(head[i]).toLowerCase() !== 'delivered on') continue;
        sheet.deleteColumn(i + 1);
        report.push(sheet.getParent().getName() + ' / ' + sheet.getName() + ': column ' + (i + 1));
      }
    });
    const book = accessBook_(), st = book.getSheetByName('Delivery dates'); if (st) book.deleteSheet(st);
    PropertiesService.getScriptProperties().deleteProperty('DELIV_INIT');
    audit_([{ who: Session.getEffectiveUser().getEmail(), role: 'Script', action: 'Delivered On removed', details: (report.length ? 'Deleted the Delivered On column: ' + report.join('; ') : 'No Delivered On column found') + '. Completed work is dated by its Design ETA.', via: 'Dashboard' }]);
    bumpVersion_(); clearCache_();
    return { ok: true, report: report };
  } finally { lock.releaseLock(); }
}

/* Only the person's own tasks (permission "scope: own"): rows whose designer/editor or content owner names them. */
function permText_(p) {
  return 'access: ' + [p.tracker !== false ? 'Tracker' : '', p.bulk !== false ? 'Bulk' : ''].filter(String).join(' + ') + (p.tracker === false && p.bulk === false ? 'none' : '') + '; pages: ' + p.pages.join(', ') + '; edit tasks: ' + (p.edit ? 'yes' : 'no') + '; download data: ' + (p.export ? 'yes' : 'no') + '; workload and others\' work: ' + (p.load ? 'yes' : 'no') + '; manage team list: ' + (p.team ? 'yes' : 'no') + '; Fasty: ' + (p.fasty ? 'yes' : 'no') + '; tasks: ' + (p.scope === 'own' ? 'only their own' : 'all') + '; brand packages: ' + (p.packages === 'edit' ? 'view and edit' : p.packages === 'view' ? 'view' : 'no');
}
/* The team-list entry for a signed-in person (by name or alias), or null. "Only their own work" depends on it. */
/* Which team-list entry a signed-in person is. In order: their email written under "Also written as"; their Google
   name or a listed spelling; the name in their email address (aman@ -> Aman, abhist.dixit@ -> Abhist); then a
   first-name match, only when exactly one person fits (active people first). People added by email who have not signed
   in yet, or whose Google name differs from the sheet ("Aman Kumar" vs "Aman"), are still matched. */
function teamMatch_(user, members) {
  if (!members || !members.length) return null;
  const email = String(user.email || '').toLowerCase().trim(), local = email.split('@')[0] || '';
  const parts = local.split(/[._\-+0-9]+/).filter(Boolean);
  const gname = String(user.name || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const aliasesOf = function (m) { return String(m.aliases || '').toLowerCase().split(/\s*[,;\n]\s*/).map(function (x) { return x.trim(); }).filter(Boolean); };
  const nm = function (m) { return String(m.name || '').toLowerCase().replace(/\s+/g, ' ').trim(); };
  // An Active row always wins, at every step: an old Inactive row that still lists the same email or name (shown as
  // "T - Inactive User") must never be picked over the person's Active row.
  const byEmail = email ? members.filter(function (m) { return aliasesOf(m).indexOf(email) >= 0; }) : [];
  let hit = byEmail.filter(function (m) { return m.status !== 'Inactive'; })[0];
  if (hit) return hit;
  const tries = [gname, parts.join(' '), local].filter(function (x) { return x && x.length > 1; });
  // An Active person always wins over an Inactive row: a Google profile named "T - Inactive User" must never pull
  // trishla.raj@ onto an old inactive row while "Trishla" is Active on the list.
  const named = members.filter(function (m) { const n = nm(m), al = aliasesOf(m); return tries.some(function (t) { return t === n || al.indexOf(t) >= 0; }); });
  hit = named.filter(function (m) { return m.status !== 'Inactive'; })[0];
  if (hit) return hit;
  const firsts = [parts[0], gname.split(' ')[0]].filter(function (x) { return x && x.length > 2 && !/^(inactive|user)$/.test(x); });
  const fit = function (m) { const f = nm(m).split(' ')[0]; return firsts.indexOf(f) >= 0 || aliasesOf(m).some(function (a) { return firsts.indexOf(a.split(' ')[0]) >= 0 && a.indexOf('@') < 0; }); };
  const act = firsts.length ? members.filter(function (m) { return m.status !== 'Inactive' && fit(m); }) : [];
  if (act.length === 1) return act[0];
  if (byEmail[0]) return byEmail[0];
  if (named[0]) return named[0];
  if (!firsts.length) return null;
  const any = members.filter(fit);
  return any.length === 1 ? any[0] : null;
}
/* The team list, read once per request. */
let TEAM_MEMO_ = null;
function teamMembers_(all) {
  if (!all && TEAM_MEMO_) return TEAM_MEMO_;
  try {
    all = all || JSON.parse(dataText_(false));
    const team = all.sources && Object.keys(all.sources).map(function (k) { return all.sources[k]; }).filter(function (x) { return x && x.kind === 'team'; })[0];
    TEAM_MEMO_ = team ? CODATA.parseTeam(team) : [];
  } catch (e) { TEAM_MEMO_ = []; }
  return TEAM_MEMO_;
}
/* The name a person is shown by everywhere: their team-list name when they are on it (aman@pickrr.com -> Aman), so
   the same person never appears twice under two names; otherwise their Google name. */
function displayName_(u) { const te = teamMatch_(u, teamMembers_()); return te ? te.name : (u.name || ''); }
function teamEntryOf_(user, all) {
  if (!all) return teamMatch_(user, teamMembers_());
  try {
    const team = all.sources && Object.keys(all.sources).map(function (k) { return all.sources[k]; }).filter(function (x) { return x && x.kind === 'team'; })[0];
    if (!team) return null;
    return teamMatch_(user, CODATA.parseTeam(team));
  } catch (e) { return null; }
}
/* Whose task is it: the person's team-list name and spellings in the designer column, or their first name among the
   content owners. One rule for what someone sees and what they may change. */
function ownMatcher_(user, all) {
  all = all || JSON.parse(dataText_(false));
  const names = [user.name || ''];
  try {
    const team = all.sources && Object.keys(all.sources).map(function (k) { return all.sources[k]; }).filter(function (x) { return x && x.kind === 'team'; })[0];
    if (team) { const me = teamMatch_(user, CODATA.parseTeam(team)); if (me) { names.unshift(me.key || me.name); String(me.aliases || '').split(/[,;\n]/).forEach(function (a) { if (a.indexOf('@') < 0) names.push(a); }); } }
  } catch (e) { /* names from the Google profile only */ }
  const keys = names.map(function (n) { return String(n).toLowerCase().trim(); }).filter(function (n) { return n.length > 2; });
  const first = keys.length ? keys[0].split(' ')[0] : '';
  return function (designer, owner) { const d = String(designer == null ? '' : designer).toLowerCase(), o = String(owner == null ? '' : owner).toLowerCase(); return keys.some(function (n) { return d.indexOf(n) >= 0; }) || (!!first && o.split(/[\s,;&\/+|]+/).indexOf(first) >= 0); };
}
function ownDataText_(user, fresh, maxAge) {
  const all = JSON.parse(dataText_(fresh, maxAge));
  const names = [user.name || ''];
  try {
    const team = all.sources && Object.keys(all.sources).map(function (k) { return all.sources[k]; }).filter(function (x) { return x && x.kind === 'team'; })[0];
    if (team) { const me = teamMatch_(user, CODATA.parseTeam(team)); if (me) { names.unshift(me.key || me.name); String(me.aliases || '').split(/[,;\n]/).forEach(function (a) { if (a.indexOf('@') < 0) names.push(a); }); } }
  } catch (e) { /* names from the Google profile only */ }
  const keys = names.map(function (n) { return String(n).toLowerCase().trim(); }).filter(function (n) { return n.length > 2; });
  const first = keys.length ? keys[0].split(' ')[0] : '';
  Object.keys(all.sources || {}).forEach(function (k) {
    const src = all.sources[k]; if (!src || src.kind === 'team' || !Array.isArray(src.rows)) return;
    const head = (src.headers || []).map(function (h) { return clean_(h).toLowerCase(); });
    const cols = taskColumns_(kindOf_(k), head); cols.owner = head.findIndex(function (h) { return /content owner|^owner$/.test(h); });
    const keep = [], nums = [];
    src.rows.forEach(function (r, i) {
      const d = String(r[cols.designer] == null ? '' : r[cols.designer]).toLowerCase(), o = cols.owner >= 0 ? String(r[cols.owner] == null ? '' : r[cols.owner]).toLowerCase() : '';
      if (keys.some(function (n) { return d.indexOf(n) >= 0; }) || (first && o.split(/[\s,;&\/+|]+/).indexOf(first) >= 0)) { keep.push(r); if (src.rowNums) nums.push(src.rowNums[i]); }
    });
    src.rows = keep; if (src.rowNums) src.rowNums = nums;
  });
  all.scope = 'own';
  // Not on the team list and nothing assigned by name: the dashboard explains why it is empty instead of showing a blank page.
  const kept = Object.keys(all.sources || {}).reduce(function (n, k) { const x = all.sources[k]; return n + (x && x.kind !== 'team' && Array.isArray(x.rows) ? x.rows.length : 0); }, 0);
  if (!kept && !teamEntryOf_(user, JSON.parse(dataText_(false)))) all.ownNoMatch = true;
  return JSON.stringify(all);
}


/* ================= Studio (Nov 2026) =================
   Everyone's character (built in the dashboard, or made from a photo with Gemini), awards the Admins give (Best
   Performer, Best Creative…) and cheers. Kept in the access book: Profiles, Character images (the picture in pieces,
   like note files), Awards and Cheers. A photo sent to make a character is never stored; only the picture made from it,
   once its owner saves it. */
const PROF_HEAD = ['Email', 'Team name', 'Character', 'Image', 'Tagline', 'Updated', 'Prefs', 'Snapshot'];
const CIMG_HEAD = ['Image', 'Piece', 'Pieces', 'Data', 'By', 'At'];
const AWARD_HEAD = ['ID', 'Who', 'Title', 'Tag', 'Note', 'Link', 'Until', 'By', 'At', 'Deleted', 'Link 2'];
const CHEER_HEAD = ['Key', 'Email', 'At'];
function studioTab_(name, head) { const ss = accessBook_(); let sh = ss.getSheetByName(name); if (!sh) { sh = ss.insertSheet(name); sh.appendRow(head); sh.setFrozenRows(1); if (name === 'Character images' || name === 'Notify') sh.hideSheet(); } else if (sh.getLastColumn() < head.length) { while (sh.getMaxColumns() < head.length) sh.insertColumnAfter(sh.getMaxColumns()); sh.getRange(1, 1, 1, head.length).setValues([head]); } return sh; }
function studioRows_(name, head) { const sh = studioTab_(name, head), last = sh.getLastRow(); return { sh: sh, rows: last < 2 ? [] : sh.getRange(2, 1, last - 1, head.length).getValues() }; }
function studio_(u) {
  const pr = studioRows_('Profiles', PROF_HEAD).rows.map(function (r) { return { email: String(r[0]).toLowerCase(), who: String(r[1] || ''), char: parseJson_(r[2], null), img: String(r[3] || ''), tagline: String(r[4] || ''), updated: iso_(r[5]), snap: String(r[7] || '') }; }).filter(function (x) { return x.email; });
  const mineRow = studioRows_('Profiles', PROF_HEAD).rows.filter(function (r) { return String(r[0]).toLowerCase() === u.email; })[0];
  const out = { ok: true, profiles: pr, canAward: permsOf_(u).hof === 'award' || permsOf_(u).hof === 'edit', canEditAward: permsOf_(u).hof === 'edit', myPrefs: mineRow ? parseJson_(mineRow[6], null) : null };
  const today = Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd'); // the Hall of Fame is for everyone signed in
  out.awards = studioRows_('Awards', AWARD_HEAD).rows.filter(function (r) { return r[0] && !(r[9] === true || String(r[9]) === 'TRUE'); }).map(function (r) {
    const until = r[6] instanceof Date ? Utilities.formatDate(r[6], IST, 'yyyy-MM-dd') : String(r[6] || '');
    return { id: String(r[0]), who: String(r[1]), title: String(r[2]), tag: String(r[3]), note: String(r[4] || ''), link: String(r[5] || ''), link2: String(r[10] || ''), until: until, by: String(r[7]).toLowerCase(), at: iso_(r[8]) };
  }).filter(function (a) { return !a.until || a.until >= today; });
  const ch = {}; studioRows_('Cheers', CHEER_HEAD).rows.forEach(function (r) { const k = String(r[0]); if (!k) return; const c = ch[k] || (ch[k] = { n: 0, mine: false, who: [] }); c.n++; if (String(r[1]).toLowerCase() === u.email) c.mine = true; if (c.who.length < 12) c.who.push(String(r[1]).toLowerCase()); });
  out.cheers = ch;
  return out;
}
function charImage_(b) {
  const id = String(b.id || ''); if (!/^I[0-9a-z-]+$/i.test(id)) return { ok: false, error: 'not found' };
  const hit = CacheService.getScriptCache().get('cimg:' + id); if (hit) return { ok: true, id: id, data: hit };
  const rows = studioRows_('Character images', CIMG_HEAD).rows.filter(function (r) { return String(r[0]) === id; }).sort(function (a, c) { return Number(a[1]) - Number(c[1]); });
  if (!rows.length) return { ok: false, error: 'This picture is no longer there.' };
  const data = rows.map(function (r) { return String(r[3]); }).join('');
  try { if (data.length < 95000) CacheService.getScriptCache().put('cimg:' + id, data, 21600); } catch (e) { /* too large to cache */ }
  return { ok: true, id: id, data: data };
}
function profileSave_(b, u) {
  const P = studioRows_('Profiles', PROF_HEAD), sh = P.sh, i = P.rows.findIndex(function (r) { return String(r[0]).toLowerCase() === u.email; });
  const cur = i >= 0 ? P.rows[i] : [u.email, '', '', '', '', '', '', ''];
  let who = clean_(b.who).slice(0, 80);
  if (who && !ownMatcher_(u)(who, '')) who = ''; // only your own name on the team list
  const ch = b.char && typeof b.char === 'object' ? JSON.stringify(b.char).slice(0, 3000) : String(cur[2] || '');
  const store = function (v) {
    const data = String(v).replace(/^data:image\/(png|jpeg|webp);base64,/, '');
    if (!/^[A-Za-z0-9+/=]+$/.test(data) || data.length > 400000) return null;
    const mime = (String(v).match(/^data:(image\/(png|jpeg|webp));/) || [])[1] || 'image/webp';
    const id = 'I' + Utilities.formatDate(new Date(), IST, 'yyMMdd') + '-' + Utilities.getUuid().slice(0, 8);
    const full = 'data:' + mime + ';base64,' + data, PC = 45000, n = Math.ceil(full.length / PC), rows = [], now = new Date();
    for (let k = 0; k < n; k++) rows.push([id, k + 1, n, full.slice(k * PC, (k + 1) * PC), u.email, now]);
    const ish = studioTab_('Character images', CIMG_HEAD); ish.getRange(ish.getLastRow() + 1, 1, rows.length, CIMG_HEAD.length).setValues(rows);
    return id;
  };
  let img = String(cur[3] || ''), snapId = String(cur[7] || '');
  if (b.image === 'remove') img = '';
  else if (b.image && typeof b.image === 'string') { img = store(b.image); if (!img) return { ok: false, error: 'The picture could not be saved (it should be a small PNG, JPEG or WebP).' }; }
  if (b.snap && typeof b.snap === 'string') snapId = store(b.snap) || snapId;
  const row = [u.email, who || String(cur[1] || '') || clean_(u.name).slice(0, 80), ch, img, safe_(String(b.tagline != null ? b.tagline : cur[4] || '').slice(0, 80)), new Date(), String(cur[6] || ''), snapId];
  if (i >= 0) sh.getRange(i + 2, 1, 1, PROF_HEAD.length).setValues([row]); else sh.appendRow(row);
  return { ok: true, profile: { email: u.email, who: row[1], char: parseJson_(ch, null), img: img, tagline: row[4], snap: snapId }, changes: [{ action: 'Character updated', sheet: 'Profiles', record: u.email, details: img && img !== String(cur[3] || '') ? 'new picture' : '' }] };
}
/* Stand-up task order: the sequence each person should work in. Kept in the dashboard's own Studio sheet ("Order" tab),
   never in the task sheets. One row per person: the creative IDs (task uids) in order. Leads (Admins, the owner, people
   who can reassign or who see the whole team) can set anyone's order; everyone else only their own. Reading is open to
   everyone signed in, because the order is what the team follows. */
const ORDER_HEAD = ['Person', 'Order', 'By', 'At'];
function suOrder_(b, u) {
  const read = function () {
    const out = {}; studioRows_('Order', ORDER_HEAD).rows.forEach(function (r) { if (r[0]) out[String(r[0])] = { order: parseJson_(r[1], []) || [], by: String(r[2] || ''), at: iso_(r[3]) }; });
    return out;
  };
  if (!b.set) return { ok: true, orders: read() };
  const who = clean_(b.who).slice(0, 80);
  if (!who) return { ok: false, error: 'Pick a person.' };
  const p = permsOf_(u), lead = isAdminUser_(u) || !!p.assign || p.scope === 'all';
  if (!lead && displayName_(u) !== who) return { ok: false, error: 'You can only change the order of your own tasks.' };
  const order = (Array.isArray(b.order) ? b.order : []).map(function (x) { return String(x || '').slice(0, 80); }).filter(Boolean).slice(0, 300);
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const O = studioRows_('Order', ORDER_HEAD), i = O.rows.findIndex(function (r) { return String(r[0]) === who; });
    // someone else saved this person's order since this dashboard last loaded it: keep theirs, send the latest back
    if (b.base != null && i >= 0 && iso_(O.rows[i][3]) && String(b.base) !== iso_(O.rows[i][3])) return { ok: false, conflict: true, by: String(O.rows[i][2] || ''), orders: read() };
    const row = [safe_(who), order.length ? JSON.stringify(order) : '', displayName_(u) || u.email, new Date()];
    if (i >= 0) O.sh.getRange(i + 2, 1, 1, ORDER_HEAD.length).setValues([row]); else O.sh.appendRow(row);
    PropertiesService.getScriptProperties().setProperty('ORDER_VER', String(Date.now())); // open dashboards fetch the new order on their next check
  } finally { lock.releaseLock(); }
  return { ok: true, orders: read() };
}
/* ================= Content writers (Dec 2026) =================
   Content statuses the dashboard writes, each with the spellings tried against the sheet's own dropdown (first match
   wins, else the first). Submissions and reviews are also kept in the "Content log" tab of the access spreadsheet
   (never the task sheets): the task's submission history, the reviewer's feedback, and a bell notification to the
   Content Owner when someone else reviews their content. */
const CS_WRITE_ = {
  'Under review': ['UNDER REVIEW', 'Under Review', 'Under review', 'PENDING', 'Pending', 'IN REVIEW', 'REVIEW'],
  'WIP': ['WIP', 'In progress', 'IN PROGRESS', 'Ongoing'],
  'Changes': ['CHANGES', 'Changes', 'CHANGES REQUESTED', 'Changes requested', 'REVISION', 'Revision'],
  'Done': ['DONE', 'Done', 'COMPLETED', 'Approved', 'APPROVED'],
  'Shared': ['SHARED', 'Shared']
};
const CLOG_HEAD = ['Task', 'ID', 'Brand', 'Owner', 'Link', 'Status', 'Note', 'By', 'At'];
function contentLogAdd_(body, out, user) {
  const ff = body.fields || {}, w = out.written || {}, uid = clean_(body.source) + ':' + clean_(body.id);
  const t = tasksNow_().tasks.filter(function (r) { return r.id === clean_(body.id); })[0] || {};
  const note = clean_(body.note).slice(0, 1000), by = displayName_(user) || user.email;
  studioTab_('Content log', CLOG_HEAD).appendRow([safe_(uid), safe_(clean_(body.id)), safe_(t.brand || ''), safe_(t.owner || ''), safe_(ff.brief != null ? String(w.brief || ff.brief) : ''), safe_(ff.cstatus || ''), safe_(note), safe_(by), new Date()]);
  // tell the Content Owner(s) when someone else reviewed their content
  if (ff.cstatus && ff.cstatus !== 'Under review' && t.owner) {
    const parts = String(t.owner).toLowerCase().split(/\s*(?:,|;|&|\/|\+|\n|\r|\|| and )\s*/).filter(Boolean);
    const to = users_().list.filter(function (x) {
      if (x.status !== 'Approved' || x.email === user.email) return false;
      const nm = String(displayName_(x) || '').toLowerCase(), f = nm.split(/\s+/)[0];
      return !!f && parts.some(function (o) { return o === nm || o.split(/\s+/).indexOf(f) >= 0; });
    }).map(function (x) { return x.email; });
    if (to.length) {
      const word = { WIP: 'moved to WIP', Changes: 'needs changes', Done: 'was approved (Done)', Shared: 'was shared with the client' }[ff.cstatus] || ('is now ' + ff.cstatus);
      notifyAdd_(user.email, to, 'mention', 'Content for ' + clean_(body.id) + (t.brand ? ' · ' + t.brand : '') + ' ' + word + (note ? ': ' + note : '.'), { tab: 'mine', id: clean_(body.id), title: (t.brand || '') + ' content review' });
    }
  }
}
/* The content log of some tasks (by Creative ID), newest first, for anyone signed in who can see those tasks. */
function contentLog_(b, user) {
  const ids = (Array.isArray(b.ids) ? b.ids : [b.id]).map(function (x) { return clean_(x); }).filter(Boolean).slice(0, 200);
  if (!ids.length) return { ok: true, items: [] };
  const sh = studioTab_('Content log', CLOG_HEAD), last = sh.getLastRow(); if (last < 2) return { ok: true, items: [] };
  const owner = isOwner_(user.email);
  const items = sh.getRange(2, 1, last - 1, CLOG_HEAD.length).getValues().filter(function (r) { return ids.indexOf(String(r[1])) >= 0; })
    .map(function (r) { return { uid: String(r[0]), id: String(r[1]), brand: String(r[2]), link: String(r[4]), status: String(r[5]), note: String(r[6]), by: String(r[7]), at: iso_(r[8]) }; })
    .filter(function (x) { return owner || !/^private$/i.test(x.brand); });
  return { ok: true, items: items.reverse().slice(0, 300) };
}
const AWARD_TAGS = ['best-performer', 'best-creative', 'top-contributor', 'rising-star', 'client-favourite', 'speed-star', 'team-player', 'idea-machine', 'custom'];
function awardSave_(b, u) {
  const who = clean_(b.who).slice(0, 80), title = clean_(b.title).slice(0, 40), tag = AWARD_TAGS.indexOf(clean_(b.tag)) >= 0 ? clean_(b.tag) : 'custom';
  if (!who || !title) return { ok: false, error: 'Pick a person and an award.' };
  { // only eligible people: active team members, not the Creative Head (same rule as the page's picker)
    const tm = teamMembers_(), cur0 = id ? studioRows_('Awards', AWARD_HEAD).rows.filter(function (r) { return String(r[0]) === id; })[0] : null;
    const ok = tm.some(function (m) { return m && m.name === who && m.status !== 'Inactive' && !/creative head/i.test(m.role || '') && !/^anmol\b/i.test(m.name); });
    if (tm.length && !ok && !(cur0 && String(cur0[1]) === who)) return { ok: false, error: who + ' can\'t be featured: only active team members can.' };
  }
  const link = clean_(b.link).slice(0, 500); if (link && !/^https:\/\//.test(link)) return { ok: false, error: 'The link should start with https://' };
  const link2 = clean_(b.link2).slice(0, 500); if (link2 && !/^https:\/\//.test(link2)) return { ok: false, error: 'The second link should start with https://' };
  const until = /^\d{4}-\d{2}-\d{2}$/.test(String(b.until || '')) ? String(b.until) : '';
  const A = studioRows_('Awards', AWARD_HEAD), id = clean_(b.id), i = id ? A.rows.findIndex(function (r) { return String(r[0]) === id; }) : -1;
  if (i >= 0 && permsOf_(u).hof !== 'edit') return { ok: false, error: 'You can give awards, but editing them needs Full control of the Hall of Fame (Access page).' };
  if (i < 0) { const today = Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd'); const live = A.rows.filter(function (r) { const u = r[6] instanceof Date ? Utilities.formatDate(r[6], IST, 'yyyy-MM-dd') : String(r[6] || ''); return r[0] && !(r[9] === true || String(r[9]) === 'TRUE') && (!u || u >= today); }).length; if (live >= 3) return { ok: false, error: 'Up to 3 people can be featured at a time. Remove one from the Hall of Fame first.' }; }
  const row = [i >= 0 ? id : 'W' + Utilities.formatDate(new Date(), IST, 'yyMMdd') + '-' + Utilities.getUuid().slice(0, 6), safe_(who), safe_(title), tag, safe_(clean_(b.note).slice(0, 240)), link, until, u.email, i >= 0 ? A.rows[i][8] : new Date(), '', link2];
  if (i >= 0) A.sh.getRange(i + 2, 1, 1, AWARD_HEAD.length).setValues([row]); else A.sh.appendRow(row);
  if (i < 0) { try { notifyAdd_(u.email, 'all', 'achievement', who + ' won ' + title + (row[4] ? ': ' + row[4] : '') + '.', { tab: 'studio', title: title }); } catch (e) { /* the award still stands */ } }
  return { ok: true, id: row[0], changes: [{ action: i >= 0 ? 'Award changed' : 'Award given', sheet: 'Awards', record: who, details: title + (until ? ' until ' + until : '') }] };
}
function awardDelete_(b, u) {
  const A = studioRows_('Awards', AWARD_HEAD), i = A.rows.findIndex(function (r) { return String(r[0]) === clean_(b.id); });
  if (i < 0) return { ok: false, error: 'This award is no longer there.' };
  A.sh.getRange(i + 2, 10).setValue(true);
  return { ok: true, changes: [{ action: 'Award removed', sheet: 'Awards', record: String(A.rows[i][1]), details: String(A.rows[i][2]) }] };
}
/* Client follow-ups (Waiting on client, Dec 2026): up to 5 attempts per brand (1st to 5th), each with its own date.
   Kept in the dashboard's own book (tab "Follow-ups"), never in the task sheets. A brand's history stays until an Admin
   clears it; only the latest attempt can be removed, by the person who logged it or an Admin. */
const FU_HEAD = ['Brand', 'Attempt', 'Date', 'Logged at', 'Email', 'Name', 'Note', 'Removed'];
const FU_MAX = 5;
function fuRows_() { return studioRows_('Follow-ups', FU_HEAD); }
function followups_(u) {
  const out = {};
  fuRows_().rows.forEach(function (r) {
    if (!r[0] || r[7] === true || String(r[7]).toUpperCase() === 'TRUE') return;
    const b = String(r[0]); (out[b] = out[b] || []).push({ n: Number(r[1]) || 0, date: r[2] instanceof Date ? Utilities.formatDate(r[2], IST, 'yyyy-MM-dd') : String(r[2]).slice(0, 10), at: iso_(r[3]), email: String(r[4] || '').toLowerCase(), by: String(r[5] || ''), note: String(r[6] || '') });
  });
  Object.keys(out).forEach(function (b) { out[b].sort(function (x, y) { return x.n - y.n; }); });
  return { ok: true, brands: out, max: FU_MAX, admin: isAdminUser_(u) };
}
function followupLog_(b, u) {
  const brand = clean_(b.brand).slice(0, 120), date = String(b.date || '');
  if (!brand) return { ok: false, error: 'Pick a brand.' };
  if (!plain_(brand)) return { ok: false, error: 'Names cannot start with = + - or @' };
  const today = Utilities.formatDate(new Date(), IST, 'yyyy-MM-dd');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return { ok: false, error: 'Pick the date of the follow-up (today or earlier).' };
  const have = (followups_(u).brands[brand] || []);
  if (have.length >= FU_MAX) return { ok: false, error: 'All ' + FU_MAX + ' follow-ups for ' + brand + ' are already logged.' };
  const last = have[have.length - 1]; if (last && date < last.date) return { ok: false, error: 'This date is before the ' + ordinal_(last.n) + ' follow-up (' + last.date + ').' };
  const n = have.length + 1, note = clean_(b.note).slice(0, 200);
  fuRows_().sh.appendRow([safe_(brand), n, "'" + date, new Date(), u.email, clean_(u.name).slice(0, 80), safe_(note), false]);
  return { ok: true, n: n, changes: [{ action: 'Client follow-up logged', sheet: 'Follow-ups', record: brand, details: ordinal_(n) + ' follow-up on ' + date + (note ? ': ' + note : '') }] };
}
function followupUndo_(b, u) {
  const brand = clean_(b.brand).slice(0, 120), F = fuRows_();
  let idx = -1, best = 0;
  F.rows.forEach(function (r, i) { if (String(r[0]) === brand && !(r[7] === true || String(r[7]).toUpperCase() === 'TRUE') && (Number(r[1]) || 0) >= best) { best = Number(r[1]) || 0; idx = i; } });
  if (idx < 0) return { ok: true };
  if (!(isAdminUser_(u) || String(F.rows[idx][4]).toLowerCase() === u.email)) return { ok: false, error: 'Only the person who logged it or an Admin can remove it.' };
  if (b.all && isAdminUser_(u)) { F.rows.forEach(function (r, i) { if (String(r[0]) === brand) F.sh.getRange(i + 2, 8).setValue(true); }); return { ok: true, changes: [{ action: 'Client follow-ups cleared', sheet: 'Follow-ups', record: brand, details: 'history cleared' }] }; }
  F.sh.getRange(idx + 2, 8).setValue(true);
  return { ok: true, changes: [{ action: 'Client follow-up removed', sheet: 'Follow-ups', record: brand, details: ordinal_(best) + ' follow-up' }] };
}
function ordinal_(n) { return n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n] || 'th'); }
/* Creatives gallery (Dec 2026): the files inside creative-link folders, so the gallery can show the creatives
   themselves. Up to 40 folders a call, 24 files each (images and videos first), read with the web app's Drive access
   and kept 6 hours. Only names, ids and types are returned; the pictures load from Drive with the viewer's own
   Google sign-in, so nobody sees a file they cannot open in Drive. */
function folderFiles_(b) {
  const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter(function (x) { return /^[\w-]{10,80}$/.test(x); }).slice(0, 40);
  const cache = CacheService.getScriptCache(), out = {}, hit = cache.getAll(ids.map(function (i) { return 'ff:' + i; }));
  ids.forEach(function (id) {
    const c = hit['ff:' + id]; if (c) { try { out[id] = JSON.parse(c); return; } catch (e) { /* read again */ } }
    let files = [];
    try {
      const it = DriveApp.getFolderById(id).getFiles(); let n = 0;
      while (it.hasNext() && n < 60) { const f = it.next(); n++; const m = f.getMimeType(); if (/folder/.test(m)) continue; files.push({ id: f.getId(), name: f.getName().slice(0, 120), mime: m }); }
      const rank = function (m) { return /^image\//.test(m) ? 0 : /^video\//.test(m) ? 1 : 2; };
      files.sort(function (x, y) { return rank(x.mime) - rank(y.mime) || x.name.localeCompare(y.name); });
      files = files.slice(0, 24);
    } catch (e) { files = null; try { console.log('folderFiles ' + id + ': ' + e); if (!CacheService.getScriptCache().get('ff-err')) { CacheService.getScriptCache().put('ff-err', '1', 21600); issueLog_('Creatives', 'Creative folders cannot be read by the web app', 'The web app\'s Google account cannot open creative-link folders (Drive says: ' + String(e && e.message || e).slice(0, 200) + '). The Creatives page then shows each folder\'s preview with the viewer\'s own Google sign-in instead. To let the web app read them, share the creatives Drive folder with the account the web app runs as (Viewer is enough).', 'web app', { key: 'creatives|folder-access' }); } } catch (e2) { /* only a note */ } } // no access, or not a folder
    out[id] = files;
    try { cache.put('ff:' + id, JSON.stringify(files), files ? 21600 : 1800); } catch (e) { /* only a speed-up */ }
  });
  return { ok: true, folders: out };
}
/* Team playlist: anyone signed in suggests a trending song (any language or genre); likes use the Cheers tab ("mu:<id>"). */
const MUSIC_HEAD = ['ID', 'At', 'Email', 'Name', 'Song', 'Artist', 'Language', 'Link'];
const MUSIC_LANGS = ['Hindi', 'Punjabi', 'English', 'Tamil', 'Telugu', 'Bengali', 'Marathi', 'Haryanvi', 'Bhojpuri', 'Gujarati', 'Malayalam', 'Kannada', 'K-pop', 'Lo-fi', 'Instrumental', 'Other'];
function music_(u) {
  const M = studioRows_('Music', MUSIC_HEAD), C = studioRows_('Cheers', CHEER_HEAD), likes = {}, mine = {};
  C.rows.forEach(function (r) { const k = String(r[0]); if (k.indexOf('mu:') !== 0) return; likes[k] = (likes[k] || 0) + 1; if (String(r[1]).toLowerCase() === u.email) mine[k] = true; });
  const admin = isAdminUser_(u);
  const list = M.rows.filter(function (r) { return r[0]; }).map(function (r) { const k = 'mu:' + r[0]; return { id: String(r[0]), at: iso_(r[1]), by: String(r[3] || ''), song: String(r[4] || ''), artist: String(r[5] || ''), lang: String(r[6] || ''), link: String(r[7] || ''), likes: likes[k] || 0, liked: !!mine[k], mine: String(r[2]).toLowerCase() === u.email, canDel: admin || String(r[2]).toLowerCase() === u.email }; });
  return { ok: true, list: list.reverse().slice(0, 200), langs: MUSIC_LANGS };
}
function musicAdd_(b, u) {
  const song = clean_(b.song).slice(0, 80), artist = clean_(b.artist).slice(0, 60), lang = MUSIC_LANGS.indexOf(clean_(b.lang)) >= 0 ? clean_(b.lang) : 'Other', link = clean_(b.link).slice(0, 500);
  if (!song) return { ok: false, error: 'Add the song name.' };
  if (/\b(f+u+c*k+\w*|sh[i1]t\w*|b[i1]tch\w*|sexy?|sexual|nud(e|ity)|porn\w*|d[i1]ck|puss(y|ies)|asshole|bastard|slut|whore|horny|explicit|nsfw|xxx|boobs?|naked|chut\w*|chu+t[i1]y\w*|madarc\w*|bh?en ?ch\w*|bc|mc|bsdk|gaa?nd\w*|lu+nd|randi|harami|kamin[ae]|saal[ia]|daaru|daru|sharaab?|peg|nasha|bottle|tharki|jawani|choli)\b/i.test(song + ' ' + artist)) return { ok: false, error: 'Please suggest clean songs only: no explicit, vulgar or adult content.' };
  if (!plain_(song) || (artist && !plain_(artist))) return { ok: false, error: 'Names cannot start with = + - or @' };
  if (link && !/^https:\/\/[^\s"'<>]{4,490}$/i.test(link)) return { ok: false, error: 'The link must be a full https:// address (YouTube, Spotify…).' };
  const M = studioRows_('Music', MUSIC_HEAD);
  if (M.rows.some(function (r) { return String(r[4]).toLowerCase() === song.toLowerCase() && String(r[5]).toLowerCase() === artist.toLowerCase(); })) return { ok: false, error: 'That song is already on the playlist. Give it a like instead.' };
  if (M.rows.filter(function (r) { return String(r[2]).toLowerCase() === u.email && new Date(r[1]) > new Date(Date.now() - 864e5); }).length >= 10) return { ok: false, error: 'Up to 10 suggestions a day.' };
  const id = 'M' + Utilities.getUuid().slice(0, 8);
  M.sh.appendRow([id, new Date(), u.email, clean_(u.name).slice(0, 80), safe_(song), safe_(artist), lang, link]);
  return { ok: true, id: id, changes: [{ action: 'Song suggested', sheet: 'Music', record: song, details: [artist, lang].filter(String).join(' · ') }] };
}
/* Set the exact track for a playlist song (the dashboard's own Music tab only). Anyone may fill in a missing link;
   changing an existing one is for the person who suggested the song or an Admin. */
function musicLink_(b, u) {
  const link = clean_(b.link).slice(0, 500); if (!/^https:\/\/\S+\.\S+/.test(link)) return { ok: false, error: 'Pick a song from the search results.' };
  const M = studioRows_('Music', MUSIC_HEAD), i = M.rows.findIndex(function (r) { return String(r[0]) === String(b.id); });
  if (i < 0) return { ok: false, error: 'This song is no longer in the playlist.' };
  if (String(M.rows[i][7] || '') && !(isAdminUser_(u) || String(M.rows[i][2]).toLowerCase() === u.email)) return { ok: false, error: 'Only the person who suggested it or an Admin can change its link.' };
  M.sh.getRange(i + 2, 8).setValue(link);
  if (clean_(b.artist) && !String(M.rows[i][5] || '')) M.sh.getRange(i + 2, 6).setValue(clean_(b.artist).slice(0, 60));
  return { ok: true };
}
function musicDel_(b, u) {
  const M = studioRows_('Music', MUSIC_HEAD), i = M.rows.findIndex(function (r) { return String(r[0]) === String(b.id); });
  if (i < 0) return { ok: true };
  if (!(isAdminUser_(u) || String(M.rows[i][2]).toLowerCase() === u.email)) return { ok: false, error: 'Only the person who suggested it or an Admin can remove it.' };
  M.sh.deleteRow(i + 2); return { ok: true };
}
function cheer_(b, u) {
  const key = clean_(b.key).slice(0, 120); if (!key) return { ok: false, error: 'Nothing to cheer.' };
  const C = studioRows_('Cheers', CHEER_HEAD), i = C.rows.findIndex(function (r) { return String(r[0]) === key && String(r[1]).toLowerCase() === u.email; });
  if (i >= 0) C.sh.deleteRow(i + 2); else C.sh.appendRow([key, u.email, new Date()]);
  return { ok: true, on: i < 0 };
}
/* Photo → character with Gemini's image model (the GEMINI_API_KEY in Script properties, the one Fasty uses).
   At most 8 a day per person. The photo is only sent to Gemini; nothing is kept until the person saves the result. */
const CHAR_MODELS = ['gemini-2.5-flash-image', 'gemini-2.5-flash-image-preview', 'gemini-2.0-flash-preview-image-generation'];
function charMake_(b, u) {
  // Free-only (Nov 2026): Gemini's image models have no free tier, so photo characters are off.
  return { ok: false, error: 'Photo characters are switched off: they need a paid Google AI plan. Pick a character instead.' };
  const key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) return { ok: false, error: 'Photo characters need a Gemini key. Ask the owner to add GEMINI_API_KEY in the web app\'s Script properties.', setup: true };
  const photo = String(b.photo || '').replace(/^data:image\/(jpeg|png|webp);base64,/, '');
  if (!photo || !/^[A-Za-z0-9+/=]+$/.test(photo) || photo.length > 2500000) return { ok: false, error: 'Use a JPEG or PNG photo under 2 MB.' };
  const cache = CacheService.getScriptCache(), ck = 'charmk:' + u.email + ':' + Utilities.formatDate(new Date(), IST, 'yyyyMMdd'), used = Number(cache.get(ck) || 0);
  if (used >= 8) return { ok: false, error: 'That is 8 characters today. Try again tomorrow.' };
  const d = b.desc && typeof b.desc === 'object' ? b.desc : {}, txt = function (x) { return clean_(x).replace(/[^\w ,&'-]/g, '').slice(0, 80); };
  const prompt = 'Turn the person in this photo into a cute 3D clay toy figurine character, like a collectible vinyl toy: big rounded head, small body, ' +
    'smooth matte clay texture, soft studio lighting, gentle shadows, friendly expression. Keep them clearly recognisable: same face shape, skin tone, ' +
    'hairstyle and hair colour, eyebrows, glasses and facial hair as in the photo. Head and shoulders, centred, facing the viewer. ' +
    (d.outfit ? 'Outfit: ' + txt(d.outfit) + '. ' : '') + (d.gear ? 'With: ' + txt(d.gear) + '. ' : '') + (d.role ? 'They work as a ' + txt(d.role) + '. ' : '') +
    'Plain solid ' + (txt(d.bg) || 'lime yellow') + ' background. No text, no logos, no frame. Square image.';
  const req = { contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType: (String(b.photo).match(/^data:(image\/\w+);/) || [])[1] || 'image/jpeg', data: photo } }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } };
  let last = '';
  for (let i = 0; i < CHAR_MODELS.length; i++) {
    let res; try { res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + CHAR_MODELS[i] + ':generateContent', { method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { 'x-goog-api-key': key }, payload: JSON.stringify(req) }); }
    catch (e) { last = String(e.message || e); continue; }
    const code = res.getResponseCode(); let out = {}; try { out = JSON.parse(res.getContentText()); } catch (e) { out = {}; }
    if (code === 404) { last = 'model ' + CHAR_MODELS[i] + ' not available'; continue; }
    if (code === 429) return { ok: false, error: 'Gemini is busy or the free limit was reached. Try again in a minute.' };
    if (code !== 200) { last = String((out.error || {}).message || code).slice(0, 160); if (code === 400 || code === 403) break; continue; }
    const parts = (((out.candidates || [])[0] || {}).content || {}).parts || [], img = parts.filter(function (p) { return p.inlineData && p.inlineData.data; })[0];
    if (!img) return { ok: false, error: (out.promptFeedback || {}).blockReason ? 'Gemini could not use this photo. Try another one (a clear face, good light).' : 'Gemini did not return a picture. Try again.' };
    cache.put(ck, String(used + 1), 86400);
    return { ok: true, mime: img.inlineData.mimeType || 'image/png', data: img.inlineData.data, left: 7 - used };
  }
  try { issueLog_('Studio', 'Photo characters could not be made', 'Gemini answered: ' + last, u.email, { key: 'studio|charmake' }); } catch (e) { /* ignore */ }
  return { ok: false, error: 'The character could not be made (' + last + ').' };
}


/* ================= Sounds and notifications (Nov 2026) =================
   Sound and music choices follow each person to every device (Profiles, Prefs column). The Notify tab holds what people
   send each other from the dashboard: mentions (to chosen people, with a link to what they are about), announcements
   (Admins, to everyone) and achievements (an award, to everyone). The rest of the bell is worked out on each screen. */
function soundPrefs_(b, u) {
  const p = b.prefs && typeof b.prefs === 'object' ? b.prefs : {}, keep = { v: Number(p.v) === 2 ? 2 : 1, haptic: p.haptic !== false, asked: !!p.asked, notify: !!p.notify, music: !!p.music, vol: Math.max(0, Math.min(1, Number(p.vol) || 0)), mvol: Math.max(0, Math.min(1, Number(p.mvol) || 0)), types: {} };
  ['reminder', 'mention', 'task', 'achievement', 'announcement'].forEach(function (k) { keep.types[k] = !(p.types && p.types[k] === false); });
  const P = studioRows_('Profiles', PROF_HEAD), i = P.rows.findIndex(function (r) { return String(r[0]).toLowerCase() === u.email; });
  if (i >= 0) P.sh.getRange(i + 2, 7).setValue(JSON.stringify(keep)); else P.sh.appendRow([u.email, clean_(u.name).slice(0, 80), '', '', '', new Date(), JSON.stringify(keep), '']);
  return { ok: true, prefs: keep };
}
const NOTIFY_HEAD = ['ID', 'At', 'From', 'To', 'Type', 'Text', 'Ref'];
function notifyAdd_(from, to, type, text, ref) {
  const sh = studioTab_('Notify', NOTIFY_HEAD), id = 'N' + Utilities.formatDate(new Date(), IST, 'yyMMddHHmm') + '-' + Utilities.getUuid().slice(0, 6);
  sh.appendRow([id, new Date(), from, Array.isArray(to) ? to.join(',') : to, type, safe_(String(text).slice(0, 400)), ref ? JSON.stringify(ref).slice(0, 400) : '']);
  return id;
}
function notifySend_(b, u) {
  const type = b.type === 'announcement' ? 'announcement' : 'mention', text = clean_(b.text).slice(0, 400);
  if (!text) return { ok: false, error: 'Write a message.' };
  if (type === 'announcement' && !isAdminUser_(u)) return { ok: false, error: 'Only Admins can send announcements to everyone.' };
  const ok = {}; users_().list.forEach(function (x) { if (x.status === 'Approved') ok[x.email] = 1; });
  const to = type === 'announcement' ? 'all' : (Array.isArray(b.to) ? b.to : []).map(function (e) { return String(e).toLowerCase().trim(); }).filter(function (e, i, a) { return ok[e] && e !== u.email && a.indexOf(e) === i; }).slice(0, 30);
  if (to !== 'all' && !to.length) return { ok: false, error: 'Tag at least one person with access to the dashboard.' };
  const ref = b.ref && typeof b.ref === 'object' ? { tab: clean_(b.ref.tab).slice(0, 20), id: clean_(b.ref.id).slice(0, 80), title: clean_(b.ref.title).slice(0, 120) } : null;
  const id = notifyAdd_(u.email, to, type, text, ref);
  return { ok: true, id: id, changes: [{ action: type === 'announcement' ? 'Announcement sent' : 'Mention sent', sheet: 'Notify', record: to === 'all' ? 'everyone' : to.join(', '), details: text.slice(0, 120) }] };
}
function inbox_(u) {
  const sh = studioTab_('Notify', NOTIFY_HEAD), last = sh.getLastRow(); if (last < 2) return { ok: true, items: [] };
  const from = Math.max(2, last - 400), cut = Date.now() - 30 * 864e5, names = {};
  users_().list.forEach(function (x) { names[x.email] = displayName_(x); });
  const items = sh.getRange(from, 1, last - from + 1, NOTIFY_HEAD.length).getValues().filter(function (r) {
    if (!r[0] || !(r[1] instanceof Date) || r[1].getTime() < cut) return false;
    const to = String(r[3]); return to === 'all' || to.split(',').indexOf(u.email) >= 0 || String(r[2]).toLowerCase() === u.email;
  }).map(function (r) { const by = String(r[2]).toLowerCase(); return { id: String(r[0]), at: r[1].toISOString(), from: by, fromName: names[by] || by, to: String(r[3]) === 'all' ? 'all' : 'some', mine: by === u.email, type: String(r[4]), text: String(r[5]), ref: parseJson_(r[6], null) }; });
  return { ok: true, items: items.reverse().slice(0, 100) };
}


/* ================= The Creative Head's own work is private (Nov 2026) =================
   Everyone else gets the owner's tasks anonymised before the data leaves the web app: brand "Private", no title, ID,
   links, brief or notes, designer "Private". What totals need stays (status, dates, quantity, creative type, sheet),
   so every overall number, report and team metric still counts them. A task shared with someone else stays visible
   to them, with the owner's name taken out. */
let OWNER_KEYS_ = null;
function ownerKeys_() {
  if (OWNER_KEYS_) return OWNER_KEYS_;
  const keys = [];
  try {
    const all = JSON.parse(dataText_(false)), team = Object.keys(all.sources || {}).map(function (k) { return all.sources[k]; }).filter(function (x) { return x && x.kind === 'team'; })[0];
    const members = team ? CODATA.parseTeam(team) : [];
    owners_().forEach(function (email) {
      const u = (users_().list || []).filter(function (x) { return x.email === email; })[0] || { email: email, name: '' };
      const me = teamMatch_(u, members); if (me) { keys.push(me.key || me.name); String(me.aliases || '').split(/[,;\n]/).forEach(function (a) { if (a.indexOf('@') < 0) keys.push(a); }); }
      if (u.name) keys.push(u.name);
    });
  } catch (e) { /* fall back to the name below */ }
  if (!keys.length) keys.push('Anmol Sharma');
  OWNER_KEYS_ = keys.map(function (n) { return String(n).toLowerCase().trim(); }).filter(function (n) { return n.length > 2; });
  return OWNER_KEYS_;
}
function ownerNames_(cell) { const parts = String(cell || '').split(/\s*(?:,|\+|&|\/|\band\b)\s*/i).filter(Boolean), k = ownerKeys_(); return { parts: parts, mine: parts.filter(function (p) { const l = p.toLowerCase().trim(); return k.some(function (n) { return l === n || l === n.split(' ')[0] || n.indexOf(l) === 0 && l.length > 3; }); }) }; }
function ownerOnly_(cell) { const o = ownerNames_(cell); return o.parts.length > 0 && o.mine.length === o.parts.length; }
function privateText_(text, user) {
  if (!user || user.owner || isOwner_(user.email)) return text;
  const all = JSON.parse(text);
  Object.keys(all.sources || {}).forEach(function (k) {
    const src = all.sources[k]; if (!src || src.kind === 'team' || !Array.isArray(src.rows)) return;
    const head = (src.headers || []).map(function (h) { return clean_(h).toLowerCase(); });
    const c = taskColumns_(kindOf_(k), head); if (c.designer < 0) return;
    const keep = {}; head.forEach(function (h, i) { if (/status|eta|date|deliver|month|qty|quantity|no\.? ?of|creatives|creative type|^type|format/.test(h) && !/link|brief|note|file/.test(h)) keep[i] = 1; });
    [c.status, c.eta, c.qty, c.cstatus].forEach(function (i) { if (i >= 0) keep[i] = 1; });
    src.rows = src.rows.map(function (r, n) {
      const o = ownerNames_(r[c.designer]); if (!o.mine.length) return r;
      const out = r.slice();
      if (o.mine.length < o.parts.length) { out[c.designer] = o.parts.filter(function (p) { return o.mine.indexOf(p) < 0; }).join(', '); return out; }
      for (let i = 0; i < out.length; i++) if (!keep[i]) out[i] = '';
      out[c.designer] = 'Private'; out[c.id] = 'PVT-' + k + '-' + n;
      const bc = head.indexOf('brand'); if (bc >= 0) out[bc] = 'Private';
      return out;
    });
    if (src.links) delete src.links;
  });
  return JSON.stringify(all);
}
