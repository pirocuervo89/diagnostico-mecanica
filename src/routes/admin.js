import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  userFromSession, loginUser, createSession, deleteSession, changeCredentials,
  registrationState, ensureEnvAdmin, envAdminConfigured, visitStats,
  errorStats, listTasks, createTask, updateTaskStatus, listSales, savePaidOrder
} from '../lib/forum_db.js';
import { getGA4Data } from '../lib/ga4_api.js';
import { syncPaidOrdersFromStripe } from './payments.js';
import { callAI } from '../lib/ai_provider.js';
import {
  codeStatus, listCodeFiles, proposeCodeChange,
  applyCodeChange, publishCodeChange, discardCodeProposal
} from '../lib/maya_code.js';

const router = express.Router();
const COOKIE = 'dym_forum_session';
const SESSION_MAX_AGE = 30 * 24 * 60 * 60;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', '..', 'data');

const ADMIN_MAYA_PROMPT = [
  'Eres Maya, la asistente personal del administrador de Diagnóstico y Mecánica.',
  'Estás en el modo administrador del panel, NO en el chat de diagnóstico de coches.',
  'Habla en español, con claridad y sin markdown. No des causas de averías, códigos DTC, piezas ni instrucciones de taller; si la pregunta es sobre un coche, deriva al Chat IA normal.',
  'Puedes ayudar a entender el estado del proyecto, priorizar mejoras, redactar avisos, preparar preguntas y explicar lo que muestra el panel.',
  'No tienes acceso a la terminal, al repositorio, a los agentes ni a datos que no estén en el historial o en el panel. No inventes ventas, visitas, errores, métricas ni respuestas de agentes: si falta un dato, dilo y pide consultarlo.',
  'No prometas ejecutar cambios ni comandos desde la web. Para cambios de código, indica que se pidan en una sesión de Freebuff/Codebuff.',
  'Sé breve: como máximo cuatro párrafos cortos. Termina con una pregunta útil solo si hace falta.'
].join('\n');

function adminMayaFallback(reason = '') {
  return [
    'Estoy en modo administrador: no soy el chat de diagnóstico de coches.',
    'Puedo ayudarte con el estado del proyecto, las prioridades, las métricas del panel, textos o ideas de mejora.',
    reason
      ? 'Ahora mismo no he podido consultar el proveedor de IA. Para respuestas abiertas, configura GROQ_API_KEY, ZAI_API_KEY u otro proveedor en el servidor.'
      : 'Puedes preguntarme por lo que necesites del proyecto.'
  ].join('\n\n');
}

function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    const key = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function isSecureRequest(req) {
  return Boolean(req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
}

function sessionCookie(res, token, secure) {
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}${secure ? '; Secure' : ''}`);
}

function clearSessionCookie(res, secure) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`);
}

function currentUser(req) {
  return userFromSession(parseCookies(req.headers.cookie || '')[COOKIE] || '');
}

function publicAdminUser(user) {
  if (!user) return null;
  return {
    id: Number(user.id),
    username: user.username,
    displayName: user.displayName,
    role: user.role
  };
}

function requireAdmin(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Inicia sesión con la cuenta de administrador.' });
  if (user.banned) return res.status(403).json({ error: 'Esta cuenta está suspendida.' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'Solo el administrador puede entrar aquí.' });
  req.adminUser = user;
  next();
}

// Límite sencillo por IP. El login es la única puerta pública.
const attempts = new Map();
function limited(name, max, windowMs) {
  return (req, res, next) => {
    const ip = req.socket.remoteAddress || 'anon';
    const key = `${name}:${ip}`;
    const now = Date.now();
    if (attempts.size > 2000) {
      for (const [k, v] of attempts) if (v.reset < now) attempts.delete(k);
    }
    const item = attempts.get(key);
    if (!item || item.reset < now) {
      attempts.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    item.count += 1;
    if (item.count > max) {
      return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos antes de volver a probar.' });
    }
    next();
  };
}

function ordersPath() {
  const custom = String(process.env.REPORT_ORDERS_PATH || '').trim();
  return custom ? path.resolve(custom) : path.join(DATA_DIR, 'orders.json');
}

function allOrders() {
  try {
    const orders = JSON.parse(fs.readFileSync(ordersPath(), 'utf8'));
    return Array.isArray(orders) ? orders : [];
  } catch {
    return [];
  }
}

function paidOrders() {
  return allOrders().filter(order => order && order.paid === true);
}

function numOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function paymentLabel(order) {
  const method = String(order.paymentMethod || (order.sessionId ? 'Stripe' : 'No registrado')).trim();
  const card = order.cardBrand ? `${order.cardBrand}${order.cardLast4 ? ` •••• ${order.cardLast4}` : ''}` : '';
  const wallet = order.wallet ? ` (${String(order.wallet).replace(/_/g, ' ')})` : '';
  return `${method}${card ? ` · ${card}` : ''}${wallet}`;
}

function buildAccounting() {
  const all = allOrders();
  // Los pedidos viejos viven solo en orders.json. Se importan una vez a la
  // tabla respaldada para que un reinicio de Render no borre la contabilidad.
  const known = new Set(listSales(5000).map(sale => sale.id));
  for (const order of all) {
    if (order && order.paid === true && !known.has(String(order.id))) savePaidOrder(order);
  }
  const stored = listSales(5000);
  const currency = String(process.env.REPORT_CURRENCY || stored[0]?.currency || all.find(order => order?.paid)?.currency || 'eur').toLowerCase();
  const orders = stored.map(order => {
    const amount = Number(order.amount) || 0;
    const fee = numOrNull(order.feeCents);
    return {
      id: String(order.id || ''),
      paidAt: order.paidAt || order.createdAt || null,
      createdAt: order.createdAt || null,
      product: String(order.product || 'Informe técnico PRO'),
      amount,
      currency: String(order.currency || currency).toLowerCase(),
      email: String(order.email || ''),
      customerName: String(order.customerName || ''),
      country: String(order.country || ''),
      method: paymentLabel(order),
      paymentMethod: String(order.paymentMethod || ''),
      cardBrand: String(order.cardBrand || ''),
      cardLast4: String(order.cardLast4 || ''),
      wallet: String(order.wallet || ''),
      receiptUrl: String(order.receiptUrl || ''),
      feeCents: fee,
      netCents: numOrNull(order.netCents) ?? (fee === null ? null : amount - fee),
      sessionId: String(order.sessionId || '')
    };
  });

  const grossCents = orders.reduce((sum, order) => sum + order.amount, 0);
  const feeCents = orders.reduce((sum, order) => sum + (order.feeCents || 0), 0);
  const feesPending = orders.filter(order => order.feeCents === null).length;
  const months = new Map();
  const methods = new Map();
  for (const order of orders) {
    const month = String(order.paidAt || order.createdAt || '').slice(0, 7) || 'sin fecha';
    const monthRow = months.get(month) || { month, count: 0, grossCents: 0, feeCents: 0, feesPending: 0 };
    monthRow.count += 1;
    monthRow.grossCents += order.amount;
    if (order.feeCents === null) monthRow.feesPending += 1;
    else monthRow.feeCents += order.feeCents;
    months.set(month, monthRow);

    const methodKey = order.method || 'No registrado';
    const methodRow = methods.get(methodKey) || { name: methodKey, count: 0, grossCents: 0 };
    methodRow.count += 1;
    methodRow.grossCents += order.amount;
    methods.set(methodKey, methodRow);
  }

  return {
    updatedAt: new Date().toISOString(),
    currency,
    summary: {
      paidCount: orders.length,
      pendingCount: all.filter(order => order && !order.paid).length,
      grossCents,
      feeCents,
      netCents: grossCents - feeCents,
      feesPending,
      avgCents: orders.length ? Math.round(grossCents / orders.length) : 0,
      firstPaidAt: orders.at(-1)?.paidAt || null,
      lastPaidAt: orders[0]?.paidAt || null
    },
    byMonth: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)),
    byMethod: [...methods.values()].sort((a, b) => b.grossCents - a.grossCents),
    orders
  };
}

function maskEmail(value) {
  const email = String(value || '').trim();
  const at = email.indexOf('@');
  if (at < 1) return '';
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

let metricsCache = { at: 0, data: null };

async function loadMetrics() {
  if (metricsCache.data && Date.now() - metricsCache.at < 60_000) return metricsCache.data;

  const orders = paidOrders();
  const revenueCents = orders.reduce((sum, order) => sum + (Number(order.amount) || 0), 0);
  const currency = String(process.env.REPORT_CURRENCY || orders[0]?.currency || 'eur').toLowerCase();
  const productName = String(process.env.REPORT_PRODUCT_NAME || 'Informe técnico PRO');
  const sorted = orders.slice().sort((a, b) => new Date(b.paidAt || b.createdAt || 0) - new Date(a.paidAt || a.createdAt || 0));
  const recent = sorted.slice(0, 8).map(order => {
    const report = order.report || {};
    const vehicle = report.vehicle || report.coche || {};
    const label = `${vehicle.brand || vehicle.marca || ''} ${vehicle.model || vehicle.modelo || ''}`.trim();
    return {
      id: String(order.id || ''),
      amount: Number(order.amount) || 0,
      currency: String(order.currency || currency).toLowerCase(),
      paidAt: order.paidAt || order.createdAt || null,
      email: maskEmail(order.email),
      product: label || productName
    };
  });

  const visits = visitStats(28);

  // GA4 es opcional: el contador local (real, sin contar al admin) siempre va.
  let ga4 = null;
  try {
    const endDate = new Date().toISOString().slice(0, 10);
    const startDate = new Date(Date.now() - 28 * 86400000).toISOString().slice(0, 10);
    const ga = await getGA4Data(startDate, endDate);
    const row = ga?.ok && Array.isArray(ga.data?.rows) ? ga.data.rows[0] : null;
    if (row) {
      const values = row.metricValues || [];
      ga4 = {
        sessions: Number(values[0]?.value || 0),
        users: Number(values[1]?.value || 0),
        pageViews: Number(values[2]?.value || 0)
      };
    }
  } catch { /* GA4 es opcional */ }

  const data = {
    sales: {
      count: orders.length,
      revenueCents,
      currency,
      productName,
      lastSaleAt: sorted.map(order => order.paidAt || order.createdAt).filter(Boolean)[0] || null,
      recent
    },
    visits,
    ga4,
    health: errorStats(24),
    updatedAt: new Date().toISOString()
  };
  metricsCache = { at: Date.now(), data };
  return data;
}

router.get('/status', (req, res) => {
  const user = currentUser(req);
  const admin = Boolean(user && !user.banned && user.role === 'admin');
  const state = registrationState();
  res.json({
    users: state.users,
    admins: state.admins,
    setupOpen: false,
    bootstrapConfigured: envAdminConfigured(),
    user: publicAdminUser(user),
    admin
  });
});

// El alta pública está cerrada. Se mantiene esta respuesta para que una pestaña
// antigua no reciba un 404 confuso: la cuenta se configura en el servidor.
router.post('/setup', limited('admin-setup', 4, 15 * 60 * 1000), (_req, res) => {
  res.status(410).json({
    error: 'El registro público de administradores está cerrado. Configura ADMIN_USERNAME y ADMIN_PASSWORD en el servidor.'
  });
});

router.post('/login', limited('admin-login', 10, 5 * 60 * 1000), (req, res) => {
  try {
    if (req.body?.website) return res.status(400).json({ error: 'Solicitud rechazada.' });
    let user;
    try {
      user = loginUser({ username: req.body?.username, password: req.body?.password });
    } catch (error) {
      // Si las variables de entorno están puestas, el primer login también
      // puede crear la cuenta aunque el arranque no la haya creado todavía.
      if (envAdminConfigured()) {
        ensureEnvAdmin();
        user = loginUser({ username: req.body?.username, password: req.body?.password });
      } else {
        throw error;
      }
    }
    if (user.banned) {
      return res.status(403).json({ error: 'Esta cuenta está suspendida temporalmente.' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Esta cuenta no es la administradora. Solo el administrador puede entrar aquí.' });
    }
    const session = createSession(user.id, {
      ip: req.socket.remoteAddress,
      userAgent: req.headers['user-agent']
    });
    sessionCookie(res, session.token, isSecureRequest(req));
    res.json({ user: publicAdminUser(user), expiresAt: session.expiresAt });
  } catch (error) {
    res.status(error.status || 401).json({ error: error.message });
  }
});

router.post('/logout', (req, res) => {
  const raw = parseCookies(req.headers.cookie || '')[COOKIE] || '';
  deleteSession(raw);
  clearSessionCookie(res, isSecureRequest(req));
  res.json({ ok: true });
});

// Cambio de usuario y contraseña desde el panel, sin pasar por la terminal ni
// por variables de entorno. Se conserva la sesión actual y se cierran las demás.
// /password se mantiene para pestañas que aún tengan el admin.js antiguo.
function handleCredentialsChange(req, res) {
  try {
    const keepSessionToken = parseCookies(req.headers.cookie || '')[COOKIE] || '';
    const user = changeCredentials({
      userId: req.adminUser.id,
      currentPassword: req.body?.currentPassword,
      username: req.body?.username,
      newPassword: req.body?.newPassword,
      keepSessionToken
    });
    res.json({ ok: true, user: publicAdminUser(user) });
  } catch (error) {
    res.status(error.status || 400).json({ error: error.message || 'No se pudieron guardar los cambios.' });
  }
}

router.post('/credentials', requireAdmin, limited('admin-credentials', 10, 15 * 60 * 1000), handleCredentialsChange);
router.post('/password', requireAdmin, limited('admin-password', 10, 15 * 60 * 1000), handleCredentialsChange);

router.get('/metrics', requireAdmin, async (_req, res) => {
  try {
    res.json(await loadMetrics());
  } catch (error) {
    res.status(500).json({ error: error.message || 'No se pudieron cargar las métricas.' });
  }
});

// Mesa de encargos: el administrador apunta lo que quieren los agentes. No se
// ejecuta código desde la web; los agentes lo recogen en una sesión de trabajo.
router.get('/accounting', requireAdmin, (_req, res) => {
  res.json(buildAccounting());
});

// CSV para contabilidad: separador ; y BOM para que Excel en español lo abra bien.
router.get('/accounting.csv', requireAdmin, (_req, res) => {
  const data = buildAccounting();
  const cell = value => {
    let text = String(value ?? '');
    // Evita que una hoja de cálculo interprete un dato como fórmula.
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const money = cents => (cents === null || cents === undefined ? '' : (Number(cents) / 100).toFixed(2).replace('.', ','));
  const headers = ['fecha_pago', 'pedido', 'producto', 'importe', 'moneda', 'comision_stripe', 'neto', 'metodo', 'tarjeta', 'email', 'cliente', 'pais', 'recibo', 'sesion_stripe'];
  const rows = data.orders.map(order => [
    order.paidAt || '',
    order.id,
    order.product,
    money(order.amount),
    order.currency,
    money(order.feeCents),
    money(order.netCents),
    order.method,
    order.cardBrand ? `${order.cardBrand} ${order.cardLast4}`.trim() : '',
    order.email,
    order.customerName,
    order.country,
    order.receiptUrl,
    order.sessionId
  ]);
  const csv = `\uFEFF${[headers, ...rows].map(row => row.map(cell).join(';')).join('\r\n')}`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="contabilidad.csv"');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(csv);
});

router.post('/accounting/sync', requireAdmin, limited('admin-accounting-sync', 6, 5 * 60 * 1000), async (_req, res) => {
  try {
    const result = await syncPaidOrdersFromStripe();
    if (!result.ok) {
      return res.status(503).json({ error: 'Stripe no está configurado en el servidor; no se pueden traer comisiones ni métodos de pago.' });
    }
    return res.json(result);
  } catch (error) {
    return res.status(500).json({ error: error.message || 'No se pudo sincronizar con Stripe.' });
  }
});

router.get('/tasks', requireAdmin, (_req, res) => {
  res.json({ items: listTasks(50) });
});

router.post('/tasks', requireAdmin, limited('admin-task', 20, 60_000), (req, res) => {
  try {
    const task = createTask({ instruction: req.body?.instruction, userId: req.adminUser.id });
    res.status(201).json({ task });
  } catch (error) {
    res.status(error.status || 400).json({ error: error.message || 'No se pudo crear el encargo.' });
  }
});

router.patch('/tasks/:id', requireAdmin, (req, res) => {
  try {
    const task = updateTaskStatus(Number(req.params.id), req.body?.status);
    if (!task) return res.status(404).json({ error: 'Encargo no encontrado.' });
    return res.json({ task });
  } catch (error) {
    return res.status(error.status || 400).json({ error: error.message || 'No se pudo actualizar el encargo.' });
  }
});

// Maya Code: propone parches sobre una lista cerrada de archivos. La escritura
// local solo existe en desarrollo; en producción se publica como commit en
// GitHub y Render aplica el despliegue con las pruebas del Dockerfile.
function sendCodeError(res, error) {
  return res.status(error.status || 500).json({ error: error.message || 'No se pudo completar el cambio de código.' });
}

router.get('/code/status', requireAdmin, (_req, res) => {
  res.json(codeStatus());
});

router.get('/code/files', requireAdmin, (_req, res) => {
  try {
    res.json({ items: listCodeFiles() });
  } catch (error) {
    sendCodeError(res, error);
  }
});

router.post('/code/propose', requireAdmin, limited('admin-code-propose', 8, 5 * 60 * 1000), async (req, res) => {
  try {
    res.setTimeout?.(90_000);
    const proposal = await proposeCodeChange({
      path: req.body?.path,
      instruction: req.body?.instruction,
      userId: req.adminUser.id
    });
    res.status(201).json({ proposal });
  } catch (error) {
    sendCodeError(res, error);
  }
});

router.post('/code/apply', requireAdmin, limited('admin-code-apply', 6, 10 * 60 * 1000), (req, res) => {
  try {
    const result = applyCodeChange({
      proposalId: req.body?.proposalId,
      userId: req.adminUser.id
    });
    res.json(result);
  } catch (error) {
    sendCodeError(res, error);
  }
});

router.post('/code/publish', requireAdmin, limited('admin-code-publish', 4, 10 * 60 * 1000), async (req, res) => {
  try {
    res.setTimeout?.(60_000);
    const result = await publishCodeChange({
      proposalId: req.body?.proposalId,
      userId: req.adminUser.id,
      confirm: req.body?.confirm,
      providedKey: req.body?.publishKey
    });
    res.json(result);
  } catch (error) {
    sendCodeError(res, error);
  }
});

router.post('/code/discard', requireAdmin, (req, res) => {
  try {
    discardCodeProposal({ proposalId: req.body?.proposalId, userId: req.adminUser.id });
    res.json({ ok: true });
  } catch (error) {
    sendCodeError(res, error);
  }
});

// Chat propio del administrador. No reutiliza /api/chat porque ese endpoint
// responde como asistente de coches; aquí Maya habla del proyecto y del panel.
router.post('/maya', requireAdmin, limited('admin-maya', 30, 60_000), async (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Falta el mensaje.' });
  if (message.length > 4000) return res.status(413).json({ error: 'El mensaje es demasiado largo (máximo 4000 caracteres).' });

  const history = Array.isArray(req.body?.history)
    ? req.body.history
        .filter(item => item && (item.role === 'user' || item.role === 'assistant'))
        .map(item => ({ role: item.role, text: String(item.text || '').trim().slice(0, 800) }))
        .filter(item => item.text)
        .slice(-8)
    : [];
  const historyBlock = history.length
    ? `\n\n### Historial reciente\n${history.map(item => `${item.role === 'user' ? 'Administrador' : 'Maya'}: ${item.text}`).join('\n')}`
    : '';
  const context = req.body?.context && typeof req.body.context === 'object' ? req.body.context : null;
  const contextBlock = context
    ? `\n\n### Datos actuales del panel\n${JSON.stringify(context).slice(0, 1500)}`
    : '';
  const prompt = `${ADMIN_MAYA_PROMPT}${historyBlock}${contextBlock}\n\n### Mensaje actual del administrador\n${message}`;

  let ai = null;
  try {
    ai = await callAI(prompt, {
      temperature: 0.4,
      maxOutputTokens: 800,
      timeoutMs: 20000,
      deadlineMs: 22000
    });
  } catch (error) {
    console.warn('[ADMIN MAYA] Error del proveedor:', error?.message || error);
  }

  if (!ai?.ok || !ai.text) {
    return res.json({
      reply: adminMayaFallback(ai?.reason || 'provider_error'),
      source: 'admin_local',
      ai_error: ai?.reason || 'provider_error'
    });
  }

  return res.json({
    reply: String(ai.text).replace(/\r/g, '').trim(),
    source: 'admin_ai',
    provider_label: ai.providerLabel || ai.provider || '',
    model: ai.model || ''
  });
});

export default router;
