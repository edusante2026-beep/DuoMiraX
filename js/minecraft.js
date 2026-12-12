import { db } from "./firebase.js";
import {
  ref, get, set, update, onValue, onDisconnect, remove
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const $ = (id) => document.getElementById(id);
const ROOM_PATH = "rooms/";
const WORLD_LIMIT = 128;
const PLAYER_HEIGHT = 1.8;
const EYE_HEIGHT = 1.62;
const WALK_SPEED = 5.2;
const RUN_SPEED = 8.5;
const JUMP_SPEED = 8.4;
const GRAVITY = 23;
const MAX_HEALTH = 20;
const MAX_HUNGER = 20;
const VILLAGE_CENTER = { x: 78, z: -72 };
const CAVES = [{ x: -68, z: -48 }, { x: 82, z: 72 }];
const RIVER_WIDTH = 4.6;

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
let treeColliders = [];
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

// Altura determinística: os dois aparelhos calculam a mesma superfície sem enviar o mapa inteiro.
function baseTerrainHeight(x, z) {
  return 2.6
    + 1.65 * Math.sin(x * 0.075) * Math.cos(z * 0.08)
    + 0.55 * Math.sin((x + z) * 0.14)
    + 0.28 * Math.cos((x - z) * 0.18);
}
function smooth01(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}
function riverCenterX(z) {
  return 36 + Math.sin(z * 0.025) * 20 + Math.sin(z * 0.065) * 6;
}
function caveInfluence(x, z, cave) {
  const nx = Math.abs(x - cave.x) / 4.8;
  const nz = Math.abs(z - cave.z) / 14.5;
  if (nx >= 1 || nz >= 1) return 0;
  return (1 - smooth01(nx)) * (1 - smooth01(nz));
}
function terrainHeight(x, z) {
  let height = baseTerrainHeight(x, z);
  const riverDistance = Math.abs(x - riverCenterX(z));
  if (riverDistance < 5.8) {
    height -= 1.65 * (1 - smooth01(riverDistance / 5.8));
  }
  for (const cave of CAVES) {
    const influence = caveInfluence(x, z, cave);
    if (influence > 0) height -= 4.5 * influence;
  }
  return height;
}

function createTerrain() {
  const size = WORLD_LIMIT * 2;
  const segments = 192;
  const positions = [];
  const colors = [];
  const indices = [];
  const lightGrass = new THREE.Color(0x86b94d);
  const deepGrass = new THREE.Color(0x548b37);

  for (let iz = 0; iz <= segments; iz++) {
    const z = -WORLD_LIMIT + size * iz / segments;
    for (let ix = 0; ix <= segments; ix++) {
      const x = -WORLD_LIMIT + size * ix / segments;
      const height = terrainHeight(x, z);
      positions.push(x, height, z);
      const patch = (Math.sin(x * 0.37 + z * 0.19) * Math.cos(z * 0.31 - x * 0.13) + 1) * 0.5;
      const color = deepGrass.clone().lerp(lightGrass, 0.28 + patch * 0.38);
      color.multiplyScalar(0.94 + patch * 0.1);
      colors.push(color.r, color.g, color.b);
    }
  }

  for (let iz = 0; iz < segments; iz++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iz * (segments + 1) + ix;
      const b = a + 1;
      const c = a + segments + 1;
      const d = c + 1;
      // Ordem dos vértices voltada para cima.
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const terrain = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    flatShading: false
  }));
  terrain.receiveShadow = true;
  scene.add(terrain);

  const soil = new THREE.Mesh(
    new THREE.BoxGeometry(size, 20, size),
    new THREE.MeshStandardMaterial({ color: 0x79502e, roughness: 1 })
  );
  soil.position.y = -15;
  soil.receiveShadow = true;
  scene.add(soil);
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function createTrees() {
  const random = seededRandom(73291);
  const trees = [];
  treeColliders = [];

  for (let attempt = 0; attempt < 5200 && trees.length < 260; attempt++) {
    const x = -WORLD_LIMIT + 5 + random() * (WORLD_LIMIT * 2 - 10);
    const z = -WORLD_LIMIT + 5 + random() * (WORLD_LIMIT * 2 - 10);
    if (Math.hypot(x + 4, z - 2) < 13 || Math.hypot(x - 4, z - 2) < 13) continue;
    if (Math.hypot(x - VILLAGE_CENTER.x, z - VILLAGE_CENTER.z) < 28) continue;
    if (Math.abs(x - riverCenterX(z)) < 9) continue;
    if (CAVES.some((cave) => caveInfluence(x, z, cave) > 0.02)) continue;
    if (trees.some((tree) => Math.hypot(tree.x - x, tree.z - z) < 4.8)) continue;
    const scale = 0.86 + random() * 0.28;
    const tree = { x, z, y: terrainHeight(x, z), scale, rotation: random() * Math.PI * 2 };
    trees.push(tree);
    treeColliders.push({ x, z, radius: 0.75 * scale });
  }

  const dummy = new THREE.Object3D();
  const addLayer = (geometry, material, height, extraScale = 1) => {
    const mesh = new THREE.InstancedMesh(geometry, material, trees.length);
    trees.forEach((tree, index) => {
      dummy.position.set(tree.x, tree.y + height * tree.scale, tree.z);
      dummy.rotation.set(0, tree.rotation, 0);
      const scale = tree.scale * extraScale;
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  };

  const wood = new THREE.MeshStandardMaterial({ color: 0x80502d, roughness: 1 });
  const leavesA = new THREE.MeshStandardMaterial({ color: 0x367d32, roughness: 1 });
  const leavesB = new THREE.MeshStandardMaterial({ color: 0x438d38, roughness: 1 });
  const leavesC = new THREE.MeshStandardMaterial({ color: 0x579e40, roughness: 1 });
  addLayer(new THREE.BoxGeometry(0.7, 3.4, 0.7), wood, 1.7);
  addLayer(new THREE.BoxGeometry(2.65, 1.95, 2.65), leavesA, 3.2);
  addLayer(new THREE.BoxGeometry(2.25, 1.9, 2.25), leavesB, 4.35);
  addLayer(new THREE.BoxGeometry(1.5, 1.25, 1.5), leavesC, 5.3);
}


function createRiver() {
  const positions = [];
  const indices = [];
  const segments = 240;
  const halfWidth = RIVER_WIDTH / 2;

  for (let i = 0; i <= segments; i++) {
    const z = -WORLD_LIMIT + (WORLD_LIMIT * 2 * i) / segments;
    const centerX = riverCenterX(z);
    const waterY = baseTerrainHeight(centerX, z) - 1.12;
    positions.push(centerX - halfWidth, waterY, z, centerX + halfWidth, waterY, z);
    if (i < segments) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const water = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    color: 0x258fc4,
    transparent: true,
    opacity: 0.82,
    roughness: 0.2,
    metalness: 0.05,
    side: THREE.DoubleSide
  }));
  water.receiveShadow = true;
  scene.add(water);
}

function addWorldBox(parent, geometry, material, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function createCaves() {
  const rock = new THREE.MeshStandardMaterial({ color: 0x55545a, roughness: 1 });
  const darkRock = new THREE.MeshStandardMaterial({ color: 0x20232a, roughness: 1 });
  const caveRim = new THREE.MeshStandardMaterial({ color: 0x77736c, roughness: 1 });

  CAVES.forEach((cave, index) => {
    const base = baseTerrainHeight(cave.x, cave.z);
    const floorY = base - 4.5;
    const length = 27;
    const roofY = base + 0.42;
    const caveGroup = new THREE.Group();
    caveGroup.position.set(cave.x, 0, cave.z);

    addWorldBox(caveGroup, new THREE.BoxGeometry(0.9, 5.0, length), rock, -4.25, base - 2.05, 0);
    addWorldBox(caveGroup, new THREE.BoxGeometry(0.9, 5.0, length), rock, 4.25, base - 2.05, 0);
    addWorldBox(caveGroup, new THREE.BoxGeometry(8.9, 1.0, length), darkRock, 0, roofY, 0);
    addWorldBox(caveGroup, new THREE.BoxGeometry(8.6, 5.0, 0.8), darkRock, 0, base - 2.05, 13.1);

    const mouth = addWorldBox(
      caveGroup,
      new THREE.PlaneGeometry(7.1, 4.6),
      new THREE.MeshBasicMaterial({ color: 0x090c12, side: THREE.DoubleSide }),
      0, base - 2.25, -13.48
    );
    mouth.rotation.y = Math.PI;
    addWorldBox(caveGroup, new THREE.BoxGeometry(1.2, 5.2, 2.0), caveRim, -4.55, base - 1.9, -12.4);
    addWorldBox(caveGroup, new THREE.BoxGeometry(1.2, 5.2, 2.0), caveRim, 4.55, base - 1.9, -12.4);

    // Rochas irregulares marcam a entrada sem bloquear o caminho central.
    for (let side = -1; side <= 1; side += 2) {
      const boulder = new THREE.Mesh(
        new THREE.DodecahedronGeometry(1.45 + index * 0.12, 0),
        caveRim
      );
      boulder.position.set(side * 4.2, base - 0.15, -11.7);
      boulder.rotation.set(0.3, side * 0.4, 0.2);
      boulder.castShadow = true;
      caveGroup.add(boulder);
    }
    scene.add(caveGroup);
    // A passagem rebaixada é calculada por terrainHeight e pode ser percorrida.
    void floorY;
  });
}

function createVillage() {
  const wall = new THREE.MeshStandardMaterial({ color: 0xc4a477, roughness: 1 });
  const roof = new THREE.MeshStandardMaterial({ color: 0x79452f, roughness: 1 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x654128, roughness: 1 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x72c7d8, roughness: 0.35 });
  const houses = [
    { x: -10, z: -8, tint: 0xc4a477 },
    { x: 9, z: -10, tint: 0xd0b486 },
    { x: -11, z: 9, tint: 0xbda078 },
    { x: 10, z: 10, tint: 0xd7bd91 },
    { x: 0, z: 1, tint: 0xc7a77c }
  ];
  houses.forEach((house, index) => {
    const x = VILLAGE_CENTER.x + house.x;
    const z = VILLAGE_CENTER.z + house.z;
    const group = new THREE.Group();
    group.position.set(x, terrainHeight(x, z), z);
    group.rotation.y = index * 0.27;
    const walls = new THREE.MeshStandardMaterial({ color: house.tint, roughness: 1 });
    addWorldBox(group, new THREE.BoxGeometry(5.8, 3.4, 5.4), walls, 0, 1.7, 0);
    addWorldBox(group, new THREE.ConeGeometry(4.35, 2.8, 4), roof, 0, 4.65, 0).rotation.y = Math.PI / 4;
    addWorldBox(group, new THREE.BoxGeometry(1.15, 2.2, 0.14), wood, 0, 1.1, 2.76);
    addWorldBox(group, new THREE.BoxGeometry(1.0, 0.9, 0.12), glass, -1.85, 2.05, 2.76);
    addWorldBox(group, new THREE.BoxGeometry(1.0, 0.9, 0.12), glass, 1.85, 2.05, 2.76);
    scene.add(group);
    treeColliders.push({ x, z, radius: 3.8 });
  });

  const road = new THREE.MeshStandardMaterial({ color: 0x9a865e, roughness: 1 });
  const centerX = VILLAGE_CENTER.x;
  const centerZ = VILLAGE_CENTER.z;
  addWorldBox(scene, new THREE.BoxGeometry(3.8, 0.18, 25), road, centerX, terrainHeight(centerX, centerZ) + 0.04, centerZ);
  addWorldBox(scene, new THREE.BoxGeometry(24, 0.18, 3.5), road, centerX, terrainHeight(centerX, centerZ) + 0.05, centerZ);

  const crop = new THREE.MeshStandardMaterial({ color: 0x9da83d, roughness: 1 });
  const soil = new THREE.MeshStandardMaterial({ color: 0x795437, roughness: 1 });
  const farm = new THREE.Group();
  farm.position.set(centerX + 19, terrainHeight(centerX + 19, centerZ + 3), centerZ + 3);
  addWorldBox(farm, new THREE.BoxGeometry(11, 0.18, 9), soil, 0, 0.05, 0);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 5; col++) {
      addWorldBox(farm, new THREE.BoxGeometry(0.35, 0.9, 0.35), crop, -4 + col * 1.8, 0.55, -3 + row * 1.8);
    }
  }
  scene.add(farm);
}

function makeMob(kind) {
  const group = new THREE.Group();
  const legs = [];
  const box = (material, width, height, depth, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  };
  const dark = new THREE.MeshStandardMaterial({ color: 0x443b36, roughness: 1 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xc99069, roughness: 1 });
  let bodyMaterial;
  let headMaterial;

  if (kind === "pig") {
    bodyMaterial = new THREE.MeshStandardMaterial({ color: 0xe58c9c, roughness: 1 });
    headMaterial = bodyMaterial;
  } else if (kind === "sheep") {
    bodyMaterial = new THREE.MeshStandardMaterial({ color: 0xe5e0ce, roughness: 1 });
    headMaterial = new THREE.MeshStandardMaterial({ color: 0x55515a, roughness: 1 });
  } else if (kind === "zombie") {
    bodyMaterial = new THREE.MeshStandardMaterial({ color: 0x397b55, roughness: 1 });
    headMaterial = bodyMaterial;
  } else if (kind === "villager") {
    bodyMaterial = new THREE.MeshStandardMaterial({ color: 0x80634b, roughness: 1 });
    headMaterial = skin;
  } else {
    bodyMaterial = new THREE.MeshStandardMaterial({ color: 0xe0ddd3, roughness: 1 });
    headMaterial = new THREE.MeshStandardMaterial({ color: 0x78543b, roughness: 1 });
  }

  if (kind === "zombie" || kind === "villager") {
    box(bodyMaterial, 0.72, 0.95, 0.38, 0, 1.05, 0);
    box(headMaterial, 0.62, 0.62, 0.62, 0, 1.85, 0);
    box(dark, 0.12, 0.08, 0.08, -0.14, 1.9, 0.32);
    box(dark, 0.12, 0.08, 0.08, 0.14, 1.9, 0.32);
    for (const side of [-1, 1]) {
      const leg = box(dark, 0.25, 0.62, 0.28, side * 0.19, 0.31, 0);
      legs.push(leg);
    }
  } else {
    box(bodyMaterial, 0.95, 0.72, 1.35, 0, 0.92, 0);
    box(headMaterial, 0.62, 0.65, 0.62, 0, 1.25, 0.82);
    if (kind === "cow") {
      box(dark, 0.28, 0.18, 0.1, -0.22, 1.67, 0.8);
      box(dark, 0.28, 0.18, 0.1, 0.22, 1.67, 0.8);
    }
    if (kind === "pig") {
      box(new THREE.MeshStandardMaterial({ color: 0xc76d80, roughness: 1 }), 0.35, 0.25, 0.12, 0, 1.17, 1.15);
    }
    if (kind === "sheep") {
      for (const offset of [-0.42, 0, 0.42]) {
        box(new THREE.MeshStandardMaterial({ color: 0xf3eee1, roughness: 1 }), 0.45, 0.48, 0.48, offset, 1.15, -0.1);
      }
    }
    for (const side of [-1, 1]) {
      for (const front of [-1, 1]) {
        const leg = box(dark, 0.2, 0.58, 0.22, side * 0.3, 0.29, front * 0.43);
        legs.push(leg);
      }
    }
  }
  return { group, legs };
}

const mobs = [];
function createMobs() {
  mobs.length = 0;
  const random = seededRandom(481516);
  const addMob = (kind, x, z, phase, radius, speed) => {
    const model = makeMob(kind);
    scene.add(model.group);
    mobs.push({ kind, group: model.group, legs: model.legs, x, z, phase, radius, speed, lastX: x, lastZ: z });
  };

  const nearby = [
    ["cow", 14, -17], ["pig", -17, -22], ["sheep", 14, 23], ["cow", -24, 18]
  ];
  nearby.forEach((entry, index) => addMob(entry[0], entry[1], entry[2], index * 1.7, 2.4 + index, 0.38));

  const wildKinds = ["cow", "pig", "sheep", "cow", "pig", "sheep", "zombie", "zombie", "cow", "sheep"];
  let added = 0;
  for (let attempt = 0; attempt < 900 && added < wildKinds.length; attempt++) {
    const x = -WORLD_LIMIT + 12 + random() * (WORLD_LIMIT * 2 - 24);
    const z = -WORLD_LIMIT + 12 + random() * (WORLD_LIMIT * 2 - 24);
    if (Math.hypot(x + 4, z - 2) < 24) continue;
    if (Math.hypot(x - VILLAGE_CENTER.x, z - VILLAGE_CENTER.z) < 30) continue;
    if (Math.abs(x - riverCenterX(z)) < 11) continue;
    if (CAVES.some((cave) => caveInfluence(x, z, cave) > 0.05)) continue;
    addMob(wildKinds[added], x, z, random() * Math.PI * 2, 2.5 + random() * 3.5, 0.22 + random() * 0.2);
    added++;
  }

  const villagers = [
    [VILLAGE_CENTER.x - 5, VILLAGE_CENTER.z - 1],
    [VILLAGE_CENTER.x + 5, VILLAGE_CENTER.z + 2],
    [VILLAGE_CENTER.x - 2, VILLAGE_CENTER.z + 7],
    [VILLAGE_CENTER.x + 2, VILLAGE_CENTER.z - 8]
  ];
  villagers.forEach((point, index) => addMob("villager", point[0], point[1], index * 1.4, 2.1, 0.24));
}

function updateMobs(seconds) {
  for (const mob of mobs) {
    const angle = seconds * mob.speed + mob.phase;
    const x = mob.x + Math.cos(angle) * mob.radius;
    const z = mob.z + Math.sin(angle * 0.83) * mob.radius;
    const dx = x - mob.lastX;
    const dz = z - mob.lastZ;
    mob.group.position.set(x, terrainHeight(x, z), z);
    if (Math.hypot(dx, dz) > 0.0005) mob.group.rotation.y = Math.atan2(dx, dz);
    const walking = Math.sin(angle * 5) * 0.32;
    mob.legs.forEach((leg, index) => { leg.rotation.x = index % 2 ? walking : -walking; });
    mob.lastX = x;
    mob.lastZ = z;
  }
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
  scene.fog = new THREE.Fog(0x87c9f0, 125, 300);

  camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 360);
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

  createTerrain();
  createRiver();
  createTrees();
  createCaves();
  createVillage();
  createMobs();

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
  const x = roomPlayer === 2 && !soloMode ? 4 : -4;
  const z = 2;
  return { x, y: terrainHeight(x, z), z, vy: 0, grounded: true };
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

  localPlayer.x = Math.max(-WORLD_LIMIT + 1, Math.min(WORLD_LIMIT - 1, localPlayer.x));
  localPlayer.z = Math.max(-WORLD_LIMIT + 1, Math.min(WORLD_LIMIT - 1, localPlayer.z));

  // Colisão simples com troncos: o jogador pode contornar as árvores, sem atravessá-las.
  for (const tree of treeColliders) {
    const dx = localPlayer.x - tree.x;
    const dz = localPlayer.z - tree.z;
    const distance = Math.hypot(dx, dz);
    const minimum = tree.radius + 0.38;
    if (distance < minimum) {
      const safeDistance = Math.max(distance, 0.001);
      localPlayer.x = tree.x + (dx / safeDistance) * minimum;
      localPlayer.z = tree.z + (dz / safeDistance) * minimum;
    }
  }

  const groundY = terrainHeight(localPlayer.x, localPlayer.z);
  if (input.jump && localPlayer.grounded) {
    localPlayer.vy = JUMP_SPEED;
    localPlayer.grounded = false;
  }
  input.jump = false;

  if (localPlayer.y <= groundY + 0.04 && localPlayer.vy <= 0) {
    localPlayer.y = groundY;
    localPlayer.vy = 0;
    localPlayer.grounded = true;
  } else {
    localPlayer.vy -= GRAVITY * dt;
    localPlayer.y += localPlayer.vy * dt;
    if (localPlayer.y <= groundY) {
      localPlayer.y = groundY;
      localPlayer.vy = 0;
      localPlayer.grounded = true;
    }
  }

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
  updateMobs(Date.now() / 1000);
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
    $("minecraftGameTitle").textContent = soloMode ? "Mundo aberto · Solo" : "Mundo aberto · " + roomCode;
    $("mcWorldLabel").textContent = soloMode ? "RIOS · CAVERNAS · VILAS · MOBS" : "ONLINE · MUNDO ABERTO";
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
