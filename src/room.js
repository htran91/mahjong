// One private mahjong table, as a durable object.
//
// Browsers talk to it over a WebSocket:
//   → { id, path, body }          a request, e.g. path 'join' or 'action'
//   ← { re: id, data | error }    its reply
//   ← { view }                    the table as that player may see it, after every change
//
// A seated person holds a random token, kept in their browser, that identifies
// their seat. It is never shown to anyone else, and a name alone never gets a
// seat back. Idle tables hibernate: sockets stay open while the object is out
// of memory, so everything needed to carry on lives in `this.table` (saved
// after every change) or in the sockets' attachments.

import { DurableObject } from 'cloudflare:workers';
import E from '../lib/engine.js';
import B from '../lib/bots.js';

// How long computers wait, in ms: before a turn, before answering a discard, and
// after anyone claims a tile, so that people can see who took what.
const SPEEDS = {
  slow:   { turn: 1700, claim: 900, called: 3000 },
  normal: { turn: 950,  claim: 500, called: 2200 },
  fast:   { turn: 420,  claim: 220, called: 1500 },
};
const LEVELS = ['easy', 'normal', 'hard'];

const ROOM_TTL = 30 * 24 * 60 * 60 * 1000; // delete a table this long after its last change
const SILENT_MS = 90 * 1000;               // browsers ping every 25 s, or every 60 s in a background tab
const GONE = 4404;                         // close code: there is no such table

const clampInt = (x, lo, hi, fallback) => Math.max(lo, Math.min(hi, Math.round(Number(x) || fallback)));

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.stallMs = (Number(env.STALL_SECONDS) || 60) * 1000;
    this.botTimer = this.claimTimer = this.stallTimer = null;
    // After a human discards or passes, bots skip their thinking pause until the
    // next bot turn has been played, so the game moves on right away.
    this.rush = false;
    this.calledAt = 0; // when someone last took a tile or declared a kong
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.table = ctx.storage.kv.get('table') ?? null;
    if (this.table) {
      const st = this.table.settings;
      st.claimSecs ??= st.practiceSecs ?? 4; // tables saved under the old name
      this.schedule(); // pick a game in progress back up
    }
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  // Called by the Worker. False if the code is already in use.
  async create() {
    if (this.table) return false;
    this.table = E.newTable();
    this.save();
    await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL);
    return true;
  }

  async alarm() {
    const expires = this.table ? this.table.lastActive + ROOM_TTL : 0;
    if (Date.now() < expires) return this.ctx.storage.setAlarm(expires);
    this.table = null;
    this.schedule();
    for (const ws of this.ctx.getWebSockets()) ws.close(GONE, 'This table has expired');
    await this.ctx.storage.deleteAll();
  }

  save() {
    this.table.lastActive = Date.now();
    this.ctx.storage.kv.put('table', this.table);
  }

  changed() {
    this.schedule(); // first: it may set a claim deadline that views and the save need
    this.save();
    this.broadcast();
  }

  // ── Connections ───────────────────────────────────────────────────────────

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    if (this.table) this.ctx.acceptWebSocket(server);
    else { server.accept(); server.close(GONE, 'No such table'); }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, raw) {
    if (!this.table) return ws.close(GONE, 'No such table');
    if (typeof raw !== 'string' || raw.length > 4096) return ws.close(1009, 'Message too big');
    let msg;
    try { msg = JSON.parse(raw); } catch { msg = null; }
    if (!msg || typeof msg !== 'object') return ws.close(1007, 'Expected JSON');

    const body = msg.body && typeof msg.body === 'object' ? msg.body : {};
    if (msg.path === 'hello') {
      ws.serializeAttachment({ token: typeof body.token === 'string' ? body.token.slice(0, 64) : null, since: Date.now() });
      ws.send(JSON.stringify({ re: msg.id }));
      return this.broadcast();
    }
    if (!ws.deserializeAttachment()) return ws.close(1008, 'Say hello first');
    try {
      const data = this.handle(ws, msg.path, body);
      ws.send(JSON.stringify({ re: msg.id, data }));
    } catch (err) {
      return ws.send(JSON.stringify({ re: msg.id, error: err.message }));
    }
    this.changed();
  }

  webSocketClose(ws) { this.dropped(ws); }
  webSocketError(ws) { this.dropped(ws); }

  dropped(ws) {
    try { ws.close(); } catch { /* already closed */ }
    if (this.table) this.broadcast(ws);
  }

  // Sockets that have said hello, with the token each one holds.
  clients(except = null) {
    return this.ctx.getWebSockets()
      .filter(ws => ws !== except && ws.readyState === WebSocket.OPEN)
      .map(ws => ({ ws, hello: ws.deserializeAttachment() }))
      .filter(c => c.hello);
  }

  // Per seat: is a person sitting there with a browser that is still answering?
  online(clients) {
    const live = new Set(clients.filter(({ ws, hello }) => {
      const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
      return Date.now() - Math.max(hello.since, pinged) < SILENT_MS;
    }).map(c => c.hello.token));
    return this.table.seats.map(p => p?.kind === 'human' && live.has(p.token));
  }

  broadcast(except = null) {
    const clients = this.clients(except);
    const online = this.online(clients);
    const replaceable = online.map((on, s) => this.isReplaceable(s, on));
    for (const { ws, hello } of clients) {
      const view = E.viewFor(this.table, this.seatOf(hello.token));
      Object.assign(view, { online, replaceable, host: this.host(), reclaim: this.reclaimable(hello.token), serverNow: Date.now() });
      try { ws.send(JSON.stringify({ view })); } catch { /* closing; it will reconnect */ }
    }
  }

  // ── Seats ─────────────────────────────────────────────────────────────────

  findSeat(test) {
    const s = this.table.seats.findIndex(p => p && test(p));
    return s < 0 ? null : s;
  }

  seatOf(token) { return token ? this.findSeat(p => p.kind === 'human' && p.token === token) : null; }

  // The host sets the table settings: the person in seat 1, or the next seat
  // with a person in it when seat 1 has none, so the settings are never stuck.
  host() { return this.findSeat(p => p.kind === 'human'); }

  // The seat a computer is keeping warm for whoever holds this token.
  reclaimable(token) { return token ? this.findSeat(p => p.kind === 'bot' && p.was?.token === token) : null; }

  isBot(seat) { return this.table.seats[seat]?.kind === 'bot'; }

  isBlocking(seat) {
    const h = this.table.hand;
    if (!h) return false;
    return h.phase === 'discard' ? h.turn === seat : h.phase === 'claim' && E.pendingSeats(h).includes(seat);
  }

  // May others hand this person's seat to a computer? Yes if they are gone, or
  // if everyone has been waiting on them for a while.
  isReplaceable(seat, online) {
    if (this.table.seats[seat]?.kind !== 'human') return false;
    return !online || (this.isBlocking(seat) && Date.now() - this.table.waitSince >= this.stallMs);
  }

  // A computer player. `person` is the human it stands in for, who can take the seat back.
  bot(seat, level, person = null) {
    const bot = { kind: 'bot', name: E.BOT_NAMES[seat], level: LEVELS.includes(level) ? level : 'normal', score: person ? person.score : 0 };
    if (person) bot.was = { name: person.name, token: person.token };
    return bot;
  }

  note(seat, text) {
    const h = this.table.hand;
    if (h) h.log.push({ n: ++h.seq, seat, kind: 'info', text });
  }

  // ── Requests ──────────────────────────────────────────────────────────────

  // Applies one request and returns its reply data. Throws, before changing
  // anything, if the request isn't allowed.
  handle(ws, path, body) {
    const t = this.table;
    const { token } = ws.deserializeAttachment();
    if (path === 'join') return this.join(ws, body);
    if (path === 'reclaim') return this.reclaim(token);

    const me = this.seatOf(token);
    if (me === null) throw new Error('You are not seated at this table');
    const seatArg = () => {
      if (!Number.isInteger(body.seat) || body.seat < 0 || body.seat > 3) throw new Error('Bad seat');
      return body.seat;
    };
    const hostOnly = () => {
      if (me !== this.host()) throw new Error(`Only the host, ${t.seats[this.host()].name}, can change the table settings`);
    };

    const botLevel = me === this.host() ? body.level : 'normal'; // for computers being added

    switch (path) {
      // { seat, kind: 'bot'|'open', level }: add or remove a computer player, or (host) set its level
      case 'seat': {
        const s = seatArg(), cur = t.seats[s];
        if (cur?.kind === 'human') throw new Error('A person is sitting there');
        if (body.kind === 'open') {
          if (t.hand) throw new Error('Seats can only be opened between games');
          t.seats[s] = null;
        } else if (cur) {
          hostOnly();
          if (LEVELS.includes(body.level)) cur.level = body.level;
        } else t.seats[s] = this.bot(s, botLevel);
        return;
      }
      case 'fill':
        for (let s = 0; s < 4; s++) if (!t.seats[s]) t.seats[s] = this.bot(s, botLevel);
        return;

      // { seat }: a computer takes over from someone who dropped out or stopped playing
      case 'replace': {
        const s = seatArg(), cur = t.seats[s];
        if (cur?.kind !== 'human') throw new Error('Nobody is sitting there');
        if (s === me) throw new Error('Use "Leave my seat" to give up your own seat');
        if (!this.isReplaceable(s, this.online(this.clients())[s])) throw new Error(`${cur.name} is still playing`);
        t.seats[s] = this.bot(s, 'normal', cur);
        this.note(s, `${t.seats[s].name} takes over for ${cur.name}`);
        return;
      }
      // Mid-game a computer takes over; otherwise the seat opens.
      case 'leave':
        t.seats[me] = t.hand ? this.bot(me, 'normal', t.seats[me]) : null;
        return;

      case 'settings': {
        hostOnly();
        const st = t.settings;
        if (body.base !== undefined) st.base = clampInt(body.base, 0, 1000, 0);
        if (body.taiValue !== undefined) st.taiValue = clampInt(body.taiValue, 1, 1000, 1);
        if (body.claimSecs !== undefined) st.claimSecs = clampInt(body.claimSecs, 2, 10, 4);
        if (Object.hasOwn(SPEEDS, body.botSpeed)) st.botSpeed = body.botSpeed;
        return;
      }

      // New match: scores to 0, East deals.
      case 'start':
        if (t.hand) throw new Error('A game is already in progress');
        if (t.seats.some(s => !s)) throw new Error('Fill all four seats first');
        for (const s of t.seats) s.score = 0;
        Object.assign(t, { dealer: 0, streak: 0, dealerTurns: 0, handNumber: 0, history: [], waitSince: Date.now() });
        E.startHand(t);
        return;
      // End the game for everyone, keep the seats.
      case 'lobby':
        t.hand = null;
        return;
      case 'reset':
        this.table = E.newTable();
        return;

      case 'action':
        this.act(me, body);
        if (body.type === 'pass' || body.type === 'discard') this.rush = true;
        return;
      default:
        throw new Error('Unknown request');
    }
  }

  // { name, seat? }: take an open seat, or take over from a computer player
  // (keeping its hand and score). With no seat given, prefer the one a computer
  // is holding for this person, then an open one, then a computer nobody is due back to.
  join(ws, body) {
    const { seats } = this.table;
    const hello = ws.deserializeAttachment();
    const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!name) throw new Error('Enter a name');
    if (this.seatOf(hello.token) !== null) throw new Error('You already have a seat');
    if (this.findSeat(p => p.kind === 'human' && p.name.toLowerCase() === name.toLowerCase()) !== null) {
      throw new Error(`${name} is already at this table. If that's you, use the browser you joined with, or have a friend replace you with a computer and then take that seat over.`);
    }
    let seat = body.seat ?? null;
    if (seat === null) {
      seat = [
        p => p?.was?.token === hello.token,
        p => p?.was?.name.toLowerCase() === name.toLowerCase(),
        p => !p,
        p => p?.kind === 'bot' && !p.was,
        p => p?.kind === 'bot',
      ].map(test => seats.findIndex(test)).find(s => s >= 0);
      if (seat === undefined) throw new Error('All four seats are taken');
    }
    if (!Number.isInteger(seat) || seat < 0 || seat > 3) throw new Error('Bad seat');
    if (seats[seat]?.kind === 'human') throw new Error('That seat is taken');

    const token = crypto.randomUUID();
    seats[seat] = { kind: 'human', name, token, score: seats[seat]?.score ?? 0 };
    ws.serializeAttachment({ ...hello, token });
    this.table.waitSince = Date.now();
    this.note(seat, `${name} takes over seat ${seat + 1}`);
    return { token, seat };
  }

  // Take your own seat back from the computer that stood in for you.
  reclaim(token) {
    const seat = this.reclaimable(token);
    if (seat === null) throw new Error('Someone else has taken that seat');
    const { was, score } = this.table.seats[seat];
    this.table.seats[seat] = { kind: 'human', name: was.name, token: was.token, score };
    this.table.waitSince = Date.now();
    this.note(seat, `${was.name} is back`);
    return { seat };
  }

  act(seat, body) {
    const { hand: h } = this.table, seq = h?.seq;
    E.act(this.table, seat, body);
    this.table.waitSince = Date.now();
    if (h?.log.some(e => e.n > seq && ['pung', 'chow', 'kong'].includes(e.kind))) this.calledAt = Date.now();
  }

  // ── Timers ────────────────────────────────────────────────────────────────
  // Safe to call at any time: each one is worked out afresh from the table.

  schedule() {
    clearTimeout(this.claimTimer);
    clearTimeout(this.botTimer);
    clearTimeout(this.stallTimer);
    const h = this.table?.hand;
    if (!h || h.phase === 'over') return;
    this.scheduleClaim(h);
    this.scheduleBots(h);

    // Tell everyone when a player has kept the table waiting long enough to be replaced.
    if ([0, 1, 2, 3].some(s => !this.isBot(s) && this.isBlocking(s))) {
      const left = this.table.waitSince + this.stallMs - Date.now();
      if (left > 0) this.stallTimer = setTimeout(() => this.broadcast(), left);
    }
  }

  // Pass for people whose time to claim runs out (unless they are choosing a run).
  scheduleClaim(h) {
    const cl = h.claim;
    if (h.phase !== 'claim') return;
    const waiting = () => E.pendingSeats(h).filter(s => !this.isBot(s) && !cl.holding[s]);
    if (!waiting().length) return;
    if (!cl.deadline) cl.deadline = Date.now() + this.table.settings.claimSecs * 1000;
    this.claimTimer = setTimeout(() => {
      if (this.table?.hand !== h || h.claim !== cl) return;
      try {
        for (const s of waiting()) { if (h.claim !== cl) break; this.act(s, { type: 'pass' }); }
        this.rush = true;
      } catch (err) { console.error('auto-pass failed:', err); }
      this.changed();
    }, Math.max(0, cl.deadline - Date.now()));
  }

  scheduleBots(h) {
    const speed = SPEEDS[this.table.settings.botSpeed] || SPEEDS.normal;
    const pending = E.pendingSeats(h);
    if (h.phase === 'discard' && this.isBot(h.turn)) {
      const pause = Math.max(this.rush ? 0 : speed.turn, this.calledAt + speed.called - Date.now());
      this.botTimer = setTimeout(() => this.runBots(h), pause);
    }
    else if (pending.some(s => this.isBot(s))) this.botTimer = setTimeout(() => this.runBots(h), this.rush ? 0 : speed.claim);
    else if (!pending.length) this.rush = false; // a human's turn: back to normal pacing
  }

  runBots(h) {
    if (this.table?.hand !== h) return;
    const botTurn = () => h.phase === 'discard' && this.isBot(h.turn);
    const claimers = () => E.pendingSeats(h).filter(s => this.isBot(s));
    try {
      if (botTurn()) {
        this.rush = false;
        this.act(h.turn, B.decideTurn(this.table, h.turn));
      } else if (h.phase === 'claim') {
        const claim = h.claim;
        for (const s of claimers()) {
          if (h.claim !== claim) break; // resolved by an earlier response
          this.act(s, B.decideClaim(this.table, s));
        }
      }
    } catch (err) {
      console.error('bot error:', err);
      // Never let a bot wedge the table: fall back to the simplest legal move.
      try {
        if (botTurn()) this.act(h.turn, { type: 'discard', tile: h.hands[h.turn].at(-1) });
        else for (const s of claimers()) if (h.claim) this.act(s, { type: 'pass' });
      } catch (err2) { console.error('bot fallback failed:', err2); }
    }
    this.changed();
  }
}
