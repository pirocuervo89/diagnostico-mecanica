/**
 * Amplía data/tuning-products.json con car audio, tuning, bombillas, asientos,
 * luces interiores y equipamiento de habitáculo.
 *
 * Regla del proyecto: no se inventan precios, ASIN, fotos ni encajes. Por eso
 * estas fichas son de gama: nombre de marca y tipo de producto real, enlaces
 * de búsqueda reales en Amazon/eBay/AliExpress/Temu (Amazon recibe la etiqueta
 * de afiliado en el servidor), precio orientativo por gama (€ a €€€) y aviso
 * explícito de comprobar referencia, medidas y homologación. No sustituyen a
 * las fichas verificadas con ASIN y precio cerrado.
 *
 * Es idempotente: al volver a ejecutarlo no duplica fichas por nombre.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const FILE = path.join(ROOT, 'data', 'tuning-products.json');
const VERIFIED_AT = '2026-12-05';

const catalog = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const items = Array.isArray(catalog.items) ? catalog.items : [];

const IMG = {
  audio: '/img/products/electronica.jpg',
  bombillas: '/img/products/bombillas-led.jpg',
  xenon: '/img/products/xenon.jpg',
  interior: '/img/products/interior.jpg'
};

const NOTE = {
  pantallas: 'Ficha de gama con búsqueda real en tiendas. Confirma hueco 1 DIN/2 DIN, conectores, CANBUS y mandos del volante antes de comprar; el precio depende del vendedor y la versión.',
  audio: 'Ficha de gama con búsqueda real en tiendas. Confirma medida, impedancia, potencia y profundidad de montaje antes de comprar; el precio depende del vendedor y la versión.',
  etapas: 'Ficha de gama con búsqueda real en tiendas. Confirma canales, potencia, impedancia y sección del cable de alimentación antes de comprar.',
  cables: 'Accesorio de instalación con búsqueda real en tiendas. Comprueba sección, longitud y conectores antes de comprar.',
  bombillas: 'Bombilla con búsqueda real en tiendas. Comprueba casquillo, CANBUS y homologación: una LED no homologada puede ser rechazada en la ITV.',
  xenon: 'Lámpara o balastro con búsqueda real en tiendas. Verifica referencia D1S-D4S, voltaje y homologación antes de comprar.',
  asientos: 'Asiento o arnés con búsqueda real en tiendas. Verifica anclajes, medidas y homologación: lo no homologado no puede circular por vía pública.',
  luces: 'Iluminación de habitáculo con búsqueda real en tiendas. Revisa alimentación 12 V, medidas y que no tape airbags ni guarnecidos.',
  habitaculo: 'Accesorio de habitáculo con búsqueda real en tiendas. Comprueba medidas y que no tape airbags, sensores ni pedales.',
  insonorizacion: 'Material de insonorización con búsqueda real en tiendas. Comprueba espesor, medidas y adherencia; no cubras desagües ni conectores.'
};

const FITMENT = {
  pantallas: ['Pantalla universal · confirma hueco 1 DIN/2 DIN, conectores y CANBUS'],
  audio: ['Altavoz · confirma medida, impedancia (2/4 Ω) y profundidad de montaje'],
  etapas: ['Etapa · confirma potencia, impedancia y sección del cable de alimentación'],
  cables: ['Instalación · confirma sección, longitud y tipo de conector'],
  bombillas: ['Universal · confirma casquillo, CANBUS y homologación'],
  xenon: ['Universal · confirma referencia D1S/D2S/D3S/D4S y balastro'],
  asientos: ['Asiento o anclaje · confirma medidas, rails y homologación'],
  luces: ['12 V · confirma medida, alimentación y espacio de montaje'],
  habitaculo: ['Universal · confirma medidas y que no tape airbags ni sensores'],
  insonorizacion: ['Universal · confirma espesor, medidas y adherencia']
};

// Cada categoría del catálogo mapea a su nota, encaje y foto de categoría.
const CATEGORY_META = {
  'pantallas-carplay': { note: 'pantallas', fitment: 'pantallas', image: IMG.audio },
  altavoces: { note: 'audio', fitment: 'audio', image: IMG.audio },
  etapas: { note: 'etapas', fitment: 'etapas', image: IMG.audio },
  'cables-audio': { note: 'cables', fitment: 'cables', image: IMG.audio },
  'bombillas-led': { note: 'bombillas', fitment: 'bombillas', image: IMG.bombillas },
  xenon: { note: 'xenon', fitment: 'xenon', image: IMG.xenon },
  'asientos-baket': { note: 'asientos', fitment: 'asientos', image: IMG.interior },
  'iluminacion-ambiente': { note: 'luces', fitment: 'luces', image: IMG.interior },
  'interior-accesorios': { note: 'habitaculo', fitment: 'habitaculo', image: IMG.interior },
  insonorizacion: { note: 'insonorizacion', fitment: 'insonorizacion', image: IMG.interior }
};

const slugify = value => String(value)
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 64);

const usedNames = new Set(items.map(i => String(i.name || '').trim().toLowerCase()));
const usedIds = new Set(items.map(i => String(i.id || '')));

const searchLinks = query => {
  const q = encodeURIComponent(query);
  return [
    { shop: 'Amazon', label: 'Buscar en Amazon', url: `https://www.amazon.es/s?k=${q}` },
    { shop: 'eBay', label: 'Buscar en eBay', url: `https://www.ebay.es/sch/i.html?_nkw=${q}` },
    { shop: 'AliExpress', label: 'Buscar en AliExpress', url: `https://es.aliexpress.com/w/wholesale-${q}.html` },
    { shop: 'Temu', label: 'Buscar en Temu', url: `https://www.temu.com/search_result.html?search_key=${q}` }
  ];
};

let added = 0;
let skipped = 0;

function add({ brand = 'Genérico', name, category, tier, query, note, fitment, image }) {
  const cleanName = String(name).replace(/\s+/g, ' ').trim();
  const key = cleanName.toLowerCase();
  if (usedNames.has(key)) { skipped++; return; }
  const baseId = `t2026-${category}-${slugify(cleanName)}`;
  let id = baseId;
  let n = 2;
  while (usedIds.has(id)) id = `${baseId}-${n++}`;
  usedNames.add(key);
  usedIds.add(id);
  const meta = CATEGORY_META[category] || {};
  items.push({
    id,
    name: cleanName,
    brand,
    category,
    cars: [],
    fitment: fitment || FITMENT[meta.fitment] || FITMENT[category],
    note: note || NOTE[meta.note] || NOTE[category],
    price: tier,
    query: query || cleanName,
    source: 'curado',
    image: image || meta.image || IMG[category] || IMG.interior,
    photoKind: 'categoria',
    photoCredit: null,
    verifiedAt: VERIFIED_AT,
    links: searchLinks(query || cleanName)
  });
  added++;
}

// ---------------------------------------------------------------- pantallas
const pantallasSeed = [
  ['Pioneer', ['pantalla 2 DIN de 7" con CarPlay y Android Auto', 'pantalla 1 DIN motorizada de 7" con CarPlay', 'pantalla flotante de 10,1" con CarPlay y Android Auto']],
  ['Sony', ['pantalla 2 DIN de 6,95" con CarPlay y Android Auto', 'pantalla 2 DIN de 7" con CarPlay', 'pantalla flotante de 10,1" con CarPlay']],
  ['Alpine', ['pantalla 2 DIN de 7" con CarPlay y Android Auto', 'pantalla flotante de 11" con CarPlay', 'pantalla 2 DIN de 8" con navegación y CarPlay']],
  ['Kenwood', ['pantalla 2 DIN de 6,8" con CarPlay y Android Auto', 'pantalla 2 DIN de 7" con CarPlay', 'pantalla flotante de 10,1" con CarPlay']],
  ['JVC', ['pantalla 2 DIN de 6,8" con CarPlay y Android Auto', 'pantalla 2 DIN de 7" con CarPlay', 'pantalla 1 DIN motorizada de 7"']],
  ['Blaupunkt', ['pantalla 2 DIN de 7" con CarPlay y Android Auto', 'pantalla 1 DIN motorizada de 7"', 'pantalla 2 DIN de 6,8" Android con CarPlay']],
  ['Boss Audio', ['pantalla 2 DIN de 7" con CarPlay y Android Auto', 'pantalla 1 DIN motorizada de 7"', 'pantalla 2 DIN de 9" Android']],
  ['ATOTO', ['pantalla 2 DIN de 7" con CarPlay y Android Auto', 'pantalla flotante de 10,1" con CarPlay', 'pantalla 2 DIN de 9" Android']],
  ['Xtrons', ['pantalla 2 DIN de 7" Android con CarPlay', 'pantalla flotante de 10,1" Android', 'pantalla 2 DIN de 9" Android']],
  ['Podofo', ['pantalla 2 DIN de 7" con CarPlay y Android Auto', 'pantalla 1 DIN motorizada de 7"', 'pantalla portátil de 7" con CarPlay']],
  ['Hikity', ['pantalla 2 DIN de 7" con CarPlay', 'pantalla portátil de 7" con CarPlay', 'pantalla 2 DIN de 9" Android']],
  ['Carpuride', ['pantalla portátil de 7" con CarPlay y Android Auto', 'pantalla portátil de 10,1" con CarPlay', 'pantalla portátil de 9" con CarPlay']],
  ['CamECHO', ['pantalla 2 DIN de 7" con CarPlay', 'pantalla portátil de 7" con CarPlay']],
  ['Leadfan', ['pantalla 2 DIN de 7" con CarPlay', 'pantalla portátil de 7" con CarPlay']],
  ['Junsun', ['pantalla 2 DIN de 7" Android', 'pantalla 2 DIN de 9" Android', 'pantalla portátil de 7" Android']],
  ['Hizpo', ['pantalla 2 DIN de 7" Android', 'pantalla 2 DIN de 9" Android']],
  ['Ownice', ['pantalla 2 DIN de 10,1" Android', 'pantalla 2 DIN de 7" Android']]
];
for (const [brand, tipos] of pantallasSeed) {
  for (const tipo of tipos) {
    add({ brand, name: `${brand} ${tipo}`, category: 'pantallas-carplay', tier: '€€', query: `${brand} ${tipo}` });
  }
}

// ---------------------------------------------------------------- altavoces
const A = {
  coax165: 'altavoz coaxial de 165 mm',
  coax130: 'altavoz coaxial de 130 mm',
  coax100: 'altavoz coaxial de 100 mm',
  kit2: 'kit de 2 vías de 165 mm',
  kit2_130: 'kit de 2 vías de 130 mm',
  kit3: 'kit de 3 vías de 165 mm',
  coax69: 'altavoz coaxial de 6x9"',
  sub8: 'subwoofer de 8"',
  sub10: 'subwoofer de 10"',
  sub12: 'subwoofer de 12"',
  sub15: 'subwoofer de 15"',
  subAct: 'subwoofer activo',
  tweeter: 'tweeter',
  medio: 'altavoz de medios de 165 mm'
};
const tierAltavoz = tipo => {
  if (tipo === A.subAct) return '€€€';
  if (tipo === A.kit2 || tipo === A.kit2_130 || tipo === A.kit3 || tipo === A.medio) return '€€';
  if (tipo.startsWith('subwoofer')) return '€€';
  return '€';
};
const altavocesSeed = [
  ['Hertz', [A.coax165, A.coax130, A.kit2, A.kit2_130, A.sub10, A.sub12]],
  ['Focal', [A.coax165, A.kit2, A.kit3, A.sub10, A.sub12, A.medio]],
  ['JBL', [A.coax165, A.coax69, A.kit2, A.sub10, A.sub12, A.subAct]],
  ['Pioneer', [A.coax165, A.coax130, A.coax69, A.kit2, A.sub12, A.subAct]],
  ['Alpine', [A.coax165, A.kit2, A.coax69, A.sub10, A.sub12, A.subAct]],
  ['Sony', [A.coax165, A.coax130, A.coax69, A.sub10, A.subAct]],
  ['Ground Zero', [A.coax165, A.kit2, A.sub10, A.sub12, A.sub15]],
  ['Gladen', [A.coax165, A.kit2, A.sub10, A.sub12]],
  ['Coral', [A.coax165, A.kit2, A.coax130, A.sub12]],
  ['Audison', [A.coax165, A.kit2, A.sub10, A.sub12]],
  ['Morel', [A.coax165, A.kit2, A.tweeter]],
  ['DLS', [A.coax165, A.kit2, A.sub10]],
  ['Kicker', [A.coax165, A.coax69, A.sub10, A.sub12, A.subAct]],
  ['Rockford Fosgate', [A.coax165, A.kit2, A.sub10, A.sub12, A.subAct]],
  ['Infinity', [A.coax165, A.coax69, A.kit2]],
  ['MTX', [A.coax165, A.sub10, A.sub12]],
  ['Blaupunkt', [A.coax165, A.coax130, A.sub10]],
  ['Mac Audio', [A.coax165, A.kit2]],
  ['Crunch', [A.coax165, A.sub12]],
  ['Vibe', [A.coax165, A.kit2, A.sub12]],
  ['ESX', [A.coax165, A.kit2, A.sub12]],
  ['Dragster', [A.coax165, A.kit2]],
  ['Audio System', [A.coax165, A.kit2, A.sub12]],
  ['Eton', [A.coax165, A.kit2]],
  ['Rainbow', [A.coax165, A.kit2]],
  ['Steg', [A.coax165, A.kit2]],
  ['JL Audio', [A.coax165, A.kit2, A.sub10, A.sub12]],
  ['Musway', [A.coax165, A.kit2]],
  ['Hifonics', [A.coax165, A.sub12]],
  ['Boss Audio', [A.coax165, A.coax69, A.sub12]]
];
for (const [brand, tipos] of altavocesSeed) {
  for (const tipo of tipos) {
    add({ brand, name: `${brand} ${tipo}`, category: 'altavoces', tier: tierAltavoz(tipo), query: `${brand} ${tipo}` });
  }
}

// ---------------------------------------------------- etapas y DSP
const E = {
  e2: 'etapa de potencia de 2 canales',
  e4: 'etapa de potencia de 4 canales',
  mono: 'etapa de potencia mono',
  e5: 'etapa de potencia de 5 canales',
  dsp6: 'procesador DSP de 6 canales',
  dsp8: 'procesador DSP de 8 canales'
};
const tierEtapa = tipo => /DSP/.test(tipo) || tipo === E.e5 ? '€€€' : '€€';
const etapasSeed = [
  ['Hertz', [E.e2, E.e4, E.mono, E.e5]],
  ['Audison', [E.e4, E.e5, E.dsp8]],
  ['Focal', [E.e4, E.mono, E.dsp8]],
  ['JL Audio', [E.e4, E.mono, E.e5]],
  ['Rockford Fosgate', [E.e2, E.e4, E.mono]],
  ['Pioneer', [E.e2, E.e4, E.mono]],
  ['Alpine', [E.e4, E.mono, E.dsp8]],
  ['Sony', [E.e4, E.mono]],
  ['Kicker', [E.e4, E.mono]],
  ['Ground Zero', [E.e2, E.e4, E.mono]],
  ['Gladen', [E.e4, E.dsp8]],
  ['Helix', [E.e4, E.dsp8]],
  ['Match', [E.e4, E.dsp8]],
  ['Musway', [E.e4, E.dsp8, E.mono]],
  ['ESX', [E.e2, E.e4, E.mono]],
  ['Steg', [E.e2, E.e4]],
  ['Hifonics', [E.e4, E.mono]],
  ['Crunch', [E.e2, E.e4]],
  ['Mac Audio', [E.e4]],
  ['Audio System', [E.e4]],
  ['Zapco', [E.e4]],
  ['Rainbow', [E.e4]],
  ['Eton', [E.e4]],
  ['Mosconi', [E.dsp8]],
  ['Brax', [E.dsp8]]
];
for (const [brand, tipos] of etapasSeed) {
  for (const tipo of tipos) {
    add({ brand, name: `${brand} ${tipo}`, category: 'etapas', tier: tierEtapa(tipo), query: `${brand} ${tipo}` });
  }
}

// ---------------------------------------------------------------- cables
const cablesSeed = [
  ['Kit de alimentación de 8 AWG para etapa de potencia', 'kit alimentación 8 AWG etapa potencia'],
  ['Kit de alimentación de 4 AWG para etapa de potencia', 'kit alimentación 4 AWG etapa potencia'],
  ['Kit de alimentación de 0 AWG para etapa de potencia', 'kit alimentación 0 AWG etapa potencia'],
  ['Cable RCA de 2 canales y 1,5 m', 'cable rca 2 canales 1,5 m'],
  ['Cable RCA de 2 canales y 3 m', 'cable rca 2 canales 3 m'],
  ['Cable RCA de 2 canales y 5 m', 'cable rca 2 canales 5 m'],
  ['Cable RCA de 4 canales y 5 m', 'cable rca 4 canales 5 m'],
  ['Cable RCA de 6 canales y 5 m', 'cable rca 6 canales 5 m'],
  ['Cable de altavoz de 2x1,5 mm² y 10 m', 'cable altavoz 2x1,5 mm2 10 m'],
  ['Cable de altavoz de 2x1,5 mm² y 25 m', 'cable altavoz 2x1,5 mm2 25 m'],
  ['Cable de altavoz de 2x2,5 mm² y 10 m', 'cable altavoz 2x2,5 mm2 10 m'],
  ['Cable de altavoz de 2x4 mm² y 10 m', 'cable altavoz 2x4 mm2 10 m'],
  ['Cable óptico Toslink de 1 m', 'cable óptico toslink 1 m'],
  ['Cable óptico Toslink de 3 m', 'cable óptico toslink 3 m'],
  ['Fusible ANL de 80 A con portafusibles', 'fusible ANL 80 A portafusibles'],
  ['Fusible ANL de 150 A con portafusibles', 'fusible ANL 150 A portafusibles'],
  ['Bloque de distribución de alimentación de 4 vías', 'bloque distribución alimentación 4 vías'],
  ['Adaptador ISO a ISO para radio', 'adaptador ISO ISO radio coche'],
  ['Adaptador ISO a RCA para etapa', 'adaptador ISO RCA etapa'],
  ['Adaptador de antena DIN de 150 ohmios', 'adaptador antena DIN 150 ohmios'],
  ['Amplificador de antena FM de 12 V', 'amplificador antena FM 12 V coche'],
  ['Marco 2 DIN universal negro', 'marco 2 DIN universal negro'],
  ['Kit de montaje 1 DIN universal', 'kit montaje 1 DIN universal'],
  ['Capacitor de 1 F para audio', 'capacitor 1 F audio coche'],
  ['Capacitor de 2 F para audio', 'capacitor 2 F audio coche'],
  ['Conector RCA hembra a hembra', 'conector RCA hembra hembra'],
  ['Regleta de conexión de 4 vías', 'regleta conexión 4 vías'],
  ['Terminales de batería dorados', 'terminales batería dorados'],
  ['Cable de masa de 50 cm', 'cable masa 50 cm coche'],
  ['Cable remoto de 5 m', 'cable remoto 5 m etapa'],
  ['Tubo corrugado de 10 mm y 5 m', 'tubo corrugado 10 mm 5 m'],
  ['Cinta textil antirruido de 15 mm', 'cinta textil antirruido 15 mm'],
  ['Cable USB de extensión de 1 m', 'cable USB extensión 1 m'],
  ['Antena FM/AM amplificada', 'antena FM AM amplificada coche'],
  ['Kit de instalación para subwoofer activo', 'kit instalación subwoofer activo'],
  ['Cable de altavoz con conector ISO', 'cable altavoz conector ISO'],
  ['Adaptador de 12 V a USB de 5 V', 'adaptador 12 V USB 5 V'],
  ['Cable de alimentación con fusible en línea', 'cable alimentación fusible en línea']
];
for (const [nombre, query] of cablesSeed) {
  add({ name: nombre, category: 'cables-audio', tier: '€', query });
}
for (const [brand, nombre, query] of [
  ['Stinger', 'kit de alimentación de 4 AWG', 'Stinger kit alimentación 4 AWG'],
  ['Connection', 'cable RCA de 4 canales y 5 m', 'Connection cable RCA 4 canales 5 m'],
  ['Dietz', 'adaptador ISO a ISO para radio', 'Dietz adaptador ISO radio'],
  ['Hama', 'cable óptico Toslink de 1 m', 'Hama cable óptico Toslink 1 m'],
  ['UGREEN', 'cable USB de extensión de 1 m', 'UGREEN cable USB extensión 1 m']
]) {
  add({ brand, name: `${brand} ${nombre}`, category: 'cables-audio', tier: '€', query });
}

// ---------------------------------------------------------------- bombillas
const casquillos = [
  ['H1', 'H1'], ['H3', 'H3'], ['H4', 'H4'], ['H7', 'H7'], ['H8', 'H8'], ['H9', 'H9'],
  ['H11', 'H11'], ['HB3 (9005)', 'HB3 9005'], ['HB4 (9006)', 'HB4 9006'],
  ['HIR2 (9012)', 'HIR2 9012'], ['P21W BA15s', 'P21W BA15s'],
  ['P21/5W BAY15d', 'P21/5W BAY15d'], ['PY21W BAU15s', 'PY21W BAU15s'],
  ['W21W T20', 'W21W T20'], ['W5W T10', 'W5W T10'], ['C5W festoon de 36 mm', 'C5W 36 mm'],
  ['C5W festoon de 39 mm', 'C5W 39 mm'], ['C5W festoon de 41 mm', 'C5W 41 mm'],
  ['BA9s', 'BA9s'], ['T4W BA9s', 'T4W BA9s']
];
for (const [label, query] of casquillos) {
  add({
    name: `Bombilla LED ${label} 6000K CANBUS, par`,
    category: 'bombillas-led',
    tier: '€',
    query: `bombilla LED ${query} 6000K CANBUS`
  });
}
const halogenas = [
  ['Osram Night Breaker 200', 'H7'], ['Osram Night Breaker 200', 'H4'], ['Osram Night Breaker 200', 'H1'],
  ['Osram Cool Blue Intense', 'H7'], ['Osram Cool Blue Intense', 'H4'], ['Osram Cool Blue Intense', 'H11'],
  ['Osram Night Breaker Silver', 'H7'],
  ['Philips RacingVision GT200', 'H7'], ['Philips RacingVision GT200', 'H4'],
  ['Philips X-tremeVision Pro150', 'H7'], ['Philips X-tremeVision Pro150', 'H4'],
  ['Philips Vision', 'H7'], ['Philips Vision', 'H4'], ['Philips Vision', 'H1'],
  ['Bosch Gigalight Plus 120', 'H7'], ['Bosch Gigalight Plus 120', 'H4'],
  ['Bosch Pure Light', 'H7'], ['Bosch Pure Light', 'H4'],
  ['Narva RangePower 150', 'H7'], ['Narva RangePower 150', 'H4'],
  ['Ring Xenon150', 'H7']
];
for (const [linea, casquillo] of halogenas) {
  add({
    brand: linea.split(' ')[0],
    name: `${linea} ${casquillo}, par`,
    category: 'bombillas-led',
    tier: '€',
    query: `${linea} ${casquillo}`
  });
}
const xenonSeed = [
  ['Lámpara de xenón D1S 4300K', 'lámpara xenón D1S 4300K'],
  ['Lámpara de xenón D1S 6000K', 'lámpara xenón D1S 6000K'],
  ['Lámpara de xenón D2S 4300K', 'lámpara xenón D2S 4300K'],
  ['Lámpara de xenón D2S 6000K', 'lámpara xenón D2S 6000K'],
  ['Lámpara de xenón D3S 4300K', 'lámpara xenón D3S 4300K'],
  ['Lámpara de xenón D3S 6000K', 'lámpara xenón D3S 6000K'],
  ['Lámpara de xenón D4S 4300K', 'lámpara xenón D4S 4300K'],
  ['Lámpara de xenón D4S 6000K', 'lámpara xenón D4S 6000K'],
  ['Balastro de xenón D1S', 'balastro xenón D1S'],
  ['Balastro de xenón D2S', 'balastro xenón D2S'],
  ['Balastro de xenón D3S', 'balastro xenón D3S'],
  ['Balastro de xenón D4S', 'balastro xenón D4S'],
  ['Kit de xenón H7 con balastros', 'kit xenón H7 balastros'],
  ['Kit de xenón H4 con balastros', 'kit xenón H4 balastros']
];
for (const [nombre, query] of xenonSeed) {
  add({ name: nombre, category: 'xenon', tier: '€€', query });
}

// ---------------------------------------------------------------- asientos
const asientosSeed = [
  ['Sparco Sprint', 'asiento bucket Sparco Sprint', '€€€'],
  ['Sparco R100', 'asiento reclinable Sparco R100', '€€€'],
  ['Sparco Evo', 'asiento bucket Sparco Evo', '€€€'],
  ['OMP TRS-E', 'asiento bucket OMP TRS-E', '€€€'],
  ['OMP WRC-R', 'asiento bucket OMP WRC-R', '€€€'],
  ['Recaro Pole Position', 'asiento bucket Recaro Pole Position', '€€€'],
  ['Recaro Profi SPG', 'asiento bucket Recaro Profi SPG', '€€€'],
  ['Recaro Sportster CS', 'asiento deportivo Recaro Sportster CS', '€€€'],
  ['Bride Zeta III', 'asiento bucket Bride Zeta III', '€€€'],
  ['Bride Vios III', 'asiento reclinable Bride Vios III', '€€€'],
  ['Cobra Monaco Pro', 'asiento bucket Cobra Monaco Pro', '€€€'],
  ['Cobra Imola Pro', 'asiento bucket Cobra Imola Pro', '€€€'],
  ['Corbeau DFX', 'asiento bucket Corbeau DFX', '€€€'],
  ['Mirco RS1', 'asiento bucket Mirco RS1', '€€€'],
  ['Bimarco Futura', 'asiento bucket Bimarco Futura', '€€€'],
  ['Arnés Sabelt de 4 puntos', 'arnés Sabelt 4 puntos', '€€'],
  ['Arnés Sabelt de 6 puntos', 'arnés Sabelt 6 puntos', '€€'],
  ['Arnés Sparco de 4 puntos', 'arnés Sparco 4 puntos', '€€'],
  ['Arnés OMP de 4 puntos', 'arnés OMP 4 puntos', '€€'],
  ['Arnés TRS de 4 puntos', 'arnés TRS 4 puntos', '€€'],
  ['Arnés Sparco de 5 puntos', 'arnés Sparco 5 puntos', '€€'],
  ['Fundas de asiento universales de tela', 'fundas asiento universales tela', '€'],
  ['Fundas de asiento universales de cuero sintético', 'fundas asiento universales cuero sintético', '€'],
  ['Fundas de asiento delanteras deportivas', 'fundas asiento delanteras deportivas', '€'],
  ['Fundas de asiento traseras universales', 'fundas asiento traseras universales', '€'],
  ['Asiento calefactable universal', 'asiento calefactable universal coche', '€€'],
  ['Cojín lumbar ergonómico para coche', 'cojín lumbar ergonómico coche', '€'],
  ['Reposacabezas universal ajustable', 'reposacabezas universal ajustable coche', '€'],
  ['Adaptadores de rails universales para asiento', 'adaptadores rails asiento universal', '€€'],
  ['Almohadilla para arnés de 3 pulgadas', 'almohadilla arnés 3 pulgadas', '€'],
  ['Asiento reclinable universal deportivo', 'asiento reclinable universal deportivo', '€€€'],
  ['Kit de anclajes para asiento bucket', 'kit anclajes asiento bucket', '€€']
];
for (const [nombre, query, tier] of asientosSeed) {
  const brand = nombre.startsWith('Arnés ') ? nombre.split(' ')[1] : nombre.split(' ')[0];
  const branded = ['Sparco', 'OMP', 'Recaro', 'Bride', 'Cobra', 'Corbeau', 'Mirco', 'Bimarco', 'Sabelt', 'TRS'].includes(brand);
  add({
    brand: branded ? brand : 'Genérico',
    name: nombre,
    category: 'asientos-baket',
    tier,
    query
  });
}

// ---------------------------------------------------------- luces interiores
const lucesSeed = [
  ['Tira LED 12 V RGB de 3 m con mando', 'tira LED 12 V RGB 3 m mando'],
  ['Tira LED 12 V RGB de 5 m con mando', 'tira LED 12 V RGB 5 m mando'],
  ['Tira LED 12 V blanca de 5 m', 'tira LED 12 V blanca 5 m'],
  ['Neón flexible LED 12 V de 3 m', 'neón flexible LED 12 V 3 m'],
  ['Fibra óptica 12 V de 3 m', 'fibra óptica 12 V coche 3 m'],
  ['Fibra óptica 12 V de 5 m', 'fibra óptica 12 V coche 5 m'],
  ['Proyector de puerta LED, 2 unidades', 'proyector puerta LED coche 2 unidades'],
  ['Proyector de puerta LED con logo personalizado', 'proyector puerta LED logo personalizado'],
  ['Plafón LED 12 V universal', 'plafón LED 12 V universal coche'],
  ['Luz de maletero LED 12 V', 'luz maletero LED 12 V coche'],
  ['Luz de guantera LED 12 V', 'luz guantera LED 12 V coche'],
  ['Luz de lectura LED 12 V', 'luz lectura LED 12 V coche'],
  ['Kit de techo estrellado de 200 fibras', 'techo estrellado 200 fibras coche'],
  ['Kit de techo estrellado de 400 fibras', 'techo estrellado 400 fibras coche'],
  ['Luces de pies 12 V RGB', 'luces pies RGB coche 12 V'],
  ['Kit de luz ambiental de 6 piezas', 'kit luz ambiental coche 6 piezas'],
  ['Kit de luz ambiental de 10 piezas', 'kit luz ambiental coche 10 piezas'],
  ['Luz de matrícula LED universal', 'luz matrícula LED universal coche'],
  ['Festoon C5W LED interior de 36 mm', 'festoon C5W LED 36 mm interior'],
  ['Festoon C5W LED interior de 39 mm', 'festoon C5W LED 39 mm interior'],
  ['Festoon C5W LED interior de 41 mm', 'festoon C5W LED 41 mm interior'],
  ['T10 LED interior blanco', 'T10 LED interior blanco coche'],
  ['BA9s LED interior', 'BA9s LED interior coche'],
  ['Luz de cortesía LED 12 V', 'luz cortesía LED 12 V coche'],
  ['Lámpara de lectura con clip 12 V', 'lámpara lectura clip 12 V coche'],
  ['Tira LED para maletero 12 V', 'tira LED maletero 12 V coche']
];
for (const [nombre, query] of lucesSeed) {
  add({ name: nombre, category: 'iluminacion-ambiente', tier: '€', query });
}
for (const [brand, nombre, query] of [
  ['Govee', 'tira LED RGB para coche con app', 'Govee tira LED RGB coche app'],
  ['Govee', 'luces de pies RGB para coche', 'Govee luces pies coche'],
  ['OPT7', 'tira LED RGB para coche', 'OPT7 tira LED coche'],
  ['XKGLOW', 'kit de luz ambiental para coche', 'XKGLOW kit luz ambiental coche'],
  ['Mictuning', 'tira LED 12 V para coche', 'Mictuning tira LED coche'],
  ['Osram', 'kit LED interior para coche', 'Osram LEDriving interior coche']
]) {
  add({ brand, name: `${brand} ${nombre}`, category: 'iluminacion-ambiente', tier: '€€', query });
}

// ---------------------------------------------------------------- habitáculo
const habitaculoSeed = [
  ['Alfombrillas 3D universales, 4 piezas', 'alfombrillas 3D universales 4 piezas'],
  ['Alfombrillas de goma universales, 4 piezas', 'alfombrillas goma universales 4 piezas'],
  ['Alfombrillas de velour universales', 'alfombrillas velour universales coche'],
  ['Alfombrilla de maletero universal', 'alfombrilla maletero universal'],
  ['Juego de alfombrillas de coche, 5 piezas', 'juego alfombrillas coche 5 piezas'],
  ['Funda de volante universal', 'funda volante universal coche'],
  ['Funda de volante deportiva', 'funda volante deportiva coche'],
  ['Pomo universal con LED', 'pomo universal LED coche'],
  ['Pedalera universal de aluminio', 'pedalera universal aluminio coche'],
  ['Reposapiés universal', 'reposapiés universal coche'],
  ['Reposabrazos universal', 'reposabrazos universal coche'],
  ['Organizador de maletero plegable', 'organizador maletero plegable'],
  ['Red de maletero elástica', 'red maletero elástica coche'],
  ['Bolsa organizadora de asiento', 'bolsa organizadora asiento coche'],
  ['Ganchos de reposacabezas, 2 unidades', 'ganchos reposacabezas coche 2 unidades'],
  ['Posavasos LED para coche', 'posavasos LED coche'],
  ['Aireadores de salpicadero universales', 'aireadores salpicadero universales'],
  ['Embellecedor de salpicadero universal', 'embellecedor salpicadero universal'],
  ['Cubre salpicadero universal', 'cubre salpicadero universal coche'],
  ['Parasol plegable para parabrisas', 'parasol plegable parabrisas coche'],
  ['Cortinilla lateral para coche', 'cortinilla lateral coche'],
  ['Ambientador de coche', 'ambientador coche'],
  ['Soporte de móvil MagSafe para coche', 'soporte móvil MagSafe coche'],
  ['Soporte de móvil para rejilla', 'soporte móvil rejilla coche'],
  ['Cargador USB de coche de 12 V', 'cargador USB coche 12 V'],
  ['Cargador inalámbrico para coche', 'cargador inalámbrico coche'],
  ['Inversor de 12 V a 220 V de 300 W', 'inversor 12 V 220 V 300 W coche'],
  ['Aspirador de coche de 12 V', 'aspirador coche 12 V'],
  ['Nevera portátil de 12 V y 20 L', 'nevera portátil 12 V 20 L coche'],
  ['Funda de asiento para perro', 'funda asiento perro coche'],
  ['Organizador de asiento trasero', 'organizador asiento trasero coche'],
  ['Cubre volante de invierno', 'cubre volante invierno coche'],
  ['Funda de palanca de cambios', 'funda palanca cambios coche']
];
for (const [nombre, query] of habitaculoSeed) {
  add({ name: nombre, category: 'interior-accesorios', tier: '€', query });
}
for (const [brand, nombre, query, tier] of [
  ['Sparco', 'volante deportivo de 350 mm', 'Sparco volante 350 mm', '€€€'],
  ['OMP', 'volante deportivo de 350 mm', 'OMP volante 350 mm', '€€€'],
  ['Momo', 'volante deportivo de 350 mm', 'Momo volante 350 mm', '€€€'],
  ['NRG', 'volante deportivo de 350 mm', 'NRG volante 350 mm', '€€€'],
  ['Sparco', 'pomo de cambio', 'Sparco pomo cambio', '€€'],
  ['OMP', 'pomo de cambio', 'OMP pomo cambio', '€€'],
  ['Momo', 'pomo de cambio', 'Momo pomo cambio', '€€'],
  ['Sparco', 'pedalera de 3 pedales', 'Sparco pedalera 3 pedales', '€€€'],
  ['OMP', 'pedalera de 3 pedales', 'OMP pedalera 3 pedales', '€€€']
]) {
  add({ brand, name: `${brand} ${nombre}`, category: 'interior-accesorios', tier, query });
}

// ------------------------------------------------------------ insonorización
const insonorizacionSeed = [
  ['Dynamat Xtreme, lámina de 45x80 cm', 'Dynamat Xtreme 45x80 cm'],
  ['Dynamat SuperLite, lámina de 45x80 cm', 'Dynamat SuperLite 45x80 cm'],
  ['STP Gold de 2 mm', 'STP Gold 2 mm insonorización'],
  ['STP Silver de 2 mm', 'STP Silver 2 mm insonorización'],
  ['Alubutyl de 2 mm y 50x100 cm', 'Alubutyl 2 mm 50x100 cm'],
  ['Alubutyl de 4 mm y 50x100 cm', 'Alubutyl 4 mm 50x100 cm'],
  ['Silent Coat de 2 mm', 'Silent Coat 2 mm'],
  ['Silent Coat de 4 mm', 'Silent Coat 4 mm'],
  ['Reckhorn ABX de 2 mm', 'Reckhorn ABX 2 mm'],
  ['Espuma acústica de 50 mm', 'espuma acústica 50 mm coche'],
  ['Fieltro acústico de 10 mm', 'fieltro acústico 10 mm coche'],
  ['Moqueta acústica antirruido', 'moqueta acústica antirruido coche'],
  ['Aislante térmico de aluminio de 1 m²', 'aislante térmico aluminio coche 1 m2'],
  ['Butilo antivibración de 2 mm', 'butilo antivibración 2 mm'],
  ['Cinta de aluminio para insonorización', 'cinta aluminio insonorización'],
  ['Rodillo de aplicación para insonorización', 'rodillo insonorización coche'],
  ['Kit de insonorización para 2 puertas', 'kit insonorización 2 puertas'],
  ['Kit de insonorización de maletero', 'kit insonorización maletero'],
  ['Kit de insonorización de suelo', 'kit insonorización suelo coche'],
  ['Kit de insonorización de techo', 'kit insonorización techo coche']
];
for (const [nombre, query] of insonorizacionSeed) {
  add({ name: nombre, category: 'insonorizacion', tier: '€€', query });
}

// ------------------------------------------------- categorías y estadísticas
const categoryInfo = {
  'pantallas-carplay': ['Pantallas CarPlay y Android', 'Pantallas de 1, 2 DIN y portátiles con CarPlay y Android Auto; confirma hueco y conectores.'],
  'iluminacion-ambiente': ['Luces interiores y ambiente', 'Tiras LED, fibra óptica, plafones, proyectores de puerta y kits de ambiente para el habitáculo.'],
  'audio-video': ['Audio, cámaras y CarPlay', 'Altavoces, cámaras, adaptadores y equipos de audio verificados con foto y ASIN.'],
  'interior-accesorios': ['Accesorios de interior y habitáculo', 'Alfombrillas, volantes, pomos, pedales, organización y confort del habitáculo.'],
  'bombillas-led': ['Bombillas LED y halógenas', 'Casquillos H1-H11, HB3/HB4, P21W, W5W, festoon y lámparas halógenas de marcas reales.'],
  'asientos-baket': ['Asientos, fundas y arneses', 'Buckets, asientos reclinables, fundas, arneses y anclajes; revisa homologación.'],
  'xenon': ['Xenon / HID', 'Lámparas D1S-D4S, balastros y kits de xenón: verifica referencia y homologación.']
};
for (const [id, [name, blurb]] of Object.entries(categoryInfo)) {
  const cat = (catalog.categories || []).find(c => c.id === id);
  if (cat) { cat.name = name; cat.blurb = blurb; }
}
for (const cat of [
  { id: 'altavoces', name: 'Altavoces y subwoofers', blurb: 'Coaxiales, kits de 2 y 3 vías, tweeters y subwoofers de 8 a 15 pulgadas.', image: IMG.audio },
  { id: 'etapas', name: 'Etapas y procesadores DSP', blurb: 'Etapas de 2 a 5 canales y procesadores DSP para ajustar el sonido.', image: IMG.audio },
  { id: 'cables-audio', name: 'Cables y conectores de audio', blurb: 'Kits de alimentación, RCA, cable de altavoz, fusibles, adaptadores ISO y antenas.', image: IMG.audio },
  { id: 'insonorizacion', name: 'Insonorización y acústica', blurb: 'Dynamat, Alubutyl, STP y espumas para bajar ruido y vibración del habitáculo.', image: IMG.interior }
]) {
  if (!(catalog.categories || []).some(c => c.id === cat.id)) catalog.categories.push(cat);
}

// Repara las fichas de esta ampliación que se generaron antes de completar el
// mapa de categorías (nota, encaje y foto).
for (const item of items) {
  if (item.source !== 'curado' || item.verifiedAt !== VERIFIED_AT) continue;
  const meta = CATEGORY_META[item.category];
  if (!meta) continue;
  if (!item.note) item.note = NOTE[meta.note];
  if (!Array.isArray(item.fitment) || !item.fitment.length) item.fitment = [FITMENT[meta.fitment]];
  if (meta.image) item.image = meta.image;
}

catalog.updated = VERIFIED_AT;
catalog.disclaimer = 'Catálogo curado de recambios, tuning, car audio e interior. Las fichas verificadas enlazan a un ASIN y precio comprobado; las fichas de gama enlazan a búsquedas reales en Amazon, eBay, AliExpress y Temu con precio orientativo (€ a €€€), no una oferta cerrada. Comprueba vendedor, referencia, medidas y homologación antes de comprar.';

const byCategory = {};
for (const item of items) byCategory[item.category] = (byCategory[item.category] || 0) + 1;
const stats = catalog.stats || {};
catalog.stats = {
  ...stats,
  items: items.length,
  categories: (catalog.categories || []).length,
  cars: (catalog.cars || []).length,
  shopItems: items.filter(i => i.source === 'tienda').length,
  byCategory,
  photos: items.filter(i => i.image).length,
  store: items.length,
  lastSync: new Date().toISOString()
};

fs.writeFileSync(FILE, JSON.stringify(catalog, null, 2) + '\n', 'utf8');
console.log(`Añadidas ${added} fichas nuevas (${skipped} omitidas por nombre duplicado).`);
console.log(`Total: ${items.length} fichas en ${catalog.categories.length} categorías.`);
