(() => {
  "use strict";

  const namespace = "noctilume.display-library.v1.";
  const choiceKey = namespace + "choice";
  const recordPrefix = namespace + "record.";
  const catalog = () => window.NightDisplayModels || [];
  const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
  const localTime = new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const readings = [
    ["referenceWhiteNits", "SDR 参考白", " nit"],
    ["availableHeadroom", "当时可用 HDR 余量", "×"],
    ["potentialHeadroom", "潜在 HDR 余量", "×"],
    ["peakNits", "系统报告的 HDR 峰值能力", " nit"],
    ["sdrMaxNits", "当时显示模式的 SDR 上限", " nit"],
  ];

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function pixels(status) {
    return [
      status.pixelWidthApprox || Math.round(window.screen.width * window.devicePixelRatio),
      status.pixelHeightApprox || Math.round(window.screen.height * window.devicePixelRatio),
    ];
  }

  function platform() {
    const reported = navigator.userAgentData?.platform || navigator.platform || "";
    if (/win/i.test(reported)) return "windows";
    if (/mac/i.test(reported) && navigator.maxTouchPoints < 2) return "macos";
    return "";
  }

  function catalogModel(identifier) {
    return catalog().find((model) => model.modelIds?.includes(identifier));
  }

  function recordModel(identifier) {
    return catalogModel(identifier) || { id: identifier, name: identifier, kind: "internal" };
  }

  function stored(key) {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  }

  function persist(key, data) {
    try {
      if (data === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(data));
    } catch {}
  }

  function storedRecords() {
    const records = new Map();
    try {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(recordPrefix)) continue;
        const record = stored(key);
        if (record) records.set(record.modelIdentifier, record);
      }
    } catch {}
    return records;
  }

  class NightModelLibrary {
    constructor(container, onChange = () => {}) {
      this.onChange = onChange;
      this.choice = stored(choiceKey);
      this.records = storedRecords();
      this.screen = { isInternal: null, isExtended: window.screen.isExtended ?? null, label: "" };
      this.select = element("select");
      this.select.id = "display-model-select";
      const label = element("label", "屏幕机型");
      label.htmlFor = this.select.id;
      this.match = element("p", "", "hint model-match");
      this.specs = element("div", undefined, "model-specs");
      this.history = element("div", undefined, "model-history");
      container.append(label, this.select, this.match, this.specs, this.history);
      this.select.addEventListener("change", () => {
        const key = this.select.value;
        this.choice = key ? this.bind(key, "manual") : null;
        persist(choiceKey, this.choice);
        this.render();
        this.onChange();
      });
      window.addEventListener("storage", (event) => {
        if (event.storageArea !== localStorage) return;
        if (event.key !== null && !event.key.startsWith(recordPrefix)) return;
        const records = storedRecords();
        const removed = [...this.records.keys()].filter((id) => !records.has(id));
        this.records = records;
        if (this.choice?.key.startsWith("record:") && !this.pickedModel()) this.choice = null;
        this.render();
        if (removed.length) {
          for (const id of removed) this.onChange({ forgottenModelIdentifier: id });
        } else this.onChange();
      });
      this.render();
    }

    bind(key, origin) {
      return {
        key,
        origin,
        pixels: pixels(this.screen).join("×"),
        externalLabel: this.screen.isInternal === false ? this.screen.label : "",
      };
    }

    pickedModel() {
      if (!this.choice) return null;
      const key = this.choice.key;
      if (key.startsWith("record:")) {
        const identifier = key.slice(7);
        return this.records.has(identifier) ? recordModel(identifier) : null;
      }
      return catalog().find((model) => model.id === key) || null;
    }

    sameScreenKind(model) {
      return this.screen.isInternal === null
        ? this.screen.isExtended !== true
        : (model.kind === "internal") === this.screen.isInternal;
    }

    get selection() {
      const model = this.pickedModel();
      if (!model || !this.sameScreenKind(model)) return null;
      if (
        this.screen.isInternal === false &&
        this.choice.externalLabel &&
        this.screen.label !== this.choice.externalLabel
      )
        return null;
      if (
        this.screen.isInternal === null &&
        (this.choice.externalLabel || this.choice.pixels !== pixels(this.screen).join("×"))
      )
        return null;
      return model;
    }

    recordForChoice() {
      if (!this.choice) return null;
      if (this.choice.key.startsWith("record:"))
        return this.records.get(this.choice.key.slice(7)) || null;
      const identifiers = this.pickedModel()?.modelIds || [];
      const matches = identifiers.map((id) => this.records.get(id)).filter(Boolean);
      return matches.length === 1 ? matches[0] : null;
    }

    get lastReading() {
      return this.selection ? this.recordForChoice() : null;
    }

    updateScreen(status) {
      const signature = [status.isInternal, status.isExtended, status.label, ...pixels(status)].join(
        "|",
      );
      if (signature === this.screenSignature) return;
      this.screenSignature = signature;
      this.screen = status;
      this.render();
    }

    importSnapshot(profile) {
      const identifier = profile.modelIdentifier;
      // 旧快照没有型号标识，只能供本次照明使用。
      if (typeof identifier !== "string" || !/^[A-Za-z][A-Za-z0-9]{1,30}\d+,\d+$/.test(identifier))
        return;
      const keyForRecord = recordPrefix + identifier;
      const previous = stored(keyForRecord) || this.records.get(identifier);
      if (previous) this.records.set(identifier, previous);
      const newer = !previous || Date.parse(profile.capturedAt) > Date.parse(previous.capturedAt);
      if (newer) {
        const record = { modelIdentifier: identifier, capturedAt: profile.capturedAt };
        for (const [field] of readings) {
          if (Number.isFinite(profile[field]) && profile[field] > 0) record[field] = profile[field];
        }
        this.records.set(identifier, record);
        persist(keyForRecord, record);
      }
      const key = "record:" + identifier;
      const exact = catalogModel(identifier);
      const activate =
        exact && platform() === "macos" && this.sameScreenKind(exact) && this.choice?.key !== key;
      if (activate) {
        this.choice = this.bind(key, "snapshot");
        persist(choiceKey, this.choice);
      }
      if (activate || newer) {
        this.render();
        this.onChange();
      }
    }

    suggestedModels() {
      const [width, height] = pixels(this.screen);
      const os = platform();
      return catalog().filter((model) => {
        if (this.screen.isInternal !== null && (model.kind === "internal") !== this.screen.isInternal)
          return false;
        if (model.kind === "internal" && (model.platform || "macos") !== os) return false;
        return model.width === width && model.height === height;
      });
    }

    render() {
      const suggested = this.suggestedModels();
      const options = [new Option("不使用机型记录", "")];
      function group(name, items) {
        if (!items.length) return;
        const list = element("optgroup");
        list.label = name;
        for (const [label, value] of items) list.append(new Option(label, value));
        options.push(list);
      }
      group(
        "本机记录",
        [...this.records.keys()].map((identifier) => {
          const model = catalogModel(identifier);
          return [model ? model.name + " · " + identifier : identifier, "record:" + identifier];
        }),
      );
      group(
        "分辨率相符的候选",
        suggested.map((model) => [model.name, model.id]),
      );
      group(
        "机型规格",
        catalog()
          .filter((model) => !suggested.includes(model))
          .map((model) => [model.name, model.id]),
      );
      this.select.replaceChildren(...options);
      this.select.value = this.choice?.key || "";
      const model = this.pickedModel();
      if (model && !this.selection) {
        this.match.textContent =
          "正在查看机型资料。当前屏幕与选择不匹配或尚未识别，亮度估算未采用该记录。";
      } else if (this.choice?.origin === "snapshot") {
        this.match.textContent = "本机读数中的型号标识与机型清单一致。";
      } else if (model) {
        this.match.textContent = "已手动选择当前屏幕的机型。";
      } else {
        this.match.textContent = suggested.length
          ? "按分辨率找到 " + suggested.length + " 个候选，请确认你的型号。"
          : "可手动选择机型查看原厂规格。";
      }
      this.specs.replaceChildren();
      this.history.replaceChildren();
      if (model?.source) this.renderSpecs(model);
      const record = this.recordForChoice();
      if (record) this.renderRecord(record);
    }

    renderSpecs(model) {
      const list = element("dl");
      for (const [label, value] of [
        ["原生分辨率", model.width + " × " + model.height],
        ["SDR 标称亮度", model.sdrMaxNits && number.format(model.sdrMaxNits) + " nit"],
        ["HDR 峰值", model.hdrPeakNits && number.format(model.hdrPeakNits) + " nit"],
        ["HDR 全屏持续亮度", model.hdrSustainedNits && number.format(model.hdrSustainedNits) + " nit"],
      ]) {
        if (value) list.append(element("dt", label), element("dd", value));
      }
      this.specs.append(list);
      for (const note of [model.sdrNote, model.note].filter(Boolean))
        this.specs.append(element("p", note, "hint"));
      const link = element("a", "查看原厂规格 ↗");
      link.href = model.source;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      this.specs.append(link);
    }

    renderRecord(record) {
      this.history.append(
        element("strong", "上次本机读数"),
        element(
          "p",
          localTime.format(new Date(record.capturedAt)) + " · " + record.modelIdentifier,
          "hint",
        ),
      );
      const list = element("dl");
      for (const [field, label, suffix] of readings) {
        if (record[field])
          list.append(element("dt", label), element("dd", number.format(record[field]) + suffix));
      }
      const forget = element("button", "忘记本机记录", "text-button");
      forget.type = "button";
      forget.addEventListener("click", () => {
        this.records.delete(record.modelIdentifier);
        persist(recordPrefix + record.modelIdentifier, null);
        if (this.choice.key.startsWith("record:")) this.choice = null;
        if (stored(choiceKey)?.key === "record:" + record.modelIdentifier) persist(choiceKey, null);
        this.render();
        this.onChange({ forgottenModelIdentifier: record.modelIdentifier });
      });
      this.history.append(list, forget);
    }
  }
  window.NightModelLibrary = NightModelLibrary;
})();
