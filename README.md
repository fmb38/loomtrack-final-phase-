# LoomTrack — Loom Production Analysis (Windows Desktop)

LoomTrack is an offline factory MES for a 36-loom weaving operation. This
repository wraps the existing LoomTrack application in **Electron** and adds
**persistent SQLite storage**, native Windows dialogs, and automatic local
backups — without changing any of the Machine-Efficiency / OEE / OPE
calculations.

The Windows installer is produced by **GitHub Actions** on a Windows runner. You
do not need Node, Python, or a compiler on your own machine — just a GitHub
account.

---

## Get the installer in 4 steps (recommended, no local setup)

**Step 1 — Put this project on GitHub.**
Create a new repository (private is fine) and upload the whole `LoomTrack/`
folder — either through the GitHub website ("Add file → Upload files", drag the
folder in) or with git:

```bash
git init
git add .
git commit -m "LoomTrack desktop"
git branch -M main
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

> Do **not** upload the `node_modules/` or `dist/` folders. They are rebuilt by
> the workflow and are already listed in `.gitignore`.

**Step 2 — Open the Actions tab** of your repository on GitHub.
If prompted to enable workflows, click **"I understand my workflows, go ahead
and enable them."**

**Step 3 — Run the Windows build.**
In the left sidebar choose **"Build LoomTrack (Windows)"**, then click
**"Run workflow" → "Run workflow"** (green button). The build takes roughly
5–10 minutes.

**Step 4 — Download the installer.**
When the run finishes (green check), open it and scroll to **Artifacts**.
Download:

* **`LoomTrack-Setup`** → contains **`LoomTrack-Setup.exe`** (the installer)
* **`LoomTrack-Portable`** → contains **`LoomTrack-Portable.exe`** (no install)

Unzip and run. That's it.

> **Tip — automatic release:** if you push a tag like `v1.0.0`, the same workflow
> also attaches both `.exe` files to a GitHub **Release** automatically.
> ```bash
> git tag v1.0.0 && git push origin v1.0.0
> ```

---

## Build locally instead (optional — needs a Windows PC)

On a Windows machine with [Node.js 20+](https://nodejs.org) installed:

```powershell
npm install
npm run dist
```

The installers appear in `dist\`:

* `dist\LoomTrack-Setup.exe`
* `dist\LoomTrack-Portable.exe`

To just run it in development without packaging:

```powershell
npm install
npm start
```

---

## Where your data lives

LoomTrack stores production data **outside** the installation folder, in your
Windows user profile, so Windows permissions never block writes and uninstalling
never deletes your data:

```
%APPDATA%\LoomTrack\loomtrack.sqlite      <- your production database (SQLite)
%APPDATA%\LoomTrack\Backups\<date>\...    <- automatic + manual JSON backups
%APPDATA%\LoomTrack\desktop-prefs.json    <- backup on/off, frequency, retention
```

(`%APPDATA%` is typically `C:\Users\<you>\AppData\Roaming`.)

* **Persistence:** data is written to SQLite on every save and reloaded on
  launch, so it survives closing and reopening the app, and survives reinstalls.
* **Automatic backups:** on by default (daily, keep latest 30). Configure under
  **Data Management → Automatic Backup**.
* **Storage fallback:** if the native SQLite module is ever unavailable on a
  given machine, LoomTrack automatically falls back to an equivalent JSON file
  store (`loomtrack.json`) so the app still runs and data still persists. The
  active engine is shown in **Help → About**.
* **Offline:** LoomTrack makes no network calls. It runs with no internet.

---

## Using it

* **First run:** starts empty with the 36 loom masters seeded. Add weavers,
  qualities, assign looms, and enter production. No test data is loaded into a
  real installation.
* **Test data:** load the two-month sample (Jun–Jul 2026) any time from
  **Data Management → Load Test Data**. It is clearly tagged **TEST DATA** and
  can be cleared again; loom masters are always preserved.
* **Backup / Restore / CSV / PDF:** available in **Data Management** and in the
  top **File** menu. All use native Windows save/open dialogs.
* **Master Analysis → Summary → Export PDF / Print** produce an A4 report.

---

## Project layout

```
LoomTrack/
  package.json                 electron-builder config + scripts
  electron/
    main.js                    Electron main process (window, IPC, dialogs, PDF, backups)
    preload.js                 secure context-bridge; seeds localStorage from SQLite
    db.js                      SQLite store (better-sqlite3) with JSON fallback
    backup.js                  automatic backup writer + retention
  renderer/
    index.html                 the LoomTrack app (calc engine, unchanged) + generator
    desktop-adapter.js         desktop-only hooks (persist, native dialogs, Data Mgmt UI)
  build/
    icon.ico / icon.png        application icon
  test/
    db.test.js                 SQLite round-trip, indexes, large-dataset, fallback
    backup.test.js             retention + cadence
  .github/workflows/
    build-windows.yml          Windows build → LoomTrack-Setup.exe + LoomTrack-Portable.exe
  README.md
```

---

## How the desktop wrap works (for maintainers)

The calc engine in `renderer/index.html` is the original single-file app,
untouched. It reads and writes its state through `localStorage`. The desktop
build adds two thin pieces around it:

1. **`preload.js`** runs before the page scripts. It synchronously asks the main
   process for the persisted snapshot (from SQLite) and writes it into
   `localStorage` under the app's existing keys — so the engine's synchronous
   reads see the persisted data with no engine change. It also exposes a small,
   validated `window.loomtrackDesktop` bridge (no Node APIs reach the page).

2. **`desktop-adapter.js`** runs after the engine and hooks the engine's
   global `saveAll`, `download`, `exportSummaryPDF`, and `printSummary`. On every
   save it sends a full snapshot to the main process, which writes it to SQLite
   in a transaction and runs the automatic-backup check. CSV/JSON/PDF/print are
   routed to native Windows dialogs. In a plain browser (no bridge) the adapter
   does nothing, so the original web build is unaffected.

Security: `contextIsolation` is on, `nodeIntegration` is off, remote navigation
and new windows are blocked, and restored backup files are validated before
being applied.
