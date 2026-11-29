/* =========================================================
   FURLAN — CINE DE ARQUITECTURA
   Motor optimizado de proyección, scroll y microinteracciones.
   ========================================================= */
(() => {
  "use strict";

  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const range = (v, a, b) => clamp((v - a) / (b - a));
  const smooth = (t) => t * t * (3 - 2 * t);
  const pad = (n, l = 2) => String(n).padStart(l, "0");
  const setCssVar = (styleObj, cache, name, val) => {
    if (cache[name] !== val) {
      cache[name] = val;
      styleObj.setProperty(name, val);
    }
  };
  const setTextCached = (el, cache, key, val) => {
    if (el && cache[key] !== val) {
      cache[key] = val;
      el.textContent = val;
    }
  };
  const setVisCached = (el, vis) => {
    if (el && el._vis !== vis) {
      el._vis = vis;
      el.style.visibility = vis;
    }
  };
  const setOpacityCached = (el, opStr) => {
    if (el && el._op !== opStr) {
      el._op = opStr;
      el.style.opacity = opStr;
    }
  };

  function createBufferBadge(container, labelPrefix = "Cargando secuencia") {
    if (!container) return null;
    const el = document.createElement("div");
    el.className = "seq-buffer";
    el.setAttribute("aria-hidden", "true");
    el.innerHTML = `<span class="seq-buffer__dot"></span><span class="seq-buffer__txt">${labelPrefix}</span><span class="seq-buffer__pct">0%</span>`;
    container.appendChild(el);
    return {
      el,
      pctEl: el.querySelector(".seq-buffer__pct"),
      visible: false,
      lastPct: -1,
      waitSince: 0,
    };
  }

  function syncBufferBadge(badge, waiting, pct) {
    if (!badge) return;
    if (!waiting) {
      badge.waitSince = 0;
      if (badge.visible) {
        badge.visible = false;
        badge.el.classList.remove("is-visible");
      }
      return;
    }
    const now = performance.now();
    if (!badge.waitSince) badge.waitSince = now;
    if (now - badge.waitSince < 180) return;
    if (!badge.visible) {
      badge.visible = true;
      badge.el.classList.add("is-visible");
    }
    const rounded = Math.max(0, Math.min(99, Math.round(pct || 0)));
    if (badge.pctEl && rounded !== badge.lastPct) {
      badge.lastPct = rounded;
      badge.pctEl.textContent = `${rounded}%`;
    }
  }

  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;
  // Conducción 100% unificada en JS para sincronía exacta de frame entre traslación, clip y telones
  const supportsViewTimeline = false;
  const body = document.body;
  const root = document.documentElement;

  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  window.scrollTo(0, 0);

  let vw = innerWidth, vh = innerHeight;
  root.style.setProperty("--vh", `${vh}px`);

  /* ---------------------------------------------------------
     Perfil adaptativo de red, memoria y grano ligero en Canvas
     --------------------------------------------------------- */
  const netConn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const deviceMemGB = navigator.deviceMemory || 8;
  const isLowMem = deviceMemGB <= 4;
  const isSaveData = !!(netConn && netConn.saveData);
  const netEffType = (netConn && netConn.effectiveType) || "4g";
  const isConstrainedNet = isSaveData || /^(slow-2g|2g|3g)$/i.test(netEffType);

  const BUNDLE_SIZES = {
    "assets/seq/estrenar": { lg: 29074830, md: 23830090, pt: 16116984 },
    "assets/seq/casa-mauro": { lg: 18838068, md: 16736070 },
    "assets/seq/casa-greenville": { lg: 29995132, md: 27212058, pt: 17671942 },
    "assets/seq/casona-lago": { md: 13435574, sm: 7540574 },
    "assets/seq/casa-hudson": { lg: 18322668, md: 16002716 },
    "assets/seq/anacleto": { lg: 33508818, md: 29751324, pt: 22498898 },
  };

  const NET_PROFILE = {
    isLowMem,
    isSaveData,
    isConstrainedNet,
    maxCanvasDpr: isLowMem ? 1.15 : 1.35,
    maxReelDpr: isLowMem ? 1.15 : 1.25,
    fetchConcurrency: isSaveData ? 2 : (isConstrainedNet ? 3 : 6),
    backgroundFetchConcurrency: isSaveData ? 0 : (isConstrainedNet ? 1 : 2),
    bundleConcurrency: isSaveData ? 2 : (isConstrainedNet ? 2 : 3),
    decodeConcurrency: isLowMem ? 1 : 2,
    blobBudgetBytes: (isLowMem ? 160 : 320) * 1024 * 1024,
    bitmapBehind: isLowMem ? 5 : 6,
    bitmapAhead: isLowMem ? 12 : 18,
    reelBitmapBehind: 3,
    reelBitmapAhead: 12,
    keyframeStride: 0,
  };

  function pickOptimalSet({ portraitAllowed = true, targetWidthPx = 1920 } = {}) {
    if (portraitAllowed && vw / Math.max(1, vh) < 0.9) return "pt";
    if (!portraitAllowed && vw <= 900) return "md";
    if (NET_PROFILE.isConstrainedNet || NET_PROFILE.isLowMem || targetWidthPx <= 1480) return "md";
    return "lg";
  }

  // Genera una textura ligera de grano 96x96 una sola vez (reemplaza feTurbulence SVG costoso)
  (function initCanvasGrain() {
    const grainEl = $(".grain");
    if (!grainEl) return;
    try {
      const size = 96;
      const c = document.createElement("canvas");
      c.width = size;
      c.height = size;
      const gctx = c.getContext("2d");
      if (!gctx) return;
      const imgData = gctx.createImageData(size, size);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const v = (Math.random() * 255) | 0;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
      gctx.putImageData(imgData, 0, 0);
      grainEl.style.backgroundImage = `url(${c.toDataURL("image/png")})`;
      grainEl.style.backgroundSize = `${size}px ${size}px`;
    } catch (_) {}
  })();

  /* ---------------------------------------------------------
     Motor unificado de scroll sedoso (60/120/144fps sin conflictos)
     Combina rueda de mouse, trackpad de precisión, tacto 1:1, inercia
     acotada anti-exageración y auto-reproducción híbrida en un único estado.
     --------------------------------------------------------- */
  const scrollContainer = $("#top");
  const isVerticalScroller = () =>
    vw <= 900 || (window.matchMedia && window.matchMedia("(max-aspect-ratio: 1/1)").matches);

  let scrollEnabled = false;
  let isUserTouching = false;
  let isScrollbarDragging = false;
  let navigatingUntil = 0;
  let hybridFrameId = 0;
  let hybridOwnerFrame = -1;
  let activeScrubCount = 0;
  let cachedMaxScroll = 0;

  let scrollCurrentY = 0;
  let scrollTargetY = 0;
  let scrollFilteredTargetY = 0;
  let scrollInputKind = "wheel"; // "wheel" | "trackpad" | "touch" | "programmatic" | "native"
  let trackpadHintUntil = 0;
  let lastWheelEventAt = 0;
  let lastUserScrollInputAt = 0;
  let lastAppliedDomY = -1;
  let actualDomScrollY = 0;
  let isWritingDomScroll = false;

  // Estado táctil 1:1 durante el arrastre + inercia analítica post-soltado
  let touchScrollActive = false;
  let touchGestureLocked = false;
  let touchInertiaActive = false;
  let touchStartX = 0;
  let touchStartY = 0;
  let touchAnchorScrollY = 0;
  let touchLastY = 0;
  let touchLastTime = 0;
  let touchVel = 0;
  let touchInertiaFriction = 2.55;
  let touchTotalDy = 0;
  let touchDirRecorded = false;
  let lastTouchSwipeDir = 0;
  let lastTouchSwipeAt = 0;
  let touchStreak = 0;
  let touchIgnoreGesture = false;
  const touchSamples = [];

  // Animación programática (anclas, barra de scrub, cue de portada)
  const progAnim = {
    active: false,
    fromY: 0,
    toY: 0,
    startTime: 0,
    durationMs: 1000,
    isNavigation: false,
  };

  const readDomScrollY = () =>
    (scrollContainer && isVerticalScroller()) ? scrollContainer.scrollTop : window.scrollY;

  const refreshMaxScroll = () => {
    if (scrollContainer && isVerticalScroller()) {
      cachedMaxScroll = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
    } else {
      cachedMaxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    }
    scrollCurrentY = clamp(scrollCurrentY, 0, cachedMaxScroll);
    scrollTargetY = clamp(scrollTargetY, 0, cachedMaxScroll);
    scrollFilteredTargetY = clamp(scrollFilteredTargetY, 0, cachedMaxScroll);
    return cachedMaxScroll;
  };

  const writeDomScrollY = (val) => {
    const clamped = clamp(val, 0, cachedMaxScroll);
    if (Math.abs(clamped - lastAppliedDomY) > 0.0005 || clamped === 0 || clamped === cachedMaxScroll) {
      lastAppliedDomY = clamped;
      isWritingDomScroll = true;
      if (scrollContainer && isVerticalScroller()) {
        scrollContainer.scrollTop = clamped;
      } else {
        window.scrollTo(0, clamped);
      }
      isWritingDomScroll = false;
    }
    actualDomScrollY = readDomScrollY();
    return clamped;
  };

  const syncScrollFromDom = (domY) => {
    const clamped = clamp(domY, 0, cachedMaxScroll);
    scrollCurrentY = clamped;
    scrollTargetY = clamped;
    scrollFilteredTargetY = clamped;
    lastAppliedDomY = clamped;
    actualDomScrollY = clamped;
  };

  const setActiveHybridSuspended = (suspended) => {
    const y = scrollCurrentY;
    if (typeof sequences !== "undefined") {
      for (let i = 0; i < sequences.length; i++) {
        const s = sequences[i];
        if (!s.isHybrid) continue;
        const endY = s.top + s.len + Math.round(Math.min(vh * 0.13, 105)) + 40;
        if (y + vh >= s.top - 40 && y <= endY) {
          s.autoPlaySuspended = suspended;
        }
      }
    }
    if (typeof traceReels !== "undefined") {
      for (let i = 0; i < traceReels.length; i++) {
        const tr = traceReels[i];
        if (!tr.isHybrid) continue;
        if (y + vh >= tr.top - 40 && y <= tr.top + tr.len + 40) {
          tr.autoPlaySuspended = suspended;
        }
      }
    }
  };

  const cancelAutoAnimationsOnUserInput = () => {
    progAnim.active = false;
    navigatingUntil = 0;
  };

  window.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button === 0) {
      if (e.clientX >= vw - 22) {
        isScrollbarDragging = true;
        cancelAutoAnimationsOnUserInput();
        touchInertiaActive = false;
        touchVel = 0;
      }
    }
  }, { passive: true });

  const endScrollbarDrag = () => {
    if (isScrollbarDragging) {
      isScrollbarDragging = false;
      syncScrollFromDom(readDomScrollY());
    }
  };
  window.addEventListener("pointerup", endScrollbarDrag, { passive: true });
  window.addEventListener("pointercancel", endScrollbarDrag, { passive: true });
  window.addEventListener("blur", endScrollbarDrag, { passive: true });

  const handleExternalScrollEvent = () => {
    if (isWritingDomScroll) return;
    const domY = readDomScrollY();
    if (isScrollbarDragging || Math.abs(domY - lastAppliedDomY) > 2.5) {
      const prevY = scrollCurrentY;
      syncScrollFromDom(domY);
      progAnim.active = false;
      touchInertiaActive = false;
      touchVel = 0;
      if (domY < prevY - 1.5) setActiveHybridSuspended(true);
      else if (domY > prevY + 1.5) setActiveHybridSuspended(false);
    }
    if (typeof wakeLoop === "function") wakeLoop();
  };
  window.addEventListener("scroll", handleExternalScrollEvent, { passive: true });
  if (scrollContainer) scrollContainer.addEventListener("scroll", handleExternalScrollEvent, { passive: true });

  window.addEventListener("wheel", (e) => {
    if (reduce || !scrollEnabled || e.ctrlKey) return;
    if (body.classList.contains("is-loading") || body.classList.contains("modal-open")) return;
    if (e.target && e.target.closest && e.target.closest("[data-vmodal]")) return;
    if (Math.abs(e.deltaY) < 0.01) return;

    if (e.cancelable) e.preventDefault();
    cancelAutoAnimationsOnUserInput();
    touchInertiaActive = false;
    touchVel = 0;
    refreshMaxScroll();

    const now = performance.now();
    lastUserScrollInputAt = now;
    let rawDelta = e.deltaY;
    if (e.deltaMode === 1) rawDelta *= 36;
    else if (e.deltaMode === 2) rawDelta *= vh * 0.85;

    // Distingue trackpad de precisión vs rueda discreta de mouse sin saltos de modo a mitad del gesto
    const absRaw = Math.abs(e.deltaY);
    const dtWheel = now - lastWheelEventAt;
    lastWheelEventAt = now;
    const isExactMouseNotch = (e.deltaMode !== 0)
      || (e.deltaX === 0 && absRaw >= 96 && (absRaw % 100 === 0 || absRaw % 120 === 0));
    if (!isExactMouseNotch && (absRaw < 90 || e.deltaX !== 0 || dtWheel < 26)) {
      trackpadHintUntil = now + 500;
    }
    const isTrackpad = !isExactMouseNotch && (now < trackpadHintUntil || absRaw < 90 || !Number.isInteger(e.deltaY));
    scrollInputKind = isTrackpad ? "trackpad" : "wheel";

    if (rawDelta < -0.2) setActiveHybridSuspended(true);
    else if (rawDelta > 1.5) setActiveHybridSuspended(false);

    const baseMult = isTrackpad ? 1.0 : 1.0;
    const maxSingle = Math.max(240, vh * 0.34);
    let delta = Math.sign(rawDelta) * Math.min(Math.abs(rawDelta) * baseMult, maxSingle);

    const lead = scrollTargetY - scrollCurrentY;
    const maxLead = isTrackpad ? Math.max(520, vh * 0.72) : Math.max(580, vh * 0.82);

    if (Math.sign(delta) !== Math.sign(lead) && Math.abs(lead) > 1) {
      // Cambio de dirección instantáneo y limpio
      scrollTargetY = clamp(scrollCurrentY + delta, 0, cachedMaxScroll);
      scrollFilteredTargetY = scrollCurrentY + (scrollFilteredTargetY - scrollCurrentY) * 0.2;
    } else {
      const sameLead = Math.max(0, Math.sign(delta) * lead);
      const ratio = clamp(sameLead / maxLead, 0, 1);
      const cushion = ratio < 0.58 ? 1 : Math.max(0.08, 1 - Math.pow((ratio - 0.58) / 0.42, 1.35));
      scrollTargetY = clamp(scrollTargetY + delta * cushion, 0, cachedMaxScroll);
      scrollTargetY = clamp(scrollTargetY, Math.max(0, scrollCurrentY - maxLead), Math.min(cachedMaxScroll, scrollCurrentY + maxLead));
    }

    if (typeof wakeLoop === "function") wakeLoop();
  }, { passive: false });

  window.addEventListener("keydown", (e) => {
    if (reduce || !scrollEnabled) return;
    if (body.classList.contains("is-loading") || body.classList.contains("modal-open")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target;
    if (target && target.closest && target.closest("input, textarea, select, [contenteditable], .seq__scrub, [data-vmodal]")) return;

    let delta = 0;
    let isJump = false;
    if (e.key === "ArrowDown") delta = Math.max(100, vh * 0.14);
    else if (e.key === "ArrowUp") delta = -Math.max(100, vh * 0.14);
    else if (e.key === "PageDown" || (e.key === " " && !e.shiftKey)) delta = vh * 0.82;
    else if (e.key === "PageUp" || (e.key === " " && e.shiftKey)) delta = -vh * 0.82;
    else if (e.key === "Home") { delta = -cachedMaxScroll; isJump = true; }
    else if (e.key === "End") { delta = cachedMaxScroll; isJump = true; }
    else return;

    e.preventDefault();
    refreshMaxScroll();
    if (delta < 0) setActiveHybridSuspended(true);
    else if (delta > 0) setActiveHybridSuspended(false);

    if (isJump) {
      scrollToTarget(e.key === "Home" ? 0 : cachedMaxScroll, { duration: 1.05, isNavigation: true });
    } else {
      cancelAutoAnimationsOnUserInput();
      touchInertiaActive = false;
      touchVel = 0;
      scrollInputKind = "wheel";
      const maxLead = Math.max(600, vh * 0.9);
      scrollTargetY = clamp(scrollTargetY + delta, 0, cachedMaxScroll);
      scrollTargetY = clamp(scrollTargetY, Math.max(0, scrollCurrentY - maxLead), Math.min(cachedMaxScroll, scrollCurrentY + maxLead));
      if (typeof wakeLoop === "function") wakeLoop();
    }
  });

  window.addEventListener("touchstart", (e) => {
    isUserTouching = true;
    if (reduce || !scrollEnabled || !e.touches) return;
    if (e.touches.length !== 1) {
      touchScrollActive = false;
      touchGestureLocked = false;
      touchInertiaActive = false;
      touchVel = 0;
      return;
    }
    const target = e.target;
    const blocked = body.classList.contains("is-loading")
      || body.classList.contains("modal-open")
      || !!(target && target.closest && target.closest("[data-vmodal], input, textarea, select"));
    if (blocked) {
      touchScrollActive = false;
      touchGestureLocked = false;
      touchIgnoreGesture = true;
      return;
    }
    cancelAutoAnimationsOnUserInput();
    touchInertiaActive = false;
    touchVel = 0;
    refreshMaxScroll();
    const cur = scrollCurrentY;
    touchAnchorScrollY = cur;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
    touchLastY = touchStartY;
    touchLastTime = performance.now();
    touchTotalDy = 0;
    touchDirRecorded = false;
    touchSamples.length = 0;
    touchSamples.push({ t: touchLastTime, y: touchStartY });
    touchScrollActive = true;
    touchGestureLocked = false;
    touchIgnoreGesture = false;
  }, { passive: true });

  window.addEventListener("touchmove", (e) => {
    if (!e.touches || !e.touches[0] || reduce || !scrollEnabled) return;
    const cx = e.touches[0].clientX;
    const cy = e.touches[0].clientY;

    if (!touchScrollActive || touchIgnoreGesture || e.touches.length !== 1) return;
    if (activeScrubCount > 0) {
      touchScrollActive = false;
      touchGestureLocked = false;
      return;
    }
    if (!touchGestureLocked) {
      const dx = cx - touchStartX;
      const dy = cy - touchStartY;
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        touchIgnoreGesture = true;
        touchScrollActive = false;
        return;
      }
      if (Math.abs(dy) > 5 && Math.abs(dy) >= Math.abs(dx) * 1.05) {
        touchGestureLocked = true;
        touchStartY = cy;
        touchLastY = cy;
        touchAnchorScrollY = scrollCurrentY;
        touchLastTime = performance.now();
        touchSamples.length = 0;
        touchSamples.push({ t: touchLastTime, y: cy });
        scrollInputKind = "touch";
      } else {
        return;
      }
    }

    if (e.cancelable) e.preventDefault();
    const now = performance.now();
    const rawDy = touchLastY - cy;
    touchTotalDy += rawDy;
    if (!touchDirRecorded && Math.abs(rawDy) > 1) {
      const dir = Math.sign(rawDy);
      if (dir === lastTouchSwipeDir && (now - lastTouchSwipeAt) < 460) {
        touchStreak = Math.min(4, touchStreak + 1);
      } else {
        touchStreak = 1;
      }
      lastTouchSwipeDir = dir;
      touchDirRecorded = true;
    }

    if (rawDy < -1.5) setActiveHybridSuspended(true);
    else if (rawDy > 1.5) setActiveHybridSuspended(false);

    // Seguimiento 1:1 exacto al dedo (cero lag o elástico mientras hay contacto)
    const nextY = clamp(touchAnchorScrollY + (touchStartY - cy), 0, cachedMaxScroll);
    scrollTargetY = nextY;
    scrollFilteredTargetY = nextY;

    touchSamples.push({ t: now, y: cy });
    while (touchSamples.length > 12 || (touchSamples.length > 2 && now - touchSamples[0].t > 110)) {
      touchSamples.shift();
    }

    touchLastY = cy;
    touchLastTime = now;
    if (typeof wakeLoop === "function") wakeLoop();
  }, { passive: false });

  const endTouchScroll = () => {
    isUserTouching = false;
    if (touchScrollActive && touchGestureLocked) {
      const now = performance.now();
      const sinceMove = now - touchLastTime;
      lastTouchSwipeAt = now;

      let releaseVel = 0;
      if (sinceMove <= 75 && touchSamples.length >= 2) {
        const newest = touchSamples[touchSamples.length - 1];
        let oldest = touchSamples[0];
        for (let i = touchSamples.length - 2; i >= 0; i--) {
          if (newest.t - touchSamples[i].t >= 18) {
            oldest = touchSamples[i];
            if (newest.t - oldest.t >= 60) break;
          }
        }
        const dtMs = newest.t - oldest.t;
        if (dtMs >= 10) {
          releaseVel = ((oldest.y - newest.y) / dtMs) * 1000;
        }
      }

      const absVel = Math.abs(releaseVel);
      if (absVel > 35) {
        // Suavizado anti-exageración solo en la inercia post-soltado
        const knee = 1450;
        const longTravel = Math.abs(touchTotalDy) > Math.max(150, vh * 0.22);
        const intentionalFast = touchStreak >= 2 || (longTravel && absVel > 1650);
        const maxFlingVel = intentionalFast ? Math.max(3200, vh * 3.85) : Math.max(2450, vh * 2.95);
        touchInertiaFriction = intentionalFast ? 2.35 : 2.65;
        if (absVel <= knee) {
          touchVel = releaseVel;
        } else {
          touchVel = Math.sign(releaseVel) * (knee + (maxFlingVel - knee) * Math.tanh((absVel - knee) / (maxFlingVel - knee)));
        }
        touchInertiaActive = true;
        scrollInputKind = "touch";
        if (touchVel < -40) setActiveHybridSuspended(true);
        else if (touchVel > 40) setActiveHybridSuspended(false);
        if (typeof wakeLoop === "function") wakeLoop();
      } else {
        touchVel = 0;
        touchInertiaActive = false;
      }
    }
    touchSamples.length = 0;
    touchScrollActive = false;
    touchGestureLocked = false;
    touchIgnoreGesture = false;
  };
  window.addEventListener("touchend", endTouchScroll, { passive: true });
  window.addEventListener("touchcancel", endTouchScroll, { passive: true });

  const scrollY = () => {
    if (reduce) return readDomScrollY();
    return scrollCurrentY;
  };

  function scrollToTarget(target, opts = {}) {
    touchInertiaActive = false;
    touchVel = 0;
    touchScrollActive = false;
    touchGestureLocked = false;
    refreshMaxScroll();

    const el = typeof target === "string" ? $(target) : target;
    const rawY = typeof target === "number" ? target : (el ? el.getBoundingClientRect().top + readDomScrollY() : 0);
    const y = clamp(rawY, 0, cachedMaxScroll);

    if (opts.isNavigation) {
      const durMs = Math.round(((opts.duration || 1.25) + 0.2) * 1000);
      navigatingUntil = opts.immediate ? 0 : (performance.now() + durMs);
    }

    if (reduce || opts.immediate) {
      progAnim.active = false;
      syncScrollFromDom(y);
      writeDomScrollY(y);
    } else {
      progAnim.active = true;
      progAnim.fromY = scrollCurrentY;
      progAnim.toY = y;
      progAnim.startTime = performance.now();
      progAnim.durationMs = Math.max(120, Math.round((opts.duration || 1.15) * 1000));
      progAnim.isNavigation = !!opts.isNavigation;
      scrollInputKind = "programmatic";
    }
    if (typeof wakeLoop === "function") wakeLoop();
  }

  function bindTimelineScrub(scrubEl, onSeek, onStateChange) {
    if (!scrubEl) return;
    let activeId = null;
    let pointerType = "mouse";
    let startX = 0;
    let startY = 0;
    let dragging = false;

    const ratioFromClientX = (clientX) => {
      const rect = scrubEl.getBoundingClientRect();
      if (!rect.width) return null;
      return clamp((clientX - rect.left) / rect.width);
    };

    let isLocalScrubbing = false;
    const setScrubbing = (active) => {
      const next = !!active;
      if (next !== isLocalScrubbing) {
        isLocalScrubbing = next;
        activeScrubCount = Math.max(0, activeScrubCount + (next ? 1 : -1));
      }
      scrubEl.classList.toggle("is-scrubbing", next);
      if (onStateChange) onStateChange(next);
    };

    scrubEl.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
      activeId = e.pointerId;
      pointerType = e.pointerType || "mouse";
      startX = e.clientX;
      startY = e.clientY;

      if (pointerType === "mouse") {
        e.preventDefault();
        e.stopPropagation();
        dragging = true;
        try { scrubEl.setPointerCapture(e.pointerId); } catch (_) {}
        setScrubbing(true);
        const r = ratioFromClientX(e.clientX);
        if (r !== null) onSeek(r, { immediate: false });
      } else {
        dragging = false;
      }
    }, { passive: false });

    scrubEl.addEventListener("pointermove", (e) => {
      if (activeId !== e.pointerId) return;
      if (!dragging) {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx) * 1.1) {
          activeId = null;
          return;
        }
        if (Math.abs(dx) > 6 && Math.abs(dx) >= Math.abs(dy) * 1.15) {
          dragging = true;
          try { scrubEl.setPointerCapture(e.pointerId); } catch (_) {}
          setScrubbing(true);
        } else {
          return;
        }
      }
      e.preventDefault();
      e.stopPropagation();
      const r = ratioFromClientX(e.clientX);
      if (r !== null) onSeek(r, { immediate: true });
    }, { passive: false });

    const endScrub = (e) => {
      if (activeId !== e.pointerId) return;
      const wasDragging = dragging;
      activeId = null;
      dragging = false;
      if (wasDragging) {
        try { scrubEl.releasePointerCapture(e.pointerId); } catch (_) {}
        setScrubbing(false);
      }
    };
    scrubEl.addEventListener("pointerup", endScrub);
    scrubEl.addEventListener("pointercancel", endScrub);
    scrubEl.addEventListener("lostpointercapture", () => {
      if (activeId !== null || dragging) {
        activeId = null;
        dragging = false;
        setScrubbing(false);
      }
    });
  }

  /* ---------------------------------------------------------
     Cursor con anillo óptico inercial y atracción magnética
     --------------------------------------------------------- */
  const cursor = $(".cursor");
  const cursorRing = $(".cursor__ring");
  const cursorLabel = $(".cursor__label");
  let mx = -200, my = -200, cx = -200, cy = -200, rx = -200, ry = -200;
  let normMx = 0, normMy = 0;

  function bindCursorTarget(el) {
    if (!finePointer || !cursor || !el) return;
    el.addEventListener("mouseenter", () => {
      const label = el.dataset.cursor;
      if (label) {
        cursorLabel.textContent = label;
        body.classList.add("cursor-label");
      } else {
        body.classList.add("cursor-link");
      }
      playTactileTick(740, 0.015, 0.01);
    });
    el.addEventListener("mouseleave", () => {
      body.classList.remove("cursor-label", "cursor-link");
    });
  }

  if (finePointer && cursor) {
    body.classList.add("has-cursor");
    addEventListener("mousemove", (e) => {
      mx = e.clientX;
      my = e.clientY;
      normMx = (mx / Math.max(1, vw) - 0.5) * 2;
      normMy = (my / Math.max(1, vh) - 0.5) * 2;
    }, { passive: true });

    $$("a, button, .seq__scrub, [data-cursor]").forEach(bindCursorTarget);

    $$("[data-magnetic]").forEach((el) => {
      const strength = parseFloat(el.dataset.magnetic) || 0.22;
      el.addEventListener("mousemove", (e) => {
        if (reduce) return;
        const r = el.getBoundingClientRect();
        const dx = (e.clientX - (r.left + r.width * 0.5)) * strength;
        const dy = (e.clientY - (r.top + r.height * 0.5)) * strength;
        el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      }, { passive: true });
      el.addEventListener("mouseleave", () => {
        el.style.transform = "";
      });
    });
  }

  /* ---------------------------------------------------------
     Texto palabra por palabra (nítido, sin desenfoque)
     --------------------------------------------------------- */
  function splitWords(el) {
    const nodes = Array.from(el.childNodes);
    el.textContent = "";
    const allWords = [];
    nodes.forEach((n) => {
      const isEl = n.nodeType === 1;
      const words = n.textContent.split(/\s+/).filter(Boolean);
      words.forEach((w) => {
        allWords.push({ w, isEl, tag: isEl ? n.tagName.toLowerCase() : null });
      });
    });

    allWords.forEach((item, idx) => {
      const s = document.createElement("span");
      s.className = "wd";
      if (item.isEl) {
        const inner = document.createElement(item.tag);
        inner.textContent = item.w;
        s.appendChild(inner);
      } else {
        s.textContent = item.w;
      }
      el.appendChild(s);
      if (idx < allWords.length - 1) el.appendChild(document.createTextNode(" "));
    });
  }

  const wordBlocks = $$("[data-words]").map((el) => {
    splitWords(el);
    return { el, words: $$(".wd", el), lastP: -1 };
  });

  const lineBlocks = $$("[data-lines]").map((el) => ({
    el,
    lines: $$(".ln", el),
  }));

  const smootherstep = (t) => t * t * t * (t * (t * 6 - 15) + 10);

  // Curva C1 continua: arranque suave con derivada 0 en pStart, enlace sin salto de velocidad en pBlend y pendiente constante hasta pEnd
  function smoothEntryProg(p, pStart, pBlend, pEnd) {
    if (p <= pStart) return 0;
    if (p >= pEnd) return 1;
    const spanBlend = Math.max(0.01, pBlend - pStart);
    const m = 1 / Math.max(0.01, pEnd - 0.5 * (pStart + pBlend));
    if (p < pBlend) {
      const u = (p - pStart) / spanBlend;
      return 0.5 * m * spanBlend * u * u;
    }
    return 0.5 * m * spanBlend + m * (p - pBlend);
  }

  /* ---------------------------------------------------------
     MOTOR HÍBRIDO UNIFICADO DE AUTO-REPRODUCCIÓN
     Devuelve la especificación activa para integrarla en el paso único de scroll.
     --------------------------------------------------------- */
  function getActiveHybridSpec(y, now) {
    if (reduce || !scrollEnabled || now < navigatingUntil) return null;
    if (typeof sequences !== "undefined") {
      for (let i = 0; i < sequences.length; i++) {
        const spec = sequences[i].getHybridAutoPlaySpec(y, now);
        if (spec) return spec;
      }
    }
    if (typeof traceReels !== "undefined") {
      for (let i = 0; i < traceReels.length; i++) {
        const spec = traceReels[i].getHybridAutoPlaySpec(y, now);
        if (spec) return spec;
      }
    }
    return null;
  }

  /* ---------------------------------------------------------
     BANCO DE FRAMES & PLANIFICADOR INTELIGENTE DE CARGA
     Almacena Blobs comprimidos en RAM + ventana deslizante de ImageBitmaps
     pre-decodificados en segundo plano (sin evicción ni trabas de CPU).
     --------------------------------------------------------- */
  const frameBanks = new Map();
  let totalBlobBytes = 0;
  let isPreloaderDone = false;
  const supportsImageBitmap = typeof window.createImageBitmap === "function";

  function decodeBlobToDrawable(blob) {
    if (supportsImageBitmap) {
      return createImageBitmap(blob);
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        const done = () => {
          URL.revokeObjectURL(url);
          resolve(img);
        };
        if (img.decode) img.decode().then(done, done);
        else done();
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("img decode error"));
      };
      img.src = url;
    });
  }

  class FrameBank {
    constructor(src, count, version, set) {
      this.key = `${src}|${set}`;
      this.src = src;
      this.count = Math.max(1, count);
      this.version = version || "";
      this.set = set;
      this.vParam = this.version ? `?v=${this.version}` : "";

      this.blobs = new Array(this.count).fill(null);
      this.bitmaps = new Array(this.count).fill(null);
      this.failed = new Uint8Array(this.count);
      this.retries = new Uint8Array(this.count);
      this.fetching = new Set();
      this.decoding = new Set();
      this.queuedDecode = new Set();
      this.blobBytes = 0;
      this.lastAnchor = 0;
      this.lastUseAt = performance.now();
      this.decodeGen = 0;
      this.listeners = new Set();
      this.bundleExpectedBytes = (BUNDLE_SIZES[src] && BUNDLE_SIZES[src][set]) || (this.count * 65536);
      this.bundleBytesTotal = this.bundleExpectedBytes;
      this.bundleBytesLoaded = 0;
      this.bundleActive = false;
      this.bundleDone = false;
      this.bundleFailed = false;
      this.bundlePromise = null;
    }

    urlFor(idx) {
      return `${this.src}/${this.set}/${pad(idx + 1, 4)}.webp${this.vParam}`;
    }

    bundleUrl() {
      return `${this.src}/${this.set}.fseq${this.vParam}`;
    }

    subscribe(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    notify(idx, isBitmap) {
      this.listeners.forEach((fn) => fn(idx, isBitmap));
    }

    hasData(idx) {
      return !!(this.bitmaps[idx] || this.blobs[idx] || this.failed[idx]);
    }

    contiguousLoadedFrom(startIdx = 0) {
      let c = 0;
      for (let i = startIdx; i < this.count; i++) {
        if (this.blobs[i] || this.bitmaps[i] || this.failed[i]) c++;
        else break;
      }
      return c;
    }

    contiguousDecodedFrom(startIdx = 0) {
      let c = 0;
      for (let i = startIdx; i < this.count; i++) {
        if (this.bitmaps[i] || this.failed[i]) c++;
        else break;
      }
      return c;
    }

    hasContiguousBlobs(startIdx, minContigFrames = 24) {
      const s = clamp(Math.round(startIdx), 0, this.count - 1);
      const remaining = (this.count - 1) - s;
      const needContig = Math.min(remaining, minContigFrames);
      for (let i = 0; i <= needContig; i++) {
        const idx = s + i;
        if (!this.blobs[idx] && !this.bitmaps[idx] && !this.failed[idx]) return false;
      }
      return true;
    }

    hasReadyBuffer(startIdx, minContigFrames = 24, minDecodedFrames = 10) {
      const s = clamp(Math.round(startIdx), 0, this.count - 1);
      const remaining = (this.count - 1) - s;
      const needContig = Math.min(remaining, minContigFrames);
      let decodedOk = 0;
      let allBlobsReady = true;
      for (let i = 0; i <= needContig; i++) {
        const idx = s + i;
        if (this.bitmaps[idx] || this.failed[idx]) {
          if (i < minDecodedFrames) decodedOk++;
        } else if (!this.blobs[idx]) {
          allBlobsReady = false;
          return false;
        }
      }
      const needDecoded = allBlobsReady && (this.bundleDone || minContigFrames >= 20)
        ? Math.min(remaining + 1, 2)
        : Math.min(remaining + 1, minDecodedFrames);
      return decodedOk >= needDecoded;
    }

    getBufferPercent(startIdx, targetFrames = 36) {
      const s = clamp(Math.round(startIdx), 0, this.count - 1);
      const span = Math.max(1, Math.min(this.count - s, targetFrames));
      let readyCount = 0;
      for (let i = 0; i < span; i++) {
        const idx = s + i;
        if (this.bitmaps[idx] || this.failed[idx]) readyCount += 1;
        else if (this.blobs[idx]) readyCount += 0.72;
      }
      return (readyCount / span) * 100;
    }

    hasContiguousAhead(startIdx, minAhead = 6) {
      return this.hasReadyBuffer(startIdx, minAhead, 3);
    }

    storeBlob(idx, blob) {
      if (!blob) return;
      if (!this.blobs[idx]) {
        this.blobs[idx] = blob;
        this.blobBytes += blob.size;
        totalBlobBytes += blob.size;
      }
      this.lastUseAt = performance.now();
      this.notify(idx, false);
    }

    releaseBitmapAt(idx) {
      const bm = this.bitmaps[idx];
      if (!bm) return;
      if (typeof bm.close === "function") {
        try { bm.close(); } catch (_) {}
      }
      this.bitmaps[idx] = null;
    }

    releaseBitmaps(keepHead = false) {
      this.decodeGen++;
      for (let i = 0; i < this.count; i++) {
        if (keepHead && i === 0) continue;
        if (this.bitmaps[i]) this.releaseBitmapAt(i);
      }
      this.decoding.clear();
      this.queuedDecode.clear();
    }

    releaseBlobs(keepHead = 24) {
      const start = keepHead === true ? 24 : (keepHead === false ? 0 : Math.max(0, keepHead));
      let freed = false;
      for (let i = start; i < this.count; i++) {
        const b = this.blobs[i];
        if (b) {
          this.blobBytes -= b.size;
          totalBlobBytes = Math.max(0, totalBlobBytes - b.size);
          this.blobs[i] = null;
          freed = true;
        }
      }
      if (freed) {
        this.bundleDone = false;
        this.bundleBytesLoaded = 0;
        this.bundlePromise = null;
      }
    }

    pruneWindow(anchorIdx, behind, ahead) {
      const minKeep = Math.max(0, anchorIdx - behind - 2);
      const maxKeep = Math.min(this.count - 1, anchorIdx + ahead + 3);
      const stride = NET_PROFILE.keyframeStride;
      for (let i = 0; i < this.count; i++) {
        if (i < minKeep || i > maxKeep) {
          if (stride && (i === 0 || i % stride === 0)) continue;
          if (this.bitmaps[i]) this.releaseBitmapAt(i);
        }
      }
    }

    getBestDrawable(idx) {
      this.lastUseAt = performance.now();
      const bm = this.bitmaps[idx];
      if (bm) return { img: bm, exact: true, frameIdx: idx };

      if (this.blobs[idx] && !this.decoding.has(idx)) {
        AssetScheduler.enqueueDecode(this, idx, true);
      }

      for (let d = 1; d < this.count; d++) {
        if (idx - d >= 0 && this.bitmaps[idx - d]) {
          return { img: this.bitmaps[idx - d], exact: false, frameIdx: idx - d };
        }
        if (idx + d < this.count && this.bitmaps[idx + d]) {
          return { img: this.bitmaps[idx + d], exact: false, frameIdx: idx + d };
        }
      }
      return null;
    }
  }

  function getFrameBank(src, count, version, set) {
    const key = `${src}|${set}`;
    let bank = frameBanks.get(key);
    if (!bank || bank.version !== (version || "") || bank.count !== count) {
      if (bank) {
        bank.releaseBitmaps();
        bank.releaseBlobs(false);
      }
      bank = new FrameBank(src, count, version, set);
      frameBanks.set(key, bank);
    }
    return bank;
  }

  const FSEQ_CACHE_NAME = "furlan-fseq-v1";

  const AssetScheduler = (() => {
    const sources = [];
    const decodeQueue = [];
    let activeFetches = 0;
    let activeDecodes = 0;
    let pumpScheduled = false;
    let lastSweep = 0;
    let lastHeroProgressEmit = 0;
    let cacheHandlePromise = null;

    function getCacheHandle() {
      if (NET_PROFILE.isLowMem || typeof caches === "undefined") return Promise.resolve(null);
      if (!cacheHandlePromise) {
        cacheHandlePromise = caches.open(FSEQ_CACHE_NAME).catch(() => null);
      }
      return cacheHandlePromise;
    }

    function parseWholeFseqBuffer(bank, buffer) {
      const bytes = new Uint8Array(buffer);
      if (bytes.byteLength < 12) throw new Error("FSEQ too short");
      if (bytes[0] !== 0x46 || bytes[1] !== 0x53 || bytes[2] !== 0x45 || bytes[3] !== 0x51) {
        throw new Error("Invalid FSEQ magic");
      }
      const dv = new DataView(buffer, 0, 12);
      const count = dv.getUint32(8, true);
      const headerSize = 12 + count * 4;
      if (bytes.byteLength < headerSize) throw new Error("FSEQ truncated header");

      const lenView = new DataView(buffer, 12, count * 4);
      let offset = headerSize;
      for (let i = 0; i < count && i < bank.count; i++) {
        const flen = lenView.getUint32(i * 4, true);
        if (offset + flen > bytes.byteLength) break;
        const blob = new Blob([bytes.subarray(offset, offset + flen)], { type: "image/webp" });
        bank.storeBlob(i, blob);
        offset += flen;
      }
    }

    async function loadBundleForBank(bank, { priority = "auto", onProgress = null } = {}) {
      if (bank.bundleDone) return true;
      if (bank.bundleFailed) return false;
      if (bank.bundlePromise) return bank.bundlePromise;

      bank.bundleActive = true;
      const url = bank.bundleUrl();

      bank.bundlePromise = (async () => {
        try {
          const cache = await getCacheHandle();
          if (cache) {
            const cached = await cache.match(url);
            if (cached) {
              const buf = await cached.arrayBuffer();
              bank.bundleBytesTotal = Math.max(1, buf.byteLength);
              bank.bundleBytesLoaded = buf.byteLength;
              parseWholeFseqBuffer(bank, buf);
              bank.bundleDone = true;
              bank.bundleActive = false;
              if (onProgress) onProgress(bank);
              schedulePump();
              return true;
            }
          }

          let res = null;
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              res = await fetch(url, priority === "high" ? { priority: "high" } : {});
              if (res.ok) break;
              if (res.status === 404) break;
            } catch (_) {
              if (attempt === 1) throw _;
            }
            await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
          }

          if (!res || !res.ok) {
            throw new Error(`FSEQ HTTP ${res ? res.status : "ERR"}`);
          }

          const cl = parseInt(res.headers.get("content-length") || "0", 10);
          if (cl > 0) bank.bundleBytesTotal = cl;

          if (!res.body || !res.body.getReader) {
            const buf = await res.arrayBuffer();
            bank.bundleBytesTotal = Math.max(1, buf.byteLength);
            bank.bundleBytesLoaded = buf.byteLength;
            parseWholeFseqBuffer(bank, buf);
            if (cache) {
              cache.put(url, new Response(buf, { headers: { "Content-Type": "application/octet-stream" } })).catch(() => {});
            }
            bank.bundleDone = true;
            bank.bundleActive = false;
            if (onProgress) onProgress(bank);
            schedulePump();
            return true;
          }

          const reader = res.body.getReader();
          const saveChunks = cache ? [] : null;
          let carry = new Uint8Array(0);
          let headerParsed = false;
          let frameCount = 0;
          let lengths = null;
          let frameIdx = 0;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || !value.byteLength) continue;

            if (saveChunks) saveChunks.push(value);
            bank.bundleBytesLoaded += value.byteLength;

            let buf;
            if (carry.length > 0) {
              buf = new Uint8Array(carry.length + value.byteLength);
              buf.set(carry, 0);
              buf.set(value, carry.length);
            } else {
              buf = value;
            }

            let pos = 0;
            if (!headerParsed && buf.length >= 12) {
              if (buf[0] !== 0x46 || buf[1] !== 0x53 || buf[2] !== 0x45 || buf[3] !== 0x51) {
                throw new Error("Invalid FSEQ stream");
              }
              const dv = new DataView(buf.buffer, buf.byteOffset, 12);
              frameCount = dv.getUint32(8, true);
              const headerSize = 12 + frameCount * 4;
              if (buf.length >= headerSize) {
                lengths = new Uint32Array(frameCount);
                const lenView = new DataView(buf.buffer, buf.byteOffset + 12, frameCount * 4);
                let dataBytes = 0;
                for (let i = 0; i < frameCount; i++) {
                  const fl = lenView.getUint32(i * 4, true);
                  lengths[i] = fl;
                  dataBytes += fl;
                }
                bank.bundleBytesTotal = headerSize + dataBytes;
                pos = headerSize;
                headerParsed = true;
              }
            }

            if (headerParsed && lengths) {
              while (frameIdx < frameCount && frameIdx < bank.count) {
                const need = lengths[frameIdx];
                if (pos + need > buf.length) break;
                const blob = new Blob([buf.subarray(pos, pos + need)], { type: "image/webp" });
                bank.storeBlob(frameIdx, blob);
                pos += need;
                frameIdx++;
              }
            }

            carry = pos < buf.length ? buf.slice(pos) : new Uint8Array(0);
            if (onProgress) onProgress(bank);
            if (typeof window.__onBankProgress === "function") window.__onBankProgress(bank);
          }

          if (cache && saveChunks) {
            const fullBlob = new Blob(saveChunks, { type: "application/octet-stream" });
            cache.put(url, new Response(fullBlob)).catch(() => {});
          }

          bank.bundleBytesLoaded = Math.max(bank.bundleBytesLoaded, bank.bundleBytesTotal);
          bank.bundleDone = true;
          bank.bundleActive = false;
          if (onProgress) onProgress(bank);
          if (typeof window.__onBankProgress === "function") window.__onBankProgress(bank);
          schedulePump();
          return true;
        } catch (_) {
          bank.bundleActive = false;
          bank.bundleFailed = true;
          schedulePump();
          return false;
        }
      })();

      return bank.bundlePromise;
    }

    function registerSource(srcObj) {
      if (!sources.includes(srcObj)) sources.push(srcObj);
    }

    function pickNextFrameFromJob(job) {
      const { bank, anchor, start, end } = job;
      if (bank.bundleActive || bank.bundleDone) return -1;
      const a = clamp(Math.round(anchor), start, end);
      for (let i = a; i <= end; i++) {
        if (!bank.hasData(i) && !bank.fetching.has(i)) return i;
      }
      for (let i = a - 1; i >= start; i--) {
        if (!bank.hasData(i) && !bank.fetching.has(i)) return i;
      }
      return -1;
    }

    function gatherJobs() {
      const y = scrollY();
      const jobs = [];
      for (let i = 0; i < sources.length; i++) {
        const list = sources[i].getLoadJobs(y, vh);
        for (let j = 0; j < list.length; j++) jobs.push(list[j]);
      }
      jobs.sort((a, b) => a.priority - b.priority || a.distance - b.distance);
      return jobs;
    }

    function enqueueDecode(bank, idx, urgent = false, priorityScore = 1) {
      if (bank.bitmaps[idx] || bank.decoding.has(idx) || bank.queuedDecode.has(idx) || !bank.blobs[idx]) return;
      bank.queuedDecode.add(idx);
      const item = { bank, idx, urgent: !!urgent, priorityScore };
      if (urgent) {
        decodeQueue.unshift(item);
      } else {
        decodeQueue.push(item);
      }
      if (decodeQueue.length > 72) {
        const dropped = decodeQueue.pop();
        if (dropped) dropped.bank.queuedDecode.delete(dropped.idx);
      }
      pumpDecodes();
    }

    function pumpDecodes() {
      while (activeDecodes < NET_PROFILE.decodeConcurrency && decodeQueue.length > 0) {
        const item = decodeQueue.shift();
        const { bank, idx } = item;
        bank.queuedDecode.delete(idx);
        if (!bank.blobs[idx] || bank.bitmaps[idx] || bank.decoding.has(idx)) continue;
        bank.decoding.add(idx);
        activeDecodes++;
        const gen = bank.decodeGen;
        decodeBlobToDrawable(bank.blobs[idx])
          .then((drawable) => {
            bank.decoding.delete(idx);
            activeDecodes--;
            if (gen !== bank.decodeGen) {
              if (drawable && typeof drawable.close === "function") {
                try { drawable.close(); } catch (_) {}
              }
              pumpDecodes();
              return;
            }
            if (bank.bitmaps[idx] && typeof bank.bitmaps[idx].close === "function") {
              try { bank.bitmaps[idx].close(); } catch (_) {}
            }
            bank.bitmaps[idx] = drawable;
            bank.notify(idx, true);
            if (typeof window.__onBankDecode === "function") window.__onBankDecode(bank);
            if (typeof window.__wakeMainLoop === "function") window.__wakeMainLoop();
            pumpDecodes();
          })
          .catch(() => {
            bank.decoding.delete(idx);
            activeDecodes--;
            pumpDecodes();
          });
      }
    }

    function syncActiveWindows(jobs) {
      const activeBankMap = new Map();
      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        if (job.priority > 0.85) continue;
        const prevJob = activeBankMap.get(job.bank.key);
        if (prevJob && prevJob.priority <= job.priority) continue;
        activeBankMap.set(job.bank.key, job);

        const isNear = job.priority > 0.1;
        const behind = job.isReel ? (isNear ? 1 : NET_PROFILE.reelBitmapBehind) : (isNear ? 2 : NET_PROFILE.bitmapBehind);
        const ahead = job.isReel ? (isNear ? 4 : NET_PROFILE.reelBitmapAhead) : (isNear ? 8 : NET_PROFILE.bitmapAhead);
        const a = clamp(Math.round(job.anchor), job.start, job.end);
        job.bank.lastAnchor = a;
        job.bank.pruneWindow(a, behind, ahead);

        const winStart = Math.max(job.start, a - Math.min(4, behind));
        const winEnd = Math.min(job.end, a + ahead);
        for (let f = a; f <= winEnd; f++) {
          if (job.bank.blobs[f] && !job.bank.bitmaps[f] && !job.bank.decoding.has(f) && !job.bank.queuedDecode.has(f)) {
            enqueueDecode(job.bank, f, f - a <= 5 && job.priority === 0, job.priority);
          }
        }
        for (let f = a - 1; f >= winStart; f--) {
          if (job.bank.blobs[f] && !job.bank.bitmaps[f] && !job.bank.decoding.has(f) && !job.bank.queuedDecode.has(f)) {
            enqueueDecode(job.bank, f, false, job.priority);
          }
        }
      }

      if (decodeQueue.length > 1) {
        for (let i = decodeQueue.length - 1; i >= 0; i--) {
          const item = decodeQueue[i];
          const job = activeBankMap.get(item.bank.key);
          if (!job && !item.urgent) {
            item.bank.queuedDecode.delete(item.idx);
            decodeQueue.splice(i, 1);
          }
        }
        decodeQueue.sort((a, b) => {
          if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
          const pa = a.priorityScore || 0;
          const pb = b.priorityScore || 0;
          if (Math.abs(pa - pb) > 0.1) return pa - pb;
          return Math.abs(a.idx - a.bank.lastAnchor) - Math.abs(b.idx - b.bank.lastAnchor);
        });
      }

      const now = performance.now();
      if (now - lastSweep > 450) {
        lastSweep = now;
        const distMap = new Map();
        const curY = scrollY();
        for (let i = 0; i < sources.length; i++) {
          sources[i].collectBankDistances(curY, vh, distMap);
        }
        frameBanks.forEach((bank) => {
          if (!activeBankMap.has(bank.key)) {
            const dist = distMap.get(bank.key) ?? 999999;
            // Mantiene bitmaps tibios 4.2s en equipos normales para re-scrollear rápido sin parones
            if (!NET_PROFILE.isLowMem && dist <= vh * 2.5 && (now - (bank.lastUseAt || 0)) < 4200) return;
            const keepStride = (!NET_PROFILE.isLowMem && dist <= vh * 2.5) ? NET_PROFILE.keyframeStride : 0;
            for (let i = 0; i < bank.count; i++) {
              if (i === 0) continue;
              if (keepStride && (i === bank.count - 1 || i % keepStride === 0)) continue;
              if (bank.bitmaps[i]) bank.releaseBitmapAt(i);
            }
            bank.decoding.clear();
            bank.queuedDecode.clear();
            for (let q = decodeQueue.length - 1; q >= 0; q--) {
              if (decodeQueue[q].bank === bank) decodeQueue.splice(q, 1);
            }
          }
        });

        if (totalBlobBytes > NET_PROFILE.blobBudgetBytes) {
          const candidates = Array.from(frameBanks.values())
            .filter((b) => !activeBankMap.has(b.key) && b.blobBytes > 0 && (distMap.get(b.key) || 999999) > vh * 2.4)
            .sort((a, b) => (distMap.get(b.key) || 999999) - (distMap.get(a.key) || 999999));
          for (let i = 0; i < candidates.length && totalBlobBytes > NET_PROFILE.blobBudgetBytes * 0.85; i++) {
            candidates[i].releaseBlobs(24);
          }
        }
      }
    }

    function pump() {
      pumpScheduled = false;
      const jobs = gatherJobs();
      syncActiveWindows(jobs);

      if (!isPreloaderDone) return;

      for (let i = 0; i < jobs.length; i++) {
        const b = jobs[i].bank;
        if (!b.bundleDone && !b.bundleActive && !b.bundleFailed && jobs[i].priority <= 1.65) {
          loadBundleForBank(b, { priority: jobs[i].priority === 0 ? "high" : "auto" });
        }
      }

      while (activeFetches < NET_PROFILE.fetchConcurrency) {
        let chosenJob = null;
        let chosenIdx = -1;
        for (let i = 0; i < jobs.length; i++) {
          const idx = pickNextFrameFromJob(jobs[i]);
          if (idx !== -1) {
            chosenJob = jobs[i];
            chosenIdx = idx;
            break;
          }
        }
        if (!chosenJob || chosenIdx === -1) break;
        if (chosenJob.priority >= 2.0) {
          if (NET_PROFILE.backgroundFetchConcurrency <= 0) break;
          if (activeFetches >= NET_PROFILE.backgroundFetchConcurrency) break;
          if (totalBlobBytes >= NET_PROFILE.blobBudgetBytes * 0.88) break;
        }

        const bank = chosenJob.bank;
        bank.fetching.add(chosenIdx);
        activeFetches++;
        const url = bank.urlFor(chosenIdx);
        const fetchOpts = chosenJob.priority === 0 ? { priority: "high" } : {};

        fetch(url, fetchOpts)
          .then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.blob();
          })
          .then((blob) => {
            bank.fetching.delete(chosenIdx);
            activeFetches--;
            bank.storeBlob(chosenIdx, blob);
            const dist = Math.abs(chosenIdx - bank.lastAnchor);
            const aheadLimit = chosenJob.isReel ? NET_PROFILE.reelBitmapAhead : NET_PROFILE.bitmapAhead;
            const behindLimit = chosenJob.isReel ? NET_PROFILE.reelBitmapBehind : NET_PROFILE.bitmapBehind;
            if (chosenJob.priority <= 1.65 && chosenIdx >= bank.lastAnchor - behindLimit && chosenIdx <= bank.lastAnchor + aheadLimit) {
              enqueueDecode(bank, chosenIdx, dist <= 6, chosenJob.priority);
            }
            if (typeof window.__onBankProgress === "function") {
              const now = performance.now();
              if (now - lastHeroProgressEmit > 30 || chosenIdx < 75) {
                lastHeroProgressEmit = now;
                window.__onBankProgress(bank);
              }
            }
            schedulePump();
          })
          .catch(() => {
            bank.fetching.delete(chosenIdx);
            activeFetches--;
            const attempt = (bank.retries[chosenIdx] || 0) + 1;
            bank.retries[chosenIdx] = attempt;
            if (attempt <= 2) {
              setTimeout(schedulePump, 220 * attempt);
            } else {
              bank.failed[chosenIdx] = 1;
              if (typeof window.__onBankProgress === "function") window.__onBankProgress(bank);
            }
            schedulePump();
          });
      }
    }

    function schedulePump() {
      if (pumpScheduled) return;
      pumpScheduled = true;
      queueMicrotask(pump);
    }

    return {
      registerSource,
      schedulePump,
      enqueueDecode,
      loadBundleForBank,
    };
  })();

  /* ---------------------------------------------------------
     MOTOR DE SECUENCIAS
     --------------------------------------------------------- */
  class Sequence {
    constructor(el) {
      this.el = el;
      this.isHero = el.classList.contains("seq--hero");
      this.isFullscreen = el.classList.contains("seq--fullscreen");
      this.isTrace = el.classList.contains("seq--trace");
      this.isKinetic = el.classList.contains("seq--kinetic");
      this.isCinema = el.classList.contains("seq--cinema");
      this.isHybrid = el.dataset.mode === "hybrid" || this.isTrace || this.isKinetic || this.isCinema || this.isHero;
      this.autoPlayPaused = false;
      this.autoPlaySuspended = false;
      this.lastTrackedY = undefined;

      this.src = el.dataset.src;
      this.count = +el.dataset.count;
      this.version = el.dataset.version || "";
      this.fps = +el.dataset.fps || 24;
      this.customDuration = parseFloat(el.dataset.duration) || 0;

      this.stage = $(".seq__stage", el);
      this.media = $(".seq__media", el);
      this.canvas = $(".seq__canvas", el);
      this.posterImg = $(".seq__poster img", el);
      this.ctx = this.canvas.getContext("2d", { alpha: false });
      this.hero = $("[data-seq-hero]", el);
      this.heroTitle = this.hero ? $(".hero__title", this.hero) : null;
      this.heroL1 = this.heroTitle ? $(".hero__line:nth-child(1)", this.heroTitle) : null;
      this.heroL2 = this.heroTitle ? $(".hero__line--2", this.heroTitle) : null;
      this.heroFoot = this.hero ? $(".hero__foot", this.hero) : null;
      this.lead = $("[data-seq-lead]", el);

      if (this.isKinetic) {
        this.kCurtain = $("[data-kseq-curtain]", el);
        this.kWingL = $("[data-kseq-wing-l]", el);
        this.kWingR = $("[data-kseq-wing-r]", el);
        this.kPhase = $("[data-kseq-phase]", el);
      }

      if (this.isCinema) {
        this.cinemaFrameWrap = $(".cinema__frame-wrap", el);
        this.cinemaPrelude = $("[data-cinema-prelude]", el);
        this.cinemaThresholdLine = $(".cinema__threshold-line", el);
      }

      if (this.isTrace) {
        this.tracePathCore = $("#tracePathCore", el);
        this.tracePathGlow = $("#tracePathGlow", el);
        this.traceDrone = $("[data-trace-drone]", el);
        this.traceDroneRot = $("[data-trace-drone-rot]", el);
        this.traceDroneTxt = $("[data-trace-drone-txt]", el);
        this.traceWakeRing = $("[data-trace-wake]", el);

        this.tracePathCoreV = $("#tracePathCoreV", el);
        this.tracePathGlowV = $("#tracePathGlowV", el);
        this.traceDroneV = $("[data-trace-drone-v]", el);
        this.traceDroneRotV = $("[data-trace-drone-rot-v]", el);
        this.traceDroneTxtV = $("[data-trace-drone-txt-v]", el);
        this.traceWakeRingV = $("[data-trace-wake-v]", el);

        this.tracePhasePill = $("[data-trace-phase-pill]", el);
        this.traceAltEl = $("[data-trace-alt]", el);
        this.traceYawEl = $("[data-trace-yaw]", el);
        this.tracePlanStateEl = $("[data-trace-plan-state]", el);
        this.traceDistEl = $("[data-trace-dist]", el);
        this.traceRoomNameEl = $("[data-trace-room-name]", el);
        this.traceTcEl = $("[data-trace-tc]", el);
        this.traceRooms = $$("[data-trace-room]", el);
        this.traceRoomsV = $$("[data-trace-room-v]", el);
        this.traceWps = $$("[data-trace-wp]", el);
        this.traceWpsV = $$("[data-trace-wp-v]", el);
        this.traceActs = $$("[data-trace-act]", el).map((n) => ({
          n,
          r: n.dataset.traceAct.split(",").map(Number),
        }));
        this.traceCur = 0;
        this.lastTraceZone = -1;

        this.tracePathLen = 1034;
        if (this.tracePathCore && typeof this.tracePathCore.getTotalLength === "function") {
          try {
            const len = this.tracePathCore.getTotalLength();
            if (len > 20) this.tracePathLen = len;
          } catch (_) {}
        }
        if (this.tracePathCore) {
          this.tracePathCore.style.strokeDasharray = `${this.tracePathLen}`;
          this.tracePathCore.style.strokeDashoffset = `${this.tracePathLen}`;
        }
        if (this.tracePathGlow) {
          this.tracePathGlow.style.strokeDasharray = `${this.tracePathLen}`;
          this.tracePathGlow.style.strokeDashoffset = `${this.tracePathLen}`;
        }

        this.tracePathLenV = 690;
        if (this.tracePathCoreV && typeof this.tracePathCoreV.getTotalLength === "function") {
          try {
            const lenV = this.tracePathCoreV.getTotalLength();
            if (lenV > 20) this.tracePathLenV = lenV;
          } catch (_) {}
        }
        if (this.tracePathCoreV) {
          this.tracePathCoreV.style.strokeDasharray = `${this.tracePathLenV}`;
          this.tracePathCoreV.style.strokeDashoffset = `${this.tracePathLenV}`;
        }
        if (this.tracePathGlowV) {
          this.tracePathGlowV.style.strokeDasharray = `${this.tracePathLenV}`;
          this.tracePathGlowV.style.strokeDashoffset = `${this.tracePathLenV}`;
        }
      }

      this.chapters = $$(".chapter", el).map((n) => ({
        n,
        r: n.dataset.range.split(",").map(Number),
        tick: null,
      }));

      this.tcEl = $("[data-tc]", el);
      this.frEl = $("[data-hud-fr]", el);
      this.scrub = $(".seq__scrub", el);
      this.scrubTrack = $(".seq__track", el);
      this.scrubFill = $("[data-scrub-fill]", el);
      this.outroCard = $("[data-seq-outro]", el);

      this.bank = null;
      this.unsubBank = null;
      this.cur = 0;
      this.lastCur = -1;
      this.lastFrame = -1;
      this.lastDrawnIdx = -1;
      this.lastDrawnExact = false;
      this.dirty = true;
      this.lastBlur = -1;
      this.lastGray = -1;
      this.lastPumpFrame = -999;
      this.lastRenderedState = "";
      this._stageVars = {};
      this._elVars = {};
      this._txtCache = {};
      this.isOffscreen = false;
      this.lastCinemaPassed = false;
      this.lastHasChapterGlow = false;
      this.isBufferReady = false;
      this.bufferBadge = this.isHybrid ? createBufferBadge(this.stage) : null;

      if (this.isHybrid && !this.isTrace && (this.stage || this.media)) {
        const clickTarget = this.isHero ? this.stage : this.media;
        clickTarget.addEventListener("click", (e) => {
          if (e.target.closest("button, a, [data-video-trigger], .seq__outro-card, .seq__scrub")) return;
          if (this.isHero && (this.progress || 0) < 0.02) {
            this.autoPlayPaused = false;
            this.autoPlaySuspended = false;
            const step = Math.max(window.innerHeight * 0.32, 240);
            scrollToTarget(scrollY() + step, { duration: 1.0 });
            playTactileTick(660, 0.02, 0.015);
            return;
          }
          this.togglePlayPause();
        });
      }
      this.bindScrub();
      this.measure();
      if (!this.isHero && !this.isKinetic && !this.isCinema) this.setVisualFilter(0, 1);
      AssetScheduler.registerSource(this);
    }

    bindScrub() {
      if (!this.scrub) return;
      bindTimelineScrub(
        this.scrub,
        (r, opts) => this.seekToProgress(r, opts),
        (active) => { this.isScrubbing = active; }
      );
      this.scrub.addEventListener("keydown", (e) => {
        const step = e.shiftKey ? 0.1 : 0.04;
        const cur = this.progress || 0;
        if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); this.seekToProgress(clamp(cur + step)); }
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); this.seekToProgress(clamp(cur - step)); }
      });
    }

    seekToProgress(progress, opts = {}) {
      const targetP = clamp(progress, 0, 1);
      const targetY = this.top + targetP * this.len;
      scrollToTarget(targetY, { duration: 0.45, immediate: !!opts.immediate });
    }

    togglePlayPause() {
      if (!this.isHybrid) return;
      if (typeof wakeLoop === "function") wakeLoop();
      if (this.progress >= 0.99) {
        this.seekToProgress(0.03);
        this.autoPlayPaused = false;
        playTactileTick(720, 0.025, 0.02);
        return;
      }
      this.autoPlayPaused = !this.autoPlayPaused;
      if (this.isCinema && typeof traceReels !== "undefined" && traceReels.length && scrollY() >= traceReels[0].top) {
        traceReels[0].autoPlayPaused = this.autoPlayPaused;
      }
      playTactileTick(this.autoPlayPaused ? 480 : 660, 0.02, 0.015);
    }

    pickSet() {
      // #propiedad y #film-03 siempre horizontales 16:9 (tanto en escritorio como en vertical)
      const portraitAllowed = !(this.isKinetic || this.isCinema);
      const targetWidthPx = this.canvas ? this.canvas.width : Math.round(vw * NET_PROFILE.maxCanvasDpr);
      return pickOptimalSet({ portraitAllowed, targetWidthPx });
    }

    target() {
      const portrait = vw / vh < 0.9 || vw <= 680;
      let tw, th;
      if (portrait) {
        th = Math.min(vh * 0.66, 640);
        tw = th * 9 / 16;
        if (tw > vw * 0.88) { tw = vw * 0.88; th = tw * 16 / 9; }
      } else {
        tw = Math.min(vw * 0.86, 1420);
        th = tw * 9 / 16;
        const maxH = Math.min(vh * 0.68, vh - 236);
        if (th > maxH) { th = maxH; tw = th * 16 / 9; }
      }
      return { tw: Math.round(tw), th: Math.round(th) };
    }

    measure() {
      const dpr = Math.min(window.devicePixelRatio || 1, NET_PROFILE.maxCanvasDpr);
      const isLandscape = vw >= vh;
      this.top = this.el.offsetTop;
      this.len = Math.max(1, this.el.offsetHeight - vh);

      const t = this.target();
      this.tw = t.tw;
      this.th = t.th;
      this.fullScale = Math.max(vw / Math.max(1, t.tw), vh / Math.max(1, t.th));
      this.stage.style.setProperty("--tw", `${t.tw}px`);
      this.stage.style.setProperty("--th", `${t.th}px`);

      if (!this.isKinetic && !this.isCinema) {
        let w, h;
        if (this.isFullscreen) {
          w = Math.min(1920, Math.round(vw * dpr));
          h = Math.min(isLandscape ? 1080 : 1440, Math.round(vh * dpr));
        } else {
          const rawW = Math.round(t.tw * this.fullScale * dpr);
          const rawH = Math.round(t.th * this.fullScale * dpr);
          const cap = Math.min(1, 1920 / Math.max(1, rawW), (isLandscape ? 1080 : 1440) / Math.max(1, rawH));
          w = Math.max(2, Math.round(rawW * cap));
          h = Math.max(2, Math.round(rawH * cap));
        }
        if (this.canvas.width !== w || this.canvas.height !== h) {
          this.canvas.width = w;
          this.canvas.height = h;
          this.dirty = true;
        }
      }

      if (this.isKinetic) {
        const isMob = vw <= 900 || (vw / vh < 0.95);
        let kw, kh;
        if (isMob) {
          kw = Math.min(vw * 0.92, 540);
          kh = Math.round(kw * (9 / 16));
        } else {
          kw = Math.min(vw * 0.68, 980);
          kh = Math.round(kw * (9 / 16));
          const maxKh = Math.min(vh * 0.60, vh - 240);
          if (kh > maxKh) {
            kh = maxKh;
            kw = Math.round(kh * (16 / 9));
          }
        }
        this.kw = Math.round(kw);
        this.kh = Math.round(kh);
        const minTopMargin = isMob ? 56 : 54;
        const maxSafeShift = Math.max(0, (vh - this.kh) * 0.5 - minTopMargin);
        this.kMaxShift = Math.round(Math.min(maxSafeShift, vh * (isMob ? 0.30 : 0.20)));
        this.stage.style.setProperty("--kseq-w", `${this.kw}px`);
        this.stage.style.setProperty("--kseq-h", `${this.kh}px`);
        if (supportsViewTimeline) {
          const settleStartPct = clamp(100 - ((2 * this.kMaxShift) / Math.max(1, vh)) * 100, 0, 99.5).toFixed(2);
          const rangeStr = `entry ${settleStartPct}% entry 100%`;
          this.el.style.setProperty("--kseq-max-ty", `${-this.kMaxShift}px`);
          if (this.media) {
            this.media.style.setProperty("--seq-max-ty", `${-this.kMaxShift}px`);
            this.media.style.animationRange = rangeStr;
          }
          if (this.kCurtain) this.kCurtain.style.animationRange = rangeStr;
        }

        const cw = Math.round(this.kw * dpr);
        const ch = Math.round(this.kh * dpr);
        if (this.canvas.width !== cw || this.canvas.height !== ch) {
          this.canvas.width = cw;
          this.canvas.height = ch;
          this.dirty = true;
        }
      }

      if (this.isCinema) {
        const isMob = vw <= 900 || (vw / vh < 0.95);
        let cwBox, chBox;
        if (isMob) {
          cwBox = Math.min(vw * 0.92, 600);
          chBox = Math.round(cwBox * (9 / 16));
          const maxCh = Math.max(160, vh - 190);
          if (chBox > maxCh) {
            chBox = maxCh;
            cwBox = Math.round(chBox * (16 / 9));
          }
        } else {
          cwBox = Math.min(vw * 0.82, 1320);
          chBox = Math.round(cwBox * (9 / 16));
          const maxCh = Math.min(vh * 0.68, vh - 232);
          if (chBox > maxCh) {
            chBox = maxCh;
            cwBox = Math.round(chBox * (16 / 9));
          }
        }
        this.cwBox = Math.round(cwBox);
        this.chBox = Math.round(chBox);
        const minTopMargin = isMob ? 56 : 54;
        const maxSafeShift = Math.max(0, (vh - this.chBox) * 0.5 - minTopMargin);
        this.cinemaMaxShift = Math.round(Math.min(maxSafeShift, vh * (isMob ? 0.30 : 0.20)));
        this.el.style.setProperty("--cinema-w", `${this.cwBox}px`);
        this.el.style.setProperty("--cinema-h", `${this.chBox}px`);
        if (supportsViewTimeline) {
          const settleStartPct = clamp(100 - ((2 * this.cinemaMaxShift) / Math.max(1, vh)) * 100, 0, 99.5).toFixed(2);
          const rangeStr = `entry ${settleStartPct}% entry 100%`;
          this.el.style.setProperty("--cinema-max-ty", `${-this.cinemaMaxShift}px`);
          if (this.cinemaFrameWrap) {
            this.cinemaFrameWrap.style.setProperty("--seq-max-ty", `${-this.cinemaMaxShift}px`);
            this.cinemaFrameWrap.style.animationRange = rangeStr;
          }
          if (this.cinemaPrelude) {
            this.cinemaPrelude.style.setProperty("--seq-max-ty", `${-this.cinemaMaxShift}px`);
            this.cinemaPrelude.style.animationRange = rangeStr;
          }
        }

        const cw = Math.round(this.cwBox * dpr);
        const ch = Math.round(this.chBox * dpr);
        if (this.canvas.width !== cw || this.canvas.height !== ch) {
          this.canvas.width = cw;
          this.canvas.height = ch;
          this.dirty = true;
        }
      }

      const set = this.pickSet();
      if (this.set && set !== this.set) {
        this.ensureBank(set);
      }
      this.lastRenderedState = "";
      this._stageVars = {};
      this._elVars = {};
      this._txtCache = {};
      this.isOffscreen = false;
      this.lastCinemaPassed = false;
      this.lastHasChapterGlow = false;
      if (!this.isFullscreen && !this.isKinetic && !this.isCinema) {
        setCssVar(this.stage.style, this._stageVars, "--frame-scale", this.fullScale.toFixed(4));
      }
      if (this.dirty && this.bank) {
        this.draw(this.cur);
      }
    }

    ensureBank(set = this.pickSet()) {
      if (this.set === set && this.bank) return this.bank;
      if (this.unsubBank) { this.unsubBank(); this.unsubBank = null; }
      this.set = set;
      this.bank = getFrameBank(this.src, this.count, this.version, set);
      this.lastDrawnIdx = -1;
      this.lastDrawnExact = false;
      this.dirty = true;
      this.unsubBank = this.bank.subscribe((frameIdx, isBitmap) => {
        if (!isBitmap) return;
        const curIdx = Math.round(this.cur);
        if (frameIdx === 0 && !this.hasCanvasClass) {
          this.draw(0);
        }
        if (Math.abs(frameIdx - curIdx) <= 2 || (frameIdx === curIdx && !this.lastDrawnExact)) {
          this.dirty = true;
        }
      });
      AssetScheduler.schedulePump();
      return this.bank;
    }

    load(set = this.pickSet()) {
      this.ensureBank(set);
    }

    getLoadJobs(y, viewH) {
      const secEnd = this.top + this.len + viewH;
      const inView = y + viewH >= this.top - viewH * 0.25 && y <= secEnd + viewH * 0.25;
      const dist = inView ? 0 : (y + viewH < this.top ? this.top - (y + viewH) : y - secEnd);
      if (!inView && dist > viewH * 2.4 && !this.isHero && NET_PROFILE.isSaveData) return [];

      const bank = this.ensureBank();
      const anchor = inView ? clamp(Math.round(this.cur), 0, this.count - 1) : 0;
      const jobs = [];

      if (inView) {
        jobs.push({
          bank,
          priority: 0,
          distance: 0,
          anchor,
          start: 0,
          end: this.count - 1,
          isReel: false,
        });
      } else if (dist <= viewH * 1.6) {
        const preEnd = Math.min(this.count - 1, 40);
        jobs.push({
          bank,
          priority: 0.7,
          distance: dist,
          anchor: 0,
          start: 0,
          end: preEnd,
          isReel: false,
        });
        if (!NET_PROFILE.isSaveData) {
          jobs.push({
            bank,
            priority: 1.8,
            distance: dist,
            anchor: preEnd + 1,
            start: 0,
            end: this.count - 1,
            isReel: false,
          });
        }
      } else if (dist <= viewH * 3.0) {
        const preEnd = Math.min(this.count - 1, 36);
        jobs.push({
          bank,
          priority: 1.5,
          distance: dist,
          anchor: 0,
          start: 0,
          end: preEnd,
          isReel: false,
        });
        if (!NET_PROFILE.isSaveData) {
          jobs.push({
            bank,
            priority: 2.5,
            distance: dist,
            anchor: preEnd + 1,
            start: 0,
            end: this.count - 1,
            isReel: false,
          });
        }
      } else if (this.isHero && dist <= viewH * 4.5) {
        jobs.push({
          bank,
          priority: 2.4,
          distance: dist,
          anchor: 0,
          start: 0,
          end: Math.min(this.count - 1, 72),
          isReel: false,
        });
      } else if (!NET_PROFILE.isSaveData) {
        // Precarga progresiva en cascada del resto de secuencias de la página
        const preEnd = Math.min(this.count - 1, 36);
        const distWeight = Math.min(2.0, dist / Math.max(1, viewH * 6));
        jobs.push({
          bank,
          priority: 2.7 + distWeight * 0.5,
          distance: dist,
          anchor: 0,
          start: 0,
          end: preEnd,
          isReel: false,
        });
        if (!NET_PROFILE.isConstrainedNet) {
          jobs.push({
            bank,
            priority: 3.4 + distWeight,
            distance: dist,
            anchor: preEnd + 1,
            start: 0,
            end: this.count - 1,
            isReel: false,
          });
        }
      }
      return jobs;
    }

    collectBankDistances(y, viewH, distMap) {
      if (!this.bank) return;
      const secEnd = this.top + this.len + viewH;
      const dist = (y + viewH >= this.top && y <= secEnd)
        ? 0
        : (y + viewH < this.top ? this.top - (y + viewH) : y - secEnd);
      const prev = distMap.get(this.bank.key);
      if (prev === undefined || dist < prev) distMap.set(this.bank.key, dist);
    }

    draw(pos) {
      if (!this.bank) return;
      const f = Math.round(clamp(pos, 0, this.count - 1));
      if (this.lastDrawnIdx === f && this.lastDrawnExact && !this.dirty) return;

      const hit = this.bank.getBestDrawable(f);
      if (!hit || !hit.img) return;
      const img = hit.img;
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      if (!iw || !ih) return;

      if (this.lastDrawnIdx === hit.frameIdx && this.lastDrawnExact === hit.exact && !this.dirty) return;

      const c = this.canvas, ctx = this.ctx;
      const cw = c.width, ch = c.height;
      if (!cw || !ch) return;

      if (!this.hasCanvasClass) {
        this.hasCanvasClass = true;
        this.el.classList.add("has-canvas");
      }

      const s = Math.max(cw / iw, ch / ih);
      const dw = iw * s, dh = ih * s;
      const x = (cw - dw) / 2, y = (ch - dh) / 2;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "low";
      ctx.drawImage(img, x, y, dw, dh);
      this.lastDrawnIdx = hit.frameIdx;
      this.lastDrawnExact = hit.exact;
      this.dirty = false;
    }

    setVisualFilter(blurPx, grayVal = 0) {
      // Mantiene el canvas libre de filtros CSS en tiempo real para máximo framerate GPU
      if (this.lastGray !== 0) {
        this.lastGray = 0;
        this.canvas.style.filter = "none";
        if (this.posterImg) this.posterImg.style.filter = "none";
      }
    }

    setText(el, o, ty) {
      const op = o.toFixed(3);
      const tr = `translate3d(0, ${(ty || 0).toFixed(2)}vh, 0)`;
      const vis = o <= 0.001 ? "hidden" : "visible";
      if (el._lastOp !== op) { el._lastOp = op; el.style.opacity = op; }
      if (el._lastTr !== tr) { el._lastTr = tr; el.style.transform = tr; }
      if (el._lastVis !== vis) { el._lastVis = vis; el.style.visibility = vis; }
    }

    updateTrace(traceTarget, p, viewportEntry, dt) {
      const st = this.stage.style;
      const k = reduce ? 1 : (dt ? Math.min(1, 1 - Math.exp(-42 * dt)) : 0.45);
      this.traceCur += (traceTarget - this.traceCur) * k;
      if (Math.abs(traceTarget - this.traceCur) < 0.001) this.traceCur = traceTarget;
      const tp = clamp(this.traceCur, 0, 1);

      const entryShiftY = -(1 - smooth(viewportEntry)) * (vh * 0.14);
      const outro = smooth(range(p, 0.92, 1.15));
      const hudOp = smooth(range(viewportEntry, 0.10, 0.58)) * (1 - outro * 0.85);
      st.setProperty("--trace-entry-y", `${entryShiftY.toFixed(1)}px`);
      st.setProperty("--trace-hud-op", hudOp.toFixed(3));

      const totalLen = this.tracePathLen || 1034;
      const curLen = tp * totalLen;
      const dashOffset = (totalLen - curLen).toFixed(1);
      if (this.tracePathCore) this.tracePathCore.style.strokeDashoffset = dashOffset;
      if (this.tracePathGlow) this.tracePathGlow.style.strokeDashoffset = dashOffset;

      let yawReading = 78;
      if (this.tracePathCore && this.traceDrone) {
        try {
          const pt = this.tracePathCore.getPointAtLength(curLen);
          const p1 = this.tracePathCore.getPointAtLength(Math.max(0, curLen - 6));
          const p2 = this.tracePathCore.getPointAtLength(Math.min(totalLen, curLen + 6));
          const tangentDeg = Math.atan2(p2.y - p1.y, p2.x - p1.x) * (180 / Math.PI);
          const patioLook = Math.sin(range(tp, 0.22, 0.44) * Math.PI) * -24;
          const naveLook = Math.sin(range(tp, 0.46, 0.76) * Math.PI) * 16;
          const coneDeg = tangentDeg + patioLook + naveLook;
          yawReading = Math.round((90 + coneDeg + 360) % 360);
          this.traceDrone.setAttribute("transform", `translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`);
          if (this.traceDroneRot) this.traceDroneRot.setAttribute("transform", `rotate(${coneDeg.toFixed(1)})`);
        } catch (_) {}
      }

      if (this.tracePathCoreV) {
        const totalLenV = this.tracePathLenV || 690;
        const curLenV = tp * totalLenV;
        const dashOffsetV = (totalLenV - curLenV).toFixed(1);
        this.tracePathCoreV.style.strokeDashoffset = dashOffsetV;
        if (this.tracePathGlowV) this.tracePathGlowV.style.strokeDashoffset = dashOffsetV;

        if (this.traceDroneV) {
          try {
            const ptV = this.tracePathCoreV.getPointAtLength(curLenV);
            const p1V = this.tracePathCoreV.getPointAtLength(Math.max(0, curLenV - 6));
            const p2V = this.tracePathCoreV.getPointAtLength(Math.min(totalLenV, curLenV + 6));
            const tangentDegV = Math.atan2(p2V.y - p1V.y, p2V.x - p1V.x) * (180 / Math.PI);
            const patioLookV = Math.sin(range(tp, 0.22, 0.44) * Math.PI) * -20;
            const naveLookV = Math.sin(range(tp, 0.46, 0.76) * Math.PI) * 16;
            const coneDegV = (tangentDegV - 90) + patioLookV + naveLookV;
            if (window.matchMedia && window.matchMedia("(max-aspect-ratio: 9/10)").matches) {
              yawReading = Math.round((tangentDegV + patioLookV + naveLookV + 360) % 360);
            }
            this.traceDroneV.setAttribute("transform", `translate(${ptV.x.toFixed(1)}, ${ptV.y.toFixed(1)})`);
            if (this.traceDroneRotV) this.traceDroneRotV.setAttribute("transform", `rotate(${coneDegV.toFixed(1)})`);
          } catch (_) {}
        }
      }

      st.setProperty("--trace-darken-op", smooth(range(tp, 0.12, 0.28)).toFixed(3));
      st.setProperty("--trace-grid-op", smooth(range(tp, 0.14, 0.26)).toFixed(3));
      st.setProperty("--trace-plan-op", smooth(range(tp, 0.15, 0.23)).toFixed(3));
      st.setProperty("--trace-draw-1", smooth(range(tp, 0.15, 0.28)).toFixed(3));
      st.setProperty("--trace-draw-2", smooth(range(tp, 0.21, 0.35)).toFixed(3));
      st.setProperty("--trace-draw-3", smooth(range(tp, 0.27, 0.41)).toFixed(3));
      st.setProperty("--trace-sec1-op", smooth(range(tp, 0.15, 0.24)).toFixed(3));
      st.setProperty("--trace-sec2-op", smooth(range(tp, 0.20, 0.30)).toFixed(3));
      st.setProperty("--trace-sec3-op", smooth(range(tp, 0.26, 0.37)).toFixed(3));
      st.setProperty("--trace-ghost-op", ((0.14 + 0.32 * smooth(range(tp, 0.18, 0.32))) * (1 - smooth(range(tp, 0.92, 0.99)))).toFixed(3));

      const wakeWave = range(tp, 0.15, 0.30);
      if (this.traceWakeRing) {
        if (wakeWave > 0 && wakeWave < 1) {
          this.traceWakeRing.setAttribute("r", (10 + smooth(wakeWave) * 195).toFixed(1));
          this.traceWakeRing.setAttribute("stroke-opacity", (Math.sin(wakeWave * Math.PI) * 0.52).toFixed(3));
        } else {
          this.traceWakeRing.setAttribute("stroke-opacity", "0");
        }
      }
      if (this.traceWakeRingV) {
        if (wakeWave > 0 && wakeWave < 1) {
          this.traceWakeRingV.setAttribute("r", (10 + smooth(wakeWave) * 150).toFixed(1));
          this.traceWakeRingV.setAttribute("stroke-opacity", (Math.sin(wakeWave * Math.PI) * 0.52).toFixed(3));
        } else {
          this.traceWakeRingV.setAttribute("stroke-opacity", "0");
        }
      }

      let camX = 0, camY = 0, camScale = 1, camRx = 0, camRy = 0;
      if (vw / vh < 0.95 || vw <= 768) {
        camY = (0.35 - tp * 0.70) * 16;
      } else {
        const introFocus = 1 - smooth(range(tp, 0.12, 0.36));
        camScale = 1 + introFocus * 0.05;
        camX = introFocus * 42 + (finePointer && !reduce ? normMx * -7 : 0);
        camY = finePointer && !reduce ? normMy * -5 : 0;
        camRx = finePointer && !reduce ? -normMy * 1.2 : 0;
        camRy = finePointer && !reduce ? normMx * 1.6 : 0;
      }
      st.setProperty("--trace-cam-x", `${camX.toFixed(1)}px`);
      st.setProperty("--trace-cam-y", `${camY.toFixed(1)}px`);
      st.setProperty("--trace-cam-scale", camScale.toFixed(4));
      st.setProperty("--trace-cam-rx", `${camRx.toFixed(2)}deg`);
      st.setProperty("--trace-cam-ry", `${camRy.toFixed(2)}deg`);

      const zoneIdx = tp < 0.24 ? 0 : (tp < 0.50 ? 1 : (tp < 0.78 ? 2 : 3));
      const activeRoomNum = zoneIdx === 1 ? "2" : (zoneIdx === 2 ? "3" : (zoneIdx === 3 ? "4" : "1"));
      this.traceRooms.forEach((r) => r.classList.toggle("is-active", r.dataset.traceRoom === activeRoomNum));
      this.traceRoomsV.forEach((r) => r.classList.toggle("is-active", r.dataset.traceRoomV === activeRoomNum));

      if (zoneIdx !== this.lastTraceZone) {
        if (this.lastTraceZone !== -1 && viewportEntry > 0.2) playTactileTick(620 + zoneIdx * 55, 0.025, 0.018);
        this.lastTraceZone = zoneIdx;
      }

      const wpThresholds = [0.0, 0.25, 0.41, 0.59, 0.79, 0.96];
      this.traceWps.forEach((wp, idx) => wp.classList.toggle("is-reached", tp >= (wpThresholds[idx] || 0)));
      this.traceWpsV.forEach((wp, idx) => wp.classList.toggle("is-reached", tp >= (wpThresholds[idx] || 0)));

      const rippleT = smooth(range(tp, 0.76, 0.96));
      st.setProperty("--trace-ripple-op", rippleT.toFixed(3));
      st.setProperty("--trace-ripple-s", (0.82 + rippleT * 0.36).toFixed(3));

      const meters = (tp * 64.8).toFixed(1);
      const altM = tp < 0.22 ? (1.85 - (tp / 0.22) * 0.15) : (tp < 0.78 ? 1.70 : (1.70 - ((tp - 0.78) / 0.22) * 0.25));
      if (this.traceDroneTxt) this.traceDroneTxt.textContent = `${meters}m · +${altM.toFixed(2)}m`;
      if (this.traceDroneTxtV) this.traceDroneTxtV.textContent = `${meters}m · +${altM.toFixed(2)}m`;
      if (this.traceDistEl) this.traceDistEl.textContent = `${meters} m`;
      if (this.traceAltEl) this.traceAltEl.textContent = `+${altM.toFixed(2)} m`;
      if (this.traceYawEl) this.traceYawEl.textContent = `${pad(yawReading, 3)}° E`;
      if (this.traceTcEl) this.traceTcEl.textContent = `00:${pad(Math.min(14, Math.floor(tp * 14)))}`;

      const phaseLabels = ["01 · Estudio previo", "02 · Cruce de acceso", "03 · Recorrido interior", "04 · Cierre exterior"];
      const roomLabels = ["Aproximación exterior", "Umbral de ingreso", "Ambientes centrales", "Salida al parque"];
      const planStates = ["Exterior", "Ingreso", "Interior", "Completado"];
      if (this.tracePhasePill) this.tracePhasePill.textContent = phaseLabels[zoneIdx];
      if (this.traceRoomNameEl) this.traceRoomNameEl.textContent = roomLabels[zoneIdx];
      if (this.tracePlanStateEl) this.tracePlanStateEl.textContent = planStates[zoneIdx];

      this.traceActs.forEach(({ n: el, r: [a, b] }) => {
        const t = (tp - a) / (b - a);
        if (t <= 0 || t >= 1) {
          el.style.opacity = "0";
          el.style.visibility = "hidden";
          return;
        }
        const fadeIn = a < 0 ? range(t, 0, 0.14) : range(t, 0, 0.2);
        const fadeOut = b > 1 ? 1 : (1 - range(t, 0.8, 1));
        const o = smooth(Math.min(fadeIn, fadeOut));
        el.style.visibility = o <= 0.005 ? "hidden" : "visible";
        el.style.opacity = o.toFixed(3);
        el.style.transform = `translate3d(0, ${((0.5 - t) * 10).toFixed(1)}px, 0)`;
      });
    }

    getHybridAutoPlaySpec(y, now) {
      if (!this.isHybrid) return null;
      const rawP = (y - this.top) / this.len;
      const viewportEntry = clamp((y + vh - this.top) / vh, 0, 1);
      const nextTraceTop = (this.isCinema && typeof traceReels !== "undefined" && traceReels.length) ? traceReels[0].top : (this.top + this.len);
      const peekPx = this.isCinema ? Math.max(2, (nextTraceTop - (this.top + this.len)) + 2) : Math.round(Math.min(vh * 0.13, 105));
      const endY = this.top + this.len + peekPx;
      const isFullyInView = this.isHero ? (rawP >= 0.008) : (viewportEntry >= 0.94 || rawP >= -0.06);
      const inActiveZone = isFullyInView && y < endY - 0.5 && !(this.isCinema && y >= nextTraceTop);

      if (!inActiveZone) {
        if (y >= endY - 0.5 || (!this.isHero && viewportEntry < 0.8) || (this.isHero && rawP < 0.005)) {
          this.autoPlaySuspended = false;
        }
        return null;
      }

      const curIdx = clamp(Math.round(this.cur), 0, this.count - 1);
      const startNeed = Math.min(36, Math.max(12, Math.ceil(this.count * 0.2)));
      const startDecode = Math.min(12, startNeed);
      const bank = this.ensureBank();
      this.isBufferReady = this.isBufferReady
        ? bank.hasContiguousBlobs(curIdx, 6)
        : bank.hasReadyBuffer(curIdx, startNeed, startDecode);

      if (this.autoPlayPaused || this.autoPlaySuspended || !this.isBufferReady) return null;

      const baseDuration = this.customDuration || (this.isHero ? 7.2 : (this.isKinetic ? 12.5 : (this.isCinema ? 13.5 : (this.isTrace ? 10.8 : 9.8))));
      const minSpeed = this.isCinema ? 0.72 : 0.45;
      let speedFactor = 1;
      if (rawP > 0.84) {
        const tDecel = clamp((rawP - 0.84) / (0.16 + peekPx / Math.max(1, this.len)), 0, 1);
        speedFactor *= Math.max(minSpeed, 1.0 - Math.pow(tDecel, 1.15) * (1.0 - minSpeed));
      }
      const autoSpeed = (this.len / Math.max(4, baseDuration)) * speedFactor;
      return { endY, autoSpeed, state: this };
    }

    update(dt, isScrolling = true) {
      const n = this.count;
      let y = scrollY();
      let rawP = (y - this.top) / this.len;
      let viewportEntry = clamp((y + vh - this.top) / vh, 0, 1);
      const st = this.stage.style;
      const sv = this._stageVars;

      if (!this.set && viewportEntry > 0) this.load();
      if (y + vh < this.top - vh * 0.25 || y > this.top + this.len + vh * 1.1) {
        if (this.isCinema) {
          const cinemaEndY = this.top + this.len;
          const passed = y >= cinemaEndY;
          if (passed !== this.lastCinemaPassed) {
            this.lastCinemaPassed = passed;
            this.el.classList.toggle("is-cinema-passed", passed);
          }
        }
        syncBufferBadge(this.bufferBadge, false, 100);
        if (!this.isOffscreen) {
          this.isOffscreen = true;
          this.el.classList.add("is-offscreen");
        }
        return;
      }
      if (this.isOffscreen) {
        this.isOffscreen = false;
        this.el.classList.remove("is-offscreen");
        this.dirty = true;
        this.needsVisualSync = true;
        AssetScheduler.schedulePump();
      }

      if (!this.isHero && viewportEntry <= 0) {
        syncBufferBadge(this.bufferBadge, false, 100);
        if (this.lastRenderedState !== "pre" || this.dirty) {
          this.lastRenderedState = "pre";
          this.needsVisualSync = true;
          this.cur = 0;
          this.progress = 0;
          if (this.lead) this.setText(this.lead, 1, -18);
          for (let i = 0; i < this.chapters.length; i++) {
            const ch = this.chapters[i];
            if (ch.lastVis !== "hidden") {
              ch.lastVis = "hidden";
              ch.lastOp = "0";
              ch.n.style.opacity = "0";
              ch.n.style.visibility = "hidden";
              if (ch.tick) ch.tick.classList.remove("is-active");
            }
          }
          if (this.isKinetic) {
            const preShift = supportsViewTimeline ? 0 : -(this.kMaxShift || 0);
            setCssVar(st, sv, "--kseq-clip", "inset(8% 49.4% 8% 49.4%)");
            setCssVar(st, sv, "--kseq-ty", `${preShift.toFixed(1)}px`);
            setCssVar(st, sv, "--kseq-curtain-y", `${preShift.toFixed(1)}px`);
            setCssVar(st, sv, "--kseq-scale", "0.94");
            setCssVar(st, sv, "--kseq-hud-op", "0");
            setCssVar(st, sv, "--kseq-inner-hud", "0");
            setCssVar(st, sv, "--outro-card-op", "0");
            setCssVar(st, sv, "--outro-card-vis", "hidden");
            setCssVar(st, sv, "--outro-card-pe", "none");
            if (this.kWingL) {
              setVisCached(this.kWingL, "visible");
              setOpacityCached(this.kWingL, "1");
              this.kWingL.style.transform = "translate3d(0,0,0)";
            }
            if (this.kWingR) {
              setVisCached(this.kWingR, "visible");
              setOpacityCached(this.kWingR, "1");
              this.kWingR.style.transform = "translate3d(0,0,0)";
            }
          } else if (this.isCinema) {
            const isMob = vw <= 900 || (vw / vh < 0.95);
            const preShift = supportsViewTimeline ? 0 : -(this.cinemaMaxShift || 0);
            if (this.cinemaThresholdLine) {
              this.cinemaThresholdLine.style.setProperty("--cinema-line", "0");
              this.cinemaThresholdLine.style.setProperty("--cinema-line-op", "0");
            }
            setCssVar(st, sv, "--cinema-clip", `inset(48.2% ${isMob ? "8%" : "10%"} 48.2% ${isMob ? "8%" : "10%"})`);
            setCssVar(st, sv, "--cinema-ty", `${preShift.toFixed(1)}px`);
            setCssVar(st, sv, "--cinema-scale", "1.035");
            setCssVar(st, sv, "--cinema-beam-op", "0.35");
            setCssVar(st, sv, "--cinema-beam-s", "0.35");
            setOpacityCached(this.cinemaPrelude, "0");
            setCssVar(st, sv, "--cinema-hud-op", "0");
            setCssVar(st, sv, "--cinema-marks-op", "0");
            setCssVar(st, sv, "--cinema-ambient", "0");
            setCssVar(st, sv, "--cinema-border", "0.08");
            setCssVar(st, sv, "--cinema-shadow", "0.4");
            setCssVar(st, sv, "--cinema-blackout", "0");
            setCssVar(st, sv, "--cinema-frame-op", "1");
            if (this.outroCard) {
              setCssVar(st, sv, "--outro-card-op", "0");
              setCssVar(st, sv, "--outro-card-vis", "hidden");
              setCssVar(st, sv, "--outro-card-pe", "none");
            }
            if (this.lastCinemaPassed) {
              this.lastCinemaPassed = false;
              this.el.classList.remove("is-cinema-passed");
            }
            setVisCached(this.cinemaPrelude, "hidden");
            this.setVisualFilter(0, 0.25);
          } else if (this.isTrace) {
            this.traceCur = 0;
            this.updateTrace(0, -0.2, 0, 0.016);
          } else {
            setCssVar(st, sv, "--frame-scale", (this.fullScale || 1).toFixed(4));
            setCssVar(st, sv, "--chrome-opacity", "0");
            setCssVar(st, sv, "--chrome-vis", "hidden");
          }
          this.draw(0);
          this.lastCur = 0;
        }
        return;
      }

      const exitRange = 0.2;
      const pinMaxProg = 0.9;

      if (rawP >= 1.0 + exitRange) {
        syncBufferBadge(this.bufferBadge, false, 100);
        if (this.lastRenderedState !== "post" || this.dirty) {
          this.lastRenderedState = "post";
          this.needsVisualSync = true;
          this.cur = n - 1;
          this.progress = 1;
          if (this.hero) {
            this.setText(this.hero, 0, -3);
            if (!this.lastHeroGone) {
              this.lastHeroGone = true;
              this.el.classList.add("is-hero-hidden");
            }
          }
          if (this.lead) this.setText(this.lead, 0, -3.5);
          for (let i = 0; i < this.chapters.length; i++) {
            const ch = this.chapters[i];
            if (ch.lastVis !== "hidden") {
              ch.lastVis = "hidden";
              ch.lastOp = "0";
              ch.n.style.opacity = "0";
              ch.n.style.visibility = "hidden";
              if (ch.tick) ch.tick.classList.remove("is-active");
            }
          }
          if (this.isTrace) {
            this.traceCur = 1;
            this.updateTrace(1, 1.0 + exitRange, 1, 0.016);
          }
          if (this.isKinetic) {
            setCssVar(st, sv, "--kseq-clip", "none");
            setCssVar(st, sv, "--kseq-scale", "1");
            setCssVar(st, sv, "--kseq-hud-op", "0.2");
            setCssVar(st, sv, "--kseq-inner-hud", "0");
            setVisCached(this.kWingL, "hidden");
            setOpacityCached(this.kWingL, "0");
            setVisCached(this.kWingR, "hidden");
            setOpacityCached(this.kWingR, "0");
          } else if (this.isCinema) {
            if (this.cinemaThresholdLine) {
              this.cinemaThresholdLine.style.setProperty("--cinema-line", "1");
              this.cinemaThresholdLine.style.setProperty("--cinema-line-op", "0");
            }
            setCssVar(st, sv, "--cinema-clip", "none");
            setCssVar(st, sv, "--cinema-scale", "0.982");
            setCssVar(st, sv, "--cinema-beam-op", "0");
            setOpacityCached(this.cinemaPrelude, "0");
            setCssVar(st, sv, "--cinema-hud-op", "0");
            setCssVar(st, sv, "--cinema-marks-op", "0");
            setCssVar(st, sv, "--cinema-ambient", "0");
            setCssVar(st, sv, "--cinema-border", "0");
            setCssVar(st, sv, "--cinema-shadow", "0");
            setCssVar(st, sv, "--cinema-blackout", "1");
            setCssVar(st, sv, "--cinema-frame-op", "0");
            if (!this.lastCinemaPassed) {
              this.lastCinemaPassed = true;
              this.el.classList.add("is-cinema-passed");
            }
            setVisCached(this.cinemaPrelude, "hidden");
            this.draw(n - 1);
            this.lastCur = n - 1;
          } else if (!this.isFullscreen) {
            setCssVar(st, sv, "--frame-scale", "1");
          }
          if (this.outroCard) {
            if (this.isCinema) {
              setCssVar(st, sv, "--outro-card-op", "0");
              setCssVar(st, sv, "--outro-card-vis", "hidden");
              setCssVar(st, sv, "--outro-card-pe", "none");
            } else {
              setCssVar(st, sv, "--cover-opacity", "0.36");
              setCssVar(st, sv, "--frame-opacity", "1");
              setCssVar(st, sv, "--chrome-opacity", "1");
              setCssVar(st, sv, "--chrome-vis", "visible");
              setCssVar(st, sv, "--outro-card-op", "1");
              setCssVar(st, sv, "--outro-card-vis", "visible");
              setCssVar(st, sv, "--outro-card-ty", "0px");
              setCssVar(st, sv, "--outro-card-pe", "auto");
            }
          }
          if (this.scrubFill && this.lastPctVal !== 100) {
            this.lastPctVal = 100;
            this.scrubFill.style.transform = "translate3d(0%, 0, 0)";
            if (this.scrub) this.scrub.setAttribute("aria-valuenow", "100");
          }
        }
        return;
      }

      const wasActive = this.lastRenderedState === "active";
      this.lastRenderedState = "active";
      let prog = 0;

      if (this.isHybrid) {
        const nextTraceTop = (this.isCinema && typeof traceReels !== "undefined" && traceReels.length) ? traceReels[0].top : (this.top + this.len);
        const cinemaPeek = this.isCinema ? Math.max(2, (nextTraceTop - (this.top + this.len)) + 2) : undefined;
        const curIdx = clamp(Math.round(this.cur), 0, n - 1);
        const startNeed = Math.min(36, Math.max(12, Math.ceil(n * 0.2)));
        const startDecode = Math.min(12, startNeed);
        const bank = this.ensureBank();
        this.isBufferReady = this.isBufferReady
          ? bank.hasContiguousBlobs(curIdx, 6)
          : bank.hasReadyBuffer(curIdx, startNeed, startDecode);
        const isWaitingBuf = !this.isBufferReady
          && !bank.hasContiguousBlobs(curIdx, startNeed)
          && !this.autoPlayPaused
          && !this.autoPlaySuspended
          && (this.isHero ? (rawP >= 0.008) : (viewportEntry >= 0.94 || rawP >= -0.06))
          && y < (this.top + this.len + (cinemaPeek || 10))
          && !(this.isCinema && y >= nextTraceTop);
        const bufPct = isWaitingBuf ? bank.getBufferPercent(curIdx, startNeed) : 100;
        syncBufferBadge(this.bufferBadge, isWaitingBuf, bufPct);

        if (this.isHero) {
          if (rawP <= 0.0) prog = 0;
          else if (rawP <= 1.0) prog = rawP * pinMaxProg;
          else prog = pinMaxProg + Math.sin(clamp((rawP - 1.0) / exitRange) * Math.PI * 0.5) * (1.0 - pinMaxProg);
        } else if (this.isCinema) {
          const pPlayStart = -Math.min(0.32, (vh * 0.48) / this.len);
          const pBlend = 0.09;
          const cinemaPlayEndP = 0.875;
          prog = smoothEntryProg(rawP, pPlayStart, pBlend, cinemaPlayEndP);
        } else {
          const pPlayStart = -Math.min(0.32, (vh * 0.48) / this.len);
          const pBlend = 0.09;
          const pinEndProg = 0.95;

          if (rawP <= 1.0) {
            prog = smoothEntryProg(rawP, pPlayStart, pBlend, 1.0) * pinEndProg;
          } else {
            prog = pinEndProg + Math.sin(clamp((rawP - 1.0) / exitRange) * Math.PI * 0.5) * (1.0 - pinEndProg);
          }
        }
      }
      const p = rawP;

      prog = clamp(prog, 0, 1);
      this.progress = prog;

      const targetF = prog * (n - 1);
      this.targetF = targetF;
      const k = reduce ? 1 : (this.isHybrid ? (1 - Math.exp(-44 * dt)) : (1 - Math.exp(-24 * dt)));
      this.cur += (targetF - this.cur) * k;
      if (Math.abs(targetF - this.cur) < 0.002) this.cur = targetF;

      const curChanged = Math.abs(this.cur - this.lastCur) > 0.002 || this.dirty;
      if (curChanged) {
        const targetIdx = Math.round(this.cur);
        if (targetIdx !== this.lastDrawnIdx || !this.lastDrawnExact || this.dirty) {
          this.draw(this.cur);
        }
        this.lastCur = this.cur;

        const f = targetIdx;
        if (f !== this.lastFrame) {
          this.lastFrame = f;
          if (this.tcEl) {
            const sec = Math.floor(f / this.fps);
            const fr = f % this.fps;
            setTextCached(this.tcEl, this._txtCache, "tc", `${pad(sec)}:${pad(fr)}`);
          }
          if (this.frEl) setTextCached(this.frEl, this._txtCache, "fr", pad(f + 1, 3));
          if (Math.abs(f - this.lastPumpFrame) >= 4) {
            this.lastPumpFrame = f;
            AssetScheduler.schedulePump();
          }
        }
        const pctVal = Math.round(prog * 1000) / 10;
        if (pctVal !== this.lastPctVal) {
          this.lastPctVal = pctVal;
          if (this.scrubFill) this.scrubFill.style.transform = `translate3d(${(pctVal - 100).toFixed(2)}%, 0, 0)`;
          const ariaPct = Math.round(pctVal);
          if (this.scrub && ariaPct !== this.lastAriaPct) {
            this.lastAriaPct = ariaPct;
            this.scrub.setAttribute("aria-valuenow", String(ariaPct));
          }
        }
      }

      const morph = (!this.isFullscreen && !this.isKinetic && !this.isCinema) ? smooth(range(p, 0.0, 0.26)) : 0;
      const outro = (!this.isFullscreen && !this.isKinetic && !this.isCinema) ? smooth(range(prog, 0.86, 1.0)) : 0;

      if (wasActive && !this.needsVisualSync && !isScrolling && !curChanged) {
        return;
      }
      this.needsVisualSync = false;

      if (this.isFullscreen) {
        setCssVar(st, sv, "--frame-w", `${vw}px`);
        setCssVar(st, sv, "--frame-h", `${vh}px`);
        setCssVar(st, sv, "--img-scale", "1.02");
        setCssVar(st, sv, "--frame-opacity", "1");
        this.setVisualFilter(0, 0);
        if (this.isTrace) this.updateTrace(prog, p, viewportEntry, dt);
        return;
      }

      if (this.isKinetic) {
        const isMob = vw <= 900 || (vw / vh < 0.95);
        // Apertura unificada con suavizado C2 y sincronizada con el telón
        const kOpenProg = clamp((y - (this.top - vh * 0.68)) / Math.max(1, vh * 0.68 + this.len * 0.16), 0, 1);
        const openT = reduce ? 1 : smootherstep(kOpenProg);
        if (openT >= 0.999) {
          setCssVar(st, sv, "--kseq-clip", "none");
        } else {
          const cx = ((1 - openT) * 49.4).toFixed(2);
          const cy = ((1 - openT) * 8).toFixed(2);
          setCssVar(st, sv, "--kseq-clip", `inset(${cy}% ${cx}% ${cy}% ${cx}%)`);
        }

        const wakeT = smooth(range(viewportEntry, 0.06, 0.72));
        const kOutro = smooth(range(prog, 0.88, 1.0));
        setCssVar(st, sv, "--cover-opacity", Math.max((1 - wakeT) * 0.26, kOutro * 0.44).toFixed(3));
        setCssVar(st, sv, "--frame-opacity", "1");
        this.setVisualFilter(0, 1 - wakeT);

        const wingMove = smootherstep(range(kOpenProg, 0.04, 0.96));
        const wingOp = 1 - smooth(range(kOpenProg, 0.48, 0.90));
        const wingTravel = Math.max((this.kw || 500) * 0.54, isMob ? vw * 0.34 : vw * 0.30);
        const wingShiftX = wingMove * wingTravel;
        const wingVis = wingOp <= 0.005 ? "hidden" : "visible";
        const wingOpStr = wingOp.toFixed(3);
        if (this.kWingL) {
          if (this.kWingL._vis !== wingVis) { this.kWingL._vis = wingVis; this.kWingL.style.visibility = wingVis; }
          if (wingVis === "visible") {
            this.kWingL.style.opacity = wingOpStr;
            this.kWingL.style.transform = `translate3d(${(-wingShiftX).toFixed(1)}px, 0, 0)`;
          } else if (this.kWingL._op !== "0") {
            this.kWingL._op = "0";
            this.kWingL.style.opacity = "0";
          }
        }
        if (this.kWingR) {
          if (this.kWingR._vis !== wingVis) { this.kWingR._vis = wingVis; this.kWingR.style.visibility = wingVis; }
          if (wingVis === "visible") {
            this.kWingR.style.opacity = wingOpStr;
            this.kWingR.style.transform = `translate3d(${wingShiftX.toFixed(1)}px, 0, 0)`;
          } else if (this.kWingR._op !== "0") {
            this.kWingR._op = "0";
            this.kWingR.style.opacity = "0";
          }
        }

        const kMaxShift = this.kMaxShift ?? Math.round(vh * (isMob ? 0.30 : 0.20));
        if (!supportsViewTimeline) {
          let entryShiftY = 0;
          if (!reduce && kMaxShift > 0.5) {
            const settleSpan = 2 * kMaxShift;
            const settleT = clamp((y - (this.top - settleSpan)) / settleSpan, 0, 1);
            entryShiftY = -kMaxShift * (1 - settleT * settleT);
          }
          setCssVar(st, sv, "--kseq-ty", `${entryShiftY.toFixed(1)}px`);
          setCssVar(st, sv, "--kseq-curtain-y", `${entryShiftY.toFixed(1)}px`);
        } else {
          setCssVar(st, sv, "--kseq-ty", "0px");
          setCssVar(st, sv, "--kseq-curtain-y", "0px");
        }
        setCssVar(st, sv, "--kseq-scale", (0.94 + openT * 0.06).toFixed(4));

        const hudOp = smooth(range(kOpenProg, 0.56, 0.98)) * (1 - smooth(range(p, 0.88, 0.96)));
        setCssVar(st, sv, "--kseq-hud-op", hudOp.toFixed(3));
        setCssVar(st, sv, "--kseq-hud-y", `${((1 - hudOp) * -8).toFixed(1)}px`);
        setCssVar(st, sv, "--kseq-bot-y", `${((1 - hudOp) * 8).toFixed(1)}px`);
        setCssVar(st, sv, "--kseq-inner-hud", (openT * (1 - kOutro)).toFixed(3));

        if (this.kPhase) {
          const ph = p < 0.22
            ? "Apertura"
            : (p < 0.56 ? "Exterior" : (p < 0.84 ? "Interior" : "Film completo 4K"));
          setTextCached(this.kPhase, this._txtCache, "kPhase", ph);
        }

        if (this.outroCard) {
          const outroCardT = smooth(range(p, 0.84, 0.94));
          setCssVar(st, sv, "--outro-card-op", outroCardT.toFixed(3));
          setCssVar(st, sv, "--outro-card-vis", outroCardT > 0.01 ? "visible" : "hidden");
          setCssVar(st, sv, "--outro-card-ty", `${((1 - outroCardT) * 14).toFixed(1)}px`);
          setCssVar(st, sv, "--outro-card-pe", outroCardT > 0.2 ? "auto" : "none");
        }
        return;
      }

      if (this.isCinema) {
        const isMob = vw <= 900 || (vw / vh < 0.95);
        const cinemaEndY = this.top + this.len;
        const passed = y >= cinemaEndY;
        if (passed !== this.lastCinemaPassed) {
          this.lastCinemaPassed = passed;
          this.el.classList.toggle("is-cinema-passed", passed);
        }
        // Apertura anamórfica C2 continua sincronizada con el aterrizaje del escenario
        const cinemaOpenProg = clamp((y - (this.top - vh * 0.68)) / Math.max(1, vh * 0.68 + this.len * 0.16), 0, 1);
        const openT = reduce ? 1 : smootherstep(cinemaOpenProg);

        const lineT = reduce ? 1 : smooth(range(viewportEntry, 0.08, 0.72));
        const lineFade = reduce ? 0 : smooth(range(cinemaOpenProg, 0.56, 0.94));
        if (this.cinemaThresholdLine) {
          this.cinemaThresholdLine.style.setProperty("--cinema-line", lineT.toFixed(3));
          this.cinemaThresholdLine.style.setProperty("--cinema-line-op", (lineT * (1 - lineFade)).toFixed(3));
        }

        const cMaxShift = this.cinemaMaxShift ?? Math.round(vh * (isMob ? 0.30 : 0.20));
        let entryTy = 0;
        if (!supportsViewTimeline) {
          if (!reduce && cMaxShift > 0.5) {
            const settleSpan = 2 * cMaxShift;
            const settleT = clamp((y - (this.top - settleSpan)) / settleSpan, 0, 1);
            entryTy = -cMaxShift * (1 - settleT * settleT);
          }
          setCssVar(st, sv, "--cinema-ty", `${entryTy.toFixed(1)}px`);
        }

        if (openT >= 0.999) {
          setCssVar(st, sv, "--cinema-clip", "none");
        } else {
          const cx = ((1 - openT) * (isMob ? 8 : 10)).toFixed(2);
          const cy = ((1 - openT) * 48.2).toFixed(2);
          setCssVar(st, sv, "--cinema-clip", `inset(${cy}% ${cx}% ${cy}% ${cx}%)`);
        }

        const beamOp = reduce ? 0 : Math.sin(clamp(openT, 0, 1) * Math.PI) * 0.92 * (1 - openT * 0.75);
        setCssVar(st, sv, "--cinema-beam-op", beamOp.toFixed(3));
        setCssVar(st, sv, "--cinema-beam-s", (0.35 + openT * 0.65).toFixed(3));

        const preludeIn = reduce ? 0 : smooth(range(viewportEntry, 0.04, 0.38));
        const preludeOut = reduce ? 1 : smooth(range(cinemaOpenProg, 0.42, 0.84));
        const preludeOp = preludeIn * (1 - preludeOut);
        if (this.cinemaPrelude) {
          const pVis = preludeOp <= 0.005 ? "hidden" : "visible";
          setVisCached(this.cinemaPrelude, pVis);
          setOpacityCached(this.cinemaPrelude, preludeOp.toFixed(3));
        }

        const wakeT = reduce ? 1 : smooth(range(cinemaOpenProg, 0.08, 0.55));
        const cinemaDarken = smooth(range(p, 0.770, 0.865));
        const blackoutT = reduce ? (p >= 0.870 ? 1 : 0) : smooth(range(p, 0.785, 0.875));
        const outroCardIn = reduce ? (p >= 0.870 ? 1 : 0) : smooth(range(p, 0.862, 0.888));
        const outroCardOut = reduce ? (p >= 0.996 ? 1 : 0) : smooth(range(p, 0.978, 0.996));
        const frameKeep = 1 - outroCardOut;

        this.setVisualFilter(0, (1 - wakeT) * 0.28);
        const openScale = reduce ? 1 : (1 + (1 - openT) * 0.035);
        const endScale = reduce ? 1 : (1 - outroCardOut * 0.018);
        setCssVar(st, sv, "--cinema-scale", (openScale * endScale).toFixed(4));

        const hudIn = reduce ? 1 : smooth(range(cinemaOpenProg, 0.60, 0.98));
        const hudOp = hudIn * (1 - cinemaDarken);
        setCssVar(st, sv, "--cinema-hud-op", hudOp.toFixed(3));
        setCssVar(st, sv, "--cinema-hud-top-y", `${((1 - hudOp) * -8).toFixed(1)}px`);
        setCssVar(st, sv, "--cinema-hud-bot-y", `${((1 - hudOp) * 8).toFixed(1)}px`);

        const marksOp = openT * frameKeep * (0.85 - cinemaDarken * 0.35);
        const ambientOp = openT * (1 - cinemaDarken) * 0.58;
        setCssVar(st, sv, "--cinema-marks-op", marksOp.toFixed(3));
        setCssVar(st, sv, "--cinema-ambient", ambientOp.toFixed(3));
        setCssVar(st, sv, "--cinema-amb-s", (0.96 + openT * 0.04).toFixed(3));
        setCssVar(st, sv, "--cinema-border", (openT * frameKeep * (0.14 + cinemaDarken * 0.04)).toFixed(3));
        setCssVar(st, sv, "--cinema-shadow", (openT * (1 - cinemaDarken)).toFixed(3));
        setCssVar(st, sv, "--cinema-veil", (0.22 + cinemaDarken * 0.25).toFixed(3));
        setCssVar(st, sv, "--cinema-blackout", blackoutT.toFixed(3));
        setCssVar(st, sv, "--cinema-frame-op", frameKeep.toFixed(3));

        if (this.outroCard) {
          const outroCardT = outroCardIn * (1 - outroCardOut);
          setCssVar(st, sv, "--outro-card-op", outroCardT.toFixed(3));
          setCssVar(st, sv, "--outro-card-vis", outroCardT > 0.01 ? "visible" : "hidden");
          setCssVar(st, sv, "--outro-card-ty", `${((1 - outroCardIn) * 14).toFixed(1)}px`);
          setCssVar(st, sv, "--outro-card-pe", outroCardT > 0.2 ? "auto" : "none");
        }
        return;
      }

      /* Secuencias con reencuadre (#film-01 Hero & #film-04 Comercial) usando scale GPU sin reflow ni recorte */
      const inv = 1 - morph;
      const frameScale = 1 + ((this.fullScale || 1) - 1) * inv;
      setCssVar(st, sv, "--frame-scale", frameScale.toFixed(4));
      setCssVar(st, sv, "--img-scale", (1 + inv * (this.isHero ? 0.04 : 0.05)).toFixed(4));

      if (this.isHero) {
        const veilFade = 1 - smooth(range(p, 0.0, 0.24));
        setCssVar(st, sv, "--frame-veil", veilFade.toFixed(3));
        setCssVar(st, sv, "--cover-opacity", (outro * 0.44).toFixed(3));
        this.setVisualFilter(0, 0);
      } else {
        setCssVar(st, sv, "--frame-veil", "0");
        const wake = smooth(range(p, -0.14, 0.04));
        setCssVar(st, sv, "--cover-opacity", Math.max((1 - wake) * 0.36, outro * 0.44).toFixed(3));
        this.setVisualFilter(0, 1 - wake);
      }
      setCssVar(st, sv, "--frame-opacity", "1");

      if (this.hero) {
        const heroScrolled = p > 0.001;
        if (heroScrolled !== this.lastHeroScrolled) {
          this.lastHeroScrolled = heroScrolled;
          this.el.classList.toggle("is-scrolled", heroScrolled);
        }
        const stHero = smooth(range(p, 0.0, 0.22));
        this.setText(this.hero, 1 - stHero, -stHero * 3);
        const heroGone = stHero >= 0.99;
        if (heroGone !== this.lastHeroGone) {
          this.lastHeroGone = heroGone;
          this.el.classList.toggle("is-hero-hidden", heroGone);
        }
        if (!heroGone) {
          if (this.heroL1) {
            const x1 = `${(-stHero * 22).toFixed(2)}px`;
            const y1 = `${(-stHero * 14).toFixed(2)}px`;
            if (this.heroL1._lx !== x1) { this.heroL1._lx = x1; this.heroL1.style.setProperty("--hero-l1-x", x1); }
            if (this.heroL1._ly !== y1) { this.heroL1._ly = y1; this.heroL1.style.setProperty("--hero-l1-y", y1); }
          }
          if (this.heroL2) {
            const x2 = `${(stHero * 28).toFixed(2)}px`;
            const y2 = `${(stHero * 10).toFixed(2)}px`;
            if (this.heroL2._lx !== x2) { this.heroL2._lx = x2; this.heroL2.style.setProperty("--hero-l2-x", x2); }
            if (this.heroL2._ly !== y2) { this.heroL2._ly = y2; this.heroL2.style.setProperty("--hero-l2-y", y2); }
          }
          if (this.heroFoot) {
            const fy = `${(stHero * 24).toFixed(2)}px`;
            if (this.heroFoot._fy !== fy) { this.heroFoot._fy = fy; this.heroFoot.style.setProperty("--hero-foot-y", fy); }
            if (heroScrolled) {
              setOpacityCached(this.heroFoot, Math.max(0, 1 - smooth(range(p, 0.0, 0.12))).toFixed(3));
            } else if (this.heroFoot._op !== undefined) {
              this.heroFoot._op = undefined;
              this.heroFoot.style.opacity = "";
            }
          }
        }
      }

      if (this.lead) {
        const entryShiftVh = -(1 - smooth(viewportEntry)) * 18;
        const stLead = smooth(range(p, 0.0, 0.20));
        this.setText(this.lead, 1 - stLead, entryShiftVh - stLead * 3.5);
      }

      const chrome = smooth(range(p, 0.14, 0.26));
      setCssVar(st, sv, "--chrome-gap", `${vw <= 680 ? 12 : 16}px`);
      setCssVar(st, sv, "--chrome-top-y", `${((1 - chrome) * 10).toFixed(1)}px`);
      setCssVar(st, sv, "--chrome-bot-y", `${(-(1 - chrome) * 10).toFixed(1)}px`);
      setCssVar(st, sv, "--chrome-opacity", chrome.toFixed(3));
      setCssVar(st, sv, "--chrome-vis", chrome > 0.01 ? "visible" : "hidden");

      if (this.outroCard) {
        const outroCardT = smooth(range(p, 0.83, 0.93));
        setCssVar(st, sv, "--outro-card-op", outroCardT.toFixed(3));
        setCssVar(st, sv, "--outro-card-vis", outroCardT > 0.01 ? "visible" : "hidden");
        setCssVar(st, sv, "--outro-card-ty", `${((1 - outroCardT) * 14).toFixed(1)}px`);
        setCssVar(st, sv, "--outro-card-pe", outroCardT > 0.2 ? "auto" : "none");
      }

      let shade = 0;
      for (let i = 0; i < this.chapters.length; i++) {
        const ch = this.chapters[i];
        const { n: el, r: [a, b], tick } = ch;
        const t = (p - a) / (b - a);
        if (t <= 0 || t >= 1) {
          if (ch.lastVis !== "hidden") {
            ch.lastVis = "hidden";
            ch.lastOp = "0";
            el.style.opacity = "0";
            el.style.visibility = "hidden";
            if (tick) tick.classList.remove("is-active");
          }
          continue;
        }
        const o = smooth(Math.min(range(t, 0, 0.18), 1 - range(t, 0.82, 1)));
        shade = Math.max(shade, o);
        const vis = o > 0.01 ? "visible" : "hidden";
        const opStr = o.toFixed(3);
        if (ch.lastVis !== vis) { ch.lastVis = vis; el.style.visibility = vis; }
        if (ch.lastOp !== opStr) { ch.lastOp = opStr; el.style.opacity = opStr; }
        const tickOn = o > 0.15;
        if (tick && ch.lastTick !== tickOn) {
          ch.lastTick = tickOn;
          tick.classList.toggle("is-active", tickOn);
        }
        if (vis === "visible") {
          el.style.transform = `translate3d(0, ${((1 - o) * 10).toFixed(1)}px, 0)`;
        }
      }
      const hasGlow = shade > 0.08;
      if (hasGlow !== this.lastHasChapterGlow) {
        this.lastHasChapterGlow = hasGlow;
        this.el.classList.toggle("has-chapter-glow", hasGlow);
      }
    }
  }

  const sequences = $$(".seq").map((el) => new Sequence(el));


  /* ---------------------------------------------------------
     MOTOR UNIFICADO: PLANIFICACIÓN EN PLANTA -> TRABAJOS SELECCIONADOS
     Secuencia de planta con trazado SVG, despertar fullscreen de Toma 1,
     encuadre centrado en cuadrado, acople fluido en la 1ª tarjeta y
     revelado escalonado de todo el portafolio.
     --------------------------------------------------------- */
  const easeInOutQuart = (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2);

  class TraceToRepertorio {
    constructor(el) {
      this.el = el;
      this.stage = $(".trace-sec__stage", el);
      this.traceMediaWrap = $("[data-tr-trace-media]", el);
      this.traceCanvas = $(".seq__canvas", this.traceMediaWrap);
      this.tracePosterImg = $(".seq__poster img", this.traceMediaWrap);
      this.traceCtx = this.traceCanvas.getContext("2d", { alpha: false });
      this.traceOverlay = $("[data-tr-trace-overlay]", el);
      this.traceConsole = $(".trace__console", this.traceOverlay);

      this.repEl = $("#repertorio");
      this.repGlow = $(".repertorio__glow", this.repEl);
      this.repHead = $("[data-rep-head]", this.repEl);
      this.repIntro = $("[data-rep-intro]", this.repEl);
      this.repGrid = $(".repertorio__grid", this.repEl);
      this.repFoot = $("[data-rep-foot]", this.repEl);
      this.leadCard = $("[data-rep-lead]", this.repEl);
      this.leadScreen = $(".rep-card__screen", this.leadCard);
      this.leadPosterImg = $(".rep-card__poster", this.leadScreen);
      this.repCards = $$("[data-rep-card]", this.repEl);
      this.repCardMeta = this.repCards.map((card, i) => ({
        el: card,
        idx: i + 1,
        relTop: 0,
        height: 300,
        settled: false,
        vars: {},
      }));
      this.repFootRelTop = 600;
      this._repVars = {};
      this._glowVars = {};
      this._headVars = {};
      this._introVars = {};
      this._leadVars = {};
      this._footVars = {};
      this.repVarsMode = "";

      this.portalEl = $("[data-tr-portal]");
      this.portalAura = $("[data-tr-portal-aura]", this.portalEl);
      this.portalFrame = $("[data-tr-portal-frame]", this.portalEl);
      this.portalCanvas = $("[data-tr-portal-canvas]", this.portalEl);
      this.portalCtx = this.portalCanvas ? this.portalCanvas.getContext("2d", { alpha: false }) : null;

      // Config secuencia planta (casa-greenville)
      this.src = el.dataset.src;
      this.count = +el.dataset.count;
      this.version = el.dataset.version || "";
      this.fps = +el.dataset.fps || 24;

      // Config secuencia puente (casona-lago -> Toma 1 / Casa del Lago)
      this.portalSrc = el.dataset.portalSrc || "assets/seq/casona-lago";
      this.portalCount = +(el.dataset.portalCount || 118);
      this.portalVersion = el.dataset.portalVersion || "";
      this.portalFps = +(el.dataset.portalFps || 24);

      this.isHybrid = el.dataset.mode !== "manual";
      this.baseDuration = parseFloat(el.dataset.duration) || 17.5;
      this.autoPlayPaused = false;
      this.autoPlaySuspended = false;
      this.prevRawP = undefined;
      this.lastTrackedY = undefined;

      this.traceBank = null;
      this.unsubTraceBank = null;
      this.traceSet = null;
      this.traceFrameCur = 0;
      this.lastTraceFrameDrawn = -1;
      this.lastTraceDrawnExact = false;
      this.lastTraceHudFrame = -1;
      this.lastTracePctVal = -1;
      this.traceDirty = true;
      this.hasTraceCanvas = false;
      this.traceBitmapsReleased = false;
      this.traceBufferReady = false;

      this.portalBank = null;
      this.unsubPortalBank = null;
      this.portalSet = null;
      this.portalFrameCur = 0;
      this.lastPortalDrawnIdx = -1;
      this.lastPortalDrawnExact = false;
      this.portalDirty = true;
      this.hasPortalCanvas = false;
      this.portalBitmapsReleased = false;
      this.portalBufferReady = false;

      this.lastTraceGray = -1;
      this.traceCur = 0;
      this.traceUnifiedCur = 0;
      this.lastTraceZone = -1;
      this._stageVars = {};
      this.lastPreState = false;
      this.lastPostState = false;
      this._ovVars = {};
      this._mediaVars = {};
      this._portalVars = {};
      this._frameVars = {};
      this._auraVars = {};
      this._txtCache = {};
      this.isPortraitSvg = false;
      this.isOffscreen = false;
      this.traceOverlayHidden = false;
      this.portalHidden = true;
      this.lastWpMask = -1;
      this.lastTraceZoneUi = -1;
      this.needsVisualSync = true;
      this.prog = 0;
      this.progCur = 0;
      this.isScrubbing = false;

      // Estado del acople continuo en Card 1 + revelado de Trabajos Seleccionados
      this.portalFade = 1;
      this.repWake = false;
      this.repColor = false;
      this.repDocked = false;
      this.repSettled = false;
      this.leadSolid = false;
      this.leadSolidFrames = 0;
      this.leadPosterDecoded = false;
      this.isPortraitLayout = false;
      this.centerW = 560;
      this.centerH = 315;
      this.leadW = 400;
      this.leadH = 225;
      this.leadCenterX = 0;
      this.leadRelCenterY = 400;
      this.bufferBadge = createBufferBadge(this.stage);

      // Referencias SVG & HUD de planta
      this.tracePrePathCore = $("#tracePrePathCore", this.traceOverlay);
      this.tracePrePathGlow = $("#tracePrePathGlow", this.traceOverlay);
      this.tracePathCore = $("#tracePathCore", this.traceOverlay);
      this.tracePathGlow = $("#tracePathGlow", this.traceOverlay);
      this.traceDrone = $("[data-trace-drone]", this.traceOverlay);
      this.traceDroneRot = $("[data-trace-drone-rot]", this.traceOverlay);
      this.traceDroneTxt = $("[data-trace-drone-txt]", this.traceOverlay);
      this.traceWakeRing = $("[data-trace-wake]", this.traceOverlay);

      this.tracePrePathCoreV = $("#tracePrePathCoreV", this.traceOverlay);
      this.tracePrePathGlowV = $("#tracePrePathGlowV", this.traceOverlay);
      this.tracePathCoreV = $("#tracePathCoreV", this.traceOverlay);
      this.tracePathGlowV = $("#tracePathGlowV", this.traceOverlay);
      this.traceDroneV = $("[data-trace-drone-v]", this.traceOverlay);
      this.traceDroneRotV = $("[data-trace-drone-rot-v]", this.traceOverlay);
      this.traceDroneTxtV = $("[data-trace-drone-txt-v]", this.traceOverlay);
      this.traceWakeRingV = $("[data-trace-wake-v]", this.traceOverlay);

      this.tracePhasePill = $("[data-trace-phase-pill]", this.traceOverlay);
      this.traceAltEl = $("[data-trace-alt]", this.traceOverlay);
      this.traceYawEl = $("[data-trace-yaw]", this.traceOverlay);
      this.tracePlanStateEl = $("[data-trace-plan-state]", this.traceOverlay);
      this.traceDistEl = $("[data-trace-dist]", this.traceOverlay);
      this.traceRoomNameEl = $("[data-trace-room-name]", this.traceOverlay);
      this.traceTcEl = $("[data-trace-tc]", this.traceOverlay);
      this.traceFrEl = $("[data-hud-fr]", this.traceOverlay);
      this.traceScrub = $(".trace__scrub", this.traceOverlay);
      this.traceScrubFill = $("[data-scrub-fill]", this.traceOverlay);
      this.traceRooms = $$("[data-trace-room]", this.traceOverlay);
      this.traceRoomsV = $$("[data-trace-room-v]", this.traceOverlay);
      this.traceWps = $$("[data-trace-wp]", this.traceOverlay);
      this.traceWpsV = $$("[data-trace-wp-v]", this.traceOverlay);
      this.traceActs = $$("[data-trace-act]", this.traceOverlay).map((n) => ({
        n,
        r: n.dataset.traceAct.split(",").map(Number),
      }));

      this.tracePrePathLen = this.initSvgPathLen(this.tracePrePathCore, this.tracePrePathGlow, 395, true);
      this.tracePrePathLenV = this.initSvgPathLen(this.tracePrePathCoreV, this.tracePrePathGlowV, 145, true);
      this.tracePathLen = this.initSvgPathLen(this.tracePathCore, this.tracePathGlow, 1034);
      this.tracePathLenV = this.initSvgPathLen(this.tracePathCoreV, this.tracePathGlowV, 690);

      this.tracePrePathLut = this.buildSvgPathLut(this.tracePrePathCore, this.tracePrePathLen, 128);
      this.tracePathLut = this.buildSvgPathLut(this.tracePathCore, this.tracePathLen, 384);
      this.tracePrePathLutV = this.buildSvgPathLut(this.tracePrePathCoreV, this.tracePrePathLenV, 96);
      this.tracePathLutV = this.buildSvgPathLut(this.tracePathCoreV, this.tracePathLenV, 320);

      this.bindControls();
      this.bindGridHover();
      this.measure();
      AssetScheduler.registerSource(this);
    }

    bindGridHover() {
      if (!finePointer || reduce || !this.repGrid) return;
      this.repGrid.addEventListener("pointermove", (e) => {
        const card = e.target.closest(".rep-card");
        if (!card) return;
        const rect = card.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const mxPct = clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100);
        const myPct = clamp(((e.clientY - rect.top) / rect.height) * 100, 0, 100);
        card.style.setProperty("--card-mx", `${mxPct.toFixed(1)}%`);
        card.style.setProperty("--card-my", `${myPct.toFixed(1)}%`);
      }, { passive: true });
    }

    buildSvgPathLut(pathEl, totalLen, samples = 256) {
      if (!pathEl || typeof pathEl.getPointAtLength !== "function" || totalLen <= 0) return null;
      try {
        const data = new Float32Array(samples * 3);
        let prevDeg = null;
        for (let i = 0; i < samples; i++) {
          const s = (i / (samples - 1)) * totalLen;
          const pt = pathEl.getPointAtLength(s);
          const p1 = pathEl.getPointAtLength(Math.max(0, s - 4));
          const p2 = pathEl.getPointAtLength(Math.min(totalLen, s + 4));
          let deg = Math.atan2(p2.y - p1.y, p2.x - p1.x) * (180 / Math.PI);
          if (prevDeg !== null) {
            while (deg - prevDeg > 180) deg -= 360;
            while (deg - prevDeg < -180) deg += 360;
          }
          prevDeg = deg;
          const base = i * 3;
          data[base] = pt.x;
          data[base + 1] = pt.y;
          data[base + 2] = deg;
        }
        return { data, samples, totalLen };
      } catch (_) {
        return null;
      }
    }

    sampleSvgPathLut(lut, s) {
      const f = clamp(s / Math.max(0.001, lut.totalLen), 0, 1) * (lut.samples - 1);
      const i0 = Math.min(lut.samples - 2, Math.floor(f));
      const t = f - i0;
      const b0 = i0 * 3;
      const b1 = b0 + 3;
      const d = lut.data;
      return {
        x: d[b0] + (d[b1] - d[b0]) * t,
        y: d[b0 + 1] + (d[b1 + 1] - d[b0 + 1]) * t,
        deg: d[b0 + 2] + (d[b1 + 2] - d[b0 + 2]) * t,
      };
    }

    initSvgPathLen(coreEl, glowEl, fallbackLen, doubleGap = false) {
      let total = fallbackLen;
      if (coreEl && typeof coreEl.getTotalLength === "function") {
        try {
          const measured = coreEl.getTotalLength();
          if (measured > 20) total = measured;
        } catch (_) {}
      }
      const dashStr = doubleGap ? `${total} ${total}` : `${total}`;
      if (coreEl) {
        coreEl.style.strokeDasharray = dashStr;
        coreEl.style.strokeDashoffset = `${total}`;
      }
      if (glowEl) {
        glowEl.style.strokeDasharray = dashStr;
        glowEl.style.strokeDashoffset = `${total}`;
      }
      return total;
    }

    pickTraceSet() {
      const targetWidthPx = this.traceCanvas ? this.traceCanvas.width : Math.round(vw * NET_PROFILE.maxCanvasDpr);
      return pickOptimalSet({ portraitAllowed: true, targetWidthPx });
    }

    pickPortalSet() {
      return (NET_PROFILE.isConstrainedNet || NET_PROFILE.isLowMem) ? "sm" : "md";
    }

    bindControls() {
      if (this.traceScrub) {
        bindTimelineScrub(
          this.traceScrub,
          (r, opts) => {
            const startP = this.preEndP || 0;
            const targetP = r <= 0.01 ? 0 : (startP + r * Math.max(0.01, this.planEndP - startP));
            this.seekToUnifiedProgress(targetP, opts);
          },
          (active) => { this.isScrubbing = active; }
        );
        this.traceScrub.addEventListener("keydown", (e) => {
          const startP = this.preEndP || 0;
          const step = (e.shiftKey ? 0.1 : 0.04) * Math.max(0.05, this.planEndP - startP);
          if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); this.seekToUnifiedProgress(clamp(Math.max(this.prog, startP) + step, 0, this.planEndP)); }
          if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); this.seekToUnifiedProgress(clamp(this.prog - step, 0, this.planEndP)); }
        });
      }
    }

    seekToUnifiedProgress(p, opts = {}) {
      const targetP = clamp(p, 0, 1);
      const targetY = this.top + targetP * this.len;
      this.seekingUntil = performance.now() + (opts.immediate ? 120 : 780);
      if (!this.autoPlayPaused) this.autoPlaySuspended = false;
      scrollToTarget(targetY, { duration: 0.72, immediate: !!opts.immediate });
    }

    measure() {
      const dpr = Math.min(window.devicePixelRatio || 1, NET_PROFILE.maxCanvasDpr);
      const isLandscape = vw >= vh;
      const tw = Math.min(1920, Math.round(vw * dpr));
      const th = Math.min(isLandscape ? 1080 : 1440, Math.round(vh * dpr));
      if (this.traceCanvas.width !== tw || this.traceCanvas.height !== th) {
        this.traceCanvas.width = tw;
        this.traceCanvas.height = th;
        this.traceDirty = true;
      }
      if (this.portalCanvas && (!this.portalCanvas.width || !this.portalCanvas.height)) {
        this.portalCanvas.width = 960;
        this.portalCanvas.height = 840;
        this.portalDirty = true;
      }

      this.isPortraitSvg = vw <= 900 || (vw / Math.max(1, vh) <= 1.0);
      const isPortraitLayout = (vw / Math.max(1, vh)) < 0.92 || vw <= 900;
      this.isPortraitLayout = isPortraitLayout;
      this.top = this.el.offsetTop;
      this.traceLen = Math.max(1, this.el.offsetHeight - vh);
      this.repTop = this.repEl ? this.repEl.offsetTop : (this.top + this.el.offsetHeight);
      this.repHeight = this.repEl ? this.repEl.offsetHeight : vh;
      this.repEnd = this.repTop + this.repHeight;
      this.len = Math.max(1, this.repTop - this.top);
      this.traceSplitP = this.traceLen / this.len;

      const cinemaEl = $("#propiedad");
      const cinemaEndY = cinemaEl ? (cinemaEl.offsetTop + cinemaEl.offsetHeight - vh) : this.top;
      const overlapPx = Math.max(0, cinemaEndY - this.top);
      this.overlapEndP = clamp(overlapPx / this.len, 0, 0.30);
      const tracePostSpan = Math.max(0.05, this.traceSplitP - this.overlapEndP);

      this.planEndP = this.overlapEndP + tracePostSpan * 0.61;
      this.preEndP = this.overlapEndP + tracePostSpan * 0.055;
      this.bridgeStartP = this.overlapEndP + tracePostSpan * 0.59;
      this.traceMediaEndP = this.overlapEndP + tracePostSpan * 0.78;
      this.portalStartP = this.bridgeStartP + 0.08 * (this.traceSplitP - this.bridgeStartP);
      this.flightStartP = this.bridgeStartP + 0.28 * (this.traceSplitP - this.bridgeStartP);
      this.flightEndP = 1 - 0.008 * (1 - this.traceSplitP);
      this.shrinkStartP = this.flightStartP;
      this.shrinkEndP = Math.max(this.flightStartP + 0.08, this.traceSplitP + 0.44 * (1 - this.traceSplitP));
      this.dockStartP = this.traceSplitP;
      this.dockEndP = this.flightEndP;

      // Cuadro centrado siempre en formato horizontal 16:9 (misma proporción exacta que la 1ª tarjeta)
      this.centerW = isPortraitLayout
        ? clamp(Math.round(vw * 0.78), 268, 460)
        : clamp(Math.round(Math.min(vw * 0.42, vh * 0.42 * (16 / 9))), 340, 620);

      if (this.repEl && this.leadScreen) {
        const repRect = this.repEl.getBoundingClientRect();
        const leadRect = this.leadScreen.getBoundingClientRect();
        if (leadRect.width > 20 && leadRect.height > 20) {
          this.leadW = leadRect.width;
          this.leadH = leadRect.height;
          this.leadCenterX = leadRect.left + leadRect.width * 0.5;
          this.leadRelCenterY = (leadRect.top - repRect.top) + leadRect.height * 0.5;
        }
        const offsetWithinRep = (node) => {
          let top = 0, cur = node;
          while (cur && cur !== this.repEl) {
            top += cur.offsetTop || 0;
            cur = cur.offsetParent;
          }
          return top;
        };
        this.repCardMeta.forEach((m) => {
          m.relTop = offsetWithinRep(m.el);
          m.height = m.el.offsetHeight || 300;
        });
        if (this.repFoot) {
          this.repFootRelTop = offsetWithinRep(this.repFoot);
        }
      }
      const leadRatio = (this.leadW > 20 && this.leadH > 20) ? (this.leadH / this.leadW) : (9 / 16);
      this.centerH = this.centerW * leadRatio;

      this.needsVisualSync = true;

      const nextTraceSet = this.pickTraceSet();
      if (this.traceSet && nextTraceSet !== this.traceSet) {
        this.ensureTraceBank(nextTraceSet);
      }
      const nextPortalSet = this.pickPortalSet();
      if (this.portalSet && nextPortalSet !== this.portalSet) {
        this.ensurePortalBank(nextPortalSet);
      }

      if (this.traceDirty && this.traceBank) this.drawTrace(this.traceFrameCur);
      if (this.portalDirty && this.portalBank) this.drawPortal(this.portalFrameCur);
    }

    ensureTraceBank(set = this.pickTraceSet()) {
      if (this.traceSet === set && this.traceBank) return this.traceBank;
      if (this.unsubTraceBank) { this.unsubTraceBank(); this.unsubTraceBank = null; }
      this.traceSet = set;
      this.traceBank = getFrameBank(this.src, this.count, this.version, set);
      this.lastTraceFrameDrawn = -1;
      this.lastTraceDrawnExact = false;
      this.traceDirty = true;
      this.unsubTraceBank = this.traceBank.subscribe((frameIdx, isBitmap) => {
        if (!isBitmap) return;
        const curIdx = Math.round(this.traceFrameCur);
        if (frameIdx === 0 && !this.hasTraceCanvas) this.drawTrace(0);
        if (Math.abs(frameIdx - curIdx) <= 2 || (frameIdx === curIdx && !this.lastTraceDrawnExact)) {
          this.traceDirty = true;
        }
      });
      AssetScheduler.schedulePump();
      return this.traceBank;
    }

    ensurePortalBank(set = this.pickPortalSet()) {
      if (this.portalSet === set && this.portalBank) return this.portalBank;
      if (this.unsubPortalBank) { this.unsubPortalBank(); this.unsubPortalBank = null; }
      this.portalSet = set;
      this.portalBank = getFrameBank(this.portalSrc, this.portalCount, this.portalVersion, set);
      this.lastPortalDrawnIdx = -1;
      this.lastPortalDrawnExact = false;
      this.portalDirty = true;
      this.unsubPortalBank = this.portalBank.subscribe((frameIdx, isBitmap) => {
        if (!isBitmap) return;
        const curIdx = Math.round(this.portalFrameCur);
        if (frameIdx === 0 && !this.hasPortalCanvas) this.drawPortal(0);
        if (Math.abs(frameIdx - curIdx) <= 2 || (frameIdx === curIdx && !this.lastPortalDrawnExact)) {
          this.portalDirty = true;
        }
      });
      AssetScheduler.schedulePump();
      return this.portalBank;
    }

    loadTrace(set = this.pickTraceSet()) {
      this.ensureTraceBank(set);
      this.ensurePortalBank();
      if (!this.leadPosterDecoded) {
        this.leadPosterDecoded = true;
        const posters = this.repEl ? $$(".rep-card__poster", this.repEl) : (this.leadPosterImg ? [this.leadPosterImg] : []);
        posters.forEach((img, idx) => {
          if (img.loading === "lazy") img.loading = "eager";
          if (typeof img.decode === "function") {
            setTimeout(() => { img.decode().catch(() => {}); }, idx * 90);
          }
        });
      }
    }

    drawTrace(pos) {
      if (!this.traceBank) return;
      const f = Math.round(clamp(pos, 0, this.count - 1));
      if (this.lastTraceFrameDrawn === f && this.lastTraceDrawnExact && !this.traceDirty) return;

      const hit = this.traceBank.getBestDrawable(f);
      if (!hit || !hit.img) return;
      const img = hit.img;
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      if (!iw || !ih) return;

      if (this.lastTraceFrameDrawn === hit.frameIdx && this.lastTraceDrawnExact === hit.exact && !this.traceDirty) return;

      const c = this.traceCanvas, ctx = this.traceCtx;
      const cw = c.width, ch = c.height;
      if (!cw || !ch) return;

      if (!this.hasTraceCanvas) {
        this.hasTraceCanvas = true;
        this.traceMediaWrap.classList.add("has-canvas");
      }

      const s = Math.max(cw / iw, ch / ih);
      const dw = iw * s, dh = ih * s;
      const x = (cw - dw) / 2, y = (ch - dh) / 2;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "low";
      ctx.drawImage(img, x, y, dw, dh);
      this.lastTraceFrameDrawn = hit.frameIdx;
      this.lastTraceDrawnExact = hit.exact;
      this.traceDirty = false;
    }

    drawPortal(pos) {
      if (!this.portalBank || !this.portalCanvas || !this.portalCtx) return;
      const f = Math.round(clamp(pos, 0, this.portalCount - 1));
      if (this.lastPortalDrawnIdx === f && this.lastPortalDrawnExact && !this.portalDirty) return;

      const hit = this.portalBank.getBestDrawable(f);
      if (!hit || !hit.img) return;
      const img = hit.img;
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      if (!iw || !ih) return;

      const c = this.portalCanvas;
      const wantW = Math.min(960, iw);
      const wantH = Math.round((wantW * ih) / iw);
      this.portalCanvasRatio = wantW / Math.max(1, wantH);
      if (c.width !== wantW || c.height !== wantH) {
        c.width = wantW;
        c.height = wantH;
        this.portalDirty = true;
      }

      if (this.lastPortalDrawnIdx === hit.frameIdx && this.lastPortalDrawnExact === hit.exact && !this.portalDirty) return;

      const ctx = this.portalCtx;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "low";
      ctx.drawImage(img, 0, 0, wantW, wantH);
      this.lastPortalDrawnIdx = hit.frameIdx;
      this.lastPortalDrawnExact = hit.exact;
      this.portalDirty = false;
      if (!this.hasPortalCanvas && this.portalEl) {
        this.hasPortalCanvas = true;
        this.portalEl.classList.add("has-canvas");
      }
    }

    setTraceFilter() {
      if (this.lastTraceGray !== 0) {
        this.lastTraceGray = 0;
        this.traceCanvas.style.filter = "none";
        if (this.tracePosterImg) this.tracePosterImg.style.filter = "none";
      }
    }

    getLoadJobs(y, viewH) {
      const secEnd = this.repEnd || (this.repTop + viewH);
      const inView = y + viewH >= this.top - viewH * 0.25 && y <= secEnd + viewH * 0.25;
      const dist = inView ? 0 : (y + viewH < this.top ? this.top - (y + viewH) : y - secEnd);
      if (!inView && dist > viewH * 2.4 && NET_PROFILE.isSaveData) return [];

      const rawP = (y - this.top) / this.len;
      const bridgeT = clamp((rawP - this.bridgeStartP) / Math.max(0.001, this.traceSplitP - this.bridgeStartP), 0, 1);
      const jobs = [];
      const needTrace = bridgeT < 0.56;
      const needPortal = y <= secEnd + viewH * 0.35;

      if (needTrace) {
        const traceBank = this.traceBank || this.ensureTraceBank();
        if (inView) {
          jobs.push({
            bank: traceBank,
            priority: 0,
            distance: 0,
            anchor: clamp(Math.round(this.traceFrameCur), 0, this.count - 1),
            start: 0,
            end: this.count - 1,
            isReel: false,
          });
        } else if (dist <= viewH * 1.6) {
          const preEnd = Math.min(this.count - 1, 40);
          jobs.push({ bank: traceBank, priority: 0.7, distance: dist, anchor: 0, start: 0, end: preEnd, isReel: false });
          if (!NET_PROFILE.isSaveData) {
            jobs.push({ bank: traceBank, priority: 1.7, distance: dist, anchor: preEnd + 1, start: 0, end: this.count - 1, isReel: false });
          }
        } else if (!NET_PROFILE.isSaveData) {
          const preEnd = Math.min(this.count - 1, 36);
          const distWeight = Math.min(2.0, dist / Math.max(1, viewH * 6));
          jobs.push({ bank: traceBank, priority: 2.2 + distWeight * 0.5, distance: dist, anchor: 0, start: 0, end: preEnd, isReel: false });
          if (!NET_PROFILE.isConstrainedNet) {
            jobs.push({ bank: traceBank, priority: 3.1 + distWeight, distance: dist, anchor: preEnd + 1, start: 0, end: this.count - 1, isReel: false });
          }
        }
      }

      if (needPortal && (!NET_PROFILE.isSaveData || inView)) {
        const portalBank = this.portalBank || this.ensurePortalBank();
        const anchor = clamp(Math.round(this.portalFrameCur), 0, this.portalCount - 1);
        const prio = inView
          ? (rawP >= this.planEndP * 0.65 ? 0 : 0.35)
          : (dist <= viewH * 1.6 ? 1.15 : 2.6 + Math.min(1.5, dist / Math.max(1, viewH * 6)));
        jobs.push({
          bank: portalBank,
          priority: prio,
          distance: inView ? 0 : dist,
          anchor,
          start: 0,
          end: (inView || dist <= viewH * 1.6) ? this.portalCount - 1 : Math.min(this.portalCount - 1, 36),
          isReel: false,
        });
      }

      return jobs;
    }

    collectBankDistances(y, viewH, distMap) {
      const secEnd = this.repEnd || (this.repTop + viewH);
      const baseDist = (y + viewH >= this.top && y <= secEnd)
        ? 0
        : (y + viewH < this.top ? this.top - (y + viewH) : y - secEnd);
      if (this.traceBank) {
        const prev = distMap.get(this.traceBank.key);
        if (prev === undefined || baseDist < prev) distMap.set(this.traceBank.key, baseDist);
      }
      if (this.portalBank) {
        const prev = distMap.get(this.portalBank.key);
        if (prev === undefined || baseDist < prev) distMap.set(this.portalBank.key, baseDist);
      }
    }

    updateTraceOverlay(unifiedTarget, bridgeT, rawEntryP, dt) {
      const ov = this.traceOverlay.style;
      const ovc = this._ovVars;
      const mwc = this._mediaVars;
      const sc = this._stageVars;
      const tc = this._txtCache;
      const overlapEndP = this.overlapEndP ?? 0.078;
      const preEndP = this.preEndP || (overlapEndP + 0.032);
      const preRatio = clamp(preEndP / Math.max(0.001, this.planEndP || 0.42), 0.08, 0.38);
      const k = reduce ? 1 : (dt ? Math.min(1, 1 - Math.exp(-42 * dt)) : 0.45);
      this.traceUnifiedCur += (unifiedTarget - this.traceUnifiedCur) * k;
      if (Math.abs(unifiedTarget - this.traceUnifiedCur) < 0.001) this.traceUnifiedCur = unifiedTarget;
      const utp = clamp(this.traceUnifiedCur, 0, 1);
      const preStartRatio = clamp((overlapEndP * 0.18) / Math.max(0.001, this.planEndP || 0.42), 0, preRatio * 0.55);
      const preTp = clamp((utp - preStartRatio) / Math.max(0.001, preRatio - preStartRatio), 0, 1);
      const tp = clamp((utp - preRatio) / Math.max(0.001, 1 - preRatio), 0, 1);
      this.traceCur = tp;

      const bgOp = reduce
        ? (rawEntryP >= 0 ? 1 : 0)
        : (overlapEndP > 0 ? smooth(range(rawEntryP, overlapEndP * 0.85, overlapEndP * 0.98)) : (rawEntryP >= 0 ? 1 : 0));
      setCssVar(this.stage.style, sc, "--trace-bg-op", bgOp.toFixed(3));

      const exitHud = reduce ? (bridgeT > 0.1 ? 1 : 0) : smooth(range(bridgeT, 0.00, 0.34));
      const exitSvgFade = reduce ? (bridgeT > 0.2 ? 1 : 0) : smooth(range(bridgeT, 0.08, 0.44));
      const preWake = reduce
        ? (rawEntryP >= 0 ? 1 : 0)
        : smooth(range(rawEntryP, overlapEndP * 0.16, overlapEndP * 0.30));
      const droneScale = 1;
      const hudWake = reduce
        ? (rawEntryP >= 0 ? 1 : 0)
        : smooth(range(rawEntryP, overlapEndP + 0.035, overlapEndP + 0.085));
      const hudOp = hudWake * (1 - exitHud);
      const hudEnterY = !reduce ? (1 - hudWake) * 10 : 0;
      const svgOp = (1 - exitSvgFade) * preWake;

      setCssVar(ov, ovc, "--trace-entry-y", "0.0px");
      setCssVar(ov, ovc, "--trace-hud-op", hudOp.toFixed(3));
      setCssVar(ov, ovc, "--trace-hud-top-y", `${((-exitHud * 14) - hudEnterY).toFixed(1)}px`);
      setCssVar(ov, ovc, "--trace-hud-bot-y", `${((exitHud * 14) + hudEnterY).toFixed(1)}px`);
      setCssVar(ov, ovc, "--trace-svg-op", svgOp.toFixed(3));

      const traceVisible = rawEntryP >= 0 && (svgOp > 0.005 || hudOp > 0.005);
      setVisCached(this.traceOverlay, traceVisible ? "visible" : "hidden");
      this.traceOverlayHidden = !traceVisible && bridgeT >= 0.44;
      if (this.traceConsole) {
        const peStr = hudOp > 0.15 ? "auto" : "none";
        if (this.traceConsole._pe !== peStr) {
          this.traceConsole._pe = peStr;
          this.traceConsole.style.pointerEvents = peStr;
        }
      }

      const exitFade = 1 - smooth(range(bridgeT, 0.06, 0.38));
      const preRetract = reduce ? 1 : smooth(range(tp, 0.04, 0.34));
      const prePathExitOp = (preWake * (1 - smooth(range(tp, 0.24, 0.38))) * exitFade).toFixed(3);
      const pathExitOp = ((tp > 0.001 || preTp >= 0.99 ? 1 : 0) * exitFade).toFixed(3);
      let yawReading = 78;

      if (!this.isPortraitSvg) {
        const preTotalLen = this.tracePrePathLen || 395;
        const preCurLen = preTp * preTotalLen;
        const preDashOffset = (preTp < 1 ? preTotalLen * (1 - preTp) : -preTotalLen * preRetract).toFixed(1);
        if (this.tracePrePathCore) {
          if (this.tracePrePathCore._dash !== preDashOffset) { this.tracePrePathCore._dash = preDashOffset; this.tracePrePathCore.style.strokeDashoffset = preDashOffset; }
          if (this.tracePrePathCore._op !== prePathExitOp) { this.tracePrePathCore._op = prePathExitOp; this.tracePrePathCore.style.opacity = prePathExitOp; }
        }
        if (this.tracePrePathGlow) {
          if (this.tracePrePathGlow._dash !== preDashOffset) { this.tracePrePathGlow._dash = preDashOffset; this.tracePrePathGlow.style.strokeDashoffset = preDashOffset; }
          if (this.tracePrePathGlow._op !== prePathExitOp) { this.tracePrePathGlow._op = prePathExitOp; this.tracePrePathGlow.style.opacity = prePathExitOp; }
        }

        const totalLen = this.tracePathLen || 1034;
        const curLen = tp * totalLen;
        const dashOffset = (totalLen - curLen).toFixed(1);
        if (this.tracePathCore) {
          if (this.tracePathCore._dash !== dashOffset) { this.tracePathCore._dash = dashOffset; this.tracePathCore.style.strokeDashoffset = dashOffset; }
          if (this.tracePathCore._op !== pathExitOp) { this.tracePathCore._op = pathExitOp; this.tracePathCore.style.opacity = pathExitOp; }
        }
        if (this.tracePathGlow) {
          if (this.tracePathGlow._dash !== dashOffset) { this.tracePathGlow._dash = dashOffset; this.tracePathGlow.style.strokeDashoffset = dashOffset; }
          if (this.tracePathGlow._op !== pathExitOp) { this.tracePathGlow._op = pathExitOp; this.tracePathGlow.style.opacity = pathExitOp; }
        }

        const usePre = utp < preRatio && this.tracePrePathCore;
        const activeLut = usePre ? this.tracePrePathLut : this.tracePathLut;
        const activePath = usePre ? this.tracePrePathCore : this.tracePathCore;
        const activeLen = usePre ? preTotalLen : totalLen;
        const activeCur = usePre ? preCurLen : curLen;
        if ((activeLut || activePath) && this.traceDrone) {
          try {
            let px, py, tangentDeg;
            if (activeLut) {
              const s = this.sampleSvgPathLut(activeLut, activeCur);
              px = s.x; py = s.y; tangentDeg = s.deg;
            } else {
              const pt = activePath.getPointAtLength(activeCur);
              const p1 = activePath.getPointAtLength(Math.max(0, activeCur - 6));
              const p2 = activePath.getPointAtLength(Math.min(activeLen, activeCur + 6));
              px = pt.x; py = pt.y;
              tangentDeg = Math.atan2(p2.y - p1.y, p2.x - p1.x) * (180 / Math.PI);
            }
            const patioLook = usePre ? 0 : Math.sin(range(tp, 0.22, 0.44) * Math.PI) * -24;
            const naveLook = usePre ? 0 : Math.sin(range(tp, 0.46, 0.76) * Math.PI) * 16;
            const coneDeg = tangentDeg + patioLook + naveLook;
            yawReading = Math.round((90 + coneDeg + 360) % 360);
            const trStr = `translate(${px.toFixed(1)}, ${py.toFixed(1)}) scale(${droneScale.toFixed(3)})`;
            if (this.traceDrone._tr !== trStr) { this.traceDrone._tr = trStr; this.traceDrone.setAttribute("transform", trStr); }
            if (this.traceDroneRot) {
              const rotStr = `rotate(${coneDeg.toFixed(1)})`;
              if (this.traceDroneRot._rot !== rotStr) { this.traceDroneRot._rot = rotStr; this.traceDroneRot.setAttribute("transform", rotStr); }
            }
          } catch (_) {}
        }
      } else if (this.tracePathCoreV) {
        const preTotalLenV = this.tracePrePathLenV || 145;
        const preCurLenV = preTp * preTotalLenV;
        const preDashOffsetV = (preTp < 1 ? preTotalLenV * (1 - preTp) : -preTotalLenV * preRetract).toFixed(1);
        if (this.tracePrePathCoreV) {
          if (this.tracePrePathCoreV._dash !== preDashOffsetV) { this.tracePrePathCoreV._dash = preDashOffsetV; this.tracePrePathCoreV.style.strokeDashoffset = preDashOffsetV; }
          if (this.tracePrePathCoreV._op !== prePathExitOp) { this.tracePrePathCoreV._op = prePathExitOp; this.tracePrePathCoreV.style.opacity = prePathExitOp; }
        }
        if (this.tracePrePathGlowV) {
          if (this.tracePrePathGlowV._dash !== preDashOffsetV) { this.tracePrePathGlowV._dash = preDashOffsetV; this.tracePrePathGlowV.style.strokeDashoffset = preDashOffsetV; }
          if (this.tracePrePathGlowV._op !== prePathExitOp) { this.tracePrePathGlowV._op = prePathExitOp; this.tracePrePathGlowV.style.opacity = prePathExitOp; }
        }

        const totalLenV = this.tracePathLenV || 690;
        const curLenV = tp * totalLenV;
        const dashOffsetV = (totalLenV - curLenV).toFixed(1);
        if (this.tracePathCoreV._dash !== dashOffsetV) { this.tracePathCoreV._dash = dashOffsetV; this.tracePathCoreV.style.strokeDashoffset = dashOffsetV; }
        if (this.tracePathCoreV._op !== pathExitOp) { this.tracePathCoreV._op = pathExitOp; this.tracePathCoreV.style.opacity = pathExitOp; }
        if (this.tracePathGlowV) {
          if (this.tracePathGlowV._dash !== dashOffsetV) { this.tracePathGlowV._dash = dashOffsetV; this.tracePathGlowV.style.strokeDashoffset = dashOffsetV; }
          if (this.tracePathGlowV._op !== pathExitOp) { this.tracePathGlowV._op = pathExitOp; this.tracePathGlowV.style.opacity = pathExitOp; }
        }

        const usePreV = utp < preRatio && this.tracePrePathCoreV;
        const activeLutV = usePreV ? this.tracePrePathLutV : this.tracePathLutV;
        const activePathV = usePreV ? this.tracePrePathCoreV : this.tracePathCoreV;
        const activeLenV = usePreV ? preTotalLenV : totalLenV;
        const activeCurV = usePreV ? preCurLenV : curLenV;
        if ((activeLutV || activePathV) && this.traceDroneV) {
          try {
            let pxV, pyV, tangentDegV;
            if (activeLutV) {
              const sV = this.sampleSvgPathLut(activeLutV, activeCurV);
              pxV = sV.x; pyV = sV.y; tangentDegV = sV.deg;
            } else {
              const ptV = activePathV.getPointAtLength(activeCurV);
              const p1V = activePathV.getPointAtLength(Math.max(0, activeCurV - 6));
              const p2V = activePathV.getPointAtLength(Math.min(activeLenV, activeCurV + 6));
              pxV = ptV.x; pyV = ptV.y;
              tangentDegV = Math.atan2(p2V.y - p1V.y, p2V.x - p1V.x) * (180 / Math.PI);
            }
            const patioLookV = usePreV ? 0 : Math.sin(range(tp, 0.22, 0.44) * Math.PI) * -20;
            const naveLookV = usePreV ? 0 : Math.sin(range(tp, 0.46, 0.76) * Math.PI) * 16;
            const coneDegV = (tangentDegV - 90) + patioLookV + naveLookV;
            yawReading = Math.round((tangentDegV + patioLookV + naveLookV + 360) % 360);
            const trStrV = `translate(${pxV.toFixed(1)}, ${pyV.toFixed(1)}) scale(${droneScale.toFixed(3)})`;
            if (this.traceDroneV._tr !== trStrV) { this.traceDroneV._tr = trStrV; this.traceDroneV.setAttribute("transform", trStrV); }
            if (this.traceDroneRotV) {
              const rotStrV = `rotate(${coneDegV.toFixed(1)})`;
              if (this.traceDroneRotV._rot !== rotStrV) { this.traceDroneRotV._rot = rotStrV; this.traceDroneRotV.setAttribute("transform", rotStrV); }
            }
          } catch (_) {}
        }
      }

      const retract3 = 1 - smooth(range(bridgeT, 0.04, 0.30));
      const retract2 = 1 - smooth(range(bridgeT, 0.08, 0.36));
      const retract1 = 1 - smooth(range(bridgeT, 0.12, 0.40));
      const retractGrid = 1 - smooth(range(bridgeT, 0.10, 0.44));
      const retractPlan = 1 - smooth(range(bridgeT, 0.12, 0.46));

      const darkenBase = 1;
      const darkenBridge = smooth(range(bridgeT, 0.02, 0.42)) * 0.34;
      setCssVar(this.traceMediaWrap.style, mwc, "--trace-darken-op", clamp(darkenBase + darkenBridge, 0, 1).toFixed(3));
      setCssVar(this.traceMediaWrap.style, mwc, "--trace-base-veil-op", "1.000");

      const extOp = (reduce ? 1 : smooth(range(tp, 0.12, 0.26))) * retractGrid;
      const gridOp = (reduce ? 1 : smooth(range(tp, 0.13, 0.28))) * retractGrid;
      const flightOp = preWake * (1 - exitSvgFade);
      const preGhostOp = (reduce ? 0 : smooth(range(rawEntryP, overlapEndP * 0.55, overlapEndP * 0.98)) * (1 - smooth(range(tp, 0.02, 0.24)))) * 0.30 * (1 - exitSvgFade);
      const originOp = (reduce ? 1 : smooth(range(preTp, 0.72, 0.98))) * retractGrid;
      const wpOp = (reduce ? 1 : smooth(range(tp, 0.14, 0.28))) * retractGrid;

      setCssVar(ov, ovc, "--trace-ext-op", extOp.toFixed(3));
      setCssVar(ov, ovc, "--trace-flight-op", flightOp.toFixed(3));
      setCssVar(ov, ovc, "--trace-pre-ghost-op", preGhostOp.toFixed(3));
      setCssVar(ov, ovc, "--trace-origin-op", originOp.toFixed(3));
      setCssVar(ov, ovc, "--trace-wp-op", wpOp.toFixed(3));
      setCssVar(ov, ovc, "--trace-grid-op", gridOp.toFixed(3));
      setCssVar(ov, ovc, "--trace-plan-op", ((reduce ? 1 : smooth(range(tp, 0.14, 0.28))) * retractPlan).toFixed(3));
      setCssVar(ov, ovc, "--trace-draw-1", ((reduce ? 1 : smooth(range(tp, 0.15, 0.32))) * retract1).toFixed(3));
      setCssVar(ov, ovc, "--trace-draw-2", ((reduce ? 1 : smooth(range(tp, 0.22, 0.40))) * retract2).toFixed(3));
      setCssVar(ov, ovc, "--trace-draw-3", ((reduce ? 1 : smooth(range(tp, 0.28, 0.46))) * retract3).toFixed(3));
      setCssVar(ov, ovc, "--trace-sec1-op", ((reduce ? 1 : smooth(range(tp, 0.14, 0.27))) * retractPlan).toFixed(3));
      setCssVar(ov, ovc, "--trace-sec2-op", ((reduce ? 1 : smooth(range(tp, 0.21, 0.35))) * retractPlan).toFixed(3));
      setCssVar(ov, ovc, "--trace-sec3-op", ((reduce ? 1 : smooth(range(tp, 0.27, 0.42))) * retractPlan).toFixed(3));
      setCssVar(ov, ovc, "--trace-ghost-op", ((reduce ? 0.42 : 0.42 * smooth(range(tp, 0.03, 0.22))) * (1 - smooth(range(tp, 0.92, 0.99))) * retractGrid).toFixed(3));

      const wakeWave = range(tp, 0.16, 0.32);
      const activeWake = this.isPortraitSvg ? this.traceWakeRingV : this.traceWakeRing;
      if (activeWake) {
        if (wakeWave > 0 && wakeWave < 1) {
          activeWake.setAttribute("r", (10 + smooth(wakeWave) * (this.isPortraitSvg ? 150 : 195)).toFixed(1));
          activeWake.setAttribute("stroke-opacity", (Math.sin(wakeWave * Math.PI) * 0.56).toFixed(3));
          activeWake._op0 = false;
        } else if (activeWake._op0 !== true) {
          activeWake._op0 = true;
          activeWake.setAttribute("stroke-opacity", "0");
        }
      }

      const preCamFocus = reduce ? 0 : (1 - smooth(range(rawEntryP, overlapEndP * 0.65, preEndP + 0.055)));
      let camX = 0, camY = 0, camScale = 1;
      if (this.isPortraitSvg || vw <= 768) {
        camY = (0.35 - tp * 0.70) * 16 + preCamFocus * 12;
        camScale = 1 + preCamFocus * 0.05 + exitSvgFade * 0.10;
      } else {
        camScale = 1 + preCamFocus * 0.08 + exitSvgFade * 0.13;
        camX = preCamFocus * Math.min(vw * 0.055, 76);
        camY = preCamFocus * 16;
      }
      setCssVar(ov, ovc, "--trace-cam-x", `${camX.toFixed(1)}px`);
      setCssVar(ov, ovc, "--trace-cam-y", `${camY.toFixed(1)}px`);
      setCssVar(ov, ovc, "--trace-cam-scale", camScale.toFixed(4));
      setCssVar(ov, ovc, "--trace-cam-rx", "0deg");
      setCssVar(ov, ovc, "--trace-cam-ry", "0deg");

      const zoneIdx = tp < 0.24 ? 0 : (tp < 0.50 ? 1 : (tp < 0.78 ? 2 : 3));
      if (zoneIdx !== this.lastTraceZoneUi) {
        this.lastTraceZoneUi = zoneIdx;
        const activeRoomNum = zoneIdx === 1 ? "2" : (zoneIdx === 2 ? "3" : (zoneIdx === 3 ? "4" : "1"));
        this.traceRooms.forEach((r) => r.classList.toggle("is-active", r.dataset.traceRoom === activeRoomNum));
        this.traceRoomsV.forEach((r) => r.classList.toggle("is-active", r.dataset.traceRoomV === activeRoomNum));
        const phaseLabels = ["01 · Estudio previo", "02 · Cruce de acceso", "03 · Recorrido interior", "04 · Cierre exterior"];
        const roomLabels = ["Aproximación exterior", "Umbral de ingreso", "Ambientes centrales", "Salida al parque"];
        const planStates = ["Exterior", "Ingreso", "Interior", "Completado"];
        setTextCached(this.tracePhasePill, tc, "pill", phaseLabels[zoneIdx]);
        setTextCached(this.traceRoomNameEl, tc, "room", roomLabels[zoneIdx]);
        setTextCached(this.tracePlanStateEl, tc, "plan", planStates[zoneIdx]);
      }

      if (zoneIdx !== this.lastTraceZone) {
        if (this.lastTraceZone !== -1 && rawEntryP > preEndP * 0.75 && bridgeT < 0.15) playTactileTick(620 + zoneIdx * 55, 0.025, 0.018);
        this.lastTraceZone = zoneIdx;
      }

      const wpThresholds = [0.0, 0.25, 0.41, 0.59, 0.79, 0.96];
      let wpMask = 0;
      if (preTp >= 0.80) wpMask |= 1;
      for (let idx = 1; idx < wpThresholds.length; idx++) {
        if (tp >= wpThresholds[idx]) wpMask |= (1 << idx);
      }
      if (wpMask !== this.lastWpMask) {
        this.lastWpMask = wpMask;
        this.traceWps.forEach((wp, idx) => wp.classList.toggle("is-reached", (wpMask & (1 << idx)) !== 0));
        this.traceWpsV.forEach((wp, idx) => wp.classList.toggle("is-reached", (wpMask & (1 << idx)) !== 0));
      }

      const rippleIn = smooth(range(tp, 0.76, 0.96));
      const rippleExit = smooth(range(bridgeT, 0.00, 0.42));
      const rippleOp = rippleIn * (1 - rippleExit);
      setCssVar(ov, ovc, "--trace-ripple-op", rippleOp.toFixed(3));
      setCssVar(ov, ovc, "--trace-ripple-s", (0.82 + rippleIn * 0.36 + rippleExit * 1.25).toFixed(3));

      const metersNum = Math.round(tp * 64.8);
      const meters = (tp * 64.8).toFixed(1);
      const altM = tp < 0.22 ? (1.85 - (tp / 0.22) * 0.15) : (tp < 0.78 ? 1.70 : (1.70 - ((tp - 0.78) / 0.22) * 0.25));
      setTextCached(this.isPortraitSvg ? this.traceDroneTxtV : this.traceDroneTxt, tc, "dTxt", `${metersNum}m · +${altM.toFixed(1)}m`);
      setTextCached(this.traceDistEl, tc, "dist", `${meters} m`);
      setTextCached(this.traceAltEl, tc, "alt", `+${altM.toFixed(2)} m`);
      setTextCached(this.traceYawEl, tc, "yaw", `${pad(yawReading, 3)}° E`);
      setTextCached(this.traceTcEl, tc, "tc", `00:${pad(Math.min(14, Math.floor(tp * 14)))}`);

      for (let i = 0; i < this.traceActs.length; i++) {
        const act = this.traceActs[i];
        const { n: el, r: [a, b] } = act;
        const t = (tp - a) / (b - a);
        if (t <= 0 || t >= 1) {
          if (act.lastVis !== "hidden") {
            act.lastVis = "hidden";
            act.lastOp = "0";
            el.style.opacity = "0";
            el.style.visibility = "hidden";
          }
          continue;
        }
        const fadeIn = a < 0 ? range(t, 0, 0.14) : range(t, 0, 0.2);
        const fadeOut = b > 1 ? 1 : (1 - range(t, 0.8, 1));
        const o = smooth(Math.min(fadeIn, fadeOut)) * (1 - exitHud);
        const vis = o <= 0.005 ? "hidden" : "visible";
        const opStr = o.toFixed(3);
        if (act.lastVis !== vis) { act.lastVis = vis; el.style.visibility = vis; }
        if (act.lastOp !== opStr) { act.lastOp = opStr; el.style.opacity = opStr; }
        if (vis === "visible") {
          const trStr = `translate3d(0, ${((0.5 - t) * 10).toFixed(2)}px, 0)`;
          if (act._lastTr !== trStr) { act._lastTr = trStr; el.style.transform = trStr; }
        }
      }
    }

    setRepertorioReveal(wake, color, leadSolid, docked, settled) {
      if (!this.repEl) return;
      if (this.repWake !== wake) {
        this.repWake = wake;
        this.repEl.classList.toggle("is-rep-wake", wake);
      }
      if (this.repColor !== color) {
        this.repColor = color;
        this.repEl.classList.toggle("is-rep-color", color);
      }
      if (this.leadSolid !== leadSolid) {
        this.leadSolid = leadSolid;
        this.repEl.classList.toggle("is-rep-lead-solid", leadSolid);
      }
      if (this.repDocked !== docked) {
        this.repDocked = docked;
        this.repEl.classList.toggle("is-rep-docked", docked);
      }
      if (this.repSettled !== settled) {
        this.repSettled = settled;
        this.repEl.classList.toggle("is-rep-settled", settled);
      }
    }

    setRepertorioFixedVars(mode) {
      if (!this.repEl || this.repVarsMode === mode) return;
      this.repVarsMode = mode;
      const v = mode === "full" ? "1" : "0";
      const rs = this.repEl.style;
      const rc = this._repVars;
      setCssVar(rs, rc, "--rep-sep-line", v);
      if (this.repGlow) {
        setCssVar(this.repGlow.style, this._glowVars, "--rep-glow-op", v);
        setCssVar(this.repGlow.style, this._glowVars, "--rep-glow-s", mode === "full" ? "1.000" : "0.880");
      }
      if (this.repHead) {
        setCssVar(this.repHead.style, this._headVars, "--rep-head-line", v);
        setCssVar(this.repHead.style, this._headVars, "--rep-head-p", v);
      }
      if (this.repIntro) {
        setCssVar(this.repIntro.style, this._introVars, "--rep-title-p", v);
        setCssVar(this.repIntro.style, this._introVars, "--rep-title2-p", v);
        setCssVar(this.repIntro.style, this._introVars, "--rep-desc-p", v);
        setCssVar(this.repIntro.style, this._introVars, "--rep-rule-p", v);
      }
      if (this.leadCard) {
        setCssVar(this.leadCard.style, this._leadVars, "--rep-lead-frame", v);
        setCssVar(this.leadCard.style, this._leadVars, "--rep-lead-info", v);
        setCssVar(this.leadCard.style, this._leadVars, "--rep-lead-hud", v);
        setCssVar(this.leadCard.style, this._leadVars, "--rep-dock-pulse", "0");
      }
      if (this.repFoot) {
        setCssVar(this.repFoot.style, this._footVars, "--rep-foot-p", v);
      }
      const isFull = mode === "full";
      for (let i = 0; i < this.repCardMeta.length; i++) {
        const m = this.repCardMeta[i];
        setCssVar(m.el.style, m.vars, "--rc-p", v);
        setCssVar(m.el.style, m.vars, "--rc-hud", v);
        setCssVar(m.el.style, m.vars, "--rc-info", v);
        if (m.settled !== isFull) {
          m.settled = isFull;
          m.el.classList.toggle("is-card-settled", isFull);
        }
      }
    }

    syncRepertorioProgress(u, y) {
      if (!this.repEl) return;
      this.repVarsMode = "live";
      const rs = this.repEl.style;
      const rc = this._repVars;

      const repVisP = clamp((y + vh - this.repTop) / Math.max(1, vh), 0, 1.5);
      const sepLine = smooth(range(repVisP, 0.05, 0.56));
      const glowOp = smooth(range(u, 0.22, 0.86));
      const glowS = 0.88 + smooth(range(u, 0.22, 0.96)) * 0.12;
      const headLine = smooth(range(repVisP, 0.04, 0.54));
      const headP = smooth(range(repVisP, 0.08, 0.50));
      const titleP = smooth(range(repVisP, 0.13, 0.60));
      const title2P = smooth(range(repVisP, 0.19, 0.68));
      const descP = smooth(range(repVisP, 0.24, 0.74));
      const ruleP = smooth(range(repVisP, 0.20, 0.80));

      const leadFrame = smooth(range(u, 0.36, 0.88));
      const leadInfo = smooth(range(u, 0.54, 0.95));
      const leadHud = smooth(range(u, 0.76, 0.985));
      const dockPulse = Math.sin(smooth(range(u, 0.82, 1.0)) * Math.PI);

      // Cuantiza sepLine en pasos suaves para no recalcular todo #repertorio en el resto del scroll
      setCssVar(rs, rc, "--rep-sep-line", (Math.round(sepLine * 40) / 40).toFixed(3));
      if (this.repGlow) {
        setCssVar(this.repGlow.style, this._glowVars, "--rep-glow-op", glowOp.toFixed(3));
        setCssVar(this.repGlow.style, this._glowVars, "--rep-glow-s", glowS.toFixed(3));
      }
      if (this.repHead) {
        setCssVar(this.repHead.style, this._headVars, "--rep-head-line", headLine.toFixed(3));
        setCssVar(this.repHead.style, this._headVars, "--rep-head-p", headP.toFixed(3));
      }
      if (this.repIntro) {
        setCssVar(this.repIntro.style, this._introVars, "--rep-title-p", titleP.toFixed(3));
        setCssVar(this.repIntro.style, this._introVars, "--rep-title2-p", title2P.toFixed(3));
        setCssVar(this.repIntro.style, this._introVars, "--rep-desc-p", descP.toFixed(3));
        setCssVar(this.repIntro.style, this._introVars, "--rep-rule-p", ruleP.toFixed(3));
      }
      if (this.leadCard) {
        setCssVar(this.leadCard.style, this._leadVars, "--rep-lead-frame", leadFrame.toFixed(3));
        setCssVar(this.leadCard.style, this._leadVars, "--rep-lead-info", leadInfo.toFixed(3));
        setCssVar(this.leadCard.style, this._leadVars, "--rep-lead-hud", leadHud.toFixed(3));
        setCssVar(this.leadCard.style, this._leadVars, "--rep-dock-pulse", dockPulse.toFixed(3));
      }

      const offsets = vw > 1120
        ? [0.00, 0.11, 0.08, 0.18, 0.27]
        : (vw > 680 ? [0.00, 0.08, 0.16, 0.20, 0.28] : [0.00, 0.04, 0.04, 0.04, 0.04]);

      for (let i = 0; i < this.repCardMeta.length; i++) {
        const m = this.repCardMeta[i];
        const waveStart = 0.38 + (offsets[i] || 0) * 0.48;
        const waveP = smooth(range(u, waveStart, Math.min(1.0, waveStart + 0.42)));
        const cardTopOnScreen = this.repTop + m.relTop - y;
        const visSpan = Math.max(110, Math.min(vh * 0.34, m.height * 0.72));
        const visP = smooth(clamp((vh - cardTopOnScreen) / visSpan, 0, 1));
        const rcP = Math.min(waveP, visP);
        const rcHud = smooth(range(rcP, 0.42, 0.98));
        const rcInfo = smooth(range(rcP, 0.24, 0.95));

        setCssVar(m.el.style, m.vars, "--rc-p", rcP.toFixed(3));
        setCssVar(m.el.style, m.vars, "--rc-hud", rcHud.toFixed(3));
        setCssVar(m.el.style, m.vars, "--rc-info", rcInfo.toFixed(3));
        const cardSettled = rcP >= 0.992;
        if (m.settled !== cardSettled) {
          m.settled = cardSettled;
          m.el.classList.toggle("is-card-settled", cardSettled);
        }
      }

      const footTopOnScreen = this.repTop + this.repFootRelTop - y;
      const footVis = smooth(clamp((vh - footTopOnScreen) / Math.max(70, vh * 0.20), 0, 1));
      const footP = Math.min(smooth(range(u, 0.62, 1.0)), footVis);
      if (this.repFoot) {
        setCssVar(this.repFoot.style, this._footVars, "--rep-foot-p", footP.toFixed(3));
      }
    }

    hidePortal() {
      if (!this.portalEl || this.portalHidden) return;
      this.portalHidden = true;
      setCssVar(this.portalEl.style, this._portalVars, "--tp-op", "0");
      setVisCached(this.portalEl, "hidden");
    }

    getHybridAutoPlaySpec(y, now) {
      if (!this.isHybrid) return null;
      const rawP = (y - this.top) / this.len;
      const viewportEntry = clamp((y + vh - this.top) / vh, 0, 1);

      if (this.prevRawP !== undefined && this.prevRawP >= 1.0 && rawP < 1.0) {
        this.autoPlaySuspended = true;
      }

      const isFullyInView = viewportEntry >= 0.94 || rawP >= -0.06;
      const inActiveZone = isFullyInView && rawP >= 0 && rawP < 1.0 && now > (this.seekingUntil || 0);
      if (!inActiveZone) {
        if (rawP < -0.005 || viewportEntry < 0.95) {
          this.autoPlaySuspended = false;
        }
        return null;
      }

      const curTraceIdx = clamp(Math.round(this.traceFrameCur), 0, this.count - 1);
      const traceBank = this.traceBank || this.ensureTraceBank();
      this.traceBufferReady = this.traceBufferReady
        ? traceBank.hasContiguousBlobs(curTraceIdx, 6)
        : traceBank.hasReadyBuffer(curTraceIdx, 32, 10);

      const portalBank = this.portalBank || this.ensurePortalBank();
      const curPortalIdx = clamp(Math.round(this.portalFrameCur), 0, this.portalCount - 1);
      this.portalBufferReady = this.portalBufferReady
        ? portalBank.hasContiguousBlobs(curPortalIdx, 6)
        : portalBank.hasReadyBuffer(curPortalIdx, 24, 12);

      const overlapEndP = this.overlapEndP ?? 0.078;
      const inCinemaOverlap = rawP < overlapEndP;
      const inPortalPhase = rawP >= this.bridgeStartP;
      const readyToAdvance = inCinemaOverlap ? true : (inPortalPhase ? this.portalBufferReady : this.traceBufferReady);

      const userLead = scrollTargetY - y;
      const userPushingPastEnd = rawP >= 0.965 && userLead > 4;
      if (userPushingPastEnd || this.autoPlayPaused || this.autoPlaySuspended || !readyToAdvance) return null;

      const videoDuration = (this.count / Math.max(1, this.fps)) / 1.2;
      const videoSpanP = Math.max(0.05, this.traceMediaEndP - overlapEndP);
      const videoSpeedScale = (videoSpanP * this.baseDuration) / videoDuration;
      const enterVideo = smooth(range(rawP, overlapEndP, overlapEndP + 0.035));
      const portalEndP = this.flightStartP + 0.90 * (this.flightEndP - this.flightStartP);
      const portalSpanP = Math.max(0.05, portalEndP - this.portalStartP);
      const portalNaturalDur = (this.portalCount / Math.max(1, this.portalFps || 24)) * 1.06;
      const targetPortalScale = clamp((portalSpanP * this.baseDuration) / portalNaturalDur, videoSpeedScale, 1.35);
      const exitVideo = smooth(range(rawP, this.planEndP + 0.004, this.flightStartP));
      const smoothSpeedScale = (0.54 + (videoSpeedScale - 0.54) * enterVideo) * (1 - exitVideo) + targetPortalScale * exitVideo;

      let speedFactor = smoothSpeedScale;
      if (rawP > 0.84) {
        const tDecel = clamp((rawP - 0.84) / 0.16, 0, 1);
        speedFactor *= Math.max(0.45, 1.0 - Math.pow(tDecel, 1.15) * 0.55);
      }
      const autoSpeed = (this.len / Math.max(4, this.baseDuration)) * speedFactor;
      return { endY: this.top + this.len, autoSpeed, state: this };
    }

    update(dt, isScrolling = true) {
      let y = scrollY();
      let rawP = (y - this.top) / this.len;
      let viewportEntry = clamp((y + vh - this.top) / vh, 0, 1);

      if (viewportEntry > 0 && !this.traceSet) this.loadTrace();

      if (y + vh < this.top - vh || y > (this.repEnd || (this.repTop + vh)) + vh * 0.9) {
        syncBufferBadge(this.bufferBadge, false, 100);
        this.hidePortal();
        if (y > this.repTop) {
          this.portalFade = 0;
          this.prog = 1;
          this.progCur = 1;
          this.traceUnifiedCur = 1;
          this.portalFrameCur = this.portalCount - 1;
          this.setRepertorioReveal(true, true, true, true, true);
          this.setRepertorioFixedVars("full");
        } else {
          this.portalFade = 1;
          this.setRepertorioReveal(false, false, false, false, false);
          this.setRepertorioFixedVars("zero");
        }
        if (!this.isOffscreen) {
          this.isOffscreen = true;
          this.el.classList.add("is-offscreen");
        }
        return;
      }

      if (this.isOffscreen) {
        this.isOffscreen = false;
        this.el.classList.remove("is-offscreen");
        this.needsVisualSync = true;
        this.traceDirty = true;
        this.portalDirty = true;
        AssetScheduler.schedulePump();
      }

      // Estado previo a entrar a #trazado
      if (viewportEntry <= 0 || rawP < 0) {
        syncBufferBadge(this.bufferBadge, false, 100);
        this.hidePortal();
        this.portalFade = 1;
        this.setRepertorioReveal(false, false, false, false, false);
        this.setRepertorioFixedVars("zero");
        if (rawP < -0.005 || viewportEntry < 0.95) {
          this.autoPlaySuspended = false;
          this.subpixelAcc = 0;
          this.upScrollAcc = 0;
          this.lastTrackedY = undefined;
        }
        if (!this.lastPreState || this.traceDirty) {
          this.lastPreState = true;
          this.lastPostState = false;
          this.needsVisualSync = true;
          this.traceOverlayHidden = false;
          this.prog = 0;
          this.progCur = 0;
          this.traceCur = 0;
          this.traceUnifiedCur = 0;
          this.traceFrameCur = 0;
          this.portalFrameCur = 0;
          const mws = this.traceMediaWrap.style;
          const mwc = this._mediaVars;
          setCssVar(this.stage.style, this._stageVars, "--trace-bg-op", "0");
          setCssVar(mws, mwc, "--tr-trace-media-op", "0");
          setCssVar(mws, mwc, "--img-scale", "1.075");
          setCssVar(mws, mwc, "--trace-base-veil-op", "0.38");
          setCssVar(mws, mwc, "--trace-darken-op", "0");
          setCssVar(mws, mwc, "--trace-entry-veil-op", "1");
          setCssVar(mws, mwc, "--trace-entry-veil-s", "1");
          setVisCached(this.traceMediaWrap, "hidden");
          this.setTraceFilter();
          this.updateTraceOverlay(0, 0, -0.05, 0.016);
          if (viewportEntry > 0) {
            this.drawTrace(0);
            this.lastTraceFrameDrawn = 0;
          }
        }
        this.prevRawP = rawP;
        return;
      }

      // Si el usuario ya pasó completamente más abajo de #repertorio
      if (y > (this.repEnd || (this.repTop + vh)) + vh * 0.65) {
        syncBufferBadge(this.bufferBadge, false, 100);
        this.hidePortal();
        this.portalFade = 0;
        this.leadSolidFrames = 0;
        this.setRepertorioReveal(true, true, true, true, true);
        this.setRepertorioFixedVars("full");
        if (!this.lastPostState) {
          this.lastPostState = true;
          this.lastPreState = false;
          this.prog = 1;
          this.progCur = 1;
          this.traceUnifiedCur = 1;
          this.portalFrameCur = this.portalCount - 1;
          setVisCached(this.traceMediaWrap, "hidden");
          setCssVar(this.stage.style, this._stageVars, "--trace-bg-op", "1");
          setCssVar(this.traceMediaWrap.style, this._mediaVars, "--tr-trace-media-op", "0");
          setVisCached(this.traceOverlay, "hidden");
          if (!this.traceBitmapsReleased && this.traceBank) {
            this.traceBitmapsReleased = true;
            this.traceBank.releaseBitmaps(true);
          }
          if (!this.portalBitmapsReleased && this.portalBank) {
            this.portalBitmapsReleased = true;
            this.portalBank.releaseBitmaps(true);
          }
        }
        this.prevRawP = rawP;
        return;
      }

      const wasPre = this.lastPreState;
      this.lastPreState = false;
      this.lastPostState = false;

      if (this.prevRawP !== undefined && this.prevRawP >= 1.0 && rawP < 1.0) {
        this.autoPlaySuspended = true;
      }
      this.prevRawP = rawP;

      // Indicador de buffer cuando la secuencia híbrida está en su zona activa
      if (this.isHybrid && viewportEntry > 0 && rawP >= 0 && rawP < 1.0 && performance.now() > (this.seekingUntil || 0)) {
        const curTraceIdx = clamp(Math.round(this.traceFrameCur), 0, this.count - 1);
        const traceBank = this.traceBank || this.ensureTraceBank();
        this.traceBufferReady = this.traceBufferReady
          ? traceBank.hasContiguousBlobs(curTraceIdx, 6)
          : traceBank.hasReadyBuffer(curTraceIdx, 32, 10);

        const portalBank = this.portalBank || this.ensurePortalBank();
        const curPortalIdx = clamp(Math.round(this.portalFrameCur), 0, this.portalCount - 1);
        this.portalBufferReady = this.portalBufferReady
          ? portalBank.hasContiguousBlobs(curPortalIdx, 6)
          : portalBank.hasReadyBuffer(curPortalIdx, 24, 12);

        const overlapEndP = this.overlapEndP ?? 0.078;
        const inCinemaOverlap = rawP < overlapEndP;
        const inPortalPhase = rawP >= this.bridgeStartP;
        const readyToAdvance = inCinemaOverlap ? true : (inPortalPhase ? this.portalBufferReady : this.traceBufferReady);
        const activeBank = inPortalPhase ? portalBank : traceBank;
        const activeIdx = inPortalPhase ? curPortalIdx : curTraceIdx;
        const activeNeed = inPortalPhase ? 24 : 32;

        const blobsMissing = !activeBank.hasContiguousBlobs(activeIdx, activeNeed);
        const isWaitingBuf = !inCinemaOverlap && !readyToAdvance && blobsMissing && !this.autoPlayPaused && !this.autoPlaySuspended && viewportEntry >= 0.94;
        const waitPct = isWaitingBuf ? activeBank.getBufferPercent(activeIdx, activeNeed) : 100;
        syncBufferBadge(this.bufferBadge, isWaitingBuf, waitPct);
      } else {
        syncBufferBadge(this.bufferBadge, false, 100);
      }

      const targetProg = clamp(rawP, 0, 1);
      this.prog = targetProg;

      const dtSec = Math.min(dt || 0.016, 0.05);
      const prevProgCur = this.progCur;
      // Seguimiento exacto 1:1 con el scroll (ya suavizado sub-píxel) para acople perfecto sin desfase respecto a Card 1
      this.progCur = targetProg;
      const progMoved = Math.abs(this.progCur - prevProgCur) > 0.0001 || wasPre || this.needsVisualSync;

      const overlapEndP = this.overlapEndP ?? 0.078;
      const preEndP = this.preEndP || (overlapEndP + 0.032);
      const unifiedPlanProg = clamp(this.progCur / this.planEndP, 0, 1);
      const tracePlanProg = clamp((this.progCur - preEndP) / Math.max(0.001, this.planEndP - preEndP), 0, 1);
      const videoWakeStartP = overlapEndP;
      const traceVideoProg = clamp((this.progCur - videoWakeStartP) / Math.max(0.001, this.traceMediaEndP - videoWakeStartP), 0, 1);
      const bridgeWakeT = reduce
        ? (this.progCur >= this.bridgeStartP ? 1 : 0)
        : clamp((this.progCur - this.bridgeStartP) / Math.max(0.001, this.traceSplitP - this.bridgeStartP), 0, 1);

      if (bridgeWakeT < 0.64) {
        if (this.traceBitmapsReleased) {
          this.traceBitmapsReleased = false;
          this.traceDirty = true;
          this.lastTraceFrameDrawn = -1;
          AssetScheduler.schedulePump();
        }
        const targetTraceF = traceVideoProg * (this.count - 1);
        this.targetTraceF = targetTraceF;
        const tk = reduce ? 1 : (1 - Math.exp(-44 * dtSec));
        this.traceFrameCur += (targetTraceF - this.traceFrameCur) * tk;
        if (Math.abs(targetTraceF - this.traceFrameCur) < 0.002) this.traceFrameCur = targetTraceF;

        const traceEntryWake = reduce ? (rawP >= 0 ? 1 : 0) : smooth(range(rawP, videoWakeStartP, videoWakeStartP + 0.022));
        const veilOpen = reduce ? (rawP >= 0 ? 1 : 0) : smooth(range(rawP, videoWakeStartP, videoWakeStartP + 0.028));
        const traceMediaFade = traceEntryWake * (1 - smooth(range(bridgeWakeT, 0.16, 0.48)));
        const traceMediaScale = (reduce ? 1.02 : (1.075 - traceEntryWake * 0.055)) + range(bridgeWakeT, 0.0, 0.48) * 0.045;

        const mws = this.traceMediaWrap.style;
        const mwc = this._mediaVars;
        setCssVar(mws, mwc, "--tr-trace-media-op", traceMediaFade.toFixed(3));
        setCssVar(mws, mwc, "--img-scale", traceMediaScale.toFixed(4));
        setCssVar(mws, mwc, "--trace-entry-veil-op", (1 - veilOpen).toFixed(3));
        setCssVar(mws, mwc, "--trace-entry-veil-s", (1 + veilOpen * 0.55).toFixed(3));
        setVisCached(this.traceMediaWrap, traceMediaFade <= 0.005 ? "hidden" : "visible");
        this.setTraceFilter();

        if (traceMediaFade > 0.005) {
          const targetTraceIdx = Math.round(this.traceFrameCur);
          if (targetTraceIdx !== this.lastTraceFrameDrawn || !this.lastTraceDrawnExact || this.traceDirty) {
            this.drawTrace(this.traceFrameCur);
          }
          if (targetTraceIdx !== this.lastTraceHudFrame) {
            this.lastTraceHudFrame = targetTraceIdx;
            setTextCached(this.traceFrEl, this._txtCache, "tFr", pad(targetTraceIdx + 1, 3));
            if (Math.abs(targetTraceIdx - (this.lastTracePumpFrame ?? -999)) >= 4) {
              this.lastTracePumpFrame = targetTraceIdx;
              AssetScheduler.schedulePump();
            }
          }
        }
        const pctVal = Math.round(tracePlanProg * 1000) / 10;
        if (pctVal !== this.lastTracePctVal) {
          this.lastTracePctVal = pctVal;
          if (this.traceScrubFill) this.traceScrubFill.style.transform = `translate3d(${(pctVal - 100).toFixed(2)}%, 0, 0)`;
          const ariaPct = Math.round(pctVal);
          if (this.traceScrub && ariaPct !== this.lastTraceAriaPct) {
            this.lastTraceAriaPct = ariaPct;
            this.traceScrub.setAttribute("aria-valuenow", String(ariaPct));
          }
        }
      } else {
        setVisCached(this.traceMediaWrap, "hidden");
        setCssVar(this.traceMediaWrap.style, this._mediaVars, "--tr-trace-media-op", "0");
        if (!this.traceBitmapsReleased && this.traceBank) {
          this.traceBitmapsReleased = true;
          this.traceBank.releaseBitmaps(true);
        }
      }

      if (bridgeWakeT < 0.50 || !this.traceOverlayHidden || progMoved) {
        if (bridgeWakeT < 0.99 || !this.traceOverlayHidden) {
          this.updateTraceOverlay(unifiedPlanProg, bridgeWakeT, rawP, dtSec);
        }
      }

      // Acople continuo en curva única C2 hacia Card 1 + coreografía de Sección 5
      if (reduce) {
        this.hidePortal();
        const on = y >= this.repTop - vh * 0.5;
        this.setRepertorioReveal(on, on, on, on, true);
        this.setRepertorioFixedVars("full");
        this.needsVisualSync = false;
        return;
      }

      const u = clamp((this.progCur - this.flightStartP) / Math.max(0.001, this.flightEndP - this.flightStartP), 0, 1);

      // Relevo progresivo y sin parpadeos: Card 1 enciende sólido antes de disolver el portal
      const escapingUp = u < 0.965;
      if (escapingUp) {
        this.portalFade = 1;
        this.leadSolidFrames = 0;
      } else {
        this.leadSolidFrames++;
        const scrollCrossfade = 1 - smooth(range(u, 0.965, 0.998));
        if (this.leadSolidFrames >= 1) {
          this.portalFade = Math.min(scrollCrossfade, Math.max(0, this.portalFade - dtSec / 0.12));
        }
      }

      const portalReady = this.hasPortalCanvas && this.portalFade >= 0.99;
      const isWake = u >= 0.20;
      const isColor = u >= 0.52;
      const isLeadSolid = u >= 0.945 || (escapingUp && !portalReady);
      const isDocked = u >= 0.980 || this.portalFade <= 0.65;
      const isSettled = u >= 0.994 && this.portalFade <= 0.05;
      this.setRepertorioReveal(isWake, isColor, isLeadSolid, isDocked, isSettled);
      if (progMoved || isScrolling || this.needsVisualSync) {
        this.syncRepertorioProgress(u, y);
      }

      const portalActive = bridgeWakeT > 0.10 && !(u >= 0.996 && this.portalFade <= 0.005);
      if (!portalActive) {
        this.hidePortal();
        this.needsVisualSync = false;
        return;
      }

      if (this.portalBitmapsReleased) {
        this.portalBitmapsReleased = false;
        this.portalDirty = true;
        this.lastPortalDrawnIdx = -1;
        AssetScheduler.schedulePump();
      }

      if (this.portalHidden) {
        this.portalHidden = false;
        if (escapingUp) {
          // Fuerza el cuadro 118 pintado antes de mostrar el portal al volver hacia arriba
          this.drawPortal(this.portalFrameCur);
        }
        setVisCached(this.portalEl, "visible");
      }

      // Toma 1 (casona-lago): sigue 1:1 al scroll y asienta en el frame 118 justo antes del relevo en Card 1
      const portalEndP = this.flightStartP + 0.90 * (this.flightEndP - this.flightStartP);
      const portalPlayT = clamp((this.progCur - this.portalStartP) / Math.max(0.001, portalEndP - this.portalStartP), 0, 1);
      const targetPortalF = portalPlayT * (this.portalCount - 1);
      this.targetPortalF = targetPortalF;
      const pk = 1 - Math.exp(-36 * dtSec);
      this.portalFrameCur += (targetPortalF - this.portalFrameCur) * pk;
      if (Math.abs(targetPortalF - this.portalFrameCur) < 0.002 || (portalPlayT >= 0.995 && Math.abs(targetPortalF - this.portalFrameCur) < 0.35)) {
        this.portalFrameCur = targetPortalF;
      }

      const targetPortalIdx = Math.round(this.portalFrameCur);
      if (targetPortalIdx !== this.lastPortalDrawnIdx || !this.lastPortalDrawnExact || this.portalDirty) {
        this.drawPortal(this.portalFrameCur);
        if (Math.abs(targetPortalIdx - (this.lastPortalPumpFrame ?? -999)) >= 4) {
          this.lastPortalPumpFrame = targetPortalIdx;
          AssetScheduler.schedulePump();
        }
      }

      const wakeOp = smooth(range(bridgeWakeT, 0.12, 0.36));
      const tpOp = wakeOp * this.portalFade;
      const tpVeil = (1 - smooth(range(bridgeWakeT, 0.16, 0.54))) * 0.86;

      // Trayectoria continua C2 en curva única: Fullscreen -> Arco aéreo editorial -> Card 1 (sin frenada intermedia)
      const t = smootherstep(u);
      const cubicBez = (p0, p1, p2, p3, s) => {
        const inv = 1 - s;
        return inv * inv * inv * p0 + 3 * inv * inv * s * p1 + 3 * inv * s * s * p2 + s * s * s * p3;
      };

      const hasLead = this.leadW > 20 && this.leadH > 20;
      const targetW = hasLead ? this.leadW : this.centerW;
      const targetH = hasLead ? this.leadH : this.centerH;
      const leadRatio = targetH / Math.max(1, targetW);

      const w1 = this.isPortraitLayout
        ? Math.min(vw * 0.84, this.centerW * 1.06)
        : Math.max(targetW * 1.12, Math.min(vw * 0.72, this.centerW * 1.22));
      const w2 = this.isPortraitLayout
        ? this.centerW + (targetW - this.centerW) * 0.68
        : targetW + (this.centerW - targetW) * 0.25;
      const h1 = w1 * leadRatio;
      const h2 = w2 * leadRatio;

      const curW = cubicBez(vw, w1, w2, targetW, t);
      const curH = cubicBez(vh, h1, h2, targetH, t);

      const finalCx = this.leadCenterX || (vw * 0.5);
      const finalCy = this.leadRelCenterY || (vh * 0.45);
      const domY = reduce ? y : actualDomScrollY;
      const actualScrollRemain = this.repTop - domY;
      const cardScreenCy = finalCy + actualScrollRemain;

      const curCx = cubicBez(
        vw * 0.5,
        vw * 0.5 + (finalCx - vw * 0.5) * 0.08,
        vw * 0.5 + (finalCx - vw * 0.5) * 0.88,
        finalCx,
        t
      );
      const dockBlend = smootherstep(Math.pow(range(u, 0.48, 1.0), 1.65));
      const airLift = -vh * (this.isPortraitLayout ? 0.055 : 0.042) * Math.sin(t * Math.PI);
      const curCy = (vh * 0.5) * (1 - dockBlend) + cardScreenCy * dockBlend + airLift;

      // Escala pura GPU sobre ancho/alto fijo (0 reflow/layout por frame) + contra-escala isotrópica en el video
      const frameW = Math.max(1, targetW);
      const frameH = Math.max(1, targetH);
      const scaleX = curW / frameW;
      const scaleY = curH / frameH;
      const curX = curCx - curW * 0.5;
      const curY = curCy - curH * 0.5;

      const midRound = smooth(range(u, 0.08, 0.40));
      const botFlatten = smooth(range(u, 0.62, 0.96));
      const rTop = Math.round(midRound * (1 - botFlatten * 0.45) * 9.5 * 2) / 2;

      const borderOp = smooth(range(u, 0.08, 0.36)) * (0.28 - smooth(range(u, 0.68, 0.96)) * 0.18);
      const auraOp = smooth(range(u, 0.08, 0.44)) * (1 - smooth(range(u, 0.64, 0.98)));
      const cardShadeOp = smooth(range(u, 0.62, 0.96));
      const sheenT = range(u, 0.14, 0.86);
      const sheenOp = Math.sin(sheenT * Math.PI) * 0.85;
      const sheenX = -110 + smooth(sheenT) * 220;

      const imgScale = 1.035 - smooth(range(u, 0.0, 0.95)) * 0.035 + (1 - wakeOp) * 0.015;
      const sMax = Math.max(scaleX, scaleY);
      const imgScaleX = (sMax / Math.max(0.001, scaleX)) * imgScale;
      const imgScaleY = (sMax / Math.max(0.001, scaleY)) * imgScale;

      const ps = this.portalEl.style;
      const pc = this._portalVars;
      const fs = this.portalFrame.style;
      const fc = this._frameVars;
      const as = this.portalAura.style;
      const ac = this._auraVars;

      setCssVar(ps, pc, "--tp-op", tpOp.toFixed(3));
      setCssVar(fs, fc, "--tp-x", `${curX.toFixed(2)}px`);
      setCssVar(fs, fc, "--tp-y", `${curY.toFixed(2)}px`);
      setCssVar(fs, fc, "--tp-w", `${frameW.toFixed(1)}px`);
      setCssVar(fs, fc, "--tp-h", `${frameH.toFixed(1)}px`);
      setCssVar(fs, fc, "--tp-sx", scaleX.toFixed(4));
      setCssVar(fs, fc, "--tp-sy", scaleY.toFixed(4));
      setCssVar(fs, fc, "--tp-r", `${rTop.toFixed(1)}px`);
      setCssVar(fs, fc, "--tp-border", borderOp.toFixed(3));
      setCssVar(fs, fc, "--tp-veil", tpVeil.toFixed(3));
      setCssVar(fs, fc, "--tp-card-shade", cardShadeOp.toFixed(3));
      setCssVar(fs, fc, "--tp-vig", (1 - cardShadeOp).toFixed(3));
      setCssVar(fs, fc, "--tp-sheen-op", sheenOp.toFixed(3));
      setCssVar(fs, fc, "--tp-sheen-x", `${sheenX.toFixed(1)}%`);
      setCssVar(fs, fc, "--tp-imsx", imgScaleX.toFixed(4));
      setCssVar(fs, fc, "--tp-imsy", imgScaleY.toFixed(4));
      setCssVar(as, ac, "--tp-ax", `${curCx.toFixed(1)}px`);
      setCssVar(as, ac, "--tp-ay", `${curCy.toFixed(1)}px`);
      setCssVar(as, ac, "--tp-aura-op", auraOp.toFixed(3));
      setCssVar(as, ac, "--tp-aura-s", (0.90 + Math.sin(t * Math.PI) * 0.16).toFixed(3));

      this.needsVisualSync = false;
    }
  }

  const traceReels = $$(".trace-sec").map((el) => new TraceToRepertorio(el));
  /* ---------------------------------------------------------
     PRELOADER GLOBAL POR STREAMING (.fseq) + PRE-DECODIFICACIÓN GPU
     Carga todas las secuencias en memoria con progreso real por bytes
     para garantizar reproducción 100% fluida desde el primer scroll.
     --------------------------------------------------------- */
  const loaderCount = $("[data-loader-count]");
  const loaderBar = $("[data-loader-bar]");
  const loaderStatus = $("[data-loader-status]");
  const tStart = performance.now();
  let loadTarget = 0, loadShown = 0, ready = false;
  let lastLoaderStatusText = "";

  function setLoaderStatus(txt) {
    if (loaderStatus && txt !== lastLoaderStatusText) {
      lastLoaderStatusText = txt;
      loaderStatus.textContent = txt;
    }
  }

  function tickLoader(now) {
    if (ready) return;
    const minT = reduce ? 0 : 480;
    const timeCap = clamp((now - tStart) / minT);
    const goal = Math.min(loadTarget, reduce ? 1 : timeCap);
    loadShown += (goal - loadShown) * 0.22;
    if (goal - loadShown < 0.0025) loadShown = goal;
    if (loaderCount) loaderCount.textContent = pad(Math.round(loadShown * 100), 3);
    if (loaderBar) loaderBar.style.transform = `scaleX(${loadShown.toFixed(4)})`;
    if (loadShown >= 0.996 && loadTarget >= 0.999) return setReady();
    requestAnimationFrame(tickLoader);
  }
  requestAnimationFrame(tickLoader);

  function setReady() {
    if (ready) return;
    ready = true;
    isPreloaderDone = true;
    window.__onBankProgress = null;
    window.__onBankDecode = null;
    if (loaderCount) loaderCount.textContent = "100";
    if (loaderBar) loaderBar.style.transform = "scaleX(1)";
    setLoaderStatus("· Listo");
    body.classList.add("is-loaded");
    const openCurtains = () => {
      body.classList.add("is-ready");
      body.classList.remove("is-loading");
      scrollEnabled = true;
      syncScrollFromDom(readDomScrollY());
      measureAll();
      AssetScheduler.schedulePump();
      if (typeof scheduleHeroCue === "function") scheduleHeroCue(1350);
    };
    if (reduce) {
      openCurtains();
    } else {
      setTimeout(openCurtains, 240);
    }
  }

  const getObsRoot = () => (scrollContainer && isVerticalScroller()) ? scrollContainer : null;

  (function startGlobalPreload() {
    const startupItems = [];
    const backgroundItems = [];
    const seenKeys = new Set();

    const addBankTo = (list, bank, startIdx = 0) => {
      if (!bank || seenKeys.has(bank.key)) return;
      seenKeys.add(bank.key);
      list.push({ bank, startIdx });
    };

    // Fase 1 (Preloader rápido): solo las primeras secuencias de entrada (~39 MB, sin las 8 tarjetas del reel)
    if (sequences[0]) addBankTo(startupItems, sequences[0].ensureBank(), 0);
    if (sequences[1]) addBankTo(startupItems, sequences[1].ensureBank(), 0);

    // Fase 2 (Cascada en segundo plano apenas abre la pantalla):
    // 1° Planta + clip puente a Trabajos Seleccionados, 2° secuencias principales siguientes
    if (traceReels[0]) {
      const tr = traceReels[0];
      addBankTo(backgroundItems, tr.ensureTraceBank(), 0);
      addBankTo(backgroundItems, tr.ensurePortalBank(), 0);
    }
    if (sequences[2]) addBankTo(backgroundItems, sequences[2].ensureBank(), 0);
    if (sequences[3]) addBankTo(backgroundItems, sequences[3].ensureBank(), 0);

    if (!startupItems.length) {
      loadTarget = 1;
      return;
    }

    const INITIAL_DECODE_PER_BANK = 12;
    let allStreamsDone = false;
    let finishGraceTimer = 0;

    function queueInitialDecodes(bank, startIdx) {
      const end = Math.min(bank.count - 1, startIdx + INITIAL_DECODE_PER_BANK - 1);
      for (let f = startIdx; f <= end; f++) {
        if (bank.blobs[f]) AssetScheduler.enqueueDecode(bank, f, bank === startupItems[0].bank, 0);
      }
      if (NET_PROFILE.keyframeStride) {
        for (let f = 0; f < bank.count; f += NET_PROFILE.keyframeStride) {
          if (bank.blobs[f]) AssetScheduler.enqueueDecode(bank, f, false, 0.8);
        }
      }
    }

    function startBackgroundCascade() {
      if (NET_PROFILE.isSaveData || !backgroundItems.length) return;
      let bgIdx = 0;
      const bgWorkers = 1;
      async function runBgWorker() {
        while (bgIdx < backgroundItems.length) {
          const i = bgIdx++;
          const { bank, startIdx } = backgroundItems[i];
          if (bank.bundleDone || bank.bundleActive || bank.bundleFailed) continue;
          const ok = await AssetScheduler.loadBundleForBank(bank, { priority: "auto" });
          if (ok && bank.blobs[startIdx] && !bank.bitmaps[startIdx]) {
            AssetScheduler.enqueueDecode(bank, startIdx, false, 1.5);
          }
        }
      }
      for (let w = 0; w < bgWorkers; w++) runBgWorker();
    }

    function computeGlobalProgress() {
      if (ready) return;
      let loadedBytes = 0;
      let expectedBytes = 0;
      let decodedInit = 0;
      let totalInit = 0;
      let doneCount = 0;

      for (let i = 0; i < startupItems.length; i++) {
        const { bank, startIdx } = startupItems[i];
        const bTotal = Math.max(1, bank.bundleBytesTotal || bank.bundleExpectedBytes);
        expectedBytes += bTotal;

        if (bank.bundleDone) {
          loadedBytes += bTotal;
          doneCount++;
        } else if (bank.bundleFailed) {
          const loadedFrames = bank.contiguousLoadedFrom(0);
          loadedBytes += Math.round((loadedFrames / bank.count) * bTotal);
          if (loadedFrames >= bank.count) doneCount++;
        } else {
          loadedBytes += Math.min(bTotal, bank.bundleBytesLoaded);
        }

        const initSpan = Math.min(INITIAL_DECODE_PER_BANK, bank.count - startIdx);
        totalInit += initSpan;
        for (let f = startIdx; f < startIdx + initSpan; f++) {
          if (bank.bitmaps[f] || bank.failed[f]) decodedInit++;
        }
      }

      const byteFrac = clamp(loadedBytes / Math.max(1, expectedBytes), 0, 1);
      const decFrac = clamp(decodedInit / Math.max(1, totalInit), 0, 1);
      const nextTarget = clamp(byteFrac * 0.94 + decFrac * 0.06, 0, 1);
      loadTarget = Math.max(loadTarget, nextTarget);

      if (byteFrac < 0.995) {
        setLoaderStatus("· Cargando secuencias");
      } else if (decFrac < 1) {
        setLoaderStatus("· Preparando proyección");
      }

      if (doneCount >= startupItems.length) {
        if (!allStreamsDone) {
          allStreamsDone = true;
          for (let i = 0; i < startupItems.length; i++) {
            queueInitialDecodes(startupItems[i].bank, startupItems[i].startIdx);
          }
          finishGraceTimer = setTimeout(() => {
            if (!ready) {
              loadTarget = 1;
              startBackgroundCascade();
            }
          }, 1800);
        }
        if (decodedInit >= totalInit) {
          clearTimeout(finishGraceTimer);
          loadTarget = 1;
          startBackgroundCascade();
        }
      }
    }

    window.__onBankProgress = () => computeGlobalProgress();
    window.__onBankDecode = () => computeGlobalProgress();

    let nextIdx = 0;
    const workerCount = Math.min(NET_PROFILE.bundleConcurrency, startupItems.length);
    async function runWorker() {
      while (nextIdx < startupItems.length && !ready) {
        const idx = nextIdx++;
        const { bank, startIdx } = startupItems[idx];
        const ok = await AssetScheduler.loadBundleForBank(bank, {
          priority: "high",
          onProgress: () => computeGlobalProgress(),
        });
        if (ok) {
          queueInitialDecodes(bank, startIdx);
        }
        computeGlobalProgress();
      }
    }

    for (let w = 0; w < workerCount; w++) {
      runWorker();
    }
    computeGlobalProgress();
  })();

  /* ---------------------------------------------------------
     Revelados inmediatos
     --------------------------------------------------------- */
  const revealIO = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      en.target.classList.add("is-in");
      revealIO.unobserve(en.target);
    });
  }, { root: getObsRoot(), rootMargin: "0px 0px 10% 0px", threshold: 0.01 });

  $$("[data-reveal], [data-lines]").forEach((el) => {
    const sib = el.parentElement ? $$(":scope > [data-reveal]", el.parentElement) : [];
    const idx = sib.indexOf(el);
    if (idx > 0) el.style.setProperty("--d", `${Math.min(idx, 5) * 0.07}s`);
    revealIO.observe(el);
  });

  /* ---------------------------------------------------------
     Anclas & Guía sutil de desplazamiento en portada
     --------------------------------------------------------- */
  function goTo(href) {
    if (!href || href === "#") return;
    let target = href === "#top" ? 0 : $(href);
    if (target === null) return;
    sequences.forEach((s) => {
      s.autoPlayPaused = false;
      s.autoPlaySuspended = false;
      s.subpixelAcc = 0;
      s.upScrollAcc = 0;
      s.lastTrackedY = undefined;
    });
    traceReels.forEach((tr) => {
      tr.autoPlayPaused = false;
      tr.autoPlaySuspended = false;
      tr.subpixelAcc = 0;
      tr.upScrollAcc = 0;
      tr.lastTrackedY = undefined;
    });
    if (href === "#trazado" && traceReels.length) {
      const tr = traceReels[0];
      target = tr.top + Math.round(tr.len * ((tr.overlapEndP ?? 0.078) + 0.065));
    } else if (href === "#repertorio" && traceReels.length) {
      const tr = traceReels[0];
      target = tr.repTop;
      tr.portalFade = 0;
      tr.hidePortal();
      tr.setRepertorioReveal(true, true, true, true, true);
      tr.setRepertorioFixedVars("full");
    }
    scrollToTarget(target, { isNavigation: true });
  }

  $$("a[href^='#']").forEach((a) => {
    a.addEventListener("click", (e) => {
      const href = a.getAttribute("href");
      if (href && href.length > 1 && (href === "#top" || $(href))) {
        e.preventDefault();
        goTo(href);
      }
    });
  });

  const heroCue = $("[data-hero-cue]");
  let heroCueTimer = 0;
  let heroCueVisible = false;
  let heroHasScrolled = false;

  function setHeroCue(visible) {
    if (!heroCue || heroCueVisible === visible) return;
    heroCueVisible = visible;
    heroCue.classList.toggle("is-visible", visible);
  }

  function scheduleHeroCue(delayMs) {
    clearTimeout(heroCueTimer);
    if (!heroCue || !body.classList.contains("is-ready")) return;
    if (body.classList.contains("modal-open") || document.hidden) return;
    if (scrollY() > 6) return;
    heroCueTimer = setTimeout(() => {
      if (!body.classList.contains("is-ready") || body.classList.contains("modal-open") || document.hidden) return;
      if (scrollY() <= 6) setHeroCue(true);
    }, delayMs);
  }

  function syncHeroCueOnScroll() {
    if (!heroCue) return;
    const y = scrollY();
    if (y > 6) {
      heroHasScrolled = true;
      clearTimeout(heroCueTimer);
      setHeroCue(false);
    } else if (body.classList.contains("is-ready")) {
      setHeroCue(false);
      scheduleHeroCue(heroHasScrolled ? 2800 : 1350);
    }
  }

  if (heroCue) {
    heroCue.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearTimeout(heroCueTimer);
      setHeroCue(false);
      heroHasScrolled = true;
      const heroSeq = sequences[0];
      if (heroSeq) {
        heroSeq.autoPlayPaused = false;
        heroSeq.autoPlaySuspended = false;
      }
      const step = Math.max(window.innerHeight * 0.32, 240);
      scrollToTarget(scrollY() + step, { duration: 1.0 });
      playTactileTick(660, 0.02, 0.015);
    });

    addEventListener("scroll", syncHeroCueOnScroll, { passive: true });
    if (scrollContainer) scrollContainer.addEventListener("scroll", syncHeroCueOnScroll, { passive: true });
    addEventListener("wheel", (e) => {
      if (Math.abs(e.deltaY) > 1) syncHeroCueOnScroll();
    }, { passive: true });
    addEventListener("touchmove", syncHeroCueOnScroll, { passive: true });
    addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "PageDown" || e.key === " " || e.key === "End") {
        syncHeroCueOnScroll();
      }
    }, { passive: true });
  }

  /* ---------------------------------------------------------
     Atmósfera sonora
     --------------------------------------------------------- */
  const soundBtn = $("#soundToggle");
  let audioCtx = null, master = null, filter = null, audioOn = false;

  function initAudio() {
    if (audioCtx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = new AC();
    master = audioCtx.createGain();
    master.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    master.connect(audioCtx.destination);
    filter = audioCtx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(160, audioCtx.currentTime);
    filter.Q.setValueAtTime(0.9, audioCtx.currentTime);
    filter.connect(master);
    [[55, 0.34, 0], [82.4, 0.15, 2], [110.2, 0.06, -3]].forEach(([f, g, det]) => {
      const o = audioCtx.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(f, audioCtx.currentTime);
      o.detune.setValueAtTime(det, audioCtx.currentTime);
      const gn = audioCtx.createGain();
      gn.gain.value = g;
      o.connect(gn); gn.connect(filter);
      o.start();
    });
  }

  function toggleAudio() {
    initAudio();
    if (!audioCtx) return;
    if (audioCtx.state === "suspended") audioCtx.resume();
    audioOn = !audioOn;
    soundBtn.classList.toggle("is-on", audioOn);
    soundBtn.setAttribute("aria-pressed", String(audioOn));
    const now = audioCtx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now);
    master.gain.exponentialRampToValueAtTime(audioOn ? 0.22 : 0.0001, now + (audioOn ? 1.4 : 0.8));
  }
  if (soundBtn) soundBtn.addEventListener("click", toggleAudio);

  function playTactileTick(freq = 520, dur = 0.03, gainVal = 0.035) {
    if (!audioOn || !audioCtx) return;
    try {
      if (audioCtx.state === "suspended") audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gn = audioCtx.createGain();
      const now = audioCtx.currentTime;
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now);
      gn.gain.setValueAtTime(gainVal, now);
      gn.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gn);
      gn.connect(master || audioCtx.destination);
      osc.start(now);
      osc.stop(now + dur);
    } catch (_) {}
  }

  /* ---------------------------------------------------------
     Reloj & Copiar Correo
     --------------------------------------------------------- */
  const clockEl = $("[data-clock]");
  function updateClock() {
    if (!clockEl) return;
    try {
      clockEl.textContent = new Date().toLocaleTimeString("es-AR", {
        timeZone: "America/Argentina/Buenos_Aires",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
    } catch (_) {}
  }
  updateClock();
  setInterval(updateClock, 15000);

  const copyMailBtn = $("[data-copy-mail]");
  const copyMailTxt = $("[data-copy-txt]");
  let copyTimer = null;
  if (copyMailBtn) {
    copyMailBtn.addEventListener("click", () => {
      const email = copyMailBtn.dataset.copyMail || "Furlanproducciones@gmail.com";
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(email).catch(() => {});
      }
      copyMailBtn.classList.add("is-copied");
      if (copyMailTxt) copyMailTxt.textContent = `Copiado · ${email}`;
      playTactileTick(740, 0.04, 0.03);
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copyMailBtn.classList.remove("is-copied");
        if (copyMailTxt) copyMailTxt.textContent = "Copiar correo";
      }, 2600);
    });
  }

  /* ---------------------------------------------------------
     Modal de YouTube
     --------------------------------------------------------- */
  const vmodal = $("#videoModal");
  const vmodalFrame = $("[data-vmodal-frame]", vmodal);
  const vmodalTitle = $("[data-vmodal-title]", vmodal);
  const vmodalExt = $("[data-vmodal-ext]", vmodal);
  let ytApiLoading = false;
  let ytApiReadyCallbacks = [];
  let ytPlayer = null;

  function loadYouTubeApi(cb) {
    if (window.YT && typeof window.YT.Player === "function") {
      cb();
      return;
    }
    ytApiReadyCallbacks.push(cb);
    if (ytApiLoading) return;
    ytApiLoading = true;
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevReady === "function") prevReady();
      const cbs = ytApiReadyCallbacks.slice();
      ytApiReadyCallbacks = [];
      cbs.forEach((fn) => fn());
    };
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    tag.async = true;
    document.head.appendChild(tag);
  }

  function forceMaxYouTubeQuality(player) {
    if (!player) return;
    try {
      if (typeof player.setPlaybackQualityRange === "function") {
        player.setPlaybackQualityRange("hd1080", "highres");
      }
      if (typeof player.setPlaybackQuality === "function") {
        player.setPlaybackQuality("highres");
      }
    } catch (_) {}
  }

  function getYouTubeEmbedUrl(rawUrl) {
    if (!rawUrl) return "";
    const match = rawUrl.match(/^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/);
    const videoId = match && match[2].length === 11 ? match[2] : "";
    if (!videoId) return rawUrl;
    const params = new URLSearchParams({
      autoplay: "1",
      rel: "0",
      modestbranding: "1",
      playsinline: "1",
      enablejsapi: "1",
      vq: "hd2160",
      hd: "1",
    });
    if (window.location.protocol.startsWith("http")) {
      params.set("origin", window.location.origin);
    }
    return `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`;
  }

  function attachYouTubeQualityController() {
    if (!vmodalFrame) return;
    loadYouTubeApi(() => {
      if (!vmodal || !vmodal.classList.contains("is-open") || !vmodalFrame.src) return;
      try {
        ytPlayer = new window.YT.Player(vmodalFrame, {
          events: {
            onReady: (e) => forceMaxYouTubeQuality(e.target),
            onStateChange: (e) => {
              if (e.data === window.YT.PlayerState.BUFFERING || e.data === window.YT.PlayerState.PLAYING) {
                forceMaxYouTubeQuality(e.target);
              }
            },
          },
        });
      } catch (_) {}
    });
  }

  function openVideoModal(url, title = "Film cinematográfico") {
    if (!vmodal || !vmodalFrame) return;
    ytPlayer = null;
    if (vmodalTitle) vmodalTitle.textContent = title;
    if (vmodalExt) vmodalExt.href = url || "https://www.youtube.com";
    vmodalFrame.src = getYouTubeEmbedUrl(url);
    vmodal.classList.add("is-open");
    vmodal.setAttribute("aria-hidden", "false");
    body.classList.add("modal-open");
    scrollEnabled = false;
    progAnim.active = false;
    touchInertiaActive = false;
    touchVel = 0;
    attachYouTubeQualityController();
  }

  function closeVideoModal() {
    if (!vmodal || !vmodalFrame) return;
    vmodal.classList.remove("is-open");
    vmodal.setAttribute("aria-hidden", "true");
    ytPlayer = null;
    vmodalFrame.src = "";
    body.classList.remove("modal-open");
    scrollEnabled = true;
    syncScrollFromDom(readDomScrollY());
  }

  $$("[data-video-trigger]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      if (btn.tagName === "A" && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const url = btn.dataset.videoTrigger || btn.getAttribute("href");
      openVideoModal(url, btn.dataset.videoTitle || "Film cinematográfico");
    });
  });

  $$("[data-vmodal-close]").forEach((el) => el.addEventListener("click", closeVideoModal));
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && vmodal && vmodal.classList.contains("is-open")) closeVideoModal();
  });

  /* ---------------------------------------------------------
     Referencias editoriales & Medidas
     --------------------------------------------------------- */
  const navEl = $(".nav");
  const lightSections = ["#estudio", "#film-03", "#contacto"]
    .map((sel) => ({ el: $(sel), docTop: 0, height: 0 }))
    .filter((item) => item.el);
  const navSecLinks = $$("[data-nav-sec]").map((a) => ({
    link: a,
    id: a.dataset.navSec,
    sec: $(`#${a.dataset.navSec}`),
    docTop: 0,
    height: 0,
  }));

  const estudioSec = $("#estudio");
  const estudioAxis = estudioSec ? $(".paper__draft-axis", estudioSec) : null;
  const solarArc = estudioSec ? $("[data-solar-arc]", estudioSec) : null;
  const solarSun = $("[data-solar-sun]");
  const solarDeg = $("[data-solar-deg]");
  const solarHour = $("[data-solar-hour]");
  const principlesFill = $("[data-principles-fill]");
  const principleCards = $$("[data-principle]");
  const principlePaths = principleCards.map((c) => $(".principle__path", c));

  const footSec = $(".foot");
  const footMark = $("[data-foot-mark]");

  let estudioDocTop = 0, estudioHeight = 0;
  let footDocTop = 0, footHeight = 0;

  function measureEditorial() {
    const scroll = readDomScrollY();
    lightSections.forEach((item) => {
      item.docTop = item.el.getBoundingClientRect().top + scroll;
      item.height = item.el.offsetHeight;
    });
    navSecLinks.forEach((item) => {
      if (item.sec) {
        item.docTop = item.sec.getBoundingClientRect().top + scroll;
        item.height = item.sec.offsetHeight;
      }
    });
    if (estudioSec) {
      estudioDocTop = estudioSec.getBoundingClientRect().top + scroll;
      estudioHeight = estudioSec.offsetHeight;
    }
    principleCards.forEach((c) => {
      c._docTop = c.getBoundingClientRect().top + scroll;
      c._height = c.offsetHeight;
    });
    if (footSec) {
      footDocTop = footSec.getBoundingClientRect().top + scroll;
      footHeight = footSec.offsetHeight;
    }
    wordBlocks.forEach((b) => {
      b.docTop = b.el.getBoundingClientRect().top + scroll;
      b.height = b.el.offsetHeight;
    });
    lineBlocks.forEach((b) => {
      b.docTop = b.el.getBoundingClientRect().top + scroll;
      b.height = b.el.offsetHeight;
    });
  }

  function measureSeqs() {
    sequences.forEach((s) => { s.measure(); s.dirty = true; });
    traceReels.forEach((tr) => { tr.measure(); tr.traceDirty = true; });
  }

  let needsEditorialSync = true;
  let wasVerticalScroller = isVerticalScroller();
  function measureAll() {
    const prevY = scrollCurrentY;
    vw = innerWidth;
    vh = innerHeight;
    root.style.setProperty("--vh", `${vh}px`);
    const nowVertical = isVerticalScroller();
    measureEditorial();
    measureSeqs();
    refreshMaxScroll();
    if (nowVertical !== wasVerticalScroller) {
      wasVerticalScroller = nowVertical;
      syncScrollFromDom(clamp(prevY, 0, cachedMaxScroll));
      writeDomScrollY(scrollCurrentY);
    }
    needsEditorialSync = true;
    if (typeof wakeLoop === "function") wakeLoop();
  }

  /* ---------------------------------------------------------
     Loop principal (60/120fps reactivo, se duerme en reposo absoluto)
     --------------------------------------------------------- */
  let last = performance.now();
  let lastY = 0, lastPumpY = -9999, lastPumpT = 0, navAcc = 0, currentNavId = "";
  let isNavHidden = false;
  let isNavLight = false;
  let rafId = 0;
  let lastActivityAt = last;
  let lastEstLitMask = -1;
  const edTxtCache = {};

  function wakeLoop() {
    lastActivityAt = performance.now();
    if (!rafId && !document.hidden) {
      last = lastActivityAt;
      rafId = requestAnimationFrame(loop);
    }
  }
  window.__wakeMainLoop = wakeLoop;

  let rT, lastW = vw;
  addEventListener("resize", () => {
    clearTimeout(rT);
    rT = setTimeout(() => {
      if (!finePointer && innerWidth === lastW && Math.abs(innerHeight - vh) < 120) return;
      lastW = innerWidth;
      measureAll();
    }, 140);
  });
  addEventListener("load", measureAll);
  if (document.fonts) document.fonts.ready.then(measureAll);
  measureAll();

  addEventListener("pointerdown", wakeLoop, { passive: true });
  addEventListener("keydown", wakeLoop, { passive: true });
  if (finePointer) addEventListener("mousemove", wakeLoop, { passive: true });

  function loop(now) {
    rafId = 0;
    if (document.hidden) return;
    hybridFrameId++;
    const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
    last = now;

    let hybridMoved = false;
    if (!reduce && scrollEnabled) {
      const dtSec = Math.min(dt, 0.04);

      if (progAnim.active) {
        const t = clamp((now - progAnim.startTime) / progAnim.durationMs, 0, 1);
        const eased = smootherstep(t);
        scrollCurrentY = progAnim.fromY + (progAnim.toY - progAnim.fromY) * eased;
        scrollTargetY = scrollCurrentY;
        scrollFilteredTargetY = scrollCurrentY;
        if (t >= 1) {
          scrollCurrentY = progAnim.toY;
          progAnim.active = false;
        }
        writeDomScrollY(scrollCurrentY);
      } else if (touchGestureLocked) {
        // Seguimiento 1:1 directo al dedo sin retardo ni elasticidad
        scrollCurrentY = scrollTargetY;
        scrollFilteredTargetY = scrollCurrentY;
        writeDomScrollY(scrollCurrentY);
      } else {
        const hybridSpec = (!isUserTouching && !isScrollbarDragging && now >= navigatingUntil)
          ? getActiveHybridSpec(scrollCurrentY, now)
          : null;

        if (touchInertiaActive) {
          const f = touchInertiaFriction;
          const decay = Math.exp(-f * dt);
          if (hybridSpec && touchVel > 0 && touchVel <= hybridSpec.autoSpeed) {
            // Relevo continuo sin escalón hacia la velocidad de auto-reproducción
            touchInertiaActive = false;
            touchVel = 0;
          } else {
            const step = touchVel * ((1 - decay) / f);
            scrollCurrentY = clamp(scrollCurrentY + step, 0, cachedMaxScroll);
            scrollTargetY = scrollCurrentY;
            scrollFilteredTargetY = scrollCurrentY;
            touchVel *= decay;
            if (scrollCurrentY <= 0 || scrollCurrentY >= cachedMaxScroll || Math.abs(touchVel) < 10) {
              touchVel = 0;
              touchInertiaActive = false;
            }
          }
        }

        if (!touchInertiaActive) {
          const isTrackpad = scrollInputKind === "trackpad";
          const filterRate = isTrackpad ? 120 : 62;
          const followRate = isTrackpad ? 46 : 16.5;
          const kFilter = isTrackpad ? 1 : (1 - Math.exp(-filterRate * dt));
          const kFollow = 1 - Math.exp(-followRate * dt);

          const userSettled = Math.abs(scrollTargetY - scrollCurrentY) <= 1.2 && (now - lastUserScrollInputAt) > 130;
          if (hybridSpec && userSettled && !isUserTouching && !isScrollbarDragging) {
            hybridOwnerFrame = hybridFrameId;
            const autoDy = hybridSpec.autoSpeed * dtSec;
            const nextAuto = Math.min(hybridSpec.endY, scrollCurrentY + autoDy);
            if (nextAuto > scrollCurrentY + 0.0005) hybridMoved = true;
            scrollCurrentY = nextAuto;
            scrollTargetY = scrollCurrentY;
            scrollFilteredTargetY = scrollCurrentY;
          } else {
            if (isTrackpad || Math.abs(scrollTargetY - scrollFilteredTargetY) <= 0.15) {
              scrollFilteredTargetY = scrollTargetY;
            } else {
              scrollFilteredTargetY += (scrollTargetY - scrollFilteredTargetY) * kFilter;
            }
            if (Math.abs(scrollFilteredTargetY - scrollCurrentY) > 0.25) {
              scrollCurrentY += (scrollFilteredTargetY - scrollCurrentY) * kFollow;
            } else {
              scrollCurrentY = scrollFilteredTargetY;
            }
          }
        }
        writeDomScrollY(scrollCurrentY);
      }
    }

    const y = scrollY();
    const dy = y - lastY;
    const isScrolling = Math.abs(dy) > 0.005;

    if (Math.abs(y - lastPumpY) > 120 || (isScrolling && now - lastPumpT > 250)) {
      lastPumpY = y;
      lastPumpT = now;
      AssetScheduler.schedulePump();
    }

    const cursorMoving = finePointer && cursor && (Math.abs(mx - cx) > 0.05 || Math.abs(my - cy) > 0.05 || Math.abs(mx - rx) > 0.05 || Math.abs(my - ry) > 0.05);
    if (cursorMoving) {
      const cAlpha = 1 - Math.exp(-15 * dt);
      const rAlpha = 1 - Math.exp(-7.5 * dt);
      cx += (mx - cx) * cAlpha;
      cy += (my - cy) * cAlpha;
      rx += (mx - rx) * rAlpha;
      ry += (my - ry) * rAlpha;
      cursor.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
      if (cursorRing) {
        const cVel = Math.hypot(mx - rx, my - ry);
        cursorRing.style.setProperty("--ring-dx", `${(rx - cx).toFixed(1)}px`);
        cursorRing.style.setProperty("--ring-dy", `${(ry - cy).toFixed(1)}px`);
        cursorRing.style.setProperty("--ring-scale", (1 + Math.min(0.22, cVel * 0.0032)).toFixed(3));
      }
    }

    if (isScrolling || needsEditorialSync) {
      if (isScrolling) {
        navAcc = Math.sign(dy) === Math.sign(navAcc) ? navAcc + dy : dy;
        let shouldHide = isNavHidden;
        if (y < 100) shouldHide = false;
        else if (dy < -6 || navAcc < -12) shouldHide = false;
        else if (navAcc > 35 && dy > 0) shouldHide = true;

        if (shouldHide !== isNavHidden) {
          isNavHidden = shouldHide;
          if (navEl) navEl.classList.toggle("is-hidden", isNavHidden);
          body.classList.toggle("nav-hidden", isNavHidden);
        }

        if (navSecLinks.length) {
          let activeId = "";
          const probeY = vh * 0.38;
          for (let i = 0; i < navSecLinks.length; i++) {
            const item = navSecLinks[i];
            if (!item.sec) continue;
            const sTop = item.docTop - y;
            if (sTop <= probeY && sTop + item.height >= probeY * 0.5) activeId = item.id;
          }
          if (activeId !== currentNavId) {
            currentNavId = activeId;
            navSecLinks.forEach((item) => item.link.classList.toggle("is-current", item.id === activeId));
          }
        }
      }

      if (navEl && lightSections.length) {
        const navProbeY = y + 34;
        let overLight = false;
        for (let i = 0; i < lightSections.length; i++) {
          const item = lightSections[i];
          if (navProbeY >= item.docTop && navProbeY <= item.docTop + item.height) {
            overLight = true;
            break;
          }
        }
        if (overLight !== isNavLight) {
          isNavLight = overLight;
          navEl.classList.toggle("is-light", overLight);
        }
      }

      if (estudioSec) {
        const erTop = estudioDocTop - y;
        const erBottom = erTop + estudioHeight;
        if (erBottom > -80 && erTop < vh + 80) {
          const estP = clamp((vh * 0.85 - erTop) / Math.max(1, estudioHeight + vh * 0.25));
          const axisP = clamp((vh * 0.78 - erTop) / Math.max(1, estudioHeight * 0.88));
          const axisTr = `scaleY(${axisP.toFixed(3)})`;
          if (estudioAxis && estudioAxis._tr !== axisTr) { estudioAxis._tr = axisTr; estudioAxis.style.transform = axisTr; }
          const dashStr = (1 - estP).toFixed(3);
          if (solarArc && solarArc._dash !== dashStr) { solarArc._dash = dashStr; solarArc.style.strokeDashoffset = dashStr; }

          if (solarSun) {
            const theta = Math.PI * (1 - estP);
            const dx = (70 + 58 * Math.cos(theta) - 12).toFixed(1);
            const dy = (64 - 58 * Math.sin(theta) - 64).toFixed(1);
            const sunTr = `translate3d(${dx}px, ${dy}px, 0)`;
            if (solarSun._tr !== sunTr) { solarSun._tr = sunTr; solarSun.style.transform = sunTr; }
          }
          setTextCached(solarDeg, edTxtCache, "sDeg", `${Math.round(12 + Math.sin(estP * Math.PI) * 56)}°`);
          if (solarHour) {
            const totalMin = Math.round(450 + estP * 675);
            setTextCached(solarHour, edTxtCache, "sHour", `${pad(Math.floor(totalMin / 60))}:${pad(totalMin % 60)} ART`);
          }
          if (principlesFill) {
            const prP = clamp((vh * 0.68 - erTop - estudioHeight * 0.28) / Math.max(1, estudioHeight * 0.45));
            const prStr = `scaleX(${prP.toFixed(3)})`;
            if (principlesFill._tr !== prStr) { principlesFill._tr = prStr; principlesFill.style.transform = prStr; }
          }
          let litMask = 0;
          for (let idx = 0; idx < principleCards.length; idx++) {
            const card = principleCards[idx];
            const crTop = (card._docTop || 0) - y;
            const crH = card._height || 200;
            const cp = clamp((vh * 0.86 - crTop) / Math.max(1, crH * 1.15));
            const pPath = principlePaths[idx];
            const pdStr = (120 * (1 - cp)).toFixed(1);
            if (pPath && pPath._pd !== pdStr) { pPath._pd = pdStr; pPath.style.strokeDashoffset = pdStr; }
            if (cp > 0.35) litMask |= (1 << idx);
            if (!reduce) {
              const rel = (crTop + crH * 0.5 - vh * 0.5) / vh;
              const pyTr = `translate3d(0, ${(rel * (6 + (idx - 1) * 5)).toFixed(2)}px, 0)`;
              if (card._py !== pyTr) { card._py = pyTr; card.style.transform = pyTr; }
            }
          }
          if (litMask !== lastEstLitMask) {
            lastEstLitMask = litMask;
            principleCards.forEach((card, idx) => card.classList.toggle("is-lit", (litMask & (1 << idx)) !== 0));
          }
        }
      }

      if (footSec && footMark && !reduce) {
        const frTop = footDocTop - y;
        const frBottom = frTop + footHeight;
        if (frBottom > -60 && frTop < vh + 60) {
          const fp = clamp((vh - frTop) / Math.max(1, footHeight + vh * 0.35));
          const fyTr = `translate3d(0, ${((1 - fp) * 16).toFixed(2)}px, 0)`;
          if (footMark._fy !== fyTr) { footMark._fy = fyTr; footMark.style.transform = fyTr; }
        }
      }

      wordBlocks.forEach((b) => {
        const rTop = b.docTop - y;
        const rBottom = rTop + b.height;
        if (rTop > vh + 80 || rBottom < -80) return;
        const start = vh * 0.85;
        const end = vh * 0.45 - b.height * 0.3;
        const p = Math.pow(clamp((start - rTop) / Math.max(1, start - end)), 1.25);
        if (Math.abs(p - b.lastP) < 0.008) return;
        b.lastP = p;
        const head = p * (b.words.length + 1.4);
        b.words.forEach((w, i) => {
          const rawOp = 0.35 + clamp((head - i) / 1.4) * 0.65;
          const op = (Math.round(rawOp * 25) / 25).toFixed(2);
          if (w._lastO !== op) {
            w._lastO = op;
            w.style.opacity = op;
          }
        });
      });

      if (!reduce) {
        lineBlocks.forEach((b) => {
          const rTop = b.docTop - y;
          const rBottom = rTop + b.height;
          if (rBottom < -60 || rTop > vh + 60) return;
          const relY = (rTop + b.height * 0.5 - vh * 0.5) / vh;
          if (b.lines[0]) {
            const s0 = `translate3d(${(relY * -10).toFixed(2)}px, 0, 0)`;
            if (b.lines[0]._sh !== s0) { b.lines[0]._sh = s0; b.lines[0].style.transform = s0; }
          }
          if (b.lines[1]) {
            const s1 = `translate3d(${(relY * 14).toFixed(2)}px, 0, 0)`;
            if (b.lines[1]._sh !== s1) { b.lines[1]._sh = s1; b.lines[1].style.transform = s1; }
          }
        });
      }
      needsEditorialSync = false;
    }

    for (let i = 0; i < sequences.length; i++) sequences[i].update(dt, isScrolling);
    for (let i = 0; i < traceReels.length; i++) traceReels[i].update(dt, isScrolling);

    let seqStillAnimating = false;
    for (let i = 0; i < sequences.length; i++) {
      const s = sequences[i];
      if (!s.isOffscreen && (s.dirty || s.needsVisualSync || (s.targetF !== undefined && Math.abs(s.targetF - s.cur) > 0.004))) {
        seqStillAnimating = true;
        break;
      }
    }
    if (!seqStillAnimating) {
      for (let i = 0; i < traceReels.length; i++) {
        const tr = traceReels[i];
        if (!tr.isOffscreen && (
          tr.traceDirty
          || tr.portalDirty
          || tr.needsVisualSync
          || (!tr.portalHidden && tr.portalFade > 0.005 && tr.portalFade < 0.995)
          || (tr.targetTraceF !== undefined && Math.abs(tr.targetTraceF - tr.traceFrameCur) > 0.004)
          || (tr.targetPortalF !== undefined && Math.abs(tr.targetPortalF - tr.portalFrameCur) > 0.004)
        )) {
          seqStillAnimating = true;
          break;
        }
      }
    }

    const scrollMoving = !reduce && scrollEnabled && (
      progAnim.active
      || touchGestureLocked
      || touchInertiaActive
      || Math.abs(scrollTargetY - scrollCurrentY) > 0.25
      || Math.abs(scrollFilteredTargetY - scrollCurrentY) > 0.25
    );

    const hasMotion = isScrolling
      || cursorMoving
      || hybridMoved
      || hybridOwnerFrame === hybridFrameId
      || scrollMoving
      || seqStillAnimating
      || now < navigatingUntil;

    if (hasMotion) lastActivityAt = now;
    if (y > 6 && heroCueVisible) {
      heroHasScrolled = true;
      clearTimeout(heroCueTimer);
      setHeroCue(false);
    }
    lastY = y;

    if (hasMotion || (now - lastActivityAt) < 350) {
      rafId = requestAnimationFrame(loop);
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearTimeout(heroCueTimer);
    } else {
      wakeLoop();
      if (scrollY() <= 6) scheduleHeroCue(heroHasScrolled ? 2800 : 1350);
    }
  });
  wakeLoop();
})();
