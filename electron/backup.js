'use strict';
/*
 * Automatic local backups.
 * Writes a full JSON snapshot into  <userData>/Backups/<YYYY-MM-DD>/backup-<YYYY-MM-DD-HHmmss>.json
 * Keeps only the most recent `keep` backup files (default 30). Never touches
 * the live database; a corrupt/failed backup can never damage production data.
 */
const fs = require('fs');
const path = require('path');

function ts(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return ts(d) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + ms;
}
/* Guarantee a unique path so a backup can NEVER silently overwrite another. */
function uniquePath(dir, base) {
  let file = path.join(dir, base + '.json');
  let i = 2;
  while (fs.existsSync(file)) { file = path.join(dir, base + '-' + i + '.json'); i++; }
  return file;
}

function backupRoot(userDataDir) {
  return path.join(userDataDir, 'Backups');
}

function listBackups(userDataDir) {
  const root = backupRoot(userDataDir);
  const out = [];
  let days;
  try { days = fs.readdirSync(root); } catch (e) { return out; }
  for (const day of days) {
    const dayDir = path.join(root, day);
    let files;
    try { files = fs.readdirSync(dayDir); } catch (e) { continue; }
    for (const f of files) {
      if (f.endsWith('.json')) {
        const full = path.join(dayDir, f);
        let mtime = 0;
        try { mtime = fs.statSync(full).mtimeMs; } catch (e) {}
        out.push({ file: full, day, name: f, mtime });
      }
    }
  }
  out.sort((a, b) => b.mtime - a.mtime);
  return out;
}

function prune(userDataDir, keep) {
  const all = listBackups(userDataDir);
  const stale = all.slice(keep);
  for (const b of stale) {
    try { fs.unlinkSync(b.file); } catch (e) {}
  }
  // remove now-empty day folders
  const root = backupRoot(userDataDir);
  let days;
  try { days = fs.readdirSync(root); } catch (e) { return; }
  for (const day of days) {
    const dayDir = path.join(root, day);
    try {
      if (fs.readdirSync(dayDir).length === 0) fs.rmdirSync(dayDir);
    } catch (e) {}
  }
}

function writeBackup(userDataDir, snapshot, keep) {
  const now = new Date();
  const dayDir = path.join(backupRoot(userDataDir), ts(now));
  fs.mkdirSync(dayDir, { recursive: true });
  const file = uniquePath(dayDir, 'backup-' + stamp(now));
  const payload = {
    app: 'loomtrack',
    version: 1,
    exportedAt: now.toISOString(),
    auto: true,
    looms: snapshot.looms || [],
    weavers: snapshot.weavers || [],
    qualities: snapshot.qualities || [],
    records: snapshot.records || [],
    settings: snapshot.settings || {}
  };
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(payload));
  fs.renameSync(tmp, file);
  prune(userDataDir, keep || 30);
  return file;
}

/* Should an automatic backup run now, given cadence + last-run marker? */
function shouldRun(cadence, lastRunISO) {
  if (!lastRunISO) return true;
  const last = new Date(lastRunISO);
  const now = new Date();
  const days = (now - last) / 86400000;
  if (cadence === 'weekly') return days >= 7;
  return days >= 1; // daily default
}

module.exports = { writeBackup, listBackups, prune, shouldRun, backupRoot };
