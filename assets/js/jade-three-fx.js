(() => {
  "use strict";

  if (window.__RCC_JADE_THREE_FX_INIT__) return;
  window.__RCC_JADE_THREE_FX_INIT__ = true;

  const reducedMotion =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const hasFinePointer =
    window.matchMedia && window.matchMedia("(pointer: fine)").matches;

  function createSoftDotTexture(innerRGBA, midRGBA) {
    const size = 64;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    const r = size / 2;
    const g = ctx.createRadialGradient(r, r, 0, r, r, r);
    g.addColorStop(0.0, innerRGBA);
    g.addColorStop(0.38, midRGBA);
    g.addColorStop(1.0, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new window.THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function createSnowflakeTexture(softness) {
    const size = 64;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    const r = size / 2;
    const g = ctx.createRadialGradient(r, r, 0, r, r, r);
    g.addColorStop(0.0, "rgba(255,255,255,0.96)");
    g.addColorStop(softness, "rgba(232,248,244,0.58)");
    g.addColorStop(0.78, "rgba(210,240,234,0.16)");
    g.addColorStop(1.0, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new window.THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function ensureCanvas(id, prepend) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement("canvas");
      el.id = id;
      el.setAttribute("aria-hidden", "true");
      if (prepend) {
        document.body.prepend(el);
      } else {
        document.body.appendChild(el);
      }
    }
    el.style.pointerEvents = "none";
    return el;
  }

  function init() {
    const THREE = window.THREE;
    if (document.prerendering) {
      document.addEventListener("prerenderingchange", init, { once: true });
      return;
    }
    let isSoftwareGL = false;
    try {
      const p = document.createElement("canvas");
      const gl = p.getContext("webgl2") || p.getContext("webgl");
      if (gl) {
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        const rStr = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
        isSoftwareGL = /SwiftShader|llvmpipe|Software|Basic Render/i.test(rStr);
      }
    } catch {}
    if (!THREE || reducedMotion) {
      window.__RCC_FX_STATE__ = {
        active: false,
        reason: !THREE ? "NO_THREE" : "REDUCED_MOTION",
        bigModelsRemoved: true,
        bgMeshCount: 0,
        bgDotCount: 0,
        snowFlakeCount: 0,
        cursorMode: "disabled"
      };
      window.__rccThreeFx = { layers: () => 0, running: () => false };
      return;
    }

    const bgCanvas = ensureCanvas("rcc-three-scroll-bg", true);
    let bgRenderer = null;
    try {
      bgRenderer = new THREE.WebGLRenderer({
        canvas: bgCanvas,
        alpha: true,
        antialias: !isSoftwareGL,
        powerPreference: isSoftwareGL ? "low-power" : "high-performance"
      });
    } catch {
      window.__RCC_FX_STATE__ = {
        active: false,
        reason: "WEBGL_UNAVAILABLE",
        bigModelsRemoved: true,
        bgMeshCount: 0,
        bgDotCount: 0,
        snowFlakeCount: 0,
        cursorMode: "disabled"
      };
      window.__rccThreeFx = { layers: () => 0, running: () => false };
      return;
    }

    bgRenderer.setPixelRatio(isSoftwareGL ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    bgRenderer.setSize(window.innerWidth, window.innerHeight, false);

    const bgScene = new THREE.Scene();
    const bgCam = new THREE.PerspectiveCamera(
      50,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.1,
      100
    );
    bgCam.position.set(0, 0, 14);

    const disposables = [];
    const getViewBounds = () => {
      const vFov = (bgCam.fov * Math.PI) / 180;
      const h = 2 * Math.tan(vFov / 2) * bgCam.position.z;
      const w = h * bgCam.aspect;
      return { w, h };
    };

    let bounds = getViewBounds();

    // 1. Dense multi-depth background ambient dots (zero big 3D models)
    const dotGroup = new THREE.Group();
    const jadeDotTex = createSoftDotTexture("rgba(110,231,183,0.95)", "rgba(22,138,110,0.45)");
    const goldDotTex = createSoftDotTexture("rgba(226,204,142,0.90)", "rgba(201,169,98,0.35)");
    disposables.push(jadeDotTex, goldDotTex);

    function buildDotLayer(count, size, opacity, zMin, zMax, tex) {
      const positions = new Float32Array(count * 3);
      const phases = new Float32Array(count);
      const spreadX = Math.max(26, bounds.w * 1.9);
      const spreadY = Math.max(20, bounds.h * 2.1);
      for (let i = 0; i < count; i++) {
        positions[i * 3] = (Math.random() - 0.5) * spreadX;
        positions[i * 3 + 1] = (Math.random() - 0.5) * spreadY;
        positions[i * 3 + 2] = zMin + Math.random() * (zMax - zMin);
        phases[i] = Math.random() * Math.PI * 2;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.PointsMaterial({
        map: tex,
        size,
        transparent: true,
        opacity,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true
      });
      disposables.push(geo, mat);
      const pts = new THREE.Points(geo, mat);
      dotGroup.add(pts);
      return { pts, positions, phases, count };
    }

    const swScale = isSoftwareGL ? 0.15 : 1;
    const deepDots = buildDotLayer(Math.round(650 * swScale), 0.14, 0.42, -10, -3.5, jadeDotTex);
    const midDots = buildDotLayer(Math.round(450 * swScale), 0.19, 0.34, -4, 0.5, goldDotTex);
    bgScene.add(dotGroup);

    // 2. Realistic multi-layer 3D falling snow
    const snowTexSharp = createSnowflakeTexture(0.32);
    const snowTexBokeh = createSnowflakeTexture(0.48);
    disposables.push(snowTexSharp, snowTexBokeh);

    function buildSnowLayer(cfg) {
      const count = Math.max(16, Math.round(cfg.count * swScale));
      const { size, opacity, zMin, zMax, speedMin, speedMax, driftAmp, tex } = cfg;
      const positions = new Float32Array(count * 3);
      const speeds = new Float32Array(count);
      const phases = new Float32Array(count);
      const freqs = new Float32Array(count);
      const amps = new Float32Array(count);

      const halfW = Math.max(14, bounds.w * 0.95);
      const halfH = Math.max(10, bounds.h * 0.95);

      for (let i = 0; i < count; i++) {
        positions[i * 3] = (Math.random() - 0.5) * halfW * 2;
        positions[i * 3 + 1] = (Math.random() - 0.5) * halfH * 2;
        positions[i * 3 + 2] = zMin + Math.random() * (zMax - zMin);
        speeds[i] = speedMin + Math.random() * (speedMax - speedMin);
        phases[i] = Math.random() * Math.PI * 2;
        freqs[i] = 0.55 + Math.random() * 1.15;
        amps[i] = driftAmp * (0.5 + Math.random() * 0.9);
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.PointsMaterial({
        map: tex,
        color: 0xf4fbf9,
        size,
        transparent: true,
        opacity,
        depthWrite: false,
        blending: THREE.NormalBlending,
        sizeAttenuation: true
      });
      disposables.push(geo, mat);
      const pts = new THREE.Points(geo, mat);
      bgScene.add(pts);
      return { pts, geo, positions, speeds, phases, freqs, amps, count };
    }

    const snowLayers = [
      buildSnowLayer({
        count: 500,
        size: 0.12,
        opacity: 0.42,
        zMin: -9,
        zMax: -4,
        speedMin: 0.42,
        speedMax: 0.85,
        driftAmp: 0.18,
        tex: snowTexSharp
      }),
      buildSnowLayer({
        count: 350,
        size: 0.21,
        opacity: 0.68,
        zMin: -4,
        zMax: 0.8,
        speedMin: 0.78,
        speedMax: 1.45,
        driftAmp: 0.34,
        tex: snowTexSharp
      }),
      buildSnowLayer({
        count: 140,
        size: 0.34,
        opacity: 0.52,
        zMin: 0.8,
        zMax: 3.8,
        speedMin: 1.15,
        speedMax: 2.05,
        driftAmp: 0.48,
        tex: snowTexBokeh
      })
    ];

    // 3. Subtle small cursor animation (desktop fine pointer only)
    let curCanvas = null;
    let curRenderer = null;
    let curScene = null;
    let curCam = null;
    let curGroup = null;
    let curRing = null;
    let curSpark = null;
    const pointerTarget = { x: 0, y: 0, active: false, hover: false, down: false };
    const pointerSmooth = { x: 0, y: 0 };

    if (hasFinePointer && (!window.matchMedia || window.matchMedia("(hover: hover)").matches)) {
      curCanvas = ensureCanvas("rcc-three-cursor", false);
      try {
        curRenderer = new THREE.WebGLRenderer({
          canvas: curCanvas,
          alpha: true,
          antialias: !isSoftwareGL,
          powerPreference: isSoftwareGL ? "low-power" : "high-performance"
        });
        curRenderer.setPixelRatio(isSoftwareGL ? 1 : Math.min(window.devicePixelRatio || 1, 2));
        curRenderer.setSize(window.innerWidth, window.innerHeight, false);

        curScene = new THREE.Scene();
        curCam = new THREE.PerspectiveCamera(
          45,
          window.innerWidth / Math.max(1, window.innerHeight),
          0.1,
          50
        );
        curCam.position.z = 10;

        curGroup = new THREE.Group();

        const centerDotGeo = new THREE.CircleGeometry(0.028, 24);
        const centerDotMat = new THREE.MeshBasicMaterial({
          color: 0xd1fae5,
          transparent: true,
          opacity: 0.78
        });
        const centerDot = new THREE.Mesh(centerDotGeo, centerDotMat);

        const ringGeo = new THREE.RingGeometry(0.072, 0.088, 36);
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0x6ee7b7,
          transparent: true,
          opacity: 0.52,
          side: THREE.DoubleSide
        });
        curRing = new THREE.Mesh(ringGeo, ringMat);

        const sparkGeo = new THREE.CircleGeometry(0.014, 16);
        const sparkMat = new THREE.MeshBasicMaterial({
          color: 0xe6cf93,
          transparent: true,
          opacity: 0.72
        });
        curSpark = new THREE.Mesh(sparkGeo, sparkMat);
        curSpark.position.set(0.115, 0, 0);

        disposables.push(centerDotGeo, centerDotMat, ringGeo, ringMat, sparkGeo, sparkMat);
        curGroup.add(centerDot, curRing, curSpark);
        curGroup.visible = false;
        curScene.add(curGroup);

        window.addEventListener(
          "pointermove",
          (e) => {
            pointerTarget.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
            pointerTarget.y = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
            pointerTarget.active = true;
            pointerTarget.hover = Boolean(
              e.target && e.target.closest && e.target.closest("a, button, input, select, summary, [role='button']")
            );
          },
          { passive: true }
        );
        window.addEventListener(
          "pointerdown",
          () => {
            pointerTarget.down = true;
          },
          { passive: true }
        );
        window.addEventListener(
          "pointerup",
          () => {
            pointerTarget.down = false;
          },
          { passive: true }
        );
        window.addEventListener(
          "pointerleave",
          () => {
            pointerTarget.active = false;
          },
          { passive: true }
        );
      } catch {
        curRenderer = null;
      }
    }

    let targetScroll = 0;
    let smoothScroll = 0;
    let lastScrollY = window.scrollY || 0;
    let scrollVelocity = 0;

    const onScroll = () => {
      const y = window.scrollY || 0;
      scrollVelocity = Math.max(-40, Math.min(40, y - lastScrollY));
      lastScrollY = y;
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      targetScroll = Math.min(1, Math.max(0, y / maxScroll));
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });

    const onResize = () => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      bgCam.aspect = w / h;
      bgCam.updateProjectionMatrix();
      bgRenderer.setSize(w, h, false);
      bounds = getViewBounds();
      if (curRenderer && curCam) {
        curCam.aspect = w / h;
        curCam.updateProjectionMatrix();
        curRenderer.setSize(w, h, false);
      }
    };
    window.addEventListener("resize", onResize, { passive: true });

    let bgMeshCount = 0;
    bgScene.traverse((obj) => {
      if (obj.isMesh) bgMeshCount += 1;
    });

    window.__RCC_FX_STATE__ = {
      active: true,
      bigModelsRemoved: bgMeshCount === 0,
      bgMeshCount,
      bgDotCount: deepDots.count + midDots.count,
      snowFlakeCount: snowLayers.reduce((acc, l) => acc + l.count, 0),
      cursorMode: curRenderer ? "subtle-small" : "disabled"
    };

    let rafId = 0;
    let prevTime = performance.now();
    let lastBgRender = 0;
    let elapsed = 0;
    let disposed = false;

    function animate(now) {
      if (disposed || document.hidden) {
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(animate);
      if (isSoftwareGL && now - lastBgRender < 80) return;
      lastBgRender = now;
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;
      elapsed += dt;

      smoothScroll += (targetScroll - smoothScroll) * 0.08;
      scrollVelocity *= 0.88;

      // Subtle scroll parallax + ambient float on background dots
      dotGroup.position.y = smoothScroll * 3.2;
      deepDots.pts.rotation.z = elapsed * 0.008 + smoothScroll * 0.14;
      midDots.pts.rotation.z = -elapsed * 0.012 - smoothScroll * 0.22;
      midDots.pts.position.x = Math.sin(elapsed * 0.18) * 0.35;

      // Realistic snowfall physics with gentle wind gust + individual sway
      const halfW = Math.max(14, bounds.w * 0.95);
      const halfH = Math.max(10, bounds.h * 0.95);
      const globalWind = Math.sin(elapsed * 0.24) * 0.28 + Math.cos(elapsed * 0.11) * 0.14;
      const scrollBoost = scrollVelocity * 0.012;

      for (let li = 0; li < snowLayers.length; li++) {
        const layer = snowLayers[li];
        const pos = layer.positions;
        const spd = layer.speeds;
        const phs = layer.phases;
        const frq = layer.freqs;
        const amp = layer.amps;

        for (let i = 0; i < layer.count; i++) {
          const i3 = i * 3;
          const sway = Math.sin(elapsed * frq[i] + phs[i]) * amp[i];
          pos[i3] += (globalWind + sway) * dt;
          pos[i3 + 1] -= (spd[i] - scrollBoost) * dt;

          if (pos[i3 + 1] < -halfH) {
            pos[i3 + 1] = halfH;
            pos[i3] = (Math.random() - 0.5) * halfW * 2;
          } else if (pos[i3 + 1] > halfH) {
            pos[i3 + 1] = -halfH;
          }

          if (pos[i3] > halfW) {
            pos[i3] = -halfW;
          } else if (pos[i3] < -halfW) {
            pos[i3] = halfW;
          }
        }
        layer.geo.attributes.position.needsUpdate = true;
      }

      if (bgRenderer) bgRenderer.render(bgScene, bgCam);

      // Subtle small cursor reticle update
      if (curRenderer && curGroup && curCam) {
        const wasVisible = curGroup.visible;
        curGroup.visible = pointerTarget.active;
        if (pointerTarget.active) {
          pointerSmooth.x += (pointerTarget.x - pointerSmooth.x) * 0.24;
          pointerSmooth.y += (pointerTarget.y - pointerSmooth.y) * 0.24;
          const vFov = (curCam.fov * Math.PI) / 180;
          const visH = 2 * Math.tan(vFov / 2) * curCam.position.z;
          const visW = visH * curCam.aspect;
          curGroup.position.x = pointerSmooth.x * (visW / 2);
          curGroup.position.y = pointerSmooth.y * (visH / 2);

          const targetScale = pointerTarget.down ? 0.82 : pointerTarget.hover ? 1.32 : 1.0;
          curGroup.scale.x += (targetScale - curGroup.scale.x) * 0.2;
          curGroup.scale.y = curGroup.scale.x;
          curGroup.scale.z = 1;

          const orbitAngle = elapsed * (pointerTarget.hover ? 3.0 : 1.45);
          curSpark.position.x = Math.cos(orbitAngle) * 0.115;
          curSpark.position.y = Math.sin(orbitAngle) * 0.115;
          curRing.material.opacity += ((pointerTarget.hover ? 0.82 : 0.48) - curRing.material.opacity) * 0.16;
          curRenderer.render(curScene, curCam);
        } else if (wasVisible) {
          curRenderer.render(curScene, curCam);
        }
      }
    }

    const onVisChange = () => {
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!disposed && !rafId && (bgRenderer || curRenderer)) {
        prevTime = performance.now();
        rafId = requestAnimationFrame(animate);
      }
    };
    document.addEventListener("visibilitychange", onVisChange);

    bgCanvas.addEventListener(
      "webglcontextlost",
      (e) => {
        e.preventDefault();
        bgRenderer = null;
        bgCanvas.style.display = "none";
        if (!curRenderer && rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      },
      false
    );
    if (curCanvas) {
      curCanvas.addEventListener(
        "webglcontextlost",
        (e) => {
          e.preventDefault();
          curRenderer = null;
          curCanvas.style.display = "none";
          if (window.__RCC_FX_STATE__) window.__RCC_FX_STATE__.cursorMode = "disabled";
          if (!bgRenderer && rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
          }
        },
        false
      );
    }

    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      disposables.forEach((d) => {
        if (d && typeof d.dispose === "function") d.dispose();
      });
      if (bgRenderer) {
        try { bgRenderer.dispose(); } catch {}
        bgRenderer = null;
      }
      if (curRenderer) {
        try { curRenderer.dispose(); } catch {}
        curRenderer = null;
      }
    };
    window.addEventListener("pagehide", cleanup, { once: true });
    window.addEventListener("beforeunload", cleanup, { once: true });

    window.__rccThreeFx = {
      layers: () => (bgRenderer ? 1 : 0) + (curRenderer ? 1 : 0),
      running: () => rafId !== 0 && !disposed
    };

    rafId = requestAnimationFrame(animate);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
