(() => {
  "use strict";
  const fixtures = Array.from(document.querySelectorAll("#fixtures .fixture"), (button) => ({
    id: button.dataset.id,
    name: button.querySelector("strong").textContent,
    src: button.querySelector("img").getAttribute("src"),
    alt: button.dataset.description,
    kelvin: Number(button.dataset.kelvin),
    brightness: Number(button.dataset.brightness),
  }));
  const sounds = { rain: "夜雨", ocean: "海浪", fire: "壁炉", brown: "棕噪声" };
  const themes = {
    forest: { name: "深松绿", swatch: "#344f3b", accent: "#eabb89" },
    midnight: { name: "午夜蓝", swatch: "#394963", accent: "#b2c6f2" },
    plum: { name: "暮紫", swatch: "#684b62", accent: "#e1aabb" },
  };
  const timers = { 0: "常亮", 15: "15 分", 30: "30 分", 60: "60 分", custom: "自定" };
  const defaults = {
    fixture: "bedside",
    brightness: 35,
    kelvin: 2400,
    tint: null,
    hdr: false,
    peak: 1.5,
    sound: "rain",
    volume: 25,
    timer: "0",
    minutes: 45,
    theme: "forest",
    base: null,
    accent: null,
    referenceWhite: 100,
  };
  const $ = (id) => document.getElementById(id);
  const icon = (id) => '<svg class="ic" aria-hidden="true"><use href="#i-' + id + '"/></svg>';
  const bound = (n, min, max) => Math.min(max, Math.max(min, n));
  const storageKey = "noctilume.preferences.v1";
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey));
  } catch {}
  const state = { ...defaults, ...saved };
  const fixture = () => fixtures.find((item) => item.id === state.fixture) || fixtures[0];
  if (!Object.hasOwn(themes, state.theme)) state.theme = defaults.theme;
  let mode = "studio";
  let soundOn = false,
    audioGeneration = 0;
  let deadline = 0,
    timerId = 0,
    controlsId = 0,
    fullscreenEntered = false,
    wakeLock = null;
  const root = document.documentElement;
  const session = $("session");
  const renderer = new NightLightRenderer($("light-surface"), () => updateOutput());

  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {}
  }
  $("sounds").innerHTML = Object.entries(sounds)
    .map(([id, name]) => '<button data-id="' + id + '">' + icon(id) + name + "</button>")
    .join("");
  $("timers").innerHTML = Object.entries(timers)
    .map(([id, name]) => '<button data-id="' + id + '">' + name + "</button>")
    .join("");
  $("themes").innerHTML = Object.entries(themes)
    .map(
      ([id, t]) =>
        '<button class="theme-option" data-id="' +
        id +
        '"><i style="background:' +
        t.swatch +
        '"></i>' +
        t.name +
        icon("check") +
        "</button>",
    )
    .join("");

  function setSelected(id, current) {
    for (const button of $(id).querySelectorAll("button")) {
      const selected = button.dataset.id === String(current);
      button.setAttribute("aria-pressed", selected);
      if (id === "themes")
        button.querySelector("svg").style.visibility = selected ? "visible" : "hidden";
    }
  }
  function setRange(id, value, text) {
    const input = $(id);
    input.value = value;
    input.style.setProperty(
      "--fill",
      (100 * (value - Number(input.min))) / (Number(input.max) - Number(input.min)) + "%",
    );
    input.setAttribute("aria-valuetext", text);
    $(id + "-value").textContent = text;
  }
  const formatNits = (value) =>
    value === 0
      ? "0"
      : value < 0.1
        ? "<0.1"
        : value.toLocaleString("zh-CN", {
            maximumFractionDigits: value < 10 ? 1 : 0,
          });
  function updateEstimate() {
    const estimate = NightLightRenderer.estimate(
      { ...state, hdr: renderer.status.active },
      state.referenceWhite,
    );
    $("nit-peak").textContent = formatNits(estimate.peakNits);
    $("nit-mean").textContent = formatNits(estimate.meanNits);
    $("live-nits").textContent = "≈ " + formatNits(estimate.peakNits) + " nit";
    $("ref-caption").textContent = "参考白设为 " + state.referenceWhite + " nit · 调整";
  }
  function updateOutput() {
    const { active, supported } = renderer.status;
    $("hdr-status").textContent = active
      ? "正在使用 HDR 扩展亮度。"
      : supported
        ? "当前显示器支持 HDR，现使用 SDR。"
        : state.hdr
          ? "当前使用 SDR。连接支持 HDR 的显示器后可自动切换。"
          : "当前使用标准动态范围（SDR）。";
    $("peak-row").hidden = !state.hdr;
    updateEstimate();
    if (mode === "lit") sessionInfo();
  }
  function drawLight() {
    renderer.set({
      fixture: state.fixture,
      brightness: state.brightness,
      kelvin: state.kelvin,
      hdr: state.hdr,
      peak: state.peak,
      tint: state.tint,
    });
    setRange("kelvin", state.kelvin, state.kelvin + " K");
    setRange("brightness", state.brightness, state.brightness + "%");
    setRange("peak", state.peak, Number(state.peak).toFixed(1) + "×");
    $("hdr").checked = state.hdr;
    $("reset-tint").hidden = !state.tint;
    const color = NightLightRenderer.preview(state.kelvin, 100, state.tint);
    const hex = color
      .match(/\d+/g)
      .map((channel) => (+channel).toString(16).padStart(2, "0"))
      .join("");
    $("tint").value = state.tint || "#" + hex;
    $("live-color").textContent = state.tint ? state.tint.toUpperCase() : state.kelvin + " K";
    document.querySelector(".live-dot").style.background = color;
    updateOutput();
  }
  function showFixture() {
    const f = fixture();
    const hero = $("hero-img");
    if (hero.getAttribute("src") !== f.src) hero.src = f.src;
    hero.alt = f.alt;
    hero.dataset.fixture = f.id;
    $("live-name").textContent = $("session-name").textContent = f.name;
    $("fixture-count").textContent = String(fixtures.indexOf(f) + 1).padStart(2, "0") + " / 06";
    setSelected("fixtures", f.id);
    drawLight();
  }
  function applyTheme() {
    root.dataset.theme = state.theme;
    const surfaceKeys = ["bg", "panel", "soft", "line", "hover", "ink", "muted", "faint"];
    for (const key of surfaceKeys) root.style.removeProperty("--" + key);
    const base = state.base;
    if (base) {
      const rgb = [1, 3, 5].map((i) => parseInt(base.slice(i, i + 2), 16));
      const mix = (target, ratio) =>
        "rgb(" + rgb.map((v) => Math.round(v * (1 - ratio) + target * ratio)).join(",") + ")";
      const lightTheme = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 146;
      const target = lightTheme ? 0 : 255;
      const layers = {
        panel: 0.045,
        soft: 0.095,
        line: 0.24,
        hover: 0.14,
        ink: 0.94,
        muted: 0.78,
        faint: 0.66,
      };
      root.style.setProperty("--bg", base);
      for (const [key, ratio] of Object.entries(layers))
        root.style.setProperty("--" + key, mix(target, ratio));
    }
    $("theme-base").value = base || getComputedStyle(root).getPropertyValue("--bg").trim();
    const accent = state.accent || themes[state.theme].accent;
    const channels = [1, 3, 5]
      .map((i) => parseInt(accent.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const y = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    root.style.setProperty("--accent", accent);
    root.style.setProperty("--on-accent", y > 0.179 ? "#111" : "#fff");
    $("accent").value = accent;
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root)
      .getPropertyValue("--bg")
      .trim();
    setSelected("themes", state.theme);
  }
  function setMenu(open, returnFocus = false) {
    $("theme-menu").hidden = !open;
    $("theme-button").setAttribute("aria-expanded", open);
    if (returnFocus) $("theme-button").focus();
  }
  function selection(group, fn) {
    $(group).addEventListener("click", (event) => {
      const target = event.target.closest("button[data-id]");
      if (target) fn(target.dataset.id);
    });
  }
  selection("fixtures", (id) => {
    if (state.fixture === id) return;
    state.fixture = id;
    Object.assign(state, { brightness: fixture().brightness, kelvin: fixture().kelvin, tint: null });
    showFixture();
    save();
  });
  for (const id of ["brightness", "kelvin", "peak"]) {
    $(id).addEventListener("input", (event) => {
      state[id] = Number(event.target.value);
      if (id === "kelvin") state.tint = null;
      drawLight();
      save();
    });
  }
  $("tint").addEventListener("input", (event) => {
    state.tint = event.target.value;
    drawLight();
    save();
  });
  $("reset-tint").addEventListener("click", () => {
    state.tint = null;
    drawLight();
    save();
  });
  $("hdr").addEventListener("change", (event) => {
    state.hdr = event.target.checked;
    drawLight();
    save();
  });
  $("theme-button").addEventListener("click", () => setMenu($("theme-menu").hidden));
  selection("themes", (id) => {
    state.theme = id;
    state.base = null;
    state.accent = null;
    applyTheme();
    save();
  });
  $("theme-base").addEventListener("input", (event) => {
    state.base = event.target.value;
    applyTheme();
    save();
  });
  $("accent").addEventListener("input", (event) => {
    state.accent = event.target.value;
    applyTheme();
    save();
  });
  $("reset-accent").addEventListener("click", () => {
    state.base = null;
    state.accent = null;
    applyTheme();
    save();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest(".theme-wrap")) setMenu(false);
  });
  document.addEventListener("focusin", (event) => {
    if (!event.target.closest(".theme-wrap")) setMenu(false);
  });

  function audioUI() {
    const caption = soundOn ? "暂停" : "播放";
    $("play").innerHTML = icon(soundOn ? "pause" : "play") + "<span>" + caption + "</span>";
    $("play").setAttribute("aria-pressed", soundOn);
    $("session-audio").innerHTML = icon(soundOn ? "pause" : "play");
    $("session-audio").setAttribute("aria-label", caption + "环境声音");
  }
  async function playSound(play) {
    const generation = ++audioGeneration;
    soundOn = play;
    audioUI();
    $("audio-error").hidden = true;
    if (!play) {
      NightAudio.stop();
      return;
    }
    try {
      await NightAudio.play(state.sound, state.volume / 100);
    } catch {
      if (generation !== audioGeneration) return;
      soundOn = false;
      NightAudio.stop();
      audioUI();
      $("audio-error").textContent = "声音未能启动，请重新点击播放。";
      $("audio-error").hidden = false;
    }
  }
  selection("sounds", (id) => {
    state.sound = id;
    setSelected("sounds", id);
    save();
    if (soundOn) playSound(true);
  });
  $("play").addEventListener("click", () => playSound(!soundOn));
  $("session-audio").addEventListener("click", () => playSound(!soundOn));
  $("volume").addEventListener("input", (event) => {
    state.volume = Number(event.target.value);
    setRange("volume", state.volume, state.volume + "%");
    NightAudio.setVolume(state.volume / 100);
    save();
  });
  $("reference-white").value = state.referenceWhite;
  $("reference-white").addEventListener("change", (event) => {
    const value = Number(event.target.value);
    if (value >= 1 && value <= 10000) state.referenceWhite = value;
    event.target.value = state.referenceWhite;
    updateEstimate();
    sessionInfo();
    save();
  });
  function timerMinutes() {
    return state.timer === "custom" ? state.minutes : Number(state.timer);
  }
  function timerUI() {
    setSelected("timers", state.timer);
    $("custom-timer").hidden = state.timer !== "custom";
    $("minutes").value = state.minutes;
    $("timer-note").textContent = timerMinutes()
      ? "点亮屏幕后，" + timerMinutes() + " 分钟自动熄灯并停止声音。"
      : "常亮，手动熄灯。";
  }
  selection("timers", (id) => {
    state.timer = id;
    timerUI();
    save();
  });
  $("minutes").addEventListener("change", (event) => {
    state.minutes = bound(Math.round(Number(event.target.value) || defaults.minutes), 1, 720);
    timerUI();
    save();
  });
  function sessionInfo() {
    const remaining = deadline ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : 0;
    const time = deadline
      ? Math.floor(remaining / 60) + ":" + String(remaining % 60).padStart(2, "0")
      : "常亮";
    $("session-info").textContent =
      state.brightness +
      "% · " +
      renderer.status.mode.toUpperCase() +
      " · " +
      $("live-nits").textContent +
      " · " +
      time;
  }
  function tick() {
    if (mode !== "lit") return;
    if (deadline && Date.now() >= deadline) {
      sleep();
      return;
    }
    sessionInfo();
  }
  function releaseLock() {
    const lock = wakeLock;
    wakeLock = null;
    if (lock) lock.release().catch(() => {});
  }
  async function keepAwake() {
    if (mode !== "lit" || document.hidden || wakeLock || !navigator.wakeLock) return;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (mode !== "lit" || wakeLock) {
        await lock.release();
        return;
      }
      wakeLock = lock;
      lock.addEventListener("release", () => {
        if (wakeLock === lock) wakeLock = null;
      });
    } catch {}
  }
  function revealControls() {
    if (mode !== "lit") return;
    session.classList.remove("quiet");
    clearTimeout(controlsId);
    controlsId = setTimeout(() => {
      if (mode === "lit") {
        if ($("session-controls").contains(document.activeElement))
          session.focus({ preventScroll: true });
        session.classList.add("quiet");
      }
    }, 3200);
  }
  function sleep() {
    mode = "asleep";
    deadline = 0;
    session.classList.add("asleep");
    session.classList.remove("quiet");
    clearInterval(timerId);
    clearTimeout(controlsId);
    releaseLock();
    playSound(false);
    $("sleep-msg").textContent = "睡眠定时已结束，屏幕已熄灯。点击或按键返回面板。";
    session.focus({ preventScroll: true });
  }
  function openLamp() {
    if (mode !== "studio") return;
    setMenu(false);
    mode = "lit";
    deadline = timerMinutes() ? Date.now() + timerMinutes() * 60000 : 0;
    $("studio").inert = true;
    document.body.style.overflow = "hidden";
    session.hidden = false;
    session.classList.remove("asleep");
    $("sleep-msg").textContent = "";
    session.focus({ preventScroll: true });
    if (session.requestFullscreen && document.fullscreenEnabled)
      session.requestFullscreen().catch(() => {});
    sessionInfo();
    revealControls();
    keepAwake();
    timerId = setInterval(tick, 500);
  }
  function closeLamp() {
    if (mode === "studio") return;
    mode = "studio";
    deadline = 0;
    clearInterval(timerId);
    clearTimeout(controlsId);
    releaseLock();
    playSound(false);
    if (document.fullscreenElement === session) document.exitFullscreen().catch(() => {});
    fullscreenEntered = false;
    $("studio").inert = false;
    session.hidden = true;
    session.classList.remove("asleep", "quiet");
    document.body.style.overflow = "";
    $("start").focus({ preventScroll: true });
  }
  function changeLevel(delta) {
    state.brightness = bound(state.brightness + delta, 0, 100);
    drawLight();
    save();
  }
  $("start").addEventListener("click", openLamp);
  $("leave").addEventListener("click", closeLamp);
  $("brighter").addEventListener("click", () => changeLevel(5));
  $("dimmer").addEventListener("click", () => changeLevel(-5));
  session.addEventListener("pointermove", revealControls);
  session.addEventListener("click", () => {
    if (mode === "asleep") closeLamp();
    else revealControls();
  });
  document.addEventListener("fullscreenchange", () => {
    if (document.fullscreenElement === session) {
      fullscreenEntered = true;
      return;
    }
    if (fullscreenEntered) closeLamp();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      tick();
      keepAwake();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (mode === "studio") {
      if (event.key === "Escape" && !$("theme-menu").hidden) setMenu(false, true);
      return;
    }
    if (mode === "asleep") {
      event.preventDefault();
      closeLamp();
      return;
    }
    revealControls();
    if (event.key === "Escape") {
      event.preventDefault();
      closeLamp();
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      changeLevel(event.key === "ArrowUp" ? 5 : -5);
    } else if (event.key.toLowerCase() === "m" && !event.repeat) {
      event.preventDefault();
      playSound(!soundOn);
    }
  });
  window.addEventListener("pagehide", () => {
    if (mode !== "studio") closeLamp();
    else playSound(false);
  });
  function updateClock() {
    $("clock").textContent = new Date().toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
  applyTheme();
  showFixture();
  timerUI();
  audioUI();
  setSelected("sounds", state.sound);
  setRange("volume", state.volume, state.volume + "%");
  updateClock();
  setInterval(updateClock, 15000);
})();
