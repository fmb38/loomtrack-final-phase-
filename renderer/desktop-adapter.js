/* ============================================================================
 * LoomTrack Desktop Adapter  (loaded as a classic <script> after the engine)
 *
 * Runs ONLY inside Electron (guarded by window.loomtrackDesktop). In a browser
 * it no-ops, so the web build is unchanged.
 *
 * The engine's state (records/looms/weavers/qualities/settings) and its
 * functions (saveAll/download/exportSummaryPDF/printSummary/render/…) live in
 * the page's shared GLOBAL scope. A separate classic script shares that scope,
 * so we hook the BARE globals here. saveAll/download/exportSummaryPDF/
 * printSummary are function declarations, so reassigning the bare name is seen
 * by the engine's own internal callers too. The calc engine is never modified.
 * ==========================================================================*/
(function () {
  var D = window.loomtrackDesktop;
  if (!D || !D.isDesktop) return;

  function ready() {
    try {
      return typeof saveAll === 'function'
        && typeof render === 'function'
        && typeof toast === 'function'
        && typeof openModal === 'function'
        && typeof records !== 'undefined';
    } catch (e) { return false; }
  }
  function snapshot() {
    return { looms: looms, weavers: weavers, qualities: qualities, records: records, settings: settings };
  }

  function boot() {
    if (!ready()) { return setTimeout(boot, 40); }

    /* 1. persist on every save (bare saveAll => intercepts engine's own calls) */
    var _saveAll = saveAll;
    saveAll = function () {
      var r = _saveAll.apply(this, arguments);
      try { D.persist(snapshot()); } catch (e) {}
      return r;
    };
    try { D.persist(snapshot()); } catch (e) {}

    /* 2a. CSV / JSON via native Save dialog */
    var _download = download;
    download = function (name, content, type) {
      try {
        var filters;
        if (/\.csv$/i.test(name)) filters = [{ name: 'CSV', extensions: ['csv'] }];
        else if (/\.json$/i.test(name)) filters = [{ name: 'JSON', extensions: ['json'] }];
        else filters = [{ name: 'All Files', extensions: ['*'] }];
        var suggested = name.replace(/^loomtrack-records-/, 'LoomTrack_Production_')
                            .replace(/^loomtrack-backup-/, 'LoomTrack_Backup_');
        D.saveFile({ defaultName: suggested, data: content, filters: filters }).then(function (res) {
          if (res && res.ok) toast('Saved: ' + res.file.split(/[\\/]/).pop());
          else if (res && !res.canceled) toast('Save failed: ' + (res.error || 'unknown'), 'err');
        });
      } catch (e) { return _download.call(null, name, content, type); }
    };

    /* 2b. native PDF export */
    if (typeof exportSummaryPDF === 'function' && typeof maSummaryHTML === 'function') {
      exportSummaryPDF = function (Dd) {
        try {
          var html = '<!doctype html><html><head><meta charset="utf-8"><title>LoomTrack — Management Summary</title><style>' + pdfCss() + '</style></head><body>' + maSummaryHTML(Dd) + '</body></html>';
          var name = 'LoomTrack_Management_Summary_' + (typeof todayISO === 'function' ? todayISO() : new Date().toISOString().slice(0, 10)) + '.pdf';
          toast('Preparing PDF…');
          D.exportPDF(html, name).then(function (res) {
            if (res && res.ok) toast('PDF saved: ' + res.file.split(/[\\/]/).pop());
            else if (res && !res.canceled) toast('PDF failed: ' + (res.error || 'unknown'), 'err');
          });
        } catch (e) { toast('PDF error: ' + e.message, 'err'); }
      };
    }

    /* 2c. native print */
    if (typeof printSummary === 'function' && typeof maData === 'function' && typeof maSummaryHTML === 'function') {
      printSummary = function () {
        try {
          var Dd = maData();
          var html = '<!doctype html><html><head><meta charset="utf-8"><title>LoomTrack — Management Summary</title><style>' + pdfCss() + '</style></head><body>' + maSummaryHTML(Dd) + '</body></html>';
          D.print(html).then(function (res) {
            if (res && !res.ok && !res.canceled) toast('Print failed: ' + (res.error || 'unknown'), 'err');
          });
        } catch (e) { toast('Print error: ' + e.message, 'err'); }
      };
    }

    /* 3 + 4. Data Management, About, menu, test data */
    injectSidebarButton();
    D.onMenu(handleMenu);
    try {
      var sf = document.querySelector('.side-foot');
      if (sf && !document.getElementById('lt-desktop-tag')) {
        var tag = document.createElement('div');
        tag.id = 'lt-desktop-tag';
        tag.style.cssText = 'margin-top:6px;font-size:10px;color:#64748b';
        tag.textContent = 'Desktop • SQLite (' + (D.engine || '…') + ')';
        sf.appendChild(tag);
        D.info().then(function (i) { tag.textContent = 'Desktop v' + i.version + ' • ' + (i.engine === 'sqlite' ? 'SQLite' : 'JSON store'); });
      }
    } catch (e) {}
    paintTestBadge();
    setInterval(paintTestBadge, 1500);
  }

  function pdfCss() {
    return "*{box-sizing:border-box}body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;margin:0;padding:22px 26px;-webkit-print-color-adjust:exact;print-color-adjust:exact}"
      + ".sumdoc{max-width:820px;margin:0 auto}h1{font-size:19px;margin:0 0 2px}h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;margin:18px 0 7px;border-bottom:2px solid #0f172a22;padding-bottom:4px}"
      + "table{width:100%;border-collapse:collapse;font-size:12.4px;margin:2px 0}th,td{padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left}th.num,td.num{text-align:right;font-variant-numeric:tabular-nums}"
      + ".wg{margin:8px 0 12px;padding:9px 12px;border:1px solid #e2e8f0;border-left-width:4px;border-radius:8px}.wg.hi{border-left-color:#d92d20}.wg.md{border-left-color:#f59e0b}"
      + ".k-sub{font-size:11px;color:#64748b}.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px}.dot.g{background:#16a34a}.dot.o{background:#f59e0b}.dot.r{background:#d92d20}"
      + "@page{size:A4;margin:13mm}h2{page-break-after:avoid}table,.wg{page-break-inside:avoid}";
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }

  function injectSidebarButton() {
    try {
      var sf = document.querySelector('.side-foot');
      if (!sf || document.getElementById('lt-datamgmt-btn')) return;
      var wrap = document.createElement('div'); wrap.style.cssText = 'margin-top:8px';
      var b = document.createElement('button');
      b.id = 'lt-datamgmt-btn'; b.className = 'btn sm'; b.style.cssText = 'width:100%';
      b.textContent = '⛃ Data Management'; b.onclick = openDataPanel;
      wrap.appendChild(b); sf.appendChild(wrap);
    } catch (e) {}
  }

  function handleMenu(name) {
    switch (name) {
      case 'backup': if (typeof backupJSON === 'function') backupJSON(); break;
      case 'restore': doRestore(); break;
      case 'csv': triggerCsv(); break;
      case 'pdf': triggerPdf(); break;
      case 'data': openDataPanel(); break;
      case 'loadtest': loadTestData(); break;
      case 'cleartest': clearTestData(); break;
      case 'about': openAbout(); break;
    }
  }
  function triggerCsv() { try { go('records'); } catch (e) {} toast('Records view is open — click “Export CSV” to choose a location.'); }
  function triggerPdf() {
    try {
      if (typeof S !== 'undefined' && S.ma) { S.ma.view = 'summary'; }
      go('master');
      if (typeof exportSummaryPDF === 'function' && typeof maData === 'function') exportSummaryPDF(maData());
    } catch (e) { toast('Open Master Analysis → Summary → Export PDF.', 'err'); }
  }

  function doRestore() {
    D.openFile({ filters: [{ name: 'LoomTrack Backup', extensions: ['json'] }] }).then(function (res) {
      if (!res || !res.ok) { if (res && !res.canceled) toast('Could not open file.', 'err'); return; }
      var d; try { d = JSON.parse(res.text); } catch (e) { return toast('Not a valid JSON file.', 'err'); }
      if (!d || d.app !== 'loomtrack' || !Array.isArray(d.records) || !Array.isArray(d.looms)) return toast('Not a LoomTrack backup file.', 'err');
      var msg = 'Restore backup from ' + (d.exportedAt ? d.exportedAt.slice(0, 10) : 'unknown date') + '? This replaces ALL current data (' + fmt(records.length) + ' records now → ' + fmt(d.records.length) + ' in backup).';
      confirmBox(msg, function () {
        looms = d.looms; weavers = d.weavers || []; qualities = d.qualities || []; records = d.records;
        settings = Object.assign({ effThreshold: 65, shiftsPerDay: 3, shiftHours: 8, minTarget: 400, idealProd: 500, anomPP: 3, anomPct: 10, anomSev: 20, recentQ: [] }, d.settings || {});
        saveAll(); render(); toast('Backup restored.');
      }, { yes: 'Restore', title: 'Restore backup' });
    });
  }

  function loadTestData() {
    if (typeof genTestData !== 'function') { toast('Test-data generator unavailable.', 'err'); return; }
    var has = (typeof records !== 'undefined' && records.length) || (typeof weavers !== 'undefined' && weavers.length);
    var run = function () {
      var g = genTestData();
      weavers = g.weavers; qualities = g.qualities; records = g.records;
      saveAll(); render();
      toast('Test data loaded (' + fmt(records.length) + ' records). Tagged as TEST DATA.');
      markTestData(true);
    };
    if (has) confirmBox('Load the two-month TEST dataset (Jun–Jul 2026)? This REPLACES current weavers, qualities and production records. Loom masters are kept. Export a backup first if unsure.', run, { yes: 'Load Test Data', title: 'Load Test Data' });
    else run();
  }
  function clearTestData() {
    confirmBox('Clear ALL weavers, qualities and production records? Loom masters (36) are kept. This cannot be undone — export a backup first if unsure.', function () {
      weavers = []; qualities = []; records = [];
      saveAll(); render(); toast('Data cleared. 36 loom masters kept.');
      markTestData(false);
    }, { yes: 'Clear Data', title: 'Clear Data' });
  }
  function markTestData(on) { try { window.localStorage.setItem('lt_testdata', on ? '1' : '0'); } catch (e) {} paintTestBadge(); }
  function paintTestBadge() {
    try {
      var on = window.localStorage.getItem('lt_testdata') === '1';
      var id = 'lt-testdata-badge', ex = document.getElementById(id);
      if (on && !ex) {
        var sf = document.querySelector('.side-foot');
        if (sf) {
          var el = document.createElement('div'); el.id = id; el.style.cssText = 'margin-top:8px';
          el.innerHTML = '<span style="display:inline-block;background:#7c3aed;color:#fff;font-weight:700;font-size:9.5px;letter-spacing:.05em;padding:3px 8px;border-radius:6px">TEST DATA · JUN–JUL 2026</span>';
          sf.appendChild(el);
        }
      } else if (!on && ex) { ex.remove(); }
    } catch (e) {}
  }

  function openDataPanel() {
    if (typeof openModal !== 'function') { toast('UI not ready.', 'err'); return; }
    D.info().then(function (info) {
      openModal({
        title: 'Data Management', wide: true, build: function (b) {
          var prefs = info.prefs || { autoBackup: true, cadence: 'daily', keep: 30, lastBackup: null };
          var KP = (typeof kpi === 'function') ? function (l, v) { return kpi(l, v); } : function (l, v) { return '<div class="mk"><div class="k-lab">' + esc(l) + '</div><div class="k-val">' + esc(v) + '</div></div>'; };
          b.innerHTML =
            '<div class="kpis" style="margin-top:0">'
            + KP('Storage engine', info.engine === 'sqlite' ? 'SQLite (native)' : 'JSON file store')
            + KP('Records on disk', fmt(records.length))
            + KP('App version', 'v' + info.version)
            + '</div>'
            + '<p class="k-sub" style="margin:6px 0 14px;word-break:break-all">Data file: ' + esc(info.dbFile) + '<br>Backups: ' + esc(info.backups) + '</p>'
            + '<h3>Backup &amp; Restore</h3>'
            + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 4px">'
            + '<button class="btn pri" id="dm-backup">⭳ Export Full Backup</button>'
            + '<button class="btn" id="dm-restore">⭱ Restore Backup</button>'
            + '<button class="btn" id="dm-csv">⭳ Export Production CSV</button>'
            + '<button class="btn" id="dm-pdf">⭳ Export Summary PDF</button>'
            + '</div>'
            + '<h3 style="margin-top:16px">Automatic Backup</h3>'
            + '<div class="fbar">'
            + '<div class="f"><label class="lbl">Automatic backup</label><select class="inp" id="dm-auto"><option value="1"' + (prefs.autoBackup ? ' selected' : '') + '>On</option><option value="0"' + (!prefs.autoBackup ? ' selected' : '') + '>Off</option></select></div>'
            + '<div class="f"><label class="lbl">Frequency</label><select class="inp" id="dm-cad"><option value="daily"' + (prefs.cadence !== 'weekly' ? ' selected' : '') + '>Daily</option><option value="weekly"' + (prefs.cadence === 'weekly' ? ' selected' : '') + '>Weekly</option></select></div>'
            + '<div class="f"><label class="lbl">Keep latest</label><input class="inp" id="dm-keep" type="number" min="5" max="200" value="' + (prefs.keep || 30) + '"></div>'
            + '<div class="f fclear"><button class="btn" id="dm-savepref">Save</button></div>'
            + '</div>'
            + '<p class="k-sub" id="dm-lastbk">' + (prefs.lastBackup ? 'Last automatic backup: ' + esc(prefs.lastBackup.slice(0, 19).replace('T', ' ')) : 'No automatic backup yet.') + '</p>'
            + '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" id="dm-now">Back up now</button><button class="btn sm" id="dm-list">View recent backups</button></div>'
            + '<div id="dm-listing" class="k-sub" style="margin-top:8px"></div>'
            + '<h3 style="margin-top:16px">Test Data</h3>'
            + '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="dm-load">Load Test Data (Jun–Jul 2026)</button><button class="btn danger" id="dm-clear">Clear Test Data</button></div>'
            + '<p class="k-sub">Test data is clearly tagged and never mixed into real production silently. Loom masters are always preserved.</p>';
          b.querySelector('#dm-backup').onclick = function () { if (typeof backupJSON === 'function') backupJSON(); };
          b.querySelector('#dm-restore').onclick = doRestore;
          b.querySelector('#dm-csv').onclick = triggerCsv;
          b.querySelector('#dm-pdf').onclick = triggerPdf;
          b.querySelector('#dm-load').onclick = loadTestData;
          b.querySelector('#dm-clear').onclick = clearTestData;
          b.querySelector('#dm-savepref').onclick = function () {
            var p = { autoBackup: b.querySelector('#dm-auto').value === '1', cadence: b.querySelector('#dm-cad').value, keep: Math.max(5, Math.min(200, parseInt(b.querySelector('#dm-keep').value, 10) || 30)) };
            D.setBackupPrefs(p).then(function () { toast('Backup settings saved.'); });
          };
          b.querySelector('#dm-now').onclick = function () {
            D.backupNow().then(function (r) {
              if (r && r.ok) { toast('Backup written.'); var l = b.querySelector('#dm-lastbk'); if (l) l.textContent = 'Last backup: ' + new Date().toISOString().slice(0, 19).replace('T', ' '); }
              else toast('Backup failed: ' + (r && r.error || 'unknown'), 'err');
            });
          };
          b.querySelector('#dm-list').onclick = function () {
            D.listBackups().then(function (r) {
              var host = b.querySelector('#dm-listing');
              if (!r || !r.ok || !r.list.length) { host.textContent = 'No backups yet.'; return; }
              host.innerHTML = '<table class="tbl"><thead><tr><th>Date</th><th>File</th></tr></thead><tbody>' + r.list.slice(0, 20).map(function (x) { return '<tr><td>' + esc(x.day) + '</td><td>' + esc(x.name) + '</td></tr>'; }).join('') + '</tbody></table>';
            });
          };
        }
      });
    });
  }

  function openAbout() {
    if (typeof openModal !== 'function') return;
    D.info().then(function (i) {
      openModal({
        title: 'About LoomTrack', build: function (b) {
          b.innerHTML =
            '<div style="text-align:center;padding:6px 0 12px"><div style="font-size:26px;font-weight:800;letter-spacing:.04em">LoomTrack</div><div class="k-sub">Loom Production Analysis</div><div style="margin-top:8px;font-weight:700">Version ' + esc(i.version) + '</div></div>'
            + '<table class="tbl"><tbody>'
            + '<tr><td>Storage engine</td><td><b>' + (i.engine === 'sqlite' ? 'SQLite (native, indexed)' : 'JSON file store (fallback)') + '</b></td></tr>'
            + '<tr><td>Data location</td><td style="word-break:break-all">' + esc(i.dbFile) + '</td></tr>'
            + '<tr><td>Backups</td><td style="word-break:break-all">' + esc(i.backups) + '</td></tr>'
            + '<tr><td>Electron</td><td>' + esc(i.electron) + '</td></tr><tr><td>Chromium</td><td>' + esc(i.chrome) + '</td></tr><tr><td>Node</td><td>' + esc(i.node) + '</td></tr><tr><td>Platform</td><td>' + esc(i.platform) + '</td></tr>'
            + '</tbody></table>'
            + '<p class="k-sub" style="margin-top:10px">Machine Efficiency, OEE and OPE are computed exactly as in the analysis engine — the desktop build changes only storage and file dialogs, not the calculations. Runs fully offline.</p>';
        }
      });
    });
  }

  boot();
})();
