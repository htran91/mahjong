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

const people = () => {
  const t = E.newTable();
  t.seats = [0, 1, 2, 3].map(i => ({ kind: 'human', name: `P${i}`, token: `t${i}`, score: 0 }));
  return t;
};

test('everyone gets time to answer every discard, whether or not they can claim it', () => {
  const t = people();
  let nothing = 0, something = 0;
  for (let hand = 0; hand < 10; hand++) {
    E.startHand(t);
    const h = t.hand;
    while (h.phase !== 'over') {
      if (h.phase === 'discard') { E.act(t, h.turn, { type: 'discard', tile: h.hands[h.turn][0] }); continue; }
      const { from, id } = h.claim, others = [1, 2, 3].map(k => (from + k) % 4);
      assert.deepEqual(E.pendingSeats(h).sort(), others.sort());
      for (const s of others) {
        const a = E.available(t, s);
        assert.equal(a.pass, true);
        a.ron || a.pung || a.chows ? something++ : nothing++;
        assert.equal(h.claim?.id, id); // still open until the last person has answered
        E.act(t, s, { type: 'pass', claim: id });
      }
    }
  }
  assert.ok(nothing > 0 && something > 0);
});

test('adding to a kong gives everyone time to rob it, not only whoever can', () => {
  const t = people();
  E.startHand(t);
  const h = t.hand, me = h.turn;
  h.melds[me] = [{ kind: 'pung', tile: 33, tiles: [132, 133, 134], concealed: false }];
  h.hands[me] = [135, ...h.hands[me].filter(id => id < 132).slice(0, 13)];
  for (const s of [0, 1, 2, 3]) if (s !== me) h.hands[s] = h.hands[s].filter(id => id < 132);
  E.act(t, me, { type: 'kong', tile: 33 });
  assert.equal(h.claim.kind, 'robKong');
  assert.equal(E.pendingSeats(h).length, 3);
});

test('a press that arrives late does not count for the next discard', () => {
  const t = people();
  E.startHand(t);
  const h = t.hand;
  E.act(t, h.turn, { type: 'discard', tile: h.hands[h.turn][0] });
  const { id, from } = h.claim, seat = (from + 1) % 4;
  assert.throws(() => E.act(t, seat, { type: 'pass', claim: id + 1 }), /Too late/);
  assert.ok(E.pendingSeats(h).includes(seat));
  for (const s of E.pendingSeats(h)) E.act(t, s, { type: 'pass', claim: id });
  assert.throws(() => E.act(t, seat, { type: 'pung', claim: id }), /Too late/);
});

test('hard bot discounts the first simulated draw when comparing follow-up draws', () => {
  const t = people();
  t.seats[0] = { kind: 'bot', name: 'Mei', level: 'hard', score: 0 };
  E.startHand(t);
  const h = t.hand;
  h.melds[0] = [27, 28, 29].map(tile => ({ kind: 'pung', tile, tiles: [0, 1, 2].map(i => tile * 4 + i) }));
  h.hands[0] = [7, 12, 36, 24, 27, 14, 10, 69];
  h.lastDraw = 69;
  h.discards[1] = [41, 55, 20, 45, 70, 64, 59, 23, 21];
  assert.deepEqual(B.decideTurn(t, 0), { type: 'discard', tile: 36 });
});

test('a kong in the winning hand rules out a fifth copy as a second wait', () => {
  // 2-3 Characters waits for 1 or 4, but all four 1s are already in the kong.
  const melds = [
    { kind: 'kong', tile: 0, tiles: [0, 1, 2, 3], concealed: true },
    ...[9, 12, 18].map(tile => ({ kind: 'chow', tile, tiles: [0, 1, 2].map(i => (tile + i) * 4) })),
  ];
  const score = E.analyzeWin([4, 8, 12, 32, 33], melds, [], { winType: 3, selfDrawn: false });
  assert.deepEqual(score.items, [['Single Wait 獨聽', 1]]);
});

test('canceling Chi releases the timer without forfeiting other calls or extending the deadline', () => {
  const t = people();
  E.startHand(t);
  const h = t.hand;
  h.hands[0] = [8];
  h.hands[1] = [0, 4, 9, 10, 12];
  E.act(t, 0, { type: 'discard', tile: 8 });
  h.claim.deadline = 12345;
  E.act(t, 1, { type: 'hold', claim: 8 });
  E.act(t, 1, { type: 'hold', claim: 8 }); // a double tap
  assert.equal(E.available(t, 1).holding, true);
  E.act(t, 1, { type: 'release', claim: 8 });
  assert.equal(E.available(t, 1).holding, false);
  assert.equal(h.claim.deadline, 12345);
  E.act(t, 1, { type: 'pung', claim: 8 });
  assert.equal(h.claim.responses[1].type, 'pung');
});

test('players are not told that their hand is ready', () => {
  const t = people();
  E.startHand(t);
  for (const s of [0, 1, 2, 3]) assert.ok(!('hints' in E.viewFor(t, s).hand));
});

test('nobody is told which other player could claim a discard', () => {
  const t = people();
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
