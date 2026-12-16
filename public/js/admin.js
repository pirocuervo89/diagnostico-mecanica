(() => {
  'use strict';

  const $ = selector => document.querySelector(selector);
  const state = { loaded: false, admin: false, metricsAt: 0, tasksAt: 0, accountingAt: 0, metrics: null, accounting: null, mayaBusy: false, codeStatus: null, codeFiles: [], codeProposal: null, codeBusy: false };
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

  function listRows(items, render, empty) {
    if (!items || !items.length) return `<p class="admin-empty">${esc(empty)}</p>`;
    return items.map(render).join('');
  }

  function renderMetrics(data = {}) {
    state.metrics = data;
    const box = $('#adminBusiness');
    const source = $('#adminMetricsSource');
    if (!box) return;
    const sales = data.sales || {};
    const visits = data.visits || {};
    const health = data.health || {};
    const count = Number(sales.count) || 0;
    const revenue = Number(sales.revenueCents) || 0;
    const cards = [
      {
        key: 'sales',
        label: 'Compras reales',
        value: count,
        hint: count ? `${sales.productName || 'Informe'} · ${count} pagada${count === 1 ? '' : 's'}` : 'Aún no hay compras pagadas'
      },
      {
        key: 'revenue',
        label: 'Dinero generado',
        value: money(revenue, sales.currency),
        hint: revenue ? 'Ingresos confirmados en Stripe' : '0 € por ahora'
      },
      {
        key: 'visits',
        label: 'Visitas hoy',
        value: Number(visits.today) || 0,
        hint: `${Number(visits.last7) || 0} en los últimos 7 días`
      },
      {
        key: 'unique',
        label: 'Visitantes únicos',
        value: Number(visits.unique) || 0,
        hint: 'Últimos 28 días · sin contar al admin'
      }
    ];
    box.innerHTML = cards.map(card => `
      <div class="admin-business-card ${card.key}">
        <span>${esc(card.label)}</span>
        <b>${esc(card.value)}</b>
        <small>${esc(card.hint)}</small>
      </div>
    `).join('');
    if (source) {
      source.textContent = data.ga4 ? 'Local + GA4' : 'Local · 28 días';
      source.title = data.updatedAt ? `Actualizado ${fmtDate(data.updatedAt)}` : '';
    }
    renderOrders(sales);
    renderVisits(visits);
    renderHealth(health);
  }

  function renderOrders(sales = {}) {
    const box = $('#adminRecentOrders');
    const tag = $('#adminOrdersCount');
    if (tag) tag.textContent = `${Number(sales.count) || 0} pagadas`;
    if (!box) return;
    const items = Array.isArray(sales.recent) ? sales.recent : [];
    box.innerHTML = listRows(items, order => `
      <div class="admin-row">
        <div class="admin-row-main">
          <b>${esc(order.product || 'Informe')}</b>
          <small>${esc(fmtDate(order.paidAt))} · ${esc(order.email || 'sin email')} · ${esc(String(order.id || '').slice(-10))}</small>
        </div>
        <span class="admin-amount">${money(order.amount, order.currency || sales.currency)}</span>
      </div>
    `, 'Todavía no hay compras pagadas.');
  }

  function renderVisits(visits = {}) {
    const cards = $('#adminVisitCards');
    if (cards) {
      const data = [
        { key: 'today', label: 'Hoy', value: Number(visits.today) || 0, hint: 'Páginas y secciones' },
        { key: 'week', label: 'Últimos 7 días', value: Number(visits.last7) || 0, hint: 'Sin contar al admin' },
        { key: 'unique', label: 'Únicos 28 días', value: Number(visits.unique) || 0, hint: 'Visitantes distintos' },
        { key: 'total', label: 'Páginas vistas', value: Number(visits.total) || 0, hint: 'Cargas reales de la app' }
      ];
      cards.innerHTML = data.map(card => `
        <div class="admin-business-card ${card.key}">
          <span>${esc(card.label)}</span>
          <b>${esc(card.value)}</b>
          <small>${esc(card.hint)}</small>
        </div>
      `).join('');
    }
    const sections = $('#adminTopSections');
    if (sections) {
      const items = Array.isArray(visits.topSections) ? visits.topSections : [];
      const max = Math.max(1, ...items.map(item => Number(item.count) || 0));
      sections.innerHTML = listRows(items, item => `
        <div class="admin-bar-row">
          <span>${esc(String(item.name || '').replace(/^#/, ''))}</span>
          <b>${Number(item.count) || 0}</b>
          <i style="width:${Math.round(((Number(item.count) || 0) / max) * 100)}%"></i>
        </div>
      `, 'Aún no hay secciones registradas.');
    }
    const recent = $('#adminRecentVisits');
    if (recent) {
      const items = Array.isArray(visits.recent) ? visits.recent : [];
      recent.innerHTML = listRows(items, item => `
        <div class="admin-row">
          <div class="admin-row-main">
            <b>${esc(String(item.path || '/').replace(/^#/, 'Sección: '))}</b>
            <small>${esc(item.user || 'Anónimo')} · ${esc(item.device || '—')} · ${esc(item.browser || '—')}${item.referrer ? ` · desde ${esc(item.referrer)}` : ''}</small>
          </div>
          <span class="admin-when">${esc(fmtDate(item.at))}</span>
        </div>
      `, 'Aún no hay visitas registradas.');
    }
  }

  function renderHealth(health = {}) {
    const box = $('#adminHealthList');
    const tag = $('#adminHealthCount');
    if (tag) tag.textContent = `${Number(health.total) || 0} · 24 h`;
    if (!box) return;
    const items = Array.isArray(health.recent) ? health.recent : [];
    box.innerHTML = listRows(items, item => `
      <div class="admin-row admin-error">
        <div class="admin-row-main">
          <b>${esc(item.kind || 'error')} · ${esc(item.message || '')}</b>
          <small>${esc(fmtDate(item.at))}${item.path ? ` · ${esc(item.path)}` : ''}</small>
        </div>
      </div>
    `, 'Sin errores registrados en las últimas 24 horas.');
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

  function renderAccounting(data = {}) {
    state.accounting = data;
    const summary = data.summary || {};
    const cards = $('#adminAccountingCards');
    if (cards) {
      const items = [
        { key: 'gross', label: 'Total cobrado', value: money(summary.grossCents, data.currency), hint: `${Number(summary.paidCount) || 0} pedidos pagados` },
        { key: 'fee', label: 'Comisión Stripe', value: money(summary.feeCents, data.currency), hint: summary.feesPending ? `Pendiente en ${summary.feesPending} pedido(s)` : 'Datos reales de Stripe' },
        { key: 'net', label: 'Neto cobrado', value: money(summary.netCents, data.currency), hint: 'Después de comisiones' },
        { key: 'ticket', label: 'Ticket medio', value: money(summary.avgCents, data.currency), hint: `${Number(summary.pendingCount) || 0} pedidos sin pagar` }
      ];
      cards.innerHTML = items.map(card => `
        <div class="admin-business-card ${card.key}">
          <span>${esc(card.label)}</span>
          <b>${esc(card.value)}</b>
          <small>${esc(card.hint)}</small>
        </div>
      `).join('');
    }

    const months = $('#adminAccountingMonths');
    if (months) {
      const rows = Array.isArray(data.byMonth) ? data.byMonth : [];
      months.innerHTML = listRows(rows, row => `
        <div class="admin-row">
          <div class="admin-row-main">
            <b>${esc(row.month)}</b>
            <small>${Number(row.count) || 0} ventas${row.feesPending ? ` · ${row.feesPending} sin comisión` : ''}</small>
          </div>
          <span class="admin-amount">${money(row.grossCents, data.currency)}</span>
        </div>
      `, 'Sin ventas todavía.');
    }

    const methods = $('#adminAccountingMethods');
    if (methods) {
      const rows = Array.isArray(data.byMethod) ? data.byMethod : [];
      methods.innerHTML = listRows(rows, row => `
        <div class="admin-row">
          <div class="admin-row-main"><b>${esc(row.name)}</b><small>${Number(row.count) || 0} pagos</small></div>
          <span class="admin-amount">${money(row.grossCents, data.currency)}</span>
        </div>
      `, 'Sin pagos todavía.');
    }

    const body = $('#adminAccountingBody');
    if (body) {
      const rows = Array.isArray(data.orders) ? data.orders : [];
      body.innerHTML = rows.length ? rows.map(order => `
        <tr>
          <td>${esc(fmtDate(order.paidAt))}</td>
          <td>${esc(order.product)}</td>
          <td class="num">${money(order.amount, order.currency)}</td>
          <td class="num">${order.feeCents === null ? '—' : money(order.feeCents, order.currency)}</td>
          <td class="num">${order.netCents === null ? '—' : money(order.netCents, order.currency)}</td>
          <td>${esc(order.method || '—')}</td>
          <td>${esc(order.email || '—')}</td>
          <td>${order.receiptUrl ? `<a href="${esc(order.receiptUrl)}" target="_blank" rel="noopener">Recibo</a>` : '—'}</td>
        </tr>
      `).join('') : '<tr><td colspan="8">Sin pedidos pagados todavía.</td></tr>';
    }
    const count = $('#adminAccountingCount');
    if (count) count.textContent = `${Number(summary.paidCount) || 0} pagados`;
  }

  async function loadAccounting(force = false) {
    if (!state.admin) return;
    if (!force && Date.now() - state.accountingAt < 60_000) return;
    try {
      const data = await window.api('/api/admin/accounting');
      state.accountingAt = Date.now();
      renderAccounting(data);
    } catch (error) {
      const box = $('#adminAccountingCards');
      if (box) box.innerHTML = `<p class="admin-empty">${esc(error.message || 'No se pudo cargar la contabilidad.')}</p>`;
    }
  }

  async function syncAccounting() {
    const button = $('#adminAccountingSync');
    const box = $('#adminAccountingStatus');
    if (button) button.disabled = true;
    if (box) { box.className = 'form-status'; box.textContent = 'Sincronizando con Stripe…'; }
    try {
      const result = await post('/api/admin/accounting/sync', {});
      if (box) {
        box.className = 'form-status ok';
        box.textContent = result.pending
          ? `Sincronizados ${result.updated || 0}. Quedan ${result.pending} pendientes.`
          : 'Contabilidad sincronizada con Stripe.';
      }
      await loadAccounting(true);
    } catch (error) {
      if (box) { box.className = 'form-status error'; box.textContent = error.message || 'No se pudo sincronizar con Stripe.'; }
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function loadTasks(force = false) {
    if (!state.admin) return;
    if (!force && Date.now() - state.tasksAt < 30_000) return;
    try {
      const data = await window.api('/api/admin/tasks');
      state.tasksAt = Date.now();
      renderTasks(data.items || []);
    } catch (error) {
      const box = $('#adminTaskList');
      if (box) box.innerHTML = `<p class="admin-empty">${esc(error.message || 'No se pudieron cargar los encargos.')}</p>`;
    }
  }

  function renderTasks(items) {
    const box = $('#adminTaskList');
    if (!box) return;
    if (!items.length) {
      box.innerHTML = '<p class="admin-empty">Sin encargos todavía.</p>';
      return;
    }
    box.innerHTML = items.map(task => `
      <div class="admin-task ${esc(task.status)}">
        <div class="admin-task-copy">
          <b>#${Number(task.id)} · ${esc(task.instruction)}</b>
          <small>${esc(fmtDate(task.createdAt))} · ${esc(task.status)}</small>
        </div>
        <div class="admin-task-actions">
          ${task.status !== 'hecho' ? `<button class="btn ghost sm" type="button" data-task-done="${Number(task.id)}">Hecho</button>` : ''}
          ${task.status !== 'descartado' ? `<button class="btn ghost sm" type="button" data-task-discard="${Number(task.id)}">Descartar</button>` : ''}
        </div>
      </div>
    `).join('');
    box.querySelectorAll('[data-task-done]').forEach(button => button.addEventListener('click', () => setTask(button.dataset.taskDone, 'hecho')));
    box.querySelectorAll('[data-task-discard]').forEach(button => button.addEventListener('click', () => setTask(button.dataset.taskDiscard, 'descartado')));
  }

  async function setTask(id, status) {
    try {
      await window.api(`/api/admin/tasks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      });
      await loadTasks(true);
    } catch (error) {
      const box = $('#adminTaskStatus');
      if (box) {
        box.className = 'form-status error';
        box.textContent = error.message || 'No se pudo actualizar el encargo.';
      }
    }
  }

  function onTaskSubmit(event) {
    event.preventDefault();
    const input = $('#adminTaskInput');
    const text = String(input?.value || '').trim();
    const box = $('#adminTaskStatus');
    if (text.length < 3) {
      if (box) { box.className = 'form-status error'; box.textContent = 'Escribe un encargo un poco más largo.'; }
      return;
    }
    if (box) { box.className = 'form-status'; box.textContent = 'Guardando…'; }
    post('/api/admin/tasks', { instruction: text }).then(() => {
      if (input) input.value = '';
      if (box) { box.className = 'form-status ok'; box.textContent = 'Encargo apuntado.'; }
      return loadTasks(true);
    }).catch(error => {
      if (box) { box.className = 'form-status error'; box.textContent = error.message || 'No se pudo guardar el encargo.'; }
    });
  }

  function codeStatusBox(message = '', type = '') {
    const box = $('#adminCodeStatus');
    if (!box) return;
    box.className = `form-status ${type}`.trim();
    box.textContent = message;
  }

  function renderCode() {
    const status = state.codeStatus;
    const mode = $('#adminCodeMode');
    const select = $('#adminCodeFile');
    const instruction = $('#adminCodeInstruction');
    const publishKey = $('#adminCodeKey');
    const propose = $('#adminCodePropose');
    const apply = $('#adminCodeApply');
    const publish = $('#adminCodePublish');
    const discard = $('#adminCodeDiscard');
    if (!status) return;

    if (mode) {
      if (!status.enabled) {
        mode.textContent = 'Desactivado';
        mode.title = 'MAYA_CODE_ENABLED=0 en el servidor';
      } else if (status.canPublish) {
        mode.textContent = 'Publicación GitHub';
        mode.title = `${status.repo} · ${status.branch}`;
      } else {
        mode.textContent = 'Solo propuestas';
        mode.title = 'Falta MAYA_CODE_GITHUB_TOKEN para publicar';
      }
    }

    if (select) {
      const previous = select.value;
      select.innerHTML = state.codeFiles.length
        ? state.codeFiles.map(file => `<option value="${esc(file.path)}">${esc(file.path)} · ${Math.max(1, Math.round((Number(file.bytes) || 0) / 1024))} KB</option>`).join('')
        : '<option value="">Sin archivos disponibles</option>';
      if (previous && state.codeFiles.some(file => file.path === previous)) select.value = previous;
    }

    const disabled = !status.enabled || !state.codeFiles.length || state.codeBusy;
    if (select) select.disabled = disabled;
    if (instruction) instruction.disabled = disabled;
    if (publishKey) publishKey.disabled = !status.publishKeyConfigured || !state.codeProposal || state.codeBusy;
    if (propose) propose.disabled = disabled;
    if (apply) {
      apply.classList.toggle('hidden', !status.canApplyLocal);
      apply.disabled = !state.codeProposal || !status.canApplyLocal || state.codeBusy;
    }
    if (publish) {
      publish.disabled = !state.codeProposal || !status.canPublish || state.codeBusy;
      publish.title = status.canPublish ? 'Crear un commit en GitHub y desplegar' : 'Falta MAYA_CODE_GITHUB_TOKEN en el servidor';
    }
    if (discard) discard.disabled = !state.codeProposal || state.codeBusy;
  }

  function renderCodeProposal() {
    const proposal = state.codeProposal;
    const box = $('#adminCodePreview');
    const summary = $('#adminCodeSummary');
    const meta = $('#adminCodeMeta');
    const edits = $('#adminCodeEdits');
    if (!box || !edits) return;
    if (!proposal) {
      box.classList.add('hidden');
      edits.innerHTML = '';
      if (summary) summary.textContent = '';
      if (meta) meta.textContent = '';
      renderCode();
      return;
    }

    box.classList.remove('hidden');
    if (summary) summary.textContent = proposal.summary || 'Cambio propuesto por Maya';
    if (meta) meta.textContent = `${proposal.path} · +${Number(proposal.added) || 0} −${Number(proposal.removed) || 0}${proposal.provider ? ` · ${proposal.provider}` : ''}`;
    edits.innerHTML = (proposal.edits || []).map((edit, index) => `
      <details class="admin-code-edit" ${index === 0 ? 'open' : ''}>
        <summary>Cambio ${index + 1}</summary>
        <div class="admin-code-diff">
          <pre class="admin-code-removed">${esc(edit.find)}</pre>
          <pre class="admin-code-added">${esc(edit.replace)}</pre>
        </div>
      </details>
    `).join('');
    renderCode();
  }

  async function loadCode(force = false) {
    if (!state.admin) return;
    if (!force && state.codeStatus) return;
    try {
      const [status, files] = await Promise.all([
        window.api('/api/admin/code/status'),
        window.api('/api/admin/code/files')
      ]);
      state.codeStatus = status;
      state.codeFiles = Array.isArray(files.items) ? files.items : [];
      renderCode();
      if (!status.enabled) {
        codeStatusBox('Maya Code está desactivado en este servidor.', 'error');
      } else if (!status.canPublish) {
        const missing = [];
        if (!status.githubConfigured) missing.push('MAYA_CODE_GITHUB_TOKEN');
        if (!status.repoValid) missing.push('MAYA_CODE_REPO válido');
        if (!status.publishKeyConfigured) missing.push('MAYA_CODE_PUBLISH_KEY');
        codeStatusBox(`Maya puede preparar cambios. Para publicar faltan: ${missing.join(', ') || 'revisar la configuración'}.`, '');
      } else if (!status.ai?.configured) {
        codeStatusBox('No hay proveedor de IA configurado; Maya no podrá generar el cambio.', 'error');
      } else {
        codeStatusBox('');
      }
    } catch (error) {
      codeStatusBox(error.message || 'No se pudo cargar Maya Code.', 'error');
    }
  }

  async function onCodePropose() {
    if (state.codeBusy) return;
    const pathValue = $('#adminCodeFile')?.value || '';
    const instruction = String($('#adminCodeInstruction')?.value || '').trim();
    if (!pathValue || instruction.length < 8) {
      codeStatusBox('Elige un archivo y explica el cambio con un poco más de detalle.', 'error');
      return;
    }

    state.codeBusy = true;
    state.codeProposal = null;
    renderCodeProposal();
    renderCode();
    codeStatusBox('Maya está leyendo el archivo y preparando el cambio…');
    try {
      const data = await post('/api/admin/code/propose', { path: pathValue, instruction });
      state.codeProposal = data.proposal;
      renderCodeProposal();
      codeStatusBox('Cambio preparado. Revisa el parche antes de publicar.', 'ok');
    } catch (error) {
      codeStatusBox(error.message || 'Maya no ha podido preparar el cambio.', 'error');
    } finally {
      state.codeBusy = false;
      renderCode();
    }
  }

  async function onCodePublish() {
    if (!state.codeProposal || state.codeBusy) return;
    const publishKey = String($('#adminCodeKey')?.value || '').trim();
    if (!publishKey) {
      codeStatusBox('Escribe la clave de publicación configurada en el servidor.', 'error');
      $('#adminCodeKey')?.focus();
      return;
    }
    const confirmation = window.prompt('Esto creará un commit en GitHub y Render desplegará el cambio. Escribe PUBLICAR para confirmar:');
    if (confirmation !== 'PUBLICAR') {
      codeStatusBox('Publicación cancelada.', '');
      return;
    }

    state.codeBusy = true;
    renderCode();
    codeStatusBox('Publicando el cambio en GitHub…');
    try {
      const result = await post('/api/admin/code/publish', { proposalId: state.codeProposal.id, confirm: 'PUBLICAR', publishKey });
      const short = String(result.commit || '').slice(0, 7);
      state.codeProposal = null;
      if ($('#adminCodeKey')) $('#adminCodeKey').value = '';
      renderCodeProposal();
      codeStatusBox(`Publicado${short ? ` (commit ${short})` : ''}. Render desplegará en unos minutos.`, 'ok');
    } catch (error) {
      codeStatusBox(error.message || 'No se pudo publicar el cambio.', 'error');
    } finally {
      state.codeBusy = false;
      renderCode();
    }
  }

  async function onCodeApply() {
    if (!state.codeProposal || state.codeBusy) return;
    if (!window.confirm('¿Aplicar este cambio en el servidor local? Si es backend, tendrás que reiniciar.')) return;
    state.codeBusy = true;
    renderCode();
    codeStatusBox('Aplicando el cambio en local…');
    try {
      const result = await post('/api/admin/code/apply', { proposalId: state.codeProposal.id });
      state.codeProposal = null;
      renderCodeProposal();
      codeStatusBox(result.detail || 'Cambio aplicado en local.', 'ok');
    } catch (error) {
      codeStatusBox(error.message || 'No se pudo aplicar el cambio.', 'error');
    } finally {
      state.codeBusy = false;
      renderCode();
    }
  }

  async function onCodeDiscard() {
    if (!state.codeProposal || state.codeBusy) return;
    const proposalId = state.codeProposal.id;
    state.codeProposal = null;
    renderCodeProposal();
    try {
      await post('/api/admin/code/discard', { proposalId });
    } catch { /* la propuesta caduca sola */ }
    codeStatusBox('Propuesta descartada.', '');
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
      if (!wasAdmin) { loadTasks(true); loadAccounting(true); loadCode(true); }
      return;
    }

    state.metricsAt = 0;
    if (wasAdmin) {
      state.codeStatus = null;
      state.codeFiles = [];
      state.codeProposal = null;
      state.codeBusy = false;
    }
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
      const context = state.metrics ? {
        ventas: state.metrics.sales ? {
          compras: state.metrics.sales.count,
          ingresosCents: state.metrics.sales.revenueCents,
          moneda: state.metrics.sales.currency
        } : null,
        visitas: state.metrics.visits ? {
          hoy: state.metrics.visits.today,
          sieteDias: state.metrics.visits.last7,
          unicos28: state.metrics.visits.unique,
          secciones: (state.metrics.visits.topSections || []).slice(0, 5)
        } : null,
        errores: state.metrics.health ? {
          total24h: state.metrics.health.total,
          recientes: (state.metrics.health.recent || []).slice(0, 5)
        } : null
      } : null;
      const answer = await post('/api/admin/maya', { message: text, history, context });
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
    $('#adminTaskForm')?.addEventListener('submit', onTaskSubmit);
    $('#adminCodePropose')?.addEventListener('click', onCodePropose);
    $('#adminCodePublish')?.addEventListener('click', onCodePublish);
    $('#adminCodeApply')?.addEventListener('click', onCodeApply);
    $('#adminCodeDiscard')?.addEventListener('click', onCodeDiscard);
    $('#adminAccountingSync')?.addEventListener('click', syncAccounting);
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
