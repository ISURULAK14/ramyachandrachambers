/* Keeps --rcc-header-h equal to the measured fixed-header height (CSP-safe, passive, no scroll handlers). */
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
})();


/* RCC_HEADER_FOOTER_CLICK_RECOVERY */
(() => {
  const bindClickable = () => {
    document.querySelectorAll('.rg-preloader, .preloader').forEach((el) => {
      el.style.pointerEvents = 'none';
      el.style.display = 'none';
    });

    const containers = document.querySelectorAll('header, footer');
    containers.forEach((container) => {
      if (container.dataset.rccClickBound === '1') return;
      container.dataset.rccClickBound = '1';
      container.addEventListener('click', (ev) => {
        const link = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
        if (link) {
          const rawHref = (link.getAttribute('href') || '').trim();
          if (!rawHref || rawHref === '#') return;
          if (rawHref.startsWith('#')) {
            const target = document.querySelector(rawHref);
            if (target) {
              ev.preventDefault();
              ev.stopImmediatePropagation();
              const hdr = document.querySelector('header');
              const offset = (hdr ? hdr.getBoundingClientRect().height : 78) + 12;
              window.scrollTo({ top: Math.max(0, target.getBoundingClientRect().top + window.scrollY - offset), behavior: 'smooth' });
            }
            return;
          }
          if (rawHref.startsWith('tel:') || rawHref.startsWith('mailto:')) {
            ev.stopImmediatePropagation();
            return;
          }
          ev.preventDefault();
          ev.stopImmediatePropagation();
          if (link.target === '_blank') {
            window.open(link.href, '_blank', 'noopener,noreferrer');
          } else {
            window.location.assign(link.href);
          }
          return;
        }
        const btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
        if (!btn) return;
        const navTarget = btn.getAttribute('data-href') || btn.getAttribute('data-url');
        if (navTarget) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          window.location.assign(navTarget);
        }
      }, true);
    });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindClickable, { once: true });
  } else {
    bindClickable();
  }
})();
