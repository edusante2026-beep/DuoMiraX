import { db } from "./firebase.js";
import { ref, set, onValue } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const COLS = 13;
const ROWS = 11;
const TILE = 48;
const MOVE_MS = 135;
const BOMB_FUSE_MS = 3100;
const POWERUP_DROP_CHANCE = 0.32;
const BLAST_TIME_MS = 780;
const BLAST_RANGE = 4;
const RESPAWN_DELAY_MS = 1100;
const INVULNERABLE_MS = 2300;

const DIRECTIONS = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0]
};

const SPAWNS = {
  p1: { x: 1, y: 1 },
  p2: { x: COLS - 2, y: ROWS - 2 }
};

const INPUT_KEYS = {
  ArrowUp: ["p1", "up"],
  ArrowDown: ["p1", "down"],
  ArrowLeft: ["p1", "left"],
  ArrowRight: ["p1", "right"],
  KeyW: ["p2", "up"],
  KeyS: ["p2", "down"],
  KeyA: ["p2", "left"],
  KeyD: ["p2", "right"]
};

let canvas = null;
let ctx = null;
let state = null;
let animationFrame = 0;
let running = false;
let touchControlsBound = false;
let onlineMode = false;
let onlineRoom = "";
let onlinePlayer = 1;
let onlineHost = false;
let stateUnsubscribe = null;
let inputUnsubscribe = null;
let remoteBombToken = 0;
let localBombToken = 0;
let lastPublishAt = 0;
let publishBusy = false;

const inputs = {
  p1: { held: null, queued: null },
  p2: { held: null, queued: null }
};

function makeMap() {
  const map = Array.from({ length: ROWS }, () => Array(COLS).fill(0));

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const border = x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1;
      const pillar = x % 2 === 0 && y % 2 === 0;

      if (border || pillar) {
        map[y][x] = 1;
      } else if (Math.random() < 0.38) {
        map[y][x] = 2;
      }
    }
  }

  const safeCells = [
    [1, 1], [2, 1], [1, 2], [2, 2], [3, 1], [1, 3],
    [COLS - 2, ROWS - 2], [COLS - 3, ROWS - 2],
    [COLS - 2, ROWS - 3], [COLS - 3, ROWS - 3],
    [COLS - 4, ROWS - 2], [COLS - 2, ROWS - 4]
  ];

  safeCells.forEach(([x, y]) => {
    map[y][x] = 0;
  });

  return map;
}

function makePlayer(id, color) {
  const spawn = SPAWNS[id];
  return {
    id,
    x: spawn.x,
    y: spawn.y,
    color,
    lives: 3,
    active: true,
    bombActive: false,
    bombLimit: 1,
    blastRange: 2,
    speedLevel: 0,
    walkPhase: 0,
    respawnAt: 0,
    invulnerableUntil: 0
  };
}

function resetState() {
  state = {
    map: makeMap(),
    players: {
      p1: makePlayer("p1", "#00e676"),
      p2: makePlayer("p2", "#ff5265")
    },
    bombs: [],
    powerups: [],
    gameOver: false,
    winner: "",
    nextMoveAt: { p1: 0, p2: 0 }
  };

  inputs.p1.held = null;
  inputs.p1.queued = null;
  inputs.p2.held = null;
  inputs.p2.queued = null;

  updateHud();
  draw(Date.now());
}

function setHudStatus(text) {
  const status = document.getElementById("bmStatus");
  if (status && status.textContent !== text) {
    status.textContent = text;
  }
}

function updateHud() {
  if (!state) return;

  const p1 = state.players.p1;
  const p2 = state.players.p2;
  const p1Lives = document.getElementById("bmPlayer1Lives");
  const p2Lives = document.getElementById("bmPlayer2Lives");

  if (p1Lives) p1Lives.textContent = p1.lives + (p1.lives === 1 ? " vida" : " vidas");
  if (p2Lives) p2Lives.textContent = p2.lives + (p2.lives === 1 ? " vida" : " vidas");

  if (state.gameOver) {
    setHudStatus(state.winner);
  } else if (onlineMode) {
    setHudStatus("Multiplayer online • Você é P" + onlinePlayer);
  } else {
    setHudStatus("P1: setas + Espaço  •  P2: WASD + Ctrl");
  }
  }
}

function isBombAt(x, y) {
  return state.bombs.some((bomb) => bomb.x === x && bomb.y === y);
}

function isPowerupAt(x, y) {
  return state.powerups.find((item) => item.x === x && item.y === y) || null;
}

function isExplosionAt(x, y) {
  const now = Date.now();
  return state.bombs.some((bomb) =>
    bomb.exploded &&
    bomb.expiresAt > now &&
    bomb.cells.some((cell) => cell.x === x && cell.y === y)
  );
}

function canStandAt(x, y, playerId) {
  if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
  if (state.map[y][x] !== 0) return false;
  if (isBombAt(x, y) || isExplosionAt(x, y)) return false;

  const otherId = playerId === "p1" ? "p2" : "p1";
  const other = state.players[otherId];
  if (other.active && other.x === x && other.y === y) return false;

  return true;
}

function movePlayer(playerId) {
  const player = state.players[playerId];
  const input = inputs[playerId];

  const direction = input.queued || input.held;
  input.queued = null;

  if (!direction || !player.active) return;

  const vector = DIRECTIONS[direction];
  if (!vector) return;

  const nextX = player.x + vector[0];
  const nextY = player.y + vector[1];

  if (canStandAt(nextX, nextY, playerId)) {
    player.x = nextX;
    player.y = nextY;
  }
}

function placeBomb(playerId) {
  if (!running || !state || state.gameOver) return;

  const player = state.players[playerId];
  if (!player.active) return;
  const activeBombs = state.bombs.filter((bomb) => !bomb.exploded && bomb.owner === playerId).length;
  if (activeBombs >= player.bombLimit) return;

  if (isBombAt(player.x, player.y)) return;

  state.bombs.push({
    x: player.x,
    y: player.y,
    owner: playerId,
    range: player.blastRange,
    detonatesAt: Date.now() + BOMB_FUSE_MS,
    exploded: false,
    cells: [],
    expiresAt: 0
  });

  player.bombActive = true;
}

function damagePlayers(cells, now) {
  ["p1", "p2"].forEach((playerId) => {
    const player = state.players[playerId];
    if (!player.active || now < player.invulnerableUntil || player.lives <= 0) return;

    const hit = cells.some((cell) => cell.x === player.x && cell.y === player.y);
    if (!hit) return;

    player.lives -= 1;
    player.active = false;
    player.respawnAt = player.lives > 0 ? now + RESPAWN_DELAY_MS : 0;
    player.invulnerableUntil = now + RESPAWN_DELAY_MS + INVULNERABLE_MS;
  });

  updateHud();
  checkGameOver();
}

function spawnPowerup(x, y) {
  if (Math.random() > POWERUP_DROP_CHANCE) return;
  if (isPowerupAt(x, y)) return;

  const types = ["bomb", "fire", "speed"];
  const type = types[Math.floor(Math.random() * types.length)];
  state.powerups.push({ x, y, type });
}

function collectPowerups() {
  ["p1", "p2"].forEach((playerId) => {
    const player = state.players[playerId];
    if (!player.active) return;

    const index = state.powerups.findIndex((item) => item.x === player.x && item.y === player.y);
    if (index < 0) return;

    const item = state.powerups[index];
    state.powerups.splice(index, 1);

    if (item.type === "bomb") {
      player.bombLimit = Math.min(5, player.bombLimit + 1);
    } else if (item.type === "fire") {
      player.blastRange = Math.min(7, player.blastRange + 1);
    } else if (item.type === "speed") {
      player.speedLevel = Math.min(3, player.speedLevel + 1);
    }
  });
}

function explodeBomb(bomb, now) {
  if (bomb.exploded) return;

  bomb.exploded = true;
  const cells = [{ x: bomb.x, y: bomb.y }];
  const directions = [
    [0, -1], [0, 1], [-1, 0], [1, 0]
  ];

  directions.forEach(([dx, dy]) => {
    for (let distance = 1; distance <= (bomb.range || BLAST_RANGE); distance++) {
      const x = bomb.x + dx * distance;
      const y = bomb.y + dy * distance;

      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;

      const tile = state.map[y][x];
      if (tile === 1) break;

      cells.push({ x, y });

      const chainBomb = state.bombs.find((other) =>
        other !== bomb && !other.exploded && other.x === x && other.y === y
      );

      if (chainBomb) {
        explodeBomb(chainBomb, now);
        break;
      }

      if (tile === 2) {
        state.map[y][x] = 0;
        spawnPowerup(x, y);
        break;
      }
    }
  });

  bomb.cells = cells;
  bomb.expiresAt = now + BLAST_TIME_MS;
  damagePlayers(cells, now);
}

function respawnPlayers(now) {
  ["p1", "p2"].forEach((playerId) => {
    const player = state.players[playerId];
    if (player.active || player.lives <= 0 || !player.respawnAt || now < player.respawnAt) return;

    const spawn = SPAWNS[playerId];
    const otherId = playerId === "p1" ? "p2" : "p1";
    const other = state.players[otherId];
    const spawnBlocked = isBombAt(spawn.x, spawn.y) ||
      (other.active && other.x === spawn.x && other.y === spawn.y);

    if (spawnBlocked) {
      player.respawnAt = now + 220;
      return;
    }

    player.x = spawn.x;
    player.y = spawn.y;
    player.active = true;
    player.respawnAt = 0;
    player.invulnerableUntil = now + INVULNERABLE_MS;
  });
}

function checkGameOver() {
  if (state.gameOver) return;

  const p1Out = state.players.p1.lives <= 0;
  const p2Out = state.players.p2.lives <= 0;

  if (!p1Out && !p2Out) return;

  state.gameOver = true;

  if (p1Out && p2Out) {
    state.winner = "Empate!";
  } else if (p1Out) {
    state.winner = "Jogador 2 venceu!";
  } else {
    state.winner = "Jogador 1 venceu!";
  }

  inputs.p1.held = null;
  inputs.p1.queued = null;
  inputs.p2.held = null;
  inputs.p2.queued = null;

  updateHud();
}

function update(now) {
  if (!state || state.gameOver) return;

  respawnPlayers(now);

  ["p1", "p2"].forEach((playerId) => {
    const player = state.players[playerId];
    if (now >= state.nextMoveAt[playerId]) {
      movePlayer(playerId);
      player.walkPhase += 1;
      const speed = Math.max(65, MOVE_MS - player.speedLevel * 18);
      state.nextMoveAt[playerId] = now + speed;
    }
  });

  collectPowerups();

  state.bombs.slice().forEach((bomb) => {
    if (!bomb.exploded && now >= bomb.detonatesAt) {
      explodeBomb(bomb, now);
    }
  });

  state.bombs = state.bombs.filter((bomb) => {
    if (bomb.exploded && now >= bomb.expiresAt) {
      state.players[bomb.owner].bombActive = false;
      return false;
    }
    return true;
  });
}

function drawTile(x, y, tile) {
  const px = x * TILE;
  const py = y * TILE;

  if (tile === 0) {
    ctx.fillStyle = (x + y) % 2 === 0 ? "#152331" : "#182938";
    ctx.fillRect(px, py, TILE, TILE);
    ctx.strokeStyle = "#26394a";
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
    return;
  }

  if (tile === 1) {
    ctx.fillStyle = "#34495b";
    ctx.fillRect(px, py, TILE, TILE);
    ctx.fillStyle = "#435c70";
    ctx.fillRect(px + 4, py + 4, TILE - 8, 8);
    ctx.fillStyle = "#243646";
    ctx.fillRect(px + 4, py + 15, TILE - 8, TILE - 19);
    ctx.strokeStyle = "#526c80";
    ctx.strokeRect(px + 4.5, py + 4.5, TILE - 9, TILE - 9);
    return;
  }

  ctx.fillStyle = "#9a602d";
  ctx.fillRect(px + 3, py + 3, TILE - 6, TILE - 6);
  ctx.fillStyle = "#c18443";
  ctx.fillRect(px + 6, py + 6, TILE - 12, TILE - 12);
  ctx.strokeStyle = "#e0a45c";
  ctx.lineWidth = 2;
  ctx.strokeRect(px + 7, py + 7, TILE - 14, TILE - 14);
  ctx.beginPath();
  ctx.moveTo(px + 14, py + 13);
  ctx.lineTo(px + TILE - 13, py + TILE - 14);
  ctx.moveTo(px + TILE - 14, py + 13);
  ctx.lineTo(px + 13, py + TILE - 14);
  ctx.stroke();
}

function drawPowerup(item, now) {
  const cx = item.x * TILE + TILE / 2;
  const cy = item.y * TILE + TILE / 2;
  const bob = Math.sin(now / 170 + item.x + item.y) * 2;
  const pulse = 1 + Math.sin(now / 120) * 0.06;

  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.scale(pulse, pulse);

  ctx.fillStyle = "rgba(0, 0, 0, .28)";
  ctx.beginPath();
  ctx.ellipse(0, 15, 13, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  const colors = {
    bomb: "#4fd8ff",
    fire: "#ffb52e",
    speed: "#7dff72"
  };
  ctx.fillStyle = colors[item.type];
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-14, -14, 28, 28, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#071018";
  ctx.font = "900 17px system-ui";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(item.type === "bomb" ? "B" : item.type === "fire" ? "F" : "S", 0, 1);
  ctx.restore();
}

function drawBomb(bomb, now) {
  const centerX = bomb.x * TILE + TILE / 2;
  const centerY = bomb.y * TILE + TILE / 2;
  const remaining = bomb.detonatesAt - now;
  const pulse = remaining < 800 && Math.floor(now / 110) % 2 === 0;

  const walk = Math.sin((player.walkPhase || 0) * 1.6) * 2;
  const bob = Math.abs(Math.sin((player.walkPhase || 0) * 1.6)) * 1.5;

  ctx.save();
  ctx.translate(0, -bob);
  ctx.fillStyle = "#05090d";
  ctx.beginPath();
  ctx.arc(centerX, centerY + 3, 15, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = pulse ? "#ff6b35" : "#18212a";
  ctx.beginPath();
  ctx.arc(centerX, centerY, 14, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#667887";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(centerX + 4, centerY - 11);
  ctx.lineTo(centerX + 10, centerY - 18);
  ctx.stroke();

  ctx.fillStyle = pulse ? "#fff4a3" : "#ffca53";
  ctx.beginPath();
  ctx.arc(centerX + 11, centerY - 19, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawExplosion(bomb) {
  bomb.cells.forEach((cell) => {
    const px = cell.x * TILE;
    const py = cell.y * TILE;

    const flicker = 0.78 + Math.sin(Date.now() / 45 + cell.x + cell.y) * 0.12;
    ctx.fillStyle = "rgba(255, 111, 34, " + flicker + ")";
    ctx.fillRect(px + 3, py + 3, TILE - 6, TILE - 6);
    ctx.fillStyle = "rgba(255, 217, 91, .88)";
    ctx.fillRect(px + 11, py + 11, TILE - 22, TILE - 22);
  });
}

function drawPlayer(player, now) {
  if (!player.active) return;
  if (now < player.invulnerableUntil && Math.floor(now / 120) % 2 === 0) return;

  const walk = Math.sin((player.walkPhase || 0) * 1.6) * 2;
  const bob = Math.abs(Math.sin((player.walkPhase || 0) * 1.6)) * 1.5;
  const cx = player.x * TILE + TILE / 2 + walk;
  const cy = player.y * TILE + TILE / 2 - bob;

  ctx.save();
  ctx.fillStyle = "#05090d";
  ctx.beginPath();
  ctx.ellipse(cx, cy + 13, 15, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = player.color;
  ctx.beginPath();
  ctx.arc(cx, cy, 15, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#f5fbff";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = "#071018";
  ctx.beginPath();
  ctx.arc(cx - 5, cy - 3, 2.3, 0, Math.PI * 2);
  ctx.arc(cx + 5, cy - 3, 2.3, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#f5fbff";
  ctx.font = "bold 10px system-ui";
  ctx.textAlign = "center";
  ctx.fillText(player.id === "p1" ? "1" : "2", cx, cy + 27);
  ctx.restore();
}

function draw(now) {
  if (!ctx || !state) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#0a121b";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      drawTile(x, y, state.map[y][x]);
    }
  }

  state.powerups.forEach((item) => drawPowerup(item, now));

  state.bombs.forEach((bomb) => {
    if (bomb.exploded) drawExplosion(bomb);
  });

  state.bombs.forEach((bomb) => {
    if (!bomb.exploded) drawBomb(bomb, now);
  });

  drawPlayer(state.players.p1, now);
  drawPlayer(state.players.p2, now);

  if (state.gameOver) {
    ctx.fillStyle = "rgba(3, 8, 13, .76)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.font = "900 34px system-ui";
    ctx.fillText(state.winner, canvas.width / 2, canvas.height / 2 - 7);
    ctx.font = "600 17px system-ui";
    ctx.fillStyle = "#b7c8d8";
    ctx.fillText("Aperte Reiniciar para jogar novamente", canvas.width / 2, canvas.height / 2 + 28);
  }
}

function gameRef() {
  return ref(db, "rooms/" + onlineRoom + "/bomberman/state");
}

function playerInputRef(playerId) {
  return ref(db, "rooms/" + onlineRoom + "/bomberman/inputs/" + playerId);
}

function onlinePlayerId() {
  return onlinePlayer === 1 ? "p1" : "p2";
}

function syncOnlineInput() {
  if (!onlineMode || onlineHost || !onlineRoom) return;
  const id = onlinePlayerId();
  set(playerInputRef(id), {
    direction: inputs[id].held,
    bombToken: localBombToken,
    updatedAt: Date.now()
  }).catch(() => setHudStatus("Conexão instável • tentando enviar comando"));
}

function setPlayerDirection(playerId, direction) {
  const input = inputs[playerId];
  const changed = input.held !== direction;
  input.queued = direction;
  input.held = direction;
  if (changed && onlineMode && !onlineHost) syncOnlineInput();
}

function releasePlayerDirection(playerId, direction) {
  const input = inputs[playerId];
  if (input.held !== direction) return;
  input.held = null;
  if (onlineMode && !onlineHost) syncOnlineInput();
}

function requestBomb(playerId) {
  if (onlineMode && playerId !== onlinePlayerId()) return;
  if (onlineMode && !onlineHost) {
    localBombToken += 1;
    syncOnlineInput();
    return;
  }
  placeBomb(playerId);
}

function watchRemoteInput() {
  inputUnsubscribe = onValue(playerInputRef("p2"), (snapshot) => {
    if (!onlineHost || !running) return;
    const value = snapshot.val() || {};
    const direction = DIRECTIONS[value.direction] ? value.direction : null;
    if (direction && inputs.p2.held !== direction) inputs.p2.queued = direction;
    inputs.p2.held = direction;

    const token = Number(value.bombToken) || 0;
    if (token > remoteBombToken) {
      remoteBombToken = token;
      placeBomb("p2");
    }
  });
}

function animationLoop() {
  if (!running) return;

  const now = Date.now();
  if (!onlineMode || onlineHost) {
    update(now);
    if (onlineMode && now - lastPublishAt >= 140 && !publishBusy) {
      lastPublishAt = now;
      publishBusy = true;
      set(gameRef(), state)
        .catch(() => setHudStatus("Falha ao sincronizar a partida"))
        .finally(() => { publishBusy = false; });
    }
  }

  draw(now);
  animationFrame = requestAnimationFrame(animationLoop);
}

function handleKeyDown(event) {
  if (!running || (!state && !onlineMode)) return;

  const direction = INPUT_KEYS[event.code];
  if (direction) {
    const playerId = direction[0];
    const dir = direction[1];
    if (onlineMode && playerId !== onlinePlayerId()) return;
    event.preventDefault();
    setPlayerDirection(playerId, dir);
    return;
  }

  if (event.code === "Space") {
    if (onlineMode && onlinePlayer !== 1) return;
    event.preventDefault();
    if (!event.repeat) requestBomb("p1");
  } else if (event.code === "ControlLeft") {
    if (onlineMode && onlinePlayer !== 2) return;
    event.preventDefault();
    if (!event.repeat) requestBomb("p2");
  }
}

function handleKeyUp(event) {
  const direction = INPUT_KEYS[event.code];
  if (!direction) return;

  const playerId = direction[0];
  const dir = direction[1];
  if (onlineMode && playerId !== onlinePlayerId()) return;
  releasePlayerDirection(playerId, dir);
}

function bindTouchControls() {
  if (touchControlsBound) return;
  touchControlsBound = true;

  document.querySelectorAll("[data-bm-dir]").forEach((button) => {
    button.addEventListener("pointerdown", (event) => {
      if (!running) return;
      event.preventDefault();
      const parts = button.dataset.bmDir.split(":");
      const playerId = parts[0];
      const dir = parts[1];
      if (onlineMode && playerId !== onlinePlayerId()) return;
      setPlayerDirection(playerId, dir);
      try {
        button.setPointerCapture(event.pointerId);
      } catch (error) {
        // O toque continua funcionando sem captura de ponteiro.
      }
    });

    const release = () => {
      const parts = button.dataset.bmDir.split(":");
      const playerId = parts[0];
      const dir = parts[1];
      if (onlineMode && playerId !== onlinePlayerId()) return;
      releasePlayerDirection(playerId, dir);
    };

    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
  });

  document.querySelectorAll("[data-bm-bomb]").forEach((button) => {
    button.addEventListener("pointerdown", (event) => {
      if (!running) return;
      event.preventDefault();
      requestBomb(button.dataset.bmBomb);
    });
  });
}

function applyOnlineControlVisibility() {
  document.querySelectorAll("[data-bm-player]").forEach((card) => {
    const visible = !onlineMode || card.dataset.bmPlayer === onlinePlayerId();
    card.classList.toggle("hidden", !visible);
  });
  const restart = document.getElementById("restartBomberman");
  if (restart) restart.classList.toggle("hidden", onlineMode && !onlineHost);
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
  localBombToken = 0;
  remoteBombToken = 0;
  lastPublishAt = 0;
  publishBusy = false;

  bindTouchControls();
  applyOnlineControlVisibility();
  running = true;
  document.addEventListener("keydown", handleKeyDown);
  document.addEventListener("keyup", handleKeyUp);

  if (!onlineMode) {
    resetState();
  } else if (onlineHost) {
    resetState();
    setHudStatus("Multiplayer online • Você é P1");
    set(playerInputRef("p2"), null)
      .then(() => {
        if (!running) return;
        watchRemoteInput();
        return set(gameRef(), state);
      })
      .catch(() => setHudStatus("Não foi possível iniciar a conexão"));
  } else {
    state = null;
    setHudStatus("Conectando à partida...");
    stateUnsubscribe = onValue(gameRef(), (snapshot) => {
      if (!running) return;
      state = snapshot.val();
      if (state) updateHud();
      else setHudStatus("Aguardando o tabuleiro...");
      draw(Date.now());
    });
  }

  animationFrame = requestAnimationFrame(animationLoop);
}

export function restartBomberman() {
  if (!running) {
    startBomberman();
    return;
  }
  if (onlineMode && !onlineHost) return;

  resetState();
  if (onlineHost) {
    remoteBombToken = 0;
    set(playerInputRef("p2"), null)
      .then(() => set(gameRef(), state))
      .catch(() => setHudStatus("Falha ao reiniciar a partida"));
  }
}

export function stopBomberman() {
  running = false;
  if (animationFrame) {
    cancelAnimationFrame(animationFrame);
    animationFrame = 0;
  }
  if (stateUnsubscribe) {
    stateUnsubscribe();
    stateUnsubscribe = null;
  }
  if (inputUnsubscribe) {
    inputUnsubscribe();
    inputUnsubscribe = null;
  }

  document.removeEventListener("keydown", handleKeyDown);
  document.removeEventListener("keyup", handleKeyUp);

  inputs.p1.held = null;
  inputs.p1.queued = null;
  inputs.p2.held = null;
  inputs.p2.queued = null;

  onlineMode = false;
  onlineRoom = "";
  onlinePlayer = 1;
  onlineHost = false;
}
