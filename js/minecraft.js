import { db } from "./firebase.js";
import {
  ref, get, set, update, onValue, onDisconnect, remove
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const $ = (id) => document.getElementById(id);
const ROOM_PATH = "rooms/";
const WORLD_LIMIT = 46;
const PLAYER_HEIGHT = 1.8;
const EYE_HEIGHT = 1.62;
const WALK_SPEED = 5.2;
const RUN_SPEED = 8.5;
const JUMP_SPEED = 8.4;
const GRAVITY = 23;
const MAX_HEALTH = 20;
const MAX_HUNGER = 20;

let THREE = null;
let roomCode = "";
let roomPlayer = 0;
let soloMode = false;
let gameActive = false;
let launching = false;
let roomStarted = false;
let stopRoom = null;
let stopRemote = null;
let gameLoop = 0;
let renderer = null;
let scene = null;
let camera = null;
let localPlayer = null;
let remotePlayer = null;
let remoteTarget = null;
let remoteAvatar = null;
let canvasHost = null;
let yaw = 0;
let pitch = 0;
let lastFrame = 0;
let lastSync = 0;
let syncBusy = false;
let resizeObserver = null;
let lookPointer = null;
let keyboardHandler = null;
let keyupHandler = null;
let blurHandler = null;
let mouseMoveHandler = null;
let health = MAX_HEALTH;
let hunger = MAX_HUNGER;
let input = { forward: false, back: false, left: false, right: false, jump: false, run: false };

function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let value = "";
  for (let i = 0; i < 6; i++) value += chars[Math.floor(Math.random() * chars.length)];
  return value;
}
function roomRef() { return ref(db, ROOM_PATH + roomCode); }
function playerRef(number) { return ref(db, ROOM_PATH + roomCode + "/players/p" + number); }
function positionRef(number) { return ref(db, ROOM_PATH + roomCode + "/positions/p" + number); }

function screensToHide() {
  ["mainMenu", "home", "settings", "bomberman", "bombermanPlay",
   "lobby", "game", "minecraftHome", "minecraftPlay"].forEach((id) => {
    const element = $(id);
    if (element) element.classList.add("hidden");
  });
}
function showScreen(id) {
  screensToHide();
  $(id).classList.remove("hidden");
  document.body.classList.toggle("minecraft-active", id === "minecraftPlay" || id === "minecraftHome");
}
function setHomeStatus(message) { $("minecraftStatus").textContent = message || ""; }
function setRoomStatus(message) { $("minecraftRoomStatus").textContent = message || ""; }
function setPlayStatus(message) { $("minecraftPlayStatus").textContent = message || ""; }

function updateStatusHud() {
  $("mcHealthFill").style.width = (health / MAX_HEALTH * 100) + "%";
  $("mcHungerFill").style.width = (hunger / MAX_HUNGER * 100) + "%";
  $("mcHealthText").textContent = health + "/" + MAX_HEALTH;
  $("mcHungerText").textContent = hunger + "/" + MAX_HUNGER;
  if (localPlayer) {
    $("minecraftCoordinates").textContent =
      "X: " + localPlayer.x.toFixed(1) + " · Z: " + localPlayer.z.toFixed(1);
  }
  const connection = soloMode
    ? "Modo solo · " + (input.run ? "Correndo" : "Andando")
    : "Online · P" + roomPlayer + " · " + (input.run ? "Correndo" : "Andando");
  $("mcConnectionStatus").textContent = connection;
}
function clearInput() {
  input = { forward: false, back: false, left: false, right: false, jump: false, run: false };
  document.querySelectorAll(".mc-touch-controls .pressed").forEach((button) => button.classList.remove("pressed"));
}

async function loadThree() {
  if (!THREE) THREE = await import("https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js");
}
function makeAvatar(color) {
  const group = new THREE.Group();
  const bodyMaterial = new THREE.MeshStandardMaterial({ color: color, roughness: 0.9 });
  const skinMaterial = new THREE.MeshStandardMaterial({ color: 0xd9a47b, roughness: 1 });
  const legMaterial = new THREE.MeshStandardMaterial({ color: 0x273747, roughness: 1 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.82, 0.36), bodyMaterial);
  body.position.y = 1.08;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.58, 0.58), skinMaterial);
  head.position.y = 1.82;
  const leg1 = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.56, 0.3), legMaterial);
  leg1.position.set(-0.18, 0.34, 0);
  const leg2 = leg1.clone();
  leg2.position.x = 0.18;
  group.add(body, head, leg1, leg2);
  group.traverse((object) => { if (object.isMesh) object.castShadow = true; });
  return group;
}
function setupWorld() {
  const host = $("minecraftCanvas");
  host.innerHTML = "";
  canvasHost = host;
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87c9f0);
  scene.fog = new THREE.Fog(0x87c9f0, 55, 125);

  camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 180);
  camera.rotation.order = "YXZ";

  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.setAttribute("aria-label", "Visão em primeira pessoa do mundo 3D");
  renderer.domElement.style.touchAction = "none";
  host.appendChild(renderer.domElement);

  scene.add(new THREE.HemisphereLight(0xe7f6ff, 0x64734a, 2.0));
  const sun = new THREE.DirectionalLight(0xfff2d1, 2.1);
  sun.position.set(-24, 38, -18);
  scene.add(sun);

  const dirt = new THREE.Mesh(
    new THREE.BoxGeometry(96, 2, 96),
    new THREE.MeshStandardMaterial({ color: 0x79502e, roughness: 1 })
  );
  dirt.position.y = -1.02;
  dirt.receiveShadow = true;
  scene.add(dirt);

  const grass = new THREE.Mesh(
    new THREE.PlaneGeometry(96, 96),
    new THREE.MeshStandardMaterial({ color: 0x68a83f, roughness: 1 })
  );
  grass.rotation.x = -Math.PI / 2;
  grass.position.y = 0.005;
  grass.receiveShadow = true;
  scene.add(grass);

  const grid = new THREE.GridHelper(96, 96, 0x426c31, 0x5b873f);
  grid.position.y = 0.018;
  const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];
  gridMaterials.forEach((material) => { material.transparent = true; material.opacity = 0.2; });
  scene.add(grid);

  const sunDisc = new THREE.Mesh(
    new THREE.SphereGeometry(4, 20, 14),
    new THREE.MeshBasicMaterial({ color: 0xfff1ae })
  );
  sunDisc.position.set(-35, 32, -72);
  scene.add(sunDisc);

  remoteAvatar = makeAvatar(roomPlayer === 1 ? 0xe35c5c : 0x39bd73);
  remoteAvatar.visible = false;
  scene.add(remoteAvatar);
  resizeRenderer();
}
function resizeRenderer() {
  if (!renderer || !camera || !canvasHost) return;
  const width = Math.max(1, canvasHost.clientWidth);
  const height = Math.max(1, canvasHost.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
function spawnLocalPlayer() {
  return roomPlayer === 2 && !soloMode
    ? { x: 4, y: 0, z: 2, vy: 0 }
    : { x: -4, y: 0, z: 2, vy: 0 };
}
function setupControls() {
  keyboardHandler = (event) => {
    if (!gameActive) return;
    const key = event.key.toLowerCase();
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", " ", "shift"].includes(key)) {
      event.preventDefault();
    }
    if (key === "w" || key === "arrowup") input.forward = true;
    if (key === "s" || key === "arrowdown") input.back = true;
    if (key === "a" || key === "arrowleft") input.left = true;
    if (key === "d" || key === "arrowright") input.right = true;
    if (key === " " && !event.repeat) input.jump = true;
    if (key === "shift") input.run = true;
  };
  keyupHandler = (event) => {
    const key = event.key.toLowerCase();
    if (key === "w" || key === "arrowup") input.forward = false;
    if (key === "s" || key === "arrowdown") input.back = false;
    if (key === "a" || key === "arrowleft") input.left = false;
    if (key === "d" || key === "arrowright") input.right = false;
    if (key === "shift") input.run = false;
  };
  blurHandler = clearInput;
  document.addEventListener("keydown", keyboardHandler, { passive: false });
  document.addEventListener("keyup", keyupHandler);
  window.addEventListener("blur", blurHandler);

  document.querySelectorAll("[data-mc-move]").forEach((button) => {
    const direction = button.dataset.mcMove;
    const start = (event) => {
      event.preventDefault();
      button.classList.add("pressed");
      input[direction] = true;
      try { button.setPointerCapture(event.pointerId); } catch (error) {}
    };
    const end = (event) => {
      if (event) event.preventDefault();
      button.classList.remove("pressed");
      input[direction] = false;
    };
    button.addEventListener("pointerdown", start);
    button.addEventListener("pointerup", end);
    button.addEventListener("pointercancel", end);
    button.addEventListener("lostpointercapture", end);
  });
  document.querySelectorAll("[data-mc-action]").forEach((button) => {
    const action = button.dataset.mcAction;
    const start = (event) => {
      event.preventDefault();
      button.classList.add("pressed");
      input[action] = true;
      try { button.setPointerCapture(event.pointerId); } catch (error) {}
    };
    const end = (event) => {
      if (event) event.preventDefault();
      button.classList.remove("pressed");
      if (action !== "jump") input[action] = false;
    };
    button.addEventListener("pointerdown", start);
    button.addEventListener("pointerup", end);
    button.addEventListener("pointercancel", end);
    button.addEventListener("lostpointercapture", end);
  });

  const canvas = renderer.domElement;
  canvas.addEventListener("pointerdown", (event) => {
    if (!gameActive) return;
    if (event.pointerType === "mouse") {
      if (canvas.requestPointerLock) canvas.requestPointerLock();
    } else {
      lookPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      try { canvas.setPointerCapture(event.pointerId); } catch (error) {}
    }
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch" && lookPointer && lookPointer.id === event.pointerId) {
      const dx = event.clientX - lookPointer.x;
      const dy = event.clientY - lookPointer.y;
      lookPointer.x = event.clientX;
      lookPointer.y = event.clientY;
      applyLook(dx, dy, 0.006);
    }
  });
  const releaseLook = (event) => {
    if (lookPointer && (!event || lookPointer.id === event.pointerId)) lookPointer = null;
  };
  canvas.addEventListener("pointerup", releaseLook);
  canvas.addEventListener("pointercancel", releaseLook);
  mouseMoveHandler = (event) => {
    if (document.pointerLockElement === canvas) applyLook(event.movementX, event.movementY, 0.0022);
  };
  document.addEventListener("mousemove", mouseMoveHandler);
  if (resizeObserver) resizeObserver.disconnect();
  resizeObserver = new ResizeObserver(resizeRenderer);
  resizeObserver.observe(canvasHost);
}
function applyLook(dx, dy, sensitivity) {
  yaw -= dx * sensitivity;
  pitch -= dy * sensitivity;
  pitch = Math.max(-1.35, Math.min(1.35, pitch));
}
function detachControls() {
  if (keyboardHandler) document.removeEventListener("keydown", keyboardHandler);
  if (keyupHandler) document.removeEventListener("keyup", keyupHandler);
  if (blurHandler) window.removeEventListener("blur", blurHandler);
  if (mouseMoveHandler) document.removeEventListener("mousemove", mouseMoveHandler);
  keyboardHandler = null;
  keyupHandler = null;
  blurHandler = null;
  mouseMoveHandler = null;
  document.querySelectorAll(".mc-touch-controls button").forEach((button) => {
    const clone = button.cloneNode(true);
    button.replaceWith(clone);
  });
  if (document.pointerLockElement) {
    try { document.exitPointerLock(); } catch (error) {}
  }
  lookPointer = null;
  if (resizeObserver) resizeObserver.disconnect();
  resizeObserver = null;
}
function movePlayer(dt) {
  const forwardAmount = (input.forward ? 1 : 0) - (input.back ? 1 : 0);
  const sideAmount = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const magnitude = Math.hypot(forwardAmount, sideAmount);
  if (magnitude > 0) {
    const f = forwardAmount / magnitude;
    const s = sideAmount / magnitude;
    const forwardX = -Math.sin(yaw);
    const forwardZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const speed = input.run ? RUN_SPEED : WALK_SPEED;
    localPlayer.x += (forwardX * f + rightX * s) * speed * dt;
    localPlayer.z += (forwardZ * f + rightZ * s) * speed * dt;
  }
  if (input.jump && localPlayer.y <= 0.001) localPlayer.vy = JUMP_SPEED;
  input.jump = false;
  localPlayer.vy -= GRAVITY * dt;
  localPlayer.y += localPlayer.vy * dt;
  if (localPlayer.y < 0) {
    localPlayer.y = 0;
    localPlayer.vy = 0;
  }
  localPlayer.x = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, localPlayer.x));
  localPlayer.z = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, localPlayer.z));
  camera.position.set(localPlayer.x, localPlayer.y + EYE_HEIGHT, localPlayer.z);
  camera.rotation.set(pitch, yaw, 0, "YXZ");
}
function updateRemoteAvatar(dt) {
  if (!remoteAvatar || !remoteTarget) return;
  remoteAvatar.visible = true;
  const target = new THREE.Vector3(remoteTarget.x, remoteTarget.y || 0, remoteTarget.z);
  remoteAvatar.position.lerp(target, Math.min(1, dt * 12));
  remoteAvatar.rotation.y = Number.isFinite(remoteTarget.yaw) ? remoteTarget.yaw : 0;
}
function publishPosition() {
  if (soloMode || !roomCode || !localPlayer || syncBusy) return;
  syncBusy = true;
  const payload = {
    x: localPlayer.x, y: localPlayer.y, z: localPlayer.z,
    yaw: yaw, updatedAt: Date.now()
  };
  set(positionRef(roomPlayer), payload)
    .catch(() => setPlayStatus("Falha ao sincronizar sua posição. Verifique a conexão."))
    .finally(() => { syncBusy = false; });
}
function frame(now) {
  if (!gameActive) return;
  const dt = Math.min(0.05, Math.max(0.001, (now - (lastFrame || now)) / 1000));
  lastFrame = now;
  movePlayer(dt);
  updateRemoteAvatar(dt);
  if (!soloMode && now - lastSync >= 120) {
    lastSync = now;
    publishPosition();
  }
  if (renderer && scene && camera) renderer.render(scene, camera);
  if (now % 250 < 20) updateStatusHud();
  gameLoop = requestAnimationFrame(frame);
}
async function launchGame() {
  if (gameActive || launching) return;
  launching = true;
  try {
    await loadThree();
    if (!soloMode && !roomCode) throw new Error("A sala do mundo não está selecionada.");
    health = MAX_HEALTH;
    hunger = MAX_HUNGER;
    yaw = soloMode ? 0 : (roomPlayer === 1 ? -Math.PI / 2 : Math.PI / 2);
    pitch = 0;
    localPlayer = spawnLocalPlayer();
    remoteTarget = null;
    setupWorld();
    if (!soloMode) {
      const otherNumber = roomPlayer === 1 ? 2 : 1;
      stopRemote = onValue(positionRef(otherNumber), (snapshot) => {
        const value = snapshot.val();
        remoteTarget = value && Number.isFinite(value.x) && Number.isFinite(value.z) ? value : null;
        if (remoteAvatar) remoteAvatar.visible = Boolean(remoteTarget);
        if (remoteTarget) setPlayStatus("Multiplayer online · Jogador " + otherNumber + " conectado ao mundo.");
        else setPlayStatus("Online · Aguardando o outro jogador aparecer.");
      });
    }
    showScreen("minecraftPlay");
    resizeRenderer();
    $("minecraftGameTitle").textContent = soloMode ? "Mundo plano · Solo" : "Mundo plano · " + roomCode;
    $("mcWorldLabel").textContent = soloMode ? "MUNDO PLANO · SOLO" : "MUNDO ONLINE · " + roomCode;
    $("minecraftCoordinates").textContent = "X: 0 · Z: 0";
    setPlayStatus(soloMode
      ? "Mundo 3D local · WASD ou setas para andar · Espaço para pular · Shift para correr."
      : "Mundo 3D compartilhado · P" + roomPlayer + " conectado.");
    setupControls();
    gameActive = true;
    launching = false;
    lastFrame = 0;
    lastSync = 0;
    updateStatusHud();
    if (!soloMode) publishPosition();
    gameLoop = requestAnimationFrame(frame);
  } catch (error) {
    launching = false;
    console.error("Erro ao iniciar o mundo 3D:", error);
    setHomeStatus("Não foi possível iniciar o 3D. Verifique se o navegador permite WebGL e se a conexão está ativa.");
    showScreen("minecraftHome");
    stopEngine();
  }
}
function stopEngine() {
  gameActive = false;
  launching = false;
  if (gameLoop) cancelAnimationFrame(gameLoop);
  gameLoop = 0;
  if (stopRemote) stopRemote();
  stopRemote = null;
  detachControls();
  clearInput();
  if (scene) {
    scene.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material) => material.dispose());
      }
    });
  }
  if (renderer) {
    renderer.dispose();
    if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
  }
  renderer = null;
  scene = null;
  camera = null;
  localPlayer = null;
  remoteAvatar = null;
  remoteTarget = null;
  canvasHost = null;
  syncBusy = false;
}
function watchRoom() {
  if (stopRoom) stopRoom();
  stopRoom = onValue(roomRef(), async (snapshot) => {
    if (!snapshot.exists()) {
      stopEngine();
      roomCode = "";
      roomPlayer = 0;
      roomStarted = false;
      $("minecraftRoomInfo").classList.add("hidden");
      showScreen("minecraftHome");
      setRoomStatus("O mundo foi encerrado pelo anfitrião.");
      return;
    }
    const data = snapshot.val();
    const players = data.players || {};
    const hasTwo = Boolean(players.p1 && players.p2);
    $("minecraftP1State").textContent = players.p1 ? "P1 · Conectado" : "P1 · Desconectado";
    $("minecraftP2State").textContent = players.p2 ? "P2 · Conectado" : "P2 · Aguardando";
    $("startMinecraftOnline").classList.toggle("hidden", !(roomPlayer === 1 && hasTwo && data.status === "ready"));
    if (data.status === "waiting") {
      setRoomStatus("Compartilhe o código para outra pessoa entrar.");
    } else if (data.status === "ready" && hasTwo) {
      setRoomStatus("Dois jogadores conectados. O P1 pode começar o mundo.");
    } else if (data.status === "playing") {
      setRoomStatus("Mundo em andamento.");
      if (!gameActive && !launching) await launchGame();
    }
    if (roomPlayer === 1 && !players.p2 && gameActive) {
      stopEngine();
      roomStarted = false;
      showScreen("minecraftHome");
      $("minecraftRoomInfo").classList.remove("hidden");
      setRoomStatus("O outro jogador saiu. O mundo voltou para a sala.");
      await update(roomRef(), { status: "waiting" });
    }
  }, (error) => {
    setRoomStatus("Erro ao acompanhar a sala: " + error.message);
  });
}
async function createOnlineRoom() {
  stopAll();
  soloMode = false;
  roomPlayer = 1;
  roomStarted = false;
  setHomeStatus("");
  try {
    let found = false;
    for (let attempt = 0; attempt < 8; attempt++) {
      roomCode = makeCode();
      const existing = await get(roomRef());
      if (!existing.exists()) { found = true; break; }
    }
    if (!found) throw new Error("Não foi possível gerar um código livre.");
    await set(roomRef(), {
      gameType: "minecraft3d",
      status: "waiting",
      players: { p1: { online: true, joinedAt: Date.now() } }
    });
    await onDisconnect(playerRef(1)).remove();
    $("minecraftRoomCode").textContent = roomCode;
    $("minecraftRoomInfo").classList.remove("hidden");
    $("minecraftJoinBox").classList.add("hidden");
    setRoomStatus("Compartilhe o código. Quando P2 entrar, P1 poderá começar.");
    watchRoom();
  } catch (error) {
    roomCode = "";
    roomPlayer = 0;
    setHomeStatus("Não foi possível criar o mundo. Verifique o Firebase e as regras do banco.");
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
  soloMode = false;
  roomCode = code;
  roomPlayer = 2;
  roomStarted = false;
  try {
    const snapshot = await get(roomRef());
    if (!snapshot.exists()) throw new Error("Mundo não encontrado.");
    const data = snapshot.val();
    if (data.gameType !== "minecraft3d") throw new Error("Esse código não pertence a um mundo Minecraft 3D.");
    if (data.players && data.players.p2) throw new Error("Esse mundo já tem dois jogadores.");
    await update(roomRef(), {
      "players/p2": { online: true, joinedAt: Date.now() },
      status: "ready"
    });
    await onDisconnect(playerRef(2)).remove();
    $("minecraftRoomCode").textContent = roomCode;
    $("minecraftRoomInfo").classList.remove("hidden");
    $("minecraftJoinBox").classList.add("hidden");
    setRoomStatus("Você entrou no mundo. Aguardando o P1 começar.");
    watchRoom();
  } catch (error) {
    roomCode = "";
    roomPlayer = 0;
    setHomeStatus(error.message || "Não foi possível entrar. Verifique a conexão.");
    console.error(error);
  }
}
async function beginOnlineWorld() {
  if (roomPlayer !== 1 || roomStarted || !roomCode) return;
  roomStarted = true;
  try {
    await update(roomRef(), { status: "playing", startedAt: Date.now() });
  } catch (error) {
    roomStarted = false;
    setRoomStatus("Não foi possível iniciar o mundo. Verifique a conexão.");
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
      await remove(ref(db, ROOM_PATH + oldCode));
    } else if (oldCode && oldPlayer === 2) {
      await update(ref(db, ROOM_PATH + oldCode), {
        "players/p2": null,
        "positions/p2": null,
        status: "waiting"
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
  setHomeStatus("");
  launchGame();
}
$("openMinecraft").addEventListener("click", () => {
  stopAll();
  soloMode = false;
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
});
$("createMinecraftRoom").addEventListener("click", createOnlineRoom);
$("showMinecraftJoin").addEventListener("click", () => {
  $("minecraftJoinBox").classList.toggle("hidden");
  if (!$("minecraftJoinBox").classList.contains("hidden")) $("minecraftRoomInput").focus();
});
$("joinMinecraftRoom").addEventListener("click", joinOnlineRoom);
$("minecraftRoomInput").addEventListener("keydown", (event) => {
  if (event.key === "Enter") joinOnlineRoom();
});
$("startMinecraftSolo").addEventListener("click", startSolo);
$("startMinecraftOnline").addEventListener("click", beginOnlineWorld);
$("leaveMinecraftRoom").addEventListener("click", leaveOnlineRoom);
$("backMinecraftGame").addEventListener("click", async () => {
  if (!soloMode && roomCode) await leaveOnlineRoom();
  else {
    stopAll();
    soloMode = false;
    showScreen("minecraftHome");
  }
});
window.addEventListener("beforeunload", () => {
  if (stopRoom) stopRoom();
  if (stopRemote) stopRemote();
});
