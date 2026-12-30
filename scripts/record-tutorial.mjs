// Records the practice hand that the tutorial at /tutorial shows.
//
//   node scripts/record-tutorial.mjs
//
// deals a rigged wall, plays every move below through the real engine, and
// writes what seat 0 may see after each one to public/tutorial-game.js. It makes
// the same file every time. Run it again after changing the rules, the view, or
// the script; then check public/tutorial-steps.js still tells the truth
// (npm test does most of that).

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import E from '../lib/engine.js';

/* ── The hand ─────────────────────────────────────────────────────────────── */

// Tiles are written as in tutorial-steps.js: 1-9 with m characters, p dots or
// s bamboo; E S W N winds; R G P dragons; f1-f8 flowers.
const DEALER = 2;
const DEAL = [
  '3m 9m 8s 8s 4p 7p 2s 1p S R R N G P E 1m',        // 0 You
  '6m 1s 4p 8s 9s 6m 4p 8m 9p 7m 3m 2p 5m 6s 1p 5s', // 1 Wen, on your right
  'P 6m 5p 5p N S 1s 5s 6p P W 4s 7p 3p f2 E',       // 2 Lin, across, deals
  '8m 4p 1s 2p 7s f5 3p 3m E 3m 9m 3p 7m 1p 5s f7',  // 3 Jun, on your left
];
const DEALER_EXTRA = '8m';
// The order tiles leave the wall: from the front on a turn, from the back to replace a flower.
const FRONT = 'f1 7p 4s 9s 3s 8s N 5m 1p 8p G 3s 9s 9p 2m 5p G R 2m 7s 6p f8 P f3 7p W 9m G 4s';
const BACK = '6m W N 3s E 4m';

// Every move from the deal to the win, as "seat, what they do". The computers'
// passes are left out. In the opening yours are too.
const OPENING = `2 E, 3 E, 0 G, 1 3m, 2 1s, 3 W, 0 P, 2 pung, 2 6m, 3 3m, 0 1m, 1 9p, 2 S, 3 3s, 0 E, 1 1s, 2 9p`;
// From here each move makes the next view.
const SHOWN = [
  // v01: Jun is choosing
  '3 G', '0 pass',            // v02, v03: you draw 5 Dots
  '0 N',                      // v04
  '1 G', '0 pass',            // v05, v06: nothing you can use
  '2 R', '0 pung', '0 S',     // v07, v08, v09: your pung
  '1 2m', '0 pass',           // v10, v11
  '2 3p', '0 pass',           // v12, v13
  '3 6p', '0 hold', '0 chow 4p', // v14, v15, v16: two runs to choose from
  '0 1p', '1 pung',           // v17, v18: Wen takes your 1 Dots
  '1 2p', '0 pass',           // v19, v20
  '2 E', '0 pass',            // v21, v22
  '3 P', '0 pass',            // v23, v24: you draw Autumn, replaced by 4 Characters
  '0 9m',                     // v25: one tile away
  '1 7p', '0 pass',           // v26, v27: a pung not worth taking
  '2 N', '0 pass',            // v28, v29
  '3 3p', '0 pass',           // v30, v31: you draw the last Green Dragon
  '0 G',                      // v32
  '1 4s', '0 ron',            // v33, v34: you win
];

// Two hands have been played before this one, so the deal has passed twice.
const SCORES = [0, -5, 1, 4];
const HISTORY = [
  { hand: 1, winner: 2, from: 1, tai: 2, total: 5 },
  { hand: 2, winner: 3, from: 2, tai: 1, total: 4 },
];

/* ── Tiles ────────────────────────────────────────────────────────────────── */

const SUITS = { m: 0, p: 9, s: 18 };
export function typeFor(name) {
  if (/^[1-9][mps]$/.test(name)) return SUITS[name[1]] + Number(name[0]) - 1;
  if (/^f[1-8]$/.test(name)) return 33 + Number(name[1]);
  if (/^[ESWNRGP]$/.test(name)) return 27 + 'ESWNRGP'.indexOf(name);
  throw new Error(`Not a tile: ${name}`);
}

// The whole wall in order. startHand deals one tile to each seat in turn, from the dealer.
function buildDeck() {
  const left = [...Array(144).keys()];
  const take = name => {
    const i = left.findIndex(id => E.type(id) === typeFor(name));
    if (i < 0) throw new Error(`No ${name} left`);
    return left.splice(i, 1)[0];
  };
  const hands = DEAL.map(row => row.split(' ').map(take));
  const extra = take(DEALER_EXTRA);
  const front = FRONT.split(' ').map(take), back = BACK.split(' ').map(take);
  const deck = [];
  for (let r = 0; r < 16; r++) for (let k = 0; k < 4; k++) deck.push(hands[(DEALER + k) % 4][r]);
  return [...deck, extra, ...front, ...left, ...back.reverse()]; // `left` is never drawn
}

// Let the engine deal as usual, but feed its shuffle the numbers that put `deck` in order.
function dealFrom(table, deck) {
  const a = [...Array(144).keys()], picks = [];
  for (let i = 143; i > 0; i--) {
    const j = a.indexOf(deck[i]);
    picks.push(j);
    [a[i], a[j]] = [a[j], a[i]];
  }
  Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: buf => { buf[0] = picks.shift(); return buf; } });
  try { E.startHand(table); } finally { delete crypto.getRandomValues; }
}

/* ── Playing it ───────────────────────────────────────────────────────────── */

const ANSWERS = ['pass', 'hold', 'pung', 'chow', 'ron'];
const parse = move => {
  const [seat, what, start] = move.trim().split(' ');
  return { seat: Number(seat), what, start, answer: ANSWERS.includes(what) };
};

function play(table, { seat, what, start, answer }) {
  const h = table.hand;
  if (answer) return E.act(table, seat, { type: what, ...(start && { start: typeFor(start) }) });
  const same = h.hands[seat].filter(id => E.type(id) === typeFor(what));
  if (!same.length) throw new Error(`Seat ${seat} has no ${what}`);
  E.act(table, seat, { type: 'discard', tile: same.find(id => id !== h.lastDraw) ?? same[0] });
}

/** Plays the hand. `tables` holds the whole table behind each view, for the tests. */
export function record() {
  const table = E.newTable(), views = {}, tables = {};
  table.seats = [
    { kind: 'human', name: 'You', token: null, score: SCORES[0] },
    ...[1, 2, 3].map(s => ({ kind: 'bot', name: E.BOT_NAMES[s], level: 'normal', score: SCORES[s] })),
  ];
  Object.assign(table, { dealer: DEALER, dealerTurns: DEALER, handNumber: HISTORY.length, history: structuredClone(HISTORY) });
  dealFrom(table, buildDeck());

  const keep = () => {
    const id = `v${String(Object.keys(views).length + 1).padStart(2, '0')}`;
    tables[id] = structuredClone(table);
    views[id] = { ...structuredClone(E.viewFor(table, 0)), // and what src/room.js adds
      online: [true, false, false, false], replaceable: [false, false, false, false], host: 0, reclaim: null };
  };
  const moves = [...OPENING.split(','), ...SHOWN].map(parse), opening = moves.length - SHOWN.length;
  moves.forEach((move, i) => {
    if (i === opening) { if (table.hand.phase === 'claim') E.act(table, 0, { type: 'pass' }); keep(); }
    // In the opening your passes are left out.
    if (i < opening && !move.answer && table.hand.phase === 'claim') E.act(table, 0, { type: 'pass' });
    play(table, move);
    // The computers answer a discard before you do, so that your answer is what moves the game on.
    const claim = table.hand.claim, taker = moves[i + 1]?.answer ? moves[i + 1].seat : null;
    for (const s of claim && !move.answer ? E.pendingSeats(table.hand) : []) {
      if (table.hand.claim === claim && s !== 0 && s !== taker) E.act(table, s, { type: 'pass' });
    }
    if (i >= opening) keep();
  });

  const source = `// Written by scripts/record-tutorial.mjs. Don't edit it by hand.
// The practice hand in the tutorial: what seat 0 sees after each move.
const TUTORIAL_VIEWS = {
${Object.entries(views).map(([id, v]) => `${id}: ${JSON.stringify(v)},`).join('\n')}
};
`;
  return { views, tables, source };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { views, source } = record();
  writeFileSync(new URL('../public/tutorial-game.js', import.meta.url), source);
  console.log(`public/tutorial-game.js: ${Object.keys(views).length} views, ${Math.round(source.length / 1024)} KB`);
}
