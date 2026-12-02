(() => {
  "use strict";

  const limit = (value, lower, upper) => Math.max(lower, Math.min(value, upper));
  const decode = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  const encode = (value) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

  // 色温只描述近似屏幕颜色，实际发光颜色取决于显示器和系统色彩设置。
  const temperatureStops = [
    [1000, 255, 68, 0],
    [1500, 255, 108, 0],
    [2000, 255, 137, 18],
    [2500, 255, 161, 72],
    [3000, 255, 180, 107],
    [3500, 255, 196, 137],
    [4000, 255, 209, 163],
    [4500, 255, 220, 185],
    [5000, 255, 230, 206],
    [5500, 255, 239, 225],
    [6000, 255, 247, 241],
    [6500, 255, 255, 255],
    [7500, 231, 238, 255],
    [10000, 201, 219, 255],
  ];

  function lightColor(kelvin, tint) {
    if (tint) return [1, 3, 5].map((start) => decode(parseInt(tint.slice(start, start + 2), 16) / 255));
    const temperature = limit(kelvin, 1000, 10000);
    const index = Math.max(
      1,
      temperatureStops.findIndex((stop) => stop[0] >= temperature),
    );
    const lower = temperatureStops[index - 1];
    const upper = temperatureStops[index];
    const fraction = (temperature - lower[0]) / (upper[0] - lower[0]);
    return [1, 2, 3].map((channel) => {
      const value = (lower[channel] + fraction * (upper[channel] - lower[channel])) / 255;
      return decode(value);
    });
  }

  const width = 192;
  const height = 128;
  const levels = 1024;
  const profiles = new Map();
  const defaults = { kelvin: 2400, brightness: 72, hdr: true, peak: 2, tint: null, fixture: "bedside" };
  const gaussian = (dx, dy) => Math.exp(-(dx * dx + dy * dy));
  const fixtures = {
    bedside: () => 1,
    desk: (x, y) => 0.075 + 0.925 * gaussian((x - 0.55) / 0.36, (y - 0.69) / 0.31),
    floor: (x, y) => 0.045 + 0.955 * gaussian((x - 0.5) / (0.19 + (1 - y) * 0.4), (y - 0.22) / 0.49),
    candle: (x, y) =>
      0.012 +
      0.7 * gaussian((x - 0.5) / 0.13, (y - 0.54) / 0.21) +
      0.288 * gaussian((x - 0.5) / 0.34, (y - 0.54) / 0.43),
    camp: (x, y) => 0.15 + 0.85 * gaussian((x - 0.5) / 0.53, (y - 0.5) / 0.6),
    ambient: (x, y) => 0.04 + 0.96 * gaussian((x - 0.03) / 0.61, (y - 0.6) / 1.05),
  };

  // SDR 和 HDR 使用同一份光形；宽缓渐变只需小纹理，切换灯具时才计算。
  function fixtureProfile(name) {
    if (!profiles.has(name)) {
      const profile = new Uint16Array(width * height);
      const sample = fixtures[name] || fixtures.bedside;
      let maxLevel = 0;
      let sum = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const level = Math.round((levels - 1) * sample(x / (width - 1), y / (height - 1)));
          profile[y * width + x] = level;
          maxLevel = Math.max(maxLevel, level);
          sum += level;
        }
      }
      profiles.set(name, {
        values: profile,
        max: maxLevel / (levels - 1),
        mean: sum / profile.length / (levels - 1),
      });
    }
    return profiles.get(name);
  }

  // 将非负、有限的通道值转换成 rgba16float 纹理需要的二进制半精度浮点数。
  function toHalf(value) {
    if (value < 2 ** -14) return Math.round(value * 2 ** 24);
    const exponent = Math.floor(Math.log2(value));
    return (exponent + 15) * 1024 + Math.round((value / 2 ** exponent - 1) * 1024);
  }

  function intensityFor(settings, extended) {
    return decode(limit(settings.brightness / 100, 0, 1)) * (extended ? limit(settings.peak, 1, 32) : 1);
  }

  function fillFrame(target, settings, extended) {
    const profile = fixtureProfile(settings.fixture).values;
    const color = lightColor(settings.kelvin, settings.tint);
    const intensity = intensityFor(settings, extended);
    const palette = extended ? new Uint16Array(levels * 3) : new Uint8Array(levels * 3);
    for (let level = 0; level < levels; level++) {
      const strength = (intensity * level) / (levels - 1);
      for (let channel = 0; channel < 3; channel++) {
        const value = encode(color[channel] * strength);
        palette[level * 3 + channel] = extended ? toHalf(value) : Math.round(value * 255);
      }
    }
    const opaque = extended ? 0x3c00 : 255;
    for (let pixel = 0; pixel < profile.length; pixel++) {
      const source = profile[pixel] * 3;
      const dest = pixel * 4;
      target[dest] = palette[source];
      target[dest + 1] = palette[source + 1];
      target[dest + 2] = palette[source + 2];
      target[dest + 3] = opaque;
    }
  }

  function makeCanvas() {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText =
      "display:none;width:100%;height:100%;pointer-events:none;dynamic-range-limit:no-limit";
    return canvas;
  }

  class NightLightRenderer {
    // 输入当前实际输出模式和 SDR 参考白亮度。结果是请求信号的估算值，屏幕可能另做色调映射。
    static estimate(settings, referenceWhite) {
      const output = { ...defaults, ...settings };
      const [red, green, blue] = lightColor(output.kelvin, output.tint);
      const relativeY = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      const luminance = referenceWhite * relativeY * intensityFor(output, output.hdr);
      const profile = fixtureProfile(output.fixture);
      return { peakNits: luminance * profile.max, meanNits: luminance * profile.mean };
    }

    static preview(kelvin = 2700, brightness = 100, tint = null) {
      const strength = decode(limit(brightness / 100, 0, 1));
      const channels = lightColor(kelvin, tint).map((value) =>
        Math.round(encode(value * strength) * 255),
      );
      return `rgb(${channels.join(", ")})`;
    }

    constructor(container, onStatus = () => {}) {
      this.container = container;
      this.onStatus = onStatus;
      this.settings = { ...defaults };
      this.status = { supported: false, active: false, mode: "sdr" };
      this.display = window.matchMedia("(dynamic-range: high)");
      this.canvas = makeCanvas();
      this.sdrCanvas = makeCanvas();
      this.sdrContext = this.sdrCanvas.getContext("2d", { alpha: false });
      this.sdrFrame = this.sdrContext?.createImageData(width, height);
      this.hdrFrame = new Uint16Array(width * height * 4);
      container.append(this.sdrCanvas, this.canvas);
      this.displayChanged = () => {
        this.draw();
        this.prepare();
      };
      this.display.addEventListener("change", this.displayChanged);
      window.addEventListener("pageshow", this.displayChanged);
      this.draw();
      this.prepare();
    }

    async prepare() {
      if (this.destroyed || this.pending || this.device || !this.display.matches || !navigator.gpu)
        return;
      this.pending = true;
      let device;
      try {
        const adapter = await navigator.gpu.requestAdapter({ powerPreference: "low-power" });
        if (!adapter || this.destroyed) return;
        device = await adapter.requestDevice();
        if (this.destroyed) return;
        const context = this.canvas.getContext("webgpu");
        if (!context) return;
        // 旧浏览器可能静默忽略 WebIDL 字典里的新字段。
        let readToneMapping = false;
        device.pushErrorScope("validation");
        context.configure({
          device,
          format: "rgba16float",
          colorSpace: "srgb",
          alphaMode: "opaque",
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST,
          get toneMapping() {
            readToneMapping = true;
            return { mode: "extended" };
          },
        });
        const error = await device.popErrorScope();
        const extended = context.getConfiguration
          ? context.getConfiguration()?.toneMapping?.mode === "extended"
          : readToneMapping;
        if (error || !extended || this.destroyed) {
          context.unconfigure();
          return;
        }
        this.context = context;
        this.device = device;
        device.lost.then(() => {
          if (this.device === device) {
            this.release();
            this.draw();
          }
        });
        device.addEventListener("uncapturederror", () => {
          if (this.device === device) {
            this.release();
            this.draw();
          }
        });
        this.draw();
      } catch {
        // 浏览器、驱动或 GPU 拒绝配置时沿用容器的 SDR 灯光。
      } finally {
        if (device && device !== this.device) device.destroy();
        this.pending = false;
      }
    }

    set(settings) {
      if (Object.keys(settings).every((key) => settings[key] === this.settings[key])) return;
      const retry = settings.hdr && !this.settings.hdr;
      Object.assign(this.settings, settings);
      this.draw();
      if (retry) this.prepare();
    }

    draw() {
      if (this.destroyed) return;
      const { kelvin, brightness, hdr, fixture, tint } = this.settings;
      this.container.style.backgroundColor = NightLightRenderer.preview(kelvin, brightness, tint);
      if (this.device && this.display.matches && hdr) {
        try {
          fillFrame(this.hdrFrame, this.settings, true);
          this.device.queue.writeTexture(
            { texture: this.context.getCurrentTexture() },
            this.hdrFrame,
            { bytesPerRow: width * 8 },
            [width, height],
          );
        } catch {
          this.release();
        }
      }
      const supported = Boolean(this.device && this.display.matches);
      const active = supported && Boolean(hdr);
      const paintProfile = !active && this.sdrContext && fixture !== "bedside";
      if (paintProfile) {
        fillFrame(this.sdrFrame.data, this.settings, false);
        this.sdrContext.putImageData(this.sdrFrame, 0, 0);
      }
      this.sdrCanvas.style.display = paintProfile ? "block" : "none";
      this.canvas.style.display = active ? "block" : "none";
      if (supported !== this.status.supported || active !== this.status.active) {
        this.status = { supported, active, mode: active ? "hdr" : "sdr" };
        this.onStatus(this.status);
      }
    }

    release() {
      const device = this.device;
      this.device = null;
      this.context?.unconfigure();
      this.context = null;
      device?.destroy();
    }

    destroy() {
      this.destroyed = true;
      this.display.removeEventListener("change", this.displayChanged);
      window.removeEventListener("pageshow", this.displayChanged);
      this.release();
      this.canvas.remove();
      this.sdrCanvas.remove();
    }
  }

  window.NightLightRenderer = NightLightRenderer;
})();
