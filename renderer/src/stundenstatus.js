/* ============================================================
   Stand einer Stunde auf einen Blick

   Kleine Kennzeichen für die Stundenkarte im Wochenplan. Die Farbe
   der Karte gehört der Lerngruppe – der Stand wird deshalb nicht über
   Farbe gezeigt, sondern über dezente Zeichen. So lässt sich der
   Vorbereitungsstand einer ganzen Woche mit einem Blick erfassen.

   Bewusst ohne Wertung: "noch nicht geplant" ist kein Fehler.
   ============================================================ */

import { hatNachbereitung, offeneCarryOver } from './nachbereitung.js';
import { wurdeDurchgefuehrt } from './durchfuehrung.js';

function ohneHtml(s){
  return String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').trim();
}

/* Wie weit die Planung ist: 'offen', 'begonnen' oder 'vorbereitet'.
   Vorbereitet heisst: ein Thema und in jeder Phase steht, was
   geschieht. */
export function planungsstand(lesson){
  const l = lesson || {};
  const thema = String(l.topic || '').trim();
  const phasen = Array.isArray(l.phases) ? l.phases : [];
  const mitInhalt = phasen.filter(p => ohneHtml(p?.content)).length;
  if (!thema && mitInhalt === 0) return 'offen';
  if (thema && phasen.length > 0 && mitInhalt === phasen.length) return 'vorbereitet';
  return 'begonnen';
}

export const PLANUNGSSTAND = {
  offen:       { zeichen: '○', titel: 'Noch nicht geplant' },
  begonnen:    { zeichen: '◐', titel: 'Planung begonnen' },
  vorbereitet: { zeichen: '●', titel: 'Vorbereitet: Thema und alle Phasen ausgefüllt' },
};

/* Alle Kennzeichen einer Stunde, in fester Reihenfolge. */
export function stundenMarken(lesson){
  if (!lesson) return [];
  const marken = [];
  const stand = planungsstand(lesson);
  marken.push({ id: 'planung', art: stand, ...PLANUNGSSTAND[stand] });

  const material = (Array.isArray(lesson.files) ? lesson.files.length : 0)
    + (Array.isArray(lesson.links) ? lesson.links.length : 0);
  if (material) marken.push({ id: 'material', titel: `${material} ${material === 1 ? 'Material' : 'Materialien'} angehängt` });

  if (wurdeDurchgefuehrt(lesson)) marken.push({ id: 'durchgefuehrt', titel: 'Mit der Durchführungsansicht gehalten' });

  const offen = offeneCarryOver(lesson.review).length;
  if (offen) {
    marken.push({ id: 'offen', anzahl: offen, titel: `${offen} ${offen === 1 ? 'offener Punkt' : 'offene Punkte'} für die nächste Stunde` });
  } else if (hatNachbereitung(lesson.review)) {
    marken.push({ id: 'nachbereitet', titel: 'Nachbereitet' });
  }
  return marken;
}
