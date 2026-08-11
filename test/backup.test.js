'use strict';
/* Auto-backup retention + cadence tests. Dependency-free; runs in CI via npm test. */
const fs = require('fs'), os = require('os'), path = require('path');
const b = require('../electron/backup');

let pass = 0, fail = 0;
const ok = m => { pass++; console.log('ok  : ' + m); };
const no = m => { fail++; console.log('FAIL: ' + m); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-bk-'));
const snap = { looms: [{ id: 'L001' }], weavers: [], qualities: [], records: [{ id: 'r1', date: '2026-07-01' }], settings: {} };

let files = [];
for (let i = 0; i < 35; i++) files.push(b.writeBackup(dir, snap, 30));
const list = b.listBackups(dir);
list.length === 30 ? ok('retention prunes to keep=30 (wrote 35, kept ' + list.length + ')') : no('retention=' + list.length);
new Set(files).size === 35 ? ok('35 backups got 35 unique filenames (no silent overwrite)') : no('filename collisions: ' + new Set(files).size + ' unique');
fs.existsSync(files[files.length - 1]) ? ok('newest backup retained') : no('newest missing');
!fs.existsSync(files[0]) ? ok('oldest backup pruned') : no('oldest not pruned');

const data = JSON.parse(fs.readFileSync(files[files.length - 1], 'utf8'));
(data.app === 'loomtrack' && data.auto === true && Array.isArray(data.records)) ? ok('backup payload valid + auto-tagged') : no('payload bad');

b.shouldRun('daily', null) === true ? ok('shouldRun: first-ever backup runs') : no('shouldRun null');
b.shouldRun('daily', new Date().toISOString()) === false ? ok('shouldRun: daily skips if <1 day') : no('daily skip');
b.shouldRun('daily', new Date(Date.now() - 2 * 86400000).toISOString()) === true ? ok('shouldRun: daily runs after 1 day') : no('daily run');
b.shouldRun('weekly', new Date(Date.now() - 3 * 86400000).toISOString()) === false ? ok('shouldRun: weekly skips if <7 days') : no('weekly skip');
b.shouldRun('weekly', new Date(Date.now() - 8 * 86400000).toISOString()) === true ? ok('shouldRun: weekly runs after 7 days') : no('weekly run');

try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);
