'use strict';
// HTTP + Server-Sent Events layer for the mahjong table.
// One shared four-seat table. Humans hold a random token (kept in the browser)
// that identifies their seat; every view is filtered per seat. Empty seats can
// be filled with computer players, which act on a timer after each change.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const E = require('./engine');
const B = require('./bots');

const SPEEDS = {
  slow:   { turn: 1700, claim: 900 },
  normal: { turn: 950,  claim: 500 },
  fast:   { turn: 420,  claim: 220 },
};
const LEVELS = ['easy', 'normal', 'hard'];

module.exports = function createMahjong(dataDir) {
  const FILE = path.join(dataDir, 'table.json');
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  let table;
  try { table = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { table = null; }
  if (!table || table.v !== 3) table = E.newTable();

  const clients = new Set(); // { res, seat }
  let botTimer = null;

  function save() {
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(table));
    fs.renameSync(tmp, FILE);
  }

  function seatOf(token) {
    if (!token) return null;
    const i = table.seats.findIndex(p => p && p.kind === 'human' && p.token === token);
    return i < 0 ? null : i;
  }

  function view(seat) {
    const v = E.viewFor(table, seat);
    const online = [false, false, false, false];
    for (const c of clients) if (c.seat !== null) online[c.seat] = true;
    v.online = online;
    v.serverNow = Date.now();
    return v;
  }

  function broadcast() {
    for (const c of clients) c.res.write(`data: ${JSON.stringify(view(c.seat))}\n\n`);
  }

  function changed() { schedulePractice(); save(); broadcast(); scheduleBots(); }

  // Auto-pass practising humans whose claim window runs out (unless they tapped the tile).
  let practiceTimer = null;
  function schedulePractice() {
    clearTimeout(practiceTimer);
    practiceTimer = null;
    const h = table.hand;
    if (!h || h.phase !== 'claim' || !h.claim.practice || !h.claim.practice.length) return;
    const cl = h.claim;
    const waiting = () => E.pendingSeats(h).filter(s => cl.practice.includes(s) && !cl.holding[s]);
    if (!waiting().length) return;
    if (!cl.deadline) cl.deadline = Date.now() + (table.settings.practiceSecs || 4) * 1000;
    practiceTimer = setTimeout(() => {
      practiceTimer = null;
      if (table.hand !== h || h.claim !== cl) return;
      try {
        for (const s of waiting()) { if (h.claim !== cl) break; E.act(table, s, { type: 'pass' }); }
        rush = true;
      } catch (err) { console.error('[mahjong] practice auto-pass failed:', err); }
      changed();
    }, Math.max(0, cl.deadline - Date.now()));
  }

  const isBot = s => table.seats[s] && table.seats[s].kind === 'bot';

  // After a human discards or passes, bots skip their thinking pause until the
  // next bot turn has been played, so the game moves on right away.
  let rush = false;

  function scheduleBots() {
    clearTimeout(botTimer);
    botTimer = null;
    const h = table.hand;
    if (!h || h.phase === 'over') return;
    const sp = SPEEDS[table.settings.botSpeed] || SPEEDS.normal;
    if (h.phase === 'discard' && isBot(h.turn)) botTimer = setTimeout(runBots, rush ? 0 : sp.turn);
    else if (h.phase === 'claim' && E.pendingSeats(h).some(isBot)) botTimer = setTimeout(runBots, rush ? 0 : sp.claim);
    else if (!(h.phase === 'claim' && E.pendingSeats(h).length)) rush = false; // a human's turn: back to normal pacing
  }

  function runBots() {
    botTimer = null;
    const h = table.hand;
    if (!h) return;
    try {
      if (h.phase === 'discard' && isBot(h.turn)) {
        rush = false;
        E.act(table, h.turn, B.decideTurn(table, h.turn));
      } else if (h.phase === 'claim') {
        const claim = h.claim;
        for (const s of E.pendingSeats(h).filter(isBot)) {
          if (table.hand.claim !== claim) break; // resolved by an earlier response
          E.act(table, s, B.decideClaim(table, s));
        }
      }
    } catch (err) {
      console.error('[mahjong] bot error:', err);
      // Never let a bot wedge the table: fall back to the simplest legal move.
      try {
        if (h.phase === 'discard' && isBot(h.turn)) E.act(table, h.turn, { type: 'discard', tile: h.hands[h.turn][h.hands[h.turn].length - 1] });
        else if (h.phase === 'claim') for (const s of E.pendingSeats(h).filter(isBot)) { if (h.claim) E.act(table, s, { type: 'pass' }); }
      } catch (e2) { console.error('[mahjong] bot fallback failed:', e2); }
    }
    changed();
  }

  function json(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify(data));
  }

  function withBody(req, res, cb) {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e5) req.destroy(); });
    req.on('end', () => {
      let parsed;
      try { parsed = JSON.parse(body || '{}'); } catch { return json(res, 400, { error: 'Invalid JSON' }); }
      try { cb(parsed); } catch (err) { json(res, 400, { error: err.message }); }
    });
  }

  function makeBot(seat, level, score = 0) {
    return { kind: 'bot', name: E.BOT_NAMES[seat], level: LEVELS.includes(level) ? level : 'normal', score };
  }

  // Keep proxies / phones from dropping idle SSE connections.
  setInterval(() => { for (const c of clients) c.res.write(': ping\n\n'); }, 25000).unref();
  if (!table.settings.practiceSecs) table.settings.practiceSecs = 4;
  schedulePractice();
  scheduleBots(); // resume a game in progress after a restart

  return function handle(req, res, pathname, query) {
    if (pathname === '/mahjong/api/events' && req.method === 'GET') {
      const seat = seatOf(query.get('token'));
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 2000\n\n');
      const client = { res, seat };
      clients.add(client);
      broadcast();
      req.on('close', () => { clients.delete(client); broadcast(); });
      return true;
    }

    if (pathname === '/mahjong/api/state' && req.method === 'GET') {
      return json(res, 200, view(seatOf(query.get('token')))), true;
    }

    if (req.method !== 'POST') return null;

    // POST /mahjong/api/join { name, seat? } → { token, seat }
    // Same name reclaims a seat; otherwise take the requested/first open seat,
    // or take over a computer player (keeping its hand and score).
    if (pathname === '/mahjong/api/join') {
      withBody(req, res, body => {
        const name = String(body.name || '').trim().slice(0, 20);
        if (!name) return json(res, 400, { error: 'Enter a name' });
        let seat = table.seats.findIndex(p => p && p.kind === 'human' && p.name.toLowerCase() === name.toLowerCase());
        if (seat < 0) {
          if (body.seat !== undefined && body.seat !== null) {
            seat = Number(body.seat);
            if (!(seat >= 0 && seat < 4)) return json(res, 400, { error: 'Bad seat' });
            if (table.seats[seat] && table.seats[seat].kind === 'human') return json(res, 409, { error: 'That seat is taken' });
          } else {
            seat = table.seats.findIndex(p => !p);
            if (seat < 0) seat = table.seats.findIndex(p => p.kind === 'bot');
            if (seat < 0) return json(res, 409, { error: 'All four seats have players. Join with a seated name, or reset the table.' });
          }
          const prev = table.seats[seat];
          table.seats[seat] = { kind: 'human', name, token: crypto.randomUUID(), score: prev ? prev.score : 0 };
          if (table.hand) table.hand.log.push({ n: ++table.hand.seq, seat, kind: 'info', text: `${name} takes over seat ${seat + 1}` });
        }
        changed();
        json(res, 200, { token: table.seats[seat].token, seat });
      });
      return true;
    }

    if (pathname === '/mahjong/api/reset') {
      table = E.newTable();
      for (const c of clients) c.seat = null;
      changed();
      return json(res, 200, { ok: true }), true;
    }

    // Everything below requires a seated human.
    const authed = cb => withBody(req, res, body => {
      const seat = seatOf(body.token);
      if (seat === null) return json(res, 401, { error: 'You are not seated at this table' });
      cb(body, seat);
    });

    // POST /mahjong/api/seat { token, seat, kind: 'bot'|'open', level }
    if (pathname === '/mahjong/api/seat') {
      authed(body => {
        const s = Number(body.seat);
        if (!(s >= 0 && s < 4)) return json(res, 400, { error: 'Bad seat' });
        const cur = table.seats[s];
        if (cur && cur.kind === 'human') return json(res, 409, { error: 'A person is sitting there' });
        if (body.kind === 'open') {
          if (table.hand) return json(res, 409, { error: 'Seats can only be opened between games' });
          table.seats[s] = null;
        } else {
          table.seats[s] = makeBot(s, body.level, cur ? cur.score : 0);
        }
        changed();
        json(res, 200, { ok: true });
      });
      return true;
    }

    if (pathname === '/mahjong/api/fill') {
      authed((body) => {
        for (let s = 0; s < 4; s++) if (!table.seats[s]) table.seats[s] = makeBot(s, body.level);
        changed();
        json(res, 200, { ok: true });
      });
      return true;
    }

    if (pathname === '/mahjong/api/settings') {
      authed(body => {
        const st = table.settings;
        if (body.base !== undefined) st.base = Math.max(0, Math.min(1000, Math.round(Number(body.base) || 0)));
        if (body.taiValue !== undefined) st.taiValue = Math.max(1, Math.min(1000, Math.round(Number(body.taiValue) || 1)));
        if (body.botSpeed !== undefined && SPEEDS[body.botSpeed]) st.botSpeed = body.botSpeed;
        if (body.practiceSecs !== undefined) st.practiceSecs = Math.max(2, Math.min(10, Math.round(Number(body.practiceSecs) || 4)));
        changed();
        json(res, 200, { ok: true });
      });
      return true;
    }

    // POST /mahjong/api/prefs { token, practice } — claim prompts off/on for this seat
    if (pathname === '/mahjong/api/prefs') {
      authed((body, seat) => {
        table.seats[seat].practice = !!body.practice;
        changed();
        json(res, 200, { ok: true });
      });
      return true;
    }

    // POST /mahjong/api/start — new match: scores to 0, East deals.
    if (pathname === '/mahjong/api/start') {
      authed(() => {
        if (table.seats.some(s => !s)) return json(res, 409, { error: 'Fill all four seats first' });
        for (const s of table.seats) s.score = 0;
        Object.assign(table, { dealer: 0, streak: 0, dealerTurns: 0, handNumber: 0, history: [] });
        E.startHand(table);
        changed();
        json(res, 200, { ok: true });
      });
      return true;
    }

    // POST /mahjong/api/lobby — end the game for everyone, keep the seats.
    if (pathname === '/mahjong/api/lobby') {
      authed(() => {
        table.hand = null;
        changed();
        json(res, 200, { ok: true });
      });
      return true;
    }

    // POST /mahjong/api/leave — mid-game a bot takes over; otherwise the seat opens.
    if (pathname === '/mahjong/api/leave') {
      authed((body, seat) => {
        const cur = table.seats[seat];
        table.seats[seat] = table.hand ? makeBot(seat, 'normal', cur.score) : null;
        for (const c of clients) if (c.seat === seat) c.seat = null;
        changed();
        json(res, 200, { ok: true });
      });
      return true;
    }

    if (pathname === '/mahjong/api/action') {
      authed((body, seat) => {
        try { E.act(table, seat, body); }
        catch (err) { return json(res, 400, { error: err.message }); }
        if (body.type === 'pass' || body.type === 'discard') rush = true;
        changed();
        json(res, 200, { ok: true });
      });
      return true;
    }

    return null;
  };
};
