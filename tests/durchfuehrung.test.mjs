/* ============================================================
   Durchführung: tatsächliche Zeiten

   Geprüft wird die Rechnung hinter "x min hinter dem Plan", der
   Bericht an das Hauptfenster und der Vergleich in der Nachbereitung.
   ============================================================ */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  rueckstandSek, restGeplantSek, rueckstandText, sekundenBisUhrzeit,
  erstelleBericht, ortAusLessonId, berichtInStunde, wurdeDurchgefuehrt,
  planIstVergleich, normalisiereDurchfuehrung,
} from '../renderer/src/durchfuehrung.js';

const plan = [5, 20, 15, 5];

test('Rückstand: abgeschlossene Phasen zählen ganz, die laufende nur mit Überziehung', () => {
  // Einstieg 8 statt 5 min, Erarbeitung läuft seit 10 min (in der Zeit)
  assert.equal(rueckstandSek(plan, [480, 600, 0, 0], 1), 180);
  // Erarbeitung läuft seit 27 min: 3 + 7 = 10 min hinten
  assert.equal(rueckstandSek(plan, [480, 1620, 0, 0], 1), 600);
  // Einstieg kürzer: voraus
  assert.equal(rueckstandSek(plan, [120, 0, 0, 0], 1), -180);
});

test('Geplante Restdauer', () => {
  assert.equal(restGeplantSek(plan, [300, 600, 0, 0], 1), 600 + 900 + 300);
  // Überzogene Phase: ihr Rest ist 0, nicht negativ
  assert.equal(restGeplantSek(plan, [300, 1500, 0, 0], 1), 900 + 300);
  assert.equal(restGeplantSek(plan, [], 4), 0);
});

test('Rückstand als Text, mit einer Minute Spielraum', () => {
  assert.equal(rueckstandText(420), '7 min hinter dem Plan');
  assert.equal(rueckstandText(-120), '2 min vor dem Plan');
  assert.equal(rueckstandText(25), 'im Plan');
});

test('Sekunden bis zu einer Uhrzeit', () => {
  const jetzt = new Date(2026, 11, 21, 8, 30, 0);
  assert.equal(sekundenBisUhrzeit('08:45', jetzt), 900);
  assert.equal(sekundenBisUhrzeit('', jetzt), null);
});

test('Ort aus der Stundenkennung', () => {
  assert.deepEqual(ortAusLessonId('2026-12-21-0-2'), { weekStart: '2026-12-21', dayIndex: 0, slotIndex: 2 });
  assert.equal(ortAusLessonId('kaputt'), null);
});

const snapshot = {
  lessonId: '2026-12-21-0-0',
  phases: [{ id: 'a', duration: 5 }, { id: 'b', duration: 40 }],
};

test('Bericht und Übernahme in die Stunde', () => {
  const b = erstelleBericht({ snapshot, istSek: [301.4, 120], idx: 1, startedAt: '2026-12-21T08:00:00Z' });
  assert.equal(b.abgeschlossen, false);
  assert.deepEqual(b.phasen, [{ id: 'a', planMin: 5, istSek: 301 }, { id: 'b', planMin: 40, istSek: 120 }]);
  const stunde = { phases: snapshot.phases };
  const mit = berichtInStunde(stunde, b);
  assert.ok(wurdeDurchgefuehrt(mit));
  assert.equal(wurdeDurchgefuehrt(stunde), false);
});

test('Ein älterer Bericht überschreibt keinen neueren', () => {
  const neu = { phasen: [{ id: 'a', planMin: 5, istSek: 400 }], updatedAt: '2026-12-21T08:10:00Z' };
  const alt = { phasen: [{ id: 'a', planMin: 5, istSek: 100 }], updatedAt: '2026-12-21T08:05:00Z' };
  const stunde = berichtInStunde({ phases: [] }, neu);
  assert.equal(berichtInStunde(stunde, alt), stunde);
  assert.equal(normalisiereDurchfuehrung(null), null);
});

test('Plan-Ist-Vergleich', () => {
  const stunde = {
    phases: [{ id: 'a', title: 'Einstieg', duration: 5 }, { id: 'b', title: 'Erarbeitung', duration: 40 }, { id: 'c', title: 'Neu', duration: 0 }],
    durchfuehrung: { phasen: [{ id: 'a', planMin: 5, istSek: 480 }, { id: 'b', planMin: 40, istSek: 2100 }] },
  };
  const v = planIstVergleich(stunde);
  assert.deepEqual(v.zeilen.map(z => [z.titel, z.planMin, z.istMin, z.differenz]),
    [['Einstieg', 5, 8, 3], ['Erarbeitung', 40, 35, -5], ['Neu', 0, null, null]]);
  assert.equal(v.summePlan, 45);
  assert.equal(v.summeIst, 43);
  assert.equal(planIstVergleich({ phases: [] }), null);
});

test('Nicht erreichte Phasen haben keinen Ist-Wert', () => {
  const v = planIstVergleich({
    phases: [{ id: 'a', duration: 5 }, { id: 'b', duration: 40 }],
    durchfuehrung: { phasen: [{ id: 'a', planMin: 5, istSek: 300 }, { id: 'b', planMin: 40, istSek: 0 }] },
  });
  assert.deepEqual(v.zeilen.map(z => z.istMin), [5, null]);
});
