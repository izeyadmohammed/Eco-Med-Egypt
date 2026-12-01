import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCoordsFromUrl, haversineMeters, isValidLatLon } from './geo.js';

test('parseCoordsFromUrl reads @lat,lon from a maps link', () => {
  assert.deepEqual(parseCoordsFromUrl('https://www.google.com/maps/@30.0444,31.2357,17z'), {
    lat: 30.0444,
    lon: 31.2357,
  });
});

test('parseCoordsFromUrl reads !3d/!4d data params', () => {
  const url =
    'https://www.google.com/maps/place/Cairo+University/data=!4m2!3m1!1s0x1458!8m2!3d30.0263!4d31.2106';
  assert.deepEqual(parseCoordsFromUrl(url), { lat: 30.0263, lon: 31.2106 });
});

test('parseCoordsFromUrl reads q= and ll=', () => {
  assert.deepEqual(parseCoordsFromUrl('https://maps.google.com/?q=30.05,31.2'), { lat: 30.05, lon: 31.2 });
  assert.deepEqual(parseCoordsFromUrl('https://maps.google.com/maps?ll=30.05,31.2&z=15'), { lat: 30.05, lon: 31.2 });
});

test('parseCoordsFromUrl returns null for links without coordinates', () => {
  assert.equal(parseCoordsFromUrl('https://maps.app.goo.gl/abc123'), null);
  assert.equal(parseCoordsFromUrl(''), null);
  assert.equal(parseCoordsFromUrl(null), null);
});

test('parseCoordsFromUrl rejects out-of-range values', () => {
  assert.equal(parseCoordsFromUrl('https://www.google.com/maps/@999,31.2,17z'), null);
});

test('haversineMeters measures short and long distances', () => {
  const same = haversineMeters(30.0444, 31.2357, 30.0444, 31.2357);
  assert.equal(Math.round(same), 0);
  const near = haversineMeters(30.0444, 31.2357, 30.0454, 31.2357); // ~111 m north
  assert.ok(near > 100 && near < 125, `expected ~111 m, got ${near}`);
  const cairoToAlex = haversineMeters(30.0444, 31.2357, 31.2001, 29.9187);
  assert.ok(cairoToAlex > 170000 && cairoToAlex < 190000, `expected ~180 km, got ${cairoToAlex}`);
});

test('isValidLatLon bounds', () => {
  assert.equal(isValidLatLon(30, 31), true);
  assert.equal(isValidLatLon(91, 31), false);
  assert.equal(isValidLatLon(30, 181), false);
  assert.equal(isValidLatLon(NaN, 31), false);
});
