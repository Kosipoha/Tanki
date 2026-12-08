export const TILE = 32;
export const COLS = 29;
export const ROWS = 17;
export const SNAPSHOT_FIELDS = ["grid", "tanks", "bullets", "bonuses", "score", "round", "winner", "roundStartedAt"];

export function cellKey(x, y) {
  return `${x},${y}`;
}

export function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6D2B79F5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateMap(seed = Date.now()) {
  const random = seededRandom(Number(seed) || Date.now());
  const spawns = [
    { x: 14, y: 2 },
    { x: 14, y: ROWS - 3 },
  ];
  const grid = Array.from({ length: ROWS }, () => Array(COLS).fill(0));

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1) grid[y][x] = 1;
    }
  }

  for (let y = 2; y < ROWS - 2; y++) {
    for (let x = 1; x < COLS - 1; x++) {
      if (random() < 0.35) grid[y][x] = 1;
    }
  }

  let pathX = spawns[0].x;
  for (let y = spawns[0].y + 1; y <= spawns[1].y; y++) {
    let nextX;
    if (y === 7) {
      const direction = random() < 0.5 ? -1 : 1;
      nextX = spawns[0].x + direction * (2 + Math.floor(random() * 3));
    } else if (y === spawns[1].y) {
      nextX = spawns[1].x;
    } else {
      nextX = Math.max(2, Math.min(COLS - 3, pathX + Math.floor(random() * 3) - 1));
    }

    const step = Math.sign(nextX - pathX);
    for (let x = pathX; ; x += step) {
      grid[y][x] = 0;
      if (x === nextX) break;
    }
    pathX = nextX;
  }

  for (const spawn of spawns) {
    grid[spawn.y][spawn.x] = 0;
  }

  const queue = [{ x: spawns[0].x, y: spawns[0].y }];
  const visited = new Set([cellKey(spawns[0].x, spawns[0].y)]);
  for (let i = 0; i < queue.length; i++) {
    const point = queue[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = point.x + dx;
      const y = point.y + dy;
      const key = cellKey(x, y);
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS || grid[y][x] !== 0 || visited.has(key)) continue;
      visited.add(key);
      queue.push({ x, y });
    }
  }

  if (!visited.has(cellKey(spawns[1].x, spawns[1].y))) {
    throw new Error("Generated map does not connect both tank spawns");
  }
  return grid;
}

export function createTank(index, mapSeed) {
  const spawn = index === 0
    ? { x: 14.5 * TILE, y: 2.5 * TILE, angle: Math.PI / 2 }
    : { x: 14.5 * TILE, y: (ROWS - 3.5) * TILE, angle: -Math.PI / 2 };
  return {
    x: spawn.x,
    y: spawn.y,
    angle: spawn.angle,
    hp: 3,
    cooldown: 0,
    speedBoost: 0,
    rapidFire: 0,
    shotgun: 0,
    doubleShot: 0,
    burstLeft: 0,
    burstTimer: 0,
    burstAngle: 0,
    shield: 0,
    respawnAt: 0,
    id: index,
    mapSeed,
  };
}

export function createGame(seed = Date.now()) {
  return {
    grid: generateMap(seed),
    tanks: [createTank(0, seed), createTank(1, seed)],
    bullets: [],
    bonuses: [],
    score: [0, 0],
    round: 1,
    winner: null,
    roundStartedAt: 0,
    elapsed: 0,
    nextBonusAt: 8,
  };
}

function solidAt(game, x, y) {
  const col = Math.floor(x / TILE);
  const row = Math.floor(y / TILE);
  if (col < 0 || row < 0 || col >= COLS || row >= ROWS) return true;
  return game.grid[row][col] !== 0;
}

function canOccupy(game, x, y, radius = 11) {
  return !solidAt(game, x - radius, y - radius)
    && !solidAt(game, x + radius, y - radius)
    && !solidAt(game, x - radius, y + radius)
    && !solidAt(game, x + radius, y + radius);
}

function resetRound(game) {
  const spawns = [
    { x: 14.5 * TILE, y: 2.5 * TILE, angle: Math.PI / 2 },
    { x: 14.5 * TILE, y: (ROWS - 3.5) * TILE, angle: -Math.PI / 2 },
  ];
  game.tanks.forEach((tank, index) => {
    tank.x = spawns[index].x;
    tank.y = spawns[index].y;
    tank.angle = spawns[index].angle;
    tank.hp = 3;
    tank.cooldown = 0;
    tank.speedBoost = 0;
    tank.rapidFire = 0;
    tank.shotgun = 0;
    tank.doubleShot = 0;
    tank.burstLeft = 0;
    tank.burstTimer = 0;
    tank.burstAngle = 0;
    tank.shield = 3;
    tank.respawnAt = 0;
  });
  game.bullets = [];
  game.bonuses = [];
  game.winner = null;
  game.roundStartedAt = game.elapsed;
  game.nextBonusAt = game.elapsed + 8;
  game.round++;
}

function hitWall(game, x, y) {
  const col = Math.floor(x / TILE);
  const row = Math.floor(y / TILE);
  if (col > 0 && row > 0 && col < COLS - 1 && row < ROWS - 1 && game.grid[row][col] === 1) {
    game.grid[row][col] = 0;
    return true;
  }
  return false;
}

export function stepGame(game, inputs, dt) {
  game.elapsed += dt;
  if (game.winner && game.elapsed - game.roundStartedAt > 2.5) resetRound(game);

  for (let i = 0; i < game.tanks.length; i++) {
    const tank = game.tanks[i];
    const input = inputs[i] || {};
    tank.cooldown = Math.max(0, tank.cooldown - dt);
    tank.speedBoost = Math.max(0, tank.speedBoost - dt);
    tank.rapidFire = Math.max(0, tank.rapidFire - dt);
    tank.shield = Math.max(0, tank.shield - dt);
    tank.shotgun = Math.max(0, tank.shotgun - dt);
    tank.doubleShot = Math.max(0, tank.doubleShot - dt);

    if (input.turnLeft) tank.angle -= 3 * dt;
    if (input.turnRight) tank.angle += 3 * dt;
    if (Number.isFinite(input.aimX) && Number.isFinite(input.aimY)) {
      tank.angle = Math.atan2(input.aimY - tank.y, input.aimX - tank.x);
    }

    const forward = input.forward ? 1 : input.back ? -1 : 0;
    if (forward) {
      const speed = 115 * (tank.speedBoost > 0 ? 1.45 : 1);
      const nextX = tank.x + Math.cos(tank.angle) * forward * speed * dt;
      const nextY = tank.y + Math.sin(tank.angle) * forward * speed * dt;
      if (canOccupy(game, nextX, tank.y)) tank.x = nextX;
      if (canOccupy(game, tank.x, nextY)) tank.y = nextY;
    }

    tank.burstTimer -= dt;
    if (tank.burstLeft > 0 && tank.burstTimer <= 0) {
      game.bullets.push({
        x: tank.x + Math.cos(tank.burstAngle) * 16,
        y: tank.y + Math.sin(tank.burstAngle) * 16,
        vx: Math.cos(tank.burstAngle) * 320,
        vy: Math.sin(tank.burstAngle) * 320,
        owner: i,
        life: 2,
      });
      tank.burstLeft--;
      tank.burstTimer = 0.12;
    }

    if (input.fire && tank.cooldown <= 0) {
      const angle = tank.angle;
      if (tank.shotgun > 0) {
        for (const offset of [-Math.PI / 4, 0, Math.PI / 4]) {
          const shotAngle = angle + offset;
          game.bullets.push({
            x: tank.x + Math.cos(shotAngle) * 16,
            y: tank.y + Math.sin(shotAngle) * 16,
            vx: Math.cos(shotAngle) * 320,
            vy: Math.sin(shotAngle) * 320,
            owner: i,
            life: 2,
          });
        }
      } else {
        game.bullets.push({
          x: tank.x + Math.cos(angle) * 16,
          y: tank.y + Math.sin(angle) * 16,
          vx: Math.cos(angle) * 320,
          vy: Math.sin(angle) * 320,
          owner: i,
          life: 2,
        });
        if (tank.doubleShot > 0) {
          tank.burstLeft = 1;
          tank.burstTimer = 0.12;
          tank.burstAngle = angle;
        }
      }
      tank.cooldown = 4;
    }
  }

  for (const bullet of [...game.bullets]) {
    bullet.life -= dt;
    bullet.x += bullet.vx * dt;
    bullet.y += bullet.vy * dt;
    if (bullet.life <= 0) {
      game.bullets.splice(game.bullets.indexOf(bullet), 1);
      continue;
    }

    if (hitWall(game, bullet.x, bullet.y)) {
      game.bullets.splice(game.bullets.indexOf(bullet), 1);
      continue;
    }
    if (solidAt(game, bullet.x, bullet.y)) {
      game.bullets.splice(game.bullets.indexOf(bullet), 1);
      continue;
    }

    for (let i = 0; i < game.tanks.length; i++) {
      const tank = game.tanks[i];
      if (i === bullet.owner) continue;
      if (Math.hypot(tank.x - bullet.x, tank.y - bullet.y) < 15) {
        if (tank.shield <= 0) tank.hp -= 1;
        game.bullets.splice(game.bullets.indexOf(bullet), 1);
        if (tank.hp <= 0 && !game.winner) {
          game.winner = bullet.owner;
          game.score[bullet.owner]++;
          game.roundStartedAt = game.elapsed;
        }
        break;
      }
    }
  }

  if (!game.winner && game.elapsed >= game.nextBonusAt) {
    const open = [];
    for (let y = 2; y < ROWS - 2; y++) {
      for (let x = 2; x < COLS - 2; x++) {
        if (game.grid[y][x] === 0) open.push({ x: x * TILE + TILE / 2, y: y * TILE + TILE / 2 });
      }
    }
    if (open.length) {
      const types = ["repair", "shield", "speed", "shotgun", "double"];
      const point = open[Math.floor((game.elapsed * 1000) % open.length)];
      game.bonuses.push({ ...point, type: types[Math.floor(game.elapsed * 10) % types.length], life: 12 });
    }
    game.nextBonusAt = game.elapsed + 7;
  }

  for (const bonus of [...game.bonuses]) {
    bonus.life -= dt;
    for (const tank of game.tanks) {
      if (Math.hypot(tank.x - bonus.x, tank.y - bonus.y) < 18) {
        if (bonus.type === "repair") tank.hp = Math.min(3, tank.hp + 1);
        if (bonus.type === "shield") tank.shield = 5;
        if (bonus.type === "speed") tank.speedBoost = 7;
        if (bonus.type === "rapid") tank.rapidFire = 7;
        if (bonus.type === "shotgun") tank.shotgun = 7;
        if (bonus.type === "double") tank.doubleShot = 7;
        game.bonuses.splice(game.bonuses.indexOf(bonus), 1);
        break;
      }
    }
    if (bonus.life <= 0 && game.bonuses.includes(bonus)) game.bonuses.splice(game.bonuses.indexOf(bonus), 1);
  }
}
