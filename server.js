const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 10000;
const WIDTH = 40;
const HEIGHT = 36;
const STEP_MS = 110;
const rooms = new Map();

const neonRooms = new Map();
const chessRooms = new Map();

function chessCode() {
  const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let value; do { value=Array.from({length:5},()=>chars[Math.random()*chars.length|0]).join(''); } while(chessRooms.has(value));
  return value;
}
function chessSend(ws,payload){ if(ws&&ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify(payload)); }
function chessPublic(room,type='chess-state'){
  return {type,room:room.code,status:room.status,hostId:room.hostId,ply:room.ply,turn:room.turn,
    players:room.players.map(p=>({id:p.id,name:p.name,color:p.color,connected:!!p.ws}))};
}
function chessBroadcast(room,payload,exceptId=null){room.players.forEach(p=>{if(p.id!==exceptId)chessSend(p.ws,payload)});}
function chessRemove(p){
  const room=[...chessRooms.values()].find(r=>r.players.includes(p));
  if(!room||p.disconnected)return;
  p.disconnected=true;p.ws=null;
  if(room.status==='playing'){
    room.status='over';room.finishedAt=Date.now();
    chessBroadcast(room,{...chessPublic(room,'chess-result'),winner:room.players.find(x=>x.id!==p.id)?.id||null,reason:p.name+' disconnected — opponent wins.'});
  }else{
    room.players=room.players.filter(x=>x!==p);
    if(!room.players.length)chessRooms.delete(room.code);
    else if(room.hostId===p.id)room.hostId=room.players[0].id;
    chessBroadcast(room,chessPublic(room));
  }
}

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
    hostId: room.hostId, maxPlayers: 8, players: room.players.map(p => ({ id:p.id, name:p.name, lane:p.lane, score:p.score, alive:p.alive, finished:p.finished })) };
}
function neonFinishIfReady(room) {
  if (room.status !== 'playing' || !room.players.some(p => p.finished || !p.alive)) return;
  room.status = 'over';
  const eligible = room.players.filter(p => p.alive && !p.finished).sort((a,b) => b.score-a.score);
  const winner = eligible[0] || room.players.slice().sort((a,b) => b.score-a.score)[0] || null;
  neonBroadcast(room, { ...neonPublic(room, 'neon-result'), winner: winner?.id || null,
    reason: winner ? winner.name + ' wins!' : 'No survivors — draw!' });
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

const campus = require('./campus-api');
const server = http.createServer(async (req, res) => {
  if (await campus(req,res)) return;
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    return res.end(JSON.stringify({
      ok: true,
      service: 'shared-game-server',
      games: ['snake', 'neon-run', 'nostalgic-chess'],
      snakeRooms: rooms.size,
      neonRooms: neonRooms.size,
      chessRooms: chessRooms.size,
      websocket: 'online'
    }));
  }
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end('Shared Game Server · Snake + Neon Run + Nostalgic Chess multiplayer is online');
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
  const row = 4 + Math.floor(slot / 2) * 8;
  const left = slot % 2 === 0;
  const x = left ? 5 : WIDTH - 6;
  const dir = left ? { x: 1, y: 0 } : { x: -1, y: 0 };
  return {
    id: Math.random().toString(36).slice(2, 10),
    name: String(name || ('Player ' + (slot + 1))).trim().slice(0, 12) || ('Player ' + (slot + 1)),
    color: ['#38e1ff','#ff4f8b','#5df2a6','#ffc93c','#b58cff','#ff914d','#53d6ff','#ff6f91'][slot % 8],
    ws, dir, nextDir: dir, score: 0, alive: true,
    snake: [0, 1, 2].map(i => ({ x: x - dir.x * (2 - i), y: row }))
  };
}
function publicState(room) {
  return {
    type: 'state', room: room.code, status: room.status, mode: room.mode || 'classic', width: WIDTH, height: HEIGHT,
    food: room.food, hostId: room.hostId, maxPlayers: 8, players: room.players.map(p => ({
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
  if (room.players.length < 2 || room.status !== 'waiting') return;
  room.status = 'playing';
  room.food = spawnFood(room);
  room.timer = setInterval(() => step(room), STEP_MS);
  broadcast(room, { ...publicState(room), type: 'start' });
}
function step(room) {
  if (room.status !== 'playing') return;
  const alive = room.players.filter(p => p.alive);
  if (alive.length < 2) return finish(room, alive.sort((a,b)=>b.score-a.score)[0] || null, 'Not enough active players.');
  const proposed = new Map(), grows = new Map();
  for (const p of alive) {
    const d = p.nextDir || p.dir;
    if (!(d.x === -p.dir.x && d.y === -p.dir.y)) p.dir = d;
    const h = p.snake[p.snake.length - 1];
    const n = { x: (h.x + p.dir.x + WIDTH) % WIDTH, y: (h.y + p.dir.y + HEIGHT) % HEIGHT };
    proposed.set(p.id, n); grows.set(p.id, n.x === room.food.x && n.y === room.food.y);
  }
  const hits = new Set();
  for (const p of alive) {
    const n = proposed.get(p.id);
    const ownBody = grows.get(p.id) ? p.snake : p.snake.slice(1);
    if (ownBody.some(seg => seg.x === n.x && seg.y === n.y)) hits.add(p.id);
    if (room.mode !== 'friendly') {
      for (const other of alive) {
        if (other.id === p.id) continue;
        const body = grows.get(other.id) ? other.snake : other.snake.slice(1);
        if (body.some(seg => seg.x === n.x && seg.y === n.y)) hits.add(p.id);
      }
    }
  }
  if (room.mode !== 'friendly') {
    for (let i = 0; i < alive.length; i++) for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i], b = alive[j], na = proposed.get(a.id), nb = proposed.get(b.id);
      const ah = a.snake[a.snake.length - 1], bh = b.snake[b.snake.length - 1];
      if ((na.x === nb.x && na.y === nb.y) ||
          (na.x === bh.x && na.y === bh.y && nb.x === ah.x && nb.y === ah.y)) {
        hits.add(a.id); hits.add(b.id);
      }
    }
  }
  if (hits.size) {
    alive.forEach(p => { if (hits.has(p.id)) p.alive = false; });
    const survivors = room.players.filter(p => p.alive).sort((a,b)=>b.score-a.score);
    return finish(room, survivors[0] || null, survivors.length ? 'A player crashed — match over.' : 'All players crashed!');
  }
  let foodClaimed = false;
  for (const p of alive) {
    const n = proposed.get(p.id); p.snake.push(n);
    if (grows.get(p.id) && !foodClaimed) { p.score++; foodClaimed = true; room.food = spawnFood(room); }
    else p.snake.shift();
  }
  broadcast(room, publicState(room));
}
function removePlayer(p) {
  const room = [...rooms.values()].find(r => r.players.includes(p));
  if (!room || p.disconnected) return;
  p.disconnected = true; p.alive = false; p.ws = null;
  if (room.status === 'playing') {
    const survivor = room.players.filter(q => q.alive).sort((a,b)=>b.score-a.score)[0] || null;
    finish(room, survivor, 'A player disconnected — match over.');
  } else if (room.status === 'waiting') {
    room.players = room.players.filter(q => q !== p);
    if (!room.players.length) rooms.delete(room.code);
    else if (room.hostId === p.id) room.hostId = room.players[0].id;
    broadcast(room, publicState(room));
  } else if (room.status === 'over' && room.players.every(q => q.disconnected)) rooms.delete(room.code);
}
wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return send(ws, { type: 'error', message: 'Invalid message.' }); }
    if (msg.type === 'chess-create') {
      if(ws.chessPlayer||ws.player||ws.neonPlayer)return;
      const room={code:chessCode(),status:'waiting',hostId:null,players:[],ply:0,turn:'w'};
      const p={id:Math.random().toString(36).slice(2,10),ws,name:String(msg.name||'Player 1').slice(0,18),color:'w'};
      room.players.push(p);room.hostId=p.id;ws.chessPlayer=p;chessRooms.set(room.code,room);
      chessSend(ws,{type:'chess-created',room:room.code,playerId:p.id,color:'w'});
      chessBroadcast(room,chessPublic(room));return;
    }
    if (msg.type === 'chess-join') {
      if(ws.chessPlayer||ws.player||ws.neonPlayer)return;
      const room=chessRooms.get(String(msg.room||'').toUpperCase());
      if(!room||room.status!=='waiting'||room.players.length>=2)return chessSend(ws,{type:'error',message:'Chess room not found or full. Check the room code.'});
      const p={id:Math.random().toString(36).slice(2,10),ws,name:String(msg.name||'Player 2').slice(0,18),color:'b'};
      room.players.push(p);ws.chessPlayer=p;
      chessSend(ws,{type:'chess-joined',room:room.code,playerId:p.id,color:'b'});
      chessBroadcast(room,chessPublic(room));return;
    }
    if (msg.type === 'chess-start' && ws.chessPlayer) {
      const p=ws.chessPlayer,room=[...chessRooms.values()].find(r=>r.players.includes(p));
      if(!room||room.hostId!==p.id||room.status!=='waiting'||room.players.length!==2)return chessSend(ws,{type:'error',message:'Host can start when both players have joined.'});
      room.status='playing';room.ply=0;room.turn='w';
      chessBroadcast(room,{...chessPublic(room,'chess-start'),players:room.players.map(x=>({id:x.id,name:x.name,color:x.color}))});return;
    }
    if (msg.type === 'chess-move' && ws.chessPlayer) {
      const p=ws.chessPlayer,room=[...chessRooms.values()].find(r=>r.players.includes(p));
      const m=msg.move;
      if(!room||room.status!=='playing'||p.color!==room.turn||Number(msg.ply)!==room.ply||
        !m||!Array.isArray(m.from)||!Array.isArray(m.to)||m.from.length!==2||m.to.length!==2||
        !m.from.every(n=>Number.isInteger(n)&&n>=0&&n<8)||!m.to.every(n=>Number.isInteger(n)&&n>=0&&n<8)||
        (m.promo&&!['q','r','b','n'].includes(m.promo)))return chessSend(ws,{type:'chess-reject',reason:'Out-of-turn or invalid move. Please resync.'});
      room.ply++;room.turn=room.turn==='w'?'b':'w';
      chessBroadcast(room,{type:'chess-move',room:room.code,ply:room.ply,turn:room.turn,playerId:p.id,move:{from:m.from,to:m.to,promo:m.promo||null}});return;
    }
    if (msg.type === 'chess-finish' && ws.chessPlayer) {
      const p=ws.chessPlayer,room=[...chessRooms.values()].find(r=>r.players.includes(p));
      if(!room||room.status!=='playing')return;
      room.status='over';room.finishedAt=Date.now();
      const winner=msg.draw?null:room.players.find(x=>x.id===String(msg.winnerId||''));
      chessBroadcast(room,{...chessPublic(room,'chess-result'),winner:winner?.id||null,reason:String(msg.reason||'Game finished.').slice(0,100)});return;
    }
    if (msg.type === 'chess-leave' && ws.chessPlayer) {
      const p=ws.chessPlayer;ws.chessPlayer=null;chessRemove(p);return;
    }
    if (msg.type === 'neon-create') {
      if (ws.neonPlayer) return;
      const room = { code: neonCode(), status: 'waiting', hostId: null, seed: Math.floor(Math.random()*999999), startAt: null, players: [] };
      const p = { id: Math.random().toString(36).slice(2,10), ws, name: String(msg.name||'Player 1').slice(0,14), lane:1, score:0, alive:true, finished:false };
      room.players.push(p); room.hostId=p.id; ws.neonPlayer=p; neonRooms.set(room.code,room);
      neonSend(ws,{type:'neon-created',room:room.code,playerId:p.id,seed:room.seed});
      neonBroadcast(room,neonPublic(room));
      return;
    }
    if (msg.type === 'neon-join') {
      if (ws.neonPlayer) return;
      const room=neonRooms.get(String(msg.room||'').toUpperCase());
      if(!room||room.status!=='waiting'||room.players.length>=8) return neonSend(ws,{type:'error',message:'Neon Run room not found or full (8 players max).'});
      const p={id:Math.random().toString(36).slice(2,10),ws,name:String(msg.name||('Player '+(room.players.length+1))).slice(0,14),lane:1,score:0,alive:true,finished:false};
      room.players.push(p); ws.neonPlayer=p; neonSend(ws,{type:'neon-joined',room:room.code,playerId:p.id}); neonBroadcast(room,neonPublic(room));
      return;
    }
    if (msg.type === 'neon-start' && ws.neonPlayer) {
      const p=ws.neonPlayer, room=[...neonRooms.values()].find(r=>r.players.includes(p));
      if(!room || room.hostId!==p.id || room.status!=='waiting' || room.players.length<2) return neonSend(ws,{type:'error',message:'Host can start when at least 2 players have joined.'});
      room.status='playing'; room.startAt=Date.now()+2500;
      neonBroadcast(room,{...neonPublic(room,'neon-start')});
      return;
    }
    if (msg.type === 'neon-update' && ws.neonPlayer) {
      const p=ws.neonPlayer, room=[...neonRooms.values()].find(r=>r.players.includes(p));
      if(!room||room.status!=='playing') return;
      p.lane=Math.max(0,Math.min(2,Number(msg.lane)||0));
      p.score=Math.max(0,Math.floor(Number(msg.score)||0));
      p.alive=msg.alive!==false;
      // Do not end the room from a throttled movement update: the final score
      // arrives in neon-finish immediately after the client detects a crash.
      neonBroadcast(room,neonPublic(room));
      return;
    }
    if (msg.type === 'neon-finish' && ws.neonPlayer) {
      const p=ws.neonPlayer, room=[...neonRooms.values()].find(r=>r.players.includes(p));
      if(!room) return;
      if (room.status !== 'playing' || p.finished) return;
      p.finished=true; p.alive=false; p.score=Math.max(0,Math.floor(Number(msg.score)||0));
      neonFinishIfReady(room);
      return;
    }
    if (msg.type === 'neon-leave' && ws.neonPlayer) {
      const p=ws.neonPlayer; ws.neonPlayer=null; neonRemove(p); return;
    }
    if (msg.type === 'create') {
      if (ws.player) return;
      const room = { code: code(), status: 'waiting', hostId: null, mode: msg.mode === 'friendly' ? 'friendly' : 'classic', players: [], food: null, winner: null, timer: null };
      const player = makePlayer(ws, msg.name, 0);
      room.players.push(player); room.hostId=player.id; ws.player = player; rooms.set(room.code, room);
      send(ws, { type: 'created', room: room.code, playerId: player.id });
      broadcast(room, publicState(room));
      return;
    }
    if (msg.type === 'join') {
      if (ws.player) return;
      const room = rooms.get(String(msg.room || '').toUpperCase());
      if (!room || room.status !== 'waiting' || room.players.length >= 8) return send(ws, { type: 'error', message: 'Room not found or full (8 players max). Check the code.' });
      const player = makePlayer(ws, msg.name, room.players.length);
      room.players.push(player); ws.player = player;
      send(ws, { type: 'joined', room: room.code, playerId: player.id });
      broadcast(room, publicState(room));
      return;
    }
    if (msg.type === 'start' && ws.player) {
      const p=ws.player, room=[...rooms.values()].find(r=>r.players.includes(p));
      if(!room || room.hostId!==p.id || room.status!=='waiting' || room.players.length<2) return send(ws,{type:'error',message:'Host can start when at least 2 players have joined.'});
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
  ws.on('close', () => { if (ws.player) removePlayer(ws.player); if (ws.neonPlayer) neonRemove(ws.neonPlayer); if (ws.chessPlayer) chessRemove(ws.chessPlayer); });
  ws.on('error', () => { if (ws.player) removePlayer(ws.player); if (ws.neonPlayer) neonRemove(ws.neonPlayer); if (ws.chessPlayer) chessRemove(ws.chessPlayer); });
});
const heartbeat = setInterval(() => {
  wss.clients.forEach(ws => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false; ws.ping();
  });
  for (const [key, room] of rooms) if (room.status === 'over' && Date.now() - (room.finishedAt || Date.now()) > 300000) rooms.delete(key);
  for (const [key, room] of neonRooms) if (room.status === 'over' && Date.now() - (room.finishedAt || Date.now()) > 300000) neonRooms.delete(key);
  for (const [key, room] of chessRooms) if (room.status === 'over' && Date.now() - (room.finishedAt || Date.now()) > 300000) chessRooms.delete(key);
}, 30000);
server.listen(PORT, '0.0.0.0', () => console.log('Snake server listening on ' + PORT));
process.on('SIGTERM', () => { clearInterval(heartbeat); rooms.forEach(r => clearInterval(r.timer)); server.close(); });
