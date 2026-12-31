(() => {
  "use strict";
  if (window.__RCC_JADE_THREE_FX_INIT__) return;
  window.__RCC_JADE_THREE_FX_INIT__ = true;

  // Remove any stray cursor canvas immediately
  document.querySelectorAll("#rcc-three-cursor").forEach((el) => el.remove());

  const reducedMQ = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  const mobileMQ = window.matchMedia ? window.matchMedia("(max-width: 768px)") : { matches: false };

  let initialized = false;
  let rafId = 0;
  let disposed = false;
  let prevTime = 0;
  let tickFn = null;
  let resizeHandler = null;

  function shouldPause() {
    return disposed || document.hidden || reducedMQ.matches || mobileMQ.matches;
  }

  function probeWebGL() {
    try {
      const probe = document.createElement("canvas");
      const ctx = probe.getContext("webgl2", { failIfMajorPerformanceCaveat: false }) ||
                  probe.getContext("webgl", { failIfMajorPerformanceCaveat: false }) ||
                  probe.getContext("experimental-webgl");
      if (!ctx) return false;
      const ext = ctx.getExtension && ctx.getExtension("WEBGL_lose_context");
      if (ext) ext.loseContext();
      return true;
    } catch {
      return false;
    }
  }

  function makeRadialTex(c0, c1) {
    const c = document.createElement("canvas");
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0.0, c0);
    g.addColorStop(0.42, c1);
    g.addColorStop(1.0, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const t = new window.THREE.CanvasTexture(c);
    t.needsUpdate = true;
    return t;
  }

  function ensureBgCanvas() {
    let el = document.getElementById("rcc-three-scroll-bg");
    if (!el) {
      el = document.createElement("canvas");
      el.id = "rcc-three-scroll-bg";
      el.setAttribute("aria-hidden", "true");
      document.body.prepend(el);
    }
    el.style.pointerEvents = "none";
    return el;
  }

  function initDesktopWebGL() {
    document.querySelectorAll("#rcc-three-cursor").forEach((el) => el.remove());

    const THREE = window.THREE;
    if (initialized || !THREE || shouldPause()) {
      if (!initialized) {
        window.__RCC_FX_STATE__ = {
          active: false,
          reason: !THREE ? "NO_THREE" : mobileMQ.matches ? "MOBILE_CSS_SNOW_HANDOFF" : "REDUCED_MOTION",
          bigModelsRemoved: true,
          cursorRemoved: true,
          cursorMode: "removed",
          bgMeshCount: 0,
          bgDotCount: 0,
          snowFlakeCount: 0
        };
      }
      return;
    }

    if (!probeWebGL()) {
      window.__RCC_FX_STATE__ = {
        active: false,
        reason: "WEBGL_UNAVAILABLE",
        bigModelsRemoved: true,
        cursorRemoved: true,
        cursorMode: "removed",
        bgMeshCount: 0,
        bgDotCount: 0,
        snowFlakeCount: 0
      };
      return;
    }

    const bgCanvas = ensureBgCanvas();
    let bgRenderer;
    try {
      bgRenderer = new THREE.WebGLRenderer({ canvas: bgCanvas, alpha: true, antialias: true, powerPreference: "high-performance" });
    } catch {
      window.__RCC_FX_STATE__ = {
        active: false,
        reason: "WEBGL_INIT_FAILED",
        bigModelsRemoved: true,
        cursorRemoved: true,
        cursorMode: "removed",
        bgMeshCount: 0,
        bgDotCount: 0,
        snowFlakeCount: 0
      };
      return;
    }

    initialized = true;
    bgRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    bgRenderer.setSize(window.innerWidth, window.innerHeight, false);

    const bgScene = new THREE.Scene();
    const bgCam = new THREE.PerspectiveCamera(50, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 100);
    bgCam.position.z = 14;

    const disposables = [];
    const jadeTex = makeRadialTex("rgba(110,231,183,0.95)", "rgba(22,138,110,0.45)");
    const goldTex = makeRadialTex("rgba(226,204,142,0.90)", "rgba(201,169,98,0.35)");
    const snowTex = makeRadialTex("rgba(255,255,255,0.96)", "rgba(228,247,242,0.48)");
    disposables.push(jadeTex, goldTex, snowTex);

    const dotGroup = new THREE.Group();
    function addDots(count, size, opacity, zMin, zMax, tex) {
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        pos[i * 3] = (Math.random() - 0.5) * 44;
        pos[i * 3 + 1] = (Math.random() - 0.5) * 34;
        pos[i * 3 + 2] = zMin + Math.random() * (zMax - zMin);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({ map: tex, size, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });
      disposables.push(geo, mat);
      const pts = new THREE.Points(geo, mat);
      dotGroup.add(pts);
      return pts;
    }
    const deepDots = addDots(650, 0.14, 0.42, -10, -3.5, jadeTex);
    const midDots = addDots(450, 0.19, 0.34, -4, 0.5, goldTex);
    bgScene.add(dotGroup);

    function addSnow(count, size, opacity, sMin, sMax, drift) {
      const pos = new Float32Array(count * 3);
      const spd = new Float32Array(count);
      const phs = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        pos[i * 3] = (Math.random() - 0.5) * 36;
        pos[i * 3 + 1] = (Math.random() - 0.5) * 26;
        pos[i * 3 + 2] = (Math.random() - 0.5) * 10;
        spd[i] = sMin + Math.random() * (sMax - sMin);
        phs[i] = Math.random() * Math.PI * 2;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({ map: snowTex, color: 0xf4fbf9, size, transparent: true, opacity, depthWrite: false });
      disposables.push(geo, mat);
      const pts = new THREE.Points(geo, mat);
      bgScene.add(pts);
      return { geo, pos, spd, phs, count, drift };
    }
    const snowLayers = [
      addSnow(500, 0.12, 0.42, 0.42, 0.85, 0.18),
      addSnow(350, 0.21, 0.68, 0.78, 1.45, 0.34),
      addSnow(140, 0.34, 0.52, 1.15, 2.05, 0.48)
    ];

    let bgMeshCount = 0;
    bgScene.traverse((o) => { if (o.isMesh) bgMeshCount++; });
    window.__RCC_FX_STATE__ = {
      active: true,
      bigModelsRemoved: bgMeshCount === 0,
      cursorRemoved: true,
      cursorMode: "removed",
      bgMeshCount,
      bgDotCount: 1100,
      snowFlakeCount: 990
    };

    let elapsed = 0;
    prevTime = performance.now();

    resizeHandler = () => {
      if (shouldPause()) return;
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      bgCam.aspect = w / h;
      bgCam.updateProjectionMatrix();
      bgRenderer.setSize(w, h, false);
    };
    window.addEventListener("resize", resizeHandler, { passive: true });

    tickFn = (now) => {
      if (shouldPause()) {
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(tickFn);
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;
      elapsed += dt;

      dotGroup.position.y = Math.min(3.5, (window.scrollY || 0) * 0.0012);
      deepDots.rotation.z = elapsed * 0.008;
      midDots.rotation.z = -elapsed * 0.012;

      for (const l of snowLayers) {
        for (let i = 0; i < l.count; i++) {
          const i3 = i * 3;
          l.pos[i3] += (Math.sin(elapsed * 0.25) * 0.22 + Math.sin(elapsed * 0.9 + l.phs[i]) * l.drift) * dt;
          l.pos[i3 + 1] -= l.spd[i] * dt;
          if (l.pos[i3 + 1] < -13) {
            l.pos[i3 + 1] = 13;
            l.pos[i3] = (Math.random() - 0.5) * 36;
          }
          if (l.pos[i3] > 18) l.pos[i3] = -18;
          else if (l.pos[i3] < -18) l.pos[i3] = 18;
        }
        l.geo.attributes.position.needsUpdate = true;
      }
      bgRenderer.render(bgScene, bgCam);
    };

    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      if (resizeHandler) window.removeEventListener("resize", resizeHandler);
      disposables.forEach((d) => d && d.dispose && d.dispose());
      bgRenderer.dispose();
    };
    window.addEventListener("pagehide", cleanup, { once: true });

    rafId = requestAnimationFrame(tickFn);
  }

  function syncLifecycle() {
    if (shouldPause()) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      return;
    }
    if (!initialized) {
      initDesktopWebGL();
    } else if (!rafId && tickFn) {
      prevTime = performance.now();
      rafId = requestAnimationFrame(tickFn);
    }
  }

  document.addEventListener("visibilitychange", syncLifecycle);
  if (typeof mobileMQ.addEventListener === "function") mobileMQ.addEventListener("change", syncLifecycle);
  if (typeof reducedMQ.addEventListener === "function") reducedMQ.addEventListener("change", syncLifecycle);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncLifecycle, { once: true });
  } else {
    syncLifecycle();
  }
})();
