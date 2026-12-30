// Front door: creates private tables and connects browsers to them.
// Each table is one Room durable object, addressed by its code. The page and
// the tile sheets in public/ are served by Cloudflare without running this.

export { Room } from './room.js';

// No 0/o, 1/l/i: codes get read aloud and typed on phones.
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const CODE_LENGTH = 6;
const WS_PATH = new RegExp(`^/api/rooms/([${ALPHABET}]{${CODE_LENGTH}})/ws$`);

function newCode() {
  const limit = 256 - (256 % ALPHABET.length); // drop the uneven tail so every letter is equally likely
  let code = '';
  while (code.length < CODE_LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < limit) code += ALPHABET[byte % ALPHABET.length];
  }
  return code;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    if (pathname === '/api/rooms' && request.method === 'POST') {
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = newCode();
        if (await env.ROOMS.getByName(code).create()) return Response.json({ code });
      }
      return Response.json({ error: 'Could not create a table. Try again.' }, { status: 503 });
    }

    const room = pathname.match(WS_PATH);
    if (room) {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      return env.ROOMS.getByName(room[1]).fetch(request);
    }

    if (pathname.startsWith('/api/')) return Response.json({ error: 'Not found' }, { status: 404 });
    return env.ASSETS.fetch(request); // e.g. chat apps fetching a link preview for /r/<code>
  },
};
