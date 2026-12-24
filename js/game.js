/* Secret game: "Aggie Dash". A USU caller in a headset runs across campus, starting at the ACE call center.
   Open it by typing "aggie" anywhere on the page (outside a text box), or by tapping
   the "Caller Portal" text under the header title five times quickly. All art is drawn here in code. */
(() => {
  'use strict';
  const W = 900, H = 300, GROUND = 252;          // GROUND: where feet touch the sidewalk
  const NAVY = '#0f2439', USU = '#00263a', ACCENT = '#00a0df';
  const BEST_KEY = 'aceGameBest';

  let overlay, canvas, ctx, raf = 0, running = false, over = false, started = false;
  let t = 0, speed = 0, dist = 0, best = +(localStorage.getItem(BEST_KEY) || 0);
  let player, obstacles, spawnIn, clouds, trees, buildings, last = 0, nextBuilding = 0;

  /* ---------- Drawing helpers ---------- */
  const R = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
  const poly = (pts, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); pts.slice(1).forEach(p => ctx.lineTo(p[0], p[1])); ctx.closePath(); ctx.fill(); };
  const ellipse = (x, y, rx, ry, c, rot = 0) => { ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2); ctx.fill(); };
  const text = (s, x, y, font, c, align = 'center') => { ctx.fillStyle = c; ctx.font = font; ctx.textAlign = align; ctx.fillText(s, x, y); };

  /* ---------- The caller (a girl with a ponytail and a headset), drawn on a 2px grid ---------- */
  function drawCaller(x, y, ducking, frame, airborne) {
    const P = (gx, gy, gw, gh, c) => R(x + gx * 2, y + gy * 2, gw * 2, gh * 2, c);
    const SKIN = '#f3cfae', HAIR = '#6b3d22', HAIR2 = '#58311b', SHIRT = USU, PANTS = '#34495e', SHOE = '#ffffff';
    if (ducking) {   // sliding low, 22 x 15 grid (44 x 30 px)
      P(13, 0, 8, 7, SKIN); P(13, 0, 8, 2, HAIR); P(12, 1, 2, 5, HAIR); P(7, 1, 6, 2, HAIR); P(5, 2, 3, 2, HAIR2);  // head, hair, ponytail streaming back
      P(12, 1, 1, 6, '#1d1d1d'); P(11, 4, 2, 3, '#1d1d1d'); P(14, 6, 5, 1, '#1d1d1d'); P(19, 5, 2, 2, ACCENT);       // headset + mic
      P(18, 3, 1, 1, NAVY);                                                                                         // eye
      P(3, 7, 14, 5, SHIRT); P(8, 8, 1, 3, '#fff'); P(11, 8, 1, 3, '#fff'); P(8, 10, 4, 1, '#fff');                // body with "U"
      P(0, 11, 6, 3, PANTS); P(15, 12, 6, 2, PANTS); P(0, 13, 3, 2, SHOE); P(20, 13, 2, 2, SHOE);
      return;
    }
    // standing / running, 16 x 26 grid (32 x 52 px)
    const bob = airborne ? 0 : frame;
    P(4, 0 + bob, 9, 3, HAIR);                       // top of hair
    P(4, 2 + bob, 9, 8, SKIN);                       // face
    P(3, 1 + bob, 2, 9, HAIR); P(4, 2 + bob, 2, 2, HAIR);                       // hair at the back of the head
    P(0, 2 + bob + (frame ? 1 : 0), 3, 2, HAIR); P(0, 4 + bob + (frame ? 1 : 0), 2, 4, HAIR2);   // ponytail, bouncing
    P(1, 1 + bob, 3, 2, ACCENT);                     // hair tie (Aggie blue)
    P(5, 0 + bob, 1, 8, '#1d1d1d'); P(4, 5 + bob, 3, 3, '#1d1d1d');             // headset band and ear cup
    P(7, 8 + bob, 5, 1, '#1d1d1d'); P(12, 7 + bob, 2, 2, ACCENT);               // mic boom and mic
    P(10, 5 + bob, 1, 1, NAVY); P(10, 4 + bob, 2, 1, HAIR2);                    // eye, brow
    P(9, 8 + bob, 2, 1, '#d98f85');                  // smile
    P(3, 10 + bob, 10, 8, SHIRT);                    // navy top
    P(6, 11 + bob, 1, 5, '#fff'); P(9, 11 + bob, 1, 5, '#fff'); P(6, 15 + bob, 4, 1, '#fff');   // white "U"
    const a = frame ? 1 : -1;
    P(1, 11 + bob + a, 2, 6, SKIN); P(13, 11 + bob - a, 2, 6, SKIN);           // arms swinging
    P(4, 18 + bob, 8, 2, PANTS);                     // hips
    if (airborne) { P(4, 20, 3, 4, PANTS); P(9, 19, 3, 4, PANTS); P(3, 24, 4, 2, SHOE); P(9, 23, 4, 2, SHOE); return; }
    if (frame) { P(3, 20, 3, 4, PANTS); P(10, 20, 3, 4, PANTS); P(2, 24, 4, 2, SHOE); P(10, 24, 4, 2, SHOE); }
    else { P(5, 20, 3, 4, PANTS); P(8, 20, 3, 4, PANTS); P(5, 24, 4, 2, SHOE); P(8, 24, 4, 2, SHOE); }
  }

  /* ---------- Background campus buildings (they roll past behind the caller) ---------- */
  const LAWN_TOP = GROUND - 30;      // back lawn where buildings stand

  // The ACE call center, drawn from the photo: a long white barrel-roofed metal building with roof
  // vents, satellite dishes out front, a black lattice antenna tower behind and a hedge along the front.
  function drawCallCenter(x) {
    const base = LAWN_TOP + 4, w = 380, wallH = 22, roofH = 66;
    // antenna tower behind the left end
    const tx = x + 40, tTop = base - 196;
    R(tx, tTop, 3, 196, '#1c1c1c'); R(tx + 22, tTop, 3, 196, '#1c1c1c');
    ctx.strokeStyle = '#1c1c1c'; ctx.lineWidth = 2; ctx.beginPath();
    for (let yy = tTop; yy < base - 10; yy += 18) { ctx.moveTo(tx + 1, yy); ctx.lineTo(tx + 24, yy + 18); ctx.moveTo(tx + 24, yy); ctx.lineTo(tx + 1, yy + 18); }
    ctx.stroke();
    R(tx - 6, tTop + 14, 6, 10, '#2a2a2a'); R(tx + 25, tTop + 34, 6, 10, '#2a2a2a'); R(tx - 6, tTop + 70, 6, 10, '#2a2a2a'); R(tx + 10, tTop - 12, 3, 14, '#1c1c1c');
    // barrel roof
    const top = base - wallH - roofH;
    ctx.fillStyle = '#f4f6f7';
    ctx.beginPath(); ctx.moveTo(x + 50, base - wallH);
    ctx.bezierCurveTo(x + 60, top - 4, x + w - 60, top - 4, x + w, base - wallH - 6);
    ctx.lineTo(x + w, base - wallH); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#d5dbe0'; ctx.lineWidth = 1;     // corrugation
    for (let i = 1; i < 34; i++) { const yy = base - wallH - (roofH - 4) * Math.sin(Math.PI * i / 34) * 0.95; ctx.beginPath(); ctx.moveTo(x + 50 + i * 10, base - wallH); ctx.lineTo(x + 50 + i * 10 + 2, yy + 2); ctx.stroke(); }
    ctx.strokeStyle = '#c3ccd3'; ctx.beginPath(); ctx.moveTo(x + 50, base - wallH); ctx.bezierCurveTo(x + 60, top - 4, x + w - 60, top - 4, x + w, base - wallH - 6); ctx.stroke();
    // roof vents (dormers)
    [[x + 175, top + 14], [x + 210, top + 12]].forEach(([vx, vy]) => { R(vx, vy, 26, 14, '#e9edf0'); R(vx + 4, vy + 4, 18, 8, '#5e6b75'); R(vx - 2, vy - 2, 30, 3, '#cfd6db'); });
    R(x + 145, top + 4, 12, 10, '#dfe4e8');
    // front wall with windows and a door
    R(x + 50, base - wallH, w - 50, wallH, '#e8ecef');
    R(x + 120, base - wallH + 6, 26, 10, '#7d8b96'); R(x + 260, base - wallH + 6, 30, 10, '#7d8b96'); R(x + 330, base - wallH + 5, 22, 12, '#7d8b96');
    R(x + 200, base - wallH + 3, 16, 19, '#5c4a3a');
    // satellite dishes on the lawn at the left
    [[x + 8, 30, '#f2f4f5'], [x + 52, 26, '#f2f4f5'], [x + 92, 24, '#eef0f1'], [x + 130, 22, '#e8e4da'], [x + 168, 20, '#3e4449']].forEach(([dx, r, c], i) => {
      R(dx + r - 2, base - 14, 4, 14, '#9aa3aa');
      ellipse(dx + r, base - 14 - r * 0.7, r * 0.55, r, c, -0.5 - i * 0.05);
      ctx.strokeStyle = '#b9c1c7'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(dx + r, base - 14 - r * 0.7, r * 0.55, r, -0.5 - i * 0.05, 0, Math.PI * 2); ctx.stroke();
      R(dx + r + 6, base - 18 - r * 0.7, 6, 2, '#777');
    });
    R(x, base - 10, 170, 2, '#c9ced2'); for (let i = 0; i < 18; i++) R(x + i * 10, base - 14, 1, 6, '#c9ced2');   // little fence
    // hedge along the front
    for (let i = 0; i < 20; i++) ellipse(x + 190 + i * 10, base - 4, 11, 12, i % 2 ? '#2f5d2a' : '#356b2f');
    // sign on the lawn
    R(x + 66, base + 4, 3, 14, '#4b5862'); R(x + 112, base + 4, 3, 14, '#4b5862');
    R(x + 56, base - 12, 70, 18, USU); R(x + 58, base - 10, 66, 14, '#0b3550');
    text('ACE CALL CENTER', x + 91, base + 1, '800 8px system-ui, sans-serif', '#fff');
  }

  function drawOldMain(x) {
    const base = LAWN_TOP + 2, w = 230;
    const STONE = '#c99f78', DARK = '#9e7b5c';
    R(x, base - 60, w, 60, STONE); R(x - 4, base - 64, w + 8, 6, DARK);
    for (let r = 0; r < 2; r++) for (let i = 0; i < 10; i++) { if (i === 4 || i === 5) continue; R(x + 10 + i * 22, base - 52 + r * 26, 10, 16, '#41556a'); R(x + 10 + i * 22, base - 54 + r * 26, 10, 3, '#e8d6c0'); }
    // central tower with clock and roof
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
    callcenter: { w: 380, draw: drawCallCenter },
    oldmain: { w: 230, draw: drawOldMain },
    hall: { w: 170, draw: drawBrickHall },
    library: { w: 200, draw: drawLibrary },
    spectrum: { w: 230, draw: drawSpectrum }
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
  const GULL = { name: 'a seagull', w: 34, h: 18, draw(x, y, f) {
    ellipse(x + 16, y + 10, 11, 5, '#ffffff'); ellipse(x + 27, y + 7, 5, 4, '#ffffff'); poly([[x + 31, y + 7], [x + 36, y + 8], [x + 31, y + 9]], '#f0b44d'); R(x + 28, y + 6, 2, 2, NAVY);
    poly([[x + 3, y + 9], [x + 8, y + 7], [x + 8, y + 12]], '#c9d2da');
    if (f) poly([[x + 11, y + 8], [x + 17, y - 4], [x + 21, y + 8]], '#c9d2da'); else poly([[x + 11, y + 11], [x + 17, y + 20], [x + 21, y + 11]], '#c9d2da');
  } };

  /* ---------- Game state ---------- */
  function reset() {
    speed = 6; dist = 0; t = 0; over = false;
    player = { x: 300, y: GROUND - 52, vy: 0, duck: false, onGround: true };
    obstacles = []; spawnIn = 110;
    clouds = [0, 1, 2, 3, 4].map(i => ({ x: i * 210 + 40, y: 18 + (i % 3) * 16, s: 0.7 + (i % 2) * 0.4 }));
    trees = []; for (let i = 0; i < 9; i++) trees.push({ x: i * 120 + 380 + (i % 3) * 20, kind: i % 3 });
    buildings = [{ type: 'callcenter', x: 110 }]; nextBuilding = 0;
    let bx = 110 + BLDG.callcenter.w + 90;
    while (bx < W + 300) { const type = CYCLE[nextBuilding++ % CYCLE.length]; buildings.push({ type, x: bx }); bx += BLDG[type].w + 70 + Math.random() * 60; }
  }
  function jump() {
    if (over) { reset(); return; }
    if (!started) started = true;
    if (player.onGround) { player.vy = -12.8; player.onGround = false; }
  }
  function spawn() {
    const score = Math.floor(dist / 10);
    if (score > 300 && Math.random() < 0.28) {
      const low = Math.random() < 0.55;
      obstacles.push({ kind: GULL, x: W + 10, y: low ? GROUND - 54 : GROUND - 112 });
    } else {
      const k = OBST[Math.floor(Math.random() * OBST.length)];
      obstacles.push({ kind: k, x: W + 10, y: GROUND - k.h });
    }
    spawnIn = 60 + Math.random() * 60 - Math.min(28, speed * 1.5);
  }

  function step() {
    t++;
    if (!started || over) return;
    speed = Math.min(14, 6 + dist / 1000);
    dist += speed;
    const h = player.duck && player.onGround ? 30 : 52;
    player.vy += player.duck && !player.onGround ? 1.6 : 0.65;
    player.y += player.vy;
    if (player.y >= GROUND - h) { player.y = GROUND - h; player.vy = 0; player.onGround = true; }
    if (--spawnIn <= 0) spawn();
    obstacles.forEach(o => { o.x -= speed; });
    obstacles = obstacles.filter(o => o.x > -80);
    clouds.forEach(c => { c.x -= speed * 0.06; if (c.x < -90) c.x += W + 180; });
    trees.forEach(tr => { tr.x -= speed * 0.3; if (tr.x < -60) { tr.x += 9 * 120; tr.kind = Math.floor(Math.random() * 3); } });
    buildings.forEach(b => { b.x -= speed * 0.5; });
    buildings = buildings.filter(b => b.x + BLDG[b.type].w > -40);
    const lastB = buildings[buildings.length - 1];
    const end = lastB ? lastB.x + BLDG[lastB.type].w : 0;
    if (end < W + 100) { const type = CYCLE[nextBuilding++ % CYCLE.length]; buildings.push({ type, x: end + 70 + Math.random() * 70 }); }
    // collisions, with boxes trimmed a little so it feels fair
    const ducking = player.duck && player.onGround, pw = ducking ? 40 : 24, px = player.x + (ducking ? 2 : 4);
    for (const o of obstacles) {
      if (px < o.x + o.kind.w - 5 && px + pw > o.x + 5 && player.y + 4 < o.y + o.kind.h - 2 && player.y + h - 2 > o.y + 5) {
        over = true;
        const score = Math.floor(dist / 10);
        if (score > best) { best = score; try { localStorage.setItem(BEST_KEY, String(best)); } catch (e) { /* storage blocked */ } }
        overlay.querySelector('.gameMsg').textContent = 'Call dropped by ' + o.kind.name + '! Press Space or tap to call again.';
      }
    }
  }

  function draw() {
    // sky
    const g = ctx.createLinearGradient(0, 0, 0, LAWN_TOP); g.addColorStop(0, '#5fb4ea'); g.addColorStop(1, '#cfeaf8');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, LAWN_TOP);
    clouds.forEach(c => { ellipse(c.x, c.y + 8, 26 * c.s, 9 * c.s, '#ffffffd9'); ellipse(c.x + 18 * c.s, c.y + 3, 18 * c.s, 10 * c.s, '#ffffffd9'); ellipse(c.x - 16 * c.s, c.y + 6, 14 * c.s, 7 * c.s, '#ffffffd9'); });
    // mountains: far range with snow, then foothills
    const mo = -(dist * 0.04) % 600;
    for (let k = -1; k < 3; k++) {
      const mx = mo + k * 600;
      poly([[mx, LAWN_TOP], [mx + 110, 70], [mx + 170, 104], [mx + 260, 56], [mx + 360, 112], [mx + 450, 78], [mx + 600, LAWN_TOP]], '#9db6c9');
      poly([[mx + 96, 82], [mx + 110, 70], [mx + 126, 84], [mx + 116, 88]], '#f4f8fb'); poly([[mx + 244, 68], [mx + 260, 56], [mx + 278, 70], [mx + 262, 74]], '#f4f8fb'); poly([[mx + 436, 90], [mx + 450, 78], [mx + 466, 92]], '#f4f8fb');
    }
    const fo = -(dist * 0.12) % 500;
    for (let k = -1; k < 3; k++) { const fx = fo + k * 500; poly([[fx, LAWN_TOP], [fx + 120, 150], [fx + 260, 172], [fx + 380, 140], [fx + 500, LAWN_TOP]], '#8aa585'); }
    // trees, then campus buildings, then back lawn
    R(0, LAWN_TOP, W, GROUND - LAWN_TOP, '#78ad5e');
    trees.forEach(tr => drawTree(tr.x, tr.kind));
    buildings.forEach(b => BLDG[b.type].draw(b.x));
    // lamp posts with Aggie banners, at sidewalk speed
    const lo = -(dist) % 300;
    for (let k = -1; k < 4; k++) {
      const lx = lo + k * 300 + 80;
      R(lx, GROUND - 92, 4, 86, '#2f3b45'); R(lx - 6, GROUND - 98, 16, 8, '#2f3b45'); R(lx - 3, GROUND - 92, 10, 3, '#fff6c8');
      R(lx + 4, GROUND - 82, 14, 22, USU); text('U', lx + 11, GROUND - 66, '900 12px system-ui, sans-serif', '#fff');
    }
    // sidewalk and front lawn
    R(0, GROUND - 6, W, 14, '#d6d3cc'); R(0, GROUND - 6, W, 2, '#bdb9b0');
    const so = -(dist) % 60; for (let k = -1; k < 17; k++) R(so + k * 60, GROUND - 6, 2, 14, '#bdb9b0');
    R(0, GROUND + 8, W, H - GROUND - 8, '#6fa356');
    const stripe = -(dist) % 80; for (let k = -1; k < 13; k++) R(stripe + k * 80, GROUND + 8, 40, H - GROUND - 8, '#76ab5c');
    // obstacles and the caller
    const f = Math.floor(t / 6) % 2;
    obstacles.forEach(o => o.kind.draw(o.x, o.y, f));
    const ducking = player.duck && player.onGround;
    drawCaller(player.x, player.y, ducking, player.onGround && started && !over ? f : 0, !player.onGround);
    // score
    text('Best ' + String(best).padStart(5, '0') + '    Score ' + String(Math.floor(dist / 10)).padStart(5, '0'), W - 14, 24, '800 15px system-ui, sans-serif', NAVY, 'right');
    if (!started) {
      R(W / 2 - 10, 34, 420, 62, '#ffffffe0');
      text('Your shift starts at the ACE call center!', W / 2 + 200, 60, '800 18px system-ui, sans-serif', NAVY);
      text('Press Space or tap to head out across campus.', W / 2 + 200, 84, '600 14px system-ui, sans-serif', '#33475b');
    }
    if (over) { R(W / 2 - 130, 60, 260, 46, '#ffffffe6'); text('CALL DROPPED', W / 2, 92, '900 24px system-ui, sans-serif', '#a3362b'); }
  }

  function loop(now) {
    if (!running) return;
    if (!last || now - last > 1000 / 60 - 2) { last = now; step(); draw(); }
    raf = requestAnimationFrame(loop);
  }

  /* ---------- Open / close ---------- */
  function build() {
    overlay = document.createElement('div');
    overlay.className = 'gameOverlay';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', 'Aggie Dash, a secret game');
    overlay.innerHTML = '<div class="gameBox"><div class="gameHead"><strong>🎧 Aggie Dash</strong><button type="button" class="control gameClose">Close (Esc)</button></div>' +
      '<canvas width="' + W + '" height="' + H + '"></canvas>' +
      '<p class="gameMsg"></p></div>';
    document.body.append(overlay);
    canvas = overlay.querySelector('canvas'); ctx = canvas.getContext('2d');
    overlay.querySelector('.gameClose').onclick = close;
    canvas.addEventListener('pointerdown', e => { e.preventDefault(); jump(); });
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  }
  function onKey(e) {
    if (!overlay || overlay.hidden) return;
    if (e.key === 'Escape') { close(); return; }
    if ([' ', 'ArrowUp', 'w', 'W'].includes(e.key)) { e.preventDefault(); if (e.type === 'keydown' && !e.repeat) jump(); }
    if (['ArrowDown', 's', 'S'].includes(e.key)) { e.preventDefault(); player.duck = e.type === 'keydown'; if (!started && e.type === 'keydown') started = true; }
  }
  function open() {
    if (!overlay) build();
    overlay.hidden = false; reset(); started = false;
    overlay.querySelector('.gameMsg').textContent = 'Jump: Space, ↑ or tap. Duck: ↓. Dodge what’s on the sidewalk and the seagulls!';
    running = true; last = 0; raf = requestAnimationFrame(loop);
    overlay.querySelector('.gameClose').focus();
  }
  function close() {
    running = false; cancelAnimationFrame(raf);
    if (overlay) overlay.hidden = true;
  }
  document.addEventListener('keydown', onKey);
  document.addEventListener('keyup', onKey);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && running && started && !over) { over = true; overlay.querySelector('.gameMsg').textContent = 'Paused. Press Space or tap to start a new run.'; }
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
