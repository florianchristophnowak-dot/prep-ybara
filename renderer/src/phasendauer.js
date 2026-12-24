/* Phasendauer direkt bearbeiten
   ============================================================

   Bisher änderte man eine Phasendauer nur durch Ziehen am Zeitstrahl.
   Auf einem Tablet ist das fummelig, und wer weiss, dass die Erarbeitung
   18 Minuten dauern soll, will das eintippen.

   Die Summe aller Phasen ist der Zeitrahmen der Stunde (45, 90 …) –
   daran hält normalizePhases fest. Wer also einer Phase Minuten gibt,
   muss sie einer anderen nehmen. Welche das ist, soll man vorher wissen
   können: es ist immer die FOLGENDE Phase, bei der letzten die
   vorherige. Genau so verhält sich auch das Ziehen am Zeitstrahl.

   Diese Datei entscheidet nur über Zahlen und ist deshalb prüfbar. */

import { MIN_PHASE_MIN } from './doppelstunde.js';

/* Der Nachbar, der die Minuten liefert oder aufnimmt. */
export function ausgleichsIndex(phases, index){
  const n = (phases || []).length;
  if (n < 2 || index < 0 || index >= n) return -1;
  return index < n - 1 ? index + 1 : index - 1;
}

/* Wie weit sich eine Phase verändern lässt, ohne dass der Nachbar unter
   die kleinste Dauer fällt. */
export function dauerSpanne(phases, index){
  const p = phases || [];
  const eigene = Math.round(Number(p[index]?.duration) || 0);
  const j = ausgleichsIndex(p, index);
  if (j < 0) return { min: eigene, max: eigene };
  const nachbar = Math.round(Number(p[j]?.duration) || 0);
  return {
    min: MIN_PHASE_MIN,
    max: eigene + Math.max(0, nachbar - MIN_PHASE_MIN),
  };
}

/* Setzt die Dauer einer Phase auf `ziel` Minuten und gleicht mit dem
   Nachbarn aus. Liegt `ziel` ausserhalb des Möglichen, wird auf die
   Grenze gesetzt. Gibt eine neue Liste zurück; die alte bleibt
   unverändert. */
export function setzePhasendauer(phases, index, ziel){
  const p = (phases || []).map(ph => ({ ...ph }));
  const j = ausgleichsIndex(p, index);
  if (j < 0) return p;
  const { min, max } = dauerSpanne(p, index);
  const gewuenscht = Math.round(Number(ziel));
  if (!Number.isFinite(gewuenscht)) return p;
  const neu = Math.min(max, Math.max(min, gewuenscht));
  const diff = neu - Math.round(Number(p[index].duration) || 0);
  p[index].duration = neu;
  p[j].duration = Math.round(Number(p[j].duration) || 0) - diff;
  return p;
}

/* Fügt `neuePhase` hinter der Phase `index` ein. Die Minuten kommen
   bevorzugt aus genau dieser Phase – dort, wo eingefügt wird, wird
   auch geteilt. Kann sie die gewünschte Dauer nicht ganz abgeben,
   springt die längste Phase ein. `wunsch` ist die gewünschte Dauer
   der neuen Phase. */
export function phaseEinfuegenNach(phases, index, neuePhase, wunsch = 5){
  const p = (phases || []).map(ph => ({ ...ph }));
  const neu = { ...neuePhase };
  if (!p.length) return [neu];
  const i = Math.min(Math.max(-1, index), p.length - 1);

  const kannAbgeben = (k) => Math.max(0, (Number(p[k]?.duration) || 0) - MIN_PHASE_MIN);
  const gewuenscht = Math.max(MIN_PHASE_MIN, Math.round(wunsch));
  let quelle = i >= 0 ? i : 0;
  if (kannAbgeben(quelle) < gewuenscht) {
    quelle = 0;
    for (let k = 1; k < p.length; k++) {
      if ((p[k].duration || 0) > (p[quelle].duration || 0)) quelle = k;
    }
  }
  const nimm = Math.min(kannAbgeben(quelle), gewuenscht);
  p[quelle].duration -= nimm;
  neu.duration = nimm || MIN_PHASE_MIN;
  p.splice(i + 1, 0, neu);
  return p;
}
