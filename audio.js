(() => {
  "use strict";

  const fadeIn = 0.48;
  const fadeOut = 0.32;
  let session = null;
  let current = null;
  let volume = 0.35;
  let request = 0;
  let idleTimer;

  // 缓存当前会话的立体声素材，关闭声音后随音频上下文一起释放。
  function texture(engine, kind) {
    if (engine.buffers.has(kind)) return engine.buffers.get(kind);
    const rate = engine.ctx.sampleRate;
    const length = Math.ceil(rate * (kind === "drops" || kind === "crackle" ? 13.7 : 5.3));
    const buffer = engine.ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const samples = buffer.getChannelData(ch);
      if (kind === "white") {
        for (let i = 0; i < length; i++) samples[i] = Math.random() * 2 - 1;
      } else if (kind === "brown") {
        const leak = Math.exp((-2 * Math.PI * 28) / rate);
        const step = Math.sqrt(1 - leak * leak) * 0.82;
        let last = 0;
        for (let i = 0; i < length; i++) {
          last = leak * last + step * (Math.random() * 2 - 1);
          samples[i] = last;
        }
        const delta = samples[length - 1] - samples[0];
        const bridge = Math.min(length, Math.round(rate * 0.025));
        for (let i = 0; i < bridge; i++) samples[i] += delta * (1 - i / bridge) ** 2;
      } else {
        const rain = kind === "drops";
        let start = 0;
        while (start < length) {
          const duration = (rain ? 0.033 : 0.009) * (0.6 + Math.random());
          const count = Math.round(rate * duration);
          const frequency = (rain ? 1100 : 380) * (0.65 + Math.random());
          const amplitude = 0.16 + Math.random() ** 2 * 0.68;
          for (let j = 0; j < count && start + j < length; j++) {
            const t = j / rate;
            const envelope = amplitude * Math.min(1, t / 0.0015) * Math.exp((-7 * j) / count);
            const noise = Math.random() * 2 - 1;
            const drop = Math.sin(2 * Math.PI * frequency * t + 3200 * t * t);
            samples[start + j] += envelope * (rain ? 0.34 * noise + 0.66 * drop : noise);
          }
          start += Math.round(rate * (rain ? 0.045 : 0.12) * (0.2 + 4 * Math.random() ** 2));
        }
      }
    }
    engine.buffers.set(kind, buffer);
    return buffer;
  }

  function makeVoice(engine, name) {
    const { ctx } = engine;
    const output = ctx.createGain();
    output.gain.value = 0;
    output.connect(engine.master);
    const nodes = [output];
    const sources = [];

    function filter(type, hz, target) {
      const node = ctx.createBiquadFilter();
      node.type = type;
      node.frequency.value = hz;
      node.Q.value = 0.7;
      node.connect(target);
      nodes.push(node);
      return node;
    }

    function level(gain, target = output) {
      const node = ctx.createGain();
      node.gain.value = gain;
      node.connect(target);
      nodes.push(node);
      return node;
    }

    function layer(kind, target) {
      const source = ctx.createBufferSource();
      source.buffer = texture(engine, kind);
      source.loop = true;
      source.connect(target);
      source.start(0, Math.random() * source.buffer.duration);
      sources.push(source);
    }

    function modulate(hz, depth, target) {
      const osc = ctx.createOscillator();
      osc.frequency.value = hz;
      osc.connect(level(depth, target));
      osc.start();
      sources.push(osc);
    }

    if (name === "ocean") {
      const surf = level(0.35);
      const cutoff = filter("lowpass", 1250, surf);
      layer("white", cutoff);
      layer("brown", level(0.23));
      modulate(0.103, 0.24, surf.gain);
      modulate(0.067, 0.085, surf.gain);
      modulate(0.103, 780, cutoff.frequency);
    } else if (name === "rain") {
      const patter = level(0.42);
      layer("white", filter("highpass", 540, filter("lowpass", 4600, patter)));
      layer("drops", level(0.21));
      modulate(0.075, 0.045, patter.gain);
    } else if (name === "fire") {
      const embers = level(0.27);
      layer("brown", filter("highpass", 65, embers));
      layer("white", filter("bandpass", 890, level(0.11)));
      layer("crackle", filter("lowpass", 5300, level(0.52)));
      modulate(0.36, 0.044, embers.gain);
    } else {
      layer("brown", filter("highpass", 26, level(0.66)));
    }

    const started = ctx.currentTime;
    output.gain.setValueAtTime(0, started);
    output.gain.linearRampToValueAtTime(1, started + fadeIn);
    return {
      name,
      retire() {
        const now = ctx.currentTime;
        output.gain.cancelScheduledValues(now);
        output.gain.setValueAtTime(Math.min(1, (now - started) / fadeIn), now);
        output.gain.linearRampToValueAtTime(0, now + fadeOut);
        sources[0].onended = () => {
          for (const node of [...sources, ...nodes]) node.disconnect();
        };
        for (const source of sources) source.stop(now + fadeOut + 0.015);
      },
    };
  }

  function makeSession() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) throw new Error("当前浏览器不支持环境声音。");
    const ctx = new Audio();
    const master = ctx.createGain();
    master.gain.value = volume ** 1.6 * 0.82;
    master.connect(ctx.destination);
    return { ctx, master, buffers: new Map() };
  }

  function setVolume(next) {
    volume = Math.min(1, Math.max(0, Number(next)));
    if (session)
      session.master.gain.setTargetAtTime(volume ** 1.6 * 0.82, session.ctx.currentTime, 0.045);
  }

  function closeSession() {
    if (!session) return;
    const { ctx } = session;
    current = null;
    session = null;
    if (ctx.state !== "closed") ctx.close().catch(() => {});
  }

  function stop() {
    request++;
    if (current) current.retire();
    current = null;
    clearTimeout(idleTimer);
    if (session) idleTimer = setTimeout(closeSession, (fadeOut + 0.08) * 1000);
  }

  async function play(scene, nextVolume = volume) {
    setVolume(nextVolume);
    if (scene === "none") return stop();
    if (!["rain", "ocean", "fire", "brown"].includes(scene)) throw new Error("没有此声音场景。");
    clearTimeout(idleTimer);
    const ticket = ++request;
    const engine = session || (session = makeSession());
    try {
      if (engine.ctx.state !== "running") await engine.ctx.resume();
    } catch (error) {
      if (request !== ticket) return;
      stop();
      throw error;
    }
    if (request !== ticket || current?.name === scene) return;
    const next = makeVoice(engine, scene);
    if (current) current.retire();
    current = next;
  }

  window.addEventListener("pagehide", () => {
    request++;
    clearTimeout(idleTimer);
    closeSession();
  });
  window.NightAudio = Object.freeze({ play, stop, setVolume });
})();
