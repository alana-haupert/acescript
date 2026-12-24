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
  const mine = k => k + ':' + ((window.aceMyUserId && window.aceMyUserId()) || 'guest');   // saved per person, not per computer


  let overlay, canvas, ctx, raf = 0, running = false, over = false, started = false, panelOpen = false;
  let t = 0, speed = 0, dist = 0, bonus = 0, best = 0;
  let player, obstacles, spawnIn, clouds, trees, buildings, last = 0, nextBuilding = 0;
  let coins = [], coinCount = 0, pops = [], runSaved = false, boardOpen = false;   // coins on screen, coins collected, "+10" pop-ups
  const COIN_VALUE = 10;
  let ending = null, level = 1, approaching = false;   // the end-of-level scene, once the level's goal is reached
  let shake = null, shakeDone = false, leaves = [];      // Level 4's mid-level tree shake
  let gag = null, gagDone = false;                       // Level 5: Alejandro and Tyler shaking a tree in the background
  let flash = '', flashFor = 0;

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
    try { const v = JSON.parse(localStorage.getItem(mine(TRIES_KEY)) || '{}'); return v.date === today() ? Math.max(0, +v.n || 0) : 0; } catch (e) { return 0; }
  }
  const UNLIMITED = ['3cfd57d9-9fcd-4b67-b03a-f5949250b498'];   // accounts with no daily limit (the ACE manager)
  const unlimited = () => { try { return UNLIMITED.includes(window.aceMyUserId && window.aceMyUserId()); } catch (e) { return false; } };
  const triesLeft = () => unlimited() ? Infinity : Math.max(0, TRIES_PER_DAY - triesUsed());
  const OUT_MSG = 'You have used all ' + TRIES_PER_DAY + ' tries for today. Come back tomorrow!';
  function useTry() {
    if (unlimited()) return true;
    if (!triesLeft()) { overlay.querySelector('.gameMsg').textContent = OUT_MSG; return false; }
    try { localStorage.setItem(mine(TRIES_KEY), JSON.stringify({ date: today(), n: triesUsed() + 1 })); } catch (e) { /* storage blocked */ }
    return true;
  }
  const runMsg = () => (triesLeft() ? triesText().replace(/^./, c => c.toUpperCase()) + '.' : 'This is your last try today!') + ' Jump: Space, ↑ or tap. Duck: ↓.';
  const triesText = () => { if (unlimited()) return 'unlimited tries'; const n = triesLeft(); return n + (n === 1 ? ' try' : ' tries') + ' left today'; };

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
  // Old Main, from its photo: cream stone, dark slate roofs with rows of dormers, pointed corner
  // turrets, three floors of tall windows and the tall center tower with its dark pointed roof.
  function drawOldMain(x) {
    const base = LAWN_TOP + 2, w = 300, STONE = '#e8dcc0', STONE2 = '#ddd0b0', TRIM = '#f6efde', ROOF = '#58616c', ROOF_D = '#434a54', WIN = '#3f4f60';
    // wings
    R(x, base - 64, w, 64, STONE); R(x + 196, base - 60, 104, 60, STONE2);
    poly([[x - 3, base - 64], [x + 12, base - 84], [x + 288, base - 84], [x + 303, base - 64]], ROOF); R(x + 12, base - 86, 276, 3, ROOF_D);
    for (let i = 0; i < 10; i++) { const dx = x + 20 + i * 28; if (dx > x + 120 && dx < x + 172) continue;
      R(dx, base - 80, 9, 10, TRIM); poly([[dx - 2, base - 80], [dx + 4.5, base - 87], [dx + 11, base - 80]], ROOF_D); R(dx + 2, base - 77, 5, 6, WIN); }
    for (let r = 0; r < 3; r++) for (let i = 0; i < 18; i++) { const wx = x + 8 + i * 16.5; if (wx > x + 128 && wx < x + 168) continue;
      R(wx, base - 58 + r * 19, 7, 13, WIN); R(wx - 1, base - 60 + r * 19, 9, 2, TRIM); }
    R(x, base - 22, w, 2, TRIM);
    // pointed corner turrets
    [x - 6, x + 288].forEach(tx => {
      R(tx, base - 92, 18, 92, STONE); poly([[tx - 2, base - 92], [tx + 9, base - 118], [tx + 20, base - 92]], ROOF); R(tx + 8, base - 123, 2, 6, ROOF_D);
      for (let r = 0; r < 4; r++) R(tx + 6, base - 84 + r * 20, 6, 12, WIN);
    });
    // the center tower
    const tx = x + 130;
    R(tx - 6, base - 100, 52, 100, STONE); poly([[tx - 9, base - 100], [tx + 20, base - 116], [tx + 49, base - 100]], ROOF);   // tower base and its gable
    for (let r = 0; r < 3; r++) { R(tx + 1, base - 92 + r * 22, 8, 14, WIN); R(tx + 31, base - 92 + r * 22, 8, 14, WIN); if (r < 2) R(tx + 15, base - 92 + r * 22, 10, 14, WIN); }
    R(tx, base - 168, 40, 70, STONE); R(tx - 3, base - 170, 46, 4, TRIM); R(tx - 2, base - 132, 44, 3, TRIM);
    R(tx + 6, base - 160, 10, 22, WIN); R(tx + 24, base - 160, 10, 22, WIN); R(tx + 8, base - 124, 24, 14, WIN);
    poly([[tx - 4, base - 170], [tx + 20, base - 206], [tx + 44, base - 170]], ROOF); poly([[tx + 20, base - 206], [tx + 44, base - 170], [tx + 30, base - 170]], ROOF_D);
    R(tx + 17, base - 214, 6, 9, ROOF_D); R(tx + 19, base - 220, 2, 7, ROOF_D);
    R(tx + 50, base - 196, 2, 96, '#c8ccd0'); R(tx + 52, base - 196, 14, 9, '#1f3f73'); R(tx + 52, base - 192, 14, 2, '#b8433a');   // flag
    poly([[tx + 10, base], [tx + 10, base - 22], [tx + 20, base - 30], [tx + 30, base - 22], [tx + 30, base]], '#4a3a2c');            // arched entry
    text('OLD MAIN', tx + 20, base - 104, '800 7px system-ui, sans-serif', '#5b4a36');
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
  // The USU Credit Union / University Alumni Center, from its photo: modern white and light-gray
  // blocks, long bands of glass with sunshade fins, a warm wood-toned band and a tall glass entry.
  function drawAlumni(x) {
    const base = LAWN_TOP + 2, WHITE = '#f1f2f0', GRAY = '#d5d9da', GLASS = '#5f8297', MULL = '#3e5a6b', WOOD = '#9a5f3c';
    R(x + 120, base - 100, 52, 10, '#e4e7e7'); R(x + 186, base - 97, 30, 8, '#e4e7e7');            // rooftop units
    R(x + 80, base - 86, 160, 86, WHITE); R(x + 78, base - 90, 164, 5, '#e6e8e7'); R(x + 80, base - 85, 160, 16, WOOD);
    text('USU CREDIT UNION', x + 160, base - 73, '800 8px system-ui, sans-serif', '#fff');
    R(x + 92, base - 62, 136, 20, GLASS); for (let i = 0; i <= 8; i++) R(x + 92 + i * 17, base - 62, 2, 20, WHITE);
    R(x + 92, base - 34, 136, 28, GLASS); for (let i = 0; i <= 8; i++) R(x + 92 + i * 17, base - 34, 2, 28, MULL);
    R(x, base - 96, 96, 96, GRAY); R(x - 2, base - 100, 100, 5, '#eceeed');                         // glass corner block
    for (let r = 0; r < 2; r++) {
      R(x + 8, base - 86 + r * 44, 80, 30, GLASS);
      for (let i = 0; i <= 5; i++) R(x + 8 + i * 16, base - 86 + r * 44, 2, 30, MULL);
      for (let k = 0; k < 3; k++) R(x + 5, base - 84 + r * 44 + k * 10, 86, 2, '#f6f7f6');           // sunshade fins
    }
    R(x + 236, base - 82, 64, 82, '#c9cdcd'); R(x + 243, base - 76, 50, 76, '#86aabd');              // glass entry
    for (let i = 1; i < 5; i++) R(x + 243 + i * 10, base - 76, 2, 76, MULL);
    R(x + 232, base - 42, 72, 4, '#eceeed'); R(x + 258, base - 28, 22, 28, MULL); R(x + 268, base - 28, 2, 28, '#9fb7c4');
    R(x + 128, base - 12, 74, 16, USU); text('ALUMNI CENTER', x + 165, base, '800 8px system-ui, sans-serif', '#fff');
    for (let i = 0; i < 8; i++) ellipse(x + 14 + i * 26, base + 2, 9, 6, i % 2 ? '#5f8f4a' : '#6f9e55');   // shrubs
  }
  const BLDG = {
    alumni: { w: 304, draw: drawAlumni },
    callcenter: { w: 380, draw: drawCallCenter }, oldmain: { w: 300, draw: drawOldMain }, hall: { w: 170, draw: drawBrickHall },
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
    // The Block A: a white block letter with a blue top, on a concrete pad.
    { name: 'the Block A', w: 40, h: 44, draw(x, y) {
      const A = (dx, dy) => [[x + dx, y + 40 + dy], [x + 11 + dx, y + 6 + dy], [x + 25 + dx, y + 6 + dy], [x + 36 + dx, y + 40 + dy], [x + 26 + dx, y + 40 + dy], [x + 23.5 + dx, y + 31 + dy], [x + 12.5 + dx, y + 31 + dy], [x + 10 + dx, y + 40 + dy]];
      R(x - 2, y + 39, 44, 5, '#9aa3aa');
      poly(A(4, -4), '#bcc6cd');                                                    // side depth
      poly([[x + 11, y + 6], [x + 15, y + 2], [x + 29, y + 2], [x + 25, y + 6]], '#1f5fa8');   // blue top
      poly([[x + 25, y + 6], [x + 29, y + 2], [x + 40, y + 36], [x + 36, y + 40]], '#1a4f8c');  // blue slope on the right leg
      poly([[x + 1, y + 39], [x + 11, y + 6], [x + 15, y + 2], [x + 5, y + 35]], '#2b6fbe');    // blue slope on the left leg
      poly(A(0, 0), '#ffffff');
      poly([[x + 14.5, y + 24], [x + 18, y + 13], [x + 21.5, y + 24]], '#c9d3da');            // the A's center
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
  // A bald eagle swooping in, facing you: white head and tail, brown body and wings, yellow beak and feet.
  const EAGLE = { name: 'a bald eagle', w: 42, h: 20, air: true, draw(x, y, f) {
    const BROWN = '#5a3a22', WING = '#4a2f1b', GOLD = '#f2b632';
    if (f) poly([[x + 15, y + 9], [x + 22, y - 9], [x + 36, y - 7], [x + 29, y + 9]], WING); else poly([[x + 15, y + 12], [x + 22, y + 28], [x + 34, y + 26], [x + 29, y + 12]], WING);
    poly([[x + 33, y + 8], [x + 43, y + 5], [x + 43, y + 16], [x + 33, y + 14]], '#ffffff');      // tail
    ellipse(x + 22, y + 11, 13, 5.5, BROWN);                                                      // body
    R(x + 24, y + 15, 5, 3, GOLD);                                                                // feet
    ellipse(x + 8, y + 8, 6.5, 5, '#ffffff');                                                     // head
    poly([[x + 3, y + 6], [x - 3, y + 9], [x + 2, y + 11]], GOLD);                                // beak
    R(x + 5, y + 6, 2, 2, '#111');                                                                // eye
  } };
  // Thistle, USU's Highland steer mascot, who waits at the end of Level 1, drawn from the official art: a shaggy cream coat,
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
  const THISTLE = { name: 'Thistle', w: 90, h: 66, draw(x, y, f) {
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

  /* ---------- Levels ---------- */
  const MAX_LEVEL = 9;
  const LEVELS = {
    1: { goal: 1000, goalLabel: 'Thistle', start: 5, max: 9, ramp: 1600, gap: 80, gapRand: 70, birds: 0.18, birdsAfter: 500, intro: 'Your shift starts at the ACE call center!', tip: 'Run across campus to find Thistle!' },
    2: { goal: 1200, goalLabel: 'Alumni Center', start: 6.5, max: 11, ramp: 1300, gap: 66, gapRand: 55, birds: 0.28, birdsAfter: 0, intro: 'Level 2: Find Jonathan Young!', tip: 'Run to the Alumni Center to find Jonathan Young!' },
    3: { goal: 1400, goalLabel: 'I.T. guys', start: 7, max: 12, ramp: 1200, gap: 68, gapRand: 55, birds: 0.3, birdsAfter: 0, intro: 'Level 3: Find the I.T. guys!', tip: 'Find the I.T. guys, Alejandro and Tyler!' },
    // Level 4: you, Alejandro and Tyler run back together and jump together, so the group is harder to get over things
    4: { goal: 1300, goalLabel: 'Alumni Center', start: 6.5, max: 11, ramp: 1300, gap: 82, gapRand: 55, birds: 0.22, birdsAfter: 0, highBirds: true, group: true, intro: 'Level 4: Back to the Alumni Center!', tip: 'Take Alejandro and Tyler back to Jonathan. All three of you jump together!' },
    5: { goal: 1400, goalLabel: 'Call center', start: 7, max: 11.5, ramp: 1200, gap: 70, gapRand: 55, birds: 0.28, birdsAfter: 0, bgGag: true, intro: 'Level 5: Find Alana at the call center!', tip: 'Head back to the ACE call center to find Alana!' },
    // (No tree-shaking I.T. guys in the background after Level 5.)
    // Level 6: Levi keeps popping up in the background, flashing his camera, but you never catch him
    6: { goal: 1400, goalLabel: 'Laub stadium', start: 7, max: 11.5, ramp: 1200, gap: 70, gapRand: 55, birds: 0.26, birdsAfter: 0, levi: true, intro: 'Level 6: Find Levi the photographer!', tip: 'Levi keeps popping up in the background with his camera. Can you catch up to him?' },
    // Level 7: a steep climb past the apartments, then campus and the Quad
    7: { goal: 1500, goalLabel: 'The Quad', start: 6.5, max: 11, ramp: 1300, gap: 72, gapRand: 55, birds: 0.24, birdsAfter: 0, hill: true, intro: 'Level 7: Up the hill to the Quad!', tip: 'It’s a steep climb past the apartments. Keep going to the Quad!' },
    // Level 8: you and Levi drive out to Wellsville; the car jumps over things in the road
    8: { goal: 1500, goalLabel: 'Thistle’s stable', start: 7.5, max: 12, ramp: 1200, gap: 64, gapRand: 50, birds: 0, birdsAfter: 0, car: true, cycle: ['pasture', 'wsign', 'barn', 'pasture'], intro: 'Level 8: Road trip to Wellsville!', tip: 'You and Levi drive out to Thistle’s stable. Jump the car over things in the road!' },
    // Level 9: opens with the photo shoot, then you run back to the call center for your shift
    9: { goal: 1300, goalLabel: 'Call center', start: 7, max: 12, ramp: 1200, gap: 66, gapRand: 55, birds: 0.3, birdsAfter: 0, intro: 'Level 9: Photo day, then back to work!', tip: 'Your shift is starting soon. Run back to the ACE call center!' }
  };
  // Supervisors release new levels to callers and leads (once a month); supervisors can always play every level.
  let released = 3, allOpen = false;
  const topLevel = () => Math.min(MAX_LEVEL, released);
  async function loadReleased() {
    try { if (typeof window.aceGameMaxLevel === 'function') { const r = await window.aceGameMaxLevel(); released = Math.max(1, Math.min(MAX_LEVEL, +r.max || 3)); allOpen = !!r.all; if (r.top > 1) unlock(r.top); } } catch (e) { /* keep the last value */ }
  }
  const unlocked = () => { if (allOpen) return topLevel(); try { return Math.min(topLevel(), Math.max(1, +(localStorage.getItem(mine(LEVEL_KEY)) || 1) || 1)); } catch (e) { return 1; } };
  const unlock = n => { try { if (+(localStorage.getItem(mine(LEVEL_KEY)) || 1) < n) localStorage.setItem(mine(LEVEL_KEY), String(n)); } catch (e) { /* storage blocked */ } };
  const playerName = () => { try { return (window.aceMyFirstName && window.aceMyFirstName()) || 'Aggie'; } catch (e) { return 'Aggie'; } };
  const introMsg = () => triesLeft() ? 'Level ' + level + '. ' + (unlimited() ? 'You have unlimited tries.' : 'You get ' + TRIES_PER_DAY + ' tries a day (' + triesText() + ').') + ' Jump: Space, ↑ or tap. Duck: ↓. ' + LEVELS[level].tip : OUT_MSG;
  function syncLevels() {
    const box = overlay && overlay.querySelector('.gameLevels'); if (!box) return;
    // Only the levels a player has reached are shown, so nobody knows how many there are until they get there.
    const top = unlocked();
    box.hidden = top < 2;
    box.replaceChildren(...Array.from({ length: top }, (_, i) => {
      const n = i + 1, b = document.createElement('button');
      b.type = 'button'; b.className = 'control gameLvl'; b.textContent = 'Level ' + n;
      b.setAttribute('aria-pressed', String(n === level));
      b.onclick = () => { level = n; if (panelOpen) togglePanel(false); reset(); started = false; overlay.querySelector('.gameMsg').textContent = introMsg(); syncLevels(); canvas.focus && b.blur(); };
      return b;
    }));
  }

  /* ---------- Game state ---------- */
  function reset() {
    speed = LEVELS[level].start; dist = 0; bonus = 0; t = 0; over = false; ending = null; approaching = false;
    shake = null; shakeDone = false; leaves = []; gag = null; gagDone = false;
    coins = []; coinCount = 0; pops = []; runSaved = false;
    flash = ''; flashFor = 0;
    intro = null; hillA = LEVELS[level].hill ? HILL_A : 0; wasHill = !!LEVELS[level].hill; bgLevi = null; leviCd = 200; leviSeen = false; whiteFx = 0;
    player = { x: 300, y: GROUND - 52, vy: 0, duck: false, onGround: true };
    obstacles = []; spawnIn = 110;
    clouds = [0, 1, 2, 3, 4].map(i => ({ x: i * 210 + 40, y: 18 + (i % 3) * 16, s: 0.7 + (i % 2) * 0.4 }));
    trees = []; for (let i = 0; i < 9; i++) trees.push({ x: i * 120 + 380 + (i % 3) * 20, kind: i % 3 });
    // Levels 1 and 6 start at the ACE call center, Level 7 at the bottom of the hill, Level 8 out in the country
    const first = { 1: 'callcenter', 6: 'callcenter', 7: 'apts', 8: 'barn' }[level] || 'library', fx = first === 'callcenter' ? 110 : 40;
    buildings = [{ type: first, x: fx }]; nextBuilding = 0;
    let bx = fx + BLDG[first].w + 85;
    while (bx < W + 300) { const cy = cyc(), type = cy[nextBuilding++ % cy.length]; buildings.push({ type, x: bx }); bx += BLDG[type].w + 70 + Math.random() * 60; }
  }
  function jump() {
    if (panelOpen || boardOpen) return;
    if (intro) { tapIntro(); return; }
    if (ending) {
      const e = ending;
      if (!e.done && e.steps) { if (e.step >= 0) scriptTap(e); return; }
      if (!e.done && e.who === 'l4') {
        const st = L4[e.step];
        if (st && st.say) { const full = st.text.length * (st.slow || TYPE); if (e.t - e.ss < full) e.ss = e.t - full; else nextL4(e); }
        return;
      }
      if (!e.done) {   // tap to finish the line, then to move on to the next one
        if (e.arrived) { const len = e.lines[e.li].length; if (e.t - e.ls < len * TYPE) e.ls = e.t - len * TYPE; else if (e.li < e.lines.length - 1) { e.li++; e.ls = e.t; } else finishLevel(); }
        return;
      }
      level = Math.min(topLevel(), e.level + 1); reset(); started = false; syncLevels();
      overlay.querySelector('.gameMsg').textContent = introMsg(); return;
    }
    if (over) { if (!useTry()) return; reset(); overlay.querySelector('.gameMsg').textContent = runMsg(); return; }
    if (!started) { if (!startRun() || intro) return; }
    if (player.onGround) { player.vy = -12.8; player.onGround = false; }
  }
  function startRun() {
    if (!useTry()) return false;
    started = true;
    if (level === 9) startIntro(); else overlay.querySelector('.gameMsg').textContent = runMsg();
    return true;
  }
  // Obstacles are spaced in time, not distance, so there is always room to land and jump again
  // (a jump lasts about 40 frames), whatever the speed.
  function spawn() {
    const L = LEVELS[level];
    const x0 = W + 10, r = Math.random();
    if (score() >= L.birdsAfter && Math.random() < L.birds) {
      const high = L.highBirds || Math.random() >= 0.55, y = high ? GROUND - 112 : GROUND - 54;
      obstacles.push({ kind: EAGLE, x: x0, y });
      // eagle bait: a coin just in front of a high eagle, or just above a low one (jump instead of ducking)
      if (r < 0.35) coins.push(high ? { x: x0 - 22, y: GROUND - 116 } : { x: x0 + 12, y: GROUND - 84 });
    } else {
      const set = L.car ? OBST_ROAD : OBST, k = set[Math.floor(Math.random() * set.length)];
      obstacles.push({ kind: k, x: x0, y: GROUND - k.h });
      // coins are tucked into awkward spots, so grabbing one is a risk
      if (r < 0.18) coins.push({ x: x0 - 34, y: GROUND - 22 });                                   // right in front of it: jump late or miss
      else if (r < 0.34) coins.push({ x: x0 + k.w / 2 - 8, y: GROUND - 174 });                    // only at the very top of a perfect jump
      else if (r < 0.46) [0, 1].forEach(i => coins.push({ x: x0 + k.w + 4 + i * 22, y: GROUND - 22 }));   // right where you land
    }
    spawnIn = L.gap + Math.random() * L.gapRand;
    // now and then a lone coin up high, close to the next obstacle
    if (Math.random() < 0.22) coins.push({ x: x0 + speed * spawnIn * 0.72, y: GROUND - 150 });
  }
  const hits = (px, py, pw, ph, o, oy) => px < o.x + o.kind.w - 6 && px + pw > o.x + 6 && py + 4 < oy + o.kind.h - 2 && py + ph - 2 > oy + 6;
  // Send a finished run to the leaderboard (once per run; only when signed in to the portal).
  function saveRun(completed) {
    if (runSaved) return; runSaved = true;
    const sc = score();
    if (sc <= 0 || typeof window.aceGameScore !== 'function') return;
    window.aceGameScore(level, sc, coinCount, !!completed).then(ok => {
      if (ok && overlay && !overlay.hidden) { const m = overlay.querySelector('.gameMsg'); m.textContent += ' Your score was saved to the leaderboard.'; }
    }).catch(() => { /* offline or signed out: the run just isn't saved */ });
  }
  const coinsText = () => coinCount + (coinCount === 1 ? ' coin' : ' coins');
  function lose(name) {
    over = true; saveRun();
    if (score() > best) { best = score(); try { localStorage.setItem(mine(BEST_KEY), String(best)); } catch (e) { /* storage blocked */ } }
    overlay.querySelector('.gameMsg').textContent = 'Call dropped by ' + name + '! You scored ' + score() + ' with ' + coinsText() + '. ' + (triesLeft() ? 'Press Space or tap to call again (' + triesText() + ').' : 'That was your last try for today. Come back tomorrow!');
  }

  /* ---------- Jonathan Young (Level 2), drawn on a 2px grid from his photo: swept-up brown hair with
     short sides, mustache and goatee, white open-collar shirt and a navy blazer. Faces the player. ---------- */
  function drawJY(x, y, f, wave) {
    const P = (cx, cy, w, h, c) => R(x + cx * 2, y + cy * 2, w * 2, h * 2, c);
    const SKIN = '#f1c6a6', HAIR = '#6b4428', HAIR_D = '#4e301b', SIDE = '#9a7a60', BLZ = '#1d2b45', BLZ_L = '#2c3d5e', PANTS = '#283346', SHOE = '#5b3a24';
    const la = f === 1 ? 1 : 0, ra = f === 2 ? 1 : 0;
    // legs and shoes (walk cycle)
    P(5, 22, 3, 8 - la, PANTS); P(10, 22, 3, 8 - ra, PANTS);
    P(4 - la, 30 - la, 4, 2, SHOE); P(10 + ra, 30 - ra, 4, 2, SHOE);
    // blazer, shirt and arms
    P(2, 12, 14, 10, BLZ); P(6, 12, 6, 9, '#f7f7f4'); P(8, 12, 2, 2, SKIN);
    P(6, 12, 1, 5, BLZ_L); P(11, 12, 1, 5, BLZ_L); P(6, 19, 6, 3, BLZ); P(9, 19, 1, 1, '#c9ced6');
    P(0, 13, 2, 8, BLZ); P(0, 21, 2, 2, SKIN);
    if (wave) { P(16, 6, 2, 8, BLZ); P(16, 4, 2, 2, SKIN); } else { P(16, 13, 2, 8, BLZ); P(16, 21, 2, 2, SKIN); }
    // head
    P(7, 11, 4, 1, SKIN); P(4, 3, 10, 8, SKIN); P(3, 5, 1, 3, SKIN); P(14, 5, 1, 3, SKIN);
    P(4, 2, 1, 4, SIDE); P(13, 2, 1, 4, SIDE);                                   // short faded sides
    P(5, 0, 8, 3, HAIR); P(6, -1, 7, 1, HAIR); P(9, -2, 4, 1, HAIR_D); P(5, 2, 9, 1, HAIR_D);   // swept-up top
    P(6, 5, 2, 1, HAIR_D); P(10, 5, 2, 1, HAIR_D);                               // brows
    P(6, 6, 2, 1, '#3b5a78'); P(10, 6, 2, 1, '#3b5a78');                         // eyes
    P(8, 7, 2, 1, '#e3a98a');                                                    // nose
    P(6, 8, 6, 1, '#7a5236'); P(7, 9, 4, 1, '#ffffff'); P(8, 10, 2, 1, '#7a5236');   // mustache, smile, goatee
  }
  const drawJYCached = (x, y, f, wave) => {
    const sp = cached('jy' + f + wave, () => outlined(paint(56, 84, () => drawJY(10, 14, f, wave)), [['rgba(15,36,57,.7)', 1]]));
    ctx.drawImage(sp.c, Math.round(x - 10 - sp.pad), Math.round(y - 14 - sp.pad));
  };
  // The I.T. guys (Level 3), from their photo: one with dark brown hair and a mustache, one with
  // ginger hair and a full ginger beard, both in dark polos.
  function drawTech(x, y, f, wave, o) {
    const P = (cx, cy, w, h, c) => R(x + cx * 2, y + cy * 2, w * 2, h * 2, c);
    const la = f === 1 ? 1 : 0, ra = f === 2 ? 1 : 0;
    P(5, 21, 3, 9 - la, o.pants); P(10, 21, 3, 9 - ra, o.pants);
    P(4 - la, 30 - la, 4, 2, '#2b2b2b'); P(10 + ra, 30 - ra, 4, 2, '#2b2b2b');
    P(3, 12, 12, 10, o.shirt); P(7, 12, 4, 2, shade(o.shirt, 0.25)); P(8, 12, 2, 3, shade(o.shirt, -0.3));   // polo collar and placket
    P(1, 13, 2, 7, o.shirt); P(1, 20, 2, 2, o.skin);
    if (wave) { P(15, 6, 2, 7, o.shirt); P(15, 4, 2, 2, o.skin); } else { P(15, 13, 2, 7, o.shirt); P(15, 20, 2, 2, o.skin); }
    P(7, 11, 4, 1, o.skin); P(4, 3, 10, 8, o.skin); P(3, 5, 1, 3, o.skin); P(14, 5, 1, 3, o.skin);
    P(4, 1, 10, 2, o.hair); P(5, 0, 8, 1, o.hair); P(4, 3, 1, 2, o.hair); P(13, 3, 1, 2, o.hair);
    if (o.messy) { P(3, 2, 1, 2, o.hair); P(12, -1, 2, 1, o.hair); P(6, -1, 2, 1, o.hair); }
    P(6, 5, 2, 1, shade(o.hair, -0.3)); P(10, 5, 2, 1, shade(o.hair, -0.3));
    P(6, 6, 2, 1, o.eyes); P(10, 6, 2, 1, o.eyes); P(8, 7, 2, 1, shade(o.skin, -0.12));
    if (o.beard) { P(4, 8, 10, 4, o.beard); P(5, 12, 8, 1, o.beard); P(7, 13, 4, 1, o.beard); P(7, 9, 4, 1, '#ffffff'); }
    else { P(6, 8, 6, 1, o.stache); P(7, 9, 4, 1, '#ffffff'); }
  }
  const TECH_A = { skin: '#e3b590', hair: '#3a2418', stache: '#4a2e1c', eyes: '#3a2a20', shirt: '#2f3236', pants: '#3b4f6b', messy: true };
  const TECH_B = { skin: '#f3c9ad', hair: '#c0612b', beard: '#b4521f', eyes: '#4f7d78', shirt: '#26292d', pants: '#45474b' };
  const drawTechsCached = (x, y, f, wave) => {
    const sp = cached('it' + f + wave, () => outlined(paint(100, 84, () => { drawTech(10, 14, f, false, TECH_A); drawTech(54, 14, f ? 3 - f : 0, wave, TECH_B); }), [['rgba(15,36,57,.7)', 1]]));
    ctx.drawImage(sp.c, Math.round(x - 10 - sp.pad), Math.round(y - 14 - sp.pad));
  };
  const TECH_H = 62;

  // Alana (Level 5), from her photo: long honey-blonde hair with lighter highlights, a big smile and
  // rosy cheeks, a black top and a small necklace.
  function drawAlana(x, y, f, wave) {
    const P = (cx, cy, w, h, c) => R(x + cx * 2, y + cy * 2, w * 2, h * 2, c);
    const SKIN = '#f6d2bf', HAIR = '#c39a62', HL = '#e4c68f', TOP = '#1d1d1f', JEANS = '#30405c';
    const la = f === 1 ? 1 : 0, ra = f === 2 ? 1 : 0;
    P(3, 2, 12, 15, HAIR);                                                       // long hair, behind
    P(5, 21, 3, 9 - la, JEANS); P(10, 21, 3, 9 - ra, JEANS);
    P(4 - la, 30 - la, 4, 2, '#2a2a2a'); P(10 + ra, 30 - ra, 4, 2, '#2a2a2a');
    P(4, 12, 10, 9, TOP); P(8, 12, 2, 2, SKIN); P(9, 15, 1, 1, '#e8e8e8');       // black top, open collar, necklace
    P(2, 13, 2, 7, TOP); P(2, 20, 2, 2, SKIN);
    if (wave) { P(14, 6, 2, 7, TOP); P(14, 4, 2, 2, SKIN); } else { P(14, 13, 2, 7, TOP); P(14, 20, 2, 2, SKIN); }
    P(7, 11, 4, 1, SKIN); P(4, 3, 10, 8, SKIN);
    P(4, 1, 10, 2, HAIR); P(4, 3, 1, 8, HAIR); P(13, 3, 1, 8, HAIR); P(9, 1, 1, 2, shade(HAIR, -0.2));   // center part
    P(3, 11, 2, 7, HAIR); P(13, 11, 2, 7, HAIR);                                 // hair over the shoulders
    P(5, 1, 3, 1, HL); P(11, 1, 2, 1, HL); P(13, 5, 1, 5, HL); P(4, 6, 1, 5, HL); P(13, 12, 1, 5, HL);
    // face in the same style as the other characters, with soft brows and rosy cheeks
    P(6, 5, 2, 1, '#b48d5c'); P(10, 5, 2, 1, '#b48d5c');                         // brows
    P(6, 6, 2, 1, '#3a2e28'); P(10, 6, 2, 1, '#3a2e28');                         // eyes
    P(8, 7, 2, 1, '#eab39f');                                                    // nose
    P(5, 8, 1, 1, '#f4a3a6'); P(12, 8, 1, 1, '#f4a3a6');                         // rosy cheeks
    P(7, 9, 4, 1, '#e0707e');                                                    // pink lips
  }
  const drawAlanaCached = (x, y, f, wave) => {
    const sp = cached('al' + f + wave, () => outlined(paint(56, 84, () => drawAlana(10, 14, f, wave)), [['rgba(15,36,57,.7)', 1]]));
    ctx.drawImage(sp.c, Math.round(x - 10 - sp.pad), Math.round(y - 14 - sp.pad));
  };
  const CC_STOP = 390, CC_DOOR = 200;

  const JY_H = 64, ALUMNI_STOP = 420, DOOR_X = 250;

  /* ---------- End-of-level scenes: the campus slows to a stop and someone has something to say ---------- */
  const THISTLE_LINE = 'Help! I need help fundraising for a new pasture. Can you find Jonathan Young to help me?';
  const JY_LINE2 = 'Oh, you need fundraising to help Thistle have a new pasture? I would help, but my computer is broken. Can you find the I.T. guys?';
  const TYPE = 1.6;
  const IT_LINE2 = 'Oh, Jonathan needs help with his computer? I thought it would be Alana. OK, let’s go help!';          // frames per letter
  /* ---------- Level 4 ---------- */
  const GROUP_DX = 92;          // Alejandro runs 92px behind you, Tyler 48px behind
  // The scene at the Alumni Center: each step is a line of dialogue or a bit of action.
  const L4 = [
    { say: 'it', text: 'Hi Jonathan, what’s the problem?' },
    { say: 'jy', text: 'Thanks guys for coming, take a look.' },
    { act: 'take' },
    { say: 'it', text: '. . . .', slow: 14 },
    { say: 'it', text: 'Alright, it should be fixed now. There you go!' },
    { act: 'give' },
    { say: 'jy', text: 'Thanks guys, I appreciate your help. Have a good one!' },
    { act: 'leave' },
    { say: 'jy', text: 'Now that my computer is fixed, we can fundraise for Thistle! It looks like we will need to start an AggieFunded. Go find Alana in the call center, she can help you!' }
  ];
  const JY_SPOT = 520, IT_SPOT = 350, LAP_T = 45;
  function nextL4(e) { e.step++; e.ss = e.t; if (e.step >= L4.length) { e.step = L4.length - 1; finishLevel(); } }
  function stepL4(e) {
    const gap = e.bldg.x - ALUMNI_STOP;
    speed = gap <= 0.5 ? 0 : Math.min(speed, Math.max(0.6, gap / 10));
    if (!speed && !e.out) { e.out = true; e.x = e.bldg.x + DOOR_X; }
    if (e.step === -1) {
      let ready = e.out;
      if (e.out && e.x > JY_SPOT) { e.x = Math.max(JY_SPOT, e.x - 1.6); ready = false; }
      if (!speed && e.itX < IT_SPOT) { e.itX = Math.min(IT_SPOT, e.itX + 1.6); ready = false; }
      if (ready) { e.step = 0; e.ss = e.t; }
      return;
    }
    if (e.done) return;
    const st = L4[e.step], el = e.t - e.ss;
    if (st.say) { if (el > st.text.length * (st.slow || TYPE) + (st.slow ? 40 : 90)) nextL4(e); }
    else if (st.act === 'leave') { e.itX -= 2.4; if (e.itX < -120) nextL4(e); }
    else if (el >= LAP_T) nextL4(e);
  }
  function drawLaptop(x, y, mode) {   // y is the bottom of the laptop
    R(x - 1, y - 3, 22, 3, '#8d959c'); R(x + 1, y - 17, 18, 14, '#3a4550');
    R(x + 3, y - 15, 14, 10, mode === 'fixed' ? '#7fd3ff' : mode === 'work' ? (t % 10 < 5 ? '#ffe07a' : '#7fd3ff') : '#1b232b');
    if (mode === 'broken') { R(x + 9, y - 14, 2, 5, '#ff5a5a'); R(x + 9, y - 8, 2, 2, '#ff5a5a'); }
  }
  function drawTechTags(x) {
    [['Alejandro', x + 18], ['Tyler', x + 62]].forEach(([nm, cx]) => {
      ctx.font = '800 10px system-ui, sans-serif'; const tw = ctx.measureText(nm).width + 10;
      roundBox(cx - tw / 2, GROUND - TECH_H - 24, tw, 14, 4); ctx.fillStyle = USU; ctx.fill();
      text(nm, cx, GROUND - TECH_H - 13, '800 10px system-ui, sans-serif', '#fff');
    });
  }
  function drawL4(e) {
    if (e.out) drawJYCached(e.x, GROUND - JY_H, e.x > JY_SPOT + 0.5 ? 1 + Math.floor(e.t / 8) % 2 : 0, false);
    const el = e.t - e.ss;
    if (e.step < 8) {
      const walking = speed > 0.5 || (e.step === -1 && e.itX < IT_SPOT) || e.step === 7, working = e.step === 3;
      const jx = working && t % 6 < 3 ? 1 : 0;
      drawTechsCached(e.itX + jx, GROUND - TECH_H, walking ? 1 + Math.floor(e.t / 8) % 2 : 0, false);
      if (e.step >= 0) drawTechTags(e.itX);
    }
    if (e.step >= 1) {   // Jonathan's laptop: he hands it over, they fix it, they hand it back
      const k = e.step === 2 ? Math.min(1, el / LAP_T) : e.step === 5 ? Math.max(0, 1 - el / LAP_T) : (e.step > 2 && e.step < 5 ? 1 : 0);
      const ax = e.x - 14, ay = GROUND - 18, bx = e.itX + 30, by = GROUND - 22;
      drawLaptop(ax + (bx - ax) * k, ay + (by - ay) * k - Math.sin(Math.PI * k) * 14, e.step < 3 ? 'broken' : e.step === 3 ? 'work' : 'fixed');
    }
    const st = e.step >= 0 && L4[e.step];
    if (st && st.say) {
      const it = st.say === 'it';
      bubble(it ? 'ALEJANDRO & TYLER' : 'JONATHAN YOUNG', st.text, [st.text], it ? e.itX + 40 : e.x + 14, it ? GROUND - TECH_H - 26 : GROUND - JY_H - 8,
        Math.min(st.text.length, Math.floor(el / (st.slow || TYPE))));
    }
    if (e.done) drawBanner(e);
  }
  // The tree Alejandro and Tyler stop to shake halfway through Level 4, for no reason.
  const shakeTree = () => cached('shaketree', () => paint(90, 130, () => {
    const x = 10, g = 124;
    R(x + 30, g - 62, 11, 62, '#6b4a2f'); R(x + 26, g - 6, 19, 6, '#5a3e27');
    ellipse(x + 35, g - 92, 36, 30, '#3f8a3a'); ellipse(x + 15, g - 78, 20, 18, '#4c9a44'); ellipse(x + 56, g - 80, 20, 18, '#357a33'); ellipse(x + 35, g - 110, 20, 14, '#4c9a44');
    [[20, -96], [46, -102], [30, -80], [58, -88], [12, -84]].forEach(([dx, dy]) => ellipse(x + dx, g + dy, 3, 3, '#d64545'));   // apples
  }));
  const TREE_STOP = () => player.x - GROUP_DX + 5;
  function stepShake() {
    const s = shake, L = LEVELS[level]; s.t++;
    const target = Math.min(L.max, L.start + dist / L.ramp);
    if (s.phase === 'clear') { speed = target; if (!obstacles.length) { s.phase = 'brake'; s.x = W + 40; } }
    else if (s.phase === 'brake') {
      const gap = s.x - TREE_STOP(); speed = gap <= 0.5 ? 0 : Math.min(speed, Math.max(0.6, gap / 12));
      if (!speed) { s.phase = 'shake'; s.t = 0; flash = 'Alejandro and Tyler stopped to shake a tree… for no reason?!'; flashFor = 175; }
    } else if (s.phase === 'shake') {
      speed = 0;
      if (s.t % 2 === 0) leaves.push({ x: s.x + 14 + Math.random() * 70, y: GROUND - 120 + Math.random() * 40, vx: (Math.random() - 0.5) * 1.6, vy: Math.random() * 0.6, c: ['#3f8a3a', '#4c9a44', '#e3a23a', '#d64545'][Math.floor(Math.random() * 4)] });
      if (s.t > 165) s.phase = 'go';
    } else { speed = Math.min(target, speed + 0.15); if (s.x < -140) { shake = null; shakeDone = true; spawnIn = 40; } }
    if (shake && s.x !== undefined) s.x -= speed;
  }

  /* ---------- Levels 6-9: Levi the photographer, the hill, the drive to Wellsville and the photo shoot ---------- */
  // Levi, drawn on the same 2px grid as everyone else: short brown hair, a trim beard, an olive jacket,
  // khakis and a camera on a strap. With shoot on, the camera is up at his face.
  function drawLevi(x, y, f, shoot, wave) {
    const P = (cx, cy, w, h, c) => R(x + cx * 2, y + cy * 2, w * 2, h * 2, c);
    const SKIN = '#eec09d', HAIR = '#5a3a24', HAIR_D = '#40291a', BEARD = '#6e4a30', JKT = '#56653a', JKT_D = '#44512e', SHIRT = '#ece9e2', PANTS = '#bfae84', SHOE = '#4a3526', CAM = '#1c1f22';
    const la = f === 1 ? 1 : 0, ra = f === 2 ? 1 : 0;
    P(5, 21, 3, 9 - la, PANTS); P(10, 21, 3, 9 - ra, PANTS);
    P(4 - la, 30 - la, 4, 2, SHOE); P(10 + ra, 30 - ra, 4, 2, SHOE);
    P(3, 12, 12, 10, JKT); P(7, 12, 4, 9, SHIRT); P(6, 12, 1, 9, JKT_D); P(11, 12, 1, 9, JKT_D);
    P(5, 12, 1, 5, '#2a2a2a'); P(12, 12, 1, 5, '#2a2a2a');                       // camera strap
    P(7, 11, 4, 1, SKIN); P(4, 3, 10, 8, SKIN); P(3, 5, 1, 3, SKIN); P(14, 5, 1, 3, SKIN);
    P(4, 1, 10, 2, HAIR); P(5, 0, 8, 1, HAIR); P(4, 3, 1, 2, HAIR); P(13, 3, 1, 2, HAIR); P(9, -1, 4, 1, HAIR_D);   // hair with a little quiff
    P(4, 8, 1, 2, BEARD); P(13, 8, 1, 2, BEARD); P(5, 10, 8, 1, BEARD); P(6, 9, 1, 1, BEARD); P(11, 9, 1, 1, BEARD);  // trim beard
    P(6, 5, 2, 1, HAIR_D); P(10, 5, 2, 1, HAIR_D); P(6, 6, 2, 1, '#3b5a78'); P(10, 6, 2, 1, '#3b5a78');
    P(8, 7, 2, 1, shade(SKIN, -0.12)); P(6, 8, 6, 1, BEARD); P(7, 9, 4, 1, '#ffffff');
    if (shoot) {   // both hands up, camera over his eyes
      P(1, 9, 2, 8, JKT); P(15, 9, 2, 8, JKT); P(2, 7, 2, 2, SKIN); P(14, 7, 2, 2, SKIN);
      P(4, 4, 10, 5, CAM); P(5, 3, 3, 1, CAM); P(8, 5, 4, 3, '#3d4a57'); P(9, 6, 2, 1, '#9fd8ff');
    } else {
      P(1, 13, 2, 7, JKT); P(1, 20, 2, 2, SKIN);
      if (wave) { P(15, 6, 2, 7, JKT); P(15, 4, 2, 2, SKIN); } else { P(15, 13, 2, 7, JKT); P(15, 20, 2, 2, SKIN); }
      P(6, 17, 6, 3, CAM); P(8, 18, 2, 1, '#9fd8ff');                            // camera hanging at his chest
    }
  }
  const LEVI_H = 64;
  const drawLeviCached = (x, y, f, shoot, wave) => {
    const sp = cached('lv' + f + !!shoot + !!wave, () => outlined(paint(56, 84, () => drawLevi(10, 14, f, shoot, wave)), [['rgba(15,36,57,.7)', 1]]));
    ctx.drawImage(sp.c, Math.round(x - 10 - sp.pad), Math.round(y - 14 - sp.pad));
  };
  function nameTag(nm, cx, y) {
    ctx.font = '800 10px system-ui, sans-serif'; const tw = ctx.measureText(nm).width + 10;
    roundBox(cx - tw / 2, y, tw, 14, 4); ctx.fillStyle = USU; ctx.fill();
    text(nm, cx, y + 11, '800 10px system-ui, sans-serif', '#fff');
  }
  // Two students on the Quad, posing for Levi.
  const STU_A = { skin: '#c98e6a', hair: '#1b1512', stache: '#c98e6a', eyes: '#2a1f1a', shirt: '#1f5fa8', pants: '#2f3640' };
  const STU_B = { skin: '#f2d0b5', hair: '#e0b25e', stache: '#f2d0b5', eyes: '#4a6a8a', shirt: '#e5e7ea', pants: '#27466b', messy: true };
  const drawStudentsCached = (x, y, wave) => {
    const sp = cached('stu' + wave, () => outlined(paint(100, 84, () => { drawTech(10, 14, 0, wave, STU_A); drawTech(54, 14, 0, false, STU_B); }), [['rgba(15,36,57,.7)', 1]]));
    ctx.drawImage(sp.c, Math.round(x - 10 - sp.pad), Math.round(y - 14 - sp.pad));
  };
  // Levi's car for the drive to Wellsville: you up front, Levi in the back seat.
  const CAR_H = 45;
  function drawCar(x, y, f, inCar) {
    const BODY = '#2b9fd8', BODY_D = '#1d7fb3', WIN = '#cdeefb';
    poly([[x + 2, y + 18], [x + 22, y + 16], [x + 32, y + 2], [x + 72, y + 2], [x + 86, y + 16], [x + 98, y + 19], [x + 100, y + 34], [x, y + 34]], BODY);
    poly([[x + 26, y + 16], [x + 35, y + 5], [x + 50, y + 5], [x + 50, y + 16]], WIN);
    poly([[x + 53, y + 16], [x + 53, y + 5], [x + 70, y + 5], [x + 80, y + 16]], WIN);
    if (inCar) {
      ellipse(x + 42, y + 12, 5, 5.5, '#eec09d'); R(x + 37, y + 5, 10, 4, '#5a3a24'); R(x + 38, y + 14, 8, 2, '#6e4a30');   // Levi in back
      ellipse(x + 64, y + 12, 5, 5.5, look.skin); R(x + 59, y + 5, 10, 4, look.hairColor); R(x + 68, y + 9, 2, 5, look.headset);  // you, driving
    }
    R(x + 30, y + 7, 18, 2, 'rgba(255,255,255,.55)'); R(x + 56, y + 7, 12, 2, 'rgba(255,255,255,.55)');
    R(x + 51, y + 16, 2, 16, BODY_D); R(x + 56, y + 20, 6, 2, BODY_D); R(x + 30, y + 20, 6, 2, BODY_D);
    R(x + 95, y + 21, 5, 5, '#fff3b0'); R(x, y + 21, 3, 6, '#d64545');
    R(x - 2, y + 31, 104, 4, '#7d8b96');
    text('AGGIES', x + 26, y + 29, '900 7px system-ui, sans-serif', '#ffffff');
    [x + 22, x + 78].forEach(cx => {
      ellipse(cx, y + 36, 9, 9, '#1f2327'); ellipse(cx, y + 36, 4.5, 4.5, '#c9d1d6');
      if (f) R(cx - 4, y + 35, 8, 2, '#1f2327'); else R(cx - 1, y + 32, 2, 8, '#1f2327');
    });
  }
  const drawCarCached = (x, y, f, inCar) => {
    const sp = cached('car' + lookKey() + f + inCar, () => outlined(paint(132, 80, () => drawCar(16, 16, f, inCar)), OUTLINE));
    ctx.drawImage(sp.c, Math.round(x - 16 - sp.pad), Math.round(y - 16 - sp.pad));
  };
  // Things in the road on the way to Wellsville.
  const OBST_ROAD = [
    { name: 'a traffic cone', w: 24, h: 32, draw(x, y) {
      R(x, y + 28, 24, 4, '#d9521f'); poly([[x + 4, y + 28], [x + 10, y], [x + 14, y], [x + 20, y + 28]], '#f26a2e');
      R(x + 7, y + 9, 10, 4, '#ffffff'); R(x + 5, y + 18, 14, 4, '#ffffff');
    } },
    { name: 'a hay bale', w: 48, h: 32, draw(x, y) {
      R(x, y + 2, 48, 30, '#e0b84f'); R(x, y + 2, 48, 3, '#f0d27a');
      for (let i = 0; i < 6; i++) R(x + 4 + i * 8, y + 7, 2, 23, '#c99a35');
      R(x + 13, y + 2, 3, 30, '#8a5a2b'); R(x + 32, y + 2, 3, 30, '#8a5a2b');
    } },
    { name: 'a road work sign', w: 46, h: 36, draw(x, y) {
      R(x + 6, y + 16, 4, 20, '#8d6e4b'); R(x + 36, y + 16, 4, 20, '#8d6e4b');
      R(x, y + 14, 46, 10, '#ffffff'); for (let i = 0; i < 4; i++) poly([[x + 2 + i * 12, y + 24], [x + 8 + i * 12, y + 14], [x + 13 + i * 12, y + 14], [x + 7 + i * 12, y + 24]], '#f28c28');
      R(x + 5, y, 36, 12, '#f2a33a'); text('ROAD WORK', x + 23, y + 9, '900 6px system-ui, sans-serif', '#1a1a1a');
    } }
  ];
  // Scenery for the new levels.
  function drawStadium(x) {   // the Laub stadium: seating bowl, press box, light towers
    const base = LAWN_TOP + 2;
    [x + 18, x + 372].forEach(lx => {
      R(lx, base - 172, 4, 172, '#5d6b75'); R(lx - 12, base - 186, 28, 16, '#3d4852');
      for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) R(lx - 10 + i * 9, base - 184 + j * 7, 7, 5, '#fff6c8');
    });
    poly([[x + 30, base], [x + 30, base - 62], [x + 370, base - 92], [x + 370, base]], '#b9c1c8');
    for (let r = 0; r < 6; r++) poly([[x + 34, base - 58 + r * 9], [x + 366, base - 88 + r * 9], [x + 366, base - 84 + r * 9], [x + 34, base - 54 + r * 9]], r % 2 ? '#2b4f86' : '#1f3f73');
    R(x + 190, base - 118, 120, 28, '#e8ecef'); R(x + 196, base - 112, 108, 10, '#5f8297'); text('AGGIES', x + 250, base - 94, '900 9px system-ui, sans-serif', USU);
    R(x + 30, base - 22, 340, 22, '#8d969d'); for (let i = 0; i < 9; i++) R(x + 210 + i * 17, base - 16, 10, 16, '#59636b');
    R(x + 46, base - 52, 150, 52, '#c9b79a'); for (let r = 0; r < 2; r++) for (let i = 0; i < 6; i++) R(x + 54 + i * 23, base - 34 + r * 16, 14, 10, '#7fa9c2');
    R(x + 56, base - 48, 130, 12, USU); text('LAUB COMPLEX', x + 121, base - 39, '800 8px system-ui, sans-serif', '#fff');
  }
  function drawApts(x) {      // apartment building with balconies (on the hill)
    const base = LAWN_TOP + 2, h = 122;
    R(x, base - h, 190, h, '#e2d3b8'); R(x - 3, base - h - 5, 196, 6, '#8b7a63');
    for (let f = 0; f < 4; f++) for (let i = 0; i < 5; i++) {
      R(x + 12 + i * 36, base - h + 10 + f * 28, 16, 14, '#9fc6dc');
      R(x + 8 + i * 36, base - h + 25 + f * 28, 24, 3, '#6d5d4b'); R(x + 8 + i * 36, base - h + 20 + f * 28, 2, 5, '#6d5d4b'); R(x + 30 + i * 36, base - h + 20 + f * 28, 2, 5, '#6d5d4b');
    }
    R(x + 86, base - 18, 18, 18, '#5c4a3a');
  }
  function drawApts2(x) {     // a brick apartment building, with a FOR RENT sign out front
    const base = LAWN_TOP + 2, h = 96;
    R(x, base - h, 170, h, '#b8664a'); R(x - 3, base - h - 6, 176, 7, '#6e3a2a');
    for (let r = 0; r < 11; r++) R(x, base - h + 6 + r * 8, 170, 1, '#a35a40');
    for (let f = 0; f < 3; f++) for (let i = 0; i < 4; i++) { R(x + 14 + i * 40, base - h + 12 + f * 28, 22, 16, '#a9cfe2'); R(x + 12 + i * 40, base - h + 28 + f * 28, 26, 2, '#e8dccb'); }
    R(x + 142, base - 26, 3, 26, '#6b4a2f'); R(x + 128, base - 34, 32, 12, '#ffffff'); text('FOR RENT', x + 144, base - 25, '900 6px system-ui, sans-serif', '#b8433a');
  }
  function drawARC(x) {       // the ARC, USU's Aggie Recreation Center
    const base = LAWN_TOP + 2;
    R(x, base - 82, 190, 82, '#4a5560'); R(x - 2, base - 88, 194, 7, '#2f3a44');
    R(x + 10, base - 72, 170, 60, '#7fb5d3'); for (let i = 1; i < 10; i++) R(x + 10 + i * 17, base - 72, 2, 60, '#4a6d82'); R(x + 10, base - 44, 170, 2, '#4a6d82');
    R(x + 88, base - 26, 32, 26, '#2f3a44'); R(x + 92, base - 22, 24, 22, '#9fc6dc'); R(x + 103, base - 22, 2, 22, '#2f3a44');
    R(x + 190, base - 100, 100, 100, '#e9ecee'); R(x + 188, base - 104, 104, 5, '#cfd5d9');
    text('ARC', x + 240, base - 60, '900 30px system-ui, sans-serif', USU);
    R(x + 190, base - 50, 100, 6, ACCENT); text('AGGIE RECREATION CENTER', x + 240, base - 32, '800 7px system-ui, sans-serif', '#33475b');
  }
  function drawQuad(x) {      // the Quad: a big lawn in front of Old Main
    const base = LAWN_TOP + 2, back = LAWN_TOP - 30;
    drawTree(x - 6, 2); drawTree(x + 500, 2);
    ctx.save(); ctx.translate(x + 120, back); ctx.scale(0.8, 0.8); ctx.translate(-(x + 120), -(LAWN_TOP + 2)); drawOldMain(x + 120); ctx.restore();
    R(x - 20, back, 600, base - back + 6, '#7fbf5e');
    for (let i = 0; i < 15; i++) R(x - 20 + i * 40, back, 20, base - back + 6, '#89c866');
    const door = x + 120 + 150 * 0.8;
    poly([[door - 6, back], [door + 6, back], [x + 560, base + 6], [x + 530, base + 6]], '#e6dccb');
    poly([[door - 6, back], [door + 6, back], [x - 10, base + 6], [x - 40, base + 6]], '#e6dccb');
    drawTree(x + 40, 0); drawTree(x + 440, 1);
    R(x + 300, base - 14, 66, 16, '#d8ccb0'); text('THE QUAD', x + 333, base - 3, '900 8px system-ui, sans-serif', '#5b4a36');
  }
  function drawHorse(hx, base, c, mane) {   // a horse facing right: arched neck, long head, mane, tail
    const far = shade(c, -0.22), hoof = '#2b2119', dark = shade(c, -0.35), g = base;
    base -= 4;   // longer legs
    R(hx - 13, g - 23, 4, 21, far); R(hx + 7, g - 23, 4, 21, far);                     // far legs
    R(hx - 13, g - 3, 4, 3, hoof); R(hx + 7, g - 3, 4, 3, hoof);
    poly([[hx - 18, base - 30], [hx - 25, base - 21], [hx - 25, base - 9], [hx - 21, base - 11], [hx - 20, base - 21], [hx - 15, base - 27]], mane);   // tail
    ellipse(hx - 10, base - 25, 9, 8.5, c); ellipse(hx + 9, base - 25, 9, 8.5, c); R(hx - 10, base - 33, 19, 16, c);   // rump, chest, belly
    poly([[hx + 6, base - 30], [hx + 13, base - 45], [hx + 20, base - 48], [hx + 21, base - 38], [hx + 17, base - 22]], c);   // neck
    poly([[hx + 15, base - 47], [hx + 21, base - 51], [hx + 32, base - 39], [hx + 31, base - 34], [hx + 26, base - 33], [hx + 18, base - 41]], c);   // head
    ellipse(hx + 29, base - 35, 3.5, 3, dark); R(hx + 30, base - 37, 1.5, 1.5, hoof);         // muzzle and nostril
    poly([[hx + 16, base - 48], [hx + 17, base - 55], [hx + 20, base - 49]], c);              // ear
    R(hx + 21, base - 45, 2, 2, hoof);                                                         // eye
    poly([[hx + 5, base - 31], [hx + 13, base - 47], [hx + 18, base - 50], [hx + 16, base - 46], [hx + 10, base - 32]], mane);   // mane
    R(hx - 9, g - 23, 4, 21, c); R(hx + 11, g - 23, 4, 21, c);                          // near legs
    R(hx - 9, g - 3, 4, 3, hoof); R(hx + 11, g - 3, 4, 3, hoof);
  }
  function drawFence(x, w, base) {
    R(x, base - 16, w, 3, '#f4efe6'); R(x, base - 8, w, 3, '#f4efe6');
    for (let i = 0; i <= w; i += 26) R(x + i, base - 20, 4, 20, '#e6ded0');
  }
  function drawBarn(x) {      // a red barn, a silo and a horse
    const base = LAWN_TOP + 2, RED = '#b23a2e', RED_D = '#8e2c22', TRIM = '#f4efe6';
    R(x + 172, base - 110, 34, 110, '#c9ccd0'); ellipse(x + 189, base - 110, 17, 12, '#9aa3aa'); for (let i = 1; i < 6; i++) R(x + 172, base - 110 + i * 18, 34, 1, '#b2b7bc');
    R(x + 30, base - 70, 132, 70, RED);
    poly([[x + 24, base - 70], [x + 40, base - 100], [x + 96, base - 120], [x + 152, base - 100], [x + 168, base - 70]], '#5a4a42');
    R(x + 85, base - 98, 22, 18, TRIM); R(x + 88, base - 95, 16, 12, RED_D);
    R(x + 70, base - 44, 52, 44, RED_D); R(x + 70, base - 44, 52, 3, TRIM); R(x + 70, base - 44, 3, 44, TRIM); R(x + 119, base - 44, 3, 44, TRIM); R(x + 95, base - 44, 2, 44, TRIM);
    ctx.strokeStyle = TRIM; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x + 72, base - 42); ctx.lineTo(x + 95, base); ctx.moveTo(x + 95, base - 42); ctx.lineTo(x + 72, base); ctx.moveTo(x + 97, base - 42); ctx.lineTo(x + 120, base); ctx.moveTo(x + 120, base - 42); ctx.lineTo(x + 97, base); ctx.stroke();
    drawFence(x, 260, base + 4); drawHorse(x + 228, base + 2, '#7a4a2a', '#3a2416');
  }
  function drawPasture(x) {   // fenced pasture with horses and a hay stack
    const base = LAWN_TOP + 2;
    drawTree(x + 170, 0);
    drawHorse(x + 50, base, '#e9e2d6', '#9a8f80'); drawHorse(x + 120, base + 2, '#5b3a22', '#2a190e');
    R(x + 196, base - 20, 34, 20, '#e0b84f'); R(x + 202, base - 30, 22, 12, '#e8c766');
    drawFence(x, 240, base + 4);
  }
  const STABLE_DOOR = 172;
  function drawStable(x) {    // Thistle's stable in Wellsville
    const base = LAWN_TOP + 2, RED = '#a5462f', TRIM = '#f4efe6';
    R(x + 20, base - 82, 300, 82, RED);
    poly([[x + 10, base - 82], [x + 170, base - 134], [x + 330, base - 82]], '#4e4440'); R(x + 10, base - 84, 320, 3, TRIM);
    for (let i = 0; i < 4; i++) { R(x + 40 + i * 30, base - 60, 18, 16, TRIM); R(x + 43 + i * 30, base - 57, 12, 10, '#3a2a20'); }
    for (let i = 0; i < 3; i++) { R(x + 220 + i * 30, base - 60, 18, 16, TRIM); R(x + 223 + i * 30, base - 57, 12, 10, '#3a2a20'); }
    R(x + STABLE_DOOR - 26, base - 56, 52, 56, TRIM); R(x + STABLE_DOOR - 22, base - 52, 44, 52, '#2a1d16');
    R(x + 98, base - 118, 144, 20, USU); text('THISTLE’S STABLE', x + 170, base - 104, '900 10px system-ui, sans-serif', '#fff');
    R(x + 280, base - 22, 30, 22, '#e0b84f'); R(x + 284, base - 32, 22, 12, '#e8c766');
    drawFence(x - 40, 60, base + 4);
  }
  Object.assign(BLDG, {
    stadium: { w: 400, draw: drawStadium }, apts: { w: 190, draw: drawApts }, apts2: { w: 170, draw: drawApts2 }, arc: { w: 290, draw: drawARC },
    quad: { w: 560, draw: drawQuad }, barn: { w: 260, draw: drawBarn }, pasture: { w: 240, draw: drawPasture }, stable: { w: 340, draw: drawStable }
  });
  const bigMountains = () => cached('bigmtn', () => paint(700, LAWN_TOP, () => {
    poly([[0, LAWN_TOP], [90, 60], [150, 92], [250, 34], [340, 96], [430, 50], [540, 100], [610, 66], [700, LAWN_TOP]], '#869fb5');
    poly([[74, 72], [90, 60], [108, 74]], '#f4f8fb'); poly([[230, 48], [250, 34], [272, 50], [252, 54]], '#f4f8fb'); poly([[414, 62], [430, 50], [448, 64]], '#f4f8fb'); poly([[596, 76], [610, 66], [624, 78]], '#f4f8fb');
  }));
  const pole = () => cached('pole', () => paint(40, 110, () => { R(12, 12, 4, 92, '#7a5a3c'); R(4, 18, 20, 3, '#7a5a3c'); R(6, 15, 3, 3, '#cfd6db'); R(19, 15, 3, 3, '#cfd6db'); }));

  // Which buildings roll past: the hill's apartments first on Level 7, farms on Level 8.
  const onHill = () => LEVELS[level].hill && score() < LEVELS[level].goal * 0.4;
  const cyc = () => LEVELS[level].hill ? (onHill() ? ['apts', 'apts2'] : ['hall', 'arc', 'library', 'hall']) : (LEVELS[level].cycle || CYCLE);
  let hillA = 0, wasHill = false;              // Level 7: how far the world is tilted up the hill
  let bgLevi = null, leviCd = 200, leviSeen = false;   // Level 6: Levi popping up in the background
  let whiteFx = 0, whiteLen = 1, whitePeak = 0.7;      // a camera flash whiting out the screen
  const camFlash = (len, peak) => { whiteFx = whiteLen = len; whitePeak = peak; };
  let intro = null;                                    // Level 9's opening scene
  // A building slows to a stop at stopPos (its left edge); true once it has stopped.
  function stopAt(e, stopPos) { const gap = e.bldg.x - stopPos; speed = gap <= 0.5 ? 0 : Math.min(speed, Math.max(0.6, gap / 10)); return !speed; }
  function endBldg(type) {
    buildings = buildings.filter(b => b.x < W);
    const lastB = buildings[buildings.length - 1], end = lastB ? lastB.x + BLDG[lastB.type].w : 0;
    const b = { type, x: Math.max(W + 40, end + 60) }; buildings.push(b); return b;
  }
  // Scripted scenes: each step is a line ({say, text, think}) or an action ({act}) the level's stepper runs.
  function scriptNext(e) { e.step++; e.ss = e.t; if (e.step >= e.steps.length) { e.step = e.steps.length - 1; e.onEnd(e); } }
  function scriptTap(e) { const st = e.steps[e.step]; if (!st || !st.say) return; const full = st.text.length * TYPE; if (e.t - e.ss < full) e.ss = e.t - full; else scriptNext(e); }
  function scriptTick(e) { const st = e.steps[e.step]; if (st && st.say && e.t - e.ss > st.text.length * TYPE + 90) scriptNext(e); }
  const meName = () => playerName().toUpperCase();
  function sayBubble(e, st, spots) {
    const sp = spots[st.say], chars = Math.min(st.text.length, Math.floor((e.t - e.ss) / TYPE));
    bubble(st.say === 'me' ? meName() + (st.think ? ' (THINKING)' : '') : sp.name, st.text, [st.text], sp.x, sp.y, chars, undefined, undefined, !!st.think);
  }
  const QUAD_STOP = 100, STAD_STOP = 120, STABLE_STOP = 400;
  const L7_LINES = [
    { say: 'levi', text: 'Hi, my name is Levi, how can I help you?' },
    { say: 'me', text: 'Thistle needs a new pasture!' },
    { say: 'levi', text: 'We better get out to the stables right now to take some pictures for the campaign!' }
  ];
  function stepQuad(e) {
    if (!e.out) { if (stopAt(e, QUAD_STOP)) { e.out = true; e.phase = 'shoot'; e.pt = 0; } return; }
    speed = 0;
    if (e.phase === 'shoot') { e.pt++; if (e.pt % 36 === 12) camFlash(14, 0.5); if (e.pt > 124) e.phase = 'walk'; return; }
    if (e.phase === 'walk') { e.lx -= 1.6; if (e.lx <= 420) { e.lx = 420; e.phase = 'talk'; e.step = 0; e.ss = e.t; } return; }
    if (!e.done) scriptTick(e);
  }
  function drawQuadScene(e) {
    if (!e.out) return;
    const shoot = e.phase === 'shoot';
    drawStudentsCached(690, GROUND - TECH_H, shoot && whiteFx > 6);
    drawLeviCached(e.lx, GROUND - LEVI_H, e.phase === 'walk' ? 1 + Math.floor(e.t / 8) % 2 : 0, shoot, false);
    if (shoot && whiteFx > 8) text('CLICK!', e.lx + 46, GROUND - LEVI_H - 6, '900 13px system-ui, sans-serif', NAVY);
    if (e.phase === 'talk') {
      nameTag('Levi', e.lx + 18, GROUND - LEVI_H - 26);
      sayBubble(e, e.steps[e.step], { levi: { name: 'LEVI', x: e.lx + 16, y: GROUND - LEVI_H - 28 }, me: { x: player.x + 14, y: player.y - 2 } });
    }
    if (e.done) drawBanner(e);
  }
  function stepFarm(e) {
    if (!e.out) { if (stopAt(e, STABLE_STOP)) { e.out = true; e.phase = 'hop'; e.pt = 0; e.tx = e.bldg.x + STABLE_DOOR - 45; } return; }
    speed = 0;
    if (e.phase === 'hop') { e.pt++; if (e.pt > 44) e.phase = 'thistle'; return; }
    if (e.phase === 'thistle') { e.tx -= 1.3; if (e.tx <= 470) { e.tx = 470; e.phase = 'talk'; e.step = 0; e.ss = e.t; } return; }
    if (!e.done) scriptTick(e);
  }
  function drawFarmScene(e) {
    if (!e.out) return;
    const k = Math.min(1, e.pt / 30), arc = Math.sin(Math.PI * k) * 26;
    drawLeviCached(player.x - 40 - 50 * k, GROUND - LEVI_H - arc * 0.8, 0, false, e.phase === 'talk' && Math.floor(e.t / 14) % 2 === 0);
    drawCallerCached(player.x + 40 + 52 * k, GROUND - 52 - arc, false, 0, k < 1);
    if (e.phase !== 'hop') drawObstacle({ kind: THISTLE, x: e.tx }, GROUND - THISTLE.h, e.phase === 'thistle' ? Math.floor(e.t / 6) % 2 : 0);
    if (e.phase === 'talk') {
      nameTag('Levi', player.x - 72, GROUND - LEVI_H - 26);
      sayBubble(e, e.steps[e.step], { levi: { name: 'LEVI', x: player.x - 74, y: GROUND - LEVI_H - 28 } });
    }
    if (e.done) drawBanner(e);
  }
  // Level 9 opens at the stable: Levi takes Thistle's pictures, then it's later, back on campus.
  function startIntro() {
    intro = { phase: 'shoot', t: 0, step: -1, ss: 0, lx: player.x + 120, steps: [
      { say: 'levi', text: 'These photos look great! Give me a day or so and I will send them over to you! Thanks ' + playerName() + '!' },
      { say: 'me', think: true, text: 'I better go back to the call center, my shift is starting soon.' },
      { act: 'leave' }], onEnd: () => { intro = null; spawnIn = 90; overlay.querySelector('.gameMsg').textContent = runMsg(); } };
    overlay.querySelector('.gameMsg').textContent = 'Photo day at Thistle’s stable… (tap to skip ahead)';
  }
  function stepIntro() {
    const i = intro; i.t++;
    if (i.phase === 'shoot') { if (i.t % 42 === 20) camFlash(18, 0.8); if (i.t > 220) { i.phase = 'later'; i.t = 0; } return; }
    if (i.phase === 'later') { if (i.t > 100) { i.phase = 'talk'; i.step = 0; i.ss = i.t; } return; }
    const st = i.steps[i.step];
    if (st.act === 'leave') { i.lx += 2.4; if (i.lx > W + 40) scriptNext(i); } else scriptTick(i);
  }
  function tapIntro() {
    if (intro.phase !== 'talk') { intro.phase = 'talk'; intro.step = 0; intro.ss = intro.t; whiteFx = 0; return; }
    scriptTap(intro);
  }
  function drawIntroScene() {
    const i = intro;
    if (i.phase === 'later') {
      R(0, 0, W, H, NAVY);
      text('Later that day, back on campus…', W / 2, H / 2 + 6, '900 26px system-ui, sans-serif', '#ffffff');
      return;
    }
    ctx.drawImage(sky(), 0, 0);
    ctx.drawImage(bigMountains(), 0, 0); ctx.drawImage(bigMountains(), 700, 0);
    R(0, LAWN_TOP, W, H - LAWN_TOP, '#9cc26b');
    ctx.drawImage(bldgSp('stable'), 360 - BG_PAD, 0);
    R(0, GROUND - 6, W, H - GROUND + 6, '#b7a27a'); R(0, GROUND - 6, W, 2, '#9c8862');
    drawObstacle({ kind: THISTLE, x: 640 }, GROUND - THISTLE.h + (whiteFx > 10 ? -3 : 0), 0);
    drawLeviCached(500, GROUND - LEVI_H, 0, true, false);
    drawCallerCached(250, GROUND - 52, false, 0, false);
    if (whiteFx > 8) text('CLICK!', 548, GROUND - LEVI_H - 8, '900 15px system-ui, sans-serif', NAVY);
    R(W / 2 - 170, 30, 340, 34, '#ffffffe6'); text('Photo shoot at Thistle’s stable', W / 2, 53, '900 17px system-ui, sans-serif', NAVY);
    if (whiteFx > 0) R(0, 0, W, H, 'rgba(255,255,255,' + (whiteFx / whiteLen * whitePeak).toFixed(3) + ')');
  }
  function drawIntroTalk() {
    const i = intro, st = i.steps[i.step];
    drawLeviCached(i.lx, GROUND - LEVI_H, st.act === 'leave' ? 1 + Math.floor(i.t / 8) % 2 : 0, false, st.act === 'leave');
    if (st.say) {
      nameTag('Levi', i.lx + 18, GROUND - LEVI_H - 26);
      sayBubble(i, st, { levi: { name: 'LEVI', x: i.lx + 16, y: GROUND - LEVI_H - 28 }, me: { x: player.x + 14, y: player.y - 2 } });
    }
  }

  const HILL_A = 0.14;
  function drawWSign(x) {     // the road sign into Wellsville
    const base = LAWN_TOP + 2;
    R(x + 20, base - 62, 4, 62, '#7d8b96'); R(x + 56, base - 62, 4, 62, '#7d8b96');
    R(x + 6, base - 84, 68, 36, '#1f7a3e'); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.strokeRect(x + 9, base - 81, 62, 30);
    text('WELLSVILLE', x + 40, base - 68, '900 8px system-ui, sans-serif', '#fff'); text('5 MI', x + 40, base - 57, '800 8px system-ui, sans-serif', '#fff');
  }
  BLDG.wsign = { w: 80, draw: drawWSign };
  // Level 6: every so often Levi pops up in the background, takes a picture or three, and is gone.
  function stepLevi() {
    if (!bgLevi) { if (!approaching && --leviCd <= 0) { bgLevi = { x: W + 30, t: 0 }; leviCd = 260 + Math.random() * 200; } return; }
    const b = bgLevi; b.t++; b.x -= speed * 0.5;
    if ((b.t === 50 || b.t === 100 || b.t === 150) && b.x > 80 && b.x < W - 40) {
      camFlash(18, 0.45);
      if (!leviSeen) { leviSeen = true; flash = 'Was that Levi? He keeps disappearing!'; flashFor = 170; }
    }
    if (b.t > 175 || b.x < -60) bgLevi = null;   // and he's gone again
  }
  function drawBgLevi() {
    const b = bgLevi, k = b.t % 50, shoot = k > 30 || k < 4;
    drawLeviCached(b.x, LAWN_TOP + 8 - LEVI_H, 0, shoot, false);
    nameTag('Levi?', b.x + 18, LAWN_TOP + 8 - LEVI_H - 22);
  }
  // The scripted endings of Levels 6 to 9.
  function startScripted(base) {
    const sc = {
      6: ['think', 'stadium', 'Here’s the Laub stadium…', [{ say: 'me', think: true, text: 'Hm… no Levi here. I think I will try the Quad. Ugh, I hate going up this hill!' }]],
      7: ['quad', 'quad', 'The Quad! Is that Levi over there?', L7_LINES],
      8: ['farm', 'stable', 'Thistle’s stable, out in Wellsville…', [{ say: 'levi', text: 'Hi Thistle, we are here to take some pictures for your fundraising campaign!' }]],
      9: ['arrive', 'callcenter', 'Back at the ACE call center…', [{ say: 'me', think: true, text: 'Made it to the call center, right on time for my shift!' }]]
    }[level];
    bgLevi = null;   // he's never there when you arrive
    ending = { ...base, who: sc[0], bldg: endBldg(sc[1]), out: false, step: -1, ss: 0, steps: sc[3], onEnd: finishLevel, lx: 640, phase: '', pt: 0, tx: 0 };
    overlay.querySelector('.gameMsg').textContent = sc[2];
  }
  function stepThink(e) {
    if (!e.out) { if (stopAt(e, e.who === 'arrive' ? CC_STOP : STAD_STOP)) { e.out = true; e.step = 0; e.ss = e.t; } return; }
    speed = 0;
    if (!e.done) scriptTick(e);
  }
  function drawThinkScene(e) {
    if (e.out && e.step >= 0) sayBubble(e, e.steps[e.step], { me: { x: player.x + 14, y: player.y - 2 } });
    if (e.done) drawBanner(e);
  }
  function startEnding() {
    flash = ''; flashFor = 0;
    const base = { level, t: 0, arrived: 0, li: 0, ls: 0, done: false };
    if (level >= 6) { startScripted(base); return; }
    if (level === 5) {
      buildings = buildings.filter(b => b.x < W);
      const lastB = buildings[buildings.length - 1], end = lastB ? lastB.x + BLDG[lastB.type].w : 0;
      const cc = { type: 'callcenter', x: Math.max(W + 40, end + 60) }; buildings.push(cc);
      ending = { ...base, who: 'alana', speaker: 'ALANA', bldg: cc, out: false, x: 0, stopX: 430, lines: [
        'Hi ' + playerName() + ', how are you today?',
        'You need help? Oh, I can start an AggieFunded, easy! But I will need a couple of photos of Thistle for this project.',
        'Can you go find Levi the photographer? I’m not sure where he is, but if he can take some pictures, that would be a great start.'] };
      overlay.querySelector('.gameMsg').textContent = 'Back at the ACE call center…';
    } else if (level === 4) {
      buildings = buildings.filter(b => b.x < W);
      const lastB = buildings[buildings.length - 1], end = lastB ? lastB.x + BLDG[lastB.type].w : 0;
      const alumni = { type: 'alumni', x: Math.max(W + 40, end + 60) }; buildings.push(alumni);
      ending = { ...base, who: 'l4', bldg: alumni, out: false, x: 0, itX: player.x - GROUP_DX, step: -1, ss: 0 };
      overlay.querySelector('.gameMsg').textContent = 'Back at the Alumni Center…';
    } else if (level === 3) {
      ending = { ...base, who: 'it', speaker: 'ALEJANDRO & TYLER', x: W + 30, stopX: 410, lines: ['Hi ' + playerName() + ', what can we do to help?', IT_LINE2] };
      overlay.querySelector('.gameMsg').textContent = 'There are the I.T. guys…';
    } else if (level === 1) {
      ending = { ...base, who: 'thistle', speaker: 'THISTLE', x: W + 40, stopX: 470, lines: [THISTLE_LINE] };
      overlay.querySelector('.gameMsg').textContent = 'Thistle has something to say…';
    } else {
      buildings = buildings.filter(b => b.x < W);
      const lastB = buildings[buildings.length - 1], end = lastB ? lastB.x + BLDG[lastB.type].w : 0;
      const alumni = { type: 'alumni', x: Math.max(W + 40, end + 60) }; buildings.push(alumni);
      ending = { ...base, who: 'jy', speaker: 'JONATHAN YOUNG', bldg: alumni, out: false, x: 0, stopX: 430, lines: ['Hi ' + playerName() + ', what can I do to help?', JY_LINE2] };
      overlay.querySelector('.gameMsg').textContent = 'There’s the Alumni Center…';
    }
  }
  function stepEnding() {
    const e = ending; e.t++;
    if (e.who === 'l4') { stepL4(e); return; }
    if (e.steps) { (e.who === 'quad' ? stepQuad : e.who === 'farm' ? stepFarm : stepThink)(e); return; }
    if (e.who === 'thistle' || e.who === 'it') {
      speed = Math.max(0, speed - 0.12);
      if (e.who === 'it' && e.done) e.x -= 2.2;   // off they go to help Jonathan
      else if (!e.arrived) { e.x -= (e.who === 'it' ? 2 : 3) + speed * 0.4; if (e.x <= e.stopX) { e.x = e.stopX; e.arrived = e.ls = e.t; } }
    } else {
      // slow down so the Alumni Center stops right in front of you, then Jonathan walks out to meet you
      const cc = e.bldg.type === 'callcenter', gap = e.bldg.x - (cc ? CC_STOP : ALUMNI_STOP);
      speed = gap <= 0.5 ? 0 : Math.min(speed, Math.max(0.6, gap / 10));
      if (!speed && !e.out) { e.out = true; e.x = e.bldg.x + (cc ? CC_DOOR : DOOR_X); }
      if (e.out && !e.arrived) { e.x -= 1.6; if (e.x <= e.stopX) { e.x = e.stopX; e.arrived = e.ls = e.t; } }
    }
    if (e.arrived && !e.done && e.t - e.ls > e.lines[e.li].length * TYPE + 100) {
      if (e.li < e.lines.length - 1) { e.li++; e.ls = e.t; } else finishLevel();
    }
  }
  function finishLevel() {
    const e = ending; e.done = true;
    if (e.lines) { e.li = e.lines.length - 1; e.ls = -1e6; } else e.ss = -1e6;   // leave the last line showing in full
    unlock(e.level + 1); syncLevels(); saveRun(true);
    if (score() > best) { best = score(); try { localStorage.setItem(mine(BEST_KEY), String(best)); } catch (err) { /* storage blocked */ } }
    const next = e.level < topLevel() ? 'Press Space or tap to go on to Level ' + (e.level + 1) + '.' : e.level < MAX_LEVEL ? 'To be continued… Check back soon to find out what happens next! Press Space or tap to play Level ' + e.level + ' again.' : 'You finished Aggie Dash! That’s the end for now. Press Space or tap to play Level ' + e.level + ' again.';
    overlay.querySelector('.gameMsg').textContent = 'Level ' + e.level + ' complete! You scored ' + score() + ' with ' + coinsText() + '. ' + (triesLeft() ? next + ' (' + triesText() + ')' : 'Come back tomorrow to keep playing.');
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
  function bubble(speaker, line, allLines, tipX, tipY, chars, bx = 210, bw = 470, think = false) {
    const FONT = '700 16px system-ui, sans-serif', by = 34;
    ctx.font = FONT;
    const rows = Math.max(...allLines.map(l => wrap(l, bw - 36).length)), bh = 40 + rows * 22, lines = wrap(line, bw - 36);
    roundBox(bx, by, bw, bh, 14); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = NAVY; ctx.stroke();
    const tb = Math.min(Math.max(tipX - 4, bx + 20), bx + bw - 46);   // where the tail leaves the bubble
    if (think) {
      ctx.lineWidth = 2;
      [[0.25, 8], [0.55, 6], [0.82, 4]].forEach(([k, r]) => { ctx.beginPath(); ctx.arc(tb + 13 + (tipX - tb - 13) * k, by + bh + (tipY - by - bh) * k, r, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke(); });
    } else {
      ctx.beginPath(); ctx.moveTo(tb, by + bh - 2); ctx.lineTo(tb + 26, by + bh - 2); ctx.lineTo(tipX, tipY); ctx.closePath(); ctx.fillStyle = '#fff'; ctx.fill();
      ctx.beginPath(); ctx.moveTo(tb, by + bh + 1); ctx.lineTo(tipX, tipY); ctx.lineTo(tb + 26, by + bh + 1); ctx.stroke();
    }
    text(speaker, bx + 18, by + 22, '900 12px system-ui, sans-serif', ACCENT, 'left');
    let left = chars;
    lines.forEach((ln, i) => { const show = ln.slice(0, Math.max(0, left)); left -= ln.length + 1; if (show) text(show, bx + 18, by + 44 + i * 22, FONT, NAVY, 'left'); });
  }
  function drawEnding() {
    const e = ending, talking = e.arrived && !e.done;
    if (e.who === 'l4') { drawL4(e); return; }
    if (e.steps) { (e.who === 'quad' ? drawQuadScene : e.who === 'farm' ? drawFarmScene : drawThinkScene)(e); return; }
    let tipX, tipY;
    if (e.who === 'thistle') {
      const hop = e.arrived ? -Math.abs(Math.sin(e.t / 9)) * (e.done ? 2 : 4) : -Math.abs(Math.sin(e.t / 5)) * 6;
      drawObstacle({ kind: THISTLE, x: e.x }, GROUND - THISTLE.h + hop, e.arrived ? 0 : Math.floor(e.t / 6) % 2);
      tipX = e.x + 26; tipY = GROUND - THISTLE.h + hop + 4;
    } else if (e.who === 'it') {
      const walking = !e.arrived || e.done;
      drawTechsCached(e.x, GROUND - TECH_H, walking ? 1 + Math.floor(e.t / 8) % 2 : 0, talking && e.li === 0 && Math.floor(e.t / 14) % 2 === 0);
      tipX = e.x + 18; tipY = GROUND - TECH_H - 26;
      drawTechTags(e.x);
    } else {
      if (!e.out) return;
      (e.who === 'alana' ? drawAlanaCached : drawJYCached)(e.x, GROUND - JY_H, e.arrived ? 0 : 1 + Math.floor(e.t / 8) % 2, talking && e.li === 0 && Math.floor(e.t / 14) % 2 === 0);
      tipX = e.x + 14; tipY = GROUND - JY_H - 8;
    }
    if (!e.arrived) return;
    const line = e.lines[e.li];
    if (!(e.who === 'it' && e.done)) bubble(e.speaker, line, e.lines, tipX, tipY, Math.min(line.length, Math.floor((e.t - e.ls) / TYPE)), ...(e.who === 'jy' || e.who === 'alana' ? [16, 420] : []));
    if (e.done) drawBanner(e);
  }
  function drawBanner(e) {
    roundBox(24, 178, 236, 62, 10); ctx.fillStyle = '#1d6b3e'; ctx.fill();
    const last = e.level === MAX_LEVEL, wait = !last && e.level >= topLevel();
    text(last ? 'THE END… FOR NOW!' : 'LEVEL ' + e.level + ' COMPLETE!', 142, 204, '900 18px system-ui, sans-serif', '#fff');
    text(last ? 'You beat every level so far!' : wait ? 'To be continued…' : 'Press Space for Level ' + (e.level + 1), 142, 226, '700 13px system-ui, sans-serif', '#d7f5e3');
  }

  function step() {
    t++;
    if (flashFor > 0) flashFor--;
    if (whiteFx > 0) whiteFx--;
    const L = LEVELS[level];
    if (L.hill) {   // the world tilts up the hill, then levels off back on campus
      const up = onHill(); hillA += ((up ? HILL_A : 0) - hillA) * 0.03;
      if (wasHill && !up && started) { flash = 'Made it up the hill! Back on campus.'; flashFor = 170; }
      wasHill = up;
    }
    if (!started || over) return;
    if (intro) { stepIntro(); return; }
    if (ending) stepEnding(); else if (shake) stepShake(); else speed = Math.min(L.max, L.start + dist / L.ramp) * (1 - hillA * 1.4);
    if (L.car) player.duck = false;
    if (L.levi && !ending) stepLevi();
    dist += speed;
    const h = player.duck && player.onGround ? 30 : 52;
    player.vy += player.duck && !player.onGround ? 1.6 : 0.65;
    player.y += player.vy;
    if (player.y >= GROUND - h) { player.y = GROUND - h; player.vy = 0; player.onGround = true; }
    if (!ending) {
    if (LEVELS[level].group && !shake && !shakeDone && score() >= LEVELS[level].goal / 2) shake = { phase: 'clear', t: 0 };
    if (score() >= LEVELS[level].goal) approaching = true;   // stop sending obstacles; the end of the level is next
    if (!approaching && !shake && --spawnIn <= 0) spawn();
    obstacles.forEach(o => { o.x -= speed; });
    obstacles = obstacles.filter(o => o.x > -80);
    if (approaching && !obstacles.length) startEnding();
    }
    coins.forEach(c => { c.x -= speed; });
    coins = coins.filter(c => c.x > -20 && !c.taken);
    pops.forEach(p => { p.t++; p.x -= speed; }); pops = pops.filter(p => p.t < 32);
    leaves.forEach(l => { l.x += l.vx - speed; l.y += l.vy; l.vy += 0.05; });
    leaves = leaves.filter(l => l.y < GROUND + 6 && l.x > -10);
    clouds.forEach(c => { c.x -= speed * 0.06; if (c.x < -90) c.x += W + 180; });
    trees.forEach(tr => { tr.x -= speed * 0.3; if (tr.x < -60) { tr.x += 9 * 120; tr.kind = Math.floor(Math.random() * 3); } });
    buildings.forEach(b => { b.x -= speed * 0.5; });
    if (LEVELS[level].bgGag && !gag && !gagDone && !ending && score() >= LEVELS[level].goal * 0.35) gag = { x: W + 60 };
    if (gag) { gag.x -= speed * 0.5; if (gag.x < -160) { gag = null; gagDone = true; } }
    buildings = buildings.filter(b => b.x + BLDG[b.type].w > -40);
    const lastB = buildings[buildings.length - 1];
    const end = lastB ? lastB.x + BLDG[lastB.type].w : 0;
    if (end < W + 100 && !(ending && ending.bldg)) { const cy = cyc(), type = cy[nextBuilding++ % cy.length]; buildings.push({ type, x: end + 70 + Math.random() * 70 }); }
    if (ending) return;
    // collisions, with boxes trimmed a little so it feels fair
    const ducking = player.duck && player.onGround, car = L.car;
    const pw = car ? 88 : ducking ? 40 : 24, px = car ? player.x - 26 : player.x + (ducking ? 2 : 4), py = car ? player.y + 52 - 40 : player.y, ph = car ? 40 : h;
    for (const c of coins) if (!c.taken && px < c.x + 16 && px + pw > c.x && py < c.y + 16 && py + ph > c.y) {
      c.taken = true; coinCount++; bonus += COIN_VALUE; pops.push({ x: c.x, y: c.y, t: 0 });
    }
    for (const o of obstacles) if (hits(px, py, pw, ph, o, o.y)) { lose(o.kind.name); return; }
    if (LEVELS[level].group) {   // Alejandro and Tyler jump with you, so they have to clear it too
      const ty = player.y + h - TECH_H + 4;
      for (const gx of [player.x - GROUP_DX, player.x - GROUP_DX + 44]) for (const o of obstacles) if (hits(gx + 8, ty, 22, TECH_H - 4, o, o.y)) { lose(o.kind.name); return; }
    }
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
  // A spinning gold Aggie coin (4 frames of the spin).
  const coinSp = fr => cached('coin' + fr, () => {
    const w = [16, 12, 6, 12][fr];
    return outlined(paint(16, 16, () => {
      ellipse(8, 8, w / 2, 8, '#d99a1e'); ellipse(8, 8, Math.max(1, w / 2 - 2), 6, '#f7c843');
      if (fr === 0) text('A', 8, 12, '900 10px system-ui, sans-serif', '#9a6512');
      R(8 - w / 4, 3, Math.max(1, w / 6), 3, '#fff3b8');
    }), [['rgba(15,36,57,.55)', 1]]);
  });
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
    if (intro && intro.phase !== 'talk') { drawIntroScene(); return; }
    const Lv = LEVELS[level], car = Lv.car, tilt = hillA > 0.002;
    ctx.drawImage(sky(), 0, 0);
    clouds.forEach(c => ctx.drawImage(cloud(c.s), Math.round(c.x - 45), Math.round(c.y)));
    if (car) { const mo = -(dist * 0.05) % 700; for (let k = -1; k < 3; k++) ctx.drawImage(bigMountains(), Math.round(mo + k * 700), 0); }
    else { const mo = -(dist * 0.04) % 600; for (let k = -1; k < 3; k++) ctx.drawImage(mountains(), Math.round(mo + k * 600), 0); }
    if (tilt) {   // going up the hill: the ground slopes up to the right
      R(0, LAWN_TOP + 40, W, H - LAWN_TOP - 40, '#6fa356');
      ctx.save(); ctx.translate(W / 2, GROUND); ctx.rotate(-hillA); const sc = 1 + hillA * 0.9; ctx.scale(sc, sc); ctx.translate(-W / 2, -GROUND);
    }
    const fo = -(dist * 0.12) % 500; for (let k = -1; k < 3; k++) ctx.drawImage(hills(), Math.round(fo + k * 500), 0);
    R(-300, LAWN_TOP, W + 600, GROUND - LAWN_TOP, car ? '#a3c26a' : '#78ad5e');
    trees.forEach(tr => ctx.drawImage(treeSp(tr.kind), Math.round(tr.x - 10), 0));
    buildings.forEach(b => ctx.drawImage(bldgSp(b.type), Math.round(b.x - BG_PAD), 0));
    if (gag) {   // the running joke: Alejandro and Tyler, shaking a tree in the background for no reason
      const j = t % 2 ? 2 : -2;
      ctx.drawImage(shakeTree(), Math.round(gag.x - 10 + j), LAWN_TOP + 8 - 124);
      drawTechsCached(Math.round(gag.x - 8 - j), LAWN_TOP + 8 - TECH_H, 0, t % 6 < 3);
    }
    if (bgLevi) drawBgLevi();
    const lo = -(dist) % 300; for (let k = -1; k < 4; k++) ctx.drawImage(car ? pole() : lamp(), Math.round(lo + k * 300 + 70), GROUND - 104);
    R(-300, -200, W + 600, GROUND - 6 + 200, 'rgba(255,255,255,.30)');      // soften the scenery so obstacles pop
    if (car) {   // a country road
      R(0, GROUND - 6, W, H - GROUND + 6, '#565b61'); R(0, GROUND - 6, W, 3, '#eef0f2'); R(0, H - 6, W, 6, '#8fae5e');
      const dash = -(dist) % 90; for (let k = -1; k < 12; k++) R(dash + k * 90, GROUND + 20, 46, 4, '#f2c94c');
    } else {
      R(-300, GROUND - 6, W + 600, 14, '#d6d3cc'); R(-300, GROUND - 6, W + 600, 2, '#bdb9b0');
      const so = -(dist) % 60; for (let k = -6; k < 22; k++) R(so + k * 60, GROUND - 6, 2, 14, '#bdb9b0');
      R(-300, GROUND + 8, W + 600, H - GROUND + 200, '#6fa356');
      const stripe = -(dist) % 80; for (let k = -5; k < 17; k++) R(stripe + k * 80, GROUND + 8, 40, H - GROUND + 200, '#76ab5c');
    }
    const f = Math.floor(t / 6) % 2;
    obstacles.forEach(o => drawObstacle(o, o.y, f));
    coins.forEach(c => { const sp = coinSp(Math.floor((t + c.x / 7) / 5) % 4); ctx.drawImage(sp.c, Math.round(c.x + 8 - sp.c.width / 2), Math.round(c.y - sp.pad)); });
    pops.forEach(p => { ctx.globalAlpha = 1 - p.t / 32; text('+' + COIN_VALUE, p.x + 8, p.y - p.t * 0.8, '900 13px system-ui, sans-serif', '#b7791f'); ctx.globalAlpha = 1; });
    const shaking = shake && shake.phase === 'shake';
    if (shake && shake.x !== undefined) ctx.drawImage(shakeTree(), Math.round(shake.x - 10 + (shaking ? (t % 2 ? 3 : -3) : 0)), GROUND - 124);
    if (LEVELS[level].group && !ending) {   // Alejandro and Tyler running (and jumping) with you
      const feet = player.y + (player.duck && player.onGround ? 30 : 52), moving = started && !over && speed > 0.5;
      drawTechsCached(player.x - GROUP_DX + (shaking ? (t % 4 < 2 ? 2 : -2) : 0), feet - TECH_H, moving && player.onGround ? 1 + f : 0, shaking && t % 6 < 3);
      if (shaking) drawTechTags(player.x - GROUP_DX);
    }
    if (ending) drawEnding();
    if (intro) drawIntroTalk();
    const ducking = player.duck && player.onGround, moving = player.onGround && started && !over && !intro && !(ending && speed < 0.5);
    if (car) drawCarCached(player.x - 30, player.y + 52 - CAR_H, moving ? f : 0, !(ending && ending.out));
    else drawCallerCached(player.x, player.y, ducking, moving ? f : 0, !player.onGround);
    if (tilt) ctx.restore();
    if (whiteFx > 0) R(0, 0, W, H, 'rgba(255,255,255,' + (whiteFx / whiteLen * whitePeak).toFixed(3) + ')');
    if (!ending) {   // progress toward the end of the level
      text('LEVEL ' + level, 14, 24, '900 14px system-ui, sans-serif', NAVY, 'left');
      R(80, 14, 150, 11, 'rgba(255,255,255,.8)'); R(80, 14, 150 * Math.min(1, score() / LEVELS[level].goal), 11, ACCENT);
      ctx.strokeStyle = NAVY; ctx.lineWidth = 1.5; ctx.strokeRect(80.5, 14.5, 150, 11);
      text(LEVELS[level].goalLabel, 238, 24, '800 12px system-ui, sans-serif', NAVY, 'left');
    }
    leaves.forEach(l => R(l.x, l.y, 4, 3, l.c));
    { const sp = coinSp(0); ctx.drawImage(sp.c, W - 330, 11); text('× ' + coinCount, W - 308, 24, '800 15px system-ui, sans-serif', NAVY, 'left'); }
    text('Best ' + String(best).padStart(5, '0') + '    Score ' + String(score()).padStart(5, '0'), W - 14, 24, '800 15px system-ui, sans-serif', NAVY, 'right');
    if (flashFor > 0) { ctx.font = '900 17px system-ui, sans-serif'; const fw = ctx.measureText(flash).width + 40; R(W / 2 - fw / 2, 40, fw, 36, '#1d6b3e'); text(flash, W / 2, 64, '900 17px system-ui, sans-serif', '#fff'); }
    if (!started) {
      R(W / 2 - 10, 34, 420, 62, '#ffffffe6');
      text(LEVELS[level].intro, W / 2 + 200, 60, '800 18px system-ui, sans-serif', NAVY);
      text(triesLeft() ? 'Press Space or tap to ' + (LEVELS[level].car ? 'hit the road' : 'head out across campus') + '. (' + triesText() + ')' : 'Out of tries for today. Come back tomorrow!', W / 2 + 200, 84, '600 14px system-ui, sans-serif', triesLeft() ? '#33475b' : '#a3362b');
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

  /* ---------- Leaderboard ---------- */
  function toggleBoard(show) {
    boardOpen = show;
    overlay.querySelector('.gameBoard').hidden = !show;
    overlay.querySelector('.gameBoardBtn').setAttribute('aria-expanded', String(show));
    if (show) { reset(); started = false; loadBoard(); overlay.querySelector('.gameBoardDone').focus(); }
    else overlay.querySelector('.gameBoardBtn').focus();
  }
  async function loadBoard() {
    const list = overlay.querySelector('.gameBoardList');
    const note = msg => { const li = document.createElement('li'); li.className = 'gameBoardEmpty'; li.textContent = msg; list.replaceChildren(li); };
    if (typeof window.aceGameBoard !== 'function') { note('Sign in to the portal to see the leaderboard.'); return; }
    note('Loading…');
    try {
      const rows = await window.aceGameBoard();
      if (!rows.length) { note('No scores yet. Be the first!'); return; }
      list.replaceChildren(...rows.map(r => {
        const li = document.createElement('li'); if (r.is_me) li.className = 'me';
        const cell = (cls, txt) => { const sp = document.createElement('span'); sp.className = cls; sp.textContent = txt; return sp; };
        li.append(cell('place', r.place <= 3 ? ['🥇', '🥈', '🥉'][r.place - 1] : '#' + r.place), cell('who', r.player + (r.is_me ? ' (you)' : '')),
          cell('pts', Number(r.total).toLocaleString()), cell('coins', '🪙 ' + r.coins));
        return li;
      }));
    } catch (err) { note('The leaderboard couldn’t load. Please try again in a moment.'); }
  }

  /* ---------- Open / close ---------- */
  function build() {
    overlay = document.createElement('div');
    overlay.className = 'gameOverlay';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', 'Aggie Dash, a secret game');
    overlay.innerHTML = '<div class="gameBox"><div class="gameHead"><strong>Aggie Dash</strong><span class="gameBtns">' +
      '<span class="gameLevels" role="group" aria-label="Level"></span>' +
      '<button type="button" class="control gameBoardBtn" aria-expanded="false">🏆 Leaderboard</button>' +
      '<button type="button" class="control gameCustom" aria-expanded="false">👕 Customize</button>' +
      '<button type="button" class="control gameClose">Close (Esc)</button></span></div>' +
      '<canvas class="gameCanvas" width="' + W + '" height="' + H + '"></canvas>' +
      '<div class="gamePanel" hidden></div>' +
      '<div class="gameBoard" hidden><div class="gameBoardHead"><strong>🏆 Leaderboard</strong><span class="gameBoardSub">Whole game</span></div>' +
      '<ol class="gameBoardList"></ol><p class="gameBoardNote">Your total is your best score on each level, added together, so play every level to climb. Scores save automatically when a run ends.</p>' +
      '<button type="button" class="control primary gameBoardDone">Done</button></div>' +
      '<p class="gameMsg"></p></div>';
    document.body.append(overlay);
    canvas = overlay.querySelector('.gameCanvas'); ctx = canvas.getContext('2d');
    overlay.querySelector('.gameClose').onclick = close;
    overlay.querySelector('.gameCustom').onclick = () => { if (boardOpen) toggleBoard(false); togglePanel(!panelOpen); };
    overlay.querySelector('.gameBoardBtn').onclick = () => { if (panelOpen) togglePanel(false); toggleBoard(!boardOpen); };
    overlay.querySelector('.gameBoardDone').onclick = () => toggleBoard(false);
    canvas.addEventListener('pointerdown', e => { e.preventDefault(); jump(); });
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  }
  function onKey(e) {
    if (!overlay || overlay.hidden) return;
    if (e.key === 'Escape') { if (panelOpen) togglePanel(false); else if (boardOpen) toggleBoard(false); else close(); return; }
    if (panelOpen || boardOpen || (e.target.closest && e.target.closest('.gamePanel, .gameBoard'))) return;   // let the panel's buttons work normally
    if ([' ', 'ArrowUp', 'w', 'W'].includes(e.key)) { e.preventDefault(); if (e.type === 'keydown' && !e.repeat) jump(); }
    if (['ArrowDown', 's', 'S'].includes(e.key)) { e.preventDefault(); player.duck = e.type === 'keydown'; if (!started && e.type === 'keydown') startRun(); }
  }
  function open() {
    if (!overlay) build();
    best = +(localStorage.getItem(mine(BEST_KEY)) || 0) || 0;
    overlay.hidden = false; level = unlocked(); reset(); started = false; syncLevels();
    if (panelOpen) togglePanel(false);
    if (boardOpen) toggleBoard(false);
    overlay.querySelector('.gameMsg').textContent = introMsg();
    running = true; last = 0; acc = 0; raf = requestAnimationFrame(loop);
    // check how many levels are released; if that changed, show the right levels (unless a run is under way)
    const before = released + '' + allOpen + unlocked();
    loadReleased().then(() => { if (released + '' + allOpen + unlocked() !== before && !overlay.hidden && !started) { level = unlocked(); reset(); syncLevels(); overlay.querySelector('.gameMsg').textContent = introMsg(); } });
    overlay.querySelector('.gameClose').focus();
  }
  function close() {
    running = false; cancelAnimationFrame(raf);
    if (overlay) overlay.hidden = true;
  }
  document.addEventListener('keydown', onKey);
  document.addEventListener('keyup', onKey);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && running && started && !over && !ending) { over = true; saveRun(); overlay.querySelector('.gameMsg').textContent = triesLeft() ? 'Paused. Press Space or tap to start a new run (' + triesText() + ').' : 'Paused. ' + OUT_MSG; }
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
