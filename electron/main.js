'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { openStore } = require('./db');
const backup = require('./backup');

const APP_VERSION = app.getVersion();
const isDev = !app.isPackaged;

/* Single instance: a second launch focuses the existing window instead of
   opening a second copy that would fight over the same database. */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); }

let win = null;
let store = null;
let settingsCache = {};   // last snapshot's settings, for backup cadence
let lastSnapshot = null;

function userDataDir() { return app.getPath('userData'); }
function dbPath() { return path.join(userDataDir(), 'loomtrack.sqlite'); }
function prefsPath() { return path.join(userDataDir(), 'desktop-prefs.json'); }

function readPrefs() {
  try { return JSON.parse(fs.readFileSync(prefsPath(), 'utf8')); }
  catch (e) { return { autoBackup: true, cadence: 'daily', keep: 30, lastBackup: null }; }
}
function writePrefs(p) {
  try { fs.writeFileSync(prefsPath(), JSON.stringify(p, null, 2)); } catch (e) {}
}

function openStoreSafe() {
  try {
    store = openStore(dbPath());
  } catch (e) {
    // last-ditch: JSON store
    store = openStore(path.join(userDataDir(), 'loomtrack.sqlite'));
  }
  return store;
}

/* ---- Load snapshot for the renderer (called synchronously from preload) ---- */
function loadSnapshot() {
  if (!store) openStoreSafe();
  try {
    const snap = store.load();
    lastSnapshot = snap;
    return { ok: true, engine: store.engine, file: store.file, snapshot: snap };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e), engine: store ? store.engine : 'none', snapshot: null };
  }
}

/* ---- Persist snapshot from the renderer (async, non-blocking) ---- */
function persistSnapshot(snap) {
  if (!store) openStoreSafe();
  lastSnapshot = snap;
  settingsCache = snap.settings || {};
  try {
    store.save(snap);
    return { ok: true, engine: store.engine, count: store.count() };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
}

/* ---- Daily/weekly automatic backup ---- */
function maybeAutoBackup() {
  const prefs = readPrefs();
  if (!prefs.autoBackup) return;
  if (!lastSnapshot) return;
  if (!backup.shouldRun(prefs.cadence, prefs.lastBackup)) return;
  try {
    backup.writeBackup(userDataDir(), lastSnapshot, prefs.keep || 30);
    prefs.lastBackup = new Date().toISOString();
    writePrefs(prefs);
  } catch (e) { /* never crash on backup failure */ }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0b1220',
    title: 'LoomTrack \u2014 Loom Production Analysis',
    icon: path.join(__dirname, '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,          // preload needs Node to reach the DB via IPC; renderer stays isolated
      spellcheck: false,
      devTools: isDev
    }
  });

  Menu.setApplicationMenu(buildMenu());

  win.once('ready-to-show', () => {
    win.show();
    if (win.isMinimized()) win.restore();
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Keep the app offline & safe: block navigation to remote origins and new windows.
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('closed', () => { win = null; });
}

function buildMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'Export Full Backup\u2026', click: () => win && win.webContents.send('menu:backup') },
        { label: 'Restore Backup\u2026', click: () => win && win.webContents.send('menu:restore') },
        { type: 'separator' },
        { label: 'Export Production CSV\u2026', click: () => win && win.webContents.send('menu:csv') },
        { label: 'Export Management Summary PDF\u2026', click: () => win && win.webContents.send('menu:pdf') },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(isDev ? [{ role: 'toggleDevTools' }] : [])
      ]
    },
    {
      label: 'Data',
      submenu: [
        { label: 'Open Data Management\u2026', click: () => win && win.webContents.send('menu:data') },
        { label: 'Load Test Data (Jun\u2013Jul 2026)\u2026', click: () => win && win.webContents.send('menu:loadtest') },
        { label: 'Clear Test Data\u2026', click: () => win && win.webContents.send('menu:cleartest') },
        { type: 'separator' },
        { label: 'Open Backups Folder', click: () => shell.openPath(backup.backupRoot(userDataDir())) }
      ]
    },
    {
      label: 'Help',
      submenu: [
        { label: 'About LoomTrack', click: () => win && win.webContents.send('menu:about') }
      ]
    }
  ];
  return Menu.buildFromTemplate(template);
}

/* ======================= IPC ======================= */

// Synchronous load used by preload before the page scripts run.
ipcMain.on('lt:load-sync', (e) => { e.returnValue = loadSnapshot(); });

// Async persist from the renderer's saveAll().
ipcMain.on('lt:save', (e, snap) => {
  const res = persistSnapshot(snap);
  // opportunistic auto-backup check (throttled by cadence/lastBackup)
  maybeAutoBackup();
  if (e.sender && !e.sender.isDestroyed()) e.sender.send('lt:save-result', res);
});

ipcMain.handle('lt:info', () => ({
  version: APP_VERSION,
  engine: store ? store.engine : 'unknown',
  dbFile: store ? store.file : dbPath(),
  userData: userDataDir(),
  backups: backup.backupRoot(userDataDir()),
  prefs: readPrefs(),
  platform: process.platform,
  electron: process.versions.electron,
  node: process.versions.node,
  chrome: process.versions.chrome
}));

ipcMain.handle('lt:set-backup-prefs', (e, p) => {
  const prefs = readPrefs();
  const merged = Object.assign(prefs, p || {});
  writePrefs(merged);
  return merged;
});

ipcMain.handle('lt:backup-now', () => {
  if (!lastSnapshot) return { ok: false, error: 'No data loaded yet.' };
  try {
    const prefs = readPrefs();
    const file = backup.writeBackup(userDataDir(), lastSnapshot, prefs.keep || 30);
    prefs.lastBackup = new Date().toISOString();
    writePrefs(prefs);
    return { ok: true, file };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
});

ipcMain.handle('lt:list-backups', () => {
  try { return { ok: true, list: backup.listBackups(userDataDir()).slice(0, 60) }; }
  catch (e) { return { ok: false, error: String(e) }; }
});

// Save arbitrary text to a user-chosen file (CSV / JSON backup). Never
// overwrites silently: the OS dialog itself confirms overwrite.
ipcMain.handle('lt:save-file', async (e, { defaultName, data, filters }) => {
  const res = await dialog.showSaveDialog(win, {
    title: 'Save',
    defaultPath: defaultName || 'loomtrack.txt',
    filters: filters || [{ name: 'All Files', extensions: ['*'] }]
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    fs.writeFileSync(res.filePath, data);
    return { ok: true, file: res.filePath };
  } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});

// Open a backup file chosen by the user; returns its text for the renderer to validate/restore.
ipcMain.handle('lt:open-file', async (e, { filters }) => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Select LoomTrack backup',
    properties: ['openFile'],
    filters: filters || [{ name: 'LoomTrack Backup', extensions: ['json'] }]
  });
  if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
  try {
    const text = fs.readFileSync(res.filePaths[0], 'utf8');
    return { ok: true, file: res.filePaths[0], text };
  } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});

// Render an HTML report to a real PDF via an offscreen window, then Save-As.
ipcMain.handle('lt:export-pdf', async (e, { html, defaultName }) => {
  let pdfWin = null;
  try {
    pdfWin = new BrowserWindow({
      show: false,
      webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    await pdfWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    // small settle so fonts/SVG paint
    await new Promise(r => setTimeout(r, 350));
    const pdf = await pdfWin.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { marginType: 'custom', top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 }
    });
    const res = await dialog.showSaveDialog(win, {
      title: 'Export Management Summary PDF',
      defaultPath: defaultName || ('LoomTrack_Management_Summary_' + new Date().toISOString().slice(0, 10) + '.pdf'),
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    fs.writeFileSync(res.filePath, pdf);
    return { ok: true, file: res.filePath };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  } finally {
    if (pdfWin && !pdfWin.isDestroyed()) pdfWin.destroy();
  }
});

// Native print of the current summary (renderer sends print-ready HTML).
ipcMain.handle('lt:print', async (e, { html }) => {
  let pWin = null;
  try {
    pWin = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    await pWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    await new Promise(r => setTimeout(r, 300));
    await new Promise((resolve) => {
      pWin.webContents.print({ silent: false, printBackground: true }, () => resolve());
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  } finally {
    if (pWin && !pWin.isDestroyed()) setTimeout(() => { try { pWin.destroy(); } catch (e) {} }, 500);
  }
});

ipcMain.handle('lt:confirm', async (e, { message, detail, confirmLabel }) => {
  const res = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: [confirmLabel || 'OK', 'Cancel'],
    defaultId: 1, cancelId: 1,
    message: message || 'Are you sure?',
    detail: detail || ''
  });
  return res.response === 0;
});

/* ======================= lifecycle ======================= */
app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.whenReady().then(() => {
  openStoreSafe();
  createWindow();
  // one auto-backup opportunity shortly after launch (once data is loaded)
  setTimeout(maybeAutoBackup, 8000);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  try { if (store) store.close(); } catch (e) {}
  if (process.platform !== 'darwin') app.quit();
});
