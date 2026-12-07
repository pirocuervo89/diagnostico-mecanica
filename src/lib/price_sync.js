/**
 * Refresco automático de los precios del catálogo de recambios.
 *
 * - Revisa solo las fichas con ASIN de Amazon y precio viejo (o sin precio).
 * - Nunca inventa cifras: si la ficha no devuelve precio, se deja como está.
 * - Escribe el catálogo de forma atómica (tmp + rename) para que una lectura
 *   a medias no rompa la API.
 * - Un cerrojo evita que dos pasadas (programada y manual) se pisen.
 *
 * Variables de entorno:
 *   PRICE_SYNC=0                 desactiva el refresco automático
 *   PRICE_SYNC_INTERVAL_MIN=15   minutos entre pasadas
 *   PRICE_SYNC_BATCH=100         fichas por pasada
 *   PRICE_SYNC_MAX_AGE_HOURS=12  antigüedad a partir de la cual se refresca
 *
 * Con 100 fichas cada 15 min el catálogo completo (3.152 ASIN) se revisa en
 * unas 8 h, por debajo de la caducidad de 12 h: ningún precio visible queda
 * viejo. En NODE_ENV=test el refresco se desactiva para que las pruebas no
 * golpeen Amazon ni reescriban el catálogo.
 *   PRICE_SYNC_ADMIN_TOKEN=...   exige cabecera x-admin-token en el refresco manual
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const CATALOG_PATH = path.join(DATA_DIR, 'products.json');
const STATE_PATH = path.join(DATA_DIR, 'price-sync-state.json');
const LOCK_PATH = path.join(DATA_DIR, '.price-sync.lock');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const LOCK_STALE_MS = 30 * 60 * 1000;
// Tras un fallo (sin stock, bloqueo, red) no se reintenta la misma ficha en
// cada pasada: se espera este margen y se conserva la última fecha verificada.
const RETRY_FAILED_MS = 6 * 60 * 60 * 1000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function priceSyncConfig() {
  const isTest = String(process.env.NODE_ENV || '').toLowerCase() === 'test';
  const enabled = !isTest && !['0', 'false', 'off', 'no'].includes(String(process.env.PRICE_SYNC ?? '1').toLowerCase());
  return {
    enabled,
    intervalMs: Math.max(5, Number(process.env.PRICE_SYNC_INTERVAL_MIN || 15)) * 60 * 1000,
    batch: Math.max(1, Math.min(200, Number(process.env.PRICE_SYNC_BATCH || 100))),
    maxAgeMs: Math.max(1, Number(process.env.PRICE_SYNC_MAX_AGE_HOURS || 12)) * 60 * 60 * 1000,
    adminToken: String(process.env.PRICE_SYNC_ADMIN_TOKEN || '').trim()
  };
}

/** Convierte "1.234,56 €" o "156,28€" en "1.234,56 €"; devuelve null si no hay cifra. */
export function parsePrice(text) {
  const m = String(text || '').match(/(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})/);
  return m ? `${m[1]},${m[2]} €` : null;
}

export const hasNumericPrice = value => /\d/.test(String(value || ''));

/** Una ficha se refresca si tiene ASIN y su precio falta o ha caducado. */
export function priceIsStale(item, maxAgeMs, now = Date.now()) {
  if (!item || !item.asin) return false;
  // Tras un fallo se respeta la espera antes de volver a consultar la ficha.
  const retryAt = Date.parse(item.priceRetryAfter || '');
  if (Number.isFinite(retryAt) && now < retryAt) return false;
  if (!hasNumericPrice(item.price)) return true;
  const checked = Date.parse(item.priceCheckedAt || '');
  if (!Number.isFinite(checked)) return true;
  return now - checked > maxAgeMs;
}

/** Aplica un precio observado; con precio nulo no toca la ficha. */
export function applyPrice(item, price, source, checkedAt) {
  if (!item || !price) return false;
  item.price = price;
  item.priceCheckedAt = checkedAt;
  item.priceSource = source;
  item.priceStatus = 'verified';
  item.priceSyncError = null;
  item.priceSyncFailedAt = null;
  item.priceRetryAfter = null;
  return true;
}

/**
 * Registra un fallo de consulta sin tocar el precio ni la fecha verificada:
 * así la web puede seguir mostrando el último importe real con su antigüedad
 * y no aparenta estar recién comprobado.
 */
export function markPriceFailure(item, error, now = Date.now()) {
  if (!item) return false;
  item.priceStatus = 'unverified';
  item.priceSyncError = String(error || 'sin precio en la ficha').slice(0, 160);
  item.priceSyncFailedAt = new Date(now).toISOString();
  item.priceRetryAfter = new Date(now + RETRY_FAILED_MS).toISOString();
  return true;
}

/**
 * Extrae el precio de compra actual de la ficha de Amazon. Ignora a propósito
 * los bloques «Nuevos (2) desde X €», el precio recomendado/PVP y las ofertas
 * de otros vendedores: guardarlos hacía que la web mostrara un importe que no
 * era el del botón de compra (p. ej. 305,57 € de otro vendedor en vez de
 * 370,00 €). Si no hay precio de compra claro, devuelve null y no se toca la
 * ficha.
 */
export function extractAmazonPrice(html) {
  const text = String(html || '');
  const blocks = [
    text.match(/id="corePriceDisplay_desktop_feature_div"([\s\S]{0,6000})/)?.[1],
    text.match(/id="corePrice_feature_div"([\s\S]{0,6000})/)?.[1],
    text.match(/id="priceblock_ourprice"[^>]*>([\s\S]{0,160})/)?.[1],
    text.match(/id="price_inside_buybox"[^>]*>([\s\S]{0,160})/)?.[1],
    text.match(/id="newBuyBoxPrice"[^>]*>([\s\S]{0,160})/)?.[1]
  ].filter(Boolean);
  for (const block of blocks) {
    const re = /a-offscreen">([^<]+)</g;
    let match;
    while ((match = re.exec(block))) {
      // El PVP/recomendado va en un span a-text-price: no es el precio de compra.
      const opening = (block.slice(Math.max(0, match.index - 400), match.index).match(/<span[^>]*>/g) || []).slice(-2).join(' ');
      if (/a-text-price|basisPrice/i.test(opening)) continue;
      const before = block.slice(Math.max(0, match.index - 200), match.index).replace(/<[^>]+>/g, ' ');
      if (/Nuevos\s*\(\d+\)\s*desde|desde\s*$|Precio recomendado|\bPVP\b/i.test(before)) continue;
      const price = parsePrice(match[1]);
      if (price) return price;
    }
  }
  return null;
}

export async function fetchAmazonPrice(asin, { fetchImpl = fetch } = {}) {
  const url = `https://www.amazon.es/dp/${encodeURIComponent(asin)}`;
  const res = await fetchImpl(url, {
    headers: {
      'User-Agent': UA,
      'Accept-Language': 'es-ES,es;q=0.9',
      Accept: 'text/html,application/xhtml+xml'
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(25000)
  });
  if (!res.ok) return { error: `HTTP ${res.status}` };
  const html = await res.text();
  const price = extractAmazonPrice(html);
  if (!price) {
    const availability = html.match(/id="availability"([\s\S]{0,800})/)?.[1] || '';
    const unavailable = /No disponible|Sin stock/i.test(availability) || /id="outOfStock"/.test(html);
    return { error: unavailable ? 'sin stock' : 'sin precio de compra en la ficha' };
  }
  return { price };
}

function readCatalogSync() {
  const raw = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.productos;
  return { raw, list };
}

let catalogCache = null;

/** Catálogo con caché por mtime/tamaño (para la API de precios). */
export function readCatalog() {
  const stat = fs.statSync(CATALOG_PATH);
  const stateSig = priceStateSignature();
  if (catalogCache && catalogCache.mtimeMs === stat.mtimeMs && catalogCache.size === stat.size && catalogCache.stateSig === stateSig) {
    return catalogCache.data;
  }
  const data = readCatalogSync();
  applyPriceState(data.raw);
  catalogCache = { mtimeMs: stat.mtimeMs, size: stat.size, stateSig, data };
  return data;
}

export function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

/**
 * Fechas, estado y error del refresco de cada ficha. Viven en el estado
 * (data/price-sync-state.json, fuera de Git), no en el catálogo: así
 * `data/products.json` solo cambia cuando cambia un precio de verdad y las
 * comprobaciones sin novedades no dejan el archivo sucio.
 */
function stateItemToFields(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const fields = {};
  if ('checkedAt' in meta) fields.priceCheckedAt = meta.checkedAt;
  if ('status' in meta) fields.priceStatus = meta.status;
  if ('error' in meta) fields.priceSyncError = meta.error;
  if ('failedAt' in meta) fields.priceSyncFailedAt = meta.failedAt;
  if ('retryAfter' in meta) fields.priceRetryAfter = meta.retryAfter;
  return Object.keys(fields).length ? fields : null;
}

function fieldsToStateItem(item) {
  return {
    checkedAt: item.priceCheckedAt ?? null,
    status: item.priceStatus ?? null,
    error: item.priceSyncError ?? null,
    failedAt: item.priceSyncFailedAt ?? null,
    retryAfter: item.priceRetryAfter ?? null
  };
}

/** Ficha con las fechas y el estado del último refresco, sin mutar la guardada. */
export function withPriceState(item, meta) {
  const fields = stateItemToFields(meta);
  return fields ? { ...item, ...fields } : { ...item };
}

/** Superpone el estado del refresco sobre un catálogo ya leído. */
export function applyPriceState(raw) {
  const list = Array.isArray(raw) ? raw : raw?.productos;
  const items = readState().items;
  if (!Array.isArray(list) || !items || typeof items !== 'object') return raw;
  for (const item of list) {
    if (!item || !item.id) continue;
    const fields = stateItemToFields(items[item.id]);
    if (fields) Object.assign(item, fields);
  }
  return raw;
}

/** Huella del estado para invalidar las cachés que leen el catálogo. */
export function priceStateSignature() {
  try {
    const stat = fs.statSync(STATE_PATH);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return '';
  }
}

async function writeState(patch) {
  const current = readState();
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
  // `items` se acumula: cada pasada añade o actualiza sus fichas sin perder
  // las anteriores.
  next.items = { ...(current.items || {}), ...(patch.items || {}) };
  await fsp.writeFile(STATE_PATH, JSON.stringify(next, null, 2) + '\n');
}

function pidIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: el proceso existe aunque no sea nuestro usuario.
    return err.code === 'EPERM';
  }
}

async function acquireLock() {
  try {
    const raw = await fsp.readFile(LOCK_PATH, 'utf8').catch(() => '');
    const pid = Number(String(raw).match(/^\s*(\d+)/)?.[1] || 0);
    const stat = await fsp.stat(LOCK_PATH).catch(() => null);
    const fresh = stat && Date.now() - stat.mtimeMs < LOCK_STALE_MS;
    // Un lock reciente de un proceso que ya no existe (reinicio, cuelgue) se
    // libera al instante en vez de bloquear el refresco hasta 30 minutos.
    if (fresh && pid && pid !== process.pid && pidIsAlive(pid)) return false;
    await fsp.rm(LOCK_PATH, { force: true });
  } catch { /* no existe: libre */ }
  await fsp.writeFile(LOCK_PATH, `${process.pid} ${new Date().toISOString()}\n`);
  return true;
}

async function releaseLock() {
  await fsp.rm(LOCK_PATH, { force: true });
}

let running = false;

export function isRunning() {
  return running;
}

/**
 * Una pasada de refresco. Devuelve un resumen con lo comprobado y actualizado.
 * `limit` limita las fichas de esta pasada (las más antiguas van primero).
 */
export async function runPriceSync({ limit, maxAgeMs, fetchImpl, dry = false, log = () => {} } = {}) {
  if (running) return { skipped: 'running' };
  const cfg = priceSyncConfig();
  const age = Number.isFinite(maxAgeMs) ? maxAgeMs : cfg.maxAgeMs;
  running = true;
  let locked = false;
  try {
    locked = await acquireLock();
    if (!locked) return { skipped: 'locked' };

    const { raw, list } = readCatalogSync();
    const stateItems = readState().items || {};
    // Se decide la caducidad sobre copias con las fechas del estado: así se
    // respetan los reintentos pendientes sin tocar el catálogo guardado.
    const candidates = list
      .map(item => withPriceState(item, item && stateItems[item.id]))
      .filter(item => priceIsStale(item, age))
      .sort((a, b) => String(a.priceCheckedAt || '').localeCompare(String(b.priceCheckedAt || '')))
      .slice(0, limit || cfg.batch);

    if (!candidates.length) {
      await writeState({ lastRun: new Date().toISOString(), checked: 0, updated: 0, remaining: 0, error: null });
      return { checked: 0, updated: 0, remaining: 0 };
    }

    const originalById = new Map(list.map(item => [item && item.id, item]));
    let updated = 0;
    let changed = 0;
    const failures = [];
    const metaUpdates = {};

    for (const [index, item] of candidates.entries()) {
      try {
        const { price, error } = await fetchAmazonPrice(item.asin, { fetchImpl });
        if (price) {
          applyPrice(item, price, `Amazon.es · ${item.asin}`, new Date().toISOString());
          updated += 1;
          const target = originalById.get(item.id);
          if (target && (String(target.price ?? '') !== price || String(target.priceSource ?? '') !== item.priceSource)) {
            // Al catálogo solo viaja el precio; fechas y errores van al estado.
            target.price = price;
            target.priceSource = item.priceSource;
            target.priceStatus = 'verified';
            changed += 1;
          }
        } else {
          markPriceFailure(item, error);
          failures.push({ id: item.id, error });
        }
        log(`[${index + 1}/${candidates.length}] ${price || error} · ${String(item.name).slice(0, 50)}`);
      } catch (err) {
        markPriceFailure(item, err.message);
        failures.push({ id: item.id, error: err.message });
        log(`[${index + 1}/${candidates.length}] error de red · ${String(item.name).slice(0, 50)}`);
      }
      if (item.id) metaUpdates[item.id] = fieldsToStateItem(item);
      await sleep(700 + Math.random() * 500);
    }

    // Un fallo o una comprobación sin cambios no reescribe el catálogo: solo
    // se guarda cuando hay un precio nuevo, así Git no acumula commits de
    // fechas.
    if (!dry && changed) {
      const tmp = `${CATALOG_PATH}.tmp-${process.pid}`;
      await fsp.writeFile(tmp, JSON.stringify(raw, null, 2) + '\n');
      await fsp.rename(tmp, CATALOG_PATH);
      catalogCache = null;
    }

    const remaining = list
      .map(item => withPriceState(item, item && (metaUpdates[item.id] || stateItems[item.id])))
      .filter(item => priceIsStale(item, age)).length;
    await writeState({
      lastRun: new Date().toISOString(),
      checked: candidates.length,
      updated,
      remaining,
      failed: failures.length,
      failures: failures.slice(0, 20),
      error: null,
      items: metaUpdates
    });
    return { checked: candidates.length, updated, remaining, failed: failures.length };
  } catch (err) {
    await writeState({ error: err.message, lastRun: new Date().toISOString() });
    throw err;
  } finally {
    running = false;
    if (locked) await releaseLock();
  }
}

/** Resumen ligero para /api/prices/status. */
export function priceSyncStatus() {
  const cfg = priceSyncConfig();
  let total = 0;
  let withAsin = 0;
  let stale = 0;
  let priced = 0;
  let unverified = 0;
  let oldestCheckedAt = '';
  try {
    const { list } = readCatalog();
    total = list.length;
    for (const item of list) {
      if (hasNumericPrice(item.price)) priced += 1;
      if (item.asin) withAsin += 1;
      if (item.priceStatus === 'unverified') unverified += 1;
      if (priceIsStale(item, cfg.maxAgeMs)) stale += 1;
      const checked = Date.parse(item.priceCheckedAt || '');
      if (Number.isFinite(checked) && (!oldestCheckedAt || checked < Date.parse(oldestCheckedAt))) {
        oldestCheckedAt = item.priceCheckedAt;
      }
    }
  } catch { /* catálogo ilegible */ }
  // `items` guarda una entrada por ficha: no se devuelve en el resumen.
  const { items: _syncItems, ...stateSummary } = readState();
  return {
    ...cfg,
    adminToken: undefined,
    requiresToken: Boolean(cfg.adminToken),
    running,
    total,
    withAsin,
    priced,
    stale,
    unverified,
    oldestCheckedAt: oldestCheckedAt || null,
    // Horas que tarda una vuelta completa al catálogo con la cadencia actual.
    cycleHours: Math.round((total / Math.max(1, cfg.batch)) * (cfg.intervalMs / 3600000) * 10) / 10,
    ...stateSummary
  };
}

let schedulerStarted = false;

/** Arranca el refresco periódico. Es idempotente y no bloquea el arranque. */
export function startPriceSync({ log = console.log } = {}) {
  const cfg = priceSyncConfig();
  if (!cfg.enabled || schedulerStarted) return;
  schedulerStarted = true;

  const tick = async () => {
    try {
      const res = await runPriceSync({ log });
      if (res?.checked) log(`[precios] ${res.updated}/${res.checked} actualizados · quedan ${res.remaining}`);
    } catch (err) {
      log(`[precios] error: ${err.message}`);
    }
  };

  // Se espera un poco para no competir con el arranque del servidor.
  const first = setTimeout(tick, 20 * 1000);
  const timer = setInterval(tick, cfg.intervalMs);
  first.unref?.();
  timer.unref?.();
  log(`[precios] refresco automático activo: ${cfg.batch} fichas cada ${Math.round(cfg.intervalMs / 60000)} min · caducidad ${Math.round(cfg.maxAgeMs / 3600000)} h`);
}
