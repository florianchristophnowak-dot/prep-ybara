const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const Store = require('electron-store');

// Force IPv4 for localhost (prevents Windows setups where localhost resolves to ::1 and breaks dev-server loading)
// This affects Chromium's resolver inside Electron.
app.commandLine.appendSwitch('host-resolver-rules', 'MAP localhost 127.0.0.1');

// Branding (window/app name)
app.setName('Prép-ybara');

// New storage namespace (keeps user data separate). If a legacy store exists, we migrate it once.
const store = new Store({ name: 'prepybara' });
const legacyStore = new Store({ name: 'lehrerplan' });

/* Der Versionsverlauf liegt in einer EIGENEN Datei.

   Er gehört nicht in die Unterrichtsdatenbank: ein Backup soll die
   Planung enthalten, nicht ihre Geschichte. Getrennt gespeichert wächst
   ein Backup dadurch nicht unkontrolliert an, und ein beschädigter
   Verlauf kann die Planung nicht mitreissen. Die Datei wird erst
   angelegt, wenn der erste Sicherungspunkt entsteht. */
const historyStore = new Store({ name: 'prepybara-verlauf' });

/* Die Beobachtungen zu Lernenden liegen ebenfalls in einer EIGENEN Datei.

   Hier entscheidet nicht die Grösse, sondern der Inhalt: Namen und
   Einschätzungen von Lernenden sind personenbezogen. Sie sollen nicht
   in einem Backup der Planung, einer Vorlage, einem Pocket-Profil oder
   einem archivierten Schuljahr landen, nur weil sie in derselben Datei
   stünden. Wer sie weitergeben oder sichern will, nimmt die eigene,
   passwortgeschützte Sicherung. Die Datei wird erst angelegt, wenn zum
   ersten Mal etwas erfasst wird.

   Anders als die übrigen Ablagen entsteht diese erst beim ersten
   Zugriff: Der Store liest seine Datei schon im Konstruktor und wirft,
   wenn sie beschädigt ist. Auf dieser Ebene hiesse das, dass die ganze
   App nicht mehr startet – samt Planung und "Alle Daten löschen" –,
   nur weil die Nebendatei mit den Beobachtungen unlesbar ist. So trifft
   der Fehler nur den Bereich Beobachtung, und der Renderer schreibt
   nach seiner Regel nichts über die Datei. */
let beobachtungStore = null;
function holeBeobachtungStore() {
  if (!beobachtungStore) beobachtungStore = new Store({ name: 'prepybara-beobachtung' });
  return beobachtungStore;
}
function beobachtungDatei() {
  return path.join(app.getPath('userData'), 'prepybara-beobachtung.json');
}

// Einzige Quelle für die Schema-Kennzeichnung. Muss mit SCHEMA_VERSION in
// renderer/src/app.jsx übereinstimmen: ensureDbShape() dort hebt jede geladene
// Datenbank auf genau diesen Wert an.
const SCHEMA_VERSION = 11;

function defaultDB() {
  return {
    schemaVersion: SCHEMA_VERSION,
    socialForms: {},
    competencies: {},
    sequences: {},
    sequenceTemplates: {},
    schoolCalendar: {
      schoolYear: { startISO: '', endISO: '' },
      lessonTimesEnabled: false,
      lessonTimes: [],
      vacations: [],
      freeDays: [],
      events: []
    },
    weeks: {},
    todos: [],
    groupColors: {},
    classGroups: {},
    subjects: {},
    supervisionLabels: {},
    schoolYearArchives: [],
    schoolYearRollover: { dismissedEndISO: '', snoozeUntilISO: '', lastPromptISO: '' },

    // App-Einstellungen (optional)
    appSettings: { fileCopyOptIn: false }
  };
}

/* Zwischenspeicher mit verzögertem Schreiben.

   Ohne ihn kostete jede Änderung ein vollständiges Neuschreiben der
   Store-Datei (bei 40 Wochen à 50 Stunden rund 4,3 MB), und der Renderer
   wartete darauf. Jetzt gilt die Änderung sofort im Speicher; auf die
   Platte geht sie gebündelt kurz danach. Beim Beenden wird in jedem Fall
   noch geschrieben, damit nichts verloren geht. */
const FLUSH_DELAY_MS = 600;
let cachedDb = null;
let flushTimer = null;
let dirty = false;

function readStoredDb() {
  if (store.has('db')) return store.get('db');
  if (legacyStore.has('db')) {
    const legacy = legacyStore.get('db');
    store.set('db', legacy);
    return legacy;
  }
  return defaultDB();
}

function getDB() {
  if (cachedDb === null) cachedDb = readStoredDb();
  return cachedDb;
}

function flushDB() {
  if (!dirty || cachedDb === null) return;
  dirty = false;
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
  try { store.set('db', cachedDb); }
  catch (e) { console.error('[store] Schreiben fehlgeschlagen:', e?.message || e); dirty = true; throw e; }
}

function scheduleFlush() {
  dirty = true;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(()=>{ flushTimer = null; try { flushDB(); } catch {} }, FLUSH_DELAY_MS);
}

function setDB(db) {
  cachedDb = db;
  scheduleFlush();
}

// Beim Beenden auf jeden Fall schreiben.
app.on('before-quit', ()=>{ try { flushDB(); } catch {} });
app.on('will-quit', ()=>{ try { flushDB(); } catch {} });
process.on('exit', ()=>{ try { flushDB(); } catch {} });

function attachDebugLogging(win) {
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error('[did-fail-load]', { errorCode, errorDescription, validatedURL });
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('[render-process-gone]', details);
  });
  win.webContents.on('unresponsive', () => {
    console.error('[unresponsive] Renderer is unresponsive');
  });
}


async function loadRendererWithFallback(win, { devUrl, fileQuery = null } = {}) {
  const indexPath = path.join(__dirname, '..', 'dist', 'renderer', 'index.html');

  // In dev, try dev server first.
  if (!app.isPackaged) {
    try {
      await win.loadURL(devUrl);
      // Don't auto-open DevTools. If you need them, set PREPYBARA_OPEN_DEVTOOLS=1
      // or use the usual shortcuts (e.g. Ctrl+Shift+I).
      if (process.env.PREPYBARA_OPEN_DEVTOOLS === '1') {
        win.webContents.openDevTools({ mode: 'detach' });
      }
      return;
    } catch (err) {
      console.warn('[dev-server unavailable] Falling back to built renderer', err?.message || err);
      // fallthrough
    }
  }

  // Load built files if present
  if (fs.existsSync(indexPath)) {
    try {
      if (fileQuery) {
        await win.loadFile(indexPath, { query: fileQuery });
      } else {
        await win.loadFile(indexPath);
      }
      return;
    } catch (err) {
      console.error('[load-built-failed]', err);
    }
  }

  // Last resort: show a helpful message instead of a white window
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Prép-ybara</title>
<style>
  body{font-family:system-ui,Segoe UI,Roboto,Arial,sans-serif;padding:24px;line-height:1.4}
  code{background:#f3f3f3;padding:2px 6px;border-radius:6px}
  pre{background:#f3f3f3;padding:12px;border-radius:10px;overflow:auto}
</style>
</head>
<body>
  <h2>Prép-ybara konnte nicht starten</h2>
  <p>Der Dev-Server ist nicht erreichbar und es gibt noch keinen Build unter <code>dist/renderer</code>.</p>
  <p>Starte im Projektordner entweder:</p>
  <pre><code>npm run dev</code></pre>
  <p>oder (ohne Dev-Server):</p>
  <pre><code>npm run build
npm start</code></pre>
  <p>Danach dieses Fenster neu laden (<code>Strg+R</code>).</p>
</body>
</html>`;

  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
}

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 650,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  attachDebugLogging(win);

  const devUrl = (process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173/').replace(/\/$/, '') + '/';
  loadRendererWithFallback(win, { devUrl });

  // Open external links in browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  return win;
}

let helpWin = null;
function openHelpWindow(){
  if (helpWin && !helpWin.isDestroyed()) {
    helpWin.focus();
    return;
  }
  helpWin = new BrowserWindow({
    width: 900,
    height: 720,
    minWidth: 720,
    minHeight: 520,
    title: 'Prép-ybara – README',
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  attachDebugLogging(helpWin);

  const devUrl = (process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173/').replace(/\/$/, '') + '/?view=help';
  loadRendererWithFallback(helpWin, { devUrl, fileQuery: { view: 'help' } });

  helpWin.on('closed', () => { helpWin = null; });
}

// --- Execution / Durchführung window (per-lesson presenter) ---
// We keep a payload per window id and also by webContents id.
// IMPORTANT: Sending an IPC event right after load can race with React mounting.
// Therefore the execution renderer also fetches its snapshot via ipcMain.handle('execution:get').
let executionPayloadByWindowId = new Map();
let executionPayloadByWebContentsId = new Map();
/* Wohin der Bericht einer laufenden Durchführung (tatsächliche
   Phasendauern) zurückgeht: an das Fenster, das sie geöffnet hat. */
let executionOpenerByWebContentsId = new Map();

function openExecutionWindow(snapshot, opener = null){
  /* Präsentationsfenster wie im Release: gross genug für den grossen
     Phasentitel und den Countdown, per Taste F auch im Vollbild. */
  const win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 900,
    minHeight: 650,
    title: 'Prép-ybara – Durchführung',
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  attachDebugLogging(win);

  executionPayloadByWindowId.set(win.id, snapshot || null);
  // Key by webContents.id so the execution renderer can reliably request its payload.
  const wcId = win.webContents.id;
  try {
    executionPayloadByWebContentsId.set(wcId, snapshot || null);
    if (opener) executionOpenerByWebContentsId.set(wcId, opener);
  } catch {}
  win.on('closed', () => {
    executionPayloadByWindowId.delete(win.id);
    executionPayloadByWebContentsId.delete(wcId);
    executionOpenerByWebContentsId.delete(wcId);
  });

  const devUrl = (process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173/').replace(/\/$/, '') + '/?view=execution';
  loadRendererWithFallback(win, { devUrl, fileQuery: { view: 'execution' } });

  // After the renderer is ready, push the snapshot into that window.
  win.webContents.on('did-finish-load', () => {
    try {
      const payload = executionPayloadByWindowId.get(win.id);
      win.webContents.send('execution:init', payload);
    } catch (err) {
      console.error('[execution:init failed]', err);
    }
  });

  // Open external links in browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  return win;
}


function installAppMenu(mainWin){
  if (!mainWin) return;
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    }] : []),
    {
      label: 'Ansicht',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      /* Import / Export – bisher lagen diese Wege nur in den
         Einstellungen. Der Austausch mit Prép-ybara Pocket gehört
         dorthin, wo man ihn sucht: in die Menüleiste. Beide Punkte
         melden sich beim Renderer; dort liegen Prüfung, Vorschau und
         Konfliktbehandlung. */
      label: 'Import / Export',
      submenu: [
        {
          label: 'Prép-ybara Pocket',
          submenu: [
            {
              label: 'Pocket-Profil exportieren …',
              click: () => { try { mainWin.webContents.send('menu:pocket', 'export-profile'); } catch {} }
            },
            {
              label: 'Pocket-Import öffnen …',
              click: () => { try { mainWin.webContents.send('menu:pocket', 'import'); } catch {} }
            }
          ]
        }
      ]
    },
    {
      label: 'Hilfe',
      submenu: [
        {
          label: 'README / Hilfe',
          accelerator: 'F1',
          click: () => {
            openHelpWindow();
          }
        }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

async function exportTextFile(defaultPath, content) {
  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath,
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, content, 'utf-8');
  return filePath;
}

async function importJsonFile() {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (canceled || !filePaths?.[0]) return null;
  const raw = fs.readFileSync(filePaths[0], 'utf-8');
  return JSON.parse(raw);
}

async function exportPdfFromHtml({ html, suggestedFileName }) {
  const isLandscape = /name=["']page-orientation["']\s+content=["']landscape["']/.test(String(html || ''));
  const pdfWin = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const dataUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
  await pdfWin.loadURL(dataUrl);

  const version = app.getVersion();
  const footerTemplate = `
    <div style="width:100%; font-size:9px; padding:0 12px; color:#6b7280;">
      <span style="float:left;">Prép-ybara, Version ${version}</span>
      <span style="float:right;">© Florian Nowak</span>
    </div>
  `;

  const pdfBuffer = await pdfWin.webContents.printToPDF({
    printBackground: true,
    pageSize: 'A4',
    landscape: isLandscape,
    displayHeaderFooter: true,
    headerTemplate: '<div></div>',
    footerTemplate,
    // margins are in inches (Chrome DevTools Protocol Page.printToPDF)
    margins: { top: 0.6, bottom: 0.8, left: 0.5, right: 0.5 }
  });

  pdfWin.destroy();

  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: suggestedFileName || 'Unterrichtsstunde.pdf',
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  });

  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, pdfBuffer);
  return filePath;
}



/* Hinweis: Der Word-Export erzeugt für Word aufbereitetes HTML als .doc,
   siehe word-export.mjs. An dieser Stelle standen bis hierher ein Lader für
   html-to-docx und ein Puffer-Normalisierer – beide wurden nie aufgerufen.
   Mit ihnen entfällt die Abhängigkeit html-to-docx samt lodash, jszip,
   xmlbuilder2 und virtual-dom. */

// Gemeinsames Modul, damit Haupt- und Renderer-Prozess dieselbe Datei erzeugen.
let _wordExport = null;
async function getWordExport() {
  if (!_wordExport) _wordExport = await import('./word-export.mjs');
  return _wordExport;
}

async function exportDocxFromHtml({ html, suggestedFileName }) {
  const src = String(html || '');
  const { buildWordDocument } = await getWordExport();
  const defaultName = String(suggestedFileName || 'Unterrichtsstunde.doc')
    .replace(/\.docx$/i, '.doc');

  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: defaultName,
    filters: [{ name: 'Word', extensions: ['doc'] }]
  });

  if (canceled || !filePath) return null;
  const outPath = filePath.toLowerCase().endsWith('.doc') ? filePath : `${filePath}.doc`;

  // Word kann HTML in einer .doc-Datei sehr zuverlässig öffnen.
  // Die mso-/@page-Hinweise (Querformat, Ränder) setzt das gemeinsame Modul.
  fs.writeFileSync(outPath, buildWordDocument(src), { encoding: 'utf8' });
  return outPath;
}


app.whenReady().then(() => {
  const mainWin = createMainWindow();
  installAppMenu(mainWin);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

// Quit when all windows closed (except macOS)
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// IPC
ipcMain.handle('db:get', async () => getDB());
ipcMain.handle('db:set', async (_evt, db) => {
  setDB(db);
  return true;
});

/* Teilschreibvorgang: nur geänderte Wochen und, falls nötig, der Rest.
   Der Renderer schickt damit nicht mehr die vollständige Datenbank über
   die Prozessgrenze, sobald irgendwo ein Zeichen getippt wird. Die Ablage
   selbst bleibt unverändert – es wird derselbe 'db'-Eintrag gepflegt, nur
   gezielt statt als Ganzes ersetzt. */
ipcMain.handle('db:patch', async (_evt, patch) => {
  const p = (patch && typeof patch === 'object') ? patch : {};
  const db = getDB() || defaultDB();
  if (!db.weeks || typeof db.weeks !== 'object') db.weeks = {};

  if (p.meta && typeof p.meta === 'object') {
    // Wochen bleiben unberührt; alles andere wird ersetzt.
    const { weeks: _ignored, ...rest } = p.meta;
    for (const key of Object.keys(rest)) db[key] = rest[key];
  }
  if (p.weeks && typeof p.weeks === 'object') {
    for (const [key, value] of Object.entries(p.weeks)) db.weeks[key] = value;
  }
  if (Array.isArray(p.removedWeeks)) {
    for (const key of p.removedWeeks) delete db.weeks[key];
  }
  setDB(db);
  return { ok: true };
});

/* ---- Versionsverlauf --------------------------------------------------

   Der Hauptprozess verwaltet ihn nicht, er verwahrt ihn nur: Bündelung
   und Aufbewahrungsgrenzen entscheidet der Renderer (versionsverlauf.js),
   weil sie dort prüfbar sind. Hier geht es allein um Lesen und Schreiben
   einer eigenen Datei. */
ipcMain.handle('history:get', async () => {
  try { return historyStore.get('verlauf') || null; }
  catch (e) { console.error('[verlauf] Lesen fehlgeschlagen:', e?.message || e); return null; }
});

ipcMain.handle('history:set', async (_evt, daten) => {
  const d = (daten && typeof daten === 'object') ? daten : { schema: 1, eintraege: [] };
  try { historyStore.set('verlauf', d); return { ok: true }; }
  catch (e) {
    console.error('[verlauf] Schreiben fehlgeschlagen:', e?.message || e);
    return { ok: false, error: String(e?.message || e) };
  }
});

/* ---- Beobachtungen ----------------------------------------------------

   Wie beim Versionsverlauf verwahrt der Hauptprozess nur. Normalisieren,
   Zusammenführen und Verschlüsseln geschehen im Renderer
   (beobachtung.js, beobachtung-speicher.js, beobachtung-sicherung.js),
   weil sie dort prüfbar sind.

   Eine Abweichung vom Verlauf ist Absicht: Ein Lesefehler wird NICHT
   als `null` gemeldet. `null` heisst für den Renderer "hier wurde noch
   nie etwas gespeichert" – er legte dann die Startdaten an und
   schriebe sie beim ersten Antippen über die Datei, die er gerade nur
   nicht lesen konnte. Ein Fehler dagegen lässt ihn die Finger davon
   lassen. */
ipcMain.handle('beobachtung:get', async () => {
  try { return holeBeobachtungStore().get('daten') || null; }
  catch (e) {
    console.error('[beobachtung] Lesen fehlgeschlagen:', e?.message || e);
    throw e;
  }
});

/* Ohne gültigen Inhalt wird nichts geschrieben – auch keine leere Form.
   Ein versehentliches `undefined` darf die Beobachtungen eines halben
   Jahres nicht ersetzen. Leeren geht ausdrücklich über die Startdaten,
   die der Renderer schickt, oder über "Alle Daten löschen". */
ipcMain.handle('beobachtung:set', async (_evt, daten) => {
  if (!daten || typeof daten !== 'object' || Array.isArray(daten)) {
    return { ok: false, error: 'Keine gültigen Beobachtungsdaten.' };
  }
  try { holeBeobachtungStore().set('daten', daten); return { ok: true }; }
  catch (e) {
    console.error('[beobachtung] Schreiben fehlgeschlagen:', e?.message || e);
    return { ok: false, error: String(e?.message || e) };
  }
});

/* Sicherungsdatei: Der Inhalt kommt fertig verschlüsselt aus dem
   Renderer; hier wird er nur noch an den gewählten Ort geschrieben. */
const BEOBACHTUNG_FILTER = { name: 'Beobachtungs-Sicherung', extensions: ['prepybara-beobachtung'] };

ipcMain.handle('beobachtung:export-file', async (_evt, payload) => {
  const p = (payload && typeof payload === 'object') ? payload : {};
  const content = String(p.content || '');
  if (!content) return null;
  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: String(p.fileName || 'Prepybara-Beobachtungen.prepybara-beobachtung'),
    filters: [BEOBACHTUNG_FILTER, { name: 'Alle Dateien', extensions: ['*'] }]
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, content, 'utf-8');
  return filePath;
});

/* Eingelesen werden zwei Arten von Dateien: die eigene Sicherung und
   der JSON-Export aus Capy-scope. Welche es ist, entscheidet der
   Renderer am Inhalt – hier wird nur Text zurückgegeben. */
ipcMain.handle('beobachtung:import-file', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [
      BEOBACHTUNG_FILTER,
      { name: 'JSON (Capy-scope-Export)', extensions: ['json'] },
      { name: 'Alle Dateien', extensions: ['*'] }
    ]
  });
  if (canceled || !filePaths?.[0]) return null;
  const content = fs.readFileSync(filePaths[0], 'utf-8');
  return { name: path.basename(filePaths[0]), content };
});

/* ---- Alle Daten löschen -----------------------------------------------

   Der Gegenstück-Aufruf zu "Einstellungen → Alle Daten löschen". Er
   tut genau das, was er heisst, und er tut es vollständig:

     prepybara              die Unterrichtsdaten samt Einstellungen
     lehrerplan             die Ablage aus der Zeit vor der Umbenennung
     prepybara-verlauf      der Versionsverlauf
     prepybara-beobachtung  die Beobachtungen zu Lernenden samt Fragen

   Die Beobachtungen gehören ausdrücklich dazu, obwohl sie mit der
   Planung sonst nichts teilen: Wer ein Gerät weitergibt, will gerade
   die Namen und Einschätzungen von Lernenden nicht zurücklassen.

   Die alte `lehrerplan`-Ablage ist der Grund, warum das hier stehen
   muss und nicht im Renderer: readStoredDb() holt von dort, wenn
   `prepybara` leer ist. Bliebe sie liegen, wäre die gelöschte Planung
   nach dem nächsten Start zurück – aus einer Ablage, von der die
   Lehrkraft nie etwas gehört hat.

   Der Zwischenspeicher wird mitgeleert und der noch ausstehende
   Schreibvorgang abgeblasen: Sonst schriebe der Timer die gerade
   gelöschten Daten Sekundenbruchteile später wieder hin.

   Was NICHT passiert: exportierte Backups, Vorlagen und die Dateiablage
   (`files:library-root`) werden nicht angerührt. Das sind Dateien der
   Lehrkraft, keine Daten der App. */
ipcMain.handle('data:reset', async () => {
  const fehler = [];

  // Zuerst den ausstehenden Schreibvorgang abbestellen.
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
  dirty = false;
  cachedDb = defaultDB();

  for (const [name, s] of [
    ['Planung', store],
    ['frühere Ablage', legacyStore],
    ['Versionsverlauf', historyStore],
  ]) {
    try { s.clear(); }
    catch (e) { fehler.push(`${name}: ${String(e?.message || e)}`); }
  }

  /* Die Beobachtungen: Lässt sich ihre Datei nicht einmal öffnen
     (beschädigt), wird sie als Ganzes entfernt. Gerade dann muss das
     Löschen sie sicher treffen – zurückbleiben dürfen Namen und
     Einschätzungen von Lernenden nicht. */
  try { holeBeobachtungStore().clear(); }
  catch (e) {
    try {
      fs.rmSync(beobachtungDatei(), { force: true });
      beobachtungStore = null;
    } catch (e2) {
      fehler.push(`Beobachtungen: ${String(e2?.message || e?.message || e2 || e)}`);
    }
  }

  // Die Grundform gleich festschreiben, damit die Datei nicht fehlt.
  try { store.set('db', cachedDb); }
  catch (e) { fehler.push(`Grundform: ${String(e?.message || e)}`); }

  return { ok: fehler.length === 0, fehler };
});

ipcMain.handle('backup:export', async () => {
  try { flushDB(); } catch {}
  const db = getDB();
  const stamp = new Date().toISOString().slice(0, 10);
  const content = JSON.stringify(db, null, 2);
  return exportTextFile(`Prepybara-Backup-${stamp}.json`, content);
});

/* Ein archiviertes Schuljahr ausgeben.

   Bewusst kein neuer Dateityp: geschrieben wird dieselbe JSON-Form wie
   beim Backup, nur mit den Daten genau eines Schuljahres. Die Datei
   lässt sich deshalb mit "Backup importieren" wieder öffnen. */
ipcMain.handle('archive:export', async (_evt, payload) => {
  const daten = payload && typeof payload === 'object' ? payload.data : null;
  if (!daten || typeof daten !== 'object') return null;
  const vorschlag = String(payload.suggestedFileName || '').trim() || 'Prepybara-Archiv.json';
  return exportTextFile(vorschlag, JSON.stringify(daten, null, 2));
});

ipcMain.handle('backup:import', async () => {
  const imported = await importJsonFile();
  if (!imported || typeof imported !== 'object') return null;
  // Basic sanity
  if (!('weeks' in imported)) imported.weeks = {};
  if (!('socialForms' in imported)) imported.socialForms = {};
  if (!('competencies' in imported)) imported.competencies = {};
  if (!('sequences' in imported)) imported.sequences = {};
  if (!('sequenceTemplates' in imported)) imported.sequenceTemplates = {};
  if (!('schoolCalendar' in imported)) {
    imported.schoolCalendar = {
      schoolYear: { startISO: '', endISO: '' },
      vacations: [],
      freeDays: [],
      events: []
    };
  }
  if (!('schemaVersion' in imported)) imported.schemaVersion = SCHEMA_VERSION;
  if (imported.schemaVersion < SCHEMA_VERSION) imported.schemaVersion = SCHEMA_VERSION;
  setDB(imported);
  return imported;
});

/* ---- Prép-ybara Pocket ------------------------------------------------
   Nur Dateiein- und -ausgabe. Was in der Datei steht, erzeugt und prüft
   der Renderer über die gemeinsame Schicht in shared/exchange – hier
   gibt es bewusst keine zweite Umsetzung des Formats. */

const POCKET_PROFILE_FILTER = { name: 'Prép-ybara Pocket-Profil', extensions: ['prepybara-profile'] };
const POCKET_LESSON_FILTER = { name: 'Prép-ybara Pocket', extensions: ['prepybara-lesson', 'prepybara-lessons'] };

ipcMain.handle('pocket:export-profile', async (_evt, payload) => {
  const p = (payload && typeof payload === 'object') ? payload : {};
  const content = String(p.content || '');
  if (!content) return null;
  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: String(p.fileName || 'Prepybara-Pocket-Profil.prepybara-profile'),
    filters: [POCKET_PROFILE_FILTER, { name: 'Alle Dateien', extensions: ['*'] }]
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, content, 'utf-8');
  return filePath;
});

ipcMain.handle('pocket:import-file', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [POCKET_LESSON_FILTER, POCKET_PROFILE_FILTER, { name: 'Alle Dateien', extensions: ['*'] }]
  });
  if (canceled || !filePaths?.[0]) return null;
  // Der Inhalt wird als Text zurückgegeben; das Prüfen bleibt im Renderer.
  const content = fs.readFileSync(filePaths[0], 'utf-8');
  return { name: path.basename(filePaths[0]), content };
});

ipcMain.handle('execution:open', async (evt, snapshot) => {
  try {
    openExecutionWindow(snapshot, evt?.sender || null);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

// Bericht der Durchführung (tatsächliche Phasendauern) an das öffnende Fenster.
ipcMain.handle('execution:report', async (evt, bericht) => {
  try {
    const ziel = executionOpenerByWebContentsId.get(evt?.sender?.id);
    if (!ziel || ziel.isDestroyed()) return { ok: false };
    ziel.send('execution:report', bericht);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

// Execution window reliably fetches its payload after React has mounted.
ipcMain.handle('execution:get', async (evt) => {
  try {
    const wcId = evt?.sender?.id;
    if (!wcId) return null;
    return executionPayloadByWebContentsId.get(wcId) || null;
  } catch {
    return null;
  }
});


function nodeUid() {
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

ipcMain.handle('templates:export', async () => {
  const db = getDB();
  const stamp = new Date().toISOString().slice(0, 10);
  const content = JSON.stringify({
    schema: 'prepybara-sequence-templates',
    exportedAt: new Date().toISOString(),
    sequenceTemplates: db.sequenceTemplates || {}
  }, null, 2);
  return exportTextFile(`Prepybara-Sequenzvorlagen-${stamp}.json`, content);
});

ipcMain.handle('templates:import', async () => {
  const imported = await importJsonFile();
  if (!imported || typeof imported !== 'object') return null;
  const incoming = imported.sequenceTemplates || imported.templates || null;
  if (!incoming || typeof incoming !== 'object') return null;

  const db = getDB();
  if (!db.sequenceTemplates || typeof db.sequenceTemplates !== 'object') db.sequenceTemplates = {};

  // Merge templates; avoid id collisions
  for (const [id, tpl] of Object.entries(incoming)) {
    const safeTpl = (tpl && typeof tpl === 'object') ? tpl : {};
    let nextId = safeTpl.id || id || nodeUid();
    while (db.sequenceTemplates[nextId]) nextId = nodeUid();
    db.sequenceTemplates[nextId] = { ...safeTpl, id: nextId, importedAt: new Date().toISOString() };
  }
  db.schemaVersion = Math.max(Number(db.schemaVersion || 0), SCHEMA_VERSION);
  setDB(db);
  return db;
});

ipcMain.handle('files:pick', async (_evt, payload) => {
  const p = (payload && typeof payload === 'object') ? payload : {};
  const multi = p.multi !== false;
  const filters = Array.isArray(p.filters) && p.filters.length ? p.filters : [
    { name: 'Dokumente', extensions: ['pdf','doc','docx','ppt','pptx','xls','xlsx','odp','odt','ods'] },
    { name: 'Bilder', extensions: ['png','jpg','jpeg','webp','gif'] },
    { name: 'Alle Dateien', extensions: ['*'] }
  ];
  const res = await dialog.showOpenDialog({
    properties: ['openFile', ...(multi ? ['multiSelections'] : [])],
    filters
  });
  if (res.canceled || !res.filePaths?.length) return [];
  return res.filePaths;
});

ipcMain.handle('files:open', async (_evt, p) => {
  const fp = String(p || '').trim();
  if (!fp) return { ok: false, error: 'no-path' };
  const err = await shell.openPath(fp);
  return { ok: !err, error: err || '' };
});

ipcMain.handle('files:reveal', async (_evt, p) => {
  const fp = String(p || '').trim();
  if (!fp) return { ok: false, error: 'no-path' };
  try {
    shell.showItemInFolder(fp);
    return { ok: true, error: '' };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});


// --- Dateiablage (opt-in): Dateien in App-Ordner kopieren ---
function sanitizePathPart(input){
  // Windows-safe: <>:"/\\|?* sowie Steuerzeichen entfernen; außerdem trimmen.
  const s = String(input || '').trim();
  if (!s) return '';
  return s
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .slice(0, 80);
}

function ensureDirSync(dirPath){
  try { fs.mkdirSync(dirPath, { recursive: true }); } catch {}
}

function uniqueDestPath(dirPath, fileName){
  const base = path.parse(fileName);
  let candidate = path.join(dirPath, fileName);
  if (!fs.existsSync(candidate)) return candidate;
  for (let i=2;i<9999;i++){
    const nextName = `${base.name} (${i})${base.ext}`;
    candidate = path.join(dirPath, nextName);
    if (!fs.existsSync(candidate)) return candidate;
  }
  // last resort
  return path.join(dirPath, `${base.name}-${Date.now()}${base.ext}`);
}

ipcMain.handle('files:library-root', async () => {
  const root = path.join(app.getPath('userData'), 'Dateien');
  ensureDirSync(root);
  return root;
});

ipcMain.handle('files:copy-to-library', async (_evt, payload) => {
  const p = (payload && typeof payload === 'object') ? payload : {};
  const paths = Array.isArray(p.paths) ? p.paths.map(x=>String(x||'').trim()).filter(Boolean) : [];
  const meta = (p.meta && typeof p.meta === 'object') ? p.meta : {};

  const root = path.join(app.getPath('userData'), 'Dateien');
  ensureDirSync(root);

  const parts = [];
  const sy = sanitizePathPart(meta.schoolYearLabel || meta.schoolYear || '');
  const g = sanitizePathPart(meta.classGroup || '');
  const subj = sanitizePathPart(meta.subject || '');
  const seq = sanitizePathPart(meta.sequenceName || meta.sequence || '');
  const ctx = sanitizePathPart(meta.contextLabel || meta.context || '');

  if (sy) parts.push(sy);
  if (g) parts.push(g);
  if (subj) parts.push(subj);
  if (seq) parts.push(seq);
  if (ctx) parts.push(ctx);

  const targetDir = path.join(root, ...parts.filter(Boolean));
  ensureDirSync(targetDir);

  const out = { ok: true, root, targetDir, files: [], errors: [] };
  for (const src of paths){
    try {
      if (!fs.existsSync(src)) {
        out.errors.push({ source: src, error: 'not-found' });
        continue;
      }
      const name = path.basename(src);
      const dest = uniqueDestPath(targetDir, name);
      fs.copyFileSync(src, dest);
      out.files.push({ source: src, dest, name });
    } catch (e) {
      out.errors.push({ source: src, error: String(e?.message || e) });
    }
  }

  if (out.errors.length) out.ok = false;
  return out;
});


ipcMain.handle('pdf:export', async (_evt, payload) => {
  return exportPdfFromHtml(payload);
});

ipcMain.handle('docx:export', async (_evt, payload) => {
  return exportDocxFromHtml(payload);
});
