/* =========================================================
   FURLAN — DISEÑO SONORO CINEMATOGRÁFICO & HÁPTICA TÁCTIL
   100% Foley, espacialización y micro-mecánica reactiva (sin música de fondo):
   - Silencio absoluto en reposo: cada sonido nace de lo que ocurre en pantalla.
   - Vuelo FPV continuo (flujo de aire dual + cruce de umbral exterior/interior)
   - Aperturas ópticas, telones partidos, proyector 35mm y vuelo del portal 3D
   - Plotter arquitectónico SVG, dial solar mecánico y cadencia de lectura
   - Agua, domótica de showroom, waypoints, tarjetas y scrub de precisión
   ========================================================= */
(() => {
  "use strict";

  const STORAGE_AUDIO = "furlan:sound";
  const STORAGE_HAPTIC = "furlan:haptic";

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const reduceMotion = () =>
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function readPref(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      if (v === "on") return true;
      if (v === "off") return false;
    } catch (_) {}
    return fallback;
  }

  function writePref(key, val) {
    try {
      localStorage.setItem(key, val ? "on" : "off");
    } catch (_) {}
  }

  /* ---------------------------------------------------------
     Patrones hápticos quirúrgicos (ms)
     --------------------------------------------------------- */
  const HAPTIC_PATTERNS = {
    tick: [6],
    micro: [5],
    soft: [9],
    word: [4],
    threshold: [11, 20, 7],
    waypoint: [9, 24, 7],
    water: [6, 34, 5, 38, 4],
    curtain: [9, 22, 13],
    domotic: [7, 18, 7],
    dock: [15, 28, 10],
    confirm: [10, 20, 12],
    toggleOff: [7],
  };

  /* ---------------------------------------------------------
     Estado del motor
     --------------------------------------------------------- */
  let audioOn = false;
  let audioArmed = readPref(STORAGE_AUDIO, false);
  let hapticOn = readPref(STORAGE_HAPTIC, true);
  let hasUserGesture = false;
  let modalDucked = false;
  let currentSection = "film-01";

  let ctx = null;
  let masterGain = null;
  let masterFilter = null;
  let sfxBus = null;
  let roomBus = null;

  let pinkNoiseBuffer = null;
  let crispNoiseBuffer = null;

  // 1. Brisa sutil de desplazamiento editorial (solo al hacer scroll fuera de secuencias)
  let scrollAirFilter = null;
  let scrollAirGain = null;

  // 2. Vuelo FPV continuo (aire dual + rotor protegido sub-grave)
  let fpvChestFilter = null;
  let fpvChestGain = null;
  let fpvAirFilter = null;
  let fpvAirGain = null;
  let fpvRotorOscA = null;
  let fpvRotorOscB = null;
  let fpvRotorFilter = null;
  let fpvRotorGain = null;
  let fpvPanNode = null;

  // 3. Aperturas ópticas, telones, proyector y vuelo 3D del portal
  let apNoiseFilter = null;
  let apNoiseGain = null;
  let apBodyOsc = null;
  let apBodyFilter = null;
  let apBodyGain = null;
  let apPanNode = null;

  // 4. Plotter / trazado de planos SVG y dial solar
  let plotNoiseFilter = null;
  let plotNoiseGain = null;
  let plotResoFilter = null;
  let plotResoGain = null;

  // Suavizados y temporizadores de reposo
  let smoothScrollVel = 0;
  let scrollIdleTimer = 0;
  let seqIdleTimer = 0;
  let drawIdleTimer = 0;
  let solarIdleTimer = 0;

  // Rastreadores de momentos visuales
  let lastScrubDetentRatio = -1;
  let lastSolarDegBucket = -1;
  let lastSolarPrevP = -1;
  let lastCinemaLineSound = false;
  let lastWaterBurstAt = 0;
  let lastReframeMilestone = -1;
  const interiorStateBySeq = new Map();

  const lastEventAt = new Map();
  let lastHapticAt = 0;

  let soundBtn = null;
  let soundStateEl = null;
  let hapticBtn = null;
  let hapticStateEl = null;
  let hapticPulseTimer = 0;
  let inviteTimer = 0;

  function canTrigger(name, cooldownMs) {
    const now = performance.now();
    const prev = lastEventAt.get(name) || 0;
    if (now - prev < cooldownMs) return false;
    lastEventAt.set(name, now);
    return true;
  }

  /* ---------------------------------------------------------
     Motor Háptico
     --------------------------------------------------------- */
  function pulseHapticUi() {
    if (!hapticBtn) return;
    hapticBtn.classList.remove("is-pulsing");
    void hapticBtn.offsetWidth;
    hapticBtn.classList.add("is-pulsing");
    clearTimeout(hapticPulseTimer);
    hapticPulseTimer = setTimeout(() => {
      if (hapticBtn) hapticBtn.classList.remove("is-pulsing");
    }, 280);
  }

  function vibrate(patternName = "tick", { forceFeedback = false } = {}) {
    if (!hapticOn || reduceMotion()) return;
    const now = performance.now();
    const minGap =
      patternName === "word" || patternName === "micro"
        ? 36
        : patternName === "tick"
        ? 42
        : 90;
    if (!forceFeedback && now - lastHapticAt < minGap) return;
    lastHapticAt = now;

    if (
      forceFeedback ||
      patternName === "dock" ||
      patternName === "waypoint" ||
      patternName === "confirm" ||
      patternName === "curtain" ||
      patternName === "domotic" ||
      patternName === "threshold"
    ) {
      pulseHapticUi();
    }

    if (!hasUserGesture && !forceFeedback) return;
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(HAPTIC_PATTERNS[patternName] || HAPTIC_PATTERNS.tick);
      } catch (_) {}
    }
  }

  /* ---------------------------------------------------------
     Impulso de Acústica Arquitectónica (Hormigón, vidrio y madera)
     Corta y limpia (1.25s) para dar cuerpo físico sin cola musical.
     --------------------------------------------------------- */
  function createArchitecturalRoomImpulse(audioCtx, durationSec = 1.25) {
    const rate = audioCtx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const buffer = audioCtx.createBuffer(2, len, rate);
    const taps = [0.006, 0.012, 0.021, 0.034, 0.052].map((s) => Math.floor(s * rate));

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const white = Math.random() * 2 - 1;
        const damp = 0.34 - t * 0.24;
        lp = lp + damp * (white - lp);
        const env = Math.pow(1 - t, 3.2) * Math.min(1, i / (rate * 0.008));
        data[i] = lp * env * 0.42;
      }
      taps.forEach((tapIdx, idx) => {
        if (tapIdx < len) {
          const sign = (idx + ch) % 2 === 0 ? 1 : -1;
          data[tapIdx] += sign * (0.24 / (idx + 1));
        }
      });
    }
    return buffer;
  }

  function createPinkNoiseBuffer(audioCtx, durationSec = 3.2) {
    const rate = audioCtx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const buffer = audioCtx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const out = buffer.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.055;
        b6 = white * 0.115926;
      }
    }
    return buffer;
  }

  function createCrispNoiseBuffer(audioCtx, durationSec = 0.25) {
    const rate = audioCtx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const buffer = audioCtx.createBuffer(1, len, rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.7;
    }
    return buffer;
  }

  /* ---------------------------------------------------------
     Inicialización del Grafo Sonoro (Cero música de fondo)
     --------------------------------------------------------- */
  function ensureAudioGraph() {
    if (ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      ctx = new AC();
    } catch (_) {
      return false;
    }

    const now = ctx.currentTime;

    masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.connect(ctx.destination);

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-15, now);
    compressor.knee.setValueAtTime(14, now);
    compressor.ratio.setValueAtTime(3.2, now);
    compressor.attack.setValueAtTime(0.006, now);
    compressor.release.setValueAtTime(0.18, now);
    compressor.connect(masterGain);

    masterFilter = ctx.createBiquadFilter();
    masterFilter.type = "lowpass";
    masterFilter.frequency.setValueAtTime(16000, now);
    masterFilter.Q.setValueAtTime(0.55, now);
    masterFilter.connect(compressor);

    sfxBus = ctx.createGain();
    sfxBus.gain.setValueAtTime(1.0, now);
    sfxBus.connect(masterFilter);

    const convolver = ctx.createConvolver();
    convolver.buffer = createArchitecturalRoomImpulse(ctx, 1.25);
    roomBus = ctx.createGain();
    roomBus.gain.setValueAtTime(0.32, now);
    roomBus.connect(convolver);
    convolver.connect(masterFilter);

    pinkNoiseBuffer = createPinkNoiseBuffer(ctx, 3.2);
    crispNoiseBuffer = createCrispNoiseBuffer(ctx, 0.25);

    // 1. Brisa editorial de desplazamiento (reposo = 0 absoluto)
    const scSrc = ctx.createBufferSource();
    scSrc.buffer = pinkNoiseBuffer;
    scSrc.loop = true;
    scrollAirFilter = ctx.createBiquadFilter();
    scrollAirFilter.type = "bandpass";
    scrollAirFilter.frequency.setValueAtTime(360, now);
    scrollAirFilter.Q.setValueAtTime(1.3, now);
    scrollAirGain = ctx.createGain();
    scrollAirGain.gain.setValueAtTime(0.0001, now);
    scSrc.connect(scrollAirFilter);
    scrollAirFilter.connect(scrollAirGain);
    scrollAirGain.connect(sfxBus);
    scrollAirGain.connect(roomBus);
    scSrc.start(now);

    // 2. Vuelo FPV continuo (flujo de aire dual + rotor protegido)
    const fpvChestSrc = ctx.createBufferSource();
    fpvChestSrc.buffer = pinkNoiseBuffer;
    fpvChestSrc.loop = true;
    fpvChestFilter = ctx.createBiquadFilter();
    fpvChestFilter.type = "bandpass";
    fpvChestFilter.frequency.setValueAtTime(240, now);
    fpvChestFilter.Q.setValueAtTime(1.1, now);
    fpvChestGain = ctx.createGain();
    fpvChestGain.gain.setValueAtTime(0.0001, now);

    const fpvAirSrc = ctx.createBufferSource();
    fpvAirSrc.buffer = pinkNoiseBuffer;
    fpvAirSrc.loop = true;
    fpvAirFilter = ctx.createBiquadFilter();
    fpvAirFilter.type = "bandpass";
    fpvAirFilter.frequency.setValueAtTime(920, now);
    fpvAirFilter.Q.setValueAtTime(1.4, now);
    fpvAirGain = ctx.createGain();
    fpvAirGain.gain.setValueAtTime(0.0001, now);

    // Sub-presencia de rotor protegido (dos frecuencias próximas para pulso físico sutil)
    fpvRotorOscA = ctx.createOscillator();
    fpvRotorOscA.type = "triangle";
    fpvRotorOscA.frequency.setValueAtTime(94, now);
    fpvRotorOscB = ctx.createOscillator();
    fpvRotorOscB.type = "sine";
    fpvRotorOscB.frequency.setValueAtTime(97.5, now);

    fpvRotorFilter = ctx.createBiquadFilter();
    fpvRotorFilter.type = "lowpass";
    fpvRotorFilter.frequency.setValueAtTime(195, now);
    fpvRotorFilter.Q.setValueAtTime(1.0, now);

    fpvRotorGain = ctx.createGain();
    fpvRotorGain.gain.setValueAtTime(0.0001, now);

    fpvChestSrc.connect(fpvChestFilter);
    fpvChestFilter.connect(fpvChestGain);
    fpvAirSrc.connect(fpvAirFilter);
    fpvAirFilter.connect(fpvAirGain);

    fpvRotorOscA.connect(fpvRotorFilter);
    fpvRotorOscB.connect(fpvRotorFilter);
    fpvRotorFilter.connect(fpvRotorGain);

    if (typeof ctx.createStereoPanner === "function") {
      fpvPanNode = ctx.createStereoPanner();
      fpvPanNode.pan.setValueAtTime(0, now);
      fpvChestGain.connect(fpvPanNode);
      fpvAirGain.connect(fpvPanNode);
      fpvRotorGain.connect(fpvPanNode);
      fpvPanNode.connect(sfxBus);
      fpvPanNode.connect(roomBus);
    } else {
      fpvChestGain.connect(sfxBus);
      fpvAirGain.connect(sfxBus);
      fpvRotorGain.connect(sfxBus);
    }

    fpvChestSrc.start(now, 0.4);
    fpvAirSrc.start(now, 1.2);
    fpvRotorOscA.start(now);
    fpvRotorOscB.start(now);

    // 3. Voz continua de aperturas ópticas, telones y portal 3D
    const apSrc = ctx.createBufferSource();
    apSrc.buffer = pinkNoiseBuffer;
    apSrc.loop = true;
    apNoiseFilter = ctx.createBiquadFilter();
    apNoiseFilter.type = "bandpass";
    apNoiseFilter.frequency.setValueAtTime(420, now);
    apNoiseFilter.Q.setValueAtTime(1.6, now);
    apNoiseGain = ctx.createGain();
    apNoiseGain.gain.setValueAtTime(0.0001, now);

    apBodyOsc = ctx.createOscillator();
    apBodyOsc.type = "triangle";
    apBodyOsc.frequency.setValueAtTime(120, now);
    apBodyFilter = ctx.createBiquadFilter();
    apBodyFilter.type = "lowpass";
    apBodyFilter.frequency.setValueAtTime(240, now);
    apBodyGain = ctx.createGain();
    apBodyGain.gain.setValueAtTime(0.0001, now);

    apSrc.connect(apNoiseFilter);
    apNoiseFilter.connect(apNoiseGain);
    apBodyOsc.connect(apBodyFilter);
    apBodyFilter.connect(apBodyGain);

    if (typeof ctx.createStereoPanner === "function") {
      apPanNode = ctx.createStereoPanner();
      apPanNode.pan.setValueAtTime(0, now);
      apNoiseGain.connect(apPanNode);
      apBodyGain.connect(apPanNode);
      apPanNode.connect(sfxBus);
      apPanNode.connect(roomBus);
    } else {
      apNoiseGain.connect(sfxBus);
      apBodyGain.connect(sfxBus);
    }

    apSrc.start(now, 0.8);
    apBodyOsc.start(now);

    // 4. Voz continua de Plotter / Grafito sobre papel técnico (#estudio y #trazado)
    const plSrc = ctx.createBufferSource();
    plSrc.buffer = pinkNoiseBuffer;
    plSrc.loop = true;
    plotNoiseFilter = ctx.createBiquadFilter();
    plotNoiseFilter.type = "bandpass";
    plotNoiseFilter.frequency.setValueAtTime(2200, now);
    plotNoiseFilter.Q.setValueAtTime(2.6, now);
    plotNoiseGain = ctx.createGain();
    plotNoiseGain.gain.setValueAtTime(0.0001, now);

    plotResoFilter = ctx.createBiquadFilter();
    plotResoFilter.type = "bandpass";
    plotResoFilter.frequency.setValueAtTime(760, now);
    plotResoFilter.Q.setValueAtTime(6.0, now);
    plotResoGain = ctx.createGain();
    plotResoGain.gain.setValueAtTime(0.0001, now);

    plSrc.connect(plotNoiseFilter);
    plotNoiseFilter.connect(plotNoiseGain);
    plSrc.connect(plotResoFilter);
    plotResoFilter.connect(plotResoGain);

    plotNoiseGain.connect(sfxBus);
    plotNoiseGain.connect(roomBus);
    plotResoGain.connect(sfxBus);
    plotResoGain.connect(roomBus);

    plSrc.start(now, 1.7);

    return true;
  }

  function silenceAllContinuousVoices() {
    if (!ctx) return;
    const now = ctx.currentTime;
    if (scrollAirGain) scrollAirGain.gain.setTargetAtTime(0.0001, now, 0.06);
    if (fpvChestGain) fpvChestGain.gain.setTargetAtTime(0.0001, now, 0.07);
    if (fpvAirGain) fpvAirGain.gain.setTargetAtTime(0.0001, now, 0.07);
    if (fpvRotorGain) fpvRotorGain.gain.setTargetAtTime(0.0001, now, 0.07);
    if (apNoiseGain) apNoiseGain.gain.setTargetAtTime(0.0001, now, 0.06);
    if (apBodyGain) apBodyGain.gain.setTargetAtTime(0.0001, now, 0.06);
    if (plotNoiseGain) plotNoiseGain.gain.setTargetAtTime(0.0001, now, 0.05);
    if (plotResoGain) plotResoGain.gain.setTargetAtTime(0.0001, now, 0.05);
  }

  function applyMasterEnvelope(immediateTarget = false) {
    if (!ctx || !masterGain) return;
    const now = ctx.currentTime;
    const active = audioOn && !modalDucked && !document.hidden;
    const target = active ? 0.88 : 0.0001;
    const tau = active ? 0.25 : 0.32;
    masterGain.gain.cancelScheduledValues(now);
    if (immediateTarget) {
      masterGain.gain.setValueAtTime(target, now);
    } else {
      masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
      masterGain.gain.exponentialRampToValueAtTime(target, now + tau);
    }
    if (!active) silenceAllContinuousVoices();
  }

  /* ---------------------------------------------------------
     Primitivas Foley Físicas (Sin melodías ni acordes de música)
     --------------------------------------------------------- */
  function routeSfx(node, { pan = 0, dry = 0.92, room = 0.28 } = {}) {
    if (!ctx || !sfxBus) return;
    const now = ctx.currentTime;
    let src = node;
    if (pan !== 0 && typeof ctx.createStereoPanner === "function") {
      const p = ctx.createStereoPanner();
      p.pan.setValueAtTime(clamp(pan, -0.85, 0.85), now);
      node.connect(p);
      src = p;
    }
    if (dry > 0) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(dry, now);
      src.connect(g);
      g.connect(sfxBus);
    }
    if (room > 0 && roomBus) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(room, now);
      src.connect(g);
      g.connect(roomBus);
    }
  }

  // Transitorio mecánico nítido (obturador Leica / aluminio cepillado / dial)
  function playMechanicalClick({
    clickHz = 2200,
    bodyHz = 180,
    endBodyHz = 85,
    clickGain = 0.065,
    bodyGain = 0.055,
    dur = 0.028,
    pan = 0,
    room = 0.24,
  } = {}) {
    if (!ctx || !audioOn) return;
    const now = ctx.currentTime;

    if (crispNoiseBuffer && clickGain > 0) {
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = crispNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(clickHz, now);
      bp.Q.setValueAtTime(2.4, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(clickGain, now + 0.0015);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);
      nSrc.connect(bp);
      bp.connect(ng);
      routeSfx(ng, { pan, dry: 0.95, room: room * 0.6 });
      nSrc.start(now, Math.random() * 0.1, 0.025);
    }

    if (bodyGain > 0) {
      const osc = ctx.createOscillator();
      const bg = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(bodyHz, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(36, endBodyHz), now + dur);
      bg.gain.setValueAtTime(0.0001, now);
      bg.gain.linearRampToValueAtTime(bodyGain, now + 0.002);
      bg.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(bg);
      routeSfx(bg, { pan, dry: 0.95, room });
      osc.start(now);
      osc.stop(now + dur + 0.01);
    }
  }

  // Pip óptico/telemetría limpio (no musical: muy corto y preciso)
  function playTelemetryPip({ freq = 1320, endFreq = 1180, dur = 0.042, gain = 0.045, pan = 0, room = 0.35 } = {}) {
    if (!ctx || !audioOn) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(120, endFreq), now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.0025);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g);
    routeSfx(g, { pan, dry: 0.9, room });
    osc.start(now);
    osc.stop(now + dur + 0.015);
  }

  // Ráfaga de aire esculpida (cortinas, umbrales, puertas, portal)
  function playAirWhoosh({ fromHz = 280, toHz = 980, endHz = 420, dur = 0.45, gain = 0.095, pan = 0, q = 1.5, room = 0.45 } = {}) {
    if (!ctx || !audioOn || !pinkNoiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = pinkNoiseBuffer;
    src.loop = true;

    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.setValueAtTime(q, now);
    bp.frequency.setValueAtTime(fromHz, now);
    bp.frequency.exponentialRampToValueAtTime(toHz, now + dur * 0.42);
    bp.frequency.exponentialRampToValueAtTime(Math.max(100, endHz), now + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gain, now + dur * 0.28);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(bp);
    bp.connect(g);
    routeSfx(g, { pan, dry: 0.8, room });
    src.start(now, Math.random() * 1.4);
    src.stop(now + dur + 0.04);
  }

  // Golpe físico sub-grave amortiguado (blackout de cine / acople magnético)
  function playPhysicalThud({ fromHz = 96, toHz = 42, dur = 0.22, gain = 0.12, room = 0.3 } = {}) {
    if (!ctx || !audioOn) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(fromHz, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(28, toHz), now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g);
    routeSfx(g, { dry: 1.0, room });
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  // Gotas orgánicas de agua para "05 · PARQUE & AGUA"
  function playWaterDroplets() {
    if (!ctx || !audioOn) return;
    const pitches = [980, 1290, 1140];
    pitches.forEach((f, i) => {
      setTimeout(() => {
        if (!ctx || !audioOn || modalDucked) return;
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(f * 0.72, now);
        osc.frequency.exponentialRampToValueAtTime(f * 1.24, now + 0.048);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.036, now + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
        osc.connect(g);
        routeSfx(g, { pan: (i - 1) * 0.34, dry: 0.7, room: 0.75 });
        osc.start(now);
        osc.stop(now + 0.13);
      }, i * 95);
    });
  }

  // Confirmación táctil al activar/desactivar el botón de sonido (puro diseño sonoro, sin música)
  function playSensoryPower(turningOn) {
    if (!ctx) return;
    if (turningOn) {
      playAirWhoosh({ fromHz: 260, toHz: 940, endHz: 520, dur: 0.32, gain: 0.07 });
      playMechanicalClick({ clickHz: 2400, bodyHz: 210, endBodyHz: 110, clickGain: 0.06, bodyGain: 0.05, dur: 0.032 });
      setTimeout(() => {
        if (ctx && audioOn) playTelemetryPip({ freq: 1480, endFreq: 1480, dur: 0.04, gain: 0.035 });
      }, 55);
    } else {
      playMechanicalClick({ clickHz: 1600, bodyHz: 150, endBodyHz: 70, clickGain: 0.05, bodyGain: 0.045, dur: 0.028 });
    }
  }

  /* ---------------------------------------------------------
     Despachador de Eventos Coherentes por Momento
     --------------------------------------------------------- */
  function play(eventName, detail = {}) {
    if (!audioOn || !ctx || document.hidden) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});

    switch (eventName) {
      case "hover": {
        if (!canTrigger("hover", 55)) return;
        const strong = !!detail.strong;
        playMechanicalClick({
          clickHz: strong ? 2800 : 2200,
          bodyHz: strong ? 240 : 190,
          endBodyHz: strong ? 140 : 120,
          clickGain: strong ? 0.034 : 0.02,
          bodyGain: strong ? 0.022 : 0.012,
          dur: 0.018,
          pan: clamp((detail.pan || 0) * 0.45, -0.5, 0.5),
          room: 0.15,
        });
        break;
      }

      case "click": {
        if (!canTrigger("click", 65)) return;
        playMechanicalClick({
          clickHz: 2500,
          bodyHz: 220,
          endBodyHz: 85,
          clickGain: 0.065,
          bodyGain: 0.058,
          dur: 0.03,
          room: 0.25,
        });
        break;
      }

      case "curtainReveal": {
        if (!canTrigger("curtainReveal", 900)) return;
        playAirWhoosh({ fromHz: 240, toHz: 980, endHz: 380, dur: 0.62, gain: 0.075 });
        playMechanicalClick({ clickHz: 2100, bodyHz: 160, endBodyHz: 75, clickGain: 0.045, bodyGain: 0.045, dur: 0.035 });
        break;
      }

      case "heroCueAppear": {
        if (!canTrigger("heroCueAppear", 1200)) return;
        playAirWhoosh({ fromHz: 520, toHz: 1120, endHz: 680, dur: 0.26, gain: 0.036 });
        playTelemetryPip({ freq: 1620, endFreq: 1480, dur: 0.032, gain: 0.024 });
        break;
      }

      case "glideStart": {
        if (!canTrigger("glideStart", 300)) return;
        playMechanicalClick({ clickHz: 2300, bodyHz: 190, endBodyHz: 92, clickGain: 0.055, bodyGain: 0.05, dur: 0.028 });
        playAirWhoosh({ fromHz: 280, toHz: 1120, endHz: 560, dur: 0.48, gain: 0.088 });
        break;
      }

      case "resume":
        if (!canTrigger("resume", 130)) return;
        playMechanicalClick({ clickHz: 2600, bodyHz: 200, endBodyHz: 260, clickGain: 0.05, bodyGain: 0.045, dur: 0.026 });
        playAirWhoosh({ fromHz: 340, toHz: 840, endHz: 520, dur: 0.22, gain: 0.045 });
        break;

      case "pause":
        if (!canTrigger("pause", 130)) return;
        playMechanicalClick({ clickHz: 1900, bodyHz: 210, endBodyHz: 90, clickGain: 0.048, bodyGain: 0.05, dur: 0.028 });
        break;

      case "reframeLock": {
        if (!canTrigger("reframeLock", 280)) return;
        playMechanicalClick({ clickHz: 2900, bodyHz: 240, endBodyHz: 115, clickGain: 0.052, bodyGain: 0.045, dur: 0.026, room: 0.22 });
        break;
      }

      case "thresholdCross": {
        if (!canTrigger("thresholdCross", 650)) return;
        const enteringInterior = !!detail.enteringInterior;
        playAirWhoosh({
          fromHz: enteringInterior ? 1150 : 380,
          toHz: enteringInterior ? 420 : 1220,
          endHz: enteringInterior ? 260 : 740,
          dur: 0.36,
          gain: 0.085,
          q: 1.35,
        });
        playPhysicalThud({ fromHz: 88, toHz: 46, dur: 0.14, gain: 0.055 });
        break;
      }

      case "chapter": {
        if (!canTrigger("chapter", 360)) return;
        const idx = detail.index || 0;
        const pan = idx % 2 === 0 ? -0.18 : 0.18;
        // Encuadre expandiendo marcas (.seq__mark) + placa de capítulo
        playMechanicalClick({ clickHz: 2650, bodyHz: 240, endBodyHz: 120, clickGain: 0.055, bodyGain: 0.045, dur: 0.028, pan, room: 0.28 });
        playAirWhoosh({ fromHz: 420, toHz: 980, endHz: 560, dur: 0.22, gain: 0.036, pan });

        // En #film-04 ("Showroom & Domótica"): doble relé automático de iluminación/puerta
        if (currentSection === "film-04") {
          setTimeout(() => {
            if (!audioOn || !ctx) return;
            playMechanicalClick({ clickHz: 3200, bodyHz: 320, endBodyHz: 220, clickGain: 0.048, bodyGain: 0.025, dur: 0.016, pan: -pan });
          }, 68);
        }
        break;
      }

      case "domoticCue": {
        if (!canTrigger("domoticCue", 450)) return;
        playMechanicalClick({ clickHz: 3100, bodyHz: 280, endBodyHz: 180, clickGain: 0.052, bodyGain: 0.03, dur: 0.018, pan: -0.2 });
        setTimeout(() => {
          if (!audioOn || !ctx) return;
          playMechanicalClick({ clickHz: 3400, bodyHz: 310, endBodyHz: 200, clickGain: 0.046, bodyGain: 0.026, dur: 0.016, pan: 0.2 });
          playAirWhoosh({ fromHz: 680, toHz: 1420, endHz: 840, dur: 0.24, gain: 0.035 });
        }, 62);
        break;
      }

      case "outroReveal": {
        if (!canTrigger("outroReveal", 650)) return;
        playAirWhoosh({ fromHz: 540, toHz: 260, endHz: 180, dur: 0.36, gain: 0.055 });
        playMechanicalClick({ clickHz: 2200, bodyHz: 180, endBodyHz: 88, clickGain: 0.052, bodyGain: 0.048, dur: 0.03 });
        break;
      }

      case "cinemaLine": {
        if (!canTrigger("cinemaLine", 450)) return;
        playAirWhoosh({ fromHz: 1400, toHz: 3200, endHz: 1800, dur: 0.28, gain: 0.046, q: 3.4 });
        playTelemetryPip({ freq: 1840, endFreq: 1620, dur: 0.035, gain: 0.03 });
        break;
      }

      case "cinemaOpen": {
        if (!canTrigger("cinemaOpen", 650)) return;
        playMechanicalClick({ clickHz: 2100, bodyHz: 140, endBodyHz: 64, clickGain: 0.06, bodyGain: 0.07, dur: 0.042 });
        playAirWhoosh({ fromHz: 180, toHz: 820, endHz: 340, dur: 0.68, gain: 0.1 });
        break;
      }

      case "cinemaBlackout": {
        if (!canTrigger("cinemaBlackout", 750)) return;
        playMechanicalClick({ clickHz: 1400, bodyHz: 120, endBodyHz: 52, clickGain: 0.05, bodyGain: 0.075, dur: 0.045 });
        playPhysicalThud({ fromHz: 76, toHz: 36, dur: 0.34, gain: 0.13 });
        break;
      }

      case "curtainPart": {
        if (!canTrigger("curtainPart", 650)) return;
        playAirWhoosh({ fromHz: 320, toHz: 1380, endHz: 520, dur: 0.56, gain: 0.082, pan: -0.45 });
        playAirWhoosh({ fromHz: 320, toHz: 1380, endHz: 520, dur: 0.56, gain: 0.082, pan: 0.45 });
        playMechanicalClick({ clickHz: 2400, bodyHz: 190, endBodyHz: 95, clickGain: 0.045, bodyGain: 0.04, dur: 0.028 });
        break;
      }

      case "principle": {
        if (!canTrigger("principle", 180)) return;
        const idx = detail.index || 0;
        const pan = (idx - 1) * 0.28;
        playMechanicalClick({
          clickHz: 2400 + idx * 240,
          bodyHz: 260 + idx * 35,
          endBodyHz: 130 + idx * 20,
          clickGain: 0.052,
          bodyGain: 0.046,
          dur: 0.028,
          pan,
          room: 0.26,
        });
        playTelemetryPip({ freq: 1120 + idx * 140, endFreq: 1080 + idx * 120, dur: 0.036, gain: 0.026, pan });
        break;
      }

      case "solarTick": {
        if (!canTrigger("solarTick", 75)) return;
        playMechanicalClick({
          clickHz: 3400,
          bodyHz: 420,
          endBodyHz: 310,
          clickGain: 0.034,
          bodyGain: 0.018,
          dur: 0.012,
          room: 0.12,
        });
        break;
      }

      case "waypoint": {
        if (!canTrigger("waypoint", 180)) return;
        const idx = detail.index || 0;
        const pan = ((idx % 2) * 2 - 1) * 0.28;
        const freqs = [1180, 1320, 1460, 1600, 1740, 1920];
        const f = freqs[idx % freqs.length];
        playMechanicalClick({ clickHz: 2700, bodyHz: 210, endBodyHz: 105, clickGain: 0.048, bodyGain: 0.042, dur: 0.024, pan });
        playTelemetryPip({ freq: f, endFreq: f * 0.96, dur: 0.055, gain: 0.046, pan, room: 0.42 });
        break;
      }

      case "traceZone": {
        if (!canTrigger("traceZone", 280)) return;
        const idx = detail.index || 0;
        playMechanicalClick({
          clickHz: 2100 + idx * 180,
          bodyHz: 195 + idx * 25,
          endBodyHz: 100 + idx * 15,
          clickGain: 0.045,
          bodyGain: 0.038,
          dur: 0.024,
          pan: (idx - 1.5) * 0.18,
        });
        break;
      }

      case "waterRipple": {
        if (!canTrigger("waterRipple", 950)) return;
        playWaterDroplets();
        break;
      }

      case "portalLift": {
        if (!canTrigger("portalLift", 650)) return;
        playAirWhoosh({ fromHz: 340, toHz: 1350, endHz: 620, dur: 0.58, gain: 0.095 });
        playMechanicalClick({ clickHz: 2500, bodyHz: 170, endBodyHz: 95, clickGain: 0.05, bodyGain: 0.048, dur: 0.03 });
        break;
      }

      case "portalDock": {
        if (!canTrigger("portalDock", 600)) return;
        playPhysicalThud({ fromHz: 104, toHz: 46, dur: 0.24, gain: 0.135 });
        playMechanicalClick({ clickHz: 2900, bodyHz: 260, endBodyHz: 110, clickGain: 0.068, bodyGain: 0.062, dur: 0.034, room: 0.35 });
        break;
      }

      case "cardSettle": {
        if (!canTrigger("cardSettle", 90)) return;
        const idx = detail.index || 0;
        const pan = ((idx % 3) - 1) * 0.3;
        playMechanicalClick({
          clickHz: 2400 + idx * 110,
          bodyHz: 220 + idx * 18,
          endBodyHz: 105 + idx * 10,
          clickGain: 0.048,
          bodyGain: 0.042,
          dur: 0.024,
          pan,
          room: 0.24,
        });
        break;
      }

      case "scrubStart":
        playMechanicalClick({ clickHz: 2800, bodyHz: 260, endBodyHz: 140, clickGain: 0.05, bodyGain: 0.04, dur: 0.02 });
        break;

      case "scrubDetent": {
        if (!canTrigger("scrubDetent", 30)) return;
        const r = clamp(detail.ratio || 0, 0, 1);
        playMechanicalClick({
          clickHz: 2200 + r * 1100,
          bodyHz: 280 + r * 140,
          endBodyHz: 160 + r * 80,
          clickGain: 0.038,
          bodyGain: 0.028,
          dur: 0.015,
          pan: (r - 0.5) * 0.65,
          room: 0.14,
        });
        break;
      }

      case "scrubEnd":
        playMechanicalClick({ clickHz: 2400, bodyHz: 210, endBodyHz: 105, clickGain: 0.045, bodyGain: 0.038, dur: 0.022 });
        break;

      case "copy":
        playMechanicalClick({ clickHz: 2800, bodyHz: 260, endBodyHz: 160, clickGain: 0.052, bodyGain: 0.04, dur: 0.022, pan: -0.14 });
        setTimeout(() => {
          if (audioOn && ctx) {
            playTelemetryPip({ freq: 1760, endFreq: 1760, dur: 0.045, gain: 0.04, pan: 0.14 });
          }
        }, 62);
        break;

      case "modalOpen":
        playAirWhoosh({ fromHz: 240, toHz: 780, endHz: 320, dur: 0.36, gain: 0.065 });
        playMechanicalClick({ clickHz: 2400, bodyHz: 190, endBodyHz: 88, clickGain: 0.055, bodyGain: 0.05, dur: 0.03 });
        break;

      case "modalClose":
        playAirWhoosh({ fromHz: 620, toHz: 240, endHz: 160, dur: 0.24, gain: 0.045 });
        playMechanicalClick({ clickHz: 1900, bodyHz: 160, endBodyHz: 75, clickGain: 0.045, bodyGain: 0.045, dur: 0.026 });
        break;
    }
  }

  /* ---------------------------------------------------------
     Sincronización UI & Toggle
     --------------------------------------------------------- */
  function syncButtonsUI() {
    if (soundBtn) {
      soundBtn.classList.toggle("is-on", audioOn);
      soundBtn.classList.toggle("is-armed", !audioOn && audioArmed);
      soundBtn.setAttribute("aria-pressed", String(audioOn));
      soundBtn.setAttribute(
        "aria-label",
        audioOn ? "Desactivar diseño sonoro" : "Activar diseño sonoro"
      );
      if (soundStateEl) soundStateEl.textContent = audioOn ? "On" : "Off";
    }
    if (hapticBtn) {
      hapticBtn.classList.toggle("is-on", hapticOn);
      hapticBtn.setAttribute("aria-pressed", String(hapticOn));
      hapticBtn.setAttribute(
        "aria-label",
        hapticOn ? "Desactivar vibraciones táctiles" : "Activar vibraciones táctiles"
      );
      if (hapticStateEl) hapticStateEl.textContent = hapticOn ? "On" : "Off";
    }
  }

  function enableAudio({ playAck = true } = {}) {
    if (!ensureAudioGraph()) return false;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const wasOn = audioOn;
    audioOn = true;
    audioArmed = true;
    writePref(STORAGE_AUDIO, true);
    if (soundBtn) soundBtn.classList.remove("is-inviting");
    syncButtonsUI();
    applyMasterEnvelope(false);
    if (!wasOn && playAck) playSensoryPower(true);
    return true;
  }

  function disableAudio() {
    if (audioOn && ctx) playSensoryPower(false);
    audioOn = false;
    audioArmed = false;
    writePref(STORAGE_AUDIO, false);
    silenceAllContinuousVoices();
    syncButtonsUI();
    if (ctx && masterGain) {
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
      masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
    }
  }

  function toggleAudio() {
    hasUserGesture = true;
    if (audioOn) {
      disableAudio();
      vibrate("toggleOff", { forceFeedback: true });
    } else {
      enableAudio({ playAck: true });
      vibrate("confirm", { forceFeedback: true });
    }
  }

  function toggleHaptic() {
    hasUserGesture = true;
    hapticOn = !hapticOn;
    writePref(STORAGE_HAPTIC, hapticOn);
    syncButtonsUI();
    if (hapticOn) {
      vibrate("confirm", { forceFeedback: true });
      play("click");
    } else {
      pulseHapticUi();
      play("pause");
    }
  }

  /* ---------------------------------------------------------
     API Pública para Coreografía Visual en js/main.js
     --------------------------------------------------------- */
  const FurlanSensory = {
    isAudioOn: () => audioOn,
    isHapticOn: () => hapticOn,

    emit(eventName, detail = {}) {
      if (detail.haptic) vibrate(detail.haptic);
      play(eventName, detail);
    },

    vibrate(patternName) {
      vibrate(patternName);
    },

    updateScroll({ dy = 0, dt = 0.016, sectionId, inSequence = false, blackout = 0 } = {}) {
      if (sectionId) currentSection = sectionId;
      if (!audioOn || !ctx || modalDucked || document.hidden) return;

      const now = ctx.currentTime;
      const speedPxPerSec = Math.min(2800, Math.abs(dy) / Math.max(0.004, dt));
      const alpha = 1 - Math.exp(-10 * dt);
      smoothScrollVel += (speedPxPerSec - smoothScrollVel) * alpha;

      const velNorm = clamp(smoothScrollVel / 1600, 0, 1);
      if (scrollAirGain && scrollAirFilter) {
        // Fuera de secuencias se percibe una brisa editorial muy fina al deslizar; en reposo = silencio
        const targetAir = inSequence ? 0.0001 : velNorm * 0.032 * (1 - clamp(blackout, 0, 1) * 0.85);
        const targetHz = 340 + velNorm * 920;
        scrollAirGain.gain.setTargetAtTime(Math.max(0.0001, targetAir), now, 0.06);
        scrollAirFilter.frequency.setTargetAtTime(targetHz, now, 0.08);
      }

      if (masterFilter) {
        const targetMasterHz = 16000 - clamp(blackout, 0, 1) * 13600;
        masterFilter.frequency.setTargetAtTime(targetMasterHz, now, 0.2);
      }

      if (Math.abs(dy) > 0.25) {
        clearTimeout(scrollIdleTimer);
        scrollIdleTimer = setTimeout(() => {
          smoothScrollVel = 0;
          if (ctx && scrollAirGain) scrollAirGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.12);
        }, 95);
      }
    },

    updateSequenceMotion({
      id = "film-01",
      frameSpeed = 0,
      interiorMix = 0,
      pan = 0,
      apertureVel = 0,
      apertureProg = 0,
      aperturePan = 0,
      apertureKind = "morph", // "morph" | "cinema" | "curtain" | "portal"
      reframeStep = -1,
      cinemaLine = false,
      blackout = 0,
    } = {}) {
      if (!audioOn || !ctx || modalDucked || document.hidden) return;
      const now = ctx.currentTime;

      const intM = clamp(interiorMix, 0, 1);
      const prevInt = interiorStateBySeq.get(id);
      if (prevInt !== undefined) {
        if (prevInt < 0.48 && intM >= 0.48) {
          play("thresholdCross", { enteringInterior: true });
          vibrate("threshold");
        } else if (prevInt > 0.52 && intM <= 0.52) {
          play("thresholdCross", { enteringInterior: false });
          vibrate("threshold");
        }
      }
      interiorStateBySeq.set(id, intM);

      // 1. Vuelo FPV continuo (estrictamente acoplado a velocidad de frames)
      const normSpeed = clamp(frameSpeed / 42, 0, 1.15);
      const activeFlow = frameSpeed > 1.2 ? Math.max(0.22, normSpeed) : 0;
      const dim = 1 - clamp(blackout, 0, 1) * 0.88;

      if (fpvChestGain && fpvChestFilter && fpvAirGain && fpvAirFilter && fpvRotorGain && fpvRotorOscA && fpvRotorOscB && fpvRotorFilter) {
        const chestHz = (240 + normSpeed * 180) * (1 - intM * 0.26);
        const airHz = (960 + normSpeed * 980) * (1 - intM * 0.44);
        const chestLvl = activeFlow * (0.042 + intM * 0.012) * dim;
        const airLvl = activeFlow * (0.046 - intM * 0.022) * dim;

        const rotorBase = (id === "film-04" ? 104 : 88) + clamp(normSpeed, 0, 1) * 34;
        const rotorLvl = activeFlow * (0.018 + intM * 0.012) * dim;
        const rotorCutoff = 185 + clamp(normSpeed, 0, 1) * 145 - intM * 45;

        fpvChestFilter.frequency.setTargetAtTime(chestHz, now, 0.06);
        fpvChestGain.gain.setTargetAtTime(Math.max(0.0001, chestLvl), now, 0.06);

        fpvAirFilter.frequency.setTargetAtTime(airHz, now, 0.06);
        fpvAirGain.gain.setTargetAtTime(Math.max(0.0001, airLvl), now, 0.06);

        fpvRotorOscA.frequency.setTargetAtTime(rotorBase, now, 0.07);
        fpvRotorOscB.frequency.setTargetAtTime(rotorBase + 3.2, now, 0.07);
        fpvRotorFilter.frequency.setTargetAtTime(Math.max(120, rotorCutoff), now, 0.07);
        fpvRotorGain.gain.setTargetAtTime(Math.max(0.0001, rotorLvl), now, 0.07);

        if (fpvPanNode) fpvPanNode.pan.setTargetAtTime(clamp(pan, -0.65, 0.65), now, 0.08);
      }

      // 2. Aperturas ópticas, telones y vuelo del portal 3D
      const apVelNorm = clamp(apertureVel * 1.45, 0, 1);
      if (apNoiseGain && apNoiseFilter && apBodyOsc && apBodyFilter && apBodyGain) {
        let fLo = 320, fHi = 1150, bodyLo = 98, bodyHi = 152;
        if (apertureKind === "cinema") {
          fLo = 200; fHi = 980; bodyLo = 82; bodyHi = 132;
        } else if (apertureKind === "curtain") {
          fLo = 440; fHi = 1650; bodyLo = 110; bodyHi = 175;
        } else if (apertureKind === "portal") {
          fLo = 360; fHi = 1520; bodyLo = 104; bodyHi = 190;
        }
        const apP = clamp(apertureProg, 0, 1);
        apNoiseFilter.frequency.setTargetAtTime(fLo + apP * (fHi - fLo), now, 0.045);
        apNoiseGain.gain.setTargetAtTime(Math.max(0.0001, apVelNorm * 0.064), now, 0.045);

        apBodyOsc.frequency.setTargetAtTime(bodyLo + apP * (bodyHi - bodyLo), now, 0.055);
        apBodyFilter.frequency.setTargetAtTime(210 + apP * 140, now, 0.055);
        apBodyGain.gain.setTargetAtTime(Math.max(0.0001, apVelNorm * 0.024), now, 0.05);

        if (apPanNode) apPanNode.pan.setTargetAtTime(clamp(aperturePan, -0.7, 0.7), now, 0.055);
      }

      if (reframeStep !== -1 && reframeStep !== lastReframeMilestone) {
        if (lastReframeMilestone !== -1 && apertureVel > 0.08) {
          play("reframeLock");
          vibrate("micro");
        }
        lastReframeMilestone = reframeStep;
      }

      if (cinemaLine && !lastCinemaLineSound) {
        lastCinemaLineSound = true;
        play("cinemaLine");
        vibrate("micro");
      } else if (!cinemaLine) {
        lastCinemaLineSound = false;
      }

      clearTimeout(seqIdleTimer);
      seqIdleTimer = setTimeout(() => {
        if (!ctx) return;
        const t = ctx.currentTime;
        if (fpvChestGain) fpvChestGain.gain.setTargetAtTime(0.0001, t, 0.09);
        if (fpvAirGain) fpvAirGain.gain.setTargetAtTime(0.0001, t, 0.09);
        if (fpvRotorGain) fpvRotorGain.gain.setTargetAtTime(0.0001, t, 0.09);
        if (apNoiseGain) apNoiseGain.gain.setTargetAtTime(0.0001, t, 0.08);
        if (apBodyGain) apBodyGain.gain.setTargetAtTime(0.0001, t, 0.08);
      }, 90);
    },

    updateDrawingMotion({ drawVel = 0, drawProg = 0, waterActive = false } = {}) {
      if (waterActive && performance.now() - lastWaterBurstAt > 1150) {
        lastWaterBurstAt = performance.now();
        play("waterRipple");
        vibrate("water");
      }

      if (!audioOn || !ctx || modalDucked || document.hidden) return;
      const now = ctx.currentTime;
      const vNorm = clamp(drawVel * 2.2, 0, 1);

      if (plotNoiseGain && plotNoiseFilter && plotResoGain && plotResoFilter) {
        const p = clamp(drawProg, 0, 1);
        plotNoiseFilter.frequency.setTargetAtTime(1650 + p * 1250, now, 0.045);
        plotNoiseGain.gain.setTargetAtTime(Math.max(0.0001, vNorm * 0.048), now, 0.04);

        plotResoFilter.frequency.setTargetAtTime(640 + p * 440, now, 0.055);
        plotResoGain.gain.setTargetAtTime(Math.max(0.0001, vNorm * 0.018), now, 0.045);
      }

      clearTimeout(drawIdleTimer);
      drawIdleTimer = setTimeout(() => {
        if (!ctx) return;
        const t = ctx.currentTime;
        if (plotNoiseGain) plotNoiseGain.gain.setTargetAtTime(0.0001, t, 0.07);
        if (plotResoGain) plotResoGain.gain.setTargetAtTime(0.0001, t, 0.07);
      }, 80);
    },

    // Micro-índice de papel/madera al iluminar cada palabra en #estudio (sin notas musicales)
    onWordReveal(wordIdx, totalWords) {
      if (wordIdx % 3 === 0) vibrate("word");
      if (!audioOn || !ctx || modalDucked || document.hidden) return;
      if (!canTrigger("word", 48)) return;

      const frac = clamp(wordIdx / Math.max(1, totalWords - 1), 0, 1);
      playMechanicalClick({
        clickHz: 1950 + (wordIdx % 4) * 140,
        bodyHz: 310 + (wordIdx % 3) * 28,
        endBodyHz: 190,
        clickGain: 0.024,
        bodyGain: 0.018,
        dur: 0.015,
        pan: (frac - 0.5) * 0.5,
        room: 0.14,
      });
    },

    // Dial solar en #estudio: clics finos de latón cada 4° + fricción sutil del dial
    onSolarSweep(estP, degVal) {
      const bucket = Math.floor(degVal / 4);
      if (lastSolarDegBucket !== -1 && bucket !== lastSolarDegBucket) {
        play("solarTick");
        vibrate("micro");
      }
      lastSolarDegBucket = bucket;

      if (!audioOn || !ctx || modalDucked || document.hidden) return;
      if (lastSolarPrevP >= 0 && Math.abs(estP - lastSolarPrevP) > 0.001 && apNoiseGain && apNoiseFilter && apPanNode) {
        const now = ctx.currentTime;
        apNoiseFilter.frequency.setTargetAtTime(900 + clamp(estP, 0, 1) * 900, now, 0.05);
        apNoiseGain.gain.setTargetAtTime(0.016, now, 0.05);
        apPanNode.pan.setTargetAtTime((estP - 0.5) * 0.7, now, 0.05);
        clearTimeout(solarIdleTimer);
        solarIdleTimer = setTimeout(() => {
          if (ctx && apNoiseGain) apNoiseGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.09);
        }, 90);
      }
      lastSolarPrevP = estP;
    },

    onScrub(ratio) {
      const r = clamp(ratio, 0, 1);
      if (lastScrubDetentRatio < 0 || Math.abs(r - lastScrubDetentRatio) >= 0.025) {
        lastScrubDetentRatio = r;
        play("scrubDetent", { ratio: r });
        vibrate("tick");
      }
    },

    resetScrub() {
      lastScrubDetentRatio = -1;
    },

    onCurtainReveal() {
      if (audioOn) play("curtainReveal");
      if (!audioOn && !audioArmed && soundBtn) {
        soundBtn.classList.add("is-inviting");
        clearTimeout(inviteTimer);
        inviteTimer = setTimeout(() => {
          if (soundBtn) soundBtn.classList.remove("is-inviting");
        }, 5000);
      }
    },

    setModalDuck(isOpen) {
      modalDucked = !!isOpen;
      if (isOpen) {
        play("modalOpen");
        vibrate("curtain");
      } else {
        vibrate("soft");
        if (audioOn) {
          setTimeout(() => {
            if (audioOn && !modalDucked) play("modalClose");
          }, 180);
        }
      }
      applyMasterEnvelope(false);
    },
  };

  window.FurlanSensory = FurlanSensory;

  /* ---------------------------------------------------------
     Enlace con DOM y permisos del navegador
     --------------------------------------------------------- */
  function bindSensoryDom() {
    soundBtn = document.getElementById("soundToggle");
    soundStateEl = document.querySelector("[data-sound-state]");
    hapticBtn = document.getElementById("hapticToggle");
    hapticStateEl = document.querySelector("[data-haptic-state]");

    if (soundBtn) soundBtn.addEventListener("click", toggleAudio);
    if (hapticBtn) hapticBtn.addEventListener("click", toggleHaptic);
    syncButtonsUI();
  }

  function onFirstGesture(e) {
    hasUserGesture = true;
    if (audioArmed && !audioOn) {
      if (soundBtn && e && e.target && soundBtn.contains(e.target)) return;
      enableAudio({ playAck: false });
    }
  }

  ["pointerdown", "touchstart", "keydown"].forEach((evt) => {
    window.addEventListener(evt, onFirstGesture, { passive: true, capture: true });
  });

  document.addEventListener("visibilitychange", () => {
    if (!ctx) return;
    if (document.hidden) {
      applyMasterEnvelope(true);
    } else if (audioOn && !modalDucked) {
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      applyMasterEnvelope(false);
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindSensoryDom);
  } else {
    bindSensoryDom();
  }
})();
