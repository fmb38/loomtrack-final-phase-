'use strict';
/*
 * LoomTrack persistence layer.
 *
 * Source of truth on disk = SQLite (better-sqlite3) when the native module
 * loads; otherwise a JSON-file store with an identical API, so the app always
 * runs and data always survives a restart even if the native build is missing.
 *
 * The renderer keeps its EXISTING localStorage-based calc engine untouched.
 * This layer only stores/returns a plain snapshot:
 *   { looms:[], weavers:[], qualities:[], records:[], settings:{} }
 *
 * Production records are stored in a real, indexed table (date, shift, loom,
 * weaver, quality) so queries stay fast at a year+ of data. The small master
 * blobs (looms/weavers/qualities/settings) live in a meta key/value table.
 */
const fs = require('fs');

const RECORD_COLS = [
  'id', 'date', 'shift', 'weaverId', 'loomId', 'qualityId', 'pick', 'status', 'noBeam',
  'entered', 'units', 'meters', 'eff', 'mend', 'wb', 'wm', 'fb', 'fm', 'ob', 'om',
  'mcm', 'mtm', 'elm', 'standMin', 'origWeaverId', 'wAbsent'
];
const BOOL_COLS = new Set(['noBeam', 'entered', 'wAbsent']);
const NULLABLE_TEXT = new Set(['qualityId', 'origWeaverId', 'status']);

function makeSqlite(dbFile) {
  let Database;
  try {
    Database = require('better-sqlite3');
  } catch (e) {
    return null; // native module unavailable -> caller uses JSON fallback
  }
  let db;
  try {
    db = new Database(dbFile);
    db.pragma('journal_mode = WAL');
  } catch (e) {
    return null;
  }

  db.exec(
    'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS records (' +
    ' id TEXT PRIMARY KEY, date TEXT, shift INTEGER, weaverId TEXT, loomId TEXT,' +
    ' qualityId TEXT, pick REAL, status TEXT, noBeam INTEGER, entered INTEGER,' +
    ' units REAL, meters REAL, eff REAL, mend REAL,' +
    ' wb REAL, wm REAL, fb REAL, fm REAL, ob REAL, om REAL,' +
    ' mcm REAL, mtm REAL, elm REAL, standMin REAL, origWeaverId TEXT, wAbsent INTEGER);' +
    'CREATE INDEX IF NOT EXISTS idx_rec_date        ON records(date);' +
    'CREATE INDEX IF NOT EXISTS idx_rec_date_shift  ON records(date, shift);' +
    'CREATE INDEX IF NOT EXISTS idx_rec_date_loom   ON records(date, loomId);' +
    'CREATE INDEX IF NOT EXISTS idx_rec_date_weaver ON records(date, weaverId);' +
    'CREATE INDEX IF NOT EXISTS idx_rec_date_qual   ON records(date, qualityId);' +
    'CREATE INDEX IF NOT EXISTS idx_rec_loom        ON records(loomId);' +
    'CREATE INDEX IF NOT EXISTS idx_rec_weaver      ON records(weaverId);'
  );

  const getMeta = db.prepare('SELECT value FROM meta WHERE key = ?');
  const setMeta = db.prepare(
    'INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value'
  );
  const insRec = db.prepare(
    'INSERT INTO records (' + RECORD_COLS.join(',') + ') VALUES (' +
    RECORD_COLS.map(c => '@' + c).join(',') + ')'
  );
  const clearRecs = db.prepare('DELETE FROM records');

  function readMeta(key, dflt) {
    const row = getMeta.get(key);
    if (!row) return dflt;
    try { return JSON.parse(row.value); } catch (e) { return dflt; }
  }
  const toRow = (r) => {
    const o = {};
    for (const c of RECORD_COLS) {
      let v = r[c];
      if (BOOL_COLS.has(c)) v = v ? 1 : 0;
      else if (v === undefined) v = null;
      o[c] = v;
    }
    return o;
  };
  const fromRow = (row) => {
    const r = {};
    for (const c of RECORD_COLS) {
      let v = row[c];
      if (BOOL_COLS.has(c)) r[c] = !!v;
      else r[c] = v;
    }
    return r;
  };
  const writeAll = db.transaction((snap) => {
    setMeta.run('looms', JSON.stringify(snap.looms || []));
    setMeta.run('weavers', JSON.stringify(snap.weavers || []));
    setMeta.run('qualities', JSON.stringify(snap.qualities || []));
    setMeta.run('settings', JSON.stringify(snap.settings || {}));
    setMeta.run('schema', JSON.stringify({ v: 1 }));
    clearRecs.run();
    for (const r of (snap.records || [])) insRec.run(toRow(r));
  });

  return {
    engine: 'sqlite',
    file: dbFile,
    load() {
      const records = db.prepare('SELECT * FROM records').all().map(fromRow);
      return {
        looms: readMeta('looms', null),
        weavers: readMeta('weavers', []),
        qualities: readMeta('qualities', []),
        settings: readMeta('settings', {}),
        records
      };
    },
    save(snap) { writeAll(snap); },
    count() { return db.prepare('SELECT COUNT(*) n FROM records').get().n; },
    close() { try { db.close(); } catch (e) {} }
  };
}

function makeJson(dbFile) {
  const jsonFile = dbFile.replace(/\.sqlite$/i, '') + '.json';
  function read() {
    try { return JSON.parse(fs.readFileSync(jsonFile, 'utf8')); }
    catch (e) { return { looms: null, weavers: [], qualities: [], records: [], settings: {} }; }
  }
  function atomicWrite(obj) {
    const tmp = jsonFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj));
    fs.renameSync(tmp, jsonFile); // atomic on same volume: safe if a crash happens mid-write
  }
  return {
    engine: 'json',
    file: jsonFile,
    load() { return read(); },
    save(snap) {
      atomicWrite({
        looms: snap.looms || [],
        weavers: snap.weavers || [],
        qualities: snap.qualities || [],
        records: snap.records || [],
        settings: snap.settings || {}
      });
    },
    count() { return (read().records || []).length; },
    close() {}
  };
}

function openStore(dbFile) {
  return makeSqlite(dbFile) || makeJson(dbFile);
}

module.exports = { openStore, RECORD_COLS };
