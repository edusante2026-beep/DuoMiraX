import { db } from "./firebase.js";
import {
  startBomberman, restartBomberman, stopBomberman
} from "./bomberman.js?v=7";
import {
  ref, set, get, update, onValue, onDisconnect, remove, runTransaction
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const $ = (id) => document.getElementById(id);
const mainMenu = $("mainMenu");
const home = $("home");
const settings = $("settings");
const bomberman = $("bomberman");
const bombermanPlay = $("bombermanPlay");
const lobby = $("lobby");
const game = $("game");
const statusText = $("status");

const DIR = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0]
};
const OPP = {
  up: "down",
  down: "up",
  left: "right",
  right: "left"
};
const BOARD_SIZE = 18;
const TICK_MS = 180;

let room = "";
let player = 0;
let solo = false;
let soloPlayer = 1;
let gameStarted = false;
let stopRoom = null;
let stopGame = null;
let inputStops = [];
let timer = null;
let liveState = null;
let keyHandler = null;
let controlMode = "buttons";
let joypadPointerId = null;
let joypadLastDirection = null;
let currentGameMode = "snake";

const DEFAULT_PLAYER_COLORS = {
  1: "#00e676",
  2: "#ff3b4d"
};

function loadMyPlayerColor() {
  try {
    // Aproveita a cor que já havia sido escolhida para P1 na versão anterior.
    const saved = localStorage.getItem("duomirax-player-color") ||
      localStorage.getItem("duomirax-player-1-color");
    return /^#[0-9a-f]{6}$/i.test(saved || "")
      ? saved.toLowerCase()
      : DEFAULT_PLAYER_COLORS[1];
  } catch (error) {
    return DEFAULT_PLAYER_COLORS[1];
  }
}

const playerColors = {
  1: loadMyPlayerColor(),
  2: DEFAULT_PLAYER_COLORS[2]
};
let roomPlayerColors = null;

function normalizePlayerColor(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(value || "")
    ? value.toLowerCase()
    : fallback;
}

function getPlayerColor(number) {
  if (!solo && room && roomPlayerColors && roomPlayerColors[number]) {
    return roomPlayerColors[number];
  }
  return playerColors[number] || DEFAULT_PLAYER_COLORS[number];
}

function applyPlayerColorTheme() {
  document.documentElement.style.setProperty("--p1-color", getPlayerColor(1));
  document.documentElement.style.setProperty("--p2-color", getPlayerColor(2));
}

function darkenPlayerColor(hex, factor = 0.72) {
  const safe = normalizePlayerColor(hex, "#ffffff").slice(1);
  const channels = [0, 2, 4].map((offset) =>
    Math.round(parseInt(safe.slice(offset, offset + 2), 16) * factor)
  );
  return "#" + channels.map((value) =>
    value.toString(16).padStart(2, "0")
  ).join("");
}

function saveMyPlayerColor(value) {
  const color = normalizePlayerColor(value, "");
  if (!color) return;

  playerColors[1] = color;
  try {
    localStorage.setItem("duomirax-player-color", color);
  } catch (error) {
    // A escolha continua ativa nesta sessão mesmo sem armazenamento local.
  }

  applyPlayerColorTheme();
  if (liveState) drawGame();
}

function refreshColorSettings() {
  $("myColorInput").value = playerColors[1];
  applyPlayerColorTheme();
}

function makeCode() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function show(screen) {
  [mainMenu, home, settings, bomberman, bombermanPlay, lobby, game].forEach((el) => el.classList.add("hidden"));
  screen.classList.remove("hidden");
  document.body.classList.toggle("in-game", screen === game);
  document.body.classList.toggle("bomberman-active", screen === bombermanPlay);
}

function fail(message) {
  statusText.textContent = message;
}

function setRoomError(message) {
  if (currentGameMode === "bomberman") $("bombermanStatus").textContent = message;
  else fail(message);
}

function roomRef() {
  return ref(db, "rooms/" + room);
}

function playerRef(number) {
  return ref(db, "rooms/" + room + "/player" + number);
}

function inputRef(number) {
  return ref(db, "rooms/" + room + "/input/player" + number);
}

function applyControlMode() {
  const usingJoypad = controlMode === "joypad";
  $("buttonControls").classList.toggle("hidden", usingJoypad);
  $("joypadControls").classList.toggle("hidden", !usingJoypad);
  $("switchControl").textContent = usingJoypad ? "Trocar para setas" : "Trocar para joystick";
}

function initialState() {
  return {
    running: true,
    winner: 0,
    food: { x: 9, y: 9 },
    p1: {
      snake: [{ x: 4, y: 5 }, { x: 3, y: 5 }, { x: 2, y: 5 }],
      dir: "right",
      score: 0
    },
    p2: {
      snake: [{ x: 13, y: 12 }, { x: 14, y: 12 }, { x: 15, y: 12 }],
      dir: "left",
      score: 0
    }
  };
}

function randomFood(state) {
  const occupied = new Set();
  for (const n of [1, 2]) {
    for (const part of state["p" + n].snake) {
      occupied.add(part.x + "," + part.y);
    }
  }

  const free = [];
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      if (!occupied.has(x + "," + y)) free.push({ x, y });
    }
  }
  if (!free.length) return { x: 9, y: 9 };
  return free[Math.floor(Math.random() * free.length)];
}

function advanceState(current) {
  if (!current || !current.running || !current.p1 || !current.p2) return current;

  const next = JSON.parse(JSON.stringify(current));
  const ate = {};

  for (const n of [1, 2]) {
    const p = next["p" + n];
    const vector = DIR[p.dir] || DIR.right;
    const head = p.snake[0];
    const newHead = {
      x: (head.x + vector[0] + BOARD_SIZE) % BOARD_SIZE,
      y: (head.y + vector[1] + BOARD_SIZE) % BOARD_SIZE
    };

    ate[n] = newHead.x === next.food.x && newHead.y === next.food.y;
    p.snake.unshift(newHead);
    if (ate[n]) p.score++;
    else p.snake.pop();
  }

  const h1 = next.p1.snake[0];
  const h2 = next.p2.snake[0];
  const sameHead = h1.x === h2.x && h1.y === h2.y;
  const crossedHeads =
    h1.x === current.p2.snake[0].x &&
    h1.y === current.p2.snake[0].y &&
    h2.x === current.p1.snake[0].x &&
    h2.y === current.p1.snake[0].y;

  const hits = (head, body) =>
    body.slice(1).some((part) => part.x === head.x && part.y === head.y);

  const p1Crash = sameHead || crossedHeads ||
    hits(h1, next.p1.snake) || hits(h1, next.p2.snake);
  const p2Crash = sameHead || crossedHeads ||
    hits(h2, next.p2.snake) || hits(h2, next.p1.snake);

  if (p1Crash || p2Crash) {
    next.running = false;
    next.winner = p1Crash && p2Crash ? 0 : (p1Crash ? 2 : 1);
    return next;
  }

  if (ate[1] || ate[2]) next.food = randomFood(next);
  return next;
}

function drawGame() {
  const canvas = $("board");
  const ctx = canvas.getContext("2d");
  const cell = canvas.width / BOARD_SIZE;

  ctx.fillStyle = "#080c10";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (!liveState || !liveState.p1 || !liveState.p2) return;

  ctx.fillStyle = "#ffcc33";
  ctx.fillRect(
    liveState.food.x * cell + 4,
    liveState.food.y * cell + 4,
    cell - 8,
    cell - 8
  );

  const p1Color = getPlayerColor(1);
  const p2Color = getPlayerColor(2);

  liveState.p1.snake.forEach((part, index) => {
    ctx.fillStyle = index ? darkenPlayerColor(p1Color) : p1Color;
    ctx.fillRect(part.x * cell + 2, part.y * cell + 2, cell - 4, cell - 4);
  });

  liveState.p2.snake.forEach((part, index) => {
    ctx.fillStyle = index ? darkenPlayerColor(p2Color) : p2Color;
    ctx.fillRect(part.x * cell + 2, part.y * cell + 2, cell - 4, cell - 4);
  });

  $("score1").textContent = liveState.p1.score;
  $("score2").textContent = liveState.p2.score;

  if (solo) {
    $("gameState").textContent = liveState.running
      ? "Teste solo • Controle P" + soloPlayer
      : (liveState.winner ? "P" + liveState.winner + " venceu!" : "Empate!");
    $("switchPlayer").textContent =
      soloPlayer === 1 ? "Controlar P2" : "Controlar P1";
    $("restartSolo").classList.toggle("hidden", liveState.running);
  } else {
    $("gameState").textContent = liveState.running
      ? "Jogando!"
      : (liveState.winner ? "Jogador " + liveState.winner + " venceu!" : "Empate!");
  }
}

function cleanGame() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (stopGame) {
    stopGame();
    stopGame = null;
  }
  inputStops.forEach((stop) => stop());
  inputStops = [];
  if (keyHandler) {
    document.removeEventListener("keydown", keyHandler);
    keyHandler = null;
  }
  document.querySelectorAll("[data-dir]").forEach((button) => {
    button.onclick = null;
  });
  joypadPointerId = null;
  joypadLastDirection = null;
  const stick = $("joypadStick");
  if (stick) stick.style.transform = "translate(-50%, -50%)";
  liveState = null;
}

function setDirection(direction) {
  if (!DIR[direction] || !liveState || !liveState.running) return;

  const controlledPlayer = solo ? soloPlayer : player;
  const stateKey = "p" + controlledPlayer;
  const currentDirection = liveState[stateKey]?.dir || "right";

  if (OPP[currentDirection] === direction) return;

  if (solo) {
    liveState[stateKey].dir = direction;
  } else {
    set(inputRef(controlledPlayer), { dir: direction, sentAt: Date.now() })
      .catch(() => {
        $("gameState").textContent = "Falha ao enviar comando";
      });
  }
}

function setupControls() {
  document.querySelectorAll("[data-dir]").forEach((button) => {
    button.onclick = () => setDirection(button.dataset.dir);
  });

  applyControlMode();

  keyHandler = (event) => {
    const directions = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right",
      w: "up",
      s: "down",
      a: "left",
      d: "right"
    };
    const direction = directions[event.key];
    if (direction && !game.classList.contains("hidden")) {
      event.preventDefault();
      setDirection(direction);
    }
  };
  document.addEventListener("keydown", keyHandler);
}

function moveJoypad(event) {
  const pad = $("joypadPad");
  const stick = $("joypadStick");
  if (!pad || !stick) return;

  const rect = pad.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const dx = event.clientX - centerX;
  const dy = event.clientY - centerY;

  const radius = rect.width * 0.29;
  const distance = Math.hypot(dx, dy);
  const scale = distance > radius ? radius / distance : 1;
  const knobX = dx * scale;
  const knobY = dy * scale;

  stick.style.transform =
    "translate(calc(-50% + " + knobX + "px), calc(-50% + " + knobY + "px))";

  if (distance < rect.width * 0.13) {
    joypadLastDirection = null;
    return;
  }

  const direction = Math.abs(dx) > Math.abs(dy)
    ? (dx > 0 ? "right" : "left")
    : (dy > 0 ? "down" : "up");

  if (direction !== joypadLastDirection) {
    joypadLastDirection = direction;
    setDirection(direction);
  }
}

function bindJoypad() {
  const pad = $("joypadPad");

  pad.addEventListener("pointerdown", (event) => {
    if (controlMode !== "joypad") return;
    event.preventDefault();
    joypadPointerId = event.pointerId;
    joypadLastDirection = null;
    pad.setPointerCapture(event.pointerId);
    moveJoypad(event);
  });

  pad.addEventListener("pointermove", (event) => {
    if (event.pointerId !== joypadPointerId) return;
    event.preventDefault();
    moveJoypad(event);
  });

  const release = (event) => {
    if (event.pointerId !== joypadPointerId) return;
    joypadPointerId = null;
    joypadLastDirection = null;
    const stick = $("joypadStick");
    if (stick) stick.style.transform = "translate(-50%, -50%)";
  };

  pad.addEventListener("pointerup", release);
  pad.addEventListener("pointercancel", release);
  pad.addEventListener("lostpointercapture", release);
}

function startSoloTick() {
  timer = setInterval(() => {
    if (!liveState || !liveState.running) return;
    liveState = advanceState(liveState);
    drawGame();
  }, TICK_MS);
}

function startOnlineTick(stateRef) {
  timer = setInterval(() => {
    if (!liveState || !liveState.running) return;
    liveState = advanceState(liveState);
    drawGame();
    set(stateRef, liveState).catch(() => {
      $("gameState").textContent = "Erro ao sincronizar";
    });
  }, TICK_MS);
}

function initGame() {
  cleanGame();
  liveState = initialState();
  setupControls();

  if (solo) {
    $("switchPlayer").classList.remove("hidden");
    $("restartSolo").classList.add("hidden");
    drawGame();
    startSoloTick();
    return;
  }

  $("switchPlayer").classList.add("hidden");
  $("restartSolo").classList.add("hidden");

  const stateRef = ref(db, "rooms/" + room + "/game");
  stopGame = onValue(stateRef, (snapshot) => {
    liveState = snapshot.val() || initialState();
    drawGame();
  });

  if (player === 1) {
    const stopP1 = onValue(inputRef(1), (snapshot) => {
      const direction = snapshot.val()?.dir;
      if (direction && DIR[direction] && liveState?.p1 &&
          OPP[liveState.p1.dir] !== direction) {
        liveState.p1.dir = direction;
      }
    });
    const stopP2 = onValue(inputRef(2), (snapshot) => {
      const direction = snapshot.val()?.dir;
      if (direction && DIR[direction] && liveState?.p2 &&
          OPP[liveState.p2.dir] !== direction) {
        liveState.p2.dir = direction;
      }
    });
    inputStops.push(stopP1, stopP2);

    set(stateRef, initialState())
      .then(() => startOnlineTick(stateRef))
      .catch(() => {
        $("gameState").textContent = "Erro ao iniciar partida";
      });
  }
}

function beginGame() {
  gameStarted = true;
  show(game);
  $("gameRoom").textContent = solo ? "Modo solo" : "Sala " + room;
  initGame();
}

function resetSolo() {
  cleanGame();
  solo = true;
  soloPlayer = 1;
  gameStarted = true;
  $("gameState").textContent = "Preparando teste...";
  $("switchPlayer").textContent = "Controlar P2";
  liveState = initialState();
  setupControls();
  drawGame();
  startSoloTick();
}

function resetLocal() {
  const returnToBomberman = currentGameMode === "bomberman";
  cleanGame();
  stopBomberman();
  if (stopRoom) {
    stopRoom();
    stopRoom = null;
  }
  room = "";
  player = 0;
  solo = false;
  roomPlayerColors = null;
  soloPlayer = 1;
  currentGameMode = "snake";
  applyPlayerColorTheme();
  gameStarted = false;
  $("switchPlayer").classList.add("hidden");
  $("restartSolo").classList.add("hidden");
  show(returnToBomberman ? bomberman : home);
  statusText.textContent = "";
}

async function enterRoom(create) {
  const joiningPlayer = player;
  const gameMode = currentGameMode;
  if (joiningPlayer !== 1 && joiningPlayer !== 2) {
    throw new Error("Jogador inválido para entrar na sala.");
  }

  let roomDatabaseRef = roomRef();

  if (create) {
    const newRoomData = {
      gameType: gameMode,
      status: "waiting",
      player1: { connected: true, color: playerColors[1] }
    };
    let created = false;

    for (let attempt = 0; attempt < 8; attempt++) {
      roomDatabaseRef = roomRef();
      const transaction = await runTransaction(
        roomDatabaseRef,
        (current) => current === null ? newRoomData : undefined,
        { applyLocally: false }
      );

      if (transaction.committed) {
        created = true;
        break;
      }
      room = makeCode();
    }

    if (!created) {
      room = "";
      player = 0;
      throw new Error("Não foi possível gerar um código livre para a sala.");
    }
  } else {
    roomDatabaseRef = roomRef();
    const roomCode = room;
    const transaction = await runTransaction(
      roomDatabaseRef,
      (current) => {
        if (!current || current.player2 || current.status === "playing" ||
            (current.gameType || "snake") !== gameMode) return;
        return {
          ...current,
          player2: { connected: true, color: playerColors[1] },
          status: "ready"
        };
      },
      { applyLocally: false }
    );

    if (!transaction.committed) {
      const latestSnapshot = await get(roomDatabaseRef);
      const latestRoom = latestSnapshot.val();
      room = "";
      player = 0;

      if (!latestRoom) {
        setRoomError("Sala não encontrada.");
      } else if ((latestRoom.gameType || "snake") !== gameMode) {
        setRoomError(gameMode === "bomberman"
          ? "Esse código pertence a uma sala de Snake Duel."
          : "Esse código pertence a uma sala de Bomberman.");
      } else if (latestRoom.player2) {
        setRoomError("Essa sala já está cheia.");
      } else if (latestRoom.status === "playing") {
        setRoomError("A sala está encerrando a partida anterior. Tente novamente em instantes.");
      } else {
        setRoomError("Não foi possível entrar na sala. Tente novamente.");
      }
      return;
    }

    room = roomCode;
  }

  const disconnectRef = joiningPlayer === 1
    ? roomDatabaseRef
    : ref(db, "rooms/" + room + "/player2");

  try {
    await onDisconnect(disconnectRef).remove();
  } catch (error) {
    if (joiningPlayer === 1) {
      await remove(roomDatabaseRef).catch(() => {});
    } else {
      await update(roomDatabaseRef, {
        player2: null,
        status: "waiting"
      }).catch(() => {});
    }
    room = "";
    player = 0;
    throw error;
  }

  $("roomCode").textContent = room;
  $("gameRoom").textContent = "Sala " + room;
  $("lobbyTitle").textContent = gameMode === "bomberman" ? "Sala Bomberman" : "Sala de jogo";
  $("startGameLabel").textContent = gameMode === "bomberman" ? "Começar Bomberman" : "Começar partida";
  show(lobby);
  watchRoom();
}

function beginBombermanOnline() {
  gameStarted = true;
  show(bombermanPlay);
  $("bmGameTitle").textContent = "Partida online";
  $("backBombermanGame").textContent = "← Sair";
  startBomberman({ mode: "online", room, player });
}

function watchRoom() {
  if (stopRoom) stopRoom();

  stopRoom = onValue(roomRef(), (snapshot) => {
    if (!snapshot.exists()) {
      resetLocal();
      return;
    }

    const value = snapshot.val();
    const roomType = value.gameType || "snake";
    if (roomType !== currentGameMode) return;

    if (player === 2 && !value.player2) {
      resetLocal();
      return;
    }

    roomPlayerColors = {
      1: normalizePlayerColor(value.player1?.color, DEFAULT_PLAYER_COLORS[1]),
      2: normalizePlayerColor(value.player2?.color, DEFAULT_PLAYER_COLORS[2])
    };
    applyPlayerColorTheme();
    if (gameStarted && liveState) drawGame();

    $("p1State").textContent = value.player1 ? "Conectado!" : "Desconectado";
    $("p2State").textContent = value.player2 ? "Conectado!" : "Aguardando...";

    if (currentGameMode === "snake" && player === 1 && gameStarted && !value.player2) {
      cleanGame();
      gameStarted = false;
      show(lobby);
      update(roomRef(), {
        status: "waiting",
        game: null,
        "input/player2": null
      }).catch(() => {});
      $("lobbyStatus").textContent = "O outro jogador saiu. Aguardando alguém entrar...";
      $("startGame").classList.add("hidden");
      return;
    }

    if (currentGameMode === "bomberman") {
      $("lobbyTitle").textContent = "Sala Bomberman";
      $("lobbyStatus").textContent = value.player2 && value.status === "ready"
        ? "Os dois jogadores estão conectados! O P1 pode começar."
        : "Compartilhe o código com o outro jogador.";
      $("startGameLabel").textContent = "Começar Bomberman";

      if (player === 1 && gameStarted && !value.player2) {
        stopBomberman();
        gameStarted = false;
        show(lobby);
        update(roomRef(), { status: "waiting", bomberman: null }).catch(() => {});
        $("lobbyStatus").textContent = "O outro jogador saiu. Aguardando alguém entrar...";
        $("startGame").classList.add("hidden");
        return;
      }

      $("startGame").classList.toggle(
        "hidden",
        !(player === 1 && value.status === "ready" && value.player1 && value.player2)
      );
      if (value.status === "playing" && !gameStarted && value.player1 && value.player2) {
        beginBombermanOnline();
      }
      return;
    }

    $("lobbyTitle").textContent = "Sala de jogo";
    $("lobbyStatus").textContent = value.player2 && value.status === "ready"
      ? "Os dois jogadores estão conectados!"
      : "Envie o código para seu irmão.";
    $("startGameLabel").textContent = "Começar partida";
    $("startGame").classList.toggle(
      "hidden",
      !(player === 1 && value.status === "ready" && value.player1 && value.player2)
    );
    if (value.status === "playing" && !gameStarted) beginGame();
  });
}

async function leave() {
  const oldRoom = room;
  const oldPlayer = player;
  const oldMode = currentGameMode;

  if (oldMode === "bomberman") stopBomberman();
  else cleanGame();
  if (stopRoom) {
    stopRoom();
    stopRoom = null;
  }

  try {
    if (oldRoom && oldPlayer === 1) {
      await remove(ref(db, "rooms/" + oldRoom));
    } else if (oldRoom && oldPlayer === 2) {
      if (oldMode === "bomberman") {
        await update(ref(db, "rooms/" + oldRoom), {
          player2: null,
          bomberman: null,
          status: "waiting"
        });
      } else {
        await update(ref(db, "rooms/" + oldRoom), {
          player2: null,
          "input/player2": null,
          game: null,
          status: "waiting"
        });
      }
    }
  } catch (error) {
    console.warn("Não foi possível limpar a sala:", error);
  }

  resetLocal();
}

$("openSnake").onclick = () => {
  currentGameMode = "snake";
  statusText.textContent = "";
  show(home);
};

$("openBomberman").onclick = () => {
  currentGameMode = "bomberman";
  stopBomberman();
  bomberman.classList.remove("join-open");
  $("bombermanJoinBox").classList.add("hidden");
  $("bombermanStatus").textContent = "";
  show(bomberman);
};

$("backBomberman").onclick = () => {
  currentGameMode = "snake";
  bomberman.classList.remove("join-open");
  $("bombermanJoinBox").classList.add("hidden");
  stopBomberman();
  show(mainMenu);
};

$("startBombermanGame").onclick = () => {
  currentGameMode = "bomberman";
  room = "";
  player = 1;
  gameStarted = false;
  $("bmGameTitle").textContent = "Teste local";
  $("backBombermanGame").textContent = "← Voltar";
  $("restartBomberman").classList.remove("hidden");
  show(bombermanPlay);
  startBomberman();
};

$("createBombermanRoom").onclick = async () => {
  try {
    stopBomberman();
    currentGameMode = "bomberman";
    room = makeCode();
    player = 1;
    solo = false;
    gameStarted = false;
    await enterRoom(true);
  } catch (error) {
    setRoomError("Não foi possível criar a sala. Verifique o Firebase.");
    console.error(error);
  }
};

$("showBombermanJoin").onclick = () => {
  $("bombermanJoinBox").classList.toggle("hidden");
  bomberman.classList.toggle("join-open", !$("bombermanJoinBox").classList.contains("hidden"));
  if (!$("bombermanJoinBox").classList.contains("hidden")) $("bombermanRoomInput").focus();
};

$("joinBombermanRoom").onclick = async () => {
  const code = $("bombermanRoomInput").value.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    setRoomError("Digite um código de 6 caracteres.");
    return;
  }

  try {
    stopBomberman();
    currentGameMode = "bomberman";
    room = code;
    player = 2;
    solo = false;
    gameStarted = false;
    await enterRoom(false);
  } catch (error) {
    setRoomError("Não foi possível entrar. Verifique o Firebase.");
    console.error(error);
  }
};

$("restartBomberman").onclick = restartBomberman;

$("backBombermanGame").onclick = () => {
  if (currentGameMode === "bomberman" && room) {
    leave();
    return;
  }
  stopBomberman();
  gameStarted = false;
  show(bomberman);
};

$("openSettings").onclick = () => {
  refreshColorSettings();
  show(settings);
};

$("myColorInput").addEventListener("input", (event) => {
  saveMyPlayerColor(event.target.value);
});

$("backMainMenu").onclick = () => {
  statusText.textContent = "";
  $("joinBox").classList.add("hidden");
  home.classList.remove("join-open");
  show(mainMenu);
};

$("backSettings").onclick = () => show(mainMenu);

$("showJoin").onclick = () => {
  $("joinBox").classList.toggle("hidden");
  home.classList.toggle("join-open", !$("joinBox").classList.contains("hidden"));
  if (!$("joinBox").classList.contains("hidden")) $("roomInput").focus();
};

$("createRoom").onclick = async () => {
  try {
    currentGameMode = "snake";
    cleanGame();
    room = makeCode();
    player = 1;
    solo = false;
    await enterRoom(true);
  } catch (error) {
    fail("Não foi possível criar a sala. Verifique o Firebase.");
    console.error(error);
  }
};

$("joinRoom").onclick = async () => {
  currentGameMode = "snake";
  const code = $("roomInput").value.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    fail("Digite um código de 6 caracteres.");
    return;
  }

  try {
    cleanGame();
    room = code;
    player = 2;
    solo = false;
    await enterRoom(false);
  } catch (error) {
    fail("Não foi possível entrar. Verifique o Firebase.");
    console.error(error);
  }
};

$("soloGame").onclick = () => {
  try {
    cleanGame();
    if (stopRoom) {
      stopRoom();
      stopRoom = null;
    }
    room = "";
    player = 1;
    solo = true;
    soloPlayer = 1;
    gameStarted = false;
    $("switchPlayer").textContent = "P1 ↔ P2";
    $("switchPlayer").classList.remove("hidden");
    $("restartSolo").classList.add("hidden");
    show(game);
    $("gameRoom").textContent = "Modo solo";
    beginGame();
  } catch (error) {
    console.error(error);
    fail("Não foi possível iniciar o modo solo.");
    show(home);
  }
};

$("switchPlayer").onclick = () => {
  if (!solo || !liveState || !liveState.running) return;
  soloPlayer = soloPlayer === 1 ? 2 : 1;
  drawGame();
};

$("switchControl").onclick = () => {
  controlMode = controlMode === "buttons" ? "joypad" : "buttons";
  joypadPointerId = null;
  joypadLastDirection = null;
  applyControlMode();
};

$("restartSolo").onclick = resetSolo;
$("startGame").onclick = async () => {
  try {
    const transaction = await runTransaction(
      roomRef(),
      (current) => {
        if (!current || !current.player1 || !current.player2 ||
            current.status !== "ready" ||
            (current.gameType || "snake") !== currentGameMode) return;
        return { ...current, status: "playing" };
      },
      { applyLocally: false }
    );

    if (!transaction.committed) {
      setRoomError("A sala não está pronta. Confira se os dois jogadores estão conectados.");
    }
  } catch (error) {
    setRoomError("Não foi possível iniciar a partida. Verifique a conexão.");
    console.error(error);
  }
};
$("leaveRoom").onclick = leave;
$("backHome").onclick = leave;

show(mainMenu);
refreshColorSettings();
applyControlMode();
bindJoypad();

// O site funciona somente em modo retrato.
const orientationGate = $("orientationGate");

function isPortraitViewport() {
  return window.matchMedia("(orientation: portrait)").matches;
}

function updateOrientationState() {
  const portrait = isPortraitViewport();
  document.body.classList.toggle("portrait-ready", portrait);
  orientationGate.classList.toggle("hidden", portrait);
}

window.addEventListener("resize", updateOrientationState);
window.addEventListener("orientationchange", updateOrientationState);
screen.orientation?.addEventListener?.("change", updateOrientationState);
updateOrientationState();

document.addEventListener("contextmenu", (event) => event.preventDefault());
document.addEventListener("dragstart", (event) => event.preventDefault());

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js?v=17", { updateViaCache: "none" }).catch(() => {});
  });
}
