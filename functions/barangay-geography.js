const fs = require('node:fs');
const path = require('node:path');
const { booleanPointInPolygon } = require('@turf/boolean-point-in-polygon');

const boundaries = JSON.parse(fs.readFileSync(path.join(__dirname, 'admin-bacolod-barangays.geojson'), 'utf8'));
const boundariesByPsgc = new Map(boundaries.features.map(feature => [feature.properties.psgc, feature]));

function boundaryForPsgc(psgc) {
  return typeof psgc === 'string' ? boundariesByPsgc.get(psgc) : undefined;
}

function normalizeBarangayName(name) {
  return String(name || '').replace(/\s*\(Pob\.\)\s*$/i, '').trim();
}

function coordinate(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) {
    return Number(value);
  }
  return NaN;
}

function readCoordinates(record) {
  const flatLat = record.lat ?? record.latitude;
  const flatLng = record.lng ?? record.longitude;
  // Tanod reports store their pin as a nested object. A later relocation
  // writes flat coordinates, which take precedence over the original pin.
  const source = flatLat == null && flatLng == null ? record.coordinates : record;
  const lat = coordinate(source?.lat ?? source?.latitude);
  const lng = coordinate(source?.lng ?? source?.longitude);
  const consistent = [
    [source?.lat, source?.latitude, lat],
    [source?.lng, source?.longitude, lng],
  ].every(([first, second, value]) => first == null || second == null || coordinate(second) === value);
  if (!consistent || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return [lng, lat];
}

function classifyIncident(record, features = boundaries.features) {
  const point = readCoordinates(record);
  if (!point) return { barangayPsgc: null, barangayName: null, boundaryStatus: 'invalid_coordinates' };

  const matches = features.filter(feature => booleanPointInPolygon(point, feature));
  if (matches.length !== 1) {
    return { barangayPsgc: null, barangayName: null, boundaryStatus: matches.length ? 'conflict' : 'outside' };
  }
  const { psgc, name } = matches[0].properties;
  return { barangayPsgc: psgc, barangayName: name, boundaryStatus: 'verified' };
}

function hasCanonicalBoundary(record, classification) {
  return Object.entries(classification).every(([key, value]) => record[key] === value);
}

const LOCATION_FIELDS = ['lat', 'lng', 'latitude', 'longitude'];

module.exports = {
  boundaries, boundaryForPsgc, normalizeBarangayName, classifyIncident, hasCanonicalBoundary,
  readCoordinates, LOCATION_FIELDS,
};
