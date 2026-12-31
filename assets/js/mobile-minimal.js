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
  let islandTimer = 0;
  let detailsUtilsRequested = false;
  let instantPageRequested = false;
  let lozadRequested = false;

  function isSaveDataEnabled() {
    return Boolean(navigator.connection && navigator.connection.saveData);
  }

  function removeCursorCanvases() {
    document.querySelectorAll("#rcc-three-cursor").forEach((el) => el.remove());
  }

  function initNavigationFallback() {
    if (instantPageRequested || isSaveDataEnabled()) return;
    const supportsSpecRules =
      typeof HTMLScriptElement !== "undefined" &&
      typeof HTMLScriptElement.supports === "function" &&
      HTMLScriptElement.supports("speculationrules");
    if (!supportsSpecRules) {
      instantPageRequested = true;
      import("/assets/js/instantpage.js?v=1").catch(() => {});
    }
  }

  function optimizeMobileMedia() {
    if (!mobileMQ.matches) return;
    document.querySelectorAll("img").forEach((img) => {
      if (img.getAttribute("fetchpriority") === "high") return;
      if (!img.hasAttribute("loading")) img.setAttribute("loading", "lazy");
      if (!img.hasAttribute("decoding")) img.setAttribute("decoding", "async");
    });
    const lazyTargets = document.querySelectorAll(".lozad, [data-src]");
    if (lazyTargets.length > 0 && !lozadRequested) {
      lozadRequested = true;
      import("/assets/js/lozad.es.js?v=1")
        .then((mod) => {
          const fn = mod && (mod.default || mod.lozad);
          if (typeof fn === "function") fn(lazyTargets).observe();
        })
        .catch(() => {});
    }
  }

  function stopCanvasFallback() {
    if (islandTimer) {
      clearTimeout(islandTimer);
      islandTimer = 0;
    }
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
    if (fallbackCanvas || reducedMQ.matches || !mobileMQ.matches || isSaveDataEnabled()) return;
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

    const flakes = Array.from({ length: 36 }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r: 1.2 + Math.random() * 2.2,
      vy: 18 + Math.random() * 30,
      vx: (Math.random() - 0.5) * 12,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.35 + Math.random() * 0.45
    }));

    let prev = performance.now();
    const step = (now) => {
      if (!fallbackCanvas || !mobileMQ.matches || reducedMQ.matches || isSaveDataEnabled() || document.hidden) {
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
      if (!document.hidden && fallbackCanvas && mobileMQ.matches && !reducedMQ.matches && !isSaveDataEnabled() && !fallbackRaf) {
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

    if (!mobileMQ.matches || reducedMQ.matches || isSaveDataEnabled()) {
      if (existingHost && existingHost.parentNode) existingHost.parentNode.removeChild(existingHost);
      if (existingSnow && existingSnow.parentNode) existingSnow.parentNode.removeChild(existingSnow);
      stopCanvasFallback();
      return { mounted: false, engine: isSaveDataEnabled() ? "save-data-off" : "none" };
    }

    if (fallbackCanvas && !(window.customElements && window.customElements.get("snow-fall"))) {
      return { mounted: true, engine: "canvas-2d-fallback" };
    }

    if (!existingSnow) {
      stopCanvasFallback();
      const host = existingHost || document.createElement("is-land");
      host.id = "rcc-mobile-snow-host";
      host.setAttribute("on:media", "(max-width: 768px) and (prefers-reduced-motion: no-preference)");
      host.setAttribute("on:save-data", "false");
      host.setAttribute("aria-hidden", "true");

      const tpl = document.createElement("template");
      tpl.setAttribute("data-island", "once");
      const mod = document.createElement("script");
      mod.type = "module";
      mod.src = "/assets/js/snow-fall.js?v=1";
      tpl.content.appendChild(mod);

      const sf = document.createElement("snow-fall");
      sf.id = "rcc-mobile-snow";
      sf.setAttribute("count", "34");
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

    if (islandTimer) clearTimeout(islandTimer);
    islandTimer = setTimeout(() => {
      if (!(window.customElements && window.customElements.get("snow-fall")) && mobileMQ.matches && !reducedMQ.matches && !isSaveDataEnabled()) {
        import("/assets/js/snow-fall.js?v=1").catch(() => {});
      }
    }, 300);

    if (fallbackTimer) clearTimeout(fallbackTimer);
    fallbackTimer = setTimeout(() => {
      const upgraded = Boolean(window.customElements && window.customElements.get("snow-fall"));
      const snowEl = document.getElementById("rcc-mobile-snow");
      const hasShadow = Boolean(snowEl && snowEl.shadowRoot);
      if ((!upgraded || !hasShadow) && mobileMQ.matches && !reducedMQ.matches && !isSaveDataEnabled()) {
        const h = document.getElementById("rcc-mobile-snow-host");
        if (h && h.parentNode) h.parentNode.removeChild(h);
        startCanvasFallback();
        if (window.__RCC_MOBILE_STATE__) {
          window.__RCC_MOBILE_STATE__.snowMounted = true;
          window.__RCC_MOBILE_STATE__.snowEngine = "canvas-2d-fallback";
        }
      }
    }, 1250);

    return { mounted: true, engine: "11ty/is-land+zachleat/snow-fall" };
  }

  function removeRibbonCalculatorButtons() {
    let removed = 0;
    const removeCtrl = (ctrl, container) => {
      const li = ctrl.closest("li");
      if (li && li.children.length === 1 && container.contains(li)) {
        li.remove();
      } else {
        ctrl.remove();
      }
      removed += 1;
    };

    const isCalcControl = (ctrl) => {
      const href = (ctrl.getAttribute("href") || "").toLowerCase();
      const text = (ctrl.textContent || "").toLowerCase();
      const aria = (ctrl.getAttribute("aria-label") || "").toLowerCase();
      return (
        href.includes("calculator") ||
        text.includes("calculator") ||
        text.includes("stamp duty") ||
        aria.includes("calculator")
      );
    };

    const namedSel = [
      '[class*="dock"]', '[class*="ribbon"]', '[class*="thumb"]',
      '[class*="bottom-bar"]', '[class*="mobile-bar"]', '[class*="mobile-cta"]',
      '[class*="sticky-bar"]', '[class*="sticky-cta"]', '[class*="quick-bar"]',
      '[class*="floating-cta"]', '[id*="dock"]', '[id*="ribbon"]'
    ].join(", ");

    document.querySelectorAll(namedSel).forEach((container) => {
      container.querySelectorAll("a, button").forEach((ctrl) => {
        if (isCalcControl(ctrl)) removeCtrl(ctrl, container);
      });
    });

    document.querySelectorAll("a, button").forEach((ctrl) => {
      if (!ctrl.isConnected || !isCalcControl(ctrl)) return;
      let cur = ctrl.parentElement;
      while (cur && cur !== document.body) {
        const cls = `${cur.className || ""} ${cur.id || ""}`.toLowerCase();
        if (cls.includes("dropdown")) break;
        const pos = getComputedStyle(cur).position;
        if (pos === "fixed" || pos === "sticky") {
          removeCtrl(ctrl, cur);
          break;
        }
        cur = cur.parentElement;
      }
    });

    return removed;
  }

  function syncMobileContactUI() {
    const existingCard = document.getElementById("rcc-mobile-contact-card");
    const existingBar = document.getElementById("rcc-mobile-bottom-bar");

    if (!mobileMQ.matches) {
      if (existingCard) existingCard.remove();
      if (existingBar) existingBar.remove();
      return { cardMounted: false, bottomBarMounted: false };
    }

    // 1. High-visibility above-the-fold Direct Contact Card
    if (!existingCard) {
      const mainEl = document.querySelector("main");
      if (mainEl) {
        const card = document.createElement("aside");
        card.id = "rcc-mobile-contact-card";
        card.setAttribute("aria-label", "Direct Chambers Contact");

        const title = document.createElement("p");
        title.className = "rcc-mc-title";
        title.textContent = "Direct Contact · Matara Fort & Kamburugamuwa";
        card.appendChild(title);

        const grid = document.createElement("div");
        grid.className = "rcc-mc-actions";

        const links = [
          { label: "Call Chambers", val: "+94 41 223 9429", href: "tel:+94412239429", cls: "rcc-mc-btn rcc-mc-btn-primary", blank: false },
          { label: "WhatsApp", val: "+94 71 423 6429", href: "https://wa.me/94714236429", cls: "rcc-mc-btn rcc-mc-btn-secondary", blank: true },
          { label: "Email", val: "ramyachandra@sltnet.lk", href: "mailto:ramyachandra@sltnet.lk", cls: "rcc-mc-btn rcc-mc-btn-secondary", blank: false }
        ];

        for (const item of links) {
          const a = document.createElement("a");
          a.className = item.cls;
          a.href = item.href;
          if (item.blank) {
            a.target = "_blank";
            a.rel = "noopener noreferrer";
          }
          const s1 = document.createElement("span");
          s1.textContent = item.label;
          const s2 = document.createElement("span");
          s2.className = "rcc-mc-val";
          s2.textContent = item.val;
          a.append(s1, s2);
          grid.appendChild(a);
        }

        card.appendChild(grid);

        const hero = mainEl.querySelector(".hero, .faq-header-hero, section:first-of-type");
        if (hero && hero.parentNode) {
          hero.insertAdjacentElement("afterend", card);
        } else {
          mainEl.prepend(card);
        }
      }
    }

    // 2. Clean 3-button static bottom contact bar (only if no existing visible fixed bottom dock)
    let hasExternalDock = false;
    document.querySelectorAll('[class*="dock"], [class*="thumb-zone"], [class*="bottom-bar"], [class*="mobile-bar"]').forEach((el) => {
      if (el.id === "rcc-mobile-bottom-bar") return;
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (st.display !== "none" && st.visibility !== "hidden" && st.position === "fixed" && r.height > 20 && r.bottom >= window.innerHeight - 20) {
        hasExternalDock = true;
      }
    });

    if (!hasExternalDock && !existingBar) {
      const bar = document.createElement("nav");
      bar.id = "rcc-mobile-bottom-bar";
      bar.setAttribute("aria-label", "Quick Contact");

      const items = [
        { text: "Call", href: "tel:+94412239429", cls: "rcc-mb-primary", blank: false },
        { text: "WhatsApp", href: "https://wa.me/94714236429", cls: "", blank: true },
        { text: "Email", href: "mailto:ramyachandra@sltnet.lk", cls: "", blank: false }
      ];
      for (const it of items) {
        const a = document.createElement("a");
        a.href = it.href;
        a.textContent = it.text;
        if (it.cls) a.className = it.cls;
        if (it.blank) {
          a.target = "_blank";
          a.rel = "noopener noreferrer";
        }
        bar.appendChild(a);
      }
      document.body.appendChild(bar);
    } else if (hasExternalDock && existingBar) {
      existingBar.remove();
    }

    return {
      cardMounted: Boolean(document.getElementById("rcc-mobile-contact-card")),
      bottomBarMounted: Boolean(document.getElementById("rcc-mobile-bottom-bar") || hasExternalDock)
    };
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
      "header, footer, nav, form, details, #contact, #rcc-mobile-contact-card, .office-card, .residence-card, .contact-section, .hero, .hero-content, .faq-item";

    document.querySelectorAll("main section, main article, main .glass-panel, main .service-card").forEach((box) => {
      if (box.matches(skipSelector) || box.closest(skipSelector)) return;
      if (box.querySelector("details-utils.rcc-mobile-utils")) {
        collapsedCount += 1;
        return;
      }
      if (box.querySelector('a[href^="tel:"], a[href^="mailto:"], a[href*="wa.me"], iframe')) return;

      const directPs = Array.from(box.children).filter(
        (el) => el.tagName === "P" && (el.textContent || "").trim().length > 40
      );
      const totalLen = directPs.reduce((acc, el) => acc + (el.textContent || "").trim().length, 0);
      const foldFrom = directPs.length >= 3 ? 2 : (directPs.length === 2 && totalLen > 280 ? 1 : -1);

      if (foldFrom !== -1) {
        const wrap = document.createElement("details-utils");
        wrap.className = "rcc-mobile-utils";
        wrap.setAttribute("animate", "");

        const det = document.createElement("details");
        det.className = "rcc-mobile-disclosure";
        const sum = document.createElement("summary");
        sum.textContent = "Read more";
        det.appendChild(sum);

        box.insertBefore(wrap, directPs[foldFrom]);
        for (let i = foldFrom; i < directPs.length; i++) {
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
    removeCursorCanvases();
    initNavigationFallback();
    optimizeMobileMedia();
    const ribbonCalcRemoved = removeRibbonCalculatorButtons();
    const contactUI = syncMobileContactUI();
    const collapsedBlocks = syncMobileDisclosures();
    const snow = syncMobileSnow();
    window.__RCC_MOBILE_STATE__ = {
      active: Boolean(mobileMQ.matches),
      saveData: isSaveDataEnabled(),
      snowMounted: snow.mounted,
      snowEngine: snow.engine,
      collapsedBlocks,
      ribbonCalcRemoved,
      contactCardMounted: contactUI.cardMounted,
      bottomBarMounted: contactUI.bottomBarMounted,
      cursorRemoved: !document.getElementById("rcc-three-cursor"),
      speculationRulesNative: Boolean(
        typeof HTMLScriptElement !== "undefined" &&
        typeof HTMLScriptElement.supports === "function" &&
        HTMLScriptElement.supports("speculationrules")
      )
    };
  }

  let ribbonObserver = null;
  let sweepScheduled = false;
  const sweepTimers = [];

  function runRibbonSweep() {
    sweepScheduled = false;
    removeCursorCanvases();
    const extra = removeRibbonCalculatorButtons();
    if (window.__RCC_MOBILE_STATE__ && extra > 0) {
  window.__RCC_MOBILE_STATE__.ribbonCalcRemoved += extra;
    }
  }

  function scheduleRibbonSweep() {
    if (sweepScheduled) return;
    sweepScheduled = true;
    requestAnimationFrame(runRibbonSweep);
  }

  function startRibbonGuard() {
    if (ribbonObserver || !document.body || typeof MutationObserver === "undefined") return;
    ribbonObserver = new MutationObserver((mutations) => {
  for (const mut of mutations) {
    const t = mut.target;
    if (t && t.id && (t.id === "rcc-mobile-snow-host" || t.id === "rcc-mobile-snow" || t.id === "rcc-mobile-contact-card" || t.id === "rcc-mobile-bottom-bar")) {
      continue;
    }
    scheduleRibbonSweep();
    break;
  }
    });
    ribbonObserver.observe(document.body, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["class", "style"]
    });
  }

  function teardownAll() {
    stopCanvasFallback();
    if (ribbonObserver) {
  ribbonObserver.disconnect();
  ribbonObserver = null;
    }
    while (sweepTimers.length) {
  clearTimeout(sweepTimers.pop());
    }
  }

  function boot() {
    syncAll();
    startRibbonGuard();
    sweepTimers.push(setTimeout(runRibbonSweep, 150));
    sweepTimers.push(setTimeout(runRibbonSweep, 600));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
  window.addEventListener("load", () => {
    runRibbonSweep();
    sweepTimers.push(setTimeout(runRibbonSweep, 250));
  }, { once: true, passive: true });

  if (typeof mobileMQ.addEventListener === "function") mobileMQ.addEventListener("change", syncAll);
  if (typeof reducedMQ.addEventListener === "function") reducedMQ.addEventListener("change", syncAll);
  window.addEventListener("pagehide", teardownAll, { once: true });
})();
