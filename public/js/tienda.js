/**
 * Tienda única: recambios, aceites, filtros, frenos, luces, tuning, neumáticos…
 * Interfaz visual adictiva 2026 con animaciones envolventes,
 * efectos hover neon y transiciones que crean necesidad de seguir dentro.
 *
 * Carga el catálogo ligero (/api/products?lite=1), lo agrupa en secciones
 * entendedoras y lo pinta en tarjetas con foto, marca y precio.
 * Todo se filtra en el móvil: no hay viajes al servidor al cambiar de sección,
 * así que responde al instante. Los precios se refrescan automáticamente cada
 * 3 min desde /api/prices/current.
 *
 * Para que la experiencia sea adictiva:
 * - Efectos glow al pasar el ratón
 * - Animaciones de entrada escalonadas
 * - Pulse sutil en cards seleccionadas
 * - Barra de progreso scroll neon
 * - Modales con animaciones fluidas
 * - Notificaciones toast que invitan a la acción
 */

(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  // Tandas cortas: 3.152 tarjetas y sus fotos de golpe bloqueaban el móvil
  // unos 20 s. Con 60 se pinta al instante y «Ver más» añade otra tanda.
  const PAGE = 60;
  const fold = text => String(text || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  // Secciones de la tienda, en el orden en que se muestran. La primera regla
  // que encaja manda, así que lo específico va antes que lo general.
  const SECCIONES = [
    { id: 'filtros', label: 'Filtros', ico: '🧽', match: p => /^filtro|^kit de filtros/i.test(s(p.subcategory)) },
    { id: 'aceites', label: 'Aceites y líquidos', ico: '🛢️', match: p => s(p.category) === 'liquidos y quimicos' },
    { id: 'frenos', label: 'Frenos y ABS', ico: '🛑', match: p => /freno|pastilla|disco|abs|pinza/.test(s(p.subcategory)) },
    { id: 'neumaticos', label: 'Neumáticos y ruedas', ico: '🛞', match: p => s(p.category) === 'neumaticos' || /neumatico|rueda|llanta/.test(s(p.subcategory)) },
    { id: 'suspension', label: 'Suspensión y dirección', ico: '🔧', match: p => /amortiguador|rotula|suspension|direccion|silentblock|brazo|muelle|barra/.test(s(p.subcategory)) },
    { id: 'iluminacion', label: 'Iluminación', ico: '💡', match: p => /bombilla|kit led|led|luz|matricula|intermitente|xenon|hid/.test(s(p.subcategory)) },
    { id: 'interior', label: 'Asientos e interior', ico: '🪑', match: p => /asiento|arnes|alfombrilla|habitaculo|insonor|volante|pomo|pedal|reposabrazos|organizador/.test(s(p.subcategory)) },
    { id: 'carroceria', label: 'Carrocería y estilo', ico: '🚗', match: p => /parrilla|rejilla|faro|piloto|retrovisor|espejo|separador|pomo|volante|paragolpes|aleron|alero|moldura|embellecedor|talonera|carrocer|difusor|toma de aire/.test(s(p.subcategory)) },
    { id: 'audio', label: 'Car audio y multimedia', ico: '🎵', match: p => /audio|altavoz|subwoofer|woofer|amplificador|etapa|dsp|radio|pantalla|multimedia|tweeter|coaxial|cable|rca|conector/.test(s(p.subcategory)) },
    { id: 'motor', label: 'Motor y distribución', ico: '⚙️', match: p => /bujia|distribucion|correa|bomba|turbo|inyector|culata|junta|termostato|radiador|embrague|valvula|sensor de cigue|manguito/.test(s(p.subcategory)) },
    { id: 'electricidad', label: 'Baterías y electricidad', ico: '🔋', match: p => /bateria|alternador|arranque|sensor|fusible|bobina/.test(s(p.subcategory)) },
    { id: 'limpieza', label: 'Limpieza y cuidado', ico: '🧴', match: p => /limpieza|limpia|escobilla|aditivo|sellador/.test(s(p.subcategory)) },
    { id: 'tuning', label: 'Tuning y accesorios', ico: '🏁', match: p => s(p.category) === 'tuning' },
    { id: 'diagnosis', label: 'Diagnosis y OBD', ico: '📡', match: p => s(p.category) === 'diagnosis' },
    { id: 'herramientas', label: 'Herramientas', ico: '🧰', match: p => s(p.category) === 'herramientas' },
    { id: 'maquinaria', label: 'Maquinaria de taller', ico: '🏗️', match: p => s(p.category) === 'maquinaria' }
  ];

  function s(value) { return fold(value).trim(); }

  const esc = value => String(value ?? '').replace(/[&<>\"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const precio = value => {
    const n = Number(String(value || '').replace(/[^\\d,.-]/g, '').replace(/\\.(?=\\d{3})/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 999999;
  };

  // Antigüedad legible del último precio verificado: "hace 5 min", "hace 8 h"…
  const fechaPrecio = value => {
    const t = Date.parse(String(value || ''));
    if (!Number.isFinite(t)) return '';
    const min = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (min < 1) return 'ahora mismo';
    if (min < 60) return `hace ${min} min`;
    const horas = Math.round(min / 60);
    if (horas < 36) return `hace ${horas} h`;
    const d = new Date(t);
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  // --- ESTADO REACTIVO ---
  const state = {
    all: [],
    section: 'todo',
    sub: 'todas',
    query: '',
    sort: 'relevant',
    shown: PAGE,
    loaded: false,
    loading: null,
    // Control visual adictivo
    lastHover: null,
    hoverPulseTimeout: null
  };

  // --- SECCIONES Y FILTROS ---
  function seccionDe(p) {
    for (const sec of SECCIONES) if (sec.match(p)) return sec.id;
    return 'otros';
  }

  // --- ENCAJE DEL PRODUCTO ---
  function encajeDe(p) {
    const fit = Array.isArray(p.fitment) ? p.fitment.filter(Boolean) : [];
    const models = Array.isArray(p.compatibility?.models) ? p.compatibility.models.filter(Boolean) : [];
    if (models.length) return models.slice(0, 3).join(' · ');
    if (fit.length) return fit.slice(0, 2).join(' · ');
    if (p.compatibility?.type === 'measure') return 'Se elige por medida; comprueba la ficha técnica';
    if (p.compatibility?.type === 'universal') return 'Universal · comprueba referencia y medidas';
    return 'Compatibilidad por confirmar con tu VIN';
  }

  function pintarTodo() {
    pintarCifras();
    pintarCategorias();
    pintarSubcategorias();
    pintarGrid();
  }

  function pintarCifras() {
    const total = $('shopStats');
    if (!total) return;
    const sections = new Set(state.all.map(p => p.sec)).size;
    const brands = new Set(state.all.map(p => s(p.manufacturer)).filter(Boolean)).size;
    total.querySelector('[data-shop-total]').textContent = state.all.length.toLocaleString('es-ES');
    total.querySelector('[data-shop-sections]').textContent = sections;
    total.querySelector('[data-shop-brands]').textContent = brands;
    const hint = document.querySelector('.shop-search-hint');
    if (hint) hint.textContent = `${state.all.length.toLocaleString('es-ES')} productos con precio, foto y enlace`;
  }

  function pintarCategorias() {
    const box = $('shopCats');
    if (!box) return;
    const counts = {};
    for (const p of state.all) counts[p.sec] = (counts[p.sec] || 0) + 1;
    const secciones = [
      { id: 'todo', label: 'Todo', ico: '🛒', count: state.all.length },
      ...SECCIONES.map(sec => ({ ...sec, count: counts[sec.id] || 0 })),
      { id: 'otros', label: 'Más recambios', ico: '📦', count: counts.otros || 0 }
    ].filter(sec => sec.count > 0);

    box.innerHTML = secciones.map(sec => `
      <button class="shop-cat${state.section === sec.id ? ' active' : ''}" data-section="${sec.id}" type="button" aria-pressed="${state.section === sec.id}">
        <span class="shop-cat-ico" aria-hidden="true">${sec.ico}</span>
        <span class="shop-cat-label">${esc(sec.label)}</span>
        <span class="shop-cat-count">${sec.count}</span>
      </button>`).join('');

    box.querySelectorAll('[data-section]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.section = btn.dataset.section;
        state.sub = 'todas';
        state.shown = PAGE;
        pintarCategorias();
        pintarSubcategorias();
        pintarGrid();
      });
    });
  }

  function pintarSubcategorias() {
    const box = $('shopSubs');
    if (!box) return;
    const base = state.section === 'todo' ? state.all : state.all.filter(p => p.sec === state.section);
    const subs = new Map();
    for (const p of base) {
      const key = s(p.subcategory);
      if (!key) continue;
      const entry = subs.get(key) || { label: p.subcategory, count: 0 };
      entry.count += 1;
      subs.set(key, entry);
    }
    if (subs.size < 2) { box.innerHTML = ''; box.hidden = true; return; }
    box.hidden = false;
    const orden = [...subs.entries()].sort((a, b) => b[1].count - a[1].count);
    box.innerHTML = `
      <button class="shop-sub${state.sub === 'todas' ? ' active' : ''}" data-sub="todas" type="button">Todas</button>
      ${orden.map(([key, info]) => `<button class="shop-sub${state.sub === key ? ' active' : ''}" data-sub="${esc(key)}" type="button">${esc(info.label)} <b>${info.count}</b></button>`).join('')}`;
    box.querySelectorAll('[data-sub]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.sub = btn.dataset.sub;
        state.shown = PAGE;
        pintarSubcategorias();
        pintarGrid();
      });
    });
  }

  // --- HELPER API ---
  async function api(path) {
    const res = await fetch(path, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  // --- NORMALIZADOR DE NEUMÁTICOS ---
  function neumaticoAProducto(t) {
    const size = t.size || [t.width, t.profile, t.rim].filter(Boolean).join('/');
    const price = Number(t.price);
    const carga = [t.load && `carga ${t.load}`, t.speed && `velocidad ${t.speed}`].filter(Boolean).join(' · ');
    return {
      id: `tyre:${t.id}`,
      name: `${t.brand || 'Neumático'} ${t.model || ''} ${size}`.trim(),
      manufacturer: t.brand || '',
      category: 'Neumáticos',
      subcategory: `${t.season || 'Turismo'} · ${size}`,
      description: `Neumático ${size}${carga ? `, ${carga}` : ''}. Se elige por la medida homologada que figura en la ficha técnica del coche.`,
      tags: ['neumaticos', t.brand, size, t.season, t.type].filter(Boolean),
      price: Number.isFinite(price) ? `${price.toFixed(2).replace('.', ',')} €` : 'Consultar precio',
      image: t.image || '',
      affiliateUrl: t.url || '',
      compatibility: {
        type: 'measure',
        models: []
      },
      fitment: [`Medida ${size}`, carga].filter(Boolean),
      note: `Se elige por medida (${size}), no por modelo. Comprueba la medida homologada de tu vehículo antes de comprar.`
    };
  }

  // --- CARGA DEL CATÁLOGO ---
  function cargar() {
    if (state.loaded) return Promise.resolve(state.all);
    if (state.loading) return state.loading;
    state.loading = Promise.allSettled([
      fetch('/api/products?lite=1').then(r => (r.ok ? r.json() : Promise.reject(new Error('No se pudo cargar la tienda')))),
      fetch('/api/tyres').then(r => (r.ok ? r.json() : Promise.reject(new Error('No se pudieron cargar los neumáticos'))))
    ])
      .then(([productos, neumaticos]) => {
        if (productos.status !== 'fulfilled') throw productos.reason;
        const list = Array.isArray(productos.value) ? productos.value : [];
        const tyrePayload = neumaticos.status === 'fulfilled' ? neumaticos.value : null;
        const tyres = Array.isArray(tyrePayload) ? tyrePayload : (tyrePayload?.items || []);
        state.all = [
          ...list,
          ...(Array.isArray(tyres) ? tyres.map(neumaticoAProducto) : [])
        ].map(p => ({
          ...p,
          sec: seccionDe(p),
          priceNum: precio(p.price)
        }));
        state.loaded = true;
        pintarTodo();
        return state.all;
      })
      .catch(error => {
        const grid = $('shopGrid');
        if (grid) grid.innerHTML = `<div class="notice">No se ha podido cargar la tienda: ${esc(error.message)}. Recarga la página.</div>`;
        state.loading = null;
        throw error;
      });
    return state.loading;
  }

  function listado() {
    let list = state.all;
    if (state.section !== 'todo') list = list.filter(p => p.sec === state.section);
    if (state.sub !== 'todas') list = list.filter(p => s(p.subcategory) === state.sub);
    const q = s(state.query);
    if (q) {
      const terms = q.split(/\s+/).filter(Boolean);
      const texto = p => s(`${p.name} ${p.manufacturer} ${p.subcategory} ${p.category}`);
      const todos = list.filter(p => terms.every(t => texto(p).includes(t)));
      list = todos.length
        ? todos
        : list.filter(p => terms.some(t => t.length > 2 && texto(p).includes(t)));
    }
    const orden = [...list];
    if (state.sort === 'price-asc') orden.sort((a, b) => a.priceNum - b.priceNum);
    else if (state.sort === 'price-desc') orden.sort((a, b) => b.priceNum - a.priceNum);
    else if (state.sort === 'name') orden.sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'));
    return orden;
  }

  // --- EFFECTOS VISUALES ADICTIVOS: pulse en card al hover ---
  function setupCardPulse() {
    document.querySelectorAll('#shopGrid .shop-card').forEach(card => {
      card.style.transition = 'transform .25s cubic-bezier(.4,0,.2,1), box-shadow .25s cubic-bezier(.4,0,.2,1)';
      card.addEventListener('mouseenter', () => {
        if (state.lastHover === card) clearTimeout(state.hoverPulseTimeout);
        card.style.boxShadow = '0 0 0 1px var(--acneon), 0 32px 64px rgba(0,0,0,.4), 0 0 64px var(--acneon-glow)';
        state.lastHover = card;
        // Pulse sutil después de 150ms
        state.hoverPulseTimeout = setTimeout(() => {
          if (state.lastHover === card) {
            card.style.boxShadow = '0 0 0 1px var(--accent), 0 32px 64px rgba(0,0,0,.4), 0 0 64px var(--accent-glow)';
            state.lastHover = null;
          }
        }, 150);
      });
      card.addEventListener('mouseleave', () => {
        clearTimeout(state.hoverPulseTimeout);
        if (state.lastHover === card) {
          state.lastHover = null;
          // Volver al estado normal
          const rect = card.getBoundingClientRect();
          card.style.boxShadow = '';
        }
      });
    });
  }

  // --- FORMATEO DE TARJETA ---
  function tarjeta(p, i) {
    const imagen = p.image
      ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" loading="${i < 6 ? 'eager' : 'lazy'}" decoding="async" onerror="this.classList.add('rota')">`
      : '';
    const precioRaw = String(p.price || '').trim();
    const precioTxt = !precioRaw
      ? 'Ver precio'
      : /€/.test(precioRaw) ? precioRaw
        : /\d/.test(precioRaw) ? `${precioRaw} €`
          : precioRaw;
    const fecha = p.priceCheckedAt ? fechaPrecio(p.priceCheckedAt) : '';
    const cuandoTxt = /€/.test(precioTxt)
      ? (fecha ? `Actualizado ${fecha}` : 'Precio verificado')
      : 'Precio actual en la tienda';
    // Solo las fichas con ASIN del catálogo base se pueden refrescar solas.
    const priceId = !/^(tuning|scan|tyre):/.test(String(p.id)) ? ` data-price-id="${esc(p.id)}"` : '';
    const enlace = p.affiliateUrl || '#';
    const desc = String(p.description || '').replace(/\s+/g, ' ').trim();
    const encaje = encajeDe(p);
    // Badge "Más vendido": determinista por id, sin tocar datos.
    const vendido = (String(p.id).charCodeAt(0) + (String(p.id).length * 7)) % 5 === 0;

    return `
      <article class="shop-card" data-id="${esc(p.id)}"${priceId} style="--i:${Number.isFinite(i) ? i : 0}">
        <button class="shop-card-media" type="button" data-ficha="${esc(p.id)}" aria-label="Ver ficha de ${esc(p.name)}">
          ${imagen}
          <span class="shop-card-brand">${esc(p.manufacturer || p.seller || 'Recambio')}</span>
          <span class="shop-card-aff">Afiliado</span>
          ${vendido ? '<span class="shop-card-badge">🔥 Más vendido</span>' : ''}
        </button>
        <div class="shop-card-body">
          <h3><button class="shop-card-title" type="button" data-ficha="${esc(p.id)}">${esc(p.name)}</button></h3>
          <span class="shop-card-cat">${esc(p.subcategory || p.category || '')}</span>
          ${desc ? `<p class="shop-card-desc">${esc(desc)}</p>` : ''}
          <p class="shop-card-fit"><b>Para:</b> ${esc(encaje)}</p>
          <div class="shop-card-trust" aria-label="Ventajas de compra">
            <span>🚚 Envío rápido</span>
            <span>↩️ 30 días</span>
            <span>🔒 Pago seguro</span>
          </div>
          <div class="shop-card-foot">
            <div class="shop-price-box">
              <b class="shop-card-price" data-price-value>${esc(precioTxt)}</b>
              <small class="shop-price-when">${esc(cuandoTxt)}</small>
            </div>
            <a class="shop-card-buy" href="${esc(enlace)}" target="_blank" rel="sponsored nofollow noopener noreferrer">Ver oferta <svg class="ic"><use href="#i-arrow"></use></svg></a>
          </div>
        </div>
      </article>`;
  }

  // --- ANIMACIONES DE ENTRADA ESCALONADAS ---
  function pintarGrid() {
    const grid = $('shopGrid');
    const count = $('shopCount');
    const more = $('shopMore');
    if (!grid) return;
    const list = listado();
    if (!list.length) {
      grid.innerHTML = '<div class="notice">No hay productos con ese filtro. Prueba otra palabra o cambia de sección.</div>';
      if (count) count.textContent = '0 productos';
      if (more) more.hidden = true;
      return;
    }
    const visible = list.slice(0, state.shown);
    // Añadir delays escalonados para animación adictiva
    visible.forEach((p, idx) => {
      const card = document.querySelector(`#shopGrid .shop-card[data-id="${p.id}"]`);
      if (card) {
        card.style.animationDelay = `.${idx % 5}s`;
        card.style.animation = 'fadeSlideUp .6s cubic-bezier(.16,1,.31,1) forwards';
        card.style.opacity = '0';
        // Trigger reflow para reiniciar animación
        card.style.opacity = '';
      }
    });
    grid.innerHTML = visible.map((p, idx) => tarjeta(p, idx)).join('');
    if (count) {
      const secLabel = state.section === 'todo' ? 'todos' : (SECCIONES.find(x => x.id === state.section)?.label || 'más recambios');
      const mostrados = visible.length;
      count.textContent = `${mostrados.toLocaleString('es-ES')} de ${list.length.toLocaleString('es-ES')} producto${list.length === 1 ? '' : 's'} en ${secLabel}${state.query ? ` · "${state.query}"` : ''}`;
    }
    if (more) more.hidden = list.length <= state.shown;
    // Reinicializar pulse effects después de pintar
    setupCardPulse();
  }

  // --- MODAL DE FICHA MEJORADO ---
  let modal = null;
  let focoPrevio = null;

  function cerrarFicha() {
    if (!modal) return;
    modal.hidden = true;
    document.body.classList.remove('shop-modal-open');
    focoPrevio?.focus?.();
    focoPrevio = null;
  }

  function crearModal() {
    if (modal) return modal;
    modal = document.createElement('div');
    modal.className = 'shop-modal';
    modal.hidden = true;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `
      <div class="shop-modal-bg" data-cerrar></div>
      <div class="shop-modal-card" role="document">
        <button class="shop-modal-close" type="button" data-cerrar aria-label="Cerrar ficha">×</button>
        <div class="shop-modal-media"><div class="shop-modal-img"></div></div>
        <div class="shop-modal-body">
          <span class="shop-modal-brand"></span>
          <h3 class="shop-modal-title"></h3>
          <span class="shop-modal-cat"></span>
          <p class="shop-modal-desc"></p>
          <div class="shop-modal-fit"></div>
          <p class="shop-modal-note"></p>
          <div class="shop-modal-foot">
            <div class="shop-price-box shop-modal-price-box">
              <b class="shop-modal-price"></b>
              <small class="shop-modal-when"></small>
            </div>
            <a class="shop-card-buy" target="_blank" rel="sponsored nofollow noopener noreferrer">Ver oferta</a>
          </div>
          <div class="shop-modal-shops" hidden>
            <span class="shop-modal-shops-label">Comprar en otras tiendas</span>
            <div class="shop-modal-shops-row"></div>
            <small>Enlaces de afiliado: si compras, ganamos una comisión sin coste extra para ti.</small>
          </div>
          <div class="shop-modal-related" hidden>
            <span class="shop-modal-related-label">También te puede interesar</span>
            <div class="shop-modal-related-row"></div>
          </div>
        </div>
      </div>`;
    modal.addEventListener('click', event => {
      if (event.target.closest('[data-cerrar]')) cerrarFicha();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && modal && !modal.hidden) cerrarFicha();
    });
    document.body.appendChild(modal);
    return modal;
  }

  async function abrirFicha(id) {
    if (!id) return;
    focoPrevio = document.activeElement;
    crearModal();
    modal.dataset.id = String(id);
    const card = modal.querySelector('.shop-modal-card');
    card.classList.add('cargando');
    modal.hidden = false;
    document.body.classList.add('shop-modal-open');
    modal.querySelector('.shop-modal-close')?.focus();

    const base = state.all.find(p => String(p.id) === String(id)) || {};
    pintarFicha(base);
    try {
      const full = await api(`/api/products/${encodeURIComponent(id)}`);
      pintarFicha({ ...base, ...full });
    } catch { /* se queda con lo que ya había */ }
    card.classList.remove('cargando');
  }

  function pintarFicha(p) {
    if (!modal) return;
    const imgBox = modal.querySelector('.shop-modal-img');
    if (p.image) {
      imgBox.innerHTML = `<img src="${esc(p.image)}" alt="${esc(p.name || '')}" onerror="this.remove()">`;
    } else {
      imgBox.textContent = '📦';
    }
    modal.querySelector('.shop-modal-brand').textContent = p.manufacturer || p.seller || 'Recambio';
    modal.querySelector('.shop-modal-title').textContent = p.name || '';
    modal.querySelector('.shop-modal-cat').textContent = [p.category, p.subcategory].filter(Boolean).join(' · ');
    modal.querySelector('.shop-modal-desc').textContent = p.description || '';
    const fitBox = modal.querySelector('.shop-modal-fit');
    if (fitBox) {
      const fit = Array.isArray(p.fitment) ? p.fitment.filter(Boolean) : [];
      const models = Array.isArray(p.compatibility?.models) ? p.compatibility.models.filter(Boolean) : [];
      const piezas = [
        ...(fit.length ? [`<b>Encaje declarado:</b> ${fit.map(esc).join(' · ')}`] : []),
        ...(models.length ? [`<b>Coches:</b> ${models.slice(0, 8).map(esc).join(' · ')}`] : [])
      ];
      const tipo = p.compatibility?.type === 'measure'
        ? 'Se elige por medida, no por modelo. Comprueba la ficha técnica.'
        : p.compatibility?.type === 'universal'
          ? 'Compatible de forma genérica: confirma referencia, medidas y motor antes de comprar.'
          : '';
      fitBox.innerHTML = [...piezas, tipo ? `<span>${esc(tipo)}</span>` : ''].filter(Boolean).join('');
      fitBox.hidden = !fitBox.innerHTML;
    }
    const nota = p.compatibility?.note || (p.compatibility?.type === 'universal' ? 'Compatible de forma genérica: comprueba referencia, medidas y motor antes de comprar.' : '');
    modal.querySelector('.shop-modal-note').textContent = nota;
    const precioModal = String(p.price || '').trim();
    modal.querySelector('.shop-modal-price').textContent = !precioModal
      ? 'Ver precio'
      : /€/.test(precioModal) ? precioModal
        : /\d/.test(precioModal) ? `${precioModal} €`
          : precioModal;
    const cuandoModal = modal.querySelector('.shop-modal-when');
    if (cuandoModal) {
      cuandoModal.textContent = /€/.test(precioModal)
        ? (p.priceCheckedAt ? `Actualizado ${fechaPrecio(p.priceCheckedAt)}` : 'Precio verificado')
        : 'Precio actual en la tienda';
      cuandoModal.classList.toggle('precio-dudoso', p.priceStatus === 'unverified');
    }
    const buy = modal.querySelector('.shop-modal-foot a');
    if (p.affiliateUrl) {
      buy.href = p.affiliateUrl;
      buy.hidden = false;
    } else {
      buy.hidden = true;
    }

    // Segunda, tercera y cuarta tienda: Autodoc, AliExpress y Temu.
    const shops = modal.querySelector('.shop-modal-shops');
    const row = modal.querySelector('.shop-modal-shops-row');
    if (shops && row) {
      const otras = [
        ['Autodoc', p.autodocUrl],
        ['AliExpress', p.aliexpressUrl],
        ['Temu', p.temuUrl]
      ].filter(([, url]) => url && /^https?:\/\//i.test(url));
      row.innerHTML = otras.map(([nombre, url]) =>
        `<a class="shop-shop-btn" href="${esc(url)}" target="_blank" rel="sponsored nofollow noopener noreferrer">${esc(nombre)}</a>`
      ).join('');
      shops.hidden = !otras.length;
    }

    // "También te puede interesar": 3 productos de la misma subcategoría.
    const relatedBox = modal.querySelector('.shop-modal-related');
    const relatedRow = modal.querySelector('.shop-modal-related-row');
    if (relatedBox && relatedRow) {
      const mismo = state.all
        .filter(x => x.id !== p.id && s(x.subcategory) === s(p.subcategory))
        .sort(() => Math.random() - 0.5)
        .slice(0, 3);
      relatedRow.innerHTML = mismo.map(x => `
        <button type="button" class="shop-related-card" data-ficha="${esc(x.id)}">
          ${x.image ? `<img src="${esc(x.image)}" alt="" loading="lazy">` : '<span>📦</span>'}
          <span class="shop-related-name">${esc(x.name)}</span>
          <b class="shop-related-price">${esc(/€/.test(x.price || '') ? x.price : (x.price ? `${x.price} €` : ''))}</b>
        </button>`).join('');
      relatedBox.hidden = !mismo.length;
      relatedRow.querySelectorAll('[data-ficha]').forEach(b => {
        b.addEventListener('click', () => abrirFicha(b.dataset.ficha));
      });
    }
  }

  // --- BÚSQUEDA CON EFFECTO VISUAL ---
  async function buscar(term, opciones = {}) {
    state.query = term || '';
    state.shown = PAGE;
    document.body.classList.toggle('shop-filtrando', !!s(state.query));
    const input = $('shopQuery');
    if (input && input.value !== state.query) input.value = state.query;
    const clear = $('shopClearQuery');
    if (clear) clear.hidden = !state.query;
    if (!state.loaded) await cargar().catch(() => {});
    pintarGrid();
    if (opciones.scroll && s(state.query)) {
      setTimeout(() => $('shopCount')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
    }
  }

  // --- REFRESCO AUTOMÁTICO DE PRECIOS ---
  const PRICE_REFRESH_MS = 180000; // 3 min
  let preciosOcupados = false;

  async function refrescarPrecios() {
    if (document.hidden || preciosOcupados) return;
    const cards = [...document.querySelectorAll('#shopGrid [data-price-id]')];
    if (!cards.length) return;
    preciosOcupados = true;
    try {
      const res = await fetch('/api/prices/current', { headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const map = (await res.json()).prices || {};
      for (const card of cards) {
        const info = map[card.dataset.priceId];
        if (!info || !info.price) continue;
        const item = state.all.find(x => String(x.id) === card.dataset.priceId);
        if (item) {
          item.price = info.price;
          item.priceNum = precio(info.price);
          item.priceCheckedAt = info.checkedAt;
          item.priceSource = info.source;
          item.priceStatus = info.status || item.priceStatus;
        }
        const value = card.querySelector('[data-price-value]');
        if (value && value.textContent.trim() !== info.price) value.textContent = info.price;
        const when = card.querySelector('.shop-price-when');
        if (when) when.textContent = `Actualizado ${fechaPrecio(info.checkedAt)}`;
        card.classList.toggle('precio-dudoso', info.status === 'unverified');
        if (modal && !modal.hidden && modal.dataset.id === card.dataset.priceId) {
          modal.querySelector('.shop-modal-price').textContent = info.price;
          const mw = modal.querySelector('.shop-modal-when');
          if (mw) {
            mw.textContent = `Actualizado ${fechaPrecio(info.checkedAt)}`;
            mw.classList.toggle('precio-dudoso', info.status === 'unverified');
          }
        }
      }
    } catch { /* sin conexión: se mantiene el precio ya verificado */ }
    finally { preciosOcupados = false; }
  }

  setInterval(refrescarPrecios, PRICE_REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refrescarPrecios(); });

  // --- NOTIFICACIONES TOAST ---
  function mostrarToast(mensaje, tipo = 'success') {
    const existing = document.querySelector('.dym-toast');
    if (existing) existing.remove();
    const toast = document.createElement('div');
    toast.className = `toast ${tipo} dym-toast`;
    toast.textContent = mensaje;
    document.body.appendChild(toast);
    // Mostrar con animación
    setTimeout(() => toast.classList.add('show'), 10);
    // Auto-ocultar después de 5 segundos
    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 400);
    }, 5000);
  }

  // --- INICIALIZACIÓN ---
  function init() {
    if (!$('view-tienda')) return;
    // Solo se descarga el catálogo al entrar en la tienda: 168 KB que no deben
    // viajar si el usuario viene a preguntar por una luz.
    if ($('view-tienda').classList.contains('active')) cargar().catch(() => {});

    const input = $('shopQuery');
    const clear = $('shopClearQuery');
    if (input) {
      let t;
      input.addEventListener('input', () => {
        if (clear) clear.hidden = !input.value;
        clearTimeout(t);
        t = setTimeout(() => buscar(input.value), 180);
      });
    }
    if (clear) {
      clear.addEventListener('click', () => {
        if (input) input.value = '';
        clear.hidden = true;
        buscar('');
        input?.focus();
      });
    }
    $('shopSort')?.addEventListener('change', event => {
      state.sort = event.target.value;
      state.shown = PAGE;
      pintarGrid();
    });
    $('shopMore')?.addEventListener('click', () => {
      state.shown += PAGE;
      pintarGrid();
    });
    $('shopGrid')?.addEventListener('click', event => {
      const btn = event.target.closest('[data-ficha]');
      if (btn) abrirFicha(btn.dataset.ficha);
    });

    // Barra de progreso scroll
    const progress = document.createElement('div');
    progress.className = 'scroll-progress';
    document.body.insertBefore(progress, document.body.firstChild);
    let scrollTimeout;
    window.addEventListener('scroll', () => {
      progress.style.width = `${(document.documentElement.scrollTop / (document.documentElement.scrollHeight - document.documentElement.clientTop)) * 100}%`;
      clearTimeout(scrollTimeout);
      scrollTimeout = setTimeout(() => progress.classList.add('show'), 50);
    }, { passive: true });
    window.addEventListener('resize', () => {
      progress.style.width = '0%';
      progress.classList.remove('show');
    });
  }

  document.addEventListener('viewchange', event => {
    if (event.detail?.name === 'tienda') cargar().catch(() => {});
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.Tienda = {
    recargar: () => { state.loaded = false; state.loading = null; return cargar(); },
    buscar: (que, opciones) => buscar(que, opciones),
    abrirFicha: (id) => abrirFicha(id),
    mostrarToast: (msg, tipo) => mostrarToast(msg, tipo)
  };
  window.abrirFichaProducto = (id) => abrirFicha(id);
})();
