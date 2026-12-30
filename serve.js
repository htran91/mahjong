'use strict';
// Standalone server for local play: `node serve.js` then open http://localhost:3000/mahjong/
// (In the family site this app is mounted inside a larger server instead.)
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const handleApi = require('./lib/routes')(path.join(ROOT, 'data'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  if (pathname.startsWith('/mahjong/api/')) {
    if (handleApi(req, res, pathname, url.searchParams) !== null) return;
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Not found' }));
  }
  if (pathname === '/' || pathname === '/mahjong') { res.writeHead(302, { Location: '/mahjong/' }); return res.end(); }
  // Only the page and the tile sheets are public; lib/ and data/ (the save file) are not.
  const rel = pathname === '/mahjong/' ? 'index.html' : pathname.replace(/^\/mahjong\//, '');
  if (!/^(index\.html|tiles\/[\w@.-]+\.png)$/.test(rel)) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(path.join(ROOT, rel), (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(rel)] || 'application/octet-stream' });
    res.end(buf);
  });
});
server.keepAliveTimeout = 5 * 60 * 1000;
server.headersTimeout = server.keepAliveTimeout + 5000;
server.listen(PORT, () => console.log(`Mahjong on http://localhost:${PORT}/mahjong/`));
