import express from 'express';
import compression from 'compression';
import cors from 'cors';
import path from 'path';
import fs from 'node:fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import apiRouter from './src/routes/api.js';
import sintomasRouter from './src/routes/sintomas.js';
import forumRouter from './src/routes/forum.js';
import garageRouter from './src/routes/garage.js';
import testigosRouter from './src/routes/testigos.js';
import tutorialsRouter from './src/routes/tutorials.js';
import paymentsRouter from './src/routes/payments.js';
import pricesRouter from './src/routes/prices.js';
import seoRouter from './src/routes/seo.js';
import affiliatesRouter from './src/routes/affiliates.js';
import proteccionRouter from './src/routes/proteccion.js';
import ttsRouter from './src/routes/tts.js';
import rutaRouter from './src/routes/ruta.js';
import adminRouter from './src/routes/admin.js';
import telemetryRouter from './src/routes/telemetry.js';
import { startPriceSync } from './src/lib/price_sync.js';
import { installShutdownBackup, backupStatus } from './src/lib/db_persist.js';
import { ensureBootstrapAdmin, ensureEnvAdmin, recordVisit, userFromSession } from './src/lib/forum_db.js';

dotenv.config();

// La cuenta admin se crea/verifica desde el servidor, nunca desde un formulario
// público. Si no hay variables y la base está vacía en producción, se genera
// una contraseña aleatoria y se muestra una sola vez en el log de arranque.
try {
  const envAdmin = ensureEnvAdmin();
  if (envAdmin) console.log(`[admin] cuenta administradora asegurada: ${envAdmin.username}`);
  const bootstrap = ensureBootstrapAdmin();
  if (bootstrap) {
    console.warn('============================================================');
    console.warn('[admin] No había administrador. Cuenta de arranque creada:');
    console.warn(`[admin]   usuario: ${bootstrap.user.username}`);
    console.warn(`[admin]   contraseña: ${bootstrap.password}`);
    console.warn('[admin] Cámbiala definiendo ADMIN_USERNAME y ADMIN_PASSWORD en el servidor.');
    console.warn('============================================================');
  }
} catch (error) {
  console.error(`[admin] No se pudo preparar la cuenta administradora: ${error.message}`);
}
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

// Verificación de Android: la app solo abre el dominio sin barra de direcciones
// si este archivo declara la huella SHA-256 de su firma. La huella es pública y
// vive en data/android.json; la variable de entorno la sustituye cuando se usa
// Play App Signing (la clave que firma en Play no es la del APK local).
let androidConfig = {};
try {
  androidConfig = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'android.json'), 'utf8'));
} catch {
  androidConfig = {};
}
const ANDROID_PACKAGE_NAME = process.env.ANDROID_PACKAGE_NAME || androidConfig.packageName || 'com.diagnosticomecanica.app';
const ANDROID_ENV_FINGERPRINTS = String(process.env.ANDROID_SHA256_FINGERPRINT || '')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);
const ANDROID_SHA256_FINGERPRINTS = ANDROID_ENV_FINGERPRINTS.length
  ? ANDROID_ENV_FINGERPRINTS
  : (Array.isArray(androidConfig.sha256Fingerprints) ? androidConfig.sha256Fingerprints : []);

app.disable('x-powered-by');

// X-Request-Id: identifica cada petición para correlacionar logs.
app.use((req, res, next) => {
  const id = req.headers['x-request-id'] || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
});
app.use(compression());
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
app.use(express.json({
  limit: '16mb',
  verify: (req, _res, buf) => { req.rawBody = buf; }
}));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket.remoteAddress || '';
}

function sessionUser(req) {
  const raw = String(req.headers.cookie || '');
  const part = raw.split(';').map(value => value.trim()).find(value => value.startsWith('dym_forum_session='));
  if (!part) return null;
  try {
    return userFromSession(decodeURIComponent(part.slice('dym_forum_session='.length)));
  } catch {
    return null;
  }
}

// Visitas reales (sin IP): solo páginas, nunca API ni recursos. Las del admin
// se descartan dentro de recordVisit para que no contaminen las métricas.
app.use((req, _res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api') && !/\.[a-z0-9]+$/i.test(req.path)) {
    recordVisit({
      path: req.path,
      ip: clientIp(req),
      userAgent: req.headers['user-agent'],
      referrer: req.headers.referer,
      country: req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || '',
      user: sessionUser(req)
    });
  }
  next();
});

app.use((req, res, next) => {
  // Render termina el TLS en su proxy: se fuerza HTTPS también desde aquí.
  if (req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // microphone=(self) es obligatorio: con microphone=() el navegador bloquea
  // getUserMedia en toda la web, aunque el usuario conceda el permiso.
  res.setHeader('Permissions-Policy', 'geolocation=(self), microphone=(self), camera=(self)');
  next();
});

app.use('/api', telemetryRouter);
app.use('/api/forum', forumRouter);
// Acceso propio del administrador: alta única y login solo para el rol admin.
app.use('/api/admin', adminRouter);
app.use('/api/garage', garageRouter);
app.use('/api/testigos', testigosRouter);
app.use('/api/tutorials', tutorialsRouter);
app.use('/api/payments', paymentsRouter);
app.use('/api/prices', pricesRouter);
app.use('/api/afiliados', affiliatesRouter);
app.use('/api/proteccion', proteccionRouter);
// Voz de Maya cuando el teléfono no trae voces del sistema instaladas.
app.use('/api/tts', ttsRouter);
// Mapa, GPS, navegación giro a giro y radares de OpenStreetMap.
app.use('/api/ruta', rutaRouter);
app.use('/api', apiRouter);
app.use('/api/sintomas', sintomasRouter);
// Páginas con URL propia para buscadores. Va antes del estático porque también
// sirve el /sitemap.xml generado (debe sustituir al archivo fijo).
app.use(seoRouter);

app.get('/.well-known/assetlinks.json', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/json').send(JSON.stringify([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: ANDROID_PACKAGE_NAME,
      sha256_cert_fingerprints: ANDROID_SHA256_FINGERPRINTS
    }
  }]));
});

// El service worker debe poder actualizarse aunque el resto del sitio se cachee.
app.get('/sw.js', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-cache');
  next();
});

// Descarga directa: Android reconoce el tipo MIME y abre el instalador en vez
// de dejar el archivo suelto en la carpeta de Descargas.
app.get('/descargar', (_req, res) => {
  const apk = path.join(__dirname, 'public', 'download', 'Diagnostico-Mecanica.apk');
  if (!fs.existsSync(apk)) {
    return res.status(404).send('La app todavía no está disponible. Vuelve a intentarlo en unos minutos.');
  }
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="Diagnostico-Mecanica.apk"');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(apk);
});

// El panel de afiliados es interno: sin sesión de administrador no existe.
// Se protege antes del estático porque también se sirve como /panel-afiliados.
app.get(['/panel-afiliados.html', '/panel-afiliados'], (req, res, next) => {
  try {
    let token = '';
    for (const part of String(req.headers.cookie || '').split(';')) {
      const [key, ...rest] = part.trim().split('=');
      if (key === 'dym_forum_session') { token = decodeURIComponent(rest.join('=') || ''); break; }
    }
    const user = token ? userFromSession(token) : null;
    if (user && user.role === 'admin' && !user.banned) return next();
  } catch { /* sesión inválida: se trata como anónimo */ }
  return res.status(404).send('<!doctype html><html lang="es"><meta charset="utf-8"><title>404 · Recurso no encontrado</title><p>Recurso no encontrado.</p></html>');
});

app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0,
  extensions: ['html'],
  // El HTML no se cachea: la app Android (TWA) no tiene Ctrl+F5 y se quedaría
  // con un index antiguo que apunta a CSS/JS ya corregidos. Los assets sí se
  // cachean una hora; el index se revalida por ETag (304 si no cambió).
  setHeaders(res, filePath) {
    if (/\.html?$/i.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  }
}));

// Solo las rutas de la aplicación devuelven la página principal. Una petición
// a un archivo con extensión (js, css, imagen, modelo...) que no existe debe
// dar 404: si devolviera index.html, un recurso roto pasaría por correcto y el
// navegador intentaría ejecutar HTML como JavaScript.
const ASSET_PATH = /\.(?:js|mjs|css|map|png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf|otf|eot|glb|gltf|bin|wasm|json|txt|xml|pdf|mp4|webm|apk|aab)$/i;

app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
  if (ASSET_PATH.test(req.path)) return next();
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Recurso no encontrado' }));
app.use((req, res) => {
  res.status(404).send('<!doctype html><html lang="es"><meta charset="utf-8"><title>404 · Recurso no encontrado</title><p>Recurso no encontrado.</p></html>');
});
app.use((err, req, res, _next) => {
  // Errores del cliente: no son fallos del servidor y no deben registrarse como tales.
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'El cuerpo de la petición no es JSON válido' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'El cuerpo de la petición es demasiado grande' });
  }
  console.error(`[ERROR][${req.requestId || '-'}]`, err?.stack || err);
  res.status(500).json({ error: 'Error interno del servidor', request_id: req.requestId || null });
});

app.listen(PORT, HOST, () => {
  console.log('');
  console.log('==========================================');
  console.log(' DIAGNOSTICO Y MECANICA - servidor activo');
  console.log('==========================================');
  console.log(` Local: http://localhost:${PORT}`);
  console.log(` Red:   http://<tu-ip-local>:${PORT}`);
  console.log('');
  const backup = backupStatus();
  console.log(backup.enabled
    ? `[db] copia de seguridad activa en el bucket ${backup.bucket}`
    : '[db] SIN copia en la nube (faltan SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)');
  installShutdownBackup();
  startPriceSync();
});
