/* Erfahrungswissen beim Wiederverwenden */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  erfahrungAusStunde, erfahrungenFuerKopie, erfahrungSaetze, normalisiereErfahrungen, MAX_ERFAHRUNGEN,
} from '../renderer/src/erfahrung.js';

const gehalten = {
  phases: [
    { id: 'a', title: 'Einstieg', duration: 5 },
    { id: 'b', title: 'Erarbeitung', duration: 20 },
    { id: 'c', title: 'Transfer', duration: 20 },
  ],
  review: {
    status: 'reviewed',
    generalNotes: 'Diskussion lief sehr gut.',
    phaseReviews: { c: { executionStatus: 'not_completed' } },
    kurz: { umfang: 'teilweise', wieder: 'aenderungen', naechstesMal: 'Rollenkarten entlasten' },
  },
  durchfuehrung: { phasen: [
    { id: 'a', planMin: 5, istSek: 360 },
    { id: 'b', planMin: 20, istSek: 1800 },
  ] },
};

test('Erfahrung aus einer gehaltenen Stunde', () => {
  const e = erfahrungAusStunde(gehalten, '2025-10-01');
  assert.equal(e.datum, '2025-10-01');
  assert.deepEqual(e.offen, ['Transfer']);
  // Einstieg +1 ist unauffällig, Erarbeitung +10 nicht
  assert.deepEqual(e.zeit, [{ titel: 'Erarbeitung', differenz: 10 }]);
  const saetze = erfahrungSaetze(e);
  assert.ok(saetze.includes('Erarbeitung brauchte 10 min mehr als geplant.'));
  assert.ok(saetze.includes('Beim nächsten Mal: Rollenkarten entlasten'));
  assert.ok(saetze.includes('Offen geblieben: Transfer.'));
});

test('Eine nicht nachbereitete Stunde hat keine Erfahrung', () => {
  assert.equal(erfahrungAusStunde({ phases: [], review: {} }), null);
  assert.deepEqual(erfahrungenFuerKopie({ phases: [] }), []);
});

test('Kopien tragen höchstens die letzten Erfahrungen weiter', () => {
  let stunde = gehalten;
  for (let i = 0; i < 5; i++) {
    stunde = { ...gehalten, erfahrungen: erfahrungenFuerKopie(stunde, `202${i}-01-01`) };
  }
  assert.equal(stunde.erfahrungen.length, MAX_ERFAHRUNGEN);
  assert.equal(stunde.erfahrungen.at(-1).datum, '2024-01-01');
  assert.deepEqual(normalisiereErfahrungen([null, {}, 'x']), []);
});
