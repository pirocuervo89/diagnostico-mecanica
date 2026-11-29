// Criterio de geocodificado de la sección Ruta. Se separa del router para
// poder probarlo sin red y para que la búsqueda escrita, la voz y Maya usen
// exactamente el mismo orden.

const RADIO_TIERRA = 6371000;

export function normalizar(texto = '') {
  return String(texto)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function distanciaMetros(aLat, aLon, bLat, bLon) {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * RADIO_TIERRA * Math.asin(Math.sqrt(h));
}

// Palabras que no distinguen un sitio de otro: si se usan para puntuar, todas
// las calles empatan y gana la primera que devuelve Nominatim.
const PALABRAS_VACIAS = new Set([
  'calle', 'avenida', 'avda', 'plaza', 'paseo', 'camino', 'carretera', 'ronda',
  'travesia', 'via', 'autovia', 'autopista', 'de', 'del', 'la', 'el', 'los',
  'las', 'en', 'por', 'para', 'con', 'sin', 'y', 'o', 'al', 'a', 'numero',
  'num', 'sn'
]);

const TIPOS_POI = new Set([
  'hospital', 'clinic', 'doctors', 'aerodrome', 'terminal', 'bus_station',
  'station', 'halt', 'train_station', 'square', 'attraction', 'museum', 'park',
  'garden', 'school', 'university', 'college', 'pharmacy', 'supermarket',
  'convenience', 'fuel', 'restaurant', 'cafe', 'bar', 'hotel', 'hostel',
  'guest_house', 'townhall', 'police', 'fire_station', 'place_of_worship',
  'stadium', 'sports_centre', 'marketplace', 'parking', 'beach'
]);

const TIPOS_CIUDAD = new Set([
  'city', 'town', 'village', 'hamlet', 'municipality', 'administrative',
  'county', 'state', 'region', 'country', 'borough', 'suburb', 'quarter',
  'neighbourhood', 'city_district', 'district'
]);

const TIPOS_VIA = new Set([
  'road', 'street', 'pedestrian', 'path', 'avenue', 'residential', 'footway',
  'cycleway', 'living_street', 'service', 'track', 'trunk', 'primary',
  'secondary', 'tertiary', 'unclassified', 'motorway', 'motorway_link',
  'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link'
]);

// Si el usuario nombra un tipo de sitio, ese tipo manda sobre una parada de
// bus o una zona administrativa que casualmente comparte el nombre.
const PREFERENCIAS = [
  [/\b(hospital|clinica|urgencias|ambulatorio)\b/, ['hospital', 'clinic', 'doctors']],
  [/\b(aeropuerto|airport)\b/, ['aerodrome', 'terminal']],
  [/\b(estacion|tren|bus|autobus)\b/, ['station', 'halt', 'train_station', 'bus_station']],
  [/\b(gasolinera|repostar|combustible)\b/, ['fuel']],
  [/\b(farmacia)\b/, ['pharmacy']],
  [/\b(supermercado|mercadona|carrefour|lidl|dia|alcampo)\b/, ['supermarket', 'convenience']],
  [/\b(hotel|hostal)\b/, ['hotel', 'hostel', 'guest_house']],
  [/\b(restaurante|bar|cafeteria)\b/, ['restaurant', 'bar', 'cafe']],
  [/\b(parking|aparcamiento|garaje)\b/, ['parking']],
  [/\b(playa)\b/, ['beach']],
  [/\b(parque)\b/, ['park', 'garden']]
];

export function ciudadDe(addr = {}) {
  return addr.city || addr.town || addr.village || addr.municipality
    || addr.hamlet || addr.county || '';
}

// La localidad que se enseña al entrar en un pueblo o ciudad. No se usa el
// `name` del resultado porque en una carretera suele ser el nombre de la vía;
// sí se conserva aparte cuando es un puerto de montaña, para el cartel de
// puerto. Así el 3D puede decir «Villanueva de la Cañada» y no «CASCO URBANO».
export function localidadDe(item = {}) {
  const addr = item.address || {};
  const campos = [
    [addr.city, 'ciudad'],
    [addr.town, 'pueblo'],
    [addr.village, 'pueblo'],
    [addr.municipality, 'municipio'],
    [addr.hamlet, 'aldea'],
    [addr.city_district, 'distrito'],
    [addr.suburb, 'barrio']
  ];
  const encontrado = campos.find(([nombre]) => String(nombre || '').trim());
  const nombrePropio = String(item.name || item.namedetails?.name || '').replace(/\s+/g, ' ').trim();
  const puerto = /\b(puerto|coll|sierra|mirador|desfiladero)\b/i.test(nombrePropio) ? nombrePropio : '';
  if (!encontrado && !puerto) return null;
  return {
    nombre: encontrado ? String(encontrado[0]).replace(/\s+/g, ' ').trim() : puerto,
    tipo: encontrado ? encontrado[1] : 'puerto',
    provincia: String(addr.province || addr.state || '').replace(/\s+/g, ' ').trim(),
    puerto
  };
}

export function clasificar(item = {}) {
  const addr = item.address || {};
  const tipo = String(item.type || '').toLowerCase();
  const categoria = String(item.category || item.class || '').toLowerCase();
  if (tipo === 'bus_stop') return 'parada';
  // Un POI con dirección sigue siendo un POI: el hospital, el hotel o la
  // tienda deben mostrar su nombre, no solo «Paseo de la Castellana, 261».
  if (TIPOS_POI.has(tipo) || ['amenity', 'tourism', 'leisure', 'shop', 'aeroway', 'historic', 'office', 'craft', 'club'].includes(categoria)) return 'poi';
  if (addr.house_number || tipo === 'house') return 'direccion';
  if (TIPOS_CIUDAD.has(tipo) || ['boundary', 'place'].includes(categoria)) return 'ciudad';
  if (TIPOS_VIA.has(tipo) || categoria === 'highway') return 'calle';
  return 'otro';
}

export function nombreDe(item = {}) {
  const addr = item.address || {};
  const ciudad = ciudadDe(addr);
  const calle = addr.road || addr.street || addr.pedestrian || addr.path
    || addr.avenue || addr.square || '';
  const numero = addr.house_number || '';
  const cp = addr.postcode || '';
  // En un POI manda su nombre aunque tenga dirección; en una dirección
  // residencial manda calle y número (Nominatim ya devuelve el nombre local).
  const nombrePropio = item.namedetails?.['name:es'] || item.namedetails?.name || item.name || '';
  const poi = (clasificar(item) === 'poi' || clasificar(item) === 'parada' || !addr.house_number)
    ? nombrePropio
    : '';
  if (poi) {
    const n = normalizar(poi);
    const c = normalizar(ciudad);
    return [poi, ciudad && !n.includes(c) ? ciudad : ''].filter(Boolean).join(', ');
  }
  const via = calle && numero ? `${calle}, ${numero}` : calle;
  const nombre = [via, ciudad, cp].filter(Boolean).join(', ').trim();
  if (nombre) return nombre;
  return String(item.display_name || '').split(',').slice(0, 3).join(',').trim();
}

function preferencia(tipo, qNorm) {
  for (const [patron, tipos] of PREFERENCIAS) {
    if (patron.test(qNorm) && tipos.includes(tipo)) return 2.2;
  }
  return 0;
}

export function mapearGeocode(datos, q = '', pos = null) {
  const qNorm = normalizar(q);
  const tokens = qNorm.split(' ').filter(t => t.length > 2 && !PALABRAS_VACIAS.has(t));
  const conPos = pos && Number.isFinite(pos.lat) && Number.isFinite(pos.lon);
  const lista = (Array.isArray(datos) ? datos : []).map(item => {
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const name = nombreDe(item);
    const kind = clasificar(item);
    const city = ciudadDe(item.address);
    const distance = conPos ? Math.round(distanciaMetros(pos.lat, pos.lon, lat, lon)) : null;
    const buscable = normalizar(`${name} ${item.display_name || ''} ${city}`);
    let puntos = 0;
    for (const token of tokens) if (buscable.includes(token)) puntos += 2;
    if (kind === 'poi') puntos += 2.2;
    else if (kind === 'calle') puntos += 1.2;
    else if (kind === 'direccion') puntos += 0.8;
    else if (kind === 'parada') puntos += 0.8;
    else if (kind === 'ciudad') puntos += 0.6;
    puntos += preferencia(String(item.type || '').toLowerCase(), qNorm);
    if (distance !== null) puntos += Math.max(0, 3 - distance / 15000);
    puntos += Math.min(1, Number(item.importance) || 0);
    return {
      name,
      full: item.display_name || '',
      lat,
      lon,
      type: item.type || item.category || '',
      kind,
      city,
      distance,
      puntos
    };
  }).filter(Boolean);
  return lista.sort((a, b) => b.puntos - a.puntos);
}
