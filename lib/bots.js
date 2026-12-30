'use strict';
// Computer players. Three levels:
//   easy   — chases the nearest-to-ready hand only loosely, often discards at
//            random, claims on a whim, never defends.
//   normal — tile-efficient: minimises shanten (tiles away from ready), usually
//            breaks ties by how many tiles would improve the hand. Claims only
//            when it actually brings the hand closer.
//   hard   — always efficient, counts only tiles still unseen, looks two draws
//            ahead, values dragon/wind pairs, and turns defensive when an
//            opponent has enough exposed sets to be close to winning.

const E = require('./engine');

// Tuning knobs for the hard bot (exported so simulations can compare variants).
const HARD = { defense: true, keepClosed: false, unseen: true, honorValue: true };

// ── Shanten ─────────────────────────────────────────────────────────────────
// For a hand needing `need` sets + a pair: shanten = 2*need - 2*sets - partials - pair
// (partials capped at need - sets). -1 means complete.

const groupMemo = new Map();

function groupOpts(arr, seq) {
  const key = (seq ? 's' : 'h') + arr.join('');
  const hit = groupMemo.get(key);
  if (hit) return hit;
  const found = new Set();
  const c = arr.slice();
  const n = c.length;
  (function rec(i, m, t, p) {
    while (i < n && c[i] === 0) i++;
    if (i === n) { found.add(m * 100 + t * 10 + p); return; }
    if (c[i] >= 3) { c[i] -= 3; rec(i, m + 1, t, p); c[i] += 3; }
    if (seq && i <= n - 3 && c[i + 1] && c[i + 2]) { c[i]--; c[i + 1]--; c[i + 2]--; rec(i, m + 1, t, p); c[i]++; c[i + 1]++; c[i + 2]++; }
    if (c[i] >= 2) {
      c[i] -= 2;
      if (!p) rec(i, m, t, 1);
      rec(i, m, t + 1, p);
      c[i] += 2;
    }
    if (seq && i <= n - 2 && c[i + 1]) { c[i]--; c[i + 1]--; rec(i, m, t + 1, p); c[i]++; c[i + 1]++; }
    if (seq && i <= n - 3 && c[i + 2]) { c[i]--; c[i + 2]--; rec(i, m, t + 1, p); c[i]++; c[i + 2]++; }
    c[i]--; rec(i, m, t, p); c[i]++;
  })(0, 0, 0, 0);
  const opts = prune([...found].map(k => [Math.floor(k / 100), Math.floor(k / 10) % 10, k % 10]));
  if (groupMemo.size > 50000) groupMemo.clear();
  groupMemo.set(key, opts);
  return opts;
}

function prune(list) {
  return list.filter((a, i) => !list.some((b, j) => j !== i &&
    b[0] >= a[0] && b[1] >= a[1] && b[2] >= a[2] &&
    (b[0] > a[0] || b[1] > a[1] || b[2] > a[2] || j < i)));
}

function merge(A, B) {
  const out = [];
  for (const a of A) for (const b of B) {
    const p = a[2] + b[2];
    if (p > 1) continue;
    out.push([a[0] + b[0], Math.min(a[1] + b[1], 9), p]);
  }
  return prune(out);
}

const shantenMemo = new Map();
function shanten(c, need) {
  const key = need + ':' + c.join('');
  const hit = shantenMemo.get(key);
  if (hit !== undefined) return hit;
  let combos = groupOpts(c.slice(0, 9), true);
  combos = merge(combos, groupOpts(c.slice(9, 18), true));
  combos = merge(combos, groupOpts(c.slice(18, 27), true));
  combos = merge(combos, groupOpts(c.slice(27, 34), false));
  let best = 99;
  for (const [m0, t0, p] of combos) {
    const m = Math.min(m0, need);
    const t = Math.min(t0, need - m);
    const s = 2 * need - 2 * m - t - p;
    if (s < best) best = s;
  }
  if (shantenMemo.size > 100000) shantenMemo.clear();
  shantenMemo.set(key, best);
  return best;
}

// ── Table reading helpers ───────────────────────────────────────────────────

function visibleCounts(h, seat) {
  const v = new Array(34).fill(0);
  const add = id => { const t = E.type(id); if (t < 34) v[t]++; };
  h.discards.forEach(p => p.forEach(add));
  h.melds.forEach((ms, s) => ms.forEach(m => { if (!m.concealed || s === seat) m.tiles.forEach(add); }));
  h.hands[seat].forEach(add);
  return v;
}

function ukeire(c, need, s, visible) {
  let n = 0;
  for (let t = 0; t < 34; t++) {
    const left = 4 - visible[t];
    if (left <= 0 || c[t] >= 4) continue;
    c[t]++;
    if (shanten(c, need) < s) n += left;
    c[t]--;
  }
  return n;
}

function valuableHonor(h, seat, t) {
  return t >= 31 || t === 27 + E.seatWindOf(h, seat) || t === 27 + h.roundWind;
}

function bestDiscardShanten(c, need) {
  let best = 99;
  for (let t = 0; t < 34; t++) {
    if (!c[t]) continue;
    c[t]--;
    const s = shanten(c, need);
    c[t]++;
    if (s < best) best = s;
  }
  return best;
}

const pick = arr => arr[Math.floor(Math.random() * arr.length)];

// ── Decisions ───────────────────────────────────────────────────────────────

function decideTurn(table, seat) {
  const h = table.hand;
  const level = table.seats[seat].level || 'normal';
  const a = E.available(table, seat);
  if (a.tsumo) return { type: 'tsumo' };

  const hand = h.hands[seat];
  const c = E.counts(hand);
  const need = 5 - h.melds[seat].length;

  if (a.kongs) {
    for (const k of a.kongs) {
      if (level === 'easy') return { type: 'kong', tile: k.tile };
      const c2 = c.slice();
      if (k.kind === 'concealed') {
        c2[k.tile] -= 4;
        if (shanten(c2, need - 1) <= shanten(c, need)) return { type: 'kong', tile: k.tile };
      } else {
        c2[k.tile] -= 1;
        if (shanten(c2, need) <= bestDiscardShanten(c, need)) return { type: 'kong', tile: k.tile };
      }
    }
  }

  const tileFor = t => {
    // Prefer discarding a copy that isn't the freshly drawn tile (looks natural; no info either way).
    const ids = hand.filter(id => E.type(id) === t);
    return ids.find(id => id !== h.lastDraw) ?? ids[0];
  };

  if (level === 'easy' && Math.random() < 0.3) return { type: 'discard', tile: pick(hand) };

  const visible = level === 'hard' && HARD.unseen ? visibleCounts(h, seat) : c.slice();
  const cands = [];
  for (let t = 0; t < 34; t++) {
    if (!c[t]) continue;
    c[t]--;
    const s = shanten(c, need);
    const u = level === 'easy' ? 0 : ukeire(c, need, s, visible);
    c[t]++;
    cands.push({ t, s, u });
  }
  const bestS = Math.min(...cands.map(x => x.s));

  if (level === 'easy') return { type: 'discard', tile: tileFor(pick(cands.filter(x => x.s === bestS)).t) };

  if (level !== 'hard') {
    // Normal plays efficiently but not perfectly: now and then it ignores tile acceptance.
    if (Math.random() < 0.2) return { type: 'discard', tile: tileFor(pick(cands.filter(x => x.s === bestS)).t) };
    cands.sort((x, y) => x.s - y.s || y.u - x.u);
    return { type: 'discard', tile: tileFor(cands[0].t) };
  }

  // Hard: defensive weighting when someone looks ready, then a two-step look-ahead.
  const mySh = shanten(c, need);
  const threats = HARD.defense ? dangerSeats(h, seat) : [];
  const defend = threats.length > 0 && mySh >= 2;
  const recentTypes = new Set(h.discards.flatMap(p => p.slice(-2)).map(E.type));
  const safety = t => {
    let sc = 0;
    for (const th of threats) if (h.discards[th].some(id => E.type(id) === t)) sc += 3;
    if (recentTypes.has(t)) sc += 1.5;
    if (visible[t] >= 3) sc += 3;
    if (t >= 27) sc += visible[t] >= 2 ? 2 : 1;
    else if (t % 9 === 0 || t % 9 === 8) sc += 0.5;
    return sc;
  };
  const honorAdj = x => {
    if (!HARD.honorValue || x.t < 27) return 0;
    if (c[x.t] >= 2 && valuableHonor(h, seat, x.t)) return -4;
    if (c[x.t] === 1 && !valuableHonor(h, seat, x.t)) return 2;
    return 0;
  };
  for (const x of cands) {
    x.v = -x.s * 1000 + x.u * 2 + honorAdj(x);
    if (defend) x.v += safety(x.t) * (mySh >= 3 ? 400 : 150);
  }
  cands.sort((x, y) => y.v - x.v);
  if (!defend && bestS >= 1 && bestS <= 2) {
    // Among the efficient discards, prefer the one whose improving draws lead
    // to the widest follow-up shapes.
    const top = cands.filter(x => x.s === bestS).slice(0, 5);
    for (const x of top) {
      c[x.t]--;
      x.u2 = ukeire2(c, need, x.s, visible);
      c[x.t]++;
    }
    top.sort((x, y) => (y.u2 + y.u * 4 + honorAdj(y) * 10) - (x.u2 + x.u * 4 + honorAdj(x) * 10));
    return { type: 'discard', tile: tileFor(top[0].t) };
  }
  return { type: 'discard', tile: tileFor(cands[0].t) };
}

function ukeire2(c, need, s, visible) {
  let total = 0;
  for (let t = 0; t < 34; t++) {
    const left = 4 - visible[t];
    if (left <= 0 || c[t] >= 4) continue;
    c[t]++;
    const s1 = shanten(c, need);
    if (s1 < s) {
      visible[t]++; // the simulated first draw is no longer available on the second
      let bestU = 0;
      for (let d = 0; d < 34; d++) {
        if (!c[d] || d === t) continue;
        c[d]--;
        if (shanten(c, need) === s1) { const u = ukeire(c, need, s1, visible); if (u > bestU) bestU = u; }
        c[d]++;
      }
      visible[t]--;
      total += left * bestU;
    }
    c[t]--;
  }
  return total;
}

// Seats that plausibly have a ready hand: three or more exposed sets, or late in the wall with two.
function dangerSeats(h, seat) {
  const left = h.wall.length - E.DEAD_WALL;
  return [0, 1, 2, 3].filter(s => {
    if (s === seat) return false;
    const open = h.melds[s].filter(m => !m.concealed).length;
    return open >= 3 || (open >= 2 && left < 16);
  });
}

function decideClaim(table, seat) {
  const h = table.hand;
  const level = table.seats[seat].level || 'normal';
  const a = E.available(table, seat);
  if (a.ron) return { type: 'ron' };
  const t = E.type(h.claim.id);

  if (level === 'easy') {
    if (a.claimKong && Math.random() < 0.5) return { type: 'claimKong' };
    if (a.pung && Math.random() < 0.55) return { type: 'pung' };
    if (a.chows && Math.random() < 0.35) return { type: 'chow', start: pick(a.chows) };
    return { type: 'pass' };
  }

  const c = E.counts(h.hands[seat]);
  const need = 5 - h.melds[seat].length;
  const s0 = shanten(c, need);
  const concealed = h.melds[seat].every(m => m.concealed);

  const opts = [];
  if (a.claimKong) {
    const c2 = c.slice(); c2[t] -= 3;
    const s1 = shanten(c2, need - 1);
    if (s1 <= s0) opts.push({ body: { type: 'claimKong' }, s1, bonus: 2 });
  }
  if (a.pung) {
    const c2 = c.slice(); c2[t] -= 2;
    opts.push({ body: { type: 'pung' }, s1: bestDiscardShanten(c2, need - 1), bonus: valuableHonor(h, seat, t) ? 3 : 1 });
  }
  for (const st of a.chows || []) {
    const c2 = c.slice();
    [st, st + 1, st + 2].filter(x => x !== t).forEach(x => c2[x]--);
    opts.push({ body: { type: 'chow', start: st }, s1: bestDiscardShanten(c2, need - 1), bonus: 0 });
  }
  const good = opts.filter(o => (o.body.type === 'claimKong' ? o.s1 <= s0 : o.s1 < s0));
  if (!good.length) return { type: 'pass' };
  good.sort((x, y) => x.s1 - y.s1 || y.bonus - x.bonus);
  const best = good[0];

  if (level === 'hard' && HARD.keepClosed && concealed && best.body.type !== 'claimKong') {
    // Opening a closed hand gives up 門清 (and 門清自摸). Only worth it when the
    // claim gets us close, or the pung itself scores.
    const scoringPung = best.body.type === 'pung' && valuableHonor(h, seat, t);
    if (!scoringPung && best.s1 > 1) return { type: 'pass' };
  }
  return best.body;
}

module.exports = { shanten, decideTurn, decideClaim, HARD };
