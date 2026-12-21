const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getDB: () => ipcRenderer.invoke('db:get'),
  setDB: (db) => ipcRenderer.invoke('db:set', db),
  // Teilschreibvorgang: nur geänderte Wochen statt der gesamten Datenbank.
  patchDB: (patch) => ipcRenderer.invoke('db:patch', patch),
  exportBackup: () => ipcRenderer.invoke('backup:export'),
  importBackup: () => ipcRenderer.invoke('backup:import'),
  // Ein archiviertes Schuljahr als Backup-Datei ausgeben.
  exportArchive: (payload) => ipcRenderer.invoke('archive:export', payload),
  exportTemplates: () => ipcRenderer.invoke('templates:export'),
  importTemplates: () => ipcRenderer.invoke('templates:import'),

  /* Alle Daten löschen: Planung, frühere Ablage, Versionsverlauf und
     Beobachtungen. Unwiderruflich – die Rückfragen dazu stehen im
     Renderer. */
  resetAll: () => ipcRenderer.invoke('data:reset'),

  /* Versionsverlauf. Eigene Ablage, eigene Kanäle: er gehört nicht in
     die Unterrichtsdatenbank und wandert deshalb auch nicht durch
     db:get / db:set. */
  getHistory: () => ipcRenderer.invoke('history:get'),
  setHistory: (daten) => ipcRenderer.invoke('history:set', daten),

  /* Beobachtungen zu Lernenden. Ebenfalls eigene Ablage und eigene
     Kanäle – Namen und Einschätzungen gehören weder in die Planung noch
     in ein Backup. Die Sicherungsdatei verschlüsselt der Renderer; über
     die Prozessgrenze geht nur fertiger Text. */
  getBeobachtung: () => ipcRenderer.invoke('beobachtung:get'),
  setBeobachtung: (daten) => ipcRenderer.invoke('beobachtung:set', daten),
  exportBeobachtungDatei: (payload) => ipcRenderer.invoke('beobachtung:export-file', payload),
  importBeobachtungDatei: () => ipcRenderer.invoke('beobachtung:import-file'),

  // Austausch mit Prép-ybara Pocket (dateibasiert, keine Verbindung)
  exportPocketProfile: (payload) => ipcRenderer.invoke('pocket:export-profile', payload),
  importPocketFile: () => ipcRenderer.invoke('pocket:import-file'),
  exportPdf: (payload) => ipcRenderer.invoke('pdf:export', payload),
  exportDocx: (payload) => ipcRenderer.invoke('docx:export', payload),

  // Durchführung / Execution presenter window
  openExecutionWindow: (snapshot) => ipcRenderer.invoke('execution:open', snapshot),
  getExecutionSnapshot: () => ipcRenderer.invoke('execution:get'),
  reportExecution: (bericht) => ipcRenderer.invoke('execution:report', bericht),
  onExecutionReport: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on('execution:report', handler);
    return () => ipcRenderer.removeListener('execution:report', handler);
  },
  onExecutionInit: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on('execution:init', handler);
    return () => ipcRenderer.removeListener('execution:init', handler);
  },

  pickFiles: (payload) => ipcRenderer.invoke('files:pick', payload),
  openPath: (p) => ipcRenderer.invoke('files:open', p),
  revealPath: (p) => ipcRenderer.invoke('files:reveal', p),

  // Dateiablage (opt-in): Dateien in einen App-eigenen Ordner kopieren
  getLibraryRoot: () => ipcRenderer.invoke('files:library-root'),
  copyToLibrary: (payload) => ipcRenderer.invoke('files:copy-to-library', payload),

  // Menu actions (triggered from the native menubar)
  onOpenHelp: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = () => cb();
    ipcRenderer.on('menu:open-help', handler);
    return () => ipcRenderer.removeListener('menu:open-help', handler);
  },

  // Import / Export → Prép-ybara Pocket
  onPocketMenu: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_evt, aktion) => cb(aktion);
    ipcRenderer.on('menu:pocket', handler);
    return () => ipcRenderer.removeListener('menu:pocket', handler);
  }
});
