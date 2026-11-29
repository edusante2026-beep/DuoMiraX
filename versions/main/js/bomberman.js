import { db } from "./firebase.js";
import { ref, set, update, onValue } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

/* DuoMiraX Bomberman — Battle Royale / Stage 1. Gráficos originais em Canvas. */
const COLS = 13, ROWS = 11, TILE = 48, PLAYER_RADIUS = 11;
const BASE_SPEED = 256, MIN_SPEED = 128, MAX_SPEED = 512, SPEED_STEP = 32;
const BOMB_FUSE_MS = 2500, FLAME_TIME_MS = 720, ROUND_TIME_MS = 180000;
const ONLINE_PUBLISH_INTERVAL_MS = 100, REMOTE_RENDER_INTERVAL_MS = 1000 / 30;
const REMOTE_STATE_SECTIONS = ["map", "drops", "powerups", "bombs", "flames", "players", "match"];
const PLAYER_INVULNERABLE_MS = 950, ROOEY_INVULNERABLE_MS = 1150;
const DIRS = {
  up: { x: 0, y: -1 }, down: { x: 0, y: 1 },
  left: { x: -1, y: 0 }, right: { x: 1, y: 0 }
};
const OPPOSITE = { up: "down", down: "up", left: "right", right: "left" };
const SPAWNS = { p1: { x: 1, y: 1 }, p2: { x: 11, y: 9 } };
const INPUT_KEYS = {
  ArrowUp: ["p1", "up"], ArrowDown: ["p1", "down"],
  ArrowLeft: ["p1", "left"], ArrowRight: ["p1", "right"],
  KeyW: ["p2", "up"], KeyS: ["p2", "down"],
  KeyA: ["p2", "left"], KeyD: ["p2", "right"]
};

/* Os 26 itens escondidos no Stage 1 clássico. */
const STAGE_ONE_LOOT = [
  "bomb", "bomb", "bomb", "bomb", "bomb", "bomb", "bomb", "bomb",
  "fire", "fire", "fire", "fire", "fire",
  "speed", "speed", "speed", "speed",
  "egg", "egg", "glove", "glove", "punch", "punch", "kick", "kick", "skull"
];
const BONUS_LOOT = [
  "fullFire", "speedDown", "bombPass", "wallPass", "remote",
  "piercing", "mine", "seeker", "vest", "heart"
];
const ROOEYS = [
  { id: "blue", name: "Kerooey", color: "#43aaff", skill: "kick" },
  { id: "yellow", name: "Girooey", color: "#ffd342", skill: "blockKick" },
  { id: "pink", name: "Hanerooey", color: "#ff82bd", skill: "jump" },
  { id: "purple", name: "Magicarooey", color: "#a88bff", skill: "lineBombs" },
  { id: "green", name: "Marooey", color: "#62df73", skill: "dash" },
  { id: "red", name: "Nagurooey", color: "#ff5e62", skill: "stun" }
];
const ITEM_STYLE = {
  bomb: { label: "B", color: "#63d9ff" }, fire: { label: "F", color: "#ff9c38" },
  speed: { label: "S", color: "#77ed86" }, egg: { label: "🥚", color: "#fff0c7" },
  glove: { label: "G", color: "#e4c5ff" }, punch: { label: "P", color: "#ffc0a7" },
  kick: { label: "K", color: "#b6e8ff" }, skull: { label: "☠", color: "#d8dce6" },
  fullFire: { label: "FF", color: "#ff672d" }, speedDown: { label: "−", color: "#e7c76f" },
  bombPass: { label: "BP", color: "#b4ceff" }, wallPass: { label: "WP", color: "#c8a57f" },
  remote: { label: "R", color: "#ffdf73" }, piercing: { label: "PB", color: "#ff7a56" },
  mine: { label: "M", color: "#e5a0ff" }, seeker: { label: "H", color: "#8dffe2" },
  vest: { label: "V", color: "#a8e1ff" }, heart: { label: "♥", color: "#ff8293" }
};

let canvas = null, ctx = null, state = null, running = false, animationFrame = 0;
let lastFrameAt = 0, lastPublishAt = 0, publishBusy = false;
let lastRemoteDrawAt = 0, lastRemoteTimerSecond = -1, onlineReady = false, remoteStateReady = false;
let onlineSession = 0, lastPublishedSignatures = {}, remoteSectionsReceived = new Set();
let onlineMode = false, onlineRoom = "", onlinePlayer = 1, onlineHost = false;
let stateUnsubscribe = null, inputUnsubscribe = null;
let remoteBombToken = 0, remoteActionToken = 0, localBombToken = 0, localActionToken = 0;
let touchControlsBound = false, touchMode = "buttons", activeLocalPlayer = "p1";
let joypadPointerId = null, joypadLastDirection = null, joypadPad = null, joypadStick = null;
const inputs = { p1: { held: null }, p2: { held: null } };

/*
 * O Realtime Database representa arrays vazias como null.
 * Normalizamos cada seção recebida sem baixar o estado completo da arena.
 */
function firebaseList(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    return Object.keys(value)
      .sort((a, b) => Number(a) - Number(b))
      .map((key) => value[key]);
  }
  return [];
}

function normalizeRemotePlayers(value) {
  const players = { ...(value && typeof value === "object" ? value : {}) };
  for (const id of ["p1", "p2"]) {
    const player = players[id];
    if (!player || typeof player !== "object") continue;
    players[id] = {
      ...player,
      abilities: { ...(player.abilities || {}) },
      mount: player.mount || null,
      effect: player.effect || null
    };
  }
  return players;
}

function normalizeRemoteSection(section, value) {
  if (section === "map") {
    return firebaseList(value).map((row) =>
      firebaseList(row).map((cell) => Number(cell) || 0)
    );
  }
  if (section === "players") return normalizeRemotePlayers(value);
  if (section === "flames") {
    return firebaseList(value).map((flame) => ({
      ...flame,
      cells: firebaseList(flame && flame.cells)
    }));
  }
  if (section === "drops" || section === "powerups" || section === "bombs") {
    return firebaseList(value);
  }
  return value && typeof value === "object" ? value : {};
}

function createRemoteState() {
  return {
    stage: 1, map: [], drops: [], powerups: [], bombs: [], flames: [],
    players: {}, gameOver: false, winner: "", startedAt: 0, endsAt: 0,
    nextBombId: 1, lastHudSecond: -1
  };
}


function getColor(id) {
  const fallback = id === "p1" ? "#00e676" : "#ff5265";
  try {
    const value = getComputedStyle(document.documentElement)
      .getPropertyValue(id === "p1" ? "--p1-color" : "--p2-color").trim();
    return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  } catch (error) { return fallback; }
}
function cellAt(px, py) {
  return { x: Math.max(0, Math.min(COLS - 1, Math.floor(px / TILE))),
    y: Math.max(0, Math.min(ROWS - 1, Math.floor(py / TILE))) };
}
function cellCenter(x, y) { return { x: (x + .5) * TILE, y: (y + .5) * TILE }; }
function shuffle(list) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
function makeMap() {
  const map = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
  const candidates = [];
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const border = x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1;
    const pillar = x % 2 === 0 && y % 2 === 0;
    if (border || pillar) { map[y][x] = 1; continue; }
    const safe1 = (x <= 2 && y <= 2) || (x === 3 && y === 1) || (x === 1 && y === 3);
    const safe2 = (x >= 10 && y >= 8) || (x === 9 && y === 9) || (x === 11 && y === 7);
    if (!safe1 && !safe2) candidates.push({ x, y });
  }
  const totalHiddenItems = STAGE_ONE_LOOT.length + BONUS_LOOT.length;
  let blocks = shuffle(candidates).filter(() => Math.random() < .56);
  if (blocks.length < totalHiddenItems) {
    const used = new Set(blocks.map((c) => c.x + "," + c.y));
    for (const c of shuffle(candidates)) {
      if (blocks.length >= totalHiddenItems) break;
      const key = c.x + "," + c.y;
      if (!used.has(key)) { blocks.push(c); used.add(key); }
    }
  }
  blocks = shuffle(blocks);
  blocks.forEach((c) => { map[c.y][c.x] = 2; });
  const drops = shuffle([...STAGE_ONE_LOOT, ...BONUS_LOOT]).map((type, i) => ({
    x: blocks[i].x, y: blocks[i].y, type
  }));
  return { map, drops };
}
function makePlayer(id) {
  const spawn = SPAWNS[id], pos = cellCenter(spawn.x, spawn.y);
  return {
    id, x: pos.x, y: pos.y, lastX: pos.x, lastY: pos.y, color: getColor(id),
    alive: true, lives: 1, direction: id === "p1" ? "down" : "up", walkTime: 0,
    speed: BASE_SPEED, bombLimit: 1, blastRange: 2, invulnerableUntil: 0,
    jumpUntil: 0, stunUntil: 0, dashUntil: 0, nextSkillAt: 0, mount: null,
    effect: null, carryingBombId: "",
    abilities: { glove: false, punch: false, kick: false, bombPass: false,
      wallPass: false, remote: false, piercing: false, mine: false,
      seeker: false, vestUntil: 0 }
  };
}
function resetState() {
  const generated = makeMap(), now = Date.now();
  state = {
    stage: 1, map: generated.map, drops: generated.drops, powerups: [],
    bombs: [], flames: [], players: { p1: makePlayer("p1"), p2: makePlayer("p2") },
    gameOver: false, winner: "", startedAt: now, endsAt: now + ROUND_TIME_MS,
    nextBombId: 1, lastHudSecond: -1
  };
  inputs.p1.held = null; inputs.p2.held = null;
  updateHud(); draw(now);
}
function setStatus(message) {
  const element = document.getElementById("bmStatus");
  if (element && element.textContent !== message) element.textContent = message;
}
function updateHud() {
  if (!state) return;
  const p1 = state.players.p1, p2 = state.players.p2;
  const l1 = document.getElementById("bmPlayer1Lives");
  const l2 = document.getElementById("bmPlayer2Lives");
  const s1 = document.getElementById("bmPlayer1Stats");
  const s2 = document.getElementById("bmPlayer2Stats");
  if (l1) l1.textContent = p1.alive ? p1.lives + (p1.lives === 1 ? " vida" : " vidas") : "Eliminado";
  if (l2) l2.textContent = p2.alive ? p2.lives + (p2.lives === 1 ? " vida" : " vidas") : "Eliminado";
  if (s1) s1.textContent = "B " + p1.bombLimit + " · F " + p1.blastRange + " · S " + (p1.speed / 64).toFixed(1);
  if (s2) s2.textContent = "B " + p2.bombLimit + " · F " + p2.blastRange + " · S " + (p2.speed / 64).toFixed(1);
  if (state.gameOver) setStatus(state.winner);
  else if (onlineMode) setStatus("Multiplayer online · Você é P" + onlinePlayer);
  else setStatus("Estágio 1 · Arena clássica · P1: setas / P2: WASD");
}
function activePlayerId() { return onlineMode ? (onlinePlayer === 2 ? "p2" : "p1") : activeLocalPlayer; }
function isBombAt(x, y, ignoredId = "") {
  return state.bombs.some((b) => b.id !== ignoredId && !b.exploded &&
    !b.carriedBy && b.x === x && b.y === y);
}
function bombOverlapsPlayer(bomb, px, py) {
  const cx = (bomb.x + .5) * TILE + (bomb.slide ? bomb.slide.progress * bomb.slide.dx * TILE : 0);
  const cy = (bomb.y + .5) * TILE + (bomb.slide ? bomb.slide.progress * bomb.slide.dy * TILE : 0);
  return Math.abs(px - cx) < PLAYER_RADIUS + 13 && Math.abs(py - cy) < PLAYER_RADIUS + 13;
}
function blockCanMoveTo(x, y) {
  if (x <= 0 || y <= 0 || x >= COLS - 1 || y >= ROWS - 1 ||
      state.map[y][x] !== 0 || isBombAt(x, y)) return false;
  for (const id of ["p1", "p2"]) {
    const p = state.players[id], c = cellAt(p.x, p.y);
    if (p.alive && c.x === x && c.y === y) return false;
  }
  return true;
}
function pushBlock(x, y, dx, dy) {
  const bx = x + dx, by = y + dy;
  if (!blockCanMoveTo(bx, by)) return false;
  state.map[by][bx] = 2; state.map[y][x] = 0;
  const hidden = state.drops.find((drop) => drop.x === x && drop.y === y);
  if (hidden) { hidden.x = bx; hidden.y = by; }
  return true;
}
function startBombSlide(bomb, dx, dy, tiles) {
  if (!bomb || bomb.exploded || bomb.carriedBy || bomb.slide) return false;
  const nx = bomb.x + dx, ny = bomb.y + dy;
  if (nx <= 0 || ny <= 0 || nx >= COLS - 1 || ny >= ROWS - 1 ||
      state.map[ny][nx] !== 0 || isBombAt(nx, ny, bomb.id)) return false;
  for (const id of ["p1", "p2"]) {
    const p = state.players[id], c = cellAt(p.x, p.y);
    if (p.alive && c.x === nx && c.y === ny) return false;
  }
  bomb.slide = { dx, dy, remaining: Math.max(1, tiles || 1), progress: 0, speed: 390 };
  return true;
}
function tryKickAt(px, py, player, dx, dy) {
  if (!dx && !dy) return false;
  const nx = Math.floor((px + dx * (PLAYER_RADIUS + 4)) / TILE);
  const ny = Math.floor((py + dy * (PLAYER_RADIUS + 4)) / TILE);
  const bomb = state.bombs.find((b) => !b.exploded && !b.carriedBy && b.x === nx && b.y === ny);
  if (!bomb || (!player.abilities.kick && !(player.mount && player.mount.skill === "kick"))) return false;
  return startBombSlide(bomb, dx, dy, 1);
}
function canOccupy(player, px, py, now) {
  const minX = Math.floor((px - PLAYER_RADIUS) / TILE);
  const maxX = Math.floor((px + PLAYER_RADIUS) / TILE);
  const minY = Math.floor((py - PLAYER_RADIUS) / TILE);
  const maxY = Math.floor((py + PLAYER_RADIUS) / TILE);
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    const left = x * TILE, top = y * TILE;
    if (!(px + PLAYER_RADIUS > left && px - PLAYER_RADIUS < left + TILE &&
          py + PLAYER_RADIUS > top && py - PLAYER_RADIUS < top + TILE)) continue;
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
    const tile = state.map[y][x];
    if (tile === 1) return false;
    if (tile === 2 && !player.abilities.wallPass) {
      if (player.mount && player.mount.skill === "blockKick") {
        const d = DIRS[player.direction] || DIRS.down;
        if (pushBlock(x, y, d.x, d.y)) continue;
      }
      return false;
    }
    for (const bomb of state.bombs) {
      if (bomb.exploded || bomb.carriedBy || bomb.x !== x || bomb.y !== y) continue;
      if (!bombOverlapsPlayer(bomb, px, py)) continue;
      if (player.abilities.bombPass || (bomb.passThrough || []).includes(player.id)) continue;
      tryKickAt(px, py, player, Math.sign(px - player.x), Math.sign(py - player.y));
      return false;
    }
  }
  const other = state.players[player.id === "p1" ? "p2" : "p1"];
  return !(other.alive && Math.hypot(other.x - px, other.y - py) < PLAYER_RADIUS * 2);
}
function movePlayer(player, dt, now) {
  if (!player.alive || now < player.stunUntil) return;
  let direction = inputs[player.id].held;
  if (!direction) return;
  if (player.effect && player.effect.type === "invert") direction = OPPOSITE[direction];
  const vector = DIRS[direction];
  if (!vector) return;
  player.direction = direction;
  let speed = player.speed * (192 / 256);
  if (player.effect && player.effect.type === "slow") speed *= .55;
  if (player.effect && player.effect.type === "fast") speed *= 1.45;
  if (player.mount && player.mount.skill === "dash" && now < player.dashUntil) speed *= 2.3;
  else if (player.mount && player.mount.skill === "dash") speed *= 1.12;
  let remaining = Math.min(14, speed * dt);
  while (remaining > 0) {
    const step = Math.min(remaining, 7);
    const nx = player.x + vector.x * step, ny = player.y + vector.y * step;
    if (!canOccupy(player, nx, ny, now)) break;
    player.x = nx; player.y = ny; remaining -= step;
  }
  if (player.x !== player.lastX || player.y !== player.lastY) player.walkTime += dt * 13;
  player.lastX = player.x; player.lastY = player.y;
}
function currentBombCount(id) { return state.bombs.filter((b) => !b.exploded && b.owner === id).length; }
function placeBomb(id, now = Date.now(), forcedType = "") {
  if (!running || !state || state.gameOver) return false;
  const player = state.players[id];
  if (!player.alive || (player.effect && player.effect.type === "noBomb") ||
      currentBombCount(id) >= player.bombLimit) return false;
  const c = cellAt(player.x, player.y);
  if (isBombAt(c.x, c.y)) return false;
  const mine = forcedType === "mine" || player.abilities.mine;
  const remote = !mine && player.abilities.remote;
  state.bombs.push({
    id: "b" + state.nextBombId++, x: c.x, y: c.y, owner: id,
    range: player.blastRange, createdAt: now, detonateAt: mine || remote ? 0 : now + BOMB_FUSE_MS,
    mine, remote, piercing: player.abilities.piercing, seeker: player.abilities.seeker,
    exploded: false, passThrough: [id], carriedBy: "", slide: null, flight: null,
    mineExpiresAt: mine ? now + 12000 : 0, lastSeekerStep: now
  });
  return true;
}
function revealDrop(x, y) {
  const index = state.drops.findIndex((drop) => drop.x === x && drop.y === y);
  if (index < 0) return;
  const hidden = state.drops.splice(index, 1)[0];
  state.powerups.push({ x, y, type: hidden.type, bornAt: Date.now() });
}
function checkGameOver() {
  if (state.gameOver) return;
  const a = state.players.p1.alive, b = state.players.p2.alive;
  if (a && b) return;
  state.gameOver = true;
  state.winner = !a && !b ? "Empate!" : (a ? "Jogador 1 venceu!" : "Jogador 2 venceu!");
  inputs.p1.held = null; inputs.p2.held = null; updateHud();
}
function damagePlayers(cells, now) {
  for (const id of ["p1", "p2"]) {
    const p = state.players[id];
    if (!p.alive || now < p.invulnerableUntil || now < p.jumpUntil) continue;
    const hit = cells.some((c) => {
      const left = c.x * TILE, top = c.y * TILE;
      return p.x + PLAYER_RADIUS > left && p.x - PLAYER_RADIUS < left + TILE &&
        p.y + PLAYER_RADIUS > top && p.y - PLAYER_RADIUS < top + TILE;
    });
    if (!hit) continue;
    if (p.abilities.vestUntil > now) {
      p.abilities.vestUntil = 0; p.invulnerableUntil = now + PLAYER_INVULNERABLE_MS;
    } else if (p.mount) {
      p.mount = null; p.invulnerableUntil = now + ROOEY_INVULNERABLE_MS;
    } else if (p.lives > 1) {
      p.lives--; p.invulnerableUntil = now + PLAYER_INVULNERABLE_MS;
    } else {
      p.alive = false; p.deathAt = now;
    }
  }
  updateHud(); checkGameOver();
}
function explodeBomb(bomb, now) {
  if (!bomb || bomb.exploded) return;
  bomb.exploded = true;
  const cells = [{ x: bomb.x, y: bomb.y }];
  for (const [dx, dy] of [[0,-1],[0,1],[-1,0],[1,0]]) {
    for (let distance = 1; distance <= bomb.range; distance++) {
      const x = bomb.x + dx * distance, y = bomb.y + dy * distance;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS || state.map[y][x] === 1) break;
      cells.push({ x, y });
      const chain = state.bombs.find((b) => b.id !== bomb.id && !b.exploded &&
        !b.carriedBy && b.x === x && b.y === y);
      if (chain) explodeBomb(chain, now);
      if (state.map[y][x] === 2) {
        state.map[y][x] = 0; revealDrop(x, y);
        if (!bomb.piercing) break;
      }
    }
  }
  state.flames.push({ cells, startedAt: now, expiresAt: now + FLAME_TIME_MS });
  damagePlayers(cells, now);
}
function performGloveAction(player, now) {
  if (!player.carryingBombId) {
    const c = cellAt(player.x, player.y), d = DIRS[player.direction] || DIRS.down;
    const bomb = state.bombs.find((b) => !b.exploded && !b.carriedBy &&
      ((b.x === c.x && b.y === c.y) || (b.x === c.x + d.x && b.y === c.y + d.y)));
    if (!bomb) return false;
    bomb.carriedBy = player.id; player.carryingBombId = bomb.id; return true;
  }
  const bomb = state.bombs.find((b) => b.id === player.carryingBombId);
  player.carryingBombId = "";
  if (!bomb) return false;
  const d = DIRS[player.direction] || DIRS.down, c = cellAt(player.x, player.y);
  let destination = { x: c.x, y: c.y };
  for (let i = 1; i <= 3; i++) {
    const x = c.x + d.x * i, y = c.y + d.y * i;
    if (x <= 0 || y <= 0 || x >= COLS - 1 || y >= ROWS - 1 ||
        state.map[y][x] !== 0 || isBombAt(x, y, bomb.id)) break;
    destination = { x, y };
  }
  bomb.carriedBy = ""; bomb.passThrough = [player.id];
  const from = cellCenter(c.x, c.y), to = cellCenter(destination.x, destination.y);
  bomb.flight = { fromX: from.x, fromY: from.y, toX: to.x, toY: to.y,
    startedAt: now, endsAt: now + 330 };
  bomb.x = destination.x; bomb.y = destination.y;
  return true;
}
function punchBomb(player) {
  const d = DIRS[player.direction] || DIRS.down, c = cellAt(player.x, player.y);
  const bomb = state.bombs.find((b) => !b.exploded && !b.carriedBy &&
    b.x === c.x + d.x && b.y === c.y + d.y);
  return bomb ? startBombSlide(bomb, d.x, d.y, 3) : false;
}
function useRooeySkill(player, now) {
  if (!player.mount || now < player.nextSkillAt) return false;
  const skill = player.mount.skill;
  if (skill === "jump") {
    player.jumpUntil = now + 680; player.nextSkillAt = now + 3800; return true;
  }
  if (skill === "dash") {
    player.dashUntil = now + 560; player.nextSkillAt = now + 2600; return true;
  }
  if (skill === "lineBombs") {
    const d = DIRS[player.direction] || DIRS.down, c = cellAt(player.x, player.y);
    let placed = false;
    for (let i = 0; i < 3; i++) {
      const x = c.x + d.x * i, y = c.y + d.y * i;
      if (x <= 0 || y <= 0 || x >= COLS - 1 || y >= ROWS - 1 ||
          state.map[y][x] !== 0 || isBombAt(x, y) || currentBombCount(player.id) >= player.bombLimit) break;
      state.bombs.push({
        id: "b" + state.nextBombId++, x, y, owner: player.id, range: player.blastRange,
        createdAt: now, detonateAt: now + BOMB_FUSE_MS, mine: false, remote: false,
        piercing: player.abilities.piercing, seeker: false, exploded: false,
        passThrough: [player.id], carriedBy: "", slide: null, flight: null,
        mineExpiresAt: 0, lastSeekerStep: now
      });
      placed = true;
    }
    player.nextSkillAt = now + 2400; return placed;
  }
  if (skill === "stun") {
    const other = state.players[player.id === "p1" ? "p2" : "p1"];
    const d = DIRS[player.direction] || DIRS.down;
    const dx = other.x - player.x, dy = other.y - player.y;
    const front = (d.x && Math.sign(dx) === d.x && Math.abs(dy) < TILE * .8) ||
      (d.y && Math.sign(dy) === d.y && Math.abs(dx) < TILE * .8);
    player.nextSkillAt = now + 4200;
    if (other.alive && front && Math.hypot(dx, dy) <= TILE * 2.4) {
      other.stunUntil = now + 1250; return true;
    }
    return false;
  }
  return false;
}
function performAction(id, now = Date.now()) {
  if (!state || state.gameOver) return;
  const p = state.players[id];
  if (!p.alive) return;
  if (p.mount && p.mount.skill !== "kick" && p.mount.skill !== "blockKick") {
    if (useRooeySkill(p, now)) return;
  }
  if (p.abilities.glove && performGloveAction(p, now)) return;
  if (p.abilities.punch && punchBomb(p)) return;
  if (p.abilities.remote) {
    state.bombs.filter((b) => b.owner === id && b.remote && !b.exploded)
      .forEach((b) => explodeBomb(b, now));
  }
}
function clearPlayerEffect(player) {
  if (!player || !player.effect) return;
  if (player.effect.type === "tinyFlame" &&
      Number.isFinite(player.effect.previousBlastRange)) {
    player.blastRange = player.effect.previousBlastRange;
  }
  player.effect = null;
}

function randomSkullEffect(player, now) {
  clearPlayerEffect(player);
  const types = ["invert", "slow", "fast", "tinyFlame", "autoBomb", "noBomb"];
  const type = types[Math.floor(Math.random() * types.length)];
  const effect = { type, expiresAt: now + 11500, nextAutoBombAt: now + 2500 };
  if (type === "tinyFlame") {
    effect.previousBlastRange = player.blastRange;
    player.blastRange = Math.max(1, player.blastRange - 1);
  }
  player.effect = effect;
}
function applyPowerup(player, item, now) {
  if (item.type !== "skull" && player.effect) clearPlayerEffect(player);
  if (item.type === "bomb") player.bombLimit = Math.min(8, player.bombLimit + 1);
  else if (item.type === "fire") player.blastRange = Math.min(8, player.blastRange + 1);
  else if (item.type === "speed") player.speed = Math.min(MAX_SPEED, player.speed + SPEED_STEP);
  else if (item.type === "speedDown") player.speed = Math.max(MIN_SPEED, player.speed - SPEED_STEP);
  else if (item.type === "fullFire") player.blastRange = 8;
  else if (item.type === "egg") {
    const rooey = ROOEYS[Math.floor(Math.random() * ROOEYS.length)];
    player.mount = { id: rooey.id, name: rooey.name, color: rooey.color, skill: rooey.skill };
  } else if (item.type === "glove") player.abilities.glove = true;
  else if (item.type === "punch") player.abilities.punch = true;
  else if (item.type === "kick") player.abilities.kick = true;
  else if (item.type === "bombPass") player.abilities.bombPass = true;
  else if (item.type === "wallPass") player.abilities.wallPass = true;
  else if (item.type === "remote") player.abilities.remote = true;
  else if (item.type === "piercing") player.abilities.piercing = true;
  else if (item.type === "mine") player.abilities.mine = true;
  else if (item.type === "seeker") player.abilities.seeker = true;
  else if (item.type === "vest") player.abilities.vestUntil = now + 16000;
  else if (item.type === "heart") player.lives = Math.min(2, player.lives + 1);
  else if (item.type === "skull") randomSkullEffect(player, now);
  updateHud();
}
function collectPowerups(now) {
  for (const id of ["p1", "p2"]) {
    const p = state.players[id];
    if (!p.alive) continue;
    const c = cellAt(p.x, p.y);
    const i = state.powerups.findIndex((item) => item.x === c.x && item.y === c.y);
    if (i >= 0) applyPowerup(p, state.powerups.splice(i, 1)[0], now);
  }
}
function updatePlayers(dt, now) {
  for (const id of ["p1", "p2"]) {
    const p = state.players[id];
    if (!p.alive) continue;
    if (p.effect && now >= p.effect.expiresAt) {
      clearPlayerEffect(p);
    }
    if (p.effect && p.effect.type === "autoBomb" && now >= p.effect.nextAutoBombAt) {
      placeBomb(id, now); p.effect.nextAutoBombAt = now + 2800;
    }
    if (p.mount && p.mount.skill === "kick" && inputs[id].held) {
      const d = DIRS[p.direction] || DIRS.down, c = cellAt(p.x, p.y);
      const b = state.bombs.find((item) => !item.exploded && !item.carriedBy &&
        item.x === c.x + d.x && item.y === c.y + d.y);
      if (b && !b.slide) startBombSlide(b, d.x, d.y, 1);
    }
    movePlayer(p, dt, now);
  }
  const a = state.players.p1, b = state.players.p2;
  if (a.alive && b.alive && Math.hypot(a.x - b.x, a.y - b.y) < 25) {
    if (a.effect && !b.effect) { b.effect = a.effect; a.effect = null; }
    else if (b.effect && !a.effect) { a.effect = b.effect; b.effect = null; }
  }
}
function damagePlayersInFlames(now) {
  if (!state.flames.length) return;
  for (const flame of state.flames) {
    if (now >= flame.expiresAt) continue;
    damagePlayers(flame.cells, now);
  }
}
function updateBombs(dt, now) {
  for (const bomb of state.bombs.slice()) {
    if (bomb.exploded) continue;
    if (bomb.carriedBy) {
      const carrier = state.players[bomb.carriedBy];
      if (carrier && carrier.alive) {
        const c = cellAt(carrier.x, carrier.y); bomb.x = c.x; bomb.y = c.y;
      } else bomb.carriedBy = "";
    }
    if (bomb.slide) {
      bomb.slide.progress += bomb.slide.speed * dt / TILE;
      while (bomb.slide && bomb.slide.progress >= 1) {
        bomb.x += bomb.slide.dx; bomb.y += bomb.slide.dy;
        bomb.slide.progress -= 1; bomb.slide.remaining--;
        const nx = bomb.x + bomb.slide.dx, ny = bomb.y + bomb.slide.dy;
        if (bomb.slide.remaining <= 0 || nx <= 0 || ny <= 0 ||
            nx >= COLS - 1 || ny >= ROWS - 1 ||
            state.map[ny][nx] !== 0 || isBombAt(nx, ny, bomb.id)) bomb.slide = null;
      }
    }
    if (bomb.seeker && now - bomb.lastSeekerStep > 320) {
      bomb.lastSeekerStep = now;
      const target = state.players[bomb.owner === "p1" ? "p2" : "p1"];
      if (target && target.alive && !bomb.slide && !bomb.carriedBy) {
        const c = cellAt(target.x, target.y);
        const dx = Math.sign(c.x - bomb.x), dy = Math.sign(c.y - bomb.y);
        const options = Math.abs(dx) >= Math.abs(dy) ? [[dx,0],[0,dy]] : [[0,dy],[dx,0]];
        for (const d of options) {
          const nx = bomb.x + d[0], ny = bomb.y + d[1];
          if ((d[0] || d[1]) && nx > 0 && ny > 0 && nx < COLS - 1 && ny < ROWS - 1 &&
              state.map[ny][nx] === 0 && !isBombAt(nx, ny, bomb.id)) {
            bomb.x = nx; bomb.y = ny; break;
          }
        }
      }
    }
    if (bomb.mine) {
      const enemy = state.players[bomb.owner === "p1" ? "p2" : "p1"];
      const c = enemy.alive ? cellAt(enemy.x, enemy.y) : { x: -1, y: -1 };
      if ((c.x === bomb.x && c.y === bomb.y) || now >= bomb.mineExpiresAt) explodeBomb(bomb, now);
    } else if (!bomb.remote && now >= bomb.detonateAt) explodeBomb(bomb, now);

    if (bomb.flight && now >= bomb.flight.endsAt) bomb.flight = null;
    for (const id of ["p1", "p2"]) if ((bomb.passThrough || []).includes(id)) {
      const p = state.players[id];
      if (!p.alive || !bombOverlapsPlayer(bomb, p.x, p.y))
        bomb.passThrough = bomb.passThrough.filter((value) => value !== id);
    }
  }
  state.bombs = state.bombs.filter((b) => !b.exploded);
  state.flames = state.flames.filter((f) => now < f.expiresAt);
}
function updateRoundTimer(now) {
  if (!state) return;
  const left = Math.max(0, state.endsAt - now);
  const seconds = Math.ceil(left / 1000);
  const timer = document.getElementById("bmTimer");
  if (timer) {
    const value = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    if (timer.textContent !== value) timer.textContent = value;
  }
  return left;
}
function update(now, dt) {
  if (!state || state.gameOver) return;
  updatePlayers(dt, now);
  collectPowerups(now);
  updateBombs(dt, now);
  damagePlayersInFlames(now);
  const left = updateRoundTimer(now);
  if (left <= 0) {
    state.gameOver = true;
    const a = state.players.p1.alive, b = state.players.p2.alive;
    state.winner = a && b ? "Tempo esgotado · Empate!" : (a ? "Jogador 1 venceu!" : "Jogador 2 venceu!");
    updateHud();
  }
}
function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function drawTile(x, y, tile) {
  const px = x * TILE, py = y * TILE;
  if (tile === 0) {
    ctx.fillStyle = (x + y) % 2 ? "#1c323c" : "#182c35";
    ctx.fillRect(px, py, TILE, TILE);
    ctx.fillStyle = "rgba(115,169,163,.08)";
    ctx.fillRect(px + 4, py + 4, TILE - 8, TILE - 8);
    ctx.strokeStyle = "rgba(117,181,168,.16)";
    ctx.strokeRect(px + .5, py + .5, TILE - 1, TILE - 1);
  } else if (tile === 1) {
    ctx.fillStyle = "#536a70"; ctx.fillRect(px, py, TILE, TILE);
    ctx.fillStyle = "#71898b"; ctx.fillRect(px + 3, py + 3, TILE - 6, 8);
    ctx.fillStyle = "#354b54"; ctx.fillRect(px + 3, py + 13, TILE - 6, TILE - 16);
    ctx.strokeStyle = "#9ab0a9"; ctx.strokeRect(px + 4.5, py + 4.5, TILE - 9, TILE - 9);
  } else {
    ctx.fillStyle = "#8c512d"; ctx.fillRect(px + 2, py + 2, TILE - 4, TILE - 4);
    ctx.fillStyle = "#c17c40"; ctx.fillRect(px + 5, py + 5, TILE - 10, 13);
    ctx.fillStyle = "#a56332"; ctx.fillRect(px + 5, py + 19, TILE - 10, TILE - 24);
    ctx.strokeStyle = "#e4a35b"; ctx.lineWidth = 2;
    ctx.strokeRect(px + 6, py + 6, TILE - 12, TILE - 12);
    ctx.strokeStyle = "#704021"; ctx.lineWidth = 3; ctx.beginPath();
    ctx.moveTo(px + 12, py + 25); ctx.lineTo(px + 22, py + 18); ctx.lineTo(px + 29, py + 28);
    ctx.moveTo(px + 34, py + 9); ctx.lineTo(px + 27, py + 17); ctx.stroke();
    ctx.fillStyle = "#e0aa64"; ctx.fillRect(px + 10, py + 10, 6, 4); ctx.fillRect(px + 31, py + 34, 7, 4);
  }
}
function drawPowerup(item, now) {
  const style = ITEM_STYLE[item.type] || { label: "?", color: "#fff" };
  const cx = (item.x + .5) * TILE;
  const cy = (item.y + .5) * TILE + Math.sin(now / 170 + item.x + item.y) * 2.5;
  ctx.save(); ctx.translate(cx, cy); ctx.scale(1 + Math.sin(now / 125) * .045, 1 + Math.sin(now / 125) * .045);
  ctx.fillStyle = "rgba(0,0,0,.28)"; ctx.beginPath(); ctx.ellipse(0, 14, 14, 4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = style.color; ctx.strokeStyle = "#fff7dc"; ctx.lineWidth = 2;
  rr(-14, -14, 28, 28, 7); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#10202a"; ctx.font = "900 " + (style.label.length > 1 ? "11px" : "16px") + " system-ui";
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(style.label, 0, 1); ctx.restore();
}
function drawEgg(x, y, now) {
  const cx = (x + .5) * TILE, cy = (y + .5) * TILE + Math.sin(now / 190 + x) * 2;
  ctx.save(); ctx.translate(cx, cy);
  ctx.fillStyle = "rgba(0,0,0,.25)"; ctx.beginPath(); ctx.ellipse(0, 13, 14, 4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#fff0c7"; ctx.beginPath(); ctx.ellipse(0, 0, 11, 15, -.08, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#d7b985"; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = "#c89c65"; ctx.beginPath(); ctx.ellipse(-2, -6, 3, 2, -.4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function drawBomb(bomb, now) {
  let cx = (bomb.x + .5) * TILE, cy = (bomb.y + .5) * TILE;
  if (bomb.slide) { cx += bomb.slide.progress * bomb.slide.dx * TILE; cy += bomb.slide.progress * bomb.slide.dy * TILE; }
  if (bomb.carriedBy) {
    const carrier = state.players[bomb.carriedBy];
    if (carrier) { cx = carrier.x; cy = carrier.y - 22; }
  }
  if (bomb.flight && now < bomb.flight.endsAt) {
    const t = (now - bomb.flight.startedAt) / (bomb.flight.endsAt - bomb.flight.startedAt);
    cx = bomb.flight.fromX + (bomb.flight.toX - bomb.flight.fromX) * t;
    cy = bomb.flight.fromY + (bomb.flight.toY - bomb.flight.fromY) * t - Math.sin(t * Math.PI) * 38;
  }
  const remain = bomb.detonateAt ? bomb.detonateAt - now : 0;
  const pulse = remain > 0 && remain < 850 && Math.floor(now / 95) % 2 === 0;
  ctx.save(); ctx.translate(cx, cy + Math.sin(now / 95 + bomb.x) * 1.2);
  ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.beginPath(); ctx.ellipse(0, 14, 16, 5, 0, 0, Math.PI * 2); ctx.fill();
  const gradient = ctx.createRadialGradient(-5, -8, 2, 0, 0, 17);
  gradient.addColorStop(0, pulse ? "#fff1a0" : "#5d6b70");
  gradient.addColorStop(.45, pulse ? "#ff9a45" : "#26363d"); gradient.addColorStop(1, "#0c171d");
  ctx.fillStyle = gradient; ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#9eb0ad"; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.strokeStyle = "#d1b48a"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(4, -12); ctx.lineTo(10, -20); ctx.stroke();
  ctx.fillStyle = pulse ? "#fff4a1" : "#ffcb55"; ctx.beginPath(); ctx.arc(11, -21, 4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function drawFlames(flame, now) {
  const alpha = Math.max(.2, Math.min(1, (flame.expiresAt - now) / FLAME_TIME_MS));
  const active = new Set(flame.cells.map((c) => c.x + "," + c.y));
  for (const c of flame.cells) {
    const px = c.x * TILE, py = c.y * TILE, cx = px + TILE / 2, cy = py + TILE / 2;
    const flicker = .9 + Math.sin(now / 38 + c.x * 2 + c.y) * .08;
    const up = active.has(c.x + "," + (c.y - 1)), down = active.has(c.x + "," + (c.y + 1));
    const left = active.has((c.x - 1) + "," + c.y), right = active.has((c.x + 1) + "," + c.y);
    ctx.save(); ctx.globalAlpha = alpha;
    ctx.fillStyle = "rgba(255,87,26," + flicker + ")";
    rr(px + 5, py + 5, TILE - 10, TILE - 10, 13); ctx.fill();
    if (up) ctx.fillRect(cx - 9, py, 18, 18);
    if (down) ctx.fillRect(cx - 9, py + TILE - 18, 18, 18);
    if (left) ctx.fillRect(px, cy - 9, 18, 18);
    if (right) ctx.fillRect(px + TILE - 18, cy - 9, 18, 18);
    ctx.fillStyle = "rgba(255,205,65,.96)"; rr(px + 13, py + 13, TILE - 26, TILE - 26, 9); ctx.fill();
    ctx.fillStyle = "rgba(255,246,186,.9)"; rr(px + 20, py + 20, TILE - 40, TILE - 40, 5); ctx.fill();
    ctx.restore();
  }
}
function drawRooey(player, now) {
  if (!player.mount) return;
  const cx = player.x, cy = player.y + 8 + Math.sin(now / 90 + player.walkTime) * 1.5, color = player.mount.color;
  ctx.save(); ctx.translate(cx, cy);
  ctx.fillStyle = "rgba(0,0,0,.3)"; ctx.beginPath(); ctx.ellipse(0, 17, 17, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 7; ctx.lineCap = "round"; ctx.beginPath();
  ctx.moveTo(-10, 3); ctx.quadraticCurveTo(-23, 9, -24, 19); ctx.stroke();
  ctx.fillStyle = color; ctx.beginPath(); ctx.ellipse(0, 1, 15, 16, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(0, -13, 12, 11, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(-8, -24, 4, 10, -.2, 0, Math.PI * 2); ctx.ellipse(8, -24, 4, 10, .2, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#fff0dd"; ctx.beginPath(); ctx.ellipse(0, -9, 7, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#16252b"; ctx.beginPath(); ctx.arc(-4, -15, 2, 0, Math.PI * 2); ctx.arc(4, -15, 2, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#fff0dd"; ctx.beginPath(); ctx.ellipse(-8, 13, 6, 4, -.2, 0, Math.PI * 2); ctx.ellipse(9, 13, 6, 4, .2, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function drawPlayer(player, now) {
  if (!player.alive) {
    if (now - (player.deathAt || now) < 650) {
      ctx.save(); ctx.globalAlpha = 1 - (now - (player.deathAt || now)) / 650;
      ctx.fillStyle = player.color; ctx.font = "900 27px system-ui"; ctx.textAlign = "center";
      ctx.fillText("✦", player.x, player.y - (now - player.deathAt) * .045); ctx.restore();
    }
    return;
  }
  if (now < player.invulnerableUntil && Math.floor(now / 90) % 2 === 0) return;
  const moving = !!inputs[player.id].held && now >= player.stunUntil;
  const step = moving ? Math.sin(player.walkTime * 2) : 0;
  const bob = moving ? Math.abs(step) * 2 : Math.sin(now / 330) * .8;
  const cx = player.x, cy = player.y - bob - (now < player.jumpUntil ? 13 : 0);
  drawRooey(player, now);
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,.32)"; ctx.beginPath(); ctx.ellipse(cx, player.y + 14, 13, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#e9f1eb"; rr(cx - 10, cy - 8, 20, 21, 6); ctx.fill();
  ctx.fillStyle = player.color; rr(cx - 12, cy - 18, 24, 20, 8); ctx.fill();
  ctx.fillStyle = "#fff4d8"; rr(cx - 7, cy - 12, 14, 8, 4); ctx.fill();
  ctx.fillStyle = "#172a31";
  const eyeX = player.direction === "left" ? -4 : (player.direction === "right" ? 4 : 0);
  const eyeY = player.direction === "up" ? -8 : -5;
  ctx.beginPath(); ctx.arc(cx + eyeX - 3, cy + eyeY, 1.8, 0, Math.PI * 2);
  ctx.arc(cx + eyeX + 3, cy + eyeY, 1.8, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = player.color; rr(cx - 15, cy - 2 + step * 2, 6, 12, 3); ctx.fill();
  rr(cx + 9, cy - 2 - step * 2, 6, 12, 3); ctx.fill();
  ctx.fillStyle = "#24333a"; rr(cx - 9, cy + 10 + Math.abs(step) * 2, 7, 5, 2); ctx.fill();
  rr(cx + 2, cy + 10 - Math.abs(step) * 2, 7, 5, 2); ctx.fill();
  if (player.carryingBombId) {
    ctx.fillStyle = "#18252b"; ctx.beginPath(); ctx.arc(cx, cy - 27, 9, 0, Math.PI * 2); ctx.fill();
  }
  if (player.effect) {
    ctx.strokeStyle = "#f5e8ff"; ctx.lineWidth = 2; ctx.beginPath();
    ctx.arc(cx, cy - 24, 18 + Math.sin(now / 90) * 2, 0, Math.PI * 2); ctx.stroke();
  }
  if (now < player.stunUntil) {
    ctx.fillStyle = "#fff4a6"; ctx.font = "bold 15px system-ui"; ctx.textAlign = "center";
    ctx.fillText("★", cx, cy - 29);
  }
  ctx.restore();
}
function draw(now) {
  if (!ctx || !state) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = "#10232d";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const map = firebaseList(state.map);
  for (let y = 0; y < ROWS; y++) {
    const row = firebaseList(map[y]);
    for (let x = 0; x < COLS; x++) drawTile(x, y, Number(row[x]) || 0);
  }
  for (const item of firebaseList(state.powerups)) {
    if (item.type === "egg") drawEgg(item.x, item.y, now);
    else drawPowerup(item, now);
  }
  for (const flame of firebaseList(state.flames)) drawFlames({ ...flame, cells: firebaseList(flame.cells) }, now);
  for (const bomb of firebaseList(state.bombs)) drawBomb(bomb, now);
  const players = state.players || {};
  if (players.p1) drawPlayer(players.p1, now);
  if (players.p2) drawPlayer(players.p2, now);
  if (state.gameOver) {
    ctx.fillStyle = "rgba(4,12,17,.78)"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.font = "900 31px system-ui";
    ctx.fillText(state.winner, canvas.width / 2, canvas.height / 2 - 8);
    ctx.fillStyle = "#c3d8d7"; ctx.font = "600 15px system-ui";
    ctx.fillText("Reinicie para uma nova batalha", canvas.width / 2, canvas.height / 2 + 25);
  }
}
function gameRef(roomName = onlineRoom) {
  return ref(db, "rooms/" + roomName + "/bomberman/state");
}
function gameSectionRef(section, roomName = onlineRoom) {
  return ref(db, "rooms/" + roomName + "/bomberman/state/" + section);
}
function playerInputRef(id) { return ref(db, "rooms/" + onlineRoom + "/bomberman/inputs/" + id); }
function onlinePlayerId() { return onlinePlayer === 2 ? "p2" : "p1"; }

function getOnlineStateSnapshot() {
  return {
    map: state.map,
    drops: state.drops,
    powerups: state.powerups,
    bombs: state.bombs,
    flames: state.flames,
    players: state.players,
    match: {
      stage: state.stage,
      gameOver: state.gameOver,
      winner: state.winner,
      startedAt: state.startedAt,
      endsAt: state.endsAt,
      nextBombId: state.nextBombId,
      lastHudSecond: state.lastHudSecond
    }
  };
}

function getOnlineStateSignatures(snapshot) {
  const signatures = {};
  for (const section of REMOTE_STATE_SECTIONS) {
    signatures[section] = JSON.stringify(snapshot[section]);
  }
  return signatures;
}

function writeFullOnlineState(session = onlineSession, roomName = onlineRoom) {
  const snapshot = getOnlineStateSnapshot();
  const signatures = getOnlineStateSignatures(snapshot);
  return set(gameRef(roomName), snapshot).then(() => {
    if (!running || !onlineHost || session !== onlineSession || roomName !== onlineRoom) return;
    lastPublishedSignatures = signatures;
    onlineReady = true;
  });
}

function publishOnlineState() {
  if (!onlineMode || !onlineHost || !onlineReady || !state || publishBusy) return;
  const session = onlineSession;
  const roomName = onlineRoom;
  const snapshot = getOnlineStateSnapshot();
  const patch = {};
  const changedSignatures = {};

  for (const section of REMOTE_STATE_SECTIONS) {
    const signature = JSON.stringify(snapshot[section]);
    if (signature !== lastPublishedSignatures[section]) {
      patch[section] = snapshot[section];
      changedSignatures[section] = signature;
    }
  }
  if (!Object.keys(patch).length) return;

  publishBusy = true;
  update(gameRef(roomName), patch)
    .then(() => {
      if (session === onlineSession && roomName === onlineRoom) {
        Object.assign(lastPublishedSignatures, changedSignatures);
      }
    })
    .catch(() => {
      if (session === onlineSession) setStatus("Falha ao sincronizar a partida");
    })
    .finally(() => {
      if (session === onlineSession) publishBusy = false;
    });
}

function watchRemoteState() {
  const session = onlineSession;
  const roomName = onlineRoom;
  const unsubscribers = REMOTE_STATE_SECTIONS.map((section) =>
    onValue(gameSectionRef(section, roomName), (snapshot) => {
      if (!running || onlineHost || session !== onlineSession || roomName !== onlineRoom) return;
      if (!state) state = createRemoteState();

      if (section === "match") {
        Object.assign(state, normalizeRemoteSection(section, snapshot.val()));
      } else {
        state[section] = normalizeRemoteSection(section, snapshot.val());
      }
      remoteSectionsReceived.add(section);

      const playersReady = Boolean(state.players && state.players.p1 && state.players.p2);
      if (!playersReady) {
        remoteStateReady = false;
        setStatus("Aguardando o tabuleiro do anfitrião...");
        return;
      }
      if (remoteSectionsReceived.size !== REMOTE_STATE_SECTIONS.length) return;

      if (!remoteStateReady) {
        remoteStateReady = true;
        updateHud();
        setStatus("Partida sincronizada · Você é P" + onlinePlayer);
      } else if (section === "players" || section === "match") {
        updateHud();
      }
    }, (error) => {
      if (session !== onlineSession) return;
      console.error("Falha na seção online do Bomberman:", section, error);
      setStatus("Sem conexão com a partida · verifique a internet");
    })
  );
  stateUnsubscribe = () => unsubscribers.forEach((unsubscribe) => unsubscribe());
}

function syncOnlineInput() {
  if (!onlineMode || onlineHost || !onlineRoom) return;
  const id = onlinePlayerId();
  set(playerInputRef(id), {
    direction: inputs[id].held || "",
    bombToken: localBombToken,
    actionToken: localActionToken
  }).catch(() => setStatus("Conexão instável · tentando enviar comando"));
}
function setPlayerDirection(id, direction) {
  if (!DIRS[direction] || !running || inputs[id].held === direction) return;
  inputs[id].held = direction;
  if (onlineMode && !onlineHost && id === onlinePlayerId()) syncOnlineInput();
}
function releasePlayerDirection(id) {
  if (inputs[id].held === null) return;
  inputs[id].held = null;
  if (onlineMode && !onlineHost && id === onlinePlayerId()) syncOnlineInput();
}
function requestBomb(id) {
  if (!running || (!state && !onlineMode) || (onlineMode && id !== onlinePlayerId())) return;
  if (onlineMode && !onlineHost) { localBombToken++; syncOnlineInput(); return; }
  placeBomb(id);
}
function requestAction(id) {
  if (!running || (!state && !onlineMode) || (onlineMode && id !== onlinePlayerId())) return;
  if (onlineMode && !onlineHost) { localActionToken++; syncOnlineInput(); return; }
  performAction(id);
}
function watchRemoteInput(session = onlineSession, roomName = onlineRoom) {
  const inputRef = ref(db, "rooms/" + roomName + "/bomberman/inputs/p2");
  inputUnsubscribe = onValue(inputRef, (snapshot) => {
    if (!onlineHost || !running || session !== onlineSession || roomName !== onlineRoom) return;
    const value = snapshot.val() || {};
    const direction = DIRS[value.direction] ? value.direction : null;
    if (inputs.p2.held !== direction) inputs.p2.held = direction;
    const bombToken = Number(value.bombToken) || 0;
    if (bombToken > remoteBombToken) { remoteBombToken = bombToken; placeBomb("p2"); }
    const actionToken = Number(value.actionToken) || 0;
    if (actionToken > remoteActionToken) { remoteActionToken = actionToken; performAction("p2"); }
  }, (error) => {
    console.error("Falha ao receber comandos do P2:", error);
    setStatus("Falha ao receber comandos do outro jogador");
  });
}
function animationLoop() {
  if (!running) return;
  const now = Date.now(), dt = lastFrameAt ? Math.min(.05, (now - lastFrameAt) / 1000) : 0;
  lastFrameAt = now;

  if (!onlineMode || onlineHost) {
    update(now, dt);
    if (onlineMode && onlineReady && now - lastPublishAt >= ONLINE_PUBLISH_INTERVAL_MS && !publishBusy) {
      lastPublishAt = now;
      publishOnlineState();
    }
  } else if (remoteStateReady && state) {
    const second = Math.ceil(Math.max(0, state.endsAt - now) / 1000);
    if (second !== lastRemoteTimerSecond) {
      lastRemoteTimerSecond = second;
      updateRoundTimer(now);
    }
  }

  const shouldDraw = !onlineMode || onlineHost ||
    now - lastRemoteDrawAt >= REMOTE_RENDER_INTERVAL_MS;
  if (shouldDraw && (!onlineMode || onlineHost || remoteStateReady)) {
    lastRemoteDrawAt = now;
    try {
      draw(now);
    } catch (error) {
      console.error("Erro ao desenhar a arena Bomberman:", error);
      setStatus("Erro ao desenhar a partida · aguardando atualização");
    }
  }
  animationFrame = requestAnimationFrame(animationLoop);
}
function handleKeyDown(event) {
  if (!running || (!state && !onlineMode) ||
      (event.target && /INPUT|TEXTAREA|SELECT/.test(event.target.tagName))) return;
  const direction = INPUT_KEYS[event.code];
  if (direction) {
    if (onlineMode && direction[0] !== onlinePlayerId()) return;
    event.preventDefault(); setPlayerDirection(direction[0], direction[1]); return;
  }
  if (event.code === "Space") {
    if (onlineMode && onlinePlayer !== 1) return;
    event.preventDefault(); if (!event.repeat) requestBomb("p1");
  } else if (event.code === "ControlLeft") {
    if (onlineMode && onlinePlayer !== 2) return;
    event.preventDefault(); if (!event.repeat) requestBomb("p2");
  } else if (event.code === "ShiftRight" || event.code === "KeyE") {
    const id = event.code === "ShiftRight" ? "p1" : "p2";
    if (onlineMode && id !== onlinePlayerId()) return;
    event.preventDefault(); if (!event.repeat) requestAction(id);
  }
}
function handleKeyUp(event) {
  const direction = INPUT_KEYS[event.code];
  if (!direction || (onlineMode && direction[0] !== onlinePlayerId())) return;
  releasePlayerDirection(direction[0]);
}
function touchPlayerId() { return onlineMode ? onlinePlayerId() : activeLocalPlayer; }
function setTouchDirection(direction) {
  const id = touchPlayerId();
  if (direction) setPlayerDirection(id, direction); else releasePlayerDirection(id);
}
function moveJoypad(event) {
  if (!joypadPad || !joypadStick) return;
  const rect = joypadPad.getBoundingClientRect();
  const dx = event.clientX - (rect.left + rect.width / 2);
  const dy = event.clientY - (rect.top + rect.height / 2);
  const radius = rect.width * .29, distance = Math.hypot(dx, dy);
  const scale = distance > radius ? radius / distance : 1;
  joypadStick.style.transform = "translate(calc(-50% + " + dx * scale +
    "px), calc(-50% + " + dy * scale + "px))";
  if (distance < rect.width * .13) { joypadLastDirection = null; setTouchDirection(null); return; }
  const direction = Math.abs(dx) > Math.abs(dy)
    ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up");
  if (direction !== joypadLastDirection) { joypadLastDirection = direction; setTouchDirection(direction); }
}
function resetJoypad() {
  joypadPointerId = null; joypadLastDirection = null;
  if (joypadStick) joypadStick.style.transform = "translate(-50%, -50%)";
  setTouchDirection(null);
}
function applyTouchControls() {
  const dpad = document.getElementById("bmDpadControl");
  const joystick = document.getElementById("bmJoypadControl");
  const switchMode = document.getElementById("bmSwitchControl");
  const switchPlayer = document.getElementById("bmSwitchPlayer");
  const bomb = document.getElementById("bmBombButton");
  const action = document.getElementById("bmActionButton");
  if (dpad) dpad.classList.toggle("hidden", touchMode !== "buttons");
  if (joystick) joystick.classList.toggle("hidden", touchMode !== "joypad");
  if (switchMode) switchMode.textContent = touchMode === "joypad" ? "Usar setas" : "Usar joystick";
  if (switchPlayer) {
    switchPlayer.classList.toggle("hidden", onlineMode);
    switchPlayer.textContent = activeLocalPlayer === "p1" ? "Controlar P2" : "Controlar P1";
  }
  const id = touchPlayerId();
  if (bomb) { bomb.classList.toggle("p2", id === "p2"); bomb.textContent = id === "p2" ? "💣 Bomba P2" : "💣 Bomba P1"; }
  if (action) { action.classList.toggle("p2", id === "p2"); action.textContent = id === "p2" ? "Ação P2" : "Ação P1"; }
}
function bindTouchControls() {
  if (touchControlsBound) return;
  touchControlsBound = true;
  document.querySelectorAll("[data-bm-dir]").forEach((button) => {
    button.addEventListener("pointerdown", (event) => {
      if (!running) return;
      event.preventDefault(); setTouchDirection(button.dataset.bmDir);
      try { button.setPointerCapture(event.pointerId); } catch (error) {}
    });
    const release = () => setTouchDirection(null);
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
  });
  joypadPad = document.getElementById("bmJoypadPad");
  joypadStick = document.getElementById("bmJoypadStick");
  if (joypadPad) {
    joypadPad.addEventListener("pointerdown", (event) => {
      if (!running || touchMode !== "joypad") return;
      event.preventDefault(); joypadPointerId = event.pointerId; joypadLastDirection = null;
      try { joypadPad.setPointerCapture(event.pointerId); } catch (error) {}
      moveJoypad(event);
    });
    joypadPad.addEventListener("pointermove", (event) => {
      if (event.pointerId !== joypadPointerId) return;
      event.preventDefault(); moveJoypad(event);
    });
    const release = (event) => { if (event.pointerId === joypadPointerId) resetJoypad(); };
    joypadPad.addEventListener("pointerup", release);
    joypadPad.addEventListener("pointercancel", release);
    joypadPad.addEventListener("lostpointercapture", release);
  }
  const bomb = document.getElementById("bmBombButton"), action = document.getElementById("bmActionButton");
  if (bomb) bomb.addEventListener("pointerdown", (event) => {
    if (!running) return; event.preventDefault(); requestBomb(touchPlayerId());
  });
  if (action) action.addEventListener("pointerdown", (event) => {
    if (!running) return; event.preventDefault(); requestAction(touchPlayerId());
  });
  const switchMode = document.getElementById("bmSwitchControl");
  if (switchMode) switchMode.addEventListener("click", () => {
    touchMode = touchMode === "joypad" ? "buttons" : "joypad";
    resetJoypad(); applyTouchControls();
  });
  const switchPlayer = document.getElementById("bmSwitchPlayer");
  if (switchPlayer) switchPlayer.addEventListener("click", () => {
    if (onlineMode) return;
    const previousPlayer = activeLocalPlayer;
    releasePlayerDirection(previousPlayer);
    activeLocalPlayer = activeLocalPlayer === "p1" ? "p2" : "p1";
    if (joypadStick) joypadStick.style.transform = "translate(-50%, -50%)";
    joypadPointerId = null;
    joypadLastDirection = null;
    applyTouchControls();
  });
}
function applyOnlineControlVisibility() {
  const restart = document.getElementById("restartBomberman");
  if (restart) restart.classList.toggle("hidden", onlineMode && !onlineHost);
  applyTouchControls();
}

export function startBomberman(options = {}) {
  stopBomberman();
  canvas = document.getElementById("bombermanBoard");
  if (!canvas) return;
  ctx = canvas.getContext("2d");
  if (!ctx) return;
  onlineMode = options.mode === "online";
  onlineRoom = onlineMode ? String(options.room || "") : "";
  onlinePlayer = Number(options.player) === 2 ? 2 : 1;
  onlineHost = onlineMode && onlinePlayer === 1;
  localBombToken = 0; localActionToken = 0; remoteBombToken = 0; remoteActionToken = 0;
  lastPublishAt = 0; lastFrameAt = 0; lastRemoteDrawAt = 0;
  lastRemoteTimerSecond = -1; publishBusy = false; onlineReady = false;
  remoteStateReady = false; remoteSectionsReceived = new Set(); lastPublishedSignatures = {};
  activeLocalPlayer = "p1";
  bindTouchControls(); applyOnlineControlVisibility(); running = true;
  const session = onlineSession;
  const sessionRoom = onlineRoom;
  document.addEventListener("keydown", handleKeyDown);
  document.addEventListener("keyup", handleKeyUp);

  if (!onlineMode) {
    resetState();
  } else if (onlineHost) {
    resetState();
    setStatus("Multiplayer online · Você é P1");
    set(ref(db, "rooms/" + sessionRoom + "/bomberman/inputs/p2"), null).then(() => {
      if (!running || session !== onlineSession || sessionRoom !== onlineRoom) return;
      watchRemoteInput(session, sessionRoom);
      return writeFullOnlineState(session, sessionRoom);
    }).catch(() => {
      if (session === onlineSession && sessionRoom === onlineRoom) {
        setStatus("Não foi possível iniciar a conexão");
      }
    });
  } else {
    state = createRemoteState();
    setStatus("Conectando à partida...");
    watchRemoteState();
  }
  animationFrame = requestAnimationFrame(animationLoop);
}
export function restartBomberman() {
  if (!running) { startBomberman(); return; }
  if (onlineMode && !onlineHost) return;
  resetState();
  if (onlineHost) {
    const session = onlineSession;
    const sessionRoom = onlineRoom;
    remoteBombToken = 0; remoteActionToken = 0;
    onlineReady = false;
    set(ref(db, "rooms/" + sessionRoom + "/bomberman/inputs/p2"), null)
      .then(() => {
        if (!running || session !== onlineSession || sessionRoom !== onlineRoom) return;
        return writeFullOnlineState(session, sessionRoom);
      })
      .catch(() => {
        if (session === onlineSession && sessionRoom === onlineRoom) {
          setStatus("Falha ao reiniciar a partida");
        }
      });
  }
}
export function stopBomberman() {
  onlineSession++;
  running = false;
  onlineReady = false; remoteStateReady = false; publishBusy = false;
  remoteSectionsReceived = new Set(); lastPublishedSignatures = {};
  if (animationFrame) { cancelAnimationFrame(animationFrame); animationFrame = 0; }
  if (stateUnsubscribe) { stateUnsubscribe(); stateUnsubscribe = null; }
  if (inputUnsubscribe) { inputUnsubscribe(); inputUnsubscribe = null; }
  document.removeEventListener("keydown", handleKeyDown);
  document.removeEventListener("keyup", handleKeyUp);
  inputs.p1.held = null; inputs.p2.held = null;
  if (joypadStick) joypadStick.style.transform = "translate(-50%, -50%)";
  joypadPointerId = null; joypadLastDirection = null;
  onlineMode = false; onlineRoom = ""; onlinePlayer = 1; onlineHost = false;
}
