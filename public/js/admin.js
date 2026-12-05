(() => {
  'use strict';

  const $ = selector => document.querySelector(selector);
  const state = { loaded: false, admin: false, metricsAt: 0, mayaBusy: false };
  let loadSeq = 0;
  const MAYA_KEY = 'dm_admin_maya_chat_v2';
  const MAYA_GREETING = 'Soy Maya. Puedo ayudarte con el proyecto, revisar el estado de la app, darte ideas de mejora o resolver dudas técnicas.';

  function esc(value = '') {
    return String(value).replace(/[&<>"']/g, char => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    }[char]));
  }

  function gateStatus(message = '', type = '') {
    const box = $('#adminGateStatus');
    if (!box) return;
    box.className = `form-status ${type}`.trim();
    box.textContent = message;
  }

  function setGateMode(mode) {
    const login = $('#adminLoginForm');
    const noAccess = $('#adminNoAccess');
    login?.classList.toggle('hidden', mode !== 'login');
    noAccess?.classList.toggle('hidden', mode !== 'no-access');
  }

  function fmtDate(value) {
    const date = new Date(value || '');
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('es-ES', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function money(cents, currency = 'eur') {
    try {
      return new Intl.NumberFormat('es-ES', {
        style: 'currency',
        currency: String(currency || 'eur').toUpperCase(),
        maximumFractionDigits: 2
      }).format((Number(cents) || 0) / 100);
    } catch {
      return `${((Number(cents) || 0) / 100).toFixed(2)} €`;
    }
  }

  function renderMetrics(data = {}) {
    const box = $('#adminBusiness');
    const source = $('#adminMetricsSource');
    if (!box) return;
    const sales = data.sales || {};
    const visits = data.visits || {};
    const count = Number(sales.count) || 0;
    const revenue = Number(sales.revenueCents) || 0;
    const visitTotal = Number(visits.total) || 0;
    const cards = [
      {
        key: 'sales',
        label: 'Productos vendidos',
        value: count,
        hint: count ? `${esc(sales.productName || 'Informe')} · ${count} pedido${count === 1 ? '' : 's'} pagado${count === 1 ? '' : 's'}` : 'Aún no hay pedidos pagados'
      },
      {
        key: 'revenue',
        label: 'Dinero generado',
        value: money(revenue, sales.currency),
        hint: revenue ? 'Ingresos confirmados en Stripe' : '0 € por ahora'
      },
      {
        key: 'visits',
        label: 'Visitas',
        value: visitTotal,
        hint: esc(visits.source === 'ga4'
          ? `${visits.users || 0} usuarios · ${visits.pageViews || 0} páginas vistas`
          : (visits.label || 'Contador local · 28 días'))
      }
    ];
    box.innerHTML = cards.map(card => `
      <div class="admin-business-card ${card.key}">
        <span>${esc(card.label)}</span>
        <b>${esc(card.value)}</b>
        <small>${card.hint}</small>
      </div>
    `).join('');
    if (source) {
      source.textContent = visits.source === 'ga4' ? 'GA4 · 28 días' : 'Local · 28 días';
      source.title = data.updatedAt ? `Actualizado ${fmtDate(data.updatedAt)}` : '';
    }
  }

  async function loadMetrics(force = false) {
    if (!state.admin) return;
    if (!force && Date.now() - state.metricsAt < 60_000) return;
    try {
      const data = await window.api('/api/admin/metrics');
      state.metricsAt = Date.now();
      renderMetrics(data);
    } catch (error) {
      const box = $('#adminBusiness');
      if (box) box.innerHTML = `<p class="admin-empty">${esc(error.message || 'No se pudieron cargar las métricas.')}</p>`;
    }
  }

  function render(data) {
    const wasAdmin = state.admin;
    state.admin = Boolean(data.admin);
    const gate = $('#adminGate');
    const panel = $('#adminPanel');
    const title = $('#adminGateTitle');
    const text = $('#adminGateText');

    if (data.admin) {
      gate?.classList.add('hidden');
      panel?.classList.remove('hidden');
      if ($('#adminWhoName')) $('#adminWhoName').textContent = data.user?.displayName || data.user?.username || 'Administrador';
      if ($('#adminWhoRole')) $('#adminWhoRole').textContent = data.user?.role || 'admin';
      // El panel se refresca cada 5 s: solo se rellena el usuario al entrar,
      // para no pisar lo que el administrador está escribiendo.
      if (!wasAdmin && $('#adminNewUser')) $('#adminNewUser').value = data.user?.username || '';
      $('#adminPasswordEnvNote')?.classList.toggle('hidden', !data.bootstrapConfigured);
      if (Date.now() - state.metricsAt > 60_000) loadMetrics();
      return;
    }

    state.metricsAt = 0;
    panel?.classList.add('hidden');
    gate?.classList.remove('hidden');

    if (data.user) {
      if (title) title.textContent = 'Esta cuenta no es administradora';
      if (text) text.textContent = 'Has iniciado sesión, pero este apartado está reservado a la cuenta administradora.';
      setGateMode('no-access');
      gateStatus('');
      return;
    }

    if (!data.admins) {
      if (title) title.textContent = 'No hay administrador configurado';
      if (text) text.textContent = 'El alta pública está cerrada. Define ADMIN_USERNAME y ADMIN_PASSWORD en Render y reinicia: la cuenta se crea automáticamente.';
      setGateMode('login');
      gateStatus(data.bootstrapConfigured
        ? 'Las credenciales del servidor están puestas; entra con ellas.'
        : 'No se puede crear un administrador desde esta pantalla.', 'error');
      return;
    }

    if (title) title.textContent = 'Entrar como administrador';
    if (text) text.textContent = 'Solo la cuenta administradora puede ver el negocio y hablar con Maya.';
    setGateMode('login');
    gateStatus('');
  }

  async function load(forceMetrics = false) {
    const seq = ++loadSeq;
    try {
      const data = await window.api('/api/admin/status');
      if (seq !== loadSeq) return;
      state.loaded = true;
      render(data);
      if (data.admin && forceMetrics) loadMetrics(true);
    } catch (error) {
      if (seq !== loadSeq) return;
      gateStatus(error.message || 'No se pudo consultar el acceso de administrador.', 'error');
    }
  }

  async function post(url, body) {
    return window.api(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
  }

  function onLogin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    gateStatus('Entrando...');
    if (button) button.disabled = true;
    post('/api/admin/login', {
      username: $('#adminLoginUser')?.value || '',
      password: $('#adminLoginPass')?.value || '',
      website: form.website?.value || ''
    }).then(() => {
      const pass = $('#adminLoginPass');
      if (pass) pass.value = '';
      gateStatus('Sesión iniciada.', 'ok');
      return load(true);
    }).catch(error => {
      gateStatus(error.message || 'No se pudo iniciar sesión.', 'error');
    }).finally(() => {
      if (button) button.disabled = false;
    });
  }

  function onLogout() {
    gateStatus('Saliendo...');
    post('/api/admin/logout', {}).then(() => {
      gateStatus('Sesión cerrada.');
      return load();
    }).catch(() => {
      // Aunque falle la red, la interfaz vuelve al acceso.
      return load();
    });
  }

  function passwordStatus(message = '', type = '') {
    const box = $('#adminPasswordStatus');
    if (!box) return;
    box.className = `form-status ${type}`.trim();
    box.textContent = message;
  }

  function onCredentialsSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const current = $('#adminCurrentPass')?.value || '';
    const username = String($('#adminNewUser')?.value || '').trim().toLowerCase();
    const next = $('#adminNewPass')?.value || '';
    const repeat = $('#adminNewPass2')?.value || '';
    if (!/^[a-z0-9]{3,24}$/.test(username)) {
      return passwordStatus('El usuario debe tener 3-24 letras minúsculas o números, sin espacios ni símbolos.', 'error');
    }
    if (next || repeat) {
      if (next.length < 3) {
        return passwordStatus('La nueva contraseña debe tener al menos 3 caracteres.', 'error');
      }
      if (next !== repeat) {
        return passwordStatus('Las dos contraseñas nuevas no coinciden.', 'error');
      }
      if (next === current) {
        return passwordStatus('La nueva contraseña debe ser distinta de la actual.', 'error');
      }
    }
    const button = form.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    passwordStatus('Guardando…');
    post('/api/admin/credentials', { currentPassword: current, username, newPassword: next }).then(result => {
      if ($('#adminCurrentPass')) $('#adminCurrentPass').value = '';
      if ($('#adminNewPass')) $('#adminNewPass').value = '';
      if ($('#adminNewPass2')) $('#adminNewPass2').value = '';
      if ($('#adminNewUser')) $('#adminNewUser').value = result?.user?.username || username;
      passwordStatus('Cambios guardados. Úsalos la próxima vez que entres.', 'ok');
      return load();
    }).catch(error => {
      passwordStatus(error.message || 'No se pudieron guardar los cambios.', 'error');
    }).finally(() => {
      if (button) button.disabled = false;
    });
  }

  function readMayaChat() {
    try {
      const parsed = JSON.parse(localStorage.getItem(MAYA_KEY) || '[]');
      if (Array.isArray(parsed) && parsed.length) return parsed.slice(-40);
    } catch { /* historial corrupto: se empieza de cero */ }
    return [{ role: 'assistant', text: MAYA_GREETING }];
  }

  let mayaChat = readMayaChat();

  function saveMayaChat() {
    try { localStorage.setItem(MAYA_KEY, JSON.stringify(mayaChat.slice(-40))); } catch { /* sin almacenamiento */ }
  }

  function renderMayaChat() {
    const box = $('#adminMayaChat');
    if (!box) return;
    box.innerHTML = mayaChat.map(message => {
      const who = message.role === 'user' ? 'Tú' : 'Maya';
      const className = message.role === 'user' ? 'user' : 'assistant';
      return `<div class="admin-maya-msg ${className}">
        <span>${who}</span>
        <p>${esc(message.text).replace(/\n/g, '<br>')}</p>
      </div>`;
    }).join('');
    box.scrollTop = box.scrollHeight;
  }

  function addMaya(role, text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    mayaChat.push({ role, text: clean });
    mayaChat = mayaChat.slice(-40);
    saveMayaChat();
    renderMayaChat();
  }

  function mayaStatus(message = '', type = '') {
    const box = $('#adminMayaStatus');
    if (!box) return;
    box.className = `form-status ${type}`.trim();
    box.textContent = message;
  }

  async function sendMaya(raw) {
    const text = String(raw || '').trim();
    if (!text || state.mayaBusy) return;
    const history = mayaChat.slice(-10).map(message => ({ role: message.role, text: message.text }));
    state.mayaBusy = true;
    addMaya('user', text);
    mayaStatus('Maya está pensando…');
    try {
      // Endpoint propio: Maya administradora habla del proyecto y del panel,
      // no reutiliza la Maya de diagnóstico de coches.
      const answer = await post('/api/admin/maya', { message: text, history });
      if (answer?.reply) addMaya('assistant', answer.reply);
      else mayaStatus('Maya no ha devuelto ninguna respuesta.', 'error');
      mayaStatus('');
    } catch (error) {
      mayaStatus(error.message || 'Maya no ha podido responder.', 'error');
    } finally {
      state.mayaBusy = false;
    }
  }

  function onMayaSubmit(event) {
    event.preventDefault();
    const input = $('#adminMayaInput');
    const text = String(input?.value || '').trim();
    if (!text) return;
    if (input) input.value = '';
    sendMaya(text);
  }

  function bind() {
    $('#adminLoginForm')?.addEventListener('submit', onLogin);
    $('#adminLogout')?.addEventListener('click', onLogout);
    $('#adminSwitchAccount')?.addEventListener('click', onLogout);
    $('#adminRefresh')?.addEventListener('click', () => load(true));
    $('#adminCredentialsForm')?.addEventListener('submit', onCredentialsSubmit);
    $('#adminMayaForm')?.addEventListener('submit', onMayaSubmit);
    $('#adminMayaClear')?.addEventListener('click', () => {
      mayaChat = [{ role: 'assistant', text: MAYA_GREETING }];
      saveMayaChat();
      renderMayaChat();
      mayaStatus('');
    });
    document.querySelectorAll('[data-maya-prompt]').forEach(button => {
      button.addEventListener('click', () => sendMaya(button.dataset.mayaPrompt || ''));
    });

    document.addEventListener('viewchange', event => {
      if (event.detail?.name === 'admin') load();
    });
  }

  bind();
  renderMayaChat();
  if (document.getElementById('view-admin')?.classList.contains('active')) load();
  window.addEventListener('load', () => {
    if (document.getElementById('view-admin')?.classList.contains('active')) load();
  });

  // Refresco suave mientras el panel está abierto: la orden y el progreso del
  // worker aparecen sin pulsar nada. Las métricas se refrescan como máximo una
  // vez por minuto para no castigar a GA4.
  setInterval(() => {
    if (!state.admin) return;
    if (document.visibilityState !== 'visible') return;
    if (!document.getElementById('view-admin')?.classList.contains('active')) return;
    load();
  }, 5000);
})();
