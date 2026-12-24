/* ============================================================
   Phasendauer direkt bearbeiten

   Geprüft wird, dass die Summe stimmt, dass immer der angekündigte
   Nachbar ausgleicht und dass niemand unter eine Minute fällt.
   ============================================================ */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ausgleichsIndex, dauerSpanne, setzePhasendauer, phaseEinfuegenNach,
} from '../renderer/src/phasendauer.js';

const stunde = () => [
  { id: 'a', duration: 5 },
  { id: 'b', duration: 20 },
  { id: 'c', duration: 15 },
  { id: 'd', duration: 5 },
];
const summe = (p) => p.reduce((s, x) => s + x.duration, 0);

test('Ausgleich: die folgende Phase, bei der letzten die vorherige', () => {
  assert.equal(ausgleichsIndex(stunde(), 0), 1);
  assert.equal(ausgleichsIndex(stunde(), 3), 2);
  assert.equal(ausgleichsIndex([{ duration: 45 }], 0), -1);
});

test('Spanne: der Nachbar behält mindestens eine Minute', () => {
  assert.deepEqual(dauerSpanne(stunde(), 0), { min: 1, max: 24 });
  assert.deepEqual(dauerSpanne(stunde(), 3), { min: 1, max: 19 });
});

test('Dauer setzen gleicht mit dem Nachbarn aus', () => {
  const p = setzePhasendauer(stunde(), 1, 25);
  assert.deepEqual(p.map(x => x.duration), [5, 25, 10, 5]);
  assert.equal(summe(p), 45);
});

test('Dauer setzen wird an der Grenze gekappt', () => {
  const p = setzePhasendauer(stunde(), 0, 99);
  assert.deepEqual(p.map(x => x.duration), [24, 1, 15, 5]);
  const q = setzePhasendauer(stunde(), 3, 0);
  assert.deepEqual(q.map(x => x.duration), [5, 20, 19, 1]);
});

test('Dauer setzen ignoriert Unsinn und ändert die Vorlage nicht', () => {
  const s = stunde();
  assert.deepEqual(setzePhasendauer(s, 1, 'abc').map(x => x.duration), [5, 20, 15, 5]);
  setzePhasendauer(s, 1, 30);
  assert.equal(s[1].duration, 20);
});

test('Einfügen nach einer Phase nimmt die Minuten von dieser Phase', () => {
  const p = phaseEinfuegenNach(stunde(), 2, { id: 'neu' });
  assert.deepEqual(p.map(x => x.id), ['a', 'b', 'c', 'neu', 'd']);
  assert.deepEqual(p.map(x => x.duration), [5, 20, 10, 5, 5]);
  assert.equal(summe(p), 45);
});

test('Kann die Phase nichts abgeben, springt die längste ein', () => {
  const s = [{ id: 'a', duration: 1 }, { id: 'b', duration: 44 }];
  const p = phaseEinfuegenNach(s, 0, { id: 'neu' });
  assert.deepEqual(p.map(x => x.id), ['a', 'neu', 'b']);
  assert.deepEqual(p.map(x => x.duration), [1, 5, 39]);
});

test('Reicht die Phase nicht für die ganze Dauer, springt die längste ein', () => {
  const p = phaseEinfuegenNach(stunde(), 3, { id: 'neu' }, 5);
  assert.deepEqual(p.map(x => x.id), ['a', 'b', 'c', 'd', 'neu']);
  assert.deepEqual(p.map(x => x.duration), [5, 15, 15, 5, 5]);
});

test('Einfügen in eine leere Stunde', () => {
  const p = phaseEinfuegenNach([], 0, { id: 'neu', duration: 45 });
  assert.deepEqual(p, [{ id: 'neu', duration: 45 }]);
});
