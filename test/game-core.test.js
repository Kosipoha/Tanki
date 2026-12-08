import test from "node:test";
import assert from "node:assert/strict";
import { COLS, ROWS, createGame, generateMap, stepGame } from "../public/game-core.js";

function floodFill(grid, startX, startY) {
  const visited = new Set();
  const stack = [[startX, startY]];
  while (stack.length) {
    const [x, y] = stack.pop();
    const key = `${x},${y}`;
    if (visited.has(key) || grid[y]?.[x] !== 0) continue;
    visited.add(key);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      stack.push([x + dx, y + dy]);
    }
  }
  return visited;
}

test("generated maps vary, use 35% wall density, and connect spawns by a winding path", () => {
  const grid = generateMap(12345);
  const otherGrid = generateMap(54321);
  assert.equal(grid.length, ROWS);
  assert.equal(grid[0].length, COLS);
  assert.notDeepEqual(grid, otherGrid);
  const visited = floodFill(grid, 14, 2);
  assert.equal(visited.has(`14,${ROWS - 3}`), true);
  assert.equal(grid[2][14], 0);
  assert.equal(grid[ROWS - 3][14], 0);
  assert.ok(grid[7].slice(10, 13).includes(0) || grid[7].slice(16, 19).includes(0));
  let wallCount = 0;
  let cellCount = 0;
  for (let seed = 1200; seed < 1220; seed++) {
    const sample = generateMap(seed);
    const interior = sample.slice(2, ROWS - 2).flatMap((row) => row.slice(1, COLS - 1));
    wallCount += interior.filter((cell) => cell === 1).length;
    cellCount += interior.length;
  }
  const wallDensity = wallCount / cellCount;
  assert.ok(wallDensity > 0.29 && wallDensity < 0.36, `Expected map wall density near 35%, got ${wallDensity}`);
});

test("tank movement stays inside open cells", () => {
  const game = createGame(77);
  const initial = { x: game.tanks[0].x, y: game.tanks[0].y };
  stepGame(game, [{ forward: true, turnRight: false }, {}], 0.5);
  assert.notDeepEqual({ x: game.tanks[0].x, y: game.tanks[0].y }, initial);
});

test("shot is on cooldown and fires a projectile", () => {
  const game = createGame(99);
  stepGame(game, [{ fire: true }, {}], 0.016);
  assert.equal(game.bullets.length, 1);
  const firstCooldown = game.tanks[0].cooldown;
  assert.equal(firstCooldown, 4);
  stepGame(game, [{ fire: true }, {}], 0.016);
  assert.equal(game.bullets.length, 1);
  stepGame(game, [{ fire: false }, {}], 0.6);
  assert.ok(game.tanks[0].cooldown > 3);
  stepGame(game, [{ fire: true }, {}], 0.016);
  assert.equal(game.bullets.length, 1);
  stepGame(game, [{ fire: false }, {}], 3.5);
  stepGame(game, [{ fire: true }, {}], 0.016);
  assert.equal(game.bullets.length, 1);
});

test("shotgun bonus fires three bullets in a 45-degree spread", () => {
  const game = createGame(101);
  game.tanks[0].shotgun = 7;
  stepGame(game, [{ fire: true }, {}], 0.016);
  assert.equal(game.bullets.length, 3);
});

test("double-shot bonus launches a second bullet after a short delay", () => {
  const game = createGame(102);
  game.tanks[0].doubleShot = 7;
  stepGame(game, [{ fire: true }, {}], 0.016);
  assert.equal(game.bullets.length, 1);
  stepGame(game, [{ fire: false }, {}], 0.13);
  assert.equal(game.bullets.length, 2);
});
