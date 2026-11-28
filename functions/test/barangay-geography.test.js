const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boundaries, boundaryForPsgc, classifyIncident, readCoordinates } = require('../barangay-geography');

test('deployment uses the exact 61-feature Bacolod City GeoJSON', () => {
  const deployed = fs.readFileSync(path.join(__dirname, '../admin-bacolod-barangays.geojson'));
  const source = fs.readFileSync(path.join(__dirname, '../../isroute-adminweb/admin-bacolod-barangays.geojson'));
  assert.deepEqual(deployed, source);
  const browserMap = fs.readFileSync(path.join(__dirname, '../../isroute-adminweb/frontend/public/admin-bacolod-barangays.geojson'));
  assert.deepEqual(browserMap, source);
  assert.equal(boundaries.features.length, 61);
  assert.equal(new Set(boundaries.features.map(feature => feature.properties.psgc)).size, 61);
  assert.deepEqual(new Set(boundaries.features.map(feature => feature.geometry.type)), new Set(['Polygon', 'MultiPolygon']));
  assert.equal(boundaryForPsgc('064501002').properties.name, 'Alijis');
  assert.equal(boundaryForPsgc(64501002), undefined);
});

test('the bundled assignment choices match the GeoJSON barangays and PSGC codes', () => {
  const choices = require('../../isroute-adminweb/frontend/src/data/barangays.json');
  const expected = boundaries.features.map(({ properties }) => ({
    name: properties.name.replace(/ \(Pob\.\)$/, ''),
    psgc: properties.psgc,
  }));
  const byPsgc = (a, b) => a.psgc.localeCompare(b.psgc);
  assert.deepEqual(choices.map(({ name, psgc }) => ({ name, psgc })).sort(byPsgc), expected.sort(byPsgc));
  const rules = fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8');
  const ruleCatalog = rules.match(/function officialBarangayName\(code\) \{([\s\S]*?)\.get\(code, ''\);/)[1];
  const ruleChoices = [...ruleCatalog.matchAll(/'([0-9]{9})': '([^']+)'/g)].map(([, psgc, name]) => ({ name, psgc }));
  assert.deepEqual(ruleChoices.sort(byPsgc), expected);
});

test('coordinates determine the barangay, independent of submitted names and codes', () => {
  assert.deepEqual(classifyIncident({ lat: '10.65', lng: '122.95', brgy: 'Alijis', barangayPsgc: '064501002' }), {
    barangayPsgc: '064501057', barangayName: 'Taculing', boundaryStatus: 'verified',
  });
  assert.deepEqual(readCoordinates({ latitude: 10.65, longitude: 122.95 }), [122.95, 10.65]);
  const tanodPin = { coordinates: { latitude: 10.65, longitude: 122.95 } };
  assert.equal(classifyIncident(tanodPin).barangayPsgc, '064501057');
  assert.equal(classifyIncident({ ...tanodPin, lat: 0, lng: 0 }).boundaryStatus, 'outside');
  assert.equal(classifyIncident({ lat: 10.65, latitude: 10.64, lng: 122.95 }).boundaryStatus, 'invalid_coordinates');
  assert.equal(classifyIncident({ lat: '', lng: 0 }).boundaryStatus, 'invalid_coordinates');
  assert.equal(classifyIncident({ lat: 91, lng: 0 }).boundaryStatus, 'invalid_coordinates');
  assert.equal(classifyIncident({ lat: 0, lng: 0 }).boundaryStatus, 'outside');
});

test('multi-part polygons and holes are respected, and shared edges go to review', () => {
  const ring = (x, y, size) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]];
  const feature = (psgc, type, coordinates) => ({
    type: 'Feature', properties: { psgc, name: psgc }, geometry: { type, coordinates },
  });
  const multi = feature('a', 'MultiPolygon', [[ring(0, 0, 4), ring(1, 1, 2)], [ring(10, 10, 2)]]);
  const adjacent = feature('b', 'Polygon', [ring(4, 0, 2)]);
  assert.equal(classifyIncident({ lat: 11, lng: 11 }, [multi, adjacent]).barangayPsgc, 'a');
  assert.equal(classifyIncident({ lat: 2, lng: 2 }, [multi, adjacent]).boundaryStatus, 'outside');
  assert.equal(classifyIncident({ lat: 1, lng: 4 }, [multi, adjacent]).boundaryStatus, 'conflict');
});
