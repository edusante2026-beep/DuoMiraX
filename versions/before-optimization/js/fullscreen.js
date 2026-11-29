(() => {
  const gate = document.getElementById("fullscreenGate");
  const button = document.getElementById("enterFullscreen");
  const message = gate && gate.querySelector("p");
  if (!gate || !button) return;

  const defaultMessage = message ? message.textContent : "";

  const getFullscreenElement = () =>
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.msFullscreenElement ||
    null;

  function updateFullscreenState() {
    const active = Boolean(getFullscreenElement());
    document.body.classList.toggle("fullscreen-ready", active);
    gate.classList.toggle("hidden", active);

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
      // A orientação é complementar; não deve impedir a tela cheia.
    }
  }

  function showFullscreenError(error) {
    console.warn("Não foi possível ativar a tela cheia:", error);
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
      root.msRequestFullscreen;

    if (!request) {
      showFullscreenError(new Error("Fullscreen API indisponível neste navegador."));
      return;
    }

    button.disabled = true;
    button.textContent = "Ativando tela cheia...";

    try {
      // Chamada direta, sem opções opcionais, para maior compatibilidade móvel.
      const result = request.call(root);
      if (result && typeof result.then === "function") await result;

      if (!updateFullscreenState()) {
        throw new Error("O navegador não confirmou a entrada em tela cheia.");
      }

      await lockPortraitOrientation();
    } catch (error) {
      showFullscreenError(error);
    } finally {
      if (!getFullscreenElement()) {
        button.disabled = false;
      }
    }
  }

  button.addEventListener("click", requestImmersiveMode);
  document.addEventListener("fullscreenchange", updateFullscreenState);
  document.addEventListener("webkitfullscreenchange", updateFullscreenState);
  document.addEventListener("MSFullscreenChange", updateFullscreenState);
  document.addEventListener("fullscreenerror", showFullscreenError);
  document.addEventListener("webkitfullscreenerror", showFullscreenError);
  updateFullscreenState();
})();
