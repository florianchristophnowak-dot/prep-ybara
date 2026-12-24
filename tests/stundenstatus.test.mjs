/* Stand einer Stunde auf einen Blick */
import test from 'node:test';
import assert from 'node:assert/strict';

import { planungsstand, stundenMarken } from '../renderer/src/stundenstatus.js';

test('Planungsstand', () => {
  assert.equal(planungsstand({ topic: '', phases: [{ content: '' }] }), 'offen');
  assert.equal(planungsstand({ topic: 'Thema', phases: [{ content: '<p>x</p>' }, { content: '<p></p>' }] }), 'begonnen');
  assert.equal(planungsstand({ topic: 'Thema', phases: [{ content: 'a' }, { content: 'b' }] }), 'vorbereitet');
  assert.equal(planungsstand({ topic: '', phases: [{ content: 'a' }] }), 'begonnen');
});

test('Kennzeichen in fester Reihenfolge', () => {
  const l = {
    topic: 'T', phases: [{ id: 'a', content: 'x' }],
    files: [{}], links: [],
    durchfuehrung: { phasen: [{ id: 'a', planMin: 5, istSek: 300 }] },
    review: { status: 'reviewed' },
  };
  assert.deepEqual(stundenMarken(l).map(m => m.id), ['planung', 'material', 'durchgefuehrt', 'nachbereitet']);
  assert.deepEqual(stundenMarken(null), []);
});

test('Offene Punkte gehen vor dem Haken', () => {
  const l = { topic: '', phases: [], review: { status: 'reviewed', carryOverItems: [{ title: 'x', status: 'open' }] } };
  const m = stundenMarken(l);
  assert.equal(m.at(-1).id, 'offen');
  assert.equal(m.at(-1).anzahl, 1);
});
