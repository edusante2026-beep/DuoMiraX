/* Tela cheia do DuoMiraX — fluxo baseado na versão 1.5. */
(() => {
  "use strict";

  const gate = document.getElementById("fullscreenGate");
  const button = document.getElementById("enterFullscreen");
  const message = gate && gate.querySelector("p");
  if (!gate || !button) return;

  const defaultMessage = message ? message.textContent : "";

  function getFullscreenElement() {
    return document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement ||
      null;
  }

  function updateFullscreenState() {
    const active = Boolean(getFullscreenElement());
    document.body.classList.toggle("fullscreen-ready", active);
    document.body.classList.toggle("portrait-ready", active || window.matchMedia("(orientation: portrait)").matches);
    gate.classList.toggle("hidden", active);
    const orientationGate = document.getElementById("orientationGate");
    if (orientationGate) orientationGate.classList.toggle("hidden", active);

    if (active) {
      if (message) message.textContent = "Tela cheia ativada. Bom jogo!";
    } else {
      button.disabled = false;
      button.textContent = "Entrar em tela cheia";
      if (message) message.textContent = defaultMessage;
    }
    return active;
  }

  async function lockPortraitOrientation() {
    try {
      if (screen.orientation && screen.orientation.lock) {
        await screen.orientation.lock("portrait");
      }
    } catch (error) {
      // Alguns navegadores não permitem travar orientação; o bloqueio visual continua ativo.
    }
  }

  function showFullscreenError(error) {
    if (error) console.warn("Não foi possível ativar a tela cheia:", error);
    if (message) {
      message.textContent =
        "O navegador não permitiu a tela cheia. Abra o DuoMiraX diretamente no navegador e tente novamente.";
    }
    button.disabled = false;
    button.textContent = "Tentar novamente";
  }

  async function requestImmersiveMode() {
    if (updateFullscreenState()) return;

    const root = document.documentElement;
    const request = root.requestFullscreen ||
      root.webkitRequestFullscreen ||
      root.mozRequestFullScreen ||
      root.msRequestFullscreen;

    if (!request) {
      showFullscreenError(new Error("Fullscreen API indisponível neste navegador."));
      return;
    }

    button.disabled = true;
    button.textContent = "Ativando tela cheia...";

    try {
      const result = request.call(root);
      if (result && typeof result.then === "function") {
        await result;
      } else {
        await new Promise((resolve) => setTimeout(resolve, 60));
      }

      if (!updateFullscreenState()) {
        throw new Error("O navegador não confirmou a entrada em tela cheia.");
      }

      await lockPortraitOrientation();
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

  updateFullscreenState();
})();
