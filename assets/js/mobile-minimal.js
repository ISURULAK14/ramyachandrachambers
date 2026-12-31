(() => {
  "use strict";
  if (window.__RCC_MOBILE_MINIMAL_INIT__) return;
  window.__RCC_MOBILE_MINIMAL_INIT__ = true;

  const mobileMQ = window.matchMedia ? window.matchMedia("(max-width: 768px)") : { matches: false };
  const reducedMQ = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

  let fallbackRaf = 0;
  let fallbackCanvas = null;
  let fallbackResizeHandler = null;
  let fallbackVisHandler = null;
  let fallbackTimer = 0;
  let detailsUtilsRequested = false;
  let instantPageRequested = false;

  // Load instant.page ONLY when Speculation Rules API is unsupported (e.g., iOS Safari / Firefox)
  function initNavigationFallback() {
    if (instantPageRequested) return;
    const supportsSpecRules =
      typeof HTMLScriptElement !== "undefined" &&
      typeof HTMLScriptElement.supports === "function" &&
      HTMLScriptElement.supports("speculationrules");
    if (!supportsSpecRules) {
      instantPageRequested = true;
      import("/assets/js/instantpage.js?v=1").catch(() => {});
    }
  }

  function stopCanvasFallback() {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = 0;
    }
    if (fallbackRaf) {
      cancelAnimationFrame(fallbackRaf);
      fallbackRaf = 0;
    }
    if (fallbackResizeHandler) {
      window.removeEventListener("resize", fallbackResizeHandler);
      fallbackResizeHandler = null;
    }
    if (fallbackVisHandler) {
      document.removeEventListener("visibilitychange", fallbackVisHandler);
      fallbackVisHandler = null;
    }
    if (fallbackCanvas && fallbackCanvas.parentNode) {
      fallbackCanvas.parentNode.removeChild(fallbackCanvas);
    }
    fallbackCanvas = null;
  }

  function startCanvasFallback() {
    if (fallbackCanvas || reducedMQ.matches || !mobileMQ.matches) return;
    const c = document.createElement("canvas");
    c.id = "rcc-mobile-snow-canvas";
    c.setAttribute("aria-hidden", "true");
    document.body.prepend(c);
    fallbackCanvas = c;

    const ctx = c.getContext("2d");
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.floor(window.innerWidth * dpr);
      c.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    fallbackResizeHandler = resize;
    window.addEventListener("resize", fallbackResizeHandler, { passive: true });

    const flakes = Array.from({ length: 40 }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r: 1.2 + Math.random() * 2.2,
      vy: 18 + Math.random() * 32,
      vx: (Math.random() - 0.5) * 12,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.35 + Math.random() * 0.48
    }));

    let prev = performance.now();
    const step = (now) => {
      if (!fallbackCanvas || !mobileMQ.matches || reducedMQ.matches || document.hidden) {
        fallbackRaf = 0;
        return;
      }
      fallbackRaf = requestAnimationFrame(step);
      const dt = Math.min(0.05, Math.max(0.001, (now - prev) / 1000));
      prev = now;
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.vy * dt;
        f.x += (f.vx + Math.sin(now * 0.0008 + f.phase) * 9) * dt;
        if (f.y > h + 6) {
          f.y = -6;
          f.x = Math.random() * w;
        }
        if (f.x > w + 6) f.x = -6;
        if (f.x < -6) f.x = w + 6;
        ctx.beginPath();
        ctx.fillStyle = `rgba(244, 251, 249, ${f.alpha})`;
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    fallbackVisHandler = () => {
      if (!document.hidden && fallbackCanvas && mobileMQ.matches && !reducedMQ.matches && !fallbackRaf) {
        prev = performance.now();
        fallbackRaf = requestAnimationFrame(step);
      }
    };
    document.addEventListener("visibilitychange", fallbackVisHandler);
    fallbackRaf = requestAnimationFrame(step);
  }

  function syncMobileSnow() {
    const existingHost = document.getElementById("rcc-mobile-snow-host");
    const existingSnow = document.getElementById("rcc-mobile-snow");

    if (!mobileMQ.matches || reducedMQ.matches) {
      if (existingHost && existingHost.parentNode) existingHost.parentNode.removeChild(existingHost);
      if (existingSnow && existingSnow.parentNode) existingSnow.parentNode.removeChild(existingSnow);
      stopCanvasFallback();
      return { mounted: false, engine: "none" };
    }

    if (!existingSnow) {
      const host = existingHost || document.createElement("is-land");
      host.id = "rcc-mobile-snow-host";
      host.setAttribute("on:media", "(max-width: 768px) and (prefers-reduced-motion: no-preference)");
      host.setAttribute("aria-hidden", "true");

      const tpl = document.createElement("template");
      tpl.setAttribute("data-island", "once");
      const mod = document.createElement("script");
      mod.type = "module";
      mod.src = "/assets/js/snow-fall.js?v=1";
      tpl.content.appendChild(mod);

      const sf = document.createElement("snow-fall");
      sf.id = "rcc-mobile-snow";
      sf.setAttribute("count", "38");
      sf.setAttribute("aria-hidden", "true");

      host.appendChild(tpl);
      host.appendChild(sf);
      if (!existingHost) {
        document.body.prepend(host);
      }
    }

    if (window.customElements && window.customElements.get("snow-fall")) {
      stopCanvasFallback();
      return { mounted: true, engine: "11ty/is-land+zachleat/snow-fall" };
    }

    // Guarantee snow-fall module loads on mobile even if is-land already hydrated
    import("/assets/js/snow-fall.js?v=1").catch(() => {});

    if (fallbackTimer) clearTimeout(fallbackTimer);
    fallbackTimer = setTimeout(() => {
      const upgraded = Boolean(window.customElements && window.customElements.get("snow-fall"));
      const hasShadow = Boolean(document.getElementById("rcc-mobile-snow")?.shadowRoot);
      if ((!upgraded || !hasShadow) && mobileMQ.matches && !reducedMQ.matches) {
        const h = document.getElementById("rcc-mobile-snow-host");
        if (h && h.parentNode) h.parentNode.removeChild(h);
        startCanvasFallback();
        if (window.__RCC_MOBILE_STATE__) {
          window.__RCC_MOBILE_STATE__.snowMounted = true;
          window.__RCC_MOBILE_STATE__.snowEngine = "canvas-2d-fallback";
        }
      }
    }, 1200);

    return { mounted: true, engine: "11ty/is-land+zachleat/snow-fall" };
  }

  function removeRibbonCalculatorButtons() {
    let removed = 0;
    const selectors = [
      '[class*="dock"]',
      '[class*="ribbon"]',
      '[class*="thumb"]',
      '[class*="bottom-bar"]',
      '[class*="mobile-bar"]',
      '[class*="mobile-cta"]',
      '[class*="sticky-bar"]',
      '[class*="sticky-cta"]',
      '[class*="quick-bar"]',
      '[class*="floating-cta"]',
      '[id*="dock"]',
      '[id*="ribbon"]'
    ].join(", ");

    document.querySelectorAll(selectors).forEach((container) => {
      container.querySelectorAll("a, button").forEach((ctrl) => {
        const href = (ctrl.getAttribute("href") || "").toLowerCase();
        const text = (ctrl.textContent || "").toLowerCase();
        const aria = (ctrl.getAttribute("aria-label") || "").toLowerCase();
        if (
          href.includes("calculator") ||
          text.includes("calculator") ||
          text.includes("stamp duty") ||
          aria.includes("calculator")
        ) {
          const li = ctrl.closest("li");
          if (li && li.children.length === 1 && container.contains(li)) {
            li.remove();
          } else {
            ctrl.remove();
          }
          removed += 1;
        }
      });
    });
    return removed;
  }

  function syncMobileDisclosures() {
    if (!mobileMQ.matches) {
      document.querySelectorAll("details-utils.rcc-mobile-utils").forEach((wrap) => {
        const det = wrap.querySelector("details.rcc-mobile-disclosure");
        const parent = wrap.parentNode;
        if (!parent) return;
        if (det) {
          Array.from(det.children).forEach((ch) => {
            if (ch.tagName !== "SUMMARY") parent.insertBefore(ch, wrap);
          });
        }
        wrap.remove();
      });
      return 0;
    }

    let collapsedCount = 0;
    const skipSelector =
      "header, footer, nav, form, details, #contact, .office-card, .residence-card, .contact-section, .hero, .hero-content, .faq-item";

    document.querySelectorAll("main section, main article, main .glass-panel, main .service-card").forEach((box) => {
      if (box.matches(skipSelector) || box.closest(skipSelector)) return;
      if (box.querySelector("details-utils.rcc-mobile-utils")) {
        collapsedCount += 1;
        return;
      }
      // Preserve all blocks containing client contact details or maps
      if (box.querySelector('a[href^="tel:"], a[href^="mailto:"], a[href*="wa.me"], iframe')) return;

      const directPs = Array.from(box.children).filter(
        (el) => el.tagName === "P" && (el.textContent || "").trim().length > 40
      );
      if (directPs.length >= 3) {
        const wrap = document.createElement("details-utils");
        wrap.className = "rcc-mobile-utils";
        wrap.setAttribute("animate", "");

        const det = document.createElement("details");
        det.className = "rcc-mobile-disclosure";
        const sum = document.createElement("summary");
        sum.textContent = "Read more";
        det.appendChild(sum);

        box.insertBefore(wrap, directPs[2]);
        for (let i = 2; i < directPs.length; i++) {
          det.appendChild(directPs[i]);
        }
        wrap.appendChild(det);
        collapsedCount += 1;
      }
    });

    if (collapsedCount > 0 && !detailsUtilsRequested) {
      detailsUtilsRequested = true;
      import("/assets/js/details-utils.js?v=1").catch(() => {});
    }
    return collapsedCount;
  }

  function syncAll() {
    initNavigationFallback();
    const ribbonCalcRemoved = removeRibbonCalculatorButtons();
    const collapsedBlocks = syncMobileDisclosures();
    const snow = syncMobileSnow();
    window.__RCC_MOBILE_STATE__ = {
      active: Boolean(mobileMQ.matches),
      snowMounted: snow.mounted,
      snowEngine: snow.engine,
      collapsedBlocks,
      ribbonCalcRemoved,
      speculationRulesNative: Boolean(
        typeof HTMLScriptElement !== "undefined" &&
        typeof HTMLScriptElement.supports === "function" &&
        HTMLScriptElement.supports("speculationrules")
      )
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncAll, { once: true });
  } else {
    syncAll();
  }

  if (typeof mobileMQ.addEventListener === "function") {
    mobileMQ.addEventListener("change", syncAll);
  }
  if (typeof reducedMQ.addEventListener === "function") {
    reducedMQ.addEventListener("change", syncAll);
  }
  window.addEventListener("pagehide", stopCanvasFallback, { once: true });
})();
