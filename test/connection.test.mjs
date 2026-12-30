// The page's connection code, run against a pretend browser: a phone that leaves
// connections hanging must never leave anyone stuck on "Reconnecting…".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const page = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const from = page.indexOf('// One WebSocket carries everything'), to = page.indexOf('// `claim` says which tile this answers');
assert.ok(from > 0 && to > from, 'the connection code moved: update the markers in this test');
const code = page.slice(from, to);

// `t.mock.timers` drives the clock. Sockets do nothing until a test makes them.
function phone(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const sockets = [], elements = {}, on = {}, views = [];
  const element = () => { const c = new Set(['hidden']); return { classList: { toggle: (n, v) => (v ? c.add(n) : c.delete(n)), add: n => c.add(n), remove: n => c.delete(n), contains: n => c.has(n) }, textContent: '', addEventListener(type, f) { this[type] = f; } }; };
  class WebSocket {
    static OPEN = 1;
    constructor() { this.readyState = 0; this.sent = []; sockets.push(this); }
    send(m) { this.sent.push(m); }
    close() { this.readyState = 3; }
    // What the network does:
    opens() { this.readyState = 1; this.onopen(); }
    says(m) { this.onmessage({ data: typeof m === 'string' ? m : JSON.stringify(m) }); }
    drops(code = 1006, reason = '') { this.readyState = 3; this.onclose({ code, reason }); }
    shows() { this.opens(); this.says({ view: { n: 1 } }); }
  }
  const listen = (type, f) => { on[type] = f; };
  const ctx = vm.createContext({ WebSocket, setTimeout, clearTimeout, setInterval, Date, Map, Promise, Error, JSON, Math,
    location: { protocol: 'https:', host: 'x' }, document: { hidden: false, addEventListener: listen }, addEventListener: listen,
    $: id => (elements[id] ||= element()), onState: v => { views.push(v); ctx.S = v; }, tableGone: ended => { ctx.sentAway = ended; vm.runInContext('gone = true; disconnect()', ctx); },
    room: 'abc234', token: 't', S: null, tutorial: null });
  vm.runInContext(code, ctx);
  vm.runInContext('connect(); setTimeout(showConnection, 400)', ctx);
  return { sockets, views, ctx, on, last: () => sockets.at(-1), visible: id => !!elements[id] && !elements[id].classList.contains('hidden'), text: id => elements[id].textContent, tap: id => elements[id].click(), wait: ms => t.mock.timers.tick(ms) };
}

test('a connection that hangs is dropped and tried again until one works', t => {
  const p = phone(t);
  p.wait(4999);
  assert.equal(p.sockets.length, 1);
  p.wait(2);
  assert.equal(p.sockets.length, 2, 'a second try after 5 seconds');
  p.wait(9001);
  assert.equal(p.sockets.length, 3, 'and a third');
  p.last().shows();
  assert.equal(p.views.length, 1);
  assert.ok(!p.visible('conn') && !p.visible('opening'));
  p.sockets[0].says({ view: { n: 2 } });
  assert.equal(p.views.length, 1, 'a connection that was given up on is ignored');
});

test('a connection that opens but never shows the table counts as hanging', t => {
  const p = phone(t);
  p.last().opens();
  p.last().says({ re: 1 }); // it answers, but there is no table
  p.wait(5001);
  assert.equal(p.sockets.length, 2);
});

test('waking up replaces a try that began before the phone slept', t => {
  const p = phone(t);
  p.wait(3000);
  p.on.visibilitychange();
  assert.equal(p.sockets.length, 2);
  p.on.pageshow({ persisted: true }); p.on.online();
  assert.equal(p.sockets.length, 2, 'but only once');
});

test('waking up notices a connection that died quietly', t => {
  const p = phone(t);
  p.last().shows();
  p.on.visibilitychange();
  assert.equal(p.last().sent.at(-1), 'ping');
  p.last().says('pong');
  p.wait(6000);
  assert.equal(p.sockets.length, 1, 'it answered, so it stays');
  p.on.visibilitychange();
  p.wait(5001);
  assert.equal(p.sockets.length, 2, 'no answer in 5 seconds');
  p.last().shows();
  p.last().readyState = 3; // closed, but the page was never told
  p.on.visibilitychange(); p.wait(1);
  assert.equal(p.sockets.length, 3);
});

test('someone who cannot connect is told, and always has something to press', t => {
  const p = phone(t);
  p.wait(400);
  assert.ok(p.visible('lobby') && p.visible('opening'));
  assert.match(p.text('opening-title'), /Opening/);
  p.last().drops();
  assert.match(p.text('opening-title'), /Can't reach/);
  p.tap('opening-retry');
  assert.equal(p.sockets.length, 2);
  p.last().shows();
  p.last().drops();
  assert.ok(p.visible('conn') && !p.visible('opening'), 'over a table, just the label');
  for (let i = 0; i < 12; i++) { p.wait(8001); p.last().drops(); }
  assert.match(p.text('conn'), /Tap to retry/);
  const tries = p.sockets.length;
  p.wait(8001);
  assert.equal(p.sockets.length, tries + 1, 'it never waits more than 8 seconds between tries');
});

test('a table that is gone sends people home, even if the close code is lost', t => {
  const p = phone(t);
  p.last().opens(); p.last().says({ gone: 'ended' }); p.last().drops(1006);
  assert.equal(p.ctx.sentAway, true);
  p.wait(60000);
  assert.equal(p.sockets.length, 1, 'and nothing tries again');
});
