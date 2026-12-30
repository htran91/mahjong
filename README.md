# Mahjong

A Taiwanese 16-tile mahjong table for friends and family: up to four people in their browsers, with computers playing the seats nobody has taken. Each table is private, with its own link. Pixel-art tiles, live updates, and it runs on Cloudflare Workers' free plan.

## Play

Open the site, press **New private table**, and send the link (`/r/k7m2qx`) to your friends. Anyone with the link can sit down.

New to the game? **Start the tutorial** on the home page (or go to `/tutorial`) plays one practice hand with you, first showing how the app works and then how mahjong does. You can also open it from a table's lobby, and it brings you back there.

- **Your seat is remembered by your browser.** Refresh, lose signal or close the browser, then open the link again and you're back where you were. The home page also has a button for your last table. A name alone never gets someone your seat.
- **Changing device?** ☰ → *Move my seat to another device* copies a personal link. Keep that one to yourself.
- **Computers play every seat nobody has taken.** Their names start with "(Bot)". Anyone who joins takes over from one, even in the middle of a hand, and when someone leaves their seat a computer takes over from them.
- **The host starts games and sets the table settings:** scoring, the time to claim a discard, computer speed and computer difficulty. That's whoever is in seat 1. If no person is in seat 1, it's the next person round the table. Any player can deal the next hand, or end the game.
- **Watch the discards.** As at a real table, nothing tells you when you can claim one or when your hand is ready. After every discard each person has a few seconds to press Chi, Pung, Kong or Hu, or Pass to move on sooner.
- **Someone dropped out?** If they're gone, or hold everyone up for a minute, any player can hand their seat to a computer. It keeps their tiles and score, and they can take it back.
- A table closes for good when the last person leaves a game, or after a day without a move. Closing the browser isn't leaving: use ☰ → *Leave my seat*.

## Run it locally

Needs Node 22.19 or newer.

```sh
npm install
npm run dev      # http://localhost:8787
npm test         # whole games between bots, plus the real Worker with several players
```

## Deploy

Pushing to `main` deploys, once the repo is connected in the Cloudflare dashboard (**Workers & Pages → Create application → GitHub**). The Worker's name there must match `name` in `wrangler.jsonc`. There is no build command; the deploy command is `npx wrangler deploy`. To deploy by hand instead, run `npm run deploy`.

Saved tables survive deploys. If you change the shape of the table object in `lib/engine.js`, tables already in progress still have the old shape.

## What's here

- `public/`: everything served to browsers. `index.html` is the whole front end (vanilla JS), with phone portrait, phone landscape and desktop layouts. Desktop has keyboard shortcuts: ←/→ pick a tile, Enter discards, C/P/K/H to chi/pung/kong/hu, Tab to pass, 1–5 to pick between options. `tiles/` holds the sprite sheets (9×5 grid of 48×64 cells, at 2× and 4×).
- `public/tutorial*.js`, `public/tutorial.css`: the tutorial. It shows positions recorded from the real engine on the real table, so it needs no server. The words are in `tutorial-steps.js`. After changing the rules or what players see, run `node scripts/record-tutorial.mjs` to record the hand again; `npm test` says if you forgot, and checks that the words still match the rules.
- `src/worker.js`: creates tables and connects browsers to them.
- `src/room.js`: one table, as a Durable Object. Seats, rejoining, bot timing, saving, and the WebSocket messages.
- `lib/engine.js`: the rules. 16-tile hands, flowers, a 16-tile dead wall, chow only from the left, win > pung/kong > chow, tai scoring, dealer and streak payments, and per-seat views so nobody sees another player's hand.
- `lib/bots.js`: computer players built on memoized shanten. Hard adds two-step look-ahead, unseen-tile counting and defense.
- `wrangler.jsonc`: Cloudflare configuration.
