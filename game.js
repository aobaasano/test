(() => {
  let VIEW_W = 480;
  const VIEW_H = 272;
  const TILE = 16;
  const STEP = 1000 / 60;
  const GRAVITY = 0.28;
  const MAX_FALL = 6.6;
  const MOVE_SPEED = 1.9;
  const JUMP_V = -8.05;
  const BEST_KEY = "jungle-assault-best";

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;

  const hud = document.getElementById("hud");
  const touch = document.getElementById("touch");
  const overlay = document.getElementById("overlay");
  const pauseScreen = document.getElementById("pause-screen");
  const endScreen = document.getElementById("end-screen");
  const rotateHint = document.getElementById("rotate-hint");
  const hudLives = document.getElementById("hud-lives");
  const hudHp = document.getElementById("hud-hp");
  const hudWeapon = document.getElementById("hud-weapon");
  const hudScore = document.getElementById("hud-score");
  const bestScoreEl = document.getElementById("best-score");
  const endTitle = document.getElementById("end-title");
  const endText = document.getElementById("end-text");
  const endScore = document.getElementById("end-score");
  const stickZone = document.getElementById("stick-zone");
  const stickBase = document.getElementById("stick-base");
  const stickKnob = document.getElementById("stick-knob");
  const btnJump = document.getElementById("btn-jump");
  const btnFire = document.getElementById("btn-fire");
  const btnMute = document.getElementById("btn-mute");

  const keys = Object.create(null);
  const touchState = {
    stickId: null,
    stickX: 0,
    stickY: 0,
    jump: false,
    fire: false,
    jumpPressed: false,
  };

  const audio = {
    ctx: null,
    muted: false,
    musicTimer: 0,
    unlock() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume();
    },
    tone(freq, dur, type, vol, slide) {
      if (this.muted || !this.ctx) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type || "square";
      osc.frequency.setValueAtTime(freq, t);
      if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slide), t + dur);
      gain.gain.setValueAtTime(vol || 0.05, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    },
    shoot() { this.tone(620, 0.06, "square", 0.03, 280); },
    jump() { this.tone(240, 0.1, "triangle", 0.04, 420); },
    hit() { this.tone(140, 0.16, "sawtooth", 0.05, 60); },
    boom() { this.tone(90, 0.22, "sawtooth", 0.06, 40); },
    pickup() { this.tone(520, 0.08, "square", 0.04, 880); this.tone(780, 0.12, "square", 0.03); },
    win() { this.tone(392, 0.12, "square", 0.05); this.tone(523, 0.18, "square", 0.05); },
    tickMusic(playing) {
      if (!playing || this.muted || !this.ctx) return;
      this.musicTimer -= 1;
      if (this.musicTimer > 0) return;
      this.musicTimer = 18;
      const notes = [196, 233, 262, 233, 196, 175, 196, 147];
      const n = notes[Math.floor(performance.now() / 280) % notes.length];
      this.tone(n, 0.12, "triangle", 0.018);
    },
  };

  const WEAPONS = {
    rifle: { name: "步枪", rate: 11, speed: 5.4 },
    machine: { name: "机枪", rate: 5, speed: 5.8 },
    spread: { name: "散弹", rate: 14, speed: 4.8 },
    laser: { name: "激光", rate: 8, speed: 7.2 },
  };

  let state = "title";
  let acc = 0;
  let lastTs = 0;
  let camX = 0;
  let shake = 0;
  let score = 0;
  let best = Number(localStorage.getItem(BEST_KEY) || 0);
  let lives = 3;
  let checkpointX = 48;
  let pausedFrom = "play";
  let rotateDismissed = false;
  let frames = 0;
  let bossLock = false;
  let victoryTimer = 0;

  let map = [];
  let cols = 0;
  let rows = 0;
  let levelW = 0;
  let player = null;
  let bullets = [];
  let enemies = [];
  let pickups = [];
  let particles = [];
  let capsules = [];
  let spawners = [];
  let boss = null;

  bestScoreEl.textContent = String(best);

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function aabb(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function tileAt(tx, ty) {
    if (ty < 0) return 0;
    if (tx < 0 || tx >= cols || ty >= rows) return 1;
    return map[ty][tx];
  }

  function isSolid(t) {
    return t === 1 || t === 4 || t === 5;
  }

  function isPlatform(t) {
    return t === 2;
  }

  function isWater(t) {
    return t === 3;
  }

  function rectHitsSolid(x, y, w, h) {
    const x0 = Math.floor(x / TILE);
    const y0 = Math.floor(y / TILE);
    const x1 = Math.floor((x + w - 0.01) / TILE);
    const y1 = Math.floor((y + h - 0.01) / TILE);
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (isSolid(tileAt(tx, ty))) return true;
      }
    }
    return false;
  }

  function groundBelow(x, y, w, prevBottom, drop) {
    const feet = y;
    const x0 = Math.floor(x / TILE);
    const x1 = Math.floor((x + w - 0.01) / TILE);
    const ty = Math.floor(feet / TILE);
    for (let tx = x0; tx <= x1; tx++) {
      const t = tileAt(tx, ty);
      if (isSolid(t)) return ty * TILE;
      if (!drop && isPlatform(t)) {
        const top = ty * TILE;
        if (prevBottom <= top + 1.5) return top;
      }
    }
    return null;
  }

  function inWater(ent) {
    const tx = Math.floor((ent.x + ent.w / 2) / TILE);
    const ty = Math.floor((ent.y + ent.h - 2) / TILE);
    return isWater(tileAt(tx, ty));
  }

  function buildLevel() {
    cols = 240;
    rows = 17;
    map = Array.from({ length: rows }, () => Array(cols).fill(0));
    const ground = (x0, x1, top = 15) => {
      for (let x = x0; x <= x1; x++) {
        for (let y = top; y < rows; y++) map[y][x] = 1;
        if (top > 0) map[top - 1][x] = map[top - 1][x] || 0;
      }
    };
    const fillWater = (x0, x1) => {
      for (let x = x0; x <= x1; x++) {
        map[15][x] = 0;
        map[16][x] = 3;
      }
    };
    const plat = (x0, x1, y) => {
      for (let x = x0; x <= x1; x++) map[y][x] = 2;
    };
    const crate = (x, y) => { map[y][x] = 5; };
    const wall = (x, y0, y1) => {
      for (let y = y0; y <= y1; y++) map[y][x] = 1;
    };

    ground(0, 40);
    fillWater(41, 44);
    ground(45, 62);
    plat(48, 53, 12);
    plat(55, 60, 10);
    crate(50, 14);
    crate(51, 14);

    ground(63, 70, 14);
    plat(64, 69, 11);
    fillWater(71, 75);
    ground(76, 98);
    plat(80, 86, 12);
    plat(88, 94, 10);
    crate(90, 14);
    wall(97, 11, 14);

    ground(99, 118, 15);
    plat(102, 108, 12);
    plat(110, 116, 9);
    fillWater(119, 123);
    ground(124, 148);
    plat(128, 134, 11);
    plat(136, 143, 10);
    plat(138, 142, 8);
    crate(140, 14);
    crate(141, 14);

    ground(149, 168, 14);
    plat(152, 158, 11);
    plat(160, 166, 9);
    fillWater(169, 173);
    ground(174, 198);
    plat(178, 184, 12);
    plat(186, 193, 10);
    wall(196, 10, 14);

    ground(199, 239);
    plat(204, 210, 12);
    plat(214, 222, 10);
    plat(226, 234, 10);
    plat(228, 233, 8);
    wall(239, 0, 16);

    spawners = [
      { x: 760, type: "soldier" },
      { x: 980, type: "runner" },
      { x: 1180, type: "soldier" },
      { x: 1280, type: "turret" },
      { x: 1460, type: "flyer" },
      { x: 1620, type: "soldier" },
      { x: 1780, type: "runner" },
      { x: 1980, type: "soldier" },
      { x: 2140, type: "turret" },
      { x: 2320, type: "flyer" },
      { x: 2480, type: "soldier" },
      { x: 2620, type: "runner" },
      { x: 2860, type: "turret" },
      { x: 3080, type: "soldier" },
      { x: 3260, type: "flyer" },
    ];

    capsules = [
      { x: 360, y: 214, baseY: 214, kind: "spread", used: false },
      { x: 980, y: 198, baseY: 198, kind: "machine", used: false },
      { x: 1460, y: 214, baseY: 214, kind: "laser", used: false },
      { x: 2060, y: 214, baseY: 214, kind: "heal", used: false },
      { x: 2500, y: 214, baseY: 214, kind: "spread", used: false },
    ];

    levelW = cols * TILE;
  }

  function makePlayer(x, y) {
    return {
      x, y, w: 14, h: 26,
      vx: 0, vy: 0,
      facing: 1,
      onGround: false,
      coyote: 0,
      jumpBuf: 0,
      dropTimer: 0,
      prone: false,
      hp: 3,
      invuln: 150,
      weapon: "rifle",
      cooldown: 0,
      dead: false,
      deadTimer: 0,
      anim: 0,
    };
  }

  function playerBox() {
    if (player.prone && player.onGround) {
      return { x: player.x - 2, y: player.y + 14, w: 18, h: 12 };
    }
    return { x: player.x, y: player.y, w: player.w, h: player.h };
  }

  function resetRun(keepScore) {
    buildLevel();
    if (!keepScore) {
      score = 0;
      lives = 3;
    }
    checkpointX = 150;
    camX = 0;
    shake = 0;
    bossLock = false;
    victoryTimer = 0;
    bullets = [];
    enemies = [];
    pickups = [];
    particles = [];
    boss = null;
    spawners.forEach((s) => { s.spawned = false; });
    capsules.forEach((c) => { c.used = false; c.alive = false; });
    player = makePlayer(150, 15 * TILE - 26);
    player.invuln = 150;
    updateHud();
  }

  function spawnEnemy(sp) {
    const groundY = findGroundY(sp.x);
    if (sp.type === "soldier") {
      enemies.push({
        type: "soldier", x: sp.x, y: groundY - 24, w: 14, h: 24,
        vx: -0.45, vy: 0, hp: 2, facing: -1, cooldown: 80 + Math.random() * 30,
        onGround: true, dead: false,
      });
    } else if (sp.type === "runner") {
      enemies.push({
        type: "runner", x: sp.x, y: groundY - 22, w: 14, h: 22,
        vx: -1.35, vy: 0, hp: 1, facing: -1, cooldown: 0,
        onGround: true, dead: false,
      });
    } else if (sp.type === "turret") {
      enemies.push({
        type: "turret", x: sp.x, y: groundY - 16, w: 18, h: 16,
        vx: 0, vy: 0, hp: 4, facing: -1, cooldown: 80, dead: false,
      });
    } else if (sp.type === "flyer") {
      enemies.push({
        type: "flyer", x: sp.x, y: 70 + Math.random() * 24, w: 20, h: 14,
        vx: -1.1, vy: 0, hp: 2, facing: -1, cooldown: 100, baseY: 78, t: Math.random() * 20, dead: false,
      });
    }
  }

  function findGroundY(x) {
    const tx = clamp(Math.floor(x / TILE), 0, cols - 1);
    for (let y = 0; y < rows; y++) {
      if (isSolid(map[y][tx]) || isPlatform(map[y][tx])) return y * TILE;
    }
    return 15 * TILE;
  }

  function safeSpawnX(x) {
    const start = clamp(Math.floor(x / TILE), 1, cols - 2);
    for (let d = 0; d < 16; d++) {
      for (const tx of [start - d, start + d]) {
        if (tx < 1 || tx >= cols - 1) continue;
        if (isWater(map[15][tx]) || isWater(map[16][tx])) continue;
        const groundY = findGroundY(tx * TILE + 8);
        const tile = tileAt(tx, Math.floor((groundY + 1) / TILE));
        if (isSolid(tile) || isPlatform(tile)) return tx * TILE + 2;
      }
    }
    return 150;
  }

  function spawnBoss() {
    boss = {
      type: "boss",
      x: levelW - 108,
      y: 15 * TILE - 56,
      w: 72,
      h: 56,
      hp: 36,
      maxHp: 36,
      vx: -0.35,
      cooldown: 40,
      phase: 1,
      t: 0,
      dead: false,
      flash: 0,
    };
    enemies.push(boss);
    bossLock = true;
    camX = Math.max(camX, levelW - VIEW_W);
    if (player.x > boss.x - 48) player.x = boss.x - 48;
  }

  function addScore(n) {
    score += n;
    if (score > best) {
      best = score;
      localStorage.setItem(BEST_KEY, String(best));
      bestScoreEl.textContent = String(best);
    }
    updateHud();
  }

  function burst(x, y, color, n, spd) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = (spd || 1.6) * (0.4 + Math.random());
      particles.push({
        x, y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - 0.6,
        life: 18 + Math.random() * 16,
        color,
        size: 1 + Math.random() * 2,
      });
    }
  }

  function firePlayer() {
    if (player.cooldown > 0 || player.dead) return;
    const box = playerBox();
    const input = readInput();
    let ax = 0;
    let ay = 0;
    if (input.left) ax -= 1;
    if (input.right) ax += 1;
    if (input.up) ay -= 1;
    if (input.down && !(player.prone && player.onGround)) ay += 1;
    if (player.prone && player.onGround) {
      ax = player.facing;
      ay = 0;
    }
    if (ax === 0 && ay === 0) ax = player.facing;
    const len = Math.hypot(ax, ay) || 1;
    ax /= len;
    ay /= len;
    const muzzleX = box.x + box.w / 2 + ax * 10;
    const muzzleY = box.y + (player.prone ? 6 : 8) + ay * 8;
    const wpn = WEAPONS[player.weapon];
    const shots = [];
    if (player.weapon === "spread") {
      for (let i = -2; i <= 2; i++) {
        const ang = Math.atan2(ay, ax) + i * 0.18;
        shots.push([Math.cos(ang), Math.sin(ang)]);
      }
    } else {
      shots.push([ax, ay]);
    }
    shots.forEach(([dx, dy]) => {
      bullets.push({
        x: muzzleX, y: muzzleY, w: player.weapon === "laser" ? 10 : 4, h: player.weapon === "laser" ? 3 : 4,
        vx: dx * wpn.speed, vy: dy * wpn.speed,
        from: "player",
        dmg: player.weapon === "laser" ? 2 : 1,
        pierce: player.weapon === "laser",
        hitIds: [],
        life: 70,
        color: player.weapon === "laser" ? "#7af0ff" : player.weapon === "spread" ? "#ffb347" : "#ffe56a",
      });
    });
    player.cooldown = wpn.rate;
    audio.shoot();
  }

  function fireEnemy(e, speed) {
    const px = player.x + player.w / 2;
    const py = player.y + player.h / 2;
    const ex = e.x + e.w / 2;
    const ey = e.y + e.h / 2;
    let dx = px - ex;
    let dy = py - ey;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    bullets.push({
      x: ex, y: ey, w: 4, h: 4,
      vx: dx * (speed || 2.4),
      vy: dy * (speed || 2.4),
      from: "enemy",
      dmg: 1,
      life: 120,
      color: "#ff6b6b",
    });
  }

  function hurtPlayer() {
    if (player.dead || player.invuln > 0) return;
    player.hp -= 1;
    player.invuln = 100;
    shake = 10;
    audio.hit();
    burst(player.x + 6, player.y + 10, "#ffd27a", 10, 2);
    if (navigator.vibrate) navigator.vibrate(40);
    if (player.hp <= 0) killPlayer();
    updateHud();
  }

  function killPlayer() {
    if (player.dead) return;
    player.dead = true;
    player.deadTimer = 42;
    player.hp = 0;
    burst(player.x + 6, player.y + 10, "#ff8844", 18, 2.4);
    audio.boom();
    updateHud();
  }

  function respawnOrEnd() {
    lives -= 1;
    if (lives <= 0) {
      endGame(false);
      return;
    }
    checkpointX = safeSpawnX(checkpointX);
    player = makePlayer(checkpointX, findGroundY(checkpointX) - 26);
    player.invuln = 120;
    camX = clamp(player.x - VIEW_W * 0.38, 0, levelW - VIEW_W);
    bossLock = false;
    bullets = bullets.filter((b) => b.from === "player");
    updateHud();
  }

  function endGame(won) {
    state = won ? "win" : "over";
    hud.classList.add("hidden");
    touch.classList.add("hidden");
    endScreen.classList.remove("hidden");
    updateRotateHint();
    endTitle.textContent = won ? "丛林肃清" : "作战失败";
    endText.textContent = won
      ? "敌方机甲已被摧毁，防线暂时安全。"
      : "突击队员倒下了，重新集结后再试一次。";
    endScore.textContent = String(score);
    if (won) audio.win();
  }

  function updateHud() {
    hudLives.textContent = String(Math.max(0, lives));
    hudHp.textContent = player ? "♥".repeat(Math.max(0, player.hp)) + "♡".repeat(Math.max(0, 3 - player.hp)) : "♡♡♡";
    hudWeapon.textContent = player ? WEAPONS[player.weapon].name : "步枪";
    hudScore.textContent = String(score);
  }

  function readInput() {
    const left = !!(keys.ArrowLeft || keys.KeyA || touchState.stickX < -0.35);
    const right = !!(keys.ArrowRight || keys.KeyD || touchState.stickX > 0.35);
    const up = !!(keys.ArrowUp || keys.KeyW || touchState.stickY < -0.45);
    const down = !!(keys.ArrowDown || keys.KeyS || touchState.stickY > 0.45);
    const jump = !!(keys.KeyZ || keys.Space || keys.KeyK || touchState.jump);
    const fire = !!(keys.KeyX || keys.KeyJ || keys.ControlLeft || touchState.fire);
    const jumpPressed = jump && (touchState.jumpPressed || keys._jumpEdge);
    return { left, right, up, down, jump, fire, jumpPressed };
  }

  function moveActor(ent, drop) {
    const prevX = ent.x;
    ent.x += ent.vx;
    if (rectHitsSolid(ent.x, ent.y, ent.w, ent.h)) {
      let stepped = false;
      if (ent.onGround || ent.vy >= 0) {
        for (let up = 1; up <= TILE; up++) {
          if (!rectHitsSolid(ent.x, ent.y - up, ent.w, ent.h)) {
            ent.y -= up;
            stepped = true;
            break;
          }
        }
      }
      if (!stepped) {
        ent.x = prevX;
        ent.vx = 0;
      }
    }
    const prevBottom = ent.y + ent.h;
    ent.vy = Math.min(MAX_FALL, ent.vy + GRAVITY);
    ent.y += ent.vy;
    ent.onGround = false;
    if (ent.vy >= 0) {
      const gy = groundBelow(ent.x, ent.y + ent.h, ent.w, prevBottom, drop);
      if (gy != null && ent.y + ent.h >= gy) {
        ent.y = gy - ent.h;
        ent.vy = 0;
        ent.onGround = true;
      }
    } else if (rectHitsSolid(ent.x, ent.y, ent.w, 2)) {
      ent.y = Math.floor(ent.y / TILE) * TILE + TILE + 0.01;
      ent.vy = 0;
    }
    if (rectHitsSolid(ent.x, ent.y, ent.w, ent.h) && ent.vy >= 0) {
      ent.y -= 1;
    }
  }

  function updatePlayer() {
    const input = readInput();
    if (player.dead) {
      player.deadTimer -= 1;
      player.vx = 0;
      if (player.y < VIEW_H + 12) {
        player.vy = Math.min(MAX_FALL, player.vy + GRAVITY);
        player.y += player.vy;
      }
      if (player.deadTimer <= 0) respawnOrEnd();
      return;
    }

    if (player.invuln > 0) player.invuln -= 1;
    if (player.cooldown > 0) player.cooldown -= 1;
    if (player.dropTimer > 0) player.dropTimer -= 1;
    if (player.coyote > 0) player.coyote -= 1;
    if (player.jumpBuf > 0) player.jumpBuf -= 1;

    player.prone = player.onGround && input.down && !input.jump;
    if (player.prone) {
      player.vx = 0;
    } else {
      player.vx = 0;
      if (input.left) { player.vx = -MOVE_SPEED; player.facing = -1; }
      if (input.right) { player.vx = MOVE_SPEED; player.facing = 1; }
    }

    if (input.jumpPressed || (input.jump && keys._jumpQueued)) {
      player.jumpBuf = 8;
      keys._jumpQueued = false;
      touchState.jumpPressed = false;
    }
    if (player.onGround) player.coyote = 8;

    if (player.jumpBuf > 0 && (player.onGround || player.coyote > 0)) {
      if (player.onGround && input.down) {
        player.dropTimer = 10;
        player.y += 2;
        player.onGround = false;
      } else {
        player.vy = JUMP_V;
        player.onGround = false;
        player.coyote = 0;
        audio.jump();
      }
      player.jumpBuf = 0;
    }

    const box = playerBox();
    const actor = {
      x: box.x, y: box.y, w: box.w, h: box.h,
      vx: player.vx, vy: player.vy, onGround: player.onGround,
    };
    moveActor(actor, player.dropTimer > 0);
    player.x = actor.x + (player.prone && actor.onGround ? 2 : 0);
    player.y = actor.y - (player.prone && actor.onGround ? 14 : 0);
    player.vy = actor.vy;
    player.onGround = actor.onGround;
    player.anim += Math.abs(player.vx) > 0.1 ? 0.25 : 0.08;

    const leftEdge = camX + (bossLock ? 18 : VIEW_W * 0.16);
    if (player.x < leftEdge) player.x = leftEdge;
    if (bossLock && player.x > levelW - 20) player.x = levelW - 20;
    if (player.y > VIEW_H + 8 || inWater({ x: player.x, y: player.y, w: player.w, h: player.h })) {
      killPlayer();
    }

    if (input.fire) firePlayer();

    if (player.x > 980) checkpointX = Math.max(checkpointX, 900);
    if (player.x > 1500) checkpointX = Math.max(checkpointX, 1400);
    if (player.x > 2200) checkpointX = Math.max(checkpointX, 2060);
    if (player.x > 3000) checkpointX = Math.max(checkpointX, 2920);
  }

  function updateEnemies() {
    spawners.forEach((sp) => {
      if (!sp.spawned && sp.x < camX + VIEW_W + 24 && sp.x > camX - 30) {
        sp.spawned = true;
        spawnEnemy(sp);
      }
    });
    if (!boss && player.x > levelW - 420) {
      spawnBoss();
      checkpointX = safeSpawnX(levelW - 460);
    }
    else if (boss && !boss.dead && player.x > levelW - 280) {
      bossLock = true;
      camX = Math.max(camX, levelW - VIEW_W);
    }

    enemies.forEach((e) => {
      if (e.dead) return;
      if (e.type === "boss") {
        updateBoss(e);
        return;
      }
      e.cooldown -= 1;
      if (e.type === "flyer") {
        e.t += 0.08;
        e.x += e.vx;
        e.y = e.baseY + Math.sin(e.t) * 18;
        if (e.cooldown <= 0 && Math.abs(e.x - player.x) < 220) {
          fireEnemy(e, 1.7);
          e.cooldown = 124;
        }
      } else if (e.type === "turret") {
        e.facing = player.x < e.x ? -1 : 1;
        if (e.cooldown <= 0 && Math.abs(e.x - player.x) < 260) {
          fireEnemy(e, 1.9);
          e.cooldown = 112;
        }
      } else {
        e.vy = e.vy || 0;
        if (e.type === "runner") e.vx = player.x < e.x ? -1.45 : 1.45;
        else {
          if (Math.abs(player.x - e.x) < 180) e.vx = player.x < e.x ? -0.55 : 0.55;
          if (e.cooldown <= 0 && Math.abs(e.x - player.x) < 240) {
            fireEnemy(e, 1.75);
            e.cooldown = 118;
          }
        }
        e.facing = e.vx < 0 ? -1 : 1;
        moveActor(e, false);
        if (inWater(e) || (!e.onGround && e.y > VIEW_H - 8)) e.dead = true;
        const frontX = e.vx > 0 ? e.x + e.w + 2 : e.x - 2;
        const frontTx = Math.floor(frontX / TILE);
        const footTy = Math.floor((e.y + e.h + 1) / TILE);
        const ahead = tileAt(frontTx, footTy);
        const belowAhead = tileAt(frontTx, footTy + 1);
        const ledge = e.onGround && !isSolid(ahead) && !isPlatform(ahead) && !isSolid(belowAhead) && !isPlatform(belowAhead);
        if (rectHitsSolid(frontX, e.y + 4, 1, e.h - 8) || ledge || isWater(ahead) || isWater(belowAhead)) {
          e.vx *= -1;
        }
      }
      if (e.x < camX - 80 || e.x > camX + VIEW_W + 120) {
        if (e.type !== "turret") e.dead = true;
      }
      if (!player.dead && aabb(playerBox(), e)) hurtPlayer();
    });
    enemies = enemies.filter((e) => !e.dead || e.type === "boss");
  }

  function updateBoss(e) {
    e.t += 1;
    e.flash = Math.max(0, e.flash - 1);
    e.phase = e.hp < 18 ? 2 : 1;
    const margin = Math.round(Math.max(128, VIEW_W * 0.28));
    const left = Math.max(camX + 118, levelW - VIEW_W + 128);
    const right = Math.max(left + 36, Math.min(levelW - e.w - 12, camX + VIEW_W - e.w - margin));
    e.x += e.vx * (e.phase === 2 ? 1.5 : 1);
    if (e.x < left) {
      e.x = left;
      e.vx = Math.abs(e.vx);
    } else if (e.x > right) {
      e.x = right;
      e.vx = -Math.abs(e.vx);
    }
    e.y = 15 * TILE - e.h + Math.sin(e.t / 18) * 3;
    e.cooldown -= 1;
    if (e.cooldown <= 0) {
      fireEnemy(e, e.phase === 2 ? 2.7 : 2.3);
      bullets.push({
        x: e.x + 8, y: e.y + 18, w: 5, h: 5,
        vx: -2.8, vy: 0.2, from: "enemy", dmg: 1, life: 140, color: "#ff9a4a",
      });
      bullets.push({
        x: e.x + 8, y: e.y + 28, w: 5, h: 5,
        vx: -2.6, vy: -0.8, from: "enemy", dmg: 1, life: 140, color: "#ff9a4a",
      });
      if (e.phase === 2) {
        fireEnemy({ x: e.x + 20, y: e.y, w: 10, h: 10 }, 2.8);
      }
      e.cooldown = e.phase === 2 ? 44 : 60;
      audio.tone(110, 0.08, "square", 0.03);
    }
    if (!player.dead && aabb(playerBox(), e)) hurtPlayer();
    if (e.hp <= 0 && !e.dead) {
      e.dead = true;
      addScore(5000);
      burst(e.x + 32, e.y + 24, "#ffcc66", 36, 3);
      audio.boom();
      shake = 18;
      victoryTimer = 90;
    }
  }

  function updateCapsules() {
    capsules.forEach((c) => {
      if (c.used) return;
      if (!c.alive && c.x < camX + VIEW_W + 20 && c.x > camX - 40) c.alive = true;
      if (!c.alive) return;
      c.x -= 0.7;
      c.y = c.baseY + Math.sin((frames + c.x) / 12) * 4;
      const box = { x: c.x, y: c.y, w: 16, h: 14 };
      bullets.forEach((b) => {
        if (b.from === "player" && b.life > 0 && aabb(b, box)) {
          b.life = 0;
          c.used = true;
          pickups.push({ x: c.x, y: c.y, w: 12, h: 12, kind: c.kind, vy: -1.2 });
          burst(c.x + 6, c.y + 4, "#fff2a8", 8, 1.5);
        }
      });
    });
    pickups.forEach((p) => {
      p.vy = Math.min(3, p.vy + 0.12);
      p.y += p.vy;
      const gy = findGroundY(p.x);
      if (p.y + p.h > gy) {
        p.y = gy - p.h;
        p.vy = 0;
      }
      if (!player.dead && aabb(playerBox(), p)) {
        p.taken = true;
        audio.pickup();
        addScore(80);
        if (p.kind === "heal") player.hp = Math.min(3, player.hp + 1);
        else player.weapon = p.kind;
        updateHud();
      }
    });
    pickups = pickups.filter((p) => !p.taken);
  }

  function updateBullets() {
    bullets.forEach((b) => {
      if (b.life <= 0) return;
      b.x += b.vx;
      b.y += b.vy;
      b.life -= 1;
      const tx = Math.floor((b.x + b.w / 2) / TILE);
      const ty = Math.floor((b.y + b.h / 2) / TILE);
      const t = tileAt(tx, ty);
      if (isSolid(t)) {
        if (t === 5 && b.from === "player") {
          map[ty][tx] = 0;
          addScore(30);
          burst(tx * TILE + 8, ty * TILE + 8, "#c4a06a", 8, 1.6);
        }
        b.life = 0;
        burst(b.x, b.y, b.color, 3, 1);
        return;
      }
      if (b.from === "player") {
        enemies.forEach((e) => {
          if (e.dead || b.life <= 0) return;
          if (aabb(b, e)) {
            if (b.hitIds && b.hitIds.indexOf(e) !== -1) return;
            if (b.hitIds) b.hitIds.push(e);
            e.hp -= b.dmg;
            if (e.type === "boss") e.flash = 6;
            if (!b.pierce) b.life = 0;
            burst(b.x, b.y, "#fff1b0", 4, 1.2);
            if (e.hp <= 0 && e.type !== "boss") {
              e.dead = true;
              addScore(e.type === "turret" ? 250 : e.type === "flyer" ? 180 : 120);
              burst(e.x + e.w / 2, e.y + e.h / 2, "#ffb15a", 12, 2);
              audio.boom();
            } else {
              audio.hit();
            }
          }
        });
      } else if (!player.dead && player.invuln <= 0 && aabb(b, playerBox())) {
        b.life = 0;
        hurtPlayer();
      }
    });
    bullets = bullets.filter((b) => b.life > 0 && b.x > camX - 30 && b.x < camX + VIEW_W + 30 && b.y > -20 && b.y < VIEW_H + 20);
  }

  function updateParticles() {
    particles.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.08;
      p.life -= 1;
    });
    particles = particles.filter((p) => p.life > 0);
  }

  function updateCamera() {
    if (bossLock) {
      camX = levelW - VIEW_W;
      return;
    }
    const target = clamp(player.x - VIEW_W * 0.38, 0, levelW - VIEW_W);
    if (target > camX) camX += Math.min(2.4, target - camX);
    camX = clamp(camX, 0, levelW - VIEW_W);
  }

  function update() {
    frames += 1;
    keys._jumpEdge = false;
    if (state !== "play") return;
    updatePlayer();
    if (state !== "play") return;
    updateEnemies();
    updateCapsules();
    updateBullets();
    updateParticles();
    updateCamera();
    if (shake > 0) shake -= 1;
    if (victoryTimer > 0) {
      victoryTimer -= 1;
      if (victoryTimer <= 0) endGame(true);
    }
    audio.tickMusic(true);
  }

  function drawBackground() {
    const g = ctx.createLinearGradient(0, 0, 0, VIEW_H);
    g.addColorStop(0, "#17324a");
    g.addColorStop(0.45, "#c56a3a");
    g.addColorStop(1, "#1d3b24");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    ctx.fillStyle = "#f2c56b";
    ctx.beginPath();
    ctx.arc(VIEW_W * 0.72 - camX * 0.015, 62, 15, 0, Math.PI * 2);
    ctx.fill();

    drawMountains(camX * 0.2, "#2a4a3a", 150, 28);
    drawMountains(camX * 0.35, "#1d3a2a", 168, 22);
    drawTrees(camX * 0.55);
  }

  function drawMountains(offset, color, base, amp) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, VIEW_H);
    for (let x = 0; x <= VIEW_W; x += 8) {
      const y = base + Math.sin((x + offset) / 38) * amp + Math.sin((x + offset) / 17) * 6;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(VIEW_W, VIEW_H);
    ctx.fill();
  }

  function drawTrees(offset) {
    for (let i = -1; i < 12; i++) {
      const x = ((i * 54 - (offset % 54)) + VIEW_W) % (VIEW_W + 54) - 20;
      ctx.fillStyle = "#163222";
      ctx.fillRect(x + 10, 150, 6, 70);
      ctx.fillStyle = "#1f4a2c";
      ctx.beginPath();
      ctx.moveTo(x, 168);
      ctx.lineTo(x + 13, 118);
      ctx.lineTo(x + 26, 168);
      ctx.fill();
    }
  }

  function drawTiles() {
    const x0 = Math.floor(camX / TILE) - 1;
    const x1 = x0 + Math.ceil(VIEW_W / TILE) + 2;
    for (let ty = 0; ty < rows; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const t = tileAt(tx, ty);
        if (!t) continue;
        const x = tx * TILE - camX;
        const y = ty * TILE;
        if (t === 1) {
          ctx.fillStyle = ty === 0 || !isSolid(tileAt(tx, ty - 1)) ? "#3f8a3a" : "#6a4a2c";
          ctx.fillRect(x, y, TILE, TILE);
          ctx.fillStyle = "#2c5c28";
          ctx.fillRect(x, y, TILE, 3);
          ctx.fillStyle = "#5a3c22";
          ctx.fillRect(x + 3, y + 8, 3, 3);
        } else if (t === 2) {
          ctx.fillStyle = "#8a6232";
          ctx.fillRect(x, y, TILE, 6);
          ctx.fillStyle = "#c4a06a";
          ctx.fillRect(x, y, TILE, 2);
        } else if (t === 3) {
          const top = ty === 0 || tileAt(tx, ty - 1) !== 3;
          ctx.fillStyle = "#0d3d52";
          ctx.fillRect(x, y, TILE, TILE);
          ctx.fillStyle = top ? "#1f86a8" : "#176984";
          ctx.fillRect(x, y + (top ? 4 : 0), TILE, TILE - (top ? 4 : 0));
          if (top) {
            ctx.fillStyle = "#0a2c3c";
            ctx.fillRect(x, y - 8, TILE, 8);
            ctx.fillStyle = "#9be7f2";
            ctx.fillRect(x, y + 2 + ((frames / 7 + tx) % 3), TILE, 2);
          }
        } else if (t === 5) {
          ctx.fillStyle = "#a8743a";
          ctx.fillRect(x + 1, y + 1, 14, 14);
          ctx.strokeStyle = "#5a3818";
          ctx.strokeRect(x + 1.5, y + 1.5, 13, 13);
        }
      }
    }
  }

  function drawPlayer() {
    if (!player) return;
    const box = playerBox();
    const x = Math.round(box.x - camX);
    const y = Math.round(box.y);
    const face = player.facing;
    ctx.save();
    if (player.dead) ctx.globalAlpha = 0.7;
    else if (player.invuln > 0 && Math.floor(player.invuln / 5) % 2 === 0) ctx.globalAlpha = 0.5;
    if (player.prone && player.onGround) {
      ctx.fillStyle = "#e0b888";
      ctx.fillRect(x + (face > 0 ? 10 : 2), y + 2, 6, 5);
      ctx.fillStyle = "#d64538";
      ctx.fillRect(x + 2, y + 6, 14, 4);
      ctx.fillStyle = "#2f5aa0";
      ctx.fillRect(x + (face > 0 ? 1 : 8), y + 8, 9, 3);
      ctx.fillStyle = "#1a1a1a";
      ctx.fillRect(face > 0 ? x + 15 : x - 5, y + 6, 8, 3);
      ctx.fillStyle = "#f0c14a";
      ctx.fillRect(face > 0 ? x + 21 : x - 6, y + 7, 2, 1);
    } else {
      const run = player.onGround && Math.abs(player.vx) > 0.1;
      const leg = run ? Math.round(Math.sin(player.anim * 2) * 2) : 0;
      ctx.fillStyle = "#3a2a1a";
      ctx.fillRect(x + 3, y, 8, 3);
      ctx.fillStyle = "#e0b888";
      ctx.fillRect(x + 4, y + 2, 7, 6);
      ctx.fillStyle = "#1a1a1a";
      ctx.fillRect(x + (face > 0 ? 8 : 5), y + 4, 2, 2);
      ctx.fillStyle = "#d64538";
      ctx.fillRect(x + 2, y + 8, 10, 8);
      ctx.fillStyle = "#f0c14a";
      ctx.fillRect(x + 6, y + 10, 3, 3);
      ctx.fillStyle = "#2f5aa0";
      ctx.fillRect(x + 3, y + 16, 4, 8 + leg);
      ctx.fillRect(x + 8, y + 16, 4, 8 - leg);
      ctx.fillStyle = "#2a2118";
      ctx.fillRect(x + 3, y + 23 + Math.max(0, leg), 4, 3);
      ctx.fillRect(x + 8, y + 23 + Math.max(0, -leg), 4, 3);
      ctx.fillStyle = "#1a1a1a";
      const gx = face > 0 ? x + 11 : x - 8;
      ctx.fillRect(gx, y + 10, 10, 3);
      ctx.fillStyle = "#cfd6dc";
      ctx.fillRect(face > 0 ? gx + 8 : gx, y + 10, 2, 3);
    }
    ctx.restore();
  }

  function drawEnemies() {
    enemies.forEach((e) => {
      if (e.dead && e.type !== "boss") return;
      const x = e.x - camX;
      const y = e.y;
      if (e.type === "boss") {
        if (e.dead) return;
        ctx.fillStyle = e.flash ? "#c9846a" : "#4d5a48";
        ctx.fillRect(x, y + 12, e.w, e.h - 12);
        ctx.fillStyle = e.flash ? "#c9846a" : "#2f3830";
        ctx.fillRect(x + 10, y, 52, 20);
        ctx.fillStyle = "#d94b3a";
        ctx.fillRect(x + 30, y + 24, 14, 12);
        ctx.fillStyle = "#1a1a1a";
        ctx.fillRect(x - 10, y + 26, 18, 7);
        ctx.fillStyle = "#8ad0ff";
        ctx.fillRect(x + 20, y + 6, 10, 5);
        ctx.fillRect(x + 42, y + 6, 10, 5);
        ctx.fillStyle = "#6d7a62";
        ctx.fillRect(x + 8, y + 44, 16, 12);
        ctx.fillRect(x + 48, y + 44, 16, 12);
        return;
      }
      if (e.type === "turret") {
        ctx.fillStyle = "#6a6f62";
        ctx.fillRect(x, y + 8, 18, 8);
        ctx.fillStyle = "#2e332c";
        ctx.fillRect(x + 4, y, 10, 10);
        ctx.fillStyle = "#d94b3a";
        ctx.fillRect(x + 7, y + 3, 4, 4);
        ctx.fillStyle = "#222";
        ctx.fillRect(e.facing > 0 ? x + 13 : x - 8, y + 5, 12, 3);
        return;
      }
      if (e.type === "flyer") {
        ctx.fillStyle = "#9aa3ad";
        ctx.fillRect(x + 2, y + 4, 16, 7);
        ctx.fillStyle = "#d94b3a";
        ctx.fillRect(x + 8, y + 5, 5, 5);
        ctx.fillStyle = "#dfe7ee";
        ctx.fillRect(x - 2, y + 6, 6, 3);
        ctx.fillRect(x + 16, y + 6, 6, 3);
        ctx.fillStyle = "#5b6570";
        ctx.fillRect(x + 8, y + 11, 4, 3);
        return;
      }
      const face = e.facing;
      ctx.fillStyle = "#3a2a1a";
      ctx.fillRect(x + 3, y, 8, 3);
      ctx.fillStyle = e.type === "runner" ? "#e0b07a" : "#d2a07a";
      ctx.fillRect(x + 4, y + 2, 7, 6);
      ctx.fillStyle = e.type === "runner" ? "#8a2420" : "#6a3030";
      ctx.fillRect(x + 2, y + 8, 10, 8);
      ctx.fillStyle = "#2a2a2a";
      ctx.fillRect(x + 3, y + 16, 4, 8);
      ctx.fillRect(x + 8, y + 16, 4, 8);
      ctx.fillStyle = "#111";
      ctx.fillRect(face > 0 ? x + 11 : x - 6, y + 10, 9, 3);
    });
  }

  function drawBullets() {
    bullets.forEach((b) => {
      ctx.fillStyle = b.color;
      ctx.fillRect(b.x - camX, b.y, b.w, b.h);
    });
  }

  function drawPickups() {
    capsules.forEach((c) => {
      if (!c.alive || c.used) return;
      const cx = c.x - camX;
      ctx.fillStyle = "#d7dde4";
      ctx.fillRect(cx + 2, c.y + 3, 12, 8);
      ctx.fillStyle = "#8b949e";
      ctx.fillRect(cx - 2, c.y + 5, 5, 3);
      ctx.fillRect(cx + 13, c.y + 5, 5, 3);
      ctx.fillStyle = "#e24b3b";
      ctx.fillRect(cx + 6, c.y + 5, 4, 4);
    });
    pickups.forEach((p) => {
      ctx.fillStyle = p.kind === "heal" ? "#7dff9a" : "#f0c14a";
      ctx.fillRect(p.x - camX, p.y, 12, 12);
      ctx.fillStyle = "#1a1a1a";
      ctx.font = "8px sans-serif";
      const label = p.kind === "heal" ? "+" : p.kind === "spread" ? "S" : p.kind === "machine" ? "M" : "L";
      ctx.fillText(label, p.x - camX + 3, p.y + 9);
    });
  }

  function drawParticles() {
    particles.forEach((p) => {
      ctx.globalAlpha = clamp(p.life / 16, 0, 1);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - camX, p.y, p.size, p.size);
      ctx.globalAlpha = 1;
    });
  }

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    const sx = shake ? (Math.random() - 0.5) * shake : 0;
    const sy = shake ? (Math.random() - 0.5) * shake : 0;
    ctx.save();
    ctx.translate(sx, sy);
    drawBackground();
    if (state !== "title") {
      drawTiles();
      drawPickups();
      drawEnemies();
      drawPlayer();
      drawBullets();
      drawParticles();
      const progress = clamp(player.x / (levelW - 80), 0, 1);
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillRect((VIEW_W - 140) / 2, 258, 140, 6);
      ctx.fillStyle = "#f0c14a";
      ctx.fillRect((VIEW_W - 140) / 2, 258, 140 * progress, 6);
    } else {
      ctx.fillStyle = "rgba(0,0,0,0.18)";
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
    ctx.restore();
    if ((state === "play" || state === "pause") && boss && !boss.dead) drawBossBar();
  }

  function drawBossBar() {
    const barW = Math.min(132, VIEW_W - 168);
    const barX = Math.round((VIEW_W - barW) / 2);
    const barY = 18;
    ctx.fillStyle = "rgba(6, 12, 8, 0.72)";
    ctx.fillRect(barX - 6, barY - 12, barW + 12, 26);
    ctx.fillStyle = "#f4edd4";
    ctx.font = "8px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("敌方机甲", VIEW_W / 2, barY - 3);
    ctx.textAlign = "start";
    ctx.fillStyle = "#3a1512";
    ctx.fillRect(barX, barY, barW, 8);
    ctx.fillStyle = boss.phase === 2 ? "#ff8a3a" : "#e24b3b";
    ctx.fillRect(barX, barY, Math.max(0, barW * (boss.hp / boss.maxHp)), 8);
  }

  function loop(ts) {
    if (!lastTs) lastTs = ts;
    acc += Math.min(48, ts - lastTs);
    lastTs = ts;
    while (acc >= STEP) {
      update();
      acc -= STEP;
    }
    draw();
    requestAnimationFrame(loop);
  }

  function showPlayUi() {
    overlay.classList.add("hidden");
    pauseScreen.classList.add("hidden");
    endScreen.classList.add("hidden");
    hud.classList.remove("hidden");
    touch.classList.remove("hidden");
    updateRotateHint();
  }

  function startGame() {
    audio.unlock();
    resetRun(false);
    state = "play";
    showPlayUi();
    updateRotateHint();
  }

  function pauseGame() {
    if (state !== "play") return;
    pausedFrom = state;
    state = "pause";
    pauseScreen.classList.remove("hidden");
    touch.classList.add("hidden");
    updateRotateHint();
  }

  function resumeGame() {
    if (state !== "pause") return;
    state = pausedFrom;
    pauseScreen.classList.add("hidden");
    touch.classList.remove("hidden");
    updateRotateHint();
  }

  function resizeView() {
    const portrait = window.innerHeight > window.innerWidth;
    if (portrait) VIEW_W = 336;
    else VIEW_W = clamp(Math.round(VIEW_H * (window.innerWidth / Math.max(1, window.innerHeight))), 420, 680);
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    ctx.imageSmoothingEnabled = false;
    if (levelW) camX = clamp(camX, 0, Math.max(0, levelW - VIEW_W));
  }

  function updateRotateHint() {
    const portrait = window.innerHeight > window.innerWidth;
    rotateHint.classList.toggle("hidden", !(portrait && !rotateDismissed && state === "play"));
  }

  function setStick(dx, dy) {
    const max = 36;
    const len = Math.hypot(dx, dy) || 1;
    const clamped = Math.min(max, len);
    const nx = (dx / len) * clamped;
    const ny = (dy / len) * clamped;
    touchState.stickX = nx / max;
    touchState.stickY = ny / max;
    stickKnob.style.transform = `translate(${nx}px, ${ny}px)`;
  }

  function resetStick() {
    touchState.stickId = null;
    touchState.stickX = 0;
    touchState.stickY = 0;
    stickKnob.style.transform = "translate(0, 0)";
  }

  function bindHold(btn, on, off) {
    const held = new Set();
    const start = (e) => {
      e.preventDefault();
      audio.unlock();
      held.add(e.pointerId);
      btn.classList.add("held");
      try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      on();
    };
    const end = (e) => {
      if (!held.has(e.pointerId)) return;
      held.delete(e.pointerId);
      if (held.size) return;
      btn.classList.remove("held");
      off();
    };
    btn.addEventListener("pointerdown", start);
    btn.addEventListener("pointerup", end);
    btn.addEventListener("pointercancel", end);
    btn.addEventListener("lostpointercapture", end);
  }

  stickZone.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    audio.unlock();
    stickZone.setPointerCapture(e.pointerId);
    touchState.stickId = e.pointerId;
    const rect = stickBase.getBoundingClientRect();
    setStick(e.clientX - (rect.left + rect.width / 2), e.clientY - (rect.top + rect.height / 2));
  });
  stickZone.addEventListener("pointermove", (e) => {
    if (touchState.stickId !== e.pointerId) return;
    const rect = stickBase.getBoundingClientRect();
    setStick(e.clientX - (rect.left + rect.width / 2), e.clientY - (rect.top + rect.height / 2));
  });
  const endStick = (e) => {
    if (touchState.stickId !== e.pointerId) return;
    resetStick();
  };
  stickZone.addEventListener("pointerup", endStick);
  stickZone.addEventListener("pointercancel", endStick);

  bindHold(btnJump, () => {
    if (!touchState.jump) touchState.jumpPressed = true;
    touchState.jump = true;
    keys._jumpQueued = true;
  }, () => { touchState.jump = false; });
  bindHold(btnFire, () => { touchState.fire = true; }, () => { touchState.fire = false; });

  window.addEventListener("keydown", (e) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
    if (!keys[e.code] && (e.code === "KeyZ" || e.code === "Space" || e.code === "KeyK")) keys._jumpQueued = true;
    keys[e.code] = true;
    if (e.code === "KeyP" || e.code === "Escape") {
      if (state === "play") pauseGame();
      else if (state === "pause") resumeGame();
    }
    if ((state === "title" || state === "over" || state === "win") && (e.code === "Enter" || e.code === "Space")) {
      startGame();
    }
  });
  window.addEventListener("keyup", (e) => { keys[e.code] = false; });

  document.getElementById("btn-start").addEventListener("click", startGame);
  document.getElementById("btn-again").addEventListener("click", startGame);
  document.getElementById("btn-restart").addEventListener("click", startGame);
  document.getElementById("btn-pause").addEventListener("click", pauseGame);
  document.getElementById("btn-resume").addEventListener("click", resumeGame);
  document.getElementById("btn-rotate-ok").addEventListener("click", () => {
    rotateDismissed = true;
    updateRotateHint();
  });
  btnMute.addEventListener("click", () => {
    audio.muted = !audio.muted;
    btnMute.textContent = audio.muted ? "音效关" : "音效开";
  });

  window.addEventListener("resize", () => {
    resizeView();
    updateRotateHint();
  });
  window.addEventListener("orientationchange", () => {
    resizeView();
    updateRotateHint();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state === "play") pauseGame();
  });
  document.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
  document.addEventListener("gesturestart", (e) => e.preventDefault());

  resizeView();
  resetRun(false);
  draw();
  requestAnimationFrame(loop);
})();
