// Plays whole games between computer players and checks nothing is lost or invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import E from '../lib/engine.js';
import B from '../lib/bots.js';

test('computer players finish 100 hands with every tile and point accounted for', () => {
  const t = E.newTable();
  t.seats = ['easy', 'normal', 'hard', 'hard'].map((level, i) => ({ kind: 'bot', name: `Bot ${i}`, level, score: 0 }));
  for (let hand = 0; hand < 100; hand++) {
    E.startHand(t);
    const h = t.hand;
    for (let step = 0; h.phase !== 'over'; step++) {
      assert.ok(step < 2000, 'hand never ended');
      if (h.phase === 'discard') E.act(t, h.turn, B.decideTurn(t, h.turn));
      else {
        const claim = h.claim;
        for (const s of E.pendingSeats(h)) { if (h.claim !== claim) break; E.act(t, s, B.decideClaim(t, s)); }
      }
      if (h.phase === 'over') break; // the winning tile now sits in the winner's hand
      const tiles = [h.wall, ...h.hands, ...h.flowers, ...h.discards, ...h.melds.flat().map(m => m.tiles)].flat();
      assert.equal(tiles.length, 144);
      assert.equal(new Set(tiles).size, 144);
    }
    assert.equal(t.seats.reduce((sum, s) => sum + s.score, 0), 0);
  }
});

test('nobody is told which other player could claim a discard', () => {
  const t = E.newTable();
  t.seats = [0, 1, 2, 3].map(i => ({ kind: 'human', name: `P${i}`, token: `t${i}`, score: 0 }));
  let checked = 0;
  for (let hand = 0; hand < 20; hand++) {
    E.startHand(t);
    const h = t.hand;
    while (h.phase !== 'over') {
      if (h.phase === 'claim') {
        const pending = E.pendingSeats(h);
        for (const viewer of [0, 1, 2, 3, null]) {
          const { claim } = E.viewFor(t, viewer).hand;
          assert.deepEqual(claim.waitingOn, pending.includes(viewer) ? [viewer] : []);
          assert.equal(claim.options, undefined);
        }
        checked++;
        E.act(t, pending[0], { type: 'pass' });
      } else E.act(t, h.turn, { type: 'discard', tile: h.hands[h.turn][0] });
    }
  }
  assert.ok(checked > 0);
});
