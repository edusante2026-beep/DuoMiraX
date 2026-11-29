const REPO = "edusante2026-beep/DuoMiraX";
const VERSIONS = {
  v09: { title: "HUD 0.9", sha: "a0832392962c4db513f75c7db2d92f49b09b855b" },
  initial: { title: "Primeiro HUD", sha: "a90eaa065d26019ccd6928702b15bb545a10523b" },
  responsive: { title: "Primeiros ajustes responsivos", sha: "2ce36d3d6da5d514d400a1d17e9eb426c8589ad8" },
  landscape: { title: "Tela deitada obrigatória", sha: "4f3c9124d3e1738a35f8bb5c7e5e9a4015d14794" },
  viewport: { title: "Viewport travado", sha: "226e816540226d5b30d28e2a3d5af246285c98a4" },
  joypad: { title: "Joystick virtual", sha: "a5f6b22fae0a7661268551619ea3173498f39196" },
  "844810": { title: "HUD 844810", sha: "844810d3471ea69fda41f8deb6cf39b25a3fbfe7" },
  fullscreen: { title: "HUD de tela cheia", sha: "0e4702174847aac75a81d4415a8e533ad9c95d8f" },
  arena: { title: "Arena ampliada", sha: "eadea6e208d7b9f57650c497069b4ba35178560f" },
  portrait: { title: "Suporte ao modo em pé", sha: "55716ad5655a44ec47235a1f743f510ee2a6d367" },
  circular: { title: "Joystick circular", sha: "42ccd3ad87ef601ab3d03e3e6cdbea53b03a0ef5" },
  split: { title: "HUD separado em pé/deitado", sha: "43f880e21ae87e807a5264381f429131b05f37cf" },
  "landscape-fix": { title: "Correção do modo deitado", sha: "f72e5091d7d538c0d038f984db29f6d9c1788b83" },
  backup10: { title: "Backup 1.0 · Menu 844810", sha: "32496c014ba57f2eec3258ef877fd377294d03c0" },
  "join-compact": { title: "Menu de código compacto", sha: "d6a4b56e29ad0b13d4d90094b269b1742cbfa9a1" },
  "join-landscape": { title: "Código compacto deitado", sha: "be143f720e00c4eea385f3686fdd619e614b273d" },
  backup15: { title: "Backup 1.5 · Código refinado", sha: "72cdb330057c649c4edee73528537de60507edb8" },
  "join-landscape-fix": { title: "Correção do campo de código", sha: "9e71fd419832edc86a95e443174115c771e68323" },
  "join-four-layouts": { title: "Separação dos quatro layouts", sha: "62c2f9ffdd94738661042b36b1df959a3d0c4a69" }
};

const params = new URLSearchParams(location.search);
const version = VERSIONS[params.get("v")] || VERSIONS["844810"];
const frame = document.getElementById("gamePreview");
const stage = document.getElementById("previewStage");
const loading = document.getElementById("loadingLayer");
const title = document.getElementById("versionTitle");
const modeButtons = [...document.querySelectorAll("[data-mode]")];
const fullscreenTest = document.getElementById("fullscreenTest");
const practicalTest = document.getElementById("practicalTest");
let practicalMode = false;

function togglePracticalMode() {
  practicalMode = !practicalMode;
  document.body.classList.toggle("practical-mode", practicalMode);
  if (practicalMode) {
    practicalTest.textContent = "↩ Voltar ao código";
    modeButtons.forEach(button => button.disabled = true);
  } else {
    practicalTest.textContent = "▶ Ver na prática";
    modeButtons.forEach(button => button.disabled = false);
    applyModeToFrame();
  }
  requestAnimationFrame(fitFrameToMode);
}

practicalTest?.addEventListener("click", togglePracticalMode);

async function toggleTestFullscreen() {
  if (document.fullscreenElement) {
    await document.exitFullscreen().catch(() => {});
    fullscreenTest.textContent = "⛶ Tela cheia";
    return;
  }
  await document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {});
  fullscreenTest.textContent = document.fullscreenElement ? "↙ Sair da tela cheia" : "⛶ Tela cheia";
}

fullscreenTest?.addEventListener("click", toggleTestFullscreen);
document.addEventListener("fullscreenchange", () => {
  if (fullscreenTest) {
    fullscreenTest.textContent = document.fullscreenElement ? "↙ Sair da tela cheia" : "⛶ Tela cheia";
  }
});
const fullscreenButton = document.getElementById("fullscreenPreview");
let currentOrientation = "portrait";
let codeOpen = false;
let frameReady = false;

title.textContent = version.title;

function currentModeName() {
  return currentOrientation + (codeOpen ? "-open" : "-closed");
}

function markActiveMode() {
  const current = currentModeName();
  modeButtons.forEach(button => button.classList.toggle("active", button.dataset.mode === current));
}

function fitFrameToMode() {
  const rect = stage.getBoundingClientRect();
  const frameLandscape = currentOrientation === "landscape";
  const screenLandscape = rect.width >= rect.height;
  const rotate = frameLandscape !== screenLandscape;

  if (!rotate) {
    frame.style.width = rect.width + "px";
    frame.style.height = rect.height + "px";
    frame.style.left = "0px";
    frame.style.top = "0px";
    frame.style.transform = "none";
  } else {
    frame.style.width = rect.height + "px";
    frame.style.height = rect.width + "px";
    frame.style.left = ((rect.width - rect.height) / 2) + "px";
    frame.style.top = ((rect.height - rect.width) / 2) + "px";
    frame.style.transform = frameLandscape ? "rotate(90deg)" : "rotate(-90deg)";
  }
}

function applyModeToFrame() {
  if (!frameReady) return;
  const doc = frame.contentDocument;
  if (!doc) return;

  const body = doc.body;
  body.classList.add("test-preview");
  body.classList.toggle("test-mode-portrait", currentOrientation === "portrait");
  body.classList.toggle("test-mode-landscape", currentOrientation === "landscape");

  const home = doc.getElementById("home");
  const joinBox = doc.getElementById("joinBox");
  if (home && joinBox) {
    joinBox.classList.toggle("hidden", !codeOpen);
    home.classList.toggle("join-open", codeOpen);
  }

  fitFrameToMode();
  markActiveMode();
}

function installPreviewStyles() {
  const doc = frame.contentDocument;
  if (!doc) {
    loading.textContent = "Não foi possível acessar a prévia.";
    return;
  }

  const oldStylesheet = [...doc.querySelectorAll('link[rel="stylesheet"]')]
    .find(link => link.getAttribute("href")?.includes("style.css"));

  const originalHref = oldStylesheet?.href || "../style.css";
  if (oldStylesheet) oldStylesheet.remove();

  const historical = doc.createElement("link");
  historical.rel = "stylesheet";
  historical.href = "https://rawcdn.githack.com/" + REPO + "/" + version.sha + "/style.css";

  historical.onload = () => {
    const compatibility = doc.createElement("link");
    compatibility.rel = "stylesheet";
    compatibility.href = new URL("compat.css", location.href).href;
    compatibility.onload = () => {
      frameReady = true;
      applyModeToFrame();
      loading.classList.add("hidden");
    };
    compatibility.onerror = () => {
      loading.textContent = "A camada de compatibilidade não carregou.";
    };
    doc.head.appendChild(compatibility);
  };

  historical.onerror = () => {
    historical.remove();
    const fallback = doc.createElement("link");
    fallback.rel = "stylesheet";
    fallback.href = originalHref;
    fallback.onload = () => {
      const compatibility = doc.createElement("link");
      compatibility.rel = "stylesheet";
      compatibility.href = new URL("compat.css", location.href).href;
      compatibility.onload = () => {
        frameReady = true;
        applyModeToFrame();
        loading.classList.add("hidden");
      };
      doc.head.appendChild(compatibility);
    };
    doc.head.appendChild(fallback);
  };

  doc.head.appendChild(historical);

  // Impede que a tentativa de tela cheia do site de teste saia do comparador.
  try {
    Object.defineProperty(doc.documentElement, "requestFullscreen", {
      configurable: true,
      value: () => Promise.reject(new Error("Fullscreen desativado na prévia"))
    });
  } catch (error) {
    // O navegador pode impedir a substituição; a prévia continua funcionando.
  }

  const showJoin = doc.getElementById("showJoin");
  const joinBox = doc.getElementById("joinBox");
  const home = doc.getElementById("home");
  if (showJoin && joinBox && home) {
    showJoin.addEventListener("click", () => {
      requestAnimationFrame(() => {
        codeOpen = !joinBox.classList.contains("hidden");
        home.classList.toggle("join-open", codeOpen);
        bodySync();
        markActiveMode();
      });
    });
  }

  function bodySync() {
    if (!doc.body) return;
    doc.body.classList.toggle("test-code-open", codeOpen);
    doc.body.classList.toggle("test-code-closed", !codeOpen);
  }

  bodySync();
}

function setMode(mode) {
  const [orientation, code] = mode.split("-");
  currentOrientation = orientation;
  codeOpen = code === "open";
  applyModeToFrame();
}

modeButtons.forEach(button => {
  button.addEventListener("click", () => setMode(button.dataset.mode));
});

frame.addEventListener("load", installPreviewStyles);
window.addEventListener("resize", fitFrameToMode);
if (window.ResizeObserver) {
  new ResizeObserver(fitFrameToMode).observe(stage);
}
setMode("portrait-closed");

fullscreenButton?.addEventListener("click", async () => {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    }
  } catch (error) {
    // Alguns navegadores bloqueiam fullscreen fora de uma ação permitida.
  }
});
document.addEventListener("fullscreenchange", () => {
  if (fullscreenButton) {
    fullscreenButton.textContent = document.fullscreenElement ? "⛶ Sair da tela cheia" : "⛶ Tela cheia";
  }
});
