/* Secret game: "Aggie Dash". A USU caller in a headset runs across campus, starting at the ACE call center.
   Open it by typing "aggie" anywhere on the page (outside a text box), or by tapping
   the "Caller Portal" text under the header title five times quickly. All art is drawn here in code. */
(() => {
  'use strict';
  const W = 900, H = 300, GROUND = 252;          // GROUND: where feet touch the sidewalk
  const NAVY = '#0f2439', USU = '#00263a', ACCENT = '#00a0df';
  const BEST_KEY = 'aceGameBest', LOOK_KEY = 'aceGameLook';
  const TRIES_KEY = 'aceGameTries', TRIES_PER_DAY = 3;
  const LEVEL_KEY = 'aceGameLevel';
  const BOSS_FIRST = 1000, BOSS_EVERY = 600, BOSS_BONUS = 100;

  let overlay, canvas, ctx, raf = 0, running = false, over = false, started = false, panelOpen = false;
  let t = 0, speed = 0, dist = 0, bonus = 0, best = +(localStorage.getItem(BEST_KEY) || 0);
  let player, obstacles, spawnIn, clouds, trees, buildings, last = 0, nextBuilding = 0;
  let ending = null;   // Level 1's ending scene, once Thistle has been outrun
  let boss = null, warning = 0, nextBossAt = BOSS_FIRST, flash = '', flashFor = 0;

  /* ---------- Drawing helpers ---------- */
  const R = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
  const poly = (pts, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); pts.slice(1).forEach(p => ctx.lineTo(p[0], p[1])); ctx.closePath(); ctx.fill(); };
  const ellipse = (x, y, rx, ry, c, rot = 0) => { ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2); ctx.fill(); };
  const text = (s, x, y, font, c, align = 'center') => { ctx.fillStyle = c; ctx.font = font; ctx.textAlign = align; ctx.fillText(s, x, y); };
  const shade = (hex, amt) => {
    const n = parseInt(hex.slice(1), 16);
    return '#' + [n >> 16, n >> 8 & 255, n & 255].map(v => Math.max(0, Math.min(255, Math.round(v + (amt < 0 ? v : 255 - v) * amt))).toString(16).padStart(2, '0')).join('');
  };
  const score = () => Math.floor(dist / 10) + bonus;

  /* ---------- Three tries a day (counted on this device; resets at midnight) ---------- */
  const today = () => new Date().toLocaleDateString('en-CA');
  function triesUsed() {
    try { const v = JSON.parse(localStorage.getItem(TRIES_KEY) || '{}'); return v.date === today() ? Math.max(0, +v.n || 0) : 0; } catch (e) { return 0; }
  }
  const triesLeft = () => Math.max(0, TRIES_PER_DAY - triesUsed());
  const OUT_MSG = 'You have used all ' + TRIES_PER_DAY + ' tries for today. Come back tomorrow!';
  function useTry() {
    if (!triesLeft()) { overlay.querySelector('.gameMsg').textContent = OUT_MSG; return false; }
    try { localStorage.setItem(TRIES_KEY, JSON.stringify({ date: today(), n: triesUsed() + 1 })); } catch (e) { /* storage blocked */ }
    return true;
  }
  const runMsg = () => (triesLeft() ? triesText().replace(/^./, c => c.toUpperCase()) + '.' : 'This is your last try today!') + ' Jump: Space, ↑ or tap. Duck: ↓.';
  const triesText = () => { const n = triesLeft(); return n + (n === 1 ? ' try' : ' tries') + ' left today'; };

  /* ---------- Sprite cache: everything is drawn once into a small canvas, then stamped each frame ---------- */
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  function paint(w, h, fn) { const c = mk(w, h), keep = ctx; ctx = c.getContext('2d'); try { fn(); } finally { ctx = keep; } return c; }
  // Outline a sprite by stamping a tinted silhouette around it (outermost layer first).
  function outlined(src, layers) {
    const pad = Math.max(...layers.map(l => l[1])) + 1, out = mk(src.width + pad * 2, src.height + pad * 2), o = out.getContext('2d');
    layers.forEach(([col, r]) => {
      const sil = mk(src.width, src.height), g = sil.getContext('2d');
      g.drawImage(src, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = col; g.fillRect(0, 0, sil.width, sil.height);
      for (let a = 0; a < 16; a++) o.drawImage(sil, pad + Math.round(Math.cos(a * Math.PI / 8) * r), pad + Math.round(Math.sin(a * Math.PI / 8) * r));
    });
    o.drawImage(src, pad, pad);
    return { c: out, pad };
  }
  const cache = new Map();
  const cached = (key, make) => { let v = cache.get(key); if (!v) { v = make(); cache.set(key, v); } return v; };

  /* ---------- Character look (players can change it) ---------- */
  const OPTIONS = {
    skin: { label: 'Skin', swatch: true, items: [['#fde3cb', 'Light'], ['#f3cfae', 'Fair'], ['#e0ac83', 'Medium'], ['#c68a5e', 'Tan'], ['#9a6440', 'Brown'], ['#6b4329', 'Deep']] },
    hairStyle: { label: 'Hair', items: [['ponytail', 'Ponytail'], ['long', 'Long'], ['braid', 'Braid'], ['buns', 'Space buns'], ['curly', 'Curly'], ['short', 'Short'], ['buzz', 'Buzz cut'], ['mohawk', 'Mohawk']] },
    hairColor: { label: 'Hair color', swatch: true, items: [['#6b3d22', 'Brown'], ['#1f1a17', 'Black'], ['#e3c06b', 'Blonde'], ['#a4472a', 'Auburn'], ['#bdbdbd', 'Silver'], ['#1e88c9', 'Aggie blue'], ['#e87ab0', 'Pink'], ['#7d4fb8', 'Purple'], ['#3f9b5b', 'Green']] },
    top: { label: 'Top', items: [['navy', 'Navy “U” tee'], ['white', 'White “U” tee'], ['hoodie', 'Aggie blue hoodie'], ['polo', 'ACE polo'], ['jersey', 'Game-day jersey'], ['flannel', 'Red flannel'], ['overalls', 'Farm overalls']] },
    bottom: { label: 'Bottoms', items: [['jeans', 'Jeans'], ['leggings', 'Black leggings'], ['khakis', 'Khakis'], ['joggers', 'Blue joggers'], ['skirt', 'Navy skirt'], ['shorts', 'Shorts']] },
    shoes: { label: 'Shoes', items: [['white', 'White sneakers'], ['black', 'Black sneakers'], ['blue', 'Blue sneakers'], ['red', 'Red sneakers'], ['boots', 'Cowboy boots']] },
    acc: { label: 'Extra', items: [['none', 'None'], ['glasses', 'Glasses'], ['shades', 'Sunglasses'], ['cowboy', 'Cowboy hat'], ['beanie', 'Aggie beanie'], ['bow', 'Bow'], ['flower', 'Flower'], ['crown', 'Top Caller crown']] },
    headset: { label: 'Headset', swatch: true, items: [['#1d1d1d', 'Black'], ['#00a0df', 'Blue'], ['#f1f3f5', 'White'], ['#e64980', 'Pink']] }
  };
  const DEFAULT_LOOK = { skin: '#f3cfae', hairStyle: 'ponytail', hairColor: '#6b3d22', top: 'navy', bottom: 'jeans', shoes: 'white', acc: 'none', headset: '#1d1d1d' };
  let look = (() => {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(LOOK_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    const out = { ...DEFAULT_LOOK };
    Object.keys(OPTIONS).forEach(k => { if (OPTIONS[k].items.some(i => i[0] === saved[k])) out[k] = saved[k]; });
    return out;
  })();
  const saveLook = () => { try { localStorage.setItem(LOOK_KEY, JSON.stringify(look)); } catch (e) { /* storage blocked */ } };

  const TOPS = {
    navy: { base: USU, sleeve: null }, white: { base: '#f5f7f8', sleeve: null }, hoodie: { base: ACCENT, sleeve: ACCENT },
    polo: { base: '#1f6fa3', sleeve: null }, jersey: { base: '#f5f7f8', sleeve: USU }, flannel: { base: '#b33a3a', sleeve: '#b33a3a' }, overalls: { base: '#f5f7f8', sleeve: null }
  };
  const BOTTOMS = { jeans: '#3b5b8c', leggings: '#232323', khakis: '#b9a57a', joggers: '#1e88c9', skirt: '#1b3557', shorts: '#b9a57a' };
  const SHOES = { white: '#ffffff', black: '#1f1f1f', blue: '#1e88c9', red: '#d64545', boots: '#7a4b2a' };

  /* ---------- The caller, drawn on a 2px grid (standing 16 x 26, sliding 22 x 15) ---------- */
  function drawCaller(x, y, ducking, frame, airborne) {
    const P = (gx, gy, gw, gh, c) => R(x + gx * 2, y + gy * 2, gw * 2, gh * 2, c);
    const L = look, SKIN = L.skin, HC = L.hairColor, HC2 = shade(HC, -0.25), HS = L.headset;
    const top = TOPS[L.top], legC = BOTTOMS[L.bottom], shoeC = SHOES[L.shoes];
    const bareLegs = L.bottom === 'skirt' || L.bottom === 'shorts';
    const micC = HS === ACCENT ? '#ffffff' : ACCENT;
    const longHair = ['ponytail', 'long', 'braid'].includes(L.hairStyle);

    if (ducking) {
      P(0, 11, 6, 3, bareLegs ? SKIN : legC); P(15, 12, 6, 2, bareLegs ? SKIN : legC);
      if (bareLegs) P(1, 10, 6, 2, legC);
      P(0, 13, 3, 2, shoeC); P(20, 13, 2, 2, shoeC);
      P(3, 7, 14, 5, top.base);
      if (L.top === 'navy' || L.top === 'white') { const u = L.top === 'navy' ? '#fff' : USU; P(8, 8, 1, 3, u); P(11, 8, 1, 3, u); P(8, 10, 4, 1, u); }
      if (L.top === 'flannel') { P(3, 9, 14, 1, '#7a2222'); P(9, 7, 1, 5, '#7a2222'); }
      if (L.top === 'overalls') P(6, 8, 8, 4, '#3d6aa6');
      if (L.top === 'jersey') P(3, 7, 14, 1, USU);
      P(13, 0, 8, 7, SKIN);
      if (L.hairStyle === 'buzz') P(13, 0, 8, 1, HC2); else { P(13, 0, 8, 2, HC); P(12, 1, 2, 5, HC); }
      if (longHair) { P(7, 1, 6, 2, HC); P(5, 2, 3, 2, HC2); }
      if (L.hairStyle === 'curly') { P(12, -1, 10, 3, HC); P(11, 0, 3, 6, HC); }
      if (L.hairStyle === 'buns') { P(13, -2, 3, 2, HC); P(18, -2, 3, 2, HC); }
      if (L.hairStyle === 'mohawk') P(15, -2, 3, 3, HC);
      P(12, 1, 1, 6, HS); P(11, 4, 2, 3, HS); P(14, 6, 5, 1, shade(HS, -0.3)); P(19, 5, 2, 2, micC);
      P(18, 3, 1, 1, NAVY);
      if (L.acc === 'shades') P(17, 3, 4, 1, '#111'); if (L.acc === 'glasses') P(17, 3, 4, 1, '#2b2b2b');
      if (L.acc === 'cowboy') { P(11, 0, 12, 1, '#7a4b2a'); P(14, -2, 6, 2, '#8b5a32'); }
      if (L.acc === 'beanie') { P(13, -1, 8, 2, USU); P(16, -2, 2, 1, '#fff'); }
      if (L.acc === 'bow') { P(12, -1, 2, 2, '#e64980'); P(15, -1, 2, 2, '#e64980'); }
      if (L.acc === 'flower') P(19, -1, 2, 2, '#ffd43b');
      if (L.acc === 'crown') P(14, -2, 6, 1, '#f2c037');
      return;
    }

    const b = airborne ? 0 : frame, swing = frame ? 1 : 0;
    // hair that falls behind the body
    if (L.hairStyle === 'long') P(2, 1 + b, 3, 13, HC);
    if (L.hairStyle === 'braid') { P(3, 1 + b, 2, 7, HC); P(2, 8 + b, 2, 2, HC2); P(3, 10 + b, 2, 2, HC); P(2, 12 + b, 2, 2, HC2); P(2, 14 + b, 2, 1, ACCENT); }
    if (L.hairStyle === 'ponytail') { P(0, 2 + b + swing, 3, 2, HC); P(0, 4 + b + swing, 2, 4, HC2); }
    // legs and shoes
    const leg = (gx, gy, boot) => {
      if (L.bottom === 'shorts') { P(gx, gy, 3, 1, legC); P(gx, gy + 1, 3, 3, SKIN); }
      else P(gx, gy, 3, 4, bareLegs ? SKIN : legC);
      if (boot) P(gx - 1, gy + 3, 4, 3, shoeC); else P(gx - 1, gy + 4, 4, 2, shoeC);
    };
    const boots = L.shoes === 'boots';
    if (L.bottom === 'skirt') P(3, 18 + b, 10, 3, legC); else P(4, 18 + b, 8, 2, legC);
    if (airborne) { leg(4, 20, boots); leg(10, 19, boots); }
    else if (frame) { leg(3, 20, boots); leg(11, 20, boots); }
    else { leg(5, 20, boots); leg(9, 20, boots); }
    if (L.bottom === 'skirt') P(3, 18 + b, 10, 3, legC);
    // top
    P(3, 10 + b, 10, 8, top.base);
    if (L.top === 'navy' || L.top === 'white') { const u = L.top === 'navy' ? '#fff' : USU; P(6, 11 + b, 1, 5, u); P(9, 11 + b, 1, 5, u); P(6, 15 + b, 4, 1, u); }
    if (L.top === 'hoodie') { P(4, 10 + b, 8, 1, shade(ACCENT, -0.25)); P(7, 11 + b, 1, 2, '#fff'); P(9, 11 + b, 1, 2, '#fff'); P(5, 15 + b, 6, 2, shade(ACCENT, -0.2)); }
    if (L.top === 'polo') { P(6, 10 + b, 4, 1, '#fff'); P(7, 11 + b, 2, 2, '#e8f2f8'); P(10, 12 + b, 1, 1, '#f2c037'); }
    if (L.top === 'jersey') { P(3, 10 + b, 10, 2, USU); P(7, 12 + b, 2, 5, USU); P(6, 13 + b, 1, 1, USU); }
    if (L.top === 'flannel') { P(3, 12 + b, 10, 1, '#7a2222'); P(3, 15 + b, 10, 1, '#7a2222'); P(6, 10 + b, 1, 8, '#7a2222'); P(10, 10 + b, 1, 8, '#7a2222'); }
    if (L.top === 'overalls') { P(5, 13 + b, 6, 5, '#3d6aa6'); P(5, 10 + b, 1, 3, '#3d6aa6'); P(10, 10 + b, 1, 3, '#3d6aa6'); P(6, 13 + b, 1, 1, '#f2c037'); P(9, 13 + b, 1, 1, '#f2c037'); }
    // arms (long sleeves or short sleeves)
    const a = frame ? 1 : -1;
    [[1, 11 + b + a], [13, 11 + b - a]].forEach(([ax, ay]) => {
      if (top.sleeve) { P(ax, ay, 2, 5, top.sleeve); P(ax, ay + 5, 2, 1, SKIN); }
      else { P(ax, ay, 2, 2, top.base); P(ax, ay + 2, 2, 4, SKIN); }
    });
    // head and face
    P(4, 2 + b, 9, 8, SKIN);
    P(10, 5 + b, 1, 1, NAVY); P(9, 8 + b, 2, 1, '#d98f85'); P(11, 7 + b, 1, 1, shade(SKIN, -0.12));
    // hair on top
    const cap = () => { P(4, 0 + b, 9, 2, HC); P(3, 1 + b, 2, 6, HC); P(4, 2 + b, 2, 2, HC); P(9, 2 + b, 3, 1, HC); P(10, 4 + b, 2, 1, HC2); };
    switch (L.hairStyle) {
      case 'ponytail': cap(); P(1, 1 + b, 3, 2, ACCENT); break;
      case 'long': cap(); P(3, 1 + b, 2, 9, HC); break;
      case 'braid': cap(); break;
      case 'short': P(4, 0 + b, 9, 2, HC); P(3, 1 + b, 2, 4, HC); P(10, 2 + b, 2, 1, HC); P(10, 4 + b, 2, 1, HC2); break;
      case 'curly': P(2, -1 + b, 12, 4, HC); P(1, 1 + b, 3, 9, HC); P(12, 1 + b, 2, 2, HC); [[3, 0], [7, -1], [11, 0], [2, 4], [2, 7]].forEach(([cx, cy]) => P(cx, cy + b, 1, 1, HC2)); P(10, 4 + b, 2, 1, HC2); break;
      case 'buns': cap(); P(3, -2 + b, 4, 3, HC); P(10, -2 + b, 4, 3, HC); P(4, -1 + b, 1, 1, HC2); P(11, -1 + b, 1, 1, HC2); break;
      case 'buzz': P(4, 1 + b, 9, 1, HC2); P(3, 2 + b, 2, 3, HC2); break;
      case 'mohawk': P(4, 1 + b, 9, 1, HC2); P(6, -3 + b, 4, 5, HC); break;
    }
    // headset
    P(5, 0 + b, 1, 8, HS); P(4, 5 + b, 3, 3, HS); P(7, 8 + b, 5, 1, shade(HS, -0.3)); P(12, 7 + b, 2, 2, micC);
    // accessory
    switch (L.acc) {
      case 'glasses': P(8, 4 + b, 5, 1, '#2b2b2b'); P(8, 5 + b, 2, 1, '#cfe8f5'); P(11, 5 + b, 2, 1, '#cfe8f5'); P(10, 5 + b, 1, 1, '#2b2b2b'); break;
      case 'shades': P(8, 4 + b, 5, 2, '#111'); P(9, 4 + b, 1, 1, '#555'); break;
      case 'cowboy': P(2, 0 + b, 13, 1, '#7a4b2a'); P(5, -3 + b, 7, 3, '#8b5a32'); P(5, -1 + b, 7, 1, ACCENT); break;
      case 'beanie': P(4, -1 + b, 9, 3, USU); P(4, 1 + b, 9, 1, '#1b4a6b'); P(7, -3 + b, 3, 2, '#fff'); break;
      case 'bow': P(2, -1 + b, 2, 2, '#e64980'); P(5, -1 + b, 2, 2, '#e64980'); P(4, -1 + b, 1, 2, '#c2255c'); break;
      case 'flower': P(11, -1 + b, 3, 3, '#ffd43b'); P(12, 0 + b, 1, 1, '#f08c00'); break;
      case 'crown': P(5, -2 + b, 7, 2, '#f2c037'); P(5, -3 + b, 1, 1, '#f2c037'); P(8, -3 + b, 1, 1, '#f2c037'); P(11, -3 + b, 1, 1, '#f2c037'); P(8, -2 + b, 1, 1, '#e03131'); break;
    }
  }

  /* ---------- Background campus buildings (they roll past behind the caller) ---------- */
  const LAWN_TOP = GROUND - 30;

  // The ACE call center, drawn from its photo: a long white barrel-roofed metal building with roof
  // vents, satellite dishes out front, a black lattice antenna tower behind and a hedge along the front.
  function drawCallCenter(x) {
    const base = LAWN_TOP + 4, w = 380, wallH = 22, roofH = 66;
    const tx = x + 40, tTop = base - 196;
    R(tx, tTop, 3, 196, '#1c1c1c'); R(tx + 22, tTop, 3, 196, '#1c1c1c');
    ctx.strokeStyle = '#1c1c1c'; ctx.lineWidth = 2; ctx.beginPath();
    for (let yy = tTop; yy < base - 10; yy += 18) { ctx.moveTo(tx + 1, yy); ctx.lineTo(tx + 24, yy + 18); ctx.moveTo(tx + 24, yy); ctx.lineTo(tx + 1, yy + 18); }
    ctx.stroke();
    R(tx - 6, tTop + 14, 6, 10, '#2a2a2a'); R(tx + 25, tTop + 34, 6, 10, '#2a2a2a'); R(tx - 6, tTop + 70, 6, 10, '#2a2a2a'); R(tx + 10, tTop - 12, 3, 14, '#1c1c1c');
    const top = base - wallH - roofH;
    ctx.fillStyle = '#f4f6f7';
    ctx.beginPath(); ctx.moveTo(x + 50, base - wallH);
    ctx.bezierCurveTo(x + 60, top - 4, x + w - 60, top - 4, x + w, base - wallH - 6);
    ctx.lineTo(x + w, base - wallH); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#d5dbe0'; ctx.lineWidth = 1;
    for (let i = 1; i < 34; i++) { const yy = base - wallH - (roofH - 4) * Math.sin(Math.PI * i / 34) * 0.95; ctx.beginPath(); ctx.moveTo(x + 50 + i * 10, base - wallH); ctx.lineTo(x + 50 + i * 10 + 2, yy + 2); ctx.stroke(); }
    ctx.strokeStyle = '#c3ccd3'; ctx.beginPath(); ctx.moveTo(x + 50, base - wallH); ctx.bezierCurveTo(x + 60, top - 4, x + w - 60, top - 4, x + w, base - wallH - 6); ctx.stroke();
    [[x + 175, top + 14], [x + 210, top + 12]].forEach(([vx, vy]) => { R(vx, vy, 26, 14, '#e9edf0'); R(vx + 4, vy + 4, 18, 8, '#5e6b75'); R(vx - 2, vy - 2, 30, 3, '#cfd6db'); });
    R(x + 145, top + 4, 12, 10, '#dfe4e8');
    R(x + 50, base - wallH, w - 50, wallH, '#e8ecef');
    R(x + 120, base - wallH + 6, 26, 10, '#7d8b96'); R(x + 260, base - wallH + 6, 30, 10, '#7d8b96'); R(x + 330, base - wallH + 5, 22, 12, '#7d8b96');
    R(x + 200, base - wallH + 3, 16, 19, '#5c4a3a');
    [[x + 8, 30, '#f2f4f5'], [x + 52, 26, '#f2f4f5'], [x + 92, 24, '#eef0f1'], [x + 130, 22, '#e8e4da'], [x + 168, 20, '#3e4449']].forEach(([dx, r, c], i) => {
      R(dx + r - 2, base - 14, 4, 14, '#9aa3aa');
      ellipse(dx + r, base - 14 - r * 0.7, r * 0.55, r, c, -0.5 - i * 0.05);
      ctx.strokeStyle = '#b9c1c7'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(dx + r, base - 14 - r * 0.7, r * 0.55, r, -0.5 - i * 0.05, 0, Math.PI * 2); ctx.stroke();
      R(dx + r + 6, base - 18 - r * 0.7, 6, 2, '#777');
    });
    R(x, base - 10, 170, 2, '#c9ced2'); for (let i = 0; i < 18; i++) R(x + i * 10, base - 14, 1, 6, '#c9ced2');
    for (let i = 0; i < 20; i++) ellipse(x + 190 + i * 10, base - 4, 11, 12, i % 2 ? '#2f5d2a' : '#356b2f');
    R(x + 66, base + 4, 3, 14, '#4b5862'); R(x + 112, base + 4, 3, 14, '#4b5862');
    R(x + 56, base - 12, 70, 18, USU); R(x + 58, base - 10, 66, 14, '#0b3550');
    text('ACE CALL CENTER', x + 91, base + 1, '800 8px system-ui, sans-serif', '#fff');
  }
  function drawOldMain(x) {
    const base = LAWN_TOP + 2, w = 230, STONE = '#c99f78', DARK = '#9e7b5c';
    R(x, base - 60, w, 60, STONE); R(x - 4, base - 64, w + 8, 6, DARK);
    for (let r = 0; r < 2; r++) for (let i = 0; i < 10; i++) { if (i === 4 || i === 5) continue; R(x + 10 + i * 22, base - 52 + r * 26, 10, 16, '#41556a'); R(x + 10 + i * 22, base - 54 + r * 26, 10, 3, '#e8d6c0'); }
    const tx = x + w / 2 - 24;
    R(tx, base - 130, 48, 130, STONE); R(tx - 3, base - 132, 54, 5, DARK);
    R(tx + 6, base - 46, 36, 46, '#3a2b20'); poly([[tx + 6, base - 46], [tx + 24, base - 58], [tx + 42, base - 46]], '#3a2b20');
    ellipse(tx + 24, base - 104, 12, 12, '#fdfcf8'); ctx.strokeStyle = NAVY; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(tx + 24, base - 104); ctx.lineTo(tx + 24, base - 112); ctx.moveTo(tx + 24, base - 104); ctx.lineTo(tx + 30, base - 104); ctx.stroke();
    poly([[tx - 4, base - 132], [tx + 24, base - 172], [tx + 52, base - 132]], '#5f6a73');
    R(tx + 22, base - 182, 4, 12, '#5f6a73'); R(tx + 14, base - 80, 20, 14, '#41556a');
    text('OLD MAIN', x + w / 2, base - 66, '700 7px system-ui, sans-serif', '#f6ead9');
  }
  function drawBrickHall(x) {
    const base = LAWN_TOP + 2, w = 170, h = 84;
    R(x, base - h, w, h, '#a4533c'); R(x - 3, base - h - 5, w + 6, 6, '#6e3526');
    for (let r = 0; r < 3; r++) for (let i = 0; i < 7; i++) R(x + 10 + i * 23, base - h + 10 + r * 24, 13, 15, r === 2 && i === 3 ? '#3a2b20' : '#9fc6dc');
    for (let r = 0; r < 10; r++) R(x, base - h + 4 + r * 8, w, 1, '#91472f');
  }
  function drawLibrary(x) {
    const base = LAWN_TOP + 2, w = 200;
    R(x, base - 70, w, 70, '#cdb89a'); R(x + 60, base - 92, 80, 92, '#b9a382');
    R(x + 70, base - 84, 60, 70, '#7fb5d3'); for (let i = 1; i < 6; i++) R(x + 70 + i * 10, base - 84, 2, 70, '#5f8ba5'); R(x + 70, base - 50, 60, 2, '#5f8ba5');
    for (let i = 0; i < 4; i++) { R(x + 8 + i * 12, base - 56, 8, 30, '#8bb4cb'); R(x + 146 + i * 12, base - 56, 8, 30, '#8bb4cb'); }
    R(x + 88, base - 14, 24, 14, '#3a2b20');
    text('LIBRARY', x + 100, base - 95, '700 7px system-ui, sans-serif', '#4b3b2a');
  }
  function drawSpectrum(x) {
    const base = LAWN_TOP + 2, w = 230;
    R(x, base - 26, w, 26, '#d9dde0');
    ctx.fillStyle = '#eef1f3'; ctx.beginPath(); ctx.ellipse(x + w / 2, base - 26, w / 2, 52, 0, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = '#c4cbd0'; ctx.lineWidth = 1; for (let i = 1; i < 8; i++) { ctx.beginPath(); ctx.ellipse(x + w / 2, base - 26, (w / 2) * i / 8, 52, 0, Math.PI, 0); ctx.stroke(); }
    R(x, base - 30, w, 6, USU); text('THE SPECTRUM', x + w / 2, base - 9, '800 9px system-ui, sans-serif', USU);
    for (let i = 0; i < 6; i++) R(x + 14 + i * 36, base - 20, 18, 8, '#8fa9b8');
  }
  const BLDG = {
    callcenter: { w: 380, draw: drawCallCenter }, oldmain: { w: 230, draw: drawOldMain }, hall: { w: 170, draw: drawBrickHall },
    library: { w: 200, draw: drawLibrary }, spectrum: { w: 230, draw: drawSpectrum }
  };
  const CYCLE = ['hall', 'oldmain', 'library', 'hall', 'spectrum'];
  function drawTree(x, kind) {
    const base = LAWN_TOP + 4;
    if (kind === 0) { R(x + 14, base - 40, 6, 40, '#6b4a2f'); ellipse(x + 17, base - 52, 24, 22, '#d98c2b'); ellipse(x + 6, base - 44, 14, 12, '#e3a23a'); ellipse(x + 28, base - 46, 14, 13, '#c2701f'); }
    else if (kind === 1) { R(x + 14, base - 36, 6, 36, '#6b4a2f'); ellipse(x + 17, base - 50, 22, 24, '#e8c33f'); ellipse(x + 26, base - 40, 12, 12, '#d5ad2c'); }
    else { R(x + 15, base - 18, 4, 18, '#5a3e27'); poly([[x, base - 14], [x + 17, base - 78], [x + 34, base - 14]], '#2e5a36'); poly([[x + 4, base - 34], [x + 17, base - 86], [x + 30, base - 34]], '#356b3d'); }
  }

  /* ---------- Obstacles on the sidewalk ---------- */
  const OBST = [
    { name: 'the Block A', w: 34, h: 42, draw(x, y) {
      R(x, y + 36, 34, 6, '#8b7a66');
      poly([[x + 2, y + 36], [x + 12, y], [x + 22, y], [x + 32, y + 36], [x + 24, y + 36], [x + 21, y + 26], [x + 13, y + 26], [x + 10, y + 36]], USU);
      poly([[x + 14, y + 19], [x + 17, y + 8], [x + 20, y + 19]], '#e6f1f7');
    } },
    { name: 'Aggie Ice Cream', w: 22, h: 42, draw(x, y) {
      ellipse(x + 11, y + 8, 10, 8, '#f7c6d6'); ellipse(x + 11, y + 15, 11, 7, '#fff6e8'); ellipse(x + 11, y + 1, 3, 3, '#c0392b');
      poly([[x + 1, y + 18], [x + 21, y + 18], [x + 11, y + 42]], '#d39a52');
      ctx.strokeStyle = '#b07a38'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x + 4, y + 22); ctx.lineTo(x + 16, y + 34); ctx.moveTo(x + 18, y + 22); ctx.lineTo(x + 7, y + 34); ctx.stroke();
    } },
    { name: 'the Aggie Bull statue', w: 54, h: 36, draw(x, y) {
      R(x + 2, y + 30, 50, 6, '#8d9399');
      ellipse(x + 24, y + 16, 18, 9, '#5a4632'); ellipse(x + 42, y + 10, 8, 7, '#5a4632');
      R(x + 38, y + 1, 2, 5, '#e8e0cf'); R(x + 46, y + 1, 2, 5, '#e8e0cf');
      R(x + 10, y + 20, 4, 10, '#4a3828'); R(x + 18, y + 20, 4, 10, '#4a3828'); R(x + 30, y + 20, 4, 10, '#4a3828'); R(x + 36, y + 20, 4, 10, '#4a3828');
      R(x + 3, y + 12, 6, 2, '#4a3828'); R(x + 45, y + 9, 2, 2, '#111');
    } }
  ];
  const GULL = { name: 'a seagull', w: 34, h: 18, air: true, draw(x, y, f) {
    ellipse(x + 16, y + 10, 11, 5, '#ffffff'); ellipse(x + 27, y + 7, 5, 4, '#ffffff'); poly([[x + 31, y + 7], [x + 36, y + 8], [x + 31, y + 9]], '#f0b44d'); R(x + 28, y + 6, 2, 2, NAVY);
    poly([[x + 3, y + 9], [x + 8, y + 7], [x + 8, y + 12]], '#c9d2da');
    if (f) poly([[x + 11, y + 8], [x + 17, y - 4], [x + 21, y + 8]], '#c9d2da'); else poly([[x + 11, y + 11], [x + 17, y + 20], [x + 21, y + 11]], '#c9d2da');
  } };
  // The boss: Thistle, USU's Highland steer mascot, drawn from the official art: a shaggy cream coat,
  // tan horns curving up, bangs over the eyes, a tan nose, and a navy lower body and legs.
  const CREAM = '#f3eee8', CREAM_D = '#d8cec3', HORN = '#d8c9ae', NOSE = '#d4bfa5';
  const shagPts = (cx, cy, rx, ry, n, amp) => {
    const pts = [];
    for (let i = 0; i < n * 2; i++) {
      const a = i / (n * 2) * Math.PI * 2, k = i % 2 ? 1 : 1 + amp * (Math.sin(a) > -0.2 ? 1 : 0.4);
      pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
    }
    return pts;
  };
  const tracePts = pts => { ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); pts.slice(1).forEach(p => ctx.lineTo(p[0], p[1])); ctx.closePath(); };
  const strands = (lines, c) => { ctx.strokeStyle = c; ctx.lineWidth = 1.2; ctx.beginPath(); lines.forEach(([a, b, c2, d]) => { ctx.moveTo(a, b); ctx.lineTo(c2, d); }); ctx.stroke(); };
  const THISTLE = { name: 'Thistle', w: 90, h: 66, boss: true, draw(x, y, f) {
    const lf = f ? 3 : -3;
    // legs (navy, shaggy) with dark hooves
    [[22 + lf], [33 - lf], [58 + lf], [69 - lf]].forEach(([lx]) => {
      R(x + lx, y + 44, 8, 20, NAVY); R(x + lx - 1, y + 61, 10, 4, '#06121e');
      poly([[x + lx - 2, y + 50], [x + lx, y + 46], [x + lx + 1, y + 56]], NAVY); poly([[x + lx + 10, y + 50], [x + lx + 8, y + 46], [x + lx + 7, y + 56]], NAVY);
    });
    // tail with a shaggy tuft
    ctx.strokeStyle = CREAM; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x + 79, y + 28); ctx.quadraticCurveTo(x + 88, y + 36, x + 85, y + 48); ctx.stroke();
    tracePts(shagPts(x + 85, y + 52, 3.5, 5, 6, 0.5)); ctx.fillStyle = CREAM; ctx.fill();
    // body: shaggy cream coat, navy underneath with a ragged edge
    const body = shagPts(x + 52, y + 33, 30, 17, 20, 0.16);
    tracePts(body); ctx.fillStyle = CREAM; ctx.fill();
    ctx.save(); tracePts(body); ctx.clip();
    const belly = [[x + 18, y + 60]]; for (let i = 0; i <= 14; i++) belly.push([x + 20 + i * 4.4, y + (i % 2 ? 37 : 46) + (i % 3)]); belly.push([x + 86, y + 60]);
    poly(belly, NAVY); ctx.restore();
    strands([[x + 48, y + 22, x + 51, y + 30], [x + 62, y + 22, x + 65, y + 30]], CREAM_D);
    // horns (behind the head), curving out and up
    poly([[x + 14, y + 22], [x + 4, y + 21], [x - 2, y + 16], [x - 5, y + 2], [x + 1, y + 11], [x + 6, y + 15], [x + 15, y + 15]], HORN);
    poly([[x + 30, y + 22], [x + 40, y + 21], [x + 46, y + 16], [x + 49, y + 2], [x + 43, y + 11], [x + 38, y + 15], [x + 29, y + 15]], HORN);
    // head, shaggy beard
    tracePts(shagPts(x + 22, y + 28, 13, 15, 12, 0.22)); ctx.fillStyle = CREAM; ctx.fill();
    poly([[x + 12, y + 36], [x + 14, y + 47], [x + 17, y + 42], [x + 20, y + 53], [x + 23, y + 44], [x + 27, y + 50], [x + 29, y + 40], [x + 32, y + 36]], CREAM);
    // eyes peeking out from under the bangs
    R(x + 14, y + 27, 4, 2, NAVY); R(x + 26, y + 27, 4, 2, NAVY);
    poly([[x + 9, y + 17], [x + 35, y + 17], [x + 34, y + 26], [x + 31, y + 23], [x + 28, y + 27], [x + 25, y + 22], [x + 22, y + 28], [x + 19, y + 22], [x + 16, y + 27], [x + 13, y + 23], [x + 10, y + 25]], CREAM);
    strands([[x + 18, y + 16, x + 19, y + 22], [x + 26, y + 16, x + 25, y + 22]], CREAM_D);
    // tan nose, nostrils and a friendly smile
    ellipse(x + 22, y + 35, 7, 5, NOSE); ellipse(x + 19.5, y + 35, 1.4, 2, NAVY); ellipse(x + 24.5, y + 35, 1.4, 2, NAVY);
    R(x + 18, y + 41, 8, 2, NAVY); R(x + 16, y + 40, 2, 2, NAVY); R(x + 26, y + 40, 2, 2, NAVY);
    // name tag
    R(x + 54, y - 9, 46, 11, USU); text('THISTLE', x + 77, y, '900 9px system-ui, sans-serif', '#fff');
  } };

  /* ---------- Game state ---------- */
  function reset() {
    speed = 6; dist = 0; bonus = 0; t = 0; over = false; ending = null;
    boss = null; warning = 0; nextBossAt = BOSS_FIRST; flash = ''; flashFor = 0;
    player = { x: 300, y: GROUND - 52, vy: 0, duck: false, onGround: true };
    obstacles = []; spawnIn = 110;
    clouds = [0, 1, 2, 3, 4].map(i => ({ x: i * 210 + 40, y: 18 + (i % 3) * 16, s: 0.7 + (i % 2) * 0.4 }));
    trees = []; for (let i = 0; i < 9; i++) trees.push({ x: i * 120 + 380 + (i % 3) * 20, kind: i % 3 });
    buildings = [{ type: 'callcenter', x: 110 }]; nextBuilding = 0;
    let bx = 110 + BLDG.callcenter.w + 90;
    while (bx < W + 300) { const type = CYCLE[nextBuilding++ % CYCLE.length]; buildings.push({ type, x: bx }); bx += BLDG[type].w + 70 + Math.random() * 60; }
  }
  function jump() {
    if (panelOpen) return;
    if (ending) {
      if (!ending.done) { if (ending.arrived) ending.arrived = Math.min(ending.arrived, ending.t - END_LINE.length * TYPE); return; }   // tap to show the whole line
      if (!useTry()) return; reset(); overlay.querySelector('.gameMsg').textContent = runMsg(); return;
    }
    if (over) { if (!useTry()) return; reset(); overlay.querySelector('.gameMsg').textContent = runMsg(); return; }
    if (!started) { if (!useTry()) return; started = true; overlay.querySelector('.gameMsg').textContent = runMsg(); }
    if (player.onGround) { player.vy = -12.8; player.onGround = false; }
  }
  function spawn() {
    if (score() > 300 && Math.random() < 0.28) {
      obstacles.push({ kind: GULL, x: W + 10, y: Math.random() < 0.55 ? GROUND - 54 : GROUND - 112 });
    } else {
      const k = OBST[Math.floor(Math.random() * OBST.length)];
      obstacles.push({ kind: k, x: W + 10, y: GROUND - k.h });
    }
    spawnIn = 60 + Math.random() * 60 - Math.min(28, speed * 1.5);
  }
  const hits = (px, py, pw, ph, o, oy) => px < o.x + o.kind.w - 6 && px + pw > o.x + 6 && py + 4 < oy + o.kind.h - 2 && py + ph - 2 > oy + 6;
  function lose(name) {
    over = true;
    if (score() > best) { best = score(); try { localStorage.setItem(BEST_KEY, String(best)); } catch (e) { /* storage blocked */ } }
    overlay.querySelector('.gameMsg').textContent = 'Call dropped by ' + name + '! ' + (triesLeft() ? 'Press Space or tap to call again (' + triesText() + ').' : 'That was your last try for today. Come back tomorrow!');
  }

  /* ---------- End of Level 1: the campus slows to a stop, Thistle trots back and asks for help ---------- */
  const END_LINE = 'You have passed my test, but I need help, can you find Jonathan Young to help me fundraise for a new pasture?';
  const TYPE = 1.6, THISTLE_STOP = 470;          // frames per letter; where Thistle stops to talk
  function startEnding() {
    ending = { t: 0, x: W + 40, arrived: 0, done: false };
    flash = ''; flashFor = 0;
    overlay.querySelector('.gameMsg').textContent = 'Thistle has something to say…';
  }
  function stepEnding() {
    const e = ending; e.t++;
    speed = Math.max(0, speed - 0.12);
    if (!e.arrived) { e.x -= 3 + speed * 0.4; if (e.x <= THISTLE_STOP) { e.x = THISTLE_STOP; e.arrived = e.t; } }
    else if (!e.done && e.t - e.arrived > END_LINE.length * TYPE + 90) finishLevel();
  }
  function finishLevel() {
    ending.done = true;
    try { if (+(localStorage.getItem(LEVEL_KEY) || 1) < 2) localStorage.setItem(LEVEL_KEY, '2'); } catch (e) { /* storage blocked */ }
    if (score() > best) { best = score(); try { localStorage.setItem(BEST_KEY, String(best)); } catch (e) { /* storage blocked */ } }
    overlay.querySelector('.gameMsg').textContent = 'Level 1 complete! Levels 2 and 3 are coming soon. ' +
      (triesLeft() ? 'Press Space or tap to play again (' + triesText() + ').' : 'Come back tomorrow to play again.');
  }
  function wrap(str, maxW) {
    const lines = []; let line = '';
    str.split(' ').forEach(w => { const tryLine = line ? line + ' ' + w : w; if (ctx.measureText(tryLine).width > maxW && line) { lines.push(line); line = w; } else line = tryLine; });
    if (line) lines.push(line);
    return lines;
  }
  function roundBox(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function drawEnding() {
    const e = ending;
    const hop = e.arrived ? -Math.abs(Math.sin(e.t / 9)) * (e.done ? 2 : 4) : -Math.abs(Math.sin(e.t / 5)) * 6;
    drawObstacle({ kind: THISTLE, x: e.x }, GROUND - THISTLE.h + hop, e.arrived ? 0 : Math.floor(e.t / 6) % 2);
    if (!e.arrived) return;
    // speech bubble, typed out a letter at a time
    const FONT = '700 16px system-ui, sans-serif', bx = 230, by = 36, bw = 440;
    ctx.font = FONT; const lines = wrap(END_LINE, bw - 36), bh = 40 + lines.length * 22;
    const tipX = e.x + 26, tipY = GROUND - THISTLE.h + hop + 4;
    roundBox(bx, by, bw, bh, 14); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = NAVY; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(tipX - 4, by + bh - 2); ctx.lineTo(tipX + 22, by + bh - 2); ctx.lineTo(tipX, tipY); ctx.closePath(); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(tipX - 4, by + bh + 1); ctx.lineTo(tipX, tipY); ctx.lineTo(tipX + 22, by + bh + 1); ctx.stroke();
    text('THISTLE', bx + 18, by + 22, '900 12px system-ui, sans-serif', ACCENT, 'left');
    let left = Math.min(END_LINE.length, Math.floor((e.t - e.arrived) / TYPE));
    lines.forEach((ln, i) => { const show = ln.slice(0, Math.max(0, left)); left -= ln.length + 1; if (show) text(show, bx + 18, by + 44 + i * 22, FONT, NAVY, 'left'); });
    if (e.done) {
      roundBox(24, 150, 236, 62, 10); ctx.fillStyle = '#1d6b3e'; ctx.fill();
      text('LEVEL 1 COMPLETE!', 142, 176, '900 18px system-ui, sans-serif', '#fff');
      text('Levels 2 and 3 coming soon', 142, 198, '700 13px system-ui, sans-serif', '#d7f5e3');
    }
  }

  function step() {
    t++;
    if (flashFor > 0) flashFor--;
    if (!started || over) return;
    if (ending) stepEnding(); else speed = Math.min(14, 6 + dist / 1000);
    dist += speed;
    const h = player.duck && player.onGround ? 30 : 52;
    player.vy += player.duck && !player.onGround ? 1.6 : 0.65;
    player.y += player.vy;
    if (player.y >= GROUND - h) { player.y = GROUND - h; player.vy = 0; player.onGround = true; }
    if (!ending) {
    // boss: a warning first, then Thistle charges once the sidewalk is clear
    if (!boss && !warning && score() >= nextBossAt) warning = 110;
    if (warning > 0) { warning--; if (warning === 0) { boss = { kind: THISTLE, x: W + 30, y: GROUND - THISTLE.h, passed: false }; nextBossAt += BOSS_EVERY; } }
    else if (!boss && --spawnIn <= 0) spawn();
    obstacles.forEach(o => { o.x -= speed; });
    obstacles = obstacles.filter(o => o.x > -80);
    if (boss) {
      boss.x -= speed * 1.3 + 1.5;
      boss.hop = -Math.abs(Math.sin(t / 7)) * 8;
      if (!boss.passed && boss.x + THISTLE.w < player.x) { boss.passed = true; bonus += BOSS_BONUS; flash = 'You outran Thistle! +' + BOSS_BONUS; flashFor = 100; }
      if (boss.x < -120) { boss = null; startEnding(); }
    }
    }
    clouds.forEach(c => { c.x -= speed * 0.06; if (c.x < -90) c.x += W + 180; });
    trees.forEach(tr => { tr.x -= speed * 0.3; if (tr.x < -60) { tr.x += 9 * 120; tr.kind = Math.floor(Math.random() * 3); } });
    buildings.forEach(b => { b.x -= speed * 0.5; });
    buildings = buildings.filter(b => b.x + BLDG[b.type].w > -40);
    const lastB = buildings[buildings.length - 1];
    const end = lastB ? lastB.x + BLDG[lastB.type].w : 0;
    if (end < W + 100) { const type = CYCLE[nextBuilding++ % CYCLE.length]; buildings.push({ type, x: end + 70 + Math.random() * 70 }); }
    if (ending) return;
    // collisions, with boxes trimmed a little so it feels fair
    const ducking = player.duck && player.onGround, pw = ducking ? 40 : 24, px = player.x + (ducking ? 2 : 4);
    for (const o of obstacles) if (hits(px, player.y, pw, h, o, o.y)) { lose(o.kind.name); return; }
    if (boss && hits(px, player.y, pw, h, boss, boss.y + (boss.hop || 0))) lose(THISTLE.name);
  }

  // Obstacles get a navy outline plus a light halo (the style of USU's mascot art) so they stand out.
  const OUTLINE = [['#eaf5fc', 4], [NAVY, 2]], M = 16;
  function drawObstacle(o, y, f) {
    if (!o.kind.air) ellipse(o.x + o.kind.w / 2, GROUND + 2, o.kind.w / 2 + 2, 4, 'rgba(15,36,57,.28)');
    const sp = cached('o:' + o.kind.name + f, () => outlined(paint(o.kind.w + M * 2, o.kind.h + M * 2, () => o.kind.draw(M, M, f)), OUTLINE));
    ctx.drawImage(sp.c, Math.round(o.x - M - sp.pad), Math.round(y - M - sp.pad));
  }
  const CM = 20;
  const lookKey = () => Object.values(look).join('|');
  function drawCallerCached(x, y, ducking, frame, airborne) {
    const sp = cached('c:' + lookKey() + ducking + frame + airborne, () => outlined(paint(96, 92, () => drawCaller(CM, CM, ducking, frame, airborne)), [['rgba(15,36,57,.7)', 1]]));
    ctx.drawImage(sp.c, Math.round(x - CM - sp.pad), Math.round(y - CM - sp.pad));
  }
  const BG_PAD = 30;
  const sky = () => cached('sky', () => paint(W, LAWN_TOP, () => { const g = ctx.createLinearGradient(0, 0, 0, LAWN_TOP); g.addColorStop(0, '#5fb4ea'); g.addColorStop(1, '#cfeaf8'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, LAWN_TOP); }));
  const mountains = () => cached('mtn', () => paint(600, LAWN_TOP, () => {
    poly([[0, LAWN_TOP], [110, 70], [170, 104], [260, 56], [360, 112], [450, 78], [600, LAWN_TOP]], '#9db6c9');
    poly([[96, 82], [110, 70], [126, 84], [116, 88]], '#f4f8fb'); poly([[244, 68], [260, 56], [278, 70], [262, 74]], '#f4f8fb'); poly([[436, 90], [450, 78], [466, 92]], '#f4f8fb');
  }));
  const hills = () => cached('hill', () => paint(500, LAWN_TOP, () => poly([[0, LAWN_TOP], [120, 150], [260, 172], [380, 140], [500, LAWN_TOP]], '#8aa585')));
  const cloud = s => cached('cl' + s, () => paint(90, 40, () => { const cx = 45, cy = 14; ellipse(cx, cy + 8, 26 * s, 9 * s, '#ffffffd9'); ellipse(cx + 18 * s, cy + 3, 18 * s, 10 * s, '#ffffffd9'); ellipse(cx - 16 * s, cy + 6, 14 * s, 7 * s, '#ffffffd9'); }));
  const treeSp = k => cached('tr' + k, () => paint(60, LAWN_TOP + 10, () => drawTree(10, k)));
  const bldgSp = type => cached('b:' + type, () => paint(BLDG[type].w + BG_PAD * 2, GROUND + 12, () => BLDG[type].draw(BG_PAD)));
  const lamp = () => cached('lamp', () => paint(40, 110, () => {
    const lx = 10, gy = 104;
    R(lx, gy - 92, 4, 86, '#2f3b45'); R(lx - 6, gy - 98, 16, 8, '#2f3b45'); R(lx - 3, gy - 92, 10, 3, '#fff6c8');
    R(lx + 4, gy - 82, 14, 22, USU); text('U', lx + 11, gy - 66, '900 12px system-ui, sans-serif', '#fff');
  }));

  function draw() {
    ctx.drawImage(sky(), 0, 0);
    clouds.forEach(c => ctx.drawImage(cloud(c.s), Math.round(c.x - 45), Math.round(c.y)));
    const mo = -(dist * 0.04) % 600; for (let k = -1; k < 3; k++) ctx.drawImage(mountains(), Math.round(mo + k * 600), 0);
    const fo = -(dist * 0.12) % 500; for (let k = -1; k < 3; k++) ctx.drawImage(hills(), Math.round(fo + k * 500), 0);
    R(0, LAWN_TOP, W, GROUND - LAWN_TOP, '#78ad5e');
    trees.forEach(tr => ctx.drawImage(treeSp(tr.kind), Math.round(tr.x - 10), 0));
    buildings.forEach(b => ctx.drawImage(bldgSp(b.type), Math.round(b.x - BG_PAD), 0));
    const lo = -(dist) % 300; for (let k = -1; k < 4; k++) ctx.drawImage(lamp(), Math.round(lo + k * 300 + 70), GROUND - 104);
    R(0, 0, W, GROUND - 6, 'rgba(255,255,255,.30)');      // soften the scenery so obstacles pop
    R(0, GROUND - 6, W, 14, '#d6d3cc'); R(0, GROUND - 6, W, 2, '#bdb9b0');
    const so = -(dist) % 60; for (let k = -1; k < 17; k++) R(so + k * 60, GROUND - 6, 2, 14, '#bdb9b0');
    R(0, GROUND + 8, W, H - GROUND - 8, '#6fa356');
    const stripe = -(dist) % 80; for (let k = -1; k < 13; k++) R(stripe + k * 80, GROUND + 8, 40, H - GROUND - 8, '#76ab5c');
    const f = Math.floor(t / 6) % 2;
    obstacles.forEach(o => drawObstacle(o, o.y, f));
    if (boss) drawObstacle(boss, boss.y + (boss.hop || 0), Math.floor(t / 4) % 2);
    if (ending) drawEnding();
    const ducking = player.duck && player.onGround;
    drawCallerCached(player.x, player.y, ducking, player.onGround && started && !over && !(ending && speed < 0.5) ? f : 0, !player.onGround);
    if (!ending) {   // Level 1 progress toward Thistle
      text('LEVEL 1', 14, 24, '900 14px system-ui, sans-serif', NAVY, 'left');
      R(80, 14, 150, 11, 'rgba(255,255,255,.8)'); R(80, 14, 150 * Math.min(1, score() / BOSS_FIRST), 11, ACCENT);
      ctx.strokeStyle = NAVY; ctx.lineWidth = 1.5; ctx.strokeRect(80.5, 14.5, 150, 11);
      text('Thistle', 238, 24, '800 12px system-ui, sans-serif', NAVY, 'left');
    }
    text('Best ' + String(best).padStart(5, '0') + '    Score ' + String(score()).padStart(5, '0'), W - 14, 24, '800 15px system-ui, sans-serif', NAVY, 'right');
    if (warning > 0 && Math.floor(warning / 10) % 2 === 0) {
      R(W / 2 - 190, 40, 380, 40, '#a3362b'); text('⚠ BOSS: Thistle is charging! Jump!', W / 2, 66, '900 17px system-ui, sans-serif', '#fff');
    }
    if (flashFor > 0) { R(W / 2 - 150, 40, 300, 36, '#1d6b3e'); text(flash, W / 2, 64, '900 17px system-ui, sans-serif', '#fff'); }
    if (!started) {
      R(W / 2 - 10, 34, 420, 62, '#ffffffe6');
      text('Your shift starts at the ACE call center!', W / 2 + 200, 60, '800 18px system-ui, sans-serif', NAVY);
      text(triesLeft() ? 'Press Space or tap to head out across campus. (' + triesText() + ')' : 'Out of tries for today. Come back tomorrow!', W / 2 + 200, 84, '600 14px system-ui, sans-serif', triesLeft() ? '#33475b' : '#a3362b');
    }
    if (over) { R(W / 2 - 130, 96, 260, 46, '#ffffffe6'); text('CALL DROPPED', W / 2, 128, '900 24px system-ui, sans-serif', '#a3362b'); }
  }

  // Fixed 60-steps-a-second game clock: the game runs at the same speed on any screen, and only
  // redraws when something moved.
  const STEP = 1000 / 60;
  let acc = 0;
  function loop(now) {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    if (!last) { last = now; draw(); return; }
    acc += Math.min(now - last, 250); last = now;
    let n = 0;
    while (acc >= STEP && n < 5) { step(); acc -= STEP; n++; }
    if (acc >= STEP) acc = 0;
    if (n) draw();
  }

  /* ---------- Customize panel ---------- */
  let preview, pctx;
  function renderPreview() {
    if (!pctx) return;
    const keep = ctx; ctx = pctx;
    ctx.clearRect(0, 0, preview.width, preview.height);
    R(0, preview.height - 8, preview.width, 8, '#d6d3cc');
    drawCaller(8, 14, false, 0, false);
    ctx = keep;
  }
  function buildPanel() {
    const panel = overlay.querySelector('.gamePanel');
    preview = document.createElement('canvas'); preview.width = 48; preview.height = 74; preview.className = 'gamePreview';
    preview.setAttribute('role', 'img'); preview.setAttribute('aria-label', 'Your caller');
    pctx = preview.getContext('2d');
    const rows = document.createElement('div'); rows.className = 'gameRows';
    Object.entries(OPTIONS).forEach(([key, opt]) => {
      const row = document.createElement('div'); row.className = 'gameRow';
      const lab = document.createElement('span'); lab.className = 'gameRowLabel'; lab.textContent = opt.label;
      const list = document.createElement('div'); list.className = 'gameChoices'; list.setAttribute('role', 'group'); list.setAttribute('aria-label', opt.label);
      opt.items.forEach(([val, name]) => {
        const b = document.createElement('button'); b.type = 'button';
        b.className = opt.swatch ? 'gameSwatch' : 'gameChip';
        if (opt.swatch) { b.style.background = val; b.title = name; b.setAttribute('aria-label', opt.label + ': ' + name); }
        else b.textContent = name;
        b.dataset.key = key; b.dataset.val = val;
        b.onclick = () => { look[key] = val; saveLook(); syncPanel(); };
        list.append(b);
      });
      row.append(lab, list); rows.append(row);
    });
    const side = document.createElement('div'); side.className = 'gamePreviewWrap';
    const surprise = document.createElement('button'); surprise.type = 'button'; surprise.className = 'control'; surprise.textContent = '🎲 Surprise me';
    surprise.onclick = () => { Object.entries(OPTIONS).forEach(([k, o]) => { look[k] = o.items[Math.floor(Math.random() * o.items.length)][0]; }); saveLook(); syncPanel(); };
    const done = document.createElement('button'); done.type = 'button'; done.className = 'control primary'; done.textContent = 'Done';
    done.onclick = () => togglePanel(false);
    side.append(preview, surprise, done);
    panel.append(side, rows);
  }
  function syncPanel() {
    overlay.querySelectorAll('.gamePanel [data-key]').forEach(b => b.setAttribute('aria-pressed', String(look[b.dataset.key] === b.dataset.val)));
    renderPreview();
  }
  function togglePanel(show) {
    panelOpen = show;
    const panel = overlay.querySelector('.gamePanel');
    if (show && !panel.childElementCount) buildPanel();
    panel.hidden = !show;
    overlay.querySelector('.gameCustom').setAttribute('aria-expanded', String(show));
    if (show) { reset(); started = false; syncPanel(); panel.querySelector('button').focus(); }
    else overlay.querySelector('.gameCustom').focus();
  }

  /* ---------- Open / close ---------- */
  function build() {
    overlay = document.createElement('div');
    overlay.className = 'gameOverlay';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', 'Aggie Dash, a secret game');
    overlay.innerHTML = '<div class="gameBox"><div class="gameHead"><strong>🎧 Aggie Dash</strong><span class="gameBtns">' +
      '<button type="button" class="control gameCustom" aria-expanded="false">👕 Customize</button>' +
      '<button type="button" class="control gameClose">Close (Esc)</button></span></div>' +
      '<canvas class="gameCanvas" width="' + W + '" height="' + H + '"></canvas>' +
      '<div class="gamePanel" hidden></div>' +
      '<p class="gameMsg"></p></div>';
    document.body.append(overlay);
    canvas = overlay.querySelector('.gameCanvas'); ctx = canvas.getContext('2d');
    overlay.querySelector('.gameClose').onclick = close;
    overlay.querySelector('.gameCustom').onclick = () => togglePanel(!panelOpen);
    canvas.addEventListener('pointerdown', e => { e.preventDefault(); jump(); });
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  }
  function onKey(e) {
    if (!overlay || overlay.hidden) return;
    if (e.key === 'Escape') { if (panelOpen) togglePanel(false); else close(); return; }
    if (panelOpen || (e.target.closest && e.target.closest('.gamePanel'))) return;   // let the panel's buttons work normally
    if ([' ', 'ArrowUp', 'w', 'W'].includes(e.key)) { e.preventDefault(); if (e.type === 'keydown' && !e.repeat) jump(); }
    if (['ArrowDown', 's', 'S'].includes(e.key)) { e.preventDefault(); player.duck = e.type === 'keydown'; if (!started && e.type === 'keydown' && useTry()) started = true; }
  }
  function open() {
    if (!overlay) build();
    overlay.hidden = false; reset(); started = false;
    if (panelOpen) togglePanel(false);
    overlay.querySelector('.gameMsg').textContent = triesLeft() ? 'You get ' + TRIES_PER_DAY + ' tries a day (' + triesText() + '). Jump: Space, ↑ or tap. Duck: ↓. Outrun Thistle to finish Level 1!' : OUT_MSG;
    running = true; last = 0; acc = 0; raf = requestAnimationFrame(loop);
    overlay.querySelector('.gameClose').focus();
  }
  function close() {
    running = false; cancelAnimationFrame(raf);
    if (overlay) overlay.hidden = true;
  }
  document.addEventListener('keydown', onKey);
  document.addEventListener('keyup', onKey);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && running && started && !over && !ending) { over = true; overlay.querySelector('.gameMsg').textContent = triesLeft() ? 'Paused. Press Space or tap to start a new run (' + triesText() + ').' : 'Paused. ' + OUT_MSG; }
  });

  /* ---------- Secret ways in ---------- */
  let typed = '';
  document.addEventListener('keydown', e => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
    if (overlay && !overlay.hidden) return;
    if (!e.key || e.key.length !== 1) return;
    typed = (typed + e.key.toLowerCase()).slice(-5);
    if (typed === 'aggie') { typed = ''; open(); }
  });
  let taps = [];
  document.addEventListener('click', e => {
    const small = e.target.closest && e.target.closest('.brandText small');
    if (!small) { taps = []; return; }
    const now = Date.now();
    taps = taps.filter(x => now - x < 2000); taps.push(now);
    if (taps.length >= 5) { taps = []; e.preventDefault(); open(); }
  });
  window.aceGame = { open };
})();
