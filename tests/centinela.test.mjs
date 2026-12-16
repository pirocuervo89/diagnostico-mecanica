import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { chromium, devices } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const TMP = mkdtempSync(path.join(os.tmpdir(), 'dym-centinela-'));
const PORT = 4162;
const BASE = `http://127.0.0.1:${PORT}`;

let servidor = null;
let navegador = null;

function arrancar() {
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      RUTA_DB_PATH: path.join(TMP, 'ruta.sqlite'),
      FORUM_DB_PATH: path.join(TMP, 'forum.sqlite'),
      FORUM_UPLOAD_DIR: path.join(TMP, 'forum-uploads'),
      GARAGE_UPLOAD_DIR: path.join(TMP, 'garage-uploads'),
      TUTORIAL_DB_PATH: path.join(TMP, 'tutorials.sqlite'),
      AI_PROVIDER: '', AI_API_KEY: '', GROQ_API_KEY: '', OPENROUTER_API_KEY: '',
      MISTRAL_API_KEY: '', CEREBRAS_API_KEY: '', OPENAI_API_KEY: '', GEMINI_API_KEY: '',
      WEB_SEARCH_ENABLED: '0', STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '',
      NODE_ENV: 'test'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  proc.stdout.resume();
  proc.stderr.resume();
  return proc;
}

async function esperarServidor(intentos = 80) {
  for (let i = 0; i < intentos; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch { /* arrancando */ }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('El servidor no arrancó para la prueba del centinela');
}

async function parar(proc) {
  if (!proc) return;
  proc.kill('SIGTERM');
  await new Promise(r => proc.once('exit', r));
}

before(async () => {
  servidor = arrancar();
  await esperarServidor();
});

after(async () => {
  await navegador?.close();
  await parar(servidor);
  rmSync(TMP, { recursive: true, force: true });
});

test('Centinela: interruptor de un toque, clip automático persistente y menú', { timeout: 90000 }, async () => {
  const esRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  navegador = await chromium.launch({
    args: [
      ...(esRoot ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream'
    ]
  });
  const contexto = await navegador.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 } });
  await contexto.grantPermissions(['camera', 'microphone'], { origin: BASE });
  const pagina = await contexto.newPage();

  const errores = [];
  pagina.on('console', m => { if (m.type() === 'error') errores.push(m.text()); });
  pagina.on('pageerror', e => errores.push(`EXCEPCIÓN: ${e}`));

  // La prueba no depende de CDN externos (COCO, fuentes, etc.).
  await pagina.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === BASE) return route.continue();
    return route.fulfill({ status: 204, body: '' });
  });

  const abrirCentinela = async () => {
    await pagina.goto(`${BASE}/?centinela=1&centinelaQa=1`, { waitUntil: 'domcontentloaded' });
    await pagina.waitForTimeout(900);
    const aceptar = pagina.getByRole('button', { name: /ACEPTAR TODAS/i });
    if (await aceptar.count()) await aceptar.first().tap({ timeout: 3000 }).catch(() => {});
    await pagina.waitForSelector('#view-centinela.active', { timeout: 10000 });
    await pagina.waitForFunction(() => window.Centinela && window.CentinelaQA, null, { timeout: 10000 });
    await pagina.waitForFunction(() => /Guardado automático/.test(document.getElementById('centGuardado')?.textContent || ''), null, { timeout: 5000 });
  };

  await abrirCentinela();

  const overflow = await pagina.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `el centinela desborda ${overflow}px a lo ancho en móvil`);

  const toggle = pagina.locator('#centArmar');
  assert.equal(await toggle.getAttribute('role'), 'switch');
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  assert.match(await toggle.innerText(), /Activar Centinela/);
  assert.match(await pagina.locator('#centGuardado').innerText(), /Guardado automático/);
  const cajaToggle = await toggle.boundingBox();
  assert.ok(cajaToggle && cajaToggle.height >= 72, 'el interruptor debe ser un botón grande y fácil de pulsar');
  assert.equal(await pagina.locator('.cent-switch').isVisible(), true);

  // Los ajustes se guardan solos.
  await pagina.selectOption('#centSensibilidad', 'alta');
  await pagina.selectOption('#centDuracion', '30');

  // Un toque activa; otro toque desactiva.
  await toggle.tap();
  await pagina.waitForFunction(() => window.Centinela?.estado?.().armado === true, null, { timeout: 15000 });
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  assert.match(await toggle.innerText(), /Desactivar Centinela/);
  assert.equal(await pagina.locator('#centLive').isVisible(), true);

  // La grabación de prueba se guarda automáticamente al desactivar.
  await pagina.locator('#centProbar').tap();
  await pagina.waitForFunction(() => window.Centinela?.estado?.().grabando === true, null, { timeout: 8000 });
  await pagina.waitForTimeout(900);
  await toggle.tap();
  await pagina.waitForFunction(() => window.Centinela?.estado?.().armado === false, null, { timeout: 10000 });
  await pagina.waitForSelector('.cent-clip', { timeout: 15000 });
  assert.equal(await pagina.locator('#centCount').innerText(), '1');
  assert.match(await pagina.locator('#centGallery').innerText(), /Prueba manual/);
  assert.match(await pagina.locator('.cent-clip a[download]').getAttribute('download'), /\.webm$/);

  // Al recargar siguen el clip y los ajustes: guardado local por dispositivo.
  await abrirCentinela();
  assert.equal(await pagina.locator('#centCount').innerText(), '1');
  assert.equal(await pagina.locator('.cent-clip').count(), 1);
  assert.equal(await pagina.locator('#centSensibilidad').inputValue(), 'alta');
  assert.equal(await pagina.locator('#centDuracion').inputValue(), '30');
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');

  // Si el permiso de avisos ya estaba concedido, «Activar avisos» debe marcar
  // el check y persistirlo (antes se quedaba desmarcado).
  await pagina.evaluate(() => {
    const cfg = JSON.parse(localStorage.getItem('dm_centinela_cfg') || '{}');
    cfg.notificar = false;
    localStorage.setItem('dm_centinela_cfg', JSON.stringify(cfg));
  });
  await abrirCentinela();
  assert.equal(await pagina.locator('#centNotificar').isChecked(), false);
  // Chromium headless no concede notificaciones: se simula un permiso ya dado.
  await pagina.evaluate(() => {
    Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'granted' });
    Notification.requestPermission = async () => 'granted';
  });
  assert.equal(await pagina.evaluate(() => Notification.permission), 'granted');
  await pagina.locator('#centAvisos').tap();
  await pagina.waitForFunction(() => document.getElementById('centNotificar')?.checked === true, null, { timeout: 5000 });
  assert.equal(await pagina.evaluate(() => JSON.parse(localStorage.getItem('dm_centinela_cfg') || '{}').notificar), true);

  // Ocultar Centinela de los menús debe ocultar de verdad las dos entradas.
  await pagina.locator('#tabbarMore').tap();
  await pagina.waitForSelector('#appMenu:not([hidden])');
  const entradaMenu = pagina.locator('#appMenuGrid [data-view="centinela"]');
  assert.equal(await entradaMenu.count(), 1);
  assert.equal(await entradaMenu.isVisible(), true);
  await pagina.keyboard.press('Escape');
  await pagina.waitForSelector('#appMenu', { state: 'hidden' });

  await pagina.locator('#centMostrarMenu').uncheck();
  assert.notEqual(await pagina.locator('#nav [data-cent-menu]').getAttribute('hidden'), null);
  await pagina.locator('#tabbarMore').tap();
  await pagina.waitForSelector('#appMenu:not([hidden])');
  assert.equal(await entradaMenu.isVisible(), false);
  await pagina.keyboard.press('Escape');
  await pagina.waitForSelector('#appMenu', { state: 'hidden' });

  await pagina.locator('#centMostrarMenu').check();
  await pagina.locator('#tabbarMore').tap();
  await pagina.waitForSelector('#appMenu:not([hidden])');
  assert.equal(await entradaMenu.isVisible(), true);
  await pagina.keyboard.press('Escape');

  assert.deepEqual(errores, [], `errores de consola: ${errores.join(' | ')}`);
});
