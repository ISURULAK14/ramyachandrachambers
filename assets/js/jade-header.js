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
