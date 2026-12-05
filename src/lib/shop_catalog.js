// Une el catálogo de tuning y los escáneres OBD verificados con el catálogo
// general de la tienda. No inventa precios ni encajes: solo normaliza los
// datos que ya existen en data/tuning-products.json y diagnostic-scanners.json.

const numericPrice = value => /^\s*\d/.test(String(value || ''));

function priceOf(item) {
  if (!numericPrice(item.price)) return '';
  return typeof item.price === 'number'
    ? `${item.price.toFixed(2).replace('.', ',')} €`
    : String(item.price).trim();
}

export function tuningShopProducts(catalog = {}) {
  const cars = new Map((catalog.cars || []).map(car => [car.id, car.name]).filter(([id]) => id));
  const categories = new Map((catalog.categories || []).map(cat => [cat.id, cat.name]).filter(([id]) => id));
  return (catalog.items || []).map(item => {
    if (!item || !item.id || !item.name) return null;
    const carLabels = (item.cars || []).map(id => cars.get(id)).filter(Boolean);
    const fitment = Array.isArray(item.fitment) ? item.fitment.filter(Boolean) : [];
    const link = (item.links || []).find(x => x && /^https?:\/\//i.test(x.url || '')) || null;
    const price = priceOf(item);
    const rawBrand = String(item.brand || item.manufacturer || '').trim();
    const manufacturer = /^(profesional|línea económica|linea economica|genérico|generico|universal)$/i.test(rawBrand)
      ? 'Marca no indicada'
      : (rawBrand || 'Marca no indicada');
    return {
      id: `tuning:${item.id}`,
      name: item.name,
      manufacturer,
      category: 'Tuning',
      subcategory: categories.get(item.category) || item.category || 'Tuning',
      description: String(item.note || '').trim(),
      tags: [
        'tuning', item.brand, item.category, ...(item.fitment || [])
      ].filter(Boolean),
      price,
      priceNote: price ? '' : 'Precio variable según configuración: consultar en la tienda.',
      image: item.image || '',
      affiliateUrl: link?.url || '',
      productType: 'tuning',
      compatibility: {
        type: carLabels.length ? 'model' : 'universal',
        models: carLabels,
        note: fitment.length
          ? `Encaje declarado: ${fitment.join(' · ')}. Confirma la referencia exacta y la versión de tu coche antes de comprar.`
          : 'Producto universal o de encaje no declarado: comprueba medidas, conexiones y referencia antes de comprar.'
      },
      fitment,
      imageStatus: item.image ? 'verified' : 'pending',
      linkStatus: link ? 'verified' : 'pending',
      seller: link?.shop || 'Tienda',
      priceCheckedAt: item.verifiedAt || catalog.updated || '',
      priceSource: link?.shop ? `${link.shop} · ${item.asin || ''}`.trim() : ''
    };
  }).filter(Boolean);
}

export function scannerShopProducts(catalog = {}) {
  return (catalog.items || []).map(item => {
    if (!item || !item.id || !item.name) return null;
    const connection = String(item.connection || '').trim();
    return {
      id: `scan:${item.id}`,
      name: item.name,
      manufacturer: item.brand || '',
      category: 'Diagnosis',
      subcategory: 'Escáneres OBD-II',
      description: item.bestFor || '',
      tags: ['obd', 'diagnosis', 'escaner', item.brand, connection].filter(Boolean),
      price: item.priceText || priceOf(item),
      priceNote: item.price ? '' : 'Precio no publicado: consultar en la ficha del vendedor.',
      image: item.image || '',
      affiliateUrl: item.url || '',
      productType: 'escaner',
      compatibility: {
        type: 'universal',
        models: [],
        note: `Compatible con esta web por ${connection || 'ELM327'}. ${item.protocolSupport?.label || ''} Sin app propietaria obligatoria.`
      },
      fitment: [connection ? `Conexión: ${connection}` : '', item.protocolSupport?.label || ''].filter(Boolean),
      imageStatus: item.image ? 'verified' : 'pending',
      linkStatus: item.url ? 'verified' : 'pending',
      seller: 'Amazon.es',
      priceCheckedAt: item.verification?.checkedAt || catalog.priceCheckedAt || '',
      priceSource: 'Amazon.es'
    };
  }).filter(Boolean);
}
