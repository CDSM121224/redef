import React, { useEffect, useRef, useState, useMemo } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { apiService, incidentQuery, isManagedIncident, recordData } from '../services/apiService';
import { useBarangayBoundaries } from '../hooks/useBarangayBoundaries';
import { formatScheduleTime, getTimePeriod, useMapSchedule } from '../hooks/useMapSchedule';
import ScheduleTimeInput from '../components/ScheduleTimeInput';
import { addBoundaryLayers, BOUNDARY_FILL, BOUNDARY_LINE, fitBoundaries, MAP_CENTER, MAP_STYLE, setBoundarySelection, showBoundaries } from '../utils/barangayMap';
import { AlertCircle, Loader, X, MapPin, Clock, Shield, Info, Tag } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { onSnapshot } from 'firebase/firestore';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const TIME_PERIODS = [
  { key: 'all', label: 'All', icon: '🗓️' },
  { key: 'morning', label: 'Day', icon: '☀️', hint: 'Configurable day hours' },
  { key: 'night', label: 'Night', icon: '🌙', hint: 'Configurable night hours' },
];

const DEFAULT_ZOOM = 14;
const ALERT_ZONES = [
  { zone: 'red', color: '#ef4444', label: 'High Risk', radiusMeters: 50 },
  { zone: 'yellow', color: '#eab308', label: 'Caution', radiusMeters: 100 },
  { zone: 'green', color: '#22c55e', label: 'Aware', radiusMeters: 150 },
];
const HEATMAP_LAYER = 'incident-heatmap';
const DENSITY_STOPS = [
  [0.32, '#21e6fa'],
  [0.5, '#a0f587'],
  [0.6, '#ffec18'],
  [0.7, '#ff881b'],
  [0.82, '#ff3030'],
];
const DENSITY_GRADIENT = `linear-gradient(to right, #1468ff, ${DENSITY_STOPS.map(([, color]) => color).join(', ')})`;
const LEGEND_HEADING = 'text-sm font-bold uppercase tracking-wide text-slate-100';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toMapDate(value) {
  if (value == null || value === '') return null;
  let date;
  if (typeof value?.toDate === 'function') date = value.toDate();
  else if (typeof value === 'object' && Number.isFinite(value.seconds)) date = new Date(value.seconds * 1000);
  else date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function getMapCoordinates(incident = {}) {
  const nested = incident.coordinates || incident.locationCoordinates || incident.coords || {};
  const rawLat = incident.lat ?? incident.latitude ?? nested.latitude ?? nested.lat;
  const rawLng = incident.lng ?? incident.longitude ?? nested.longitude ?? nested.lng;
  if (rawLat == null || rawLat === '' || rawLng == null || rawLng === '') return null;

  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

function normalizeMapRecord(record, source) {
  const coordinates = getMapCoordinates(record);
  return {
    ...record,
    _recordSource: source,
    type: getIncidentType(record),
    timestamp: toMapDate(record.timestamp) || toMapDate(record.createdAt) || toMapDate(record.created_at),
    lat: coordinates?.lat ?? null,
    lng: coordinates?.lng ?? null,
  };
}

function makeCirclePolygon(centerLng, centerLat, radiusM, steps = 64) {
  const latR = radiusM / 111320;
  const lngR = radiusM / (111320 * Math.cos(centerLat * Math.PI / 180));
  const coords = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    coords.push([centerLng + lngR * Math.cos(a), centerLat + latR * Math.sin(a)]);
  }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [coords] }, properties: {} };
}

function findClusters(crimes, MIN_COUNT = 3) {
  const pts = crimes.map(getMapCoordinates).filter(Boolean);
  const R = 0.0018;
  const used = new Array(pts.length).fill(false);
  const clusters = [];
  for (let i = 0; i < pts.length; i++) {
    if (used[i]) continue;
    const members = pts.reduce((acc, o, j) => {
      if (!used[j] && Math.abs(o.lat - pts[i].lat) < R && Math.abs(o.lng - pts[i].lng) < R) acc.push(j);
      return acc;
    }, []);
    if (members.length >= MIN_COUNT) {
      const lat = members.reduce((s, j) => s + pts[j].lat, 0) / members.length;
      const lng = members.reduce((s, j) => s + pts[j].lng, 0) / members.length;
      clusters.push({ lat, lng, count: members.length });
      members.forEach(j => { used[j] = true; });
    }
  }
  return clusters;
}

function getRiskLevel(crime) {
  if (crime.risk_level) return crime.risk_level;
  if (crime.riskLevel) return crime.riskLevel;
  const type = (crime.crime_type || crime.crimeType || crime.type || '').toLowerCase();
  if (['robbery', 'assault', 'homicide', 'murder', 'rape', 'theft', 'carnapping', 'kidnapping'].includes(type)) return 'High Risk';
  if (['snatching', 'hold-up', 'harassment'].includes(type)) return 'Caution';
  return 'Caution';
}

function getRiskColor(level) {
  const l = (level || '').toLowerCase();
  if (l.includes('high')) return '#ef4444';
  if (l.includes('caution') || l.includes('medium')) return '#eab308';
  return '#22c55e';
}

function getStatusStyle(status) {
  switch ((status || '').toLowerCase()) {
    case 'active':
    case 'pending': return { bg: 'rgba(239,68,68,0.15)', border: 'rgba(239,68,68,0.4)', text: '#fca5a5' };
    case 'investigating':
    case 'under_review': return { bg: 'rgba(234,179,8,0.15)', border: 'rgba(234,179,8,0.4)', text: '#fde68a' };
    case 'solved':
    case 'resolved': return { bg: 'rgba(34,197,94,0.15)', border: 'rgba(34,197,94,0.4)', text: '#86efac' };
    default: return { bg: 'rgba(100,116,139,0.15)', border: 'rgba(100,116,139,0.4)', text: '#94a3b8' };
  }
}

function formatStatus(status) {
  const map = {
    active: 'Active', pending: 'Pending', investigating: 'Investigating',
    under_review: 'Investigating', solved: 'Solved', resolved: 'Resolved',
    archived: 'Archived', rejected: 'Rejected', closed: 'Closed',
  };
  return map[(status || '').toLowerCase()] ||
    (status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Unknown');
}

function formatDateTime(ts) {
  if (!ts) return { date: 'Unknown', time: 'Unknown' };
  let d;
  if (ts && typeof ts === 'object' && ts.toDate) d = ts.toDate();
  else if (ts && typeof ts === 'object' && ts.seconds) d = new Date(ts.seconds * 1000);
  else d = new Date(ts);
  if (isNaN(d)) return { date: 'Unknown', time: 'Unknown' };
  return {
    date: d.toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' }),
    time: d.toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit', hour12: true }),
  };
}

function getIncidentType(c) {
  return c.crime_type || c.crimeType || c.type || c.incident_type || c.incidentType || 'Unknown';
}

function shortId(id) {
  if (!id) return 'N/A';
  return 'INC-' + id.slice(-5).toUpperCase();
}

// ---------------------------------------------------------------------------
// Incident Details Modal
// ---------------------------------------------------------------------------

const IncidentModal = ({ crime, onClose }) => {
  if (!crime) return null;
  const riskLevel = getRiskLevel(crime);
  const riskColor = getRiskColor(riskLevel);
  const ss = getStatusStyle(crime.status);
  const type = getIncidentType(crime);
  const ts = crime.timestamp || crime.created_at || crime.createdAt;
  const { date, time } = formatDateTime(ts);
  const lat = parseFloat(crime.lat ?? crime.latitude ?? 0);
  const lng = parseFloat(crime.lng ?? crime.longitude ?? 0);

  return (
    <div
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      style={{
        position: 'fixed', inset: 0, zIndex: 9999,
        background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(6px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      }}
    >
      <style>{`@keyframes miAnim{from{opacity:0;transform:translateY(18px) scale(0.96)}to{opacity:1;transform:none}}`}</style>
      <div style={{
        background: 'linear-gradient(165deg,#0f172a 0%,#1e293b 100%)',
        border: '1px solid rgba(255,255,255,0.1)', borderRadius: 20,
        width: '100%', maxWidth: 480, overflow: 'hidden',
        boxShadow: '0 25px 60px rgba(0,0,0,0.6)',
        animation: 'miAnim .22s cubic-bezier(.34,1.46,.64,1)',
      }}>
        {/* Header */}
        <div style={{
          background: `linear-gradient(135deg,${riskColor}22,${riskColor}08)`,
          borderBottom: `1px solid ${riskColor}33`,
          padding: '18px 20px 16px',
          display: 'flex', alignItems: 'flex-start', gap: 12,
        }}>
          <div style={{ width: 40, height: 40, borderRadius: 12, background: `${riskColor}22`, border: `1.5px solid ${riskColor}55`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Shield size={18} color={riskColor} />
          </div>
          <div style={{ flex: 1 }}>
            <p style={{ color: 'rgba(255,255,255,0.4)', fontSize: 10, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 3 }}>Incident Details</p>
            <h2 style={{ color: '#f1f5f9', fontSize: 16, fontWeight: 800, margin: 0 }}>{shortId(crime.id)}</h2>
          </div>
          <button onClick={onClose} style={{ background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 10, width: 32, height: 32, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <X size={15} color="rgba(255,255,255,0.6)" />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '18px 20px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* Badges */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ background: `${riskColor}22`, border: `1px solid ${riskColor}55`, color: riskColor, fontSize: 11, fontWeight: 700, borderRadius: 20, padding: '3px 10px' }}>
              ⚠️ {riskLevel}
            </span>
            <span style={{ background: ss.bg, border: `1px solid ${ss.border}`, color: ss.text, fontSize: 11, fontWeight: 700, borderRadius: 20, padding: '3px 10px' }}>
              {formatStatus(crime.status)}
            </span>
          </div>

          {/* Info rows */}
          {[
            { icon: <Tag size={13} />, label: 'Type', value: type },
            { icon: <MapPin size={13} />, label: 'Location', value: crime.location || 'Unknown location' },
            { icon: <Clock size={13} />, label: 'Date', value: date },
            { icon: <Clock size={13} />, label: 'Time', value: time },
          ].map(({ icon, label, value }) => (
            <div key={label} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
              <span style={{ color: 'rgba(255,255,255,0.3)', marginTop: 1, flexShrink: 0 }}>{icon}</span>
              <span style={{ color: 'rgba(255,255,255,0.38)', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.7px', minWidth: 70, paddingTop: 1, flexShrink: 0 }}>{label}</span>
              <span style={{ color: 'rgba(255,255,255,0.85)', fontSize: 13, fontWeight: 500, flex: 1, lineHeight: 1.4 }}>{value}</span>
            </div>
          ))}

          {/* Description */}
          {(crime.description || crime.story) && (
            <div style={{ padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
              <div style={{ display: 'flex', gap: 10, marginBottom: 6 }}>
                <Info size={13} color="rgba(255,255,255,0.3)" style={{ flexShrink: 0, marginTop: 1 }} />
                <span style={{ color: 'rgba(255,255,255,0.38)', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.7px' }}>Description</span>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 10, padding: '10px 12px', marginLeft: 23, color: 'rgba(255,255,255,0.65)', fontSize: 12, lineHeight: 1.6 }}>
                {crime.description || crime.story}
              </div>
            </div>
          )}

          {/* Coordinates */}
          {(lat !== 0 || lng !== 0) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
              <MapPin size={13} color="rgba(255,255,255,0.3)" style={{ flexShrink: 0 }} />
              <span style={{ color: 'rgba(255,255,255,0.38)', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.7px', minWidth: 70, flexShrink: 0 }}>Coords</span>
              <span style={{ color: 'rgba(255,255,255,0.45)', fontSize: 12, fontFamily: 'monospace' }}>{lat.toFixed(6)}, {lng.toFixed(6)}</span>
            </div>
          )}

          {/* Admin notes */}
          {crime.admin_notes && (
            <div style={{ background: 'rgba(59,130,246,0.08)', border: '1px solid rgba(59,130,246,0.2)', borderRadius: 12, padding: '10px 14px' }}>
              <p style={{ color: 'rgba(147,197,253,0.7)', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.7px', marginBottom: 5 }}>Admin Notes</p>
              <p style={{ color: 'rgba(255,255,255,0.65)', fontSize: 12, lineHeight: 1.6 }}>{crime.admin_notes}</p>
            </div>
          )}

          {/* Full ID */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0' }}>
            <Info size={13} color="rgba(255,255,255,0.3)" style={{ flexShrink: 0 }} />
            <span style={{ color: 'rgba(255,255,255,0.38)', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.7px', minWidth: 70, flexShrink: 0 }}>Report ID</span>
            <span style={{ color: 'rgba(255,255,255,0.4)', fontSize: 11, fontFamily: 'monospace', wordBreak: 'break-all' }}>{crime.id}</span>
          </div>

          {/* Close */}
          <button
            onClick={onClose}
            style={{ marginTop: 4, width: '100%', padding: 11, background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 12, cursor: 'pointer', color: 'rgba(255,255,255,0.65)', fontSize: 13, fontWeight: 600 }}
            onMouseOver={e => e.currentTarget.style.background = 'rgba(255,255,255,0.12)'}
            onMouseOut={e => e.currentTarget.style.background = 'rgba(255,255,255,0.07)'}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// MapViewPage
// ---------------------------------------------------------------------------

const MapViewPage = () => {
  const mapContainer = useRef(null);
  const map = useRef(null);
  // Live reference to all crimes — used by map click handlers without
  // needing to re-register them on every render.
  const crimesRef = useRef([]);
  const incidentMarkersRef = useRef([]); // DOM markers for animated red dots

  const [crimes, setCrimes] = useState([]);
  const [timePeriod, setTimePeriod] = useState('all');
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [mapReady, setMapReady] = useState(false);
  const [showBoundarySettings, setShowBoundarySettings] = useState(false);
  const [selectedCrime, setSelectedCrime] = useState(null);
  const { isDarkMode } = useTheme();
  const mapCanvasFilter = isDarkMode ? 'invert(1) hue-rotate(180deg) brightness(0.8) contrast(1.1)' : 'none';
  const { barangay: adminBarangay, assignedBarangayPsgc, isBrgyAdmin, isSuperAdmin } = useAuth();
  const { boundaries, changeBoundary } = useMapSchedule(isSuperAdmin);
  const barangayFilter = isBrgyAdmin ? assignedBarangayPsgc || '' : null;
  const { features: barangayFeatures, error: boundaryError } = useBarangayBoundaries(isSuperAdmin || Boolean(assignedBarangayPsgc));
  const [selectedPsgc, setSelectedPsgc] = useState('');
  const [administrators, setAdministrators] = useState([]);
  const [assignmentError, setAssignmentError] = useState('');

  // Keep crimesRef in sync so click handlers always see latest data.
  useEffect(() => { crimesRef.current = crimes; }, [crimes]);

  const filteredCrimes = useMemo(() => {
    const active = crimes.filter(c => String(c.status || '').trim().toLowerCase() === 'active');
    if (timePeriod === 'all') return active;
    return active.filter(c => c.timestamp && getTimePeriod(c.timestamp, boundaries) === timePeriod);
  }, [crimes, timePeriod, boundaries]);


  useEffect(() => {
    if (barangayFilter === '') {
      setCrimes([]);
      setLoading(false);
      return undefined;
    }

    let active = true;
    const loaded = new Set();
    const groups = { crime: [], incident: [] };
    setLoading(true);
    const subscribe = (collectionName, source) => onSnapshot(
      incidentQuery(collectionName, barangayFilter),
      { includeMetadataChanges: true },
      snapshot => {
        if (!active || snapshot.metadata.fromCache) return;
        loaded.add(source);
        groups[source] = snapshot.docs
          .map(recordData)
          .filter(record => source !== 'incident' || isManagedIncident(record))
          .map(record => normalizeMapRecord(record, source));
        setCrimes([...groups.crime, ...groups.incident]);
        if (loaded.size === 2) setLoading(false);
      },
      error => {
        if (!active) return;
        console.error('Failed to load incidents for the map:', error);
        groups[source] = [];
        setCrimes([...groups.crime, ...groups.incident]);
        setError('Some incident data could not be loaded.');
        setLoading(false);
      },
    );
    const unsubscribe = [subscribe('crimes', 'crime'), subscribe('incidents', 'incident')];
    return () => {
      active = false;
      unsubscribe.forEach(stop => stop());
    };
  }, [barangayFilter]);

  // ── Map initialisation (runs once) ─────────────────────────────────────────
  useEffect(() => {
    if (!mapContainer.current || map.current) return;
    try {
      map.current = new maplibregl.Map({
        container: mapContainer.current,
        style: MAP_STYLE,
        center: MAP_CENTER,
        zoom: DEFAULT_ZOOM,
        attributionControl: false,
      });
      map.current.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'top-right');
      map.current.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
      map.current.setPadding({ top: 10, right: 10, bottom: 10, left: 10 });

      map.current.on('load', () => {
        addBoundaryLayers(map.current);

        // Both layers use the same points as the clickable green markers.
        map.current.addSource('incidents', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
        map.current.addLayer({
          id: HEATMAP_LAYER,
          type: 'heatmap',
          source: 'incidents',
          layout: { visibility: 'none' },
          paint: {
            'heatmap-weight': 1,
            'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 10, 0.9, 14, 1.28, 17, 1.3],
            'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 10, 24, 14, 51, 17, 60],
            'heatmap-opacity': 0.9,
            'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
              0, 'rgba(20,104,255,0)',
              0.16, 'rgba(20,104,255,0.48)',
              ...DENSITY_STOPS.flat()],
          },
        }, BOUNDARY_LINE);

        // Draw the zone fills below their outlines.
        map.current.addSource('alert-circles', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
        map.current.addLayer({ id: 'alert-green-fill', type: 'fill', source: 'alert-circles', filter: ['==', ['get', 'zone'], 'green'], paint: { 'fill-color': '#22c55e', 'fill-opacity': 0.08 } });
        map.current.addLayer({ id: 'alert-yellow-fill', type: 'fill', source: 'alert-circles', filter: ['==', ['get', 'zone'], 'yellow'], paint: { 'fill-color': '#eab308', 'fill-opacity': 0.12 } });
        map.current.addLayer({ id: 'alert-red-fill', type: 'fill', source: 'alert-circles', filter: ['==', ['get', 'zone'], 'red'], paint: { 'fill-color': '#ef4444', 'fill-opacity': 0.18 } });
        map.current.addLayer({ id: 'alert-green-stroke', type: 'line', source: 'alert-circles', filter: ['==', ['get', 'zone'], 'green'], paint: { 'line-color': '#22c55e', 'line-width': 2, 'line-opacity': 0.6 } });
        map.current.addLayer({ id: 'alert-yellow-stroke', type: 'line', source: 'alert-circles', filter: ['==', ['get', 'zone'], 'yellow'], paint: { 'line-color': '#eab308', 'line-width': 2, 'line-opacity': 0.75 } });
        map.current.addLayer({ id: 'alert-red-stroke', type: 'line', source: 'alert-circles', filter: ['==', ['get', 'zone'], 'red'], paint: { 'line-color': '#ef4444', 'line-width': 2.5, 'line-opacity': 0.9 } });

        // ── Incident dot source ──────────────────────────────────────────────
        // Features store only the incident ID as a property.
        // The click handler looks up the full object from crimesRef at click time,
        // guaranteeing Circle A → Incident A with no cross-contamination.
        // Inject gPulse + gRing keyframes (same as Tanod map) once into document
        if (!document.getElementById('isroute-incident-pulse-style')) {
          const style = document.createElement('style');
          style.id = 'isroute-incident-pulse-style';
          style.textContent = [
            '@keyframes iGPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.2)}}',
            '@keyframes iGRing{0%{transform:scale(1);opacity:.8}100%{transform:scale(2.8);opacity:0}}',
          ].join('');
          document.head.appendChild(style);
        }
        // Invisible hit-target on top — larger radius for easier clicking.
        map.current.addLayer({
          id: 'incident-hit',
          type: 'circle',
          source: 'incidents',
          paint: {
            'circle-radius': 14,
            'circle-color': '#000000',
            'circle-opacity': 0,
            'circle-stroke-width': 0,
          },
        });

        // ── Click handlers ───────────────────────────────────────────────────
        const handleIncidentClick = e => {
          const feat = e.features && e.features[0];
          if (!feat) return;
          const crime = crimesRef.current.find(c => c.id === feat.properties.id);
          if (crime) setSelectedCrime(crime);
        };
        map.current.on('click', 'incident-hit', handleIncidentClick);
        map.current.on('mouseenter', 'incident-hit', () => { map.current.getCanvas().style.cursor = 'pointer'; });
        map.current.on('mouseleave', 'incident-hit', () => { map.current.getCanvas().style.cursor = ''; });

        setMapReady(true);
        setTimeout(() => map.current && map.current.resize(), 300);
      });

      map.current.on('error', e => console.warn('Map tile error:', e));

      // ResizeObserver keeps marker positions correct when sidebar/panel toggles
      const ro = new ResizeObserver(() => {
        if (map.current) map.current.resize();
      });
      ro.observe(mapContainer.current);

    } catch (e) {
      console.error('Map setup error:', e);
      setError('Failed to initialize map');
    }
    return () => {
      if (map.current) { map.current.remove(); map.current = null; }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Dark-mode tile filter ──────────────────────────────────────────────────
  useEffect(() => {
    const apply = () => {
      const canvas = map.current?.getCanvas();
      if (canvas) {
        canvas.style.filter = mapCanvasFilter;
      }
    };
    if (mapReady) apply();
    else if (map.current) map.current.once('load', apply);
  }, [mapCanvasFilter, mapReady]);

  useEffect(() => {
    if (mapReady) map.current?.setLayoutProperty(HEATMAP_LAYER, 'visibility', showHeatmap ? 'visible' : 'none');
  }, [mapReady, showHeatmap]);

  // ── Sync GeoJSON data whenever filteredCrimes changes ─────────────────────
  useEffect(() => {
    if (!map.current || !mapReady) return;

    // Alert-zone rings
    const clusters = findClusters(filteredCrimes, 3);
    const circleFeatures = clusters.flatMap(({ lat, lng }) => ALERT_ZONES.map(({ zone, radiusMeters }) => ({
      ...makeCirclePolygon(lng, lat, radiusMeters),
      properties: { zone },
    })));
    map.current.getSource('alert-circles')?.setData({ type: 'FeatureCollection', features: circleFeatures });

    // ── Animated DOM markers — 0×0 anchor for pixel-perfect coordinate ───────
    // Strategy: wrapper is 0×0. MapLibre places (0,0) of wrapper exactly at the
    // coordinate. Ring and dot are centered at (0,0) using top/left = -(size/2).
    incidentMarkersRef.current.forEach(m => m.remove());
    incidentMarkersRef.current = [];

    const DOT_COLOR = '#22c55e';
    const validIncidents = filteredCrimes
      .map(incident => ({ incident, coordinates: getMapCoordinates(incident) }))
      .filter(item => item.coordinates);

    validIncidents.forEach(({ incident: c, coordinates }) => {
      const { lng, lat } = coordinates;

      // 0×0 wrapper — MapLibre 'center' anchor pins (0,0) exactly at coordinate
      const wrapper = document.createElement('div');
      wrapper.style.cssText = [
        'position:relative',
        'width:0',
        'height:0',
        'overflow:visible',
        'pointer-events:none',
        'cursor:pointer',
      ].join(';');

      // Sonar ring: 20×20, centered at (0,0) → top:-10; left:-10
      const ring = document.createElement('div');
      ring.style.cssText = [
        'position:absolute',
        'width:20px',
        'height:20px',
        'border-radius:50%',
        'background:transparent',
        'border:2px solid ' + DOT_COLOR,
        'top:-10px',
        'left:-10px',
        'animation:iGRing 1.8s ease-out infinite',
        'pointer-events:none',
      ].join(';');

      // Inner dot: 12×12, centered at (0,0) → top:-6; left:-6
      const dot = document.createElement('div');
      dot.style.cssText = [
        'position:absolute',
        'width:12px',
        'height:12px',
        'border-radius:50%',
        'background:' + DOT_COLOR,
        'border:2px solid #fff',
        'top:-6px',
        'left:-6px',
        'box-shadow:0 0 6px ' + DOT_COLOR + ',0 0 12px ' + DOT_COLOR + '55',
        'animation:iGPulse 1.8s ease-in-out infinite',
        'pointer-events:all',
        'cursor:pointer',
      ].join(';');

      wrapper.appendChild(ring);
      wrapper.appendChild(dot);

      // Click on the dot (not wrapper since wrapper is 0×0)
      dot.addEventListener('click', (e) => {
        e.stopPropagation();
        setSelectedCrime(c);
      });

      const marker = new maplibregl.Marker({ element: wrapper, anchor: 'top-left' })
        .setLngLat([lng, lat])
        .addTo(map.current);

      incidentMarkersRef.current.push(marker);
    });

    // Share the displayed marker coordinates with the heatmap and map hit targets.
    const incidentFeatures = validIncidents.map(({ incident, coordinates }) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [coordinates.lng, coordinates.lat] },
      properties: { id: incident.id },
    }));
    map.current.getSource('incidents')?.setData({ type: 'FeatureCollection', features: incidentFeatures });

  }, [filteredCrimes, mapReady]);

  useEffect(() => {
    if (mapReady && map.current) {
      setTimeout(() => map.current && map.current.resize(), 80);
    }
  }, [showBoundarySettings, mapReady]);


  useEffect(() => {
    let active = true;
    if (!isSuperAdmin) return undefined;
    apiService.getBrgyAdmins().then(accounts => {
      if (active) setAdministrators(accounts);
    }).catch(error => {
      if (active) setAssignmentError(error.message || 'Barangay assignments could not be loaded.');
    });
    return () => { active = false; };
  }, [isSuperAdmin]);

  const visibleBoundaries = useMemo(() => isSuperAdmin ? barangayFeatures
    : barangayFeatures.filter(feature => feature.properties.psgc === assignedBarangayPsgc),
  [assignedBarangayPsgc, barangayFeatures, isSuperAdmin]);

  useEffect(() => {
    if (!mapReady || !map.current) return;
    showBoundaries(map.current, visibleBoundaries);
    fitBoundaries(map.current, visibleBoundaries, { duration: 0 });
  }, [mapReady, visibleBoundaries]);

  useEffect(() => {
    const instance = map.current;
    if (!mapReady || !instance) return undefined;
    setBoundarySelection(instance, isSuperAdmin ? selectedPsgc : assignedBarangayPsgc || '');
    if (!isSuperAdmin) return undefined;
    const choose = event => {
      if (event.features?.length) setSelectedPsgc(event.features[0].properties.psgc);
    };
    instance.on('click', BOUNDARY_FILL, choose);
    return () => instance.off('click', BOUNDARY_FILL, choose);
  }, [assignedBarangayPsgc, isSuperAdmin, mapReady, selectedPsgc]);

  const selectedBoundary = visibleBoundaries.find(feature => feature.properties.psgc === selectedPsgc)?.properties;
  const selectedAdmin = administrators.find(account => account.assignedBarangayPsgc === selectedPsgc);

  const activeMarkerCount = filteredCrimes.filter(c => getMapCoordinates(c)).length;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col" style={{ height: 'calc(100vh - 4rem)', padding: '2rem', boxSizing: 'border-box' }}>

      {/* ── Header ── */}
      <div className="flex flex-wrap justify-between items-center gap-3 mb-3 flex-shrink-0">
        <div>
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white tracking-tight">
            Live Map <span className="text-primary-600 dark:text-primary-500 font-light">View</span>
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{isSuperAdmin ? 'Bacolod City' : adminBarangay || 'No assigned barangay'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">

          {/* Time-period filter */}
          <div className="flex items-center bg-slate-100 dark:bg-white/5 p-1 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm gap-1">
            {TIME_PERIODS.map(p => (
              <button
                key={p.key}
                onClick={() => setTimePeriod(p.key)}
                title={p.hint || ''}
                className={`px-3 py-1.5 rounded-xl text-sm font-medium transition-all duration-200 flex items-center gap-1.5 ${timePeriod === p.key
                  ? 'bg-primary-500 text-white shadow-[0_2px_8px_rgba(59,130,246,0.35)]'
                  : 'text-slate-500 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
              >
                <span>{p.icon}</span>
                <span>{p.label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={showHeatmap}
            onClick={() => setShowHeatmap(visible => !visible)}
            className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-semibold text-slate-900 shadow-sm transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:bg-white/10"
          >
            <span aria-hidden="true" className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${showHeatmap ? 'bg-primary-500' : 'bg-slate-300 dark:bg-slate-600'}`}>
              <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${showHeatmap ? 'translate-x-5' : ''}`} />
            </span>
            Heatmap
          </button>

          {/* Active count */}
          {!loading && (
            <div className="glass px-3 py-1.5 rounded-xl flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
              <span className="text-slate-700 dark:text-slate-200 text-sm font-medium">
                {activeMarkerCount} active incidents
              </span>
            </div>
          )}

          {/* Settings toggle */}
          {isSuperAdmin && (
            <button
              onClick={() => setShowBoundarySettings(s => !s)}
              title="Configure day/night hours"
              className={`w-9 h-9 rounded-xl border flex items-center justify-center text-base transition-all ${showBoundarySettings
                ? 'bg-primary-500/10 border-primary-400 text-primary-600 dark:text-primary-400'
                : 'bg-slate-100 dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
                }`}
            >⚙️</button>
          )}

          {loading && (
            <div className="glass px-4 py-2 rounded-xl flex items-center gap-2">
              <Loader className="animate-spin text-primary-500" size={18} />
              <span className="text-primary-700 dark:text-primary-300 text-sm font-medium">Syncing...</span>
            </div>
          )}
          {error && (
            <div className="bg-red-50 dark:bg-red-500/20 border border-red-200 dark:border-red-500/30 px-4 py-2 rounded-xl flex items-center gap-2">
              <AlertCircle className="text-red-500 dark:text-red-400" size={18} />
              <span className="text-red-600 dark:text-red-300 text-sm font-medium">{error}</span>
            </div>
          )}
        </div>
      </div>

      {(boundaryError || assignmentError) && <p role="alert" className="mb-2 text-sm text-red-600 dark:text-red-400">{boundaryError || assignmentError}</p>}
      {selectedBoundary && <div className="glass mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl px-3 py-2 text-sm text-slate-700 dark:text-slate-200">
        <strong>{selectedBoundary.name}</strong>
        <span>PSGC {selectedBoundary.psgc}</span>
        <span>{selectedBoundary.area_km2} km²</span>
        <span>Administrator {selectedAdmin?.name || selectedAdmin?.email || (assignmentError ? 'Unavailable' : 'Unassigned')}</span>
      </div>}

      {/* ── Boundary settings panel ── */}
      {isSuperAdmin && showBoundarySettings && (
        <div className="glass-card p-5 mb-3 border border-primary-200 dark:border-primary-500/30 flex-shrink-0">
          <h3 className="text-sm font-bold text-slate-700 dark:text-white mb-4 uppercase tracking-wider">
            ⚙️ Customize Day &amp; Night Hours
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Day */}
            <div className="bg-amber-50/60 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 rounded-2xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <span className="text-lg">☀️</span>
                <span className="text-sm font-bold text-amber-700 dark:text-amber-300 uppercase tracking-wider">Day</span>
                <span className="ml-auto text-xs text-amber-600 dark:text-amber-400 font-mono bg-amber-100 dark:bg-amber-500/20 px-2 py-0.5 rounded-lg">
                  {formatScheduleTime(boundaries.morningStart)} – {formatScheduleTime(boundaries.morningEnd)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {[{ field: 'morningStart', label: 'Starts at' }, { field: 'morningEnd', label: 'Ends at' }].map(({ field, label }) => (
                  <div key={field}>
                    <label className="block text-amber-600 dark:text-amber-400 text-xs font-semibold mb-1.5 uppercase tracking-wider">{label}</label>
                    <div className="flex items-center gap-2">
                      <ScheduleTimeInput
                        value={boundaries[field]}
                        aria-label={`Day ${label.toLowerCase()}`}
                        onCommit={time => changeBoundary(field, time)}
                        className="w-full min-w-0 px-2 py-1.5 text-sm bg-white dark:bg-dark-900/70 border border-amber-300 dark:border-amber-500/30 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            {/* Night */}
            <div className="bg-indigo-50/60 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/20 rounded-2xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <span className="text-lg">🌙</span>
                <span className="text-sm font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider">Night</span>
                <span className="ml-auto text-xs text-indigo-600 dark:text-indigo-400 font-mono bg-indigo-100 dark:bg-indigo-500/20 px-2 py-0.5 rounded-lg">
                  {formatScheduleTime(boundaries.nightStart)} – {formatScheduleTime(boundaries.nightEnd)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {[{ field: 'nightStart', label: 'Starts at' }, { field: 'nightEnd', label: 'Ends at' }].map(({ field, label }) => (
                  <div key={field}>
                    <label className="block text-indigo-600 dark:text-indigo-400 text-xs font-semibold mb-1.5 uppercase tracking-wider">{label}</label>
                    <div className="flex items-center gap-2">
                      <ScheduleTimeInput
                        value={boundaries[field]}
                        aria-label={`Night ${label.toLowerCase()}`}
                        onCommit={time => changeBoundary(field, time)}
                        className="w-full min-w-0 px-2 py-1.5 text-sm bg-white dark:bg-dark-900/70 border border-indigo-300 dark:border-indigo-500/30 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-400 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-3 h-2 rounded-full bg-gradient-to-r from-indigo-400 via-violet-500 to-indigo-400 opacity-60" />
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Schedule times use Bacolod local time.</p>
        </div>
      )}

      {/* ── Map ── */}
      <div className="glass-card flex-1 min-h-0 relative rounded-2xl" style={{ overflow: 'hidden' }}>
        <div
          ref={mapContainer}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', borderRadius: 'inherit' }}
        />

        {/* Legend */}
        <div style={{
          position: 'absolute', bottom: 24, right: 16, zIndex: 10,
          background: 'rgba(15,23,42,0.88)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
          border: '1px solid rgba(255,255,255,0.1)', borderRadius: 16,
          padding: '16px 22px', width: 280, maxWidth: 'calc(100% - 32px)',
          maxHeight: 'calc(100% - 48px)', overflowY: 'auto',
          boxShadow: '0 8px 32px rgba(0,0,0,0.35)',
        }}>
          <section aria-label="Alert Zones">
            <p className={LEGEND_HEADING}>Alert Zones</p>
            <div className="mt-2 space-y-1.5">
              {ALERT_ZONES.map(({ color, label, radiusMeters }) => (
                <div key={label} className="flex items-center gap-3 text-sm font-semibold text-slate-100">
                  <span aria-hidden="true" className="h-4 w-4 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                  <span className="flex-1">{label}</span>
                  <span className="text-xs font-normal text-slate-300">{radiusMeters} m</span>
                </div>
              ))}
            </div>
          </section>

          <section aria-label="Incidents" className="mt-3 border-t border-white/10 pt-3">
            <p className={LEGEND_HEADING}>Incidents</p>
            <div className="mb-2 mt-1.5 flex items-center gap-2.5 text-sm font-semibold text-slate-100">
              <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 rounded-full border-2 border-white bg-green-500 shadow-[0_0_7px_#22c55e99]" />
              Active report
            </div>
            <p className="flex items-start gap-2.5 text-xs leading-relaxed text-slate-300">
              <span aria-hidden="true" className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400/40" />
              <span>Click any green dot<br />to view incident details</span>
            </p>
          </section>

          {showHeatmap && (
            <section aria-label="Incident Density" className="mt-3 border-t border-white/10 pt-3">
              <p className={LEGEND_HEADING}>Incident Density</p>
              <div aria-hidden="true" className="mt-2 h-6 rounded-full" style={{ background: DENSITY_GRADIENT, filter: mapCanvasFilter }} />
              <div className="mt-1.5 flex justify-between text-xs font-medium text-slate-100">
                <span>Low</span>
                <span>High</span>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* ── Incident details modal ── */}
      {selectedCrime && (
        <IncidentModal crime={selectedCrime} onClose={() => setSelectedCrime(null)} />
      )}
    </div>
  );
};

export default MapViewPage;
