// ❄️ Qor jang — multiplayer snowball fight (musobaqa rejimi)
// 5 o'yinchi yig'ilganda match boshlanadi, oxirgi qolgan g'olib.
// Server authoritative. Pul yo'q — g'olibga host Telegram'dan sovg'a beradi.
const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');

// ---- statik fayl server ----
const TYPES = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css' };
const server = http.createServer((req, res) => {
  let url = req.url.split('?')[0];
  if (url === '/') url = '/index.html';
  const file = path.join(PUBLIC, path.normalize(url).replace(/^(\.\.[\/\\])+/, ''));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'text/plain' });
    res.end(data);
  });
});

const wss = new WebSocket.Server({ server });

// ---- o'yin sozlamalari ----
const W = 1280, H = 720;
const SPEED = 3.3, PR = 22;
const BALL_SPEED = 9.5, BALL_R = 8, BALL_LIFE = 75;
const MAXHP = 3;                              // bitta jon ichidagi salomatlik (3 tegish = 1 jon)
const LIVES = 3;                              // har o'yinchida 3 jon
const SHOOT_COOLDOWN = 320, RESPAWN = 2200;
const MIN_PLAYERS = parseInt(process.env.MIN_PLAYERS) || 5; // matchni boshlash uchun kerakli odam
const COUNTDOWN = 5000;                       // start sanog'i (ms)
const OVER_TIME = 9000;                       // g'olib ekrani (ms)
const COLORS = ['#ff5fae','#5fb8ff','#ffd23f','#7ee06b','#b15fff','#ff8a3f','#3fe0d0','#ff6f6f'];

const obstacles = [
  { x:300, y:170, w:90,  h:90 },
  { x:880, y:150, w:130, h:70 },
  { x:560, y:325, w:170, h:70 },
  { x:240, y:500, w:110, h:95 },
  { x:940, y:490, w:120, h:110 },
];

const players = new Map();
let balls = [];
let nextId = 1;

// ---- match holati ----
let phase = 'lobby';     // 'lobby' | 'playing' | 'over'
let startAt = 0;         // lobbi sanog'i tugash vaqti
let overAt = 0;          // g'olib ekrani tugash vaqti
let winnerId = null;
let matchCount = 0;      // matchda nechta o'yinchi qatnashgan

function spawnPoint() {
  for (let t = 0; t < 30; t++) {
    const x = 70 + Math.random() * (W - 140);
    const y = 70 + Math.random() * (H - 140);
    if (!obstacles.some(o => rectHit(x, y, PR + 6, o))) return { x, y };
  }
  return { x: W/2, y: H/2 };
}
function rectHit(cx, cy, r, o) {
  const nx = Math.max(o.x, Math.min(cx, o.x + o.w));
  const ny = Math.max(o.y, Math.min(cy, o.y + o.h));
  const dx = cx - nx, dy = cy - ny;
  return dx*dx + dy*dy < r*r;
}

wss.on('connection', (ws) => {
  const id = nextId++;
  let player = null;
  ws.on('message', (msg) => {
    let m; try { m = JSON.parse(msg); } catch (e) { return; }
    if (m.type === 'join') {
      const sp = spawnPoint();
      player = {
        id, ws,
        name: String(m.name || 'Игрок').slice(0, 12) || 'Игрок',
        color: COLORS[(id - 1) % COLORS.length],
        x: sp.x, y: sp.y, angle: 0,
        hp: MAXHP, lives: 0, score: 0,
        inMatch: false, out: false, dead: false, respawnAt: 0, lastShot: 0,
        keys: { up:false, down:false, left:false, right:false },
      };
      players.set(id, player);
      ws.send(JSON.stringify({ type:'init', id, W, H, obstacles, color: player.color, name: player.name, need: MIN_PLAYERS }));
    } else if (!player) {
      return;
    } else if (m.type === 'input') {
      if (m.keys) player.keys = m.keys;
      if (typeof m.angle === 'number') player.angle = m.angle;
    } else if (m.type === 'shoot') {
      const now = Date.now();
      if (phase !== 'playing' || !player.inMatch || player.out || player.dead) return;
      if (now - player.lastShot < SHOOT_COOLDOWN) return;
      player.lastShot = now;
      const a = (typeof m.angle === 'number') ? m.angle : player.angle;
      balls.push({
        x: player.x + Math.cos(a) * (PR + 6), y: player.y + Math.sin(a) * (PR + 6),
        vx: Math.cos(a) * BALL_SPEED, vy: Math.sin(a) * BALL_SPEED,
        owner: id, life: BALL_LIFE,
      });
    }
  });
  ws.on('close', () => players.delete(id));
  ws.on('error', () => {});
});

function beginMatch() {
  phase = 'playing'; winnerId = null; balls = []; matchCount = 0;
  for (const p of players.values()) {
    p.inMatch = true; p.out = false; p.dead = false;
    p.lives = LIVES; p.hp = MAXHP; p.score = 0;
    const sp = spawnPoint(); p.x = sp.x; p.y = sp.y;
    matchCount++;
  }
}
function endToLobby() {
  phase = 'lobby'; startAt = 0; winnerId = null; balls = [];
  for (const p of players.values()) { p.inMatch = false; p.out = false; p.dead = false; p.lives = 0; p.score = 0; }
}

// ---- o'yin sikli (30 fps) ----
setInterval(() => {
  const now = Date.now();

  // --- faza boshqaruvi ---
  if (phase === 'lobby') {
    if (players.size >= MIN_PLAYERS) {
      if (!startAt) startAt = now + COUNTDOWN;
      else if (now >= startAt) beginMatch();
    } else {
      startAt = 0; // yetarli emas — sanoqni bekor qilamiz
    }
  } else if (phase === 'over') {
    if (now >= overAt) endToLobby();
  }

  // --- harakat (lobby va playing'da) ---
  for (const p of players.values()) {
    const canMove = (phase === 'lobby') ||
                    (phase === 'playing' && p.inMatch && !p.out && !p.dead);
    // respawn (faqat playing, jon qolgan bo'lsa)
    if (phase === 'playing' && p.inMatch && !p.out && p.dead && now >= p.respawnAt) {
      p.dead = false; p.hp = MAXHP; const sp = spawnPoint(); p.x = sp.x; p.y = sp.y;
    }
    if (!canMove) continue;
    let dx = 0, dy = 0;
    if (p.keys.up) dy -= 1; if (p.keys.down) dy += 1;
    if (p.keys.left) dx -= 1; if (p.keys.right) dx += 1;
    if (dx || dy) {
      const l = Math.hypot(dx, dy); dx /= l; dy /= l;
      let nx = Math.max(PR, Math.min(W - PR, p.x + dx * SPEED));
      let ny = Math.max(PR, Math.min(H - PR, p.y + dy * SPEED));
      let okx = true, oky = true;
      for (const o of obstacles) {
        if (rectHit(nx, p.y, PR, o)) okx = false;
        if (rectHit(p.x, ny, PR, o)) oky = false;
      }
      if (okx) p.x = nx;
      if (oky) p.y = ny;
    }
  }

  // --- qor to'plari (faqat playing) ---
  if (phase === 'playing') {
    const alive = [];
    for (const b of balls) {
      b.x += b.vx; b.y += b.vy; b.life--;
      if (b.life <= 0 || b.x < 0 || b.x > W || b.y < 0 || b.y > H) continue;
      if (obstacles.some(o => rectHit(b.x, b.y, BALL_R, o))) continue;
      let hit = false;
      for (const p of players.values()) {
        if (!p.inMatch || p.out || p.dead || p.id === b.owner) continue;
        const dx = p.x - b.x, dy = p.y - b.y;
        if (dx*dx + dy*dy < (PR + BALL_R) * (PR + BALL_R)) {
          p.hp--; hit = true;
          if (p.hp <= 0) {
            p.lives--;
            const sh = players.get(b.owner); if (sh) sh.score++;
            if (p.lives > 0) { p.dead = true; p.respawnAt = now + RESPAWN; }
            else { p.dead = true; p.out = true; }
          }
          break;
        }
      }
      if (!hit) alive.push(b);
    }
    balls = alive;

    // --- g'olibni aniqlash ---
    const contenders = [...players.values()].filter(p => p.inMatch && !p.out);
    if (matchCount >= 2 && contenders.length <= 1) {
      phase = 'over'; overAt = now + OVER_TIME; startAt = 0;
      winnerId = contenders.length === 1 ? contenders[0].id : null;
    }
  }

  // --- holatni yuborish ---
  const win = winnerId && players.get(winnerId);
  const state = {
    type: 'state', phase,
    need: MIN_PLAYERS, count: players.size,
    startIn: (phase === 'lobby' && startAt) ? Math.max(0, Math.ceil((startAt - now) / 1000)) : 0,
    winner: win ? { name: win.name, color: win.color } : null,
    players: [...players.values()].map(p => ({
      id:p.id, n:p.name, c:p.color, x:Math.round(p.x), y:Math.round(p.y),
      a:+p.angle.toFixed(2), hp:p.hp, l:p.lives, s:p.score,
      d:p.dead, o:p.out, m:p.inMatch,
    })),
    balls: balls.map(b => ({ x:Math.round(b.x), y:Math.round(b.y) })),
  };
  const str = JSON.stringify(state);
  for (const p of players.values()) {
    if (p.ws.readyState === WebSocket.OPEN) p.ws.send(str);
  }
}, 1000 / 30);

server.listen(PORT, () => console.log('❄️  Qor jang (musobaqa) server: http://localhost:' + PORT + '  | kerak: ' + MIN_PLAYERS + ' o\'yinchi'));
