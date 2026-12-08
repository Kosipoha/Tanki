import { createGame, stepGame, TILE, COLS, ROWS } from "./game-core.js";

const canvas = document.querySelector("#gameCanvas");
const ctx = canvas.getContext("2d");
const menu = document.querySelector("#menu");
const gameSection = document.querySelector("#gameSection");
const status = document.querySelector("#status");
const onlinePanel = document.querySelector("#onlinePanel");
const reloadCursor = document.querySelector("#reloadCursor");

let game = null;
let mode = null;
let socket = null;
let playerIndex = null;
let animationFrame = null;
let lastFrame = performance.now();
const keys = {};
const mouse = { x: 0, y: 0, fire: false, inside: false };
let audioContext = null;
let masterGain = null;
let engineOscillator = null;
let engineGain = null;
let previousBulletCount = 0;
let previousBonusCount = 0;
let previousMoving = false;
let soundEnabled = true;

const keyMap = {
  KeyW: "forward",
  KeyS: "back",
  KeyA: "turnLeft",
  KeyD: "turnRight",
  KeyQ: "fire",
  ArrowUp: "forward",
  ArrowDown: "back",
  ArrowLeft: "turnLeft",
  ArrowRight: "turnRight",
  Enter: "fire",
  Space: "fire",
};

window.addEventListener("keydown", (event) => {
  if (keyMap[event.code]) {
    keys[event.code] = true;
    event.preventDefault();
  }
});

window.addEventListener("keyup", (event) => {
  if (keyMap[event.code]) keys[event.code] = false;
});

canvas.addEventListener("pointermove", (event) => {
  const rect = canvas.getBoundingClientRect();
  mouse.x = (event.clientX - rect.left) * (canvas.width / rect.width);
  mouse.y = (event.clientY - rect.top) * (canvas.height / rect.height);
  reloadCursor.style.left = `${event.clientX - rect.left}px`;
  reloadCursor.style.top = `${event.clientY - rect.top}px`;
  mouse.inside = true;
});

canvas.addEventListener("pointerleave", () => {
  mouse.inside = false;
  mouse.fire = false;
  reloadCursor.classList.remove("visible");
});

canvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  mouse.fire = true;
});

window.addEventListener("pointerup", () => {
  mouse.fire = false;
});

function ensureAudio() {
  if (!soundEnabled) return null;
  if (!audioContext) {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioContext.createGain();
    masterGain.gain.value = 0.22;
    masterGain.connect(audioContext.destination);
  }
  if (audioContext.state === "suspended") audioContext.resume();
  return audioContext;
}

function playShot() {
  const context = ensureAudio();
  if (!context) return;
  const now = context.currentTime;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "sawtooth";
  oscillator.frequency.setValueAtTime(130, now);
  oscillator.frequency.exponentialRampToValueAtTime(48, now + 0.12);
  gain.gain.setValueAtTime(0.55, now);
  gain.gain.exponentialRampToValueAtTime(0.01, now + 0.15);
  oscillator.connect(gain).connect(masterGain);
  oscillator.start(now);
  oscillator.stop(now + 0.16);
}

function playBonus() {
  const context = ensureAudio();
  if (!context) return;
  const now = context.currentTime;
  [440, 660, 880].forEach((frequency, index) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = now + index * 0.06;
    oscillator.type = "triangle";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.28, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.01, start + 0.12);
    oscillator.connect(gain).connect(masterGain);
    oscillator.start(start);
    oscillator.stop(start + 0.13);
  });
}

function setEngineMoving(moving) {
  const context = ensureAudio();
  if (!context) return;
  if (moving && !engineOscillator) {
    engineOscillator = context.createOscillator();
    engineGain = context.createGain();
    engineOscillator.type = "sawtooth";
    engineOscillator.frequency.value = 38;
    engineGain.gain.value = 0.045;
    engineOscillator.connect(engineGain).connect(masterGain);
    engineOscillator.start();
  }
  if (engineGain) {
    engineGain.gain.setTargetAtTime(moving ? 0.055 : 0.0001, context.currentTime, 0.08);
  }
  previousMoving = moving;
}

document.querySelector("#soundButton").addEventListener("click", (event) => {
  soundEnabled = !soundEnabled;
  event.currentTarget.textContent = soundEnabled ? "ЗВУК: ВКЛ" : "ЗВУК: ВЫКЛ";
  event.currentTarget.setAttribute("aria-label", soundEnabled ? "Выключить звук" : "Включить звук");
  if (masterGain) masterGain.gain.value = soundEnabled ? 0.22 : 0;
  ensureAudio();
});

function inputsForLocal() {
  return [
    {
      forward: keys.KeyW,
      back: keys.KeyS,
      turnLeft: keys.KeyA,
      turnRight: keys.KeyD,
      fire: keys.Space,
    },
    {
      forward: keys.ArrowUp,
      back: keys.ArrowDown,
      turnLeft: keys.ArrowLeft,
      turnRight: keys.ArrowRight,
      fire: keys.Enter,
    },
  ];
}

function inputsForOnline() {
  const useWasd = document.querySelector("#onlineControls").value === "wasd";
  return {
    forward: useWasd ? keys.KeyW : keys.ArrowUp,
    back: useWasd ? keys.KeyS : keys.ArrowDown,
    turnLeft: useWasd ? keys.KeyA : keys.ArrowLeft,
    turnRight: useWasd ? keys.KeyD : keys.ArrowRight,
    fire: mouse.fire || keys.Space,
    aimX: mouse.x,
    aimY: mouse.y,
  };
}

function showGame() {
  ensureAudio();
  previousBulletCount = game?.bullets?.length || 0;
  previousBonusCount = game?.bonuses?.length || 0;
  menu.classList.add("hidden");
  gameSection.classList.remove("hidden");
  status.textContent = mode === "local" ? "Локальная дуэль" : "Онлайн дуэль";
}

function showMenu() {
  cancelAnimationFrame(animationFrame);
  mode = null;
  game = null;
  if (socket) {
    socket.close();
    socket = null;
  }
  gameSection.classList.add("hidden");
  menu.classList.remove("hidden");
  status.textContent = "В главном меню";
}

document.querySelector("#localButton").addEventListener("click", () => {
  ensureAudio();
  mode = "local";
  game = createGame();
  showGame();
  document.querySelector("#p1Name").textContent = "ИГРОК 1";
  document.querySelector("#p2Name").textContent = "ИГРОК 2";
  document.querySelector("#controlsHint").textContent = "WASD / ПРОБЕЛ · СТРЕЛКИ / ENTER";
  lastFrame = performance.now();
  animationFrame = requestAnimationFrame(frame);
});

document.querySelector("#onlineButton").addEventListener("click", () => {
  onlinePanel.classList.toggle("hidden");
});

document.querySelector("#exitButton").addEventListener("click", showMenu);

document.querySelector("#createRoom").addEventListener("click", () => createRoom());
document.querySelector("#joinRoom").addEventListener("click", () => joinRoom(document.querySelector("#roomCode").value));

function connect() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(`${protocol}//${location.host}`);
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "room_created") {
      playerIndex = message.playerIndex;
      status.textContent = `Код комнаты: ${message.code} · Ждем соперника`;
      document.querySelector("#roomCode").value = message.code;
      mode = "online";
    }
    if (message.type === "room_joined") {
      playerIndex = message.playerIndex;
      mode = "online";
    }
    if (message.type === "join_error") {
      status.textContent = message.message;
    }
    if (message.type === "match_ready") {
      showGame();
      document.querySelector("#p1Name").textContent = "ИГРОК 1";
      document.querySelector("#p2Name").textContent = "ИГРОК 2";
      document.querySelector("#controlsHint").textContent = document.querySelector("#onlineControls").value === "wasd"
        ? "WASD / ПРОБЕЛ · МЫШЬ ДЛЯ ПРИЦЕЛА"
        : "СТРЕЛКИ / ПРОБЕЛ · МЫШЬ ДЛЯ ПРИЦЕЛА";
      lastFrame = performance.now();
      animationFrame = requestAnimationFrame(frame);
    }
    if (message.type === "state") {
      game = message.state;
      if (!gameSection.classList.contains("hidden")) status.textContent = `Онлайн дуэль · Комната ${message.state.code || document.querySelector("#roomCode").value}`;
    }
    if (message.type === "room_closed") {
      showMenu();
      status.textContent = "Соперник покинул комнату";
    }
  });
  return socket;
}

function createRoom() {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    socket = connect();
    socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "create" })), { once: true });
  } else {
    socket.send(JSON.stringify({ type: "create" }));
  }
}

function joinRoom(code) {
  code = code.trim();
  if (!code) return;
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    socket = connect();
    socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "join", code })), { once: true });
  } else {
    socket.send(JSON.stringify({ type: "join", code }));
  }
}

function frame(now) {
  const dt = Math.min((now - lastFrame) / 1000, 0.05);
  lastFrame = now;

  if (mode === "local") {
    stepGame(game, inputsForLocal(), dt);
  } else if (mode === "online" && socket?.readyState === WebSocket.OPEN) {
    ensureAudio();
    socket.send(JSON.stringify({ type: "input", keys: inputsForOnline() }));
  }

  if (game) {
    const bulletCount = game.bullets.length;
    const bonusCount = game.bonuses.length;
    if (bulletCount > previousBulletCount) playShot();
    if (bonusCount < previousBonusCount) playBonus();
    previousBulletCount = bulletCount;
    previousBonusCount = bonusCount;

    let moving = false;
    if (mode === "local") {
      moving = Boolean(keys.KeyW || keys.KeyS || keys.ArrowUp || keys.ArrowDown);
    } else if (mode === "online" && playerIndex !== null) {
      moving = playerIndex === 0
        ? Boolean(keys.KeyW || keys.KeyS)
        : Boolean(keys.ArrowUp || keys.ArrowDown);
    }
    setEngineMoving(moving);
  }

  if (game) render(game);
  animationFrame = requestAnimationFrame(frame);
}

function drawTank(tank, index) {
  ctx.save();
  ctx.translate(tank.x, tank.y);
  ctx.rotate(tank.angle);

  const main = index === 0 ? "#9dbb38" : "#4d879d";
  const light = index === 0 ? "#d5ef68" : "#78b8ca";
  const dark = index === 0 ? "#61792a" : "#315a69";

  ctx.fillStyle = "#141916";
  ctx.fillRect(-14, -13, 28, 26);
  ctx.fillStyle = "#313d36";
  ctx.fillRect(-12, -11, 24, 22);

  for (let y = -9; y <= 9; y += 6) {
    ctx.fillStyle = "#0c100e";
    ctx.fillRect(-11, y - 1, 3, 4);
    ctx.fillRect(8, y - 1, 3, 4);
  }

  ctx.fillStyle = main;
  ctx.fillRect(-10, -8, 20, 16);
  ctx.fillStyle = light;
  ctx.fillRect(-8, -6, 16, 4);
  ctx.fillStyle = dark;
  ctx.fillRect(-8, 3, 16, 3);

  ctx.fillStyle = dark;
  ctx.fillRect(-5, -8, 3, 16);
  ctx.fillRect(4, -8, 3, 16);

  ctx.fillStyle = main;
  ctx.beginPath();
  ctx.arc(0, 0, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = light;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = "#151b18";
  ctx.fillRect(5, -3, 17, 6);
  ctx.fillStyle = light;
  ctx.fillRect(8, -2, 13, 2);
  ctx.fillStyle = dark;
  ctx.fillRect(18, 1, 4, 2);
  ctx.restore();

  if (tank.shield > 0) {
    ctx.strokeStyle = "#82d8f0";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(tank.x, tank.y, 18, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function render(current) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#171e1d";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const hash = (x * 17 + y * 31) % 19;
      ctx.fillStyle = hash === 0 ? "#1b2421" : hash === 1 ? "#19211f" : "#171e1d";
      ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
      if (hash === 0) {
        ctx.fillStyle = "rgba(205,220,202,.035)";
        ctx.fillRect(x * TILE + 7, y * TILE + 9, 12, 2);
        ctx.fillRect(x * TILE + 11, y * TILE + 12, 6, 2);
      }
    }
  }

  ctx.strokeStyle = "rgba(255,255,255,.025)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= COLS; x++) {
    ctx.beginPath();
    ctx.moveTo(x * TILE, 0);
    ctx.lineTo(x * TILE, ROWS * TILE);
    ctx.stroke();
  }
  for (let y = 0; y <= ROWS; y++) {
    ctx.beginPath();
    ctx.moveTo(0, y * TILE);
    ctx.lineTo(COLS * TILE, y * TILE);
    ctx.stroke();
  }

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (current.grid[y][x] !== 1) continue;
      const px = x * TILE;
      const py = y * TILE;
      ctx.fillStyle = "#344039";
      ctx.fillRect(px + 2, py + 2, TILE - 4, TILE - 4);
      ctx.fillStyle = "#59665e";
      ctx.fillRect(px + 5, py + 5, TILE - 10, 5);
      ctx.fillStyle = "#28322e";
      ctx.fillRect(px + 5, py + TILE - 8, TILE - 10, 3);
      ctx.strokeStyle = "#202925";
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 7.5, py + 7.5, TILE - 15, TILE - 15);
      ctx.fillStyle = "#7a877f";
      ctx.beginPath();
      ctx.arc(px + 8, py + 8, 1.5, 0, Math.PI * 2);
      ctx.arc(px + TILE - 8, py + 8, 1.5, 0, Math.PI * 2);
      ctx.arc(px + 8, py + TILE - 8, 1.5, 0, Math.PI * 2);
      ctx.arc(px + TILE - 8, py + TILE - 8, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = "rgba(199,239,71,.08)";
  ctx.fillRect(13 * TILE, 1 * TILE, 3 * TILE, 3 * TILE);
  ctx.fillStyle = "rgba(99,166,191,.08)";
  ctx.fillRect(13 * TILE, (ROWS - 4) * TILE, 3 * TILE, 3 * TILE);

  for (const bonus of current.bonuses) {
    const colors = {
      repair: "#d85b50",
      shield: "#63a6bf",
      speed: "#c7ef47",
      shotgun: "#e99045",
      double: "#d9a8ff",
    };
    ctx.save();
    ctx.translate(bonus.x, bonus.y);
    ctx.rotate((current.elapsed || 0) * 1.2);
    ctx.fillStyle = "rgba(5,9,8,.75)";
    ctx.fillRect(-11, -11, 22, 22);
    ctx.fillStyle = colors[bonus.type] || "#fff";
    ctx.fillRect(-8, -8, 16, 16);
    ctx.strokeStyle = "#eef3ed";
    ctx.lineWidth = 1;
    ctx.strokeRect(-6.5, -6.5, 13, 13);
    ctx.restore();

    ctx.save();
    ctx.translate(bonus.x, bonus.y);
    ctx.fillStyle = "#101512";
    ctx.font = "900 10px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const labels = { repair: "+", shield: "Щ", speed: "S", shotgun: "Д", double: "2" };
    ctx.fillText(labels[bonus.type] || bonus.type[0].toUpperCase(), 0, 0);
    ctx.restore();
  }

  ctx.fillStyle = "#f1e5af";
  for (const bullet of current.bullets) {
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  current.tanks.forEach(drawTank);

  if (current.winner !== null) {
    ctx.fillStyle = "rgba(10,14,13,.78)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#eef3ed";
    ctx.font = "900 44px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`ПОБЕДИЛ ИГРОК ${current.winner + 1}`, canvas.width / 2, canvas.height / 2);
  }

  updateHud(current);
}

function updateHud(current) {
  const localTank = playerIndex === null ? null : current.tanks[playerIndex];
  const showReload = mode === "online" && mouse.inside && localTank;
  reloadCursor.classList.toggle("visible", Boolean(showReload));
  if (showReload) {
    const progress = 1 - Math.max(0, Math.min(localTank.cooldown / 4, 1));
    reloadCursor.style.setProperty("--progress", `${progress * 100}%`);
  }

  document.querySelector("#p1Score").textContent = current.score[0];
  document.querySelector("#p2Score").textContent = current.score[1];
  for (let i = 0; i < 2; i++) {
    const hp = document.querySelector(i === 0 ? "#p1Hp" : "#p2Hp");
    hp.innerHTML = "";
    for (let n = 0; n < 3; n++) {
      const segment = document.createElement("i");
      if (n >= current.tanks[i].hp) segment.className = "empty";
      hp.appendChild(segment);
    }
  }
}
