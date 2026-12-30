import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { Server, sleep } from './harness.mjs';

const server = new Server(8803, { EXPIRE_SECONDS: 5 }); // a day, in real life
after(async () => { await server.stop(); server.cleanUp(); });

test('a table is deleted once nobody has done anything for long enough', async () => {
  await server.start();
  const code = await server.newRoom();
  const alice = await server.open(code), start = Date.now();
  await alice.join('Alice');
  let gone = null;
  alice.closed.then(e => { gone = e.code; });

  await sleep(3000);
  await alice.post('settings', { base: 5 }); // this counts, so it lasts past the first 5 seconds
  await sleep(3500);
  assert.ok(Date.now() - start > 6000);
  assert.equal(gone, null);

  assert.equal((await alice.closed).code, 4404);
  const ws = new WebSocket(`ws://${server.host}/api/rooms/${code}/ws`);
  assert.equal((await new Promise(r => { ws.onclose = r; })).code, 4404);
});
