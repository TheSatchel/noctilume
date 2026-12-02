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
    brightness: fixtures[0].brightness,
    kelvin: 2400,
    tint: null,
    hdr: true,
    peak: 2,
    autoPeak: true,
    sound: "rain",
    volume: 25,
    timer: "0",
    minutes: 45,
    theme: "forest",
    base: null,
    accent: null,
    referenceWhite: 100,
    manualReference: false,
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
  // 旧版没有记录用户是否手动选了倍率和参考白。保留已保存的选择。
  if (saved && !Object.hasOwn(saved, "autoPeak")) state.autoPeak = false;
  if (saved && !Object.hasOwn(saved, "manualReference"))
    state.manualReference = saved.referenceWhite !== 100;
  let macSnapshot = null;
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
  const library = new NightModelLibrary($("model-library"), (change) => {
    if (
      change?.forgottenModelIdentifier &&
      macSnapshot?.modelIdentifier === change.forgottenModelIdentifier
    ) {
      macSnapshot = null;
      $("import-message").textContent = "已忘记该机型在本浏览器中的读数。";
    }
    drawLight();
  });
  const display = new NightDisplayInfo((info) => {
    library.updateScreen(info);
    drawLight();
  });
  library.updateScreen(display.status);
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
    const span = Number(input.max) - Number(input.min);
    const percent = span ? (100 * (value - Number(input.min))) / span : 0;
    input.style.setProperty("--fill", percent + "%");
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
  function currentMacSnapshot() {
    const { isInternal, isExtended } = display.status;
    if (isInternal === false || (isExtended && isInternal !== true)) return null;
    return macSnapshot;
  }
  function screenHeadroom() {
    return display.status.headroom ?? currentMacSnapshot()?.availableHeadroom ?? null;
  }
  function maximumPeak() {
    const reported = screenHeadroom() ?? currentMacSnapshot()?.potentialHeadroom;
    return bound(reported ?? 3, 1, 32);
  }
  function outputPeak() {
    const requested = state.autoPeak ? (screenHeadroom() ?? defaults.peak) : state.peak;
    return bound(requested, 1, maximumPeak());
  }
  function referenceWhite() {
    if (state.manualReference) return { value: state.referenceWhite, source: "手动校准" };
    if (display.status.referenceWhiteNits)
      return { value: display.status.referenceWhiteNits, source: "浏览器报告" };
    const snapshot = currentMacSnapshot();
    if (snapshot?.referenceWhiteNits)
      return { value: snapshot.referenceWhiteNits, source: "Mac 系统估算" };
    const last = library.lastReading;
    if (last?.referenceWhiteNits)
      return {
        value: last.referenceWhiteNits,
        source:
          "上次记录（" + new Date(last.capturedAt).toLocaleString("zh-CN", { hour12: false }) + "）",
        historical: true,
      };
    return { value: defaults.referenceWhite, source: "假设值" };
  }
  const multiplier = (value) => Number(value.toFixed(2)) + "×";
  function screenInfo() {
    const info = display.status;
    const snapshot = currentMacSnapshot();
    const label = library.selectionLabel || info.label || (snapshot ? "Mac 内置显示屏" : "当前屏幕");
    const pieces = [label, info.highDynamicRange ? "支持 HDR" : "当前 SDR"];
    const headroom = screenHeadroom();
    if (headroom !== null) pieces.push("可用余量 " + multiplier(headroom));
    const peakNits = info.peakNits ?? snapshot?.peakNits ?? library.selection?.hdrPeakNits;
    if (peakNits) pieces.push("屏幕峰值能力 " + formatNits(peakNits) + " nit");
    let message = pieces.join(" · ") + "。";
    if (snapshot) {
      message +=
        "本机读数采于 " +
        new Date(snapshot.capturedAt).toLocaleString("zh-CN", { hour12: false }) +
        "。";
    } else if (macSnapshot) {
      message +=
        info.isInternal === false
          ? "已停用内置屏读数。"
          : "请将窗口移到内置屏并允许读取屏幕，以使用本机读数。";
    } else if (!info.referenceWhiteNits) {
      message += "浏览器未提供绝对亮度。";
    }
    if (info.permission === "denied") message += "屏幕详情权限已关闭。";
    $("screen-info").textContent = message;
    $("clear-screen").hidden = !macSnapshot;
  }
  function updateEstimate() {
    const reference = referenceWhite();
    const estimate = NightLightRenderer.estimate(
      { ...state, peak: outputPeak(), hdr: renderer.status.active },
      reference.value,
    );
    const model = library.selection;
    const snapshot = currentMacSnapshot();
    const sdrLimit = snapshot?.sdrMaxNits ?? model?.sdrMaxNits;
    const peakLimit = display.status.peakNits ?? snapshot?.peakNits ?? model?.hdrPeakNits;
    const badWhite = state.manualReference && sdrLimit && reference.value > sdrLimit;
    const exceedsPeak = renderer.status.active && peakLimit && estimate.peakNits > peakLimit;
    const conflict = Boolean(badWhite || exceedsPeak);
    $("nit-peak").textContent = conflict ? "—" : formatNits(estimate.peakNits);
    $("nit-mean").textContent = conflict ? "—" : formatNits(estimate.meanNits);
    $("live-nits").textContent = conflict
      ? "发光亮度未知"
      : (reference.historical ? "按上次读数 ≈ " : "≈ ") + formatNits(estimate.peakNits) + " nit";
    $("nit-conflict").hidden = !conflict;
    $("fix-reference").hidden = !state.manualReference;
    if (conflict) {
      const reason = badWhite
        ? "手动参考白 " +
          formatNits(reference.value) +
          " nit 高于" +
          (snapshot?.sdrMaxNits ? "系统报告的 SDR 模式上限 " : "该机型的 SDR 标称上限 ") +
          formatNits(sdrLimit) +
          " nit。"
        : "请求的峰值超过屏幕的 HDR 峰值能力 " + formatNits(peakLimit) + " nit。";
      $("nit-explanation").textContent =
        reason +
        "按当前输入换算的信号峰值为 " +
        formatNits(estimate.peakNits) +
        " nit，平均为 " +
        formatNits(estimate.meanNits) +
        " nit；实际发光亮度未知。";
    }
    const comparison = $("model-scenario");
    comparison.hidden = !model?.sdrMaxNits;
    if (model?.sdrMaxNits) {
      const rated = NightLightRenderer.estimate({ ...state, hdr: false }, model.sdrMaxNits);
      comparison.textContent =
        "规格对照：按额定 SDR 白场 " +
        formatNits(model.sdrMaxNits) +
        " nit 和当前灯色、亮度计算，SDR 最亮处约 " +
        formatNits(rated.peakNits) +
        " nit。此值仅用于额定条件。";
    }
    $("ref-caption").textContent =
      reference.source + " · 参考白 " + formatNits(reference.value) + " nit · 调整";
    if (document.activeElement !== $("reference-white"))
      $("reference-white").value = Number(reference.value.toFixed(2));
    screenInfo();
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
      peak: outputPeak(),
      tint: state.tint,
    });
    setRange("kelvin", state.kelvin, state.kelvin + " K");
    setRange("brightness", state.brightness, state.brightness + "%");
    $("peak").max = maximumPeak();
    $("peak").disabled = maximumPeak() === 1;
    setRange("peak", outputPeak(), multiplier(outputPeak()));
    $("auto-peak").checked = state.autoPeak;
    $("peak-desc").textContent = state.autoPeak
      ? screenHeadroom() === null
        ? "屏幕未报告数值余量，自动使用 2×。拖动滑块可手动调整。"
        : "倍率跟随当前可用余量。拖动滑块可手动调整。"
      : "手动倍率相对于 SDR 参考白，实际输出受屏幕限制。";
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
      if (id === "peak") state.autoPeak = false;
      drawLight();
      save();
    });
  }
  $("auto-peak").addEventListener("change", (event) => {
    if (!event.target.checked) state.peak = outputPeak();
    state.autoPeak = event.target.checked;
    drawLight();
    save();
  });
  function adaptLight() {
    state.brightness = Math.max(fixture().brightness, state.brightness);
    state.hdr = true;
    state.autoPeak = true;
    drawLight();
    save();
  }
  $("adapt-screen").addEventListener("click", async () => {
    const button = $("adapt-screen");
    button.disabled = true;
    try {
      library.refreshDetection();
      if (display.status.canRequest) await display.request();
      adaptLight();
    } finally {
      button.disabled = false;
    }
  });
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
    if (value >= 1 && value <= 10000) {
      state.referenceWhite = value;
      state.manualReference = true;
    }
    event.target.value = state.referenceWhite;
    updateEstimate();
    sessionInfo();
    save();
  });
  function restoreAutoReference() {
    state.manualReference = false;
    drawLight();
    save();
  }
  $("auto-reference").addEventListener("click", restoreAutoReference);
  $("fix-reference").addEventListener("click", restoreAutoReference);
  function importSnapshot(data) {
    const valid = (value, maximum) => Number.isFinite(value) && value > 0 && value <= maximum;
    if (data?.type !== "noctilume-display-v1" || !Number.isFinite(Date.parse(data.capturedAt))) {
      throw new Error("请选择本机读取工具生成的 JSON。");
    }
    const profile = { capturedAt: data.capturedAt };
    for (const key of [
      "referenceWhiteNits",
      "peakNits",
      "sdrMaxNits",
      "availableHeadroom",
      "potentialHeadroom",
    ]) {
      if (valid(data[key], key.endsWith("Nits") ? 10000 : 128)) profile[key] = data[key];
    }
    if (Object.keys(profile).length === 1) throw new Error("文件中没有可用的屏幕亮度读数。");
    if (
      typeof data.modelIdentifier === "string" &&
      /^[A-Za-z][A-Za-z0-9]*\d+,\d+$/.test(data.modelIdentifier)
    ) {
      profile.modelIdentifier = data.modelIdentifier;
    }
    macSnapshot = profile;
    library.importSnapshot(profile);
    const latest = library.lastReading;
    const older =
      profile.modelIdentifier &&
      latest?.modelIdentifier === profile.modelIdentifier &&
      Date.parse(latest.capturedAt) > Date.parse(profile.capturedAt);
    if (older) {
      macSnapshot = null;
      adaptLight();
      $("import-message").textContent = "这份取样较早，已保留并显示该机型较新的本地记录。";
      return;
    }
    adaptLight();
    $("import-message").textContent = state.manualReference
      ? "已载入内置屏读数。参考白仍使用手动值，可点“恢复自动参考白”采用系统读数。"
      : profile.modelIdentifier
        ? "已载入本页，并在机型清单中记录本次取样。"
        : "已载入本页。这份旧读数没有机型标识。";
  }
  $("import-screen").addEventListener("click", () => $("profile-file").click());
  $("profile-file").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      importSnapshot(JSON.parse(await file.text()));
    } catch {
      $("import-message").textContent = "读取失败，请选择 macOS 读取工具生成的 JSON。";
    }
    event.target.value = "";
  });
  $("clear-screen").addEventListener("click", () => {
    macSnapshot = null;
    $("import-message").textContent = "已移除本页读数。已保存的机型记录可在清单中忘记。";
    drawLight();
  });
  function openSnapshotLink() {
    const encoded = new URLSearchParams(location.hash.slice(1)).get("mac");
    if (!encoded) return;
    history.replaceState(null, "", location.pathname + location.search);
    try {
      const bytes = Uint8Array.from(atob(encoded.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
        c.charCodeAt(0),
      );
      importSnapshot(JSON.parse(new TextDecoder().decode(bytes)));
    } catch {
      $("import-message").textContent = "链接中的读数无法识别，请重新导入本机 JSON。";
      document.querySelector(".calibration").open = true;
    }
  }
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
  window.addEventListener("hashchange", openSnapshotLink);
  if (location.hash === "#model-list") $("model-list").open = true;
  window.addEventListener("hashchange", () => {
    if (location.hash === "#model-list") $("model-list").open = true;
  });
  applyTheme();
  openSnapshotLink();
  showFixture();
  timerUI();
  audioUI();
  setSelected("sounds", state.sound);
  setRange("volume", state.volume, state.volume + "%");
  updateClock();
  setInterval(updateClock, 15000);
})();
