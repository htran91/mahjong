// Runs the real Worker locally (wrangler dev) and talks to it like a browser would.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
export const sleep = ms => new Promise(r => setTimeout(r, ms));

// One local server with its own port and its own empty storage, so test files can run side by side.
export class Server {
  constructor(port, vars = { STALL_SECONDS: 2 }) {
    this.vars = Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`]);
    this.port = port;
    this.host = `127.0.0.1:${port}`;
    this.state = mkdtempSync(path.join(tmpdir(), 'mahjong-test-'));
  }
  async start() {
    let output = '';
    this.child = spawn(process.execPath, [path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'), 'dev',
      '--ip', '127.0.0.1', '--port', String(this.port), '--inspector-port', String(this.port + 1000),
      '--persist-to', this.state, ...this.vars],
    { cwd: ROOT, env: { ...process.env, CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    this.child.stdout.on('data', d => { output += d; });
    this.child.stderr.on('data', d => { output += d; });
    for (let i = 0; i < 240; i++) {
      try { if ((await fetch(`http://${this.host}/`)).ok) return; } catch { /* not up yet */ }
      await sleep(250);
    }
    throw new Error(`wrangler dev did not start:\n${output}`);
  }
  async stop() {
    if (!this.child || this.child.exitCode !== null || this.child.signalCode !== null) return;
    const exited = new Promise(r => this.child.once('exit', r));
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(this.child.pid), '/t', '/f'], { stdio: 'ignore' });
    else process.kill(-this.child.pid);
    await exited;
  }
  cleanUp() {
    try { rmSync(this.state, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* temp dir */ }
  }
  async newRoom() {
    const res = await fetch(`http://${this.host}/api/rooms`, { method: 'POST' });
    const { code } = await res.json();
    assert.match(code, /^[2-9a-hjkmnp-z]{6}$/);
    return code;
  }
  open(code, token) { return new Client(this.host, code, token).ready; }
}

// A minimal browser: tracks the latest view and matches replies to requests.
class Client {
  constructor(host, code, token = null) {
    this.token = token;
    this.view = null;
    this.waiting = new Map();
    this.id = 1;
    this.ws = new WebSocket(`ws://${host}/api/rooms/${code}/ws`);
    this.closed = new Promise(r => { this.ws.onclose = r; });
    this.ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.view) { this.view = m.view; return; }
      if (m.gone) { this.gone = m.gone; return; }
      const { resolve, reject } = this.waiting.get(m.re);
      this.waiting.delete(m.re);
      m.error ? reject(new Error(m.error)) : resolve(m.data);
    };
    this.ready = new Promise(r => { this.ws.onopen = r; }).then(() => this.post('hello', { token })).then(() => this.until(v => v)).then(() => this);
  }
  post(path, body) {
    return new Promise((resolve, reject) => {
      this.waiting.set(this.id, { resolve, reject });
      this.ws.send(JSON.stringify({ id: this.id++, path, body }));
    });
  }
  async join(name, seat) { const r = await this.post('join', { name, seat }); this.token = r.token; await this.until(v => v.you === r.seat); return r; }
  async until(test, ms = 15000) {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (this.view && test(this.view)) return this.view; await sleep(20); }
    throw new Error(`timed out waiting for ${test}\nlast view: ${JSON.stringify(this.view)?.slice(0, 600)}`);
  }
  close() { this.ws.close(); return this.closed; }
}
