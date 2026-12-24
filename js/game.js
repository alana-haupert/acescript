/* Secret game: "Aggie Dash". A USU caller in a headset runs across campus.
   Open it by typing "aggie" anywhere on the page (outside a text box), or by tapping
   the "Caller Portal" text under the header title five times quickly. */
(() => {
  'use strict';
  const W = 720, H = 220, GROUND = 186;
  const BLUE = '#0f2439', USU = '#00263a', SKY = '#e8f4fb', ACCENT = '#00a0df';
  const BEST_KEY = 'aceGameBest';

  let overlay, canvas, ctx, raf = 0, running = false, over = false, started = false;
  let t = 0, speed, dist, best = +(localStorage.getItem(BEST_KEY) || 0);
  let player, obstacles, spawnIn, clouds, hills, last = 0;

  /* ---------- Drawing helpers (simple pixel art) ---------- */
  const R = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); };

  function drawCaller(x, y, ducking, frame) {
    // y is the top of the sprite; standing sprite is 44 tall, ducking is 28.
    if (ducking) {
      R(x + 4, y + 12, 30, 12, USU);              // body leaning forward
      R(x + 26, y + 2, 14, 12, '#f1c9a5');        // head
      R(x + 26, y, 14, 4, '#4a2f1d');             // hair
      R(x + 24, y + 1, 3, 9, '#222');             // headset band
      R(x + 23, y + 6, 4, 5, '#222');             // ear cup
      R(x + 27, y + 11, 9, 2, '#222');            // mic boom
      R(x + 36, y + 10, 3, 3, ACCENT);            // mic
      R(x + 10, y + 16, 8, 3, '#fff');            // "U" stripe on shirt
      const a = frame ? 0 : 6;
      R(x + 6 + a, y + 24, 6, 4, '#2b3a4a'); R(x + 20 - a, y + 24, 6, 4, '#2b3a4a');
      return;
    }
    R(x + 12, y + 2, 16, 14, '#f1c9a5');          // head
    R(x + 12, y, 16, 5, '#4a2f1d');               // hair
    R(x + 10, y + 1, 3, 10, '#222');              // headset band over the head
    R(x + 9, y + 7, 5, 6, '#222');                // ear cup
    R(x + 13, y + 13, 11, 2, '#222');             // mic boom
    R(x + 24, y + 12, 3, 3, ACCENT);              // mic
    R(x + 23, y + 6, 2, 2, '#193043');            // eye
    R(x + 8, y + 16, 24, 16, USU);                // navy shirt
    R(x + 14, y + 19, 2, 8, '#fff'); R(x + 20, y + 19, 2, 8, '#fff'); R(x + 14, y + 25, 8, 2, '#fff'); // "U"
    const swing = frame ? 4 : -4;
    R(x + 4 + (frame ? 0 : 2), y + 18, 4, 10, '#f1c9a5');   // arm
    R(x + 31 - (frame ? 2 : 0), y + 18, 4, 10, '#f1c9a5');
    R(x + 12 + swing, y + 32, 6, 12, '#2b3a4a');            // legs
    R(x + 22 - swing, y + 32, 6, 12, '#2b3a4a');
  }

  // Each landmark: w, h for collision, and a draw function at (x, top).
  const LANDMARKS = [
    { name: 'Block A', w: 30, h: 38, draw(x, y) {
      R(x, y + 34, 30, 4, '#8b7a66');
      R(x + 2, y + 6, 8, 28, USU); R(x + 20, y + 6, 8, 28, USU); R(x + 8, y, 14, 10, USU); R(x + 10, y + 18, 10, 6, USU);
      R(x + 12, y + 8, 6, 8, SKY);
    } },
    { name: 'Aggie Ice Cream', w: 18, h: 36, draw(x, y) {
      R(x + 1, y, 16, 8, '#f7d9e3'); R(x, y + 6, 18, 8, '#fff6ea'); R(x + 7, y - 3, 4, 4, '#c0392b');
      for (let i = 0; i < 8; i++) R(x + 2 + i, y + 14 + i * 3, 14 - i * 2, 3, i % 2 ? '#d39a52' : '#c4873f');
    } },
    { name: 'Old Main', w: 24, h: 58, draw(x, y) {
      R(x + 9, y, 6, 8, '#7d8a96'); R(x + 6, y + 8, 12, 6, '#7d8a96');
      R(x + 4, y + 14, 16, 44, '#c7a27a'); R(x + 8, y + 18, 8, 8, '#fff'); R(x + 11, y + 20, 2, 4, '#193043'); R(x + 12, y + 22, 3, 2, '#193043');
      R(x + 7, y + 32, 4, 8, USU); R(x + 13, y + 32, 4, 8, USU); R(x + 9, y + 46, 6, 12, '#5a3e2b');
    } },
    { name: 'Aggie Bull', w: 44, h: 28, draw(x, y) {
      R(x + 6, y + 6, 30, 14, '#3b3b3b'); R(x + 32, y + 2, 10, 10, '#3b3b3b'); R(x + 34, y, 2, 3, '#ddd'); R(x + 40, y, 2, 3, '#ddd');
      R(x + 8, y + 20, 4, 8, '#3b3b3b'); R(x + 16, y + 20, 4, 8, '#3b3b3b'); R(x + 26, y + 20, 4, 8, '#3b3b3b'); R(x + 32, y + 20, 4, 8, '#3b3b3b');
      R(x + 2, y + 8, 4, 2, '#3b3b3b'); R(x + 39, y + 6, 2, 2, '#fff');
    } }
  ];
  // The starting point: the ACE call center, where every run begins.
  function drawCallCenter(x) {
    const top = GROUND - 112;
    R(x, top + 14, 170, 98, '#a8563d');                       // brick building
    for (let r = 0; r < 12; r++) R(x, top + 18 + r * 8, 170, 1, '#97492f');   // brick lines
    R(x - 6, top + 8, 182, 8, '#6d3a28');                    // roof edge
    R(x + 24, top - 6, 122, 18, USU); R(x + 26, top - 4, 118, 14, USU);       // sign
    ctx.fillStyle = '#fff'; ctx.font = '800 10px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('ACE CALL CENTER', x + 85, top + 6);
    for (let i = 0; i < 4; i++) { R(x + 14 + i * 40, top + 26, 24, 22, '#cfe8f5'); R(x + 25 + i * 40, top + 26, 2, 22, '#fff'); }  // windows
    R(x + 14, top + 60, 24, 22, '#cfe8f5'); R(x + 132, top + 60, 24, 22, '#cfe8f5');
    R(x + 58, top + 56, 54, 8, ACCENT);                       // awning
    R(x + 66, top + 64, 38, 48, '#3d2a1e'); R(x + 84, top + 64, 2, 48, '#2a1c13');   // doors
    R(x + 80, top + 86, 2, 4, '#e0c070'); R(x + 88, top + 86, 2, 4, '#e0c070');
    R(x + 56, GROUND - 4, 58, 4, '#9aa5ae');                 // step
  }
  const GULL = { name: 'Seagull', w: 30, h: 16, draw(x, y, f) {
    R(x + 8, y + 7, 16, 6, '#fff'); R(x + 22, y + 5, 7, 6, '#fff'); R(x + 28, y + 8, 4, 2, '#f0b44d'); R(x + 25, y + 6, 2, 2, '#193043');
    R(x + 2, y + 9, 6, 3, '#c9d2da');
    if (f) { R(x + 10, y, 4, 7, '#c9d2da'); R(x + 14, y + 2, 4, 5, '#c9d2da'); } else { R(x + 10, y + 13, 4, 6, '#c9d2da'); R(x + 14, y + 13, 4, 4, '#c9d2da'); }
  } };

  /* ---------- Game state ---------- */
  function reset() {
    speed = 5; dist = 0; t = 0; over = false;
    player = { x: 66, y: GROUND - 44, vy: 0, duck: false, onGround: true };
    obstacles = []; spawnIn = 90;   // a clear stretch while leaving the call center
    clouds = [0, 1, 2, 3].map(i => ({ x: i * 200 + 60, y: 20 + (i % 2) * 22 }));
    hills = [0, 1, 2].map(i => ({ x: i * 320 }));
  }
  function jump() {
    if (over) { reset(); return; }
    if (!started) started = true;
    if (player.onGround) { player.vy = -11.2; player.onGround = false; }
  }
  function spawn() {
    const score = Math.floor(dist / 10);
    if (score > 250 && Math.random() < 0.28) {
      const low = Math.random() < 0.5;
      obstacles.push({ kind: GULL, x: W + 10, y: low ? GROUND - 40 : GROUND - 74 });
    } else {
      const k = LANDMARKS[Math.floor(Math.random() * LANDMARKS.length)];
      obstacles.push({ kind: k, x: W + 10, y: GROUND - k.h });
    }
    spawnIn = 55 + Math.random() * 60 - Math.min(25, speed * 1.5);
  }

  function step() {
    t++;
    if (!started || over) return;
    speed = Math.min(13, 5 + dist / 900);
    dist += speed;
    // Player physics
    const h = player.duck && player.onGround ? 28 : 44;
    player.vy += player.duck && !player.onGround ? 1.4 : 0.6;   // holding down drops faster
    player.y += player.vy;
    if (player.y >= GROUND - h) { player.y = GROUND - h; player.vy = 0; player.onGround = true; }
    // Obstacles
    if (--spawnIn <= 0) spawn();
    obstacles.forEach(o => { o.x -= speed; });
    obstacles = obstacles.filter(o => o.x > -60);
    clouds.forEach(c => { c.x -= speed * 0.15; if (c.x < -60) c.x += 800; });
    hills.forEach(m => { m.x -= speed * 0.3; if (m.x < -320) m.x += 960; });
    // Collisions (boxes shrunk a little to feel fair)
    const pw = player.duck && player.onGround ? 40 : 30, px = player.x + (player.duck && player.onGround ? 2 : 6);
    for (const o of obstacles) {
      if (px + 4 < o.x + o.kind.w - 4 && px + pw - 4 > o.x + 4 && player.y + 4 < o.y + o.kind.h - 2 && player.y + h - 2 > o.y + 4) {
        over = true;
        const score = Math.floor(dist / 10);
        if (score > best) { best = score; try { localStorage.setItem(BEST_KEY, String(best)); } catch (e) { /* blocked */ } }
        overlay.querySelector('.gameMsg').textContent = 'Call dropped by ' + o.kind.name + '! Press Space or tap to call again.';
      }
    }
  }

  function draw() {
    R(0, 0, W, H, SKY);
    // Wellsville-style mountains in the back
    hills.forEach(m => {
      ctx.fillStyle = '#b9d3e3';
      ctx.beginPath(); ctx.moveTo(m.x, GROUND); ctx.lineTo(m.x + 90, 70); ctx.lineTo(m.x + 150, 110); ctx.lineTo(m.x + 220, 60); ctx.lineTo(m.x + 320, GROUND); ctx.fill();
      R(m.x + 82, 74, 16, 6, '#fff'); R(m.x + 212, 64, 16, 6, '#fff');
    });
    clouds.forEach(c => { R(c.x, c.y, 40, 8, '#fff'); R(c.x + 10, c.y - 6, 20, 8, '#fff'); });
    R(0, GROUND, W, 2, '#5b6f80'); R(0, GROUND + 2, W, H - GROUND - 2, '#7fb069');
    for (let i = 0; i < 24; i++) R(((i * 37 - dist * 1) % W + W) % W, GROUND + 8 + (i % 3) * 7, 6, 2, '#6a9a58');
    const f = Math.floor(t / 6) % 2;
    const cx = 2 - dist;
    if (cx > -200) drawCallCenter(cx);
    obstacles.forEach(o => o.kind.draw(o.x, o.y, f));
    const ducking = player.duck && player.onGround;
    drawCaller(player.x, player.y, ducking, player.onGround && started && !over ? f : 1);
    // Score
    ctx.fillStyle = BLUE; ctx.font = '700 14px system-ui, sans-serif'; ctx.textAlign = 'right';
    ctx.fillText('Best ' + String(best).padStart(5, '0') + '   Score ' + String(Math.floor(dist / 10)).padStart(5, '0'), W - 12, 22);
    ctx.textAlign = 'center';
    if (!started) { ctx.font = '700 18px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.fillText('Your shift starts at the ACE call center.', 200, 92); ctx.font = '600 15px system-ui, sans-serif'; ctx.fillText('Press Space or tap to head out!', 200, 116); }
    if (over) { ctx.font = '800 22px system-ui, sans-serif'; ctx.fillText('CALL DROPPED', W / 2, 88); }
  }

  function loop(now) {
    if (!running) return;
    if (now - last > 1000 / 60 - 2 || !last) { last = now; step(); draw(); }
    raf = requestAnimationFrame(loop);
  }

  /* ---------- Open / close ---------- */
  function build() {
    overlay = document.createElement('div');
    overlay.className = 'gameOverlay';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', 'Aggie Dash, a secret game');
    overlay.innerHTML = '<div class="gameBox"><div class="gameHead"><strong>🎧 Aggie Dash</strong><button type="button" class="control gameClose">Close (Esc)</button></div>' +
      '<canvas width="' + W + '" height="' + H + '"></canvas>' +
      '<p class="gameMsg">Jump: Space, ↑ or tap. Duck: ↓. Dodge the campus landmarks and the seagulls!</p></div>';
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
    overlay.querySelector('.gameMsg').textContent = 'Jump: Space, ↑ or tap. Duck: ↓. Dodge the campus landmarks and the seagulls!';
    running = true; last = 0; raf = requestAnimationFrame(loop);
    overlay.querySelector('.gameClose').focus();
  }
  function close() {
    running = false; cancelAnimationFrame(raf);
    if (overlay) overlay.hidden = true;
  }
  document.addEventListener('keydown', onKey);
  document.addEventListener('keyup', onKey);
  document.addEventListener('visibilitychange', () => { if (document.hidden && running && started && !over) { over = true; overlay.querySelector('.gameMsg').textContent = 'Paused. Press Space or tap to start a new run.'; } });

  /* ---------- Secret ways in ---------- */
  let typed = '';
  document.addEventListener('keydown', e => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
    if (overlay && !overlay.hidden) return;
    if (e.key.length !== 1) return;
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
