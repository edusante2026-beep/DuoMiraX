/* Controle único de tela cheia + orientação do DuoMiraX. */
(() => {
  "use strict";

  const body = document.body;
  const fullscreenGate = document.getElementById("fullscreenGate");
  const orientationGate = document.getElementById("orientationGate");
  const button = document.getElementById("enterFullscreen");
  const message = fullscreenGate && fullscreenGate.querySelector("p");

  if (!fullscreenGate || !button) return;

  const defaultMessage = message ? message.textContent : "";
  const portraitQuery = window.matchMedia("(orientation: portrait)");

  function getFullscreenElement() {
    return document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement ||
      null;
  }

  function updateFullscreenState() {
    const fullscreenActive = Boolean(getFullscreenElement());
    const portraitActive = portraitQuery.matches;
    const appReady = fullscreenActive && portraitActive;

    body.classList.toggle("fullscreen-ready", fullscreenActive);
    body.classList.toggle("portrait-ready", portraitActive);
    body.classList.toggle("app-ready", appReady);

    fullscreenGate.classList.toggle("hidden", fullscreenActive);
    if (orientationGate) {
      orientationGate.classList.toggle("hidden", !fullscreenActive || portraitActive);
    }

    if (fullscreenActive) {
      if (message) message.textContent = "Tela cheia ativada. Bom jogo!";
    } else {
      button.disabled = false;
      button.textContent = "Entrar em tela cheia";
      if (message) message.textContent = defaultMessage;
    }

    return appReady;
  }

  async function lockPortraitOrientation() {
    try {
      if (screen.orientation && typeof screen.orientation.lock === "function") {
        await screen.orientation.lock("portrait");
      }
    } catch (error) {
      // Alguns navegadores não permitem bloquear a orientação.
      // Nesse caso, o aviso de orientação continua funcionando normalmente.
    }
  }

  function showFullscreenError(error) {
    if (error) console.warn("Não foi possível ativar a tela cheia:", error);
    updateFullscreenState();
    if (message) {
      message.textContent =
        "O navegador não permitiu a tela cheia. Abra o DuoMiraX diretamente no navegador e tente novamente.";
    }
    button.disabled = false;
    button.textContent = "Tentar novamente";
  }

  async function requestImmersiveMode() {
    if (getFullscreenElement()) {
      await lockPortraitOrientation();
      updateFullscreenState();
      return;
    }

    const root = document.documentElement;
    const request = root.requestFullscreen ||
      root.webkitRequestFullscreen ||
      root.mozRequestFullScreen ||
      root.msRequestFullscreen;

    if (typeof request !== "function") {
      showFullscreenError(new Error("Fullscreen API indisponível neste navegador."));
      return;
    }

    button.disabled = true;
    button.textContent = "Ativando tela cheia...";

    try {
      const result = request.call(root, { navigationUI: "hide" });
      if (result && typeof result.then === "function") {
        await result;
      } else {
        await new Promise((resolve) => window.setTimeout(resolve, 100));
      }

      if (!getFullscreenElement()) {
        throw new Error("O navegador não confirmou a entrada em tela cheia.");
      }

      updateFullscreenState();
      await lockPortraitOrientation();
      updateFullscreenState();
    } catch (error) {
      showFullscreenError(error);
    } finally {
      if (!getFullscreenElement()) button.disabled = false;
    }
  }

  button.addEventListener("click", requestImmersiveMode);

  document.addEventListener("fullscreenchange", updateFullscreenState);
  document.addEventListener("webkitfullscreenchange", updateFullscreenState);
  document.addEventListener("mozfullscreenchange", updateFullscreenState);
  document.addEventListener("MSFullscreenChange", updateFullscreenState);

  document.addEventListener("fullscreenerror", showFullscreenError);
  document.addEventListener("webkitfullscreenerror", showFullscreenError);
  document.addEventListener("mozfullscreenerror", showFullscreenError);

  window.addEventListener("resize", updateFullscreenState);
  window.addEventListener("orientationchange", updateFullscreenState);
  if (screen.orientation && typeof screen.orientation.addEventListener === "function") {
    screen.orientation.addEventListener("change", updateFullscreenState);
  }
  if (typeof portraitQuery.addEventListener === "function") {
    portraitQuery.addEventListener("change", updateFullscreenState);
  } else if (typeof portraitQuery.addListener === "function") {
    portraitQuery.addListener(updateFullscreenState);
  }

  updateFullscreenState();
})();
