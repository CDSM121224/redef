import maplibregl from 'maplibre-gl';

export const EMPTY_BOUNDARIES = { type: 'FeatureCollection', features: [] };
export const MAP_CENTER = [122.973944, 10.685750];
export const ASSIGNED_BOUNDARY_COLOR = '#2563eb';
export const MAP_STYLE = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
      maxzoom: 19,
    },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
};

const SOURCE = 'barangay-boundaries';
export const BOUNDARY_FILL = 'barangay-boundary-fill';
export const BOUNDARY_LINE = 'barangay-boundary-line';
const collator = new Intl.Collator('en-PH', { numeric: true });

export const sortBoundaryFeatures = features => [...features].sort((a, b) =>
  collator.compare(a.properties.name, b.properties.name));

export function addBoundaryLayers(map) {
  map.addSource(SOURCE, { type: 'geojson', data: EMPTY_BOUNDARIES });
  map.addLayer({ id: BOUNDARY_FILL, type: 'fill', source: SOURCE });
  map.addLayer({ id: BOUNDARY_LINE, type: 'line', source: SOURCE });
  setBoundarySelection(map, '');
}

export function showBoundaries(map, features) {
  map.getSource(SOURCE)?.setData({ type: 'FeatureCollection', features });
}

export function setBoundarySelection(map, psgc) {
  const selected = ['==', ['get', 'psgc'], psgc];
  map.setPaintProperty(BOUNDARY_FILL, 'fill-color', ['case', selected, ASSIGNED_BOUNDARY_COLOR, '#475569']);
  map.setPaintProperty(BOUNDARY_FILL, 'fill-opacity', ['case', selected, 0.24, 0.12]);
  map.setPaintProperty(BOUNDARY_LINE, 'line-color', ['case', selected, ASSIGNED_BOUNDARY_COLOR, '#475569']);
  map.setPaintProperty(BOUNDARY_LINE, 'line-width', ['case', selected, 3, 1.2]);
}

export function getBoundaryBounds(features) {
  const bounds = new maplibregl.LngLatBounds();
  for (const { geometry } of features) {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const polygon of polygons) {
      for (const ring of polygon) {
        for (const [lng, lat] of ring) bounds.extend([lng, lat]);
      }
    }
  }
  return bounds;
}

export function fitBoundaries(map, features, opts = {}) {
  const bounds = getBoundaryBounds(features);
  if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 32, maxZoom: 16, ...opts });
}
