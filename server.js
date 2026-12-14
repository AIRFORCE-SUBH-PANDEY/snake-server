const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 10000;
const WIDTH = 40;
const HEIGHT = 36;
const STEP_MS = 110;
const rooms = new Map();

const neonRooms = new Map();
function neonCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let value;
  do { value = Array.from({ length: 5 }, () => chars[Math.random() * chars.length | 0]).join(''); }
  while (neonRooms.has(value));
  return value;
}
function neonSend(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}
function neonBroadcast(room, payload) {
  room.players.forEach(p => neonSend(p.ws, payload));
}
function neonPublic(room, type = 'neon-state') {
  return { type, room: room.code, status: room.status, seed: room.seed, startAt: room.startAt || null,
    players: room.players.map(p => ({ id:p.id, name:p.name, lane:p.lane, score:p.score, alive:p.alive, finished:p.finished })) };
}
function neonFinishIfReady(room) {
  if (room.status !== 'playing' || !room.players.every(p => p.finished || !p.alive)) return;
  room.status = 'over';
  const ranked = [...room.players].sort((a,b) => b.score-a.score);
  const winner = ranked.length === 2 && ranked[0].score !== ranked[1].score ? ranked[0].id : null;
  neonBroadcast(room, { ...neonPublic(room, 'neon-result'), winner,
    reason: winner ? ranked[0].name + ' wins!' : 'It is a draw!' });
  room.finishedAt = Date.now();
}
function neonRemove(p) {
  const room = [...neonRooms.values()].find(r => r.players.includes(p));
  if (!room || p.disconnected) return;
  p.disconnected = true; p.alive = false; p.finished = true; p.ws = null;
  if (room.status === 'playing') neonFinishIfReady(room);
  else if (room.status === 'waiting') {
    room.players = room.players.filter(q => q !== p);
    if (!room.players.length) neonRooms.delete(room.code);
    else if (room.hostId === p.id) room.hostId = room.players[0].id;
    neonBroadcast(room, neonPublic(room));
  } else if (room.status === 'over' && room.players.every(q => q.disconnected)) neonRooms.delete(room.code);
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    return res.end(JSON.stringify({
      ok: true,
      service: 'shared-game-server',
      games: ['snake', 'neon-run'],
      snakeRooms: rooms.size,
      neonRooms: neonRooms.size,
      websocket: 'online'
    }));
  }
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end('Shared Game Server · Snake + Neon Run WebSocket multiplayer is online');
});
const wss = new WebSocketServer({ server });

function code() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let value;
  do { value = Array.from({ length: 5 }, () => chars[Math.random() * chars.length | 0]).join(''); }
  while (rooms.has(value));
  return value;
}
function send(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}
function broadcast(room, payload) {
  room.players.forEach(p => send(p.ws, payload));
}
function occupied(room, x, y) {
  return room.players.some(p => p.snake.some(s => s.x === x && s.y === y));
}
function spawnFood(room) {
  let p, tries = 0;
  do {
    p = { x: Math.random() * WIDTH | 0, y: Math.random() * HEIGHT | 0 };
    if (++tries > 500) break;
  } while (occupied(room, p.x, p.y));
  return p;
}
function makePlayer(ws, name, slot) {
  const y = Math.floor(HEIGHT / 2) + (slot === 1 ? -3 : 3);
  const right = slot === 1;
  const x = right ? 5 : WIDTH - 6;
  const dir = right ? { x: 1, y: 0 } : { x: -1, y: 0 };
  return {
    id: Math.random().toString(36).slice(2, 10),
    name: String(name || (slot === 1 ? 'Player 1' : 'Player 2')).trim().slice(0, 12) || (slot === 1 ? 'Player 1' : 'Player 2'),
    color: slot === 1 ? '#38e1ff' : '#ff4f8b',
    ws, dir, nextDir: dir, score: 0, alive: true,
    snake: [0, 1, 2].map(i => ({ x: x - dir.x * (2 - i), y }))
  };
}
function publicState(room) {
  return {
    type: 'state', room: room.code, status: room.status, mode: room.mode || 'classic', width: WIDTH, height: HEIGHT,
    food: room.food, players: room.players.map(p => ({
      id: p.id, name: p.name, color: p.color, score: p.score, alive: p.alive, snake: p.snake
    })),
    winner: room.winner || null
  };
}
function finish(room, winner, reason) {
  if (room.status === 'over') return;
  room.status = 'over'; room.winner = winner ? winner.id : null;
  room.reason = reason;
  clearInterval(room.timer); room.timer = null;
  broadcast(room, { ...publicState(room), reason });
  room.finishedAt = Date.now();
}
function start(room) {
  if (room.players.length !== 2 || room.status !== 'waiting') return;
  room.status = 'playing';
  room.food = spawnFood(room);
  room.timer = setInterval(() => step(room), STEP_MS);
  broadcast(room, { ...publicState(room), type: 'start' });
}
function step(room) {
  if (room.status !== 'playing') return;
  const alive = room.players.filter(p => p.alive);
  if (alive.length < 2) return finish(room, alive[0] || null, 'Opponent disconnected or crashed.');
  const proposed = new Map();
  for (const p of alive) {
    const d = p.nextDir || p.dir;
    if (!(d.x === -p.dir.x && d.y === -p.dir.y)) p.dir = d;
    const h = p.snake[p.snake.length - 1];
    proposed.set(p.id, { x: h.x + p.dir.x, y: h.y + p.dir.y });
  }
  const [a, b] = alive;
  const na = proposed.get(a.id), nb = proposed.get(b.id);
  const hits = new Set();
  for (const p of alive) {
    const n = proposed.get(p.id);
    // Multiplayer wraps at the edges so a wall cannot end a round abruptly.
    n.x = (n.x + WIDTH) % WIDTH;
    n.y = (n.y + HEIGHT) % HEIGHT;
    const grows = n.x === room.food.x && n.y === room.food.y;
    const ownBody = grows ? p.snake : p.snake.slice(1);
    if (ownBody.some(s => s.x === n.x && s.y === n.y)) hits.add(p.id);
    const other = alive.find(q => q.id !== p.id);
    if (other && room.mode !== 'friendly') {
      const otherNext = proposed.get(other.id);
      const otherGrows = otherNext && otherNext.x === room.food.x && otherNext.y === room.food.y;
      const otherBody = otherGrows ? other.snake : other.snake.slice(1);
      if (otherBody.some(s => s.x === n.x && s.y === n.y)) hits.add(p.id);
    }
  }
  if (room.mode !== 'friendly' &&
      ((na.x === nb.x && na.y === nb.y) ||
       (na.x === b.snake[b.snake.length-1].x && na.y === b.snake[b.snake.length-1].y &&
        nb.x === a.snake[a.snake.length-1].x && nb.y === a.snake[a.snake.length-1].y))) {
    hits.add(a.id); hits.add(b.id);
  }
  if (hits.size) {
    alive.forEach(p => { if (hits.has(p.id)) p.alive = false; });
    const survivors = room.players.filter(p => p.alive);
    return finish(room, survivors.length === 1 ? survivors[0] : null, survivors.length ? 'The other snake crashed.' : 'Both snakes crashed!');
  }
  for (const p of alive) {
    const n = proposed.get(p.id);
    p.snake.push(n);
    if (n.x === room.food.x && n.y === room.food.y) {
      p.score++;
      room.food = spawnFood(room);
    } else p.snake.shift();
  }
  broadcast(room, publicState(room));
}
function removePlayer(p) {
  const room = [...rooms.values()].find(r => r.players.includes(p));
  if (!room) return;
  room.players = room.players.filter(q => q !== p);
  if (room.status === 'playing') {
    const survivor = room.players.find(q => q.alive);
    finish(room, survivor || null, 'Opponent disconnected.');
  } else if (room.status === 'waiting') {
    rooms.delete(room.code);
  } else if (!room.players.length) rooms.delete(room.code);
}

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return send(ws, { type: 'error', message: 'Invalid message.' }); }
    if (msg.type === 'neon-create') {
      if (ws.neonPlayer) return;
      const room = { code: neonCode(), status: 'waiting', seed: Math.floor(Math.random()*999999), startAt: null, players: [] };
      const p = { id: Math.random().toString(36).slice(2,10), ws, name: String(msg.name||'Player 1').slice(0,14), lane:1, score:0, alive:true, finished:false };
      room.players.push(p); ws.neonPlayer=p; neonRooms.set(room.code,room);
      neonSend(ws,{type:'neon-created',room:room.code,playerId:p.id,seed:room.seed});
      neonBroadcast(room,neonPublic(room));
      return;
    }
    if (msg.type === 'neon-join') {
      if (ws.neonPlayer) return;
      const room=neonRooms.get(String(msg.room||'').toUpperCase());
      if(!room||room.status!=='waiting'||room.players.length!==1) return neonSend(ws,{type:'error',message:'Neon Run room not found or already full.'});
      const p={id:Math.random().toString(36).slice(2,10),ws,name:String(msg.name||'Player 2').slice(0,14),lane:1,score:0,alive:true,finished:false};
      room.players.push(p); ws.neonPlayer=p; neonSend(ws,{type:'neon-joined',room:room.code,playerId:p.id}); room.status='playing'; room.startAt=Date.now()+2500;
      neonBroadcast(room,{...neonPublic(room,'neon-start')});
      return;
    }
    if (msg.type === 'neon-update' && ws.neonPlayer) {
      const p=ws.neonPlayer, room=[...neonRooms.values()].find(r=>r.players.includes(p));
      if(!room||room.status!=='playing') return;
      p.lane=Math.max(0,Math.min(2,Number(msg.lane)||0));
      p.score=Math.max(0,Math.floor(Number(msg.score)||0));
      p.alive=msg.alive!==false;
      neonBroadcast(room,neonPublic(room));
      neonFinishIfReady(room);
      return;
    }
    if (msg.type === 'neon-finish' && ws.neonPlayer) {
      const p=ws.neonPlayer, room=[...neonRooms.values()].find(r=>r.players.includes(p));
      if(!room) return;
      p.finished=true; p.alive=false; p.score=Math.max(0,Math.floor(Number(msg.score)||0));
      neonBroadcast(room,neonPublic(room));
      neonFinishIfReady(room);
      return;
    }
    if (msg.type === 'neon-leave' && ws.neonPlayer) {
      const p=ws.neonPlayer; ws.neonPlayer=null; neonRemove(p); return;
    }
    if (msg.type === 'create') {
      if (ws.player) return;
      const room = { code: code(), status: 'waiting', mode: msg.mode === 'friendly' ? 'friendly' : 'classic', players: [], food: null, winner: null, timer: null };
      const player = makePlayer(ws, msg.name, 1);
      room.players.push(player); ws.player = player; rooms.set(room.code, room);
      send(ws, { type: 'created', room: room.code, playerId: player.id });
      broadcast(room, publicState(room));
      return;
    }
    if (msg.type === 'join') {
      if (ws.player) return;
      const room = rooms.get(String(msg.room || '').toUpperCase());
      if (!room || room.status !== 'waiting' || room.players.length !== 1) return send(ws, { type: 'error', message: 'Room not found or already full. Check the code.' });
      const player = makePlayer(ws, msg.name, 2);
      room.players.push(player); ws.player = player;
      send(ws, { type: 'joined', room: room.code, playerId: player.id });
      start(room);
      return;
    }
    if (msg.type === 'direction' && ws.player) {
      const d = msg.direction || {};
      if (Math.abs(d.x) + Math.abs(d.y) !== 1) return;
      ws.player.nextDir = { x: d.x, y: d.y };
      return;
    }
    if (msg.type === 'leave' && ws.player) {
      const p = ws.player; ws.player = null; removePlayer(p); return;
    }
  });
  ws.on('close', () => { if (ws.player) removePlayer(ws.player); if (ws.neonPlayer) neonRemove(ws.neonPlayer); });
  ws.on('error', () => { if (ws.player) removePlayer(ws.player); if (ws.neonPlayer) neonRemove(ws.neonPlayer); });
});
const heartbeat = setInterval(() => {
  wss.clients.forEach(ws => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false; ws.ping();
  });
  for (const [key, room] of rooms) if (room.status === 'over' && Date.now() - (room.finishedAt || Date.now()) > 300000) rooms.delete(key);
  for (const [key, room] of neonRooms) if (room.status === 'over' && Date.now() - (room.finishedAt || Date.now()) > 300000) neonRooms.delete(key);
}, 30000);
server.listen(PORT, '0.0.0.0', () => console.log('Snake server listening on ' + PORT));
process.on('SIGTERM', () => { clearInterval(heartbeat); rooms.forEach(r => clearInterval(r.timer)); server.close(); });
