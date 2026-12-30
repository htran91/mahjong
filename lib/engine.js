'use strict';
// Four-player Taiwanese mahjong (台灣十六張) rules engine.
//
// Tile ids 0..143. Tile *type*:
//   0-8   Characters 1-9     9-17  Dots 1-9     18-26 Bamboo 1-9
//   27-30 Winds E S W N      31-33 Dragons Red, Green, White
//   34-37 Seasons 春夏秋冬    38-41 Flowers 梅蘭菊竹   (one of each; bonus tiles)
// Ids 0..135 are four copies of each suit/honor type (type = id >> 2);
// ids 136..143 are the eight flowers.
//
// Hands are 16 tiles; a win is 5 sets + 1 pair (17 tiles). Flowers are set
// aside and replaced from the back of the wall. The last 16 tiles are never
// drawn; reaching them ends the hand in a draw.
//
// All state is a plain JSON-serialisable `table` object mutated in place.

const DEAD_WALL = 16;
const WIND_NAMES = ['East', 'South', 'West', 'North'];
const WIND_CH = ['東', '南', '西', '北'];
const DRAGON_NAMES = ['Red Dragon', 'Green Dragon', 'White Dragon'];
const SUIT_NAMES = ['Characters', 'Dots', 'Bamboo'];
const FLOWER_NAMES = ['Spring', 'Summer', 'Autumn', 'Winter', 'Plum', 'Orchid', 'Chrysanthemum', 'Bamboo'];

const type = id => (id < 136 ? id >> 2 : 34 + (id - 136));
const isFlowerId = id => id >= 136;
const suitOf = t => (t < 27 ? Math.floor(t / 9) : 3);
const next = s => (s + 1) % 4;

function typeName(t) {
  if (t < 27) return `${(t % 9) + 1} ${SUIT_NAMES[suitOf(t)]}`;
  if (t < 31) return `${WIND_NAMES[t - 27]} Wind`;
  if (t < 34) return DRAGON_NAMES[t - 31];
  return FLOWER_NAMES[t - 34];
}

function counts(ids) {
  const c = new Array(34).fill(0);
  for (const id of ids) { const t = type(id); if (t < 34) c[t]++; }
  return c;
}

// Unbiased random integer in 0..n-1 (n <= 256) from the platform's secure generator.
function randomInt(n) {
  const limit = 256 - (256 % n);
  const buf = new Uint8Array(1);
  do globalThis.crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % n;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ── Hand decomposition ──────────────────────────────────────────────────────

function findSets(c, need, acc, out) {
  const i = c.findIndex(x => x > 0);
  if (i < 0) { if (need === 0) out.push(acc.slice()); return; }
  if (need === 0) return;
  if (c[i] >= 3) {
    c[i] -= 3; acc.push({ kind: 'pung', tile: i });
    findSets(c, need - 1, acc, out);
    acc.pop(); c[i] += 3;
  }
  if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
    c[i]--; c[i + 1]--; c[i + 2]--; acc.push({ kind: 'chow', tile: i });
    findSets(c, need - 1, acc, out);
    acc.pop(); c[i]++; c[i + 1]++; c[i + 2]++;
  }
}

function standardDecomps(c, need) {
  const out = [];
  for (let p = 0; p < 34; p++) {
    if (c[p] < 2) continue;
    c[p] -= 2;
    const res = [];
    findSets(c, need, [], res);
    for (const sets of res) out.push({ pair: p, sets });
    c[p] += 2;
  }
  return out;
}

// Fast yes/no: can these counts be split into `need` sets (+ a pair when withPair)?
function setsOnly(c, need) {
  const i = c.findIndex(x => x > 0);
  if (i < 0) return need === 0;
  if (need === 0) return false;
  if (c[i] >= 3) {
    c[i] -= 3; const ok = setsOnly(c, need - 1); c[i] += 3;
    if (ok) return true;
  }
  if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
    c[i]--; c[i + 1]--; c[i + 2]--;
    const ok = setsOnly(c, need - 1);
    c[i]++; c[i + 1]++; c[i + 2]++;
    if (ok) return true;
  }
  return false;
}

function isComplete(c, need) {
  let total = 0;
  for (const x of c) total += x;
  if (total !== need * 3 + 2) return false;
  for (let p = 0; p < 34; p++) {
    if (c[p] < 2) continue;
    c[p] -= 2;
    const ok = setsOnly(c, need);
    c[p] += 2;
    if (ok) return true;
  }
  return false;
}

// Tile types that would complete a hand of 3*need+1 tiles.
function waitsOf(c, need) {
  const out = [];
  for (let t = 0; t < 34; t++) {
    if (c[t] >= 4) continue;
    c[t]++;
    if (isComplete(c, need)) out.push(t);
    c[t]--;
  }
  return out;
}

// ── Scoring (tai 台) ────────────────────────────────────────────────────────

function scoreDecomp(d, melds, flowers, ctx, waitCount, allTypes) {
  const items = [];
  const exposed = melds.filter(m => !m.concealed);
  const concealedHand = exposed.length === 0;

  if (ctx.heavenly) items.push(['Heavenly Hand 天胡', 16]);
  else if (ctx.earthly) items.push(['Earthly Hand 地胡', 16]);
  else if (ctx.selfDrawn && concealedHand) items.push(['Concealed Self-Draw 門清自摸', 3]);
  else {
    if (ctx.selfDrawn) items.push(['Self-Drawn 自摸', 1]);
    if (concealedHand) items.push(['Concealed Hand 門清', 1]);
  }

  const handSets = d.sets.map(s => ({ ...s, concealed: true }));
  // On a discard win, the pung the discard completed counts as exposed —
  // unless the winning tile can be read as part of a chow or the pair instead.
  if (!ctx.selfDrawn && d.pair !== ctx.winType &&
      !handSets.some(s => s.kind === 'chow' && ctx.winType >= s.tile && ctx.winType <= s.tile + 2)) {
    const p = handSets.find(s => s.kind === 'pung' && s.tile === ctx.winType);
    if (p) p.concealed = false;
  }
  const sets = melds.map(m => ({ kind: m.kind === 'chow' ? 'chow' : 'pung', tile: m.tile, concealed: !!m.concealed }))
    .concat(handSets);
  const pungs = sets.filter(s => s.kind === 'pung');
  const chows = sets.filter(s => s.kind === 'chow');
  const hasHonor = allTypes.some(t => t >= 27);

  if (chows.length === 5 && !hasHonor && flowers.length === 0 && !ctx.selfDrawn && waitCount > 1) {
    items.push(['All Chows 平胡', 2]);
  }
  if (exposed.length === 5 && !ctx.selfDrawn) items.push(['All From Others 全求人', 2]);
  else if (waitCount === 1) items.push(['Single Wait 獨聽', 1]);

  if (pungs.length === 5) items.push(['All Pungs 碰碰胡', 4]);

  const suits = new Set(allTypes.map(suitOf));
  const honors = suits.delete(3);
  if (suits.size === 0) items.push(['All Honors 字一色', 16]);
  else if (suits.size === 1) items.push(honors ? ['Half Flush 混一色', 4] : ['Full Flush 清一色', 8]);

  const cp = pungs.filter(s => s.concealed).length;
  if (cp >= 5) items.push(['Five Concealed Pungs 五暗刻', 8]);
  else if (cp === 4) items.push(['Four Concealed Pungs 四暗刻', 5]);
  else if (cp === 3) items.push(['Three Concealed Pungs 三暗刻', 2]);

  const dragonPungs = pungs.filter(s => s.tile >= 31).map(s => s.tile);
  if (dragonPungs.length === 3) items.push(['Big Three Dragons 大三元', 8]);
  else if (dragonPungs.length === 2 && d.pair >= 31) items.push(['Small Three Dragons 小三元', 4]);
  else for (const t of dragonPungs) items.push([`${DRAGON_NAMES[t - 31]} Pung`, 1]);

  const windPungs = pungs.filter(s => s.tile >= 27 && s.tile <= 30).map(s => s.tile);
  if (windPungs.length === 4) items.push(['Big Four Winds 大四喜', 16]);
  else if (windPungs.length === 3 && d.pair >= 27 && d.pair <= 30) items.push(['Small Four Winds 小四喜', 8]);
  else {
    if (windPungs.includes(27 + ctx.seatWind)) items.push([`Seat Wind ${WIND_CH[ctx.seatWind]}`, 1]);
    if (windPungs.includes(27 + ctx.roundWind)) items.push([`Round Wind ${WIND_CH[ctx.roundWind]}`, 1]);
  }

  const ftypes = flowers.map(type);
  if (ftypes.length === 8) items.push(['All Eight Flowers 八仙過海', 8]);
  else {
    for (const [base, label] of [[34, 'Four Seasons 春夏秋冬'], [38, 'Four Flowers 梅蘭菊竹']]) {
      const group = [0, 1, 2, 3].filter(k => ftypes.includes(base + k));
      if (group.length === 4) items.push([label, 2]);
      else if (group.includes(ctx.seatWind)) items.push([`Own Flower ${typeName(base + ctx.seatWind)}`, 1]);
    }
  }

  if (ctx.lastTile) items.push(ctx.selfDrawn ? ['Last Tile 海底撈月', 1] : ['Last Discard 河底撈魚', 1]);
  if (ctx.replacement && ctx.selfDrawn) items.push(['Win on Replacement 槓上開花', 1]);
  if (ctx.robKong) items.push(['Robbing the Kong 搶槓', 1]);

  return { items, tai: items.reduce((s, [, n]) => s + n, 0) };
}

function analyzeWin(tiles, melds, flowers, ctx) {
  const c = counts(tiles);
  const need = 5 - melds.length;
  if (tiles.length !== need * 3 + 2) return null;
  const decomps = standardDecomps(c, need);
  if (!decomps.length) return null;
  const before = c.slice();
  before[ctx.winType]--;
  const waitCount = waitsOf(before, need).length;
  const allTypes = tiles.map(type).concat(melds.map(m => m.tile));
  let best = null;
  for (const d of decomps) {
    const r = scoreDecomp(d, melds, flowers, ctx, waitCount, allTypes);
    if (!best || r.tai > best.tai) best = r;
  }
  return best;
}

// ── Table / hand lifecycle ──────────────────────────────────────────────────

const BOT_NAMES = ['Auntie Mei', 'Uncle Wen', 'Grandma Lin', 'Cousin Jun'];

function newTable() {
  return {
    v: 3,
    seats: [null, null, null, null], // {kind:'human',name,token,score} | {kind:'bot',name,level,score,was?: the person it plays for}
    settings: { base: 3, taiValue: 1, botSpeed: 'normal', practiceSecs: 4 },
    dealer: 0,
    streak: 0,        // consecutive dealer wins/draws (連莊)
    dealerTurns: 0,   // times the deal has passed; round wind = floor(/4)
    handNumber: 0,
    hand: null,
    history: [],
  };
}

const seatWindOf = (h, seat) => (seat - h.dealer + 4) % 4;

function pname(table, seat) {
  const s = table.seats[seat];
  return s ? s.name : `Seat ${seat + 1}`;
}

function log(h, seat, kind, text) {
  h.seq = (h.seq || 0) + 1;
  h.log.push({ n: h.seq, seat, kind, text });
  if (h.log.length > 80) h.log.shift();
}

function startHand(table) {
  const wall = shuffle([...Array(144).keys()]);
  const d = table.dealer;
  const h = {
    number: table.handNumber + 1,
    dealer: d,
    roundWind: Math.floor(table.dealerTurns / 4) % 4,
    streak: table.streak,
    wall,
    hands: [[], [], [], []],
    melds: [[], [], [], []],
    flowers: [[], [], [], []],
    discards: [[], [], [], []],
    turn: d,
    phase: 'discard',
    lastDraw: null,
    drawnFrom: 'deal',
    lastDiscard: null,
    claim: null,
    discardCount: 0,
    claimsMade: 0,
    drawsBy: [0, 0, 0, 0],
    result: null,
    log: [],
    seq: 0,
  };
  table.hand = h;
  table.handNumber++;
  for (let r = 0; r < 16; r++) for (let k = 0; k < 4; k++) h.hands[(d + k) % 4].push(wall.shift());
  const extra = wall.shift();
  h.hands[d].push(extra);
  h.lastDraw = extra;
  log(h, null, 'info', `Hand ${h.number} · ${WIND_NAMES[h.roundWind]} round · ${pname(table, d)} deals${h.streak ? ` (streak ${h.streak})` : ''}`);
  // Flower replacement, starting with the dealer, until nobody holds one.
  let again = true;
  while (again) {
    again = false;
    for (let k = 0; k < 4; k++) {
      const s = (d + k) % 4;
      let idx;
      while ((idx = h.hands[s].findIndex(isFlowerId)) >= 0) {
        const f = h.hands[s].splice(idx, 1)[0];
        h.flowers[s].push(f);
        const rep = wall.pop();
        h.hands[s].push(rep);
        if (s === d) h.lastDraw = rep;
        if (isFlowerId(rep)) again = true;
      }
    }
  }
  for (let s = 0; s < 4; s++) {
    if (h.flowers[s].length) log(h, s, 'flower', `${pname(table, s)} reveals ${h.flowers[s].length} flower${h.flowers[s].length > 1 ? 's' : ''}`);
  }
}

function draw(table, seat, fromBack) {
  const h = table.hand;
  let src = fromBack ? 'kong' : 'wall';
  for (;;) {
    if (h.wall.length <= DEAD_WALL) { endInDraw(table); return false; }
    const id = fromBack ? h.wall.pop() : h.wall.shift();
    if (isFlowerId(id)) {
      h.flowers[seat].push(id);
      log(h, seat, 'flower', `${pname(table, seat)} draws a flower (${typeName(type(id))})`);
      fromBack = true;
      src = 'flower';
      continue;
    }
    h.hands[seat].push(id);
    h.lastDraw = id;
    h.drawnFrom = src;
    h.turn = seat;
    h.phase = 'discard';
    h.drawsBy[seat]++;
    return true;
  }
}

function endInDraw(table) {
  const h = table.hand;
  h.phase = 'over';
  h.claim = null;
  h.lastDraw = null;
  h.result = { draw: true };
  table.streak++;
  log(h, null, 'info', 'The wall is exhausted — draw. The dealer stays.');
  table.history.push({ hand: h.number, draw: true });
  if (table.history.length > 100) table.history.shift();
}

function finishWin(table, seat, tiles, ctx, winTile, from) {
  const h = table.hand;
  const res = analyzeWin(tiles, h.melds[seat], h.flowers[seat], ctx);
  const { base, taiValue } = table.settings;
  const payers = from === null ? [0, 1, 2, 3].filter(s => s !== seat) : [from];
  const dealerTai = 1 + 2 * h.streak;
  const payments = payers.map(p => {
    const extra = (seat === h.dealer || p === h.dealer) ? dealerTai : 0;
    const tai = res.tai + extra;
    return { seat: p, tai, dealerTai: extra, amount: base + tai * taiValue };
  });
  const total = payments.reduce((s, p) => s + p.amount, 0);
  for (const p of payments) table.seats[p.seat].score -= p.amount;
  table.seats[seat].score += total;

  h.hands[seat] = tiles;
  h.phase = 'over';
  h.claim = null;
  h.lastDraw = ctx.selfDrawn ? winTile : null;
  h.result = {
    winner: seat, from, selfDrawn: ctx.selfDrawn, winTile,
    tai: res.tai, items: res.items, dealerTai, payments, total,
    winnerIsDealer: seat === h.dealer,
  };
  log(h, seat, 'win', `${pname(table, seat)} wins${ctx.selfDrawn ? ' by self-draw' : ` on ${pname(table, from)}'s tile`} — ${res.tai} tai`);
  table.history.push({ hand: h.number, winner: seat, from, tai: res.tai, total });
  if (table.history.length > 100) table.history.shift();
  if (seat === h.dealer) table.streak++;
  else { table.dealer = next(table.dealer); table.streak = 0; table.dealerTurns++; }
}

function chowStarts(c, t) {
  if (t >= 27) return [];
  const out = [];
  for (let start = t - 2; start <= t; start++) {
    if (start < 0 || suitOf(start) !== suitOf(t) || start % 9 > 6) continue;
    const need = [start, start + 1, start + 2].filter(x => x !== t);
    if (need.every(x => c[x] > 0)) out.push(start);
  }
  return out;
}

function pendingSeats(h) {
  if (!h.claim) return [];
  return Object.keys(h.claim.options).map(Number).filter(s => !h.claim.responses[s]);
}

function openClaim(table, from, id, kind) {
  const h = table.hand;
  const t = type(id);
  const options = {};
  for (let k = 1; k <= 3; k++) {
    const s = (from + k) % 4;
    const c = counts(h.hands[s]);
    const need = 5 - h.melds[s].length;
    const o = {};
    c[t]++;
    if (isComplete(c, need)) o.ron = true;
    c[t]--;
    if (kind === 'discard') {
      if (c[t] >= 2) o.pung = true;
      if (c[t] >= 3 && h.wall.length > DEAD_WALL) o.claimKong = true;
      if (k === 1) { const st = chowStarts(c, t); if (st.length) o.chows = st; }
    }
    if (Object.keys(o).length) options[s] = o;
  }
  // Humans practising board awareness (claim prompts off) get a window on every
  // discard, claimable or not, so the pause itself never gives the answer away.
  const practice = kind === 'discard'
    ? [1, 2, 3].map(k => (from + k) % 4).filter(s => table.seats[s] && table.seats[s].kind === 'human' && table.seats[s].practice)
    : [];
  for (const s of practice) if (!options[s]) options[s] = {};
  if (!Object.keys(options).length) {
    if (kind === 'discard') draw(table, next(from), false);
    else draw(table, from, true);
    return;
  }
  h.claim = { id, from, kind, options, responses: {}, practice, holding: {} };
  h.phase = 'claim';
  h.turn = from;
}

const PRIO = { ron: 3, pung: 2, claimKong: 2, chow: 1, pass: 0 };
const maxPrio = o => (o.ron ? 3 : (o.pung || o.claimKong) ? 2 : o.chows ? 1 : 0);

function tryResolve(table) {
  const h = table.hand;
  const cl = h.claim;
  const dist = s => (s - cl.from + 4) % 4;
  let best = null;
  for (const [k, r] of Object.entries(cl.responses)) {
    const s = Number(k);
    const p = PRIO[r.type];
    if (p === 0) continue;
    if (!best || p > best.p || (p === best.p && dist(s) < dist(best.s))) best = { s, r, p };
  }
  for (const s of pendingSeats(h)) {
    if (cl.practice && cl.practice.includes(s)) return;
    const mp = maxPrio(cl.options[s]);
    const bp = best ? best.p : 0;
    if (mp > bp || (mp === bp && mp > 0 && dist(s) < dist(best.s))) return; // still waiting on someone who could outrank
  }
  h.claim = null;
  if (!best) {
    if (cl.kind === 'discard') draw(table, next(cl.from), false);
    else draw(table, cl.from, true);
    return;
  }
  executeClaim(table, best.s, best.r, cl);
}

function takeTypes(hand, types) {
  const taken = [];
  for (const t of types) {
    const idx = hand.findIndex(id => type(id) === t);
    if (idx < 0) throw new Error('Tile not in hand');
    taken.push(hand.splice(idx, 1)[0]);
  }
  return taken;
}

function takeDiscard(h, id, from) {
  const pile = h.discards[from];
  if (pile[pile.length - 1] === id) pile.pop();
  h.lastDiscard = null;
}

function winCtx(table, seat, extra) {
  const h = table.hand;
  return {
    seatWind: seatWindOf(h, seat),
    roundWind: h.roundWind,
    selfDrawn: false,
    replacement: false,
    robKong: false,
    heavenly: false,
    earthly: false,
    lastTile: h.wall.length <= DEAD_WALL,
    ...extra,
  };
}

function executeClaim(table, seat, r, cl) {
  const h = table.hand;
  const hand = h.hands[seat];
  const t = type(cl.id);
  const me = pname(table, seat);
  if (r.type === 'ron') {
    if (cl.kind === 'discard') {
      takeDiscard(h, cl.id, cl.from);
      finishWin(table, seat, hand.concat(cl.id), winCtx(table, seat, { winType: t }), cl.id, cl.from);
    } else {
      const meld = h.melds[cl.from].find(m => m.kind === 'kong' && m.tiles.includes(cl.id));
      meld.kind = 'pung';
      meld.tiles = meld.tiles.filter(x => x !== cl.id);
      finishWin(table, seat, hand.concat(cl.id), winCtx(table, seat, { winType: t, robKong: true }), cl.id, cl.from);
    }
    return;
  }
  takeDiscard(h, cl.id, cl.from);
  h.claimsMade++;
  if (r.type === 'pung' || r.type === 'claimKong') {
    const kong = r.type === 'claimKong';
    const tiles = takeTypes(hand, new Array(kong ? 3 : 2).fill(t)).concat(cl.id);
    h.melds[seat].push({ kind: kong ? 'kong' : 'pung', tile: t, tiles, concealed: false, from: cl.from, claimed: cl.id });
    log(h, seat, kong ? 'kong' : 'pung', `${me} ${kong ? 'kongs' : 'pungs'} ${typeName(t)}`);
    if (kong) { draw(table, seat, true); return; }
  } else {
    const start = r.start;
    const others = [start, start + 1, start + 2].filter(x => x !== t);
    const tiles = takeTypes(hand, others).concat(cl.id).sort((a, b) => type(a) - type(b));
    h.melds[seat].push({ kind: 'chow', tile: start, tiles, concealed: false, from: cl.from, claimed: cl.id });
    log(h, seat, 'chow', `${me} chows ${typeName(start)}–${(start % 9) + 3}`);
  }
  h.turn = seat;
  h.phase = 'discard';
  h.drawnFrom = 'claim';
  h.lastDraw = null;
}

// What can `seat` do right now?
function available(table, seat) {
  const h = table.hand;
  const a = {};
  if (!h || seat === null || seat === undefined) return a;
  if (h.phase === 'over') { if (table.seats[seat]?.kind === 'human') a.nextHand = true; return a; }

  if (h.phase === 'discard' && h.turn === seat) {
    const hand = h.hands[seat];
    const c = counts(hand);
    const need = 5 - h.melds[seat].length;
    a.discard = true;
    if (['wall', 'kong', 'flower', 'deal'].includes(h.drawnFrom) && isComplete(c, need)) a.tsumo = true;
    if (h.wall.length > DEAD_WALL) {
      const kongs = [];
      for (let t = 0; t < 34; t++) if (c[t] === 4) kongs.push({ tile: t, kind: 'concealed' });
      for (const m of h.melds[seat]) if (m.kind === 'pung' && c[m.tile] >= 1) kongs.push({ tile: m.tile, kind: 'added' });
      if (kongs.length) a.kongs = kongs;
    }
  }

  if (h.phase === 'claim' && pendingSeats(h).includes(seat)) {
    Object.assign(a, h.claim.options[seat], { pass: true });
    if (h.claim.practice && h.claim.practice.includes(seat)) {
      a.practiceClaim = true;
      a.holding = !!h.claim.holding[seat];
    }
  }
  return a;
}

function act(table, seat, body) {
  const h = table.hand;
  if (!h) throw new Error('No hand in progress');
  const a = available(table, seat);
  const fail = msg => { throw new Error(msg); };
  const hand = h.hands[seat];
  const me = pname(table, seat);

  if (body.type === 'hold') {
    if (!a.practiceClaim) fail('Nothing to hold');
    h.claim.holding[seat] = true;
    return;
  }

  if (h.phase === 'claim' && ['ron', 'pung', 'claimKong', 'chow', 'pass'].includes(body.type)) {
    if (!a.pass) fail('Nothing to respond to');
    if (body.type !== 'pass' && !a[body.type === 'chow' ? 'chows' : body.type]) fail('You cannot do that');
    const r = { type: body.type };
    if (body.type === 'chow') {
      r.start = Number(body.start);
      if (!a.chows.includes(r.start)) fail('Cannot chow that');
    }
    h.claim.responses[seat] = r;
    tryResolve(table);
    return;
  }

  switch (body.type) {
    case 'discard': {
      if (!a.discard) fail('Not your turn to discard');
      const id = Number(body.tile);
      const idx = hand.indexOf(id);
      if (idx < 0) fail('Tile not in hand');
      hand.splice(idx, 1);
      h.discards[seat].push(id);
      h.lastDiscard = { id, by: seat };
      h.lastDraw = null;
      h.drawnFrom = null;
      h.discardCount++;
      openClaim(table, seat, id, 'discard');
      return;
    }
    case 'tsumo': {
      if (!a.tsumo) fail('Cannot declare a win');
      const ctx = winCtx(table, seat, {
        winType: type(h.lastDraw),
        selfDrawn: true,
        replacement: h.drawnFrom === 'kong' || h.drawnFrom === 'flower',
        heavenly: seat === h.dealer && h.drawnFrom === 'deal',
        earthly: seat !== h.dealer && h.drawnFrom === 'wall' && h.drawsBy[seat] === 1 && h.claimsMade === 0,
      });
      finishWin(table, seat, hand.slice(), ctx, h.lastDraw, null);
      return;
    }
    case 'kong': {
      const t = Number(body.tile);
      const opt = (a.kongs || []).find(k => k.tile === t);
      if (!opt) fail('Cannot kong that tile');
      if (opt.kind === 'concealed') {
        const tiles = takeTypes(hand, [t, t, t, t]);
        h.melds[seat].push({ kind: 'kong', tile: t, tiles, concealed: true });
        log(h, seat, 'kong', `${me} declares a concealed kong`);
        draw(table, seat, true);
        return;
      }
      const [id] = takeTypes(hand, [t]);
      const meld = h.melds[seat].find(m => m.kind === 'pung' && m.tile === t);
      meld.kind = 'kong';
      meld.tiles.push(id);
      h.lastDraw = null;
      log(h, seat, 'kong', `${me} extends a kong of ${typeName(t)}`);
      openClaim(table, seat, id, 'robKong');
      return;
    }
    case 'nextHand': {
      if (!a.nextHand) fail('Hand still in progress');
      startHand(table);
      return;
    }
    default:
      fail('Unknown action');
  }
}

// Ready-hand hints for a human: which discards leave you waiting, and on what.
function hintsFor(h, seat) {
  const c = counts(h.hands[seat]);
  const need = 5 - h.melds[seat].length;
  const n = h.hands[seat].length;
  if (n === need * 3 + 2) {
    const out = {};
    for (let t = 0; t < 34; t++) {
      if (!c[t]) continue;
      c[t]--;
      const w = waitsOf(c, need);
      c[t]++;
      if (w.length) out[t] = w;
    }
    return { discardWaits: out };
  }
  if (n === need * 3 + 1) return { waits: waitsOf(c, need) };
  return {};
}

// What `seat` is allowed to see (seat may be null for a spectator).
// claim.waitingOn only ever lists the viewer: naming anyone else would reveal
// that they can use the discard.
function viewFor(table, seat) {
  const h = table.hand;
  const v = {
    you: seat,
    seats: table.seats.map(s => (s ? { kind: s.kind, name: s.name, level: s.level, score: s.score, practice: !!s.practice, playingFor: s.was ? s.was.name : null } : null)),
    settings: table.settings,
    dealer: table.dealer,
    streak: table.streak,
    roundWind: Math.floor(table.dealerTurns / 4) % 4,
    handNumber: table.handNumber,
    history: table.history.slice(-30),
    actions: available(table, seat),
    hand: null,
  };
  if (!h) return v;
  const over = h.phase === 'over';
  const mine = seat !== null && seat !== undefined;
  v.hand = {
    number: h.number,
    dealer: h.dealer,
    roundWind: h.roundWind,
    streak: h.streak,
    seatWinds: [0, 1, 2, 3].map(s => seatWindOf(h, s)),
    wallCount: Math.max(0, h.wall.length - DEAD_WALL),
    turn: h.turn,
    phase: h.phase,
    discards: h.discards,
    flowers: h.flowers,
    lastDiscard: h.lastDiscard,
    claim: h.claim ? { id: h.claim.id, from: h.claim.from, kind: h.claim.kind, waitingOn: pendingSeats(h).filter(s => s === seat), deadline: h.claim.deadline || null } : null,
    result: h.result,
    log: h.log.slice(-40),
    handCounts: h.hands.map(x => x.length),
    melds: h.melds.map((ms, s) => ms.map(m => (m.concealed && s !== seat && !over
      ? { kind: 'kong', concealed: true, hidden: true, tiles: [] }
      : m))),
    myTiles: mine ? h.hands[seat] : [],
    lastDraw: (mine && h.turn === seat && h.phase === 'discard') || (over && h.result && h.result.selfDrawn) ? h.lastDraw : null,
    revealed: over ? h.hands : null,
    hints: mine && !over ? hintsFor(h, seat) : null,
  };
  return v;
}

module.exports = {
  DEAD_WALL, WIND_NAMES, BOT_NAMES,
  type, typeName, counts, isComplete, waitsOf, analyzeWin, chowStarts, pendingSeats,
  newTable, startHand, available, act, viewFor, seatWindOf,
};
