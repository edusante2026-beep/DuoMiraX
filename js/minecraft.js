import { db } from "./firebase.js";
import {
  ref, get, set, update, onValue, onDisconnect, remove, runTransaction
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const $ = (id) => document.getElementById(id);
const ROOM_PATH = "rooms/";
const WORLD_LIMIT = 80;
const SERUM_ISLAND_MIN_X = WORLD_LIMIT + 20;
const SERUM_ISLAND_MAX_X = SERUM_ISLAND_MIN_X + WORLD_LIMIT * 2;
const SERUM_ISLAND_CENTER_X = (SERUM_ISLAND_MIN_X + SERUM_ISLAND_MAX_X) / 2;
const MOB_ISLAND_CHANCE = 1 / 50000000;
const PLAYER_HEIGHT = 1.8;
const EYE_HEIGHT = 1.62;
const WALK_SPEED = 5.2;
const RUN_SPEED = 8.5;
const JUMP_SPEED = 8.4;
const GRAVITY = 23;
const MAX_HEALTH = 20;
const MAX_HUNGER = 20;
const VILLAGE_CENTER = { x: 50, z: -48 };
const CAVES = [{ x: -48, z: -38 }, { x: -48, z: 48 }];
const RIVER_WIDTH = 4.6;

let THREE = null;
let roomCode = "";
let roomPlayer = 0;
let soloMode = false;
let gameActive = false;
let launching = false;
let roomStarted = false;
let worldStartedAt = 0;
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
let pitch = -0.24;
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
let oxygen=10,hungerClock=0,oxygenClock=0,bubbleClock=0,damageClock=0;
let bubbles=[];
let sunLight=null,worldHemisphere=null,sunDisc=null,moonDisc=null;
let ballGroup=null,ballVelocity={x:0,z:0},ballSpeech=null,nightIsActive=false,ballKickCooldown=0;
let kickLeg=null,kickAnimation=0;
let input = { forward:false,back:false,left:false,right:false,jump:false,run:false,joyX:0,joyY:0 };
let stopBlocks = null;
let stopFish = null;
let fishEntities = [];
let fishAngry = false;
let lastFishBiteAt = 0;
let deathReason = "";
let deathScreenOpen = false;
let fishRaycastTargets = [];
let seenBlockEdits = new Map();
let blockMaterials = {};
let blockGeometry = null;
let blockBuckets = new Map();
let blockRecordMap = new Map();
let blockRaycastTargets = [];
let placedBlockMeshes = new Map();
let worldEdits = new Map();
let blockRaycaster = null;
let blockRayCenter = null;
let blockDummy = null;
let selectedSlot = 0;
const HOTBAR_ITEMS = ["grass","dirt","stone","wood","sand","planks","brick","glass","torch"];
const FISH_VARIANTS = ["cod","salmon","clownfish","blue_tang","pufferfish"];
const ITEM_INFO = {
  grass:{name:"Grama",icon:"🟩"},dirt:{name:"Terra",icon:"🟫"},
  stone:{name:"Pedra",icon:"🪨"},wood:{name:"Madeira",icon:"🪵"},
  leaves:{name:"Folhas",icon:"🌿"},sand:{name:"Areia",icon:"🟨"},
  planks:{name:"Tábuas",icon:"🪚"},brick:{name:"Tijolos",icon:"🧱"},
  glass:{name:"Vidro",icon:"🪟"},torch:{name:"Tocha",icon:"🔦"},
  coal:{name:"Carvão",icon:"⚫"},
  cod:{name:"Bacalhau cru",icon:"🐟"},
  salmon:{name:"Salmão cru",icon:"🍣"},
  clownfish:{name:"Peixe-palhaço",icon:"🐠"},
  blue_tang:{name:"Peixe-azul",icon:"🐟"},
  pufferfish:{name:"Baiacu",icon:"🐡"}
};
let inventory = {grass:24,dirt:24,stone:20,wood:8,leaves:0,sand:12,planks:0,brick:0,glass:0,torch:0,coal:2,cod:0,salmon:0,clownfish:0,blue_tang:0,pufferfish:0};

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
function showDeathScreen(reason) {
  if (deathScreenOpen) return;
  deathReason = reason || "Você morreu.";
  deathScreenOpen = true;
  gameActive = false;
  if (gameLoop) cancelAnimationFrame(gameLoop);
  gameLoop = 0;
  clearInput();
  const title = $("mcDeathTitle");
  const overlay = $("mcDeathOverlay");
  if (title) title.textContent = deathReason;
  if (overlay) overlay.classList.remove("hidden");
}
function applyDamage(amount, cause) {
  if (deathScreenOpen || health <= 0) return;
  health = Math.max(0, health - amount);
  updateStatusHud();
  if (health <= 0) {
    const messages = {
      fish: "Você morreu por peixe.",
      drowning: "Você morreu afogado.",
      zombie: "Você morreu para um zumbi.",
      hunger: "Você morreu de fome."
    };
    showDeathScreen(messages[cause] || "Você morreu.");
  }
}
function respawnMinecraft() {
  if (!deathScreenOpen) return;
  health = MAX_HEALTH;
  hunger = MAX_HUNGER;
  oxygen = 10;
  hungerClock = 0;
  oxygenClock = 0;
  damageClock = 0;
  bubbleClock = 0;
  lastFishBiteAt = 0;
  bubbles.forEach(b => {
    if (scene && b.mesh) scene.remove(b.mesh);
    b.mesh?.geometry?.dispose();
    b.mesh?.material?.dispose();
  });
  bubbles = [];
  localPlayer = spawnLocalPlayer();
  localPlayer.y = getGroundHeight(localPlayer.x, localPlayer.z, terrainHeight(localPlayer.x, localPlayer.z) + 1);
  deathScreenOpen = false;
  deathReason = "";
  $("mcDeathOverlay")?.classList.add("hidden");
  setPlayStatus("Você renasceu. Continue explorando!");
  updateStatusHud();
  gameActive = true;
  lastFrame = 0;
  if (!soloMode) publishPosition();
  gameLoop = requestAnimationFrame(frame);
}
async function returnToMinecraftStart() {
  deathScreenOpen = false;
  deathReason = "";
  $("mcDeathOverlay")?.classList.add("hidden");
  if (roomCode && !soloMode) await leaveOnlineRoom();
  else stopAll();
  soloMode = false;
  showScreen("mainMenu");
}

function updateStatusHud() {
  $("mcHealthFill").style.width = (health / MAX_HEALTH * 100) + "%";
  $("mcHungerFill").style.width = (hunger / MAX_HUNGER * 100) + "%";
  $("mcHealthText").textContent = health + "/" + MAX_HEALTH;
  $("mcHungerText").textContent = hunger + "/" + MAX_HUNGER;
  const of=$("mcOxygenFill"),ot=$("mcOxygenText"),orow=$("mcOxygenRow");if(of)of.style.width=(oxygen/10*100)+"%";if(ot)ot.textContent=oxygen+"/10";if(orow)orow.classList.toggle("hidden",!isUnderwater());
  if (localPlayer) {
    $("minecraftCoordinates").textContent =
      "X: " + localPlayer.x.toFixed(1) + " · Z: " + localPlayer.z.toFixed(1);
  }
  const connection = soloMode
    ? "Solo · " + (input.run ? "Correndo" : "Andando")
    : "Online · P" + roomPlayer + " · " + (input.run ? "Correndo" : "Andando");
  $("mcConnectionStatus").textContent = connection;
  renderHotbar();
}
function clearInput(){
  input={forward:false,back:false,left:false,right:false,jump:false,run:false,joyX:0,joyY:0};
  document.querySelectorAll(".mc-touch-controls .pressed").forEach(button=>button.classList.remove("pressed"));
  const knob=$("mcJoystickKnob");if(knob)knob.style.transform="translate(0,0)";
}

async function loadThree() {
  if (THREE) return;
  try {
    THREE = await import("https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js");
  } catch (firstError) {
    try {
      THREE = await import("https://unpkg.com/three@0.160.0/build/three.module.js");
    } catch (fallbackError) {
      throw new Error("Não foi possível carregar o motor 3D. Confira a conexão e tente novamente.", { cause: fallbackError });
    }
  }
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

const BLOCK_CHUNK_SIZE = 64;
function voxelKey(x,y,z){return Math.floor(x)+","+Math.floor(y)+","+Math.floor(z);}
function voxelChunkKey(x,z,type){return Math.floor(x/BLOCK_CHUNK_SIZE)+":"+Math.floor(z/BLOCK_CHUNK_SIZE)+":"+type;}
function createBlockMaterials(){
  blockGeometry=new THREE.BoxGeometry(1,1,1);
  blockMaterials={
    grass:new THREE.MeshStandardMaterial({color:0x78a94b,roughness:1}),
    syringeGrass:new THREE.MeshStandardMaterial({color:0x9b55d8,roughness:1}),
    dirt:new THREE.MeshStandardMaterial({color:0x79502e,roughness:1}),
    stone:new THREE.MeshStandardMaterial({color:0x777d84,roughness:1}),
    wood:new THREE.MeshStandardMaterial({color:0x80502d,roughness:1}),
    leaves:new THREE.MeshStandardMaterial({color:0x438d38,roughness:1}),
    sand:new THREE.MeshStandardMaterial({color:0xd8c184,roughness:1}),
    water:new THREE.MeshStandardMaterial({color:0x258fc4,transparent:true,opacity:0.76,roughness:0.2}),
    planks:new THREE.MeshStandardMaterial({color:0xb58a54,roughness:1}),
    brick:new THREE.MeshStandardMaterial({color:0x9a6b55,roughness:1}),
    glass:new THREE.MeshStandardMaterial({color:0x9ce0ed,transparent:true,opacity:0.42,roughness:0.2}),
    torch:new THREE.MeshStandardMaterial({color:0xffbd4a,emissive:0x9d4d08,emissiveIntensity:0.65}),
    coal:new THREE.MeshStandardMaterial({color:0x292b30,roughness:1})
  };
}
function addStaticVoxel(x,y,z,type){
  x=Math.floor(x);y=Math.floor(y);z=Math.floor(z);
  const key=voxelKey(x,y,z);
  if(blockRecordMap.has(key))return blockRecordMap.get(key);
  const record={key,x,y,z,type,mesh:null,instanceId:-1,removed:false,collider:null};
  blockRecordMap.set(key,record);
  const bucketKey=voxelChunkKey(x,z,type);
  if(!blockBuckets.has(bucketKey))blockBuckets.set(bucketKey,{type,records:[]});
  blockBuckets.get(bucketKey).records.push(record);
  return record;
}
function flushVoxelWorld(){
  blockRaycastTargets=[];
  const matrix=new THREE.Matrix4();
  for(const bucket of blockBuckets.values()){
    if(!bucket.records.length)continue;
    const mesh=new THREE.InstancedMesh(blockGeometry,blockMaterials[bucket.type],bucket.records.length);
    mesh.userData.blockRecords=bucket.records;
    mesh.castShadow=true;mesh.receiveShadow=true;
    bucket.records.forEach((record,index)=>{
      matrix.makeTranslation(record.x+0.5,record.y+0.5,record.z+0.5);
      mesh.setMatrixAt(index,matrix);
      record.mesh=mesh;record.instanceId=index;
    });
    mesh.instanceMatrix.needsUpdate=true;
    mesh.computeBoundingSphere();
    scene.add(mesh);blockRaycastTargets.push(mesh);
  }
  blockRaycaster=new THREE.Raycaster();
  blockRaycaster.far=6;
  blockRayCenter=new THREE.Vector2(0,0);
  blockDummy=new THREE.Object3D();
}
function createVoxelTerrain(){
  for(let x=-WORLD_LIMIT;x<WORLD_LIMIT;x++){
    for(let z=-WORLD_LIMIT;z<WORLD_LIMIT;z++){
      const sx=x+0.5,sz=z+0.5,top=Math.floor(terrainHeight(sx,sz));
      const riverDistance=Math.abs(sx-riverCenterX(sz));
      addStaticVoxel(x,top,z,riverDistance<5.5?"sand":"grass");
      addStaticVoxel(x,top-1,z,"dirt");
    }
  }
  createSyringeIslandTerrain();
}
function createSyringeIslandTerrain(){
  // A ilha tem os mesmos 160 x 160 blocos do mundo principal.
  for(let x=SERUM_ISLAND_MIN_X;x<SERUM_ISLAND_MAX_X;x++){
    for(let z=-WORLD_LIMIT;z<WORLD_LIMIT;z++){
      const top=Math.floor(baseTerrainHeight(x-SERUM_ISLAND_CENTER_X,z));
      addStaticVoxel(x,top,z,"syringeGrass");
      addStaticVoxel(x,top-1,z,"dirt");
    }
  }
  // Ponte única sobre o canal: permite que jogadores e mobs alcancem a ilha.
  for(let x=WORLD_LIMIT;x<SERUM_ISLAND_MIN_X;x++){
    for(let z=-2;z<=2;z++)addStaticVoxel(x,4,z,"planks");
  }
}
function createSyringeIslandLandmark(){
  // Canal de água entre os dois territórios.
  const channel=new THREE.Mesh(
    new THREE.PlaneGeometry(SERUM_ISLAND_MIN_X-WORLD_LIMIT,WORLD_LIMIT*2),
    new THREE.MeshBasicMaterial({color:0x238fc0,transparent:true,opacity:0.82})
  );
  channel.rotation.x=-Math.PI/2;
  channel.position.set((WORLD_LIMIT+SERUM_ISLAND_MIN_X)/2,1.8,0);
  scene.add(channel);

  // Seringa gigante que identifica o novo mundo.
  const landmark=new THREE.Group();
  const glass=new THREE.MeshStandardMaterial({color:0xb98aff,transparent:true,opacity:0.58,roughness:0.25});
  const serum=new THREE.MeshStandardMaterial({color:0x8b35e8,emissive:0x4d168a,emissiveIntensity:0.8});
  const metal=new THREE.MeshStandardMaterial({color:0xcbd4df,metalness:0.65,roughness:0.3});
  const barrel=new THREE.Mesh(new THREE.CylinderGeometry(1.05,1.05,5.2,12),glass);
  barrel.position.y=2.8;landmark.add(barrel);
  const liquid=new THREE.Mesh(new THREE.CylinderGeometry(0.78,0.78,2.5,12),serum);
  liquid.position.y=2.0;landmark.add(liquid);
  const top=new THREE.Mesh(new THREE.CylinderGeometry(1.18,1.18,0.35,12),metal);
  top.position.y=5.55;landmark.add(top);
  const plunger=new THREE.Mesh(new THREE.CylinderGeometry(0.15,0.15,1.8,8),metal);
  plunger.position.y=6.6;landmark.add(plunger);
  const grip=new THREE.Mesh(new THREE.CylinderGeometry(0.65,0.65,0.18,12),metal);
  grip.position.y=7.55;landmark.add(grip);
  const needle=new THREE.Mesh(new THREE.CylinderGeometry(0.07,0.015,1.9,8),metal);
  needle.position.y=-0.75;landmark.add(needle);
  const floorY=getGroundHeight(SERUM_ISLAND_CENTER_X,0,terrainHeight(SERUM_ISLAND_CENTER_X,0)+2);
  landmark.position.set(SERUM_ISLAND_CENTER_X,floorY,0);
  landmark.traverse(object=>{if(object.isMesh)object.castShadow=true;});
  scene.add(landmark);
  // Pequenas seringas espalhadas deixam claro que este é o mundo da mutação.
  for(const [dx,dz,scale] of [[-24,-22,0.42],[25,-18,0.5],[-28,24,0.38],[30,27,0.45]]){
    const prop=new THREE.Group();
    const body=new THREE.Mesh(new THREE.CylinderGeometry(0.28,0.28,1.5,8),glass);
    const fluid=new THREE.Mesh(new THREE.CylinderGeometry(0.19,0.19,0.7,8),serum);
    fluid.position.y=-0.2;
    const needleTip=new THREE.Mesh(new THREE.CylinderGeometry(0.035,0.008,0.7,6),metal);
    needleTip.position.y=-1.05;
    prop.add(body,fluid,needleTip);
    const px=SERUM_ISLAND_CENTER_X+dx,pz=dz;
    prop.position.set(px,getGroundHeight(px,pz,terrainHeight(px,pz)+2),pz);
    prop.scale.setScalar(scale);
    scene.add(prop);
  }
}
function isInsideSyringeIsland(x,z){
  return x>=SERUM_ISLAND_MIN_X&&x<SERUM_ISLAND_MAX_X&&z>=-WORLD_LIMIT&&z<WORLD_LIMIT;
}
function mobSpecies(kind){
  return kind.startsWith("zombie_")?kind.slice(7):kind;
}
function mutateMob(mob){
  if(!mob||mob.mutant)return;
  mob.mutant=true;
  mob.migrationEligible=false;
  mob.mutantHealth=5;
  mob.mutantAttackClock=0;
  const purple=new THREE.Color(0x9a4de0);
  mob.group.traverse(object=>{
    if(!object.isMesh)return;
    const wasArray=Array.isArray(object.material);
    const materials=wasArray?object.material:[object.material];
    const copies=materials.map(material=>{
      const copy=material.clone();
      if(copy.color)copy.color.lerp(purple,0.52);
      if(copy.emissive){copy.emissive.setHex(0x32104d);copy.emissiveIntensity=0.42;}
      return copy;
    });
    object.material=wasArray?copies:copies[0];
  });
  const mark=new THREE.Mesh(
    new THREE.TorusGeometry(0.72,0.09,6,16),
    new THREE.MeshBasicMaterial({color:0xc56aff})
  );
  mark.rotation.x=Math.PI/2;
  mark.position.y=0.12;
  mob.group.add(mark);
  mob.mutantMark=mark;
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}
function mobHasIslandDestiny(kind,x,z){
  const speciesSeed=kind.split("").reduce((value,char)=>((value*31)+char.charCodeAt(0))>>>0,7);
  const xSeed=Math.imul(Math.floor((x+WORLD_LIMIT)*1000)+1,73856093);
  const zSeed=Math.imul(Math.floor((z+WORLD_LIMIT)*1000)+1,19349663);
  const worldSeed=Math.floor(worldStartedAt/1000)>>>0;
  return true; // Todos os animais caminham pela ponte até a Ilha das Seringas.
}

function createTrees(){
  const random=seededRandom(73291);treeColliders=[];
  let created=0;
  for(let attempt=0;attempt<3600&&created<180;attempt++){
    const x=-WORLD_LIMIT+5+random()*(WORLD_LIMIT*2-10);
    const z=-WORLD_LIMIT+5+random()*(WORLD_LIMIT*2-10);
    if(Math.hypot(x+4,z-2)<13||Math.hypot(x-4,z-2)<13)continue;
    if(Math.hypot(x-VILLAGE_CENTER.x,z-VILLAGE_CENTER.z)<28)continue;
    if(Math.abs(x-riverCenterX(z))<9)continue;
    if(CAVES.some(c=>caveInfluence(x,z,c)>0.02))continue;
    if(treeColliders.some(t=>Math.hypot(t.x-x,t.z-z)<4.8))continue;
    const bx=Math.floor(x),bz=Math.floor(z),baseY=Math.floor(terrainHeight(x,z))+1;
    const collider={x:bx+0.5,z:bz+0.5,radius:0.68,active:true};treeColliders.push(collider);
    for(let h=0;h<4;h++){
      const log=addStaticVoxel(bx,baseY+h,bz,"wood");
      if(h===0)log.collider=collider;
    }
    for(let layer=0;layer<3;layer++){
      const radius=layer===2?1:2;
      for(let dx=-radius;dx<=radius;dx++)for(let dz=-radius;dz<=radius;dz++){
        if(layer===0&&Math.abs(dx)===2&&Math.abs(dz)===2)continue;
        addStaticVoxel(bx+dx,baseY+3+layer,bz+dz,"leaves");
      }
    }
    created++;
  }
}

function createSpawnLandmarkTree(){
  // Uma árvore próxima do ponto inicial dá referência visual imediata ao jogador.
  const bx=-4,bz=-9,baseY=Math.floor(terrainHeight(bx+0.5,bz+0.5))+1;
  const collider={x:bx+0.5,z:bz+0.5,radius:0.72,active:true};
  treeColliders.push(collider);
  for(let h=0;h<4;h++){
    const log=addStaticVoxel(bx,baseY+h,bz,"wood");
    if(h===0)log.collider=collider;
  }
  for(let layer=0;layer<3;layer++){
    const radius=layer===2?1:2;
    for(let dx=-radius;dx<=radius;dx++)for(let dz=-radius;dz<=radius;dz++){
      if(layer===0&&Math.abs(dx)===2&&Math.abs(dz)===2)continue;
      addStaticVoxel(bx+dx,baseY+3+layer,bz+dz,"leaves");
    }
  }
}

function riverWaterLevel(z){
  const center=Math.floor(riverCenterX(z+0.5));
  const sampleX=center+0.5,sampleZ=z+0.5;
  const floorY=Math.floor(terrainHeight(sampleX,sampleZ));
  return Math.max(Math.floor(baseTerrainHeight(sampleX,sampleZ)-1.0),floorY+1);
}
function createRiver(){
  for(let z=-WORLD_LIMIT;z<WORLD_LIMIT;z++){
    const center=Math.floor(riverCenterX(z+0.5));
    const waterY=riverWaterLevel(z);
    for(let dx=-2;dx<=2;dx++)addStaticVoxel(center+dx,waterY,z,"water");
  }
}

const FISH_CONFIG = {
  cod:{body:0x9aadb3,belly:0xd9dfd6,fin:0x647d86,tail:0x7d929a},
  salmon:{body:0xe58a70,belly:0xf4c5a9,fin:0xc76d5d,tail:0xb96357},
  clownfish:{body:0xf18b32,belly:0xffe7cf,fin:0xe66c24,tail:0xffc04c},
  blue_tang:{body:0x277ac5,belly:0x55b5de,fin:0x174c9a,tail:0xf2cf42},
  pufferfish:{body:0xe9c34f,belly:0xf5e0a2,fin:0xb78c32,tail:0xf2d66d}
};
function makeFishModel(kind, fish){
  const config=FISH_CONFIG[kind]||FISH_CONFIG.cod;
  const group=new THREE.Group();
  const fishMaterial=color=>new THREE.MeshStandardMaterial({color,roughness:0.82});
  const bodyMat=fishMaterial(config.body);
  const bellyMat=fishMaterial(config.belly);
  const finMat=fishMaterial(config.fin);
  const tailMat=fishMaterial(config.tail);
  const darkMat=fishMaterial(0x202a30);
  const whiteMat=fishMaterial(0xffffff);
  const parts=[];
  const add=(geometry,material,x,y,z)=>{
    const mesh=new THREE.Mesh(geometry,material);
    mesh.position.set(x,y,z);
    mesh.castShadow=true;
    mesh.userData.fishEntity=fish;
    group.add(mesh);
    parts.push(mesh);
    return mesh;
  };

  let body;
  if(kind==="pufferfish"){
    body=add(new THREE.SphereGeometry(0.34,7,6),bodyMat,0,0,0);
    for(let i=0;i<8;i++){
      const angle=(i/8)*Math.PI*2;
      const spike=add(new THREE.ConeGeometry(0.065,0.19,4),finMat,
        Math.cos(angle)*0.32,Math.sin(angle)*0.24,0);
      spike.rotation.z=angle;
    }
    add(new THREE.BoxGeometry(0.23,0.12,0.13),tailMat,-0.43,0,0);
  }else{
    body=add(new THREE.BoxGeometry(0.82,0.38,0.32),bodyMat,0,0,0);
    add(new THREE.BoxGeometry(0.24,0.29,0.10),tailMat,-0.49,0,0);
    add(new THREE.BoxGeometry(0.34,0.12,0.12),finMat,-0.02,0.23,0);
    add(new THREE.BoxGeometry(0.30,0.08,0.18),finMat,0.02,-0.18,0.02);
    add(new THREE.BoxGeometry(0.32,0.08,0.22),finMat,-0.05,-0.02,0.19);
    add(new THREE.BoxGeometry(0.32,0.08,0.22),finMat,-0.05,-0.02,-0.19);
    add(new THREE.BoxGeometry(0.46,0.09,0.27),bellyMat,0,-0.14,0);
    if(kind==="clownfish"){
      add(new THREE.BoxGeometry(0.09,0.34,0.34),whiteMat,-0.18,0,0);
      add(new THREE.BoxGeometry(0.09,0.34,0.34),whiteMat,0.18,0,0);
    }else if(kind==="blue_tang"){
      add(new THREE.BoxGeometry(0.08,0.34,0.34),tailMat,-0.18,0,0);
      add(new THREE.BoxGeometry(0.05,0.30,0.34),tailMat,0.27,0,0);
    }
  }

  const eyeWhite=whiteMat;
  const eyeBlack=darkMat;
  for(const side of [-1,1]){
    add(new THREE.SphereGeometry(0.065,6,6),eyeWhite,0.27,0.075,side*0.145);
    add(new THREE.SphereGeometry(0.032,6,6),eyeBlack,0.30,0.075,side*0.177);
  }
  group.scale.setScalar(kind==="pufferfish"?0.9:1);
  return {group,tail:group.children.find(mesh=>mesh.geometry?.type==="BoxGeometry"&&mesh.position.x<-.35)||null};
}
function getFishSwimPosition(fish,absoluteSeconds){
  const angle=absoluteSeconds*fish.speed+fish.phase;
  const z=fish.baseZ+Math.sin(angle)*fish.radius;
  const x=riverCenterX(z+0.5)+(fish.baseX-(Math.floor(riverCenterX(fish.baseZ+0.5))+0.5))+Math.sin(angle*0.7)*0.22;
  const y=riverWaterLevel(z)+0.5+Math.sin(angle*1.8)*0.07;
  return {x,y,z,angle};
}
const FISH_ESCAPE_ORDER=[18,12,24,6,30];
const FISH_JUMP_DURATION=1.15;
const FISH_STRANDED_DURATION=5.5;
function createFish(){
  fishEntities=[];
  fishRaycastTargets=[];
  const random=seededRandom(59017);
  const count=20;
  for(let index=0;index<count;index++){
    const z=-WORLD_LIMIT+12+index*((WORLD_LIMIT*2-24)/(count-1));
    const center=Math.floor(riverCenterX(z+0.5));
    const kind=FISH_VARIANTS[index%FISH_VARIANTS.length];
    const escapeOrdinal=FISH_ESCAPE_ORDER.indexOf(index);
    const fish={
      id:"river_fish_"+String(index).padStart(2,"0"),
      kind,
      item:kind,
      baseX:center+0.5+(random()-0.5)*2.5,
      baseZ:z,
      baseY:riverWaterLevel(z)+0.5,
      phase:random()*Math.PI*2,
      speed:0.55+random()*0.55,
      radius:0.8+random()*1.7,
      direction:random()<0.5?-1:1,
      lastZ:z,
      caught:false,
      group:null,
      tail:null,
      escapeOrdinal,
      escapeSide:random()<0.5?-1:1,
      leaveAt:escapeOrdinal<0?Infinity:55+escapeOrdinal*52+random()*8,
      escapeStart:null,
      escapeTarget:null,
      deathAt:Infinity,
      lastBiteAt:0
    };
    if(escapeOrdinal>=0){
      const departure=getFishSwimPosition(fish,worldStartedAt/1000+fish.leaveAt);
      const targetZ=departure.z+fish.escapeSide*0.25;
      const targetX=riverCenterX(targetZ+0.5)+fish.escapeSide*4.7;
      const targetY=getGroundHeight(targetX,targetZ,terrainHeight(targetX,targetZ)+2)+0.22;
      fish.escapeStart=departure;
      fish.escapeTarget={x:targetX,y:targetY,z:targetZ};
      fish.deathAt=fish.leaveAt+FISH_JUMP_DURATION+FISH_STRANDED_DURATION;
    }
    const model=makeFishModel(kind,fish);
    fish.group=model.group;
    fish.tail=model.tail;
    fish.group.position.set(fish.baseX,fish.baseY,fish.baseZ);
    fish.group.rotation.y=fish.direction>0?-Math.PI/2:Math.PI/2;
    scene.add(fish.group);
    fishEntities.push(fish);
    fishRaycastTargets.push(fish.group);
  }
}
function removeFishEntity(id){
  const fish=fishEntities.find(entry=>entry.id===id);
  if(!fish||fish.caught)return;
  fish.caught=true;
  if(fish.group?.parent)scene.remove(fish.group);
  fishRaycastTargets=fishRaycastTargets.filter(group=>group!==fish.group);
}
function updateFish(seconds,dt=0.016){
  const worldAge=Math.max(0,seconds-worldStartedAt/1000);
  const chasing=fishAngry&&isUnderwater()&&localPlayer;
  for(const fish of fishEntities){
    if(fish.caught||!fish.group)continue;

    if(fish.escapeOrdinal>=0&&worldAge>=fish.leaveAt){
      if(worldAge>=fish.deathAt){
        removeFishEntity(fish.id);
        continue;
      }
      const jumpElapsed=worldAge-fish.leaveAt;
      const start=fish.escapeStart;
      const target=fish.escapeTarget;
      if(jumpElapsed<FISH_JUMP_DURATION){
        const t=Math.max(0,Math.min(1,jumpElapsed/FISH_JUMP_DURATION));
        fish.group.position.set(
          start.x+(target.x-start.x)*t,
          start.y+(target.y-start.y)*t+Math.sin(Math.PI*t)*1.55,
          start.z+(target.z-start.z)*t
        );
        fish.group.rotation.z=Math.sin(Math.PI*t*2)*0.14;
        fish.group.rotation.x=Math.sin(t*Math.PI)*0.12;
      }else{
        const strandedAge=jumpElapsed-FISH_JUMP_DURATION;
        const hopPhase=(strandedAge%0.72)/0.72;
        const hopHeight=Math.sin(Math.PI*hopPhase)*0.42;
        fish.group.position.set(
          target.x+Math.sin(strandedAge*4.8)*0.09,
          target.y+hopHeight,
          target.z+Math.cos(strandedAge*4.1)*0.06
        );
        fish.group.rotation.z=Math.sin(strandedAge*12)*0.55;
        fish.group.rotation.x=Math.cos(strandedAge*9)*0.16;
      }
      if(fish.tail)fish.tail.rotation.y=Math.sin(worldAge*13)*0.42;
      continue;
    }

    if(chasing){
      const targetX=localPlayer.x,targetZ=localPlayer.z;
      const dx=targetX-fish.group.position.x,dz=targetZ-fish.group.position.z;
      const distance=Math.hypot(dx,dz);
      const step=Math.min(distance,3.8*dt);
      if(distance>0.001){
        fish.group.position.x+=dx/distance*step;
        fish.group.position.z+=dz/distance*step;
        fish.group.rotation.y=Math.atan2(-dx,-dz);
      }
      fish.group.position.y+=(localPlayer.y+0.48-fish.group.position.y)*Math.min(1,dt*3);
      if(fish.tail)fish.tail.rotation.y=Math.sin(seconds*13+fish.phase)*0.48;
      if(distance<1.15&&seconds-lastFishBiteAt>=1.2){
        lastFishBiteAt=seconds;
        applyDamage(1, "fish");
        if (health > 0) setPlayStatus("Os peixes estão mordendo você! - Meio coração.");
      }
      continue;
    }
    const swim=getFishSwimPosition(fish,seconds);
    fish.group.position.set(swim.x,swim.y,swim.z);
    const dz=swim.z-fish.lastZ;
    if(Math.abs(dz)>0.002)fish.group.rotation.y=dz*fish.direction>=0?-Math.PI/2:Math.PI/2;
    fish.group.rotation.x=0;
    fish.group.rotation.z=0;
    if(fish.tail)fish.tail.rotation.y=Math.sin(swim.angle*8)*0.38;
    fish.lastZ=swim.z;
  }
}
function getTargetFish(){
  if(!blockRaycaster||!camera||!fishRaycastTargets.length)return null;
  blockRaycaster.setFromCamera(blockRayCenter,camera);
  const hits=blockRaycaster.intersectObjects(fishRaycastTargets,true);
  for(const hit of hits){
    const fish=hit.object.userData.fishEntity;
    if(fish&&!fish.caught)return fish;
  }
  if(!localPlayer||!camera)return null;
  const direction=camera.getWorldDirection(new THREE.Vector3());
  direction.y=0;
  if(direction.lengthSq()>0.0001)direction.normalize();
  let nearest=3.2,best=null;
  for(const fish of fishEntities){
    if(fish.caught||!fish.group)continue;
    const dx=fish.group.position.x-localPlayer.x,dz=fish.group.position.z-localPlayer.z;
    const distance=Math.hypot(dx,dz);
    if(distance<0.45||distance>3.2)continue;
    const forward=direction.lengthSq()>0.0001?(dx*direction.x+dz*direction.z)/distance:1;
    if(forward>-0.15&&distance<nearest){nearest=distance;best=fish;}
  }
  return best;
}
function fishCaughtRef(){
  return ref(db,ROOM_PATH+roomCode+"/fishCaught");
}
function attachFishSync(){
  if(soloMode||!roomCode||stopFish)return;
  stopFish=onValue(fishCaughtRef(),snapshot=>{
    const caught=snapshot.val()||{};
    Object.entries(caught).forEach(([id,value])=>{if(value)removeFishEntity(id);});
  },error=>setPlayStatus("Falha ao sincronizar os peixes: "+error.message));
}
async function catchTargetFish(){
  const fish=getTargetFish();
  if(!fish){setPlayStatus("Mire em um peixe na água ou na margem e pressione PESCAR.");return;}
  const worldAge=Math.max(0,Date.now()/1000-worldStartedAt/1000);
  if(fish.escapeOrdinal>=0&&worldAge>=fish.deathAt){
    removeFishEntity(fish.id);
    setPlayStatus("Esse peixe já morreu fora d'água.");
    return;
  }
  if(soloMode){
    addItem(fish.item,1);
    removeFishEntity(fish.id);
    setPlayStatus("Você pescou: "+ITEM_INFO[fish.item].name+".");
    return;
  }
  if(!roomCode){setPlayStatus("Entre em um mundo para pescar.");return;}
  try{
    const result=await runTransaction(ref(db,ROOM_PATH+roomCode+"/fishCaught/"+fish.id),current=>
      current?undefined:{player:roomPlayer,caughtAt:Date.now()}
    );
    removeFishEntity(fish.id);
    if(result.committed){
      addItem(fish.item,1);
      setPlayStatus("Você pescou: "+ITEM_INFO[fish.item].name+".");
    }else{
      setPlayStatus("Esse peixe já foi pescado pelo outro jogador.");
    }
  }catch(error){
    setPlayStatus("Não foi possível pescar agora. Tente novamente.");
    console.error("Falha ao registrar peixe:",error);
  }
}

function createCaves(){
  CAVES.forEach(cave=>{
    const cx=Math.floor(cave.x),cz=Math.floor(cave.z),base=Math.floor(baseTerrainHeight(cave.x,cave.z));
    for(let offset=-13;offset<=13;offset++){
      for(let y=base-4;y<=base;y++){
        addStaticVoxel(cx-4,y,cz+offset,"stone");
        addStaticVoxel(cx+4,y,cz+offset,"stone");
      }
      for(let x=cx-4;x<=cx+4;x++)addStaticVoxel(x,base+1,cz+offset,"stone");
    }
    for(let x=cx-4;x<=cx+4;x++)for(let y=base-4;y<=base;y++)addStaticVoxel(x,y,cz+13,"stone");
  });
}
function createVillage(){
  const houses=[{x:-10,z:-8},{x:9,z:-10},{x:-11,z:9},{x:10,z:10},{x:0,z:1}];
  houses.forEach((house,index)=>{
    const cx=Math.floor(VILLAGE_CENTER.x+house.x),cz=Math.floor(VILLAGE_CENTER.z+house.z);
    const baseY=Math.floor(terrainHeight(cx+0.5,cz+0.5))+1,wall=index%2===0?"planks":"brick";
    treeColliders.push({x:cx+0.5,z:cz+0.5,radius:4.0,active:true});
    for(let y=0;y<3;y++)for(let dx=-3;dx<=3;dx++)for(let dz=-3;dz<=3;dz++){
      if(Math.abs(dx)!==3&&Math.abs(dz)!==3)continue;
      if(y<2&&dz===3&&dx===0)continue;
      if(y===1&&dz===3&&(dx===-2||dx===2))addStaticVoxel(cx+dx,baseY+y,cz+dz,"glass");
      else addStaticVoxel(cx+dx,baseY+y,cz+dz,wall);
    }
    for(let layer=0;layer<3;layer++){
      const radius=3-layer;
      for(let dx=-radius;dx<=radius;dx++)for(let dz=-radius;dz<=radius;dz++)
        addStaticVoxel(cx+dx,baseY+3+layer,cz+dz,"wood");
    }
  });
  const cx=Math.floor(VILLAGE_CENTER.x),cz=Math.floor(VILLAGE_CENTER.z);
  for(let step=-12;step<=12;step++){
    addStaticVoxel(cx+step,Math.floor(terrainHeight(cx+step+0.5,cz+0.5))+1,cz,"sand");
    addStaticVoxel(cx,Math.floor(terrainHeight(cx+0.5,cz+step+0.5))+1,cz+step,"sand");
  }
  for(let x=cx+15;x<cx+24;x++)for(let z=cz-4;z<cz+5;z++){
    const ground=Math.floor(terrainHeight(x+0.5,z+0.5));
    addStaticVoxel(x,ground+1,z,"dirt");
    if((x+z)%2===0)addStaticVoxel(x,ground+2,z,"leaves");
  }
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

  if (kind === "zombie_chicken") {
    bodyMaterial = new THREE.MeshStandardMaterial({ color: 0x568b55, roughness: 1 });
    headMaterial = new THREE.MeshStandardMaterial({ color: 0x78a66a, roughness: 1 });
  } else if (kind === "zombie_pig") {
    bodyMaterial = new THREE.MeshStandardMaterial({ color: 0x718b58, roughness: 1 });
    headMaterial = new THREE.MeshStandardMaterial({ color: 0xb27b7b, roughness: 1 });
  } else if (kind === "zombie_cow") {
    bodyMaterial = new THREE.MeshStandardMaterial({ color: 0x557b50, roughness: 1 });
    headMaterial = new THREE.MeshStandardMaterial({ color: 0x78966b, roughness: 1 });
  } else if (kind === "pig") {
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
  } else if (kind === "chicken") {
    box(bodyMaterial,0.62,0.68,0.72,0,0.78,0);
    box(headMaterial,0.42,0.42,0.42,0,1.32,0.34);
    box(new THREE.MeshStandardMaterial({color:0xe4b93c}),0.25,0.13,0.22,0,1.24,0.62);
    box(new THREE.MeshStandardMaterial({color:0xb83a32}),0.13,0.18,0.1,0,1.59,0.3);
    for(const side of [-1,1]){
      box(new THREE.MeshStandardMaterial({color:0xf1eee5}),0.16,0.3,0.42,side*0.35,0.86,0);
      const leg=box(new THREE.MeshStandardMaterial({color:0xb7833f}),0.1,0.32,0.1,side*0.15,0.2,0.08);legs.push(leg);
    }
  } else if (kind === "zombie_chicken") {
    box(bodyMaterial, 0.62, 0.72, 0.72, 0, 0.82, 0);
    box(headMaterial, 0.48, 0.48, 0.48, 0, 1.42, 0.34);
    box(new THREE.MeshStandardMaterial({color:0xe4b93c}),0.28,0.16,0.28,0,1.32,0.66);
    box(new THREE.MeshStandardMaterial({color:0x9d3338}),0.16,0.22,0.12,0,1.72,0.3);
    for (const side of [-1,1]) {
      box(new THREE.MeshStandardMaterial({color:0x7d9b6c}),0.18,0.42,0.52,side*0.37,0.92,0);
      const leg=box(new THREE.MeshStandardMaterial({color:0x8b6b39}),0.12,0.34,0.12,side*0.17,0.22,0.08);
      legs.push(leg);
    }
  } else {
    box(bodyMaterial, 0.95, 0.72, 1.35, 0, 0.92, 0);
    box(headMaterial, 0.62, 0.65, 0.62, 0, 1.25, 0.82);
    if (kind === "cow" || kind === "zombie_cow") {
      box(dark, 0.28, 0.18, 0.1, -0.22, 1.67, 0.8);
      box(dark, 0.28, 0.18, 0.1, 0.22, 1.67, 0.8);
    }
    if (kind === "pig" || kind === "zombie_pig") {
      box(new THREE.MeshStandardMaterial({ color: kind === "zombie_pig" ? 0x8b5d62 : 0xc76d80, roughness: 1 }), 0.35, 0.25, 0.12, 0, 1.17, 1.15);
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
let islandSpawnCount = 0;
let controlledMob = null;
let infectedSoundCooldown = 0;
function createMobs() {
  mobs.length = 0;
  islandSpawnCount = 0;
  controlledMob = null;
  const random = seededRandom(481516);
  const addMob = (kind, x, z, phase, radius, speed) => {
    const model = makeMob(kind);
    model.group.position.set(x,getGroundHeight(x,z,terrainHeight(x,z)+1),z);
    scene.add(model.group);
    const mob={kind,group:model.group,legs:model.legs,x,z,phase,radius,speed,lastX:x,lastZ:z,hits:0,
      migrationEligible:mobHasIslandDestiny(kind,x,z),routeStage:0,mutant:false,mutantHealth:5,mutantAttackClock:0};
    model.group.traverse(object=>{object.userData.mobEntity=mob;});
    mobs.push(mob);
  };

  const nearby = [
    ["cow", 14, -17], ["pig", -17, -22], ["sheep", 14, 23], ["cow", -24, 18], ["chicken", 9, -16]
  ];
  nearby.forEach((entry, index) => addMob(entry[0], entry[1], entry[2], index * 1.7, 2.4 + index, 0.38));

  const wildKinds = ["cow","pig","chicken","sheep","cow","pig","chicken","sheep","cow","pig"];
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

function startSerumInjection(mob){
  if(!mob||mob.serumAnimation||!scene)return;
  const group=new THREE.Group();
  const glass=new THREE.MeshStandardMaterial({color:0xd7b8ff,transparent:true,opacity:0.82,roughness:0.25});
  const liquid=new THREE.MeshStandardMaterial({color:0x9b42e8,emissive:0x5a1687,emissiveIntensity:0.7});
  const metal=new THREE.MeshStandardMaterial({color:0xd9e0e8,metalness:0.65,roughness:0.28});
  const barrel=new THREE.Mesh(new THREE.CylinderGeometry(0.105,0.105,0.62,8),glass);
  const fluid=new THREE.Mesh(new THREE.CylinderGeometry(0.075,0.075,0.32,8),liquid);fluid.position.y=-0.08;
  const plunger=new THREE.Mesh(new THREE.CylinderGeometry(0.035,0.035,0.2,6),metal);plunger.position.y=0.39;
  const needle=new THREE.Mesh(new THREE.CylinderGeometry(0.025,0.006,0.32,6),metal);needle.position.y=-0.46;
  group.add(barrel,fluid,plunger,needle);
  group.rotation.x=Math.PI/2;
  scene.add(group);
  mob.serumAnimation={group,elapsed:0};
}
function updateSerumInjection(mob,dt){
  const animation=mob.serumAnimation;
  if(!animation||!animation.group)return;
  animation.elapsed+=dt;
  const stage=Math.min(2,Math.floor(animation.elapsed/0.8));
  const targets=[new THREE.Vector3(0,1.0,-0.52),new THREE.Vector3(0,1.88,0.05),new THREE.Vector3(0.48,1.2,0)];
  const phase=(animation.elapsed%0.8)/0.8;
  const fall=1.15*(1-Math.min(1,phase*2));
  const target=targets[stage];
  animation.group.position.set(mob.group.position.x+target.x,mob.group.position.y+target.y+fall,mob.group.position.z+target.z);
  animation.group.rotation.z=stage===2?Math.PI/2:0;
  if(animation.elapsed>=2.4){
    scene.remove(animation.group);
    animation.group.traverse(object=>{object.geometry?.dispose();if(object.material)object.material.dispose();});
    mob.serumAnimation=null;
    mutateMob(mob);
    setPlayStatus("A seringa aplicou a mutação! "+mob.kind+" virou mutante.");
  }
}
function mobZombieKind(kind){
  if(kind==="cow"||kind==="pig"||kind==="chicken")return "zombie_"+kind;
  return "zombie";
}
function infectMob(mob){
  if(!mob||mob.isZombie||mob.mutant)return;
  const kind=mobZombieKind(mob.kind);
  const position=mob.group.position.clone();
  const rotation=mob.group.rotation.y;
  scene.remove(mob.group);
  const model=makeMob(kind);
  model.group.position.copy(position);
  model.group.rotation.y=rotation;
  scene.add(model.group);
  mob.kind=kind;mob.group=model.group;mob.legs=model.legs;
  mob.isZombie=true;mob.isNightZombie=false;mob.migrationEligible=false;
  mob.radius=0;mob.speed=Math.max(mob.speed||0.3,0.3)*4;mob.attackClock=0;mob.zombieAttackClock=0;
  mob.islandBoosted=false;
  model.group.traverse(object=>{object.userData.mobEntity=mob;});
}
function moveZombieWithBlockCollision(mob,dx,dz){
  const radius=mob.islandBoosted?0.72:0.34,feet=mob.group.position.y;
  const bodyHeights=mob.islandBoosted?[0.25,1.45,2.85,4.0]:[0.18,0.9,1.65];
  const blocked=(x,z)=>{
    for(const ox of [-radius,radius])for(const oz of [-radius,radius]){
      const bx=Math.floor(x+ox),bz=Math.floor(z+oz);
      for(const h of bodyHeights){
        if(isVoxelSolid(bx,Math.floor(feet+h),bz))return true;
      }
    }
    return false;
  };
  const nextX=mob.x+dx,nextZ=mob.z+dz;
  if(!blocked(nextX,mob.z))mob.x=nextX;
  if(!blocked(mob.x,nextZ))mob.z=nextZ;
}
function spawnIslandAnimal(index){
  const kinds=["cow","pig","sheep","chicken"];
  const kind=kinds[index%kinds.length];
  const z=-30+(index%7)*10;
  const x=58+(index%3)*3;
  const model=makeMob(kind),y=getGroundHeight(x,z,terrainHeight(x,z)+1);
  model.group.position.set(x,y,z);scene.add(model.group);
  const mob={kind,group:model.group,legs:model.legs,x,z,phase:index*1.73,radius:2.4,speed:0.28,
    lastX:x,lastZ:z,hits:0,migrationEligible:true,routeStage:0,mutant:false,mutantHealth:5,
    mutantAttackClock:0,isZombie:false,isIslandSpawn:true,serumTriggered:false,destinationZ:z};
  model.group.traverse(object=>{object.userData.mobEntity=mob;});
  mobs.push(mob);
}

function updateMobs(seconds,dt) {
  infectedSoundCooldown=Math.max(0,infectedSoundCooldown-dt);
  const elapsed=Math.max(0,seconds-worldStartedAt/1000);
  const dueIslandAnimals=Math.floor(elapsed/20);
  while(islandSpawnCount<dueIslandAnimals){
    spawnIslandAnimal(islandSpawnCount);
    islandSpawnCount++;
  }

  for (const mob of mobs) {
    if(!mob.group)continue;
    if(mob.controlled){
      mob.x=localPlayer.x;mob.z=localPlayer.z;
      mob.group.position.set(mob.x,localPlayer.y,mob.z);
      mob.group.rotation.y=yaw;
      if(isInsideSyringeIsland(mob.x,mob.z)&&!mob.isZombie&&!mob.mutant&&!mob.serumTriggered){
        mob.serumTriggered=true;
        startSerumInjection(mob);
      }
      updateSerumInjection(mob,dt);
      continue;
    }
    if(mob.flashTimer>0){
      mob.flashTimer=Math.max(0,mob.flashTimer-dt);
      if(mob.flashTimer===0&&mob.flashMaterials)mob.flashMaterials.forEach(entry=>entry.material.color.setHex(entry.color));
    }
    let x=mob.x,z=mob.z,angle=seconds*5+mob.phase;
    if(mob.isZombie){
      const insideIsland=isInsideSyringeIsland(mob.x,mob.z);
      if(insideIsland&&!mob.islandBoosted){
        mob.islandBoosted=true;
        mob.group.scale.setScalar(2.4);
        mob.speed=Math.max(mob.speed||0.3,1.2);
      }
      let target=null,nearest=12;
      for(const candidate of mobs){
        if(candidate===mob||candidate.isZombie||candidate.mutant||!candidate.group)continue;
        const distance=Math.hypot(candidate.x-mob.x,candidate.z-mob.z);
        if(distance<nearest){nearest=distance;target=candidate;}
      }
      if(target&&nearest<1.05){
        infectMob(target);
      }else{
        let dx=0,dz=0;
        if(target){dx=target.x-mob.x;dz=target.z-mob.z;}
        else if(localPlayer){dx=localPlayer.x-mob.x;dz=localPlayer.z-mob.z;}
        const distance=Math.hypot(dx,dz)||1;
        if(distance>1.05)moveZombieWithBlockCollision(mob,dx/distance*mob.speed*dt,dz/distance*mob.speed*dt);
      }
      x=mob.x;z=mob.z;
      if(localPlayer&&(insideIsland||!target)){
        const distance=Math.hypot(localPlayer.x-mob.x,localPlayer.z-mob.z);
        if(distance<1.65){
          mob.attackClock=(mob.attackClock||0)+dt;
          if(mob.attackClock>=1.4){
            mob.attackClock=0;
            const damage=insideIsland?10:4;
            applyDamage(damage,"zombie");
            if(health>0)setPlayStatus(insideIsland
              ? "O zumbi gigante acertou você! Você perdeu metade da vida!"
              : "Um infectado acertou você!");
          }
        }else mob.attackClock=0;
      }else mob.attackClock=0;
    }else{
      let fleeX=0,fleeZ=0,threats=0;
      for(const zombie of mobs){
        if(!zombie.isZombie||!zombie.group)continue;
        const dx=mob.x-zombie.x,dz=mob.z-zombie.z,distance=Math.hypot(dx,dz);
        if(distance>0.01&&distance<10){
          const strength=(10-distance)/10;
          fleeX+=dx/distance*strength;fleeZ+=dz/distance*strength;threats++;
        }
      }
      if(threats>0&&Math.hypot(fleeX,fleeZ)>0.001){
        const length=Math.hypot(fleeX,fleeZ)||1;
        const speed=mob.mutant?1.2:1.65;
        mob.x+=fleeX/length*speed*dt;mob.z+=fleeZ/length*speed*dt;
        x=mob.x;z=mob.z;angle=seconds*5+mob.phase;
      }else if(mob.migrationEligible&&!mob.mutant){
        const targetX=mob.routeStage===0?WORLD_LIMIT-5:mob.routeStage===1?SERUM_ISLAND_MIN_X+3:SERUM_ISLAND_MIN_X+12;
        const targetZ=mob.routeStage===2?(mob.destinationZ||0):0;
        const dx=targetX-mob.x,dz=targetZ-mob.z,distance=Math.hypot(dx,dz)||1;
        if(distance>1.0){
          const step=Math.min(distance,Math.max(0.75,mob.speed*2.8)*dt);
          mob.x+=dx/distance*step;mob.z+=dz/distance*step;
        }else if(mob.routeStage<2)mob.routeStage++;
        else{mob.migrationEligible=false;mob.radius=2.8;}
        x=mob.x;z=mob.z;
      }else{
        angle=seconds*mob.speed+mob.phase;
        x=mob.x+Math.cos(angle)*mob.radius;
        z=mob.z+Math.sin(angle*0.83)*mob.radius;
      }
    }
    if(isInsideSyringeIsland(x,z)&&!mob.isZombie&&!mob.mutant&&!mob.serumTriggered){
      mob.serumTriggered=true;
      startSerumInjection(mob);
    }
    updateSerumInjection(mob,dt);
    const dx=x-mob.lastX,dz=z-mob.lastZ;
    const groundReference=x>WORLD_LIMIT&&x<SERUM_ISLAND_MIN_X?terrainHeight(x,z)+5:terrainHeight(x,z)+1;
    mob.group.position.set(x,getGroundHeight(x,z,groundReference),z);
    if(Math.hypot(dx,dz)>0.0005)mob.group.rotation.y=Math.atan2(dx,dz);
    const walking=Math.sin(angle*5)*0.32;
    mob.legs.forEach((leg,index)=>{leg.rotation.x=index%2?walking:-walking;});
    mob.lastX=x;mob.lastZ=z;
  }
  // Mutantes só perseguem e atacam criaturas da própria espécie.
  for(const attacker of mobs){
    if(!attacker.mutant||!attacker.group||attacker.isZombie)continue;
    let target=null,nearest=1.55;
    const species=mobSpecies(attacker.kind);
    for(const candidate of mobs){
      if(candidate===attacker||!candidate.group||mobSpecies(candidate.kind)!==species)continue;
      const distance=Math.hypot(candidate.group.position.x-attacker.group.position.x,candidate.group.position.z-attacker.group.position.z);
      if(distance<nearest){nearest=distance;target=candidate;}
    }
    if(!target){attacker.mutantAttackClock=0;continue;}
    const dx=target.group.position.x-attacker.group.position.x;
    const dz=target.group.position.z-attacker.group.position.z;
    const distance=Math.hypot(dx,dz)||1;
    if(distance>0.95){
      const step=Math.min(distance-0.85,1.35*dt);
      attacker.x+=dx/distance*step;attacker.z+=dz/distance*step;
    }else{
      attacker.mutantAttackClock+=dt;
      if(attacker.mutantAttackClock>=1.5){
        attacker.mutantAttackClock=0;
        target.mutantHealth=(target.mutantHealth??5)-1;
        if(target.mutantHealth<=0){
          scene.remove(target.group);
          const index=mobs.indexOf(target);
          if(index>=0)mobs.splice(index,1);
        }
      }
    }
  }
  // Infectados emitem o rosnado quando se aproximam do jogador.
  if(infectedSoundCooldown===0&&localPlayer){
    const nearbyZombie=mobs.some(mob=>mob.isZombie&&mob.group&&
      Math.hypot(mob.x-localPlayer.x,mob.z-localPlayer.z)<10);
    if(nearbyZombie){mobSound("zombie");infectedSoundCooldown=5.5;}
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

  renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.setAttribute("aria-label", "Visão em primeira pessoa do mundo 3D");
  renderer.domElement.style.touchAction = "none";
  host.appendChild(renderer.domElement);

  worldHemisphere=new THREE.HemisphereLight(0xe7f6ff,0x64734a,2.0);
  scene.add(worldHemisphere);
  sunLight=new THREE.DirectionalLight(0xfff2d1,2.1);
  sunLight.position.set(-24,38,-18);
  scene.add(sunLight);

  bubbles=[];
  blockBuckets=new Map();blockRecordMap=new Map();blockRaycastTargets=[];
  placedBlockMeshes=new Map();worldEdits=new Map();seenBlockEdits=new Map();createBlockMaterials();
  createVoxelTerrain();createTrees();createSpawnLandmarkTree();createRiver();createCaves();createVillage();
  flushVoxelWorld();createSyringeIslandLandmark();createMobs();createFish();createBall();createKickLeg();

  sunDisc=new THREE.Mesh(new THREE.SphereGeometry(3,10,8),new THREE.MeshBasicMaterial({color:0xfff1ae}));
  sunDisc.position.set(-35,32,-72);scene.add(sunDisc);
  moonDisc=new THREE.Mesh(new THREE.SphereGeometry(2.5,10,8),new THREE.MeshBasicMaterial({color:0xe4efff}));
  moonDisc.position.set(35,30,65);scene.add(moonDisc);
  nightIsActive=false;

  remoteAvatar = makeAvatar(roomPlayer === 1 ? 0xe35c5c : 0x39bd73);
  remoteAvatar.visible = false;
  scene.add(remoteAvatar);
  resizeRenderer();
}

function getGroundHeight(x,z,referenceY=null){
  const gx=Math.floor(x),gz=Math.floor(z),estimate=Math.floor(terrainHeight(x,z));
  const startY=Math.max(estimate,Number.isFinite(referenceY)?Math.floor(referenceY-0.95):estimate+1);
  for(let y=startY;y>=estimate-10;y--)if(isVoxelSolid(gx,y,gz))return y+1;
  return terrainHeight(x,z);
}
function getVoxelTypeAt(x,y,z){
  const key=voxelKey(x,y,z);
  if(worldEdits.has(key))return worldEdits.get(key)==="air"?null:worldEdits.get(key);
  const record=blockRecordMap.get(key);
  return record&&!record.removed?record.type:null;
}
function isVoxelOccupied(x,y,z){return Boolean(getVoxelTypeAt(x,y,z));}
function isVoxelSolid(x,y,z){
  const type=getVoxelTypeAt(x,y,z);
  return Boolean(type&&type!=="water");
}
function hideStaticVoxel(record){
  if(!record||record.removed)return;
  record.removed=true;
  if(record.collider)record.collider.active=false;
  if(record.mesh&&record.instanceId>=0){
    blockDummy.position.set(0,-100000,0);blockDummy.rotation.set(0,0,0);
    blockDummy.scale.set(1,1,1);blockDummy.updateMatrix();
    record.mesh.setMatrixAt(record.instanceId,blockDummy.matrix);
    record.mesh.instanceMatrix.needsUpdate=true;
  }
}
function removePlacedVoxel(key){
  const mesh=placedBlockMeshes.get(key);if(!mesh)return;
  scene.remove(mesh);placedBlockMeshes.delete(key);
  blockRaycastTargets=blockRaycastTargets.filter(object=>object!==mesh);
}
function addPlacedVoxel(key,type){
  const [x,y,z]=key.split(",").map(Number);
  const mesh=new THREE.Mesh(blockGeometry,blockMaterials[type]||blockMaterials.dirt);
  mesh.position.set(x+0.5,y+0.5,z+0.5);mesh.castShadow=true;mesh.receiveShadow=true;
  mesh.userData.blockKey=key;mesh.userData.blockType=type;
  scene.add(mesh);placedBlockMeshes.set(key,mesh);blockRaycastTargets.push(mesh);
}
function applyBlockEdit(key,type){
  worldEdits.set(key,type||"air");
  hideStaticVoxel(blockRecordMap.get(key));removePlacedVoxel(key);
  if(type&&type!=="air")addPlacedVoxel(key,type);
}
function blockEditsRef(){return ref(db,ROOM_PATH+roomCode+"/blockEdits");}
function attachBlockSync(){
  if(soloMode||!roomCode||stopBlocks)return;
  stopBlocks=onValue(blockEditsRef(),snapshot=>{
    Object.entries(snapshot.val()||{}).forEach(([key,type])=>{
      if(typeof type==="string"&&seenBlockEdits.get(key)!==type){
        seenBlockEdits.set(key,type);
        applyBlockEdit(key,type);
      }
    });
  },error=>setPlayStatus("Falha ao sincronizar blocos: "+error.message));
}
function setBlockEdit(key,type){
  const value=type||"air";
  seenBlockEdits.set(key,value);
  applyBlockEdit(key,value);
  if(!soloMode&&roomCode)set(ref(db,ROOM_PATH+roomCode+"/blockEdits/"+key),value)
    .catch(()=>setPlayStatus("Não foi possível sincronizar a alteração do bloco."));
}
function addItem(type,count=1){
  if(!ITEM_INFO[type])return;
  inventory[type]=(inventory[type]||0)+count;renderHotbar();renderCrafting();
}
function renderFishInventory(){
  document.querySelectorAll("[data-mc-fish-item]").forEach(element=>{
    const type=element.dataset.mcFishItem;
    const count=element.querySelector("[data-mc-fish-count]");
    if(count)count.textContent=String(inventory[type]||0);
  });
}
function renderHotbar(){
  const hotbar=$("mcHotbar");if(!hotbar)return;
  hotbar.querySelectorAll("[data-mc-slot]").forEach(button=>{
    const index=Number(button.dataset.mcSlot),type=HOTBAR_ITEMS[index],info=ITEM_INFO[type];
    button.classList.toggle("selected",index===selectedSlot);
    const icon=button.querySelector(".mc-slot-icon"),count=button.querySelector(".mc-slot-count"),name=button.querySelector(".mc-slot-name");
    if(icon)icon.textContent=info.icon;if(count)count.textContent=inventory[type]||0;if(name)name.textContent=info.name;
    button.setAttribute("aria-label",info.name+" "+(inventory[type]||0));
  });
}
function getSelectedBlock(){return HOTBAR_ITEMS[selectedSlot];}
function getTargetBlock(){
  if(!blockRaycaster||!camera||!blockRaycastTargets.length)return null;
  blockRaycaster.setFromCamera(blockRayCenter,camera);
  const hits=blockRaycaster.intersectObjects(blockRaycastTargets,false);
  for(const hit of hits){
    const object=hit.object;
    if(object.isInstancedMesh&&object.userData.blockRecords){
      const record=object.userData.blockRecords[hit.instanceId];
      if(record&&!record.removed)return {key:record.key,type:record.type,hit};
    }
    if(object.userData.blockKey)return {key:object.userData.blockKey,type:object.userData.blockType,hit};
  }
  return null;
}
function breakTargetBlock(){
  const target=getTargetBlock();
  if(!target){setPlayStatus("Aponte para um bloco a até 6 metros.");return;}
  if(target.type==="water"){setPlayStatus("A água não pode ser quebrada.");return;}
  setBlockEdit(target.key,"air");
  if(target.type==="grass")addItem("dirt",1);
  else if(target.type!=="water")addItem(target.type,1);
  if(target.type==="stone"&&Math.random()<0.18)addItem("coal",1);
  setPlayStatus("Bloco quebrado: "+(ITEM_INFO[target.type]?.name||target.type)+".");
}
function placeTargetBlock(){
  const target=getTargetBlock();
  if(!target){setPlayStatus("Aponte para a face de um bloco para colocar outro.");return;}
  const normal=target.hit.face.normal.clone().transformDirection(target.hit.object.matrixWorld);
  const nx=Math.round(normal.x),ny=Math.round(normal.y),nz=Math.round(normal.z);
  const x=Math.floor(target.hit.point.x+nx*0.51),y=Math.floor(target.hit.point.y+ny*0.51),z=Math.floor(target.hit.point.z+nz*0.51);
  const key=voxelKey(x,y,z),type=getSelectedBlock();
  if(isVoxelOccupied(x,y,z)){setPlayStatus("Esse espaço já está ocupado.");return;}
  if(localPlayer&&Math.abs(x+0.5-localPlayer.x)<0.75&&Math.abs(z+0.5-localPlayer.z)<0.75&&y<localPlayer.y+PLAYER_HEIGHT&&y+1>localPlayer.y){
    setPlayStatus("Não dá para colocar um bloco dentro de você.");return;
  }
  if(!soloMode&&remoteTarget&&Math.abs(x+0.5-remoteTarget.x)<0.75&&Math.abs(z+0.5-remoteTarget.z)<0.75&&y<remoteTarget.y+PLAYER_HEIGHT&&y+1>remoteTarget.y){
    setPlayStatus("Não dá para colocar um bloco dentro do outro jogador.");return;
  }
  if((inventory[type]||0)<1){setPlayStatus("Você não tem "+ITEM_INFO[type].name+".");return;}
  inventory[type]--;setBlockEdit(key,type);renderHotbar();renderCrafting();
  setPlayStatus(ITEM_INFO[type].name+" colocado.");
}
const RECIPES=[
  {id:"planks",name:"4 tábuas",cost:{wood:1},result:"planks",amount:4},
  {id:"glass",name:"2 vidros",cost:{sand:4},result:"glass",amount:2},
  {id:"brick",name:"4 tijolos",cost:{stone:3},result:"brick",amount:4},
  {id:"torch",name:"4 tochas",cost:{planks:1,coal:1},result:"torch",amount:4}
];
function canCraft(recipe){return Object.entries(recipe.cost).every(([type,n])=>(inventory[type]||0)>=n);}
function craftItem(id){
  const recipe=RECIPES.find(entry=>entry.id===id);if(!recipe||!canCraft(recipe))return;
  Object.entries(recipe.cost).forEach(([type,n])=>inventory[type]-=n);
  inventory[recipe.result]=(inventory[recipe.result]||0)+recipe.amount;
  renderHotbar();renderCrafting();setPlayStatus("Fabricado: "+recipe.name+".");
}
function renderCrafting(){
  const panel=$("mcCraftPanel");if(!panel)return;
  panel.querySelectorAll("[data-mc-craft]").forEach(button=>{
    const recipe=RECIPES.find(entry=>entry.id===button.dataset.mcCraft);
    button.disabled=!recipe||!canCraft(recipe);
  });
  renderFishInventory();
}
function toggleCrafting(){const panel=$("mcCraftPanel");if(panel)panel.classList.toggle("hidden");}
function attachBlockControls(){
  $("mcHotbar")?.querySelectorAll("[data-mc-slot]").forEach(button=>button.addEventListener("click",()=>{
    selectedSlot=Number(button.dataset.mcSlot);renderHotbar();
  }));
  $("mcCraftToggle")?.addEventListener("click",toggleCrafting);
  $("mcCraftClose")?.addEventListener("click",toggleCrafting);
  $("mcCraftPanel")?.querySelectorAll("[data-mc-craft]").forEach(button=>button.addEventListener("click",()=>craftItem(button.dataset.mcCraft)));
  renderHotbar();renderCrafting();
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
  keyboardHandler = event => {
    if(!gameActive)return;
    const key=event.key.toLowerCase();
    if(["w","a","s","d","arrowup","arrowdown","arrowleft","arrowright"," ","shift","f","1","2","3","4","5","6","7","8","9","e"].includes(key))event.preventDefault();
    if(key==="w"||key==="arrowup")input.forward=true;
    if(key==="s"||key==="arrowdown")input.back=true;
    if(key==="a"||key==="arrowleft")input.left=true;
    if(key==="d"||key==="arrowright")input.right=true;
    if(key===" "&&!event.repeat)input.jump=true;
    if(key==="shift")input.run=true;
    if(/^[1-9]$/.test(key)){selectedSlot=Number(key)-1;renderHotbar();}
    if(key==="e"&&!event.repeat)toggleCrafting();
    if(key==="f"&&!event.repeat)startBallListening();
    if(key==="g"&&!event.repeat)performKick();
    if(key==="c"&&!event.repeat)toggleAnimalControl();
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

  const joystick=$("mcJoystick"),knob=$("mcJoystickKnob");
  let joystickPointer=null;
  const moveJoystick=event=>{
    if(!joystick||!knob||joystickPointer!==event.pointerId)return;
    const rect=joystick.getBoundingClientRect(),radius=rect.width*0.34;
    const dx=event.clientX-(rect.left+rect.width/2),dy=event.clientY-(rect.top+rect.height/2);
    const length=Math.hypot(dx,dy)||1,scale=Math.min(1,radius/length),x=dx*scale,y=dy*scale;
    input.joyX=x/radius;input.joyY=y/radius;knob.style.transform="translate("+x+"px,"+y+"px)";
  };
  const endJoystick=event=>{
    if(joystickPointer!==event.pointerId)return;
    joystickPointer=null;input.joyX=0;input.joyY=0;if(knob)knob.style.transform="translate(0,0)";
  };
  joystick?.addEventListener("pointerdown",event=>{event.preventDefault();joystickPointer=event.pointerId;try{joystick.setPointerCapture(event.pointerId);}catch(error){}moveJoystick(event);});
  joystick?.addEventListener("pointermove",moveJoystick);
  joystick?.addEventListener("pointerup",endJoystick);
  joystick?.addEventListener("pointercancel",endJoystick);
  document.querySelectorAll("[data-mc-action]").forEach(button=>{
    const action=button.dataset.mcAction;
    const start=event=>{
      event.preventDefault();button.classList.add("pressed");try{button.setPointerCapture(event.pointerId);}catch(error){}
      if(action==="jump"||action==="run")input[action]=true;
      else if(action==="break")breakTargetBlock();
      else if(action==="place")placeTargetBlock();
      else if(action==="mic")startBallListening();
      else if(action==="kick")performKick();
      else if(action==="animal")toggleAnimalControl();
    };
    const end=event=>{if(event)event.preventDefault();button.classList.remove("pressed");if(action==="run")input.run=false;};
    button.addEventListener("pointerdown",start);button.addEventListener("pointerup",end);
    button.addEventListener("pointercancel",end);button.addEventListener("lostpointercapture",end);
  });
  attachBlockControls();

  const canvas = renderer.domElement;
  canvas.addEventListener("pointerdown",event=>{
    if(!gameActive)return;
    if(event.pointerType==="mouse"){if(canvas.requestPointerLock)canvas.requestPointerLock();}
    else{lookPointer={id:event.pointerId,x:event.clientX,y:event.clientY};try{canvas.setPointerCapture(event.pointerId);}catch(error){}}
  });
  canvas.addEventListener("contextmenu",event=>event.preventDefault());
  canvas.addEventListener("mousedown",event=>{
    if(!gameActive||document.pointerLockElement!==canvas)return;
    if(event.button===0)breakTargetBlock();
    if(event.button===2)placeTargetBlock();
    if(event.button===1)startBallListening();
  });
  canvas.addEventListener("auxclick",event=>event.preventDefault());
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
  const joystick=$("mcJoystick");
  if(joystick){const clone=joystick.cloneNode(true);joystick.replaceWith(clone);}
  document.querySelectorAll("#mcHotbar button,#mcCraftToggle,#mcCraftClose,#mcCraftPanel button,.mc-touch-controls button").forEach(button=>{
    const clone=button.cloneNode(true);button.replaceWith(clone);
  });
  if (document.pointerLockElement) {
    try { document.exitPointerLock(); } catch (error) {}
  }
  lookPointer = null;
  if (resizeObserver) resizeObserver.disconnect();
  resizeObserver = null;
}
function movePlayer(dt) {
  const previousX=localPlayer.x,previousZ=localPlayer.z;
  const forwardAmount=(input.forward?1:0)-(input.back?1:0)-input.joyY;
  const sideAmount=(input.right?1:0)-(input.left?1:0)+input.joyX;
  const magnitude=Math.hypot(forwardAmount,sideAmount);
  let deltaX=0,deltaZ=0;
  if(magnitude>0){
    const f=forwardAmount/magnitude,s=sideAmount/magnitude;
    const forwardX=-Math.sin(yaw),forwardZ=-Math.cos(yaw);
    const rightX=Math.cos(yaw),rightZ=-Math.sin(yaw);
    const speed=input.run?RUN_SPEED:WALK_SPEED;
    deltaX=(forwardX*f+rightX*s)*speed*dt;
    deltaZ=(forwardZ*f+rightZ*s)*speed*dt;
  }

  let candidateX=Math.max(-WORLD_LIMIT+1,Math.min(SERUM_ISLAND_MAX_X-1,previousX+deltaX));
  const candidateZ=Math.max(-WORLD_LIMIT+1,Math.min(WORLD_LIMIT-1,previousZ+deltaZ));
  // O canal só pode ser atravessado pela ponte central.
  if(candidateX>WORLD_LIMIT&&candidateX<SERUM_ISLAND_MIN_X&&Math.abs(candidateZ)>2.5)candidateX=previousX;
  const blockedAt=(px,pz,playerY=localPlayer.y)=>{
    const feetY=Math.floor(playerY+0.12),headY=Math.floor(playerY+PLAYER_HEIGHT-0.12);
    for(const ox of [-0.28,0.28])for(const oz of [-0.28,0.28]){
      const bx=Math.floor(px+ox),bz=Math.floor(pz+oz);
      if(isVoxelSolid(bx,feetY,bz)||isVoxelSolid(bx,headY,bz))return true;
    }
    return false;
  };
  const canMoveOrStep=(px,pz)=>{
    if(!blockedAt(px,pz))return true;
    if(!localPlayer.grounded||localPlayer.vy>0)return false;
    const stepY=getGroundHeight(px,pz,localPlayer.y+1.6);
    if(stepY>localPlayer.y+0.05&&stepY<=localPlayer.y+1.05&&!blockedAt(px,pz,stepY)){
      localPlayer.y=stepY;localPlayer.vy=0;return true;
    }
    return false;
  };
  localPlayer.x=canMoveOrStep(candidateX,previousZ)?candidateX:previousX;
  localPlayer.z=canMoveOrStep(localPlayer.x,candidateZ)?candidateZ:previousZ;

  const groundY=getGroundHeight(localPlayer.x,localPlayer.z,localPlayer.y);
  if(input.jump&&localPlayer.grounded){
    localPlayer.vy=JUMP_SPEED;
    localPlayer.grounded=false;
  }
  input.jump=false;

  if(localPlayer.y<=groundY+0.04&&localPlayer.vy<=0){
    localPlayer.y=groundY;
    localPlayer.vy=0;
    localPlayer.grounded=true;
  }else{
    localPlayer.vy-=GRAVITY*dt;
    localPlayer.y+=localPlayer.vy*dt;
    if(localPlayer.y<=groundY){
      localPlayer.y=groundY;
      localPlayer.vy=0;
      localPlayer.grounded=true;
    }
  }

  if(controlledMob){
    controlledMob.x=localPlayer.x;controlledMob.z=localPlayer.z;
    controlledMob.group.position.set(localPlayer.x,localPlayer.y,localPlayer.z);
    controlledMob.group.rotation.y=yaw;
  }
  camera.position.set(localPlayer.x,localPlayer.y+EYE_HEIGHT,localPlayer.z);
  camera.rotation.set(pitch,yaw,0,"YXZ");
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
function isUnderwater(){return Boolean(localPlayer&&camera&&camera.position.y<riverWaterLevel(localPlayer.z)+1.25&&Math.abs(localPlayer.x-riverCenterX(localPlayer.z))<3.5);}
function createKickLeg(){
  if(!camera||kickLeg)return;
  const pivot=new THREE.Group();pivot.position.set(0.28,-0.48,-0.72);
  const pants=new THREE.MeshStandardMaterial({color:0x344b63,roughness:1});
  const boot=new THREE.MeshStandardMaterial({color:0x26313b,roughness:1});
  const shin=new THREE.Mesh(new THREE.BoxGeometry(0.2,0.58,0.22),pants);shin.position.y=-0.25;
  const foot=new THREE.Mesh(new THREE.BoxGeometry(0.24,0.16,0.42),boot);foot.position.set(0,-0.52,-0.1);
  pivot.add(shin,foot);camera.add(pivot);pivot.visible=false;kickLeg=pivot;
}
function animateKick(){if(!kickLeg)return;kickLeg.visible=true;kickAnimation=0.32;kickLeg.rotation.x=-0.95;}
function mobSound(kind){
  const infected=kind==="zombie"||kind.startsWith("zombie_");
  const sounds={cow:"Muuuu!",sheep:"Bééé!",pig:"Oinc oinc!",chicken:"Pó pó pó!"};
  const message=infected?"brrr, brrr":sounds[kind];if(!message||!("speechSynthesis" in window))return;
  const utterance=new SpeechSynthesisUtterance(message);utterance.lang="pt-BR";utterance.rate=infected?0.72:0.82;utterance.pitch=infected?0.55:(kind==="chicken"?1.55:0.9);
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
}
function flashMobRed(mob){
  mob.flashTimer=0.24;
  if(!mob.flashMaterials){
    mob.flashMaterials=[];
    mob.group.traverse(object=>{
      if(!object.isMesh)return;
      const materials=Array.isArray(object.material)?object.material:[object.material];
      materials.forEach(material=>{if(material&&material.color)mob.flashMaterials.push({material,color:material.color.getHex()});});
    });
  }
  mob.flashMaterials.forEach(entry=>entry.material.color.setHex(0xff3030));
}
function toggleAnimalControl(){
  if(controlledMob){
    controlledMob.controlled=false;
    controlledMob=null;
    setPlayStatus("Você saiu do controle do animal.");
    return;
  }
  let nearest=5,best=null;
  for(const mob of mobs){
    if(!mob.group||mob.isZombie)continue;
    const distance=Math.hypot(mob.x-localPlayer.x,mob.z-localPlayer.z);
    if(distance<nearest){nearest=distance;best=mob;}
  }
  if(!best){setPlayStatus("Chegue perto de um animal e aperte C para controlá-lo.");return;}
  controlledMob=best;best.controlled=true;
  localPlayer.x=best.x;localPlayer.z=best.z;
  localPlayer.y=best.group.position.y;localPlayer.vy=0;localPlayer.grounded=true;
  setPlayStatus("Controlando: "+best.kind+". Aperte C novamente para sair.");
}
function hitTargetMob(){
  if(!camera||!localPlayer||!mobs.length)return false;
  let mob=null;
  // First try the center of the screen, but reject distant or villager hits.
  if(blockRaycaster&&blockRayCenter){
    blockRaycaster.setFromCamera(blockRayCenter,camera);
    const hits=blockRaycaster.intersectObjects(mobs.map(candidate=>candidate.group),true);
    for(const hit of hits){
      const found=hit.object.userData.mobEntity;
      if(found&&found.kind!=="villager"&&hit.distance<=6.5){mob=found;break;}
    }
  }
  // Reliable mobile fallback: use the actual camera direction and each mob's live world position.
  if(!mob){
    const direction=camera.getWorldDirection(new THREE.Vector3());
    direction.y=0;
    if(direction.lengthSq()<0.0001)return false;
    direction.normalize();
    let nearest=6.5;
    for(const candidate of mobs){
      if(candidate.kind==="villager"||!candidate.group)continue;
      const position=new THREE.Vector3();
      candidate.group.getWorldPosition(position);
      const dx=position.x-localPlayer.x,dz=position.z-localPlayer.z;
      const distance=Math.hypot(dx,dz);
      if(distance<0.35||distance>6.5)continue;
      const forward=(dx*direction.x+dz*direction.z)/distance;
      const lateral=Math.abs(dx*direction.z-dz*direction.x);
      if(forward>0.05&&lateral<Math.max(1.65,distance*0.42)&&distance<nearest){
        nearest=distance;mob=candidate;
      }
    }
  }
  if(!mob)return false;
  mob.hits=(mob.hits||0)+1;
  flashMobRed(mob);
  mobSound(mob.kind);
  if(mob.hits>=10){
    scene.remove(mob.group);
    const index=mobs.indexOf(mob);if(index>=0)mobs.splice(index,1);
    setPlayStatus("10 chutes! "+(mob.kind.startsWith("zombie")?"O zumbi":"O animal")+" foi derrotado.");
  }else setPlayStatus("Acerto "+mob.hits+"/10 · "+mob.kind.replace("zombie_","zumbi ")+".");
  return true;
}
function performKick(){
  if(!gameActive||!localPlayer)return;
  animateKick();
  if(ballGroup&&ballGroup.visible&&Math.hypot(ballGroup.position.x-localPlayer.x,ballGroup.position.z-localPlayer.z)<1.9){kickBall();return;}
  const fish=getTargetFish();
  if(fish){
    fishAngry=true;
    fish.lastBiteAt=0;
    setPlayStatus("Você irritou o peixe! Blá, blá, blá! Entre no lago por sua conta e risco.");
    speakBall("Blá, blá, blá! Você irritou o peixe!");
    return;
  }
  if(!hitTargetMob())setPlayStatus("Nenhum animal ou mob ao alcance. Aproxime-se e olhe na direção dele.");
}
function updateKickAnimation(dt){
  if(!kickLeg)return;
  if(kickAnimation>0){kickAnimation=Math.max(0,kickAnimation-dt);const t=1-kickAnimation/0.32;kickLeg.rotation.x=-0.95+Math.sin(t*Math.PI)*1.35;if(kickAnimation===0){kickLeg.visible=false;kickLeg.rotation.x=0;}}
}
function createBall(){
  const group=new THREE.Group();
  const yellow=new THREE.MeshStandardMaterial({color:0xffd52a,roughness:0.55});
  const dark=new THREE.MeshStandardMaterial({color:0x272727,roughness:1});
  const body=new THREE.Mesh(new THREE.SphereGeometry(0.48,16,12),yellow);
  body.castShadow=true;group.add(body);
  const eye1=new THREE.Mesh(new THREE.SphereGeometry(0.055,8,6),dark);
  const eye2=eye1.clone();eye1.position.set(-0.16,0.12,0.39);eye2.position.set(0.16,0.12,0.39);
  const mouth=new THREE.Mesh(new THREE.BoxGeometry(0.16,0.035,0.035),dark);mouth.position.set(0,-0.08,0.46);
  group.add(eye1,eye2,mouth);
  const x=-4,z=-5;group.position.set(x,getGroundHeight(x,z,terrainHeight(x,z)+1)+0.48,z);
  scene.add(group);ballGroup=group;ballVelocity={x:0,z:0};ballGroup.visible=true;
}
function kickBall(){
  if(!ballGroup||!localPlayer)return;
  const dx=ballGroup.position.x-localPlayer.x,dz=ballGroup.position.z-localPlayer.z;
  const distance=Math.hypot(dx,dz);
  if(distance>1.65)return;
  const length=Math.hypot(input.joyX,input.joyY)||1;
  const moveX=-Math.sin(yaw)*(-input.joyY/length)+Math.cos(yaw)*(input.joyX/length);
  const moveZ=-Math.cos(yaw)*(-input.joyY/length)-Math.sin(yaw)*(input.joyX/length);
  const away=distance>0.1?{x:dx/distance,z:dz/distance}:{x:moveX,z:moveZ};
  ballVelocity.x=away.x*5.2+moveX*1.2;ballVelocity.z=away.z*5.2+moveZ*1.2;ballKickCooldown=0.65;
  setPlayStatus("A bolinha: Ai! 😵");speakBall("Ai!");
}
function updateBall(dt){
  if(!ballGroup||!localPlayer)return;
  ballKickCooldown=Math.max(0,ballKickCooldown-dt);
  const dx=ballGroup.position.x-localPlayer.x,dz=ballGroup.position.z-localPlayer.z;
  const distance=Math.hypot(dx,dz);
  const forwardAmount=(input.forward?1:0)-(input.back?1:0)-input.joyY;
  const sideAmount=(input.right?1:0)-(input.left?1:0)+input.joyX;
  if(distance<1.05&&Math.hypot(forwardAmount,sideAmount)>0.12&&ballKickCooldown===0){
    const fx=-Math.sin(yaw)*forwardAmount+Math.cos(yaw)*sideAmount;
    const fz=-Math.cos(yaw)*forwardAmount-Math.sin(yaw)*sideAmount;
    const len=Math.hypot(fx,fz)||1;
    ballVelocity.x=fx/len*3.8;ballVelocity.z=fz/len*3.8;ballKickCooldown=0.35;
    setPlayStatus("A bolinha está rolando!");
  }
  ballGroup.position.x+=ballVelocity.x*dt;ballGroup.position.z+=ballVelocity.z*dt;
  ballVelocity.x*=Math.pow(0.12,dt);ballVelocity.z*=Math.pow(0.12,dt);
  const floor=getGroundHeight(ballGroup.position.x,ballGroup.position.z,ballGroup.position.y+1);
  ballGroup.position.y=floor+0.48;
  ballGroup.rotation.z+=ballVelocity.x*dt*1.8;ballGroup.rotation.x+=ballVelocity.z*dt*1.8;
}
function speakBall(message){
  if(!("speechSynthesis" in window))return;
  window.speechSynthesis.cancel();
  const utterance=new SpeechSynthesisUtterance(message);
  utterance.lang="pt-BR";utterance.rate=1.02;utterance.pitch=1.18;
  window.speechSynthesis.speak(utterance);
}
function answerBall(message){
  const text=message.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim();
  let answer;
  const math=text.match(/(?:quanto e|quanto da|calcule)\s+(-?\d+(?:[.,]\d+)?)\s*(mais|menos|vezes|dividido por|[+x*]|-|÷|\/)\s*(-?\d+(?:[.,]\d+)?)/);
  if(math){
    const a=Number(math[1].replace(",",".")),b=Number(math[3].replace(",","."));
    const operations={"+":()=>a+b,"mais":()=>a+b,"-":()=>a-b,"menos":()=>a-b,"x":()=>a*b,"*":()=>a*b,"vezes":()=>a*b,"/":()=>a/b,"÷":()=>a/b,"dividido por":()=>a/b};
    const result=operations[math[2]]();
    answer=Number.isFinite(result)?`A resposta é ${Number(result.toFixed(6))}!`:"Essa conta não tem um resultado definido.";
  }else if(/\b(oi|ola|e ai|eae|bom dia|boa tarde|boa noite)\b/.test(text))answer="Oiii! Que bom conversar com você! O que vamos fazer hoje?";
  else if(/seu nome|quem e voce|quem e vc/.test(text))answer="Eu sou a Bolinha Amarela do DuoMiraX! Sou sua companheira de aventuras!";
  else if(/minecraft|mundo|bloco|constru/.test(text))answer="Esse mundo tem árvores, rios, cavernas, uma vila e vários animais. Qual lugar você quer explorar comigo?";
  else if(/zumbi|zombie|monstro/.test(text))answer="Os zumbis aparecem à noite e podem perseguir você. Fique atento e use o botão de chute para se defender!";
  else if(/hora|horario|que horas/.test(text))answer="O mundo tem um ciclo de dia e noite. Observe o céu para acompanhar a passagem do tempo!";
  else if(/piada|engracad|rir/.test(text))answer="Por que o creeper atravessou a rua? Para chegar do outro lado antes de explodir a surpresa!";
  else if(/obrigad/.test(text))answer="De nada! Gosto muito das nossas conversas!";
  else if(/desculp|foi mal/.test(text))answer="Tudo bem! Não tem problema. Vamos continuar nossa aventura!";
  else if(/ajuda|o que fazer|como jogar/.test(text))answer="Explore o mundo, use o joystick para andar, olhe para os animais e aperte CHUTAR para acertá-los. Dez acertos derrotam um animal!";
  else if(/tchau|ate mais/.test(text))answer="Até mais! Estarei aqui quando você voltar!";
  else if(/como voce esta|tudo bem|como vai/.test(text))answer="Estou bem e pronta para conversar! E você, como está?";
  else if(/gosta de|qual seu favorito|comida favorita/.test(text))answer="Eu gosto de explorar, descobrir coisas e conversar com você. Qual é a sua coisa favorita?";
  else answer="Entendi! Me conta um pouquinho mais sobre isso. Quero continuar nossa conversa e descobrir o que você pensa!";
  setPlayStatus("Bolinha: "+answer);speakBall(answer);
}
function startBallListening(){
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!Recognition){setPlayStatus("Este navegador não oferece reconhecimento de voz. Tente o Chrome atualizado.");return;}
  if(ballSpeech){try{ballSpeech.stop();}catch(error){}ballSpeech=null;}
  const recognition=new Recognition();ballSpeech=recognition;
  recognition.lang="pt-BR";recognition.continuous=false;recognition.interimResults=false;recognition.maxAlternatives=1;
  recognition.onstart=()=>setPlayStatus("🎙 Estou ouvindo... fale com a bolinha!");
  recognition.onresult=event=>{
    const spoken=event.results?.[0]?.[0]?.transcript?.trim();
    if(spoken)answerBall(spoken);else setPlayStatus("Não consegui entender. Tente falar novamente.");
  };
  recognition.onerror=event=>{
    const message=event.error==="not-allowed"?"Permita o uso do microfone no navegador.":event.error==="no-speech"?"Não ouvi sua voz. Tente novamente.":"O microfone teve um problema. Tente outra vez.";
    setPlayStatus(message);
  };
  recognition.onend=()=>{if(ballSpeech===recognition)ballSpeech=null;};
  try{recognition.start();}catch(error){ballSpeech=null;setPlayStatus("Não consegui abrir o microfone. Tente novamente.");}
}
function spawnNightZombies(){
  if(nightIsActive)return;
  nightIsActive=true;
  const random=seededRandom((Math.floor(worldStartedAt/1000)^0x5a17c3)>>>0);
  const kinds=["zombie","zombie","zombie","zombie","zombie_pig","zombie_chicken","zombie_cow"];
  kinds.forEach((kind,index)=>{
    const angle=(index/kinds.length)*Math.PI*2+random()*0.35;
    const radius=17+random()*13;
    const x=Math.max(-WORLD_LIMIT+5,Math.min(WORLD_LIMIT-5,Math.cos(angle)*radius));
    const z=Math.max(-WORLD_LIMIT+5,Math.min(WORLD_LIMIT-5,Math.sin(angle)*radius));
    const model=makeMob(kind),y=getGroundHeight(x,z,terrainHeight(x,z)+1);
    model.group.position.set(x,y,z);scene.add(model.group);
    const mob={kind,group:model.group,legs:model.legs,x,z,phase:random()*6.28,radius:0,speed:0.8,lastX:x,lastZ:z,isNightZombie:true,isZombie:true,attackClock:0,hits:0,
      migrationEligible:mobHasIslandDestiny(kind,x,z),routeStage:0,mutant:false,mutantHealth:5,mutantAttackClock:0};
    model.group.traverse(object=>{object.userData.mobEntity=mob;});mobs.push(mob);
  });
}
function removeNightZombies(){
  for(let i=mobs.length-1;i>=0;i--){
    if(mobs[i].isNightZombie){scene.remove(mobs[i].group);mobs.splice(i,1);}
  }
  nightIsActive=false;
}
function updateDayNight(seconds){
  if(!scene||!worldStartedAt)return;
  const age=Math.max(0,seconds-worldStartedAt/1000),phase=(age%480)/480;
  const isNight=phase>=0.68;
  const daylight=isNight?0:Math.max(0.08,Math.sin(Math.PI*phase/0.68));
  const skyDay=new THREE.Color(0x87c9f0),skyNight=new THREE.Color(0x101a35);
  const sky=skyNight.clone().lerp(skyDay,daylight);
  scene.background.copy(sky);if(scene.fog)scene.fog.color.copy(sky);
  if(sunLight){sunLight.intensity=0.18+daylight*2.0;sunLight.position.set(Math.cos(phase*Math.PI*2)*45,8+daylight*42,Math.sin(phase*Math.PI*2)*45);}
  if(worldHemisphere)worldHemisphere.intensity=0.35+daylight*1.65;
  if(sunDisc){sunDisc.visible=!isNight;sunDisc.position.set(Math.cos(phase*Math.PI*2)*52,10+daylight*43,Math.sin(phase*Math.PI*2)*52);}
  if(moonDisc){moonDisc.visible=isNight;moonDisc.position.set(-Math.cos(phase*Math.PI*2)*48,24,-Math.sin(phase*Math.PI*2)*48);}
  if(ballGroup)ballGroup.visible=!isNight;
  const totalMinutes=Math.floor(phase*24*60),hours=String(Math.floor(totalMinutes/60)).padStart(2,"0"),minutes=String(totalMinutes%60).padStart(2,"0");
  const label=$("mcWorldLabel");if(label)label.textContent=(isNight?"🌙 NOITE · ":"☀ DIA · ")+hours+":"+minutes;
  if(isNight&&!nightIsActive)spawnNightZombies();
  else if(!isNight&&nightIsActive)removeNightZombies();
}
function updateSurvival(dt){
  hungerClock+=dt;
  if(hungerClock>=28){hungerClock=0;hunger=Math.max(0,hunger-1);updateStatusHud();}
  if(hunger===0){
    damageClock+=dt;
    if(damageClock>=3){
      damageClock=0;
      applyDamage(1,"hunger");
      if(health>0)setPlayStatus("A fome está causando dano!");
    }
  }else damageClock=0;
  if(isUnderwater()){
    oxygen=Math.max(0,oxygen-dt);
    bubbleClock+=dt;
    if(bubbleClock>=0.22){
      bubbleClock=0;
      const geo=new THREE.SphereGeometry(0.045,6,5),mat=new THREE.MeshBasicMaterial({color:0xc8f3ff,transparent:true,opacity:0.78}),bubble=new THREE.Mesh(geo,mat);
      bubble.position.set(localPlayer.x+(Math.random()-0.5)*0.55,camera.position.y-0.25,localPlayer.z+(Math.random()-0.5)*0.55);
      scene.add(bubble);bubbles.push({mesh:bubble,life:1.15});
    }
    for(let i=bubbles.length-1;i>=0;i--){
      const b=bubbles[i];b.life-=dt;b.mesh.position.y+=dt*0.7;
      if(b.life<=0){scene.remove(b.mesh);b.mesh.geometry.dispose();b.mesh.material.dispose();bubbles.splice(i,1);}
    }
    if(oxygen===0){
      oxygenClock+=dt;
      if(oxygenClock>=1.5){
        oxygenClock=0;
        applyDamage(2,"drowning");
        if(health>0)setPlayStatus("Você ficou sem ar!");
      }
    }
  }else{
    oxygen=Math.min(10,oxygen+dt*2);oxygenClock=0;
    for(const b of bubbles){scene.remove(b.mesh);b.mesh.geometry.dispose();b.mesh.material.dispose();}
    bubbles=[];
  }
}
function frame(now) {
  if (!gameActive) return;
  const dt = Math.min(0.05, Math.max(0.001, (now - (lastFrame || now)) / 1000));
  lastFrame = now;
  movePlayer(dt);
  updateSurvival(dt);
  if (!gameActive) return;
  updateRemoteAvatar(dt);
  updateDayNight(Date.now()/1000);
  updateBall(dt);
  updateKickAnimation(dt);
  updateMobs(Date.now()/1000,dt);
  updateFish(Date.now() / 1000,dt);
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
    if (!worldStartedAt) worldStartedAt=Date.now();
    health = MAX_HEALTH;
    hunger = MAX_HUNGER;
    fishAngry=false;
    lastFishBiteAt=0;
    deathReason="";deathScreenOpen=false;
    $("mcDeathOverlay")?.classList.add("hidden");
    oxygen=10;hungerClock=0;oxygenClock=0;damageClock=0;
    yaw = soloMode ? 0 : (roomPlayer === 1 ? -Math.PI / 2 : Math.PI / 2);
    pitch = -0.24;
    localPlayer = spawnLocalPlayer();
    remoteTarget = null;
    setupWorld();
    localPlayer.y = getGroundHeight(localPlayer.x,localPlayer.z,terrainHeight(localPlayer.x,localPlayer.z)+1);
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
    attachBlockSync();
  attachFishSync();
    showScreen("minecraftPlay");
    resizeRenderer();
    $("minecraftGameTitle").textContent = soloMode ? "Mundo aberto · Solo" : "Mundo aberto · " + roomCode;
    $("mcWorldLabel").textContent = soloMode ? "BLOCOS · ITENS · FABRICAÇÃO" : "ONLINE · BLOCOS COMPARTILHADOS";
    $("minecraftCoordinates").textContent = "X: 0 · Z: 0";
    setPlayStatus(soloMode
      ? "Celular: joystick + arraste a tela para olhar. Use QUEBRAR, COLOCAR e FABRICAR."
      : "Mundo online: blocos compartilhados. Celular: joystick + arraste para olhar.");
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
  if(stopBlocks)stopBlocks();
  stopBlocks=null;
  if(stopFish)stopFish();
  stopFish=null;
  fishEntities=[];fishRaycastTargets=[];fishAngry=false;lastFishBiteAt=0;
  detachControls();
  clearInput();
  bubbles=[];
  if(ballSpeech){try{ballSpeech.stop();}catch(error){}ballSpeech=null;}
  if("speechSynthesis" in window)window.speechSynthesis.cancel();
  if(kickLeg&&camera)camera.remove(kickLeg);
  kickLeg=null;kickAnimation=0;infectedSoundCooldown=0;
  ballGroup=null;ballVelocity={x:0,z:0};ballKickCooldown=0;sunLight=null;worldHemisphere=null;sunDisc=null;moonDisc=null;nightIsActive=false;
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
  blockMaterials={};blockGeometry=null;blockBuckets=new Map();blockRecordMap=new Map();
  blockRaycastTargets=[];placedBlockMeshes=new Map();worldEdits=new Map();seenBlockEdits=new Map();
  blockRaycaster=null;blockRayCenter=null;blockDummy=null;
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
      const sharedStart=Number(data.startedAt);
      if(Number.isFinite(sharedStart)&&sharedStart>0)worldStartedAt=sharedStart;
      else if(!worldStartedAt)worldStartedAt=Date.now();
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
  worldStartedAt=0;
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
  worldStartedAt=0;
  $("minecraftRoomInfo").classList.add("hidden");
  deathScreenOpen=false;deathReason="";
}
function startSolo() {
  stopAll();
  soloMode = true;
  worldStartedAt=Date.now();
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
$("mcRespawn")?.addEventListener("click", respawnMinecraft);
$("mcDeathHome")?.addEventListener("click", returnToMinecraftStart);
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
