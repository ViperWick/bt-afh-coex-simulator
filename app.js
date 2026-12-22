(() => {
  "use strict";

  const BINS = 401;
  const F_START = 2400;
  const F_STOP = 2500;
  const SPAN = F_STOP - F_START;
  const DF = SPAN / (BINS - 1);
  const Y_MIN = -102;
  const Y_MAX = -20;
  const NOISE = -94;
  const AVG_PEAK = -46;
  const MAX_PEAK = -32;
  const AVG_TARGET_N = 50;
  const BT_LO = 2402;
  const BT_HI = 2480;
  const BT_N = 79;
  const GUARD_MHZ = 1;
  const EDGE_MHZ = 2.2;

  const AP_20 = { 1: 2412, 6: 2437, 11: 2462 };
  const AP_40 = { 1: 2422, 6: 2447, 11: 2452 };

  const state = {
    apCh: 6,
    bw: 20,
    traceMode: "average",
    afhOn: true,
    showApRef: true,
    showHops: false,
    paused: false,
    avgN: AVG_TARGET_N,
    hopN: 0,
  };

  const avgTrace = new Float32Array(BINS);
  const maxTrace = new Float32Array(BINS);
  const hopTrace = new Float32Array(BINS);
  const work = new Float32Array(BINS);

  const els = {
    spectrum: document.getElementById("spectrum"),
    waterfall: document.getElementById("waterfall"),
    afhBar: document.getElementById("afhBar"),
    afhTip: document.getElementById("afhTip"),
    kpiAp: document.getElementById("kpiAp"),
    kpiApSub: document.getElementById("kpiApSub"),
    kpiAvoid: document.getElementById("kpiAvoid"),
    kpiAvoidSub: document.getElementById("kpiAvoidSub"),
    kpiNotch: document.getElementById("kpiNotch"),
    kpiNotchSub: document.getElementById("kpiNotchSub"),
    kpiBand: document.getElementById("kpiBand"),
    resetBtn: document.getElementById("resetBtn"),
    pauseBtn: document.getElementById("pauseBtn"),
    apReadout: document.getElementById("apReadout"),
    apLinkLed: document.getElementById("apLinkLed"),
    miniTrace: document.getElementById("miniTrace"),
    fwGroup: document.getElementById("fwGroup"),
    fwLabel: document.getElementById("fwLabel"),
  };

  const ctx = els.spectrum.getContext("2d");
  const wctx = els.waterfall.getContext("2d");

  const layout = {
    l: 58,
    r: 18,
    t: 36,
    b: 28,
  };

  let hopNow = 12;
  let wfReady = false;
  let lastTs = 0;

  function randn() {
    let u = 0;
    let v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function freqOf(i) {
    return F_START + i * DF;
  }

  function apOccupied() {
    if (state.apCh == null) return null;
    if (state.bw === 40) {
      const c = AP_40[state.apCh];
      return { center: c, low: c - 20, high: c + 20, bw: 40 };
    }
    const c = AP_20[state.apCh];
    return { center: c, low: c - 10, high: c + 10, bw: 20 };
  }

  function notchWindow() {
    const occ = apOccupied();
    if (!occ || !state.afhOn) return null;
    return {
      low: occ.low - GUARD_MHZ,
      high: occ.high + GUARD_MHZ,
      center: occ.center,
      occ,
    };
  }

  function avoidGain(f, win) {
    if (!win) return 1;
    if (f >= win.low && f <= win.high) return 0;
    if (f > win.low - EDGE_MHZ && f < win.low) {
      const x = (win.low - f) / EDGE_MHZ;
      return 0.5 - 0.5 * Math.cos(Math.PI * x);
    }
    if (f < win.high + EDGE_MHZ && f > win.high) {
      const x = (f - win.high) / EDGE_MHZ;
      return 0.5 - 0.5 * Math.cos(Math.PI * x);
    }
    return 1;
  }

  function btEnvelope(f) {
    if (f < BT_LO - 1.2 || f > BT_HI + 1.2) return 0;
    if (f < BT_LO) {
      const x = (f - (BT_LO - 1.2)) / 1.2;
      return x * x;
    }
    if (f > BT_HI) {
      const x = ((BT_HI + 1.2) - f) / 1.2;
      return x * x;
    }
    return 1;
  }

  function isAvoidedCh(n) {
    const win = notchWindow();
    if (!win) return false;
    const f = BT_LO + n;
    return f >= win.low && f <= win.high;
  }

  function availableChannels() {
    const out = [];
    for (let n = 0; n < BT_N; n++) if (!isAvoidedCh(n)) out.push(n);
    return out;
  }

  function fillNoise(arr) {
    for (let i = 0; i < BINS; i++) arr[i] = NOISE + randn() * 0.55;
  }

  function averageSample(arr) {
    const win = notchWindow();
    for (let i = 0; i < BINS; i++) {
      const f = freqOf(i);
      const env = btEnvelope(f);
      const g = avoidGain(f, win);
      const peak = AVG_PEAK + Math.sin((f - 2402) * 0.31) * 0.35;
      const signal = NOISE + (peak - NOISE) * env * g;
      arr[i] = signal + randn() * (g > 0.15 && env > 0.3 ? 0.55 : 0.28);
    }
  }

  function seedAverage() {
    averageSample(avgTrace);
    for (let n = 0; n < AVG_TARGET_N; n++) {
      averageSample(work);
      const k = n + 2;
      for (let i = 0; i < BINS; i++) {
        avgTrace[i] += (work[i] - avgTrace[i]) / k;
      }
    }
    state.avgN = AVG_TARGET_N;
  }

  function resetMaxHold() {
    for (let i = 0; i < BINS; i++) maxTrace[i] = NOISE + Math.abs(randn()) * 0.05;
  }

  function addHop(arr, ch, peak) {
    const f0 = BT_LO + ch;
    const i0 = Math.max(0, Math.floor((f0 - 1.05 - F_START) / DF));
    const i1 = Math.min(BINS - 1, Math.ceil((f0 + 1.05 - F_START) / DF));
    for (let i = i0; i <= i1; i++) {
      const df = Math.abs(freqOf(i) - f0);
      let g = 0;
      if (df <= 0.48) g = 1;
      else if (df < 1.02) g = 0.5 + 0.5 * Math.cos(Math.PI * (df - 0.48) / 0.54);
      if (g <= 0) continue;
      const dbm = NOISE + (peak - NOISE) * g;
      if (dbm > arr[i]) arr[i] = dbm;
    }
  }

  function decayHops() {
    for (let i = 0; i < BINS; i++) {
      hopTrace[i] = hopTrace[i] * 0.72 + NOISE * 0.28;
    }
  }

  function hopBurst(intoMax) {
    const avail = availableChannels();
    if (!avail.length) return;
    decayHops();
    const hops = 4;
    for (let h = 0; h < hops; h++) {
      const ch = avail[(Math.random() * avail.length) | 0];
      hopNow = ch;
      const peak = MAX_PEAK + randn() * 0.08;
      addHop(hopTrace, ch, peak);
      if (intoMax) addHop(maxTrace, ch, peak);
    }
  }

  function stepAverage() {
    averageSample(work);
    if (state.avgN < AVG_TARGET_N) state.avgN += 1;
    const k = Math.max(2, Math.min(state.avgN, AVG_TARGET_N));
    for (let i = 0; i < BINS; i++) {
      avgTrace[i] += (work[i] - avgTrace[i]) / k;
    }
  }

  function activeTrace() {
    return state.traceMode === "maxhold" ? maxTrace : avgTrace;
  }

  function measureNotch(trace) {
    const win = notchWindow();
    if (!win) return 0;
    const plateau = [];
    const notch = [];
    for (let i = 0; i < BINS; i++) {
      const f = freqOf(i);
      if (f < BT_LO || f > BT_HI) continue;
      if (f >= win.low && f <= win.high) notch.push(trace[i]);
      else if (btEnvelope(f) > 0.85) plateau.push(trace[i]);
    }
    if (!plateau.length || !notch.length) return 0;
    const floor = Math.min.apply(null, notch);
    if (state.traceMode === "maxhold") {
      return Math.max(0, Math.max.apply(null, plateau) - floor);
    }
    plateau.sort((a, b) => a - b);
    const med = plateau[(plateau.length * 0.7) | 0];
    return Math.max(0, med - floor);
  }

  function plotRect(canvas) {
    return {
      x: layout.l,
      y: layout.t,
      w: canvas.clientWidth - layout.l - layout.r,
      h: canvas.clientHeight - layout.t - layout.b,
    };
  }

  function xOf(f, rect) {
    return rect.x + ((f - F_START) / SPAN) * rect.w;
  }

  function yOf(dbm, rect) {
    const t = (dbm - Y_MIN) / (Y_MAX - Y_MIN);
    return rect.y + (1 - t) * rect.h;
  }

  function fitCanvas(canvas, context) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
      if (canvas === els.waterfall) wfReady = false;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawGraticule(rect) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();

    ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
    ctx.lineWidth = 1;
    for (let db = -20; db >= -100; db -= 20) {
      const y = yOf(db, rect);
      ctx.beginPath();
      ctx.moveTo(rect.x, y);
      ctx.lineTo(rect.x + rect.w, y);
      ctx.stroke();
    }
    for (let f = 2400; f <= 2500; f += 10) {
      const x = xOf(f, rect);
      ctx.beginPath();
      ctx.moveTo(x, rect.y);
      ctx.lineTo(x, rect.y + rect.h);
      ctx.stroke();
    }

    const x2480 = xOf(2480, rect);
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = "rgba(248, 113, 113, 0.7)";
    ctx.beginPath();
    ctx.moveTo(x2480, rect.y);
    ctx.lineTo(x2480, rect.y + rect.h);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(248, 113, 113, 0.85)";
    ctx.font = "10px " + getComputedStyle(document.body).fontFamily;
    ctx.textAlign = "left";
    ctx.fillText("BT 上限 2480 MHz", x2480 + 6, rect.y + 14);
    ctx.restore();
  }

  function drawApRef(rect) {
    if (!state.showApRef) return;
    const occ = apOccupied();
    if (!occ) return;
    const x0 = xOf(occ.low, rect);
    const x1 = xOf(occ.high, rect);
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();
    ctx.fillStyle = "rgba(34, 211, 238, 0.05)";
    ctx.fillRect(x0, rect.y, x1 - x0, rect.h);
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(34, 211, 238, 0.55)";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(x0 + 0.5, rect.y + 0.5, Math.max(1, x1 - x0 - 1), rect.h - 1);
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(125, 211, 252, 0.9)";
    ctx.font = "11px " + getComputedStyle(document.body).fontFamily;
    ctx.textAlign = "center";
    ctx.fillText("AP 佔用參考框（有線迴路・非輻射）", (x0 + x1) / 2, rect.y + 28);
    ctx.restore();
  }

  function tracePath(trace, rect) {
    const path = new Path2D();
    for (let i = 0; i < BINS; i++) {
      const x = rect.x + (i / (BINS - 1)) * rect.w;
      const y = yOf(trace[i], rect);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    return path;
  }

  function drawTrace(trace, rect, stroke, fill) {
    const line = tracePath(trace, rect);
    const area = new Path2D(line);
    const yFloor = yOf(Y_MIN + 0.2, rect);
    area.lineTo(rect.x + rect.w, yFloor);
    area.lineTo(rect.x, yFloor);
    area.closePath();

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();
    ctx.fillStyle = fill;
    ctx.fill(area);
    ctx.shadowColor = stroke;
    ctx.shadowBlur = 12;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.6;
    ctx.stroke(line);
    ctx.restore();
  }

  function drawStatus(rect) {
    ctx.fillStyle = "#070c14";
    ctx.fillRect(0, 0, els.spectrum.clientWidth, layout.t - 4);
    ctx.fillStyle = "#d6e4f5";
    ctx.font = "12px IBM Plex Mono, ui-monospace, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const mode = state.traceMode === "maxhold"
      ? "TRACE: MAX HOLD"
      : `TRACE: AVG (N/${AVG_TARGET_N})`.replace("N/", `${state.avgN}/`);
    const left = `START 2400.0 MHz    STOP 2500.0 MHz    SPAN 100.0 MHz    ${mode}`;
    ctx.fillText(left, 12, layout.t / 2 - 1);

    ctx.textAlign = "right";
    let afh = "FW AFH: OFF";
    if (state.afhOn && state.apCh != null) afh = `FW AFH: NOTCH Ch ${state.apCh}`;
    else if (state.afhOn) afh = "FW AFH: IDLE";
    ctx.fillStyle = state.afhOn && state.apCh != null ? "#fbbf24" : "#94a3b8";
    ctx.fillText(afh, els.spectrum.clientWidth - 12, layout.t / 2 - 1);

    ctx.fillStyle = "#8b9cb3";
    ctx.font = "10px IBM Plex Mono, ui-monospace, monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let db = -20; db >= -100; db -= 20) {
      ctx.fillText(`${db}`, layout.l - 8, yOf(db, rect));
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let f = 2400; f <= 2500; f += 20) {
      ctx.fillText(String(f), xOf(f, rect), rect.y + rect.h + 6);
    }
  }

  function colorMap(dbm) {
    const t = Math.max(0, Math.min(1, (dbm - (NOISE - 1)) / 52));
    const r = Math.round(6 + 249 * t);
    const g = Math.round(8 + 40 * t + 160 * t * t);
    const b = Math.round(18 + 22 * (1 - t) * (1 - t));
    return [r, g, b];
  }

  function pushWaterfall(trace) {
    const cssW = els.waterfall.clientWidth;
    const cssH = els.waterfall.clientHeight;
    if (cssW < 8 || cssH < 8) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.max(1, Math.round(cssW * dpr));
    const bh = Math.max(1, Math.round(cssH * dpr));
    if (els.waterfall.width !== bw || els.waterfall.height !== bh) {
      els.waterfall.width = bw;
      els.waterfall.height = bh;
      wfReady = false;
    }
    wctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!wfReady) {
      wctx.fillStyle = "#070b12";
      wctx.fillRect(0, 0, bw, bh);
      wfReady = true;
    } else {
      wctx.drawImage(els.waterfall, 0, 0, bw, bh - 1, 0, 1, bw, bh - 1);
    }
    const x0 = Math.round(layout.l * dpr);
    const plotW = Math.max(1, Math.round((cssW - layout.l - layout.r) * dpr));
    wctx.fillStyle = "#070b12";
    wctx.fillRect(0, 0, bw, 1);
    for (let px = 0; px < plotW; px++) {
      const i = Math.max(0, Math.min(BINS - 1, Math.round((px / plotW) * (BINS - 1))));
      const [r, g, b] = colorMap(trace[i]);
      wctx.fillStyle = `rgb(${r},${g},${b})`;
      wctx.fillRect(x0 + px, 0, 1, 1);
    }
  }

  function drawSpectrum() {
    fitCanvas(els.spectrum, ctx);
    const w = els.spectrum.clientWidth;
    const h = els.spectrum.clientHeight;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#0A0F18";
    ctx.fillRect(0, 0, w, h);
    const rect = plotRect(els.spectrum);
    ctx.fillStyle = "#080d16";
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    drawGraticule(rect);
    drawApRef(rect);
    const trace = activeTrace();
    if (state.traceMode === "maxhold") {
      drawTrace(trace, rect, "#FDE047", "rgba(253, 224, 71, 0.13)");
    } else {
      drawTrace(trace, rect, "#FBBF24", "rgba(251, 191, 36, 0.12)");
    }
    if (state.showHops) {
      drawTrace(hopTrace, rect, "#4ade80", "rgba(74, 222, 128, 0.06)");
    }
    ctx.strokeStyle = "rgba(125, 211, 252, 0.25)";
    ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.w - 1, rect.h - 1);
    drawStatus(rect);
  }

  function updateMiniTrace() {
    if (!els.miniTrace) return;
    const trace = activeTrace();
    const x0 = 1024;
    const y0 = 118;
    const ww = 184;
    const hh = 88;
    let d = "";
    for (let i = 0; i < 81; i++) {
      const bin = Math.round((i / 80) * (BINS - 1));
      const x = x0 + (i / 80) * ww;
      const t = (trace[bin] - Y_MIN) / (Y_MAX - Y_MIN);
      const y = y0 + (1 - t) * hh;
      d += `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)} `;
    }
    els.miniTrace.setAttribute("d", d);
  }

  function layoutAfhBar() {
    const w = els.spectrum.clientWidth;
    const plotW = w - layout.l - layout.r;
    const left = layout.l + plotW * ((BT_LO - F_START) / SPAN);
    const width = plotW * ((BT_HI - BT_LO) / SPAN);
    els.afhBar.style.left = `${left}px`;
    els.afhBar.style.width = `${width}px`;
  }

  function renderAfhBar() {
    const buttons = els.afhBar.querySelectorAll("button");
    buttons.forEach((btn, n) => {
      btn.classList.toggle("avoided", isAvoidedCh(n));
      btn.classList.toggle("hop", n === hopNow);
    });
  }

  function buildAfhBar() {
    const frag = document.createDocumentFragment();
    for (let n = 0; n < BT_N; n++) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.ch = String(n);
      b.setAttribute("aria-label", `BT Ch ${n} (${BT_LO + n} MHz)`);
      frag.appendChild(b);
    }
    els.afhBar.appendChild(frag);
    els.afhBar.addEventListener("pointermove", (ev) => {
      const t = ev.target.closest("button");
      if (!t) return;
      const n = Number(t.dataset.ch);
      els.afhTip.style.display = "block";
      els.afhTip.style.left = `${ev.clientX - els.afhBar.getBoundingClientRect().left + parseFloat(els.afhBar.style.left || "0")}px`;
      const wrap = els.afhBar.parentElement.getBoundingClientRect();
      els.afhTip.style.left = `${ev.clientX - wrap.left}px`;
      els.afhTip.style.top = `${ev.clientY - wrap.top}px`;
      const tag = isAvoidedCh(n) ? "避開" : "可用";
      els.afhTip.textContent = `BT Ch ${n} (${BT_LO + n} MHz) · ${tag}`;
    });
    els.afhBar.addEventListener("pointerleave", () => {
      els.afhTip.style.display = "none";
    });
  }

  function fmtBand() {
    const occ = apOccupied();
    if (!occ) return "未連線 · 無 WLAN 佔用";
    return `頻段 ${occ.low}–${occ.high} MHz`;
  }

  function updateKpis() {
    const occ = apOccupied();
    if (!occ) {
      els.kpiAp.textContent = "未連線";
      els.kpiApSub.textContent = "無 AP 頻道／頻寬";
    } else {
      els.kpiAp.textContent = `Ch ${state.apCh} · ${state.bw} MHz`;
      els.kpiApSub.textContent = fmtBand();
    }
    const remain = availableChannels().length;
    const avoided = BT_N - remain;
    els.kpiAvoid.textContent = `${remain} / ${BT_N}`;
    els.kpiAvoidSub.textContent = state.afhOn && occ
      ? `避開 ${avoided} 個 BT 頻道（含 ±${GUARD_MHZ} MHz guard）`
      : "未啟用讓頻，79 頻道皆可跳頻";

    const depth = measureNotch(activeTrace());
    if (!state.afhOn || !occ) {
      els.kpiNotch.textContent = "0 dB（無凹槽）";
      els.kpiNotchSub.textContent = "AFH 未讓頻或 AP 未連線";
    } else {
      els.kpiNotch.textContent = `${Math.round(depth)} dB`;
      els.kpiNotchSub.textContent = state.traceMode === "maxhold"
        ? "Max Hold 凹槽深度"
        : "Average 凹槽深度";
    }

    if (els.apReadout) {
      els.apReadout.textContent = occ ? `連線 Ch ${state.apCh} · ${state.bw} MHz` : "未連線";
    }
    if (els.apLinkLed) {
      els.apLinkLed.setAttribute("fill", occ ? "#4ade80" : "#334155");
    }
    if (els.fwGroup && els.fwLabel) {
      els.fwGroup.classList.toggle("off", !state.afhOn);
      els.fwLabel.textContent = state.afhOn ? "Coex → BT 自動讓頻" : "韌體通知關閉";
    }
  }

  function syncButtons() {
    document.querySelectorAll("[data-group]").forEach((group) => {
      const key = group.dataset.group;
      group.querySelectorAll("button").forEach((btn) => {
        let val = btn.dataset.value;
        let cur = state[key];
        if (key === "apCh") {
          cur = state.apCh == null ? "none" : String(state.apCh);
        } else if (key === "bw" || key === "traceMode") {
          cur = String(state[key]);
        }
        btn.setAttribute("aria-pressed", val === cur ? "true" : "false");
      });
    });
    document.querySelectorAll("[data-toggle]").forEach((btn) => {
      const key = btn.dataset.toggle;
      btn.setAttribute("aria-pressed", state[key] ? "true" : "false");
    });
    els.resetBtn.textContent = state.traceMode === "maxhold" ? "清除 Max Hold" : "重置 Average";
    els.pauseBtn.textContent = state.paused ? "繼續掃描" : "暫停畫面";
  }

  function hardResetTraces(kind) {
    if (kind !== "average") resetMaxHold();
    if (kind !== "maxhold") {
      state.avgN = 1;
      averageSample(avgTrace);
    }
    fillNoise(hopTrace);
  }

  function onApGeometryChange() {
    resetMaxHold();
    state.avgN = 8;
  }

  function bindControls() {
    document.querySelectorAll("[data-group]").forEach((group) => {
      group.addEventListener("click", (ev) => {
        const btn = ev.target.closest("button");
        if (!btn) return;
        const key = group.dataset.group;
        const val = btn.dataset.value;
        if (key === "apCh") {
          state.apCh = val === "none" ? null : Number(val);
          onApGeometryChange();
        } else if (key === "bw") {
          state.bw = Number(val);
          onApGeometryChange();
        } else if (key === "traceMode") {
          state.traceMode = val;
        }
        syncButtons();
        updateKpis();
      });
    });
    document.querySelectorAll("[data-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.toggle;
        state[key] = !state[key];
        if (key === "afhOn") onApGeometryChange();
        syncButtons();
        updateKpis();
      });
    });
    els.resetBtn.addEventListener("click", () => {
      if (state.traceMode === "maxhold") resetMaxHold();
      else {
        state.avgN = 1;
        averageSample(avgTrace);
      }
      updateKpis();
    });
    els.pauseBtn.addEventListener("click", () => {
      state.paused = !state.paused;
      syncButtons();
    });
  }

  function frame(ts) {
    if (!lastTs) lastTs = ts;
    const live = !state.paused;
    if (live) {
      hopBurst(true);
      stepAverage();
      pushWaterfall(activeTrace());
    }
    drawSpectrum();
    updateMiniTrace();
    layoutAfhBar();
    renderAfhBar();
    updateKpis();
    lastTs = ts;
    requestAnimationFrame(frame);
  }

  function init() {
    fillNoise(hopTrace);
    resetMaxHold();
    seedAverage();
    buildAfhBar();
    bindControls();
    syncButtons();
    updateKpis();
    layoutAfhBar();
    hopBurst(true);
    for (let i = 0; i < 24; i++) hopBurst(true);
    for (let i = 0; i < 48; i++) pushWaterfall(avgTrace);
    drawSpectrum();
    updateMiniTrace();
    requestAnimationFrame(frame);
    window.addEventListener("resize", () => {
      wfReady = false;
      layoutAfhBar();
    });
  }

  init();
})();
