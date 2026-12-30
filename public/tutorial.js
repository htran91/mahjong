'use strict';

/* The tutorial at /tutorial: a practice hand with callouts.

   The table is the real one. tutorial-game.js holds views recorded from the real
   engine, and each is handed to the page's own onState(), exactly as the server
   would. tutorial-steps.js says what to show, point at and ask for. This file
   draws the callouts, lets through only what a step asks for, and answers the
   page's requests in the server's place (see post() in index.html). */

(() => {
  if (typeof TUTORIAL_VIEWS === 'undefined' || typeof TUTORIAL_STEPS === 'undefined') return; // did not load: the page says so
  const steps = TUTORIAL_STEPS, last = steps.length - 1;
  const PARTS = { 1: 'The app', 2: 'Mahjong' };
  const PANELS = ['menu', 'detail', 'table-sheet', 'rules']; // the result sheet follows resultDismissed instead
  const BAR = { hold: 'chi', chow: 'chi', pung: 'pung', claimKong: 'kong', kong: 'kong', ron: 'hu', tsumo: 'hu', pass: 'pass', discard: 'go', nextHand: 'go' };
  const mouse = matchMedia('(hover: hover) and (pointer: fine)').matches;

  const table = (new URLSearchParams(location.search).get('table') || '').toLowerCase();
  const home = CODE.test(table) ? `/r/${table}` : '/';

  let at = 0;            // the step we are on
  let mode = 'play';     // 'play': the hand plays by itself, 'show': a callout is up, 'done': the right thing was just pressed, 'rules': reading the full rules at the end
  let run = 0;           // goes up with every move, so that a pause left over from an earlier one does nothing
  let shown = null;      // the view on the table
  let asks = false;      // whether this step waits for the learner to press something on the table
  let acted = false;     // ...and they have begun to
  let misses = 0;        // wrong moves on this step
  let shownAt = 0;       // when this callout appeared
  let where = null;      // where the callout is, so that it stays put while there is no reason to move it
  let sizes = new Map(); // measured callout sizes for this step
  let borrowed = [];     // parts of the table made focusable for this step

  /* ── Elements ── */
  const make = html => { const d = document.createElement('div'); d.innerHTML = html; return document.body.appendChild(d.firstElementChild); };
  const safe = make('<div id="coach-safe"></div>');
  const dim = make('<svg id="coach-dim" class="hidden" aria-hidden="true"><mask id="coach-holes"></mask><rect width="100%" height="100%" mask="url(#coach-holes)"/></svg>');
  const rings = make('<div aria-hidden="true"></div>');
  const card = make('<section id="coach" class="hidden" role="dialog" aria-labelledby="coach-title" aria-describedby="coach-body" tabindex="-1"></section>');
  const arrow = make(`<svg id="coach-arrow" class="hidden" viewBox="0 0 14 7" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#26202e" d="M6 0h2v1h1v1h1v1h1v1h1v1h1v1h1v1H0V6h1V5h1V4h1V3h1V2h1V1h1z"/><path fill="#f6efde" d="M6 1h2v1h1v1h1v1h1v1h1v1h1v1H1V6h1V5h1V4h1V3h1V2h1z"/></svg>`);
  const watch = make(`<div id="coach-watch" class="hidden"><a href="${home}">Leave</a><b></b><button data-coach="skip">Skip</button></div>`);
  const say = make('<div class="coach-sr" role="status"></div>');
  const parts = [safe, dim, rings, card, arrow, watch, say];
  const ours = el => parts.some(p => p.contains(el));

  /* ── Words and tiles ── */
  // {on a touch screen|with a mouse}
  const words = s => String(s ?? '').replace(/\{([^{}|]*)\|([^{}|]*)\}/g, (_, touch, click) => (mouse ? click : touch));
  const FACES = { E: 27, S: 28, W: 29, N: 30, R: 31, G: 32, P: 33 };
  function face(code) {
    const [, n, suit] = code.match(/^([1-9])([mps])$/) || [];
    if (suit) return 'mps'.indexOf(suit) * 9 + Number(n) - 1;
    return /^f[1-8]$/.test(code) ? 33 + Number(code[1]) : FACES[code];
  }
  function tilesHtml(spec) {
    if (!spec) return '';
    return `<div class="coach-tiles">${spec.split('|').map(group => {
      const [codes, caption] = group.split('=').map(x => x.trim());
      const faces = codes.split(/\s+/).map(face);
      return `<figure data-n="${faces.length}"><div class="run" role="img" aria-label="${faces.map(typeName).join(', ')}">${faces.map(t => tileHtml(t, '', true)).join('')}</div>${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}</figure>`;
    }).join('')}</div>`;
  }

  function drawCard() {
    const step = steps[at], own = steps.filter(s => s.part === step.part), n = own.indexOf(step) + 1;
    const bar = Object.keys(PARTS).map(Number).map(p => {
      const count = steps.filter(s => s.part === p).length;
      return `<i style="flex:${count}; --done:${p < step.part ? 100 : p > step.part ? 0 : 100 * n / count}%"></i>`;
    }).join('');
    const ask = asks ? `<div class="coach-ask" role="status"><span class="hint on">${words(step.hint)}</span><span class="wrong" aria-hidden="true">${words(step.wrong || step.hint)}</span></div>` : '';
    const button = (key, label, cls = '') => `<button class="btn ${cls}" data-coach="${key}">${label}</button>`;
    let foot;
    if (at === last) foot = `<a class="btn primary" href="${home}">${home === '/' ? 'Start a table' : 'Back to your table'}</a>${button('again', 'Play it again')}${button('rules', 'Full rules')}${button('back', 'Back')}`;
    else if (at === 0) foot = button('next', words(step.next || 'Start'), 'primary') + button('part2', 'Skip to how mahjong works');
    else {
      foot = `${button('back', 'Back')}<div class="coach-prog"><span>${PARTS[step.part]}</span><span>${n} of ${own.length}</span></div>`;
      if (!asks) foot += button('next', words(step.next || 'Next'), 'primary');
      else if (misses >= 3) foot += button('next', 'Skip');
    }
    card.innerHTML = `<div class="coach-bar" aria-hidden="true">${bar}</div><h2 id="coach-title">${words(step.title)}</h2>
      <a class="coach-leave" href="${home}" aria-label="Leave the tutorial">Leave</a>
      <div class="coach-body" id="coach-body"><div class="coach-text">${words(step.text)}</div>${tilesHtml(step.tiles)}${ask}</div>
      <div class="coach-foot${at === 0 || at === last ? ' ways' : ''}">${foot}</div>`;
    card.dataset.step = step.id;
    sizes = new Map();
  }

  /* ── What a step points at and asks for ── */
  // '@tile:57' is that tile, wherever it lies.
  function find(sel) {
    const id = /^@tile:(\d+)$/.exec(sel);
    return [...document.querySelectorAll(id ? `.tile[data-id="${id[1]}"]:not(.flying, .btn *, .bar *)` : sel)].filter(el => !ours(el));
  }
  const visible = sel => find(sel).filter(box);
  const targets = () => [steps[at].target ?? []].flat();
  const sameTile = (a, b) => b === undefined || typeOf(a) === typeOf(b); // the other copy of a tile is just as good

  // Everything they may press in this step, and which of it comes next.
  function controls() {
    const want = steps[at].do;
    if (!want) return { all: [], now: [] };
    if (want.tap) { const all = visible(want.tap); return { all, now: all.slice(0, 1) }; }
    if (want.type === 'nextHand' && visible('#result [data-act="nextHand"]').length) { const all = visible('#result [data-act="nextHand"]'); return { all, now: all }; }
    const bar = visible(`[data-bar="${BAR[want.type]}"]`);
    if (want.type === 'discard') {
      const tiles = visible('#hand .tile'), right = tiles.filter(el => sameTile(Number(el.dataset.id), want.tile));
      return { all: [...tiles, ...bar], now: selected !== null && sameTile(selected, want.tile) ? bar : right.slice(-1) };
    }
    const options = visible(`.choices [data-act="${want.type}"]`);
    if (!options.length) return { all: bar, now: bar };
    const right = options.find(el => (want.start === undefined || el.dataset.start === String(want.start)) && (want.tile === undefined || el.dataset.tile === String(want.tile)));
    return { all: [...options, ...visible('[data-choose-cancel]')], now: right ? [right] : [], also: bar }; // a second tap on Chi does no harm
  }

  /* ── The table ── */
  const pause = ms => new Promise(r => setTimeout(r, ms));
  function show(id, jump) {
    if (jump) { // no animations, and nothing left over from the step before
      S = null; lastSeq = lastDiscardId = selected = choosing = null;
      document.querySelectorAll('.bubble, .flying').forEach(el => el.remove());
    }
    onState(structuredClone(TUTORIAL_VIEWS[id]));
    document.title = 'Tutorial · Mahjong';
    shown = id;
  }
  function openPanel(panel = '') {
    const [name, seat] = panel.split(':');
    if (S.hand.phase === 'over' && resultDismissed === (name === 'result')) { resultDismissed = name !== 'result'; renderGame(); }
    if (name === 'detail') renderDetail(Number(seat));
    if (name === 'table-sheet') renderTableSheet();
    if (name === 'menu') syncMenu();
    for (const id of PANELS) $(id).classList.toggle('hidden', id !== name);
  }

  // how: 'on' plays what leads up to the step, 'jump' goes straight to it.
  async function go(i, how) {
    const mine = ++run, step = steps[at = i];
    history.replaceState({ step: step.id }, ''); // a reload carries on from here
    mode = 'play'; misses = 0; where = null; asks = acted = false;
    clear();
    if (how === 'jump') show(step.view, true);
    else {
      if (step.play?.length) {
        openPanel(); watch.classList.remove('hidden');
        // The buttons light up on the way, but these discards are answered for them.
        const passes = step.play.some(([id]) => TUTORIAL_VIEWS[id].actions.pass);
        say.textContent = watch.querySelector('b').textContent = passes ? 'Watch: passing for you' : 'Watch the table';
        for (const [id, ms] of step.play) {
          show(id);
          await pause(ms);
          if (mine !== run) return;
        }
      }
      if (step.view !== shown) {
        show(step.view);
        await pause(document.querySelector('.flying') ? 1000 : 350);
        if (mine !== run) return;
      }
    }
    openPanel(step.panel);
    // Coming back to the step after "lift this tile": the tile is up.
    const lifted = how === 'jump' && steps[i - 1]?.view === step.view && /(?:@tile:|data-id="?)(\d+)/.exec(steps[i - 1].do?.tap || '');
    if (lifted && S.actions.discard && S.hand.myTiles.includes(Number(lifted[1]))) { selected = Number(lifted[1]); renderGame(); }
    asks = controls().now.length > 0; // if there is nothing to press after all, a Next button keeps them from getting stuck
    drawCard();
    card.style.visibility = 'hidden'; card.classList.remove('hidden');
    showTarget();
    // A "Pung" or "Chi" label says who took what. If the callout can't go beside it, or it lies on what the callout is about, wait for it to go.
    while (document.querySelector('.bubble') && !plan(true)?.free) { await pause(100); if (mine !== run) return; }
    watch.classList.add('hidden'); say.textContent = '';
    card.style.visibility = '';
    card.style.animation = 'none'; void card.offsetWidth; card.style.animation = '';
    mode = 'show';
    place();
    shownAt = performance.now();
    card.focus({ preventScroll: true });
  }
  function clear() {
    for (const el of [dim, card, arrow, watch]) el.classList.add('hidden');
    rings.textContent = '';
    camera(null); dock(false); giveBack();
  }
  // The learner did it: on to the next step, after the page has dealt with the press.
  // The callout stays put meanwhile, since the page may already show what the next step is about.
  function done() {
    if (at === last) return;
    const mine = run;
    mode = 'done';
    setTimeout(() => { if (mine === run) go(at + 1, 'on'); }, 120);
  }

  /* ── Placing the callout ──
     It may cover any part of the table except what it points at and what has to be
     pressed. If there is no such place at any size, the table itself moves over,
     and shrinks if it must. */
  const EDGE = 8, RING = 6, TIP = 15; // the margin at the screen's edge, the ring's reach, and the arrow's length
  const rect = (l, t, r, b) => ({ l, t, r, b });
  const grow = (o, by) => rect(o.l - by, o.t - by, o.r + by, o.b + by);
  const union = list => list.reduce((a, o) => rect(Math.min(a.l, o.l), Math.min(a.t, o.t), Math.max(a.r, o.r), Math.max(a.b, o.b)));
  const hits = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  const mid = (a, b) => (a + b) / 2;
  const crosses = (line, o) => hits(o, grow(line, 1)) && Math.min(line.r, o.r) - Math.max(line.l, o.l) + Math.min(line.b, o.b) - Math.max(line.t, o.t) > 16; // more than a graze

  // Where an element is drawn, or null if it can't be seen.
  function box(el) {
    const css = getComputedStyle(el), bare = css.backgroundColor === 'rgba(0, 0, 0, 0)' && css.backgroundImage === 'none' && css.boxShadow === 'none' && !el.matches('button, a');
    let q = el.getBoundingClientRect();
    if (bare && el.firstChild) { // without a background, what's inside is what people see
      const all = document.createRange(); all.selectNodeContents(el);
      const r = all.getBoundingClientRect();
      q = css.overflow === 'visible' ? r : new DOMRect(Math.max(q.left, r.left), Math.max(q.top, r.top), Math.min(q.right, r.right) - Math.max(q.left, r.left), Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top));
    }
    if (q.width <= 0 || q.height <= 0) return null;
    const o = rect(q.left, q.top, q.right, q.bottom), scroller = el.closest('.sheet, .menu');
    if (!scroller || scroller === el) return o;
    // Inside a sheet, only the part that is scrolled into view counts.
    const s = scroller.getBoundingClientRect(), foot = !el.closest('.sheet-actions') && scroller.querySelector('.sheet-actions');
    const seen = rect(Math.max(o.l, s.left), Math.max(o.t, s.top), Math.min(o.r, s.right), Math.min(o.b, foot ? foot.getBoundingClientRect().top : s.bottom));
    return seen.r - seen.l > 4 && seen.b - seen.t > 4 ? seen : null;
  }
  // Neighbours in a row or column become one box, e.g. two tiles side by side.
  function join(list) {
    const out = [], near = (a, b) => Math.abs(a - b) < 3, touch = (lo, hi, lo2, hi2) => Math.max(lo, lo2) - Math.min(hi, hi2) < 9;
    for (let o of list) {
      for (let i = 0; i < out.length; i++) {
        const q = out[i];
        if (!(near(o.t, q.t) && near(o.b, q.b) && touch(o.l, o.r, q.l, q.r)) && !(near(o.l, q.l) && near(o.r, q.r) && touch(o.t, o.b, q.t, q.b))) continue;
        o = union([o, q]); out.splice(i, 1); i = -1;
      }
      out.push(o);
    }
    return out;
  }
  const boxes = sel => join(visible(sel).map(box));
  // The hand, with room for a tile to be lifted out of it.
  function handBox() {
    const tiles = visible('#hand .tile');
    if (!tiles.length) return [];
    const o = union(tiles.map(box)), up = tiles.some(el => el.classList.contains('selected'));
    return [up ? o : rect(o.l, o.t - parseFloat(getComputedStyle(tiles[0]).width) * (layout() === 'land' ? 0.18 : 0.36), o.r, o.b)];
  }
  const screenArea = () => { const q = safe.getBoundingClientRect(); return rect(q.left + EDGE, q.top + EDGE, q.right - EDGE, q.bottom - EDGE); };

  // The height of the callout at a given width. `kind` is '', 'tight' or 'wide', and then maybe 'mini' (see tutorial.css).
  function measure(w, kind) {
    const key = `${w} ${kind}`;
    if (!sizes.has(key)) { dress(w, kind); sizes.set(key, card.offsetHeight); }
    return sizes.get(key);
  }
  function dress(w, kind) {
    card.className = kind;
    card.style.width = `${w}px`;
    const strip = card.querySelector('.coach-tiles');
    if (!strip) return;
    const counts = [...strip.children].map(f => Number(f.dataset.n)), oneLine = Math.floor((w - 100 - 10 * counts.length) / counts.reduce((a, n) => a + n)) - 1;
    const most = kind.startsWith('wide') ? (oneLine >= 20 ? Math.min(24, oneLine) : 24) : 32;
    strip.style.setProperty('--ew', `${Math.min(most, Math.floor((w - 48) / Math.max(...counts)) - 1)}px`); // the longest group has to fit
  }

  // How well a callout at `c` can point at the lit boxes: from which side, and where along it.
  // Pointing across anything in `keep` would seem to mean that instead.
  function aim(c, lit, keep) {
    let best = null;
    const along = (lo, hi, a, b) => { const x = Math.max(lo + 20, a), y = Math.min(hi - 20, b); return x <= y ? mid(x, y) : clamp(mid(a, b), lo + 20, hi - 20); };
    for (const o of lit) {
      const h = along(c.l, c.r, o.l, o.r), v = along(c.t, c.b, o.t, o.b);
      for (const [side, gap, pos, a, b] of [['up', c.t - o.b, h, o.l, o.r], ['down', o.t - c.b, h, o.l, o.r], ['left', c.l - o.r, v, o.t, o.b], ['right', o.l - c.r, v, o.t, o.b]]) {
        if (gap < 0) continue;
        const line = { up: rect(pos, o.b, pos, c.t), down: rect(pos, c.b, pos, o.t), left: rect(o.r, pos, c.l, pos), right: rect(c.r, pos, o.l, pos) }[side];
        const cost = gap + 4 * Math.max(0, a - pos, pos - b) + 0.12 * Math.abs(mid(a, b) - pos) + (keep.some(k => hits(k, grow(line, 1)) && !hits(k, o)) ? 200 : 0);
        if (!best || cost < best.cost) best = { side, pos, cost, line };
      }
    }
    return best;
  }

  // The best free spot for the callout, or null. `keep`: also stays uncovered. `soft`: covered only if need be.
  function spot(area, lit, keep, soft, kinds, around = lit) {
    const walls = [...around.map(o => grow(o, RING + TIP)), ...keep.map(o => grow(o, RING + 2))];
    const wide = area.r - area.l;
    for (const kind of kinds) {
      const ideal = Math.min(wide, kind.startsWith('wide') ? 600 : innerWidth >= 1500 ? 430 : 370);
      const widths = kind.startsWith('wide') ? [wide, 660, 600, 540, 500, 460, 420, 380] : [ideal, 420, 390, 340, 320, 300, 280, 260];
      let best = null;
      for (const w of new Set(widths.filter(x => x <= wide))) {
        const h = measure(w, kind);
        if (h > area.b - area.t) continue;
        // Any free spot can be slid until it touches something, so these cover them all.
        const xs = [area.l, area.r - w, mid(area.l, area.r) - w / 2], ys = [area.t, area.b - h, mid(area.t, area.b) - h / 2];
        if (around !== lit) for (const o of lit) ys.push(mid(o.t, o.b) - h / 2); // level with it, beside its sheet
        for (const o of walls) { xs.push(o.r, o.l - w, mid(o.l, o.r) - w / 2); ys.push(o.b, o.t - h, mid(o.t, o.b) - h / 2); }
        if (where) { xs.push(where.l); ys.push(where.t, where.b - h); }
        for (const x of new Set(xs)) for (const y of new Set(ys)) {
          const l = Math.ceil(clamp(x, area.l, area.r - w)), t = Math.ceil(clamp(y, area.t, area.b - h)), c = rect(l, t, l + w, t + h);
          if (walls.some(o => hits(c, o) && Math.min(c.r - o.l, o.r - c.l, c.b - o.t, o.b - c.t) > 1)) continue; // a rounded pixel doesn't matter
          const a = lit.length ? aim(c, lit, keep) : { cost: 0 };
          if (!a) continue;
          let cost = a.cost + Math.abs(w - ideal) * (wide < 460 ? 1 : 0.3) + Math.abs(mid(c.l, c.r) - mid(area.l, area.r)) * 0.05 + (lit.length ? 0 : Math.abs(mid(c.t, c.b) - mid(area.t, area.b)));
          for (const o of soft) if (hits(c, o)) cost += 35 * (Math.min(c.r, o.r) - Math.max(c.l, o.l)) * (Math.min(c.b, o.b) - Math.max(c.t, o.t)) / ((o.r - o.l) * (o.b - o.t));
          if (where && c.l === where.l && c.r === where.r && (c.t === where.t || c.b === where.b)) cost -= 120;
          if (!best || cost < best.cost) best = { ...c, w, kind, cost };
        }
      }
      if (best) return best;
    }
    return null;
  }

  // Move and shrink the table (and its menu). null puts it back.
  function camera(cam) {
    for (const id of ['game', 'menu']) {
      const el = $(id);
      el.style.transform = '';
      if (!cam) continue;
      const q = el.getBoundingClientRect();
      el.style.transformOrigin = `${-q.left}px ${-q.top}px`;
      el.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.s})`;
    }
  }
  const film = (list, cam) => list.map(o => rect(o.l * cam.s + cam.x, o.t * cam.s + cam.y, o.r * cam.s + cam.x, o.b * cam.s + cam.y));
  // Slide what matters against one side of the screen, no smaller than needed, and use the rest.
  function moveTable(area, lit, keep, kinds) {
    if (!lit.length && !keep.length) return null;
    const all = grow(union([...lit, ...keep]), RING - EDGE);
    for (let s = 1; s >= 0.4; s -= 0.06) {
      let best = null;
      for (const side of ['b', 't', 'l', 'r']) {
        const w = (all.r - all.l) * s, h = (all.b - all.t) * s;
        if (w > area.r - area.l || h > area.b - area.t) continue;
        const x = side === 'l' ? area.l : side === 'r' ? area.r - w : clamp(all.l * s + innerWidth * (1 - s) / 2, area.l, area.r - w);
        const y = side === 't' ? area.t : side === 'b' ? area.b - h : clamp(all.t * s + innerHeight * (1 - s) / 2, area.t, area.b - h);
        const cam = { s, x: x - all.l * s, y: y - all.t * s };
        const c = spot(area, film(lit, cam), film(keep, cam), [], kinds);
        const cost = c && c.cost + (Math.abs(cam.x) + Math.abs(cam.y)) * 0.2;
        if (c && (!best || cost < best.cost)) best = { c, cam, cost };
      }
      if (best) return s === 1 ? ease(best, area) : best;
    }
    return null;
  }
  // Then back towards its usual place, as far as the callout can follow.
  function ease({ c, cam }, area) {
    const back = (off, before, after) => (off < 0 ? Math.min(-off, after) : -Math.min(off, before));
    const x = back(cam.x, c.l - area.l, area.r - c.r), y = back(cam.y, c.t - area.t, area.b - c.b);
    return { c: { ...c, l: c.l + x, r: c.r + x, t: c.t + y, b: c.b + y }, cam: { s: 1, x: cam.x + x, y: cam.y + y } };
  }

  // With a sheet open, keep part of the screen free of it for the callout.
  const sheetOpen = () => document.querySelector('.overlay:not(.hidden) .sheet');
  function dock(on = true) {
    const root = document.documentElement.style;
    root.removeProperty('--dock-t'); root.removeProperty('--dock-r');
    if (!on || !sheetOpen()) return;
    const a = screenArea(), W = a.r - a.l, H = a.b - a.t;
    if (W > H || W >= 900) {
      const w = [300, 320, 340, 360, 380, 400, 420].find(x => measure(x, '') <= H) || 420;
      root.setProperty('--dock-r', `${innerWidth - a.r + w + TIP + RING + EDGE}px`);
    } else root.setProperty('--dock-t', `${a.t + measure(Math.min(W, 460), '') + TIP + RING}px`);
  }
  // Bring the target into view inside its sheet.
  function showTarget() {
    const el = targets().flatMap(find)[0], scroller = el?.closest('.sheet, .menu');
    dock();
    if (!scroller || el === scroller || el.closest('.sheet-actions')) return;
    scroller.scrollTop = 0;
    const s = scroller.getBoundingClientRect(), q = el.getBoundingClientRect();
    const room = s.height - (scroller.querySelector('.sheet-actions')?.offsetHeight || 0);
    if (q.bottom > s.top + room - 8) scroller.scrollTop = q.top - s.top - Math.max(12, (room - q.height) / 2);
  }

  // Work out where everything goes, with the table at rest. `labels`: whether to
  // stay clear of the "Pung" labels too, and give up rather than move the table.
  function plan(labels) {
    camera(null); dock();
    const { all, now } = asks ? controls() : { all: [], now: [] }, press = now.map(box);
    const keep = asks && steps[at].do.type === 'discard' ? [...handBox(), ...boxes('[data-bar="go"]')] : all.map(box);
    let lit = join(targets().flatMap(boxes));
    if (!lit.length || acted) lit = [...lit, ...press]; // once they have begun, what comes next counts as well
    const area = screenArea(), sheet = sheetOpen(), roomy = area.r - area.l >= 440;
    const kinds = ['', 'tight', ...(roomy ? ['wide'] : []), ...(acted ? [roomy ? 'wide mini' : 'tight mini'] : [])];
    const extra = labels ? visible('.bubble').map(el => grow(box(el), TIP)) : [];
    const free = !visible('.bubble').some(el => lit.some(o => hits(box(el), o)));
    if (sheet) {
      const q = box(sheet);
      if (!lit.length) lit = [q];
      const side = document.documentElement.style.getPropertyValue('--dock-r') && rect(Math.max(area.l, q.r), area.t, area.r, area.b); // the part kept free for it
      const c = (side && spot(side, lit, extra, [], kinds, [q])) || spot(area, lit, extra, [], kinds, [q]);
      if (c || labels) return c && { c, lit, keep, press, all, free };
      return { c: { l: area.l, t: area.t, w: Math.min(area.r - area.l, 420), kind: 'tight' }, lit, keep, press, all };
    }
    const c = spot(area, lit, [...keep, ...extra], lit.length ? ['#hand', '.tile.last', '#status', '#menu'].flatMap(boxes) : [], kinds);
    if (c || labels) return c && { c, lit, keep, press, all, free };
    const moved = moveTable(area, lit, keep, kinds);
    if (moved) return { c: moved.c, cam: moved.cam, lit: film(lit, moved.cam), keep: film(keep, moved.cam), press: film(press, moved.cam), all };
    return { c: { l: area.l, t: area.t, w: Math.min(area.r - area.l, 420), kind: 'tight' }, lit, keep, press, all }; // no real screen is this small
  }

  function place() {
    if (mode !== 'show') return;
    const { c, cam, lit, keep, press, all } = plan(true) || plan(false);
    if (cam) camera(cam);
    borrow(all);
    where = c;
    dress(c.w, c.kind);
    card.style.left = `${c.l}px`; card.style.top = `${c.t}px`;
    let a = lit.length && c.b ? aim(c, lit, keep) : null;
    // From below the row of buttons, an arrow through it would seem to mean the wrong button.
    if (a && press.length && boxes('[data-bar]').some(o => crosses(a.line, o))) a = aim(c, press, []) || a;
    arrow.classList.toggle('hidden', !a);
    if (a) {
      const [x, y, turn] = { up: [a.pos, c.t - 7, 0], down: [a.pos, c.b + 7, 180], left: [c.l - 7, a.pos, -90], right: [c.r + 7, a.pos, 90] }[a.side];
      arrow.style.cssText = `left:${x - 14}px; top:${y - 7}px; transform:rotate(${turn}deg)`;
    }
    const onScreen = o => rect(Math.max(o.l, RING), Math.max(o.t, RING), Math.min(o.r, innerWidth - RING), Math.min(o.b, innerHeight - RING));
    const around = (list, by) => list.map(o => onScreen(grow(o, by))).filter(o => o.r > o.l && o.b > o.t);
    dim.firstElementChild.innerHTML = `<rect width="100%" height="100%" fill="#fff"/>${around([...lit, ...keep], 3).map(o => `<rect x="${o.l}" y="${o.t}" width="${o.r - o.l}" height="${o.b - o.t}"/>`).join('')}`;
    dim.classList.remove('hidden');
    const next = around(press, 1), same = (a, b) => ['l', 't', 'r', 'b'].every(k => Math.abs(a[k] - b[k]) < 5);
    const ring = (o, cls) => `<div class="coach-ring ${cls}" style="left:${o.l}px; top:${o.t}px; width:${o.r - o.l}px; height:${o.b - o.t}px"></div>`;
    rings.innerHTML = around(lit, 3).filter(o => !next.some(n => same(n, o))).map(o => ring(o, '')).join('') + next.map(o => ring(o, 'press')).join('');
  }

  // Follow the table: whatever changes on the page, look everything up again.
  let raf = 0;
  const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };
  new MutationObserver(list => { if (list.some(m => !ours(m.target))) later(); })
    .observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  for (const type of ['transitionend', 'animationend', 'scroll']) document.addEventListener(type, e => { if (!ours(e.target)) later(); }, true);
  const resized = () => { sizes.clear(); where = null; later(); };
  addEventListener('resize', () => { requestAnimationFrame(resized); setTimeout(resized, 320); }); // after the page has fitted the table, both times
  document.fonts?.ready.then(resized);

  /* ── What they do ── */
  // The second half of a double tap can land on something else, now that a new callout is up.
  const justShown = ms => performance.now() - shownAt < ms;
  let nudgedAt = 0;
  function nudge(wrong) { // wrong: a real move, but not this one
    if (justShown(700) || performance.now() - nudgedAt < 80) return; // ...or one press, reported twice
    nudgedAt = performance.now();
    Sound.unlock();
    if (asks) {
      if (wrong && ++misses === 3) { drawCard(); place(); } // now with a Skip button
      reply(wrong);
    } else { say.textContent = ''; say.textContent = 'Use the buttons in the callout to go on.'; }
    const part = card.querySelector('.coach-ask') || card.querySelector('.btn.primary');
    part.classList.remove('shake'); void part.offsetWidth; part.classList.add('shake');
    if (!asks) setTimeout(() => part.classList.remove('shake'), 900);
  }
  // Show the reply to a wrong move, or the hint again.
  function reply(wrong) {
    const ask = card.querySelector('.coach-ask');
    if (!ask) return;
    ask.classList.toggle('oops', wrong);
    for (const el of ask.children) {
      const on = el.classList.contains('wrong') === wrong;
      el.classList.toggle('on', on);
      on ? el.removeAttribute('aria-hidden') : el.setAttribute('aria-hidden', 'true');
    }
  }

  // The page's requests, in the server's place.
  tutorial = {
    async post(path, body) {
      const want = mode === 'show' && asks && steps[at].do;
      if (path !== 'action' || !want) return;
      const right = body.type === want.type && (body.type === 'discard' ? sameTile(body.tile, want.tile)
        : ['tile', 'start'].every(k => want[k] === undefined || want[k] === body[k]));
      if (body.type === 'hold' || body.type === 'release') S.actions.holding = body.type === 'hold';
      else if (!right) { nudge(true); renderGame(); } // a lifted tile goes back
      if (right) done();
    },
  };

  const press = {
    next: () => { if (at < last) go(at + 1, 'on'); },
    back: () => { if (at) go(at - 1, 'jump'); },
    skip: () => go(at, 'jump'),
    again: () => go(0, 'jump'),
    part2: () => go(steps.findIndex(s => s.part === 2), 'jump'),
    rules() {
      mode = 'rules';
      clear();
      $('rules').classList.remove('hidden');
      $('rules').querySelector('.sheet').scrollTop = 0;
      $('rules').querySelector('[data-close]').focus({ preventScroll: true });
    },
  };
  // After reading the rules, back to the last callout.
  const closeRules = () => setTimeout(() => {
    if (mode !== 'rules' || !$('rules').classList.contains('hidden')) return;
    mode = 'show'; card.classList.remove('hidden'); place();
    card.querySelector('[data-coach="rules"]').focus({ preventScroll: true });
  });

  function mayPress(el) {
    if (mode === 'rules') return !!el.closest('#rules');
    if (mode !== 'show' || !asks) return false;
    const { all, also = [] } = controls();
    return [...all, ...also].some(x => x.contains(el));
  }
  // Phones hand a tap to the nearest link or button. One that began on the table, close to
  // the callout, is still meant for the table, and must not leave the tutorial.
  let down = null;
  addEventListener('pointerdown', e => { down = { el: document.elementFromPoint(e.clientX, e.clientY), at: e.timeStamp }; }, true); // e.target has been moved already
  addEventListener('click', e => {
    const el = e.target, on = e.detail && down && e.timeStamp - down.at < 1000 ? down.el : null; // a screen reader may click without pressing
    down = null;
    if (ours(el) && on?.isConnected && !ours(on)) {
      e.preventDefault(); e.stopImmediatePropagation();
      on.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    } else if (ours(el)) { // the page doesn't need to know
      e.stopImmediatePropagation();
      Sound.unlock();
      if (mode === 'show' && justShown(el.closest('a') ? 900 : 350)) return e.preventDefault(); // leaving by accident costs the most
      const key = el.closest('[data-coach]')?.dataset.coach;
      if (key) press[key]();
    } else if (!mayPress(el)) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (mode === 'show') nudge(!!el.closest('button, a, .tile[data-id], .seat, .pond'));
    } else if (mode === 'rules') closeRules();
    else {
      acted = true;
      reply(false);
      if (steps[at].do.tap) done();
    }
  }, true);
  for (const type of ['auxclick', 'submit']) addEventListener(type, e => { if (!ours(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  // A button that is switched off gives no click.
  addEventListener('pointerup', e => { if (mode === 'show' && e.target.closest?.('button:disabled')) nudge(true); }, true);

  /* ── Keyboard and screen readers ── */
  // Tiles and player cards aren't buttons. Lend those this step needs the manners of one.
  function giveBack() { for (const el of borrowed) for (const a of ['tabindex', 'role', 'aria-label']) el.removeAttribute(a); borrowed = []; }
  function borrow(els) {
    borrowed = borrowed.filter(el => el.isConnected);
    if (borrowed.some(el => !els.includes(el))) giveBack();
    for (const el of els) {
      if (borrowed.includes(el) || el.matches('button, a, input')) continue;
      el.tabIndex = 0; el.setAttribute('role', 'button');
      if (el.title) el.setAttribute('aria-label', el.title);
      borrowed.push(el);
    }
  }
  // Tab goes round the callout and whatever this step lets them press.
  function tab(back) {
    if (mode === 'play' && watch.classList.contains('hidden')) return;
    const list = [...(mode === 'play' ? watch : card).querySelectorAll('a, button')];
    if (mode === 'show' && asks) list.push(...controls().all.filter(el => !el.disabled));
    if (!list.length) return;
    const i = list.indexOf(document.activeElement);
    list[back ? (i < 1 ? list.length : i) - 1 : (i + 1) % list.length].focus();
  }
  addEventListener('keydown', e => {
    const el = e.target, want = mode === 'show' && asks && steps[at].do, enter = e.key === 'Enter' || e.key === ' ';
    const mine = fn => { e.stopImmediatePropagation(); if (fn) { e.preventDefault(); if (!e.repeat) fn(); } }; // the page doesn't get this key
    if (e.ctrlKey || e.metaKey || e.altKey) return mine();
    if (mode === 'rules') return mine(e.key === 'Escape' ? () => { $('rules').classList.add('hidden'); closeRules(); } : null);
    if (e.key === 'Tab') {
      if (want?.type === 'pass' && !e.shiftKey && layout() === 'desk') return; // the game's own key for Pass
      e.stopImmediatePropagation(); e.preventDefault(); return tab(e.shiftKey);
    }
    if (mode !== 'show') return mine();
    if (enter && borrowed.includes(el)) return mine(() => { el.click(); if (selected !== null) document.querySelector('[data-bar="go"]')?.focus(); });
    if (enter && el.closest?.('a, button')) return mine(); // it presses whatever has the focus
    if (!want) {
      if (enter || e.key === 'ArrowRight') return mine(at < last ? press.next : null);
      return mine(e.key === 'ArrowLeft' ? press.back : null);
    }
    // The game's own keys work where the step has a use for them. What they press is checked like any other press.
    const arrows = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
    if (want.type === 'discard' ? e.key === 'Escape' && selected === null : arrows || (enter && want.type !== 'nextHand')) return mine(e.key === 'ArrowLeft' ? press.back : null);
    if (e.repeat && !arrows) mine();
  }, true);

  /* ── Start, once the callouts have their looks ── */
  document.documentElement.classList.add('tutorial');
  const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/tutorial.css' });
  css.onload = css.onerror = () => go(Math.max(0, steps.findIndex(s => s.id === history.state?.step)), 'jump');
  document.head.append(css);
})();
