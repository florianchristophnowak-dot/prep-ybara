/* ============================================================
   Durchführung: tatsächliche Zeiten

   Die Durchführungsansicht misst, wie lange jede Phase wirklich lief,
   und meldet das an das Hauptfenster zurück. Dort landet es in der
   Stunde (lesson.durchfuehrung) – neben der Planung, nie an ihrer
   Stelle: die geplanten Dauern bleiben unangetastet.

   Daraus entstehen drei Dinge:
   - während des Unterrichts: wie weit man hinter oder vor dem Plan ist,
   - in der Nachbereitung: der Vergleich von Plan und Verlauf,
   - im Wochenplan: das Kennzeichen "durchgeführt".

   Alles hier rechnet nur und ist deshalb prüfbar.
   ============================================================ */

export const BERICHT_ART = 'prepybara-execution-report-v1';

function zahl(x){ const n = Number(x); return Number.isFinite(n) ? n : 0; }
function text(x){ return String(x ?? '').trim(); }

/* ---- Während der Durchführung ---------------------------------------

   planMin: geplante Dauern in Minuten, istSek: tatsächlich verstrichene
   Sekunden je Phase, idx: die laufende Phase.

   Rückstand = was die abgeschlossenen Phasen länger brauchten als
   geplant, plus das, was die laufende Phase schon über ihre Zeit ist.
   Eine laufende Phase, die noch in ihrer Zeit liegt, zählt nicht als
   Vorsprung: sie ist ja noch nicht vorbei. Negativ heisst: voraus. */
export function rueckstandSek(planMin, istSek, idx){
  const plan = Array.isArray(planMin) ? planMin : [];
  const ist = Array.isArray(istSek) ? istSek : [];
  let summe = 0;
  for (let i = 0; i < Math.min(idx, plan.length); i++) {
    summe += zahl(ist[i]) - zahl(plan[i]) * 60;
  }
  if (idx >= 0 && idx < plan.length) {
    summe += Math.max(0, zahl(ist[idx]) - zahl(plan[idx]) * 60);
  }
  return Math.round(summe);
}

/* Was laut Plan noch aussteht: der Rest der laufenden Phase und alle
   folgenden. */
export function restGeplantSek(planMin, istSek, idx){
  const plan = Array.isArray(planMin) ? planMin : [];
  const ist = Array.isArray(istSek) ? istSek : [];
  if (idx >= plan.length) return 0;
  let summe = Math.max(0, zahl(plan[idx]) * 60 - zahl(ist[idx]));
  for (let i = idx + 1; i < plan.length; i++) summe += zahl(plan[i]) * 60;
  return Math.round(summe);
}

/* Sekunden von `jetzt` bis zur Uhrzeit "HH:MM" am selben Tag. null,
   wenn keine Uhrzeit bekannt ist. */
export function sekundenBisUhrzeit(hhmm, jetzt = new Date()){
  const m = /^(\d{1,2}):(\d{2})$/.exec(text(hhmm));
  if (!m) return null;
  const ziel = new Date(jetzt);
  ziel.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return Math.round((ziel - jetzt) / 1000);
}

/* "7 min hinter dem Plan" – auf ganze Minuten, mit einer Minute
   Spielraum: wer 40 Sekunden hinten liegt, liegt im Plan. */
export function rueckstandText(sek){
  const min = Math.round(zahl(sek) / 60);
  if (min >= 1) return `${min} min hinter dem Plan`;
  if (min <= -1) return `${-min} min vor dem Plan`;
  return 'im Plan';
}

/* ---- Bericht ---------------------------------------------------------

   Was die Durchführungsansicht zurückschickt. */
export function erstelleBericht({ snapshot, istSek, idx, startedAt }){
  const phasen = Array.isArray(snapshot?.phases) ? snapshot.phases : [];
  return {
    art: BERICHT_ART,
    lessonId: text(snapshot?.lessonId),
    startedAt: text(startedAt),
    updatedAt: new Date().toISOString(),
    abgeschlossen: idx >= phasen.length,
    phasen: phasen.map((p, i)=>({
      id: text(p?.id),
      planMin: Math.max(0, Math.round(zahl(p?.duration))),
      istSek: Math.max(0, Math.round(zahl(istSek?.[i]))),
    })),
  };
}

/* lessonId ist "<Wochenbeginn>-<Tag>-<Stunde>", der Wochenbeginn selbst
   enthält Bindestriche. */
export function ortAusLessonId(lessonId){
  const m = /^(\d{4}-\d{2}-\d{2})-(\d+)-(\d+)$/.exec(text(lessonId));
  if (!m) return null;
  return { weekStart: m[1], dayIndex: Number(m[2]), slotIndex: Number(m[3]) };
}

export function normalisiereDurchfuehrung(raw){
  const o = (raw && typeof raw === 'object') ? raw : null;
  if (!o) return null;
  const phasen = (Array.isArray(o.phasen) ? o.phasen : [])
    .map(p => ({
      id: text(p?.id),
      planMin: Math.max(0, Math.round(zahl(p?.planMin))),
      istSek: Math.max(0, Math.round(zahl(p?.istSek))),
    }))
    .filter(p => p.id);
  if (!phasen.length) return null;
  return {
    startedAt: text(o.startedAt),
    updatedAt: text(o.updatedAt),
    abgeschlossen: Boolean(o.abgeschlossen),
    phasen,
  };
}

/* Den Bericht in die Stunde schreiben. Ein älterer Bericht überschreibt
   nie einen neueren – die Ansicht meldet mehrmals, und die Meldungen
   können sich überholen. Gibt die unveränderte Stunde zurück, wenn
   nichts zu tun ist. */
export function berichtInStunde(lesson, bericht){
  const neu = normalisiereDurchfuehrung(bericht);
  if (!lesson || !neu) return lesson;
  const alt = normalisiereDurchfuehrung(lesson.durchfuehrung);
  if (alt && alt.updatedAt && neu.updatedAt && alt.updatedAt > neu.updatedAt) return lesson;
  return { ...lesson, durchfuehrung: neu };
}

export function wurdeDurchgefuehrt(lesson){
  const d = normalisiereDurchfuehrung(lesson?.durchfuehrung);
  return Boolean(d && d.phasen.some(p => p.istSek > 0));
}

/* ---- Nach der Stunde: Plan und Verlauf -------------------------------

   Je Phase der aktuellen Planung die geplante und die tatsächliche
   Dauer. Phasen, die erst nach der Durchführung entstanden sind oder
   nicht erreicht wurden, haben keinen Ist-Wert (null). */
export function planIstVergleich(lesson){
  const d = normalisiereDurchfuehrung(lesson?.durchfuehrung);
  if (!d) return null;
  const ist = new Map(d.phasen.map(p => [p.id, p]));
  const zeilen = (Array.isArray(lesson?.phases) ? lesson.phases : []).map((p)=>{
    const e = ist.get(text(p?.id));
    const planMin = Math.max(0, Math.round(zahl(e ? e.planMin : p?.duration)));
    /* Eine Phase ohne gemessene Zeit wurde nicht erreicht (oder
       übersprungen) – das ist kein "0 Minuten gebraucht". */
    const istMin = (e && e.istSek > 0) ? Math.round(e.istSek / 60) : null;
    return {
      id: text(p?.id),
      titel: text(p?.title) || 'Phase',
      planMin,
      istMin,
      differenz: istMin === null ? null : istMin - planMin,
    };
  });
  const summePlan = zeilen.reduce((s, z)=> s + z.planMin, 0);
  const summeIst = zeilen.reduce((s, z)=> s + (z.istMin || 0), 0);
  return { zeilen, summePlan, summeIst, startedAt: d.startedAt, abgeschlossen: d.abgeschlossen };
}
