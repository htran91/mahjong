import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { Server } from './harness.mjs';

const server = new Server(8802);
after(async () => { await server.stop(); server.cleanUp(); });

test('a game survives the server restarting', async () => {
  await server.start();
  const code = await server.newRoom();
  const alice = await server.open(code);
  await alice.join('Alice', 0);
  await alice.post('fill');
  await alice.post('start');
  const { myTiles } = (await alice.until(v => v.hand)).hand;
  await server.stop();
  await server.start();
  const back = await server.open(code, alice.token);
  assert.equal(back.view.you, 0);
  assert.deepEqual(back.view.hand.myTiles, myTiles);
  await back.close();
});
