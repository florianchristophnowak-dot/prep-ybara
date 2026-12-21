/* ============================================================
   Browser-Umsetzung

   Persistenz über IndexedDB statt localStorage. Der bisherige
   Rückfallweg schrieb die vollständige Datenbank alle 250 ms als einen
   JSON-String synchron in localStorage – gegen ein 5-MB-Limit und auf
   dem Haupt-Thread. Ein Schuljahr mit 40 Wochen à 50 Stunden liegt bei
   rund 4,2 MB; das Limit ist damit absehbar erreicht, und die
   Serialisierung blockiert die Eingabe schon lange vorher.

   Hier wird pro Woche ein eigener Eintrag geschrieben, und nur der
   geänderte. IndexedDB arbeitet asynchron, die Eingabe bleibt frei.

   Dateiausgabe über die File System Access API, wo vorhanden, sonst über
   Download und einen Dateiwähler. Was die Umgebung nicht kann, steht in
   `capabilities` auf false – die Oberfläche bietet es dann gar nicht erst
   an, statt nach dem Klick zu melden.
   ============================================================ */

import { createStore, get, set, del, clear, keys, getMany, setMany } from 'idb-keyval';
import {
  exportDocxInBrowser, printHtmlAsPdf, readTextFile, saveBlob, hasFileSystemAccess,
} from './web-files.js';
import {
  createExecutionBridge, requestSnapshotOverChannel, hasDocumentPip,
} from './web-execution.js';
import {
  pickAndStoreFiles, openStoredFile, pruneUnusedHandles, isFileRef, leereAlleHandles,
} from './web-handles.js';
import { speichereText, waehleTextdatei } from './pocket-files.js';
import { istSicherung, FEHLER_NUR_VERSCHLUESSELT } from '../beobachtung-sicherung.js';

const LEGACY_KEY = 'lehrerplan_db';
const META_KEY = 'meta';
const WEEK_PREFIX = 'week:';

const store = createStore('prepybara', 'db');

/* Der Versionsverlauf bekommt eine EIGENE Datenbank, nicht nur einen
   eigenen Schlüssel: ein Backup liest `prepybara` aus, und die
   Geschichte der Planung soll darin nicht auftauchen. Sie wird ausserdem
   erst angelegt, wenn der erste Sicherungspunkt entsteht – der Start der
   App fasst sie nicht an. */
const verlaufStore = createStore('prepybara-verlauf', 'verlauf');
const VERLAUF_KEY = 'eintraege';

/* Die Beobachtungen zu Lernenden ebenso: eine EIGENE Datenbank. Hier
   geht es nicht um Grösse, sondern um den Inhalt – Namen und
   Einschätzungen sollen in keinem Backup der Planung auftauchen. Ein
   einziger Eintrag, aus demselben Grund wie beim Verlauf: Eine
   Änderung wird ganz oder gar nicht geschrieben. */
const beobachtungStore = createStore('prepybara-beobachtung', 'beobachtung');
const BEOBACHTUNG_KEY = 'daten';

function splitDb(db){
  const { weeks, ...meta } = (db && typeof db === 'object') ? db : {};
  return { weeks: weeks || {}, meta };
}

export function createWebPlatform({ appVersion = '', mountExecution = null } = {}){
  const execution = createExecutionBridge({ onMount: mountExecution });
  let lastWeeks = new Map();
  let lastMeta = null;

  /* Einmalige Übernahme aus dem alten localStorage-Eintrag. Der Eintrag
     bleibt danach liegen: Erst wenn die neue Ablage nachweislich trägt,
     darf er verschwinden – deshalb wird nur ein Vermerk gesetzt. */
  const migrateFromLocalStorage = async () => {
    let raw = null;
    try { raw = localStorage.getItem(LEGACY_KEY); } catch { return null; }
    if (!raw) return null;
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch { return null; }
    if (!parsed || typeof parsed !== 'object') return null;

    const { weeks, meta } = splitDb(parsed);
    const entries = [[META_KEY, meta], ...Object.entries(weeks).map(([k, v]) => [WEEK_PREFIX + k, v])];
    await setMany(entries, store);
    try { localStorage.setItem(`${LEGACY_KEY}__migriert`, new Date().toISOString()); } catch {}
    return parsed;
  };

  const loadDB = async () => {
    let meta = await get(META_KEY, store);
    if (meta === undefined) {
      const migrated = await migrateFromLocalStorage();
      if (migrated) {
        const s = splitDb(migrated);
        lastWeeks = new Map(Object.entries(s.weeks).map(([k, v]) => [k, { ref: v, json: JSON.stringify(v) }]));
        lastMeta = JSON.stringify(s.meta);
        return migrated;
      }
      return null; // Nichts gespeichert – der Aufrufer legt die Grundform an.
    }

    const allKeys = await keys(store);
    const weekKeys = allKeys.filter((k) => typeof k === 'string' && k.startsWith(WEEK_PREFIX));
    const values = await getMany(weekKeys, store);
    const weeks = {};
    weekKeys.forEach((k, i) => { weeks[k.slice(WEEK_PREFIX.length)] = values[i]; });

    lastWeeks = new Map(Object.entries(weeks).map(([k, v]) => [k, { ref: v, json: JSON.stringify(v) }]));
    lastMeta = JSON.stringify(meta);
    const db = { ...meta, weeks };
    // Handles wegräumen, auf die keine Stunde mehr verweist. Bewusst erst
    // hier: im Stundeneditor ist das Entfernen nur ein Entwurf.
    pruneUnusedHandles(db);
    return db;
  };

  const saveDB = async (nextDb) => {
    const { weeks, meta } = splitDb(nextDb);
    const writes = [];
    const seen = new Set();

    for (const [key, value] of Object.entries(weeks)) {
      seen.add(key);
      const known = lastWeeks.get(key);
      if (known && known.ref === value) continue;   // unverändert, nichts zu tun
      const json = JSON.stringify(value);
      if (!known || known.json !== json) writes.push([WEEK_PREFIX + key, value]);
      // Referenz in jedem Fall nachziehen, siehe electron.js.
      lastWeeks.set(key, { ref: value, json });
    }
    const removals = [];
    for (const key of lastWeeks.keys()) {
      if (!seen.has(key)) { removals.push(WEEK_PREFIX + key); lastWeeks.delete(key); }
    }

    const metaJson = JSON.stringify(meta);
    if (metaJson !== lastMeta) { lastMeta = metaJson; writes.push([META_KEY, meta]); }

    if (!writes.length && !removals.length) return;
    if (writes.length) await setMany(writes, store);
    for (const key of removals) await del(key, store);
  };

  /* Dauerhafte Ablage anfragen. Ohne diese Zusage darf der Browser die
     Daten bei Platzmangel verwerfen – das muss die Oberfläche wissen. */
  const requestPersistence = async () => {
    try {
      if (!navigator.storage?.persist) return { supported: false, granted: false };
      const already = await navigator.storage.persisted?.();
      if (already) return { supported: true, granted: true };
      const granted = await navigator.storage.persist();
      return { supported: true, granted: !!granted };
    } catch {
      return { supported: false, granted: false };
    }
  };

  /* Versionsverlauf. Bewusst als ein Eintrag: die Aufbewahrungsregeln
     halten ihn klein, und ein Vorgang soll entweder ganz oder gar nicht
     geschrieben werden. */
  const loadHistory = async () => {
    try { return (await get(VERLAUF_KEY, verlaufStore)) || null; }
    catch { return null; }
  };

  const saveHistory = async (daten) => {
    await set(VERLAUF_KEY, (daten && typeof daten === 'object') ? daten : { schema: 1, eintraege: [] }, verlaufStore);
  };

  /* Beobachtungen. Anders als beim Verlauf wird ein Lesefehler NICHT
     zu `null` geglättet: `null` heisst "noch nie gespeichert", und der
     Speicher legte dann Startdaten an, die beim ersten Antippen die
     unlesbaren, aber womöglich vorhandenen Daten überschrieben. */
  const loadBeobachtung = async () => {
    const d = await get(BEOBACHTUNG_KEY, beobachtungStore);
    return d === undefined ? null : d;
  };

  const saveBeobachtung = async (daten) => {
    if (!daten || typeof daten !== 'object' || Array.isArray(daten)) {
      return { ok: false, error: 'Keine gültigen Beobachtungsdaten.' };
    }
    await set(BEOBACHTUNG_KEY, daten, beobachtungStore);
    return { ok: true };
  };

  /* Die Sicherungsdatei geht über Download und Dateifeld, nicht über
     die File System Access API: ".prepybara-beobachtung" ist länger als
     die 16 Zeichen, die jene für Endungen zulässt (siehe
     pocket-files.js). Geschrieben wird nur, was verschlüsselt ist. */
  const exportBeobachtungDatei = async ({ content, fileName } = {}) => {
    if (!istSicherung(content)) throw new Error(FEHLER_NUR_VERSCHLUESSELT);
    return speichereText(content, String(fileName || '').trim() || 'Prepybara-Beobachtungen.prepybara-beobachtung');
  };

  const notAvailable = async () => null;

  const BACKUP_TYPE = { description: 'Prép-ybara Backup', accept: { 'application/json': ['.json'] } };

  /* Backup und Vorlagen sind JSON-Dateien – im Browser genügt derselbe
     Inhalt wie auf dem Desktop. */
  const exportBackup = async () => {
    const db = await loadDB();
    if (!db) return null;
    const stamp = new Date().toISOString().slice(0, 10);
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    return saveBlob(blob, `prepybara-backup-${stamp}.json`, BACKUP_TYPE);
  };

  /* Ein archiviertes Schuljahr: dieselbe Backup-Form, nur mit den
     Daten eines Jahres. Kein zweites Dateiformat. */
  const exportArchive = async ({ data, suggestedFileName } = {}) => {
    if (!data || typeof data !== 'object') return null;
    const name = String(suggestedFileName || '').trim() || 'prepybara-archiv.json';
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    return saveBlob(blob, name, BACKUP_TYPE);
  };

  const importBackup = async () => {
    const text = await readTextFile({ ...BACKUP_TYPE, extensions: ['.json'] });
    if (!text) return null;
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { throw new Error('Die Datei ist kein gültiges Backup.'); }
    if (!parsed || typeof parsed !== 'object') throw new Error('Die Datei ist kein gültiges Backup.');
    // Vollständig übernehmen: erst leeren, dann neu schreiben.
    const existing = await keys(store);
    for (const k of existing) await del(k, store);
    lastWeeks = new Map();
    lastMeta = null;
    await saveDB(parsed);
    return parsed;
  };

  /* Alles löschen: die App wieder auf null.

     Angefasst wird jede Ablage, die Prép-ybara im Browser je benutzt
     hat – und zwar ausdrücklich alle vier, nicht nur die Planung:

       prepybara              die Unterrichtsdaten samt Einstellungen
       prepybara-verlauf      der Versionsverlauf
       prepybara-beobachtung  die Beobachtungen zu Lernenden samt Fragen
       prepybara-dateien      die Verweise auf angehängte Dateien

     Die Beobachtungen werden geleert, nicht nur ihr Schlüssel gelöscht:
     Was dort je stand, sind Namen und Einschätzungen von Lernenden, und
     davon soll nach dem Zurücksetzen nichts übrig sein.

     Dazu der alte localStorage-Eintrag aus der Zeit vor IndexedDB. Er
     wird sonst nirgends mehr gelesen, ausser beim allerersten Start –
     bliebe er liegen, käme die gelöschte Planung nach dem Zurücksetzen
     wieder hoch. Das wäre der schlimmste vorstellbare Fehler an dieser
     Stelle.

     Die Dateien selbst bleiben unberührt: gespeichert waren nur
     Verweise.

     Fehlschläge werden gesammelt und gemeldet, nicht verschluckt. Wer
     ein Gerät weitergibt, muss wissen, ob wirklich alles weg ist. */
  const resetAll = async () => {
    const fehler = [];

    try {
      for (const k of await keys(store)) await del(k, store);
      lastWeeks = new Map();
      lastMeta = null;
    } catch (e) { fehler.push(`Planung: ${String(e?.message || e)}`); }

    try { await del(VERLAUF_KEY, verlaufStore); }
    catch (e) { fehler.push(`Versionsverlauf: ${String(e?.message || e)}`); }

    try { await clear(beobachtungStore); }
    catch (e) { fehler.push(`Beobachtungen: ${String(e?.message || e)}`); }

    if (!(await leereAlleHandles())) fehler.push('Verweise auf angehängte Dateien');

    try {
      localStorage.removeItem(LEGACY_KEY);
      localStorage.removeItem(`${LEGACY_KEY}__migriert`);
    } catch { /* Kein localStorage – dann gab es dort auch nichts. */ }

    return { ok: fehler.length === 0, fehler };
  };

  const exportTemplates = async () => {
    const db = await loadDB();
    const templates = db?.sequenceTemplates || {};
    const blob = new Blob([JSON.stringify({ sequenceTemplates: templates }, null, 2)], { type: 'application/json' });
    return saveBlob(blob, 'prepybara-vorlagen.json', BACKUP_TYPE);
  };

  const importTemplates = async () => {
    const text = await readTextFile({ ...BACKUP_TYPE, extensions: ['.json'] });
    if (!text) return null;
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { throw new Error('Die Datei enthält keine gültigen Vorlagen.'); }
    const incoming = parsed?.sequenceTemplates || parsed || {};
    const db = (await loadDB()) || {};
    const merged = { ...db, sequenceTemplates: { ...(db.sequenceTemplates || {}) } };
    for (const [id, tpl] of Object.entries(incoming)) {
      if (!tpl || typeof tpl !== 'object') continue;
      let nextId = tpl.id || id;
      while (merged.sequenceTemplates[nextId]) nextId = `${nextId}_${Math.random().toString(36).slice(2, 6)}`;
      merged.sequenceTemplates[nextId] = { ...tpl, id: nextId, importedAt: new Date().toISOString() };
    }
    await saveDB(merged);
    return merged;
  };

  return {
    name: 'browser',
    capabilities: {
      persistentStorage: true,
      // Alles Dateibezogene folgt mit dem PWA-Umbau.
      backupFiles: true,
      archiveFiles: true,
      templateFiles: true,
      pdfExport: true,
      docxExport: true,
      // Dateianhänge brauchen dauerhafte Zugriffsrechte auf Dateien;
      // ohne File System Access API gibt es die nicht.
      fileAttachments: hasFileSystemAccess(),
      fileLibrary: false,
      revealInFolder: false,
      openExternally: true,
      executionWindow: true,
      // Nur Chromium legt ein echtes, immer obenauf liegendes Fenster an.
      executionAlwaysOnTop: hasDocumentPip(),
      // Nur der Browser kann den Speicherplatz zusichern.
      storagePersistence: true,
      installable: true,
      // Austausch mit Prép-ybara Pocket: Download und Dateifeld genügen.
      pocketFiles: true,
      // Eigene IndexedDB-Ablage, getrennt von den Unterrichtsdaten.
      versionHistory: true,
      // Beobachtungen zu Lernenden: ebenfalls eine eigene IndexedDB-Ablage.
      beobachtung: true,
      // Alle Ablagen dieser Anwendung lassen sich leeren.
      datenLoeschen: true,
    },

    loadDB,
    saveDB,
    loadHistory,
    saveHistory,
    loadBeobachtung,
    saveBeobachtung,
    requestPersistence,

    exportBackup,
    exportArchive,
    importBackup,
    exportTemplates,
    importTemplates,
    resetAll,

    /* Austausch mit Prép-ybara Pocket. Der Inhalt wird im Renderer
       erzeugt und geprüft; hier geht es nur um Datei rein, Datei raus. */
    exportPocketProfile: async ({ content, fileName }) => speichereText(content, fileName),
    importPocketFile: async () => waehleTextdatei(),
    /* Sicherung der Beobachtungen und Export aus Capy-scope. Was die
       gewählte Datei ist, entscheidet der Renderer am Inhalt. */
    exportBeobachtungDatei,
    importBeobachtungDatei: async () => waehleTextdatei(),
    exportPdf: ({ html }) => printHtmlAsPdf({ html, appVersion }),
    exportDocx: (payload) => exportDocxInBrowser(payload),
    /* Dateianhänge: Der Handle wandert in eine eigene IndexedDB-Ablage,
       in der Stunde steht nur eine Referenz im Feld `path`. Das
       Datenmodell bleibt dadurch unberührt. */
    pickFiles: async ({ multi = true } = {}) => pickAndStoreFiles({ multi }),
    openPath: async (p) => {
      if (isFileRef(p)) return openStoredFile(p);
      // Kein Dateiverweis, sondern ein Link aus der Stunde.
      try { window.open(p, '_blank', 'noopener'); return { ok: true }; }
      catch (e) { return { ok: false, error: String(e?.message || e) }; }
    },
    // Es gibt im Browser keinen Dateimanager, den man ansteuern könnte.
    revealPath: notAvailable,
    getLibraryRoot: notAvailable,
    copyToLibrary: notAvailable,
    openExecutionWindow: (snapshot) => execution.oeffnen(snapshot),
    /* Im selben Kontext (Picture-in-Picture) liegt der Stand direkt vor;
       in einem eigenen Fenster wird er über den Kanal angefordert. */
    getExecutionSnapshot: async () => execution.snapshotHolen() || await requestSnapshotOverChannel(),
    onExecutionInit: () => ()=>{},
    reportExecution: (bericht) => execution.berichten(bericht),
    onExecutionReport: (cb) => execution.aufBericht(cb),
    onOpenHelp: () => ()=>{},
  };
}
