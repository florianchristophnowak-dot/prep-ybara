/* ============================================================
   Erfahrungswissen beim Wiederverwenden

   Wird eine Stunde kopiert oder als Teil einer Vorlage im nächsten
   Schuljahr wieder eingesetzt, fällt ihre Nachbereitung weg – sie
   beschreibt die damals gehaltene Stunde, nicht die neue. Was man
   damals gelernt hat, soll aber nicht mit verschwinden.

   Deshalb wandert eine knappe Zusammenfassung mit: die Kurz-
   Nachbereitung, die Notizen, offen gebliebene Phasen und auffällige
   Zeitabweichungen. Sie steht in lesson.erfahrungen und wird in der
   Einzelstunde als Hinweis gezeigt. Höchstens die letzten drei – ältere
   Erfahrungen treten hinter neuere zurück.

   Nur Planungswissen, keine Angaben zu Lernenden: die Beobachtungen
   liegen ohnehin in einer eigenen Ablage und kommen hier nie vor.
   ============================================================ */

import { normalisiereReview, KURZ_UMFANG, KURZ_WIEDER } from './nachbereitung.js';
import { planIstVergleich } from './durchfuehrung.js';

export const MAX_ERFAHRUNGEN = 3;
/* Ab dieser Abweichung (in Minuten) ist eine Phase der Rede wert. */
const AUFFAELLIG_MIN = 3;

function text(x){ return String(x ?? '').trim(); }

export function normalisiereErfahrung(raw){
  const o = (raw && typeof raw === 'object') ? raw : null;
  if (!o) return null;
  const e = {
    datum: text(o.datum),
    umfang: KURZ_UMFANG.some(u => u.id === o.umfang) ? o.umfang : '',
    wieder: KURZ_WIEDER.some(w => w.id === o.wieder) ? o.wieder : '',
    naechstesMal: text(o.naechstesMal),
    notizen: text(o.notizen),
    offen: (Array.isArray(o.offen) ? o.offen : []).map(text).filter(Boolean),
    zeit: (Array.isArray(o.zeit) ? o.zeit : []).map(z => ({
      titel: text(z?.titel), differenz: Math.round(Number(z?.differenz) || 0),
    })).filter(z => z.titel && z.differenz),
  };
  const leer = !e.umfang && !e.wieder && !e.naechstesMal && !e.notizen && !e.offen.length && !e.zeit.length;
  return leer ? null : e;
}

export function normalisiereErfahrungen(raw){
  return (Array.isArray(raw) ? raw : []).map(normalisiereErfahrung).filter(Boolean).slice(-MAX_ERFAHRUNGEN);
}

/* Was eine gehaltene Stunde an Erfahrung hergibt. null, wenn nichts. */
export function erfahrungAusStunde(lesson, datumISO = ''){
  const r = normalisiereReview(lesson?.review);
  const phasen = Array.isArray(lesson?.phases) ? lesson.phases : [];
  const offen = phasen
    .filter(p => r.phaseReviews[text(p?.id)]?.executionStatus === 'not_completed')
    .map(p => text(p?.title) || 'Phase');
  const vergleich = planIstVergleich(lesson);
  const zeit = (vergleich?.zeilen || [])
    .filter(z => z.differenz !== null && Math.abs(z.differenz) >= AUFFAELLIG_MIN)
    .map(z => ({ titel: z.titel, differenz: z.differenz }));
  return normalisiereErfahrung({
    datum: text(datumISO),
    umfang: r.kurz.umfang,
    wieder: r.kurz.wieder,
    naechstesMal: r.kurz.naechstesMal,
    notizen: r.generalNotes,
    offen,
    zeit,
  });
}

/* Die Erfahrungen, die eine Kopie dieser Stunde mitnimmt: die bisher
   mitgetragenen und die der Stunde selbst. */
export function erfahrungenFuerKopie(lesson, datumISO = ''){
  const bisher = normalisiereErfahrungen(lesson?.erfahrungen);
  const neu = erfahrungAusStunde(lesson, datumISO);
  return normalisiereErfahrungen(neu ? [...bisher, neu] : bisher);
}

/* Eine Erfahrung in Sätzen – für die Anzeige. */
export function erfahrungSaetze(e){
  const x = normalisiereErfahrung(e);
  if (!x) return [];
  const saetze = [];
  if (x.umfang) saetze.push(`Geschafft: ${KURZ_UMFANG.find(u => u.id === x.umfang).name}.`);
  for (const z of x.zeit) {
    saetze.push(z.differenz > 0
      ? `${z.titel} brauchte ${z.differenz} min mehr als geplant.`
      : `${z.titel} brauchte ${-z.differenz} min weniger als geplant.`);
  }
  if (x.offen.length) saetze.push(`Offen geblieben: ${x.offen.join(', ')}.`);
  if (x.naechstesMal) saetze.push(`Beim nächsten Mal: ${x.naechstesMal}`);
  if (x.notizen) saetze.push(x.notizen);
  if (x.wieder) saetze.push(`Wieder so halten: ${KURZ_WIEDER.find(w => w.id === x.wieder).name}.`);
  return saetze;
}
