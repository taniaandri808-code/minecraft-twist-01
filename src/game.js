/* AETHER — game loop, input, saves, and a small automation API. */
(function () {
  'use strict';

  var SAVE_KEY = 'aether.save.v1';
  var DAY = 300;           // seconds per full day/night cycle
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d', { alpha: false });
  var titleEl = document.getElementById('title');
  var pauseEl = document.getElementById('pause');
  var playBtn = document.getElementById('playBtn');
  var continueBtn = document.getElementById('continueBtn');

  var G = {
    mode: 'title',
    time: 0.33,
    dayCount: 1,
    clock: 0,
    hotbar: [1, 3, 11, 6, 7, 4, 8, 10, 9],
    sel: 0,
    target: null,
    particles: [],
    msg: null,
    hints: 0,
    flash: 0,
    paused: false,
    dpr: 1,
    W: 0,
    H: 0
  };
  G.player = Player.P;

  var keys = {};
  var mouseLeft = false, mouseRight = false;
  var leftTimer = 0, rightTimer = 0;
  var dragging = false, lastMX = 0, lastMY = 0;
  var hadLock = false;
  var titleAngle = 0.8;
  var saveTimer = 0;
  var last = performance.now();

  // ------------------------------------------------------------------ setup
  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    G.dpr = dpr;
    G.W = window.innerWidth;
    G.H = window.innerHeight;
    canvas.width = Math.max(1, Math.round(G.W * dpr));
    canvas.height = Math.max(1, Math.round(G.H * dpr));
    canvas.style.width = G.W + 'px';
    canvas.style.height = G.H + 'px';
  }
  window.addEventListener('resize', resize);

  function newWorld(seed) {
    World.generate(seed);
    var sp = World.findSpawn();
    Player.P.x = sp.x;
    Player.P.y = sp.height + 1;
    Player.P.z = sp.z;
    Player.P.vx = Player.P.vy = Player.P.vz = 0;
    Player.P.grav = 1;
    Player.P.roll = 0;
    Player.P.fly = false;
    var dx = World.lake.x - sp.x, dz = World.lake.z - sp.z;
    Player.P.yaw = Math.atan2(-dx, -dz);
    Player.P.pitch = -0.08;
    Player.unstick();
  }

  function boot() {
    resize();
    var save = loadSave();
    if (save) {
      continueBtn.style.display = '';
    }
    newWorld(1337);
    loop(performance.now());
    window.__AETHER_READY = true;
  }

  // ------------------------------------------------------------------ save
  function loadSave() {
    try {
      var raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      var d = JSON.parse(raw);
      if (!d || typeof d.seed !== 'number') return null;
      return d;
    } catch (e) { return null; }
  }

  function save() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        seed: World.getSeed(),
        edits: World.getEdits(),
        player: {
          x: G.player.x, y: G.player.y, z: G.player.z,
          yaw: G.player.yaw, pitch: G.player.pitch,
          grav: G.player.grav, fly: G.player.fly
        },
        time: G.time, dayCount: G.dayCount,
        hotbar: G.hotbar, sel: G.sel
      }));
    } catch (e) { /* storage may be unavailable (file://) */ }
  }

  function continueGame() {
    var d = loadSave();
    if (!d) { startPlay(); return; }
    World.generate(d.seed);
    World.applyEdits(d.edits);
    var p = d.player || {};
    G.player.x = p.x != null ? p.x : 48.5;
    G.player.y = p.y != null ? p.y : 40;
    G.player.z = p.z != null ? p.z : 48.5;
    G.player.yaw = p.yaw || 0.9;
    G.player.pitch = p.pitch || -0.1;
    G.player.grav = p.grav || 1;
    G.player.roll = G.player.grav > 0 ? 0 : Math.PI;
    G.player.fly = !!p.fly;
    G.time = d.time != null ? d.time : 0.33;
    G.dayCount = d.dayCount || 1;
    if (d.hotbar) G.hotbar = d.hotbar;
    G.sel = d.sel || 0;
    Player.P.vx = Player.P.vy = Player.P.vz = 0;
    Player.unstick();
    startPlay();
  }

  function startPlay() {
    G.mode = 'play';
    G.hints = 1;
    titleEl.classList.add('hidden');
    setTimeout(function () { titleEl.style.display = 'none'; }, 800);
    toast('WELCOME TO AETHER  ·  G FLIPS GRAVITY');
    save();
  }

  function toast(text) {
    G.msg = { text: text, t: 2.6 };
  }

  // ------------------------------------------------------------------ input
  function requestLock() {
    if (G.mode !== 'play') return;
    if (document.pointerLockElement === canvas) return;
    try {
      var r = canvas.requestPointerLock();
      if (r && r.catch) r.catch(function () {});
    } catch (e) { /* ignore */ }
  }

  document.addEventListener('pointerlockchange', function () {
    if (document.pointerLockElement === canvas) {
      hadLock = true;
      G.paused = false;
      pauseEl.classList.remove('show');
    } else if (hadLock && G.mode === 'play') {
      G.paused = true;
      pauseEl.classList.add('show');
    }
  });

  window.addEventListener('keydown', function (e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    keys[e.code] = true;
    if (G.mode !== 'play') return;
    if (e.code === 'KeyG' && !e.repeat) {
      Player.flip();
      G.flash = 1;
      toast(Player.P.grav < 0 ? 'GRAVITY INVERTED' : 'GRAVITY RESTORED');
      spawnFlipSparks();
      saveTimer = 4;
    }
    if (e.code === 'KeyF' && !e.repeat) {
      Player.P.fly = !Player.P.fly;
      Player.P.vy = 0;
      toast(Player.P.fly ? 'FLIGHT ENGAGED' : 'FLIGHT DISENGAGED');
    }
    if (e.code === 'KeyR' && !e.repeat) {
      G.player.grav = 1; G.player.roll = 0; Player.unstick();
    }
    if (e.code.indexOf('Digit') === 0) {
      var n = parseInt(e.code.slice(5), 10);
      if (n >= 1 && n <= 9) G.sel = n - 1;
    }
    if (e.code === 'Space' || e.code.indexOf('Arrow') === 0) e.preventDefault();
  });

  window.addEventListener('keyup', function (e) {
    keys[e.code] = false;
  });

  canvas.addEventListener('mousedown', function (e) {
    if (G.mode !== 'play') return;
    if (e.button === 0) {
      mouseLeft = true; leftTimer = 0;
      requestLock();
      doBreak();
      dragging = true; lastMX = e.clientX; lastMY = e.clientY;
    } else if (e.button === 2) {
      mouseRight = true; rightTimer = 0;
      doPlace();
    } else if (e.button === 1) {
      pickBlock();
      e.preventDefault();
    }
  });
  window.addEventListener('mouseup', function (e) {
    if (e.button === 0) { mouseLeft = false; dragging = false; }
    if (e.button === 2) mouseRight = false;
  });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  window.addEventListener('mousemove', function (e) {
    if (G.mode !== 'play' || G.paused) return;
    if (document.pointerLockElement === canvas) {
      look(e.movementX, e.movementY);
    } else if (dragging) {
      look(e.clientX - lastMX, e.clientY - lastMY);
      lastMX = e.clientX; lastMY = e.clientY;
    }
  });

  function look(dx, dy) {
    var sens = 0.0022;
    G.player.yaw -= dx * sens;
    G.player.pitch -= dy * sens;
    G.player.pitch = U.clamp(G.player.pitch, -1.52, 1.52);
  }

  window.addEventListener('wheel', function (e) {
    if (G.mode !== 'play') return;
    var dir = e.deltaY > 0 ? 1 : -1;
    G.sel = (G.sel + dir + G.hotbar.length) % G.hotbar.length;
  }, { passive: true });

  pauseEl.addEventListener('click', function () {
    pauseEl.classList.remove('show');
    G.paused = false;
    requestLock();
  });

  playBtn.addEventListener('click', function () {
    localStorage.removeItem(SAVE_KEY);
    newWorld(1337);
    startPlay();
    requestLock();
  });

  continueBtn.addEventListener('click', function () {
    continueGame();
    requestLock();
  });

  // ------------------------------------------------------------------ actions
  function cellHitsPlayer(x, y, z) {
    var p = G.player;
    var y0 = p.grav > 0 ? p.y : p.y - 1.8;
    var pminx = p.x - 0.32, pmaxx = p.x + 0.32;
    var pminz = p.z - 0.32, pmaxz = p.z + 0.32;
    var pminy = y0 + 0.001, pmaxy = y0 + 1.799;
    return !(x + 1 <= pminx || x >= pmaxx || y + 1 <= pminy || y >= pmaxy || z + 1 <= pminz || z >= pmaxz);
  }

  function doBreak() {
    var hit = Player.raycast(6.5);
    if (!hit) return;
    var t = World.get(hit.x, hit.y, hit.z);
    if (!t) return;
    World.setBlock(hit.x, hit.y, hit.z, 0, true);
    spawnBreakParticles(hit.x, hit.y, hit.z, t);
    saveTimer = 6;
  }

  function doPlace() {
    var hit = Player.raycast(6.5);
    if (!hit) return;
    var x = hit.x + hit.nx, y = hit.y + hit.ny, z = hit.z + hit.nz;
    if (x < 0 || y < 0 || z < 0 || x >= World.SX || y >= World.SY || z >= World.SZ) return;
    var cur = World.get(x, y, z);
    if (cur !== 0 && cur !== World.WATER) return;
    if (cellHitsPlayer(x, y, z)) return;
    World.setBlock(x, y, z, G.hotbar[G.sel], true);
    saveTimer = 6;
  }

  function pickBlock() {
    var hit = Player.raycast(6.5);
    if (!hit) return;
    var idx = G.hotbar.indexOf(hit.type);
    if (idx >= 0) G.sel = idx;
    else { G.hotbar[G.sel] = hit.type; }
  }

  function spawnBreakParticles(x, y, z, type) {
    var def = World.BLOCKS[type] || World.BLOCKS[3];
    var col = def.side;
    var grav = G.player.grav;
    for (var i = 0; i < 14; i++) {
      G.particles.push({
        x: x + 0.2 + Math.random() * 0.6,
        y: y + 0.2 + Math.random() * 0.6,
        z: z + 0.2 + Math.random() * 0.6,
        vx: (Math.random() - 0.5) * 3.4,
        vy: Math.random() * 2.6 * grav + 0.6 * grav,
        vz: (Math.random() - 0.5) * 3.4,
        life: 0.7 + Math.random() * 0.5,
        maxLife: 1.2,
        size: 0.09 + Math.random() * 0.08,
        col: [col[0] * (0.8 + Math.random() * 0.4), col[1] * (0.8 + Math.random() * 0.4), col[2] * (0.8 + Math.random() * 0.4)],
        g: grav
      });
    }
  }

  function spawnFlipSparks() {
    var p = G.player;
    var col = [150, 235, 255];
    for (var i = 0; i < 34; i++) {
      var a = Math.random() * 6.2832;
      var sp = 2 + Math.random() * 5;
      G.particles.push({
        x: p.x + Math.cos(a) * 0.9,
        y: p.y + 0.9 + (Math.random() - 0.5) * 1.2,
        z: p.z + Math.sin(a) * 0.9,
        vx: Math.cos(a) * sp,
        vy: (Math.random() - 0.5) * 2,
        vz: Math.sin(a) * sp,
        life: 0.5 + Math.random() * 0.5,
        maxLife: 1,
        size: 0.08 + Math.random() * 0.1,
        col: col,
        g: 0
      });
    }
  }

  function updateParticles(dt) {
    for (var i = G.particles.length - 1; i >= 0; i--) {
      var p = G.particles[i];
      p.life -= dt;
      if (p.life <= 0) { G.particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 11 * (p.g || 1) * dt;
      p.vx *= 0.985; p.vz *= 0.985;
      if (World.isOpaque(World.get(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)))) {
        p.vy *= -0.2; p.vx *= 0.4; p.vz *= 0.4;
      }
    }
  }

  // ------------------------------------------------------------------ cameras
  function playCamera() {
    var p = G.player;
    return {
      x: p.x,
      y: p.y + 1.62 * p.grav + p.bob * p.grav,
      z: p.z,
      yaw: p.yaw,
      pitch: p.pitch,
      roll: p.roll
    };
  }

  function titleCamera() {
    var a = titleAngle;
    var ex = World.SX / 2 + Math.cos(a) * 66;
    var ez = World.SZ / 2 + Math.sin(a) * 66;
    var ey = 40 + Math.sin(a * 0.7) * 5;
    var tx = World.SX / 2, ty = 27, tz = World.SZ / 2;
    var dx = tx - ex, dy = ty - ey, dz = tz - ez;
    var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    return {
      x: ex, y: ey, z: ez,
      yaw: Math.atan2(-dx, -dz),
      pitch: Math.asin(dy / len),
      roll: 0,
      fov: 62 * Math.PI / 180
    };
  }

  // ------------------------------------------------------------------ loop
  function loop(now) {
    requestAnimationFrame(loop);
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!isFinite(dt) || dt < 0) dt = 0.016;
    G.clock += dt;

    if (G.mode === 'title') {
      titleAngle += dt * 0.035;
      G.time = 0.33 + Math.sin(G.clock * 0.03) * 0.006;
    } else if (!G.paused) {
      var speed = keys.KeyT ? 45 : 1;
      G.time += dt / DAY * speed;
      if (G.time >= 1) { G.time -= 1; G.dayCount++; }
      var input = {
        fwd: !!(keys.KeyW || keys.ArrowUp),
        back: !!(keys.KeyS || keys.ArrowDown),
        left: !!(keys.KeyA || keys.ArrowLeft),
        right: !!(keys.KeyD || keys.ArrowRight),
        jump: !!keys.Space,
        descend: !!(keys.ShiftLeft || keys.ControlLeft),
        sprint: !!(keys.ShiftLeft && !Player.P.fly)
      };
      Player.update(dt, input);
      updateParticles(dt);
      G.target = Player.raycast(6.5);
      if (G.hints > 0) G.hints -= dt * 0.14;
      if (G.msg) { G.msg.t -= dt; if (G.msg.t <= 0) G.msg = null; }
      if (G.flash > 0) G.flash = Math.max(0, G.flash - dt * 2.2);
      if (mouseLeft) {
        leftTimer -= dt;
        if (leftTimer <= 0) { doBreak(); leftTimer = 0.2; }
      }
      if (mouseRight) {
        rightTimer -= dt;
        if (rightTimer <= 0) { doPlace(); rightTimer = 0.2; }
      }
      saveTimer -= dt;
      if (saveTimer <= 0) { save(); saveTimer = 20; }
    }

    var cam = G.mode === 'title' ? titleCamera() : playCamera();
    ctx.setTransform(G.dpr, 0, 0, G.dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    Renderer.render(G, ctx, G.W, G.H, cam, dt);
    if (G.mode === 'play') HUD.render(ctx, G.W, G.H, G);
  }

  window.addEventListener('beforeunload', function () { if (G.mode === 'play') save(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && G.mode === 'play') save();
  });

  // ------------------------------------------------------------------ API
  window.AETHER = {
    G: G,
    world: World,
    player: Player,
    start: function () { newWorld(1337); startPlay(); },
    continueGame: continueGame,
    play: function () { startPlay(); },
    setTime: function (t, day) { G.time = t; if (day) G.dayCount = day; },
    teleport: function (x, y, z) { Player.teleport(x, y, z); },
    look: function (yaw, pitch) { G.player.yaw = yaw; G.player.pitch = pitch; },
    flip: function () { Player.flip(); G.flash = 1; },
    setFly: function (b) { G.player.fly = !!b; },
    setHotbar: function (i) { G.sel = U.clamp(i, 0, 8); },
    place: function (x, y, z, t) { World.setBlock(x, y, z, t); },
    remove: function (x, y, z) { World.setBlock(x, y, z, 0); },
    toast: toast,
    hideHints: function () { G.hints = 0; },
    save: save,
    stats: function () { return { time: G.time, mode: G.mode, grav: G.player.grav, pos: [G.player.x, G.player.y, G.player.z] }; }
  };

  boot();
})();
