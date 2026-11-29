import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { localidadDe, mapearGeocode } from '../lib/ruta_geo.js';

// La sección «Ruta» usa datos libres de OpenStreetMap. Las peticiones salen
// del servidor y no del móvil por dos motivos: Nominatim exige un User-Agent
// identificable (el navegador no deja cambiarlo) y así se puede cachear para no
// castigar los servicios públicos con cada búsqueda.

const router = express.Router();

// Los avisos de la comunidad tienen que sobrevivir a un reinicio de Render:
// se guardan en SQLite, igual que el foro y el garaje. Si el disco no se puede
// abrir, la app sigue funcionando solo con memoria.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.resolve(process.env.RUTA_DB_PATH || path.join(__dirname, '..', '..', 'data', 'ruta.sqlite'));
let db = null;
try {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS ruta_avisos (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      label TEXT NOT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      creado INTEGER NOT NULL,
      expira INTEGER NOT NULL,
      confirmaciones INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS idx_ruta_avisos_expira ON ruta_avisos(expira);
  `);
} catch (error) {
  db = null;
  console.warn('[ruta] avisos sin persistencia:', error.message);
}

const UA = 'DiagnosticoYMecanica/1.0 (https://diagnostico-mecanica.onrender.com)';
const cache = new Map(); // clave -> { at, ttl, data }

function recordar(clave, ttl, data) {
  cache.set(clave, { at: Date.now(), ttl, data });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
}

function leer(clave) {
  const hit = cache.get(clave);
  if (!hit) return null;
  if (Date.now() - hit.at > hit.ttl) { cache.delete(clave); return null; }
  return hit.data;
}

async function pedirJson(url, ms = 9000) {
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(ms)
  });
  if (!r.ok) {
    const error = new Error(`upstream ${r.status}`);
    error.status = r.status;
    throw error;
  }
  return r.json();
}

// Un 429 o un 5xx de Nominatim/OSRM suele ser pasajero. Se reintenta una vez
// a los 400 ms; un 4xx de consulta no se repite porque daría lo mismo.
async function pedirJsonReintento(url, ms = 12000) {
  try {
    return await pedirJson(url, ms);
  } catch (error) {
    const status = Number(error.status) || 0;
    if (status && status !== 429 && status < 500) throw error;
    await new Promise(listo => setTimeout(listo, 400));
    return pedirJson(url, ms);
  }
}

const num = (v, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

// ------------------------------------------------- avisos de la comunidad
// Lo que en Waze pone la gente: accidentes, retenciones, obras, controles...
// Sin cuentas ni base de datos: se guardan en memoria del servidor, caducan
// solos y se limitan por IP. Nunca se presentan como información oficial.
const TIPOS_AVISO = {
  accidente: { label: 'Accidente', ttl: 2 * 3600000 },
  retencion: { label: 'Retención', ttl: 45 * 60000 },
  obra: { label: 'Obras', ttl: 8 * 3600000 },
  policia: { label: 'Control policial', ttl: 60 * 60000 },
  peligro: { label: 'Peligro en la vía', ttl: 2 * 3600000 },
  vehiculo: { label: 'Vehículo averiado', ttl: 2 * 3600000 },
  objeto: { label: 'Objeto en la calzada', ttl: 2 * 3600000 },
  clima: { label: 'Mal tiempo', ttl: 3 * 3600000 }
};
const comunitarios = new Map();
const ultimoPorIp = new Map();
const MAX_COMUNITARIOS = 500;

// Al arrancar se recupera lo que siga vivo; lo caducado se borra.
if (db) {
  try {
    db.prepare('DELETE FROM ruta_avisos WHERE expira <= ?').run(Date.now());
    for (const fila of db.prepare('SELECT * FROM ruta_avisos').all()) {
      comunitarios.set(fila.id, { ...fila, name: fila.name || '' });
    }
  } catch (error) {
    console.warn('[ruta] no se pudieron recuperar los avisos:', error.message);
  }
}

function guardarEnDb(aviso) {
  if (!db) return;
  try {
    db.prepare(`INSERT INTO ruta_avisos (id, kind, label, lat, lon, name, creado, expira, confirmaciones)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET expira = excluded.expira, confirmaciones = excluded.confirmaciones`)
      .run(aviso.id, aviso.kind, aviso.label, aviso.lat, aviso.lon, aviso.name || '',
        aviso.creado, aviso.expira, aviso.confirmaciones);
  } catch (error) {
    console.warn('[ruta] no se pudo guardar el aviso:', error.message);
  }
}

function borrarDeDb(id) {
  if (!db) return;
  try { db.prepare('DELETE FROM ruta_avisos WHERE id = ?').run(id); } catch (_e) { /* da igual */ }
}

function distanciaMetros(aLat, aLon, bLat, bLon) {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function limpiarComunitarios() {
  const ahora = Date.now();
  for (const [id, aviso] of comunitarios) {
    if (aviso.expira > ahora) continue;
    comunitarios.delete(id);
    borrarDeDb(id);
  }
  for (const [ip, ts] of ultimoPorIp) if (ahora - ts > 10 * 60000) ultimoPorIp.delete(ip);
}

function comunitariosCerca(lat, lon, radio) {
  limpiarComunitarios();
  const ahora = Date.now();
  const salida = [];
  for (const aviso of comunitarios.values()) {
    if (distanciaMetros(lat, lon, aviso.lat, aviso.lon) > radio) continue;
    salida.push({ ...aviso, origen: 'comunidad', edadMs: ahora - aviso.creado });
  }
  return salida.sort((a, b) => b.creado - a.creado);
}

function conComunidad(listaOsm, lat, lon, radio) {
  return [...comunitariosCerca(lat, lon, radio), ...listaOsm];
}

router.use(express.json({ limit: '8kb' }));

// ---------------------------------------------------------------- geocodificar
router.get('/geocode', async (req, res) => {
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (q.length < 3) return res.status(400).json({ error: 'Escribe al menos 3 letras' });

  // La posición del coche sesga los resultados: «Calle Libertad» no debe
  // llevar a otra provincia solo porque Nominatim la ordene así.
  const lat = num(req.query.lat, -90, 90);
  const lon = num(req.query.lon, -180, 180);
  const pos = lat !== null && lon !== null ? { lat, lon } : null;
  const clave = `geo|${q.toLowerCase()}|${pos ? `${lat.toFixed(2)},${lon.toFixed(2)}` : 'sin'}`;
  const guardado = leer(clave);
  if (guardado) return res.json({ results: guardado, cached: true });

  const consultar = async (texto, conPais) => {
    let url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=10&accept-language=es&addressdetails=1&namedetails=1&dedupe=1${conPais ? '&countrycodes=es' : ''}&q=${encodeURIComponent(texto)}`;
    if (pos) {
      const d = 0.45;
      url += `&viewbox=${(lon - d).toFixed(4)},${(lat + d).toFixed(4)},${(lon + d).toFixed(4)},${(lat - d).toFixed(4)}&bounded=0`;
    }
    return mapearGeocode(await pedirJsonReintento(url, 12000), q, pos);
  };

  // Photon es el respaldo cuando Nominatim limita o falla. Devuelve GeoJSON;
  // se traduce al mismo formato que ya entiende mapearGeocode.
  const consultarPhoton = async () => {
    let url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lang=es&limit=10`;
    if (pos) url += `&lat=${pos.lat}&lon=${pos.lon}`;
    const datos = await pedirJsonReintento(url, 12000);
    const items = (Array.isArray(datos?.features) ? datos.features : []).map(f => {
      const p = f.properties || {};
      const coords = f.geometry?.coordinates || [];
      const calle = p.street || '';
      const numero = p.housenumber || '';
      return {
        lat: coords[1],
        lon: coords[0],
        name: p.name || calle || p.city || '',
        display_name: [p.name, calle && numero ? `${calle} ${numero}` : calle, p.city, p.state, p.country]
          .filter(Boolean).join(', '),
        type: p.osm_value || p.type || '',
        category: p.osm_key || '',
        address: {
          road: calle,
          house_number: numero,
          city: p.city || p.district || '',
          postcode: p.postcode || '',
          country: p.country || ''
        },
        namedetails: { name: p.name || '' },
        importance: Number(p.importance) || 0
      };
    }).filter(x => Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lon)));
    return mapearGeocode(items, q, pos);
  };

  try {
    let results = [];
    let servicioOk = false;
    try {
      results = await consultar(q, true);
      // Si en España no hay nada, se abre la búsqueda al resto del mundo.
      if (!results.length) results = await consultar(q, false);
      servicioOk = true;
    } catch (_e) {
      // Nominatim caído o limitado: se prueba el respaldo antes de rendirse.
    }
    // «Hospital La Paz» devuelve paradas de bus; el hospital real se llama
    // «Hospital Universitario La Paz» y a veces «Ciudad Sanitaria La Paz».
    // Si no ha aparecido ningún POI, se prueba esa variante oficial.
    if (/\b(hospital|clinic[a]?|urgencias|ambulatorio)\b/i.test(q) && !results.some(r => r.kind === 'poi')) {
      const resto = q.replace(/\b(hospital|clinic[a]?|urgencias|ambulatorio)\b/gi, ' ').replace(/\s+/g, ' ').trim();
      if (resto && !/universitario/i.test(resto)) {
        try {
          const ampliados = await consultar(`Hospital Universitario ${resto}`, true);
          if (ampliados.length) {
            results = results.concat(ampliados);
            servicioOk = true;
          }
        } catch (_e) { /* se queda con los resultados base */ }
      }
    }
    if (!results.length) {
      try {
        results = await consultarPhoton();
        servicioOk = true;
      } catch (_e) { /* sin respaldo disponible */ }
    }
    const vistos = new Set();
    results = results
      .filter(r => {
        const clavePunto = `${r.lat.toFixed(5)},${r.lon.toFixed(5)}`;
        if (vistos.has(clavePunto)) return false;
        vistos.add(clavePunto);
        return true;
      })
      .sort((a, b) => b.puntos - a.puntos)
      .slice(0, 8)
      .map(({ puntos, ...r }) => r);

    if (!results.length && !servicioOk) {
      return res.status(502).json({ error: 'No se pudo buscar el destino ahora mismo' });
    }
    if (!results.length) {
      // Caché negativa corta: evita repetir la misma consulta sin resultado.
      recordar(clave, 30 * 1000, []);
      return res.json({ results: [] });
    }
    recordar(clave, 60 * 60 * 1000, results);
    res.json({ results });
  } catch (_e) {
    res.status(502).json({ error: 'No se pudo buscar el destino ahora mismo' });
  }
});

// --------------------------------------------------------------- localidad
// El modo 3D necesita saber en qué pueblo está para poner su nombre real en el
// cartel de entrada. Se consulta al servidor, que cachea por kilómetro y así no
// castiga a Nominatim con una petición por fotograma.
router.get('/localidad', async (req, res) => {
  const lat = num(req.query.lat, -90, 90);
  const lon = num(req.query.lon, -180, 180);
  if (lat === null || lon === null) return res.status(400).json({ error: 'Faltan coordenadas' });

  const clave = `loc|${lat.toFixed(2)},${lon.toFixed(2)}`;
  const guardado = leer(clave);
  if (guardado) return res.json({ localidad: guardado.vacio ? null : guardado, cached: true });

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14&addressdetails=1&accept-language=es`;
    const datos = await pedirJsonReintento(url, 9000);
    const localidad = localidadDe(datos);
    if (!localidad) {
      // Una celda sin núcleo de población se recuerda unos minutos: el 3D no
      // debe convertirla en una petición a Nominatim cada pocos segundos.
      recordar(clave, 10 * 60 * 1000, { vacio: true });
      return res.json({ localidad: null });
    }
    recordar(clave, 12 * 60 * 60 * 1000, localidad);
    return res.json({ localidad });
  } catch (_e) {
    return res.status(502).json({ error: 'No se pudo identificar la localidad' });
  }
});

// -------------------------------------------------------------------- ruta
router.get('/route', async (req, res) => {
  const [fLat, fLon] = String(req.query.from || '').split(',').map(Number);
  const [tLat, tLon] = String(req.query.to || '').split(',').map(Number);
  if (![fLat, fLon, tLat, tLon].every(Number.isFinite)) {
    return res.status(400).json({ error: 'Coordenadas no válidas' });
  }

  const clave = `ruta|${fLat.toFixed(4)},${fLon.toFixed(4)}|${tLat.toFixed(4)},${tLon.toFixed(4)}`;
  const guardado = leer(clave);
  // La caché guarda el objeto completo {route, routes}: al devolverlo había
  // que abrirlo, no envolverlo otra vez, o la segunda consulta llegaba sin
  // geometría y el mapa decía que el servicio no respondía.
  if (guardado) return res.json({ route: guardado.route, routes: guardado.routes, snap: guardado.snap, cached: true });

  try {
    // alternatives: hasta tres caminos para que el usuario elija. OJO: el OSRM
    // público rechaza `annotations=maxspeed` y `exclude` (400); el límite de la
    // vía se obtiene de los tags de OpenStreetMap en /avisos.
    const url = `https://router.project-osrm.org/route/v1/driving/${fLon},${fLat};${tLon},${tLat}?overview=full&geometries=geojson&steps=true&alternatives=true&continue_straight=true`;
    const datos = await pedirJson(url, 14000);
    // OSRM devuelve `code` incluso con HTTP 200: NoRoute/NoSegment no son
    // fallos del servicio, son destinos sin acceso por carretera.
    if (datos?.code === 'NoRoute') {
      return res.status(404).json({ error: 'No hay ruta por carretera hasta ese punto' });
    }
    if (datos?.code === 'NoSegment') {
      return res.status(422).json({ error: 'Ese destino no está cerca de una carretera' });
    }
    if (!Array.isArray(datos?.routes) || !datos.routes.length) {
      return res.status(404).json({ error: 'No hay ruta por carretera hasta ese punto' });
    }

    const normalizar = ruta => {
      const steps = [];
      (ruta.legs?.[0]?.steps || []).forEach(s => {
        const m = s.maneuver || {};
        steps.push({
          type: m.type || 'continue',
          modifier: m.modifier || '',
          name: s.name || '',
          ref: String(s.ref || m.ref || '').trim(),
          exit: Number.isFinite(m.exit) ? m.exit : null,
          distance: Math.round(s.distance || 0),
          lat: m.location?.[1],
          lon: m.location?.[0]
        });
      });

      // Los límites de la vía vienen de /avisos (tags maxspeed de OSM).
      const limits = [];

      return {
        distance: Math.round(ruta.distance || 0),
        duration: Math.round(ruta.duration || 0),
        geometry: (ruta.geometry?.coordinates || []).map(c => [c[1], c[0]]),
        steps,
        limits
      };
    };

    const routes = datos.routes.slice(0, 3).map(normalizar);
    // `distance` es lo que OSRM ha tenido que mover el punto para engancharlo
    // a la red viaria. Si es grande, el destino está lejos de la carretera.
    const snap = (datos.waypoints || []).map(w => ({
      distance: Math.round(w.distance || 0),
      name: w.name || '',
      lat: w.location?.[1],
      lon: w.location?.[0]
    }));
    const salida = { route: routes[0], routes, snap };

    recordar(clave, 15 * 60 * 1000, salida);
    res.json(salida);
  } catch (_e) {
    res.status(502).json({ error: 'El servicio de rutas no responde. Inténtalo en un momento.' });
  }
});

// ------------------------------------------------------------------ radares
// OpenStreetMap tiene los radares fijos mapeados. No es el aviso en tiempo real
// de Waze: son los puntos conocidos y su velocidad, que es lo que se puede usar
// gratis y sin depender de otra app.
router.get('/avisos', async (req, res) => {
  const lat = num(req.query.lat, -90, 90);
  const lon = num(req.query.lon, -180, 180);
  const radio = num(req.query.radio, 500, 12000) || 6000;
  if (lat === null || lon === null) return res.status(400).json({ error: 'Faltan coordenadas' });

  // osm=0 devuelve solo los avisos de la comunidad: sirve para comprobar la
  // función sin depender de Overpass (y para no castigarlo en las pruebas).
  if (req.query.osm === '0') {
    return res.json({ avisos: comunitariosCerca(lat, lon, radio), radares: [], soloComunidad: true });
  }

  const clave = `aviso|${lat.toFixed(2)},${lon.toFixed(2)}|${Math.round(radio / 1000)}`;
  const guardado = leer(clave);
  if (guardado) {
    const avisos = conComunidad(guardado, lat, lon, radio);
    return res.json({ avisos, radares: avisos.filter(a => a.kind === 'radar'), cached: true });
  }

  // Radares fijos, semáforos, obras y peligros señalados en OpenStreetMap. No
  // es el aviso en directo de Waze: es lo que la comunidad tiene mapeado, que
  // se puede usar gratis y sin depender de otra app.
  const consulta = `[out:json][timeout:20];
    (
      node["highway"="speed_camera"](around:${radio},${lat},${lon});
      node["enforcement"="maxspeed"](around:${radio},${lat},${lon});
      node["man_made"="surveillance"]["surveillance:type"="ALPR"](around:${radio},${lat},${lon});
      node["highway"="traffic_signals"](around:${radio},${lat},${lon});
      node["hazard"](around:${radio},${lat},${lon});
      node["highway"="construction"](around:${radio},${lat},${lon});
      way["highway"="construction"](around:${radio},${lat},${lon});
      way["highway"]["maxspeed"](around:${radio},${lat},${lon});
    );
    out center tags 220;`;

  // Overpass rechaza (406) las peticiones sin User-Agent propio y a veces
  // tarda: se prueban dos servidores y, si ambos fallan, se sigue sin radares.
  // Primero los espejos con el planeta completo; osm.ch va al final porque su
  // extracto no cubre bien España y devolvía vacío como si no hubiera nada.
  const servidores = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.osm.ch/api/interpreter'
  ];
  let datos = null;
  for (const servidor of servidores) {
    try {
      const respuesta = await fetch(servidor, {
        method: 'POST',
        headers: {
          'User-Agent': UA,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json'
        },
        body: new URLSearchParams({ data: consulta }),
        signal: AbortSignal.timeout(22000)
      });
      if (!respuesta.ok) continue;
      datos = await respuesta.json();
      break;
    } catch (_e) { /* se prueba el siguiente espejo */ }
  }

  try {
    if (!datos) throw new Error('sin datos');
    const etiquetas = { radar: 'Radar', camara: 'Cámara', obra: 'Obras', senal: 'Semáforo', peligro: 'Peligro', limite: 'Límite' };
    const avisos = (datos?.elements || [])
      .map(n => {
        const lat2 = Number.isFinite(n.lat) ? n.lat : n.center?.lat;
        const lon2 = Number.isFinite(n.lon) ? n.lon : n.center?.lon;
        const t = n.tags || {};
        let kind = '';
        if (t.highway === 'speed_camera' || t.enforcement === 'maxspeed') kind = 'radar';
        else if (t.man_made === 'surveillance') kind = 'camara';
        else if (t.highway === 'traffic_signals') kind = 'senal';
        else if (t.highway === 'construction' || t.construction) kind = 'obra';
        else if (t.hazard) kind = 'peligro';
        else if (t.maxspeed && t.highway) kind = 'limite';
        if (!kind || !Number.isFinite(lat2) || !Number.isFinite(lon2)) return null;
        return {
          id: String(n.id),
          lat: lat2,
          lon: lon2,
          maxspeed: t.maxspeed || '',
          kind,
          label: etiquetas[kind] || 'Aviso',
          name: t.name || t.ref || t.hazard || t.description || ''
        };
      })
      .filter(Boolean);

    recordar(clave, 30 * 60 * 1000, avisos);
    const mezcla = conComunidad(avisos, lat, lon, radio);
    res.json({ avisos: mezcla, radares: mezcla.filter(a => a.kind === 'radar') });
  } catch (_e) {
    // Sin avisos la navegación sigue funcionando: no es un error de la ruta.
    // Se cachea el fallo unos minutos para no castigar a Overpass en cada viaje.
    recordar(clave, 3 * 60 * 1000, []);
    res.json({
      avisos: comunitariosCerca(lat, lon, radio),
      radares: [],
      aviso: 'No se pudieron cargar los avisos de OpenStreetMap ahora mismo'
    });
  }
});

// ------------------------------------------------- reportar / confirmar
router.post('/avisos', (req, res) => {
  const kind = String(req.body?.kind || '').trim();
  const tipo = TIPOS_AVISO[kind];
  if (!tipo) return res.status(400).json({ error: 'Tipo de aviso no válido' });
  const lat = num(req.body?.lat, -90, 90);
  const lon = num(req.body?.lon, -180, 180);
  if (lat === null || lon === null) return res.status(400).json({ error: 'Faltan coordenadas del aviso' });

  const ip = String(req.ip || req.socket?.remoteAddress || 'anon');
  const ahora = Date.now();
  if (ahora - (ultimoPorIp.get(ip) || 0) < 45000) {
    return res.status(429).json({ error: 'Espera un poco antes de mandar otro aviso' });
  }

  limpiarComunitarios();
  if (comunitarios.size >= MAX_COMUNITARIOS) {
    const masViejo = [...comunitarios.entries()].sort((a, b) => a[1].creado - b[1].creado)[0];
    if (masViejo) comunitarios.delete(masViejo[0]);
  }

  const aviso = {
    id: `c${ahora.toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    kind,
    label: tipo.label,
    lat,
    lon,
    name: String(req.body?.nota || '').replace(/\s+/g, ' ').trim().slice(0, 90),
    creado: ahora,
    expira: ahora + tipo.ttl,
    confirmaciones: 1
  };
  comunitarios.set(aviso.id, aviso);
  guardarEnDb(aviso);
  ultimoPorIp.set(ip, ahora);
  res.status(201).json({ aviso: { ...aviso, origen: 'comunidad', edadMs: 0 } });
});

// «Sigue ahí»: cada confirmación alarga un poco la vida del aviso, con techo,
// para que un accidente real no desaparezca al minuto y uno viejo no se eternice.
router.post('/avisos/:id/confirmar', (req, res) => {
  limpiarComunitarios();
  const aviso = comunitarios.get(String(req.params.id || ''));
  if (!aviso) return res.status(404).json({ error: 'Ese aviso ya no está activo' });
  aviso.confirmaciones += 1;
  aviso.expira = Math.min(aviso.expira + 15 * 60000, aviso.creado + 12 * 3600000);
  guardarEnDb(aviso);
  res.json({ aviso: { ...aviso, origen: 'comunidad', edadMs: Date.now() - aviso.creado } });
});

// ------------------------------------------------------- gasolineras cercanas
// Overpass devuelve las gasolineras de OpenStreetMap. El frontend las ordena
// por distancia y permite guardarlas o poner una como destino. No se inventan
// precios: solo se muestra lo que está mapeado.
router.get('/gasolineras', async (req, res) => {
  const lat = num(req.query.lat, -90, 90);
  const lon = num(req.query.lon, -180, 180);
  const radio = num(req.query.radio, 1000, 30000) || 15000;
  if (lat === null || lon === null) return res.status(400).json({ error: 'Faltan coordenadas' });

  const clave = `gas|${lat.toFixed(3)},${lon.toFixed(3)}|${Math.round(radio / 1000)}`;
  const guardado = leer(clave);
  if (guardado) return res.json({ gasolineras: guardado, cached: true });

  const consulta = `[out:json][timeout:18];
    (
      node["amenity"="fuel"](around:${radio},${lat},${lon});
      way["amenity"="fuel"](around:${radio},${lat},${lon});
      relation["amenity"="fuel"](around:${radio},${lat},${lon});
    );
    out center tags 50;`;
  const servidores = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter'
  ];
  let datos = null;
  for (const servidor of servidores) {
    try {
      const respuesta = await fetch(servidor, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ data: consulta }),
        signal: AbortSignal.timeout(9000)
      });
      if (!respuesta.ok) continue;
      datos = await respuesta.json();
      break;
    } catch (_e) { /* se prueba el siguiente espejo */ }
  }

  try {
    if (!datos) throw new Error('sin datos');
    const gasolineras = (datos.elements || [])
      .map(n => {
        const glat = Number.isFinite(n.lat) ? n.lat : n.center?.lat;
        const glon = Number.isFinite(n.lon) ? n.lon : n.center?.lon;
        if (!Number.isFinite(glat) || !Number.isFinite(glon)) return null;
        const t = n.tags || {};
        const calle = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
        const ciudad = t['addr:city'] || t['addr:town'] || t['addr:village'] || '';
        return {
          id: String(n.id),
          name: t.name || t.brand || t.operator || 'Gasolinera',
          brand: t.brand || t.operator || '',
          address: [calle, ciudad].filter(Boolean).join(', '),
          lat: glat,
          lon: glon,
          distance: Math.round(distanciaMetros(lat, lon, glat, glon))
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 20);
    recordar(clave, 20 * 60 * 1000, gasolineras);
    res.json({ gasolineras });
  } catch (_e) {
    // Overpass puede estar saturado. Nominatim ya se usa para las direcciones:
    // se busca «gasolinera» dentro de un recuadro alrededor del coche y se
    // devuelve lo que tenga coordenadas. Es un respaldo, no una fuente oficial.
    try {
      const delta = Math.min(0.22, Math.max(0.03, radio / 111000));
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=20&accept-language=es&countrycodes=es&q=${encodeURIComponent('gasolinera')}&viewbox=${lon - delta},${lat + delta},${lon + delta},${lat - delta}&bounded=1`;
      const nd = await pedirJson(url, 8000);
      const gasolineras = (Array.isArray(nd) ? nd : [])
        .map(n => {
          const glat = Number(n.lat);
          const glon = Number(n.lon);
          if (!Number.isFinite(glat) || !Number.isFinite(glon)) return null;
          const name = n.name || String(n.display_name || '').split(',')[0] || 'Gasolinera';
          return {
            id: `${n.osm_type || 'n'}${n.osm_id || n.place_id}`,
            name,
            brand: '',
            address: String(n.display_name || '').split(',').slice(1, 4).join(', ').trim(),
            lat: glat,
            lon: glon,
            distance: Math.round(distanciaMetros(lat, lon, glat, glon))
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 20);
      if (gasolineras.length) {
        recordar(clave, 10 * 60 * 1000, gasolineras);
        return res.json({ gasolineras, fuente: 'nominatim' });
      }
    } catch (_e2) { /* sin respaldo */ }
    recordar(clave, 3 * 60 * 1000, []);
    res.json({ gasolineras: [], aviso: 'No se pudieron cargar las gasolineras ahora mismo' });
  }
});

// ------------------------------------------------------------ tráfico en vivo (TomTom + HERE, ambos opcionales)
// Devuelve segmentos con velocidad actual y congestión. Si no hay clave
// configurada, responde 204 para que el cliente desactive la capa sin error.
router.get('/trafico', async (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  const bbox = String(req.query.bbox || '').trim();
  const tomtomKey = String(process.env.TOMTOM_API_KEY || '').trim();
  const hereKey = String(process.env.HERE_API_KEY || '').trim();

  if (!tomtomKey && !hereKey) {
    return res.status(204).end();
  }

  const clave = `trafico:${lat.toFixed(3)},${lon.toFixed(3)}:${bbox}`;
  const hit = leer(clave);
  if (hit) return res.json(hit);

  const segmentos = [];
  let fuente = null;

  // TomTom: flow segment data por punto (rápido, buena cobertura en España)
  if (tomtomKey && Number.isFinite(lat) && Number.isFinite(lon)) {
    try {
      const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${lat},${lon}&unit=KMPH&key=${encodeURIComponent(tomtomKey)}`;
      const data = await pedirJson(url, 8000);
      const fs = data?.flowSegmentData;
      if (fs) {
        const current = Number(fs.currentSpeed);
        const free = Number(fs.freeFlowSpeed);
        const ratio = free > 0 ? current / free : 1;
        const nivel = ratio >= 0.8 ? 'fluido' : ratio >= 0.5 ? 'lento' : ratio >= 0.25 ? 'congestionado' : 'parado';
        segmentos.push({
          fuente: 'tomtom',
          lat, lon,
          speed: current,
          freeFlow: free,
          nivel,
          road: fs.roadName || fs.roadCategory || '',
          confidence: Number(fs.confidence) || 0
        });
        fuente = 'tomtom';
      }
    } catch (e) {
      console.warn('[trafico] tomtom:', e.message);
    }
  }

  // HERE: flow por bounding box (más segmentos, mejor para capa de mapa)
  if (hereKey && bbox) {
    try {
      const url = `https://data.traffic.hereapi.com/v7/flow?in=bbox:${bbox}&locationReferencing=shape&apiKey=${encodeURIComponent(hereKey)}`;
      const data = await pedirJson(url, 10000);
      const results = data?.results || [];
      for (const r of results.slice(0, 80)) {
        const loc = r.location || {};
        const cur = r.currentFlow || {};
        const speed = Number(cur.speed);
        const free = Number(cur.freeFlow);
        const ratio = free > 0 ? speed / free : 1;
        const nivel = ratio >= 0.8 ? 'fluido' : ratio >= 0.5 ? 'lento' : ratio >= 0.25 ? 'congestionado' : 'parado';
        const coords = (loc.shape?.links || []).map(l => (l.points || []).map(p => [p.lat, p.lng])).flat();
        segmentos.push({
          fuente: 'here',
          lat: loc.shape?.links?.[0]?.points?.[0]?.lat,
          lon: loc.shape?.links?.[0]?.points?.[0]?.lng,
          speed, freeFlow: free, nivel,
          road: loc.description || '',
          coords
        });
      }
      if (results.length) fuente = fuente ? 'tomtom+here' : 'here';
    } catch (e) {
      console.warn('[trafico] here:', e.message);
    }
  }

  const payload = { fuente, segmentos, at: Date.now() };
  recordar(clave, 60000, payload);
  res.json(payload);
});

export default router;
