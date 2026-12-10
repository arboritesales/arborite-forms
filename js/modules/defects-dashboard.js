// ── DEFECTS BADGE — surfaces unresolved defects to a manager without having
// to open Checks → All Check Categories → Defects. Manager-only: skipped
// entirely (no network calls, badges hidden) when managerUnlocked is false,
// per the requirement that this stays out of the employee view. "Unresolved"
// mirrors renderDefectsList's own isFixed check — anything whose
// defect_status isn't 'fixed' or 'cleared' (including unset/null) counts. ──
function refreshDefectsBadge() {
  var welcomeBadge = document.getElementById('checksDefectTileBadge');
  var tileBadge = document.getElementById('defectsTileBadge');
  var banner = document.getElementById('checksDefectBanner');
  if (!managerUnlocked) {
    if (welcomeBadge) welcomeBadge.style.display = 'none';
    if (tileBadge) tileBadge.style.display = 'none';
    if (banner) banner.style.display = 'none';
    return;
  }
  var jobs = [
    fetch(SUPA_URL + '/rest/v1/vehicle_checks?select=id,defect_status&has_defect=eq.true', {
      headers: { apikey: SUPA_KEY, Authorization: 'Bearer ' + _authToken() }
    }).then(function(r){ return r.json(); }).catch(function(){ return []; })
  ];
  Object.keys(CHECK_CATEGORIES).forEach(function(cat) {
    var cfg = CHECK_CATEGORIES[cat];
    jobs.push(
      fetch(SUPA_URL + '/rest/v1/' + cfg.table + '?select=id,defect_status&has_defect=eq.true', {
        headers: { apikey: SUPA_KEY, Authorization: 'Bearer ' + _authToken() }
      }).then(function(r){ return r.json(); }).catch(function(){ return []; })
    );
  });
  Promise.all(jobs).then(function(results) {
    var all = [].concat.apply([], results.map(function(r){ return Array.isArray(r) ? r : []; }));
    var count = all.filter(function(d){ return d.defect_status !== 'fixed' && d.defect_status !== 'cleared'; }).length;
    [welcomeBadge, tileBadge].forEach(function(b) {
      if (!b) return;
      if (count > 0) { b.textContent = '⚠ ' + count; b.style.display = ''; }
      else b.style.display = 'none';
    });
    if (banner) {
      var countEl = document.getElementById('checksDefectBannerCount');
      if (count > 0) {
        if (countEl) countEl.textContent = count;
        banner.style.display = '';
      } else {
        banner.style.display = 'none';
      }
    }
  });
}

// ── DEFECTS DASHBOARD (Manager Access) ──
// Every check with an unresolved defect, however old, across every category
// (the same ones the badge counts), so a manager can triage without opening
// each record. Resolved ones stay listed for DEFECTS_RESOLVED_DAYS after the
// check, unless removed from the list. It used to look only at each
// category's latest 30 checks, so with daily checks an open defect dropped
// off within a couple of weeks.
var DEFECTS_RESOLVED_DAYS = 60;
function fetchDefects() {
  var listEl = document.getElementById('defectsList');
  if (!listEl) return;
  listEl.innerHTML = '<div style="color:rgba(255,255,255,.5);padding:30px;text-align:center;font-size:13px;">Scanning recent checks...</div>';

  var since = new Date(Date.now() - DEFECTS_RESOLVED_DAYS * 86400000).toISOString();
  var filter = '?has_defect=eq.true&or=(defect_status.is.null,defect_status.not.in.(fixed,cleared),'
    + 'and(defect_status.eq.fixed,created_at.gte.' + since + '))&order=created_at.desc';
  var failed = 0;
  function load(table, kind, cat) {
    return fetch(SUPA_URL + '/rest/v1/' + table + filter, {
      headers: { apikey: SUPA_KEY, Authorization: 'Bearer ' + _authToken() }
    }).then(function(r){
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function(rows){
      return rows.map(function(d){ return _defectEntry(kind, cat, d); });
    }).catch(function(){ failed++; return []; });
  }
  var jobs = [load('vehicle_checks', 'vehicle', null)].concat(Object.keys(CHECK_CATEGORIES).map(function(cat) {
    return load(CHECK_CATEGORIES[cat].table, 'cat', cat);
  }));

  Promise.all(jobs).then(function(results) {
    var all = [].concat.apply([], results);
    // 'cleared' = resolved and then removed from the list (removeDefectFromList)
    var defects = all.filter(function(e){ return e.hasDefect && e.defectStatus !== 'cleared'; });
    defects.sort(function(a,b){ return (b.createdAt || '').localeCompare(a.createdAt || ''); });
    renderDefectsList(defects);
    // Never let a failed lookup read as "no defects"
    if (failed) {
      var warn = '<div style="color:#fac775;padding:12px;text-align:center;font-size:13px;">&#9888; Some checks could not be loaded, so defects may be missing here. Check connection and open Defects again.</div>';
      if (defects.length) listEl.insertAdjacentHTML('afterbegin', warn);
      else listEl.innerHTML = warn;
    }
  });
}

function _defectEntry(kind, cat, d) {
  var fieldRows, name, categoryLabel, meta = _surveyMeta(kind, cat);
  if (kind === 'vehicle') {
    fieldRows = vehFieldList(d);
    name = d.vehicle || 'Unknown vehicle';
    categoryLabel = 'Vehicle';
  } else {
    fieldRows = catFieldRows(cat, d);
    name = d.machine || 'Unknown machine';
    categoryLabel = meta.cfg ? meta.cfg.label : cat;
  }
  var scored = _scoreFieldRows(fieldRows, meta.skipLabels);
  return {
    kind: kind, cat: cat, id: d.id, name: name, categoryLabel: categoryLabel,
    inspector: d.inspector_name || '', createdAt: d.created_at || '',
    dateStr: d.created_at ? new Date(d.created_at).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}) : '',
    flaggedCount: scored.flagged.length,
    hasDefect: !!d.has_defect,
    defectComment: d.defect_comment || '',
    defectImages: Array.isArray(d.defect_images) ? d.defect_images : [],
    defectStatus: d.defect_status || '',
    officeNote: d.office_note || ''
  };
}
function _defectPhotoAuthUrl(path) {
  return SUPA_URL + '/storage/v1/object/authenticated/' + DEFECT_BUCKET + '/' + path;
}
function _loadDefectThumbs(container) {
  container.querySelectorAll('img[data-defect-path]').forEach(function(img) {
    var path = img.getAttribute('data-defect-path');
    fetch(_defectPhotoAuthUrl(path), {headers: {apikey: SUPA_KEY, Authorization: 'Bearer ' + _authToken()}})
      .then(function(r) { if (!r.ok) throw new Error(r.status); return r.blob(); })
      .then(function(blob) { img.src = URL.createObjectURL(blob); })
      .catch(function() {});
  });
}
function openDefectLightbox(imgEl) {
  if (!imgEl || !imgEl.src) return;
  var modal = document.getElementById('defectLightbox');
  var img = document.getElementById('defectLightboxImg');
  if (!modal || !img) return;
  img.src = imgEl.src;
  modal.style.display = 'flex';
}
function closeDefectLightbox() {
  var modal = document.getElementById('defectLightbox');
  if (modal) modal.style.display = 'none';
}
function _defectTableFor(kind, cat) {
  return kind === 'vehicle' ? 'vehicle_checks' : CHECK_CATEGORIES[cat].table;
}
function setDefectStatus(kind, cat, id, status, btn) {
  var wrap = btn.parentElement;
  wrap.querySelectorAll('button').forEach(function(b){ b.style.background = 'rgba(255,255,255,.08)'; b.style.color = 'rgba(255,255,255,.6)'; });
  if (status === 'fixed') { btn.style.background = '#7ec820'; btn.style.color = '#1a3210'; }
  else { btn.style.background = '#c62828'; btn.style.color = 'white'; }
  var removeBtn = wrap.parentElement.querySelector('.defect-remove-btn');
  if (removeBtn) removeBtn.style.display = status === 'fixed' ? '' : 'none';
  // 'fixed'/'not_fixed' are the stored values (unchanged, existing records
  // already use them) — only the button labels read "Resolved" to the manager.
  fetch(SUPA_URL + '/rest/v1/' + _defectTableFor(kind, cat) + '?id=eq.' + id, {
    method: 'PATCH',
    headers: {'Content-Type':'application/json','apikey':SUPA_KEY,'Authorization':'Bearer '+_authToken(),'Prefer':'return=minimal'},
    body: JSON.stringify({defect_status: status})
  }).then(function(){ refreshDefectsBadge(); }).catch(function(){});
}
// Once a defect is resolved it can be taken off the list. The check record
// keeps the defect (status 'cleared', still counted as resolved), so it's
// still on the check's own report.
function removeDefectFromList(kind, cat, id, btn) {
  if (!confirm('Remove this resolved defect from the list?\n\nThe check record keeps it — it just won\'t show here any more, and it is still included in Export resolved defects.')) return;
  btn.disabled = true;
  fetch(SUPA_URL + '/rest/v1/' + _defectTableFor(kind, cat) + '?id=eq.' + id, {
    method: 'PATCH',
    headers: {'Content-Type':'application/json','apikey':SUPA_KEY,'Authorization':'Bearer '+_authToken(),'Prefer':'return=minimal'},
    body: JSON.stringify({defect_status: 'cleared'})
  })
  .then(function(r) {
    if (!r.ok) throw new Error('remove failed');
    var card = btn.closest('.defect-card');
    if (card) card.remove();
    var listEl = document.getElementById('defectsList');
    if (listEl && !listEl.querySelector('.defect-card')) renderDefectsList([]);
    refreshDefectsBadge();
  })
  .catch(function() { btn.disabled = false; alert('Could not remove the defect — check connection and try again.'); });
}

var _defectNoteTimers = {};
function scheduleDefectNoteSave(kind, cat, id, textarea) {
  var key = kind + '_' + cat + '_' + id;
  clearTimeout(_defectNoteTimers[key]);
  var val = textarea.value;
  _defectNoteTimers[key] = setTimeout(function() {
    fetch(SUPA_URL + '/rest/v1/' + _defectTableFor(kind, cat) + '?id=eq.' + id, {
      method: 'PATCH',
      headers: {'Content-Type':'application/json','apikey':SUPA_KEY,'Authorization':'Bearer '+_authToken(),'Prefer':'return=minimal'},
      body: JSON.stringify({office_note: val})
    }).catch(function(){});
  }, 800);
}

function renderDefectsList(defects) {
  var listEl = document.getElementById('defectsList');
  if (!listEl) return;
  if (!defects.length) {
    listEl.innerHTML = '<div style="color:rgba(255,255,255,.5);padding:30px;text-align:center;font-size:13px;">&#10003; No defects logged.</div>';
    return;
  }
  listEl.innerHTML = '<div style="display:flex;flex-direction:column;gap:12px;">' + defects.map(function(e) {
    var isFixed = e.defectStatus === 'fixed';
    var thumbs = (e.defectImages || []).map(function(p) {
      return '<img data-defect-path="' + _esc(p) + '" onclick="event.stopPropagation();openDefectLightbox(this)" style="width:42px;height:42px;border-radius:5px;object-fit:cover;background:rgba(255,255,255,.08);cursor:pointer;">';
    }).join('');
    return '<div class="defect-card" style="background:#305818;border:1px solid rgba(198,40,40,.5);border-radius:8px;padding:16px 18px;-webkit-tap-highlight-color:transparent;">'
      + '<div style="display:flex;align-items:center;justify-content:space-between;cursor:pointer;gap:10px;" onclick="openDefectRecord(\'' + e.kind + '\',\'' + (e.cat || '') + '\',\'' + e.id + '\')">'
      + '<div style="flex:1;min-width:0;">'
      + '<div style="font-family:\'Barlow Condensed\',sans-serif;font-size:18px;font-weight:800;color:white;letter-spacing:.5px;">' + _esc(e.name) + '</div>'
      + '<div style="font-size:12px;color:rgba(255,255,255,.55);margin-top:3px;">' + _esc(e.categoryLabel) + (e.inspector ? ' &middot; ' + _esc(e.inspector) : '') + ' &middot; ' + e.dateStr + '</div>'
      + (e.defectComment ? '<div style="font-size:12.5px;color:rgba(255,255,255,.85);margin-top:8px;line-height:1.5;">' + _esc(e.defectComment) + '</div>' : '')
      + (thumbs ? '<div style="display:flex;gap:6px;margin-top:8px;">' + thumbs + '</div>' : '')
      + '</div>'
      + '<div style="font-size:22px;color:rgba(255,255,255,.4);flex-shrink:0;">&#8250;</div>'
      + '</div>'
      + '<div style="margin-top:12px;padding-top:12px;border-top:1px dashed rgba(255,255,255,.15);" onclick="event.stopPropagation()">'
      + '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">'
      + '<div style="display:flex;border-radius:4px;overflow:hidden;border:1px solid rgba(255,255,255,.2);width:fit-content;">'
      + '<button onclick="setDefectStatus(\'' + e.kind + '\',\'' + (e.cat || '') + '\',\'' + e.id + '\',\'fixed\',this)" style="border:none;padding:7px 14px;font-family:\'Barlow Condensed\',sans-serif;font-size:11px;font-weight:800;letter-spacing:.5px;text-transform:uppercase;cursor:pointer;' + (isFixed ? 'background:#7ec820;color:#1a3210;' : 'background:rgba(255,255,255,.08);color:rgba(255,255,255,.6);') + '">Resolved</button>'
      + '<button onclick="setDefectStatus(\'' + e.kind + '\',\'' + (e.cat || '') + '\',\'' + e.id + '\',\'not_fixed\',this)" style="border:none;padding:7px 14px;font-family:\'Barlow Condensed\',sans-serif;font-size:11px;font-weight:800;letter-spacing:.5px;text-transform:uppercase;cursor:pointer;' + (!isFixed ? 'background:#c62828;color:white;' : 'background:rgba(255,255,255,.08);color:rgba(255,255,255,.6);') + '">Not Resolved</button>'
      + '</div>'
      + '<button class="defect-remove-btn" onclick="removeDefectFromList(\'' + e.kind + '\',\'' + (e.cat || '') + '\',\'' + e.id + '\',this)" style="' + (isFixed ? '' : 'display:none;') + 'background:none;border:1px solid rgba(255,255,255,.35);color:white;padding:6px 12px;border-radius:4px;font-family:\'Barlow Condensed\',sans-serif;font-size:11px;font-weight:800;letter-spacing:.5px;text-transform:uppercase;cursor:pointer;">&#10005; Remove from list</button>'
      + '<button onclick="exportDefects(this,\'' + e.kind + '\',\'' + (e.cat || '') + '\',\'' + e.id + '\')" title="Download this defect (PDF, spreadsheet and photos)" style="margin-left:auto;background:none;border:1px solid rgba(255,255,255,.25);color:rgba(255,255,255,.8);padding:6px 10px;border-radius:4px;font-family:\'Barlow Condensed\',sans-serif;font-size:11px;font-weight:800;letter-spacing:.5px;text-transform:uppercase;cursor:pointer;">&#11015; Download</button>'
      + '</div>'
      + '<textarea placeholder="Office note — e.g. what was done to fix it" oninput="scheduleDefectNoteSave(\'' + e.kind + '\',\'' + (e.cat || '') + '\',\'' + e.id + '\',this)" style="width:100%;border:1px solid rgba(255,255,255,.2);border-radius:4px;padding:7px 9px;font-size:12.5px;font-family:\'Barlow\',sans-serif;background:rgba(255,255,255,.05);color:white;resize:vertical;min-height:36px;">' + _esc(e.officeNote) + '</textarea>'
      + '</div>'
      + '</div>';
  }).join('') + '</div>';
  _loadDefectThumbs(listEl);
}

function openDefectRecord(kind, cat, id) {
  if (kind === 'vehicle') {
    switchChecksTab('vehicle');
    loadVehRecord(id);
    _waitAndOpenSurvey(function(){ return _vehDetailData && _vehDetailData.id === id; }, 'vehicle', null);
  } else {
    switchChecksTab(cat);
    loadCatRecord(cat, id);
    _waitAndOpenSurvey(function(){ return _catDetailData[cat] && _catDetailData[cat].id === id; }, 'cat', cat);
  }
}

function _waitAndOpenSurvey(isReady, kind, cat) {
  var tries = 0;
  var iv = setInterval(function() {
    tries++;
    if (isReady() || tries > 30) {
      clearInterval(iv);
      if (isReady()) openSurveyReport(kind, cat);
    }
  }, 100);
}

Object.keys(CHECK_CATEGORIES).forEach(renderCategoryPanel);

