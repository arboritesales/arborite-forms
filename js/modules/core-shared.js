// ============================================================================
// GENERATED FILE — this is js/app.js, built from js/modules/*.js
// Do NOT edit js/app.js directly — your changes will be overwritten next
// build. Edit the relevant file in js/modules/ instead, then run
// ./build-app-js.sh from the project root to regenerate this file.
// ============================================================================

// (Service worker registration/auto-update lives in audits.js — keep it in one place)

// ── iOS COMPATIBILITY ──
if (typeof console === 'undefined') {
  window.console = {log:function(){},error:function(){},warn:function(){},assert:function(){}};
}
if (typeof console.assert !== 'function') { console.assert = function(){}; }

// ── AUTH ──
var _supaSession = null;
var _supaSessionRefreshTimer = null;
function _storeSession(data) {
  _supaSession = data;
  _scheduleSupaSessionRefresh();
  setTimeout(_resyncPendingJobs, 1500); // send anything saved offline on this device
}

function _clearSession() {
  _supaSession = null;
  if (_supaSessionRefreshTimer) { clearTimeout(_supaSessionRefreshTimer); _supaSessionRefreshTimer = null; }
}

function _authToken() {
  return (_supaSession && _supaSession.access_token) ? _supaSession.access_token : SUPA_KEY;
}

// Supabase login tokens expire (~1hr by default) and nothing was ever
// refreshing them — a session left open past that started failing every
// save with a misleading "check your connection" 401, with no way back
// short of a full reload (which loses whatever was on screen). Refresh
// proactively, well before expiry, so a normal working session never hits
// this at all.
function _scheduleSupaSessionRefresh() {
  if (_supaSessionRefreshTimer) { clearTimeout(_supaSessionRefreshTimer); _supaSessionRefreshTimer = null; }
  if (!_supaSession || !_supaSession.expires_at || !_supaSession.refresh_token) return;
  var msUntilExpiry = (_supaSession.expires_at * 1000) - Date.now();
  var delay = Math.max(msUntilExpiry - 5 * 60 * 1000, 10 * 1000);
  _supaSessionRefreshTimer = setTimeout(function() {
    _refreshSupaSession().catch(function() {}); // silent — supaFetch's reactive retry is the fallback if this is missed (e.g. laptop asleep)
  }, delay);
}

// Also used reactively by supaFetch() on a 401, in case the proactive
// refresh above was missed (computer asleep through the refresh window, etc).
function _refreshSupaSession() {
  if (!_supaSession || !_supaSession.refresh_token) return Promise.reject(new Error('No session to refresh'));
  var refreshToken = _supaSession.refresh_token;
  return fetch(SUPA_URL + '/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    headers: {'Content-Type':'application/json','apikey':SUPA_KEY},
    body: JSON.stringify({refresh_token: refreshToken}),
    credentials: 'omit', mode: 'cors'
  })
  .then(function(r) { return r.json().then(function(d) { return {ok:r.ok, data:d}; }); })
  .then(function(res) {
    if (!res.ok || !res.data.access_token) throw new Error('refresh failed');
    _supaSession = {access_token: res.data.access_token, refresh_token: res.data.refresh_token || refreshToken, expires_at: res.data.expires_at};
    _scheduleSupaSessionRefresh();
  });
}

// Lock screen has separate boxes: 'team' (the shared login every field user
// uses) and 'manager' (a separate Supabase Auth account with the same UI/password
// gates, but managerUnlocked=true — see openVehRecord/openCatRecord/Survey Report).
// The third box, Staff Portal, is handled in staff-portal.js.
var LOCK_FIELDS = {
  team:    { inp: 'lockPass',    err: 'lockErr',    email: 'login' + '@arborite.app' },
  manager: { inp: 'lockMgrPass', err: 'lockMgrErr', email: 'manager' + '@arborite.app' }
};

// Log Out button on the Welcome screen — used by both team and manager
// sessions. The session var is never persisted (no localStorage), so this
// just resets in-memory state and re-shows the lock screen;
// a page reload would do the same.
function logoutToTeamLogin() {
  if (!confirm('Log out and return to the employee login screen?')) return;
  // A waiting app update (see _appUpdateReady) can go in now — the reload
  // lands on the login screen, which is where this is heading anyway.
  if (typeof _appUpdatePending !== 'undefined' && _appUpdatePending) { window.location.reload(); return; }
  managerUnlocked = false;
  _clearSession();
  ['team', 'manager'].forEach(function(mode) {
    var pass = document.getElementById(LOCK_FIELDS[mode].inp);
    var err = document.getElementById(LOCK_FIELDS[mode].err);
    if (pass) pass.value = '';
    if (err) err.textContent = '';
  });
  var jss = document.getElementById('jobSelectScreen');
  var dash = document.getElementById('dashboard');
  if (jss) jss.style.display = 'none';
  if (dash) dash.style.display = 'none';
  var ls = document.getElementById('lockScreen');
  if (ls) ls.style.display = '';
}

function checkPass(mode) {
  if (mode !== 'manager') mode = 'team';
  var inp = document.getElementById(LOCK_FIELDS[mode].inp);
  var err = document.getElementById(LOCK_FIELDS[mode].err);
  if (!inp) return;
  var password = inp.value;
  if (!password) return;
  inp.disabled = true;
  if (err) err.textContent = '';
  var email = LOCK_FIELDS[mode].email;
  fetch(SUPA_URL + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: {'Content-Type':'application/json','apikey':SUPA_KEY},
    body: JSON.stringify({email: email, password: password}),
    credentials: 'omit', mode: 'cors'
  })
  .then(function(r){ return r.json().then(function(d){ return {ok:r.ok,data:d}; }); })
  .then(function(res) {
    inp.disabled = false;
    if (res.ok && res.data.access_token) {
      _storeSession({access_token:res.data.access_token, refresh_token:res.data.refresh_token, expires_at:res.data.expires_at});
      managerUnlocked = (mode === 'manager');
      inp.value = '';
      var ls = document.getElementById('lockScreen');
      if (ls) ls.style.display = 'none';
      showJobSelectScreen();
    } else {
      if (err) err.textContent = 'Incorrect password — try again';
      inp.value = '';
      inp.focus();
    }
  })
  .catch(function() {
    inp.disabled = false;
    if (err) err.textContent = 'Connection error — try again';
    inp.focus();
  });
}



// Record-viewing and Office passwords are checked on the server (see
// supabase_security_hardening_2026-11-04.sql), never in this public code.
function _verifyOfficeCode(kind, code, cb) {
  supaFetch('POST', 'rpc/verify_office_code', {p_kind: kind, p_code: code})
    .then(function(r) { return r.ok ? r.json() : false; })
    .then(function(ok) { cb(ok === true); })
    .catch(function() { cb(false); });
}

// ── SAFE DISPLAY ──
// Anything saved by a user must go through these before being put into
// innerHTML — otherwise saved text could run as code in whoever opens it.
function _esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}
// For a value inside a single-quoted string in an onclick="..." attribute
function _escJs(s) {
  return _esc(String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
}

// ── CONFIG ──
var SUPA_URL = 'https://labskiotmfvdgcfbhbbl.supabase.co';
var SUPA_KEY = 'sb_publishable_D15QbbKwIm3FB1Lwdcn_YA_TxfXuDX9';
var TABLE    = 'job_forms';
var PANELS   = ['powa','signoff','method','daily','documents','emergency'];
var STAFF, MACHINES, CUSTOM_STAFF, CUSTOM_MACHINES, allJobs, currentJobRef, pads, drCount, docStore;

// SheetJS is ~900KB and only needed by the Excel export buttons, so it's
// fetched the first time one is pressed instead of blocking every app start.
var XLSX_CDN = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
var _xlsxQueue = null;
function _withXlsx(cb) {
  if (typeof XLSX !== 'undefined') { cb(); return; }
  if (_xlsxQueue) { _xlsxQueue.push(cb); return; }
  _xlsxQueue = [cb];
  var s = document.createElement('script');
  s.src = XLSX_CDN;
  s.onload = function() {
    var q = _xlsxQueue; _xlsxQueue = null;
    q.forEach(function(fn) { fn(); });
  };
  s.onerror = function() {
    _xlsxQueue = null;
    s.parentNode.removeChild(s);
    alert('Excel export is unavailable — please check your internet connection and try again.');
  };
  document.head.appendChild(s);
}

// A subcontractor job link (?jobLink=<token> — see job-share-link.js) skips
// the team login entirely and opens straight into that one job's forms.
var JOB_LINK_TOKEN = null;

// Adds the link's token to a documents/signatures request. The server checks
// it and only opens that link's own job (job_link_ref, in
// sql/supabase_job_link_saves_2026-12-10.sql). No effect for the team login.
function _withLinkHdr(h) {
  if (JOB_LINK_TOKEN) h['x-job-link'] = JOB_LINK_TOKEN;
  return h;
}
// Link users may add files but not replace them (every path is unique anyway)
function _upsertHdr() { return JOB_LINK_TOKEN ? 'false' : 'true'; }

function init() {
  CUSTOM_STAFF = []; CUSTOM_MACHINES = []; allJobs = []; currentJobRef = ''; pads = {}; drCount = 0; docStore = {};
  STAFF    = ["Joe Grace", "Liam Cooper", "Liam Couling", "Jason Hiscock", "Jack Fisher", "Luke Richardson", "James Hilborn", "Dave Norris", "Jon Challinor", "Joel Cripps", "Brook Taylor-Ware", "Olly Key", "George Sim", "Shai Kelleher", "Graham Calvert"];
  MACHINES = ["ARB Team", "Kubota 2.7", "CC145", "Cutter", "LV800", "Climber", "MEWP", "Hinowa 2010", "TPF", "FSID74", "Sub Contractor"];
}

// ── SHARED FIELD MAP ──
var SHARED_MAP = {
  p_client:     ['so_client','ms_client','dr_site'],
  p_address:    ['so_site','ms_site','wl_site','aud_site'],
  p_quote:      ['so_quote','ms_jobno','dr_quote','wl_quote'],
  so_site:      ['p_address','ms_site','wl_site','aud_site'],
  so_quote:     ['p_quote','ms_jobno','dr_quote','wl_quote'],
  so_works:     ['ms_scope','wl_scope'],
  wl_quote:     ['p_quote','so_quote','ms_jobno','dr_quote'],
  wl_site:      ['p_address','so_site','ms_site'],
  wl_scope:     ['so_works','ms_scope']
  // p_w3w removed — w3w fields sync directly to avoid restore wipe
  // p_supervisor removed — each form's supervisor is independent
  // aud_site removed — Audit is now a standalone form, not tied to a job
};

function buildSupervisorList() {
  var dl = document.getElementById('ms_supervisor_list');
  if (!dl) return;
  dl.innerHTML = '';
  var names = allStaff();
  for (var i = 0; i < names.length; i++) {
    var opt = document.createElement('option');
    opt.value = names[i];
    dl.appendChild(opt);
  }
}

function buildCompletedByList() {
  var dl = document.getElementById('completed_by_list');
  if (!dl) return;
  dl.innerHTML = '';
  var names = allStaff();
  for (var i = 0; i < names.length; i++) {
    var opt = document.createElement('option');
    opt.value = names[i];
    dl.appendChild(opt);
  }
}

function syncShared() {
  for (var src in SHARED_MAP) {
    var el = document.getElementById(src);
    var val = el ? el.value : '';
    var tgts = SHARED_MAP[src];
    for (var i = 0; i < tgts.length; i++) {
      var t = document.getElementById(tgts[i]);
      if (t && t.tagName === 'SELECT') {
        // For selects, find matching option or skip
        for (var oi = 0; oi < t.options.length; oi++) {
          if (t.options[oi].value === val) { t.value = val; break; }
        }
      } else if (t) {
        if (val) t.value = val;  // only overwrite target if source has a value
      }
    }
  }
}

// ── STAFF / MACHINES ──
function allStaff()    { return STAFF.concat(CUSTOM_STAFF); }
function allMachines() { return MACHINES.concat(CUSTOM_MACHINES); }

function makeStaffOpts(ph) {
  var o = '<option value="">-- ' + ph + ' --</option>';
  var list = allStaff();
  for (var i = 0; i < list.length; i++) o += '<option value="' + list[i] + '">' + list[i] + '</option>';
  o += '<option value="__new__">+ Add new name...</option>';
  return o;
}
function makeMachineOpts() {
  var o = '<option value="">-- Select task / machine --</option>';
  var list = allMachines();
  for (var i = 0; i < list.length; i++) o += '<option value="' + list[i] + '">' + list[i] + '</option>';
  o += '<option value="__new__">+ Add new...</option>';
  return o;
}
// Rebuild every name/machine dropdown's <option> list from the current
// STAFF/MACHINES + CUSTOM_STAFF/CUSTOM_MACHINES, preserving each select's
// current value. Must run after CUSTOM_STAFF/CUSTOM_MACHINES changes (a new
// name is added, a job is loaded, or forms are cleared for a new job) —
// otherwise a select's option list still reflects whatever was current when
// the page first loaded, and setting .value to a name not in that list
// silently fails (the field just appears blank).
function refreshStaffSelects() {
  var all = document.querySelectorAll('.staff-sel');
  for (var i = 0; i < all.length; i++) {
    var cur = all[i].value;
    var ph = (all[i].options[0] ? all[i].options[0].text.replace('-- ','').replace(' --','') : 'Select name');
    all[i].innerHTML = makeStaffOpts(ph);
    all[i].value = cur;
  }
}
function refreshMachineSelects() {
  var all = document.querySelectorAll('.machine-sel');
  for (var i = 0; i < all.length; i++) {
    var cur = all[i].value;
    all[i].innerHTML = makeMachineOpts();
    all[i].value = cur;
  }
}
function handleStaffSel(sel) {
  if (sel.value !== '__new__') return;
  var name = prompt('Enter new name:');
  if (!name || !name.trim()) { sel.value = ''; return; }
  name = name.trim();
  CUSTOM_STAFF.push(name);
  refreshStaffSelects();
  sel.value = name;
  buildAiderChecks();
}
function handleMachineSel(sel) {
  if (sel.value !== '__new__') return;
  var name = prompt('Enter new machine/task:');
  if (!name || !name.trim()) { sel.value = ''; return; }
  name = name.trim();
  CUSTOM_MACHINES.push(name);
  refreshMachineSelects();
  sel.value = name;
}
function toggleAllComms(cb) {
  var ids = ['comms_voice','comms_hand','comms_sena','comms_other'];
  for (var i = 0; i < ids.length; i++) document.getElementById(ids[i]).checked = cb.checked;
  document.getElementById('comms_other_text').style.display = cb.checked ? 'inline-block' : 'none';
}
function toggleCommsOther(cb) {
  document.getElementById('comms_other_text').style.display = cb.checked ? 'inline-block' : 'none';
  if (!cb.checked) document.getElementById('comms_other_text').value = '';
}

// ── TABS ──
function showTab(id, btn) {
  // Audit password is checked in openForm() when clicking the tile
  for (var i = 0; i < PANELS.length; i++) {
    document.getElementById(PANELS[i]).style.display = (PANELS[i] === id) ? 'block' : 'none';
  }
  var tabs = document.querySelectorAll('.tab');
  for (var i = 0; i < tabs.length; i++) {
    var isEmerg = tabs[i].classList.contains('tab-emergency');
    var base = isEmerg ? 'tab tab-emergency' : 'tab';
    var isActive = btn ? (tabs[i] === btn) : (tabs[i].getAttribute('onclick') && tabs[i].getAttribute('onclick').indexOf("'" + id + "'") >= 0);
    tabs[i].className = isActive ? base + ' active' : base;
  }
  window.scrollTo(0, 0);
  if (id === 'documents') setTimeout(_prefetchStorageDocs, 200);
  setTimeout(function() {
    // Only init canvases in the visible panel, then restore cached signatures
    var cs = document.querySelectorAll('#' + id + ' .sig-wrap canvas');
    for (var i = 0; i < cs.length; i++) {
      initSig(cs[i].id);
      if (sigCache[cs[i].id]) _paintSigOnCanvas(cs[i].id, sigCache[cs[i].id]);
    }
  }, 80);
}

// ── INIT ──
window.addEventListener('load', function() {
  _pruneJobLocalCache();
  init();
  for (var i = 0; i < PANELS.length; i++) {
    document.getElementById(PANELS[i]).style.display = 'none';
  }
  buildAll();
  setTimeout(initAllSigs, 400);
  setTimeout(renderAllDocLists, 500);
  var jobLinkToken = new URLSearchParams(window.location.search).get('jobLink');
  if (jobLinkToken) {
    JOB_LINK_TOKEN = jobLinkToken;
    bootstrapJobLink();
  } else if (SUPA_URL !== 'YOUR_SUPABASE_URL') {
    // Pre-load job list so Load Job modal shows jobs immediately
    fetchJobList();
  }
});

// ── BUILD ──
function buildAll() {
  buildCompTable();
  buildEquipTable();
  buildAiderChecks();
  buildAudOpsChecks();
  buildOpSigs('opSigsPowa', 10, 'po');
  // opSigsMethod replaced by 15 individual sig boxes
  buildDailyRows(12);
  initAllStaffSelects();
  initDocDropZones();
}

function initAllStaffSelects() {
  // Populate non-staff-sel selects that need staff names
  var extraSels = ['ms_supervisor','p_completed_by'];
  for (var ei = 0; ei < extraSels.length; ei++) {
    var es = document.getElementById(extraSels[ei]);
    if (es && es.tagName === 'SELECT' && (!es.options || es.options.length < 2)) {
      var ph2 = (extraSels[ei] === 'ms_supervisor') ? 'Select site supervisor' : 'Select name';
      es.innerHTML = makeStaffOpts(ph2);
    }
  }
  var selects = document.querySelectorAll('.staff-sel');
  for (var i = 0; i < selects.length; i++) {
    var s = selects[i];
    var ph = 'Select name';
    if (s.id === 'ms_supervisor' || s.id === 'p_supervisor' || s.id === 'dr_supervisor') ph = 'Select site supervisor';
    if (!s.options || s.options.length === 0) {
      s.innerHTML = makeStaffOpts(ph);
    }
  }
}

function buildAudOpsChecks() {
  var wrap = document.getElementById('aud_ops_checks');
  if (!wrap) return;
  var list = allStaff(), h = '';
  for (var i = 0; i < list.length; i++) {
    h += '<label style="display:flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;white-space:nowrap;padding:2px 0;">'
      + '<input type="checkbox" id="aud_op_' + i + '" value="' + list[i] + '" style="width:15px;height:15px;accent-color:var(--green);">'
      + ' ' + list[i] + '</label>';
  }
  wrap.innerHTML = h;
}

function buildCompTable() {
  var Qs = [
    ['Does the site foreman have access to company documentation at the point of work?',['Yes','No']],
    ['Has the client been briefed on the work to be undertaken?',['Yes','Client not available']],
    ['Has the client identified any significant hazards?',['Yes','No','N/a']],
    ['Have the hazards identified by the client been considered in the SMP?',['Yes','No','N/a']],
    ['Have company vehicles been parked safely, appropriately and courteously?',['Yes','N/a']],
    ['Have all reasonable approaches to the worksite been adequately signed and guarded?',['Yes','N/a']],
    ['Do operators hold competencies relevant to the work / equipment to be used?',['Yes','No']],
    ['Has all equipment been subject to pre-use checks, is serviceable with safety features present?',['Yes']],
    ['Are all operators wearing correct PPE, free from defect and fit for use?',['Yes','N/a']],
    ['Are there visible signs of protected species e.g. nesting birds, bats etc.?',['Yes','No','N/a']],
    ['If protected species observed, has a disturbance assessment been completed?',['Yes','No','N/a']],
    ['Are vehicles secure with valuables out of sight?',['Yes','N/a']],
    ['Has an appropriate fuelling point been selected with proactive spill provision?',['Yes','N/a']],
    ['Is the weather suitable for the work to be completed?',['Yes','No']],
    ['Is a concerning Pest and/or Disease present or suspected on or adjacent to the site?',['Yes','No','Unknown']]
  ];
  var tbody = document.getElementById('compQ'), rows = '';
  for (var i = 0; i < Qs.length; i++) {
    var opts = '';
    for (var j = 0; j < Qs[i][1].length; j++) {
      opts += '<label class="opt"><input type="radio" name="cq' + i + '" value="' + Qs[i][1][j] + '"> ' + Qs[i][1][j] + '</label>';
    }
    rows += '<tr><td>' + Qs[i][0] + '</td><td class="ac"><div class="opts" style="justify-content:center;">' + opts + '</div></td></tr>';
  }
  tbody.innerHTML = rows;
}

function buildEquipTable() {
  var items = ['Emergency Contingencies (EC)','Site Considerations (SC)','Environmental Considerations (EnC)',
    'Machinery Considerations (MC)','Chainsaw (C)','Tree Climbing (TC)','Chainsaw in The Tree (CT)',
    'Tree Felling (TF)','Hand Held Pruning Tools (PT)','Tree Planting (TP)',
    'Blower, Vacuum, Sucker (BVS)','Brushwood Chipper (BC)','Stump Grinder (SG)','Winches (W)',
    'Brushcutter / Trimmer / Clearing Saw (BTC)','Hedgetrimmers (HT)','Mechanised Pole Pruner (MPP)',
    'Hydraulic Loading Arm (HLA)','MEWP','Compact Loading Machine (CLM)','Excavator (EX)',
    'Ladders (LAD)','Tractor Use (TU)'];
  var tbody = document.getElementById('equipRows'), rows = '';
  for (var i = 0; i < items.length; i++) {
    rows += '<tr><td>' + items[i] + '</td>'
      + '<td><input type="checkbox" id="eq_' + i + '_pre"></td>'
      + '<td><input type="checkbox" id="eq_' + i + '_day"></td></tr>';
  }
  tbody.innerHTML = rows;
}

function buildAiderChecks() {
  var wrap = document.getElementById('aider_checks');
  if (!wrap) return;
  var list = allStaff(), h = '';
  for (var i = 0; i < list.length; i++) {
    h += '<label style="display:flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;white-space:nowrap;padding:2px 0;">'
      + '<input type="checkbox" id="aider_' + i + '" value="' + list[i] + '" style="width:15px;height:15px;accent-color:var(--green);">'
      + ' ' + list[i] + '</label>';
  }
  wrap.innerHTML = h;
}

function buildOpSigs(cid, count, prefix) {
  var c = document.getElementById(cid);
  if (!c) return;
  var h = '<div class="op-grid">';
  for (var i = 1; i <= count; i++) {
    var sid = prefix + '_s' + i, nid = prefix + '_n' + i, did = prefix + '_d' + i;
    var br = (i % 2 === 1) ? 'border-right:1px solid var(--border);' : '';
    h += '<div class="op-cell" style="' + br + '">';
    h += '<div style="display:flex;align-items:center;margin-bottom:6px;">';
    h += '<span class="op-num">' + i + '</span>';
    h += '<select id="' + nid + '" class="staff-sel" style="flex:1;" onchange="handleStaffSel(this)">' + makeStaffOpts('Select operator') + '</select>';
    h += '</div><div class="sig-lbl">Signature</div>';
    h += '<div class="sig-wrap"><canvas id="' + sid + '" height="90"></canvas>';
    h += '<button class="sig-clr" data-sig="' + sid + '" onclick="clrSig(this.dataset.sig)">Clear</button></div>';
    h += '<div style="display:flex;align-items:center;gap:6px;margin-top:6px;font-size:11px;color:var(--mid);">';
    h += 'Date: <input id="' + did + '" type="date" style="border-bottom:1px solid var(--border);padding:2px;font-size:11px;background:transparent;border-top:none;border-left:none;border-right:none;outline:none;">';
    h += '</div></div>';
  }
  h += '</div>';
  c.innerHTML = h;
}

function buildDailyRows(n) { for (var i = 0; i < n; i++) addDrRow(); }

function addDrRow() {
  var tbody = document.getElementById('drRows');
  if (!tbody) return;
  var i = ++drCount, sid = 'dr_s' + i;
  var did = 'dr_date' + i, tiin = 'dr_in' + i, tout = 'dr_out' + i;
  var mid = 'dr_mach' + i;
  var mSel = '<select id="' + mid + '" class="machine-sel" onchange="handleMachineSel(this)">' + makeMachineOpts() + '</select>';
  var sSel = '<select id="dr_name' + i + '" class="staff-sel" onchange="handleStaffSel(this)">' + makeStaffOpts('Select name') + '</select>';
  var tr = document.createElement('tr');
  tr.innerHTML = '<td><input type="date" id="' + did + '"></td>'
    + '<td><input type="text" id="' + tiin + '" placeholder="08:00"></td>'
    + '<td><input type="text" id="' + tout + '" placeholder="17:00"></td>'
    + '<td>' + mSel + '</td><td>' + sSel + '</td>'
    + '<td class="sig-cell"><div class="sig-wrap"><canvas id="' + sid + '" height="90"></canvas>'
    + '<button class="sig-clr" data-sig="' + sid + '" onclick="clrSig(this.dataset.sig)">&#x2715;</button></div></td>';
  tbody.appendChild(tr);
  // Wire autosave immediately — rows added via "+ Add Row" while the panel
  // is already open never get listeners otherwise (attachAutoSave only runs
  // when the panel is opened), so typing in a fresh row silently went unsaved.
  wireAutoSaveOn(tr, 'daily');
  setTimeout(function(s){ return function(){ initSig(s); }; }(sid), 100);
}

// Ensure the Daily Task Register has at least as many rows as the saved
// data references (e.g. dr_date14 exists) — otherwise those fields have
// nowhere to restore into, and the next autosave (a full overwrite) wipes
// them from the database for good.
function ensureDailyRowsFor(data) {
  if (!data) return;
  var maxN = 12;
  for (var k in data) {
    var m = /^dr_date(\d+)$/.exec(k);
    if (m) { var n = parseInt(m[1], 10); if (n > maxN) maxN = n; }
  }
  while (drCount < maxN) addDrRow();
}

