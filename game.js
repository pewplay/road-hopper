// ================================================================
//  ROAD HOPPER — PewPlay
//  @bg #6fb84a
//  @accent #ffd23f
//  @files art.js
//  Salta in avanti tra strade trafficate e fiumi con tronchi.
//  Infinito: ogni riga superata è un punto. Non fermarti troppo.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, rand } = PP;
  const A = PP.art;

  const GAME_ID = 'road-hopper';
  const COLS = 9;
  const CAR_COLORS = ['#e8463c', '#2f7fe0', '#f2c43a', '#9a5ee0', '#f08a2e', '#3cbf63', '#e9e4d8'];

  let lanes, hero, best, score, camY, dead, deadT, idleT, coins, rnd;
  let geo = {};

  // corsie: 'grass' (con alberi), 'road' (auto), 'river' (tronchi), 'rail' (treno)
  function makeLane(i) {
    if (i < 3) return { type: 'grass', trees: i === 0 ? [] : [0, COLS - 1] };
    const prev = lanes[i - 1];
    const diff = Math.min(1, i / 140);
    const r = rnd();
    let type = r < 0.3 ? 'grass' : r < 0.68 ? 'road' : r < 0.9 ? 'river' : 'rail';
    if (prev && prev.type === 'river' && type === 'river' && rnd() < 0.5) type = 'grass';
    const lane = { type };
    if (type === 'grass') { lane.trees = []; for (let x = 0; x < COLS; x++) if (rnd() < 0.18 + diff * 0.1) lane.trees.push(x); lane.coin = rnd() < 0.2 ? Math.floor(rnd() * COLS) : -1; if (lane.trees.includes(lane.coin)) lane.coin = -1; }
    if (type === 'road') { lane.dir = rnd() < 0.5 ? -1 : 1; lane.speed = (1.4 + rnd() * 1.8 + diff * 2.2) * lane.dir; lane.items = []; const n = 1 + Math.floor(rnd() * (2 + diff * 2)); const len = rnd() < 0.2 ? 2.2 : 1.3; for (let k = 0; k < n; k++) lane.items.push({ x: k * (COLS + 4) / n + rnd() * 2, len, color: CAR_COLORS[Math.floor(rnd() * CAR_COLORS.length)] }); }
    if (type === 'river') { lane.dir = rnd() < 0.5 ? -1 : 1; lane.speed = (1 + rnd() * 1.2 + diff) * lane.dir; lane.items = []; const n = 2 + Math.floor(rnd() * 2); for (let k = 0; k < n; k++) lane.items.push({ x: k * (COLS + 4) / n, len: 2 + Math.floor(rnd() * 2) }); }
    if (type === 'rail') { lane.dir = rnd() < 0.5 ? -1 : 1; lane.speed = 22 * lane.dir; lane.items = []; lane.timer = 2 + rnd() * 4; lane.warn = 0; }
    return lane;
  }
  function ensure(n) { while (lanes.length < n) lanes.push(makeLane(lanes.length)); }

  function start() {
    rnd = A.rng(Math.floor(Math.random() * 1e9));
    lanes = []; ensure(40);
    hero = { x: 4, y: 0, fx: 4, fy: 0, t: 1, dir: 0, ride: null };
    score = 0; camY = 0; dead = false; deadT = 0; idleT = 0; coins = 0;
    best = store.get('best', 0);
  }

  function hop(dx, dy) {
    if (dead || hero.t < 0.85) return;
    const nx = Math.round(hero.x) + dx, ny = hero.y + dy;
    if (nx < 0 || nx >= COLS || ny < 0) return;
    if (ny < Math.floor(camY) - 1) return;
    ensure(ny + 30);
    const L = lanes[ny];
    if (L.type === 'grass' && L.trees.includes(nx)) { sfx.tone(160, 0.04, 'square', 0.03); hero.dir = dx ? (dx > 0 ? 3 : 2) : dy > 0 ? 0 : 1; return; }
    hero.fx = hero.x; hero.fy = hero.y; hero.x = nx; hero.y = ny; hero.t = 0; hero.dir = dx ? (dx > 0 ? 3 : 2) : dy > 0 ? 0 : 1;
    idleT = 0;
    sfx.tone(520 + (ny % 3) * 40, 0.04, 'triangle', 0.06);
    if (ny > score) { score = ny; }
    if (L.type === 'grass' && L.coin === nx) { L.coin = -1; coins++; score += 0; sfx.tone(990, 0.08, 'sine', 0.08); PP.floatText('+1 coin', PP.W / 2, PP.H / 2, '#ffd23f', 16); }
  }
  function die(how) {
    if (dead) return;
    dead = true; deadT = 0;
    if (how === 'car' || how === 'train') { PP.shake = 10; sfx.noise(0.3, 0.2, 800); }
    else if (how === 'water') { sfx.noise(0.4, 0.15, 2400); const p = toScreen(hero.x, hero.y); PP.burst(p.x, p.y, ['#bfe9ff', '#fff', '#4fb1e8'], 30, 220, 3, 0.7, 300); }
    else sfx.tone(180, 0.3, 'sawtooth', 0.06, 80);
    hero.how = how;
    const rec = score > best;
    if (rec) { best = score; store.set('best', score); }
    store.set('coins', store.get('coins', 0) + coins);
    setTimeout(() => sfx.lose(), 300);
    PP.game.overDelay = 900;
    PP.result({ title: how === 'water' ? 'Splash!' : how === 'eagle' ? 'Too slow!' : 'Squashed!', score, label: 'rows crossed', record: rec && score > 0, best,
      stats: [{ label: 'Coins', value: coins }, { label: 'Total coins', value: store.get('coins', 0) }] });
  }

  // ── GEOMETRIA ───────────────────────────────────
  function layout() {
    const W = PP.W, H = PP.H;
    const c = Math.min(W / COLS, H / 9.5);
    geo = { W, H, c, x0: (W - c * COLS) / 2, base: H - c * 2.6 };
  }
  // vista leggermente prospettica: le corsie lontane si rimpiccioliscono un po'
  const toScreen = (x, y) => ({ x: geo.x0 + (x + 0.5) * geo.c, y: geo.base - (y - camY) * geo.c * 0.86 });

  function draw(ctx, W, H) {
    layout();
    if (!lanes) { rnd = A.rng(7); lanes = []; ensure(30); hero = { x: 4, y: 0, fx: 4, fy: 0, t: 1, dir: 0 }; camY = 0; score = 0; }
    const { c, x0 } = geo, lh = c * 0.86;
    ctx.fillStyle = '#5c9e3c'; ctx.fillRect(0, 0, W, H);
    const first = Math.max(0, Math.floor(camY) - 4), last = Math.floor(camY + H / lh) + 2;
    ensure(last + 2);
    for (let y = last; y >= first; y--) {
      const L = lanes[y], top = toScreen(0, y).y - lh / 2;
      if (L.type === 'grass') {
        A.fillTex(ctx, 'grass', { color: y % 2 ? '#79bf4f' : '#71b649', seed: 2, scale: 0.5 }, 0, top, W, lh + 1, 0, -y * lh);
      } else if (L.type === 'road' || L.type === 'rail') {
        A.fillTex(ctx, 'stone', { color: L.type === 'road' ? '#4a4d55' : '#6b5f52', seed: 7, scale: 0.6 }, 0, top, W, lh + 1, 0, -y * lh);
        if (L.type === 'road') {
          const nx = lanes[y + 1], pv = lanes[y - 1];
          ctx.fillStyle = 'rgba(240,235,220,.7)';
          if (nx && nx.type === 'road') for (let x = 0; x < W; x += c) ctx.fillRect(x + c * 0.2, top - 1.5, c * 0.5, 3);
          if (!pv || pv.type !== 'road') { ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(0, top + lh - 3, W, 3); }
        } else {
          for (let x = -c; x < W + c; x += c * 0.5) { ctx.fillStyle = '#5a3a22'; ctx.fillRect(x, top + lh * 0.18, c * 0.18, lh * 0.64); }
          ctx.fillStyle = '#b8bcc4'; ctx.fillRect(0, top + lh * 0.28, W, 3); ctx.fillRect(0, top + lh * 0.68, W, 3);
          if (L.warn > 0) { const on = Math.sin(PP.time * 18) > 0; ctx.fillStyle = on ? '#ff3b3b' : '#5a0000'; ctx.beginPath(); ctx.arc(x0 - 8 < 10 ? 14 : x0 - 8, top + lh / 2, 6, 0, Math.PI * 2); ctx.fill(); if (on) A.glow(ctx, x0 - 8 < 10 ? 14 : x0 - 8, top + lh / 2, 30, '#ff3b3b', 0.6); }
        }
      } else {
        const g = ctx.createLinearGradient(0, top, 0, top + lh); g.addColorStop(0, '#3a9ad9'); g.addColorStop(1, '#2a7fc0');
        ctx.fillStyle = g; ctx.fillRect(0, top, W, lh + 1);
        ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 2;
        for (let x = ((PP.time * 30 * L.dir) % (c * 1.5)) - c * 1.5; x < W; x += c * 1.5) { ctx.beginPath(); ctx.moveTo(x, top + lh * 0.5); ctx.quadraticCurveTo(x + c * 0.2, top + lh * 0.4, x + c * 0.4, top + lh * 0.5); ctx.stroke(); }
        ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(0, top, W, 4);
      }
    }
    // oggetti per corsia, da dietro in avanti
    for (let y = last; y >= first; y--) {
      const L = lanes[y], cy = toScreen(0, y).y;
      if (L.type === 'grass') {
        for (const tx of L.trees) tree(ctx, toScreen(tx, y).x, cy, c);
        if (L.coin >= 0) { const p = toScreen(L.coin, y); const s = Math.abs(Math.cos(PP.time * 3)); ctx.save(); ctx.translate(p.x, cy - c * 0.1); ctx.scale(Math.max(0.15, s), 1); A.ball(ctx, 0, 0, c * 0.18, '#ffd23f', { light: 0.5 }); ctx.restore(); }
      }
      if (L.items) for (const it of L.items) {
        const px = x0 + it.x * c;
        if (L.type === 'road') car(ctx, px, cy, it.len * c, c, it.color, L.dir);
        if (L.type === 'river') log(ctx, px, cy, it.len * c, c);
        if (L.type === 'rail') train(ctx, px, cy, it.len * c, c, L.dir);
      }
      if (Math.round(hero.y) === y || (hero.t < 1 && hero.fy === y)) if (y === hero.y) drawHero(ctx);
    }
    // bordo: la nebbia ai lati mostra i limiti
    const fog = (x, w, a, b) => { const g = ctx.createLinearGradient(x, 0, x + w, 0); g.addColorStop(0, a); g.addColorStop(1, b); ctx.fillStyle = g; ctx.fillRect(x, 0, w, H); };
    ctx.fillStyle = 'rgba(10,18,12,.42)'; ctx.fillRect(0, 0, x0, H); ctx.fillRect(x0 + COLS * c, 0, W - x0 - COLS * c, H);
    fog(x0, c * 0.4, 'rgba(10,18,12,.42)', 'rgba(10,18,12,0)'); fog(x0 + COLS * c - c * 0.4, c * 0.4, 'rgba(10,18,12,0)', 'rgba(10,18,12,.42)');
    // aquila se si resta fermi
    if (hero.how === 'eagle' && dead) { const p = toScreen(hero.x, hero.y); const k = clamp(deadT * 2, 0, 1); eagle(ctx, p.x, lerp(-c, p.y, k), c * (1.6 - k * 0.3)); }
    PP.drawFx();
    PP.text(`${score}`, 16, 34, 34, '#fff', 'left', 900);
    PP.text(`best ${Math.max(best || 0, score)}${coins ? ` · ${coins} coins` : ''}`, 16, 60, 12, 'rgba(255,255,255,.85)', 'left', 700);
    A.vignette(ctx, W, H, 0.35);
  }
  function drawHero(ctx) {
    const t = clamp(hero.t, 0, 1);
    const x = lerp(hero.fx, hero.x, t) + (hero.ride ? 0 : 0), y = lerp(hero.fy, hero.y, t);
    const p = toScreen(x, y), c = geo.c, jump = Math.sin(t * Math.PI) * c * 0.35;
    if (dead && (hero.how === 'water')) return;
    if (dead && hero.how !== 'eagle') { ctx.save(); ctx.translate(p.x, p.y); ctx.scale(1.4, 0.25); A.ball(ctx, 0, 0, c * 0.32, '#f4f1ea'); ctx.restore(); return; }
    A.shadow(ctx, p.x, p.y + c * 0.18, c * 0.3 * (1 - jump / c), c * 0.1, 0.4);
    // pulcino: corpo, ali, becco, cresta
    const by = p.y - jump;
    A.ball(ctx, p.x, by, c * 0.3, '#ffe36a', { light: 0.5 });
    ctx.fillStyle = '#ffd23f'; ctx.beginPath(); ctx.ellipse(p.x - c * 0.26, by + c * 0.04, c * 0.08, c * 0.14, 0.4, 0, Math.PI * 2); ctx.ellipse(p.x + c * 0.26, by + c * 0.04, c * 0.08, c * 0.14, -0.4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#e8463c'; ctx.beginPath(); ctx.arc(p.x - c * 0.05, by - c * 0.3, c * 0.06, 0, 7); ctx.arc(p.x + c * 0.05, by - c * 0.32, c * 0.06, 0, 7); ctx.fill();
    const fx = [0, 0, -1, 1][hero.dir], fy = [1, -1, 0, 0][hero.dir];
    if (hero.dir !== 1) {
      ctx.fillStyle = '#1d1d24'; ctx.beginPath(); ctx.arc(p.x - c * 0.1 + fx * c * 0.1, by - c * 0.06, c * 0.035, 0, 7); ctx.arc(p.x + c * 0.1 + fx * c * 0.1, by - c * 0.06, c * 0.035, 0, 7); ctx.fill();
      ctx.fillStyle = '#f08a2e'; ctx.beginPath(); ctx.moveTo(p.x + fx * c * 0.2 - c * 0.06, by + c * 0.02); ctx.lineTo(p.x + fx * c * 0.34, by + c * 0.07 + fy * c * 0.04); ctx.lineTo(p.x + fx * c * 0.2 - c * 0.06, by + c * 0.12); ctx.fill();
    }
  }
  function tree(ctx, x, y, c) {
    A.shadow(ctx, x + c * 0.08, y + c * 0.22, c * 0.38, c * 0.14, 0.4);
    ctx.fillStyle = '#6b4426'; ctx.fillRect(x - c * 0.07, y - c * 0.05, c * 0.14, c * 0.28);
    A.ball(ctx, x, y - c * 0.32, c * 0.34, '#3f8f3a', { light: 0.35 });
    A.ball(ctx, x - c * 0.12, y - c * 0.5, c * 0.22, '#4fa646', { light: 0.35 });
  }
  function car(ctx, x, y, w, c, col, dir) {
    const h = c * 0.62;
    ctx.save(); ctx.translate(x + w / 2, y); if (dir < 0) ctx.scale(-1, 1);
    A.shadow(ctx, 0, h * 0.42, w * 0.5, h * 0.2, 0.45);
    ctx.fillStyle = '#16181c'; for (const s of [-0.3, 0.3]) { ctx.beginPath(); ctx.arc(s * w, h * 0.32, h * 0.18, 0, 7); ctx.fill(); }
    const g = ctx.createLinearGradient(0, -h * 0.6, 0, h * 0.4); g.addColorStop(0, A.shade(col, 0.3)); g.addColorStop(1, A.shade(col, -0.3));
    ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(-w / 2, -h * 0.2, w, h * 0.5, h * 0.18); ctx.fill();
    ctx.beginPath(); ctx.roundRect(-w * 0.28, -h * 0.58, w * 0.5, h * 0.44, h * 0.16); ctx.fill();
    ctx.fillStyle = '#bfe3ff'; ctx.beginPath(); ctx.roundRect(-w * 0.22, -h * 0.52, w * 0.38, h * 0.3, h * 0.1); ctx.fill();
    ctx.fillStyle = '#fff6c8'; ctx.fillRect(w / 2 - 4, -h * 0.08, 4, h * 0.14);
    ctx.restore();
  }
  function log(ctx, x, y, w, c) {
    const h = c * 0.56;
    ctx.save(); ctx.beginPath(); ctx.roundRect(x + 2, y - h / 2, w - 4, h, h / 2); ctx.clip();
    A.fillTex(ctx, 'wood', { color: '#8a5a33', dark: '#5a3418', rings: 30, seed: 9, warp: 0.4 }, x, y - h / 2, w, h);
    const g = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2); g.addColorStop(0, 'rgba(255,230,190,.3)'); g.addColorStop(1, 'rgba(0,0,0,.35)'); ctx.fillStyle = g; ctx.fillRect(x, y - h / 2, w, h);
    ctx.restore();
    ctx.fillStyle = '#c9965d'; ctx.beginPath(); ctx.ellipse(x + w - 4, y, h * 0.18, h * 0.46, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#7a4a22'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(x + w - 4, y, h * 0.09, h * 0.24, 0, 0, Math.PI * 2); ctx.stroke();
  }
  function train(ctx, x, y, w, c, dir) {
    const h = c * 0.7;
    A.shadow(ctx, x + w / 2, y + h * 0.4, w * 0.5, h * 0.2, 0.5);
    for (let k = 0; k * c * 3 < w; k++) {
      const cx = x + k * c * 3, cw = Math.min(c * 2.9, x + w - cx);
      const g = ctx.createLinearGradient(0, y - h * 0.6, 0, y + h * 0.4); g.addColorStop(0, '#e8463c'); g.addColorStop(1, '#8c1f1a');
      ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(cx, y - h * 0.6, cw, h, 6); ctx.fill();
      ctx.fillStyle = '#bfe3ff'; for (let wx = cx + c * 0.3; wx < cx + cw - c * 0.5; wx += c * 0.7) ctx.fillRect(wx, y - h * 0.45, c * 0.4, h * 0.3);
      ctx.fillStyle = '#f2c43a'; ctx.fillRect(cx, y + h * 0.05, cw, h * 0.08);
    }
  }
  function eagle(ctx, x, y, s) {
    ctx.fillStyle = '#4a3020';
    ctx.beginPath(); ctx.moveTo(x - s, y - s * 0.1); ctx.quadraticCurveTo(x - s * 0.4, y - s * 0.6, x, y - s * 0.1); ctx.quadraticCurveTo(x + s * 0.4, y - s * 0.6, x + s, y - s * 0.1); ctx.quadraticCurveTo(x, y + s * 0.2, x - s, y - s * 0.1); ctx.fill();
    A.ball(ctx, x, y - s * 0.05, s * 0.18, '#f4f1ea');
  }

  // ── INPUT ───────────────────────────────────────
  let sw = null;
  function pointerDown(p) { sw = { x: p.x, y: p.y }; }
  function pointerUp(p) {
    if (!sw) return;
    const dx = p.x - sw.x, dy = p.y - sw.y; sw = null;
    if (Math.hypot(dx, dy) < 22) return hop(0, 1);
    if (Math.abs(dx) > Math.abs(dy)) hop(Math.sign(dx), 0); else hop(0, dy < 0 ? 1 : -1);
  }
  function keyDown(code) {
    const d = { ArrowUp: [0, 1], KeyW: [0, 1], Space: [0, 1], ArrowDown: [0, -1], KeyS: [0, -1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] }[code];
    if (d) hop(...d);
  }

  function update(dt) {
    if (!lanes) return;
    if (dead) { deadT += dt; return; }
    hero.t = Math.min(1, hero.t + dt * 8);
    // la telecamera segue e avanza piano da sola
    const target = Math.max(camY + dt * Math.min(0.8, 0.25 + score / 300), hero.y - 2.2);
    camY = lerp(camY, target, Math.min(1, dt * 4));
    idleT += dt;
    for (let y = Math.max(0, Math.floor(camY) - 4); y < camY + 14; y++) {
      const L = lanes[y]; if (!L || !L.items) continue;
      if (L.type === 'rail') {
        L.timer -= dt;
        if (L.timer < 1.2 && !L.items.length) { if (L.warn <= 0) sfx.tone(880, 0.05, 'square', 0.04); L.warn = 1; }
        if (L.timer <= 0 && !L.items.length) { L.items.push({ x: L.dir > 0 ? -12 : COLS, len: 10 }); sfx.noise(0.6, 0.08, 400); }
        for (const it of L.items) it.x += L.speed * dt;
        if (L.items.length && (L.items[0].x > COLS + 2 || L.items[0].x < -14)) { L.items = []; L.timer = 3 + rnd() * 5; L.warn = 0; }
      } else for (const it of L.items) { it.x += L.speed * dt; const span = COLS + 4; if (it.x > COLS + 1) it.x -= span + it.len; if (it.x < -it.len - 1) it.x += span + it.len; }
    }
    // collisioni nella corsia dell'eroe (a salto concluso)
    const L = lanes[hero.y];
    if (hero.t > 0.7) {
      const hx = hero.x + 0.5;
      if (L.type === 'road' || L.type === 'rail') { for (const it of L.items) if (hx > it.x + 0.12 && hx < it.x + it.len - 0.12) return die(L.type === 'rail' ? 'train' : 'car'); }
      if (L.type === 'river') {
        const on = L.items.find(it => hx > it.x + 0.05 && hx < it.x + it.len - 0.05);
        if (!on) return die('water');
        if (hero.t >= 1) { hero.x += L.speed * dt; hero.fx = hero.x; if (hero.x < -0.4 || hero.x > COLS - 0.6) return die('water'); }
      } else if (hero.t >= 1) hero.x = Math.round(hero.x);
    }
    if (hero.y < camY - 2.4) die('eagle');
    if (idleT > 9 && hero.y < camY + 1) die('eagle');
  }

  function demo(n) {
    start();
    const k = [0, 14, 40, 3][n];
    for (let s = 0; s < k; s++) { hero.t = 1; const L = lanes[hero.y + 1]; if (L.type === 'grass' && L.trees.includes(hero.x)) { hero.x = (hero.x + 1) % COLS; } hop(0, 1); hero.t = 1; }
    for (const L of lanes) if (L.type === 'river' && L.items) { /* metti un tronco sotto l'eroe */ }
    const L = lanes[hero.y]; if (L.type !== 'grass') { L.type = 'grass'; L.trees = []; L.items = null; L.coin = -1; }
    camY = hero.y - 2.2; score = hero.y; coins = [0, 2, 5, 0][n];
  }

  function icon(c, S) {
    ctx2 = c;
    c.fillStyle = '#79bf4f'; c.fillRect(0, 0, S, S);
    A.fillTex(c, 'stone', { color: '#4a4d55', seed: 7 }, 0, S * 0.12, S, S * 0.3);
    c.fillStyle = 'rgba(240,235,220,.7)'; for (let x = 0; x < S; x += S / 4) c.fillRect(x + S * 0.04, S * 0.26, S * 0.12, S * 0.02);
    car(c, S * 0.05, S * 0.27, S * 0.4, S * 0.4, '#2f7fe0', 1);
    const g = c.createLinearGradient(0, S * 0.62, 0, S); g.addColorStop(0, '#3a9ad9'); g.addColorStop(1, '#2a7fc0'); c.fillStyle = g; c.fillRect(0, S * 0.66, S, S * 0.34);
    log(c, S * 0.5, S * 0.83, S * 0.48, S * 0.32);
    A.ball(c, S * 0.5, S * 0.52, S * 0.13, '#ffe36a');
    c.fillStyle = '#e8463c'; c.beginPath(); c.arc(S * 0.48, S * 0.39, S * 0.025, 0, 7); c.arc(S * 0.52, S * 0.385, S * 0.025, 0, 7); c.fill();
    c.fillStyle = '#1d1d24'; c.beginPath(); c.arc(S * 0.46, S * 0.5, S * 0.015, 0, 7); c.arc(S * 0.54, S * 0.5, S * 0.015, 0, 7); c.fill();
    c.fillStyle = '#f08a2e'; c.beginPath(); c.moveTo(S * 0.47, S * 0.53); c.lineTo(S * 0.5, S * 0.57); c.lineTo(S * 0.53, S * 0.53); c.fill();
  }
  let ctx2 = null;

  PP.run({
    id: GAME_ID,
    title: 'Road Hopper',
    intro: 'Hop forward across busy roads, rushing rivers and railway tracks.\nRide the logs, dodge the traffic — and don\'t stand still for too long.',
    stats: () => [{ label: 'Best', value: store.get('best', 0), hi: true }, { label: 'Coins', value: store.get('coins', 0) }],
    playLabel: 'Hop!',
    pauseText: () => `${score} rows`,
    start, update, draw, pointerDown, pointerUp, keyDown, demo, icon,
  });
})();
