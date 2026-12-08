import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import { createGame, stepGame, SNAPSHOT_FIELDS } from "./public/game-core.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, "public");
const port = Number(process.env.PORT || 3000);
const rooms = new Map();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let requested = url.pathname === "/" ? "/index.html" : url.pathname;
  requested = path.normalize(requested).replace(/^(\.\.(\/|\\|$))+/, "");
  const filePath = path.join(publicDir, requested);

  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  try {
    const body = await readFile(filePath);
    res.writeHead(200, { "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("Not found");
  }
});

const wss = new WebSocketServer({ server });

function roomCode() {
  let code;
  do {
    code = Math.random().toString(36).slice(2, 8).toUpperCase();
  } while (rooms.has(code));
  return code;
}

function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

function broadcast(room, payload) {
  for (const socket of room.players) if (socket) send(socket, payload);
}

function closeRoom(room) {
  rooms.delete(room.code);
  for (const socket of room.players) {
    if (socket?.readyState === WebSocket.OPEN) send(socket, { type: "room_closed" });
  }
}

wss.on("connection", (socket) => {
  socket.playerIndex = null;
  socket.roomCode = null;

  socket.on("message", (raw) => {
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }

    if (message.type === "create") {
      const code = roomCode();
      const room = { code, players: [socket, null], inputs: [{}, {}], game: createGame(), lastAt: Date.now() };
      rooms.set(code, room);
      socket.roomCode = code;
      socket.playerIndex = 0;
      send(socket, { type: "room_created", code, playerIndex: 0 });
    }

    if (message.type === "join") {
      const code = String(message.code || "").trim().toUpperCase();
      const room = rooms.get(code);
      if (!room || room.players[1]) {
        send(socket, { type: "join_error", message: room ? "Комната заполнена" : "Комната не найдена" });
        return;
      }
      room.players[1] = socket;
      socket.roomCode = code;
      socket.playerIndex = 1;
      send(socket, { type: "room_joined", code, playerIndex: 1 });
      broadcast(room, { type: "match_ready", code });
    }

    if (message.type === "input" && socket.roomCode !== null) {
      const room = rooms.get(socket.roomCode);
      if (!room || socket.playerIndex === null) return;
      room.inputs[socket.playerIndex] = message.keys || {};
    }
  });

  socket.on("close", () => {
    if (!socket.roomCode) return;
    const room = rooms.get(socket.roomCode);
    if (!room) return;
    room.players[socket.playerIndex] = null;
    closeRoom(room);
  });
});

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    stepGame(room.game, room.inputs, 1 / 60);
    room.lastAt = now;
  }
}, 1000 / 60);

setInterval(() => {
  for (const room of rooms.values()) {
    if (!room.players[0] || !room.players[1]) continue;
    const snapshot = {};
    for (const field of SNAPSHOT_FIELDS) snapshot[field] = room.game[field];
    broadcast(room, { type: "state", state: snapshot });
  }
}, 50);

server.listen(port, "0.0.0.0", () => {
  console.log(`Tanki duel running at http://localhost:${port}`);
});
