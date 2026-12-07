import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePrice, priceIsStale, applyPrice, hasNumericPrice, markPriceFailure, extractAmazonPrice, withPriceState } from '../src/lib/price_sync.js';

test('parsePrice normaliza importes españoles y descarta lo que no es una cifra', () => {
  assert.equal(parsePrice('156,28 €'), '156,28 €');
  assert.equal(parsePrice('a-offscreen">1.234,56€'), '1.234,56 €');
  assert.equal(parsePrice('7.328,38'), '7.328,38 €');
  assert.equal(parsePrice('Consultar'), null);
  assert.equal(parsePrice('No disponible'), null);
  assert.equal(parsePrice(''), null);
  assert.equal(parsePrice(undefined), null);
});

test('hasNumericPrice distingue cifra de texto', () => {
  assert.equal(hasNumericPrice('9,99 €'), true);
  assert.equal(hasNumericPrice('Consultar'), false);
  assert.equal(hasNumericPrice('No disponible'), false);
});

test('priceIsStale solo refresca fichas con ASIN', () => {
  const now = Date.parse('2026-11-08T12:00:00Z');
  const day = 24 * 60 * 60 * 1000;
  assert.equal(priceIsStale({ price: '10,00 €', priceCheckedAt: '2026-11-08' }, day, now), false);
  // Sin ASIN no hay ficha de tienda que consultar: nunca se refresca.
  assert.equal(priceIsStale({ price: '10,00 €', priceCheckedAt: '2026-11-01' }, day, now), false);
  assert.equal(priceIsStale({ price: 'Consultar' }, day, now), false);
  assert.equal(priceIsStale({ price: 'Consultar', asin: 'B00TEST123' }, day, now), true);
  assert.equal(priceIsStale({ price: '10,00 €', priceCheckedAt: '2026-11-08', asin: 'B00TEST123' }, day, now), false);
  // Sin fecha válida se considera caducado.
  assert.equal(priceIsStale({ price: '10,00 €', asin: 'B00TEST123' }, day, now), true);
});

test('applyPrice guarda el precio observado y no inventa cifras', () => {
  const item = { id: 'x', price: 'Consultar' };
  assert.equal(applyPrice(item, '19,99 €', 'Amazon.es · B00TEST123', '2026-11-08'), true);
  assert.equal(item.price, '19,99 €');
  assert.equal(item.priceSource, 'Amazon.es · B00TEST123');
  assert.equal(item.priceCheckedAt, '2026-11-08');

  const untouched = { id: 'y', price: 'Consultar' };
  assert.equal(applyPrice(untouched, null, 'Amazon.es', '2026-11-08'), false);
  assert.equal(untouched.price, 'Consultar');
});

test('extrae el precio de compra y no el de otros vendedores', () => {
  // Caso real: el bloque de compra muestra 370,00 € y después «Nuevos (2) desde 305,57 €».
  const buybox = `<div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">370,00€</span></span>` +
    `<div>Nuevos (2) desde <span class="a-offscreen">305,57€</span></div></div>`;
  assert.equal(extractAmazonPrice(buybox), '370,00 €');

  // Sin precio de compra: solo hay una oferta de otro vendedor. No se guarda.
  const onlyThirdParty = `<div id="corePrice_feature_div"><div>Nuevos (2) desde ` +
    `<span class="a-offscreen">305,57€</span></div></div>`;
  assert.equal(extractAmazonPrice(onlyThirdParty), null);

  // Precio recomendado tachado (15,94 €) antes del precio actual (14,95 €).
  const recommended = `<div id="corePrice_feature_div">` +
    `<span class="a-text-price"><span class="a-offscreen">15,94€</span></span>` +
    `<span class="a-price"><span class="a-offscreen">14,95€</span></span></div>`;
  assert.equal(extractAmazonPrice(recommended), '14,95 €');

  // Sin ningún precio disponible.
  assert.equal(extractAmazonPrice('<div id="corePrice_feature_div"></div>'), null);
});

test('el estado del refresco se superpone sin tocar el catálogo guardado', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const hour = 60 * 60 * 1000;
  const stored = { id: 'x', asin: 'B00TEST123', price: '10,00 €', priceCheckedAt: '2026-11-01T00:00:00Z' };
  const live = withPriceState(stored, {
    checkedAt: '2026-12-07T11:00:00Z',
    status: 'unverified',
    error: 'sin stock',
    failedAt: '2026-12-07T11:00:00Z',
    retryAfter: '2026-12-07T17:00:00Z'
  });

  assert.equal(live.priceCheckedAt, '2026-12-07T11:00:00Z');
  assert.equal(live.priceStatus, 'unverified');
  assert.equal(live.priceSyncError, 'sin stock');
  assert.equal(stored.priceCheckedAt, '2026-11-01T00:00:00Z', 'la ficha guardada no se modifica');
  assert.equal(stored.priceStatus, undefined, 'la ficha guardada no recibe estado de ejecución');
  assert.equal(priceIsStale(live, hour, now), false, 'respeta el reintento guardado en el estado');
  assert.equal(priceIsStale(live, hour, now + 7 * hour), true, 'pasada la espera vuelve a la cola');
});

test('un fallo conserva la fecha real y pospone el reintento', () => {
  const now = Date.parse('2026-12-05T10:00:00Z');
  const day = 24 * 60 * 60 * 1000;
  const item = { id: 'x', asin: 'B00TEST123', price: '10,00 €', priceCheckedAt: '2026-11-01T00:00:00Z' };

  assert.equal(markPriceFailure(item, 'HTTP 503', now), true);
  assert.equal(item.price, '10,00 €', 'el importe real no se borra');
  assert.equal(item.priceCheckedAt, '2026-11-01T00:00:00Z', 'la fecha no se falsea como recién comprobada');
  assert.equal(item.priceStatus, 'unverified');
  assert.equal(item.priceSyncError, 'HTTP 503');
  assert.equal(priceIsStale(item, day, now), false, 'no se reintenta durante la espera');
  assert.equal(priceIsStale(item, day, now + 7 * 60 * 60 * 1000), true, 'pasada la espera vuelve a la cola');

  applyPrice(item, '9,99 €', 'Amazon.es · B00TEST123', '2026-12-05T10:00:00Z');
  assert.equal(item.priceStatus, 'verified');
  assert.equal(item.priceRetryAfter, null);
  assert.equal(item.priceSyncError, null);
  assert.equal(priceIsStale(item, day, now), false);
});
