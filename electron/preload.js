'use strict';
/*
 * Secure preload (contextIsolation ON, nodeIntegration OFF).
 *
 * Two jobs:
 *  1) BEFORE the page's own scripts run, synchronously pull the persisted
 *     snapshot from the main process (SQLite) and write it into the page's
 *     localStorage under the exact keys the existing renderer already reads
 *     (lt_looms / lt_weavers / lt_qualities / lt_records / lt_settings).
 *     This makes SQLite the source of truth while the calc engine keeps using
 *     its original synchronous localStorage reads — unchanged.
 *  2) Expose a minimal, validated bridge (window.loomtrackDesktop) for saving,
 *     exports, dialogs and info. No Node APIs are exposed to the page.
 */
const { contextBridge, ipcRenderer } = require('electron');

const KEYS = {
  looms: 'lt_looms',
  weavers: 'lt_weavers',
  qualities: 'lt_qualities',
  records: 'lt_records',
  settings: 'lt_settings'
};

// --- 1) seed localStorage from persistent store, synchronously, pre-page ---
let engine = 'unknown';
let loadError = null;
try {
  const res = ipcRenderer.sendSync('lt:load-sync');
  if (res && res.ok && res.snapshot) {
    engine = res.engine;
    const s = res.snapshot;
    // Only seed keys that exist in the store. If looms is null (genuine first
    // run) we leave localStorage as-is so the renderer's own 36-loom seed runs.
    if (s.looms != null) window.localStorage.setItem(KEYS.looms, JSON.stringify(s.looms));
    if (s.weavers != null) window.localStorage.setItem(KEYS.weavers, JSON.stringify(s.weavers));
    if (s.qualities != null) window.localStorage.setItem(KEYS.qualities, JSON.stringify(s.qualities));
    if (s.records != null) window.localStorage.setItem(KEYS.records, JSON.stringify(s.records));
    if (s.settings != null) window.localStorage.setItem(KEYS.settings, JSON.stringify(s.settings));
  } else if (res) {
    engine = res.engine || 'unknown';
    loadError = res.error || null;
  }
} catch (e) {
  loadError = String(e && e.message || e);
}

// --- 2) safe bridge ---
const api = {
  isDesktop: true,
  engine: engine,
  loadError: loadError,

  // Persist a full snapshot (fire-and-forget; main writes a SQLite transaction).
  persist(snapshot) {
    try {
      // structuredClone-safe plain object only
      const plain = JSON.parse(JSON.stringify(snapshot || {}));
      ipcRenderer.send('lt:save', plain);
    } catch (e) { /* ignore */ }
  },

  info() { return ipcRenderer.invoke('lt:info'); },
  setBackupPrefs(p) { return ipcRenderer.invoke('lt:set-backup-prefs', p); },
  backupNow() { return ipcRenderer.invoke('lt:backup-now'); },
  listBackups() { return ipcRenderer.invoke('lt:list-backups'); },

  saveFile(opts) { return ipcRenderer.invoke('lt:save-file', opts); },
  openFile(opts) { return ipcRenderer.invoke('lt:open-file', opts || {}); },
  exportPDF(html, defaultName) { return ipcRenderer.invoke('lt:export-pdf', { html, defaultName }); },
  print(html) { return ipcRenderer.invoke('lt:print', { html }); },
  confirm(opts) { return ipcRenderer.invoke('lt:confirm', opts || {}); },

  // Menu -> renderer events
  onMenu(handler) {
    const map = ['backup', 'restore', 'csv', 'pdf', 'data', 'loadtest', 'cleartest', 'about'];
    map.forEach(name => {
      ipcRenderer.on('menu:' + name, () => { try { handler(name); } catch (e) {} });
    });
  }
};

contextBridge.exposeInMainWorld('loomtrackDesktop', api);
