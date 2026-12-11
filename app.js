/* Mike Lamarca 25Nov2026 mike@acramal.com
   Fuse Fabrication – Maintenance Log
   Plain JavaScript, no build step. Talks to Supabase (see config.js). */
(function () {
'use strict';

const CFG = window.FUSE_CONFIG || {};
const TZ = CFG.timeZone || 'America/New_York';
const IDLE_MS = (CFG.idleMinutes || 5) * 60000;
const IDLE_WARN_MS = Math.min((CFG.idleWarnSeconds ?? 60) * 1000, IDLE_MS);
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);
const app = document.getElementById('app');

// ------------------------------------------------------------------ helpers
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FREQ = { daily: 'Daily', semiweekly: 'Twice weekly', weekly: 'Weekly', biweekly: 'Every 2 weeks', monthly: 'Monthly', quarterly: 'Quarterly', semiannual: 'Semi-annual', annual: 'Annual', triennial: 'Every 3 years' };
const FREQ_ORDER = ['daily', 'semiweekly', 'weekly', 'biweekly', 'monthly', 'quarterly', 'semiannual', 'annual', 'triennial'];
const STATUS = { running: 'Running', limited: 'Limited', down: 'Down', retired: 'Inactive' };
const STATUS_CHIP = { running: 'c-ok', limited: 'c-warn', down: 'c-bad', retired: 'c-grey' };
const SKIP_REASONS = { machine_down: 'Machine is down', not_in_use: "Machine isn't being used", no_time: 'No time / short staffed', missing_parts: 'Missing parts or tools', other: 'Other' };
const KIND = { missed: 'Missed', skipped: 'Skipped', failed: 'Failed item' };
const KIND_CHIP = { missed: 'c-bad', skipped: 'c-warn', failed: 'c-info' };
const REVIEW = { needs_review: 'Needs review', reviewed: 'Reviewed', auto_closed: 'Auto-closed' };
const REVIEW_CHIP = { needs_review: 'c-acc', reviewed: 'c-grey', auto_closed: 'c-grey' };
const ACTIONS = { not_used: 'Machine not used', acknowledged: 'Acknowledged', made_up: 'Made up / done later', corrective_action: 'Corrective action taken', sent_to_maintenance: 'Sent to Maintenance' };
// Email a failed check to the Maintenance address (after a "Sent to Maintenance" review is saved).
async function sendToMaintenance(reviewId) {
  const { data, error } = await sb.functions.invoke('notify', { body: { action: 'to_maintenance', review_id: reviewId } });
  if (error) { let m = errMsg(error); try { const b = await error.context.json(); if (b && b.error) m = b.error; } catch (_) { /* keep message */ } throw new Error(m); }
  if (data && data.error) throw new Error(data.error);
  if (!data || data.status !== 'sent') throw new Error(data && data.error ? data.error : (data && data.status === 'no_provider' ? 'No email key is set up' : 'The email did not send'));
  return data;
}
// "Machine not used" clears a missed daily or weekly check with no note needed. Every other action needs a note.
const NOT_USED_FREQS = ['daily', 'weekly'];
const canNotUsed = (x) => x.kind === 'missed' && NOT_USED_FREQS.includes(x.frequency);
const LOG_KIND = { repair: 'Repair', pm: 'Preventive maintenance', inspection: 'Inspection', calibration: 'Calibration', other: 'Other work', oil_change: 'Oil change', tires: 'Tires', vehicle_other: 'Other vehicle service' };
// Vehicles (FUSE-VEH-*) and trailers (FUSE-TRL-*) get their own service log types; trailers have no engine, so no oil change.
const isVeh = (id) => /^FUSE-VEH-/.test(id);
const isRoadUnit = (id) => /^FUSE-(VEH|TRL)-/.test(id);
// Monthly OSHA Self-Inspection: one per department, done by its supervisor in the office screens.
// It isn't a machine, so it stays off the floor tablets, the shop map and the machine lists.
const SSI_TYPE = 'Safety Self-Inspection';
const isSSI = (a) => !!a && a.asset_type === SSI_TYPE;
const VEH_KINDS = ['oil_change', 'tires', 'vehicle_other'];
const logKindsFor = (id) => isRoadUnit(id) ? [...VEH_KINDS.filter((k) => k !== 'oil_change' || isVeh(id)), 'repair', 'other'] : Object.keys(LOG_KIND).filter((k) => !VEH_KINDS.includes(k));
const LOG_HINT = { oil_change: 'Oil and filter changed', tires: 'e.g. Rotated, replaced 2 front, patched right rear', vehicle_other: 'e.g. Wiper blades, coolant top-off, washer fluid, battery' };
const PROBLEM_CATS = ['Leak (oil, coolant, air)', 'Electrical / controls', 'Safety device not working', 'Noise or vibration', 'Quality – parts out of spec', 'Other'];
const ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/></svg>';

const chip = (text, cls) => `<span class="chip ${cls}">${esc(text)}</span>`;
const CLIP = '<svg class="clip" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>';
const clipIcon = (a) => (a.hasManual ? `<span class="clipwrap" title="Manual uploaded">${CLIP}<span class="sr">Manual uploaded</span></span>` : '');
const statusChip = (s) => chip(STATUS[s] || s, STATUS_CHIP[s] || 'c-grey');

function shopToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function fmtDate(d) { // 'YYYY-MM-DD' -> 'Nov 20, 2026'
  if (!d) return '';
  const [y, m, dd] = String(d).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
}
function fmtShort(d) {
  if (!d) return '';
  const [y, m, dd] = String(d).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
}
function fmtTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function fmtClock(ts) {
  return ts ? new Date(ts).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }) : '';
}
function initials(name) { return String(name).trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase(); }

async function q(builder) {
  const { data, error } = await builder;
  if (error) throw error;
  return data;
}

function toast(msg, bad) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), bad ? 6000 : 3000);
}
function errMsg(e) { return (e && (e.message || e.error_description)) || String(e); }

function csvDownload(filename, rows) {
  const text = rows.map((r) => r.map((v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function qrSvg(text, cell) {
  if (!window.qrcode) return '<div class="muted small">[QR code unavailable]</div>';
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: cell || 4, margin: 2, scalable: true });
}
function machineLink(id) { return location.origin + location.pathname + '#/m/' + encodeURIComponent(id); }

// Form helper: returns {name: value}
function formData(form) {
  const o = {};
  new FormData(form).forEach((v, k) => { o[k] = typeof v === 'string' ? v.trim() : v; });
  return o;
}
// Prevent double submits
async function busy(btn, fn) {
  if (btn.disabled) return;
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Saving…';
  try { await fn(); } catch (e) { toast(errMsg(e), true); } finally { btn.disabled = false; btn.textContent = label; }
}
// Admin tab search: one box above each tab's table. Rows that don't contain every word typed are hidden.
// A row matches on its data-q text (tags, IDs, departments) plus whatever is in its text boxes, dropdowns
// and ticked boxes right now, so inline edits are found without a reload. The text is kept per tab while
// the page is open, so a save that redraws the tab keeps the filter.
const adminSearch = {};
const sq = (...parts) => esc(parts.flat().filter((x) => x != null && x !== '').join(' ').toLowerCase());
const searchBar = (tab, ph) => `<div class="row" style="align-items:center"><label class="sr" for="as-${tab}">Search</label>
  <input id="as-${tab}" type="search" placeholder="${esc(ph)}" value="${esc(adminSearch[tab] || '')}" autocomplete="off" style="flex:1 1 260px;max-width:420px">
  <span class="small muted" id="as-${tab}-n" aria-live="polite"></span></div>`;
function wireSearch(tab, table) {
  const box = $(`#as-${tab}`); if (!box || !table) return;
  const rows = [...table.tBodies].flatMap((tb) => [...tb.rows]).filter((r) => r.dataset.q != null);
  const rowText = (r) => [r.dataset.q,
    ...$$('input:not([type=checkbox]):not([type=hidden]):not([type=password]), textarea', r).map((i) => i.value),
    ...$$('select', r).map((s) => (s.selectedOptions[0] || {}).textContent || ''),
    ...$$('input[type=checkbox]:checked', r).map((c) => c.value === 'on' ? '' : c.value)].join(' ').toLowerCase();
  let none = null;
  const run = () => {
    adminSearch[tab] = box.value;
    const words = box.value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    rows.forEach((r) => { const t = words.length ? rowText(r) : ''; const ok = words.every((w) => t.includes(w)); r.hidden = !ok; if (ok) shown++; });
    // Grouped tables (Logins): hide a group's heading row when nothing under it matches.
    [...table.tBodies].forEach((tb) => { const g = $('tr.grp', tb); if (g) g.hidden = ![...tb.rows].some((r) => r !== g && !r.hidden); });
    if (!none) { none = document.createElement('p'); none.className = 'muted'; none.style.padding = '14px 20px'; none.style.margin = '0'; table.after(none); }
    none.hidden = !words.length || shown > 0;
    none.textContent = `Nothing matches “${box.value.trim()}”.`;
    $(`#as-${tab}-n`).textContent = words.length ? `${shown} of ${rows.length} shown` : '';
  };
  box.addEventListener('input', run);
  if (box.value) run();
}
// Click a column heading to sort the table by it; click again to flip the order.
// A cell can give its sort value in data-sv (for cells holding inputs or chips).
// Headings marked data-nosort (or left blank) aren't sortable. The choice is kept while the page is open.
const sortState = {};
function makeSortable(table, id) {
  if (!table) return;
  const ths = $$('thead th', table);
  const apply = () => {
    const st = sortState[id];
    ths.forEach((th, i) => {
      if (th.hasAttribute('data-nosort')) return;
      th.setAttribute('aria-sort', st && st.col === i ? (st.dir > 0 ? 'ascending' : 'descending') : 'none');
      const a = th.querySelector('.sarrow'); if (a) a.textContent = st && st.col === i ? (st.dir > 0 ? '▲' : '▼') : '';
    });
    if (!st) return;
    const val = (r) => { const c = r.cells[st.col]; return c ? String(c.dataset.sv != null ? c.dataset.sv : c.textContent).trim() : ''; };
    // Each tbody sorts on its own, so grouped tables (e.g. Logins by role) keep their groups.
    for (const tb of table.tBodies) {
      const rows = [...tb.rows].filter((r) => r.cells.length > 1);
      rows.sort((a, b) => {
        const x = val(a), y = val(b);
        if (!x !== !y) return x ? -1 : 1; // blanks always last
        return st.dir * x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
      });
      rows.forEach((r) => tb.appendChild(r));
    }
  };
  ths.forEach((th, i) => {
    if (th.hasAttribute('data-nosort') || !th.textContent.trim()) { th.setAttribute('data-nosort', ''); return; }
    th.innerHTML = `<button type="button" class="sorth">${th.innerHTML}<span class="sarrow" aria-hidden="true"></span></button>`;
    th.querySelector('button').addEventListener('click', () => {
      const st = sortState[id];
      sortState[id] = st && st.col === i ? { col: i, dir: -st.dir } : { col: i, dir: 1 };
      apply();
    });
  });
  apply();
}
// Logins (Supabase Auth users) are created and reset by the manage-login function,
// which runs on Supabase's servers and only answers admins.
async function manageLogin(body) {
  const { data, error } = await sb.functions.invoke('manage-login', { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* keep message */ }
    throw new Error(msg);
  }
  if (data && data.error) throw new Error(data.error);
  return data;
}

// ------------------------------------------------------------------ session / roles
let session = null;
let profile = null; // {user_id, role, display_name, login_id}
let person = null;  // the people row whose employee number matches this login
const isSup = () => profile && (profile.role === 'supervisor' || profile.role === 'admin');
const isAdmin = () => profile && profile.role === 'admin';
// Supervisors only see their own departments in the office screens (set on Admin > Logins).
// Floor (tablet) screens are not limited, so a supervisor can still do any check on the floor.
const isScoped = () => profile && profile.role === 'supervisor' && !profile.all_departments && !isFloorRoute();
const scopeDepts = () => (profile && profile.departments) || [];
let maintCl = new Set(); // maintenance-group checklist ids (for supervisors who see all maintenance checks)
const canSee = (assetId, checklistId) => {
  if (!isScoped()) return true;
  const a = core && core.assetById[assetId];
  if (!a) return false;
  return a.scope === 'maint' ? !!checklistId && maintCl.has(checklistId) : true;
};

async function loadProfile() {
  profile = null;
  if (!session) return;
  const uid = session.user.id;
  const loginId = String(session.user.email || '').split('@')[0];
  let rows = await q(sb.from('profiles').select('*').eq('user_id', uid));
  if (!rows.length) {
    await q(sb.from('profiles').insert({ user_id: uid, role: 'tablet', display_name: '', login_id: loginId }));
    rows = await q(sb.from('profiles').select('*').eq('user_id', uid));
  }
  profile = rows[0];
  // The employee number is the login id. The admin People tab holds the name that goes with it.
  person = null;
  try {
    const ps = await q(sb.from('people').select('id,name,active,employee_number').ilike('employee_number', loginId));
    person = ps[0] || null;
  } catch (e) { person = null; }
}
// Inactive employees keep their history but can no longer sign in.
async function blockIfInactive() {
  if (person && person.active === false) {
    await sb.auth.signOut();
    session = null; profile = null; person = null;
    renderLogin('This employee number is inactive. See a supervisor.');
    return true;
  }
  return false;
}

// ------------------------------------------------------------------ who is working (the person who signed in)
const DKEY = 'fuse.tabletDept', PKEY = 'fuse.pendingRoute';
let lastActivity = Date.now();
// Everything logged is recorded under the signed-in person's display name (set by an admin on Admin > Logins).
function getWorker() {
  if (!profile || !session) return null;
  const name = (person && person.name) || (profile.display_name || '').trim() || String(session.user.email || '').split('@')[0];
  return name ? { name } : null;
}
function query() { return new URLSearchParams((location.hash.split('?')[1]) || ''); }
function isFloorRoute(p) { p = p || currentPath(); return p.startsWith('/floor') || p.startsWith('/m/'); }
// Tablet logins can only use the tablet screens (checks, machine list, shop map).
const tabletAllowed = (p) => isFloorRoute(p) || p === '/map' || p === '/help';

// Tablet logins sign themselves out after a period with no use, so the next person signs in as themselves.
// A "Still there?" countdown shows first; any tap or keypress keeps them signed in.
// The last-use time is kept in localStorage so reloading the page does not restart the clock.
const AKEY = 'fuse.lastActivity';
let lastSaved = 0, idleDlg = null, signingOut = false;
try { const v = Number(localStorage.getItem(AKEY)); if (v > 0 && v < Date.now()) lastActivity = v; } catch (e) { /* storage off */ }
function touch() {
  lastActivity = Date.now();
  if (lastActivity - lastSaved > 5000) { lastSaved = lastActivity; try { localStorage.setItem(AKEY, String(lastActivity)); } catch (e) { /* storage off */ } }
}
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => window.addEventListener(ev, touch, { passive: true, capture: true }));
const isTabletLogin = () => !!(session && profile && profile.role === 'tablet');
function closeIdleWarning() {
  const d = idleDlg; idleDlg = null;
  if (d) { if (d.open) d.close(); d.remove(); }
}
function showIdleWarning() {
  idleDlg = document.createElement('dialog');
  idleDlg.className = 'idledlg';
  idleDlg.setAttribute('aria-labelledby', 'idleTitle');
  idleDlg.innerHTML = `<h2 id="idleTitle">Still there?</h2>
    <p>You'll be signed out in <b class="idlesecs" aria-live="polite"></b> seconds because the tablet hasn't been used.</p>
    <p class="small muted">Anything not yet submitted will be lost.</p>
    <button type="button" class="btn primary big" data-stay>Keep me signed in</button>`;
  // Any tap on the warning (button or the dimmed area around it) keeps them signed in. It closes on the
  // click, not the finger-down, so the same tap can't land on a checklist button underneath.
  idleDlg.addEventListener('click', () => { touch(); closeIdleWarning(); });
  idleDlg.addEventListener('cancel', (e) => { e.preventDefault(); touch(); closeIdleWarning(); });
  document.body.appendChild(idleDlg);
  idleDlg.showModal();
}
async function idleSignOut() {
  if (signingOut) return;
  signingOut = true;
  closeIdleWarning();
  closeHelpDrawer();
  $$('dialog[open]').forEach((d) => d.close());
  try { await sb.auth.signOut(); } catch (e) { /* signed out locally anyway */ }
  session = null; profile = null; person = null;
  lastActivity = Date.now();
  // A new version came out while the tablet was in use: load it now that nobody is signed in.
  if (updateReady) { location.hash = '#/'; location.reload(); return; }
  signingOut = false;
  location.hash = '#/'; render();
  toast('Signed out for inactivity.');
}
setInterval(() => {
  if (!isTabletLogin()) { if (idleDlg) closeIdleWarning(); return; }
  const idle = Date.now() - lastActivity;
  if (idle >= IDLE_MS) { idleSignOut(); return; }
  if (idle >= IDLE_MS - IDLE_WARN_MS) {
    if (!idleDlg) showIdleWarning();
    const n = $('.idlesecs', idleDlg);
    if (n) n.textContent = Math.max(1, Math.ceil((IDLE_MS - idle) / 1000));
  }
}, 1000);
// A key press on a keyboard-equipped tablet also dismisses the warning (Escape is handled by 'cancel').
window.addEventListener('keydown', (e) => { if (idleDlg && e.key !== 'Escape') closeIdleWarning(); });

// ------------------------------------------------------------------ new-version check
// Screens stay open for days without reloading, so they would keep running old code. Every 6 hours (and when a
// sleeping screen wakes up after 6 hours) ask Netlify whether the site's files changed, by their ETag.
//   Not signed in: reload once nobody has touched the screen for a minute.
//   Tablet signed in: reload right after the idle sign-out (never in the middle of a check).
//   Office screen signed in: show a bar with "Reload now". Reloading keeps them signed in on the same page.
const VCHECK_MS = 6 * 3600e3;
const VFILES = ['./', 'config.js', 'help.js', 'app.js'];
let verStamp = null, verChecked = 0, updateReady = false, verBarHidden = false;
async function siteStamp() {
  const parts = await Promise.all(VFILES.map(async (f) => {
    const r = await fetch(f, { method: 'HEAD', cache: 'no-store' });
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return r.headers.get('etag') || r.headers.get('last-modified') || '';
  }));
  return parts.join('|');
}
async function checkForUpdate() {
  verChecked = Date.now();
  try {
    const s = await siteStamp();
    if (!s.replace(/\|/g, '')) return; // no version info from the server: nothing to compare
    if (verStamp === null) { verStamp = s; return; }
    if (s !== verStamp) { updateReady = true; verBarHidden = false; handleUpdate(); }
  } catch (e) { /* offline or a hiccup: try again next time */ }
}
function showVersionBar() {
  if (document.getElementById('verbar') || verBarHidden) return;
  const bar = document.createElement('div');
  bar.id = 'verbar';
  bar.className = 'verbar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span>A new version of the maintenance site is ready.</span>
    <button type="button" class="btn sm primary" data-vreload>Reload now</button>
    <button type="button" class="btn sm" data-vlater>Later</button>`;
  bar.querySelector('[data-vreload]').addEventListener('click', () => location.reload());
  bar.querySelector('[data-vlater]').addEventListener('click', () => { verBarHidden = true; bar.remove(); });
  document.body.appendChild(bar);
}
function handleUpdate() {
  if (!updateReady) return;
  if (!session) { if (Date.now() - lastActivity > 60000) location.reload(); return; }
  if (isTabletLogin()) return; // idleSignOut() reloads
  showVersionBar();
}
setInterval(() => {
  if (!updateReady && Date.now() - verChecked >= VCHECK_MS) checkForUpdate();
  handleUpdate();
}, 30000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !updateReady && Date.now() - verChecked >= VCHECK_MS) checkForUpdate();
});
checkForUpdate(); // first look: remember what this page loaded
const tabletDept = () => localStorage.getItem(DKEY) || '';

// ------------------------------------------------------------------ data
let core = null; // { depts, assets, assetById, shared, status }
async function loadCore() {
  const [depts, assets, shared, status, mans, links] = await Promise.all([
    q(sb.from('departments').select('*').order('sort')),
    q(sb.from('assets').select('*').order('id')),
    q(sb.from('asset_departments').select('*')),
    q(sb.from('v_checklist_status').select('*')),
    q(sb.from('asset_manuals').select('id,asset_id,storage_path')),
    q(sb.from('asset_manual_links').select('asset_id,manual_id')),
  ]);
  const assetById = {};
  assets.forEach((a) => { assetById[a.id] = a; a.shared = []; a.checks = []; a.hasManual = false; });
  // Paperclip: a machine has a manual when an uploaded PDF is its own or is shared to it.
  const uploaded = new Set(mans.filter((m) => m.storage_path).map((m) => m.id));
  mans.forEach((m) => { if (uploaded.has(m.id) && assetById[m.asset_id]) assetById[m.asset_id].hasManual = true; });
  links.forEach((l) => { if (uploaded.has(l.manual_id) && assetById[l.asset_id]) assetById[l.asset_id].hasManual = true; });
  shared.forEach((s) => { if (assetById[s.asset_id]) assetById[s.asset_id].shared.push(s.department); });
  // A Down machine has nothing due: its open checks count as not due everywhere (map, lists, dashboard).
  status.forEach((s) => { if (s.asset_status === 'down' && s.state === 'due') { s.state = 'not_due'; s.due_this_period = false; s.down = true; } });
  status.forEach((s) => { if (assetById[s.asset_id]) assetById[s.asset_id].checks.push(s); });
  assets.forEach((a) => a.checks.sort((x, y) => FREQ_ORDER.indexOf(x.frequency) - FREQ_ORDER.indexOf(y.frequency)));
  assets.forEach((a) => { a.isSSI = isSSI(a); });
  core = { depts: depts.map((d) => d.name), assets, assetById, status };
  if (isScoped()) {
    const mine = new Set(scopeDepts());
    maintCl = new Set();
    if (profile.maintenance_all) (await q(sb.from('checklists').select('id').eq('assigned_group', 'maintenance'))).forEach((c) => maintCl.add(c.id));
    const keep = [];
    assets.forEach((a) => {
      if (mine.has(a.department) || a.shared.some((d) => mine.has(d))) { a.scope = 'own'; keep.push(a); return; }
      const mc = a.checks.filter((c) => maintCl.has(c.checklist_id));
      if (mc.length) { a.scope = 'maint'; a.checks = mc; keep.push(a); } else delete assetById[a.id];
    });
    core.assets = keep;
    core.status = status.filter((s) => assetById[s.asset_id] && (assetById[s.asset_id].scope === 'own' || maintCl.has(s.checklist_id)));
    core.depts = core.depts.filter((d) => mine.has(d));
  }
  // Self-inspections get their own page; keep them out of the machine check lists.
  core.ssiStatus = core.status.filter((s) => assetById[s.asset_id] && assetById[s.asset_id].isSSI);
  core.status = core.status.filter((s) => !(assetById[s.asset_id] && assetById[s.asset_id].isSSI));
  return core;
}
const activeAssets = () => core.assets.filter((a) => a.status !== 'retired' && !a.isSSI);
const deptAssets = (dept) => activeAssets().filter((a) => a.department === dept || a.shared.includes(dept))
  .sort((x, y) => (x.department === dept ? 0 : 1) - (y.department === dept ? 0 : 1) || (x.id < y.id ? -1 : 1));
function dailyState(a) {
  const d = a.checks.find((c) => c.frequency === 'daily');
  if (!d) return { text: 'No daily checklist', cls: '', st: 'none' };
  if (d.state === 'done') return { text: `Done${d.done_result === 'fail' ? ' – item failed' : ''} · ${d.done_by}, ${fmtClock(d.done_at)}`, cls: d.done_result === 'fail' ? 't-bad' : 't-ok', st: 'done' };
  if (d.state === 'skipped') return { text: `Skipped · ${d.skipped_by}`, cls: 'muted', st: 'skipped' };
  if (d.down) return { text: 'Machine down – nothing due', cls: 'muted', st: 'not_due' };
  if (d.state === 'not_due') return { text: 'Not due today', cls: 'muted', st: 'not_due' };
  return { text: 'Daily check due', cls: 't-warn', st: 'due' };
}
function checkStateChip(c) {
  if (c.state === 'done') return chip(c.done_result === 'fail' ? 'Done – item failed' : 'Done', c.done_result === 'fail' ? 'c-info' : 'c-ok');
  if (c.state === 'skipped') return chip('Skipped', 'c-warn');
  if (c.down) return chip('Not due – machine down', 'c-grey');
  if (c.state === 'not_due') return chip('Not due today', 'c-grey');
  return chip('Due by ' + fmtShort(c.due_by), 'c-acc');
}

// ------------------------------------------------------------------ router
const routes = [];
function route(pattern, fn, opts) { routes.push({ re: new RegExp('^' + pattern + '$'), fn, opts: opts || {} }); }
function currentPath() { return (location.hash || '#/').slice(1).split('?')[0] || '/'; }
function query() { return new URLSearchParams((location.hash.split('?')[1]) || ''); }
function isFloorRoute(p) { p = p || currentPath(); return p.startsWith('/floor') || p.startsWith('/m/'); }

async function render() {
  if (!session) return renderLogin();
  if (!profile) {
    try { await loadProfile(); } catch (e) { app.innerHTML = `<div class="main"><div class="err">${esc(errMsg(e))}</div></div>`; return; }
  }
  if (await blockIfInactive()) return;
  let path = currentPath();
  if (path === '/') { location.replace('#' + (profile.role === 'tablet' ? '/floor' : '/dash')); return; }
  if (profile.role === 'tablet' && !tabletAllowed(path)) { location.replace('#/floor'); return; }
  for (const r of routes) {
    const m = path.match(r.re);
    if (!m) continue;
    if (r.opts.admin && !isAdmin()) { app.innerHTML = officeShell('', '<div class="err">Only admins can open this page.</div>'); return; }
    if (r.opts.sup && !isSup()) { app.innerHTML = officeShell('', '<div class="err">Only supervisors and admins can open this page.</div>'); return; }
    window.scrollTo(0, 0);
    try { await r.fn(...m.slice(1).map((x) => (x == null ? x : decodeURIComponent(x)))); }
    catch (e) { console.error(e); app.innerHTML = (isFloorRoute(path) ? floorShell('', '') : officeShell('', '')).replace('<!--BODY-->', `<div class="err">Something went wrong: ${esc(errMsg(e))}</div><a class="btn" href="#/">Start over</a>`); }
    return;
  }
  location.replace('#/');
}
window.addEventListener('hashchange', () => { document.body.classList.remove('printing-help'); render(); });

// ------------------------------------------------------------------ shells
function officeShell(active, body, badge) {
  const nav = [
    ['/dash', 'Dashboard'], ['/machines', 'Machines'], ['/departments', 'Departments'],
    ['/exceptions', 'Exceptions'], ['/map', 'Shop floor map'], ['/floor', 'Tablet check-in'],
  ];
  if (isSup()) nav.splice(4, 0, ['/safety', 'Safety self-inspection']);
  if (isSup()) nav.push(['/reports', 'Reports']);
  if (isAdmin()) nav.push(['/manual-pages', 'Manual pages']);
  if (isAdmin()) nav.push(['/outside', 'Outside inspections']);
  if (isAdmin()) nav.push(['/admin', 'Admin']);
  nav.push(['/help', '<span class="row" style="gap:8px"><span class="helpq sm" aria-hidden="true">?</span>Help</span>']);
  return `<div class="office">
  <nav class="side" aria-label="Main">
    <div class="brand"><a href="#/dash" class="homelogo" aria-label="Fuse Fabrication &amp; Machine – home"><img src="logo-fuse.png" alt="Fuse Fabrication &amp; Machine"></a><span>Asset Maintenance</span></div>
    ${nav.map(([h, t]) => `<a href="#${h}" class="${active === h ? 'on' : ''}">${t}${h === '/exceptions' && badge ? `<span class="chip c-warn">${badge}</span>` : ''}${h === '/safety' && ssiDue() ? '<span class="chip c-acc">Due</span>' : ''}</a>`).join('')}
    <div class="foot"><span>${esc(session.user.email)} · ${esc(profile.role)}</span><button type="button" data-signout>Sign out</button></div>
  </nav>
  <main class="main">${body || '<!--BODY-->'}</main></div>`;
}
function floorShell(back, body) {
  const w = getWorker();
  return `<div class="floor">
  <header class="fhead">
    <div class="row" style="gap:14px">
      <a href="#/floor" class="homelogo" aria-label="Fuse Fabrication &amp; Machine – home"><img src="logo-fuse.png" alt="Fuse Fabrication &amp; Machine"></a>
      <div class="tiny" style="color:#D6D3D1">${esc(tabletDept() ? tabletDept() + ' tablet' : 'Shop floor')}</div>
    </div>
    <div class="row" style="gap:16px">
      ${w ? `<span class="who">Signed in as <b>${esc(w.name)}</b></span>` : ''}
      ${currentPath() !== '/map' ? '<a href="#/map">Shop map</a>' : '<a href="#/floor/pick">Machine list</a>'}
      ${isSup() || profile.role !== 'tablet' ? '<a href="#/dash">Office view</a>' : ''}
      ${currentPath() === '/help' ? '' : '<button type="button" class="helpq" data-helpopen="" aria-label="Help for this screen" title="Help">?</button>'}
      <button type="button" class="link" data-signout>Sign out</button>
    </div>
  </header>
  <main class="fmain">${back ? `<a href="${back}" style="font-weight:600;text-decoration:none">← Back</a>` : ''}${body || '<!--BODY-->'}</main></div>`;
}
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-signout]')) {
    await sb.auth.signOut();
    session = null; profile = null; location.hash = '#/'; render();
  }
});
async function exceptionBadge() {
  try {
    if (isScoped()) {
      if (!core) await loadCore();
      const rows = await q(sb.from('v_exceptions').select('asset_id,checklist_id').eq('review_status', 'needs_review'));
      return rows.filter((x) => canSee(x.asset_id, x.checklist_id)).length || '';
    }
    const { count } = await sb.from('v_exceptions').select('exception_key', { count: 'exact', head: true }).eq('review_status', 'needs_review');
    return count || '';
  } catch (e) { return ''; }
}

// ------------------------------------------------------------------ login
function renderLogin(notice) {
  app.innerHTML = `<div class="floor"><header class="fhead"><div class="row"><div class="logo">${ICON}</div>
    <div style="font-family:'Space Grotesk',sans-serif;font-weight:700;font-size:17px">Fuse Fabrication · Asset Maintenance</div></div></header>
  <main class="fmain" style="max-width:440px"><h1>Sign in</h1>
  <form id="login" class="card stack">
    ${notice ? `<div class="err" role="alert">${esc(notice)}</div>` : ''}
    <label>Employee number<input name="email" type="text" inputmode="text" autocomplete="username" autocapitalize="off" required></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
    <button class="btn primary" type="submit">Sign in</button>
    <p class="muted small" style="margin:0">Sign in with your employee number. Your name is recorded on everything you log.</p>
  </form></main></div>`;
  $('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    const btn = $('button[type=submit]', e.target);
    await busy(btn, async () => {
      const { data, error } = await sb.auth.signInWithPassword({ email: String(f.email).trim().includes('@') ? String(f.email).trim() : String(f.email).trim().toLowerCase() + '@' + (window.FUSE_CONFIG.loginDomain || 'fuse.example.com'), password: f.password });
      if (error) throw error;
      session = data.session; profile = null;
      touch();
      await render();
    });
  });
}

// ================================================================== OFFICE PAGES
route('/dash', async () => {
  app.innerHTML = officeShell('/dash', '<div class="loading">Loading…</div>');
  await loadCore();
  const lim = isScoped() ? 200 : 1;
  let [exc, insp, skips, probs, logs, outPlans] = await Promise.all([
    q(sb.from('v_exceptions').select('*').eq('review_status', 'needs_review').order('occurred_at', { ascending: false })),
    q(sb.from('inspections').select('id,asset_id,checklist_id,performed_by,performed_at,result,frequency').order('performed_at', { ascending: false }).limit(10 * lim)),
    q(sb.from('skips').select('id,asset_id,checklist_id,reported_by,created_at,reason,frequency').order('created_at', { ascending: false }).limit(6 * lim)),
    q(sb.from('problems').select('id,asset_id,reported_by,created_at,new_status,description').order('created_at', { ascending: false }).limit(6 * lim)),
    q(sb.from('maintenance_logs').select('id,asset_id,done_by,created_at,kind,title').order('created_at', { ascending: false }).limit(6 * lim)),
    q(sb.from('outside_service_plans').select('id,asset_id,service,next_due').eq('active', true)),
  ]);
  if (isScoped()) {
    // Problems and logs aren't tied to a checklist; maintenance-only machines show them too.
    const seeAsset = (id) => !!core.assetById[id];
    exc = exc.filter((x) => canSee(x.asset_id, x.checklist_id));
    insp = insp.filter((x) => canSee(x.asset_id, x.checklist_id)).slice(0, 10);
    skips = skips.filter((x) => canSee(x.asset_id, x.checklist_id)).slice(0, 6);
    probs = probs.filter((x) => seeAsset(x.asset_id)).slice(0, 6);
    logs = logs.filter((x) => seeAsset(x.asset_id)).slice(0, 6);
    outPlans = outPlans.filter((x) => seeAsset(x.asset_id));
  }
  const outLate = outPlans.filter((x) => outsideStatus(x.next_due).rank === 0);
  const outSoon = outPlans.filter((x) => outsideStatus(x.next_due).rank === 2);
  const outNoDate = outPlans.filter((x) => outsideStatus(x.next_due).rank === 1);
  const act = activeAssets();
  const down = act.filter((a) => a.status === 'down'), limited = act.filter((a) => a.status === 'limited');
  const dailyDue = core.status.filter((s) => s.frequency === 'daily' && s.due_this_period);
  const dailyLeft = dailyDue.filter((s) => s.state === 'due').length;
  const byFreq = FREQ_ORDER.map((f) => {
    const rows = core.status.filter((s) => s.frequency === f && s.due_this_period);
    const done = rows.filter((s) => s.state === 'done').length;
    return { f, done, total: rows.length, pct: rows.length ? Math.round(done / rows.length * 100) : 0, start: rows[0] && rows[0].period_start, end: rows[0] && rows[0].due_by };
  });
  const name = (id) => (core.assetById[id] ? core.assetById[id].name : id);
  const activity = [
    ...insp.map((r) => ({ at: r.performed_at, who: r.performed_by, what: `completed the ${(FREQ[r.frequency] || '').toLowerCase()} check on ${r.asset_id} ${name(r.asset_id)}${r.result === 'fail' ? ' – item failed' : ''}`, id: r.asset_id })),
    ...skips.map((r) => ({ at: r.created_at, who: r.reported_by, what: `skipped the ${(FREQ[r.frequency] || '').toLowerCase()} check on ${r.asset_id} (${SKIP_REASONS[r.reason]})`, id: r.asset_id })),
    ...probs.map((r) => ({ at: r.created_at, who: r.reported_by, what: `reported a problem on ${r.asset_id}: ${r.description} (set ${STATUS[r.new_status]})`, id: r.asset_id })),
    ...logs.map((r) => ({ at: r.created_at, who: r.done_by, what: `logged ${LOG_KIND[r.kind].toLowerCase()} on ${r.asset_id}: ${r.title}`, id: r.asset_id })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 12);

  const deptRows = core.depts.map((d) => {
    const as = deptAssets(d);
    if (!as.length) return '';
    const own = as.filter((a) => a.department === d).length;
    const dl = as.filter((a) => a.status !== 'running');
    const dd = as.map((a) => a.checks.find((c) => c.frequency === 'daily' && c.due_this_period)).filter(Boolean);
    const ex = exc.filter((x) => x.department === d).length;
    return `<tr><td><a href="#/machines?dept=${encodeURIComponent(d)}" style="font-weight:600;text-decoration:none">${esc(d)}</a></td>
      <td>${own}${as.length > own ? ` <span class="muted small">+ ${as.length - own} shared</span>` : ''}</td>
      <td class="${dl.length ? 't-bad' : 'muted'}" style="font-weight:600">${dl.length ? dl.map((a) => esc(a.id)).join(', ') : '—'}</td>
      <td>${dd.length ? `${dd.filter((c) => c.state === 'done').length} / ${dd.length}` : '<span class="muted">—</span>'}</td>
      <td class="${ex ? 't-warn' : 'muted'}" style="font-weight:600">${ex || '—'}</td></tr>`;
  }).join('');

  const scoped = isScoped();
  const todo = scoped ? core.status.filter((s) => s.due_this_period && s.state === 'due')
    .sort((x, y) => (x.due_by < y.due_by ? -1 : x.due_by > y.due_by ? 1 : FREQ_ORDER.indexOf(x.frequency) - FREQ_ORDER.indexOf(y.frequency))) : [];
  const today = shopToday();
  const todoHtml = !scoped ? '' : `<section class="card" aria-labelledby="tdh"><h2 id="tdh">Your to-do</h2>
    ${!scopeDepts().length ? '<p class="err">No departments are assigned to your login yet. Ask an admin to set them on Admin › Logins.</p>' : ''}
    ${down.length ? `<p style="margin:0 0 10px"><b class="t-bad">${down.length} down:</b> ${down.map((a) => `<a href="#/machine/${encodeURIComponent(a.id)}">${esc(a.id)}</a>`).join(', ')}</p>` : ''}
    ${exc.length ? `<p style="margin:0 0 10px"><b class="t-warn">${exc.length} exception${exc.length === 1 ? '' : 's'} to review</b> · <a href="#/exceptions">Review now</a></p>` : ''}
    <h3 style="margin:12px 0 6px;font-size:15px">Checks still open this period (${todo.length})</h3>
    ${todo.slice(0, 40).map((c) => `<a class="list-item" href="#/machine/${encodeURIComponent(c.asset_id)}" style="text-decoration:none;color:inherit">
      ${chip(FREQ[c.frequency], c.due_by <= today ? 'c-acc' : 'c-grey')}<div style="flex:1"><b>${esc(c.asset_id)}</b> · ${esc(c.asset_name)}<div class="small muted">${esc(c.title)}</div></div>
      <span class="small ${c.due_by <= today ? 't-warn' : 'muted'}" style="white-space:nowrap">${c.due_by <= today ? 'Due today' : 'Due by ' + fmtShort(c.due_by)}</span></a>`).join('') || '<p class="muted">Nothing open. All caught up.</p>'}
    ${todo.length > 40 ? `<p class="small muted">+ ${todo.length - 40} more</p>` : ''}
  </section>`;
  const body = `
  <div class="head"><div><h1>${scoped ? 'My departments' : 'Dashboard'}${helpLink('dashboard')}</h1><p class="muted" style="margin:4px 0 0">${fmtDate(shopToday())}${scoped ? ' · ' + esc(scopeDepts().join(', ') || 'none assigned') : ''}</p></div>
    <div class="row"><a class="btn" href="#/exceptions">Exceptions</a><a class="btn" href="#/floor">Tablet check-in</a><a class="btn primary" href="#/map">Shop floor map</a></div></div>
  ${isAdmin() && (outLate.length || outSoon.length || outNoDate.length) ? `<div class="notice"><b>Outside inspections:</b> ${[outLate.length ? `<span class="t-bad" style="font-weight:700">${outLate.length} overdue</span>` : '', outSoon.length ? `${outSoon.length} due within 60 days` : '', outNoDate.length ? `${outNoDate.length} with no due date set` : ''].filter(Boolean).join(' · ')}${isAdmin() ? ` · <a href="#/outside">Open</a>` : ''}</div>` : ''}
  ${todoHtml}
  <section class="grid g4" aria-label="Today at a glance">
    <div class="card tile"><span class="small muted">Machines down</span><span class="n t-bad">${down.length}</span><span class="small muted">${limited.length} more running limited</span></div>
    <div class="card tile"><span class="small muted">Daily checks left today</span><span class="n">${dailyLeft}</span><span class="small muted">of ${dailyDue.length} due today</span></div>
    <div class="card tile"><span class="small muted">Exceptions needing review</span><span class="n t-warn">${exc.length}</span><span class="small muted"><a href="#/exceptions">Review now</a></span></div>
    <div class="card tile"><span class="small muted">Machines with no checklist</span><span class="n">${act.filter((a) => !a.checks.length).length}</span><span class="small muted">of ${act.length} active machines</span></div>
  </section>
  <section class="card" aria-labelledby="pmh"><h2 id="pmh">Checks done this period</h2>
    <div class="grid g5">${byFreq.map((f) => `<div class="stack" style="gap:6px">
      <div class="row" style="justify-content:space-between"><b>${FREQ[f.f]}</b><span class="small muted">${f.done} / ${f.total}</span></div>
      <div class="bar"><div style="width:${f.pct}%"></div></div>
      <span class="tiny muted">${f.total ? (f.f === 'daily' ? 'Today' : fmtShort(f.start) + ' – ' + fmtShort(f.end)) : 'No checklists yet'}</span></div>`).join('')}</div>
  </section>
  <section class="card flush" aria-labelledby="dh"><div style="padding:18px 22px 6px"><h2 id="dh">By department</h2></div>
    <div class="tablewrap"><table><thead><tr><th>Department</th><th>Machines</th><th>Down / limited</th><th>Daily checks today</th><th>Exceptions to review</th></tr></thead><tbody>${deptRows}</tbody></table></div></section>
  <div class="grid g2">
    <section class="card" aria-labelledby="dlh"><h2 id="dlh">Down or limited</h2>
      ${[...down, ...limited].map((a) => `<a class="list-item" href="#/machine/${encodeURIComponent(a.id)}" style="text-decoration:none;color:inherit">
        ${statusChip(a.status)}<div style="flex:1"><b>${esc(a.id)}</b> · ${esc(a.name)}<div class="small muted">${esc(a.department || '')}</div></div></a>`).join('') || '<p class="muted">Everything is running.</p>'}
    </section>
    <section class="card" aria-labelledby="eh"><h2 id="eh">Exceptions needing review</h2>
      ${exc.slice(0, 8).map((x) => `<a class="list-item" href="#/exceptions" style="text-decoration:none;color:inherit">${chip(KIND[x.kind], KIND_CHIP[x.kind])}
        <div style="flex:1"><b>${esc(x.asset_id)}</b> · ${esc(FREQ[x.frequency])} · ${fmtShort(x.period_start)}<div class="small muted">${esc(x.detail || '')}</div></div></a>`).join('') || '<p class="muted">Nothing waiting.</p>'}
      ${exc.length > 8 ? `<p class="small"><a href="#/exceptions">See all ${exc.length}</a></p>` : ''}
    </section>
  </div>
  <section class="card" aria-labelledby="ah"><h2 id="ah">Recent activity</h2>
    ${activity.map((r) => `<div class="list-item small"><span class="muted" style="width:120px;flex-shrink:0">${fmtTime(r.at)}</span><span><b>${esc(r.who)}</b> ${esc(r.what)}</span></div>`).join('') || '<p class="muted">Nothing logged yet.</p>'}
  </section>`;
  app.innerHTML = officeShell('/dash', body, exc.length);
});

// ---------------------------------------------------------------- outside inspections
const REPORT_BUCKET = 'service-reports';
function dayDiff(a, b) {
  const t = (x) => { const [y, m, d] = String(x).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((t(a) - t(b)) / 864e5);
}
function outsideStatus(nextDue) {
  if (!nextDue) return { text: 'No date set', cls: 'c-grey', rank: 1 };
  const n = dayDiff(nextDue, shopToday());
  if (n < 0) return { text: `Overdue ${-n} day${n === -1 ? '' : 's'}`, cls: 'c-bad', rank: 0 };
  if (n <= 60) return { text: n === 0 ? 'Due today' : `Due in ${n} day${n === 1 ? '' : 's'}`, cls: 'c-warn', rank: 2 };
  return { text: 'OK', cls: 'c-ok', rank: 3 };
}
async function openReport(path) {
  const { data, error } = await sb.storage.from(REPORT_BUCKET).createSignedUrl(path, 3600);
  if (error) { toast(errMsg(error), true); return; }
  const w = window.open('about:blank', '_blank');
  if (w) { w.opener = null; w.location.href = data.signedUrl; } else { location.href = data.signedUrl; }
}
function wireReportLinks() {
  $$('[data-report]').forEach((b) => b.addEventListener('click', () => openReport(b.dataset.report)));
}

route('/outside', async () => {
  app.innerHTML = officeShell('/outside', '<div class="loading">Loading…</div>');
  await loadCore();
  const [plans, recs] = await Promise.all([
    q(sb.from('outside_service_plans').select('*').eq('active', true).order('asset_id')),
    q(sb.from('outside_service_records').select('*').order('performed_on', { ascending: false })),
  ]);
  const last = {};
  recs.forEach((r) => { if (!last[r.plan_id]) last[r.plan_id] = r; });
  const rows = plans.map((p) => ({ p, l: last[p.id], st: outsideStatus(p.next_due) }))
    .sort((a, b) => a.st.rank - b.st.rank || String(a.p.next_due || '9').localeCompare(String(b.p.next_due || '9')) || (a.p.asset_id < b.p.asset_id ? -1 : 1));
  const nm = (id) => (core.assetById[id] ? core.assetById[id].name : '');
  const opts = core.assets.filter((a) => a.status !== 'retired').map((a) => `<option value="${esc(a.id)}">${esc(a.id)} · ${esc(a.name)}</option>`).join('');
  app.innerHTML = officeShell('/outside', `
  <div class="head"><div><h1>Outside inspections${helpLink('outside')}</h1><p class="muted" style="margin:4px 0 0">Inspections done by an outside company. Log each visit and attach the vendor's report.</p></div>
    <div class="row"><a class="btn primary" href="#/outside/log">Log a visit</a></div></div>
  <section class="card flush"><div class="tablewrap"><table><thead><tr><th>Machine</th><th>Service</th><th>Vendor</th><th>Last done</th><th>Next due</th><th></th></tr></thead><tbody>
  ${rows.map(({ p, l, st }) => `<tr>
    <td><span class="tag">${esc(p.asset_id)}</span><div class="small muted">${esc(nm(p.asset_id))}</div></td>
    <td>${esc(p.service)}</td>
    <td>${p.vendor ? esc(p.vendor) : '<span class="muted">Not set</span>'}</td>
    <td>${l ? `${fmtDate(l.performed_on)}${l.result === 'fail' ? ' ' + chip('Failed', 'c-bad') : ''}${l.report_path ? `<div><button type="button" class="btn sm" data-report="${esc(l.report_path)}">Open report</button></div>` : '<div class="small muted">No report attached</div>'}` : '<span class="muted">Never logged</span>'}</td>
    <td>${p.next_due ? fmtDate(p.next_due) : '<span class="muted">—</span>'}<div>${chip(st.text, st.cls)}</div></td>
    <td><div class="row" style="gap:8px"><a class="btn sm primary" href="#/outside/log?plan=${p.id}">Log visit</a><a class="btn sm" href="#/outside/plan/${p.id}">Details</a></div></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nothing set up yet.</td></tr>'}
  </tbody></table></div></section>
  <section class="card"><h2>Add an outside service</h2>
    <form id="np" class="row" style="align-items:flex-end">
      <label style="flex:1 1 260px">Machine<select name="asset_id" required><option value="">Choose…</option>${opts}</select></label>
      <label style="flex:1 1 260px">Service<input name="service" required placeholder="e.g. Annual inspection (outside company)"></label>
      <label style="flex:1 1 160px">Vendor<input name="vendor"></label>
      <label style="width:130px">Every (months)<input name="interval_months" type="number" min="1" value="12" required></label>
      <label>Next due<input name="next_due" type="date"></label>
      <button class="btn primary" type="submit">Add</button></form></section>`);
  wireReportLinks();
  $('#np').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = formData(e.target);
    busy($('button', e.target), async () => {
      await q(sb.from('outside_service_plans').insert({ asset_id: f.asset_id, service: f.service, vendor: f.vendor || '', interval_months: Number(f.interval_months) || 12, next_due: f.next_due || null }));
      toast('Added');
      render();
    });
  });
}, { admin: true });

route('/outside/log', async () => {
  app.innerHTML = officeShell('/outside', '<div class="loading">Loading…</div>');
  await loadCore();
  const plans = await q(sb.from('outside_service_plans').select('*').eq('active', true).order('asset_id'));
  const pre = query().get('plan') || '';
  const first = plans.find((p) => p.id === pre);
  const nm = (id) => (core.assetById[id] ? core.assetById[id].name : '');
  app.innerHTML = officeShell('/outside', `
  <div class="head"><div><h1>Log an outside inspection${helpLink('outside')}</h1><p class="muted" style="margin:4px 0 0">One report can cover several machines. Tick each one the visit covered and the report is attached to all of them.</p></div>
    <div class="row"><a class="btn" href="#/outside">Cancel</a></div></div>
  <form id="lf" class="card stack">
    <fieldset class="stack" style="border:0;padding:0;margin:0"><legend style="font-weight:600;font-size:14px;margin-bottom:6px">Machines covered</legend>
    ${plans.map((p) => `<label style="flex-direction:row;align-items:center;gap:10px;font-weight:500"><input type="checkbox" name="plan" value="${p.id}" ${p.id === pre ? 'checked' : ''} style="height:20px;width:20px"><span><b>${esc(p.asset_id)}</b> · ${esc(nm(p.asset_id))} <span class="muted small">· ${esc(p.service)}</span></span></label>`).join('') || '<p class="muted">No outside services set up yet.</p>'}
    </fieldset>
    <div class="grid g3">
      <label>Date of inspection<input type="date" name="performed_on" value="${shopToday()}" max="${shopToday()}" required></label>
      <label>Vendor<input name="vendor" value="${esc(first ? first.vendor : '')}" placeholder="Company that did the inspection"></label>
      <label>Result<select name="result"><option value="pass">Passed</option><option value="fail">Failed / needs repair</option></select></label>
    </div>
    <label>Vendor's report (PDF or photo, up to 25 MB)<input type="file" name="report" accept="application/pdf,image/jpeg,image/png"></label>
    <label>Notes<textarea name="notes" rows="3" placeholder="Anything the report found, repairs needed, certificate numbers…"></textarea></label>
    <label>Recorded by<input name="recorded_by" required value="${esc(profile.display_name)}"></label>
    <p class="small muted" style="margin:0">Saving a passed inspection sets the next due date automatically. A failed inspection keeps the current due date until a passing one is logged.</p>
    <div class="row"><button class="btn primary big" type="submit">Save</button></div>
  </form>`);
  $('#lf').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const f = formData(form);
    const ids = $$('input[name="plan"]:checked', form).map((x) => x.value);
    if (!ids.length) { toast('Tick at least one machine', true); return; }
    const file = form.report.files[0];
    if (file && file.size > 25 * 1024 * 1024) { toast('That file is over 25 MB', true); return; }
    busy($('button[type="submit"]', form), async () => {
      let path = null, fname = null;
      if (file) {
        fname = file.name;
        const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80);
        path = `${f.performed_on.slice(0, 4)}/${crypto.randomUUID()}-${safe}`;
        const { error } = await sb.storage.from(REPORT_BUCKET).upload(path, file, { contentType: file.type || undefined, upsert: false });
        if (error) throw error;
      }
      await q(sb.from('outside_service_records').insert(ids.map((id) => ({ plan_id: id, performed_on: f.performed_on, vendor: f.vendor || '', report_path: path, report_name: fname, result: f.result, notes: f.notes || '', recorded_by: f.recorded_by }))));
      toast(`Saved for ${ids.length} machine${ids.length > 1 ? 's' : ''}`);
      location.hash = '#/outside';
    });
  });
}, { admin: true });

route('/outside/plan/([0-9a-f-]{36})', async (pid) => {
  app.innerHTML = officeShell('/outside', '<div class="loading">Loading…</div>');
  await loadCore();
  const [p] = await q(sb.from('outside_service_plans').select('*').eq('id', pid));
  if (!p) { app.innerHTML = officeShell('/outside', '<div class="err">Not found.</div>'); return; }
  const recs = await q(sb.from('outside_service_records').select('*').eq('plan_id', pid).order('performed_on', { ascending: false }));
  const a = core.assetById[p.asset_id];
  const st = outsideStatus(p.next_due);
  app.innerHTML = officeShell('/outside', `
  <div class="head"><div><h1>${esc(p.asset_id)} · ${esc(p.service)}</h1><p class="muted" style="margin:4px 0 0">${esc(a ? a.name : '')} ${chip(st.text, st.cls)}</p></div>
    <div class="row"><a class="btn" href="#/outside">Back</a><a class="btn primary" href="#/outside/log?plan=${p.id}">Log visit</a></div></div>
  <form id="pf" class="card stack">
    <div class="grid g3">
      <label>Vendor<input name="vendor" value="${esc(p.vendor)}"></label>
      <label>Every (months)<input name="interval_months" type="number" min="1" value="${p.interval_months}" required></label>
      <label>Next due<input name="next_due" type="date" value="${esc(p.next_due || '')}"></label>
    </div>
    <label>Notes<textarea name="notes" rows="2">${esc(p.notes)}</textarea></label>
    <label style="flex-direction:row;align-items:center;gap:10px;font-weight:500"><input type="checkbox" name="active" ${p.active ? 'checked' : ''} style="height:20px;width:20px">Active (untick if this service is no longer needed)</label>
    <div class="row"><button class="btn primary" type="submit">Save changes</button></div>
  </form>
  <section class="card flush"><div style="padding:18px 22px 6px"><h2>History</h2></div><div class="tablewrap"><table><thead><tr><th>Date</th><th>Vendor</th><th>Result</th><th>Report</th><th>Notes</th><th>Logged by</th></tr></thead><tbody>
  ${recs.map((r) => `<tr><td>${fmtDate(r.performed_on)}</td><td>${esc(r.vendor)}</td><td>${chip(r.result === 'fail' ? 'Failed' : 'Passed', r.result === 'fail' ? 'c-bad' : 'c-ok')}</td>
    <td>${r.report_path ? `<button type="button" class="btn sm" data-report="${esc(r.report_path)}">Open ${esc(r.report_name || 'report')}</button>` : '<span class="muted">None</span>'}</td>
    <td class="small">${esc(r.notes)}</td><td class="small">${esc(r.recorded_by)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No visits logged yet.</td></tr>'}
  </tbody></table></div></section>`);
  wireReportLinks();
  $('#pf').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = formData(e.target);
    busy($('button', e.target), async () => {
      await q(sb.from('outside_service_plans').update({ vendor: f.vendor || '', interval_months: Number(f.interval_months) || 12, next_due: f.next_due || null, notes: f.notes || '', active: e.target.active.checked }).eq('id', pid));
      toast('Saved');
      render();
    });
  });
}, { admin: true });

// ---------------------------------------------------------------- departments
route('/departments', async () => {
  app.innerHTML = officeShell('/departments', '<div class="loading">Loading…</div>');
  await loadCore();
  const exc = (await q(sb.from('v_exceptions').select('department,review_status,asset_id,checklist_id').eq('review_status', 'needs_review'))).filter((x) => canSee(x.asset_id, x.checklist_id));
  const cards = core.depts.map((d) => {
    const as = deptAssets(d);
    const own = as.filter((a) => a.department === d);
    const sharedIn = as.filter((a) => a.department !== d);
    const bad = as.filter((a) => a.status !== 'running');
    const dd = as.map((a) => a.checks.find((c) => c.frequency === 'daily' && c.due_this_period)).filter(Boolean);
    const done = dd.filter((c) => c.state === 'done').length;
    return `<section class="card stack" style="gap:12px">
      <div class="row" style="justify-content:space-between;align-items:flex-start"><div><h2 style="margin:0">${esc(d)}</h2>
        <span class="small muted">${own.length} machines${sharedIn.length ? ` · ${sharedIn.length} shared from other departments` : ''}</span></div>
        ${bad.length ? chip(bad.length + ' down / limited', 'c-bad') : as.length ? chip('All running', 'c-ok') : ''}</div>
      <div class="stack" style="gap:6px"><div class="row small" style="justify-content:space-between"><span class="muted">Daily checks today</span><b>${dd.length ? done + ' / ' + dd.length : '—'}</b></div>
        <div class="bar"><div style="width:${dd.length ? Math.round(done / dd.length * 100) : 0}%"></div></div></div>
      <div class="small"><span class="muted">Exceptions to review:</span> <b>${exc.filter((x) => x.department === d).length}</b></div>
      ${sharedIn.length ? `<div class="small muted">Shared: ${sharedIn.map((a) => esc(a.name)).join(', ')}</div>` : ''}
      <a href="#/machines?dept=${encodeURIComponent(d)}" style="font-weight:600;text-decoration:none">View machines →</a></section>`;
  }).join('');
  app.innerHTML = officeShell('/departments', `<div class="head"><div><h1>Departments${helpLink('machines')}</h1><p class="muted" style="margin:4px 0 0">Shared machines show under every department that uses them but are checked once.</p></div></div>
    <div class="grid g3">${cards}</div>`, exc.length);
});

// ---------------------------------------------------------------- machines
route('/machines', async () => {
  app.innerHTML = officeShell('/machines', '<div class="loading">Loading…</div>');
  await loadCore();
  const qs = query();
  const dept = qs.get('dept') || '';
  const st = qs.get('status') || '';
  const text = (qs.get('q') || '').toLowerCase();
  const act = activeAssets();
  const counts = { running: 0, limited: 0, down: 0 };
  act.forEach((a) => { counts[a.status] = (counts[a.status] || 0) + 1; });
  const match = (a) => (!st || a.status === st || (st === 'nochecklist' && !a.checks.length))
    && (!text || [a.id, a.name, a.model, a.serial, a.manufacturer, a.cpa_id].join(' ').toLowerCase().includes(text));
  const inactiveView = st === 'retired';
  const groups = (dept ? [dept] : core.depts).map((d) => {
    const rows = (inactiveView ? core.assets.filter((a) => a.status === 'retired' && a.department === d) : dept ? deptAssets(d) : act.filter((a) => a.department === d)).filter(match);
    if (!rows.length) return '';
    return `<section class="card flush"><div class="row" style="padding:14px 20px;background:#F9F9F7;justify-content:space-between">
      <h2 style="font-size:18px">${esc(d)}</h2><span class="small muted">${rows.length} machines</span></div>
      <div class="tablewrap"><table><thead><tr><th>Tag</th><th>Machine</th><th>Status</th><th>Today's daily</th><th>Other checks</th></tr></thead><tbody>
      ${rows.map((a) => {
        const ds = dailyState(a);
        const other = a.checks.filter((c) => c.frequency !== 'daily');
        const due = other.filter((c) => c.state === 'due');
        return `<tr><td class="tag"><a href="#/machine/${encodeURIComponent(a.id)}" style="text-decoration:none">${esc(a.id)}</a></td>
        <td><div style="font-weight:600">${esc(a.name)}${clipIcon(a)}</div><div class="tiny muted">${esc([a.manufacturer, a.model].filter(Boolean).join(' · '))}</div>
          ${a.department !== d ? `<div style="margin-top:4px">${chip('Shared', 'c-info')} <span class="tiny muted">owned by ${esc(a.department)}</span></div>` : a.shared.length ? `<div class="tiny muted" style="margin-top:4px">Also used by ${esc(a.shared.join(', '))}</div>` : ''}</td>
        <td>${statusChip(a.status)}</td>
        <td class="${ds.cls}" style="font-weight:600">${inactiveView ? '—' : esc(ds.text)}</td>
        <td>${inactiveView ? '<span class="muted">Inactive – no checks due</span>' : other.length ? (due.length ? `<span class="t-warn" style="font-weight:600">${due.map((c) => FREQ[c.frequency]).join(', ')} due</span>` : '<span class="t-ok">Up to date</span>') : '<span class="muted">None set up</span>'}</td></tr>`;
      }).join('')}</tbody></table></div></section>`;
  }).join('');
  const body = `<div class="head"><div><h1>Machines${helpLink('machines')}</h1><p class="muted" style="margin:4px 0 0">${act.length} machines · ${counts.running} running · ${counts.limited} limited · ${counts.down} down · <span class="clipwrap" style="margin:0">${CLIP}</span> manual uploaded</p></div>
    ${isAdmin() ? '<a class="btn primary" href="#/admin/asset/new">+ Add machine</a>' : ''}</div>
  <form id="mf" class="row">
    <label class="sr" for="mq">Search</label><input id="mq" name="q" type="search" placeholder="Search tag, name, model or serial" value="${esc(qs.get('q') || '')}" style="flex:1 1 260px;max-width:380px">
    <label class="sr" for="md">Department</label><select id="md" name="dept"><option value="">All departments</option>${core.depts.map((d) => `<option ${d === dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
    <label class="sr" for="ms">Status</label><select id="ms" name="status"><option value="">Any status</option>${['running', 'limited', 'down', 'retired'].map((s) => `<option value="${s}" ${s === st ? 'selected' : ''}>${STATUS[s]}</option>`).join('')}<option value="nochecklist" ${st === 'nochecklist' ? 'selected' : ''}>No checklist yet</option></select>
    <button class="btn" type="submit">Filter</button></form>
  ${groups || '<p class="muted">No machines match.</p>'}`;
  app.innerHTML = officeShell('/machines', body, await exceptionBadge());
  $('#mf').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = formData(e.target);
    const p = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
    location.hash = '#/machines' + (p.toString() ? '?' + p : '');
  });
  ['#md', '#ms'].forEach((s) => $(s).addEventListener('change', () => $('#mf').requestSubmit()));
});

// ---------------------------------------------------------------- machine detail (office)
route('/machine/([^/?]+)', async (id) => {
  app.innerHTML = officeShell('/machines', '<div class="loading">Loading…</div>');
  await loadCore();
  const a = core.assetById[id];
  if (!a) { app.innerHTML = officeShell('/machines', `<div class="err">${isScoped() ? `${esc(id)} isn't in your departments.` : `No machine with tag ${esc(id)}.`}</div>`); return; }
  let [allCl, insp, skips, probs, chg, logs, corr, revs, mans] = await Promise.all([
    q(sb.from('checklists').select('*, checklist_items(count)').eq('asset_id', id).order('created_at')),
    q(sb.from('inspections').select('*').eq('asset_id', id).order('performed_at', { ascending: false }).limit(60)),
    q(sb.from('skips').select('*').eq('asset_id', id).order('created_at', { ascending: false }).limit(60)),
    q(sb.from('problems').select('*').eq('asset_id', id).order('created_at', { ascending: false }).limit(60)),
    q(sb.from('status_changes').select('*').eq('asset_id', id).order('created_at', { ascending: false }).limit(60)),
    q(sb.from('maintenance_logs').select('*').eq('asset_id', id).order('created_at', { ascending: false }).limit(60)),
    q(sb.from('corrections').select('*').eq('asset_id', id).order('created_at', { ascending: false })),
    q(sb.from('checklist_revisions').select('checklist_id,revision,change_note,approved_by,effective_date,created_at').order('revision', { ascending: false })),
    Promise.all([q(sb.from('asset_manuals').select('*').eq('asset_id', id)), q(sb.from('asset_manual_links').select('manual:asset_manuals(*)').eq('asset_id', id))]).then(([own, lk]) => [...own, ...lk.map((x) => ({ ...x.manual, sharedFrom: x.manual.asset_id }))].sort((x, y) => (x.doc_type + x.title).localeCompare(y.doc_type + y.title))),
  ]);
  if (a.scope === 'maint') {
    allCl = allCl.filter((c) => maintCl.has(c.id));
    insp = insp.filter((r) => maintCl.has(r.checklist_id));
    skips = skips.filter((r) => maintCl.has(r.checklist_id));
  }
  // Mileage log: odometer readings entered on the pre-trip ("Odometer reading", unit mi), oldest first.
  const miles = [];
  if (allCl.some((c) => c.frequency === 'daily') && id.startsWith('FUSE-VEH-')) {
    const rows = await q(sb.from('inspections').select('performed_at,performed_by,answers').eq('asset_id', id).order('performed_at'));
    rows.forEach((r) => (r.answers || []).forEach((x) => { if (/odometer/i.test(x.prompt || '') && x.value != null) miles.push({ at: r.performed_at, by: r.performed_by, odo: Number(x.value) }); }));
    miles.forEach((m, i) => { m.diff = i ? m.odo - miles[i - 1].odo : null; });
  }
  const corrFor = (type, rid) => corr.filter((c) => c.target_type === type && c.target_id === rid);
  const corrHtml = (type, rid) => corrFor(type, rid).map((c) => `<div class="small" style="margin-top:6px;padding:8px 10px;background:var(--warn-bg);border-radius:6px"><b>Correction</b> by ${esc(c.corrected_by)}, ${fmtTime(c.created_at)}: ${esc(c.reason)}</div>`).join('');
  const corrBtn = (type, rid) => isAdmin() ? `<button type="button" class="btn sm" data-correct="${type}:${rid}">Add correction</button>` : '';
  const hist = [
    ...insp.map((r) => ({ at: r.performed_at, html: `${chip(FREQ[r.frequency] + ' check', r.result === 'fail' ? 'c-info' : 'c-ok')} <b>${r.result === 'fail' ? 'Done – item failed' : 'Done – all passed'}</b> · Rev ${r.revision}
      <details style="margin-top:6px"><summary class="small">${r.answers.length} item${r.answers.length === 1 ? '' : 's'} · show answers</summary><table style="margin-top:6px"><tbody>${r.answers.map((x) => `<tr><td style="width:36px">${x.seq}</td><td>${esc(x.prompt)}${x.note ? `<div class="small t-bad">${esc(x.note)}</div>` : ''}${photoSlot(photosOf(x))}</td><td style="width:60px;font-weight:700" class="${x.answer === 'no' ? 't-bad' : 't-ok'}">${x.response ? (x.response === 'no' ? 'No' : x.response === 'na' ? 'N/A' : 'Yes') : x.value != null ? esc(x.value) : (x.answer === 'no' ? 'No' : 'Yes')}</td></tr>`).join('')}</tbody></table>${r.notes ? `<p class="small">Notes: ${esc(r.notes)}</p>` : ''}</details>${corrHtml('inspection', r.id)}`, who: r.performed_by, type: 'inspection', id: r.id })),
    ...skips.map((r) => ({ at: r.created_at, html: `${chip(FREQ[r.frequency] + ' check skipped', 'c-warn')} <b>${esc(SKIP_REASONS[r.reason])}</b><div class="small muted">${esc(r.note)}${r.makeup ? ' · make-up: ' + esc(r.makeup) : ''}</div>${corrHtml('skip', r.id)}`, who: r.reported_by, type: 'skip', id: r.id })),
    ...probs.map((r) => ({ at: r.created_at, html: `${chip('Problem', 'c-bad')} <b>${esc(r.category)}</b>${r.loto ? ' · LOTO applied' : ''}<div class="small">${esc(r.description)}</div>${corrHtml('problem', r.id)}`, who: r.reported_by, type: 'problem', id: r.id })),
    ...chg.map((r) => ({ at: r.created_at, html: `${chip('Status', 'c-grey')} ${esc(STATUS[r.old_status] || r.old_status || '—')} → <b>${esc(STATUS[r.new_status] || r.new_status)}</b>${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ''}${corrHtml('status_change', r.id)}`, who: r.changed_by, type: 'status_change', id: r.id })),
    ...logs.map((r) => ({ at: r.created_at, html: `${chip(LOG_KIND[r.kind], 'c-grey')} <b>${esc(r.title)}</b> <span class="small muted">· done ${fmtDate(r.done_on)}${r.odometer != null ? ` · ${Number(r.odometer).toLocaleString()} mi` : ''}</span>${r.notes ? `<div class="small">${esc(r.notes)}</div>` : ''}${corrHtml('maintenance_log', r.id)}`, who: r.done_by, type: 'maintenance_log', id: r.id })),
  ].sort((x, y) => (x.at < y.at ? 1 : -1));

  const link = machineLink(id);
  const yn = (v) => (v === true ? 'Yes' : v === false ? 'No' : '—');
  const body = `
  <nav aria-label="Breadcrumb" class="small" style="font-weight:600"><a href="#/machines?dept=${encodeURIComponent(a.department || '')}" style="text-decoration:none">${esc(a.department || 'Machines')}</a> / ${esc(a.id)}</nav>
  <div class="head"><div class="stack" style="gap:6px"><div class="row"><h1>${esc(a.id)} · ${esc(a.name)}${clipIcon(a)}${helpLink('machines')}</h1>${statusChip(a.status)}</div>
    <span class="muted">${esc([a.department ? a.department + ' department' : '', a.manufacturer, a.model, a.serial ? 'Serial ' + a.serial : ''].filter(Boolean).join(' · '))}</span></div>
    <div class="row">${isAdmin() ? `<a class="btn" href="#/admin/asset/${encodeURIComponent(id)}">Edit machine</a>` : ''}<a class="btn primary" href="#/m/${encodeURIComponent(id)}">Open on shop floor</a></div></div>
  ${a.needs_review ? `<div class="notice small"><b>Needs review:</b> ${esc(a.notes || 'Some details are missing.')}</div>` : ''}

  <section class="card flush" aria-labelledby="clh"><div class="row" style="justify-content:space-between;padding:18px 22px 6px"><h2 id="clh" style="margin:0">Checklists</h2>
    ${isAdmin() ? `<a class="btn sm" href="#/admin/checklist/new?asset=${encodeURIComponent(id)}">+ Add checklist</a>` : ''}</div>
    ${allCl.length ? `<div class="tablewrap"><table><thead><tr><th>Frequency</th><th>Checklist</th><th>Revision</th><th>This period</th><th>Last done</th>${isAdmin() ? '<th></th>' : ''}</tr></thead><tbody>
    ${allCl.sort((x, y) => FREQ_ORDER.indexOf(x.frequency) - FREQ_ORDER.indexOf(y.frequency)).map((c) => {
      const s = a.checks.find((x) => x.checklist_id === c.id);
      const rv = revs.filter((r) => r.checklist_id === c.id);
      return `<tr><td style="font-weight:700">${FREQ[c.frequency]}</td>
      <td><div style="font-weight:600">${esc(c.title)}</div><div class="tiny muted">${esc(c.doc_id)} · ${c.checklist_items[0] ? c.checklist_items[0].count : 0} items${c.active ? '' : ' · <b>inactive</b>'}</div></td>
      <td>Rev ${c.revision} · ${fmtShort(c.effective_date)}<div class="tiny">${c.approved_by ? 'Approved by ' + esc(c.approved_by) : '<span class="t-bad" style="font-weight:600">Not approved</span>'}</div>
        ${rv.length > 1 ? `<details class="tiny"><summary>History</summary>${rv.map((r) => `<div>Rev ${r.revision} · ${fmtShort(r.effective_date)} · ${esc(r.change_note)}</div>`).join('')}</details>` : ''}</td>
      <td>${s ? checkStateChip(s) : chip('Inactive', 'c-grey')}</td>
      <td class="small">${s && s.last_done_at ? `${fmtTime(s.last_done_at)}<div class="muted">${esc(s.last_done_by)}</div>` : '<span class="muted">Never</span>'}</td>
      ${isAdmin() ? `<td><a class="btn sm" href="#/admin/checklist/${c.id}">Edit</a></td>` : ''}</tr>`;
    }).join('')}</tbody></table></div>` : '<p class="muted" style="padding:0 22px 18px">No checklists yet.</p>'}
  </section>

  ${id.startsWith('FUSE-VEH-') ? `<section class="card flush" aria-labelledby="mlh"><div class="row" style="justify-content:space-between;padding:18px 22px 6px"><h2 id="mlh" style="margin:0">Mileage and service</h2>
    ${miles.length ? '<button type="button" class="btn sm" id="milecsv">Download CSV</button>' : ''}</div>
    ${(() => {
      const last = (k) => logs.filter((r) => r.kind === k).sort((x, y) => (x.done_on < y.done_on ? 1 : x.done_on > y.done_on ? -1 : x.created_at < y.created_at ? 1 : -1))[0];
      const latest = miles.length ? miles[miles.length - 1].odo : null;
      const line = (k, label) => { const r = last(k); return `<div><span class="muted">${label}:</span> <b>${r ? fmtDate(r.done_on) : 'None logged'}</b>${r && r.odometer != null ? ` at ${Number(r.odometer).toLocaleString()} mi${latest != null && latest >= r.odometer ? ` · ${(latest - r.odometer).toLocaleString()} mi since` : ''}` : ''}${r ? ` · ${esc(r.title)}` : ''}</div>`; };
      return `<div class="small stack" style="gap:4px;padding:0 22px 8px">${line('oil_change', 'Last oil change')}${line('tires', 'Last tire work')}${line('vehicle_other', 'Last other service')}</div>`;
    })()}
    ${miles.length ? `<p class="small muted" style="padding:0 22px">Latest odometer: <b>${miles[miles.length - 1].odo.toLocaleString()} mi</b> · ${miles.length} reading${miles.length === 1 ? '' : 's'} from the pre-trip check</p>
    <div class="tablewrap" style="max-height:360px;overflow:auto"><table><thead><tr><th>Date</th><th>Driver</th><th>Odometer (mi)</th><th>Miles since last</th></tr></thead><tbody>
    ${miles.slice().reverse().map((m) => `<tr><td>${fmtTime(m.at)}</td><td>${esc(m.by)}</td><td>${m.odo.toLocaleString()}</td><td class="${m.diff != null && m.diff < 0 ? 't-bad' : ''}">${m.diff == null ? '—' : m.diff < 0 ? 'Lower than last reading – check' : m.diff.toLocaleString()}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="muted" style="padding:0 22px 18px">No odometer readings yet. They come from the pre-trip check.</p>'}</section>` : ''}
  <section class="card flush" aria-labelledby="mnh"><div class="row" style="justify-content:space-between;padding:18px 22px 6px"><h2 id="mnh" style="margin:0">Manuals</h2>
    ${isAdmin() ? '<button type="button" class="btn sm" id="addman">+ Add manual</button>' : ''}</div>
    ${isAdmin() ? `<form id="manf" hidden class="row" style="padding:6px 22px 14px;gap:10px;align-items:flex-end"><label style="flex:1 1 220px">Title<input name="title" required></label>
      <label>Type<select name="doc_type">${['operator', 'maintenance', 'service', 'parts', 'safety', 'electrical', 'programming', 'other'].map((t) => `<option>${t}</option>`).join('')}</select></label>
      <label>Manual no.<input name="manual_no"></label><label>PDF (max 50 MB)<input name="file" type="file" accept="application/pdf"></label>
      <button class="btn primary" type="submit">Save manual</button></form>` : ''}
    <div id="sharebox" hidden class="card stack" style="margin:6px 22px 14px"></div>
    <div id="editbox" hidden class="card stack" style="margin:6px 22px 14px"></div>
    ${mans.length ? `<div class="tablewrap"><table><thead><tr><th>Manual</th><th>Type</th><th>Status</th><th></th></tr></thead><tbody>${mans.map((m) => `<tr><td><div style="font-weight:600">${esc(m.title)}${m.sharedFrom ? ' ' + chip('Shared from ' + m.sharedFrom, 'c-info') : ''}</div><div class="tiny muted">${esc([m.manual_no, m.notes].filter(Boolean).join(' · '))}</div></td>
      <td class="small">${esc(m.doc_type)}</td><td>${m.storage_path ? chip('PDF on file', 'c-ok') : chip(({ on_file: 'Paper/other copy on file', link_found: 'Link found', purchase_needed: 'Purchase needed', request_from_oem: 'Request from maker', need_make_model: 'Need make/model', not_searched: 'Not searched' })[m.status] || m.status, 'c-grey')}</td>
      <td><div class="row" style="gap:8px">${m.storage_path ? `<button type="button" class="btn sm" data-open="${esc(m.storage_path)}">Open PDF</button>` : /^https?:\/\//.test(m.url || '') ? `<a class="btn sm" href="${esc(m.url)}" target="_blank" rel="noopener">Open link</a>` : ''}
        ${isAdmin() && !m.sharedFrom ? `<button type="button" class="btn sm" data-share="${esc(m.id)}">Share with machines…</button>` : ''}
        ${isAdmin() ? `<label class="btn sm" style="cursor:pointer">${m.storage_path ? 'Replace PDF' : 'Upload PDF'}<input type="file" accept="application/pdf" data-up="${esc(m.id)}" hidden></label>` : ''}
        ${isAdmin() && !m.sharedFrom ? `<button type="button" class="btn sm" data-edit="${esc(m.id)}">Edit</button><button type="button" class="btn sm danger" data-delman="${esc(m.id)}">Delete</button>` : ''}</div></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="padding:0 22px 18px">No manuals listed yet.</p>'}
  </section>

  <div class="grid" style="grid-template-columns:minmax(0,2fr) minmax(0,1fr);align-items:start">
    <section class="card" aria-labelledby="hh"><div class="row" style="justify-content:space-between;margin-bottom:8px"><h2 id="hh" style="margin:0">History</h2>
      <button type="button" class="btn sm" id="exp">Export CSV</button></div>
      ${hist.map((h) => `<div class="list-item"><span class="small muted" style="width:110px;flex-shrink:0">${fmtTime(h.at)}</span>
        <div style="flex:1;min-width:0">${h.html}<div class="tiny muted" style="margin-top:4px">by ${esc(h.who)}</div>
        <div data-corr-slot="${h.type}:${h.id}"></div></div>${corrBtn(h.type, h.id)}</div>`).join('') || '<p class="muted">Nothing logged yet.</p>'}
    </section>
    <div class="stack" style="gap:16px">
      <section class="card stack" aria-labelledby="sth"><h2 id="sth" style="margin:0">Change status</h2>
        <form id="stf" class="stack">
          <label>New status<select name="status">${['running', 'limited', 'down'].concat(isAdmin() ? ['retired'] : []).map((s) => `<option value="${s}" ${s === a.status ? 'selected' : ''}>${STATUS[s]}</option>`).join('')}</select></label>
          <label>Note<input name="note" placeholder="Why?"></label>
          <label>Your name<input name="by" required value="${esc(profile.display_name)}"></label>
          <button class="btn dark" type="submit">Save status</button></form></section>
      <section class="card stack" aria-labelledby="lgh"><h2 id="lgh" style="margin:0">Log maintenance</h2>
        <form id="lgf" class="stack">
          <label>Type<select name="kind" id="lgkind">${logKindsFor(id).map((k) => `<option value="${k}">${LOG_KIND[k]}</option>`).join('')}</select></label>
          <label>What was done<input name="title" id="lgtitle" required></label>
          ${isVeh(id) ? '<label>Odometer (mi, required)<input name="odometer" id="lgodo" type="number" min="0" step="1" inputmode="numeric"></label>' : ''}
          <label>Details<textarea name="notes" rows="3"></textarea></label>
          <div class="grid g2" style="gap:10px"><label>Done by<input name="done_by" required value="${esc(profile.display_name)}"></label><label>Date<input name="done_on" type="date" value="${shopToday()}" max="${shopToday()}" required></label></div>
          <button class="btn dark" type="submit">Add to history</button></form></section>
      <section class="card stack small" aria-labelledby="dth"><h2 id="dth" style="margin:0">Details</h2>
        ${[['Fuse ID', a.id], ['CPA ID', a.cpa_id], ['Type', a.asset_type], ['Owner department', a.department], ['Also used by', a.shared.join(', ') || 'None'], ['Location', a.location], ['Parent', a.parent_id], ['Criticality', a.criticality], ['OSHA regulated', yn(a.osha)], ['Lockout/tagout', yn(a.loto)], ['Certification', yn(a.cert_required)], ['In service', a.in_service]]
          .map(([k, v]) => `<div class="row" style="justify-content:space-between;gap:10px"><span class="muted">${k}</span><b style="text-align:right">${esc(v || '—')}</b></div>`).join('')}
        ${a.notes && !a.needs_review ? `<p class="muted" style="margin:0">${esc(a.notes)}</p>` : ''}</section>
      <section class="card stack" aria-labelledby="lkh"><h2 id="lkh" style="margin:0">Shop-floor link</h2>
        <p class="small muted" style="margin:0">Opens this machine on any tablet. The QR code is optional: typing the tag or picking the machine on the tablet works too.</p>
        <div class="row" style="align-items:flex-start;flex-wrap:nowrap"><div style="width:110px;flex-shrink:0">${qrSvg(link, 3)}</div>
          <div class="stack" style="gap:8px;min-width:0"><span class="tiny" style="word-break:break-all;font-weight:600">${esc(link)}</span>
          <div class="row" style="gap:8px"><button class="btn sm" type="button" id="cpy">Copy link</button><button class="btn sm" type="button" id="prt">Print label</button></div></div></div></section>
    </div>
  </div>`;
  app.innerHTML = officeShell('/machines', body, await exceptionBadge()); wirePhotos();

  const uploadManual = async (manualId, file) => {
    if (file.size > 50 * 1024 * 1024) throw new Error('That file is over 50 MB');
    const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80);
    const path = `${id}/${manualId}-${safe}`;
    const { error } = await sb.storage.from(MANUAL_BUCKET).upload(path, file, { contentType: 'application/pdf', upsert: true });
    if (error) throw error;
    await q(sb.from('asset_manuals').update({ storage_path: path, status: 'on_file', source: 'fuse_file', updated_at: new Date().toISOString() }).eq('id', manualId));
  };
  if ($('#milecsv')) $('#milecsv').addEventListener('click', () => csvDownload(`${id}-mileage.csv`, [['Date', 'Driver', 'Odometer (mi)', 'Miles since last'], ...miles.map((m) => [m.at, m.by, m.odo, m.diff == null ? '' : m.diff])]));
  $$('[data-open]').forEach((b) => b.addEventListener('click', async () => {
    const { data, error } = await sb.storage.from(MANUAL_BUCKET).createSignedUrl(b.dataset.open, 3600);
    if (error) { toast(errMsg(error), true); return; }
    const w = window.open('about:blank', '_blank');
    if (w) { w.opener = null; w.location.href = data.signedUrl; } else { location.href = data.signedUrl; }
  }));
  $$('[data-share]').forEach((b) => b.addEventListener('click', async () => {
    const m = mans.find((x) => x.id === b.dataset.share);
    const cur = new Set((await q(sb.from('asset_manual_links').select('asset_id').eq('manual_id', m.id))).map((r) => r.asset_id));
    const sameModel = (x) => a.model && x.model === a.model && x.manufacturer === a.manufacturer;
    const list = core.assets.filter((x) => x.id !== id).sort((x, y) => (sameModel(y) - sameModel(x)) || x.id.localeCompare(y.id));
    const box = $('#sharebox'); box.hidden = false;
    box.innerHTML = `<div class="row" style="justify-content:space-between"><b>Machines that also use: ${esc(m.title)}</b><span class="small muted">One PDF is kept; these machines will show it too.</span></div>
      <div class="row"><button type="button" class="btn sm" id="shsame">Tick all ${esc([a.manufacturer, a.model].filter(Boolean).join(' '))} machines</button><button type="button" class="btn sm" id="shnone">Clear</button></div>
      <div style="max-height:260px;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:6px">${list.map((x) => `<label style="flex-direction:row;align-items:center;gap:8px;font-weight:500"><input type="checkbox" data-sh="${esc(x.id)}" ${cur.has(x.id) ? 'checked' : ''} style="width:20px;height:20px"> <span>${esc(x.id.replace(/^FUSE-/, ''))} · ${esc(x.name)}</span></label>`).join('')}</div>
      <div class="row"><button type="button" class="btn primary" id="shsave">Save</button><button type="button" class="btn" id="shcancel">Cancel</button></div>`;
    $('#shsame', box).addEventListener('click', () => list.filter(sameModel).forEach((x) => { box.querySelector(`[data-sh="${CSS.escape(x.id)}"]`).checked = true; }));
    $('#shnone', box).addEventListener('click', () => $$('[data-sh]', box).forEach((c) => { c.checked = false; }));
    $('#shcancel', box).addEventListener('click', () => { box.hidden = true; });
    $('#shsave', box).addEventListener('click', (ev) => busy(ev.target, async () => {
      const ids = $$('[data-sh]', box).filter((c) => c.checked).map((c) => c.dataset.sh);
      await q(sb.from('asset_manual_links').delete().eq('manual_id', m.id));
      if (ids.length) await q(sb.from('asset_manual_links').insert(ids.map((aid) => ({ manual_id: m.id, asset_id: aid }))));
      toast(`Shared with ${ids.length} machine${ids.length === 1 ? '' : 's'}`); render();
    }));
  }));
  const DOC_TYPES = ['operator', 'maintenance', 'service', 'parts', 'safety', 'electrical', 'programming', 'other'];
  const MAN_STATUS = { on_file: 'Paper/other copy on file', link_found: 'Link found', purchase_needed: 'Purchase needed', request_from_oem: 'Request from maker', need_make_model: 'Need make/model', not_searched: 'Not searched' };
  $$('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    const m = mans.find((x) => x.id === b.dataset.edit);
    const box = $('#editbox'); box.hidden = false;
    const types = DOC_TYPES.includes(m.doc_type) ? DOC_TYPES : DOC_TYPES.concat(m.doc_type ? [m.doc_type] : []);
    box.innerHTML = `<form id="edf" class="stack"><b>Edit manual</b>
      <div class="row" style="gap:10px;align-items:flex-end"><label style="flex:1 1 260px">Title<input name="title" required value="${esc(m.title)}"></label>
        <label>Type<select name="doc_type">${types.map((t) => `<option ${t === m.doc_type ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
        <label>Manual no.<input name="manual_no" value="${esc(m.manual_no || '')}"></label></div>
      <div class="row" style="gap:10px;align-items:flex-end"><label style="flex:1 1 260px">Link (optional)<input name="url" value="${esc(m.url || '')}" placeholder="https://"></label>
        ${m.storage_path ? '' : `<label>Status<select name="status">${Object.entries(MAN_STATUS).map(([k, v]) => `<option value="${k}" ${k === m.status ? 'selected' : ''}>${v}</option>`).join('')}</select></label>`}</div>
      <label>Notes<textarea name="notes" rows="2">${esc(m.notes || '')}</textarea></label>
      <div class="row"><button class="btn primary" type="submit">Save changes</button><button type="button" class="btn" id="edcancel">Cancel</button></div></form>`;
    box.scrollIntoView({ block: 'nearest' });
    $('#edcancel', box).addEventListener('click', () => { box.hidden = true; });
    $('#edf', box).addEventListener('submit', (e) => {
      e.preventDefault(); const f = formData(e.target);
      const upd = { title: f.title.trim(), doc_type: f.doc_type, manual_no: (f.manual_no || '').trim(), url: (f.url || '').trim(), notes: f.notes || '', updated_at: new Date().toISOString() };
      if (f.status) upd.status = f.status;
      busy($('button[type="submit"]', e.target), async () => { await q(sb.from('asset_manuals').update(upd).eq('id', m.id)); toast('Manual updated'); render(); });
    });
  }));
  $$('[data-delman]').forEach((b) => b.addEventListener('click', () => {
    const m = mans.find((x) => x.id === b.dataset.delman);
    if (!confirm(`Delete "${m.title}"?${m.storage_path ? ' The uploaded PDF will be deleted too.' : ''}\n\nIf this manual is shared with other machines, it is removed from them as well. This cannot be undone.`)) return;
    busy(b, async () => {
      if (m.storage_path) { const { error } = await sb.storage.from(MANUAL_BUCKET).remove([m.storage_path]); if (error) throw error; }
      await q(sb.from('asset_manual_links').delete().eq('manual_id', m.id));
      await q(sb.from('asset_manuals').delete().eq('id', m.id));
      toast('Manual deleted'); render();
    });
  }));
  $$('[data-up]').forEach((inp) => inp.addEventListener('change', () => {
    const file = inp.files[0]; if (!file) return;
    busy({ disabled: false, textContent: '' }, async () => { await uploadManual(inp.dataset.up, file); toast('PDF saved'); render(); });
  }));
  if ($('#addman')) {
    $('#addman').addEventListener('click', () => { $('#manf').hidden = !$('#manf').hidden; });
    $('#manf').addEventListener('submit', (e) => {
      e.preventDefault(); const f = formData(e.target); const file = e.target.file.files[0];
      busy($('button[type="submit"]', e.target), async () => {
        const rows = await q(sb.from('asset_manuals').insert({ asset_id: id, title: f.title, doc_type: f.doc_type, manual_no: f.manual_no || '', source: 'fuse_file', status: file ? 'on_file' : 'not_searched' }).select());
        if (file) await uploadManual(rows[0].id, file);
        toast('Manual added'); render();
      });
    });
  }
  $('#cpy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch (e) { toast('Copy failed – select the link and copy it', true); } });
  $('#prt').addEventListener('click', () => printLabel(a));
  $('#stf').addEventListener('submit', (e) => {
    e.preventDefault(); const f = formData(e.target);
    busy($('button', e.target), async () => {
      await q(sb.rpc('set_asset_status', { p_asset: id, p_status: f.status, p_note: f.note, p_by: f.by }));
      toast('Status saved'); render();
    });
  });
  const lgHint = () => {
    const k = $('#lgkind').value, t = $('#lgtitle');
    t.placeholder = LOG_HINT[k] && k !== 'oil_change' ? LOG_HINT[k] : '';
    if (k === 'oil_change' && !t.value) t.value = LOG_HINT.oil_change;
    if ($('#lgodo')) $('#lgodo').required = true;
  };
  $('#lgkind').addEventListener('change', lgHint); lgHint();
  $('#lgf').addEventListener('submit', (e) => {
    e.preventDefault(); const f = formData(e.target);
    busy($('button', e.target), async () => {
      await q(sb.from('maintenance_logs').insert({ asset_id: id, kind: f.kind, title: f.title, notes: f.notes, done_by: f.done_by, done_on: f.done_on, odometer: f.odometer ? Number(f.odometer) : null }));
      toast('Added to history'); render();
    });
  });
  $('#exp').addEventListener('click', () => {
    csvDownload(`${id}-history.csv`, [['When', 'Type', 'By', 'Details'], ...hist.map((h) => {
      const d = document.createElement('div'); d.innerHTML = h.html;
      return [fmtTime(h.at), h.type, h.who, d.textContent.replace(/\s+/g, ' ').trim()];
    })]);
  });
  $$('[data-correct]').forEach((b) => b.addEventListener('click', () => {
    const [type, rid] = b.dataset.correct.split(':');
    const slot = $(`[data-corr-slot="${b.dataset.correct}"]`);
    if (slot.innerHTML) { slot.innerHTML = ''; return; }
    slot.innerHTML = `<form class="stack" style="margin-top:8px;gap:8px"><label>What's wrong with this record, and what's correct?<textarea name="reason" rows="2" required></textarea></label>
      <div class="row"><input name="by" required placeholder="Your name" value="${esc(profile.display_name)}"><button class="btn sm dark" type="submit">Save correction</button></div>
      <span class="tiny muted">The original record stays as it is. The correction is added beside it.</span></form>`;
    $('form', slot).addEventListener('submit', (e) => {
      e.preventDefault(); const f = formData(e.target);
      busy($('button', e.target), async () => {
        await q(sb.from('corrections').insert({ target_type: type, target_id: rid, asset_id: id, reason: f.reason, corrected_by: f.by }));
        toast('Correction saved'); render();
      });
    });
  }));
});

// Machine QR label for Brady B33-19-423 (3 in wide x 2 in tall) on the i3300.
// Printed from a label-only page in a hidden frame with the page size locked to 3x2 and
// no margins, so the browser sends exactly one label per page (nothing else from the site).
const LABEL_CSS = `@page{size:3in 2in;margin:0}html,body{margin:0;padding:0;background:#fff}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
.lbl{width:3in;height:2in;position:relative;overflow:hidden;font-family:Inter,sans-serif;color:#000;break-after:page;page-break-after:always}
.lbl:last-child{break-after:auto;page-break-after:auto}
.lbl .frame{position:absolute;inset:.07in;border:1.5px solid #000;border-radius:.1in;display:flex;align-items:center;gap:.14in;padding:.1in .1in .1in .14in}
.lbl .qr{width:1.42in;height:1.42in;flex:none}.lbl .qr svg{width:100%;height:100%;display:block}
.lbl .txt{flex:1;min-width:0;height:100%;display:flex;flex-direction:column;justify-content:center;gap:.04in}
.lbl .tag{font:700 18pt/1 'Space Grotesk',sans-serif;white-space:nowrap}
.lbl .name{font:700 9pt/1.15 Inter,sans-serif;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.lbl .dept{font:600 7.5pt/1.2 Inter,sans-serif}
.lbl .hint{font:400 6.5pt/1.25 Inter,sans-serif;margin-top:.03in}`;
function labelHtml(a) {
  const qr = window.qrcode ? (() => { const c = window.qrcode(0, 'M'); c.addData(machineLink(a.id)); c.make(); return c.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); })() : '';
  return `<div class="lbl"><div class="frame"><div class="qr">${qr}</div><div class="txt">
    <div class="tag">${esc(a.id)}</div><div class="name">${esc(a.name)}</div>
    <div class="dept">${esc(a.department || '')}</div>
    <div class="hint">Scan, or type the tag on the shop tablet, to log maintenance.</div></div></div></div>`;
}
function printLabels(list) {
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  const d = f.contentDocument;
  d.open();
  d.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Machine labels</title>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Space+Grotesk:wght@700&display=swap" rel="stylesheet">
    <style>${LABEL_CSS}</style></head><body>${list.map(labelHtml).join('')}</body></html>`);
  d.close();
  const go = () => {
    // Shrink each tag (18pt down to 9pt) until it fits on one line.
    d.querySelectorAll('.tag').forEach((t) => { let pt = 18; while (t.scrollWidth > t.clientWidth && pt > 9) { pt -= 0.5; t.style.fontSize = pt + 'pt'; } });
    f.contentWindow.focus(); f.contentWindow.print();
    setTimeout(() => f.remove(), 60000);
  };
  (d.fonts ? d.fonts.ready : Promise.resolve()).then(() => setTimeout(go, 250), () => setTimeout(go, 250));
}
function printLabel(a) { printLabels([a]); }

// ---------------------------------------------------------------- exceptions
route('/exceptions', async () => {
  app.innerHTML = officeShell('/exceptions', '<div class="loading">Loading…</div>');
  await loadCore();
  const qs = query();
  const f = { status: qs.get('status') ?? 'needs_review', kind: qs.get('kind') || '', dept: qs.get('dept') || '', freq: qs.get('freq') || '', days: Number(qs.get('days') || 30) };
  const since = new Date(Date.now() - f.days * 86400000).toISOString();
  let b = sb.from('v_exceptions').select('*').gte('occurred_at', since).order('occurred_at', { ascending: false });
  if (f.status) b = b.eq('review_status', f.status);
  if (f.kind) b = b.eq('kind', f.kind);
  if (f.dept) b = b.eq('department', f.dept);
  if (f.freq) b = b.eq('frequency', f.freq);
  let [rows, all] = await Promise.all([b, q(sb.from('v_exceptions').select('kind,review_status,asset_id,checklist_id,asset_name,department,detail').gte('occurred_at', since))]).then(([r, a]) => { if (r.error) throw r.error; return [r.data, a]; });
  rows = rows.filter((x) => canSee(x.asset_id, x.checklist_id));
  all = all.filter((x) => canSee(x.asset_id, x.checklist_id));
  // Photos taken on failed items (optional), keyed by exception.
  const failIds = rows.filter((x) => x.kind === 'failed').map((x) => x.exception_key.slice(5));
  const exPhotos = {};
  for (let i = 0; i < failIds.length; i += 100) (await q(sb.from('inspections').select('id,answers').in('id', failIds.slice(i, i + 100)))).forEach((r) => { const ps = (r.answers || []).flatMap(photosOf); if (ps.length) exPhotos['fail:' + r.id] = ps; });
  const needs = all.filter((x) => x.review_status === 'needs_review');
  const repeat = {};
  all.filter((x) => x.review_status !== 'auto_closed').forEach((x) => { repeat[x.asset_id] = repeat[x.asset_id] || { id: x.asset_id, name: x.asset_name, dept: x.department, n: 0 }; repeat[x.asset_id].n++; });
  const repeats = Object.values(repeat).filter((r) => r.n >= 3).sort((a, b2) => b2.n - a.n);
  const reasons = {};
  all.filter((x) => x.kind === 'skipped').forEach((x) => { const k = (x.detail || '').split(':')[0]; reasons[k] = (reasons[k] || 0) + 1; });
  const skipTotal = Object.values(reasons).reduce((s, n) => s + n, 0);
  const sel = (name, opts, val, label) => `<label class="sr" for="f-${name}">${label}</label><select id="f-${name}" name="${name}">${opts.map(([v, t]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  const body = `
  <div class="head"><div><h1>Exceptions${helpLink('exceptions')}</h1><p class="muted" style="margin:4px 0 0">Checks that were skipped, missed, or done with a failed item. Machine down and not-in-use skips close automatically; the rest need a supervisor's review.${isScoped() ? ' Showing your departments only.' : ''}</p></div>
    <button class="btn" type="button" id="csv">Export CSV</button></div>
  <section class="grid g4">
    <div class="card tile"><span class="small muted">Needs review</span><span class="n t-warn">${needs.length}</span><span class="small muted">last ${f.days} days</span></div>
    <div class="card tile"><span class="small muted">Missed</span><span class="n t-bad">${all.filter((x) => x.kind === 'missed').length}</span><span class="small muted">period ended with nothing logged</span></div>
    <div class="card tile"><span class="small muted">Skipped</span><span class="n">${skipTotal}</span><span class="small muted">with a reason</span></div>
    <div class="card tile"><span class="small muted">Failed items</span><span class="n">${all.filter((x) => x.kind === 'failed').length}</span><span class="small muted">check done, at least one item failed</span></div>
  </section>
  <form id="ef" class="row">
    ${sel('status', [['needs_review', 'Needs review'], ['', 'Any review status'], ['reviewed', 'Reviewed'], ['auto_closed', 'Auto-closed']], f.status, 'Review status')}
    ${sel('kind', [['', 'All types'], ['missed', 'Missed'], ['skipped', 'Skipped'], ['failed', 'Failed item']], f.kind, 'Type')}
    ${sel('dept', [['', 'All departments'], ...core.depts.map((d) => [d, d])], f.dept, 'Department')}
    ${sel('freq', [['', 'All frequencies'], ...FREQ_ORDER.map((x) => [x, FREQ[x]])], f.freq, 'Frequency')}
    ${sel('days', [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [180, 'Last 180 days']], f.days, 'Period')}
  </form>
  <section class="card flush"><div class="tablewrap sticky"><table><thead><tr><th>Period</th><th>Machine</th><th>Check</th><th>Type</th><th>Details</th><th>By</th><th>Status</th><th></th></tr></thead><tbody>
  ${rows.map((x, i) => `<tr><td style="white-space:nowrap">${fmtShort(x.period_start)}${x.frequency !== 'daily' ? `<div class="tiny muted">${FREQ[x.frequency]}</div>` : ''}</td>
    <td><a class="tag" href="#/machine/${encodeURIComponent(x.asset_id)}" style="text-decoration:none">${esc(x.asset_id)}</a><div class="tiny muted">${esc(x.department || '')}</div></td>
    <td>${esc(x.title)}</td><td>${chip(KIND[x.kind], KIND_CHIP[x.kind])}</td>
    <td style="max-width:300px">${esc(x.detail || '')}${photoSlot(exPhotos[x.exception_key])}${x.review_action ? `<div class="small" style="margin-top:6px"><b>${esc(ACTIONS[x.review_action] || x.review_action)}</b> by ${esc(x.reviewed_by)} · ${fmtShort(x.reviewed_at)}${x.review_note ? ': ' + esc(x.review_note) : ''}</div>` : ''}</td>
    <td class="small">${esc(x.by_name || '—')}</td><td>${chip(REVIEW[x.review_status], REVIEW_CHIP[x.review_status])}</td>
    <td style="white-space:nowrap">${x.review_action === 'sent_to_maintenance' && isSup() ? `<button class="btn sm" type="button" data-remail="${i}" title="Send the email to Maintenance again">Email again</button>` : ''}${x.review_status === 'needs_review' && isSup() ? `${canNotUsed(x) ? `<button class="btn sm" type="button" data-notused="${i}" title="Clear as Machine not used (no note needed)">Not used</button> ` : ''}<button class="btn sm" type="button" data-rev="${i}">Review</button>` : ''}</td></tr>
    <tr data-rev-row="${i}" hidden><td colspan="8" style="background:var(--accent-soft)"></td></tr>`).join('') || '<tr><td colspan="8" class="muted" style="padding:28px;text-align:center">No exceptions match these filters.</td></tr>'}
  </tbody></table></div></section>
  <div class="grid g2">
    <section class="card"><h2>Why checks get skipped</h2>${Object.entries(reasons).sort((a2, b2) => b2[1] - a2[1]).map(([k, n]) => `<div class="stack" style="gap:6px;margin-bottom:12px"><div class="row small" style="justify-content:space-between"><b>${esc(k)}</b><span class="muted">${n}</span></div><div class="bar"><div style="width:${Math.round(n / skipTotal * 100)}%"></div></div></div>`).join('') || '<p class="muted">No skips in this period.</p>'}</section>
    <section class="card"><h2>Repeat exceptions</h2><p class="small muted" style="margin-top:0">Machines with 3 or more exceptions in the period (not counting auto-closed).</p>
      ${repeats.map((r) => `<a class="list-item" href="#/machine/${encodeURIComponent(r.id)}" style="text-decoration:none;color:inherit"><div style="flex:1"><b>${esc(r.id)}</b> · ${esc(r.name)}<div class="small muted">${esc(r.dept || '')}</div></div><span class="tile"><span class="n t-warn" style="font-size:24px">${r.n}×</span></span></a>`).join('') || '<p class="muted">None.</p>'}</section>
  </div>`;
  app.innerHTML = officeShell('/exceptions', body, needs.length); wirePhotos();
  $$('#ef select').forEach((s) => s.addEventListener('change', () => {
    const p = new URLSearchParams(formData($('#ef')));
    location.hash = '#/exceptions?' + p;
  }));
  $('#csv').addEventListener('click', () => csvDownload('exceptions.csv', [['Period start', 'Frequency', 'Machine', 'Department', 'Checklist', 'Type', 'Details', 'By', 'Review status', 'Review action', 'Review note', 'Reviewed by', 'Reviewed at'],
    ...rows.map((x) => [x.period_start, FREQ[x.frequency], x.asset_id, x.department, x.title, KIND[x.kind], x.detail, x.by_name, REVIEW[x.review_status], ACTIONS[x.review_action] || '', x.review_note || '', x.reviewed_by || '', x.reviewed_at ? fmtTime(x.reviewed_at) : ''])]));
  $$('[data-rev]').forEach((btn) => btn.addEventListener('click', () => {
    const i = btn.dataset.rev, x = rows[i];
    const tr = $(`[data-rev-row="${i}"]`);
    tr.hidden = !tr.hidden;
    const cell = $('td', tr);
    const acts = Object.entries(ACTIONS).filter(([k]) => (k !== 'not_used' || canNotUsed(x)) && (k !== 'sent_to_maintenance' || x.kind === 'failed'));
    cell.innerHTML = `<form class="row" style="align-items:flex-end">
      <label>Action<select name="action">${acts.map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label style="flex:1 1 300px"><span class="nlbl"></span><input name="note"></label>
      <label>Reviewed by<input name="by" required value="${esc(profile.display_name)}"></label>
      <button class="btn dark" type="submit">Save review</button></form>`;
    const form = $('form', cell), act = form.elements.action, note = form.elements.note;
    const syncNote = () => {
      const free = act.value === 'not_used', maint = act.value === 'sent_to_maintenance';
      note.required = !free;
      note.placeholder = free ? 'Optional' : maint ? 'What should Maintenance look at?' : 'What was done about it?';
      $('.nlbl', form).textContent = free ? 'Note (optional)' : maint ? 'Note for Maintenance (required, goes in the email)' : 'Note (required)';
      $('button[type=submit]', form).textContent = maint ? 'Save and email Maintenance' : 'Save review';
    };
    act.addEventListener('change', syncNote); syncNote();
    form.addEventListener('submit', (e) => {
      e.preventDefault(); const f2 = formData(e.target);
      busy($('button', e.target), async () => {
        const [saved] = await q(sb.from('exception_reviews').insert({ exception_key: x.exception_key, action: f2.action, note: String(f2.note || '').trim(), reviewed_by: f2.by }).select('id'));
        if (f2.action === 'sent_to_maintenance') {
          try { const r = await sendToMaintenance(saved.id); toast(`Review saved and emailed to ${r.to}${r.photos ? ` with ${r.photos} photo${r.photos > 1 ? 's' : ''}` : ''}.`); }
          catch (err) { toast('Review saved, but the email to Maintenance did not go out: ' + errMsg(err) + ' Use "Email again" on the row to retry.', true); }
        } else toast('Review saved');
        render();
      });
    });
  }));
  $$('[data-remail]').forEach((btn) => btn.addEventListener('click', () => busy(btn, async () => {
    const x = rows[btn.dataset.remail];
    const [rv] = await q(sb.from('exception_reviews').select('id').eq('exception_key', x.exception_key).eq('action', 'sent_to_maintenance').order('created_at', { ascending: false }).limit(1));
    if (!rv) { toast('No Sent to Maintenance review found for this one.', true); return; }
    try { const r = await sendToMaintenance(rv.id); toast(`Emailed to ${r.to}${r.photos ? ` with ${r.photos} photo${r.photos > 1 ? 's' : ''}` : ''}.`); } catch (err) { toast(errMsg(err), true); }
  })));
  // One tap: clear a missed daily/weekly as "Machine not used" under the signed-in person's name.
  $$('[data-notused]').forEach((btn) => btn.addEventListener('click', () => {
    const x = rows[btn.dataset.notused];
    busy(btn, async () => {
      await q(sb.from('exception_reviews').insert({ exception_key: x.exception_key, action: 'not_used', note: '', reviewed_by: profile.display_name }));
      toast('Cleared: machine not used'); render();
    });
  }));
});



// ---------------------------------------------------------------- failed-item photos
// Optional pictures a worker takes when a check item fails. Kept in a private bucket;
// the paths are stored on the failed item in inspections.answers (photos: [...]).
const PHOTO_BUCKET = 'check-photos';
const PHOTO_MAX = 3;
const photosOf = (x) => (Array.isArray(x && x.photos) ? x.photos : []);
// Placeholder that wirePhotos() fills with thumbnails (each opens the full picture in a new tab).
const photoSlot = (paths) => (paths && paths.length ? `<div class="phs" data-ph="${esc(JSON.stringify(paths))}"><span class="tiny muted">Loading ${paths.length} photo${paths.length > 1 ? 's' : ''}…</span></div>` : '');
async function signPhotos(paths) {
  const uniq = [...new Set(paths)];
  const map = {};
  for (let i = 0; i < uniq.length; i += 100) {
    const { data, error } = await sb.storage.from(PHOTO_BUCKET).createSignedUrls(uniq.slice(i, i + 100), 3600);
    if (error) throw error;
    (data || []).forEach((d) => { if (d.signedUrl) map[d.path] = d.signedUrl; });
  }
  return map;
}
async function wirePhotos(root) {
  const slots = $$('.phs[data-ph]', root || document);
  if (!slots.length) return;
  const all = slots.flatMap((s) => JSON.parse(s.dataset.ph));
  let map = {};
  try { map = await signPhotos(all); } catch (e) { slots.forEach((s) => { s.innerHTML = '<span class="tiny t-bad">Photos could not be loaded.</span>'; }); return; }
  slots.forEach((s) => {
    s.innerHTML = JSON.parse(s.dataset.ph).map((p, i) => (map[p] ? `<a href="${esc(map[p])}" target="_blank" rel="noopener" title="Open photo ${i + 1}"><img src="${esc(map[p])}" alt="Photo ${i + 1} of the failed item" loading="lazy"></a>` : '<span class="tiny muted">Photo missing</span>')).join('');
    s.removeAttribute('data-ph');
  });
}
// Shrink a camera picture before upload (tablet photos are several MB).
function shrinkPhoto(file, maxSide = 1600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read that picture'))), 'image/jpeg', 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a picture this tablet can read')); };
    img.src = url;
  });
}

// ---------------------------------------------------------------- manual pages
const MANUAL_BUCKET = 'manuals';
let manualPageRows = null;
async function loadManualPages(force) {
  if (!manualPageRows || force) manualPageRows = await q(sb.from('manual_pages').select('*').order('manual_key').order('page'));
  return manualPageRows;
}
async function showManualPages(refs, heading) {
  const rows = await loadManualPages();
  const pages = refs.map((r) => rows.find((x) => x.manual_key === r.manual && x.page === r.page) || { manual_key: r.manual, page: r.page, manual_title: r.manual, label: '', storage_path: null });
  let i = 0;
  const dlg = document.createElement('dialog');
  dlg.className = 'mpdlg';
  dlg.setAttribute('aria-label', 'Manual page');
  document.body.appendChild(dlg);
  const urls = {};
  const draw = async () => {
    const pg = pages[i];
    dlg.innerHTML = `<div class="mphead"><div><b>${esc(pg.manual_title)}</b><div class="small muted">${esc(pg.label || '')} · PDF page ${pg.page}</div><div class="small muted">For: ${esc(heading || '')}</div></div><button type="button" class="btn" data-close>Close</button></div>
      <div class="mpbody">${pg.storage_path ? '<div class="loading">Loading page…</div>' : `<p class="notice">This page picture has not been uploaded yet. Find it in ${esc(pg.manual_title)}, PDF page ${pg.page}.</p>`}</div>
      <div class="mpfoot"><button type="button" class="btn" data-prev ${i === 0 ? 'disabled' : ''}>Previous</button><span class="small muted">Page ${i + 1} of ${pages.length} · tap the page to zoom</span><button type="button" class="btn" data-next ${i === pages.length - 1 ? 'disabled' : ''}>Next</button></div>`;
    $('[data-close]', dlg).addEventListener('click', () => dlg.close());
    $('[data-prev]', dlg).addEventListener('click', () => { i--; draw(); });
    $('[data-next]', dlg).addEventListener('click', () => { i++; draw(); });
    if (!pg.storage_path) return;
    const k = pg.storage_path;
    if (!urls[k]) {
      const { data, error } = await sb.storage.from(MANUAL_BUCKET).createSignedUrl(k, 3600);
      if (error) { $('.mpbody', dlg).innerHTML = `<p class="notice">${esc(errMsg(error))}</p>`; return; }
      urls[k] = data.signedUrl;
    }
    const body = $('.mpbody', dlg);
    body.innerHTML = `<img src="${urls[k]}" alt="${esc(pg.manual_title)}, page ${pg.page}">`;
    $('img', body).addEventListener('click', (e) => e.target.classList.toggle('zoom'));
  };
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  draw();
}

route('/manual-pages', async () => {
  app.innerHTML = officeShell('/manual-pages', '<div class="loading">Loading…</div>');
  await loadCore();
  const rows = await loadManualPages(true);
  const body = `
  <div class="head"><div><h1>Manual pages${helpLink('manuals')}</h1><p class="muted" style="margin:4px 0 0">Pictures of the manual pages behind the checklist items. They show on the check screen under each item. Only signed-in people can see them.</p></div></div>
  <section class="card stack">
    <h2>Upload page pictures</h2>
    <p class="small muted" style="margin:0">Pick all the picture files at once. Each file name tells the site which page it is (for example <b>accurpress-ed5__p151.jpg</b>), so there is nothing to type.</p>
    <form id="mpf" class="row"><input type="file" name="files" accept="image/jpeg,image/png" multiple required><button class="btn primary" type="submit">Upload</button></form>
    <div id="mpres" class="stack small"></div>
  </section>
  <section class="card flush"><div class="tablewrap"><table><thead><tr><th>Manual</th><th>PDF page</th><th>What's on it</th><th>File name</th><th>Status</th></tr></thead><tbody>
  ${rows.map((r) => `<tr><td>${esc(r.manual_title)}</td><td>${r.page}</td><td class="small">${esc(r.label)}</td><td class="tiny muted">${esc(r.manual_key)}__p${String(r.page).padStart(3, '0')}.jpg</td><td>${r.storage_path ? chip('Uploaded', 'c-ok') : chip('Missing', 'c-warn')}</td></tr>`).join('')}
  </tbody></table></div></section>`;
  app.innerHTML = officeShell('/manual-pages', body);
  $('#mpf').addEventListener('submit', (e) => {
    e.preventDefault();
    const files = [...$('input[type=file]', e.target).files];
    busy($('button', e.target), async () => {
      const out = $('#mpres');
      out.innerHTML = '';
      let ok = 0;
      for (const f of files) {
        const m = /^(.+)__p0*(\d+)\.(jpe?g|png)$/i.exec(f.name);
        const row = m && rows.find((r) => r.manual_key === m[1] && r.page === Number(m[2]));
        const line = document.createElement('div');
        if (!row) { line.className = 't-bad'; line.textContent = `${f.name}: not a recognised page file name, skipped`; out.appendChild(line); continue; }
        const ext = m[3].toLowerCase() === 'png' ? 'png' : 'jpg';
        const path = `pages/${row.manual_key}__p${String(row.page).padStart(3, '0')}.${ext}`;
        const { error } = await sb.storage.from(MANUAL_BUCKET).upload(path, f, { upsert: true, contentType: ext === 'png' ? 'image/png' : 'image/jpeg' });
        if (error) { line.className = 't-bad'; line.textContent = `${f.name}: ${errMsg(error)}`; out.appendChild(line); continue; }
        const { error: e2 } = await sb.from('manual_pages').update({ storage_path: path, uploaded_at: new Date().toISOString() }).eq('manual_key', row.manual_key).eq('page', row.page);
        if (e2) { line.className = 't-bad'; line.textContent = `${f.name}: ${errMsg(e2)}`; out.appendChild(line); continue; }
        ok++;
        line.className = 't-ok'; line.textContent = `${f.name}: uploaded`; out.appendChild(line);
      }
      toast(`${ok} of ${files.length} uploaded`, ok < files.length);
      manualPageRows = null;
      if (ok) setTimeout(() => render(), 1500);
    });
  });
}, { admin: true });

// ---------------------------------------------------------------- reports
route('/reports/completed', async () => {
  app.innerHTML = officeShell('/reports', '<div class="loading">Loading…</div>');
  await loadCore();
  const qs = query();
  const today = shopToday();
  const monthAgo = new Date(Date.now() - 30 * 86400000).toLocaleDateString('en-CA');
  const f = { from: qs.get('from') || monthAgo, to: qs.get('to') || today, dept: qs.get('dept') || '', asset: qs.get('asset') || '', freq: qs.get('freq') || '', group: qs.get('group') || '', result: qs.get('result') || '' };
  const LIMIT = 5000;
  let b = sb.from('inspections').select('id,checklist_id,asset_id,frequency,revision,period_start,performed_by,performed_at,result,notes')
    .gte('performed_at', f.from + 'T00:00:00').lte('performed_at', f.to + 'T23:59:59.999')
    .order('performed_at', { ascending: false }).limit(LIMIT);
  if (f.freq) b = b.eq('frequency', f.freq);
  if (f.asset) b = b.eq('asset_id', f.asset);
  if (f.result) b = b.eq('result', f.result);
  const [r, cls] = await Promise.all([b, q(sb.from('checklists').select('id,doc_id,title,assigned_group'))]);
  if (r.error) throw r.error;
  const clById = {}; cls.forEach((c) => { clById[c.id] = c; });
  let rows = r.data.map((x) => ({ ...x, a: core.assetById[x.asset_id] || {}, c: clById[x.checklist_id] || {} }));
  if (f.dept) rows = rows.filter((x) => x.a.department === f.dept || (x.a.shared || []).includes(f.dept));
  if (f.group) rows = rows.filter((x) => x.c.assigned_group === f.group);
  const fails = rows.filter((x) => x.result === 'fail').length;
  const people = {}; rows.forEach((x) => { people[x.performed_by] = (people[x.performed_by] || 0) + 1; });
  const machines = new Set(rows.map((x) => x.asset_id)).size;
  const sel = (name, opts, val, label) => `<label class="sr" for="r-${name}">${label}</label><select id="r-${name}" name="${name}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  const body = `
  <div class="head"><div><h1>Reports${helpLink('reports')}</h1><p class="muted" style="margin:4px 0 0">Every completed check: what was done, when, and by whom. Skipped and missed checks are on the Exceptions page.</p></div>
    <div class="row"><button class="btn" type="button" id="csv">Export CSV (Excel)</button><button class="btn primary" type="button" id="pdf">Open PDF</button></div></div>
  ${reportTabs('completed')}
  <section class="grid g4">
    <div class="card tile"><span class="small muted">Checks completed</span><span class="n">${rows.length}</span><span class="small muted">${fmtShort(f.from)} to ${fmtShort(f.to)}</span></div>
    <div class="card tile"><span class="small muted">Machines covered</span><span class="n">${machines}</span></div>
    <div class="card tile"><span class="small muted">With a failed item</span><span class="n ${fails ? 't-bad' : ''}">${fails}</span></div>
    <div class="card tile"><span class="small muted">People</span><span class="n">${Object.keys(people).length}</span></div>
  </section>
  <form id="rf" class="row">
    <label>From<input type="date" name="from" value="${f.from}"></label>
    <label>To<input type="date" name="to" value="${f.to}"></label>
    ${sel('dept', [['', 'All departments'], ...core.depts.map((d) => [d, d])], f.dept, 'Department')}
    ${sel('asset', [['', 'All machines'], ...core.assets.map((a) => [a.id, a.id + ' · ' + a.name])], f.asset, 'Machine')}
    ${sel('freq', [['', 'All frequencies'], ...FREQ_ORDER.map((x) => [x, FREQ[x]])], f.freq, 'Frequency')}
    ${sel('group', [['', 'Everyone'], ['floor', 'Floor'], ['maintenance', 'Maintenance'], ['supervisor', 'Supervisors']], f.group, 'Done by group')}
    ${sel('result', [['', 'Any result'], ['pass', 'Pass'], ['fail', 'Failed item']], f.result, 'Result')}
  </form>
  ${r.data.length >= LIMIT ? `<p class="notice">Showing the most recent ${LIMIT} records. Narrow the dates to see the rest.</p>` : ''}
  <section class="card flush"><div class="tablewrap sticky"><table><thead><tr><th>Done</th><th>Machine</th><th>Check</th><th>Frequency</th><th>By</th><th>Result</th><th>Notes</th></tr></thead><tbody>
  ${rows.map((x) => `<tr><td style="white-space:nowrap">${esc(fmtTime(x.performed_at))}</td>
    <td><a class="tag" href="#/machine/${encodeURIComponent(x.asset_id)}" style="text-decoration:none">${esc(x.asset_id)}</a><div class="tiny muted">${esc(x.a.name || '')}</div></td>
    <td>${esc(x.c.title || '')}<div class="tiny muted">${esc(x.c.doc_id || '')} · rev ${esc(x.revision ?? '')}</div></td>
    <td>${esc(FREQ[x.frequency] || x.frequency)}</td><td class="small">${esc(x.performed_by)}</td>
    <td>${chip(x.result === 'fail' ? 'Failed item' : 'Pass', x.result === 'fail' ? 'c-bad' : 'c-ok')}</td>
    <td class="small" style="max-width:260px">${esc(x.notes || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="muted" style="padding:28px;text-align:center">No completed checks match these filters.</td></tr>'}
  </tbody></table></div></section>`;
  app.innerHTML = officeShell('/reports', body);
  $$('#rf select, #rf input').forEach((s) => s.addEventListener('change', () => {
    location.hash = '#/reports/completed?' + new URLSearchParams(formData($('#rf')));
  }));
  $('#pdf').addEventListener('click', () => printReport('Completed Maintenance Checks', `${fmtDate(f.from)} to ${fmtDate(f.to)}${f.dept ? ' · ' + f.dept : ''}${f.freq ? ' · ' + FREQ[f.freq] : ''}`,
    `<div class="tiles"><div class="tile">Checks completed<b>${rows.length}</b></div><div class="tile">Machines<b>${machines}</b></div><div class="tile">With a failed item<b>${fails}</b></div><div class="tile">People<b>${Object.keys(people).length}</b></div></div>`
    + pTable(['Done', 'Machine', 'Checklist', 'Interval', 'By', 'Result', 'Notes'], rows.map((x) => [esc(fmtTime(x.performed_at)), `<b>${esc(x.asset_id)}</b><br><span class="muted">${esc(x.a.name || '')}</span>`, `${esc(x.c.title || '')}<br><span class="muted">${esc(x.c.doc_id || '')} rev ${esc(x.revision ?? '')}</span>`, esc(FREQ[x.frequency] || x.frequency), esc(x.performed_by), x.result === 'fail' ? '<span class="bad">Failed item</span>' : '<span class="ok">Pass</span>', esc(x.notes || '')]))));
  $('#csv').addEventListener('click', () => csvDownload(`completed-checks-${f.from}-to-${f.to}.csv`, [['Done at', 'Machine ID', 'Machine', 'Department', 'Checklist', 'Document', 'Revision', 'Frequency', 'Done by group', 'Done by', 'Period start', 'Result', 'Notes'],
    ...rows.map((x) => [fmtTime(x.performed_at), x.asset_id, x.a.name || '', x.a.department || '', x.c.title || '', x.c.doc_id || '', x.revision ?? '', FREQ[x.frequency] || x.frequency, x.c.assigned_group || '', x.performed_by, x.period_start, x.result === 'fail' ? 'Failed item' : 'Pass', x.notes || ''])]));
}, { admin: true });

// ---------------------------------------------------------------- check history (one machine or one department, by interval)
// Supervisors and admins. Supervisors only see their own departments and machines (loadCore scopes them).
const ymdDate = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const xlDate = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const addDays = (s, n) => { const d = ymdDate(s); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
const shopDay = (ts) => (ts ? new Date(ts).toLocaleDateString('en-CA', { timeZone: TZ }) : '');
const ansText = (x) => (x.response ? (x.response === 'no' ? 'No' : x.response === 'na' ? 'N/A' : 'Yes') : x.value != null && x.value !== '' ? `${x.value}${x.unit ? ' ' + x.unit : ''}` : (x.answer === 'no' ? 'No' : 'Yes'));
const CH_STATUS = { done: ['Done', 'c-ok', 'ok'], fail: ['Done – item failed', 'c-bad', 'bad'], skipped: ['Skipped', 'c-warn', 'warn'], excused: ['Skipped (excused)', 'c-grey', 'muted'], missed: ['Missed', 'c-bad', 'bad'], due: ['Due now', 'c-acc', 'warn'] };
let excelLib = null;
function loadExcel() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  if (excelLib) return excelLib;
  excelLib = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
    s.onload = () => res(window.ExcelJS);
    s.onerror = () => { excelLib = null; rej(new Error('Could not load the Excel library. Check the internet connection and try again.')); };
    document.head.appendChild(s);
  });
  return excelLib;
}

route('/reports/checks', async () => {
  const shellKey = '/reports';
  app.innerHTML = officeShell(shellKey, '<div class="loading">Loading…</div>');
  await loadCore();
  const qs = query();
  const today = shopToday();
  const monthStart = today.slice(0, 8) + '01';
  const f = { from: qs.get('from') || monthStart, to: qs.get('to') || today, by: qs.get('by') || 'dept', dept: qs.get('dept') || '', asset: qs.get('asset') || '', detail: qs.get('detail') || 'full' };
  if (f.from > f.to) [f.from, f.to] = [f.to, f.from];
  if (f.by === 'dept' && !f.dept && !isAdmin() && core.depts.length) f.dept = core.depts[0];
  const assetList = [...core.assets].sort((x, y) => (x.id < y.id ? -1 : 1));
  const target = f.by === 'asset' ? (f.asset && core.assetById[f.asset] ? [core.assetById[f.asset]] : [])
    : (f.dept ? core.assets.filter((a) => a.department === f.dept || a.shared.includes(f.dept)) : []);
  const ids = target.map((a) => a.id);
  const title = f.by === 'asset' ? (target[0] ? `${target[0].id} · ${target[0].name}` : '') : f.dept;
  const sub = `${title} · ${f.from === f.to ? fmtDate(f.from) : `${fmtDate(f.from)} to ${fmtDate(f.to)}`}`;

  const form = `<form id="rf" class="row" style="align-items:flex-end">
    <label>From<input type="date" name="from" value="${f.from}" max="${today}"></label>
    <label>To<input type="date" name="to" value="${f.to}" max="${today}"></label>
    ${selOpt('by', [['dept', 'A whole department'], ['asset', 'One machine']], f.by, 'Report on')}
    ${f.by === 'asset'
      ? selOpt('asset', [['', 'Pick a machine…'], ...assetList.map((a) => [a.id, `${a.id} · ${a.name}${a.status === 'retired' ? ' (inactive)' : ''}`])], f.asset, 'Machine')
      : selOpt('dept', [['', 'Pick a department…'], ...core.depts.map((d) => [d, d])], f.dept, 'Department')}
    ${selOpt('detail', [['full', 'Every question and answer'], ['summary', 'Summary only']], f.detail, 'PDF detail')}
  </form>`;
  const head = (btns) => `<div class="head"><div><h1>Reports${helpLink('reports')}</h1><p class="muted" style="margin:4px 0 0">Check history for one machine or a whole department over a date range, split by interval: every check done, failed, skipped or missed.</p></div>${btns}</div>
  ${reportTabs('checks')}`;
  const wire = () => $$('#rf select, #rf input').forEach((s) => s.addEventListener('change', () => {
    const d = formData($('#rf'));
    if (d.by !== f.by) { delete d.asset; delete d.dept; }
    location.hash = '#/reports/checks?' + new URLSearchParams(d);
  }));
  if (!ids.length) {
    if (pendingPrintWin) { pendingPrintWin.close(); pendingPrintWin = null; }
    app.innerHTML = officeShell(shellKey, `${head('')}${form}<section class="card"><p class="muted" style="margin:0">${f.by === 'asset' ? 'Pick a machine' : core.depts.length ? 'Pick a department' : 'No departments are assigned to your login yet. Ask an admin to set them on Admin › Logins.'} to build the report.</p></section>`);
    wire();
    return;
  }

  // Pull a day either side and trim to shop-local dates afterwards.
  const lo = addDays(f.from, -1) + 'T00:00:00Z', hi = addDays(f.to, 2) + 'T00:00:00Z';
  const [cls, ins, sks, miss, corrs] = await Promise.all([
    q(sb.from('checklists').select('id,asset_id,frequency,title,doc_id,revision,assigned_group,active').in('asset_id', ids)),
    q(sb.from('inspections').select('id,checklist_id,asset_id,frequency,revision,period_start,performed_by,performed_at,result,answers,notes').in('asset_id', ids).gte('performed_at', lo).lt('performed_at', hi).order('performed_at').limit(20000)),
    q(sb.from('skips').select('id,checklist_id,asset_id,frequency,period_start,reason,note,makeup,reported_by,created_at').in('asset_id', ids).gte('created_at', lo).lt('created_at', hi).limit(20000)),
    q(sb.from('v_exceptions').select('checklist_id,asset_id,frequency,period_start,occurred_at,review_status,review_action,reviewed_by,review_note').eq('kind', 'missed').in('asset_id', ids).gte('period_start', addDays(f.from, -366)).lte('period_start', f.to).limit(20000)),
    q(sb.from('corrections').select('target_type,target_id,reason,corrected_by,created_at').in('asset_id', ids).order('created_at').limit(20000)),
  ]);
  const clById = {}; cls.forEach((c) => { clById[c.id] = c; });
  const inRange = (d) => d && d >= f.from && d <= f.to;
  const rows = [];
  const corrOf = (type, id) => corrs.filter((c) => c.target_type === type && c.target_id === id);
  const corrTxt = (r) => (r.corr || []).map((c) => `Correction by ${c.corrected_by}, ${fmtTime(c.created_at)}: ${c.reason}`).join('\n');
  const add = (r) => { if (canSee(r.asset_id, r.checklist_id)) rows.push({ ...r, a: core.assetById[r.asset_id] || {}, c: clById[r.checklist_id] || {} }); };
  ins.forEach((x) => { const d = shopDay(x.performed_at); if (!inRange(d)) return;
    const failed = (x.answers || []).filter((y) => y.answer === 'no');
    add({ id: x.id, corr: corrOf('inspection', x.id), kind: x.result === 'fail' ? 'fail' : 'done', date: d, at: x.performed_at, checklist_id: x.checklist_id, asset_id: x.asset_id, freq: x.frequency, period: x.period_start, rev: x.revision, by: x.performed_by,
      detail: [failed.map((y) => `Failed: ${y.prompt}${y.note ? ' – ' + y.note : ''}`).join('\n'), x.notes ? 'Notes: ' + x.notes : ''].filter(Boolean).join('\n'), answers: x.answers || [] }); });
  sks.forEach((x) => { const d = shopDay(x.created_at); if (!inRange(d)) return;
    add({ id: x.id, corr: corrOf('skip', x.id), kind: ['machine_down', 'not_in_use'].includes(x.reason) ? 'excused' : 'skipped', date: d, at: x.created_at, checklist_id: x.checklist_id, asset_id: x.asset_id, freq: x.frequency, period: x.period_start, by: x.reported_by,
      detail: [SKIP_REASONS[x.reason] || x.reason, x.note, x.makeup ? 'Make-up: ' + x.makeup : ''].filter(Boolean).join(' · ') }); });
  miss.forEach((x) => { const d = x.occurred_at ? shopDay(x.occurred_at) : x.period_start; if (!inRange(d)) return;
    add({ kind: 'missed', date: d, at: x.occurred_at, checklist_id: x.checklist_id, asset_id: x.asset_id, freq: x.frequency, period: x.period_start, by: '',
      detail: x.reviewed_by ? `${x.review_action === 'not_used' ? 'Machine not used – reviewed' : 'Reviewed'} by ${x.reviewed_by}${x.review_note ? ': ' + x.review_note : ''}` : 'Not reviewed yet' }); });
  if (f.to >= today) core.status.filter((s) => ids.includes(s.asset_id) && s.state === 'due' && s.asset_status !== 'retired')
    .forEach((s) => add({ kind: 'due', date: today, at: null, checklist_id: s.checklist_id, asset_id: s.asset_id, freq: s.frequency, period: s.period_start, by: '', detail: s.due_by ? 'Due by ' + fmtDate(s.due_by) : '' }));
  rows.sort((x, y) => (x.asset_id < y.asset_id ? -1 : x.asset_id > y.asset_id ? 1 : 0) || (x.c.title || '').localeCompare(y.c.title || '') || (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));

  const groups = FREQ_ORDER.map((fr) => {
    const rs = rows.filter((r) => r.freq === fr);
    const n = (k) => rs.filter((r) => r.kind === k).length;
    return { fr, name: FREQ[fr], rs, done: n('done') + n('fail'), fail: n('fail'), skipped: n('skipped') + n('excused'), missed: n('missed'), due: n('due') };
  }).filter((g) => g.rs.length);
  const tot = (k) => groups.reduce((s, g) => s + g[k], 0);
  const machineCell = (r) => `<b>${esc(r.asset_id)}</b><div class="tiny muted">${esc(r.a.name || '')}</div>`;
  const periodTxt = (r) => (r.period ? fmtDate(r.period) : '');
  // No completed checks in range = no questions to show. Say so, and point to the latest completed check.
  let noAnsTxt = '';
  if (!tot('done')) {
    const recent = (await q(sb.from('inspections').select('asset_id,checklist_id,frequency,performed_at,performed_by').in('asset_id', ids).order('performed_at', { ascending: false }).limit(50))).filter((x) => canSee(x.asset_id, x.checklist_id));
    const last = recent[0];
    noAnsTxt = `No checks were completed ${f.by === 'asset' ? 'on this machine' : 'in this department'} ${f.from === f.to ? 'on ' + fmtDate(f.from) : `between ${fmtDate(f.from)} and ${fmtDate(f.to)}`}, so there are no questions and answers to show.`
      + (last ? ` The most recent completed check was on ${fmtDate(shopDay(last.performed_at))} (${FREQ[last.frequency] || last.frequency}${f.by === 'asset' ? '' : ', ' + last.asset_id}, by ${last.performed_by}). Widen the dates to include it.` : ' No checks have been completed yet.');
  }

  const body = `${head(`<div class="row"><button class="btn" type="button" id="xlsx">Download Excel (.xlsx)</button><button class="btn primary" type="button" id="pdf">Open PDF</button></div>`)}
  ${form}
  <section class="grid g4">
    <div class="card tile"><span class="small muted">Checks done</span><span class="n">${tot('done')}</span><span class="small muted">${fmtShort(f.from)} to ${fmtShort(f.to)}</span></div>
    <div class="card tile"><span class="small muted">With a failed item</span><span class="n ${tot('fail') ? 't-bad' : ''}">${tot('fail')}</span></div>
    <div class="card tile"><span class="small muted">Skipped</span><span class="n ${tot('skipped') ? 't-warn' : ''}">${tot('skipped')}</span></div>
    <div class="card tile"><span class="small muted">Missed</span><span class="n ${tot('missed') ? 't-bad' : ''}">${tot('missed')}</span>${tot('due') ? `<span class="small muted">${tot('due')} due now</span>` : ''}</div>
  </section>
  ${noAnsTxt ? `<p class="notice">${esc(noAnsTxt)}</p>` : ''}
  ${groups.map((g) => `<section class="card flush"><div style="padding:18px 22px 6px"><h2 style="margin:0">${esc(g.name)}</h2><p class="small muted" style="margin:4px 0 0">${g.done} done${g.fail ? ` · <span class="t-bad">${g.fail} with a failed item</span>` : ''}${g.skipped ? ` · ${g.skipped} skipped` : ''}${g.missed ? ` · <span class="t-bad">${g.missed} missed</span>` : ''}${g.due ? ` · ${g.due} due now` : ''}</p></div>
    <div class="tablewrap sticky"><table><thead><tr><th>Date</th><th>Machine</th><th>Check</th><th>Period</th><th>Status</th><th>By</th><th>Details</th></tr></thead><tbody>
    ${g.rs.map((r) => `<tr><td style="white-space:nowrap">${r.at && r.kind !== 'missed' ? esc(fmtTime(r.at)) : esc(fmtDate(r.date))}</td><td>${machineCell(r)}</td>
      <td>${esc(r.c.title || '')}<div class="tiny muted">${esc(r.c.doc_id || '')}${r.rev != null ? ' · rev ' + esc(r.rev) : ''}</div></td><td class="small">${esc(periodTxt(r))}</td>
      <td>${chip(CH_STATUS[r.kind][0], CH_STATUS[r.kind][1])}</td><td class="small">${esc(r.by)}</td><td class="small" style="max-width:420px"><div style="white-space:pre-line">${esc(r.detail || '')}</div>${(r.corr || []).map((c) => `<div class="small" style="margin-top:6px;padding:6px 8px;background:var(--warn-bg);border-radius:6px"><b>Correction</b> by ${esc(c.corrected_by)}, ${esc(fmtTime(c.created_at))}: ${esc(c.reason)}</div>`).join('')}${r.answers && r.answers.length ? `<details style="margin-top:4px"><summary class="small">${r.answers.length} item${r.answers.length === 1 ? '' : 's'} · show answers</summary><table style="margin-top:6px"><tbody>${r.answers.map((y) => `<tr><td style="width:30px">${esc(y.seq)}</td><td>${esc(y.prompt)}${y.criteria ? `<div class="tiny muted">${esc(y.criteria)}</div>` : ''}${y.note ? `<div class="small t-bad">${esc(y.note)}</div>` : ''}${photoSlot(photosOf(y))}</td><td style="width:70px;font-weight:700" class="${y.answer === 'no' ? 't-bad' : 't-ok'}">${esc(ansText(y))}</td></tr>`).join('')}</tbody></table></details>` : ''}</td></tr>`).join('')}
    </tbody></table></div></section>`).join('') || '<section class="card"><p class="muted" style="margin:0">No checks were done, skipped or missed in this date range.</p></section>'}`;
  app.innerHTML = officeShell(shellKey, body); wirePhotos();
  wire();

  $('#pdf').addEventListener('click', async () => {
    // Failed-item photos are printed small under their answer. Sign their links first;
    // open the tab now, while the click still counts, so pop-up blockers allow it.
    const phPaths = f.detail !== 'summary' ? groups.flatMap((g) => g.rs).flatMap((r) => (r.answers || []).flatMap(photosOf)) : [];
    let phUrl = {};
    if (phPaths.length) {
      if (!pendingPrintWin || pendingPrintWin.closed) { pendingPrintWin = window.open('', '_blank'); if (pendingPrintWin) pendingPrintWin.document.write('<p style="font:16px Arial;padding:24px">Building the report…</p>'); }
      try { phUrl = await signPhotos(phPaths); } catch (err) { toast('Photos could not be added to the PDF: ' + errMsg(err), true); }
    }
    const pPhotos = (y) => { const ps = photosOf(y); return ps.length ? `<div class="pph">${ps.map((p) => (phUrl[p] ? `<img src="${esc(phUrl[p])}" alt="">` : '')).join('')}${ps.some((p) => !phUrl[p]) ? `<span class="muted">${ps.length} photo${ps.length > 1 ? 's' : ''} on the site</span>` : ''}</div>` : ''; };
    const pStatus = (r) => `<span class="${CH_STATUS[r.kind][2]}">${CH_STATUS[r.kind][0]}</span>`;
    const pDate = (r) => esc(r.at && r.kind !== 'missed' ? fmtTime(r.at) : fmtDate(r.date));
    const pDetail = (r) => esc([r.detail, corrTxt(r)].filter(Boolean).join('\n')).replace(/\n/g, '<br>');
    const full = f.detail !== 'summary';
    const aTable = (r) => `<table class="ans"><thead><tr><th style="width:24px">#</th><th>Question</th><th style="width:28%">Acceptance criteria</th><th style="width:70px">Answer</th><th style="width:22%">Note</th></tr></thead><tbody>${r.answers.map((y) => `<tr><td>${esc(y.seq)}</td><td>${y.area ? `<span class="muted">${esc(y.area)} · </span>` : ''}${esc(y.prompt)}</td><td class="muted">${esc(y.criteria || '')}</td><td><b class="${y.answer === 'no' ? 'bad' : 'ok'}">${esc(ansText(y))}</b></td><td>${esc(y.note || '')}${pPhotos(y)}</td></tr>`).join('')}</tbody></table>`;
    const gTable = (g) => `<table><thead><tr>${['Date', 'Machine', 'Checklist', 'Period', 'Status', 'By', 'Details'].map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${g.rs.map((r) => `<tr class="${full && r.answers && r.answers.length ? 'top' : ''}"><td>${pDate(r)}</td><td><b>${esc(r.asset_id)}</b><br><span class="muted">${esc(r.a.name || '')}</span></td>
      <td>${esc(r.c.title || '')}<br><span class="muted">${esc(r.c.doc_id || '')}${r.rev != null ? ' rev ' + esc(r.rev) : ''}</span></td><td>${esc(periodTxt(r))}</td><td><span class="${CH_STATUS[r.kind][2]}">${CH_STATUS[r.kind][0]}</span></td><td>${esc(r.by)}</td><td>${pDetail(r)}</td></tr>
      ${full && r.answers && r.answers.length ? `<tr class="sub"><td colspan="7">${aTable(r)}</td></tr>` : ''}`).join('')}</tbody></table>`;
    printReport(f.by === 'asset' ? 'Machine Maintenance History' : 'Department Maintenance History', sub + (full ? ' · every question and answer' : ''),
      `<style>.pph{display:flex;gap:4px;flex-wrap:wrap;margin-top:3px} .pph img{height:1.1in;max-width:1.6in;object-fit:cover;border:1px solid #BFC3C8} tr.top td{border-bottom:none} tr.sub{page-break-inside:auto} tr.sub>td{padding:0 6px 8px 26px;border-top:none} table.ans tr{page-break-inside:avoid} table.ans{margin:2px 0 0;font-size:8.5pt} table.ans td,table.ans th{padding:1px 6px} table.ans th{background:#F7F7F8}</style>
      <div class="tiles"><div class="tile">Checks done<b>${tot('done')}</b></div><div class="tile">With a failed item<b>${tot('fail')}</b></div><div class="tile">Skipped<b>${tot('skipped')}</b></div><div class="tile">Missed<b>${tot('missed')}</b></div>${tot('due') ? `<div class="tile">Due now<b>${tot('due')}</b></div>` : ''}</div>`
      + (noAnsTxt ? `<p class="warn" style="font-size:11pt">${esc(noAnsTxt)}</p>` : '')
      + (groups.map((g) => `<h2>${esc(g.name)} <span class="muted" style="font-weight:400;font-size:10pt">· ${g.done} done${g.fail ? `, ${g.fail} with a failed item` : ''}${g.skipped ? `, ${g.skipped} skipped` : ''}${g.missed ? `, ${g.missed} missed` : ''}${g.due ? `, ${g.due} due now` : ''}</span></h2>` + gTable(g)).join('') || '<p>No checks were done, skipped or missed in this date range.</p>')
      + `<p class="muted" style="font-size:8.5pt;margin-top:10px">Each completed check is shown as it was answered on the floor, against the checklist revision in use at the time. Answers can't be edited after saving; any later correction is shown with who made it and when.</p>`);
  });

  $('#xlsx').addEventListener('click', async (e) => {
    const btn = e.currentTarget; if (btn.disabled) return;
    btn.disabled = true; btn.textContent = 'Building…';
    try {
      const ExcelJS = await loadExcel();
      const wb = new ExcelJS.Workbook();
      wb.creator = 'Fuse Asset Maintenance';
      const styleHead = (ws, n) => {
        const h = ws.getRow(n); h.font = { bold: true }; h.alignment = { vertical: 'middle', wrapText: true };
        h.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF0F2' } }; c.border = { bottom: { style: 'thin' } }; });
      };
      const sum = wb.addWorksheet('Summary');
      sum.columns = [{ width: 18 }, { width: 12 }, { width: 18 }, { width: 12 }, { width: 12 }, { width: 12 }];
      sum.addRow([f.by === 'asset' ? 'Machine Maintenance History' : 'Department Maintenance History']).font = { bold: true, size: 14 };
      sum.addRow([f.by === 'asset' ? 'Machine' : 'Department', title]);
      sum.addRow(['From', fmtDate(f.from)]); sum.addRow(['To', fmtDate(f.to)]);
      sum.addRow(['Generated', `${new Date().toLocaleString()}${profile.display_name ? ' by ' + profile.display_name : ''}`]);
      sum.addRow([]);
      sum.addRow(['Interval', 'Done', 'With a failed item', 'Skipped', 'Missed', 'Due now']); styleHead(sum, sum.rowCount);
      groups.forEach((g) => sum.addRow([g.name, g.done, g.fail, g.skipped, g.missed, g.due]));
      sum.addRow(['Total', tot('done'), tot('fail'), tot('skipped'), tot('missed'), tot('due')]).font = { bold: true };
      if (noAnsTxt) { sum.addRow([]); sum.addRow([noAnsTxt]).font = { bold: true, color: { argb: 'FFB45309' } }; }
      sum.addRow([]);
      sum.addRow(['Every question and answer is on the interval tabs (' + groups.map((g) => g.name).join(', ') + '). The "All answers" tab has them in one list for filtering.']).font = { italic: true };
      // One tab per interval: each check on a shaded row, with every question and answer on the rows under it.
      // The check's date, machine and checklist repeat (in grey) on each answer row so filters still work.
      const cols = [['Date', 12], ['Time', 10], ['Machine ID', 14], ['Machine', 26], ['Checklist', 34], ['Status', 18], ['By', 16], ['#', 5], ['Question', 56], ['Acceptance criteria', 36], ['Answer', 12], ['Note / details', 48], ['Record ID', 38]];
      const grey = { color: { argb: 'FF8A8F96' } }, red = { bold: true, color: { argb: 'FF991B1B' } }, green = { bold: true, color: { argb: 'FF166534' } };
      const wrap = { wrapText: true, vertical: 'top' };
      groups.forEach((g) => {
        const ws = wb.addWorksheet(g.name.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
        ws.columns = cols.map(([header, width]) => ({ header, width }));
        styleHead(ws, 1);
        g.rs.forEach((r) => {
          const base = [xlDate(r.date), r.at && r.kind !== 'missed' ? fmtClock(r.at) : '', r.asset_id, r.a.name || '', `${r.c.title || ''}${r.c.doc_id ? ` (${r.c.doc_id}${r.rev != null ? ' rev ' + r.rev : ''})` : ''}`, CH_STATUS[r.kind][0], r.by || ''];
          const row = ws.addRow([...base, '', '', '', '', [r.detail, corrTxt(r)].filter(Boolean).join('\n'), r.id || '']);
          row.eachCell({ includeEmpty: true }, (c, n) => { if (n <= cols.length) { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } }; c.font = { bold: n <= 7 }; c.alignment = wrap; c.border = { top: { style: 'thin', color: { argb: 'FFBFC3C8' } } }; } });
          row.getCell(1).numFmt = 'mmm d, yyyy';
          if (['fail', 'missed'].includes(r.kind)) row.getCell(6).font = red;
          (r.answers || []).forEach((y) => {
            const nPh = photosOf(y).length;
            const a = ws.addRow([...base, y.seq, `${y.area ? y.area + ' · ' : ''}${y.prompt || ''}`, y.criteria || '', ansText(y), [y.note || '', nPh ? `(${nPh} photo${nPh > 1 ? 's' : ''} on the site)` : ''].filter(Boolean).join(' '), r.id || '']);
            for (let n = 1; n <= 7; n++) a.getCell(n).font = grey;
            a.getCell(1).numFmt = 'mmm d, yyyy';
            [9, 10, 12].forEach((n) => { a.getCell(n).alignment = wrap; });
            a.getCell(11).font = y.answer === 'no' ? red : green;
          });
        });
        ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
      });
      const done = rows.filter((r) => r.answers && r.answers.length);
      if (done.length) {
        const ws = wb.addWorksheet('All answers', { views: [{ state: 'frozen', ySplit: 1 }] });
        ws.columns = [['Date', 12], ['Time', 10], ['Interval', 14], ['Machine ID', 12], ['Machine', 26], ['Department', 14], ['Checklist', 30], ['Document', 12], ['Revision', 9], ['Period start', 12], ['By', 18], ['#', 5], ['Area', 16], ['Question', 60], ['Acceptance criteria', 40], ['Answer', 12], ['OK', 6], ['Note', 40], ['Record ID', 38]].map(([header, width]) => ({ header, width }));
        styleHead(ws, 1);
        FREQ_ORDER.forEach((fr) => done.filter((r) => r.freq === fr).forEach((r) => r.answers.forEach((y) => {
          const row = ws.addRow([xlDate(r.date), fmtClock(r.at), FREQ[fr], r.asset_id, r.a.name || '', r.a.department || '', r.c.title || '', r.c.doc_id || '', r.rev ?? '', r.period ? xlDate(r.period) : '', r.by, y.seq, y.area || '', y.prompt || '', y.criteria || '', ansText(y), y.answer === 'no' ? 'No' : 'Yes', [y.note || '', photosOf(y).length ? `(${photosOf(y).length} photo${photosOf(y).length > 1 ? 's' : ''} on the site)` : ''].filter(Boolean).join(' '), r.id]);
          row.getCell(1).numFmt = 'mmm d, yyyy'; row.getCell(10).numFmt = 'mmm d, yyyy'; row.getCell(14).alignment = { wrapText: true, vertical: 'top' }; row.getCell(15).alignment = { wrapText: true, vertical: 'top' };
          if (y.answer === 'no') row.getCell(17).font = { bold: true, color: { argb: 'FF991B1B' } };
        })));
        ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 19 } };
      }
      if (groups.length) wb.views = [{ activeTab: 1 }]; // open on the first interval tab, where the answers are
      const buf = await wb.xlsx.writeBuffer();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = `${(f.by === 'asset' ? f.asset : f.dept).replace(/[^\w.-]+/g, '-')}-checks-${f.from}-to-${f.to}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (err) { toast(errMsg(err), true); } finally { btn.disabled = false; btn.textContent = 'Download Excel (.xlsx)'; }
  });
  // Sent here by "Build report" on the Reports home: start the download or PDF straight away.
  const go = qs.get('go');
  if (go) {
    qs.delete('go'); history.replaceState(null, '', '#/reports/checks?' + qs);
    if (go === 'xlsx') $('#xlsx').click();
    else if (go === 'pdf') $('#pdf').click();
  }
}, { sup: true });

// ---------------------------------------------------------------- reports home (dashboard + report builder)
// Supervisors and admins. Supervisors see numbers for their own departments only (loadCore scopes them).
function rangeFor(key, today) {
  const d = ymdDate(today);
  const iso = (x) => x.toLocaleDateString('en-CA');
  const y = d.getFullYear(), m = d.getMonth();
  const monday = new Date(d); monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  if (key === 'this_week') return [iso(monday), today];
  if (key === 'last_week') { const s = new Date(monday); s.setDate(s.getDate() - 7); const e = new Date(monday); e.setDate(e.getDate() - 1); return [iso(s), iso(e)]; }
  if (key === 'this_month') return [iso(new Date(y, m, 1)), today];
  if (key === 'last_month') return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
  if (key === 'this_quarter') return [iso(new Date(y, m - (m % 3), 1)), today];
  if (key === 'ytd') return [iso(new Date(y, 0, 1)), today];
  return null;
}
const RANGES = [['this_week', 'This week'], ['last_week', 'Last week'], ['this_month', 'This month'], ['last_month', 'Last month'], ['this_quarter', 'This quarter'], ['ytd', 'Year to date'], ['custom', 'Custom…']];

route('/reports', async () => {
  app.innerHTML = officeShell('/reports', '<div class="loading">Loading…</div>');
  await loadCore();
  const admin = isAdmin();
  const today = shopToday();
  const from30 = addDays(today, -30);
  const [ins, sks, exc] = await Promise.all([
    q(sb.from('inspections').select('asset_id,checklist_id,period_start,result,performed_at').gte('performed_at', from30 + 'T00:00:00Z').limit(20000)),
    q(sb.from('skips').select('asset_id,checklist_id,period_start,reason').gte('period_start', from30).limit(20000)),
    q(sb.from('v_exceptions').select('kind,asset_id,checklist_id,period_start,review_status').gte('period_start', from30).lte('period_start', today).limit(20000)),
  ]);
  const mine = (r) => !!core.assetById[r.asset_id] && canSee(r.asset_id, r.checklist_id);
  const insM = ins.filter(mine), sksM = sks.filter(mine), excM = exc.filter(mine);
  const done = new Set(insM.filter((r) => r.period_start >= from30).map((r) => r.checklist_id + r.period_start));
  const skipped = new Set(sksM.filter((r) => !['machine_down', 'not_in_use'].includes(r.reason)).map((r) => r.checklist_id + r.period_start).filter((k) => !done.has(k)));
  const missed = excM.filter((r) => r.kind === 'missed');
  const missedKeys = new Set(missed.map((r) => r.checklist_id + r.period_start).filter((k) => !done.has(k) && !skipped.has(k)));
  const onTime = pct(done.size, done.size + skipped.size + missedKeys.size);
  const failed = excM.filter((r) => r.kind === 'failed');
  const tile = (l, n, s, cls) => `<div class="card tile"><span class="small muted">${l}</span><span class="n ${cls || ''}">${n}</span><span class="small muted">${s}</span></div>`;

  const cards = [
    ['checks', 'Machine / department history', 'Every check for one machine or a whole department over a time frame, split by interval: done, failed, skipped, missed and due. Includes every question and answer.', 'Supervisors & admins', true],
    ['completed', 'Completed checks', 'Flat list of every completed check with who did it, result and notes. Filter by department, machine, interval or group.', 'Admins'],
    ['compliance', 'Compliance summary', 'Completion % per checklist: periods done vs skipped vs missed. Excused skips (machine down, not in use) don\'t count against you.', 'Admins'],
    ['safety', 'Safety equipment log', 'Monthly and annual tests for exit lights and eyewash stations, laid out by month for OSHA / NFPA records.', 'Admins'],
    ['vehicles', 'Vehicles', 'Miles driven, pre-trips done, oil and tire service and plate renewals for every vehicle and trailer.', 'Admins'],
    ['repairs', 'Repairs & downtime', 'Problems reported, repairs logged and how long each machine was down or limited.', 'Admins'],
  ].filter((c) => admin || c[3] !== 'Admins');
  const card = ([k, t, d, who, hl]) => `<div class="card" style="display:flex;flex-direction:column;gap:10px;${hl ? 'border:2px solid var(--ink)' : ''}">
    <div class="row" style="justify-content:space-between;align-items:flex-start;flex-wrap:nowrap"><h2 style="margin:0;font-size:18px">${t}</h2>${chip(who, who === 'Admins' ? 'c-grey' : 'c-ok')}</div>
    <p class="small muted" style="margin:0;flex:1">${d}</p>
    <div class="row" style="justify-content:space-between"><span class="tiny muted">Excel · PDF</span><a class="btn sm ${hl ? 'primary' : ''}" href="#/reports/${k}">Open</a></div></div>`;
  const pill = (attr, val, label, on) => `<button type="button" class="pill" ${attr}="${val}" aria-pressed="${on}">${label}</button>`;
  const assetList = [...core.assets].sort((x, y) => (x.id < y.id ? -1 : 1));
  const st = { range: 'last_month', by: 'dept', fmt: 'xlsx' };

  app.innerHTML = officeShell('/reports', `
  <div class="head"><div><h1>Reports${helpLink('reports')}</h1><p class="muted" style="margin:4px 0 0">${admin ? 'All departments' : 'Your departments: ' + esc(scopeDepts().join(', ') || 'none assigned')} · last 30 days at a glance</p></div></div>
  ${reportTabs('')}
  <section class="grid g4">
    ${tile('Checks done', insM.length.toLocaleString(), `${fmtShort(from30)} to ${fmtShort(today)}`)}
    ${tile('On time', pctTxt(onTime), 'of check periods', pctCls(onTime))}
    ${tile('Failed items', failed.length, `${failed.filter((r) => r.review_status === 'needs_review').length} not reviewed`, failed.length ? 't-bad' : '')}
    ${tile('Missed', missedKeys.size, `${missed.filter((r) => r.review_status === 'needs_review').length} not reviewed`, missedKeys.size ? 't-warn' : '')}
  </section>
  <section class="card" style="display:flex;flex-direction:column;gap:16px">
    <div><h2 style="margin:0">Build a report</h2><p class="small muted" style="margin:4px 0 0">Pick a time frame and what to report on. Every check is split into its interval (daily, weekly, monthly…), with every question and answer.</p></div>
    <div><div class="small" style="font-weight:600;margin-bottom:6px">Time frame</div>
      <div class="row">${RANGES.map(([k, t]) => pill('data-range', k, t, k === st.range)).join('')}</div>
      <div class="row" id="custom" hidden style="margin-top:8px"><label>From<input type="date" id="bfrom" max="${today}"></label><label>To<input type="date" id="bto" max="${today}"></label></div>
      <div class="tiny muted" id="rangeTxt" style="margin-top:6px"></div></div>
    <div class="row" style="align-items:flex-end;gap:16px">
      <div><div class="small" style="font-weight:600;margin-bottom:6px">Report on</div><div class="row">${pill('data-by', 'dept', 'Department', true)}${pill('data-by', 'asset', 'One machine', false)}</div></div>
      <label id="deptWrap">Department<select id="bdept">${core.depts.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}</select></label>
      <label id="assetWrap" hidden>Machine<select id="basset">${assetList.map((a) => `<option value="${esc(a.id)}">${esc(a.id + ' · ' + a.name)}${a.status === 'retired' ? ' (inactive)' : ''}</option>`).join('')}</select></label>
      <div><div class="small" style="font-weight:600;margin-bottom:6px">Format</div><div class="row">${pill('data-fmt', 'xlsx', 'Excel (.xlsx)', true)}${pill('data-fmt', 'pdf', 'PDF', false)}${pill('data-fmt', 'screen', 'View on screen', false)}</div></div>
      <button class="btn primary" type="button" id="build" style="margin-left:auto">Build report</button>
    </div>
  </section>
  <h2 style="margin:8px 0 0">${admin ? 'All reports' : 'Your reports'}</h2>
  <section class="grid ${admin ? 'g3' : 'g2'}">${cards.map(card).join('')}</section>`);

  const range = () => (st.range === 'custom' ? [$('#bfrom').value, $('#bto').value] : rangeFor(st.range, today));
  const showRange = () => { const [a, b] = range(); $('#rangeTxt').textContent = a && b ? `${fmtDate(a)} – ${fmtDate(b)}` : 'Pick the start and end dates'; };
  const press = (attr, val) => $$(`[${attr}]`).forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === val)));
  $$('[data-range]').forEach((b) => b.addEventListener('click', () => { st.range = b.dataset.range; press('data-range', st.range); $('#custom').hidden = st.range !== 'custom'; showRange(); }));
  $$('[data-by]').forEach((b) => b.addEventListener('click', () => { st.by = b.dataset.by; press('data-by', st.by); $('#deptWrap').hidden = st.by !== 'dept'; $('#assetWrap').hidden = st.by !== 'asset'; }));
  $$('[data-fmt]').forEach((b) => b.addEventListener('click', () => { st.fmt = b.dataset.fmt; press('data-fmt', st.fmt); }));
  ['#bfrom', '#bto'].forEach((s) => $(s).addEventListener('change', showRange));
  showRange();
  $('#build').addEventListener('click', () => {
    let [a, b] = range();
    if (!a || !b) { toast('Pick the start and end dates', true); return; }
    if (a > b) [a, b] = [b, a];
    const p = { from: a, to: b, by: st.by, detail: 'full' };
    if (st.by === 'dept') { if (!$('#bdept').value) { toast('Pick a department', true); return; } p.dept = $('#bdept').value; }
    else p.asset = $('#basset').value;
    if (st.fmt !== 'screen') p.go = st.fmt;
    // Open the PDF window now, while the click still counts, so pop-up blockers allow it.
    if (st.fmt === 'pdf') {
      const w = window.open('', '_blank');
      if (w) { w.document.write('<p style="font:16px Arial;padding:24px">Building the report…</p>'); pendingPrintWin = w; }
    }
    location.hash = '#/reports/checks?' + new URLSearchParams(p);
  });
}, { sup: true });

// ---------------------------------------------------------------- report helpers (tabs, PDF print)
const REPORT_TABS = [['', 'Overview'], ['completed', 'Completed checks'], ['checks', 'Machine / department history'], ['compliance', 'Compliance summary'], ['safety', 'Safety equipment log'], ['vehicles', 'Vehicles'], ['repairs', 'Repairs & downtime']];
function reportTabs(active) {
  const tabs = isAdmin() ? REPORT_TABS : REPORT_TABS.filter(([k]) => k === '' || k === 'checks');
  return `<div class="row" role="tablist">${tabs.map(([k, t]) => `<a role="tab" aria-selected="${k === active}" class="pill" aria-pressed="${k === active}" href="#/reports${k ? '/' + k : ''}" style="display:inline-flex;align-items:center">${t}</a>`).join('')}</div>`;
}
// Opens a clean printable copy of a report; the browser's print dialog saves it as PDF.
let pendingPrintWin = null; // opened by the Reports home "Build report" button so pop-up blockers allow it
function printReport(title, sub, sectionsHtml) {
  const w = pendingPrintWin && !pendingPrintWin.closed ? pendingPrintWin : window.open('', '_blank');
  pendingPrintWin = null;
  if (w) w.document.open();
  if (!w) { toast('Allow pop-ups for this site to open the PDF', true); return; }
  const by = profile && profile.display_name ? profile.display_name : '';
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
  <style>
    @page{size:letter landscape;margin:12mm}
    body{font-family:Inter,Arial,sans-serif;color:#1C1F23;font-size:10.5pt;margin:0}
    header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1C1F23;padding-bottom:8px;margin-bottom:12px}
    header img{height:38px} h1{font-size:17pt;margin:0} .sub{color:#555;margin-top:2px}
    h2{font-size:12pt;margin:16px 0 6px} table{border-collapse:collapse;width:100%;margin-bottom:6px}
    th,td{border:1px solid #BFC3C8;padding:4px 6px;text-align:left;vertical-align:top} th{background:#EEF0F2;font-size:9pt}
    tr{page-break-inside:avoid} .bad{color:#991B1B;font-weight:700} .ok{color:#166534} .warn{color:#B45309;font-weight:600} .muted{color:#666}
    .tiles{display:flex;gap:10px;margin:6px 0 4px} .tile{border:1px solid #BFC3C8;border-radius:6px;padding:6px 10px} .tile b{display:block;font-size:15pt}
    .sign{display:flex;gap:40px;margin-top:28px} .sign div{flex:1;border-top:1px solid #1C1F23;padding-top:4px;font-size:9pt;color:#555}
    footer{margin-top:14px;font-size:8.5pt;color:#666}
    .bar{position:sticky;top:0;z-index:5;display:flex;gap:10px;align-items:center;justify-content:flex-end;padding:10px 16px;background:#1C1F23;color:#fff;font-size:10.5pt}
    .bar span{margin-right:auto;opacity:.8} .bar button{font:inherit;font-weight:600;border:0;border-radius:8px;padding:8px 16px;cursor:pointer;background:#fff;color:#1C1F23} .bar button.pri{background:#C2410C;color:#fff}
    @media screen{body{background:#E5E7EB} .page{background:#fff;width:11in;max-width:calc(100% - 32px);box-sizing:border-box;margin:16px auto;padding:12mm;box-shadow:0 2px 10px rgba(0,0,0,.15)}}
    @media print{.bar{display:none}}
  </style></head><body>
  <div class="bar"><span>To keep a copy, click Save as PDF and choose "Save as PDF" as the printer.</span><button type="button" class="pri" onclick="window.print()">Save as PDF</button><button type="button" onclick="window.print()">Print</button></div>
  <div class="page">
  <header><div><h1>${esc(title)}</h1><div class="sub">${esc(sub)}</div></div><img src="${new URL('logo-fuse.png', location.href).href}" alt="Fuse Fabrication &amp; Machine"></header>
  ${sectionsHtml}
  <footer>Fuse Asset Maintenance · generated ${esc(new Date().toLocaleString())}${by ? ' by ' + esc(by) : ''}</footer>
  </div></body></html>`);
  w.document.close();
}
// Plain HTML table for the printable copy.
const pTable = (head, rows) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${head.length}" class="muted">None</td></tr>`}</tbody></table>`;
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);
const pctTxt = (p) => (p == null ? '—' : p + '%');
const pctCls = (p) => (p == null ? 'muted' : p >= 95 ? 't-ok' : p >= 80 ? 't-warn' : 't-bad');
const rangeForm = (f, extra) => `<form id="rf" class="row">
    <label>From<input type="date" name="from" value="${f.from}"></label>
    <label>To<input type="date" name="to" value="${f.to}" max="${shopToday()}"></label>${extra || ''}</form>`;
const selOpt = (name, opts, val, label) => `<label>${label}<select name="${name}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
function wireRange(path) {
  $$('#rf select, #rf input').forEach((s) => s.addEventListener('change', () => { location.hash = `#/reports/${path}?` + new URLSearchParams(formData($('#rf'))); }));
}
const exportBtns = '<div class="row"><button class="btn" type="button" id="csv">Export CSV (Excel)</button><button class="btn primary" type="button" id="pdf">Open PDF</button></div>';

// ---------------------------------------------------------------- compliance summary
route('/reports/compliance', async () => {
  app.innerHTML = officeShell('/reports', '<div class="loading">Loading…</div>');
  await loadCore();
  const qs = query();
  const monthAgo = new Date(Date.now() - 30 * 86400000).toLocaleDateString('en-CA');
  const f = { from: qs.get('from') || monthAgo, to: qs.get('to') || shopToday(), dept: qs.get('dept') || '', freq: qs.get('freq') || '', group: qs.get('group') || '' };
  const [ins, sk, ms, cls] = await Promise.all([
    q(sb.from('inspections').select('checklist_id,period_start,result').gte('period_start', f.from).lte('period_start', f.to).limit(20000)),
    q(sb.from('skips').select('checklist_id,period_start,reason').gte('period_start', f.from).lte('period_start', f.to).limit(20000)),
    q(sb.from('v_exceptions').select('checklist_id,period_start').eq('kind', 'missed').gte('period_start', f.from).lte('period_start', f.to)),
    q(sb.from('checklists').select('id,asset_id,frequency,title,doc_id,assigned_group,active')),
  ]);
  const by = {};
  cls.forEach((c) => { by[c.id] = { c, a: core.assetById[c.asset_id], done: new Set(), fail: 0, excused: new Set(), skipped: new Set(), missed: new Set() }; });
  ins.forEach((x) => { const r = by[x.checklist_id]; if (!r) return; r.done.add(x.period_start); if (x.result === 'fail') r.fail++; });
  sk.forEach((x) => { const r = by[x.checklist_id]; if (!r || r.done.has(x.period_start)) return; (['machine_down', 'not_in_use'].includes(x.reason) ? r.excused : r.skipped).add(x.period_start); });
  ms.forEach((x) => { const r = by[x.checklist_id]; if (r && !r.done.has(x.period_start) && !r.skipped.has(x.period_start) && !r.excused.has(x.period_start)) r.missed.add(x.period_start); });
  let rows = Object.values(by).filter((r) => r.a && r.a.status !== 'retired' && (r.c.active || r.done.size))
    .map((r) => { const counted = r.done.size + r.skipped.size + r.missed.size; return { ...r, nDone: r.done.size, nEx: r.excused.size, nSk: r.skipped.size, nMiss: r.missed.size, p: pct(r.done.size, counted) }; })
    .filter((r) => r.nDone + r.nEx + r.nSk + r.nMiss > 0);
  if (f.dept) rows = rows.filter((r) => r.a.department === f.dept || r.a.shared.includes(f.dept));
  if (f.freq) rows = rows.filter((r) => r.c.frequency === f.freq);
  if (f.group) rows = rows.filter((r) => r.c.assigned_group === f.group);
  rows.sort((x, y) => (x.p ?? 101) - (y.p ?? 101) || (x.a.id < y.a.id ? -1 : 1));
  const sum = (rs) => { const d = rs.reduce((t, r) => t + r.nDone, 0), s = rs.reduce((t, r) => t + r.nSk, 0), m = rs.reduce((t, r) => t + r.nMiss, 0), e = rs.reduce((t, r) => t + r.nEx, 0); return { d, s, m, e, p: pct(d, d + s + m) }; };
  const tot = sum(rows);
  const group = (keyFn) => { const g = {}; rows.forEach((r) => { const k = keyFn(r); (g[k] = g[k] || []).push(r); }); return Object.entries(g).map(([k, rs]) => ({ k, ...sum(rs) })).sort((x, y) => (x.k < y.k ? -1 : 1)); };
  const byDept = group((r) => r.a.department), byFreq = group((r) => FREQ[r.c.frequency] || r.c.frequency);
  const sub = `${fmtDate(f.from)} to ${fmtDate(f.to)}${f.dept ? ' · ' + f.dept : ''}${f.freq ? ' · ' + FREQ[f.freq] : ''}${f.group ? ' · ' + ({ floor: 'Floor', maintenance: 'Maintenance', supervisor: 'Supervisors' }[f.group] || f.group) : ''}`;
  const sumTable = (title, list) => `<section class="card flush"><h2 style="padding:16px 20px 0;margin:0">${title}</h2><div class="tablewrap"><table><thead><tr><th>${title.replace('By ', '')}</th><th>Done</th><th>Skipped</th><th>Missed</th><th>Excused</th><th>Completion</th></tr></thead><tbody>
    ${list.map((g) => `<tr><td>${esc(g.k)}</td><td>${g.d}</td><td>${g.s}</td><td class="${g.m ? 't-bad' : ''}">${g.m}</td><td class="muted">${g.e}</td><td class="${pctCls(g.p)}" style="font-weight:700">${pctTxt(g.p)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No checks in this range.</td></tr>'}</tbody></table></div></section>`;
  app.innerHTML = officeShell('/reports', `
  <div class="head"><div><h1>Reports${helpLink('reports')}</h1><p class="muted" style="margin:4px 0 0">Compliance summary: how many check periods were done, skipped or missed. Machine-down and not-in-use skips are excused and don't count against completion. The current period only counts once it's done or over.</p></div>${exportBtns}</div>
  ${reportTabs('compliance')}
  ${rangeForm(f, selOpt('dept', [['', 'All departments'], ...core.depts.map((d) => [d, d])], f.dept, 'Department') + selOpt('freq', [['', 'All intervals'], ...FREQ_ORDER.map((x) => [x, FREQ[x]])], f.freq, 'Interval') + selOpt('group', [['', 'Everyone'], ['floor', 'Floor'], ['maintenance', 'Maintenance'], ['supervisor', 'Supervisors']], f.group, 'Done by'))}
  <section class="grid g4">
    <div class="card tile"><span class="small muted">Completion</span><span class="n ${pctCls(tot.p)}">${pctTxt(tot.p)}</span><span class="small muted">${esc(sub)}</span></div>
    <div class="card tile"><span class="small muted">Periods done</span><span class="n">${tot.d}</span></div>
    <div class="card tile"><span class="small muted">Skipped</span><span class="n">${tot.s}</span><span class="small muted">+ ${tot.e} excused</span></div>
    <div class="card tile"><span class="small muted">Missed</span><span class="n ${tot.m ? 't-bad' : ''}">${tot.m}</span></div>
  </section>
  <div class="grid g2">${sumTable('By department', byDept)}${sumTable('By interval', byFreq)}</div>
  <section class="card flush"><h2 style="padding:16px 20px 0;margin:0">By machine and checklist</h2><div class="tablewrap"><table><thead><tr><th>Machine</th><th>Checklist</th><th>Interval</th><th>Done</th><th>Failed item</th><th>Skipped</th><th>Missed</th><th>Excused</th><th>Completion</th></tr></thead><tbody>
  ${rows.map((r) => `<tr><td><a class="tag" href="#/machine/${encodeURIComponent(r.a.id)}" style="text-decoration:none">${esc(r.a.id)}</a><div class="tiny muted">${esc(r.a.name)}</div></td><td>${esc(r.c.title)}<div class="tiny muted">${esc(r.c.doc_id || '')}</div></td><td>${esc(FREQ[r.c.frequency] || '')}</td>
    <td>${r.nDone}</td><td class="${r.fail ? 't-bad' : ''}">${r.fail}</td><td>${r.nSk}</td><td class="${r.nMiss ? 't-bad' : ''}">${r.nMiss}</td><td class="muted">${r.nEx}</td><td class="${pctCls(r.p)}" style="font-weight:700">${pctTxt(r.p)}</td></tr>`).join('') || '<tr><td colspan="9" class="muted" style="padding:28px;text-align:center">No checks in this range.</td></tr>'}
  </tbody></table></div></section>`);
  wireRange('compliance');
  const head = ['Machine ID', 'Machine', 'Department', 'Checklist', 'Document', 'Interval', 'Done', 'Failed item', 'Skipped', 'Missed', 'Excused', 'Completion %'];
  const line = (r) => [r.a.id, r.a.name, r.a.department, r.c.title, r.c.doc_id || '', FREQ[r.c.frequency] || '', r.nDone, r.fail, r.nSk, r.nMiss, r.nEx, r.p ?? ''];
  $('#csv').addEventListener('click', () => csvDownload(`compliance-${f.from}-to-${f.to}.csv`, [
    ['Compliance summary', sub], [], ['Overall', '', '', '', '', '', tot.d, '', tot.s, tot.m, tot.e, tot.p ?? ''], [],
    ['Department', 'Done', 'Skipped', 'Missed', 'Excused', 'Completion %'], ...byDept.map((g) => [g.k, g.d, g.s, g.m, g.e, g.p ?? '']), [],
    ['Interval', 'Done', 'Skipped', 'Missed', 'Excused', 'Completion %'], ...byFreq.map((g) => [g.k, g.d, g.s, g.m, g.e, g.p ?? '']), [],
    head, ...rows.map(line)]));
  $('#pdf').addEventListener('click', () => printReport('Maintenance Compliance Summary', sub, `
    <div class="tiles"><div class="tile">Completion<b>${pctTxt(tot.p)}</b></div><div class="tile">Done<b>${tot.d}</b></div><div class="tile">Skipped<b>${tot.s}</b></div><div class="tile">Missed<b>${tot.m}</b></div><div class="tile">Excused<b>${tot.e}</b></div></div>
    <h2>By department</h2>${pTable(['Department', 'Done', 'Skipped', 'Missed', 'Excused', 'Completion'], byDept.map((g) => [esc(g.k), g.d, g.s, g.m ? `<span class="bad">${g.m}</span>` : 0, g.e, pctTxt(g.p)]))}
    <h2>By interval</h2>${pTable(['Interval', 'Done', 'Skipped', 'Missed', 'Excused', 'Completion'], byFreq.map((g) => [esc(g.k), g.d, g.s, g.m ? `<span class="bad">${g.m}</span>` : 0, g.e, pctTxt(g.p)]))}
    <h2>By machine and checklist</h2>${pTable(['Machine', 'Checklist', 'Interval', 'Done', 'Failed item', 'Skipped', 'Missed', 'Excused', 'Completion'], rows.map((r) => [`<b>${esc(r.a.id)}</b><br><span class="muted">${esc(r.a.name)}</span>`, `${esc(r.c.title)}<br><span class="muted">${esc(r.c.doc_id || '')}</span>`, esc(FREQ[r.c.frequency] || ''), r.nDone, r.fail, r.nSk, r.nMiss ? `<span class="bad">${r.nMiss}</span>` : 0, r.nEx, pctTxt(r.p)]))}`));
}, { admin: true });

// ---------------------------------------------------------------- safety equipment log (exit lights, eyewash)
const SAFETY_TYPES = ['Emergency Exit Light', 'Eyewash Station'];
route('/reports/safety', async () => {
  app.innerHTML = officeShell('/reports', '<div class="loading">Loading…</div>');
  await loadCore();
  const qs = query();
  const year = Number(qs.get('year')) || Number(shopToday().slice(0, 4));
  const units = activeAssets().filter((a) => SAFETY_TYPES.includes(a.asset_type)).sort((x, y) => (x.asset_type < y.asset_type ? -1 : x.asset_type > y.asset_type ? 1 : x.id < y.id ? -1 : 1));
  const ids = units.map((a) => a.id);
  const [ins, sk] = ids.length ? await Promise.all([
    q(sb.from('inspections').select('asset_id,frequency,period_start,performed_at,performed_by,result,notes').in('asset_id', ids).gte('period_start', `${year}-01-01`).lte('period_start', `${year}-12-31`).order('performed_at')),
    q(sb.from('skips').select('asset_id,frequency,period_start,reason,reported_by').in('asset_id', ids).gte('period_start', `${year}-01-01`).lte('period_start', `${year}-12-31`)),
  ]) : [[], []];
  const today = shopToday(), curMonth = today.slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const mName = (m) => new Date(m + '-15').toLocaleString('en-US', { month: 'short' });
  const cell = (a, m) => {   // { txt, cls } for one unit, one month
    const hasMonthly = a.checks.some((c) => c.frequency === 'monthly');
    if (!hasMonthly) return { txt: '', cls: 'muted' };
    const i = ins.filter((x) => x.asset_id === a.id && x.frequency === 'monthly' && x.period_start.slice(0, 7) === m);
    if (i.length) { const x = i[i.length - 1]; return { txt: `${x.result === 'fail' ? '✗' : '✓'} ${fmtShort(x.performed_at.slice(0, 10))} ${initials(x.performed_by)}`, cls: x.result === 'fail' ? 't-bad' : 't-ok', fail: x.result === 'fail' }; }
    const s = sk.find((x) => x.asset_id === a.id && x.frequency === 'monthly' && x.period_start.slice(0, 7) === m);
    if (s) return { txt: 'Skipped', cls: 't-warn' };
    const created = String(a.created_at || '').slice(0, 7);
    if (m < created || m > curMonth) return { txt: '', cls: 'muted' };
    if (m === curMonth) return { txt: 'Due', cls: 'muted' };
    return { txt: 'MISSED', cls: 't-bad' };
  };
  const annual = (a) => {
    const i = ins.filter((x) => x.asset_id === a.id && x.frequency === 'annual');
    if (i.length) { const x = i[i.length - 1]; return { txt: `${x.result === 'fail' ? '✗' : '✓'} ${fmtShort(x.performed_at.slice(0, 10))} ${initials(x.performed_by)}`, cls: x.result === 'fail' ? 't-bad' : 't-ok' }; }
    return { txt: a.checks.some((c) => c.frequency === 'annual') ? (String(year) < today.slice(0, 4) ? 'MISSED' : 'Not done yet') : '', cls: String(year) < today.slice(0, 4) ? 't-bad' : 'muted' };
  };
  const label = (a) => `${a.asset_type === 'Eyewash Station' ? 'Eyewash' : 'Exit light'} · ${a.location || a.name}`;
  const years = []; for (let y = Number(today.slice(0, 4)); y >= 2026; y--) years.push(y);
  const fails = ins.filter((x) => x.result === 'fail');
  app.innerHTML = officeShell('/reports', `
  <div class="head"><div><h1>Reports${helpLink('reports')}</h1><p class="muted" style="margin:4px 0 0">Safety equipment log: monthly tests (exit lights 30-second test, eyewash inspection) and the annual test for every exit light and eyewash station. ✓ = passed, with date and initials.</p></div>${exportBtns}</div>
  ${reportTabs('safety')}
  <form id="rf" class="row">${selOpt('year', years.map((y) => [y, y]), year, 'Year')}</form>
  <section class="card flush"><div class="tablewrap"><table><thead><tr><th>Unit</th>${months.map((m) => `<th>${mName(m)}</th>`).join('')}<th>Annual test</th></tr></thead><tbody>
  ${units.map((a) => `<tr><td><a class="tag" href="#/machine/${encodeURIComponent(a.id)}" style="text-decoration:none">${esc(a.id.replace(/^FUSE-/, ''))}</a><div class="tiny muted">${esc(label(a))}</div></td>
    ${months.map((m) => { const c = cell(a, m); return `<td class="small ${c.cls}" style="white-space:nowrap;font-weight:600">${esc(c.txt)}</td>`; }).join('')}
    ${(() => { const c = annual(a); return `<td class="small ${c.cls}" style="white-space:nowrap;font-weight:600">${esc(c.txt)}</td>`; })()}</tr>`).join('') || '<tr><td colspan="14" class="muted" style="padding:28px;text-align:center">No exit lights or eyewash stations set up.</td></tr>'}
  </tbody></table></div></section>
  ${fails.length ? `<section class="card stack"><h2 style="margin:0">Failed items</h2>${fails.map((x) => `<div class="small"><b>${esc(x.asset_id)}</b> · ${esc(fmtDate(x.performed_at.slice(0, 10)))} · ${esc(x.performed_by)}${x.notes ? ' · ' + esc(x.notes) : ''}</div>`).join('')}</section>` : ''}`);
  $$('#rf select').forEach((s) => s.addEventListener('change', () => { location.hash = '#/reports/safety?' + new URLSearchParams(formData($('#rf'))); }));
  $('#csv').addEventListener('click', () => csvDownload(`safety-equipment-log-${year}.csv`, [
    ['Safety equipment log', String(year)], [],
    ['Unit', 'Type', 'Location', 'Department', ...months.map(mName), 'Annual test'],
    ...units.map((a) => [a.id, a.asset_type, a.location || '', a.department, ...months.map((m) => cell(a, m).txt), annual(a).txt]),
    [], ['Failed items'], ['Unit', 'Date', 'By', 'Notes'], ...fails.map((x) => [x.asset_id, x.performed_at.slice(0, 10), x.performed_by, x.notes || ''])]));
  $('#pdf').addEventListener('click', () => printReport(`Safety Equipment Test Log – ${year}`, 'Emergency exit lights (monthly 30-second / annual 90-minute test, NFPA 101 7.9.3) and eyewash stations (OSHA 1910.151(c), ANSI Z358.1)',
    pTable(['Unit', ...months.map(mName), 'Annual'], units.map((a) => [`<b>${esc(a.id.replace(/^FUSE-/, ''))}</b><br><span class="muted">${esc(label(a))}</span>`, ...months.map((m) => { const c = cell(a, m); return `<span class="${c.cls === 't-bad' ? 'bad' : c.cls === 't-ok' ? 'ok' : c.cls === 't-warn' ? 'warn' : 'muted'}">${esc(c.txt)}</span>`; }), (() => { const c = annual(a); return `<span class="${c.cls === 't-bad' ? 'bad' : c.cls === 't-ok' ? 'ok' : 'muted'}">${esc(c.txt)}</span>`; })()]))
    + (fails.length ? '<h2>Failed items</h2>' + pTable(['Unit', 'Date', 'By', 'Notes'], fails.map((x) => [esc(x.asset_id), esc(fmtDate(x.performed_at.slice(0, 10))), esc(x.performed_by), esc(x.notes || '')])) : '')));
}, { admin: true });

// ---------------------------------------------------------------- vehicles
route('/reports/vehicles', async () => {
  app.innerHTML = officeShell('/reports', '<div class="loading">Loading…</div>');
  await loadCore();
  const qs = query();
  const monthAgo = new Date(Date.now() - 30 * 86400000).toLocaleDateString('en-CA');
  const f = { from: qs.get('from') || monthAgo, to: qs.get('to') || shopToday() };
  const units = activeAssets().filter((a) => isRoadUnit(a.id)).sort((x, y) => (isVeh(y.id) - isVeh(x.id)) || (x.id < y.id ? -1 : 1));   // trucks first, then trailers
  const ids = units.map((a) => a.id);
  const [ins, logs, plans] = ids.length ? await Promise.all([
    q(sb.from('inspections').select('asset_id,performed_at,performed_by,result,answers').in('asset_id', ids).lte('performed_at', f.to + 'T23:59:59.999').order('performed_at').limit(20000)),
    q(sb.from('maintenance_logs').select('asset_id,kind,title,notes,done_by,done_on,odometer,created_at').in('asset_id', ids).lte('done_on', f.to).order('done_on').limit(20000)),
    q(sb.from('outside_service_plans').select('asset_id,service,next_due,notes').in('asset_id', ids).eq('active', true)),
  ]) : [[], [], []];
  const inRange = (d) => d >= f.from && d <= f.to;
  const rows = units.map((a) => {
    const reads = [];
    ins.filter((x) => x.asset_id === a.id).forEach((x) => (x.answers || []).forEach((y) => { if (/odometer/i.test(y.prompt || '') && y.value != null) reads.push({ d: x.performed_at.slice(0, 10), v: Number(y.value) }); }));
    logs.filter((l) => l.asset_id === a.id && l.odometer != null).forEach((l) => reads.push({ d: l.done_on, v: Number(l.odometer) }));
    reads.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : x.v - y.v));
    const before = reads.filter((r) => r.d < f.from), within = reads.filter((r) => inRange(r.d));
    const start = before.length ? before[before.length - 1].v : within.length ? within[0].v : null;
    const end = within.length ? within[within.length - 1].v : null;
    const latest = reads.length ? reads[reads.length - 1].v : null;
    const al = logs.filter((l) => l.asset_id === a.id);
    const last = (k) => al.filter((l) => l.kind === k).slice(-1)[0];
    const oil = last('oil_change'), tire = last('tires');
    const plan = plans.find((p) => p.asset_id === a.id && /plate|tag/i.test(p.service));
    return {
      a, start, end, miles: start != null && end != null && end >= start ? end - start : null, latest,
      trips: ins.filter((x) => x.asset_id === a.id && inRange(x.performed_at.slice(0, 10))).length,
      tripFails: ins.filter((x) => x.asset_id === a.id && inRange(x.performed_at.slice(0, 10)) && x.result === 'fail').length,
      oil, oilSince: oil && oil.odometer != null && latest != null && latest >= oil.odometer ? latest - oil.odometer : null,
      tire, service: al.filter((l) => inRange(l.done_on)), plan,
    };
  });
  const svc = rows.flatMap((r) => r.service.map((l) => ({ ...l, a: r.a }))).sort((x, y) => (x.done_on < y.done_on ? 1 : -1));
  const totMiles = rows.reduce((t, r) => t + (r.miles || 0), 0);
  const soon = rows.filter((r) => r.plan && r.plan.next_due && r.plan.next_due <= new Date(Date.now() + 45 * 86400000).toLocaleDateString('en-CA'));
  const mi = (v) => (v == null ? '—' : Number(v).toLocaleString());
  const sub = `${fmtDate(f.from)} to ${fmtDate(f.to)}`;
  app.innerHTML = officeShell('/reports', `
  <div class="head"><div><h1>Reports${helpLink('reports')}</h1><p class="muted" style="margin:4px 0 0">Vehicles and trailers: miles driven (from pre-trip and service odometer readings), pre-trips done, oil and tire service, and plate renewals.</p></div>${exportBtns}</div>
  ${reportTabs('vehicles')}
  ${rangeForm(f)}
  <section class="grid g4">
    <div class="card tile"><span class="small muted">Miles driven</span><span class="n">${totMiles.toLocaleString()}</span><span class="small muted">${esc(sub)}</span></div>
    <div class="card tile"><span class="small muted">Pre-trips done</span><span class="n">${rows.reduce((t, r) => t + r.trips, 0)}</span></div>
    <div class="card tile"><span class="small muted">Service entries</span><span class="n">${svc.length}</span></div>
    <div class="card tile"><span class="small muted">Plates due in 45 days</span><span class="n ${soon.length ? 't-warn' : ''}">${soon.length}</span></div>
  </section>
  <section class="card flush"><div class="tablewrap"><table><thead><tr><th>Unit</th><th>Start mi</th><th>End mi</th><th>Miles</th><th>Pre-trips</th><th>Last oil change</th><th>Mi since oil</th><th>Last tire work</th><th>Plate renewal</th></tr></thead><tbody>
  ${rows.map((r) => `<tr><td><a class="tag" href="#/machine/${encodeURIComponent(r.a.id)}" style="text-decoration:none">${esc(r.a.id.replace(/^FUSE-/, ''))}</a><div class="tiny muted">${esc(r.a.name)}</div></td>
    <td>${mi(r.start)}</td><td>${mi(r.end)}</td><td style="font-weight:700">${mi(r.miles)}</td><td>${r.trips}${r.tripFails ? ` <span class="t-bad">(${r.tripFails} failed)</span>` : ''}</td>
    <td class="small">${isVeh(r.a.id) ? (r.oil ? `${esc(fmtDate(r.oil.done_on))}${r.oil.odometer != null ? ' @ ' + mi(r.oil.odometer) : ''}` : 'None logged') : '—'}</td><td>${isVeh(r.a.id) ? mi(r.oilSince) : '—'}</td>
    <td class="small">${r.tire ? `${esc(fmtDate(r.tire.done_on))} · ${esc(r.tire.title)}` : 'None logged'}</td>
    <td class="small ${r.plan && soon.includes(r) ? 't-warn' : ''}">${r.plan && r.plan.next_due ? esc(fmtDate(r.plan.next_due)) : '—'}</td></tr>`).join('') || '<tr><td colspan="9" class="muted" style="padding:28px;text-align:center">No vehicles set up.</td></tr>'}
  </tbody></table></div></section>
  <section class="card flush"><h2 style="padding:16px 20px 0;margin:0">Service logged in this range</h2><div class="tablewrap"><table><thead><tr><th>Date</th><th>Unit</th><th>Type</th><th>What was done</th><th>Odometer</th><th>By</th></tr></thead><tbody>
  ${svc.map((l) => `<tr><td style="white-space:nowrap">${esc(fmtDate(l.done_on))}</td><td class="tag">${esc(l.a.id.replace(/^FUSE-/, ''))}</td><td>${esc(LOG_KIND[l.kind] || l.kind)}</td><td>${esc(l.title)}${l.notes ? `<div class="tiny muted">${esc(l.notes)}</div>` : ''}</td><td>${mi(l.odometer)}</td><td class="small">${esc(l.done_by)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted" style="padding:20px;text-align:center">No service logged in this range.</td></tr>'}
  </tbody></table></div></section>`);
  wireRange('vehicles');
  $('#csv').addEventListener('click', () => csvDownload(`vehicles-${f.from}-to-${f.to}.csv`, [
    ['Vehicle report', sub], [],
    ['Unit', 'Name', 'Start mi', 'End mi', 'Miles', 'Pre-trips', 'Failed pre-trips', 'Last oil change', 'Oil change odometer', 'Miles since oil', 'Last tire work', 'Tire work date', 'Plate renewal due'],
    ...rows.map((r) => [r.a.id, r.a.name, r.start ?? '', r.end ?? '', r.miles ?? '', r.trips, r.tripFails, r.oil ? r.oil.done_on : '', r.oil && r.oil.odometer != null ? r.oil.odometer : '', r.oilSince ?? '', r.tire ? r.tire.title : '', r.tire ? r.tire.done_on : '', r.plan && r.plan.next_due ? r.plan.next_due : '']),
    [], ['Service logged'], ['Date', 'Unit', 'Type', 'What was done', 'Details', 'Odometer', 'By'],
    ...svc.map((l) => [l.done_on, l.a.id, LOG_KIND[l.kind] || l.kind, l.title, l.notes || '', l.odometer ?? '', l.done_by])]));
  $('#pdf').addEventListener('click', () => printReport('Vehicle & Trailer Report', sub, `
    <div class="tiles"><div class="tile">Miles driven<b>${totMiles.toLocaleString()}</b></div><div class="tile">Pre-trips<b>${rows.reduce((t, r) => t + r.trips, 0)}</b></div><div class="tile">Service entries<b>${svc.length}</b></div><div class="tile">Plates due in 45 days<b>${soon.length}</b></div></div>
    ${pTable(['Unit', 'Start mi', 'End mi', 'Miles', 'Pre-trips', 'Last oil change', 'Mi since oil', 'Last tire work', 'Plate due'], rows.map((r) => [`<b>${esc(r.a.id.replace(/^FUSE-/, ''))}</b><br><span class="muted">${esc(r.a.name)}</span>`, mi(r.start), mi(r.end), `<b>${mi(r.miles)}</b>`, r.trips + (r.tripFails ? ` <span class="bad">(${r.tripFails} failed)</span>` : ''), isVeh(r.a.id) ? (r.oil ? `${esc(fmtDate(r.oil.done_on))}${r.oil.odometer != null ? ' @ ' + mi(r.oil.odometer) : ''}` : 'None logged') : '—', isVeh(r.a.id) ? mi(r.oilSince) : '—', r.tire ? `${esc(fmtDate(r.tire.done_on))} · ${esc(r.tire.title)}` : 'None logged', r.plan && r.plan.next_due ? esc(fmtDate(r.plan.next_due)) : '—']))}
    <h2>Service logged</h2>${pTable(['Date', 'Unit', 'Type', 'What was done', 'Odometer', 'By'], svc.map((l) => [esc(fmtDate(l.done_on)), esc(l.a.id.replace(/^FUSE-/, '')), esc(LOG_KIND[l.kind] || l.kind), esc(l.title) + (l.notes ? `<br><span class="muted">${esc(l.notes)}</span>` : ''), mi(l.odometer), esc(l.done_by)]))}`));
}, { admin: true });

// ---------------------------------------------------------------- repairs and downtime
route('/reports/repairs', async () => {
  app.innerHTML = officeShell('/reports', '<div class="loading">Loading…</div>');
  await loadCore();
  const qs = query();
  const monthAgo = new Date(Date.now() - 30 * 86400000).toLocaleDateString('en-CA');
  const f = { from: qs.get('from') || monthAgo, to: qs.get('to') || shopToday(), dept: qs.get('dept') || '' };
  const t0 = new Date(f.from + 'T00:00:00').getTime(), t1 = Math.min(new Date(f.to + 'T23:59:59.999').getTime(), Date.now());
  const [probs, chg, logs] = await Promise.all([
    q(sb.from('problems').select('asset_id,new_status,category,description,loto,reported_by,created_at').gte('created_at', f.from + 'T00:00:00').lte('created_at', f.to + 'T23:59:59.999').order('created_at', { ascending: false }).limit(5000)),
    q(sb.from('status_changes').select('asset_id,new_status,created_at').lte('created_at', f.to + 'T23:59:59.999').order('created_at').limit(20000)),
    q(sb.from('maintenance_logs').select('asset_id,kind,title,notes,done_by,done_on,odometer').gte('done_on', f.from).lte('done_on', f.to).order('done_on', { ascending: false }).limit(5000)),
  ]);
  // Hours spent down / limited inside the range, from the status change history.
  const hrs = {};
  const byAsset = {}; chg.forEach((c) => { (byAsset[c.asset_id] = byAsset[c.asset_id] || []).push(c); });
  Object.entries(byAsset).forEach(([id, list]) => {
    const h = { down: 0, limited: 0 };
    list.forEach((c, i) => {
      if (c.new_status !== 'down' && c.new_status !== 'limited') return;
      const s = new Date(c.created_at).getTime(), e = i + 1 < list.length ? new Date(list[i + 1].created_at).getTime() : Date.now();
      const ov = Math.min(e, t1) - Math.max(s, t0);
      if (ov > 0) h[c.new_status] += ov / 3600000;
    });
    hrs[id] = h;
  });
  const inDept = (id) => { const a = core.assetById[id]; return a && (!f.dept || a.department === f.dept || a.shared.includes(f.dept)); };
  const ids = new Set([...probs.map((p) => p.asset_id), ...logs.map((l) => l.asset_id), ...Object.keys(hrs).filter((id) => hrs[id].down + hrs[id].limited > 0)].filter(inDept));
  const rows = [...ids].map((id) => ({ a: core.assetById[id], probs: probs.filter((p) => p.asset_id === id).length, down: (hrs[id] || {}).down || 0, limited: (hrs[id] || {}).limited || 0, repairs: logs.filter((l) => l.asset_id === id && l.kind === 'repair').length, work: logs.filter((l) => l.asset_id === id).length }))
    .sort((x, y) => y.down - x.down || y.probs - x.probs || (x.a.id < y.a.id ? -1 : 1));
  const P = probs.filter((p) => inDept(p.asset_id)), L = logs.filter((l) => inDept(l.asset_id));
  const h1 = (v) => (v ? (Math.round(v * 10) / 10).toLocaleString() : '0');
  const totDown = rows.reduce((t, r) => t + r.down, 0);
  const sub = `${fmtDate(f.from)} to ${fmtDate(f.to)}${f.dept ? ' · ' + f.dept : ''}`;
  const ST = { down: 'Down', limited: 'Limited', running: 'Running' };
  app.innerHTML = officeShell('/reports', `
  <div class="head"><div><h1>Reports${helpLink('reports')}</h1><p class="muted" style="margin:4px 0 0">Repairs and downtime: problems reported, hours each machine spent Down or Limited (from its status history), and repairs and other work logged.</p></div>${exportBtns}</div>
  ${reportTabs('repairs')}
  ${rangeForm(f, selOpt('dept', [['', 'All departments'], ...core.depts.map((d) => [d, d])], f.dept, 'Department'))}
  <section class="grid g4">
    <div class="card tile"><span class="small muted">Problems reported</span><span class="n">${P.length}</span><span class="small muted">${esc(sub)}</span></div>
    <div class="card tile"><span class="small muted">Hours down</span><span class="n ${totDown ? 't-bad' : ''}">${h1(totDown)}</span></div>
    <div class="card tile"><span class="small muted">Repairs logged</span><span class="n">${L.filter((l) => l.kind === 'repair').length}</span></div>
    <div class="card tile"><span class="small muted">All work logged</span><span class="n">${L.length}</span></div>
  </section>
  <section class="card flush"><h2 style="padding:16px 20px 0;margin:0">By machine</h2><div class="tablewrap"><table><thead><tr><th>Machine</th><th>Department</th><th>Problems</th><th>Hours down</th><th>Hours limited</th><th>Repairs</th><th>All work logged</th></tr></thead><tbody>
  ${rows.map((r) => `<tr><td><a class="tag" href="#/machine/${encodeURIComponent(r.a.id)}" style="text-decoration:none">${esc(r.a.id)}</a><div class="tiny muted">${esc(r.a.name)}</div></td><td class="small">${esc(r.a.department)}</td><td>${r.probs}</td><td class="${r.down ? 't-bad' : ''}" style="font-weight:700">${h1(r.down)}</td><td>${h1(r.limited)}</td><td>${r.repairs}</td><td>${r.work}</td></tr>`).join('') || '<tr><td colspan="7" class="muted" style="padding:28px;text-align:center">No problems, downtime or work logged in this range.</td></tr>'}
  </tbody></table></div></section>
  <section class="card flush"><h2 style="padding:16px 20px 0;margin:0">Problems reported</h2><div class="tablewrap"><table><thead><tr><th>When</th><th>Machine</th><th>Set to</th><th>Problem</th><th>Reported by</th></tr></thead><tbody>
  ${P.map((p) => `<tr><td style="white-space:nowrap">${esc(fmtTime(p.created_at))}</td><td class="tag">${esc(p.asset_id)}</td><td>${esc(ST[p.new_status] || p.new_status || '')}${p.loto ? ' · LOTO' : ''}</td><td>${p.category ? `<b>${esc(p.category)}</b> · ` : ''}${esc(p.description)}</td><td class="small">${esc(p.reported_by)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted" style="padding:20px;text-align:center">None.</td></tr>'}
  </tbody></table></div></section>
  <section class="card flush"><h2 style="padding:16px 20px 0;margin:0">Repairs and work logged</h2><div class="tablewrap"><table><thead><tr><th>Date</th><th>Machine</th><th>Type</th><th>What was done</th><th>By</th></tr></thead><tbody>
  ${L.map((l) => `<tr><td style="white-space:nowrap">${esc(fmtDate(l.done_on))}</td><td class="tag">${esc(l.asset_id)}</td><td>${esc(LOG_KIND[l.kind] || l.kind)}</td><td>${esc(l.title)}${l.notes ? `<div class="tiny muted">${esc(l.notes)}</div>` : ''}</td><td class="small">${esc(l.done_by)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted" style="padding:20px;text-align:center">None.</td></tr>'}
  </tbody></table></div></section>`);
  wireRange('repairs');
  $('#csv').addEventListener('click', () => csvDownload(`repairs-downtime-${f.from}-to-${f.to}.csv`, [
    ['Repairs and downtime', sub], [],
    ['Machine ID', 'Machine', 'Department', 'Problems', 'Hours down', 'Hours limited', 'Repairs', 'All work logged'],
    ...rows.map((r) => [r.a.id, r.a.name, r.a.department, r.probs, Math.round(r.down * 10) / 10, Math.round(r.limited * 10) / 10, r.repairs, r.work]),
    [], ['Problems reported'], ['When', 'Machine ID', 'Set to', 'Category', 'Problem', 'LOTO', 'Reported by'],
    ...P.map((p) => [fmtTime(p.created_at), p.asset_id, ST[p.new_status] || p.new_status || '', p.category || '', p.description, p.loto ? 'Yes' : '', p.reported_by]),
    [], ['Repairs and work logged'], ['Date', 'Machine ID', 'Type', 'What was done', 'Details', 'By'],
    ...L.map((l) => [l.done_on, l.asset_id, LOG_KIND[l.kind] || l.kind, l.title, l.notes || '', l.done_by])]));
  $('#pdf').addEventListener('click', () => printReport('Repairs & Downtime Report', sub, `
    <div class="tiles"><div class="tile">Problems reported<b>${P.length}</b></div><div class="tile">Hours down<b>${h1(totDown)}</b></div><div class="tile">Repairs logged<b>${L.filter((l) => l.kind === 'repair').length}</b></div><div class="tile">All work logged<b>${L.length}</b></div></div>
    <h2>By machine</h2>${pTable(['Machine', 'Department', 'Problems', 'Hours down', 'Hours limited', 'Repairs', 'All work'], rows.map((r) => [`<b>${esc(r.a.id)}</b><br><span class="muted">${esc(r.a.name)}</span>`, esc(r.a.department), r.probs, r.down ? `<span class="bad">${h1(r.down)}</span>` : '0', h1(r.limited), r.repairs, r.work]))}
    <h2>Problems reported</h2>${pTable(['When', 'Machine', 'Set to', 'Problem', 'Reported by'], P.map((p) => [esc(fmtTime(p.created_at)), esc(p.asset_id), esc(ST[p.new_status] || p.new_status || '') + (p.loto ? ' · LOTO' : ''), (p.category ? `<b>${esc(p.category)}</b> · ` : '') + esc(p.description), esc(p.reported_by)]))}
    <h2>Repairs and work logged</h2>${pTable(['Date', 'Machine', 'Type', 'What was done', 'By'], L.map((l) => [esc(fmtDate(l.done_on)), esc(l.asset_id), esc(LOG_KIND[l.kind] || l.kind), esc(l.title) + (l.notes ? `<br><span class="muted">${esc(l.notes)}</span>` : ''), esc(l.done_by)]))}`));
}, { admin: true });

// ---------------------------------------------------------------- monthly OSHA self-inspection
// One per department (Welding, Machine Shop, Pre-Fab to start). Owned by Building Safety, shared with the department,
// so that department's supervisor sees it; Building Safety sees them all. Due by the 3rd Thursday of the month.
// Answers are Yes / No / N/A (N/A passes). A No needs a comment and sends the inspection to Exceptions as a failed item.
const ssiDepts = (a) => (a.shared || []).filter((d) => d !== a.department);
const ssiDue = () => !!(core && core.ssiStatus && core.ssiStatus.some((s) => s.state === 'due'));
async function ssiSupervisors() {
  try { return await q(sb.rpc('self_inspection_supervisors')); } catch (e) { return []; }
}

route('/safety', async () => {
  app.innerHTML = officeShell('/safety', '<div class="loading">Loading…</div>');
  await loadCore();
  const list = core.assets.filter((a) => a.isSSI && a.status !== 'retired').sort((x, y) => ssiDepts(x).join().localeCompare(ssiDepts(y).join()));
  const st = core.ssiStatus;
  const ids = st.map((s) => s.checklist_id);
  const [drafts, past, sups] = await Promise.all([
    ids.length ? q(sb.from('inspection_drafts').select('checklist_id,period_start,answers,saved_by,saved_at').in('checklist_id', ids)) : [],
    ids.length ? q(sb.from('inspections').select('checklist_id,period_start,performed_by,performed_at,result,answers').in('checklist_id', ids).order('performed_at', { ascending: false }).limit(200)) : [],
    ssiSupervisors(),
  ]);
  const supOf = (d) => sups.filter((x) => (x.departments || []).includes(d)).map((x) => x.name);
  const nNo = (r) => (r.answers || []).filter((x) => x.answer === 'no').length;
  const doneText = (r) => `${fmtDate(String(r.performed_at).slice(0, 10))} by ${r.performed_by}${nNo(r) ? ` · ${nNo(r)} item${nNo(r) > 1 ? 's' : ''} No` : ''}`;
  const monthName = st[0] ? new Date(st[0].period_start + 'T12:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '';
  const due = st[0] ? st[0].due_by : null;
  const rows = list.map((a) => {
    const s = st.find((x) => x.asset_id === a.id);
    if (!s) return '';
    const dr = drafts.find((x) => x.checklist_id === s.checklist_id && x.period_start === s.period_start);
    const mine = past.filter((r) => r.checklist_id === s.checklist_id);
    const cur = mine.find((r) => r.period_start === s.period_start);
    const prev = mine.find((r) => r.period_start < s.period_start);
    const late = s.state === 'due' && shopToday() > s.due_by;
    const status = cur ? chip(nNo(cur) ? `Done – ${nNo(cur)} No` : 'Done', nNo(cur) ? 'c-info' : 'c-ok') + `<div class="tiny muted" style="margin-top:4px">${esc(doneText(cur))}</div>`
      : dr ? chip(late ? 'Late – in progress' : 'In progress', late ? 'c-bad' : 'c-warn') + `<div class="tiny muted" style="margin-top:4px">${Object.keys(dr.answers || {}).length} answered · saved ${esc(fmtTime(dr.saved_at))} by ${esc(dr.saved_by)}</div>`
      : chip(late ? 'Missed' : 'Not started', late ? 'c-bad' : 'c-acc');
    const depts = ssiDepts(a);
    const who = depts.flatMap(supOf);
    return `<tr><td><b class="tag">${esc(depts.join(', ') || a.location)}</b><div class="tiny muted">${esc(a.id)}</div></td>
      <td>${who.length ? esc(who.join(', ')) : '<span class="t-warn small">No supervisor set</span>'}</td>
      <td>${status}</td>
      <td class="small muted">${prev ? esc(doneText(prev)) : 'None yet'}</td>
      <td style="white-space:nowrap"><a class="btn sm ${cur ? '' : 'primary'}" href="#/safety/${s.checklist_id}">${cur ? 'View / redo' : dr ? 'Continue' : 'Start'}</a> <a class="btn sm" href="#/machine/${encodeURIComponent(a.id)}">History</a></td></tr>`;
  }).join('');
  const have = new Set(list.flatMap(ssiDepts));
  const canAdd = core.depts.filter((d) => d !== 'Building Safety' && !have.has(d));
  app.innerHTML = officeShell('/safety', `
  <div class="head"><div><h1>Monthly OSHA Self-Inspection${helpLink('safety')}</h1><p class="muted" style="margin:4px 0 0">One per department, done by its supervisor. Owned by Building Safety.</p></div>
    ${due ? chip(`${monthName} · due ${fmtDate(due)}`, 'c-acc') : ''}</div>
  ${list.length ? `<section class="card flush"><div class="tablewrap"><table><thead><tr><th>Department</th><th>Supervisor</th><th>${esc(monthName)}</th><th>Last month</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section>`
    : '<div class="card muted">No self-inspections are set up for your departments.</div>'}
  <p class="small muted" style="margin:0">Due by the 3rd Thursday of each month. The supervisor gets an email the Monday 10 days before, and a reminder the Monday of the due week if it isn't done by the Friday before (Building Safety is copied). Not submitted by the due date: it's recorded as missed and shows on Exceptions.</p>
  ${isAdmin() ? `<section class="card stack"><h2>Add self-inspection for a department</h2>
    <p class="small muted" style="margin:0">Copies the same form to the department. Its supervisor gets the emails, and Building Safety stays the owner. To stop one, mark it Inactive on its page.</p>
    ${canAdd.length ? `<div class="row" style="gap:8px" role="group" aria-label="Department">${canAdd.map((d, i) => `<button type="button" class="pill" data-adddept="${esc(d)}" aria-pressed="${i === 0}">${esc(d)}${supOf(d).length ? ' · ' + esc(supOf(d).join(', ')) : ' · no supervisor'}</button>`).join('')}</div>
    <div class="row"><button type="button" class="btn primary" id="ssiadd">Add self-inspection</button><span class="small muted" id="ssihint"></span></div>` : '<p class="muted" style="margin:0">Every department has one.</p>'}</section>
  <section class="card stack"><h2>Email preview</h2><p class="small muted" style="margin:0">Sends this month's emails for every department to you only (or the test address on Admin › Email), so you can see them before the real ones go out.</p>
    <div class="row"><button type="button" class="btn" data-ssiprev="notice">Email me the due notice</button><button type="button" class="btn" data-ssiprev="reminder">Email me the reminder</button></div></section>` : ''}`, await exceptionBadge());
  let pick = canAdd[0];
  const hint = () => { const h = $('#ssihint'); if (h) h.textContent = pick && !supOf(pick).length ? `${pick} has no supervisor yet. Emails start once one is set on Admin › Logins.` : ''; };
  hint();
  $$('[data-adddept]').forEach((b) => b.addEventListener('click', () => { pick = b.dataset.adddept; $$('[data-adddept]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); hint(); }));
  $$('[data-ssiprev]').forEach((b) => b.addEventListener('click', () => busy(b, async () => {
    const { data, error } = await sb.functions.invoke('notify', { body: { action: 'self_inspection_preview', kind: b.dataset.ssiprev } });
    if (error) { let m = errMsg(error); try { const j = await error.context.json(); if (j && j.error) m = j.error; } catch (_) { /* keep message */ } throw new Error(m); }
    if (data && data.error) throw new Error(data.error);
    toast(`${data.emails || 0} preview email${data.emails === 1 ? '' : 's'} sent.`);
  })));
  const addBtn = $('#ssiadd');
  if (addBtn) addBtn.addEventListener('click', () => busy(addBtn, async () => {
    if (!pick) return;
    const id = await q(sb.rpc('create_self_inspection', { p_department: pick }));
    toast(`Added ${id} for ${pick}`);
    render();
  }));
}, { sup: true });

route('/safety/([0-9a-f-]{36})', async (cid) => {
  app.innerHTML = officeShell('/safety', '<div class="loading">Loading…</div>');
  await loadCore();
  const s = core.ssiStatus.find((x) => x.checklist_id === cid);
  const a = s && core.assetById[s.asset_id];
  if (!s || !a) { app.innerHTML = officeShell('/safety', '<div class="err">This self-inspection isn\'t one of yours, or it isn\'t active.</div><a class="btn" href="#/safety">Back</a>'); return; }
  const [[cl], items, drafts] = await Promise.all([
    q(sb.from('checklists').select('*').eq('id', cid)),
    q(sb.from('checklist_items').select('*').eq('checklist_id', cid).order('seq')),
    q(sb.from('inspection_drafts').select('*').eq('checklist_id', cid).eq('period_start', s.period_start)),
  ]);
  const dr = drafts[0];
  const ans = {}; // seq -> {response, note}
  Object.entries((dr && dr.answers) || {}).forEach(([k, v]) => { if (items.some((it) => it.seq === Number(k))) ans[k] = { response: v.response || '', note: v.note || '' }; });
  const w = getWorker();
  const depts = ssiDepts(a);
  const secs = [];
  items.forEach((it) => { let sec = secs.find((x) => x.name === (it.area || '')); if (!sec) secs.push(sec = { name: it.area || '', items: [] }); sec.items.push(it); });
  const btn = (seq, v, cls, label) => `<button type="button" class="${cls}" data-a="${v}" aria-pressed="${ans[seq] && ans[seq].response === v}">${label}</button>`;
  const firstOpen = secs.findIndex((sec) => sec.items.some((it) => !ans[it.seq]));
  app.innerHTML = officeShell('/safety', `<a href="#/safety" style="font-weight:600;text-decoration:none">← Safety self-inspection</a>
  <div class="head"><div><div class="small muted" style="font-weight:600">${esc(a.id)} · ${esc(cl.doc_id)} · Rev ${cl.revision} · Owner: ${esc(a.department)}${cl.approved_by ? ' · approved by ' + esc(cl.approved_by) : ''}</div>
    <h1 style="margin-top:4px">${esc(cl.title)}</h1></div>
    ${s.state === 'done' ? chip(`Submitted ${fmtDate(String(s.done_at).slice(0, 10))} by ${s.done_by}`, 'c-ok') : chip('Due by ' + fmtDate(s.due_by), shopToday() > s.due_by ? 'c-bad' : 'c-acc')}</div>
  ${s.state === 'done' ? `<div class="notice">This month's inspection is already submitted. Submitting again adds a second record for ${esc(new Date(s.period_start + 'T12:00').toLocaleDateString('en-US', { month: 'long' }))}; the first one is kept. <a href="#/machine/${encodeURIComponent(a.id)}">See it with all answers</a>.</div>` : ''}
  ${dr ? `<div class="notice small">Picked up where ${esc(dr.saved_by)} left off (${esc(fmtTime(dr.saved_at))}).</div>` : ''}
  <form id="ssif" class="stack" style="gap:18px">
    <section class="card grid g4">
      <label>Department<input value="${esc(depts.join(', '))}" readonly style="background:var(--bg)"></label>
      <label>Supervisor<input value="${esc(w ? w.name : '')}" readonly style="background:var(--bg)"></label>
      <label>Date<input value="${esc(fmtDate(shopToday()))}" readonly style="background:var(--bg)"></label>
      <label>Area / Room<input name="area" value="${esc(dr ? dr.area : '')}" placeholder="e.g. Weld bays 1–6"></label>
      <p class="small muted" style="grid-column:1/-1;margin:0">Audit performed by <b>${esc(w ? w.name : '')}</b> (your login). Department, supervisor and date fill in on their own.</p>
    </section>
    <div class="row"><div class="bar" style="flex:1 1 300px"><div id="pbar" style="width:0"></div></div><b id="prog" class="small"></b></div>
    ${secs.map((sec, si) => `<details class="card flush ssi-sec" ${si === (firstOpen < 0 ? 0 : firstOpen) ? 'open' : ''}><summary><span>${esc(sec.name || 'Items')}</span><span class="small muted" style="font-family:Inter,sans-serif;font-weight:600" data-secprog="${si}"></span></summary>
      ${sec.items.map((it) => `<div class="ssi-item${ans[it.seq] && ans[it.seq].response === 'no' ? ' no' : ''}" data-item="${it.seq}">
        <div class="txt"><b class="muted" style="min-width:28px">${it.seq}</b><span>${esc(it.prompt)}${it.criteria ? `<span class="small muted"> · ${esc(it.criteria)}</span>` : ''}</span></div>
        <div class="yn sm" role="group" aria-label="Item ${it.seq}">${btn(it.seq, 'yes', 'ok', 'Yes')}${btn(it.seq, 'no', 'bad', 'No')}${it.input_type === 'yesnona' ? btn(it.seq, 'na', 'na', 'N/A') : ''}</div>
        <input data-note aria-label="Item ${it.seq} comment" value="${esc(ans[it.seq] ? ans[it.seq].note : '')}" placeholder="${ans[it.seq] && ans[it.seq].response === 'no' ? 'Comment required for No: where, and what is being done' : 'Comment (optional)'}">
      </div>`).join('')}</details>`).join('')}
    <label>Other notes (optional)<textarea name="notes" rows="2">${esc(dr ? dr.notes : '')}</textarea></label>
    <div class="row">
      <button class="btn primary big" type="submit" id="ssisub" disabled>Submit inspection</button>
      <button class="btn big" type="button" id="ssisave">Save and finish later</button>
      <span class="small muted" style="flex:1 1 260px">Every item needs Yes, No or N/A. A No needs a comment. Any No sends this to Exceptions as "at least one item failed."</span>
    </div>
  </form>`, await exceptionBadge());
  const update = () => {
    const n = items.filter((it) => ans[it.seq] && ans[it.seq].response).length;
    $('#prog').textContent = `${n} of ${items.length} answered · ${items.filter((it) => ans[it.seq] && ans[it.seq].response === 'no').length} No · ${items.filter((it) => ans[it.seq] && ans[it.seq].response === 'na').length} N/A`;
    $('#pbar').style.width = Math.round((n / (items.length || 1)) * 100) + '%';
    $('#ssisub').disabled = n < items.length;
    secs.forEach((sec, si) => { const el = $(`[data-secprog="${si}"]`); const k = sec.items.filter((it) => ans[it.seq] && ans[it.seq].response).length; el.textContent = k === sec.items.length ? `All ${k} answered` : `${k} of ${sec.items.length}`; });
  };
  update();
  $$('[data-item]').forEach((box) => {
    const seq = box.dataset.item;
    $$('[data-a]', box).forEach((b) => b.addEventListener('click', () => {
      ans[seq] = { response: b.dataset.a, note: (ans[seq] && ans[seq].note) || $('[data-note]', box).value };
      $$('[data-a]', box).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      const no = b.dataset.a === 'no';
      box.classList.toggle('no', no);
      const n = $('[data-note]', box);
      n.placeholder = no ? 'Comment required for No: where, and what is being done' : 'Comment (optional)';
      if (no) n.focus();
      update();
    }));
    $('[data-note]', box).addEventListener('input', (e) => { if (ans[seq]) ans[seq].note = e.target.value; else ans[seq] = { response: '', note: e.target.value }; });
  });
  const saveDraft = async () => {
    const f = formData($('#ssif'));
    const keep = {}; Object.entries(ans).forEach(([k, v]) => { if (v.response || (v.note || '').trim()) keep[k] = { response: v.response, note: (v.note || '').trim() }; });
    await q(sb.from('inspection_drafts').upsert({ checklist_id: cid, period_start: s.period_start, answers: keep, area: f.area || '', notes: f.notes || '', saved_by: getWorker().name, saved_at: new Date().toISOString() }));
  };
  $('#ssisave').addEventListener('click', (e) => busy(e.target, async () => { await saveDraft(); toast('Saved. Pick it up from Safety self-inspection.'); location.hash = '#/safety'; }));
  $('#ssif').addEventListener('submit', (e) => {
    e.preventDefault();
    const missing = items.find((it) => !ans[it.seq] || !ans[it.seq].response);
    if (missing) { toast(`Item ${missing.seq} needs an answer`, true); return; }
    const noNote = items.find((it) => ans[it.seq].response === 'no' && !(ans[it.seq].note || '').trim());
    if (noNote) { const box = $(`[data-item="${noNote.seq}"]`); box.closest('details').open = true; $('[data-note]', box).focus(); toast(`Item ${noNote.seq}: add a comment for the No`, true); return; }
    const f = formData(e.target);
    const answers = items.map((it) => ({ seq: it.seq, area: it.area, prompt: it.prompt, criteria: it.criteria, answer: ans[it.seq].response === 'no' ? 'no' : 'yes', response: ans[it.seq].response, note: (ans[it.seq].note || '').trim() }));
    const failed = answers.filter((x) => x.answer === 'no');
    const notes = [f.area ? 'Area / Room: ' + f.area : '', 'Department: ' + depts.join(', '), f.notes || ''].filter(Boolean).join('\n');
    busy($('#ssisub'), async () => {
      const worker = getWorker();
      await q(sb.from('inspections').insert({ checklist_id: cid, performed_by: worker.name, result: failed.length ? 'fail' : 'pass', answers, notes }));
      await q(sb.from('inspection_drafts').delete().eq('checklist_id', cid).eq('period_start', s.period_start));
      toast(failed.length ? `Submitted. ${failed.length} item${failed.length > 1 ? 's' : ''} answered No – listed on Exceptions.` : 'Submitted. Thank you.');
      location.hash = '#/safety';
    });
  });
}, { sup: true });

// ---------------------------------------------------------------- admin
// A machine's departments are just the boxes checked. The first checked one (in department order) is stored as
// assets.department, which the label, reports and supervisor screens read; the rest go in asset_departments.
function splitDepts(list) {
  const set = new Set(list);
  const ordered = core.depts.filter((d) => set.has(d)).concat(list.filter((d) => !core.depts.includes(d)));
  return { department: ordered[0] || null, shared: ordered.slice(1) };
}
async function saveAssetDepts(id, list) {
  const { department, shared } = splitDepts(list);
  await q(sb.from('assets').update({ department }).eq('id', id));
  await q(sb.from('asset_departments').delete().eq('asset_id', id));
  if (shared.length) await q(sb.from('asset_departments').insert(shared.map((d) => ({ asset_id: id, department: d }))));
}
route('/admin(?:/(people|checklists|machines|holidays|logins|departments|email))?', async (tab) => {
  tab = tab || 'checklists';
  app.innerHTML = officeShell('/admin', '<div class="loading">Loading…</div>');
  await loadCore();
  const tabs = [['checklists', 'Checklists'], ['machines', 'Machines'], ['people', 'People'], ['holidays', 'Holidays']].concat(isAdmin() ? [['departments', 'Departments'], ['logins', 'Logins'], ['email', 'Email']] : []);
  if ((tab === 'departments' || tab === 'logins' || tab === 'email') && !isAdmin()) tab = 'checklists';
  let content = '';
  let hol = [];
  if (tab === 'checklists') {
    const cls = await q(sb.from('checklists').select('*, checklist_items(count)').order('asset_id'));
    const withList = new Set(cls.map((c) => c.asset_id));
    content = `<div class="row" style="justify-content:space-between"><p class="muted" style="margin:0">${cls.length} checklists. ${activeAssets().filter((a) => !withList.has(a.id)).length} machines have none yet.</p><a class="btn primary" href="#/admin/checklist/new">+ New checklist</a></div>
    ${searchBar('checklists', 'Search machine tag or name, checklist, doc ID or department')}
    <section class="card flush"><div class="tablewrap sticky"><table id="ctab"><thead><tr><th>Machine</th><th>Frequency</th><th>Checklist</th><th>Revision</th><th>Approved</th><th></th></tr></thead><tbody>
    ${cls.map((c) => { const ca = core.assetById[c.asset_id] || {}; return `<tr data-q="${sq(c.asset_id, ca.name, ca.cpa_id, ca.department, ca.shared, c.title, c.doc_id, FREQ[c.frequency], c.active ? '' : 'inactive')}"><td class="tag">${esc(c.asset_id)}<div class="tiny muted" style="font-family:Inter;font-weight:400">${esc(core.assetById[c.asset_id] ? core.assetById[c.asset_id].name : '')}</div></td><td>${FREQ[c.frequency]}</td>
      <td>${esc(c.title)}<div class="tiny muted">${esc(c.doc_id)} · ${c.checklist_items[0] ? c.checklist_items[0].count : 0} items${c.active ? '' : ' · inactive'}</div></td><td>Rev ${c.revision}<div class="tiny muted">${fmtShort(c.effective_date)}</div></td>
      <td>${c.approved_by ? esc(c.approved_by) : '<span class="t-bad" style="font-weight:600">Not approved</span>'}</td><td><a class="btn sm" href="#/admin/checklist/${c.id}">Edit</a></td></tr>`; }).join('') || '<tr><td colspan="6" class="muted">None yet.</td></tr>'}
    </tbody></table></div></section>`;
  } else if (tab === 'machines') {
    const inDept = (a, d) => d === a.department || a.shared.includes(d);
    content = `<div class="row" style="justify-content:space-between"><p class="muted" style="margin:0">${core.assets.length} machines (${core.assets.filter((a) => a.needs_review).length} flagged needs review).</p><a class="btn primary" href="#/admin/asset/new">+ Add machine</a></div>
    <section class="card"><p class="small muted" style="margin:0">Check every department each machine belongs to; it shows up in each one that's checked. Changes save as soon as you click.</p></section>
    ${searchBar('machines', 'Search tag, name, FA #, make, model, serial or department')}
    <section class="card flush fit"><div class="tablewrap sticky"><table id="mtab" class="compact"><thead><tr><th>Tag</th><th>Name</th>${core.depts.map((d) => `<th class="dcol">${esc(d)}</th>`).join('')}<th>Status</th><th data-nosort></th></tr></thead><tbody>
    ${core.assets.map((a) => `<tr data-q="${sq(a.id, a.name, a.cpa_id, a.manufacturer, a.model, a.serial, a.asset_type, STATUS[a.status])}"><td class="tag">${esc(a.id)}</td><td class="nm">${esc(a.name)}${a.needs_review ? ' ' + chip('Needs review', 'c-acc') : ''}</td>
      ${core.depts.map((d) => `<td data-sv="${inDept(a, d) ? 1 : 0}" class="dcol"><input type="checkbox" data-mdep="${esc(a.id)}" value="${esc(d)}" ${inDept(a, d) ? 'checked' : ''} aria-label="${esc(a.id)} in ${esc(d)}" title="${esc(d)}" style="width:20px;height:20px"></td>`).join('')}<td>${statusChip(a.status)}</td><td><a class="btn sm" href="#/admin/asset/${encodeURIComponent(a.id)}">Edit</a></td></tr>`).join('')}
    </tbody></table></div></section>`;
  } else if (tab === 'people') {
    const people = await q(sb.from('people').select('*').order('name'));
    let logins = null, loginErr = '';
    try { logins = {}; (await manageLogin({ action: 'list' })).logins.forEach((l) => { logins[l.login_id] = l; }); } catch (e) { logins = null; loginErr = errMsg(e); }
    const roleSel = (name, val) => `<select name="${name}" aria-label="Login role">${['tablet', 'supervisor', 'admin'].map((r) => `<option ${r === val ? 'selected' : ''}>${r}</option>`).join('')}</select>`;
    const loginCell = (p) => {
      if (!logins) return '<td data-sv=""><span class="muted small">—</span></td>';
      const num = String(p.employee_number || '').trim().toLowerCase();
      if (!num) return '<td data-sv=""><span class="muted small">Needs an employee #</span></td>';
      const l = logins[num];
      const formBody = l ? `<input name="password" type="text" required minlength="6" autocomplete="off" placeholder="New password" aria-label="New password for ${esc(p.name)}" style="max-width:150px"><button class="btn sm dark" type="submit">Save</button>`
        : `${roleSel('role', 'tablet')}<input name="password" type="text" required minlength="6" autocomplete="off" placeholder="Starting password" aria-label="Starting password for ${esc(p.name)}" style="max-width:150px"><button class="btn sm dark" type="submit">Create</button>`;
      return `<td data-sv="${l ? esc(l.role || 'login') : ''}"><div class="row" style="gap:6px">${l ? chip(l.role || 'login', l.role === 'admin' ? 'c-info' : l.role === 'supervisor' ? 'c-acc' : 'c-ok') : '<span class="muted small">No login</span>'}
        <button class="btn sm" type="button" data-ltog="${p.id}">${l ? 'Reset password' : 'Create login'}</button></div>
        <form data-lform="${p.id}" data-act="${l ? 'reset' : 'create'}" data-num="${esc(num)}" data-name="${esc(p.name)}" class="row" style="gap:6px;margin-top:6px" hidden>${formBody}</form></td>`;
    };
    content = `<section class="card"><h2>Add a person</h2><form id="pf" class="stack">
      <div class="row" style="align-items:flex-end">
      <label>Employee #<input name="employee_number" required autocapitalize="off" style="max-width:120px"></label>
      <label style="flex:1 1 220px">Full name<input name="name" required></label>
      <label>Department<select name="department"><option value="">—</option>${core.depts.map((d) => `<option>${esc(d)}</option>`).join('')}</select></label>
      <label>Job title<input name="role_label" value="Operator"></label></div>
      ${logins ? `<div class="row" style="align-items:flex-end">
      <label>Login<select name="login_role"><option value="">No login</option>${['tablet', 'supervisor', 'admin'].map((r) => `<option ${r === 'tablet' ? 'selected' : ''} value="${r}">${r}</option>`).join('')}</select></label>
      <label>Starting password<input name="password" type="text" minlength="6" autocomplete="off" placeholder="At least 6 characters" style="max-width:200px"></label>
      <button class="btn primary" type="submit">Add</button></div>
      <p class="small muted" style="margin:0">To edit someone, change their employee #, name, department or job title right in the table below; it saves when you click away. They sign in with their employee number and this password. <b>tablet</b> logins only see the floor screens; <b>supervisor</b> and <b>admin</b> also get the office screens (set a supervisor's departments on the Logins tab).</p>`
        : `<div class="row"><button class="btn primary" type="submit">Add</button></div><p class="err" style="margin:0">Logins can't be created from here right now: ${esc(loginErr)}</p>`}
      </form></section>
    ${searchBar('people', 'Search employee #, name, department or job title')}
    <section class="card flush"><div class="tablewrap sticky"><table id="ptab"><thead><tr><th>Employee #</th><th>Name</th><th>Department</th><th>Job title</th><th>Status</th><th>Login</th><th data-nosort></th></tr></thead><tbody>
    ${people.map((p) => `<tr data-q="${sq(p.employee_number, p.name, p.department, p.role_label, p.active ? '' : 'inactive', logins && p.employee_number && logins[String(p.employee_number).trim().toLowerCase()] ? logins[String(p.employee_number).trim().toLowerCase()].role : '')}"${p.active ? '' : ' style="opacity:.55"'}><td data-sv="${esc(p.employee_number || '')}"><input data-pnum="${p.id}" value="${esc(p.employee_number || '')}" aria-label="Employee number for ${esc(p.name)}" style="max-width:110px"></td><td data-sv="${esc(p.name)}"><input data-pnm="${p.id}" value="${esc(p.name)}" required aria-label="Name for ${esc(p.name)}" style="font-weight:600;min-width:180px"></td>
      <td data-sv="${esc(p.department || '')}"><select data-pdept="${p.id}" aria-label="Department for ${esc(p.name)}"><option value="">—</option>${core.depts.map((d) => `<option ${d === p.department ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></td>
      <td data-sv="${esc(p.role_label || '')}"><input data-prl="${p.id}" value="${esc(p.role_label || '')}" aria-label="Job title for ${esc(p.name)}" style="max-width:140px"></td>
      <td>${!p.confirmed ? chip('Added on a tablet – confirm', 'c-acc') : p.active ? chip('Active', 'c-ok') : chip('Inactive', 'c-grey')}</td>
      ${loginCell(p)}
      <td class="row" style="gap:6px">${!p.confirmed ? `<button class="btn sm" data-pconf="${p.id}">Confirm</button>` : ''}<button class="btn sm" data-pact="${p.id}" data-on="${p.active ? 0 : 1}">${p.active ? 'Deactivate' : 'Activate'}</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No people yet. Add each employee with their employee number. Deactivate (never delete) anyone who leaves: they cannot sign in, and their history stays.</td></tr>'}
    </tbody></table></div></section>`;
  } else if (tab === 'holidays') {
    hol = await q(sb.from('holidays').select('*').order('day', { ascending: false }));
    content = `<section class="card"><h2>Shop holidays</h2><p class="small muted">Daily checks aren't due on weekends or these days, so they won't show up as missed, and the exception email isn't sent.</p>
      <p class="small" style="margin:0 0 12px"><b>Every year, automatically:</b> New Year's Day, Good Friday, Memorial Day, Independence Day, Labor Day, Thanksgiving and the day after, and Christmas Day. One that falls on a Saturday is taken the Friday before; on a Sunday, the Monday after. The site fills in this year and the next two. Add any extra days off (like Christmas Eve) below.</p>
      <form id="hf" class="row" style="align-items:flex-end"><label>Date<input type="date" name="day" required></label><label style="flex:1 1 220px">Name<input name="name" required placeholder="e.g. Thanksgiving"></label><button class="btn primary" type="submit">Add</button></form></section>
    ${searchBar('holidays', 'Search holiday name or date')}
    <section class="card flush"><div class="tablewrap sticky"><table id="htab"><thead><tr><th>Date</th><th>Holiday</th><th>Added by</th><th></th></tr></thead><tbody>
    ${hol.map((h) => `<tr data-q="${sq(h.name, h.day, fmtDate(h.day), new Date(h.day + 'T12:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long' }))}"><td>${fmtDate(h.day)} <span class="tiny muted">${new Date(h.day + 'T12:00').toLocaleDateString('en-US', { weekday: 'short' })}</span></td><td>${esc(h.name)}</td><td>${h.source === 'rule' ? chip('Every year', 'c-info') : chip('Added by hand', 'c-grey')}</td><td>${h.source === 'rule' ? '' : `<button class="btn sm danger" data-hdel="${h.day}">Remove</button>`}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">None yet.</td></tr>'}</tbody></table></div></section>`;
  } else if (tab === 'departments') {
    const [drows, dppl, dprofs] = await Promise.all([
      q(sb.from('departments').select('*').order('sort').order('name')),
      q(sb.from('people').select('department,active')),
      q(sb.from('profiles').select('departments,role')),
    ]);
    const cnt = (d) => ({
      own: core.assets.filter((a) => a.department === d).length,
      shared: core.assets.filter((a) => a.shared.includes(d)).length,
      people: dppl.filter((x) => x.department === d).length,
      sups: dprofs.filter((x) => (x.departments || []).includes(d)).length,
    });
    content = `<section class="card"><h2>Add a department</h2><p class="small muted">Departments show up in the machine, people and supervisor-login dropdowns. Lower order numbers list first. Renaming carries over to every machine, person and supervisor login that uses it.</p>
      <form id="df" class="row" style="align-items:flex-end"><label style="flex:1 1 220px">Name<input name="name" required maxlength="60" placeholder="e.g. Shipping"></label><label style="width:110px">Order<input type="number" name="sort" step="1" value="${(drows.reduce((m, d) => Math.max(m, d.sort || 0), 0)) + 10}"></label><button class="btn primary" type="submit">Add</button></form></section>
    ${searchBar('departments', 'Search department')}
    <section class="card flush"><div class="tablewrap sticky"><table id="dtab"><thead><tr><th>Name</th><th>Order</th><th>Machines (owner)</th><th>Also used by</th><th>People</th><th>Supervisors</th><th data-nosort></th></tr></thead><tbody>
    ${drows.map((d) => { const c = cnt(d.name); return `<tr data-q="${sq(d.name)}"><td data-sv="${esc(d.name)}"><input data-dname="${esc(d.name)}" value="${esc(d.name)}" maxlength="60" aria-label="Department name" style="min-width:180px"></td>
      <td data-sv="${d.sort}"><input type="number" step="1" data-dsort="${esc(d.name)}" value="${d.sort}" aria-label="Order" style="width:80px"></td>
      <td data-sv="${c.own}">${c.own}</td><td data-sv="${c.shared}">${c.shared}</td><td data-sv="${c.people}">${c.people}</td><td data-sv="${c.sups}">${c.sups}</td>
      <td class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn sm" data-dsave="${esc(d.name)}">Save</button><button class="btn sm danger" data-ddel="${esc(d.name)}" data-inuse="${c.own + c.people}" data-shared="${c.shared}" data-sups="${c.sups}">Delete</button></td></tr>`; }).join('') || '<tr><td colspan="7" class="muted">None yet.</td></tr>'}
    </tbody></table></div></section>`;
  } else if (tab === 'logins') {
    const allProfs = await q(sb.from('profiles').select('*').order('created_at'));
    const depts = (await q(sb.from('departments').select('name').order('sort'))).map((d) => d.name);
    const ppl = await q(sb.from('people').select('name,employee_number,active'));
    const byNum = {}; ppl.forEach((x) => { if (x.employee_number) byNum[x.employee_number.toLowerCase()] = x; });
    // People deactivated on the People tab are left off this page; their settings are kept for if they're reactivated.
    const profs = allProfs.filter((p) => (byNum[String(p.login_id || '').toLowerCase()] || {}).active !== false);
    const nm = (p) => (byNum[String(p.login_id || '').toLowerCase()] || {}).name || p.display_name || p.login_id || '—';
    const box = (attr, uid, val, on, label, extra = '') => `<label class="small" style="display:inline-flex;flex-direction:row;gap:5px;align-items:center;font-weight:${attr === 'data-pall' ? 700 : 400}"><input type="checkbox" style="height:auto;padding:0;margin:0" ${attr}="${uid}" ${val != null ? `value="${esc(val)}"` : ''} ${on ? 'checked' : ''}>${esc(label)}${extra}</label>`;
    const row = (p) => {
      const office = p.role === 'supervisor' || p.role === 'admin';
      const all = !!p.all_departments;
      return `<tr data-q="${sq(p.login_id, nm(p), p.all_departments && office ? 'everything' : '')}"><td class="small" data-sv="${esc(p.login_id || '')}"><b>${esc(p.login_id || '—')}</b></td>
      <td data-sv="${esc(nm(p))}">${esc(nm(p))}${p.user_id === session.user.id ? ' <span class="small muted">(you)</span>' : ''}<input type="hidden" data-pname="${p.user_id}" value="${esc(p.display_name)}"></td>
      <td><select data-prole="${p.user_id}" aria-label="Role">${['tablet', 'supervisor', 'admin'].map((r) => `<option ${r === p.role ? 'selected' : ''}>${r}</option>`).join('')}</select></td>
      <td>${office ? `${box('data-pall', p.user_id, null, all, 'Everything')}<div class="row" data-pdeps="${p.user_id}" style="gap:4px 12px;flex-wrap:wrap;max-width:480px;margin-top:2px;${all ? 'opacity:.4' : ''}">${depts.map((d) => box('data-pdep', p.user_id, d, !all && (p.departments || []).includes(d), d, d === 'Maintenance' ? ' <span class="muted" style="font-size:11px">(+ its biweekly-and-longer checks in every dept)</span>' : '')).join('')}</div>` : '<span class="muted small">— tablet screens only</span>'}</td>
      <td data-sv="${esc(office ? p.email || '' : '')}">${office ? `<input type="email" data-pemail="${p.user_id}" value="${esc(p.email || '')}" placeholder="name@fusefab.com" aria-label="Email address" style="min-width:200px">` : '<span class="muted small">—</span>'}</td>
      <td><button class="btn sm" data-psave="${p.user_id}">Save</button></td></tr>`;
    };
    const groups = [['admin', 'Admins'], ['supervisor', 'Supervisors'], ['tablet', 'Tablet']];
    content = `<section class="card"><p class="small muted" style="margin-top:0">Add people and their logins on the <a href="#/admin/people">People</a> tab (Create login / Reset password). Change a login's role, departments and email here. Everything = every department. Maintenance includes its biweekly-and-longer checks in every department. Whatever is ticked is what the person sees and what their exception email covers. Nothing ticked = nothing, and no email. Admins still see everything on the site. Tablet logins only use the tablet screens and get no email. To stop someone signing in, deactivate them on People.</p></section>
    ${searchBar('logins', 'Search login, name, role, department or email')}
    <section class="card flush"><div class="tablewrap sticky"><table id="ltab"><thead><tr><th>Login</th><th>Name</th><th data-nosort>Role</th><th data-nosort>Departments</th><th>Email address</th><th data-nosort></th></tr></thead>
    ${groups.map(([r, label]) => { const list = profs.filter((p) => p.role === r).sort((a, b) => nm(a).localeCompare(nm(b))); return list.length ? `<tbody><tr class="grp"><td colspan="6" class="small muted" style="background:var(--grey-bg);font-weight:700">${label} (${list.length})</td></tr>${list.map(row).join('')}</tbody>` : ''; }).join('')}
    </table></div></section>`;
  } else if (tab === 'email') {
    const [es, profs, ppl, logRows, monthRuns] = await Promise.all([
      q(sb.from('email_settings').select('*').eq('id', 1).single()),
      q(sb.from('profiles').select('user_id,login_id,display_name,role,departments,maintenance_all,all_departments,email,notify_digest').in('role', ['supervisor', 'admin'])),
      q(sb.from('people').select('name,employee_number')),
      q(sb.from('email_log').select('created_at,kind,to_address,intended_for,subject,status,error,test').in('kind', ['digest', 'preview', 'test', 'maintenance', 'monthly']).order('created_at', { ascending: false }).limit(25)),
      q(sb.from('email_log').select('created_at,status,error,test,ref').eq('kind', 'monthly_run').order('created_at', { ascending: false }).limit(5)),
    ]);
    const byNum = {}; ppl.forEach((x) => { if (x.employee_number) byNum[x.employee_number.toLowerCase()] = x.name; });
    const nm = (p) => byNum[String(p.login_id || '').toLowerCase()] || p.display_name || p.login_id || '—';
    const scope = (p) => p.all_departments ? 'Everything' : (p.departments || []).join(', ') || '<span class="t-bad">Nothing ticked: no report</span>';
    profs.sort((a, b) => (a.role === b.role ? nm(a).localeCompare(nm(b)) : a.role === 'admin' ? -1 : 1));
    const me = profs.find((p) => p.user_id === session.user.id) || {};
    const hh = es.digest_hour, mm = String(es.digest_minute ?? 0).padStart(2, '0');
    const sendTime = `${hh > 12 ? hh - 12 : hh}:${mm} ${hh >= 12 ? 'pm' : 'am'}`;
    const ready = profs.filter((p) => (p.all_departments || (p.departments || []).length) && String(p.email || '').includes('@')).length;
    const ST = { sent: ['Sent', 'c-ok'], failed: ['Failed', 'c-bad'], nothing_to_send: ['Nothing to send', 'c-grey'], no_provider: ['No email key', 'c-bad'], no_recipients: ['No one to send to', 'c-grey'] };
    const KD = { digest: 'Exception report', preview: 'Preview', test: 'Test email', maintenance: 'Sent to Maintenance', monthly: 'Monthly report' };
    const lastReal = monthRuns.find((r) => !r.test && r.status === 'done');
    const building = monthRuns.find((r) => r.status === 'building' && Date.now() - Date.parse(r.created_at) < 30 * 60e3);
    const lastFail = monthRuns[0] && monthRuns[0].status === 'failed' ? monthRuns[0] : null;
    const monthlyCard = `<section class="card"><h2>Monthly detail report (PDF)</h2>
      <p class="small muted" style="margin-top:0">Sent on the <b>1st of each month at 6:00 am</b>, covering the whole previous month: a summary by department, every missed and skipped check with its review, and every check done with every question and answer. About 150–300 pages, no photos. Test mode above applies to this report too.</p>
      <div class="row" style="gap:10px 28px;align-items:flex-end">
        <label style="display:flex;flex-direction:row;gap:8px;align-items:center;font-weight:700;align-self:center"><input type="checkbox" style="height:auto;padding:0;margin:0" id="mr-on" data-live="${es.monthly_enabled ? 1 : 0}" ${es.monthly_enabled ? 'checked' : ''}> Send the monthly report</label>
        <label style="flex:1 1 240px">Send to<input type="email" id="mr-to1" value="${esc(es.monthly_to1 || '')}" placeholder="name@fusefab.com"></label>
        <label style="flex:1 1 240px">Also send to <span class="small muted">(optional)</span><input type="email" id="mr-to2" value="${esc(es.monthly_to2 || '')}" placeholder="name@fusefab.com"></label>
      </div>
      <p class="small" style="margin:10px 0 0">${es.monthly_enabled ? '<span class="chip c-ok">On</span>' : '<span class="chip c-grey">Off</span> Nothing is sent automatically.'}
        ${lastReal ? ` Last sent ${esc(fmtTime(lastReal.created_at))} (${esc(lastReal.error || '')}).` : ' Not sent yet.'}
        ${building ? ' <span class="chip c-warn">Building a report now</span>' : ''}${lastFail ? ` <span class="t-bad">Last try didn't finish: ${esc(lastFail.error || '')}</span>` : ''}</p>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="mr-save">Save</button><button class="btn" id="mr-test">Send last month's report to me</button></div>
      <p class="small muted" style="margin:8px 0 0">The test copy goes only to you${me.email ? ` (${esc(me.email)})` : ''}, marked [TEST COPY], and takes about a minute to arrive. Before the first full month is over, it sends the current month so far.</p></section>`;
    content = `<section class="card"><h2>Exception report email</h2>
      <p class="small muted" style="margin-top:0">Sent at <b>${sendTime}</b> on workdays (not on shop holidays) to every supervisor and admin login with something ticked on the <a href="#/admin/logins">Logins</a> tab, covering exactly what's ticked. Email addresses are set on the Logins tab too. No email goes out to anyone with nothing to show.</p>
      <div class="row" style="gap:10px 28px;align-items:flex-start">
        <label style="display:flex;flex-direction:row;gap:8px;align-items:center;font-weight:700"><input type="checkbox" style="height:auto;padding:0;margin:0" id="es-on" data-live="${es.digest_enabled && !es.test_mode ? 1 : 0}" ${es.digest_enabled ? 'checked' : ''}> Send the daily report</label>
        <label style="flex:0 0 auto">Send time <span class="small muted">(workdays, Eastern)</span><select id="es-time" aria-label="Send time">${Array.from({ length: (20 - 4) * 4 + 1 }, (_, i) => 4 * 60 + i * 15).map((t) => { const h = Math.floor(t / 60), m = t % 60; return `<option value="${h}:${m}" ${h === hh && m === Number(mm) ? 'selected' : ''}>${h > 12 ? h - 12 : h}:${String(m).padStart(2, '0')} ${h >= 12 ? 'pm' : 'am'}</option>`; }).join('')}</select></label>
        <label style="display:flex;flex-direction:row;gap:8px;align-items:center;font-weight:700"><input type="checkbox" style="height:auto;padding:0;margin:0" id="es-test" ${es.test_mode ? 'checked' : ''}> Test mode</label>
        <label style="flex:1 1 260px">Test address <span class="small muted">(while test mode is on, every email goes here instead, marked [TEST])</span><input type="email" id="es-addr" value="${esc(es.test_address || '')}" placeholder="name@fusefab.com"></label>
      </div>
      <p class="small" style="margin:10px 0 0">${es.digest_enabled ? (es.test_mode ? `<span class="chip c-warn">On, test mode</span> Reports are built for ${ready} ${ready === 1 ? 'person' : 'people'} but all go to the test address.` : `<span class="chip c-ok">On</span> Reports go to ${ready} ${ready === 1 ? 'person' : 'people'}.`) : '<span class="chip c-grey">Off</span> No reports are sent.'}</p>
      <div class="row" style="gap:10px 28px;align-items:flex-end;margin-top:12px"><label style="flex:0 1 340px">Maintenance address <span class="small muted">(failed checks a reviewer marks "Sent to Maintenance" go here)</span><input type="email" id="es-maint" value="${esc(es.maintenance_email || '')}" placeholder="Maintenance@fusefab.com"></label></div>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="es-save">Save</button>
        <button class="btn" id="es-testmail">Send a test email</button>
        <label class="row" style="flex-direction:row;gap:6px;align-items:center;margin:0"><select id="es-pv" aria-label="Whose report to preview">${profs.map((p) => `<option value="${p.user_id}" ${p.user_id === session.user.id ? 'selected' : ''}>${esc(nm(p))}</option>`).join('')}</select><button class="btn" id="es-preview">Preview their report</button></label></div>
      <p class="small muted" style="margin:8px 0 0">Test emails and previews go to the test address, or to your own email (set on the Logins tab) if there isn't one${me.email ? ` (${esc(me.email)})` : ''}. A preview shows that person's report as of right now and goes only to you.</p></section>
    ${monthlyCard}
    <section class="card flush"><div style="padding:16px 22px 4px"><h2 style="margin:0">Recent emails</h2></div><div class="tablewrap sticky"><table><thead><tr><th>When</th><th>What</th><th>To</th><th>Subject</th><th>Result</th></tr></thead><tbody>
    ${logRows.filter((l) => l.to_address || l.status !== 'nothing_to_send' || l.kind === 'digest').map((l) => `<tr><td class="small">${esc(fmtTime(l.created_at))}</td><td class="small">${esc(KD[l.kind] || l.kind)}</td><td class="small">${esc(l.to_address || '—')}${l.intended_for && l.intended_for !== l.to_address ? `<div class="tiny muted">for ${esc(l.intended_for)}</div>` : ''}</td><td class="small">${esc(l.subject || '')}</td><td class="small">${chip(...(ST[l.status] || [l.status, 'c-grey']))}${l.error ? `<div class="tiny t-bad">${esc(l.error)}</div>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nothing sent yet.</td></tr>'}</tbody></table></div></section>`;
  }
  app.innerHTML = officeShell('/admin', `<div class="head"><h1>Admin${helpLink({ checklists: 'checklists', machines: 'admin-machines', people: 'people', logins: 'people' }[tab] || 'settings')}</h1></div>
    <div class="row" role="tablist">${tabs.map(([k, t]) => `<a role="tab" aria-selected="${k === tab}" class="pill" aria-pressed="${k === tab}" href="#/admin/${k}" style="display:inline-flex;align-items:center">${t}</a>`).join('')}</div>${content}`, await exceptionBadge());
  const searchTable = { checklists: '#ctab', machines: '#mtab', people: '#ptab', holidays: '#htab', departments: '#dtab', logins: '#ltab' }[tab];
  if (searchTable) wireSearch(tab, $(searchTable));

  if (tab === 'people') {
    $('#pf').addEventListener('submit', (e) => {
      e.preventDefault(); const f = formData(e.target);
      if (f.login_role && String(f.password || '').length < 6) { toast('Give a starting password of at least 6 characters, or pick No login.', true); return; }
      busy($('button[type=submit]', e.target), async () => {
        const num = f.employee_number.trim();
        await q(sb.from('people').insert({ employee_number: num, name: f.name, department: f.department || null, role_label: f.role_label || 'Operator', confirmed: true }));
        if (f.login_role) {
          try {
            const r = await manageLogin({ action: 'create', employee_number: num, password: f.password, role: f.login_role, name: f.name });
            toast(r.existed ? `Added. ${num} already had a login, so its password and role were updated.` : `Added with a ${f.login_role} login. They sign in as ${num}.`);
          } catch (err) { toast('Person added, but the login was not created: ' + errMsg(err), true); }
        } else toast('Added');
        render();
      });
    });
    makeSortable($('#ptab'), 'people');
    $$('[data-ltog]').forEach((b) => b.addEventListener('click', () => {
      const f = $(`[data-lform="${b.dataset.ltog}"]`); f.hidden = !f.hidden; if (!f.hidden) $('input[name=password]', f).focus();
    }));
    $$('[data-lform]').forEach((form) => form.addEventListener('submit', (e) => {
      e.preventDefault(); const f = formData(form);
      busy($('button[type=submit]', form), async () => {
        const act = form.dataset.act, num = form.dataset.num;
        const r = await manageLogin({ action: act, employee_number: num, password: f.password, role: f.role, name: form.dataset.name });
        toast(act === 'reset' ? `Password changed for ${num}.` : r.existed ? `${num} already had a login. Its password and role were updated.` : `Login created. They sign in as ${num}.`);
        render();
      });
    }));
    $$('[data-pdept]').forEach((s) => s.addEventListener('change', async () => { try { await q(sb.from('people').update({ department: s.value || null }).eq('id', s.dataset.pdept)); s.closest('td').dataset.sv = s.value; toast('Saved'); } catch (e) { toast(errMsg(e), true); } }));
    $$('[data-pnm]').forEach((i) => i.addEventListener('change', async () => {
      if (!i.value.trim()) { toast('Name can\'t be blank.', true); i.value = i.closest('td').dataset.sv; return; }
      try { await q(sb.from('people').update({ name: i.value.trim() }).eq('id', i.dataset.pnm)); i.closest('td').dataset.sv = i.value.trim(); toast('Saved'); } catch (e) { toast(errMsg(e), true); }
    }));
    $$('[data-prl]').forEach((i) => i.addEventListener('change', async () => { try { await q(sb.from('people').update({ role_label: i.value.trim() || 'Operator' }).eq('id', i.dataset.prl)); i.closest('td').dataset.sv = i.value.trim(); toast('Saved'); } catch (e) { toast(errMsg(e), true); } }));
    $$('[data-pnum]').forEach((i) => i.addEventListener('change', async () => { try { await q(sb.from('people').update({ employee_number: i.value.trim() || null }).eq('id', i.dataset.pnum)); i.closest('td').dataset.sv = i.value.trim(); toast('Saved'); } catch (e) { toast(errMsg(e), true); } }));
    $$('[data-pconf]').forEach((b) => b.addEventListener('click', () => busy(b, async () => { await q(sb.from('people').update({ confirmed: true }).eq('id', b.dataset.pconf)); render(); })));
    $$('[data-pact]').forEach((b) => b.addEventListener('click', () => busy(b, async () => { await q(sb.from('people').update({ active: b.dataset.on === '1', confirmed: true }).eq('id', b.dataset.pact)); render(); })));
  }
  if (tab === 'holidays') {
    $('#hf').addEventListener('submit', (e) => {
      e.preventDefault(); const f = formData(e.target);
      busy($('button', e.target), async () => { if (hol.some((h) => h.day === f.day && h.source === 'rule')) { toast(`${fmtDate(f.day)} is already a holiday every year.`, true); return; } await q(sb.from('holidays').upsert({ day: f.day, name: f.name, source: 'manual' })); toast('Added'); render(); });
    });
    $$('[data-hdel]').forEach((b) => b.addEventListener('click', () => busy(b, async () => { await q(sb.from('holidays').delete().eq('day', b.dataset.hdel)); render(); })));
  }
  if (tab === 'machines') {
    makeSortable($('#mtab'), 'machines');
    $$('[data-mdep]').forEach((c) => c.addEventListener('change', async () => {
      const id = c.dataset.mdep, d = c.value, a = core.assetById[id];
      const boxes = $$(`[data-mdep="${CSS.escape(id)}"]`);
      boxes.forEach((x) => { x.disabled = true; });
      try {
        await saveAssetDepts(id, boxes.filter((x) => x.checked).map((x) => x.value));
        const { department, shared } = splitDepts(boxes.filter((x) => x.checked).map((x) => x.value));
        a.department = department; a.shared = shared;
        c.closest('td').dataset.sv = c.checked ? 1 : 0;
        toast(`${id}: ${c.checked ? 'added to' : 'removed from'} ${d}`);
      } catch (e) { c.checked = !c.checked; toast(errMsg(e), true); }
      boxes.forEach((x) => { x.disabled = false; });
    }));
  }
  if (tab === 'departments') {
    makeSortable($('#dtab'), 'departments');
    const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();
    const taken = (n, except) => core.depts.some((d) => d.toLowerCase() === n.toLowerCase() && d !== except);
    $('#df').addEventListener('submit', (e) => {
      e.preventDefault(); const f = formData(e.target); const name = clean(f.name);
      if (!name) return;
      if (taken(name)) { toast(`There's already a department called ${name}.`, true); return; }
      busy($('button', e.target), async () => { await q(sb.from('departments').insert({ name, sort: parseInt(f.sort, 10) || 0 })); toast('Added ' + name); render(); });
    });
    $$('[data-dsave]').forEach((b) => b.addEventListener('click', () => busy(b, async () => {
      const old = b.dataset.dsave;
      const name = clean($(`[data-dname="${CSS.escape(old)}"]`).value);
      const sort = parseInt($(`[data-dsort="${CSS.escape(old)}"]`).value, 10) || 0;
      if (!name) { toast('Name can\'t be blank.', true); return; }
      if (name !== old && taken(name, old)) { toast(`There's already a department called ${name}.`, true); return; }
      // Machines, shared machines and people follow the rename automatically (foreign keys cascade).
      await q(sb.from('departments').update({ name, sort }).eq('name', old));
      if (name !== old) {
        // Supervisor logins keep their departments as a list, so update those by hand.
        const profs = await q(sb.from('profiles').select('user_id,departments').contains('departments', [old]));
        for (const p of profs) await q(sb.from('profiles').update({ departments: p.departments.map((d) => (d === old ? name : d)) }).eq('user_id', p.user_id));
      }
      toast('Saved'); render();
    })));
    $$('[data-ddel]').forEach((b) => b.addEventListener('click', () => {
      const d = b.dataset.ddel;
      if (+b.dataset.inuse) { toast(`${d} still owns machines or has people in it. Move them to another department first.`, true); return; }
      const notes = [];
      if (+b.dataset.shared) notes.push(`it will be removed from the "also used by" list of ${b.dataset.shared} machine(s)`);
      if (+b.dataset.sups) notes.push(`it will be removed from ${b.dataset.sups} supervisor login(s)`);
      if (!confirm(`Delete the ${d} department?${notes.length ? '\n\nAlso, ' + notes.join(' and ') + '.' : ''}\n\nPast check records are kept.`)) return;
      busy(b, async () => {
        const profs = await q(sb.from('profiles').select('user_id,departments').contains('departments', [d]));
        for (const p of profs) await q(sb.from('profiles').update({ departments: p.departments.filter((x) => x !== d) }).eq('user_id', p.user_id));
        await q(sb.from('departments').delete().eq('name', d));
        toast('Deleted ' + d); render();
      });
    }));
  }
  if (tab === 'logins') {
    makeSortable($('#ltab'), 'logins');
    $$('[data-pall]').forEach((c) => c.addEventListener('change', () => {
      const wrap = $(`[data-pdeps="${c.dataset.pall}"]`);
      if (c.checked) $$('input', wrap).forEach((x) => { x.checked = false; });
      wrap.style.opacity = c.checked ? '.4' : '';
    }));
    $$('[data-pdep]').forEach((c) => c.addEventListener('change', () => {
      const all = $(`[data-pall="${c.dataset.pdep}"]`);
      if (c.checked && all.checked) { all.checked = false; $(`[data-pdeps="${c.dataset.pdep}"]`).style.opacity = ''; }
    }));
    $$('[data-psave]').forEach((b) => b.addEventListener('click', () => busy(b, async () => {
      const uid = b.dataset.psave;
      const upd = { role: $(`[data-prole="${uid}"]`).value, display_name: $(`[data-pname="${uid}"]`).value.trim() };
      // Tablet rows have no boxes or email; their stored settings are left as they are.
      if ($(`[data-pall="${uid}"]`)) {
        upd.all_departments = $(`[data-pall="${uid}"]`).checked;
        upd.departments = upd.all_departments ? [] : $$(`[data-pdep="${uid}"]`).filter((c) => c.checked).map((c) => c.value);
        const addr = $(`[data-pemail="${uid}"]`).value.trim();
        if (addr && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) { toast('That email address doesn\'t look right.', true); return; }
        upd.email = addr || null;
      }
      await q(sb.from('profiles').update(upd).eq('user_id', uid));
      if (uid === session.user.id) profile = null;
      toast('Saved'); render();
    })));
  }
  if (tab === 'email') {
    const notify = async (body) => {
      const { data, error } = await sb.functions.invoke('notify', { body });
      if (error) { let m = errMsg(error); try { const b = await error.context.json(); if (b && b.error) m = b.error; } catch (_) { /* keep message */ } throw new Error(m); }
      if (data && data.error) throw new Error(data.error);
      return data;
    };
    const result = (r, what) => {
      if (r.status === 'sent') toast(`${what} sent.`);
      else if (r.status === 'nothing_to_send') toast(r.message || 'Nothing to show right now, so no email would go out.');
      else if (r.status === 'no_provider') toast('No email key is set in Supabase yet (RESEND_API_KEY).', true);
      else toast(`${what} didn't send: ${r.error || r.status}`, true);
    };
    $('#es-save').addEventListener('click', (e) => busy(e.target, async () => {
      const on = $('#es-on').checked, test = $('#es-test').checked, addr = $('#es-addr').value.trim(), maint = $('#es-maint').value.trim();
      if (maint && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(maint)) { toast('The Maintenance address doesn\'t look right.', true); return; }
      const [th, tm] = $('#es-time').value.split(':').map(Number);
      if (test && on && !addr.includes('@')) { toast('Add a test address, or turn test mode off.', true); return; }
      if (on && !test && $('#es-on').dataset.live !== '1' && !confirm('Turn on the exception report for everyone ticked below? Real emails will go out from the next report time.')) return;
      await q(sb.from('email_settings').update({ digest_enabled: on, test_mode: test, test_address: addr, digest_hour: th, digest_minute: tm, maintenance_email: maint }).eq('id', 1));
      toast('Saved'); render();
    }));
    $('#es-testmail').addEventListener('click', (e) => busy(e.target, async () => result(await notify({ action: 'test', to: $('#es-addr').value.trim() || undefined }), 'Test email')));
    $('#es-preview').addEventListener('click', (e) => busy(e.target, async () => result(await notify({ action: 'preview', user_id: $('#es-pv').value, to: $('#es-addr').value.trim() || undefined }), 'Preview')));
    const okAddr = (a) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a);
    $('#mr-save').addEventListener('click', (e) => busy(e.target, async () => {
      const on = $('#mr-on').checked, to1 = $('#mr-to1').value.trim(), to2 = $('#mr-to2').value.trim();
      if ((to1 && !okAddr(to1)) || (to2 && !okAddr(to2))) { toast('One of the monthly report addresses doesn\'t look right.', true); return; }
      if (on && !to1 && !to2) { toast('Add at least one address for the monthly report.', true); return; }
      if (on && $('#mr-on').dataset.live !== '1' && !confirm(`Turn on the monthly report? It will be emailed to ${[to1, to2].filter(Boolean).join(' and ')} on the 1st of each month at 6:00 am.`)) return;
      await q(sb.from('email_settings').update({ monthly_enabled: on, monthly_to1: to1, monthly_to2: to2 }).eq('id', 1));
      toast('Saved'); render();
    }));
    $('#mr-test').addEventListener('click', (e) => busy(e.target, async () => {
      const { data, error } = await sb.functions.invoke('monthly-report', { body: { action: 'test', to: me.email || $('#es-addr').value.trim() || undefined } });
      if (error) { let m = errMsg(error); try { const b = await error.context.json(); if (b && b.error) m = b.error; } catch (_) { /* keep message */ } toast("The report didn't start: " + m, true); return; }
      if (data && data.error) { toast("The report didn't start: " + data.error, true); return; }
      toast(`Building the report (${data.checks} checks). The test copy should arrive in about a minute.`);
    }));
  }
}, { admin: true });

// ---------------------------------------------------------------- checklist editor
route('/admin/checklist/(new|[0-9a-f-]{36})', async (cid) => {
  app.innerHTML = officeShell('/admin', '<div class="loading">Loading…</div>');
  await loadCore();
  const isNew = cid === 'new';
  let c = { asset_id: query().get('asset') || '', frequency: 'daily', title: '', doc_id: '', revision: 0, est_minutes: '', active: true, approved_by: '' };
  let items = [{ area: '', prompt: '', criteria: '' }];
  if (!isNew) {
    c = (await q(sb.from('checklists').select('*').eq('id', cid)))[0];
    if (!c) throw new Error('Checklist not found');
    items = await q(sb.from('checklist_items').select('*').eq('checklist_id', cid).order('seq'));
  }
  // Approvers: active people with an admin login, shown as "employee # – name".
  const [adminProfs, apPeople] = await Promise.all([q(sb.from('profiles').select('login_id,display_name').eq('role', 'admin')), q(sb.from('people').select('name,employee_number,active'))]);
  const approvers = adminProfs.map((pr) => {
    const per = apPeople.find((x) => x.employee_number && x.employee_number.toLowerCase() === String(pr.login_id || '').toLowerCase());
    return per && per.active === false ? null : { num: per ? per.employee_number : (pr.login_id || ''), name: per ? per.name : pr.display_name };
  }).filter((x) => x && x.name).sort((x, y) => x.name.localeCompare(y.name));
  const draw = () => {
    $('#items').innerHTML = items.map((it, i) => `<div class="qitem" style="gap:8px"><div class="row" style="justify-content:space-between"><b>Item ${i + 1}</b>
      <div class="row" style="gap:6px"><button type="button" class="btn sm" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move item ${i + 1} up">↑</button><button type="button" class="btn sm" data-down="${i}" ${i === items.length - 1 ? 'disabled' : ''} aria-label="Move item ${i + 1} down">↓</button><button type="button" class="btn sm danger" data-del="${i}" aria-label="Remove item ${i + 1}">Remove</button></div></div>
      <div class="grid" style="grid-template-columns:minmax(0,1fr) minmax(0,3fr) minmax(0,1.3fr);gap:10px">
      <label>Area<input data-f="area" data-i="${i}" value="${esc(it.area)}" placeholder="e.g. Chiller"></label>
      <label>Check<input data-f="prompt" data-i="${i}" value="${esc(it.prompt)}" required></label>
      <label>Pass if<input data-f="criteria" data-i="${i}" value="${esc(it.criteria)}" placeholder="e.g. Above 100 psi"></label></div>
      <div class="grid" style="grid-template-columns:minmax(0,1.2fr) repeat(3,minmax(0,1fr));gap:10px">
      <label>Answer type<select data-f="input_type" data-i="${i}"><option value="yesno" ${it.input_type !== 'number' && it.input_type !== 'yesnona' ? 'selected' : ''}>Yes / No</option><option value="yesnona" ${it.input_type === 'yesnona' ? 'selected' : ''}>Yes / No / N/A</option><option value="number" ${it.input_type === 'number' ? 'selected' : ''}>Number (type a reading)</option></select></label>
      ${it.input_type === 'number' ? `<label>Lowest OK<input type="number" step="any" data-f="min_value" data-i="${i}" value="${esc(it.min_value ?? '')}" placeholder="optional"></label>
      <label>Highest OK<input type="number" step="any" data-f="max_value" data-i="${i}" value="${esc(it.max_value ?? '')}" placeholder="optional"></label>
      <label>Unit<input data-f="unit" data-i="${i}" value="${esc(it.unit || '')}" placeholder="e.g. psi"></label>` : `<label>Passing answer<select data-f="pass_answer" data-i="${i}"><option value="yes" ${it.pass_answer !== 'no' ? 'selected' : ''}>Yes passes</option><option value="no" ${it.pass_answer === 'no' ? 'selected' : ''}>No passes</option></select></label>`}</div></div>`).join('');
    $$('#items [data-f]').forEach((inp) => inp.addEventListener('input', () => { items[inp.dataset.i][inp.dataset.f] = inp.value; }));
    $$('#items select[data-f="input_type"]').forEach((sel2) => sel2.addEventListener('change', () => { draw(); }));
    $$('#items [data-del]').forEach((b) => b.addEventListener('click', () => { items.splice(+b.dataset.del, 1); if (!items.length) items.push({ area: '', prompt: '', criteria: '' }); draw(); }));
    $$('#items [data-up]').forEach((b) => b.addEventListener('click', () => { const i = +b.dataset.up; [items[i - 1], items[i]] = [items[i], items[i - 1]]; draw(); }));
    $$('#items [data-down]').forEach((b) => b.addEventListener('click', () => { const i = +b.dataset.down; [items[i + 1], items[i]] = [items[i], items[i + 1]]; draw(); }));
  };
  app.innerHTML = officeShell('/admin', `<a href="#/admin/checklists" style="font-weight:600;text-decoration:none">← Checklists</a>
  <div class="head"><div><h1>${isNew ? 'New checklist' : 'Edit checklist'}${helpLink('checklists')}</h1>${isNew ? '' : `<p class="muted" style="margin:4px 0 0">Currently Rev ${c.revision}, effective ${fmtDate(c.effective_date)}. Saving creates Rev ${c.revision + 1}; past records keep the wording they were answered against.</p>`}</div></div>
  <form id="clf" class="stack" style="gap:18px">
    <section class="card grid g3">
      <label>Machine<select name="asset_id" required ${isNew ? '' : 'disabled'}><option value="">Pick a machine</option>${core.assets.map((a) => `<option value="${esc(a.id)}" ${a.id === c.asset_id ? 'selected' : ''}>${esc(a.id)} – ${esc(a.name)}</option>`).join('')}</select></label>
      <label>Frequency<select name="frequency">${FREQ_ORDER.map((f) => `<option value="${f}" ${f === c.frequency ? 'selected' : ''}>${FREQ[f]}</option>`).join('')}</select></label>
      <label>Title<input name="title" required value="${esc(c.title)}" placeholder="e.g. Daily pre-shift check"></label>
      <label>Document ID<input name="doc_id" value="${esc(c.doc_id)}" placeholder="e.g. CL-PB-001-D"></label>
      <label>Minutes (about)<input name="est_minutes" type="number" min="1" value="${esc(c.est_minutes ?? '')}"></label>
      <label style="flex-direction:row;align-items:center;gap:10px;margin-top:24px"><input type="checkbox" name="active" ${c.active ? 'checked' : ''} style="width:22px;height:22px"> Active (shows on the shop floor)</label>
    </section>
    <section class="stack"><h2>Items</h2><div id="items" class="stack"></div><button type="button" class="btn" id="add" style="align-self:flex-start">+ Add item</button></section>
    <section class="card grid g2">
      <label>What changed and why${isNew ? '' : ' (required)'}<input name="change_note" ${isNew ? '' : 'required'} placeholder="${isNew ? 'First issue' : 'e.g. Added chiller temperature check'}"></label>
      <label>Approved by<select name="approved_by"><option value="">Not approved yet (save as a draft)</option>${approvers.map((x) => `<option value="${esc(x.name)}">${esc(x.num ? x.num + ' – ' : '')}${esc(x.name)}</option>`).join('')}</select></label>
      <p class="small muted" style="grid-column:1/-1;margin:0">ISO 9001: a checklist without an approver shows as "Not approved". Only admins are in the Approved by list. Each save is kept as a revision with today's date.</p>
    </section>
    <div class="row"><button class="btn primary" type="submit">Save ${isNew ? 'checklist' : 'as Rev ' + (c.revision + 1)}</button><a class="btn" href="#/admin/checklists">Cancel</a></div>
  </form>`, await exceptionBadge());
  draw();
  $('#add').addEventListener('click', () => { items.push({ area: '', prompt: '', criteria: '' }); draw(); const ins = $$('#items [data-f="prompt"]'); ins[ins.length - 1].focus(); });
  $('#clf').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = formData(e.target);
    const clean = items.map((it) => {
      const num = it.input_type === 'number';
      const nv = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
      return { area: (it.area || '').trim(), prompt: (it.prompt || '').trim(), criteria: (it.criteria || '').trim(), manual_refs: it.manual_refs || [], input_type: num ? 'number' : it.input_type === 'yesnona' ? 'yesnona' : 'yesno', unit: num ? ((it.unit || '').trim() || null) : null, min_value: num ? nv(it.min_value) : null, max_value: num ? nv(it.max_value) : null, pass_answer: !num && it.pass_answer === 'no' ? 'no' : 'yes' };
    }).filter((it) => it.prompt);
    if (!clean.length) { toast('Add at least one item', true); return; }
    busy($('button[type=submit]', e.target), async () => {
      const rev = isNew ? 1 : c.revision + 1;
      const row = { frequency: f.frequency, title: f.title, doc_id: f.doc_id, est_minutes: f.est_minutes ? Number(f.est_minutes) : null, active: !!f.active, revision: rev, effective_date: shopToday(), approved_by: f.approved_by || '' };
      let id = cid;
      if (isNew) {
        row.asset_id = f.asset_id;
        id = (await q(sb.from('checklists').insert(row).select('id')))[0].id;
      } else {
        await q(sb.from('checklists').update(row).eq('id', cid));
        await q(sb.from('checklist_items').delete().eq('checklist_id', cid));
      }
      const withSeq = clean.map((it, i) => ({ ...it, seq: i + 1, checklist_id: id }));
      await q(sb.from('checklist_items').insert(withSeq));
      await q(sb.from('checklist_revisions').insert({ checklist_id: id, revision: rev, title: f.title, items: withSeq.map(({ checklist_id, ...x }) => x), change_note: f.change_note || 'First issue', approved_by: f.approved_by || '', effective_date: shopToday() }));
      toast(`Saved as Rev ${rev}`);
      location.hash = '#/machine/' + encodeURIComponent(isNew ? f.asset_id : c.asset_id);
    });
  });
}, { admin: true });

// ---------------------------------------------------------------- machine editor
route('/admin/asset/([^/?]+)', async (aid) => {
  app.innerHTML = officeShell('/admin', '<div class="loading">Loading…</div>');
  await loadCore();
  const isNew = aid === 'new';
  const a = isNew ? { id: '', name: '', department: '', shared: [], criticality: 'Medium', status: 'running' } : core.assetById[aid];
  if (!a) throw new Error('Machine not found');
  const tri = (name, v) => `<select name="${name}"><option value="" ${v == null ? 'selected' : ''}>—</option><option value="true" ${v === true ? 'selected' : ''}>Yes</option><option value="false" ${v === false ? 'selected' : ''}>No</option></select>`;
  const inp = (label, name, v, extra) => `<label>${label}<input name="${name}" value="${esc(v ?? '')}" ${extra || ''}></label>`;
  app.innerHTML = officeShell('/admin', `<a href="#/admin/machines" style="font-weight:600;text-decoration:none">← Machines</a>
  <h1>${isNew ? 'Add machine' : 'Edit ' + esc(a.id)}${helpLink('admin-machines')}</h1>
  <form id="af" class="stack" style="gap:18px"><section class="card grid g3">
    ${inp('Fuse Asset ID', 'id', a.id, isNew ? 'required placeholder="FUSE-XXX-001" pattern="[A-Za-z0-9-]+"' : 'disabled')}
    ${inp('Name', 'name', a.name, 'required')}
    ${inp('CPA ID', 'cpa_id', a.cpa_id)}${inp('Type', 'asset_type', a.asset_type)}${inp('Location / bay', 'location', a.location)}
    ${inp('Manufacturer', 'manufacturer', a.manufacturer)}${inp('Model', 'model', a.model)}${inp('Serial number', 'serial', a.serial)}
    <label>Parent machine<select name="parent_id"><option value="">None</option>${core.assets.filter((x) => x.id !== a.id).map((x) => `<option value="${esc(x.id)}" ${x.id === a.parent_id ? 'selected' : ''}>${esc(x.id)}</option>`).join('')}</select></label>
    <label>Criticality<select name="criticality">${['High', 'Medium', 'Low'].map((x) => `<option ${x === a.criticality ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
    ${inp('In service', 'in_service', a.in_service)}
    <label>OSHA regulated${tri('osha', a.osha)}</label><label>Lockout/tagout required${tri('loto', a.loto)}</label><label>Certification required${tri('cert_required', a.cert_required)}</label>
  </section>
  <section class="card"><fieldset style="border:0;padding:0;margin:0"><legend style="font-weight:700;margin-bottom:4px">Departments</legend>
    <p class="small muted" style="margin:0 0 10px">Check every department this machine belongs to.</p>
    <div class="row">${core.depts.map((d) => `<label style="flex-direction:row;align-items:center;font-weight:500"><input type="checkbox" name="shared" value="${esc(d)}" ${a.shared.includes(d) || d === a.department ? 'checked' : ''} style="width:20px;height:20px"> ${esc(d)}</label>`).join('')}</div></fieldset></section>
  <section class="card stack">${isNew ? '' : `<label>Active / Inactive<select name="active"><option value="1" ${a.status !== 'retired' ? 'selected' : ''}>Active – checks come due</option><option value="0" ${a.status === 'retired' ? 'selected' : ''}>Inactive – keep the record, no checks due</option></select></label>`}<label>Notes<textarea name="notes" rows="3">${esc(a.notes || '')}</textarea></label>
    <label style="flex-direction:row;align-items:center;gap:10px;font-weight:500"><input type="checkbox" name="needs_review" ${a.needs_review ? 'checked' : ''} style="width:20px;height:20px"> Needs review (missing details)</label></section>
  <div class="row"><button class="btn primary" type="submit">Save</button><a class="btn" href="#/admin/machines">Cancel</a></div></form>`, await exceptionBadge());
  $('#af').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const g = (k) => (fd.get(k) || '').toString().trim();
    const triV = (k) => (g(k) === '' ? null : g(k) === 'true');
    const id = isNew ? g('id').toUpperCase() : a.id;
    const row = { name: g('name'), cpa_id: g('cpa_id') || null, asset_type: g('asset_type'), location: g('location'), manufacturer: g('manufacturer'), model: g('model'), serial: g('serial'), parent_id: g('parent_id') || null, criticality: g('criticality'), in_service: g('in_service'), osha: triV('osha'), loto: triV('loto'), cert_required: triV('cert_required'), notes: g('notes'), needs_review: fd.get('needs_review') === 'on' };
    const depts = fd.getAll('shared');
    busy($('button[type=submit]', e.target), async () => {
      if (isNew) await q(sb.from('assets').insert({ id, ...row }));
      else await q(sb.from('assets').update(row).eq('id', id));
      if (!isNew) {
        const wantInactive = g('active') === '0', isInactive = a.status === 'retired';
        if (wantInactive !== isInactive) await q(sb.rpc('set_asset_status', { p_asset: id, p_status: wantInactive ? 'retired' : 'running', p_note: wantInactive ? 'Marked inactive in the machine editor' : 'Marked active in the machine editor', p_by: profile.display_name }));
      }
      await saveAssetDepts(id, depts);
      toast('Saved');
      location.hash = '#/machine/' + encodeURIComponent(id);
    });
  });
}, { admin: true });

// ---------------------------------------------------------------- shop floor map
// Zoomable, clickable layout (shop-layout.svg, 1 unit = 1 ft). Pins come from assets.map_x / map_y.
let layoutSvgText = null;
const PIN = {
  down: { fill: '#991B1B', label: 'Down' },
  limited: { fill: '#EAB308', label: 'Limited' },
  overdue: { fill: '#EA580C', label: 'Overdue (a period was missed)' },
  due: { fill: '#2563EB', label: 'Due' },
  done: { fill: '#166534', label: 'Done this period' },
  none: { fill: '#94A3B8', label: 'Nothing due' },
};
// Vehicles and trailers draw as small top-down shapes at real size (feet), pointing along +x, rotated by assets.map_rot.
// Sizes are typical overall length x width for each unit (trailers include the tongue).
const ROAD_SIZE = {
  'FUSE-VEH-1000': [19.5, 6.7], 'FUSE-VEH-1030': [20.5, 7.8], 'FUSE-VEH-1040': [20.5, 7.8], 'FUSE-VEH-1050': [24, 8],
  'FUSE-VEH-1060': [19.5, 6.9], 'FUSE-VEH-1070': [21, 6.8], 'FUSE-VEH-1080': [17.9, 7],
  'FUSE-TRL-T100': [27, 8.5], 'FUSE-TRL-T200': [22, 7], 'FUSE-TRL-T300': [20, 7.5], 'FUSE-TRL-T400': [12, 6],
  'FUSE-TRL-T500': [24, 8.5], 'FUSE-TRL-T600': [29, 8.5],
};
const roadSize = (a) => ROAD_SIZE[a.id] || (/^FUSE-TRL-/.test(a.id) ? [20, 8] : /^FUSE-VEH-/.test(a.id) ? [20, 7] : null);
// Original, generic top-down shapes (front of the vehicle / trailer tongue at +x).
function roadShape(a, fill, sw) {
  const [L, W] = roadSize(a), x0 = -L / 2, y0 = -W / 2, k = 'stroke="#1C1F23" stroke-opacity=".55" stroke-width="' + sw + '"';
  if (/^FUSE-TRL-/.test(a.id)) {
    const t = Math.min(4, L * 0.18), d = L - t;   // tongue length, deck length
    return `<path d="M${x0 + d} ${-W * 0.3} L${L / 2 - 0.4} ${-0.25} L${L / 2} 0 L${L / 2 - 0.4} ${0.25} L${x0 + d} ${W * 0.3}" fill="none" stroke="#1C1F23" stroke-width="${sw * 2.2}" stroke-linejoin="round"/>
      <circle cx="${L / 2 - 0.3}" cy="0" r="0.45" fill="#1C1F23"/>
      <rect x="${x0}" y="${y0}" width="${d}" height="${W}" rx="0.6" fill="${fill}" ${k}/>
      ${[0.3, 0.5, 0.7].map((f) => `<line x1="${x0 + d * f}" y1="${y0}" x2="${x0 + d * f}" y2="${-y0}" stroke="#fff" stroke-opacity=".5" stroke-width="${sw}"/>`).join('')}
      <rect x="${x0 + d * 0.38}" y="${y0 - 0.5}" width="${Math.min(5, d * 0.25)}" height="0.5" fill="#1C1F23"/><rect x="${x0 + d * 0.38}" y="${-y0}" width="${Math.min(5, d * 0.25)}" height="0.5" fill="#1C1F23"/>`;
  }
  if (a.asset_type === 'SUV') {                   // full-size SUV: hood, windshield, one long roof, rear glass
    const hd = L * 0.2;
    return `<rect x="${x0}" y="${y0}" width="${L}" height="${W}" rx="${W * 0.2}" fill="${fill}" ${k}/>
      <rect x="${x0 + 0.5}" y="${y0 + 0.7}" width="${L * 0.05}" height="${W - 1.4}" rx="0.3" fill="#BFE0FF" fill-opacity=".85" ${k}/>
      <rect x="${x0 + 0.5 + L * 0.07}" y="${y0 + 0.8}" width="${L - hd - L * 0.2}" height="${W - 1.6}" rx="0.6" fill="#000" fill-opacity=".14"/>
      <rect x="${x0 + L - hd - L * 0.1}" y="${y0 + 0.6}" width="${L * 0.1}" height="${W - 1.2}" rx="0.5" fill="#BFE0FF" fill-opacity=".9" ${k}/>`;
  }
  const svc = a.asset_type === 'Service Truck';   // single cab with a service body
  if (a.asset_type === 'Flatbed Truck') {         // regular cab with a 14 ft flatbed deck
    const deck = Math.min(14, L * 0.6), cabL = L - deck, xc = x0 + deck;
    return `<rect x="${x0}" y="${y0}" width="${deck}" height="${W}" rx="0.3" fill="${fill}" ${k}/>
      ${[0.25, 0.5, 0.75].map((f) => `<line x1="${x0 + deck * f}" y1="${y0}" x2="${x0 + deck * f}" y2="${-y0}" stroke="#fff" stroke-opacity=".45" stroke-width="${sw}"/>`).join('')}
      <rect x="${xc - 0.6}" y="${y0}" width="0.6" height="${W}" fill="#1C1F23" fill-opacity=".6"/>
      <rect x="${xc + 0.2}" y="${y0 + 0.4}" width="${cabL - 0.2}" height="${W - 0.8}" rx="${W * 0.16}" fill="${fill}" ${k}/>
      <rect x="${xc + cabL * 0.25}" y="${y0 + 0.9}" width="${cabL * 0.3}" height="${W - 1.8}" rx="0.4" fill="#000" fill-opacity=".15"/>
      <rect x="${xc + cabL * 0.55}" y="${y0 + 0.9}" width="${cabL * 0.17}" height="${W - 1.8}" rx="0.5" fill="#BFE0FF" fill-opacity=".9" ${k}/>`;
  }
  const hood = L * 0.17, cab = L * (svc ? 0.17 : a.asset_type === 'SUV' ? 0.5 : 0.3);   // hood and cab/cabin lengths; the rest is the bed / body
  const bx = x0, bl = L - hood - cab;            // bed at the back
  return `<rect x="${x0}" y="${y0}" width="${L}" height="${W}" rx="${W * 0.18}" fill="${fill}" ${k}/>
    ${a.asset_type === 'SUV' ? `<rect x="${bx + 0.8}" y="${y0 + 0.9}" width="${bl + cab * 0.5}" height="${W - 1.8}" rx="0.8" fill="#000" fill-opacity=".12"/>`
      : svc ? `<rect x="${bx + 0.3}" y="${y0 + 0.3}" width="${bl - 0.5}" height="${W * 0.28}" fill="#000" fill-opacity=".22"/><rect x="${bx + 0.3}" y="${-y0 - 0.3 - W * 0.28}" width="${bl - 0.5}" height="${W * 0.28}" fill="#000" fill-opacity=".22"/>
        ${[0.33, 0.66].map((f) => `<line x1="${bx + bl * f}" y1="${y0 + 0.3}" x2="${bx + bl * f}" y2="${y0 + 0.3 + W * 0.28}" stroke="#fff" stroke-opacity=".5" stroke-width="${sw}"/><line x1="${bx + bl * f}" y1="${-y0 - 0.3}" x2="${bx + bl * f}" y2="${-y0 - 0.3 - W * 0.28}" stroke="#fff" stroke-opacity=".5" stroke-width="${sw}"/>`).join('')}
        <rect x="${bx + 0.6}" y="${y0 + 0.5 + W * 0.28}" width="${bl - 1.1}" height="${W - 1 - W * 0.56}" fill="#000" fill-opacity=".1"/>`
      : `<rect x="${bx + 0.6}" y="${y0 + 0.6}" width="${bl - 0.9}" height="${W - 1.2}" rx="0.4" fill="#000" fill-opacity=".18"/>`}
    <rect x="${x0 + bl + cab * 0.62}" y="${y0 + 0.5}" width="${cab * 0.32}" height="${W - 1}" rx="0.5" fill="#BFE0FF" fill-opacity=".9" ${k}/>
    ${svc ? '' : `<rect x="${x0 + bl + 0.3}" y="${y0 + 0.5}" width="${cab * 0.18}" height="${W - 1}" rx="0.4" fill="#BFE0FF" fill-opacity=".7"/>`}`;
}
// Map "Checks" picker: '' = anything due, otherwise a frequency key.
// A check is overdue when it is due now and a whole period has been missed since it was last done.
let missedSince = {};   // checklist_id -> latest missed period_start (YYYY-MM-DD)
function checkPin(c) {
  if (c.state === 'done') return 'done';
  if (c.state !== 'due') return 'none';
  const m = missedSince[c.checklist_id];
  return m && (!c.last_done_at || m > String(c.last_done_at).slice(0, 10)) ? 'overdue' : 'due';
}
function pinState(a, freq) {
  if (a.status === 'down') return 'down';
  if (a.status === 'limited') return 'limited';
  const cs = freq ? a.checks.filter((c) => c.frequency === freq) : a.checks;
  const st = cs.map(checkPin);
  if (st.includes('overdue')) return 'overdue';
  if (st.includes('due')) return 'due';
  if (freq ? st.includes('done') : (cs.length && st.includes('done'))) return 'done';
  return 'none';
}

route('/map', async () => {
  app.innerHTML = floorShell('', '<div class="loading">Loading map…</div>');
  await loadCore();
  if (!layoutSvgText) {
    const r = await fetch('shop-layout.svg', { cache: 'no-cache' });
    if (!r.ok) throw new Error('Could not load shop-layout.svg');
    layoutSvgText = await r.text();
  }
  const hasCols = core.assets.length && 'map_x' in core.assets[0];
  const qs = query();
  let dept = qs.has('dept') ? qs.get('dept') : tabletDept();
  let freq = qs.has('f') ? qs.get('f') : (profile.role === 'tablet' ? 'daily' : '');
  try {
    const ms = await q(sb.from('v_exceptions').select('checklist_id,period_start').eq('kind', 'missed'));
    missedSince = {}; ms.forEach((m) => { if (!missedSince[m.checklist_id] || m.period_start > missedSince[m.checklist_id]) missedSince[m.checklist_id] = m.period_start; });
  } catch (e) { missedSince = {}; }
  let editing = qs.get('edit') === '1' && isAdmin();
  let selected = qs.get('focus') || null;   // machine id shown in the card
  let placing = null;                        // machine id being placed (edit mode)
  const placed = () => activeAssets().filter((a) => a.map_x != null && a.map_y != null);

  const body = `
  <div class="row" style="justify-content:space-between;align-items:flex-end">
    <div><h1>Shop floor</h1><p class="muted" style="margin:6px 0 0">Tap a machine to log maintenance. Pinch or scroll to zoom, drag to move.</p></div>
    <div class="row">
      <label class="small">Checks<select id="mfreq"><option value="">Anything due</option>${FREQ_ORDER.filter((f) => core.status.some((c) => c.frequency === f)).map((f) => `<option value="${f}" ${f === freq ? 'selected' : ''}>${FREQ[f]}</option>`).join('')}</select></label>
      <label class="small">Department<select id="mdept"><option value="">All</option>${core.depts.map((d) => `<option ${d === dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
      <form id="mfind" class="row" style="gap:6px;align-items:flex-end"><label class="small">Find<input name="t" placeholder="Tag, e.g. PB-001" style="width:150px;text-transform:uppercase"></label><button class="btn" type="submit">Go</button></form>
      ${isAdmin() ? `<button class="btn ${editing ? 'dark' : ''}" type="button" id="medit">${editing ? 'Done placing' : 'Place machines'}</button>` : ''}
    </div>
  </div>
  ${hasCols ? '' : '<div class="err">The map positions aren\'t set up in the database yet. Run <b>supabase/shop_map.sql</b> in the Supabase SQL Editor.</div>'}
  <div style="position:relative">
    <div id="mapbox" style="aspect-ratio:2.2/1;max-height:74vh;min-height:340px;background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden;touch-action:none;cursor:grab;user-select:none"></div>
    <div class="row" style="position:absolute;right:12px;top:12px;gap:6px;flex-direction:column">
      <button class="btn" type="button" id="zin" aria-label="Zoom in" style="width:48px;padding:0;font-size:22px">+</button>
      <button class="btn" type="button" id="zout" aria-label="Zoom out" style="width:48px;padding:0;font-size:22px">−</button>
      <button class="btn" type="button" id="zfit" aria-label="Show whole shop" style="width:48px;padding:0;font-size:12px">Fit</button>
    </div>
  </div>
  <div class="row small" style="gap:16px;margin-top:-8px">
      ${Object.values(PIN).map((p) => `<span class="row" style="gap:6px"><span style="width:14px;height:14px;border-radius:999px;background:${p.fill};border:2px solid #fff;box-shadow:0 0 0 1px #94A3B8;display:inline-block"></span>${p.label}</span>`).join('')}
  </div>
  <div id="mcount" class="small" style="font-weight:600"></div>
  <div id="mcard"></div>
  <div id="medpanel"></div>`;
  app.innerHTML = floorShell('', body);
  $('.fmain').style.maxWidth = '1600px';

  const box = $('#mapbox');
  box.innerHTML = layoutSvgText;
  const svg = $('svg', box);
  svg.removeAttribute('style');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.setAttribute('preserveAspectRatio', 'xMinYMin meet');
  const base = svg.getAttribute('viewBox').split(/\s+/).map(Number);
  const NS = 'http://www.w3.org/2000/svg';
  const pinLayer = document.createElementNS(NS, 'g');
  pinLayer.id = 'pins';
  svg.appendChild(pinLayer);
  const ghost = document.createElementNS(NS, 'circle');   // preview while placing
  ghost.setAttribute('fill', 'none'); ghost.setAttribute('stroke', '#C2410C'); ghost.setAttribute('stroke-dasharray', '2 2'); ghost.style.display = 'none';
  svg.appendChild(ghost);

  // --- view box (keeps the box's aspect ratio so 1 ft is square)
  let vb = { x: base[0], y: base[1], w: base[2], h: base[3] };
  const scale = () => box.clientWidth / vb.w;           // pixels per foot
  function apply() {
    if (!box.isConnected || !box.clientWidth || !box.clientHeight) return;   // page changed or hidden
    vb.h = vb.w * (box.clientHeight / box.clientWidth);
    svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    drawPins();
  }
  function fit() {
    if (!box.clientWidth) return;
    const r = box.clientHeight / box.clientWidth;
    vb.w = Math.max(base[2], base[3] / r);
    vb.x = base[0] - (vb.w - base[2]) / 2;
    vb.y = base[1] - (vb.w * r - base[3]) / 2;
    apply();
  }
  function zoomAt(f, px, py) {   // f < 1 zooms in; (px, py) = screen point that stays put
    const s = scale();
    const fx = vb.x + px / s, fy = vb.y + py / s;
    vb.w = Math.min(Math.max(vb.w * f, 20), base[2] * 1.6);
    const s2 = box.clientWidth / vb.w;
    vb.x = fx - px / s2; vb.y = fy - py / s2;
    apply();
  }
  function centerOn(a, w) {
    vb.w = w || 70;
    const r = box.clientHeight / box.clientWidth;
    vb.x = a.map_x - vb.w / 2; vb.y = a.map_y - (vb.w * r) / 2;
    apply();
  }
  const toFt = (cx, cy) => { const b = box.getBoundingClientRect(); const s = scale(); return { x: vb.x + (cx - b.left) / s, y: vb.y + (cy - b.top) / s }; };

  // --- pins
  function drawPins() {
    const s = scale();
    const r = Math.max(7 / s, 1.2), showLabels = s >= 4.5;
    const fs = 11 / s;
    pinLayer.innerHTML = '';
    placed().forEach((a) => {
      const inDept = !dept || a.department === dept || a.shared.includes(dept);
      const st = PIN[pinState(a, freq)];
      const g = document.createElementNS(NS, 'g');
      g.setAttribute('transform', `translate(${a.map_x} ${a.map_y})`);
      g.setAttribute('opacity', inDept ? '1' : '0.25');
      const sel = a.id === selected || a.id === placing;
      const rs = roadSize(a), big = rs && rs[0] * s >= 16;   // draw the vehicle shape once it's at least 16 px long
      const top = big ? Math.max(rs[0], rs[1]) / 2 : r;
      g.innerHTML = big
        ? `<g transform="rotate(${a.map_rot || 0})">${sel ? `<rect x="${-rs[0] / 2 - 1}" y="${-rs[1] / 2 - 1}" width="${rs[0] + 2}" height="${rs[1] + 2}" rx="1.5" fill="none" stroke="#1C1F23" stroke-width="${2.5 / s}"/>` : ''}${roadShape(a, st.fill, 1.2 / s)}</g>
        ${(() => {   // vehicle number painted on the roof/deck, along its length, never upside down
          const rot = ((a.map_rot || 0) % 360 + 360) % 360, up = rot > 90 && rot <= 270 ? rot + 180 : rot;
          const num = a.id.replace(/^FUSE-(VEH|TRL)-/, '');
          const fsz = Math.max(Math.min(rs[1] * 0.62, (rs[0] * 0.8) / (num.length * 0.62)), 12 / s);   // at least 12 px on screen
          return `<text transform="rotate(${up})" x="0" y="0" text-anchor="middle" dominant-baseline="central" font-size="${fsz}" style="font-family:Inter,Arial,sans-serif;font-weight:800;fill:#fff;paint-order:stroke;stroke:#1C1F23;stroke-width:${fsz * 0.16}px;stroke-linejoin:round">${esc(num)}</text>`;
        })()}
        ${showLabels || sel ? `<text y="${-top - 4 / s}" text-anchor="middle" font-size="${fs}" style="font-family:Inter,Arial,sans-serif;font-weight:700;fill:#1C1F23;paint-order:stroke;stroke:#fff;stroke-width:${3 / s}px">${esc(a.id.replace(/^FUSE-/, ''))}</text>` : ''}`
        : `${sel ? `<circle r="${r * 1.9}" fill="none" stroke="#1C1F23" stroke-width="${2.5 / s}"/>` : ''}
        <circle r="${r}" fill="${st.fill}" stroke="#1C1F23" stroke-opacity=".35" stroke-width="${1.5 / s}"/>
        ${showLabels || sel || rs ? `<text y="${-r - 4 / s}" text-anchor="middle" font-size="${fs}" style="font-family:Inter,Arial,sans-serif;font-weight:700;fill:#1C1F23;paint-order:stroke;stroke:#fff;stroke-width:${3 / s}px">${esc(a.id.replace(/^FUSE-/, ''))}</text>` : ''}`;
      pinLayer.appendChild(g);
    });
    drawCount();
  }
  function drawCount() {
    const el = $('#mcount'); if (!el) return;
    const inD = activeAssets().filter((a) => !dept || a.department === dept || a.shared.includes(dept));
    const cs = inD.flatMap((a) => a.checks.filter((c) => (!freq || c.frequency === freq) && a.status !== 'down'));
    const n = { overdue: 0, due: 0, done: 0 };
    cs.forEach((c) => { const k = checkPin(c); if (n[k] != null) n[k]++; });
    const off = inD.filter((a) => a.map_x == null && a.checks.some((c) => (!freq || c.frequency === freq) && c.state === 'due')).length;
    el.innerHTML = `${esc(freq ? FREQ[freq] : 'All checks')}${dept ? ' · ' + esc(dept) : ''}: <span style="color:#2563EB">${n.due} due</span> · <span style="color:#EA580C">${n.overdue} overdue</span> · <span class="t-ok">${n.done} done</span>${off ? ` <span class="muted" style="font-weight:400">· ${off} with checks due aren't on the map yet</span>` : ''}`;
  }
  function nearestPin(pt) {
    const s = scale(); let best = null, bd = Infinity;
    placed().forEach((a) => {
      const rs = roadSize(a);
      const reach = rs ? Math.max(26, (rs[0] / 2) * s) : 26;   // a long vehicle can be tapped anywhere along it
      const d = Math.hypot(a.map_x - pt.x, a.map_y - pt.y) * s;
      if (d <= reach && d - reach < bd) { bd = d - reach; best = a; }
    });
    return best;
  }

  // --- card for the tapped machine
  function showCard() {
    const a = selected && core.assetById[selected];
    if (!a) { $('#mcard').innerHTML = ''; return; }
    const ds = dailyState(a);
    const other = a.checks.filter((c) => c.frequency !== 'daily' && c.state === 'due');
    const pick = a.checks.filter((c) => (!freq || c.frequency === freq) && c.state === 'due');
    $('#mcard').innerHTML = `<div class="card row" style="justify-content:space-between;gap:16px">
      <div class="stack" style="gap:4px"><div class="row" style="gap:10px"><b style="font-size:19px">${esc(a.id)} · ${esc(a.name)}</b>${statusChip(a.status)}</div>
        <span class="small muted">${esc([a.department, a.shared.length ? 'shared with ' + a.shared.join(', ') : ''].filter(Boolean).join(' · '))}</span>
        <span class="small ${ds.cls}" style="font-weight:600">${esc(ds.text)}${other.length ? ' · ' + other.map((c) => FREQ[c.frequency]).join(', ') + ' due' : ''}</span></div>
      <div class="row">${pick.map((c) => `<a class="btn ${checkPin(c) === 'overdue' ? 'danger' : 'primary'} big" href="#/m/${encodeURIComponent(a.id)}/check/${c.checklist_id}">Start ${esc(FREQ[c.frequency].toLowerCase())}${checkPin(c) === 'overdue' ? ' (overdue)' : ''}</a>`).join('')}
        <a class="btn ${pick.length ? '' : 'primary'} big" href="#/m/${encodeURIComponent(a.id)}">${pick.length ? 'All checks' : 'Log maintenance'}</a>
        ${profile.role !== 'tablet' ? `<a class="btn big" href="#/machine/${encodeURIComponent(a.id)}">Details</a>` : ''}</div></div>`;
  }

  // --- placing (supervisors)
  function drawEditPanel() {
    if (!editing) { $('#medpanel').innerHTML = ''; ghost.style.display = 'none'; return; }
    const list = activeAssets().slice().sort((x, y) => (x.map_x == null ? 0 : 1) - (y.map_x == null ? 0 : 1) || (x.id < y.id ? -1 : 1));
    const un = list.filter((a) => a.map_x == null).length;
    $('#medpanel').innerHTML = `<section class="card stack"><h2 style="margin:0">Place machines</h2>
      <p class="small muted" style="margin:0">${placing ? `Tap the map where <b>${esc(placing)}</b> goes.` : 'Pick a machine, then tap the map where it sits. Tapping a pin picks that machine so you can move it.'} ${un} not placed yet.</p>
      ${placing && core.assetById[placing].map_x != null ? `<div class="row" style="gap:8px">${roadSize(core.assetById[placing]) ? `<span class="small muted">Turn ${esc(placing)}:</span><button class="btn sm" type="button" data-rot="-15">⟲ 15°</button><button class="btn sm" type="button" data-rot="15">⟳ 15°</button><button class="btn sm" type="button" data-rot="90">⟳ 90°</button>` : ''}<button class="btn sm danger" type="button" id="munplace">Take ${esc(placing)} off the map</button></div>` : ''}
      <div class="row" style="gap:8px">${list.map((a) => `<button type="button" class="pill" data-place="${esc(a.id)}" aria-pressed="${a.id === placing}" title="${esc(a.name)}">${a.map_x == null ? '● ' : ''}${esc(a.id.replace(/^FUSE-/, ''))}</button>`).join('')}</div>
      <span class="tiny muted">● = not on the map yet</span></section>`;
    $$('[data-place]').forEach((b) => b.addEventListener('click', () => { placing = b.dataset.place; selected = null; showCard(); drawEditPanel(); drawPins(); const a = core.assetById[placing]; if (a.map_x != null) centerOn(a, Math.min(vb.w, 120)); }));
    $$('[data-rot]').forEach((b) => b.addEventListener('click', () => busy(b, async () => {
      const a = core.assetById[placing];
      const rot = (((a.map_rot || 0) + Number(b.dataset.rot)) % 360 + 360) % 360;
      await q(sb.from('assets').update({ map_rot: rot }).eq('id', a.id));
      a.map_rot = rot; drawPins();
    })));
    const un2 = $('#munplace');
    if (un2) un2.addEventListener('click', () => busy(un2, async () => {
      await q(sb.from('assets').update({ map_x: null, map_y: null }).eq('id', placing));
      core.assetById[placing].map_x = null; core.assetById[placing].map_y = null;
      toast(placing + ' taken off the map'); placing = null; drawEditPanel(); drawPins();
    }));
  }
  async function placeAt(pt) {
    const id = placing;
    const x = Math.round(pt.x * 10) / 10, y = Math.round(pt.y * 10) / 10;
    try {
      await q(sb.from('assets').update({ map_x: x, map_y: y }).eq('id', id));
      core.assetById[id].map_x = x; core.assetById[id].map_y = y;
      toast(`${id} placed`);
      placing = null; drawEditPanel(); drawPins();
    } catch (e) { toast(errMsg(e), true); }
  }

  // --- pointer: drag to pan, pinch / wheel to zoom, tap to pick
  const pts = new Map(); let drag = null, pinch = null, moved = false;
  box.addEventListener('pointerdown', (e) => {
    box.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { drag = { x: e.clientX, y: e.clientY, vx: vb.x, vy: vb.y }; moved = false; box.style.cursor = 'grabbing'; }
    if (pts.size === 2) {
      const [p1, p2] = [...pts.values()];
      const b = box.getBoundingClientRect();
      pinch = { d: Math.hypot(p1.x - p2.x, p1.y - p2.y), w: vb.w, cx: (p1.x + p2.x) / 2 - b.left, cy: (p1.y + p2.y) / 2 - b.top, f: toFt((p1.x + p2.x) / 2, (p1.y + p2.y) / 2) };
      moved = true;
    }
  });
  box.addEventListener('pointermove', (e) => {
    if (editing && placing && pts.size === 0) {
      const pt = toFt(e.clientX, e.clientY), s = scale();
      ghost.setAttribute('cx', pt.x); ghost.setAttribute('cy', pt.y); ghost.setAttribute('r', 10 / s); ghost.setAttribute('stroke-width', 2 / s); ghost.style.display = '';
    }
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size >= 2 && pinch) {
      const [p1, p2] = [...pts.values()];
      const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
      vb.w = Math.min(Math.max(pinch.w * pinch.d / d, 20), base[2] * 1.6);
      const s2 = box.clientWidth / vb.w;
      vb.x = pinch.f.x - pinch.cx / s2; vb.y = pinch.f.y - pinch.cy / s2;
      apply();
    } else if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
      if (moved) { const s = scale(); vb.x = drag.vx - dx / s; vb.y = drag.vy - dy / s; apply(); }
    }
  });
  const end = (e) => {
    const wasTap = pts.size === 1 && !moved && pts.has(e.pointerId);
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (pts.size === 0) { drag = null; box.style.cursor = 'grab'; }
    if (!wasTap) return;
    const pt = toFt(e.clientX, e.clientY);
    const hit = nearestPin(pt);
    if (editing) {
      if (placing && (!hit || hit.id === placing)) { placeAt(pt); return; }
      if (hit) { placing = hit.id; drawEditPanel(); drawPins(); }
      return;
    }
    selected = hit ? hit.id : null;
    showCard(); drawPins();
    if (hit) $('#mcard').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', (e) => { pts.delete(e.pointerId); pinch = null; drag = null; });
  box.addEventListener('pointerleave', () => { ghost.style.display = 'none'; });
  box.addEventListener('wheel', (e) => { e.preventDefault(); const b = box.getBoundingClientRect(); zoomAt(e.deltaY > 0 ? 1.15 : 1 / 1.15, e.clientX - b.left, e.clientY - b.top); }, { passive: false });
  $('#zin').addEventListener('click', () => zoomAt(1 / 1.5, box.clientWidth / 2, box.clientHeight / 2));
  $('#zout').addEventListener('click', () => zoomAt(1.5, box.clientWidth / 2, box.clientHeight / 2));
  $('#zfit').addEventListener('click', fit);
  $('#mdept').addEventListener('change', (e) => { dept = e.target.value; drawPins(); });
  $('#mfreq').addEventListener('change', (e) => { freq = e.target.value; drawPins(); showCard(); });
  $('#mfind').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = formData(e.target).t.toUpperCase().replace(/\s+/g, '');
    const a = core.assetById[t] || core.assetById['FUSE-' + t] || core.assets.find((x) => (x.cpa_id || '').toUpperCase() === t);
    if (!a) { toast(`No machine with tag ${t}`, true); return; }
    if (a.status === 'retired') { toast(`${a.id} is marked Inactive, so it isn't shown on the map`, true); return; }
    if (a.map_x == null) { toast(`${a.id} isn't on the map yet`, true); return; }
    selected = a.id; showCard(); centerOn(a, 70);
  });
  const eb = $('#medit');
  if (eb) eb.addEventListener('click', () => { editing = !editing; placing = null; eb.textContent = editing ? 'Done placing' : 'Place machines'; eb.classList.toggle('dark', editing); drawEditPanel(); drawPins(); });
  if (window.__mapResize) window.removeEventListener('resize', window.__mapResize);
  window.__mapResize = () => { if (box.isConnected) apply(); };
  window.addEventListener('resize', window.__mapResize);

  fit();
  if (selected && core.assetById[selected] && core.assetById[selected].map_x != null) centerOn(core.assetById[selected], 70);
  showCard(); drawEditPanel();
});

// ================================================================== SHOP FLOOR (tablet)

// Landing: no name picker any more. The person is whoever signed in.

// ------------------------------------------------------------------ help (user manual)
// Content lives in help.js. Tablet logins see the floor sections, supervisors add theirs, admins see everything.
const HELP_LEVELS = () => (isAdmin() ? ['floor', 'sup', 'admin'] : isSup() ? ['floor', 'sup'] : ['floor']);
// "? How this works" link for the top of a screen; goes to that screen's how-to.
const helpLink = (sec) => `<button type="button" class="helplink noprint" data-helpopen="${esc(sec)}"><span class="helpq sm" aria-hidden="true">?</span>How this works</button>`;
// Help drawer: slides in over the current screen, so a check (or any form) in progress is left exactly as it is.
// It sits outside #app, so nothing on the page re-renders or loses answers while it's open.
const helpVisible = () => { const lv = HELP_LEVELS(); return (window.HELP || []).filter((h) => lv.includes(h.level)); };
// Screens with unsaved typing: the drawer's "full Help page" link opens in a new tab there instead of leaving the screen.
const onFormScreen = () => /^\/m\/[^/]+\/(check|skip|problem|log)/.test(currentPath()) || /^\/safety\/[0-9a-f-]{36}$/.test(currentPath()) || /^\/admin\/(checklist|asset)\//.test(currentPath()) || currentPath() === '/outside/log';
function helpSecHtml(h) {
  return `${h.intro ? `<p class="hintro">${h.intro}</p>` : ''}<ol class="hsteps">${h.steps.map((x) => `<li>${x}</li>`).join('')}</ol>
    ${h.tips && h.tips.length ? `<div class="htips"><b>Good to know</b><ul>${h.tips.map((x) => `<li>${x}</li>`).join('')}</ul></div>` : ''}`;
}
let helpDlg = null;
function closeHelpDrawer() { const d = helpDlg; helpDlg = null; if (d) { if (d.open) d.close(); d.remove(); } }
function openHelpDrawer(sec) {
  const list = helpVisible();
  if (!list.length) return;
  const cur = list.find((h) => h.id === sec) || list.find((h) => h.id === (profile.role === 'tablet' || isFloorRoute() || currentPath() === '/map' ? floorHelpFor() : 'dashboard')) || list[0];
  if (!helpDlg) {
    helpDlg = document.createElement('dialog');
    helpDlg.className = 'helpdrawer';
    helpDlg.setAttribute('aria-labelledby', 'hdTitle');
    helpDlg.addEventListener('click', (e) => {
      if (e.target === helpDlg) { closeHelpDrawer(); return; } // tap on the dimmed area
      if (e.target.closest('[data-hclose]')) { closeHelpDrawer(); return; }
      const a = e.target.closest('a[href^="#/help?s="]');
      if (a && !a.hasAttribute('data-hfull')) { e.preventDefault(); openHelpDrawer(decodeURIComponent(a.getAttribute('href').split('s=')[1])); return; }
      if (e.target.closest('[data-hfull]') && !onFormScreen()) closeHelpDrawer();
    });
    helpDlg.addEventListener('cancel', (e) => { e.preventDefault(); closeHelpDrawer(); });
    document.body.appendChild(helpDlg);
    helpDlg.showModal();
  }
  if (!helpDlg.open) helpDlg.showModal();
  const groups = (window.HELP_GROUPS || []).filter((g) => list.some((h) => h.level === g.level));
  const form = onFormScreen();
  helpDlg.innerHTML = `<div class="hdhead"><div class="stack" style="gap:2px"><span class="tiny muted">Help</span><h2 id="hdTitle">${cur.title}</h2></div><button type="button" class="hdx" data-hclose aria-label="Close help">×</button></div>
    <div class="hdbody">${helpSecHtml(cur)}</div>
    <div class="hdfoot"><label class="small" style="font-weight:600">Other how-tos<select id="hdpick">${groups.map((g) => `<optgroup label="${esc(g.title)}">${list.filter((h) => h.level === g.level).map((h) => `<option value="${esc(h.id)}" ${h === cur ? 'selected' : ''}>${esc(h.title.replace(/<[^>]+>/g, ''))}</option>`).join('')}</optgroup>`).join('')}</select></label>
      <div class="row" style="justify-content:space-between;gap:10px"><a class="small" data-hfull href="#/help?s=${encodeURIComponent(cur.id)}"${form ? ' target="_blank" rel="noopener"' : ''}>Full Help page (search, print)${form ? ' – opens in a new tab' : ''}</a><button type="button" class="btn primary" data-hclose>Close</button></div></div>`;
  $('#hdpick', helpDlg).addEventListener('change', (e) => openHelpDrawer(e.target.value));
  $('.hdbody', helpDlg).scrollTop = 0;
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-helpopen]'); if (!b || !profile) return; e.preventDefault(); openHelpDrawer(b.dataset.helpopen); });
window.addEventListener('hashchange', closeHelpDrawer);
// The floor header "?" opens the how-to for the screen you're on.
function floorHelpFor() {
  const p = currentPath();
  if (p === '/map') return 'map';
  if (/\/check\//.test(p)) return 'check';
  if (/\/skip\//.test(p)) return 'skip';
  if (/\/problem$/.test(p)) return 'problem';
  if (/\/log$/.test(p)) return 'logwork';
  if (p.startsWith('/m/')) return 'machine';
  return 'find';
}
route('/help', async () => {
  const levels = HELP_LEVELS();
  const all = (window.HELP || []).filter((h) => levels.includes(h.level));
  const groups = (window.HELP_GROUPS || []).filter((g) => levels.includes(g.level));
  const want = query().get('s');
  const secHtml = (h) => `<section class="card helpsec" id="help-${esc(h.id)}" data-help="${esc(h.id)}">
    <h2>${h.title}</h2>${h.intro ? `<p class="hintro">${h.intro}</p>` : ''}
    <ol class="hsteps">${h.steps.map((x) => `<li>${x}</li>`).join('')}</ol>
    ${h.tips && h.tips.length ? `<div class="htips"><b>Good to know</b><ul>${h.tips.map((x) => `<li>${x}</li>`).join('')}</ul></div>` : ''}</section>`;
  const body = `<div class="helpwrap">
  <div class="head"><div><h1>Help</h1><p class="muted" style="margin:6px 0 0">How to use each part of Fuse Asset Maintenance${levels.length === 1 ? '' : levels.length === 2 ? ' (shop floor and supervisor screens)' : ' (all screens)'}.</p></div>
    <div class="row noprint"><input type="search" id="hq" placeholder="Search help" aria-label="Search help" style="width:220px"><button class="btn" type="button" id="hprint">Print / Save as PDF</button></div></div>
  <nav class="card helptoc noprint" aria-label="Help contents">${groups.map((g) => `<div><h3>${esc(g.title)}</h3><ul>${all.filter((h) => h.level === g.level).map((h) => `<li><a href="#/help?s=${encodeURIComponent(h.id)}" data-hto="${esc(h.id)}">${h.title}</a></li>`).join('')}</ul></div>`).join('')}</nav>
  <div class="printonly"><b>Fuse Asset Maintenance – User manual</b> · printed ${esc(fmtShort(shopToday()))}</div>
  ${groups.map((g) => `<div class="helpgrp" data-grp="${g.level}"><h2 class="grph">${esc(g.title)}<span class="small muted" style="font-family:Inter;font-weight:400;margin-left:10px">${esc(g.note)}</span></h2>
    ${all.filter((h) => h.level === g.level).map(secHtml).join('')}</div>`).join('')}
  <p class="small muted" id="hnone" hidden>Nothing matches. Try another word.</p>
  <p class="small muted">Something missing or wrong in this manual? Tell an admin.</p></div>`;
  app.innerHTML = profile.role === 'tablet' ? floorShell('', body) : officeShell('/help', body, await exceptionBadge());
  const jump = (id, smooth) => { const el = document.getElementById('help-' + id); if (!el) return; el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' }); el.classList.add('hl'); setTimeout(() => el.classList.remove('hl'), 1600); };
  // Contents links scroll within the page instead of re-rendering it.
  $$('[data-hto]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); history.replaceState(null, '', '#/help?s=' + encodeURIComponent(a.dataset.hto)); jump(a.dataset.hto, true); }));
  if (want) requestAnimationFrame(() => jump(want, false));
  $('#hq').addEventListener('input', (e) => {
    const t = e.target.value.trim().toLowerCase();
    let shown = 0;
    $$('.helpsec').forEach((s) => { const hit = !t || s.textContent.toLowerCase().includes(t); s.hidden = !hit; if (hit) shown++; });
    $$('.helpgrp').forEach((g) => { g.hidden = !$$('.helpsec', g).some((s) => !s.hidden); });
    $('#hnone').hidden = shown > 0;
  });
  $('#hprint').addEventListener('click', () => {
    $('#hq').value = ''; $$('.helpsec,.helpgrp').forEach((s) => { s.hidden = false; }); $('#hnone').hidden = true;
    document.body.classList.add('printing-help');
    const done = () => { document.body.classList.remove('printing-help'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  });
});

route('/floor', async () => {
  const next = sessionStorage.getItem(PKEY);
  sessionStorage.removeItem(PKEY);
  location.replace(next || '#/floor/pick');
});

// Scan a machine's QR label with the tablet camera
function scanQr(onText) {
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;z-index:50;background:#000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:12px';
  ov.innerHTML = '<video playsinline muted style="max-width:100%;max-height:70vh;border-radius:12px"></video><div style="color:#fff;font-size:18px;text-align:center" id="scanmsg">Point the camera at the QR label on the machine</div><button class="btn big" type="button" id="scanx">Cancel</button>';
  document.body.appendChild(ov);
  const video = ov.querySelector('video');
  let stream = null, stopped = false;
  const stop = () => { stopped = true; if (stream) stream.getTracks().forEach((t) => t.stop()); ov.remove(); window.removeEventListener('hashchange', stop); };
  window.addEventListener('hashchange', stop);
  ov.querySelector('#scanx').addEventListener('click', stop);
  (async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser cannot use the camera here.');
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      video.srcObject = stream; await video.play();
      const det = window.BarcodeDetector ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
      if (!det && !window.jsQR) throw new Error('QR scanning is not available in this browser. Type the tag instead.');
      const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d', { willReadFrequently: true });
      let last = 0;
      const tick = async (now) => {
        if (stopped) return;
        if (now - last > 200 && video.videoWidth) {
          last = now; let text = '';
          try {
            if (det) { const r = await det.detect(video); if (r.length) text = r[0].rawValue; }
            else { canvas.width = video.videoWidth; canvas.height = video.videoHeight; ctx.drawImage(video, 0, 0); const img = ctx.getImageData(0, 0, canvas.width, canvas.height); const r = window.jsQR(img.data, img.width, img.height); if (r) text = r.data; }
          } catch (e) { /* keep scanning */ }
          if (text) { if (onText(text)) { stop(); return; } ov.querySelector('#scanmsg').textContent = 'That code is not a machine. Try another label.'; last = now + 1500; }
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } catch (e) {
      ov.querySelector('#scanmsg').textContent = (e && e.name === 'NotAllowedError') ? 'Camera access was blocked. Allow the camera for this site in the browser settings.' : (e.message || 'Could not start the camera.');
    }
  })();
}

// Pick a department, then a machine
route('/floor/dept', async () => {
  app.innerHTML = floorShell('', '<div class="loading">Loading…</div>');
  await loadCore();
  app.innerHTML = floorShell('', `<h1>Which department?</h1>
  <div class="tiles">${core.depts.map((d) => { const n = deptAssets(d).length; return `<a class="mtile" href="#/floor/pick?dept=${encodeURIComponent(d)}" style="min-height:96px;justify-content:center"><span class="t">${esc(d)}</span><span class="small muted">${n} machine${n === 1 ? '' : 's'}</span></a>`; }).join('')}
    <a class="mtile" href="#/floor/pick?dept=" style="min-height:96px;justify-content:center"><span class="t">All machines</span><span class="small muted">${activeAssets().length} machines</span></a></div>`);
});

// Pick a machine
route('/floor/pick', async () => {
  app.innerHTML = floorShell('', '<div class="loading">Loading…</div>');
  await loadCore();
  const qd = query().get('dept');
  const dept = qd !== null ? qd : tabletDept();
  const list = dept ? deptAssets(dept) : activeAssets();
  const doneN = list.filter((a) => dailyState(a).st === 'done').length;
  const dueN = list.filter((a) => ['done', 'due', 'skipped'].includes(dailyState(a).st)).length;
  const body = `
  <div style="text-align:center"><h1>What are you checking?</h1><p class="muted" style="margin:6px auto 0;max-width:640px">Scan the QR label on the machine, pick a department, find it on the shop map, or type the machine tag.</p></div>
  <div class="row" style="gap:10px;flex-wrap:wrap;justify-content:center"><button type="button" class="btn primary big" id="scanbtn">Scan QR code</button><a class="btn primary big" href="#/floor/dept">Pick by department</a><a class="btn primary big" href="#/map">Pick on the shop map</a></div>
  <form id="tagf" class="card row" style="justify-content:center;width:100%;max-width:560px;margin-left:auto;margin-right:auto"><label for="tag" style="flex:1 1 260px">Machine tag<input id="tag" name="tag" placeholder="e.g. PB-001 or FUSE-PB-001" autocomplete="off" style="height:56px;font-size:19px;text-transform:uppercase"></label><button class="btn dark big" type="submit" style="align-self:flex-end;height:56px">Go</button></form>
  <div class="row" style="justify-content:center;gap:16px"><h2>${esc(dept || 'All machines')}</h2><span class="small muted">${dueN ? `${doneN} of ${dueN} daily checks done today` : ''}</span></div>
  <div class="tiles">${list.map((a) => {
    const ds = dailyState(a);
    const otherDue = a.checks.filter((c) => c.frequency !== 'daily' && c.state === 'due');
    return `<a class="mtile ${ds.st === 'due' ? 'due' : ''}" href="#/m/${encodeURIComponent(a.id)}">
      <div class="row" style="justify-content:space-between;gap:8px"><span class="t">${esc(a.id.replace(/^FUSE-/, ''))}</span>${statusChip(a.status)}</div>
      <span style="font-weight:500">${esc(a.name)}${clipIcon(a)}</span>
      ${dept && a.department !== dept ? `<span class="row" style="gap:6px">${chip('Shared', 'c-info')}<span class="tiny muted">owned by ${esc(a.department)}</span></span>` : ''}
      <span style="margin-top:auto;font-weight:700;font-size:14px" class="${ds.cls}">${esc(ds.text)}</span>
      ${otherDue.length ? `<span class="tiny t-warn" style="font-weight:600">${otherDue.map((c) => FREQ[c.frequency]).join(', ')} due</span>` : ''}</a>`;
  }).join('') || '<p class="muted">No machines in this department.</p>'}</div>
  <p class="small muted" style="margin:0;text-align:center"><span class="clipwrap" style="margin:0">${CLIP}</span> = manual uploaded for this machine. Shared machines like cranes and forklifts show in every department that uses them. They only need one check, so if someone already did it, it shows as done for everyone.</p>
  <div class="row" style="padding-top:8px;border-top:1px solid var(--line);justify-content:center"><span class="small muted">Different department?</span>
    ${['', ...core.depts].map((d) => `<a class="pill" aria-pressed="${d === dept}" href="#/floor/pick?dept=${encodeURIComponent(d)}" style="display:inline-flex;align-items:center;height:44px">${esc(d || 'All')}</a>`).join('')}</div>`;
  app.innerHTML = floorShell('', body);
  $('#scanbtn').addEventListener('click', () => scanQr((text) => {
    const m = /#\/m\/([^/?#]+)/.exec(text);
    const t = decodeURIComponent(m ? m[1] : text.trim()).toUpperCase().replace(/\s+/g, '');
    const found = core.assetById[t] || core.assetById['FUSE-' + t] || core.assets.find((a) => (a.cpa_id || '').toUpperCase() === t);
    if (!found) { toast(`No machine matches that code (${t})`, true); return false; }
    location.hash = '#/m/' + encodeURIComponent(found.id);
    return true;
  }));
  $('#tagf').addEventListener('submit', (e) => {
    e.preventDefault();
    let t = formData(e.target).tag.toUpperCase().replace(/\s+/g, '');
    if (!t) return;
    const found = core.assetById[t] || core.assetById['FUSE-' + t] || core.assets.find((a) => (a.cpa_id || '').toUpperCase() === t);
    if (!found) { toast(`No machine with tag ${t}`, true); return; }
    location.hash = '#/m/' + encodeURIComponent(found.id);
  });
}, { worker: true });

// Machine (floor)
route('/m/([^/?]+)', async (id) => {
  app.innerHTML = floorShell('#/floor/pick', '<div class="loading">Loading…</div>');
  await loadCore();
  const a = core.assetById[id];
  if (!a) { app.innerHTML = floorShell('#/floor/pick', `<div class="err">No machine with tag ${esc(id)}.</div>`); return; }
  if (a.isSSI) { app.innerHTML = floorShell('#/floor/pick', `<div class="err">${esc(a.name)} is done by the department supervisor in the office screens (Safety self-inspection), not on the tablets.</div>`); return; }
  const recent = await Promise.all([
    q(sb.from('inspections').select('performed_at,performed_by,frequency,result').eq('asset_id', id).order('performed_at', { ascending: false }).limit(3)),
    q(sb.from('problems').select('created_at,reported_by,description,new_status').eq('asset_id', id).order('created_at', { ascending: false }).limit(2)),
    Promise.all([q(sb.from('asset_manuals').select('id,title,manual_no,doc_type,storage_path').eq('asset_id', id)), q(sb.from('asset_manual_links').select('manual:asset_manuals(id,title,manual_no,doc_type,storage_path)').eq('asset_id', id))])
      .then(([own, lk]) => [...own, ...lk.map((x) => x.manual).filter(Boolean)].filter((m) => m.storage_path).sort((x, y) => (x.doc_type + x.title).localeCompare(y.doc_type + y.title))),
  ]);
  const floorMans = recent[2];
  const hist = [...recent[0].map((r) => ({ at: r.performed_at, t: `${FREQ[r.frequency]} check${r.result === 'fail' ? ' – item failed' : ''} · ${r.performed_by}` })),
    ...recent[1].map((r) => ({ at: r.created_at, t: `Problem: ${r.description} · ${r.reported_by}` }))].sort((x, y) => (x.at < y.at ? 1 : -1));
  const body = `
  <div class="stack" style="gap:6px"><div class="row"><h1>${esc(a.id)} · ${esc(a.name)}${clipIcon(a)}</h1>${statusChip(a.status)}</div>
    <span class="muted">${esc([a.department, ...(a.shared.length ? ['shared with ' + a.shared.join(', ')] : [])].filter(Boolean).join(' · '))}</span></div>
  ${a.status === 'retired' ? '<div class="note-grey"><b>This machine is marked Inactive, so no checks are due.</b> If it is back in use, see a supervisor to have an admin set it back to Active.</div>' : ''}
  ${a.status === 'down' ? '<div class="err"><b>This machine is marked Down, so no checks are due.</b> Days it is down never count as missed. Checks can still be logged if needed. When it is fixed, set it back to Running and the normal schedule picks up.</div>' : ''}
  <section class="stack"><h2>Checklists</h2>
  ${a.status === 'retired' && !a.checks.length ? '<div class="card muted">No checks are due while the machine is Inactive. You can still report a problem or log work.</div>' : a.checks.length ? a.checks.map((c) => `<div class="qitem"><div class="row" style="justify-content:space-between">
      <div class="stack" style="gap:4px"><div class="row" style="gap:10px"><b style="font-size:17px">${FREQ[c.frequency]}</b>${checkStateChip(c)}${c.approved_by ? '' : chip('Draft – not approved', 'c-grey')}</div>
        <span class="small muted">${esc(c.title)} · Rev ${c.revision}${c.state === 'done' ? ` · done by ${esc(c.done_by)} at ${fmtClock(c.done_at)}` : c.state === 'skipped' ? ` · skipped by ${esc(c.skipped_by)}` : c.last_done_at ? ` · last done ${fmtTime(c.last_done_at)}` : ''}</span></div>
      <div class="row" style="gap:8px">
        ${c.state === 'done' ? `<a class="btn" href="#/m/${encodeURIComponent(id)}/check/${c.checklist_id}">Do it again</a>` : `<a class="btn primary" href="#/m/${encodeURIComponent(id)}/check/${c.checklist_id}" style="height:52px;padding:0 22px">Start check</a>${c.state === 'due' ? `<a class="btn" href="#/m/${encodeURIComponent(id)}/skip/${c.checklist_id}" style="height:52px">Can't do it? Skip</a>` : ''}`}
      </div></div></div>`).join('') : '<div class="card muted">No checklists have been set up for this machine yet. You can still report a problem or log work.</div>'}
  </section>
  ${floorMans.length ? `<section class="stack"><h2><span class="clipwrap" style="margin:0 6px 0 0">${CLIP}</span>Manuals</h2>
    ${floorMans.map((m) => `<div class="qitem"><div class="row" style="justify-content:space-between"><div class="stack" style="gap:2px"><b style="font-size:17px">${esc(m.title)}</b>${m.manual_no ? `<span class="small muted">${esc(m.manual_no)}</span>` : ''}</div>
      <button type="button" class="btn primary" data-fopen="${esc(m.storage_path)}" style="height:52px;padding:0 22px">Open manual</button></div></div>`).join('')}</section>` : ''}
  ${isRoadUnit(id) ? `<section class="stack"><h2>Log service</h2><div class="grid ${isVeh(id) ? 'g3' : 'g2'}">${logKindsFor(id).filter((k) => VEH_KINDS.includes(k)).map((k) => `<a class="btn big" href="#/m/${encodeURIComponent(id)}/log?kind=${k}">${LOG_KIND[k]}</a>`).join('')}</div></section>` : ''}
  <div class="grid g2"><a class="btn big" href="#/m/${encodeURIComponent(id)}/problem" style="border-color:var(--accent);color:var(--accent)">Report a problem</a><a class="btn big" href="#/m/${encodeURIComponent(id)}/log">Log other work</a></div>
  ${hist.length ? `<section class="card"><h2>Recent</h2>${hist.map((h) => `<div class="list-item small"><span class="muted" style="width:120px;flex-shrink:0">${fmtTime(h.at)}</span><span>${esc(h.t)}</span></div>`).join('')}</section>` : ''}`;
  app.innerHTML = floorShell('#/floor/pick', body);
  $$('[data-fopen]').forEach((b) => b.addEventListener('click', async () => {
    // Open the window first, while the tap still counts, so tablet popup blockers allow it.
    const w = window.open('about:blank', '_blank');
    const { data, error } = await sb.storage.from(MANUAL_BUCKET).createSignedUrl(b.dataset.fopen, 3600);
    if (error) { if (w) w.close(); toast(errMsg(error), true); return; }
    if (w) { w.opener = null; w.location.href = data.signedUrl; } else { location.href = data.signedUrl; }
  }));
}, { worker: true });

// Run a checklist
route('/m/([^/?]+)/check/([0-9a-f-]{36})', async (id, cid) => {
  app.innerHTML = floorShell('#/m/' + encodeURIComponent(id), '<div class="loading">Loading…</div>');
  await loadCore();
  const a = core.assetById[id];
  const [cl] = await q(sb.from('checklists').select('*').eq('id', cid));
  const items = await q(sb.from('checklist_items').select('*').eq('checklist_id', cid).order('seq'));
  if (!a || !cl) throw new Error('Checklist not found');
  if (a.isSSI) { location.replace('#/safety/' + cid); return; }
  const ans = {}; // seq -> {answer, note}
  const pics = {}; // seq -> [{blob, url}] optional photos for a failed item
  const w = getWorker();
  const body = `
  <div class="stack" style="gap:6px"><span class="small muted">${esc(a.id)} · ${esc(a.name)}</span><h1>${esc(cl.title)}</h1>
    <span class="small muted">${FREQ[cl.frequency]} · ${esc(cl.doc_id)} Rev ${cl.revision}${cl.est_minutes ? ` · about ${cl.est_minutes} minutes` : ''}${cl.approved_by ? '' : ' · <b>draft – not approved</b>'}</span></div>
  <div class="row" style="justify-content:space-between"><span class="small muted">Answer every item. If something doesn't pass, say what you found.</span><b id="prog" class="small"></b></div>
  <form id="ckf" class="stack">
    ${items.map((it) => `<div class="qitem" data-item="${it.seq}"><div class="q"><div class="txt"><span class="muted" style="font-weight:700;width:24px;flex-shrink:0">${it.seq}</span>
      <div><div style="font-size:17px;font-weight:500">${esc(it.prompt)}</div><div class="small muted">${esc([it.area, it.criteria ? 'Pass if: ' + it.criteria : ''].filter(Boolean).join(' · '))}</div>${(it.manual_refs || []).length ? `<button type="button" class="btn sm mpbtn" data-mp="${it.seq}">Manual page${it.manual_refs.length > 1 ? 's' : ''}</button>` : ''}</div></div>
      ${it.input_type === 'number'
        ? `<div class="numin"><input type="number" inputmode="decimal" step="any" data-num aria-label="Item ${it.seq} reading"><span class="unit">${esc(it.unit || '')}</span></div>`
        : `<div class="yn" role="group" aria-label="Item ${it.seq}"><button type="button" class="yes" data-a="yes" aria-pressed="false">Yes</button><button type="button" class="no" data-a="no" aria-pressed="false">No</button></div>`}</div>
      <label class="t-bad" data-note hidden style="padding-left:36px">${it.input_type === 'number' ? 'Reading is outside the range. What did you find? (required)' : 'What did you find? (required)'}<textarea rows="2" style="font-weight:400;color:var(--ink)"></textarea></label>
      <div data-photo hidden style="padding-left:36px" class="stack"><div class="row" style="gap:10px;align-items:center"><label class="btn" style="height:52px;cursor:pointer">📷 Add a photo<input type="file" accept="image/*" data-pfile hidden></label><span class="small muted">Optional, up to ${PHOTO_MAX}. Shows the supervisor what's wrong.</span></div><div class="phprev" data-pprev></div></div></div>`).join('')}
    <label>Other notes (optional)<textarea name="notes" rows="2"></textarea></label>
    <p class="small muted" style="margin:0">Submitting as <b>${esc(w.name)}</b></p>
    <button class="btn primary big" type="submit" id="sub" disabled>Submit check</button>
  </form>`;
  app.innerHTML = floorShell('#/m/' + encodeURIComponent(id), body);
  const update = () => {
    const n = Object.keys(ans).length;
    $('#prog').textContent = `${n} of ${items.length} answered`;
    $('#sub').disabled = n < items.length;
  };
  update();
  $$('[data-mp]').forEach((b) => b.addEventListener('click', () => {
    const it = items.find((x) => x.seq === Number(b.dataset.mp));
    showManualPages(it.manual_refs, it.prompt).catch((err) => toast(errMsg(err), true));
  }));
  $$('[data-item]').forEach((box) => {
    const seq = Number(box.dataset.item);
    const ph = $('[data-photo]', box);
    const drawPics = () => {
      const list = pics[seq] || [];
      $('[data-pprev]', box).innerHTML = list.map((p, i) => `<span class="phthumb"><img src="${p.url}" alt="Photo ${i + 1}"><button type="button" data-prm="${i}" aria-label="Remove photo ${i + 1}">×</button></span>`).join('');
      $('label.btn', ph).style.display = list.length >= PHOTO_MAX ? 'none' : '';
      $$('[data-prm]', box).forEach((b) => b.addEventListener('click', () => { const [gone] = list.splice(+b.dataset.prm, 1); URL.revokeObjectURL(gone.url); drawPics(); }));
    };
    $('[data-pfile]', box).addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const blob = await shrinkPhoto(file);
        (pics[seq] = pics[seq] || []).push({ blob, url: URL.createObjectURL(blob) });
        drawPics();
      } catch (err) { toast(errMsg(err), true); }
    });
    // The photo area follows the note: shown only while the item is failing.
    new MutationObserver(() => { ph.hidden = $('[data-note]', box).hidden; }).observe($('[data-note]', box), { attributes: true, attributeFilter: ['hidden'] });
    $$('[data-a]', box).forEach((b) => b.addEventListener('click', () => {
      const v = b.dataset.a;
      $$('[data-a]', box).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      const itx = items.find((x) => x.seq === seq);
      const fail = v !== (itx && itx.pass_answer === 'no' ? 'no' : 'yes');
      ans[seq] = { answer: fail ? 'no' : 'yes', response: v, note: (ans[seq] && ans[seq].note) || '' };
      $$('[data-a]', box).forEach((x) => { x.classList.toggle('ok', x === b && !fail); x.classList.toggle('bad', x === b && fail); });
      box.classList.toggle('no', fail);
      const nl = $('[data-note]', box);
      nl.hidden = !fail;
      if (fail) $('textarea', nl).focus();
      update();
    }));
    const numEl = $('[data-num]', box);
    if (numEl) {
      const it = items.find((x) => x.seq === seq);
      numEl.addEventListener('input', () => {
        const raw = numEl.value.trim();
        const v = Number(raw);
        const nl = $('[data-note]', box);
        if (raw === '' || !Number.isFinite(v)) { delete ans[seq]; box.classList.remove('no'); nl.hidden = true; update(); return; }
        const ok = (it.min_value == null || v >= Number(it.min_value)) && (it.max_value == null || v <= Number(it.max_value));
        ans[seq] = { answer: ok ? 'yes' : 'no', value: v, note: (ans[seq] && ans[seq].note) || '' };
        box.classList.toggle('no', !ok);
        nl.hidden = ok;
        update();
      });
    }
    $('[data-note] textarea', box).addEventListener('input', (e) => { if (ans[seq]) ans[seq].note = e.target.value; });
  });
  $('#ckf').addEventListener('submit', (e) => {
    e.preventDefault();
    const missingNote = items.find((it) => ans[it.seq] && ans[it.seq].answer === 'no' && !ans[it.seq].note.trim());
    if (missingNote) { toast(`Item ${missingNote.seq}: say what you found`, true); $(`[data-item="${missingNote.seq}"] textarea`).focus(); return; }
    const answers = items.map((it) => ({ seq: it.seq, area: it.area, prompt: it.prompt, criteria: it.criteria, answer: ans[it.seq].answer, ...(ans[it.seq].response ? { response: ans[it.seq].response } : {}), note: (ans[it.seq].note || '').trim(), ...(it.input_type === 'number' ? { value: ans[it.seq].value, unit: it.unit || '' } : {}) }));
    const failed = answers.filter((x) => x.answer === 'no');
    busy($('#sub'), async () => {
      const worker = getWorker();
      if (!worker) { location.hash = '#/floor'; return; }
      // Upload photos for items that are still failing; photos on items changed back to a pass are dropped.
      for (const x of failed) {
        const list = pics[x.seq] || [];
        if (!list.length) continue;
        x.photos = [];
        for (const p of list) {
          const path = `${id}/${shopToday()}/${crypto.randomUUID()}.jpg`;
          const { error } = await sb.storage.from(PHOTO_BUCKET).upload(path, p.blob, { contentType: 'image/jpeg', upsert: false });
          if (error) throw new Error('A photo did not upload (' + errMsg(error) + '). Check the connection and press Submit again.');
          x.photos.push(path);
        }
      }
      await q(sb.from('inspections').insert({ checklist_id: cid, performed_by: worker.name, result: failed.length ? 'fail' : 'pass', answers, notes: formData(e.target).notes || '' }));
      if (!failed.length) { doneScreen(id, `${FREQ[cl.frequency]} check saved. All ${answers.length} items passed.`); return; }
      // Something failed: ask if the machine can still run
      app.innerHTML = floorShell('', `<div class="notice"><b>Check saved with ${failed.length} failed item${failed.length > 1 ? 's' : ''}.</b> It's on the Exceptions report for the ${esc(a.department)} lead.</div>
        <h1>Can ${esc(a.id)} still run?</h1>
        <div class="statusbtns">${['running', 'limited', 'down'].map((s) => `<button type="button" class="s-${s}" data-s="${s}" aria-pressed="${s === a.status}">${s === 'running' ? 'Yes, fine' : STATUS[s]}</button>`).join('')}</div>
        <button class="btn primary big" id="stok">Continue</button>`);
      let chosen = a.status;
      $$('[data-s]').forEach((b) => b.addEventListener('click', () => { chosen = b.dataset.s; $$('[data-s]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }));
      $('#stok').addEventListener('click', (ev) => busy(ev.target, async () => {
        if (chosen !== a.status) await q(sb.rpc('set_asset_status', { p_asset: id, p_status: chosen, p_note: 'After failed check: ' + failed.map((x) => '#' + x.seq + ' ' + x.prompt).join('; '), p_by: worker.name }));
        doneScreen(id, `Saved. ${a.id} is marked ${STATUS[chosen]}.`);
      }));
    });
  });
}, { worker: true });

function doneScreen(id, msg) {
  app.innerHTML = floorShell('', `<div class="card stack" style="align-items:flex-start"><h1 class="t-ok">Done</h1><p style="margin:0;font-size:17px">${esc(msg)}</p>
    <div class="row"><a class="btn primary big" href="#/floor">Main screen</a><a class="btn big" href="#/m/${encodeURIComponent(id)}">Back to ${esc(id)}</a></div></div>`);
}

// Skip a check
route('/m/([^/?]+)/skip/([0-9a-f-]{36})', async (id, cid) => {
  app.innerHTML = floorShell('#/m/' + encodeURIComponent(id), '<div class="loading">Loading…</div>');
  await loadCore();
  const a = core.assetById[id];
  const [cl] = await q(sb.from('checklists').select('*').eq('id', cid));
  if (!a || !cl) throw new Error('Checklist not found');
  const w = getWorker();
  app.innerHTML = floorShell('#/m/' + encodeURIComponent(id), `
  <div class="stack" style="gap:6px"><span class="small muted">${esc(a.id)} · ${esc(a.name)} · ${FREQ[cl.frequency]}</span><h1>Skip this check</h1></div>
  <div class="notice">Skipped checks show on the Exceptions report. "Machine is down" and "Machine isn't being used" close automatically; other reasons go to the ${esc(a.department || 'department')} lead.</div>
  <form id="skf" class="stack">
    <fieldset class="stack" style="border:0;padding:0;margin:0;gap:10px"><legend style="font-weight:700;margin-bottom:10px">Why can't you do it?</legend>
      ${Object.entries(SKIP_REASONS).map(([k, v]) => `<label class="choice"><input type="radio" name="reason" value="${k}" required ${k === 'machine_down' && a.status === 'down' ? 'checked' : ''}> ${v}</label>`).join('')}</fieldset>
    <label>Add a note (required)<textarea name="note" rows="3" required></textarea></label>
    <label>Will it be made up?<select name="makeup" style="height:56px"><option>Yes, later today</option><option>Yes, next shift</option><option>Yes, tomorrow</option><option>No</option><option value="">Not sure</option></select></label>
    <p class="small muted" style="margin:0">Skipping as <b>${esc(w.name)}</b></p>
    <div class="row"><button class="btn primary big" type="submit">Submit skip</button><a class="btn big" href="#/m/${encodeURIComponent(id)}/check/${cid}">Do the check instead</a></div>
  </form>`);
  $('#skf').addEventListener('submit', (e) => {
    e.preventDefault(); const f = formData(e.target);
    busy($('button[type=submit]', e.target), async () => {
      const worker = getWorker(); if (!worker) { location.hash = '#/floor'; return; }
      await q(sb.from('skips').insert({ checklist_id: cid, reason: f.reason, note: f.note, makeup: f.makeup || '', reported_by: worker.name }));
      doneScreen(id, `Skip recorded for the ${FREQ[cl.frequency].toLowerCase()} check.`);
    });
  });
}, { worker: true });

// Report a problem
route('/m/([^/?]+)/problem', async (id) => {
  app.innerHTML = floorShell('#/m/' + encodeURIComponent(id), '<div class="loading">Loading…</div>');
  await loadCore();
  const a = core.assetById[id];
  if (!a) throw new Error('Machine not found');
  const w = getWorker();
  let st = a.status === 'running' ? '' : a.status;
  app.innerHTML = floorShell('#/m/' + encodeURIComponent(id), `
  <div class="stack" style="gap:6px"><span class="small muted">${esc(a.id)} · ${esc(a.name)}</span><h1>Report a problem</h1></div>
  <form id="prf" class="stack" style="gap:20px">
    <fieldset style="border:0;padding:0;margin:0"><legend style="font-weight:700;margin-bottom:10px">Can the machine still run?</legend>
      <div class="statusbtns">${[['running', 'Yes, fine'], ['limited', 'Limited'], ['down', 'Down']].map(([s, t]) => `<button type="button" class="s-${s}" data-s="${s}" aria-pressed="${s === st}">${t}</button>`).join('')}</div></fieldset>
    <label>What kind of problem?<select name="category" style="height:56px">${PROBLEM_CATS.map((c) => `<option>${c}</option>`).join('')}</select></label>
    <label>What happened? (required)<textarea name="description" rows="4" required></textarea></label>
    <label class="choice"><input type="checkbox" name="loto"> Machine is locked out / tagged out</label>
    <p class="small muted" style="margin:0">Reporting as <b>${esc(w.name)}</b></p>
    <button class="btn primary big" type="submit">Send report</button>
  </form>`);
  $$('[data-s]').forEach((b) => b.addEventListener('click', () => { st = b.dataset.s; $$('[data-s]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }));
  $('#prf').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!st) { toast('Tap whether the machine can still run', true); return; }
    const f = formData(e.target);
    busy($('button[type=submit]', e.target), async () => {
      const worker = getWorker(); if (!worker) { location.hash = '#/floor'; return; }
      await q(sb.rpc('report_problem', { p_asset: id, p_status: st, p_category: f.category, p_description: f.description, p_loto: f.loto === 'on', p_by: worker.name }));
      doneScreen(id, `Problem reported. ${a.id} is marked ${STATUS[st]}.`);
    });
  });
}, { worker: true });

// Log other work (floor)
route('/m/([^/?]+)/log', async (id) => {
  app.innerHTML = floorShell('#/m/' + encodeURIComponent(id), '<div class="loading">Loading…</div>');
  await loadCore();
  const a = core.assetById[id];
  if (!a) throw new Error('Machine not found');
  const w = getWorker();
  const kinds = logKindsFor(id);
  const pk = kinds.includes(query().get('kind')) ? query().get('kind') : kinds[0];
  app.innerHTML = floorShell('#/m/' + encodeURIComponent(id), `
  <div class="stack" style="gap:6px"><span class="small muted">${esc(a.id)} · ${esc(a.name)}</span><h1>${VEH_KINDS.includes(pk) && query().get('kind') ? 'Log ' + LOG_KIND[pk].toLowerCase() : 'Log other work'}</h1></div>
  <form id="lwf" class="stack" style="gap:18px">
    <label>Type<select name="kind" id="lwkind" style="height:56px">${kinds.map((k) => `<option value="${k}" ${k === pk ? 'selected' : ''}>${LOG_KIND[k]}</option>`).join('')}</select></label>
    <label>What was done (required)<input name="title" id="lwtitle" required style="height:56px"></label>
    ${isVeh(id) ? '<label>Odometer (mi, required)<input name="odometer" id="lwodo" type="number" min="0" step="1" inputmode="numeric" style="height:56px"></label>' : ''}
    <label>Details<textarea name="notes" rows="3"></textarea></label>
    <label>Date<input type="date" name="done_on" value="${shopToday()}" max="${shopToday()}" required style="height:56px"></label>
    ${a.status !== 'running' ? `<label class="choice"><input type="checkbox" name="back"> ${esc(a.id)} is fixed – mark it Running</label>` : ''}
    <p class="small muted" style="margin:0">Logging as <b>${esc(w.name)}</b></p>
    <button class="btn primary big" type="submit">Save</button>
  </form>`);
  const lwHint = () => {
    const k = $('#lwkind').value, t = $('#lwtitle');
    t.placeholder = LOG_HINT[k] && k !== 'oil_change' ? LOG_HINT[k] : '';
    if (k === 'oil_change' && !t.value) t.value = LOG_HINT.oil_change;
    if ($('#lwodo')) $('#lwodo').required = true;
  };
  $('#lwkind').addEventListener('change', lwHint); lwHint();
  $('#lwf').addEventListener('submit', (e) => {
    e.preventDefault(); const f = formData(e.target);
    busy($('button[type=submit]', e.target), async () => {
      const worker = getWorker(); if (!worker) { location.hash = '#/floor'; return; }
      await q(sb.from('maintenance_logs').insert({ asset_id: id, kind: f.kind, title: f.title, notes: f.notes, done_by: worker.name, done_on: f.done_on, odometer: f.odometer ? Number(f.odometer) : null }));
      if (f.back === 'on') await q(sb.rpc('set_asset_status', { p_asset: id, p_status: 'running', p_note: 'Fixed: ' + f.title, p_by: worker.name }));
      doneScreen(id, 'Work logged' + (f.back === 'on' ? ` and ${a.id} is back to Running.` : '.'));
    });
  });
}, { worker: true });

// ------------------------------------------------------------------ start
(async function start() {
  const { data } = await sb.auth.getSession();
  session = data.session;
  sb.auth.onAuthStateChange((_ev, s) => {
    const had = !!session;
    session = s;
    if (!s) { profile = null; if (had) render(); }
  });
  render();
})();

})();
