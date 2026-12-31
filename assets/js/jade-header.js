/* Keeps --rcc-header-h equal to the measured fixed-header height & prevents focus-stuck dropdowns (CSP-safe, passive). */
(function () {
  'use strict';
  var header = document.querySelector('header.site-header, body > header.header');
  if (!header) return;
  var root = document.documentElement;
  var last = -1;
  function measure() {
    var h = Math.ceil(header.getBoundingClientRect().height);
    if (h > 0 && h !== last) {
      last = h;
      root.style.setProperty('--rcc-header-h', h + 'px');
    }
  }
  measure();
  if ('ResizeObserver' in window) new ResizeObserver(measure).observe(header);
  window.addEventListener('resize', measure, { passive: true });
  window.addEventListener('load', measure, { once: true, passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);

  function closeDesktopDropdowns() {
    var nav = header.querySelector('nav.site-nav');
    if (nav && nav.classList.contains('drawer-open')) return;
    header.querySelectorAll('.nav-dropdown.open, .nav-dropdown.is-open').forEach(function (d) {
      d.classList.remove('open', 'is-open');
      var btn = d.querySelector('.nav-dropdown-toggle');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    });
    var ae = document.activeElement;
    if (ae && header.contains(ae) && ae.closest('.nav-dropdown')) {
      try { ae.blur(); } catch (e) {}
    }
  }

  var lastScrollY = window.scrollY || 0;
  window.addEventListener(
    'scroll',
    function () {
      var y = window.scrollY || 0;
      if (Math.abs(y - lastScrollY) > 60) {
        lastScrollY = y;
        closeDesktopDropdowns();
      }
    },
    { passive: true }
  );
})();

/* RCC_STATIC_FIXED_HEADER_SYNC */
(() => {
  if (window.__RCC_JADE_HEADER_LOCK_INIT__) return;
  window.__RCC_JADE_HEADER_LOCK_INIT__ = true;

  let lastH = 0;
  let ro = null;
  let mo = null;

  const applyLock = (hdr) => {
    if (!hdr) return;
    hdr.classList.remove("header-hidden", "nav-hidden", "is-hidden", "hide-header");
    hdr.style.setProperty("position", "fixed", "important");
    hdr.style.setProperty("top", "0px", "important");
    hdr.style.setProperty("left", "0px", "important");
    hdr.style.setProperty("right", "0px", "important");
    hdr.style.setProperty("transform", "none", "important");
    hdr.style.setProperty("opacity", "1", "important");
    hdr.style.setProperty("visibility", "visible", "important");
    hdr.style.setProperty("background-color", "rgb(2, 20, 14)", "important");
    hdr.style.setProperty("z-index", "2147483000", "important");
    const h = Math.ceil(hdr.getBoundingClientRect().height);
    if (h > 30 && h !== lastH) {
      lastH = h;
      document.documentElement.style.setProperty("--rcc-header-h", `${h}px`);
    }
  };

  const initLock = () => {
    const hdr = document.querySelector("header, .site-header");
    if (!hdr) return;
    applyLock(hdr);

    if (!ro && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => applyLock(hdr));
      ro.observe(hdr);
    }
    if (!mo && typeof MutationObserver !== "undefined") {
      mo = new MutationObserver(() => {
        if (
          hdr.classList.contains("header-hidden") ||
          hdr.classList.contains("nav-hidden") ||
          hdr.classList.contains("is-hidden") ||
          hdr.classList.contains("hide-header")
        ) {
          applyLock(hdr);
        }
      });
      mo.observe(hdr, { attributes: true, attributeFilter: ["class"] });
    }
  };

  const teardown = () => {
    if (ro) { ro.disconnect(); ro = null; }
    if (mo) { mo.disconnect(); mo = null; }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initLock, { once: true });
  } else {
    initLock();
  }
  window.addEventListener("load", initLock, { once: true, passive: true });
  window.addEventListener("pagehide", teardown, { once: true });
})();
