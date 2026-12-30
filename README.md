# Mahjong

A Taiwanese 16-tile mahjong table for the family: up to four people in their browsers, with computer players filling the empty seats. Pixel-art tiles, live updates over Server-Sent Events, and no dependencies beyond Node.

## Run it

```sh
node serve.js            # PORT=8080 node serve.js to change the port
```

Open http://localhost:3000/mahjong/ on each device, type a name and join. Empty seats can be filled with Easy, Normal or Hard computer players.

## What's here

- `index.html`: the whole front end (vanilla JS). Three layouts: phone portrait, phone landscape and desktop. Desktop has keyboard shortcuts: ←/→ pick a tile, Enter discards, C/P/K/H to chi/pung/kong/hu, Tab to pass, 1–5 to pick between options.
- `lib/engine.js`: the rules. 16-tile hands, flowers, a 16-tile dead wall, chow only from the left, win > pung/kong > chow, tai scoring, dealer and streak payments, and per-seat views so nobody sees another player's hand.
- `lib/bots.js`: computer players built on memoized shanten. Hard adds two-step look-ahead, unseen-tile counting and defense.
- `lib/routes.js`: the HTTP API, SSE live updates and bot timing. The table is saved to `data/table.json`, which is not committed and must never be served: it holds every hand.
- `tiles/`: the pixel-art sprite sheets (9×5 grid of 48×64 cells, at 2× and 4×).
- `serve.js`: a small standalone server. To mount the app inside another Node server instead, route `/mahjong/api/*` to the handler returned by `require('./lib/routes')(dataDir)`, serve `index.html` and `tiles/`, and block `lib/` and `data/`.
