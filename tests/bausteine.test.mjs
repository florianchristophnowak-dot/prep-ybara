/* Unterrichtsbausteine */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  bausteinAusPhase, phaseAusBaustein, filtereBausteine, normalisiereBausteine, bausteinVorschau,
} from '../renderer/src/bausteine.js';

let n = 0;
const neueId = () => `id-${++n}`;

const phase = {
  id: 'alt', title: 'Kugellager', duration: 10, socialForm: 'Partnerarbeit',
  content: '<p>Innen- und Außenkreis, Fragen zum Wochenende</p>',
  scaffolds: [{ id: 's1', label: 'Redemittel' }],
  carriedOverFrom: { ref: 'x' },
};

test('Phase → Baustein → Phase: neue Kennungen, keine Herkunft', () => {
  const b = bausteinAusPhase(phase, { fach: 'Französisch', neueId });
  assert.equal(b.titel, 'Kugellager');
  assert.equal(b.phase.id, undefined);
  assert.equal(b.phase.carriedOverFrom, undefined);
  const p = phaseAusBaustein(b, neueId);
  assert.notEqual(p.id, 'alt');
  assert.notEqual(p.scaffolds[0].id, 's1');
  assert.equal(p.duration, 10);
  assert.equal(p.content, phase.content);
});

test('Suche über Titel, Ablauf, Sozialform und Dauer', () => {
  const liste = [
    bausteinAusPhase(phase, { fach: 'Französisch', neueId }),
    bausteinAusPhase({ title: 'Blitzlicht', duration: 5, socialForm: 'Plenum' }, { fach: 'Englisch', neueId }),
  ];
  assert.deepEqual(filtereBausteine(liste, 'partner wochenende').map(b => b.titel), ['Kugellager']);
  assert.deepEqual(filtereBausteine(liste, '5 min').map(b => b.titel), ['Blitzlicht']);
  assert.deepEqual(filtereBausteine(liste, '', 'Englisch').map(b => b.titel), ['Blitzlicht', 'Kugellager']);
});

test('Normalisierung verwirft Unbrauchbares und Doppeltes', () => {
  const b = bausteinAusPhase(phase, { neueId });
  assert.equal(normalisiereBausteine([b, b, null, { phase: {} }]).length, 1);
  assert.equal(bausteinVorschau(b), 'Innen- und Außenkreis, Fragen zum Wochenende');
});
