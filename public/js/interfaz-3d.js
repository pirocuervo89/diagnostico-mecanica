/* ==========================================================================
   interfaz-3d.js — efectos de la capa premium
   - Revelado progresivo de tarjetas al hacer scroll (IntersectionObserver).
   - Inclinación 3D siguiendo el puntero (solo ratón/trackpad).
   - Onda de luz al pulsar botones.
   Nada de bucles ni intervalos: todo son eventos y animaciones de una pasada.
   ========================================================================== */
(() => {
  'use strict';

  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------------------------------------------------------------- miniaturas
     Son contenido, no adorno: se montan también con movimiento reducido. */
  const miniaturas = [
    'chat', 'testigos', 'ficha', 'garaje', 'obd', 'dtc', 'tienda',
    'tutoriales', 'informe', 'sala', 'foro', 'planes', 'fiabilidad', 'centinela'
  ];
  document.querySelectorAll('.nx-tiles .nx-tile').forEach((tile, i) => {
    const nombre = miniaturas[i];
    if (!nombre) return;
    const img = document.createElement('img');
    img.className = 'i3d-tile-photo';
    img.src = `/img/mini/${nombre}.webp`;
    img.alt = '';
    img.width = 176;
    img.height = 110;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.setAttribute('aria-hidden', 'true');
    tile.classList.add('has-photo');
    tile.prepend(img);
  });

  /* Los accesos con foto del menú también lo cierran al elegir sección. */
  document.querySelectorAll('.i3d-menu-rail [data-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (typeof window.closeAppMenu === 'function') window.closeAppMenu();
      else document.getElementById('appMenu')?.setAttribute('hidden', '');
    });
  });

  if (reduce) {
    document.documentElement.classList.add('i3d-reduce');
    return;
  }

  document.documentElement.classList.add('i3d');

  /* ------------------------------------------------- cabecera al hacer scroll
     En móvil la barra fija tapaba las tarjetas al bajar. Se aparta con un
     transform y vuelve al subir; un solo frame por evento y listener pasivo. */
  const topbar = document.getElementById('topbar');
  const enMovil = window.matchMedia && window.matchMedia('(max-width: 900px), (pointer: coarse)');
  if (topbar && enMovil.matches) {
    let ultimo = window.scrollY;
    let frame = 0;
    const revisar = () => {
      frame = 0;
      const y = window.scrollY;
      const abierto = document.getElementById('menuBtn')?.getAttribute('aria-expanded') === 'true'
        || document.body.classList.contains('modal-open');
      const delta = y - ultimo;
      if (!abierto && y > 96 && delta > 6) document.body.classList.add('i3d-bajando');
      else if (delta < -6 || y <= 96) document.body.classList.remove('i3d-bajando');
      ultimo = y;
    };
    window.addEventListener('scroll', () => {
      if (!frame) frame = requestAnimationFrame(revisar);
    }, { passive: true });
  }

  /* ---------------------------------------------------------------- revelado */
  const tarjetas = [
    '.nx-tile', '.shop-card', '.tp-card', '.garage-card', '.forum-case-card',
    '.cap-card', '.product', '.lm-product', '.kpi', '.panel',
    '.nx-section-head', '.page-head', '.dg-step-card', '.contact-card'
  ].join(', ');

  const visibles = [...document.querySelectorAll(tarjetas)];
  const conReveal = [];
  visibles.forEach((el, i) => {
    el.classList.add('i3d-reveal');
    el.style.transitionDelay = `${Math.min(i % 6, 5) * 45}ms`;
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight * 0.92 && r.bottom > 0) el.classList.add('i3d-in');
    else conReveal.push(el);
  });

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entradas => {
      entradas.forEach(e => {
        if (!e.isIntersecting) return;
        e.target.classList.add('i3d-in');
        io.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -7% 0px', threshold: 0.05 });
    conReveal.forEach(el => io.observe(el));
  } else {
    conReveal.forEach(el => el.classList.add('i3d-in'));
  }

  /* ---------------------------------------------------------------- inclinación */
  const soloRaton = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (soloRaton) {
    let raf = 0;
    let actual = null;
    let px = 0;
    let py = 0;

    const soltar = el => {
      if (!el) return;
      el.style.removeProperty('--i3d-rx');
      el.style.removeProperty('--i3d-ry');
    };

    document.addEventListener('pointermove', ev => {
      const el = ev.target.closest ? ev.target.closest(tarjetas) : null;
      if (actual && actual !== el) { soltar(actual); actual = null; }
      if (!el) return;
      actual = el;
      const r = el.getBoundingClientRect();
      px = (ev.clientX - r.left) / Math.max(r.width, 1) - 0.5;
      py = (ev.clientY - r.top) / Math.max(r.height, 1) - 0.5;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!actual) return;
        actual.style.setProperty('--i3d-ry', (px * 9).toFixed(2) + 'deg');
        actual.style.setProperty('--i3d-rx', (-py * 9).toFixed(2) + 'deg');
      });
    }, { passive: true });

    document.addEventListener('pointerout', ev => {
      if (actual && !actual.contains(ev.relatedTarget)) { soltar(actual); actual = null; }
    }, { passive: true });

    window.addEventListener('blur', () => { soltar(actual); actual = null; }, { passive: true });
  }

  /* ---------------------------------------------------------------- onda al pulsar */
  const pulsables = [
    '.btn', '.nx-tile-btn', '.tabbar-btn', '#appMenuGrid button',
    '.nx-ruta-cta', '.shop-card-buy', '.shop-cat', '.nx-shop-cta'
  ].join(', ');

  document.addEventListener('pointerdown', ev => {
    const el = ev.target.closest ? ev.target.closest(pulsables) : null;
    if (!el || el.disabled) return;
    if (!el.classList.contains('i3d-host')) el.classList.add('i3d-host');
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 1.25;
    const onda = document.createElement('span');
    onda.className = 'i3d-ripple';
    onda.style.width = onda.style.height = `${size}px`;
    onda.style.left = `${ev.clientX - r.left - size / 2}px`;
    onda.style.top = `${ev.clientY - r.top - size / 2}px`;
    el.appendChild(onda);
    window.setTimeout(() => onda.remove(), 680);
  }, { passive: true });
})();
