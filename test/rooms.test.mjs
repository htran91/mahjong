import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Server } from './harness.mjs';

const server = new Server(8801);
const newRoom = () => server.newRoom();
const open = (code, token) => server.open(code, token);

// How long each computer that takes a discard waits before it moves again.
function watchClaims(client) {
  const pauses = [], taken = v => v.hand.melds.flat().filter(m => m.claimed !== undefined).length;
  let last = client.view, since = null;
  const { onmessage } = client.ws;
  client.ws.onmessage = e => {
    onmessage(e);
    const v = client.view;
    if (v === last || !v.hand || !last.hand) return;
    if (since && v.hand.log.at(-1).n + v.hand.discards.flat().length !== since.mark) { pauses.push(Date.now() - since.at); since = null; }
    if (taken(v) > taken(last) && v.hand.phase === 'discard' && v.seats[v.hand.turn].kind === 'bot') {
      since = { at: Date.now(), mark: v.hand.log.at(-1).n + v.hand.discards.flat().length };
    }
    last = v;
  };
  return pauses;
}

// Every test uses its own table, so they can all run at once.
describe('rooms', { concurrency: true }, () => {
  before(() => server.start());
  after(async () => { await server.stop(); server.cleanUp(); });

  test('the page is served at / and at room links, and the server code is not', async () => {
    for (const p of ['/', '/r/k7m2qx', '/tutorial']) {
      const res = await fetch(`http://${server.host}${p}`);
      assert.equal(res.status, 200, p);
      assert.match(await res.text(), /<title>Mahjong/);
    }
    assert.equal((await fetch(`http://${server.host}/tiles/spritesheet@2x.png`)).headers.get('content-type'), 'image/png');
    assert.match((await fetch(`http://${server.host}/tutorial.js`)).headers.get('content-type'), /javascript/);
    assert.doesNotMatch(await (await fetch(`http://${server.host}/lib/engine.js`)).text(), /DEAD_WALL/);
    assert.equal((await fetch(`http://${server.host}/api/nope`)).status, 404);
  });

  test('a code nobody created is refused', async () => {
    const ws = new WebSocket(`ws://${server.host}/api/rooms/zzzzzz/ws`);
    const said = [];
    ws.onmessage = e => said.push(JSON.parse(e.data));
    const { code } = await new Promise(r => { ws.onclose = r; });
    assert.equal(code, 4404);
    assert.deepEqual(said, [{ gone: 'missing' }]); // in case the code gets lost on the way
  });

  test('tables are separate from each other', async () => {
    const a = await open(await newRoom()), b = await open(await newRoom());
    await a.join('Alice');
    await b.join('Alice');
    await a.post('reset');
    await a.until(v => v.seats.every(s => s.kind === 'bot'));
    assert.equal(b.view.seats[0].name, 'Alice');
    await a.close(); await b.close();
  });

  test('a name does not get you someone else\'s seat, but their own token does', async () => {
    const code = await newRoom();
    const alice = await open(code);
    await alice.join('Alice');

    const thief = await open(code);
    await assert.rejects(thief.join(' alice '), /already at this table/);
    assert.equal(thief.view.you, null);
    assert.ok(!JSON.stringify(thief.view).includes(alice.token));

    await alice.close();
    await assert.rejects(thief.join('ALICE'), /already at this table/); // nor while she is away
    const back = await open(code, alice.token);
    assert.equal(back.view.you, 0);
    await back.close(); await thief.close();
  });

  test('only seated players can change the table', async () => {
    const code = await newRoom();
    const alice = await open(code), guest = await open(code);
    await alice.join('Alice');
    for (const path of ['reset', 'lobby', 'start', 'leave', 'settings', 'seat', 'replace', 'action']) {
      await assert.rejects(guest.post(path, { seat: 0 }), /not seated/, path);
    }
    for (const seat of [1.5, -1, 4, '2', {}]) await assert.rejects(guest.join('Zed', seat), /Bad seat/);
    assert.equal(alice.view.seats[0].name, 'Alice');
    await alice.close(); await guest.close();
  });

  test('only the host can start a game or change the table settings, and hosting passes on when seat 1 empties', async () => {
    const code = await newRoom();
    const bob = await open(code), alice = await open(code);
    await bob.join('Bob', 1);
    assert.equal(bob.view.host, 1); // nobody in seat 1 yet
    await bob.post('settings', { base: 5 });
    await alice.join('Alice', 0);
    await bob.until(v => v.host === 0);
    await assert.rejects(bob.post('settings', { base: 50 }), /Only the host, Alice, can change/);
    await assert.rejects(bob.post('seat', { seat: 2, level: 'hard' }), /Only the host, Alice, can change/);
    await assert.rejects(bob.post('start'), /Only the host, Alice, can start a game/);
    assert.equal(bob.view.hand, null);
    await alice.post('settings', { base: 7 });
    await alice.post('seat', { seat: 2, level: 'hard' });
    await bob.until(v => v.settings.base === 7 && v.seats[2].level === 'hard');
    await alice.post('start');
    await alice.post('leave');
    await bob.until(v => v.host === 1);
    await bob.post('settings', { base: 9 });
    await bob.post('lobby');
    await bob.post('start'); // the game he couldn't start before
    await alice.post('reclaim');
    await bob.until(v => v.host === 0 && v.settings.base === 9);
    await alice.close(); await bob.close();
  });

  test('computers play every seat nobody has taken, and people take over from them', async () => {
    const code = await newRoom();
    const alice = await open(code), bob = await open(code);
    const kinds = v => v.seats.map(s => s.kind).join();
    assert.equal(kinds(alice.view), 'bot,bot,bot,bot');
    for (const s of alice.view.seats) assert.match(s.name, /^\(Bot\) \w+$/);

    // Between games
    assert.equal((await alice.join('Alice')).seat, 0);
    assert.equal((await bob.join('Bob', 2)).seat, 2);
    await bob.post('leave');
    const { seats } = await alice.until(v => v.seats[2].kind === 'bot');
    assert.deepEqual([seats[2].playingFor, seats[2].score], [null, 0]);

    // In the middle of a hand
    await alice.post('start');
    const { hand } = await alice.until(v => v.hand);
    assert.equal((await bob.join('Bob', 3)).seat, 3);
    assert.equal(bob.view.hand.number, hand.number);
    assert.equal(bob.view.hand.myTiles.length, bob.view.hand.handCounts[3]);
    await bob.post('leave');
    await alice.until(v => v.seats[3].kind === 'bot' && v.seats[3].playingFor === 'Bob');
    await bob.until(v => v.you === null && v.reclaim === 3);

    // Four people, and a fifth
    const others = [];
    for (const name of ['Bob', 'Carol', 'Dave']) { others.push(await open(code)); await others.at(-1).join(name); }
    assert.equal(others[0].view.you, 3); // the seat kept for Bob
    await others[2].until(v => kinds(v) === 'human,human,human,human');
    await assert.rejects(bob.join('Erin'), /All four seats are taken/);
    for (const c of [alice, bob, ...others]) await c.close();
  });

  test('the table closes when the last person leaves a game, but not before', async () => {
    const code = await newRoom();
    const alice = await open(code), bob = await open(code), watcher = await open(code);
    await alice.join('Alice');
    await alice.post('leave'); // between games: she may just be changing seats
    await alice.join('Alice', 0);
    await bob.join('Bob', 1);
    await alice.post('start');
    await alice.until(v => v.hand);

    await alice.post('leave');
    await bob.until(v => v.seats[0].kind === 'bot' && v.host === 1);
    await alice.post('reclaim'); // still there to come back to
    await alice.post('leave');
    await bob.post('leave');
    for (const c of [alice, bob, watcher]) {
      const { code: closed, reason } = await c.closed;
      assert.deepEqual([closed, reason], [4404, 'ended']);
    }
    const ws = new WebSocket(`ws://${server.host}/api/rooms/${code}/ws`);
    assert.equal((await new Promise(r => { ws.onclose = r; })).code, 4404);
  });

  test('someone who drops out can be replaced, and gets the same hand back', async () => {
    const code = await newRoom();
    const alice = await open(code), bob = await open(code);
    await alice.join('Alice', 0);
    await bob.join('Bob', 1);
    await alice.post('start');
    await bob.until(v => v.hand);
    await alice.until(v => v.online[1] && !v.replaceable[1]);
    await assert.rejects(alice.post('replace', { seat: 1 }), /still playing/);
    assert.equal(alice.view.hand.revealed, null);

    await bob.close();
    await alice.until(v => !v.online[1] && v.replaceable[1]);
    await alice.post('replace', { seat: 1 });
    await alice.until(v => v.seats[1].kind === 'bot' && v.seats[1].playingFor === 'Bob');

    const bob2 = await open(code, bob.token);
    assert.equal(bob2.view.you, null);
    assert.equal(bob2.view.reclaim, 1);
    const stranger = await open(code);
    assert.equal(stranger.view.reclaim, null);
    await assert.rejects(stranger.post('reclaim'), /taken/);
    await assert.rejects(bob2.join('Bob', 0), /That seat is taken/);
    await bob2.post('reclaim');
    await bob2.until(v => v.you === 1 && v.seats[1].name === 'Bob');
    assert.equal(bob2.view.hand.myTiles.length, bob2.view.hand.handCounts[1]);
    for (const c of [alice, bob2, stranger]) await c.close();
  });

  test('nobody can take the name of someone whose seat is being kept, so they can always come back', async () => {
    const code = await newRoom();
    const alice = await open(code), bob = await open(code), guest = await open(code);
    await alice.join('Alice', 0);
    await bob.join('Bob', 1);
    await alice.post('start');
    await bob.post('leave');
    await assert.rejects(guest.join('BOB', 2), /Seat 2 is being kept for BOB/);
    await guest.join('Carol', 2);
    await bob.post('reclaim');
    await bob.until(v => v.you === 1 && v.seats[1].name === 'Bob');
    for (const c of [alice, bob, guest]) await c.close();
  });

  test('typing your name on a new device finds the seat being held for you', async () => {
    const code = await newRoom();
    const alice = await open(code), bob = await open(code);
    await alice.join('Alice', 0);
    await bob.join('Bob', 2);
    await alice.post('start');
    await alice.until(v => v.hand);
    await bob.close();
    await alice.until(v => v.replaceable[2]);
    await alice.post('replace', { seat: 2 });
    const guest = await open(code), newPhone = await open(code);
    assert.equal((await guest.join('Carol')).seat, 1); // not the seat held for Bob
    assert.equal((await newPhone.join('bob')).seat, 2);
    const oldPhone = await open(code, bob.token);
    assert.deepEqual([oldPhone.view.you, oldPhone.view.reclaim], [null, null]); // the old token is dead
    for (const c of [alice, guest, newPhone, oldPhone]) await c.close();
  });

  test('someone who stops playing can be replaced after a while, but not before', async () => {
    const code = await newRoom();
    const alice = await open(code), bob = await open(code);
    await alice.join('Alice', 0); // East, so the first turn is hers
    await bob.join('Bob', 1);
    await alice.post('start');
    await bob.until(v => v.hand);
    await assert.rejects(bob.post('replace', { seat: 0 }), /still playing/);
    await bob.until(v => v.online[0] && v.replaceable[0], 5000); // pushed by the server's own timer
    await bob.post('replace', { seat: 0 });
    await bob.until(v => v.hand.discards[0].length > 0 || v.hand.melds[0].length > 0 || v.hand.phase === 'over'); // the game moves again
    await alice.until(v => v.you === null && v.reclaim === 0);
    await alice.close(); await bob.close();
  });

  test('table settings clamp out-of-range numbers and reject invalid ones', async () => {
    const alice = await open(await newRoom());
    await alice.join('Alice');
    await alice.post('settings', { base: 0, taiValue: 0, claimSecs: 0 });
    await alice.until(v => v.settings.base === 0 && v.settings.taiValue === 1 && v.settings.claimSecs === 2);
    await alice.post('settings', { base: 'bad', taiValue: null, claimSecs: '' });
    await alice.until(v => v.settings.base === 0 && v.settings.taiValue === 1 && v.settings.claimSecs === 4);
    await alice.close();
  });

  test('time to claim runs out by itself, and the host sets how long it is', async () => {
    const alice = await open(await newRoom());
    await alice.join('Alice', 3); // the dealer is seat 1, so a computer discards first
    await alice.post('settings', { claimSecs: 2, botSpeed: 'fast' });
    await alice.post('start');
    const { hand, serverNow } = await alice.until(v => v.actions.pass);
    const left = hand.claim.deadline - serverNow;
    assert.ok(left > 1000 && left <= 2000, `${left} ms`);
    await alice.until(v => v.hand.claim?.id !== hand.claim.id, 4000);
    await alice.close();
  });

  // Two tables at once: each plays a hand to the end and deals the next one.
  for (const level of ['normal', 'hard']) {
    test(`a person and three ${level} computers can play a full hand`, async () => {
      const alice = await open(await newRoom());
      await alice.join('Alice', 0);
      for (const seat of [1, 2, 3]) await alice.post('seat', { seat, level });
      await alice.post('settings', { botSpeed: 'fast' });
      await alice.post('start');
      await alice.until(v => v.hand);
      const pauses = watchClaims(alice);
      let view;
      while ((view = await alice.until(v => v.hand.phase === 'over' || v.actions.discard || v.actions.pass)).hand.phase !== 'over') {
        const a = view.actions;
        await alice.post('action', a.tsumo ? { type: 'tsumo' } : a.ron ? { type: 'ron' } : a.pass ? { type: 'pass' }
          : { type: 'discard', tile: view.hand.myTiles.at(-1) });
        await alice.until(v => v !== view);
      }
      assert.equal(view.seats.reduce((n, s) => n + s.score, 0), 0);
      for (const ms of pauses) assert.ok(ms > 800, `a computer moved ${ms} ms after claiming a tile`);
      await alice.post('action', { type: 'nextHand' });
      await alice.until(v => v.hand.number === 2 && v.hand.phase !== 'over');
      await alice.close();
    });
  }
});
