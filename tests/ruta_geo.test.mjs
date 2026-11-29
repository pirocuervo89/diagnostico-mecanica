import test from 'node:test';
import assert from 'node:assert/strict';
import { mapearGeocode, normalizar } from '../src/lib/ruta_geo.js';

const MADRID = { lat: 40.4168, lon: -3.7038 };

test('normaliza acentos, mayúsculas y signos', () => {
  assert.equal(normalizar('  Puerta del Sol, nº 1 '), 'puerta del sol n 1');
});

test('usa el nombre del POI en vez de la ciudad', () => {
  const datos = [{
    lat: '40.4169',
    lon: '-3.7035',
    category: 'highway',
    type: 'pedestrian',
    name: 'Puerta del Sol',
    display_name: 'Puerta del Sol, Sol, Centro, Madrid, 28013, España',
    address: { city: 'Madrid', road: 'Puerta del Sol', postcode: '28013' },
    importance: 0.8
  }];
  const [r] = mapearGeocode(datos, 'Puerta del Sol', MADRID);
  assert.equal(r.name, 'Puerta del Sol, Madrid');
  assert.equal(r.city, 'Madrid');
  assert.ok(r.distance < 100);
});

test('ordena por cercanía cuando el nombre coincide', () => {
  const datos = [
    {
      lat: '39.8628', lon: '-4.0244', category: 'building', type: 'public',
      name: 'Puerta del Sol', display_name: 'Puerta del Sol, Toledo',
      address: { city: 'Toledo' }, importance: 0.5
    },
    {
      lat: '40.4169', lon: '-3.7035', category: 'highway', type: 'pedestrian',
      name: 'Puerta del Sol', display_name: 'Puerta del Sol, Madrid',
      address: { city: 'Madrid' }, importance: 0.5
    }
  ];
  const r = mapearGeocode(datos, 'Puerta del Sol', MADRID);
  assert.equal(r[0].city, 'Madrid');
});

test('para «hospital» prefiere el hospital sobre una parada de bus', () => {
  const datos = [
    {
      lat: '40.4800', lon: '-3.6900', category: 'highway', type: 'bus_stop',
      name: 'Hospital La Paz', display_name: 'Hospital La Paz, Madrid',
      address: { city: 'Madrid' }, importance: 0.4
    },
    {
      lat: '40.4810', lon: '-3.6910', category: 'amenity', type: 'hospital',
      name: 'Hospital Universitario La Paz', display_name: 'Hospital Universitario La Paz, Madrid',
      address: { city: 'Madrid' }, importance: 0.7
    }
  ];
  const r = mapearGeocode(datos, 'Hospital La Paz', MADRID);
  assert.equal(r[0].type, 'hospital');
});

test('para «aeropuerto» prefiere el aeródromo sobre la zona administrativa', () => {
  const datos = [
    {
      lat: '40.4700', lon: '-3.5600', category: 'boundary', type: 'administrative',
      name: 'Aeropuerto', display_name: 'Aeropuerto, Barajas, Madrid',
      address: { city: 'Madrid' }, importance: 0.6
    },
    {
      lat: '40.4900', lon: '-3.5700', category: 'aeroway', type: 'aerodrome',
      name: 'Aeropuerto Adolfo Suárez Madrid-Barajas',
      display_name: 'Aeropuerto Adolfo Suárez Madrid-Barajas, Barajas, Madrid',
      address: { city: 'Madrid' }, importance: 0.8
    }
  ];
  const r = mapearGeocode(datos, 'Aeropuerto Barajas', MADRID);
  assert.equal(r[0].type, 'aerodrome');
});

test('un hospital con nombre oficial sin «hospital» gana a una parada', () => {
  const datos = [
    {
      lat: '40.4806', lon: '-3.6890', category: 'highway', type: 'bus_stop',
      name: 'Hospital La Paz', display_name: 'Hospital La Paz, Madrid',
      address: { city: 'Madrid' }, importance: 0.4
    },
    {
      lat: '40.4810', lon: '-3.6910', category: 'amenity', type: 'hospital',
      name: 'Ciudad Sanitaria La Paz', display_name: 'Ciudad Sanitaria La Paz, Madrid',
      address: { city: 'Madrid' }, importance: 0.7
    }
  ];
  const r = mapearGeocode(datos, 'Hospital La Paz', MADRID);
  assert.equal(r[0].type, 'hospital');
});

test('un hospital con dirección usa su nombre, no solo la calle', () => {
  const datos = [{
    lat: '40.4810', lon: '-3.6910', category: 'amenity', type: 'hospital',
    name: 'Ciudad Sanitaria La Paz', display_name: 'Ciudad Sanitaria La Paz, Madrid',
    address: { road: 'Paseo de la Castellana', house_number: '261', city: 'Madrid' },
    importance: 0.7
  }];
  const [r] = mapearGeocode(datos, 'Hospital La Paz', MADRID);
  assert.equal(r.kind, 'poi');
  assert.equal(r.name, 'Ciudad Sanitaria La Paz, Madrid');
});

test('una dirección con número conserva calle, número, ciudad y CP', () => {
  const datos = [{
    lat: '40.4155', lon: '-3.7070', category: 'building', type: 'house',
    name: 'Edificio', display_name: 'Calle Mayor 1, Madrid',
    address: { road: 'Calle Mayor', house_number: '1', city: 'Madrid', postcode: '28013' },
    importance: 0.3
  }];
  const [r] = mapearGeocode(datos, 'Calle Mayor 1', MADRID);
  assert.equal(r.name, 'Calle Mayor, 1, Madrid, 28013');
  assert.equal(r.kind, 'direccion');
});
