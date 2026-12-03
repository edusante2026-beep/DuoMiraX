import { db } from "./firebase.js";
import {
  ref, get, set, update, onValue, onDisconnect, remove
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const $ = (id) => document.getElementById(id);
const TILE = 30;
const WORLD_W = 100;
const WORLD_H = 34;
const PLAYER_W = 20;
const PLAYER_H = 42;
const VIEW_W = 960;
const VIEW_H = 540;
const BLOCKS = {
  1: { name: "Grama", color: "#70b94a" },
  2: { name: "Terra", color: "#93613c" },
  3: { name: "Pedra", color: "#858e98" },
  4: { name: "Madeira", color: "#9a683b" },
  5: { name: "Folhas", color: "#438d43" }
};
const HOTBAR = [2, 3, 4, 5, 1];

let roomCode = "";
let roomPlayer = 0;
let soloMode = false;
let stopRoom = null;
let stopWorld = null;
let stopPlayers = null;
let gameLoop = 0;
let lastFrame = 0;
let lastSync = 0;
let gameActive = false;
let world = [];
let surface = [];
let blockOverrides = {};
let localPlayer = null;
let remotePlayer = null;
let selectedBlock = 2;
let selectedTile = null;
let cameraX = 0;
let cameraY = 0;
let input = { left: false, right: false, jump: false };
let keyboardHandler = null;
let keyupHandler = null;
let roomStarted = false;
let launching = false;
let canvas = null;
let ctx = null;

function makeCode() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function minecraftRoomRef() {
  return ref(db, "rooms/" + roomCode);
}

function playerStateRef(number) {
  return ref(db, "rooms/" + roomCode + "/players/p" + number);
}

function worldBlocksRef() {
  return ref(db, "rooms/" + roomCode + "/blocks");
}

function screensToHide() {
  [
    "mainMenu", "home", "settings", "bomberman", "bombermanPlay",
    "lobby", "game", "minecraftHome", "minecraftPlay"
  ].forEach((id) => $(id)?.classList.add("hidden"));
}

function showScreen(id) {
  screensToHide();
  $(id)?.classList.remove("hidden");
  document.body.classList.toggle("minecraft-active", id === "minecraftPlay" || id === "minecraftHome");
}

function setHomeStatus(message) {
  $("minecraftStatus").textContent = message || "";
}

function setRoomStatus(message) {
  $("minecraftRoomStatus").textContent = message || "";
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function makeWorld() {
  const random = seededRandom(68421);
  world = Array.from({ length: WORLD_H }, () => Array(WORLD_W).fill(0));
  surface = [];
  let height = 18;

  for (let x = 0; x < WORLD_W; x++) {
    height += Math.round((random() - 0.5) * 1.2);
    height += Math.sin(x * 0.17) > 0.72 ? 1 : 0;
    height += Math.sin(x * 0.11) < -0.78 ? -1 : 0;
    height = Math.max(15, Math.min(21, height));
    surface[x] = height;

    for (let y = height; y < WORLD_H; y++) {
      if (y === height) world[y][x] = 1;
      else if (y < height + 4) world[y][x] = 2;
      else world[y][x] = 3;
    }
  }

  for (let x = 5; x < WORLD_W - 4; x++) {
    if (random() > 0.89 && Math.abs(surface[x] - surface[x - 1]) < 2) {
      const baseY = surface[x] - 1;
      const trunk = 3 + Math.floor(random() * 2);
      for (let n = 0; n < trunk; n++) {
        if (baseY - n >= 0) world[baseY - n][x] = 4;
      }
      const top = baseY - trunk + 1;
      for (let oy = -2; oy <= 1; oy++) {
        for (let ox = -2; ox <= 2; ox++) {
          const tx = x + ox;
          const ty = top + oy;
          if (tx >= 0 && tx < WORLD_W && ty >= 0 && ty < WORLD_H &&
              Math.abs(ox) + Math.abs(oy) < 4 && world[ty][tx] === 0) {
            world[ty][tx] = 5;
          }
        }
      }
    }
  }
}

function blockAt(x, y) {
  if (x < 0 || x >= WORLD_W || y >= WORLD_H) return 3;
  if (y < 0) return 0;
  const key = x + "," + y;
  if (Object.prototype.hasOwnProperty.call(blockOverrides, key)) {
    return Number(blockOverrides[key]) || 0;
  }
  return world[y]?.[x] || 0;
}

function isSolidPixel(x, y) {
  return blockAt(Math.floor(x / TILE), Math.floor(y / TILE)) !== 0;
}

function spawnPlayer(xTile) {
  const x = Math.max(2, Math.min(WORLD_W - 3, xTile)) * TILE;
  const surfaceY = (surface[Math.floor(x / TILE)] || 18) * TILE;
  return {
    x, y: surfaceY - PLAYER_H, vx: 0, vy: 0, grounded: true,
    facing: 1,
    inventory: { 1: 0, 2: 20, 3: 12, 4: 10, 5: 8 },
    selected: 2
  };
}

function normalizePlayer(value, fallbackX) {
  if (!value || typeof value !== "object") return spawnPlayer(fallbackX);
  const fresh = spawnPlayer(fallbackX);
  return {
    ...fresh,
    ...value,
    inventory: { ...fresh.inventory, ...(value.inventory || {}) },
    x: Number.isFinite(value.x) ? value.x : fresh.x,
    y: Number.isFinite(value.y) ? value.y : fresh.y,
    vx: Number.isFinite(value.vx) ? value.vx : 0,
    vy: Number.isFinite(value.vy) ? value.vy : 0
  };
}

function solidAtTile(x, y) {
  return blockAt(x, y) !== 0;
}

function movePlayer(player, dt) {
  const speed = 185;
  if (input.left && !input.right) {
    player.vx = -speed;
    player.facing = -1;
  } else if (input.right && !input.left) {
    player.vx = speed;
    player.facing = 1;
  } else {
    player.vx *= Math.pow(0.001, dt);
    if (Math.abs(player.vx) < 3) player.vx = 0;
  }

  if (input.jump && player.grounded) {
    player.vy = -390;
    player.grounded = false;
  }
  input.jump = false;

  player.vy = Math.min(620, player.vy + 980 * dt);

  // Horizontal collision.
  player.x += player.vx * dt;
  const left = Math.floor(player.x / TILE);
  const right = Math.floor((player.x + PLAYER_W - 1) / TILE);
  const top = Math.floor(player.y / TILE);
  const bottom = Math.floor((player.y + PLAYER_H - 1) / TILE);
  for (let ty = top; ty <= bottom; ty++) {
    if (player.vx > 0 && solidAtTile(right, ty)) {
      player.x = right * TILE - PLAYER_W;
      player.vx = 0;
    } else if (player.vx < 0 && solidAtTile(left, ty)) {
      player.x = (left + 1) * TILE;
      player.vx = 0;
    }
  }

  // Vertical collision.
  player.y += player.vy * dt;
  const left2 = Math.floor(player.x / TILE);
  const right2 = Math.floor((player.x + PLAYER_W - 1) / TILE);
  const top2 = Math.floor(player.y / TILE);
  const bottom2 = Math.floor((player.y + PLAYER_H) / TILE);
  player.grounded = false;
  for (let tx = left2; tx <= right2; tx++) {
    if (player.vy > 0 && solidAtTile(tx, bottom2)) {
      player.y = bottom2 * TILE - PLAYER_H;
      player.vy = 0;
      player.grounded = true;
    } else if (player.vy < 0 && solidAtTile(tx, top2)) {
      player.y = (top2 + 1) * TILE;
      player.vy = 0;
    }
  }

  player.x = Math.max(0, Math.min(WORLD_W * TILE - PLAYER_W, player.x));
  if (player.y > WORLD_H * TILE) {
    const reset = spawnPlayer(Math.floor(player.x / TILE));
    player.y = reset.y;
    player.vy = 0;
  }
}

function blockKey(x, y) {
  return x + "," + y;
}

function publishPlayer() {
  if (!gameActive || soloMode || !roomCode || !localPlayer) return;
  set(playerStateRef(roomPlayer), localPlayer).catch(() => {
    $("minecraftPlayStatus").textContent = "Sem conexão para sincronizar o jogador.";
  });
}

function publishBlock(x, y, type) {
  const key = blockKey(x, y);
  blockOverrides[key] = type;
  if (!soloMode && roomCode) {
    set(ref(db, "rooms/" + roomCode + "/blocks/" + key.replace(",", "_")), type)
      .catch(() => {
        $("minecraftPlayStatus").textContent = "Não foi possível sincronizar o bloco.";
      });
  }
}

function isInReach(x, y) {
  if (!localPlayer) return false;
  const px = localPlayer.x + PLAYER_W / 2;
  const py = localPlayer.y + PLAYER_H / 2;
  const bx = x * TILE + TILE / 2;
  const by = y * TILE + TILE / 2;
  return Math.hypot(px - bx, py - by) <= TILE * 5.2;
}

function selectTargetAt(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const sx = (clientX - rect.left) * (canvas.width / rect.width);
  const sy = (clientY - rect.top) * (canvas.height / rect.height);
  const tx = Math.floor((sx + cameraX) / TILE);
  const ty = Math.floor((sy + cameraY) / TILE);
  if (tx < 0 || tx >= WORLD_W || ty < 0 || ty >= WORLD_H || !isInReach(tx, ty)) {
    selectedTile = null;
    $("minecraftTarget").textContent = "Bloco fora do alcance";
    return;
  }
  selectedTile = { x: tx, y: ty };
  const type = blockAt(tx, ty);
  $("minecraftTarget").textContent = type
    ? "Selecionado: " + (BLOCKS[type]?.name || "Bloco")
    : "Espaço vazio · construa aqui";
}

function mineSelected() {
  if (!selectedTile || !isInReach(selectedTile.x, selectedTile.y)) return;
  const { x, y } = selectedTile;
  const type = blockAt(x, y);
  if (!type) return;
  publishBlock(x, y, 0);
  localPlayer.inventory[type] = (localPlayer.inventory[type] || 0) + 1;
  updateHotbar();
  publishPlayer();
}

function placeSelected() {
  if (!selectedTile || !isInReach(selectedTile.x, selectedTile.y)) return;
  const { x, y } = selectedTile;
  if (blockAt(x, y) !== 0) return;
  const type = selectedBlock;
  const count = Number(localPlayer.inventory[type] || 0);
  if (count <= 0) {
    $("minecraftPlayStatus").textContent = "Você não tem esse bloco no inventário.";
    return;
  }

  const px = localPlayer.x + PLAYER_W / 2;
  const py = localPlayer.y + PLAYER_H / 2;
  const blockLeft = x * TILE;
  const blockTop = y * TILE;
  const overlapsPlayer = localPlayer.x < blockLeft + TILE &&
    localPlayer.x + PLAYER_W > blockLeft &&
    localPlayer.y < blockTop + TILE &&
    localPlayer.y + PLAYER_H > blockTop;
  if (overlapsPlayer) return;

  publishBlock(x, y, type);
  localPlayer.inventory[type] = count - 1;
  updateHotbar();
  publishPlayer();
}

function updateHotbar() {
  document.querySelectorAll("[data-mc-slot]").forEach((button) => {
    const type = Number(button.dataset.mcSlot);
    button.classList.toggle("selected", type === selectedBlock);
    const count = button.querySelector("small");
    if (count) count.textContent = String(localPlayer?.inventory?.[type] || 0);
  });
}

function drawBlock(x, y, type) {
  const sx = x * TILE - cameraX;
  const sy = y * TILE - cameraY;
  const info = BLOCKS[type];
  if (!info) return;
  ctx.fillStyle = info.color;
  ctx.fillRect(sx, sy, TILE, TILE);

  if (type === 1) {
    ctx.fillStyle = "#92d65a";
    ctx.fillRect(sx, sy, TILE, 6);
  } else if (type === 2) {
    ctx.fillStyle = "#ad7950";
    ctx.fillRect(sx + 4, sy + 7, 5, 4);
    ctx.fillRect(sx + 18, sy + 19, 6, 4);
  } else if (type === 3) {
    ctx.fillStyle = "#aab1b9";
    ctx.fillRect(sx + 5, sy + 6, 7, 4);
    ctx.fillRect(sx + 17, sy + 20, 6, 5);
  } else if (type === 4) {
    ctx.fillStyle = "#c18b55";
    ctx.fillRect(sx + 8, sy, 4, TILE);
    ctx.fillRect(sx + 21, sy, 3, TILE);
  } else if (type === 5) {
    ctx.fillStyle = "#5cad4e";
    ctx.fillRect(sx + 4, sy + 5, 7, 6);
    ctx.fillRect(sx + 18, sy + 16, 7, 7);
  }
  ctx.strokeStyle = "rgba(20,32,28,.18)";
  ctx.strokeRect(sx + .5, sy + .5, TILE - 1, TILE - 1);
}

function drawPlayer(player, label, color) {
  if (!player) return;
  const x = player.x - cameraX;
  const y = player.y - cameraY;
  if (x < -60 || x > VIEW_W + 60 || y < -60 || y > VIEW_H + 60) return;

  ctx.fillStyle = "rgba(0,0,0,.22)";
  ctx.fillRect(x + 1, y + PLAYER_H - 3, PLAYER_W + 3, 5);
  ctx.fillStyle = "#e9b58c";
  ctx.fillRect(x + 3, y, 14, 14);
  ctx.fillStyle = "#4a3024";
  ctx.fillRect(x + 2, y - 2, 16, 5);
  ctx.fillStyle = color;
  ctx.fillRect(x, y + 15, PLAYER_W, 20);
  ctx.fillStyle = "#273444";
  ctx.fillRect(x + 2, y + 34, 7, 8);
  ctx.fillRect(x + 12, y + 34, 7, 8);
  ctx.fillStyle = "#20252b";
  ctx.fillRect(x + (player.facing < 0 ? 4 : 12), y + 6, 3, 3);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 12px system-ui";
  ctx.textAlign = "center";
  ctx.fillText(label, x + PLAYER_W / 2, y - 8);
}

function renderWorld() {
  if (!ctx || !localPlayer) return;
  cameraX = Math.max(0, Math.min(WORLD_W * TILE - VIEW_W,
    localPlayer.x + PLAYER_W / 2 - VIEW_W / 2));
  cameraY = Math.max(0, Math.min(WORLD_H * TILE - VIEW_H,
    localPlayer.y + PLAYER_H / 2 - VIEW_H * .56));

  const sky = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  sky.addColorStop(0, "#69b8ed");
  sky.addColorStop(1, "#c6e8f4");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  ctx.fillStyle = "rgba(255,255,255,.62)";
  for (let i = 0; i < 5; i++) {
    const cloudX = ((i * 223 - cameraX * .22) % (VIEW_W + 180) + VIEW_W + 180) % (VIEW_W + 180) - 90;
    const cloudY = 65 + (i % 3) * 50;
    ctx.beginPath();
    ctx.arc(cloudX, cloudY, 22, 0, Math.PI * 2);
    ctx.arc(cloudX + 24, cloudY - 8, 27, 0, Math.PI * 2);
    ctx.arc(cloudX + 52, cloudY + 1, 19, 0, Math.PI * 2);
    ctx.fill();
  }

  const startX = Math.max(0, Math.floor(cameraX / TILE) - 1);
  const endX = Math.min(WORLD_W - 1, Math.ceil((cameraX + VIEW_W) / TILE) + 1);
  const startY = Math.max(0, Math.floor(cameraY / TILE) - 1);
  const endY = Math.min(WORLD_H - 1, Math.ceil((cameraY + VIEW_H) / TILE) + 1);
  for (let y = startY; y <= endY; y++) {
    for (let x = startX; x <= endX; x++) {
      const type = blockAt(x, y);
      if (type) drawBlock(x, y, type);
    }
  }

  if (selectedTile) {
    ctx.strokeStyle = "#fff36a";
    ctx.lineWidth = 3;
    ctx.strokeRect(
      selectedTile.x * TILE - cameraX + 2,
      selectedTile.y * TILE - cameraY + 2,
      TILE - 4,
      TILE - 4
    );
    ctx.lineWidth = 1;
  }

  if (soloMode) {
    drawPlayer(localPlayer, "P1", "#00b969");
  } else {
    const myColor = roomPlayer === 1 ? "#00b969" : "#ed5367";
    const remoteColor = roomPlayer === 1 ? "#ed5367" : "#00b969";
    if (remotePlayer) {
      drawPlayer(remotePlayer, roomPlayer === 1 ? "P2" : "P1", remoteColor);
    }
    drawPlayer(localPlayer, "P" + roomPlayer, myColor);
  }

  $("minecraftCoordinates").textContent = "X: " + Math.floor(localPlayer.x / TILE);
}

function bindMovementButton(id, direction) {
  const button = $(id);
  const start = (event) => {
    event.preventDefault();
    try { button.setPointerCapture(event.pointerId); } catch (error) {}
    if (direction === "jump") input.jump = true;
    else input[direction] = true;
  };
  const end = () => {
    if (direction !== "jump") input[direction] = false;
  };
  button.addEventListener("pointerdown", start);
  button.addEventListener("pointerup", end);
  button.addEventListener("pointercancel", end);
  button.addEventListener("lostpointercapture", end);
}

function attachControls() {
  bindMovementButton("mcLeft", "left");
  bindMovementButton("mcRight", "right");
  bindMovementButton("mcJump", "jump");

  $("mcMine").onclick = mineSelected;
  $("mcPlace").onclick = placeSelected;
  document.querySelectorAll("[data-mc-slot]").forEach((button) => {
    button.onclick = () => {
      selectedBlock = Number(button.dataset.mcSlot);
      localPlayer.selected = selectedBlock;
      updateHotbar();
    };
  });

  canvas.onpointerdown = (event) => {
    event.preventDefault();
    selectTargetAt(event.clientX, event.clientY);
    if (event.pointerType === "mouse") {
      if (event.button === 2) placeSelected();
      else mineSelected();
    }
  };
  canvas.oncontextmenu = (event) => event.preventDefault();

  keyboardHandler = (event) => {
    if (!gameActive) return;
    if (["ArrowLeft", "a", "A"].includes(event.key)) input.left = true;
    if (["ArrowRight", "d", "D"].includes(event.key)) input.right = true;
    if ([" ", "ArrowUp", "w", "W"].includes(event.key)) {
      event.preventDefault();
      input.jump = true;
    }
    if (event.key.toLowerCase() === "f") mineSelected();
    if (event.key.toLowerCase() === "e") placeSelected();
    if (/^[1-5]$/.test(event.key)) {
      selectedBlock = HOTBAR[Number(event.key) - 1];
      updateHotbar();
    }
  };
  keyupHandler = (event) => {
    if (["ArrowLeft", "a", "A"].includes(event.key)) input.left = false;
    if (["ArrowRight", "d", "D"].includes(event.key)) input.right = false;
  };
  document.addEventListener("keydown", keyboardHandler);
  document.addEventListener("keyup", keyupHandler);
}

function detachControls() {
  if (keyboardHandler) document.removeEventListener("keydown", keyboardHandler);
  if (keyupHandler) document.removeEventListener("keyup", keyupHandler);
  keyboardHandler = null;
  keyupHandler = null;
  ["mcLeft", "mcRight", "mcJump"].forEach((id) => {
    const button = $(id);
    button.replaceWith(button.cloneNode(true));
  });
  $("mcMine").onclick = null;
  $("mcPlace").onclick = null;
  document.querySelectorAll("[data-mc-slot]").forEach((button) => button.onclick = null);
  if (canvas) {
    canvas.onpointerdown = null;
    canvas.oncontextmenu = null;
  }
}

function stopEngine() {
  gameActive = false;
  launching = false;
  if (gameLoop) cancelAnimationFrame(gameLoop);
  gameLoop = 0;
  if (stopWorld) stopWorld();
  if (stopPlayers) stopPlayers();
  stopWorld = null;
  stopPlayers = null;
  detachControls();
  input = { left: false, right: false, jump: false };
  remotePlayer = null;
  localPlayer = null;
}

function frame(now) {
  if (!gameActive) return;
  const dt = Math.min(.045, Math.max(.001, (now - (lastFrame || now)) / 1000));
  lastFrame = now;
  movePlayer(localPlayer, dt);

  if (!soloMode && now - lastSync > 120) {
    lastSync = now;
    publishPlayer();
  }

  renderWorld();
  gameLoop = requestAnimationFrame(frame);
  launching = false;
}

async function launchGame() {
  if (gameActive || launching) return;
  launching = true;
  makeWorld();
  blockOverrides = {};
  selectedTile = null;
  selectedBlock = 2;
  remotePlayer = null;
  canvas = $("minecraftCanvas");
  ctx = canvas.getContext("2d");

  if (soloMode) {
    localPlayer = spawnPlayer(10);
  } else {
    const mine = await get(playerStateRef(roomPlayer));
    const other = await get(playerStateRef(roomPlayer === 1 ? 2 : 1));
    localPlayer = normalizePlayer(mine.val(), roomPlayer === 1 ? 10 : 14);
    remotePlayer = other.exists() ? normalizePlayer(other.val(), 14) : null;

    stopWorld = onValue(worldBlocksRef(), (snapshot) => {
      const value = snapshot.val() || {};
      const mapped = {};
      Object.entries(value).forEach(([key, type]) => {
        mapped[key.replace("_", ",")] = Number(type) || 0;
      });
      blockOverrides = mapped;
    });
    stopPlayers = onValue(ref(db, "rooms/" + roomCode + "/players"), (snapshot) => {
      const players = snapshot.val() || {};
      const otherValue = players["p" + (roomPlayer === 1 ? 2 : 1)];
      remotePlayer = otherValue ? normalizePlayer(otherValue, 14) : null;
    });
  }

  updateHotbar();
  showScreen("minecraftPlay");
  $("minecraftGameTitle").textContent = soloMode ? "Mundo solo" : "Mundo " + roomCode;
  $("minecraftPlayStatus").textContent = soloMode
    ? "Modo solo · Quebre blocos e construa seu próprio caminho."
    : "Multiplayer online · Mundo compartilhado com P" + (roomPlayer === 1 ? "2" : "1") + ".";
  attachControls();
  gameActive = true;
  lastFrame = 0;
  lastSync = 0;
  gameLoop = requestAnimationFrame(frame);
}

async function beginOnlineWorld() {
  if (roomPlayer !== 1 || roomStarted) return;
  roomStarted = true;
  try {
    makeWorld();
    const playersRef = ref(db, "rooms/" + roomCode + "/players");
    await set(playersRef, {
      p1: spawnPlayer(10),
      p2: spawnPlayer(15)
    });
    await set(worldBlocksRef(), {});
    await update(minecraftRoomRef(), { status: "playing" });
  } catch (error) {
    roomStarted = false;
    setRoomStatus("Não foi possível iniciar o mundo. Verifique a conexão.");
    console.error(error);
  }
}

function watchRoom() {
  if (stopRoom) stopRoom();
  stopRoom = onValue(minecraftRoomRef(), async (snapshot) => {
    if (!snapshot.exists()) {
      if (gameActive) stopEngine();
      roomCode = "";
      roomPlayer = 0;
      roomStarted = false;
      $("minecraftRoomInfo").classList.add("hidden");
      showScreen("minecraftHome");
      setRoomStatus("O mundo foi encerrado pelo anfitrião.");
      return;
    }
    const data = snapshot.val();
    const hasTwo = Boolean(data.player1 && data.player2);
    $("minecraftP1State").textContent = data.player1 ? "P1 · Conectado" : "P1 · Desconectado";
    $("minecraftP2State").textContent = data.player2 ? "P2 · Conectado" : "P2 · Aguardando";
    $("startMinecraftOnline").classList.toggle("hidden", !(roomPlayer === 1 && hasTwo && data.status === "ready"));
    if (data.status === "ready" && hasTwo) {
      setRoomStatus("Dois jogadores conectados. O P1 pode começar o mundo.");
    } else if (data.status === "ready" || data.status === "waiting") {
      setRoomStatus("Compartilhe o código para outra pessoa entrar.");
    }
    if (data.status === "playing" && !gameActive) {
      await launchGame();
    }
    if (roomPlayer === 1 && !data.player2 && gameActive) {
      stopEngine();
      roomStarted = false;
      showScreen("minecraftHome");
      $("minecraftRoomInfo").classList.remove("hidden");
      setRoomStatus("O outro jogador saiu. O mundo voltou para a sala.");
      await update(minecraftRoomRef(), { status: "waiting", players: null, blocks: null });
    }
  });
}

async function createOnlineRoom() {
  stopAll();
  roomCode = makeCode();
  roomPlayer = 1;
  soloMode = false;
  roomStarted = false;
  try {
    const roomRef = minecraftRoomRef();
    const existing = await get(roomRef);
    if (existing.exists()) {
      roomCode = makeCode();
      return createOnlineRoom();
    }
    await set(roomRef, {
      gameType: "minecraft",
      status: "waiting",
      player1: { connected: true, joinedAt: Date.now() }
    });
    await onDisconnect(roomRef).remove();
    $("minecraftRoomCode").textContent = roomCode;
    $("minecraftRoomInfo").classList.remove("hidden");
    setRoomStatus("Compartilhe o código com o outro jogador.");
    watchRoom();
  } catch (error) {
    setHomeStatus("Não foi possível criar o mundo. Verifique o Firebase.");
    console.error(error);
  }
}

async function joinOnlineRoom() {
  const code = $("minecraftRoomInput").value.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    setHomeStatus("Digite um código de 6 caracteres.");
    return;
  }
  stopAll();
  roomCode = code;
  roomPlayer = 2;
  soloMode = false;
  roomStarted = false;
  try {
    const roomRef = minecraftRoomRef();
    const snapshot = await get(roomRef);
    if (!snapshot.exists()) {
      setHomeStatus("Mundo não encontrado.");
      return;
    }
    const data = snapshot.val();
    if (data.gameType !== "minecraft") {
      setHomeStatus("Esse código não pertence a um mundo Minecraft.");
      return;
    }
    if (data.player2) {
      setHomeStatus("Esse mundo já tem dois jogadores.");
      return;
    }
    await update(roomRef, {
      player2: { connected: true, joinedAt: Date.now() },
      status: "ready"
    });
    await onDisconnect(ref(db, "rooms/" + roomCode + "/player2")).remove();
    $("minecraftRoomCode").textContent = roomCode;
    $("minecraftRoomInfo").classList.remove("hidden");
    setRoomStatus("Você entrou no mundo. Aguardando o P1 começar.");
    watchRoom();
  } catch (error) {
    setHomeStatus("Não foi possível entrar. Verifique o Firebase.");
    console.error(error);
  }
}

async function leaveOnlineRoom() {
  const oldCode = roomCode;
  const oldPlayer = roomPlayer;
  stopEngine();
  if (stopRoom) stopRoom();
  stopRoom = null;
  try {
    if (oldCode && oldPlayer === 1) {
      await remove(ref(db, "rooms/" + oldCode));
    } else if (oldCode && oldPlayer === 2) {
      await update(ref(db, "rooms/" + oldCode), {
        player2: null,
        status: "waiting",
        players: null,
        blocks: null
      });
    }
  } catch (error) {
    console.warn("Não foi possível limpar a sala Minecraft:", error);
  }
  roomCode = "";
  roomPlayer = 0;
  roomStarted = false;
  $("minecraftRoomInfo").classList.add("hidden");
  showScreen("minecraftHome");
}

function stopAll() {
  stopEngine();
  if (stopRoom) stopRoom();
  stopRoom = null;
  roomCode = "";
  roomPlayer = 0;
  roomStarted = false;
  $("minecraftRoomInfo").classList.add("hidden");
}

function startSolo() {
  stopAll();
  soloMode = true;
  showScreen("minecraftPlay");
  launchGame();
}

$("openMinecraft").addEventListener("click", () => {
  stopAll();
  $("minecraftJoinBox").classList.add("hidden");
  $("minecraftRoomInfo").classList.add("hidden");
  setHomeStatus("");
  showScreen("minecraftHome");
});

$("backMinecraft").addEventListener("click", async () => {
  if (roomCode && !soloMode) await leaveOnlineRoom();
  else stopAll();
  soloMode = false;
  showScreen("mainMenu");
  document.body.classList.remove("minecraft-active");
});

$("createMinecraftRoom").addEventListener("click", createOnlineRoom);
$("showMinecraftJoin").addEventListener("click", () => {
  $("minecraftJoinBox").classList.toggle("hidden");
  if (!$("minecraftJoinBox").classList.contains("hidden")) $("minecraftRoomInput").focus();
});
$("joinMinecraftRoom").addEventListener("click", joinOnlineRoom);
$("startMinecraftSolo").addEventListener("click", startSolo);
$("startMinecraftOnline").addEventListener("click", beginOnlineWorld);
$("leaveMinecraftRoom").addEventListener("click", leaveOnlineRoom);
$("backMinecraftGame").addEventListener("click", () => {
  if (!soloMode && roomCode) leaveOnlineRoom();
  else {
    stopAll();
    soloMode = false;
    showScreen("minecraftHome");
  }
});
