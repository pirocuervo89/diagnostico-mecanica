import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = 4127;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_USER = 'jefe';
const ADMIN_PASSWORD = 'claveSegura123';
const TEST_DIR = mkdtempSync(path.join(os.tmpdir(), 'dym-admin-'));
let server;
let adminCookie = '';
let userCookie = '';

function cookieFrom(response) {
  const raw = response.headers.getSetCookie?.()[0] || response.headers.get('set-cookie') || '';
  return raw.split(';')[0];
}

async function request(url, { method = 'GET', body, cookie = '', headers = {} } = {}) {
  const allHeaders = { ...headers };
  if (body !== undefined) allHeaders['Content-Type'] = 'application/json';
  if (cookie) allHeaders.Cookie = cookie;
  const response = await fetch(`${BASE}${url}`, {
    method,
    headers: allHeaders,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: await response.json().catch(() => null), cookie: cookieFrom(response) };
}

async function waitForHealth() {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* aún arrancando */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('El servidor no arrancó a tiempo');
}

before(async () => {
  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      NODE_ENV: 'test',
      AI_PROVIDER: '',
      AI_API_KEY: '',
      GROQ_API_KEY: '',
      ZAI_API_KEY: '',
      OPENROUTER_API_KEY: '',
      CLOUDFLARE_API_TOKEN: '',
      CLOUDFLARE_ACCOUNT_ID: '',
      MISTRAL_API_KEY: '',
      CEREBRAS_API_KEY: '',
      OPENAI_API_KEY: '',
      GEMINI_API_KEY: '',
      POLLINATIONS_ENABLED: '0',
      WEB_SEARCH_ENABLED: '0',
      YOUTUBE_API_KEY: '',
      GOOGLE_SERVICE_ACCOUNT_JSON: '',
      GA4_PROPERTY_ID: '',
      ADMIN_USERNAME: ADMIN_USER,
      ADMIN_PASSWORD,
      MAYA_CODE_ENABLED: '1',
      MAYA_CODE_GITHUB_TOKEN: '',
      MAYA_CODE_PUBLISH_KEY: '',
      GITHUB_TOKEN: '',
      FORUM_DB_PATH: path.join(TEST_DIR, 'forum.sqlite'),
      FORUM_UPLOAD_DIR: path.join(TEST_DIR, 'uploads'),
      GARAGE_DB_PATH: path.join(TEST_DIR, 'garage.sqlite'),
      TUTORIAL_DB_PATH: path.join(TEST_DIR, 'tutorials.sqlite'),
      REPORT_ORDERS_PATH: path.join(TEST_DIR, 'orders.json'),
      REPORT_CURRENCY: 'eur'
    },
    stdio: 'ignore'
  });
  await waitForHealth();
});

after(async () => {
  if (server) {
    const proc = server;
    server = null;
    await new Promise(resolve => {
      const timer = setTimeout(() => { proc.kill('SIGKILL'); resolve(); }, 2500);
      proc.once('exit', () => { clearTimeout(timer); resolve(); });
      proc.kill('SIGTERM');
    });
  }
  rmSync(TEST_DIR, { recursive: true, force: true });
});

test('el alta pública está cerrada y el admin se crea desde el entorno', async () => {
  const status = await request('/api/admin/status');
  assert.equal(status.status, 200);
  assert.equal(status.body.users, 1);
  assert.equal(status.body.admins, 1);
  assert.equal(status.body.setupOpen, false);
  assert.equal(status.body.bootstrapConfigured, true);
  assert.equal(status.body.admin, false);
  assert.equal(status.body.user, null);

  const setup = await request('/api/admin/setup', {
    method: 'POST',
    body: { username: 'otro', password: 'claveSegura456', confirm: 'claveSegura456' }
  });
  assert.equal(setup.status, 410);
  assert.equal(setup.body.user, undefined);
});

test('el login del panel rechaza cuentas normales y contraseñas malas', async () => {
  const normal = await request('/api/forum/auth/register', {
    method: 'POST',
    body: { username: 'mecanico', displayName: 'Mecánico', password: 'claveSegura456' }
  });
  assert.equal(normal.status, 201);
  assert.equal(normal.body.user.role, 'user');
  userCookie = normal.cookie;

  const denied = await request('/api/admin/login', {
    method: 'POST',
    body: { username: 'mecanico', password: 'claveSegura456' }
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.cookie, '');

  const wrong = await request('/api/admin/login', {
    method: 'POST',
    body: { username: ADMIN_USER, password: 'noEsLaClave' }
  });
  assert.equal(wrong.status, 401);

  const login = await request('/api/admin/login', {
    method: 'POST',
    body: { username: ADMIN_USER, password: ADMIN_PASSWORD }
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.role, 'admin');
  assert.ok(login.cookie.startsWith('dym_forum_session='));
  adminCookie = login.cookie;

  const nonAdminStatus = await request('/api/admin/status', { cookie: userCookie });
  assert.equal(nonAdminStatus.body.admin, false);
  assert.ok(nonAdminStatus.body.user);
  assert.equal(nonAdminStatus.body.user.role, 'user');

  const adminStatus = await request('/api/admin/status', { cookie: adminCookie });
  assert.equal(adminStatus.body.admin, true);
});

test('las métricas de negocio cuentan pedidos pagados y visitas locales', async () => {
  const anonymous = await request('/api/admin/metrics');
  assert.equal(anonymous.status, 401);

  const denied = await request('/api/admin/metrics', { cookie: userCookie });
  assert.equal(denied.status, 403);

  // Una visita a la app debe entrar en el contador local, sin GA4 configurado.
  await fetch(`${BASE}/`);

  const metrics = await request('/api/admin/metrics', { cookie: adminCookie });
  assert.equal(metrics.status, 200);
  assert.equal(metrics.body.sales.count, 0);
  assert.equal(metrics.body.sales.revenueCents, 0);
  assert.equal(metrics.body.sales.currency, 'eur');
  assert.equal(metrics.body.visits.source, 'local');
  assert.ok(metrics.body.visits.total >= 1);
  assert.ok(metrics.body.visits.days.some(day => day.count >= 1));
});

test('la cola de OpenCode ya no existe y Maya responde como chat', async () => {
  const legacy = await request('/api/maya-agent/tasks', {
    method: 'POST',
    cookie: adminCookie,
    body: { instruction: 'Arregla el aviso del modo 3D' }
  });
  assert.equal(legacy.status, 404);

  const chat = await request('/api/chat', {
    method: 'POST',
    body: { message: 'agente: arregla el aviso del modo 3D' }
  });
  assert.equal(chat.status, 200);
  assert.ok(chat.body.reply);
  assert.equal(chat.body.agent_task, undefined);
  assert.notEqual(chat.body.source, 'agent_queue');
});

test('Maya administradora responde como asistente general y exige admin', async () => {
  const anonymous = await request('/api/admin/maya', {
    method: 'POST',
    body: { message: 'hola, ¿qué puedes hacer?' }
  });
  assert.equal(anonymous.status, 401);

  const normal = await request('/api/admin/maya', {
    method: 'POST',
    cookie: userCookie,
    body: { message: 'hola' }
  });
  assert.equal(normal.status, 403);

  const response = await request('/api/admin/maya', {
    method: 'POST',
    cookie: adminCookie,
    body: { message: 'hola, ¿qué puedes hacer?' }
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.source, 'admin_local');
  assert.ok(response.body.reply.length > 40);
  assert.match(response.body.reply, /administrador|proyecto|asistente/i);
  assert.doesNotMatch(response.body.reply, /P0299|sobrealimentación|qué notas/i);
});

test('Maya Code exige administrador, lista archivos y no publica sin token', async () => {
  const anonymous = await request('/api/admin/code/status');
  assert.equal(anonymous.status, 401);

  const normal = await request('/api/admin/code/status', { cookie: userCookie });
  assert.equal(normal.status, 403);

  const status = await request('/api/admin/code/status', { cookie: adminCookie });
  assert.equal(status.status, 200);
  assert.equal(status.body.enabled, true);
  assert.equal(status.body.canPublish, false);
  assert.equal(status.body.canApplyLocal, true);

  const files = await request('/api/admin/code/files', { cookie: adminCookie });
  assert.equal(files.status, 200);
  assert.ok(files.body.items.some(file => file.path === 'public/index.html'));

  const blocked = await request('/api/admin/code/propose', {
    method: 'POST',
    cookie: adminCookie,
    body: { path: '../.env', instruction: 'Cambia el texto de la portada' }
  });
  assert.equal(blocked.status, 403);

  const noAi = await request('/api/admin/code/propose', {
    method: 'POST',
    cookie: adminCookie,
    body: { path: 'public/index.html', instruction: 'Cambia el texto de la portada' }
  });
  assert.equal(noAi.status, 503);

  const publish = await request('/api/admin/code/publish', {
    method: 'POST',
    cookie: adminCookie,
    body: { proposalId: 'no-existe', confirm: 'PUBLICAR' }
  });
  assert.equal(publish.status, 404);

  const apply = await request('/api/admin/code/apply', {
    method: 'POST',
    cookie: adminCookie,
    body: { proposalId: 'no-existe' }
  });
  assert.equal(apply.status, 404);
});

test('el administrador puede cerrar sesión y deja de ver el panel', async () => {
  const loggedOut = await request('/api/admin/logout', { method: 'POST', cookie: adminCookie });
  assert.equal(loggedOut.status, 200);
  const afterLogout = await request('/api/admin/status', { cookie: adminCookie });
  assert.equal(afterLogout.body.admin, false);
});
