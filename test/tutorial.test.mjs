// Checks that the tutorial's recorded hand and its words still match the game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import E from '../lib/engine.js';
import { record, typeFor } from '../scripts/record-tutorial.mjs';

const read = name => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');
const load = (name, what) => vm.runInNewContext(`${read(name)}\nJSON.parse(JSON.stringify(${what}))`, { JSON });
// Values made in another context have other prototypes, which deepStrictEqual minds.
const plain = x => JSON.parse(JSON.stringify(x));
const VIEWS = plain(load('tutorial-game.js', 'TUTORIAL_VIEWS'));
const STEPS = plain(load('tutorial-steps.js', 'TUTORIAL_STEPS'));
const { tables, views, source } = record();

const list = x => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const step = id => STEPS.find(s => s.id === id) ?? assert.fail(`no step called ${id}`);
const words = html => html.replace(/<[^>]*>/g, ' ').split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
// {a|b}: a for fingers, b for a mouse.
const both = s => [0, 1].map(i => s.replace(/\{([^{}|]*)\|([^{}|]*)\}/g, (_, ...ab) => ab[i]));
const viewOf = table => plain(E.viewFor(table, 0));
const recorded = id => { const { online, replaceable, host, reclaim, ...v } = VIEWS[id]; return v; };

test('recording the hand again gives the committed file', () => {
  assert.equal(read('tutorial-game.js').replace(/\r\n/g, '\n'), source, 'run: node scripts/record-tutorial.mjs');
  assert.deepEqual(VIEWS, plain(views));
});

test('all 144 tiles are accounted for in every view, and nothing is timed', () => {
  for (const [id, { hand: h }] of Object.entries(tables)) {
    const tiles = [h.wall, ...h.hands, ...h.flowers, ...h.discards, ...h.melds.flat().map(m => m.tiles)].flat();
    assert.equal(tiles.length, 144, id);
    assert.equal(new Set(tiles).size, 144, id);
    assert.equal(tables[id].seats.reduce((sum, s) => sum + s.score, 0), 0, id);
    assert.equal(VIEWS[id].hand.claim?.deadline ?? null, null, id);
  }
});

test('every step is well formed', () => {
  assert.equal(new Set(STEPS.map(s => s.id)).size, STEPS.length, 'ids are unique');
  const known = ['id', 'part', 'view', 'play', 'target', 'panel', 'title', 'text', 'tiles', 'do', 'hint', 'wrong', 'next'];
  for (const s of STEPS) {
    const at = m => `${s.id}: ${m}`;
    assert.deepEqual(Object.keys(s).filter(k => !known.includes(k)), [], at('unknown fields'));
    assert.match(s.id, /^[a-z]+(-[a-z]+)*$/, at('id'));
    assert.ok([1, 2].includes(s.part), at('part'));
    assert.ok(VIEWS[s.view], at(`no view ${s.view}`));
    for (const [v, ms] of s.play ?? []) { assert.ok(VIEWS[v], at(`no view ${v}`)); assert.ok(ms >= 300 && ms <= 2000, at('pause')); }
    if (s.panel) assert.match(s.panel, /^(menu|result|table-sheet|rules|detail:[0-3])$/, at('panel'));
    if (s.do) assert.ok(s.hint, at('a move needs a hint'));
    else assert.ok(!s.hint && !s.wrong, at('hint without a move'));

    assert.ok(s.title.length <= 32, at('title too long'));
    const centred = !s.target;
    for (const text of both(s.text)) assert.ok(words(text) <= (centred ? 60 : 45), at(`${words(text)} words`));
    for (const hint of both(s.hint ?? '')) { assert.ok(words(hint) <= 12, at('hint has too many words')); assert.ok(hint.length <= 70, at('hint too long')); }
    for (const wrong of both(s.wrong ?? '')) assert.ok(wrong.length <= 70, at(`wrong is ${wrong.length} characters`));
    const all = [s.title, s.text, s.hint, s.wrong, s.next].filter(Boolean).join(' ');
    assert.ok(!/[—→]/.test(all), at('no em dashes or arrows'));
    assert.ok(!/[{}]/.test(both(all).join('')), at('stray { or }'));
    const tags = [...s.text.matchAll(/<(\/?)([a-z]+)>/g)], open = [];
    for (const [, end, tag] of tags) { assert.ok(['b', 'p', 'ul', 'li'].includes(tag), at(tag)); end ? assert.equal(open.pop(), tag, at('tags')) : open.push(tag); }
    assert.deepEqual(open, [], at('unclosed tag'));

    for (const group of s.tiles?.split('|') ?? []) {
      const names = group.split('=')[0].trim().split(/\s+/);
      assert.ok(names.length > 0);
      names.forEach(typeFor); // throws on a bad name
    }
  }
  assert.deepEqual(STEPS.map(s => s.part), STEPS.map(s => s.part).sort(), 'part 1 comes first');
  for (const s of [STEPS[0], STEPS.at(-1)]) assert.ok(!s.do && !s.target, 'the first and last cards are plain');
});

test('tiles that a step points at or asks for are on the table', () => {
  for (const s of STEPS) {
    const { hand: h } = VIEWS[s.view];
    const mine = h.myTiles;
    const seen = new Set([mine, ...h.discards, ...h.flowers, ...h.melds.flat().map(m => m.tiles)].flat());
    for (const sel of [...list(s.target), ...list(s.do?.tap)]) {
      const id = sel.match(/^@tile:(\d+)$|data-id="(\d+)"/);
      if (id) assert.ok(seen.has(Number(id[1] ?? id[2])), `${s.id}: ${sel} isn't there`);
    }
    if (s.do?.type === 'discard') assert.ok(mine.includes(s.do.tile), `${s.id}: not in your hand`);
  }
});

test('the views run in the order they were played', () => {
  const order = Object.keys(VIEWS);
  let last = -1;
  for (const s of STEPS) for (const v of [...(s.play ?? []).map(p => p[0]), s.view]) {
    const i = order.indexOf(v);
    assert.ok(i === last || i === last + 1, `${s.id}: ${order[last]} is followed by ${v}`);
    last = i;
  }
  assert.equal(last, order.length - 1, 'ends on the last view');
});

test('every move asked for is legal and leads to the next step', () => {
  let moves = 0;
  STEPS.forEach((s, i) => {
    const next = STEPS[i + 1], before = s.view, after = next && (next.play?.[0][0] ?? next.view);
    if (!s.do?.type) { // nothing changes on the table, unless the next step plays on
      if (!next?.play && next) assert.equal(after, before, `${next.id}: the table changes without a move`);
      if (next?.play) assert.equal(VIEWS[before].actions.discard || VIEWS[before].actions.pass, undefined, `${next.id}: plays on without waiting for you`);
      return;
    }
    const table = structuredClone(tables[before]);
    E.act(table, 0, { claim: table.hand.claim?.id, ...s.do }); // as the page sends it
    // The computers turn your own discard down, unless one is about to take it.
    const claim = table.hand.claim;
    for (const seat of claim?.from === 0 && VIEWS[after].hand.phase !== 'claim' ? E.pendingSeats(table.hand) : []) {
      if (table.hand.claim === claim) E.act(table, seat, { type: 'pass' });
    }
    assert.deepEqual(viewOf(table), recorded(after), `${s.id} should lead to ${after}`);
    moves++;
  });
  assert.ok(moves >= 10);
});

/* ── What the words claim ── */

const T = names => names.split(' ').map(typeFor);
const typesIn = ids => ids.map(E.type);

test('the practice hand is ready when the text says so, for the tiles it says', () => {
  const { view, tiles, target } = step('ready');
  const { hands, melds } = tables[view].hand;
  const waits = E.waitsOf(E.counts(hands[0]), 5 - melds[0].length);
  assert.deepEqual(waits, T('1s 4s'));
  const pair = typesIn(target.map(t => Number(t.slice(6)))); // the two tiles that are lit up
  const runs = tiles.split('|').map(g => T(g.trim()));
  assert.deepEqual(runs.map(run => run.find(t => !pair.includes(t))), waits);
  // Not before then, and still ready two turns later.
  const need = id => E.waitsOf(E.counts(tables[id].hand.hands[0]), 5 - tables[id].hand.melds[0].length);
  assert.deepEqual(need(step('safe-tile').play[0][0]), waits);
  assert.deepEqual(need('v23'), []);
});

test('a pung of your pair would have gained nothing', () => {
  const { view } = step('should-you');
  const table = structuredClone(tables[view]);
  assert.ok(E.available(table, 0).pung);
  E.act(table, 0, { type: 'pung' });
  const { hands, melds } = table.hand;
  const best = Math.max(...hands[0].map(id => E.waitsOf(E.counts(hands[0].filter(x => x !== id)), 5 - melds[0].length).length));
  assert.ok(best <= 2, 'no more winning tiles than before');
  assert.ok(!E.isComplete(E.counts(hands[0]), 5 - melds[0].length));
});

test('the Green Dragon is safe, and the lone tiles are alone', () => {
  const { view, do: { tile } } = step('safe-tile');
  const thrown = typesIn(VIEWS[view].hand.discards.flat());
  assert.equal(thrown.filter(t => t === E.type(tile)).length, 3);
  assert.equal(VIEWS[view].hand.lastDraw, tile);
  for (const id of ['discard', 'after-pung', 'after-chi', 'loose-tile']) {
    const s = step(id), t = E.type(s.do.tile), hand = typesIn(VIEWS[s.view].hand.myTiles);
    const near = hand.filter(x => x === t || (t < 27 && x < 27 && Math.floor(x / 9) === Math.floor(t / 9) && Math.abs(x - t) <= 2));
    assert.equal(near.length, 1, `${id}: something goes with it`);
  }
});

test('the claims offered are the ones described', () => {
  const at = id => E.available(tables[step(id).view], 0);
  assert.deepEqual(Object.keys(at('pass')).sort(), ['holding', 'pass']);
  assert.ok(at('pung').pung && !at('pung').chows);
  assert.deepEqual(at('chi').chows, [typeFor('4p'), typeFor('5p')]);
  assert.equal(step('chi-choose').do.start, typeFor('4p'));
  assert.equal(VIEWS[step('chi').view].hand.claim.from, 3);
  assert.ok(at('win').ron);
  // Everything else the others throw is no use to you, so playing past it is fair.
  for (const s of STEPS) for (const [v] of s.play ?? []) assert.deepEqual(Object.keys(VIEWS[v].actions).filter(k => !['pass', 'holding'].includes(k)), [], v);
});

test('the example hand is a winning hand, and the sets are sets', () => {
  const groups = id => step(id).tiles.split('|').map(g => T(g.split('=')[0].trim()));
  const ids = t => t * 4;
  assert.ok(E.isComplete(E.counts(groups('goal').flat().map(ids)), 5));
  assert.equal(groups('goal').flat().length, 17);
  assert.deepEqual(groups('sets').map(g => g.length), [3, 3, 4, 2]);
});

test('tai and payments are what the text says', () => {
  const { hand: h, seats, settings } = VIEWS[step('tai').view], r = h.result;
  assert.equal(r.winner, 0);
  assert.equal(r.selfDrawn, false);
  assert.match(step('tai').text, new RegExp(`You have ${r.tai}:`));
  assert.deepEqual(r.items, [['Red Dragon Pung', 1], ['Own Flower Autumn', 1]]);
  assert.equal(h.seatWinds[0], 2, 'you are West, the third seat');
  assert.deepEqual(typesIn(h.flowers[0]), T('f3'));

  const [p] = r.payments;
  assert.equal(r.payments.length, 1);
  assert.equal(seats[p.seat].name, '(Bot) Wen');
  assert.equal(p.dealerTai, 0, 'no dealer to explain yet');
  assert.equal(settings.taiValue, 1);
  assert.equal(p.amount, settings.base + r.tai);
  assert.match(step('payments').text, new RegExp(`the base, ${settings.base}, plus 1 for each tai: ${p.amount} points`));
});

test('the dealer pays and keeps the deal as described', () => {
  const win = (dealer, streak) => { // the same win, with someone else dealing
    const table = structuredClone(tables[step('win').view]);
    Object.assign(table, { dealer, streak });
    Object.assign(table.hand, { dealer, streak });
    E.act(table, 0, { type: 'ron' });
    return table;
  };
  assert.equal(win(1, 0).hand.result.payments[0].dealerTai, 1);
  assert.equal(win(1, 2).hand.result.payments[0].dealerTai, 1 + 2 * 2);
  assert.equal(win(1, 0).dealer, 2, 'passes to the right');
  assert.equal(win(0, 0).dealer, 0, 'stays after a win');
});

test('drawing the winning tile lights up Hu, and then all three pay', () => {
  const table = structuredClone(tables[step('safe-tile').view]), h = table.hand;
  const id = h.wall.concat(...h.hands.slice(1)).find(x => E.type(x) === typeFor('4s'));
  for (const pile of [h.wall, ...h.hands]) { // trade the tile you drew for a 4 Bamboo
    const a = pile.indexOf(id), b = pile.indexOf(h.lastDraw);
    if (a >= 0) pile[a] = h.lastDraw; else if (b >= 0) pile[b] = id;
  }
  h.lastDraw = id;
  assert.ok(E.available(table, 0).tsumo);
  E.act(table, 0, { type: 'tsumo' });
  assert.equal(h.result.payments.length, 3);
});

test('the bonuses mentioned exist', () => {
  const ctx = { seatWind: 2, roundWind: 0, selfDrawn: false, winType: typeFor('4s') };
  const items = names => E.analyzeWin(T(names).map((t, i, all) => t * 4 + all.slice(0, i).filter(x => x === t).length), [], [], ctx).items.map(([n, tai]) => `${n.split(' ').slice(0, 2).join(' ')} ${tai}`);
  const rest = '1m 2m 3m 5p 6p 7p 7p 7p 2s 3s 4s';
  assert.deepEqual(items(`E E E G G G ${rest}`), ['Concealed Hand 1', 'Green Dragon 1', 'Round Wind 1']);
  assert.deepEqual(items(`W W W S S S ${rest}`), ['Concealed Hand 1', 'Seat Wind 1']);
});

test('names and places in the text match the table', () => {
  const v = VIEWS[STEPS[0].view], names = v.seats.map(s => s.name);
  assert.deepEqual(names, ['You', '(Bot) Wen', '(Bot) Lin', '(Bot) Jun']); // you, right, across, left
  assert.equal(v.hand.turn, 3);
  assert.equal(v.hand.roundWind, 0);
  assert.equal(v.hand.myTiles.length, 16);
  assert.equal(v.settings.claimSecs, 4);
  // Whoever is said to have thrown a tile did, and it has the name given.
  for (const s of STEPS) {
    const said = s.text.match(/^(Wen|Lin|Jun) threw an? ([A-Z0-9][A-Za-z ]*?)(?:[.,]| and)/);
    if (!said) continue;
    const { id, by } = VIEWS[s.view].hand.lastDiscard;
    assert.equal(names[by], `(Bot) ${said[1]}`, s.id);
    assert.equal(E.typeName(E.type(id)), said[2], s.id);
  }
});
