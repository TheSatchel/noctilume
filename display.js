(() => {
  "use strict";

  const positive = (value) => (Number.isFinite(value) && value > 0 ? value : null);

  class NightDisplayInfo {
    constructor(onChange = () => {}) {
      this.onChange = onChange;
      this.media = window.matchMedia("(dynamic-range: high)");
      this.available = typeof window.getScreenDetails === "function" && window.isSecureContext;
      this.permission = this.available ? "prompt" : "unavailable";
      this.details = null;
      this.current = null;
      this.status = this.read();
      this.refresh = () => {
        const next = this.read();
        if (Object.keys(next).some((key) => next[key] !== this.status[key])) {
          this.status = next;
          this.onChange(next);
        }
      };
      this.switchScreen = () => {
        this.current?.removeEventListener("change", this.refresh);
        this.current?.removeEventListener("hdrheadroomchange", this.refresh);
        this.current = this.details?.currentScreen || null;
        this.current?.addEventListener("change", this.refresh);
        this.current?.addEventListener("hdrheadroomchange", this.refresh);
        this.refresh();
      };
      this.permissionChanged = () => {
        this.permission = this.permissionStatus.state;
        if (this.permission === "granted") {
          this.refresh();
          this.request();
        } else {
          this.attach(null);
        }
      };
      this.media.addEventListener("change", this.refresh);
      window.screen.addEventListener?.("change", this.refresh);
      window.addEventListener("pageshow", this.refresh);
      this.observePermission();
    }

    read() {
      const screen = this.current || window.screen;
      // ColorWeb-CG 草案的两个字段明确定义为 cd/m²。只有浏览器给出有效值时才采用。
      const colorInfo = screen.colorInfo || window.screen.colorInfo;
      const referenceWhiteNits = positive(colorInfo?.referenceWhiteLuminance);
      const peakNits = positive(colorInfo?.colorVolume?.maximumLuminance);
      let headroom = null;
      if (Number.isFinite(screen.hdrHeadroom) && screen.hdrHeadroom >= 0) {
        // ScreenDetailed.hdrHeadroom 为 log₂(峰值 / 参考白)，0 档是 1 倍。
        headroom = positive(2 ** screen.hdrHeadroom);
      } else if (
        Number.isFinite(screen.highDynamicRangeHeadroom) &&
        screen.highDynamicRangeHeadroom >= 1
      ) {
        // Chromium 早期 CanvasHDR 原型传回线性倍率。
        headroom = screen.highDynamicRangeHeadroom;
      } else if (referenceWhiteNits && peakNits && peakNits >= referenceWhiteNits) {
        headroom = peakNits / referenceWhiteNits;
      }
      const ratio = screen.devicePixelRatio || window.devicePixelRatio || 1;
      return {
        pixelWidthApprox: Math.round(screen.width * ratio),
        pixelHeightApprox: Math.round(screen.height * ratio),
        highDynamicRange: this.media.matches,
        headroom,
        referenceWhiteNits,
        peakNits,
        isInternal: typeof this.current?.isInternal === "boolean" ? this.current.isInternal : null,
        isExtended: typeof window.screen.isExtended === "boolean" ? window.screen.isExtended : null,
        label: screen.label || "",
        permission: this.permission,
        canRequest: Boolean(this.available && this.permission !== "denied"),
        source:
          referenceWhiteNits || peakNits
            ? "screen-color-info"
            : this.current
              ? "screen-details"
              : "media-query",
      };
    }

    async observePermission() {
      if (!this.available || !navigator.permissions) return;
      try {
        const status = await navigator.permissions.query({ name: "window-management" });
        if (this.destroyed) return;
        this.permissionStatus = status;
        status.addEventListener("change", this.permissionChanged);
        this.permissionChanged();
      } catch {
        // 部分浏览器仅支持在用户点击后调用 getScreenDetails()。
      }
    }

    attach(details) {
      this.details?.removeEventListener("currentscreenchange", this.switchScreen);
      this.details?.removeEventListener("screenschange", this.switchScreen);
      this.details = details;
      this.details?.addEventListener("currentscreenchange", this.switchScreen);
      this.details?.addEventListener("screenschange", this.switchScreen);
      this.switchScreen();
    }

    async request() {
      if (this.destroyed || !this.available) return this.status;
      if (!this.pending) {
        this.pending = this.fetchDetails().finally(() => {
          this.pending = null;
        });
      }
      return this.pending;
    }

    async fetchDetails() {
      try {
        const details = await window.getScreenDetails();
        if (!this.destroyed && this.permissionStatus?.state !== "denied") {
          this.permission = "granted";
          this.attach(details);
        }
      } catch (error) {
        if (!this.destroyed) {
          const denied = error.name === "NotAllowedError" || error.name === "SecurityError";
          this.permission = denied
            ? this.permissionStatus?.state === "prompt"
              ? "prompt"
              : "denied"
            : "error";
          this.attach(null);
        }
      }
      return this.status;
    }

    destroy() {
      this.destroyed = true;
      this.media.removeEventListener("change", this.refresh);
      window.screen.removeEventListener?.("change", this.refresh);
      window.removeEventListener("pageshow", this.refresh);
      this.permissionStatus?.removeEventListener("change", this.permissionChanged);
      this.onChange = () => {};
      this.attach(null);
    }
  }

  window.NightDisplayInfo = NightDisplayInfo;
})();
