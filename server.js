const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const crypto = require("crypto");

const app = express();
app.use(express.static("public"));
app.get("/health", (_, res) => res.json({ ok: true }));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
const rooms = new Map();

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}
function roomSnapshot(room) {
  return [...room.players.values()].map(p => ({
    id: p.id, name: p.name, x: p.x, y: p.y, z: p.z,
    yaw: p.yaw, pitch: p.pitch, hp: p.hp, score: p.score
  }));
}
function broadcast(room, data, except = null) {
  for (const p of room.players.values()) if (p.ws !== except) send(p.ws, data);
}
wss.on("connection", ws => {
  let player = null;
  ws.on("message", raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === "join") {
      const code = String(msg.room || "ARENA").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || "ARENA";
      let room = rooms.get(code);
      if (!room) { room = { players: new Map() }; rooms.set(code, room); }
      if (room.players.size >= 8) return send(ws, { type: "error", message: "방이 가득 찼어요. (최대 8명)" });
      player = {
        id: crypto.randomUUID(), ws, name: String(msg.name || "플레이어").slice(0, 12),
        x: (Math.random() - .5) * 8, y: 1.6, z: (Math.random() - .5) * 8,
        yaw: 0, pitch: 0, hp: 100, score: 0, room: code
      };
      room.players.set(player.id, player);
      ws.roomCode = code; ws.playerId = player.id;
      send(ws, { type: "joined", id: player.id, room: code, players: roomSnapshot(room) });
      broadcast(room, { type: "players", players: roomSnapshot(room) }, ws);
      return;
    }
    if (!player) return;
    const room = rooms.get(player.room);
    if (!room) return;
    if (msg.type === "state") {
      for (const k of ["x","y","z","yaw","pitch"]) {
        if (Number.isFinite(msg[k])) player[k] = Math.max(-50, Math.min(50, msg[k]));
      }
      broadcast(room, { type: "players", players: roomSnapshot(room) }, ws);
    } else if (msg.type === "shoot") {
      const target = room.players.get(String(msg.target));
      if (!target || target.id === player.id || target.hp <= 0) return;
      const damage = Number.isFinite(msg.damage) ? Math.max(1, Math.min(120, msg.damage)) : 25;
      target.hp = Math.max(0, target.hp - damage);
      if (target.hp === 0) {
        player.score += 1;
        setTimeout(() => {
          if (rooms.get(player.room)?.players.has(target.id)) {
            target.hp = 100;
            target.x = (Math.random() - .5) * 8;
            target.z = (Math.random() - .5) * 8;
            send(target.ws, { type: "respawn" });
            broadcast(room, { type: "players", players: roomSnapshot(room) });
          }
        }, 2500);
      }
      broadcast(room, { type: "hit", target: target.id, hp: target.hp, by: player.id, score: player.score });
      broadcast(room, { type: "players", players: roomSnapshot(room) });
    } else if (msg.type === "chat") {
      broadcast(room, { type: "chat", name: player.name, text: String(msg.text || "").slice(0, 120) });
    }
  });
  ws.on("close", () => {
    if (!player) return;
    const room = rooms.get(player.room);
    if (room) {
      room.players.delete(player.id);
      broadcast(room, { type: "players", players: roomSnapshot(room) });
      if (room.players.size === 0) rooms.delete(player.room);
    }
  });
});
const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`Wave PVP server listening on ${port}`));
