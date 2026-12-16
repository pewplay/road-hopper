/* Road Hopper — PewPlay original endless crossing, revised shell.
 * Core kept from the original game: a chick hops one row at a time
 * over 9 columns of grass (trees, coins), roads (cars and vans),
 * rivers (ride the logs) and railway tracks (flashing warning,
 * then a train); every new row is a point, traffic speeds up with
 * distance (difficulty ramps over 140 rows), the camera creeps
 * forward and an eagle takes you if you idle too long or fall too
 * far behind. Lane mix, speeds, collision margins and the old
 * saves (best / coins / muted) are the original ones.
 * Zero-bar HUD: mode top-left (doubles as the eagle warning), big
 * Rows/Best/Coins scoreboard top-centre, red fullscreen +
 * pause/sound top-right (also in the menu); the hop pad is
 * touch-only and ghost-semitransparent at rest.
 * Revision: common pp-start/pp-panel shell, light/dark meadow,
 * three modes (Gentle slower traffic + patient eagle / Classic the
 * original numbers / Swift x1.5 faster with a keener eagle),
 * buffered hops (a tap during a hop is queued, not dropped),
 * explained blocked hops, eagle shadow + warning panel before it
 * strikes, train warning signs at both edges, Continue autosave
 * of the whole run, fixed-step simulation at 120 Hz, true pause
 * (the old lose-jingle timer fired during pause), grass lanes
 * guaranteed to keep a way through, shapes on cars/coins/signs so
 * nothing is colour alone. Everything (art, sound) is code. */
(function () {
  'use strict';

  var GAME_ID = 'road-hopper';
  var TAU = Math.PI * 2;
  var COLS = 9;
  var CAR_COLORS = ['#e8463c', '#2f7fe0', '#f2c43a', '#9a5ee0', '#f08a2e', '#3cbf63', '#e9e4d8'];

  /* Storage: keys prefixed with the game id. Old keys kept with
     their formats (JSON-encoded, as the old kit wrote them): the
     old best is the Classic best, coins is the lifetime total. */
  var store = {
    get: function (k, d) {
      try {
        var v = localStorage.getItem(GAME_ID + ':' + k);
        if (v === null) return d;
        try { return JSON.parse(v); } catch (e) { return v; }
      } catch (e) { return d; }
    },
    set: function (k, v) {
      try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) { /* ignore */ }
    },
    del: function (k) {
      try { localStorage.removeItem(GAME_ID + ':' + k); } catch (e) { /* ignore */ }
    }
  };

  var MODES = {
    gentle:  { label: 'Gentle',  speed: 0.78, cam: 0.7,  idle: 14, mult: 1 },
    classic: { label: 'Classic', speed: 1,    cam: 1,    idle: 9,  mult: 1 },
    swift:   { label: 'Swift',   speed: 1.25, cam: 1.2,  idle: 7,  mult: 1.5 }
  };
  var BEST_KEY = { gentle: 'best:gentle', classic: 'best', swift: 'best:swift' };
  var mode = 'classic';
  if (MODES[store.get('mode', '')]) mode = store.get('mode', 'classic');
  function conf() { return MODES[mode]; }
  var bests = {
    gentle: +store.get(BEST_KEY.gentle, 0) || 0,
    classic: +store.get(BEST_KEY.classic, 0) || 0,
    swift: +store.get(BEST_KEY.swift, 0) || 0
  };
  var totalCoins = +store.get('coins', 0) || 0;

  /* DOM */
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var $ = function (id) { return document.getElementById(id); };
  var ui = {
    hudMode: $('hud-mode'), hudModeName: $('hud-mode-name'), hudModeSub: $('hud-mode-sub'),
    scoreboard: $('scoreboard'), sbRows: $('sb-rows'), sbBest: $('sb-best'),
    sbCoins: $('sb-coins'), sbPoints: $('sb-points'),
    msg: $('msg'), keysHint: $('keys-hint'),
    corner: $('corner'), btnPause: $('btn-pause'), btnSound: $('btn-sound'),
    btnFs: $('btn-fullscreen'),
    pad: $('pad'), sr: $('sr-status'), start: $('start'), record: $('record'),
    btnContinue: $('btn-continue'),
    overlay: $('overlay'), ovTitle: $('ov-title'), ovName: $('ov-name'),
    ovText: $('ov-text'), ovStats: $('ov-stats'),
    ovPrimary: $('ov-primary'), ovSecondary: $('ov-secondary')
  };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
  function announce(m) { if (ui.sr) ui.sr.textContent = m; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }

  /* Sound: tiny Web Audio synth (hop, coin, splash, eagle) */
  var Snd = {
    ac: null, muted: store.get('muted', false) === true,
    init: function () {
      if (!this.ac) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) { try { this.ac = new AC(); } catch (e) { this.ac = null; } }
      }
      if (this.ac && this.ac.state === 'suspended') this.ac.resume();
    },
    setMuted: function (m) { this.muted = m; store.set('muted', m); },
    ok: function () { return this.ac && this.ac.state === 'running' && !this.muted; },
    tone: function (f0, f1, dur, type, vol, delay) {
      if (!this.ok()) return;
      var t = this.ac.currentTime + (delay || 0);
      var o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.ac.destination);
      o.start(t); o.stop(t + dur + 0.02);
    },
    noise: function (dur, vol, freq, delay) {
      if (!this.ok()) return;
      var t = this.ac.currentTime + (delay || 0);
      var n = Math.floor(this.ac.sampleRate * dur);
      var buf = this.ac.createBuffer(1, n, this.ac.sampleRate);
      var ch = buf.getChannelData(0);
      for (var i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / n);
      var src = this.ac.createBufferSource(); src.buffer = buf;
      var f = this.ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 800;
      var g = this.ac.createGain(); g.gain.value = vol || 0.06;
      src.connect(f); f.connect(g); g.connect(this.ac.destination);
      src.start(t);
    },
    hop: function (row) { this.tone(520 + (row % 3) * 40, 700 + (row % 3) * 40, 0.06, 'triangle', 0.055); },
    bump: function () { this.tone(160, 120, 0.05, 'square', 0.035); },
    coin: function () { this.tone(990, 990, 0.07, 'sine', 0.07); this.tone(1320, 1320, 0.1, 'sine', 0.06, 0.06); },
    bell: function () { this.tone(880, 880, 0.08, 'square', 0.04); this.tone(880, 880, 0.08, 'square', 0.04, 0.16); },
    train: function () { this.noise(0.6, 0.07, 400); },
    splash: function () { this.noise(0.4, 0.13, 2400); },
    thud: function () { this.noise(0.3, 0.18, 800); this.tone(140, 60, 0.25, 'sine', 0.1); },
    screech: function () { this.tone(1900, 900, 0.35, 'sawtooth', 0.045); },
    mile: function () { this.tone(659, 659, 0.1, 'triangle', 0.07); this.tone(880, 880, 0.14, 'triangle', 0.07, 0.09); },
    over: function () { this.tone(392, 392, 0.16, 'triangle', 0.07); this.tone(330, 330, 0.16, 'triangle', 0.07, 0.16); this.tone(262, 262, 0.28, 'triangle', 0.07, 0.32); }
  };
  function syncSoundBtn() {
    ui.btnSound.setAttribute('aria-pressed', Snd.muted ? 'false' : 'true');
    ui.btnSound.setAttribute('aria-label', Snd.muted ? 'Sound off' : 'Sound on');
  }

  /* Seeded RNG with a saveable state (mulberry32) */
  var rngState = 7;
  function rnd() {
    rngState = (rngState + 0x6D2B79F5) >>> 0;
    var t = rngState;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }

  /* State */
  var state = 'menu'; // menu | playing | paused | dying | over
  var lanes = [], base = 0;
  var hero = { x: 4, y: 0, fx: 4, fy: 0, t: 1, dir: 0, how: null };
  var rows = 0, coinsRun = 0, camY = 0, idleT = 0;
  var queued = null, bumpT = 0, bumpMsgT = 0, shake = 0;
  var time = 0, msgT = 0, panelT = -1, deadT = 0, record = false;
  var eagleWarned = false, lastMile = 0, saveT = 0, overShown = false;
  var parts = [], floats = [];
  var geo = { W: 0, H: 0, c: 40, x0: 0, baseY: 0 };
  var hudCache = '';

  function points() { return Math.floor(rows * conf().mult); }
  function laneAt(y) { return lanes[y - base]; }
  function ensure(n) { while (base + lanes.length < n) lanes.push(makeLane(base + lanes.length)); }

  /* Lane generation: original mix, speeds and difficulty ramp.
     One fairness fix: a grass lane always keeps at least three
     open columns (the original could, very rarely, wall a lane
     with trees). */
  function makeLane(i) {
    if (i < 3) return { type: 'grass', trees: i === 0 ? [] : [0, COLS - 1], coin: -1 };
    var prev = laneAt(i - 1);
    var diff = Math.min(1, i / 140);
    var r = rnd();
    var type = r < 0.3 ? 'grass' : r < 0.68 ? 'road' : r < 0.9 ? 'river' : 'rail';
    if (prev && prev.type === 'river' && type === 'river' && rnd() < 0.5) type = 'grass';
    var lane = { type: type };
    var x, k;
    if (type === 'grass') {
      lane.trees = [];
      for (x = 0; x < COLS; x++) if (rnd() < 0.18 + diff * 0.1) lane.trees.push(x);
      while (lane.trees.length > COLS - 3) lane.trees.splice(Math.floor(rnd() * lane.trees.length), 1);
      lane.coin = rnd() < 0.2 ? Math.floor(rnd() * COLS) : -1;
      if (lane.trees.indexOf(lane.coin) >= 0) lane.coin = -1;
    }
    if (type === 'road') {
      lane.dir = rnd() < 0.5 ? -1 : 1;
      lane.speed = (1.4 + rnd() * 1.8 + diff * 2.2) * lane.dir;
      lane.items = [];
      var n = 1 + Math.floor(rnd() * (2 + diff * 2));
      var len = rnd() < 0.2 ? 2.2 : 1.3;
      for (k = 0; k < n; k++) {
        var ci = Math.floor(rnd() * CAR_COLORS.length);
        lane.items.push({ x: k * (COLS + 4) / n + rnd() * 2, len: len, color: CAR_COLORS[ci], ci: ci });
      }
    }
    if (type === 'river') {
      lane.dir = rnd() < 0.5 ? -1 : 1;
      lane.speed = (1 + rnd() * 1.2 + diff) * lane.dir;
      lane.items = [];
      var m = 2 + Math.floor(rnd() * 2);
      for (k = 0; k < m; k++) lane.items.push({ x: k * (COLS + 4) / m, len: 2 + Math.floor(rnd() * 2) });
    }
    if (type === 'rail') {
      lane.dir = rnd() < 0.5 ? -1 : 1;
      lane.speed = 22 * lane.dir;
      lane.items = [];
      lane.timer = 2 + rnd() * 4;
      lane.warn = 0;
    }
    return lane;
  }

  function resetWorld(seed) {
    rngState = (seed == null ? Math.floor(Math.random() * 1e9) : seed) >>> 0;
    lanes = []; base = 0; ensure(40);
    hero = { x: 4, y: 0, fx: 4, fy: 0, t: 1, dir: 0, how: null };
    rows = 0; coinsRun = 0; camY = 0; idleT = 0;
    queued = null; bumpT = 0; shake = 0; deadT = 0;
    eagleWarned = false; lastMile = 0; record = false; overShown = false;
    parts = []; floats = [];
  }

  function say(t, announceIt) {
    ui.msg.textContent = t;
    ui.msg.classList.remove('hidden');
    msgT = 1.8;
    if (announceIt) announce(t);
  }
  function burst(x, y, cols, n, speed) {
    if (reduced) n = Math.min(n, 6);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * TAU, v = (speed || 160) * (0.4 + Math.random() * 0.8);
      parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60,
                   t: 0, life: 0.45 + Math.random() * 0.4, col: cols[i % cols.length] });
    }
  }
  function floatText(t, x, y, col) {
    floats.push({ text: t, x: x, y: y, col: col || '#ffd23f', t: 0 });
    if (floats.length > 6) floats.shift();
  }

  /* Continue: the whole run is autosaved (lanes around the chick,
     RNG state, rows, coins), so quitting mid-crossing resumes
     exactly where you were. Cleared when the run ends. */
  function saveGame() {
    if (state !== 'playing' && state !== 'paused') return;
    if (rows <= 0 && coinsRun <= 0) { store.del('save'); refreshContinue(); return; }
    ensure(hero.y + 45);
    var from = Math.max(base, hero.y - 6);
    store.set('save', {
      mode: mode, rows: rows, coins: coinsRun, camY: camY,
      hero: { x: hero.x, y: hero.y, dir: hero.dir },
      base: from, lanes: lanes.slice(from - base, hero.y + 45 - base),
      rng: rngState
    });
    refreshContinue();
  }
  function loadSave() {
    var s = store.get('save', null);
    if (!s || !MODES[s.mode] || !s.hero || !Array.isArray(s.lanes) || !s.lanes.length) return null;
    return s;
  }
  function refreshContinue() {
    var s = loadSave();
    if (s && state === 'menu') {
      ui.btnContinue.textContent = 'Continue ' + MODES[s.mode].label +
        ' · ' + s.rows + ' rows' + (s.coins ? ' · ' + s.coins + ' coins' : '');
      ui.btnContinue.classList.remove('hidden');
    } else {
      ui.btnContinue.classList.add('hidden');
    }
  }
  function refreshRecord() {
    ui.record.textContent =
      'Best — Gentle ' + bests.gentle + ' · Classic ' + bests.classic +
      ' · Swift ' + bests.swift + ' pts · ● ' + totalCoins + ' coins collected';
  }

  function showGameUi(on) {
    /* corner (fullscreen/pause/sound) stays visible in the menu too */
    ui.hudMode.classList.toggle('hidden', !on);
    ui.scoreboard.classList.toggle('hidden', !on);
    ui.pad.classList.toggle('hidden', !on);
    ui.keysHint.classList.toggle('hidden', !on);
    ui.start.classList.toggle('hidden', on);
    if (!on) { ui.msg.classList.add('hidden'); }
  }

  function start(m, seed) {
    mode = MODES[m] ? m : 'classic';
    store.set('mode', mode);
    Snd.init();
    resetWorld(seed);
    state = 'playing';
    ui.overlay.classList.add('hidden');
    showGameUi(true);
    hudCache = ''; syncHud(false);
    announce('Road Hopper ' + conf().label + '. Hop forward!');
    canvas.focus && canvas.focus();
  }
  function continueGame() {
    var s = loadSave();
    if (!s) return;
    mode = s.mode;
    store.set('mode', mode);
    Snd.init();
    lanes = s.lanes; base = s.base; rngState = s.rng >>> 0;
    hero = { x: s.hero.x, y: s.hero.y, fx: s.hero.x, fy: s.hero.y, t: 1, dir: s.hero.dir || 0, how: null };
    rows = s.rows; coinsRun = s.coins; camY = s.camY;
    idleT = 0; queued = null; shake = 0; deadT = 0;
    eagleWarned = false; lastMile = Math.floor(rows / 25);
    record = points() > bests[mode];
    parts = []; floats = []; overShown = false;
    ensure(hero.y + 40);
    state = 'playing';
    ui.overlay.classList.add('hidden');
    showGameUi(true);
    hudCache = ''; syncHud(false);
    say('Back at row ' + rows + ' — keep hopping!', true);
  }
  function toMenu() {
    if (state === 'playing' || state === 'paused') saveGame();
    state = 'menu';
    ui.overlay.classList.add('hidden');
    showGameUi(false);
    refreshRecord();
    refreshContinue();
  }

  function pause() {
    if (state !== 'playing') return;
    state = 'paused';
    saveGame();
    ui.ovTitle.textContent = 'PAUSED';
    ui.ovName.textContent = 'Road Hopper';
    ui.ovText.textContent = conf().label + ' · ' + rows + ' rows · ' + points() + ' pts · ' + coinsRun + ' coins this run.';
    ui.ovStats.innerHTML = '';
    ui.ovPrimary.textContent = 'Resume';
    ui.ovSecondary.textContent = 'Main menu';
    ui.overlay.classList.remove('hidden');
    ui.ovPrimary.focus();
  }
  function resume() {
    if (state !== 'paused') return;
    state = 'playing';
    ui.overlay.classList.add('hidden');
    Snd.init();
  }

  function hop(dx, dy) {
    if (state !== 'playing') return;
    if (hero.t < 0.85) { queued = [dx, dy]; return; }
    doHop(dx, dy);
  }
  function blocked(dx, dy, why) {
    hero.dir = dx ? (dx > 0 ? 3 : 2) : dy > 0 ? 0 : 1;
    bumpT = 0.22;
    Snd.bump();
    if (bumpMsgT <= 0) { say(why, true); bumpMsgT = 1.6; }
    var p = toScreen(hero.x, hero.y);
    burst(p.x, p.y, ['#7ec95e', '#4fa646'], 5, 90);
  }
  function doHop(dx, dy) {
    var nx = Math.round(hero.x) + dx, ny = hero.y + dy;
    if (nx < 0 || nx >= COLS) return blocked(dx, dy, 'Edge of the meadow!');
    if (ny < 0 || ny < Math.floor(camY) - 1) return blocked(dx, dy, 'Too far back — keep hopping forward!');
    ensure(ny + 30);
    var L = laneAt(ny);
    if (L.type === 'grass' && L.trees.indexOf(nx) >= 0) return blocked(dx, dy, 'A tree blocks the way!');
    hero.fx = hero.x; hero.fy = hero.y;
    hero.x = nx; hero.y = ny; hero.t = 0;
    hero.dir = dx ? (dx > 0 ? 3 : 2) : dy > 0 ? 0 : 1;
    idleT = 0; eagleWarned = false;
    Snd.hop(ny);
    if (ny > rows) {
      rows = ny;
      var mile = Math.floor(rows / 25);
      if (mile > lastMile && rows % 25 === 0) {
        lastMile = mile;
        say('▲ ' + rows + ' rows!', true);
        Snd.mile();
      }
      if (!record && points() > bests[mode] && bests[mode] > 0) {
        record = true;
        say('★ New best!', true);
      }
    }
    saveT = Math.min(saveT, 0.4);
  }

  function die(how) {
    if (state !== 'playing') return;
    state = 'dying';
    hero.how = how;
    deadT = 0; panelT = 0.95; queued = null;
    var p = toScreen(hero.x, hero.y);
    if (how === 'car' || how === 'train') {
      if (!reduced) shake = 10;
      Snd.thud();
      burst(p.x, p.y, ['#ffe36a', '#fff6d8', '#ffd23f'], 22, 220);
    } else if (how === 'water') {
      Snd.splash();
      burst(p.x, p.y, ['#bfe9ff', '#ffffff', '#4fb1e8'], 30, 220);
    } else {
      Snd.screech();
    }
    record = points() > bests[mode];
    if (record) { bests[mode] = points(); store.set(BEST_KEY[mode], bests[mode]); }
    totalCoins += coinsRun;
    store.set('coins', totalCoins);
    store.del('save');
    refreshRecord();
    announce(how === 'water' ? 'Splash! You fell in the river.' :
             how === 'eagle' ? 'The eagle caught you.' :
             how === 'train' ? 'Hit by a train.' : 'Hit by a car.');
  }
  function showOver() {
    state = 'over'; overShown = true;
    var how = hero.how;
    ui.ovTitle.textContent = conf().label.toUpperCase() + (record && points() > 0 ? ' · ★ NEW BEST' : '');
    ui.ovName.textContent = how === 'water' ? 'Splash!' : how === 'eagle' ? 'Too slow!' :
                            how === 'train' ? 'Train!' : 'Squashed!';
    ui.ovText.textContent =
      (how === 'water' ? 'The river got you. Hop only onto logs — and mind where they carry you.' :
       how === 'eagle' ? 'The eagle got you. Keep hopping forward; the view never waits.' :
       how === 'train' ? 'When the warning signs flash, a train is coming. Wait on the grass.' :
       'Watch the gap in the traffic, not the cars — hop as soon as it opens.') +
      (record && points() > 0 ? ' New ' + conf().label + ' best!' : '');
    var stats = [
      [rows, 'Rows'], [points(), 'Points'],
      [coinsRun, 'Coins'], [bests[mode], 'Best']
    ];
    ui.ovStats.innerHTML = stats.map(function (s) {
      return '<div class="ov-stat"><b>' + s[0] + '</b><span>' + s[1] + '</span></div>';
    }).join('');
    ui.ovPrimary.textContent = 'Hop again';
    ui.ovSecondary.textContent = 'Main menu';
    ui.overlay.classList.remove('hidden');
    ui.ovPrimary.focus();
  }

  /* Simulation, fixed step. Traffic/log/train movement, camera
     creep and collisions keep the original numbers, scaled by the
     mode's speed factor. */
  function moveLanes(dt) {
    var f = conf().speed;
    ensure(Math.floor(camY) + 18);
    for (var y = Math.max(base, Math.floor(camY) - 4); y < camY + 16; y++) {
      var L = laneAt(y);
      if (!L || !L.items) continue;
      var i, it;
      if (L.type === 'rail') {
        L.timer -= dt;
        if (L.timer < 1.2 && !L.items.length) {
          if (L.warn <= 0 && state === 'playing') Snd.bell();
          L.warn = 1;
        }
        if (L.timer <= 0 && !L.items.length) {
          L.items.push({ x: L.dir > 0 ? -12 : COLS, len: 10 });
          if (state === 'playing') Snd.train();
        }
        for (i = 0; i < L.items.length; i++) L.items[i].x += L.speed * f * dt;
        if (L.items.length && (L.items[0].x > COLS + 2 || L.items[0].x < -14)) {
          L.items = []; L.timer = 3 + rnd() * 5; L.warn = 0;
        }
      } else {
        for (i = 0; i < L.items.length; i++) {
          it = L.items[i];
          it.x += L.speed * f * dt;
          var span = COLS + 4;
          if (it.x > COLS + 1) it.x -= span + it.len;
          if (it.x < -it.len - 1) it.x += span + it.len;
        }
      }
    }
  }

  function step(dt) {
    time += dt;
    if (msgT > 0) { msgT -= dt; if (msgT <= 0) ui.msg.classList.add('hidden'); }
    if (bumpT > 0) bumpT -= dt;
    if (bumpMsgT > 0) bumpMsgT -= dt;
    if (shake > 0) shake = Math.max(0, shake - dt * 30);
    var i;
    for (i = parts.length - 1; i >= 0; i--) {
      var p = parts[i]; p.t += dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 420 * dt;
      if (p.t > p.life) parts.splice(i, 1);
    }
    for (i = floats.length - 1; i >= 0; i--) {
      floats[i].t += dt; floats[i].y -= 34 * dt;
      if (floats[i].t > 0.9) floats.splice(i, 1);
    }

    if (state === 'menu') { moveLanes(dt); return; }
    if (state === 'dying') {
      deadT += dt;
      moveLanes(dt);
      if (panelT > 0) { panelT -= dt; if (panelT <= 0 && !overShown) showOver(); }
      return;
    }
    if (state !== 'playing') return;

    hero.t = Math.min(1, hero.t + dt * 8);
    if (queued && hero.t >= 0.85) {
      var q = queued; queued = null;
      doHop(q[0], q[1]);
    }
    var target = Math.max(
      camY + dt * Math.min(0.8, 0.25 + rows / 300) * conf().cam,
      hero.y - 2.2);
    camY = lerp(camY, target, Math.min(1, dt * 4));
    idleT += dt;
    moveLanes(dt);

    /* Coin: collected as the chick lands on it */
    var L = laneAt(hero.y);
    if (L && L.type === 'grass' && L.coin >= 0 && hero.t > 0.7 &&
        Math.round(hero.x) === L.coin) {
      L.coin = -1; coinsRun++;
      Snd.coin();
      var cp = toScreen(hero.x, hero.y);
      floatText('+1 coin', cp.x, cp.y - geo.c * 0.5);
      burst(cp.x, cp.y - geo.c * 0.2, ['#ffd23f', '#fff0a8'], 10, 130);
      announce('Coin! ' + coinsRun + ' this run.');
    }

    /* Collisions in the chick's lane, original margins */
    if (L && hero.t > 0.7) {
      var hx = hero.x + 0.5, it;
      if (L.type === 'road' || L.type === 'rail') {
        for (i = 0; i < L.items.length; i++) {
          it = L.items[i];
          if (hx > it.x + 0.12 && hx < it.x + it.len - 0.12) {
            return die(L.type === 'rail' ? 'train' : 'car');
          }
        }
      }
      if (L.type === 'river') {
        var on = null;
        for (i = 0; i < L.items.length; i++) {
          it = L.items[i];
          if (hx > it.x + 0.05 && hx < it.x + it.len - 0.05) on = it;
        }
        if (!on) return die('water');
        if (hero.t >= 1) {
          hero.x += L.speed * conf().speed * dt;
          hero.fx = hero.x;
          if (hero.x < -0.4 || hero.x > COLS - 0.6) return die('water');
        }
      } else if (hero.t >= 1) {
        hero.x = Math.round(hero.x);
      }
    }

    /* Eagle: warning first (shadow + mode panel), then the strike */
    var eagleNear = idleT > conf().idle - 4 || hero.y < camY - 0.8;
    if (eagleNear && !eagleWarned) {
      eagleWarned = true;
      say('⚠ The eagle is coming — hop!', true);
      Snd.screech();
    }
    if (hero.y < camY - 2.4) return die('eagle');
    if (idleT > conf().idle && hero.y < camY + 1) return die('eagle');

    /* Prune lanes far behind; autosave now and then */
    if (hero.y - base > 70) {
      var cut = hero.y - 12 - base;
      lanes.splice(0, cut); base += cut;
    }
    saveT -= dt;
    if (saveT <= 0) { saveT = 2; saveGame(); }
    syncHud(eagleNear);
  }

  function syncHud(eagleNear) {
    var key = mode + '|' + rows + '|' + points() + '|' + coinsRun + '|' +
      (eagleNear ? 1 : 0) + '|' + bests[mode];
    if (key === hudCache) return;
    hudCache = key;
    ui.sbRows.textContent = rows;
    ui.sbBest.textContent = '★ Best ' + Math.max(bests[mode], points());
    ui.sbCoins.textContent = coinsRun;
    ui.sbPoints.textContent = conf().mult > 1 ? points() + ' pts (×1.5)' : '';
    ui.hudModeName.textContent = eagleNear ? '⚠ Eagle!' : conf().label;
    ui.hudModeSub.textContent = eagleNear ? 'Hop forward — now!'
      : conf().mult > 1 ? 'Every row counts ×1.5'
      : mode === 'gentle' ? 'Slower traffic, patient eagle' : '1 point per row';
    ui.hudMode.classList.toggle('eagle', !!eagleNear);
  }

  /* Geometry: original 9-column field, slightly squashed rows */
  function layout() {
    var W = canvas.clientWidth, H = canvas.clientHeight;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var c = Math.min(W / COLS, H / 9.5);
    geo = { W: W, H: H, c: c, x0: (W - c * COLS) / 2, baseY: H - c * 2.6 };
  }
  function toScreen(x, y) {
    return { x: geo.x0 + (x + 0.5) * geo.c,
             y: geo.baseY - (y - camY) * geo.c * 0.86 };
  }
  function hash(n) { var v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); }
  function rr(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function shade(hex, f) {
    var n = parseInt(hex.slice(1), 16);
    var r = clamp(Math.round(((n >> 16) & 255) * (1 + f)), 0, 255);
    var g = clamp(Math.round(((n >> 8) & 255) * (1 + f)), 0, 255);
    var b = clamp(Math.round((n & 255) * (1 + f)), 0, 255);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  function ball(x, y, r, col) {
    var g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.15, x, y, r);
    g.addColorStop(0, shade(col, 0.45));
    g.addColorStop(1, shade(col, -0.18));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
  function shadow(x, y, rx, ry, a) {
    ctx.fillStyle = 'rgba(10,25,10,' + a + ')';
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.fill();
  }

  function drawTree(x, y, c, dark) {
    shadow(x + c * 0.08, y + c * 0.22, c * 0.38, c * 0.13, 0.35);
    ctx.fillStyle = dark ? '#4a2f18' : '#6b4426';
    ctx.fillRect(x - c * 0.07, y - c * 0.05, c * 0.14, c * 0.28);
    ball(x, y - c * 0.32, c * 0.34, dark ? '#256b2e' : '#3f8f3a');
    ball(x - c * 0.13, y - c * 0.5, c * 0.22, dark ? '#2e7d36' : '#4fa646');
    ball(x + c * 0.14, y - c * 0.48, c * 0.18, dark ? '#1f5c28' : '#357a32');
  }
  function drawCar(x, y, w, c, col, ci, dir, dark) {
    var h = c * 0.62;
    ctx.save();
    ctx.translate(x + w / 2, y);
    if (dir < 0) ctx.scale(-1, 1);
    shadow(0, h * 0.42, w * 0.5, h * 0.2, 0.4);
    if (dark) { /* headlight beam */
      var bg = ctx.createLinearGradient(w / 2, 0, w / 2 + c * 1.1, 0);
      bg.addColorStop(0, 'rgba(255,240,170,.35)');
      bg.addColorStop(1, 'rgba(255,240,170,0)');
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.moveTo(w / 2, -h * 0.12); ctx.lineTo(w / 2 + c * 1.1, -h * 0.3);
      ctx.lineTo(w / 2 + c * 1.1, h * 0.3); ctx.lineTo(w / 2, h * 0.12);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = '#16181c';
    [-0.3, 0.3].forEach(function (s) {
      ctx.beginPath(); ctx.arc(s * w, h * 0.32, h * 0.18, 0, TAU); ctx.fill();
      ctx.fillStyle = '#8b929e';
      ctx.beginPath(); ctx.arc(s * w, h * 0.32, h * 0.07, 0, TAU); ctx.fill();
      ctx.fillStyle = '#16181c';
    });
    var g = ctx.createLinearGradient(0, -h * 0.6, 0, h * 0.4);
    g.addColorStop(0, shade(col, 0.3)); g.addColorStop(1, shade(col, -0.3));
    ctx.fillStyle = g;
    rr(-w / 2, -h * 0.2, w, h * 0.5, h * 0.18); ctx.fill();
    rr(-w * 0.28, -h * 0.58, w * 0.5, h * 0.44, h * 0.16); ctx.fill();
    ctx.fillStyle = dark ? '#7fb6d9' : '#bfe3ff';
    rr(-w * 0.22, -h * 0.52, w * 0.38, h * 0.3, h * 0.1); ctx.fill();
    /* Roof mark: a shape per colour, so cars differ by more than hue */
    ctx.fillStyle = 'rgba(255,255,255,.9)';
    var mx = -w * 0.03, my = -h * 0.37, ms = h * 0.09;
    ctx.beginPath();
    if (ci % 4 === 0) { ctx.arc(mx, my, ms, 0, TAU); }
    else if (ci % 4 === 1) { ctx.moveTo(mx, my - ms); ctx.lineTo(mx + ms, my + ms); ctx.lineTo(mx - ms, my + ms); ctx.closePath(); }
    else if (ci % 4 === 2) { ctx.rect(mx - ms, my - ms * 0.5, ms * 2, ms); }
    else { ctx.moveTo(mx, my - ms); ctx.lineTo(mx + ms, my); ctx.lineTo(mx, my + ms); ctx.lineTo(mx - ms, my); ctx.closePath(); }
    ctx.fill();
    ctx.fillStyle = '#fff6c8';
    ctx.fillRect(w / 2 - 4, -h * 0.08, 4, h * 0.14);
    ctx.fillStyle = '#ff5a4e';
    ctx.fillRect(-w / 2, -h * 0.08, 4, h * 0.14);
    ctx.restore();
  }
  function drawLog(x, y, w, c) {
    var h = c * 0.56;
    shadow(x + w / 2, y + h * 0.42, w * 0.48, h * 0.22, 0.3);
    var g = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2);
    g.addColorStop(0, '#a06a3a'); g.addColorStop(0.5, '#8a5a33'); g.addColorStop(1, '#5f3a1c');
    ctx.fillStyle = g;
    rr(x + 2, y - h / 2, w - 4, h, h / 2); ctx.fill();
    ctx.strokeStyle = 'rgba(70,40,16,.55)';
    ctx.lineWidth = Math.max(1, c * 0.02);
    for (var i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.moveTo(x + 6, y - h / 2 + (h * i) / 4);
      ctx.bezierCurveTo(x + w * 0.3, y - h / 2 + (h * i) / 4 - 3,
                        x + w * 0.7, y - h / 2 + (h * i) / 4 + 3,
                        x + w - 8, y - h / 2 + (h * i) / 4);
      ctx.stroke();
    }
    ctx.fillStyle = '#c9965d';
    ctx.beginPath(); ctx.ellipse(x + w - 5, y, h * 0.18, h * 0.46, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#7a4a22'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.ellipse(x + w - 5, y, h * 0.09, h * 0.24, 0, 0, TAU); ctx.stroke();
    ctx.fillStyle = '#5da653';
    ctx.beginPath(); ctx.ellipse(x + w * 0.3, y - h * 0.42, c * 0.09, c * 0.04, 0.3, 0, TAU); ctx.fill();
  }
  function drawTrain(x, y, w, c, dir, dark) {
    var h = c * 0.7;
    shadow(x + w / 2, y + h * 0.42, w * 0.5, h * 0.2, 0.45);
    for (var k = 0; k * c * 3 < w; k++) {
      var cx = x + k * c * 3, cw = Math.min(c * 2.9, x + w - cx);
      if (cw <= 4) break;
      var g = ctx.createLinearGradient(0, y - h * 0.6, 0, y + h * 0.4);
      g.addColorStop(0, '#e8463c'); g.addColorStop(1, '#8c1f1a');
      ctx.fillStyle = g;
      rr(cx, y - h * 0.6, cw, h, 6); ctx.fill();
      ctx.fillStyle = dark ? '#ffe9a8' : '#bfe3ff';
      for (var wx = cx + c * 0.3; wx < cx + cw - c * 0.5; wx += c * 0.7) {
        ctx.fillRect(wx, y - h * 0.45, c * 0.4, h * 0.3);
      }
      ctx.fillStyle = '#f2c43a';
      ctx.fillRect(cx, y + h * 0.05, cw, h * 0.08);
      ctx.fillStyle = '#2b2b33';
      ctx.beginPath();
      ctx.arc(cx + c * 0.45, y + h * 0.42, h * 0.14, 0, TAU);
      ctx.arc(cx + cw - c * 0.45, y + h * 0.42, h * 0.14, 0, TAU);
      ctx.fill();
    }
    /* Warning stripes on the leading end */
    var lx = dir > 0 ? x + w - c * 0.22 : x;
    ctx.save();
    ctx.beginPath(); ctx.rect(lx, y - h * 0.6, c * 0.22, h); ctx.clip();
    ctx.fillStyle = '#f2c43a'; ctx.fillRect(lx, y - h * 0.6, c * 0.22, h);
    ctx.strokeStyle = '#1d1d24'; ctx.lineWidth = c * 0.07;
    for (var s = -2; s < 5; s++) {
      ctx.beginPath();
      ctx.moveTo(lx - c * 0.1, y + s * c * 0.22);
      ctx.lineTo(lx + c * 0.32, y + s * c * 0.22 - c * 0.22);
      ctx.stroke();
    }
    ctx.restore();
  }
  function drawCoin(x, y, c) {
    var s = reduced ? 1 : Math.max(0.18, Math.abs(Math.cos(time * 3)));
    shadow(x, y + c * 0.24, c * 0.16, c * 0.06, 0.3);
    ctx.save();
    ctx.translate(x, y - c * 0.08);
    ctx.scale(s, 1);
    ball(0, 0, c * 0.19, '#ffd23f');
    ctx.strokeStyle = '#c98a00'; ctx.lineWidth = Math.max(1.5, c * 0.03);
    ctx.beginPath(); ctx.arc(0, 0, c * 0.19, 0, TAU); ctx.stroke();
    /* Star stamp: recognisable without colour */
    ctx.fillStyle = '#c98a00';
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var a = -Math.PI / 2 + i * Math.PI / 5;
      var r = i % 2 ? c * 0.05 : c * 0.11;
      var px = Math.cos(a) * r, py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  function drawHero() {
    var t = clamp(hero.t, 0, 1);
    var x = lerp(hero.fx, hero.x, t), y = lerp(hero.fy, hero.y, t);
    var p = toScreen(x, y), c = geo.c;
    var jump = Math.sin(t * Math.PI) * c * 0.35;
    if (bumpT > 0) {
      var bx = [0, 0, -1, 1][hero.dir], by = [1, -1, 0, 0][hero.dir];
      var bk = Math.sin((0.22 - bumpT) / 0.22 * Math.PI) * c * 0.09;
      p.x += bx * bk; p.y -= by * bk * 0.86;
    }
    if (state === 'dying' || state === 'over') {
      if (hero.how === 'water') return;
      if (hero.how === 'eagle') {
        /* The eagle carries the chick up and away */
        var k = clamp(deadT * 1.4, 0, 1);
        var ey = lerp(p.y - c * 2.2, p.y - c * 0.55, Math.min(1, deadT * 2.2)) - k * k * c * 3;
        drawEagle(p.x, ey, c * (1.5 - k * 0.4));
        if (deadT > 0.35) {
          ball(p.x, ey + c * 0.42 - k * k * c * 0.4, c * 0.24, '#ffe36a');
        }
        return;
      }
      /* Squashed flat, stars circling */
      ctx.save();
      ctx.translate(p.x, p.y + c * 0.1);
      ctx.scale(1.45, 0.3);
      ball(0, 0, c * 0.3, '#f4f1ea');
      ctx.restore();
      ctx.fillStyle = '#ffd23f';
      for (var i = 0; i < 3; i++) {
        var a = time * 4 + i * TAU / 3;
        var sx = p.x + Math.cos(a) * c * 0.34, sy = p.y - c * 0.28 + Math.sin(a) * c * 0.08;
        ctx.beginPath(); ctx.arc(sx, sy, c * 0.045, 0, TAU); ctx.fill();
      }
      return;
    }
    /* Eagle shadow grows as the warning runs out */
    if (state === 'playing' && (idleT > conf().idle - 4 || hero.y < camY - 0.8)) {
      var danger = clamp(Math.max((idleT - (conf().idle - 4)) / 4, (camY - 0.8 - hero.y) / 1.6), 0, 1);
      shadow(p.x, p.y + c * 0.16, c * (0.35 + danger * 0.75), c * (0.13 + danger * 0.26), 0.18 + danger * 0.3);
      ctx.fillStyle = 'rgba(20,16,10,' + (0.12 + danger * 0.3) + ')';
      var ws = c * (0.5 + danger * 0.9);
      var flap = reduced ? 0 : Math.sin(time * 7) * c * 0.08;
      ctx.beginPath();
      ctx.moveTo(p.x - ws, p.y - c * 0.1 + flap);
      ctx.quadraticCurveTo(p.x - ws * 0.4, p.y - c * 0.42, p.x, p.y - c * 0.12);
      ctx.quadraticCurveTo(p.x + ws * 0.4, p.y - c * 0.42, p.x + ws, p.y - c * 0.1 + flap);
      ctx.quadraticCurveTo(p.x, p.y + c * 0.12, p.x - ws, p.y - c * 0.1 + flap);
      ctx.fill();
    }
    shadow(p.x, p.y + c * 0.18, c * 0.3 * (1 - jump / (c * 1.6)), c * 0.1, 0.38);
    var byy = p.y - jump;
    /* Feet */
    ctx.strokeStyle = '#e07b1f'; ctx.lineWidth = Math.max(1.5, c * 0.035);
    ctx.lineCap = 'round';
    [-0.09, 0.09].forEach(function (o) {
      ctx.beginPath();
      ctx.moveTo(p.x + o * c, byy + c * 0.24);
      ctx.lineTo(p.x + o * c, byy + c * 0.34 - jump * 0.4);
      ctx.stroke();
    });
    ball(p.x, byy, c * 0.3, '#ffe36a');
    ctx.strokeStyle = 'rgba(160,105,0,.45)'; ctx.lineWidth = Math.max(1, c * 0.02);
    ctx.beginPath(); ctx.arc(p.x, byy, c * 0.3, 0, TAU); ctx.stroke();
    var flapA = hero.t < 1 && !reduced ? Math.sin(t * Math.PI) * 0.7 : 0.15;
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath();
    ctx.ellipse(p.x - c * 0.27, byy + c * 0.03, c * 0.08, c * 0.15, 0.4 + flapA, 0, TAU);
    ctx.ellipse(p.x + c * 0.27, byy + c * 0.03, c * 0.08, c * 0.15, -0.4 - flapA, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#e8463c';
    ctx.beginPath();
    ctx.arc(p.x - c * 0.05, byy - c * 0.3, c * 0.06, 0, TAU);
    ctx.arc(p.x + c * 0.05, byy - c * 0.32, c * 0.06, 0, TAU);
    ctx.fill();
    var fx = [0, 0, -1, 1][hero.dir];
    if (hero.dir !== 1) {
      ctx.fillStyle = '#1d1d24';
      ctx.beginPath();
      ctx.arc(p.x - c * 0.1 + fx * c * 0.1, byy - c * 0.06, c * 0.037, 0, TAU);
      ctx.arc(p.x + c * 0.1 + fx * c * 0.1, byy - c * 0.06, c * 0.037, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(p.x - c * 0.085 + fx * c * 0.1, byy - c * 0.075, c * 0.013, 0, TAU);
      ctx.arc(p.x + c * 0.115 + fx * c * 0.1, byy - c * 0.075, c * 0.013, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#f08a2e';
      ctx.beginPath();
      ctx.moveTo(p.x + fx * c * 0.2 - c * 0.06, byy + c * 0.02);
      ctx.lineTo(p.x + fx * c * 0.34, byy + c * 0.07);
      ctx.lineTo(p.x + fx * c * 0.2 - c * 0.06, byy + c * 0.12);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(240,120,90,.55)';
      ctx.beginPath();
      ctx.ellipse(p.x - c * 0.19 + fx * c * 0.08, byy + c * 0.07, c * 0.055, c * 0.035, 0, 0, TAU);
      ctx.ellipse(p.x + c * 0.19 + fx * c * 0.08, byy + c * 0.07, c * 0.055, c * 0.035, 0, 0, TAU);
      ctx.fill();
    }
  }
  function drawEagle(x, y, s) {
    var flap = reduced ? 0 : Math.sin(time * 9) * s * 0.16;
    ctx.fillStyle = '#4a3020';
    ctx.beginPath();
    ctx.moveTo(x - s, y - s * 0.1 - flap);
    ctx.quadraticCurveTo(x - s * 0.4, y - s * 0.62, x, y - s * 0.1);
    ctx.quadraticCurveTo(x + s * 0.4, y - s * 0.62, x + s, y - s * 0.1 - flap);
    ctx.quadraticCurveTo(x + s * 0.35, y + s * 0.16, x, y + s * 0.22);
    ctx.quadraticCurveTo(x - s * 0.35, y + s * 0.16, x - s, y - s * 0.1 - flap);
    ctx.fill();
    ball(x, y - s * 0.05, s * 0.18, '#f4f1ea');
    ctx.fillStyle = '#f2c43a';
    ctx.beginPath();
    ctx.moveTo(x - s * 0.06, y + s * 0.06);
    ctx.lineTo(x + s * 0.06, y + s * 0.06);
    ctx.lineTo(x, y + s * 0.18);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#2e1c10'; ctx.lineWidth = Math.max(1.5, s * 0.03);
    [-0.12, 0.12].forEach(function (o) {
      ctx.beginPath();
      ctx.moveTo(x + o * s, y + s * 0.18);
      ctx.lineTo(x + o * s, y + s * 0.34);
      ctx.stroke();
    });
  }
  function drawWarnSign(x, y, c) {
    var on = reduced ? true : Math.sin(time * 14) > 0;
    ctx.fillStyle = '#3a3f47';
    ctx.fillRect(x - 2, y, 4, c * 0.34);
    ctx.fillStyle = on ? '#ffd23f' : '#b98f1d';
    ctx.strokeStyle = '#1d1d24'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y - c * 0.34);
    ctx.lineTo(x + c * 0.24, y + c * 0.06);
    ctx.lineTo(x - c * 0.24, y + c * 0.06);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#1d1d24';
    ctx.font = '900 ' + Math.round(c * 0.3) + 'px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('!', x, y - c * 0.1);
    ctx.fillStyle = on ? '#ff3b3b' : '#5a0000';
    ctx.beginPath(); ctx.arc(x, y + c * 0.16, c * 0.07, 0, TAU); ctx.fill();
  }

  function draw() {
    layout();
    var W = geo.W, H = geo.H, c = geo.c, x0 = geo.x0, lh = c * 0.86;
    var dark = isDark();
    ctx.save();
    if (shake > 0) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    ctx.fillStyle = dark ? '#1d4426' : '#5c9e3c';
    ctx.fillRect(-12, -12, W + 24, H + 24);
    ensure(Math.floor(camY + H / lh) + 3);
    var first = Math.max(base, Math.floor(camY) - 4);
    var last = Math.floor(camY + H / lh) + 2;
    var y, L, top, i;
    for (y = last; y >= first; y--) {
      L = laneAt(y);
      if (!L) continue;
      top = toScreen(0, y).y - lh / 2;
      if (L.type === 'grass') {
        ctx.fillStyle = dark ? (y % 2 ? '#276335' : '#22592e') : (y % 2 ? '#79bf4f' : '#71b649');
        ctx.fillRect(0, top, W, lh + 1);
        /* Deterministic speckles and flowers */
        for (i = 0; i < 14; i++) {
          var sx = hash(y * 31 + i * 7) * W;
          var sy = top + hash(y * 17 + i * 13) * lh;
          if (i % 5 === 0) {
            ctx.fillStyle = dark ? 'rgba(255,220,240,.75)' : 'rgba(255,255,255,.9)';
            ctx.beginPath(); ctx.arc(sx, sy, Math.max(1.6, c * 0.03), 0, TAU); ctx.fill();
            ctx.fillStyle = '#ffd23f';
            ctx.beginPath(); ctx.arc(sx, sy, Math.max(1, c * 0.015), 0, TAU); ctx.fill();
          } else {
            ctx.strokeStyle = dark ? 'rgba(120,200,130,.35)' : 'rgba(50,110,40,.4)';
            ctx.lineWidth = Math.max(1, c * 0.018);
            ctx.beginPath();
            ctx.moveTo(sx, sy); ctx.lineTo(sx + c * 0.03, sy - c * 0.07);
            ctx.stroke();
          }
        }
      } else if (L.type === 'road' || L.type === 'rail') {
        ctx.fillStyle = L.type === 'road' ? (dark ? '#33363e' : '#4a4d55') : (dark ? '#4c4238' : '#6b5f52');
        ctx.fillRect(0, top, W, lh + 1);
        if (L.type === 'road') {
          var nx = laneAt(y + 1), pv = laneAt(y - 1);
          if (nx && nx.type === 'road') {
            ctx.fillStyle = 'rgba(240,235,220,.75)';
            for (i = 0; i < W; i += c) ctx.fillRect(i + c * 0.2, top - 1.5, c * 0.5, 3);
          }
          ctx.fillStyle = 'rgba(240,235,220,.5)';
          if (!pv || pv.type !== 'road') ctx.fillRect(0, top + lh - 4, W, 3);
          if (!nx || nx.type !== 'road') ctx.fillRect(0, top + 1, W, 3);
          /* Direction chevrons on the asphalt */
          ctx.fillStyle = 'rgba(255,255,255,.16)';
          var chx = x0 + c * 4.5, chy = top + lh / 2;
          ctx.beginPath();
          ctx.moveTo(chx - L.dir * c * 0.16, chy - c * 0.14);
          ctx.lineTo(chx + L.dir * c * 0.18, chy);
          ctx.lineTo(chx - L.dir * c * 0.16, chy + c * 0.14);
          ctx.lineTo(chx - L.dir * c * 0.05, chy);
          ctx.closePath(); ctx.fill();
        } else {
          for (i = -c; i < W + c; i += c * 0.5) {
            ctx.fillStyle = dark ? '#3d2817' : '#5a3a22';
            ctx.fillRect(i, top + lh * 0.18, c * 0.18, lh * 0.64);
          }
          ctx.fillStyle = dark ? '#9aa0ab' : '#b8bcc4';
          ctx.fillRect(0, top + lh * 0.28, W, 3);
          ctx.fillRect(0, top + lh * 0.68, W, 3);
        }
      } else { /* river */
        var g = ctx.createLinearGradient(0, top, 0, top + lh);
        if (dark) { g.addColorStop(0, '#1c5d8a'); g.addColorStop(1, '#144a70'); }
        else { g.addColorStop(0, '#3a9ad9'); g.addColorStop(1, '#2a7fc0'); }
        ctx.fillStyle = g;
        ctx.fillRect(0, top, W, lh + 1);
        ctx.strokeStyle = 'rgba(255,255,255,.3)';
        ctx.lineWidth = 2;
        var off = reduced ? 0 : (time * 30 * L.dir) % (c * 1.5);
        for (i = off - c * 1.5; i < W; i += c * 1.5) {
          ctx.beginPath();
          ctx.moveTo(i, top + lh * 0.5);
          ctx.quadraticCurveTo(i + c * 0.2, top + lh * 0.38, i + c * 0.4, top + lh * 0.5);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(255,255,255,.35)';
        ctx.fillRect(0, top, W, 3);
        ctx.fillRect(0, top + lh - 3, W, 3);
        /* Flow chevrons */
        ctx.fillStyle = 'rgba(255,255,255,.22)';
        var fx2 = x0 + c * 4.5, fy2 = top + lh * 0.5;
        ctx.beginPath();
        ctx.moveTo(fx2 - L.dir * c * 0.14, fy2 - c * 0.11);
        ctx.lineTo(fx2 + L.dir * c * 0.16, fy2);
        ctx.lineTo(fx2 - L.dir * c * 0.14, fy2 + c * 0.11);
        ctx.lineTo(fx2 - L.dir * c * 0.04, fy2);
        ctx.closePath(); ctx.fill();
      }
    }
    /* Objects, back to front */
    for (y = last; y >= first; y--) {
      L = laneAt(y);
      if (!L) continue;
      var cy = toScreen(0, y).y;
      if (L.type === 'grass') {
        for (i = 0; i < L.trees.length; i++) {
          drawTree(toScreen(L.trees[i], y).x, cy, c, dark);
        }
        if (L.coin >= 0) drawCoin(toScreen(L.coin, y).x, cy, c);
      }
      if (L.items) {
        for (i = 0; i < L.items.length; i++) {
          var it = L.items[i], px = x0 + it.x * c;
          if (L.type === 'road') drawCar(px, cy, it.len * c, c, it.color, it.ci || 0, L.dir, dark);
          else if (L.type === 'river') drawLog(px, cy, it.len * c, c);
          else if (L.type === 'rail') drawTrain(px, cy, it.len * c, c, L.dir, dark);
        }
      }
      if (y === hero.y) drawHero();
    }
    /* Meadow edges: a light shade so traffic stays readable as it
       approaches, a fence along the field, and trees/flowers in the
       margins of grass lanes so wide screens stay full of meadow. */
    ctx.fillStyle = dark ? 'rgba(6,16,10,.34)' : 'rgba(10,30,12,.18)';
    ctx.fillRect(0, 0, x0, H);
    ctx.fillRect(x0 + COLS * c, 0, W - x0 - COLS * c, H);
    if (x0 > 60) {
      for (y = last; y >= first; y--) {
        L = laneAt(y);
        if (!L || L.type !== 'grass') continue;
        var my = toScreen(0, y).y;
        if (hash(y * 13 + 5) < 0.62) {
          drawTree(24 + hash(y * 29 + 1) * (x0 - 52), my, c * 0.92, dark);
        }
        if (hash(y * 17 + 9) < 0.62) {
          drawTree(x0 + COLS * c + 28 + hash(y * 37 + 3) * (W - x0 - COLS * c - 56), my, c * 0.92, dark);
        }
      }
    }
    if (x0 > 26) {
      ctx.fillStyle = dark ? 'rgba(90,60,35,.95)' : 'rgba(107,68,38,.95)';
      ctx.fillRect(x0 - 6, 0, 3, H);
      ctx.fillRect(x0 + COLS * c + 3, 0, 3, H);
      for (var fy = (camY * lh) % lh - lh; fy < H; fy += lh) {
        ctx.fillRect(x0 - 8, fy, 6, lh * 0.62);
        ctx.fillRect(x0 + COLS * c + 2, fy, 6, lh * 0.62);
      }
    }
    /* Railway warning signs, above the side shade */
    for (y = last; y >= first; y--) {
      L = laneAt(y);
      if (L && L.type === 'rail' && L.warn > 0) {
        var wy = toScreen(0, y).y - c * 0.1;
        drawWarnSign(Math.max(18, x0 - c * 0.45), wy, c);
        drawWarnSign(Math.min(W - 18, x0 + COLS * c + c * 0.45), wy, c);
      }
    }
    /* Particles and floating texts */
    for (i = 0; i < parts.length; i++) {
      var p = parts[i];
      ctx.globalAlpha = clamp(1 - p.t / p.life, 0, 1);
      ctx.fillStyle = p.col;
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.6, c * 0.045), 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (i = 0; i < floats.length; i++) {
      var fl = floats[i];
      ctx.globalAlpha = clamp(1 - fl.t / 0.9, 0, 1);
      ctx.font = '900 ' + Math.round(clamp(c * 0.34, 14, 24)) + 'px system-ui, sans-serif';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,40,15,.75)';
      ctx.strokeText(fl.text, fl.x, fl.y);
      ctx.fillStyle = fl.col;
      ctx.fillText(fl.text, fl.x, fl.y);
    }
    ctx.globalAlpha = 1;
    /* Soft vignette */
    var vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.55, W / 2, H / 2, Math.max(W, H) * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, dark ? 'rgba(0,0,0,.42)' : 'rgba(20,40,15,.22)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  /* Input */
  var swipe = null;
  canvas.addEventListener('pointerdown', function (e) {
    Snd.init();
    swipe = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointerup', function (e) {
    if (!swipe) return;
    var dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    swipe = null;
    if (state !== 'playing') return;
    if (Math.hypot(dx, dy) < 22) hop(0, 1);
    else if (Math.abs(dx) > Math.abs(dy)) hop(dx > 0 ? 1 : -1, 0);
    else hop(0, dy < 0 ? 1 : -1);
  });
  canvas.addEventListener('pointercancel', function () { swipe = null; });
  [['pad-left', -1, 0], ['pad-right', 1, 0], ['pad-up', 0, 1], ['pad-down', 0, -1]]
    .forEach(function (b) {
      var el = $(b[0]);
      el.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        el.classList.add('on');
        Snd.init();
        hop(b[1], b[2]);
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
        el.addEventListener(ev, function () { el.classList.remove('on'); });
      });
      el.addEventListener('click', function (e) { e.preventDefault(); });
    });

  document.addEventListener('keydown', function (e) {
    var code = e.code;
    if (code === 'Escape' && fsElement()) return; /* Esc exits fullscreen, no pause */
    if (code === 'Escape' || code === 'KeyP') {
      if (state === 'playing') { e.preventDefault(); pause(); }
      else if (state === 'paused') { e.preventDefault(); resume(); }
      return;
    }
    if (state !== 'playing') return;
    var d = {
      ArrowUp: [0, 1], KeyW: [0, 1], Space: [0, 1],
      ArrowDown: [0, -1], KeyS: [0, -1],
      ArrowLeft: [-1, 0], KeyA: [-1, 0],
      ArrowRight: [1, 0], KeyD: [1, 0]
    }[code];
    if (d) {
      e.preventDefault();
      Snd.init();
      hop(d[0], d[1]);
    }
  });

  ui.btnPause.addEventListener('click', function () {
    if (state === 'playing') pause();
    else if (state === 'paused') resume();
  });
  ui.btnSound.addEventListener('click', function () {
    Snd.init();
    Snd.setMuted(!Snd.muted);
    syncSoundBtn();
    announce(Snd.muted ? 'Sound off' : 'Sound on');
  });
  /* Fullscreen: red button in game, also in menu. Safari iPhone has
     no element fullscreen: button stays hidden. A refused request
     (iframe without allowfullscreen) hides it too. */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { ui.btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) ui.btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  ui.btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { ui.btnFs.classList.add('hidden'); });
    } catch (err) { ui.btnFs.classList.add('hidden'); }
  });
  [ui.btnFs, ui.btnPause, ui.btnSound].forEach(function (b) {
    b.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  });

  /* Touch controls only where touch is real: coarse pointer, or the
     first actual touch. Desktop keeps keys/tap/swipe, no pad. */
  function markTouch() { document.body.classList.add('touch'); }
  if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) markTouch();
  document.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'touch') markTouch();
  }, true);

  $('btn-gentle').addEventListener('click', function () { start('gentle'); });
  $('btn-classic').addEventListener('click', function () { start('classic'); });
  $('btn-swift').addEventListener('click', function () { start('swift'); });
  ui.btnContinue.addEventListener('click', continueGame);
  ui.ovPrimary.addEventListener('click', function () {
    if (state === 'paused') resume();
    else if (state === 'over') start(mode);
  });
  ui.ovSecondary.addEventListener('click', function () {
    if (state === 'paused' || state === 'over') toMenu();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'playing') pause();
  });
  window.addEventListener('blur', function () {
    if (state === 'playing') pause();
  });
  window.addEventListener('resize', draw);

  /* Screenshot/test arrangements: deterministic scenes with the
     chick mid-crossing (road, river, railway warning). */
  function arrange(n) {
    var m = ['gentle', 'classic', 'swift'][n] || 'classic';
    start(m, 4242 + n * 977);
    ensure(30);
    function setLane(y, lane) { lanes[y - base] = lane; }
    function grass(trees, coin) { return { type: 'grass', trees: trees, coin: coin == null ? -1 : coin }; }
    function road(dir, speed, items) { return { type: 'road', dir: dir, speed: speed * dir, items: items }; }
    function river(dir, speed, items) { return { type: 'river', dir: dir, speed: speed * dir, items: items }; }
    function car(x, len, ci) { return { x: x, len: len, color: CAR_COLORS[ci], ci: ci }; }
    if (n === 0) {
      setLane(8, grass([1, 7], 6));
      setLane(9, road(1, 2.2, [car(0.4, 1.3, 0), car(5.6, 2.2, 1)]));
      setLane(10, grass([2], 5));
      setLane(11, road(-1, 2.6, [car(1.2, 1.3, 3), car(6.8, 1.3, 4)]));
      setLane(12, river(1, 1.6, [{ x: 0.5, len: 3 }, { x: 5.5, len: 2 }]));
      setLane(13, grass([0, 8], -1));
      hero.x = 4; hero.y = 10; hero.fx = 4; hero.fy = 10; hero.t = 1; hero.dir = 0;
      rows = 10; coinsRun = 2;
    } else if (n === 1) {
      setLane(9, road(-1, 2.8, [car(0.8, 2.2, 1), car(6.2, 1.3, 0)]));
      setLane(10, river(1, 1.8, [{ x: 2.4, len: 3 }, { x: 7.6, len: 2 }]));
      setLane(11, grass([1, 6], 4));
      setLane(12, road(1, 3.1, [car(2.0, 1.3, 2), car(7.0, 2.2, 5)]));
      setLane(13, river(-1, 1.5, [{ x: 0.2, len: 2 }, { x: 4.8, len: 3 }]));
      hero.x = 3.6; hero.y = 10; hero.fx = 3.6; hero.fy = 10; hero.t = 1; hero.dir = 0;
      rows = 21; coinsRun = 3;
    } else {
      setLane(9, grass([2, 7], 5));
      setLane(10, road(1, 3.4, [car(0.2, 1.3, 4), car(4.6, 2.2, 0)]));
      setLane(11, { type: 'rail', dir: 1, speed: 22, items: [], timer: 0.9, warn: 1 });
      setLane(12, grass([0, 3, 8], -1));
      setLane(13, river(-1, 2.0, [{ x: 1.0, len: 3 }, { x: 6.4, len: 2 }]));
      hero.x = 4; hero.y = 9; hero.fx = 4; hero.fy = 9; hero.t = 1; hero.dir = 0;
      rows = 34; coinsRun = 4;
    }
    camY = hero.y - 2.2;
    idleT = 0; lastMile = Math.floor(rows / 25);
    hudCache = '';
    syncHud(false);
    draw();
  }

  /* Boot: a quiet meadow behind the start screen */
  resetWorld(7);
  hero.y = 2; hero.fy = 2; camY = 0;
  syncSoundBtn();
  refreshRecord();
  refreshContinue();
  showGameUi(false);
  draw();

  var STEP = 1 / 120, acc = 0, lastTs = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!lastTs) lastTs = ts;
    var dt = Math.min(0.1, (ts - lastTs) / 1000);
    lastTs = ts;
    if (state !== 'paused') {
      acc += dt;
      var guard = 0;
      while (acc >= STEP && guard < 16) { step(STEP); acc -= STEP; guard++; }
      if (guard >= 16) acc = 0;
    }
    draw();
  }
  requestAnimationFrame(frame);

  window.__roadHopper = {
    state: function () {
      var around = [];
      for (var y = hero.y - 2; y <= hero.y + 4; y++) {
        var L = laneAt(y);
        around.push(L ? L.type : null);
      }
      return {
        state: state, mode: mode, rows: rows, points: points(),
        coins: coinsRun, totalCoins: totalCoins,
        hero: { x: hero.x, y: hero.y, t: hero.t, how: hero.how },
        camY: camY, idleT: idleT, queued: !!queued,
        best: bests[mode], around: around,
        lane: laneAt(hero.y) ? laneAt(hero.y).type : null
      };
    },
    start: start,
    arrange: arrange,
    hop: hop
  };
})();
