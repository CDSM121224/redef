/**
 * analytics.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Normalisation + aggregation helpers for the Super Admin Descriptive Analytics
 * dashboard.
 *
 * Real Firestore records live in two collections with slightly different
 * shapes:
 *   incidents — user/tanod reports: `brgy`, `type`, `status: 'pending'`,
 *               ISO `timestamp` (legacy docs may use `createdAt`)
 *   crimes    — admin-created / confirmed records: `barangay`, `crimeType`,
 *               ISO `timestamp`, status active|solved|archived
 *
 * Everything below is defensive: missing dates, missing barangays, unknown
 * statuses and malformed coordinates are handled without throwing, so a single
 * bad document can never blank out the dashboard.
 */

import { BARANGAYS } from '../data/barangays';
import { INCIDENT_TYPE_CATEGORIES, incidentTypeKey, summarizeIncidentTypes } from './incidentTypes';

export const MONTH_LABELS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export const STATUS_GROUPS = [
  {
    key: 'pending',
    label: 'Pending',
    description: 'Pending review, verify, under review',
    statuses: ['pending', 'verify', 'under_review'],
    color: '#f59e0b',
  },
  {
    key: 'confirmed',
    label: 'Confirmed',
    description: 'Active, verified, approved, confirmed',
    statuses: ['active', 'verified', 'approved', 'confirmed'],
    color: '#2563eb',
  },
  {
    key: 'resolved',
    label: 'Resolved',
    description: 'Solved or resolved',
    statuses: ['solved', 'resolved'],
    color: '#10b981',
  },
  {
    key: 'dismissed',
    label: 'Archived / Dismissed',
    description: 'Archived, duplicated, fabricated',
    statuses: ['archived', 'duplicated', 'fabricated'],
    color: '#64748b',
  },
];

const STATUS_GROUP_LOOKUP = STATUS_GROUPS.reduce((acc, group) => {
  group.statuses.forEach((status) => {
    acc[status] = group.key;
  });
  return acc;
}, {});

const KNOWN_TYPE_LABELS = {
  ...Object.fromEntries(INCIDENT_TYPE_CATEGORIES.map(({ value, label }) => [value, label])),
  assault: 'Assault',
  'physical injury': 'Physical Injury',
  homicide: 'Homicide',
  murder: 'Murder',
  rape: 'Rape',
  kidnapping: 'Kidnapping',
  carnapping: 'Carnapping',
  snatching: 'Snatching',
  'hold-up': 'Hold-Up',
  'drug-related': 'Drug-Related',
  'illegal drugs': 'Illegal Drugs',
  vandalism: 'Vandalism',
  trespassing: 'Trespassing',
  fire: 'Fire',
  'domestic violence': 'Domestic Violence',
  'public disturbance': 'Public Disturbance',
};

// ── Barangay normalisation ───────────────────────────────────────────────────
const BARANGAY_LOOKUP = (() => {
  const map = new Map();
  BARANGAYS.forEach(({ id, name }) => {
    map.set(String(id).toLowerCase(), name);
    map.set(String(name).toLowerCase(), name);
    map.set(String(name).toLowerCase().replace(/\s+/g, '-'), name);
    map.set(String(name).toLowerCase().replace(/\s+/g, ''), name);
  });
  return map;
})();

/**
 * Map a stored barangay value onto the canonical Bacolod City list.
 * Accepts `brgy`, `barangay`, ids (`barangay-1`) and common spellings.
 * Unknown values are preserved (trimmed) instead of being dropped.
 */
export function canonicalBarangayName(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return 'Unassigned';

  const lower = raw.toLowerCase().replace(/\s+/g, ' ').trim();
  if (BARANGAY_LOOKUP.has(lower)) return BARANGAY_LOOKUP.get(lower);

  const cleaned = lower
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(barangay|brgy|bgy)\s+/, '');

  if (/^\d{1,2}$/.test(cleaned)) {
    const numbered = `barangay-${Number(cleaned)}`;
    if (BARANGAY_LOOKUP.has(numbered)) return BARANGAY_LOOKUP.get(numbered);
  }

  const hyphenated = cleaned.replace(/\s+/g, '-');
  if (BARANGAY_LOOKUP.has(hyphenated)) return BARANGAY_LOOKUP.get(hyphenated);
  if (BARANGAY_LOOKUP.has(cleaned)) return BARANGAY_LOOKUP.get(cleaned);

  return raw;
}

// ── Generic helpers ─────────────────────────────────────────────────────────
const firstNonEmpty = (...values) => {
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (value !== null && value !== undefined && String(value).trim() !== '') {
      return value;
    }
  }
  return '';
};

export function toAnalyticsDate(value) {
  if (value === null || value === undefined || value === '') return null;

  if (typeof value.toDate === 'function') {
    const date = value.toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'object' && Number.isFinite(value.seconds)) {
    const date = new Date(value.seconds * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === 'number') {
    // Unix seconds vs. milliseconds
    const date = new Date(value < 1e12 ? value * 1000 : value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const getCoordinates = (record = {}) => {
  const nested = record.coordinates || record.locationCoordinates || record.coords || {};
  const rawLat = record.lat ?? record.latitude ?? nested.latitude ?? nested.lat;
  const rawLng = record.lng ?? record.longitude ?? nested.longitude ?? nested.lng;
  if (rawLat === null || rawLat === undefined || rawLat === '') return null;
  if (rawLng === null || rawLng === undefined || rawLng === '') return null;

  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
};

const titleCase = (value) =>
  String(value)
    .trim()
    .toLowerCase()
    .replace(/\b[a-z]/g, (char) => char.toUpperCase());

const normalizeStatus = (value) => {
  const raw = String(value == null ? '' : value).trim().toLowerCase();
  if (!raw) return 'pending';
  return raw.replace(/[\s-]+/g, '_');
};

const getStatusGroup = (status) => STATUS_GROUP_LOOKUP[status] || 'pending';

const extractLocation = (record = {}) => {
  const raw = record.location ?? record.address ?? record.place ?? record.locationName
    ?? record.pickedName ?? record.site;

  if (raw && typeof raw === 'object') {
    const nested = raw.name || raw.label || raw.address || raw.description;
    if (nested) return String(nested).trim();
  }
  if (raw !== null && raw !== undefined && String(raw).trim() !== '') {
    return String(raw).trim();
  }

  const coordinates = getCoordinates(record);
  if (coordinates) {
    return `${coordinates.lat.toFixed(5)}, ${coordinates.lng.toFixed(5)}`;
  }

  const description = record.description || record.details;
  if (description && String(description).trim()) {
    return String(description).trim().slice(0, 120);
  }

  return 'Location not specified';
};

// ── Record normalisation ────────────────────────────────────────────────────
export function normalizeRecord(record = {}, source = 'incident') {
  const rawType = firstNonEmpty(
    record.type,
    record.incidentType,
    record.incident_type,
    record.crimeType,
    record.crime_type,
    record.category,
    record.nature,
  );
  const typeLabel = rawType ? (KNOWN_TYPE_LABELS[String(rawType).trim().toLowerCase()] || titleCase(rawType)) : 'Unspecified';
  const typeKey = incidentTypeKey(typeLabel);

  const status = normalizeStatus(firstNonEmpty(record.status, record.incidentStatus, record.incident_status));
  const timestamp = toAnalyticsDate(firstNonEmpty(
    record.timestamp,
    record.createdAt,
    record.created_at,
    record.reportedAt,
    record.occurredAt,
    record.incidentDate,
    record.date,
  ));

  const barangayRaw = firstNonEmpty(
    record.barangay,
    record.brgy,
    record.barangayName,
    record.brgyName,
    record.assignedBarangay,
  );

  return {
    id: record.id ? `${source}:${record.id}` : `${source}:${Math.random().toString(36).slice(2)}`,
    docId: record.id || null,
    source,
    type: typeLabel,
    typeKey,
    status,
    statusGroup: getStatusGroup(status),
    barangay: record.boundaryStatus === 'verified'
      ? canonicalBarangayName(record.barangayName?.replace(/\s*\(Pob\.\)\s*$/i, ''))
      : record.boundaryStatus ? 'Unassigned' : canonicalBarangayName(barangayRaw),
    location: extractLocation(record),
    timestamp,
    hasCoordinates: Boolean(getCoordinates(record)),
    raw: record,
  };
}

/**
 * Combine incident and crime documents into one analytics dataset.
 *
 * Deduplication is deliberately conservative: a record is only collapsed when
 * it explicitly references another record (`reportId`, `sourceIncidentId`,
 * `linkedIncidentId`, `incidentId`) or shares a document id. This prevents an
 * incident that was promoted to a crime from being counted twice while never
 * dropping two genuinely separate reports that happen to look similar.
 */
export function combineRecords(incidentDocs = [], crimeDocs = []) {
  const normalized = [
    ...incidentDocs.map((record) => normalizeRecord(record, 'incident')),
    ...crimeDocs.map((record) => normalizeRecord(record, 'crime')),
  ];

  const referencesOf = (record) => {
    const raw = record.raw || {};
    return [raw.reportId, raw.sourceIncidentId, raw.linkedIncidentId, raw.incidentId]
      .map((value) => (value == null ? '' : String(value).trim()))
      .filter((value) => value && value !== String(record.docId || ''));
  };

  // Incident IDs that a crime (or another incident) explicitly supersedes.
  // The promoted record is kept; the original incident is dropped once.
  const supersededIncidentIds = new Set();
  normalized.forEach((record) => {
    referencesOf(record).forEach((id) => supersededIncidentIds.add(id));
  });

  const seen = new Set();
  return normalized.filter((record) => {
    if (record.source === 'incident' && record.docId && supersededIncidentIds.has(String(record.docId))) {
      return false;
    }

    const key = `${record.source}:${record.docId || record.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ── Filtering ───────────────────────────────────────────────────────────────
const parseDateInput = (value, endOfDay = false) => {
  if (!value) return null;
  const parts = String(value).split('-').map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return null;
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  if (Number.isNaN(date.getTime())) return null;
  if (endOfDay) date.setHours(23, 59, 59, 999);
  else date.setHours(0, 0, 0, 0);
  return date;
};

export const DEFAULT_FILTERS = {
  barangay: 'all',
  dateFrom: '',
  dateTo: '',
  month: 'all',
  year: 'all',
  type: 'all',
  status: 'all',
};

export function filterRecords(records = [], filters = {}) {
  const {
    barangay = 'all',
    dateFrom = '',
    dateTo = '',
    month = 'all',
    year = 'all',
    type = 'all',
    status = 'all',
  } = filters;

  const from = parseDateInput(dateFrom, false);
  const to = parseDateInput(dateTo, true);
  const monthIndex = month === 'all' ? null : Number(month);
  const yearValue = year === 'all' ? null : Number(year);

  return records.filter((record) => {
    if (barangay !== 'all' && record.barangay !== barangay) return false;
    if (type !== 'all' && record.typeKey !== type) return false;
    if (status !== 'all' && record.statusGroup !== status) return false;

    if (monthIndex !== null) {
      if (!record.timestamp) return false;
      if (record.timestamp.getMonth() !== monthIndex) return false;
    }
    if (yearValue !== null) {
      if (!record.timestamp) return false;
      if (record.timestamp.getFullYear() !== yearValue) return false;
    }
    if (from || to) {
      if (!record.timestamp) return false;
      if (from && record.timestamp < from) return false;
      if (to && record.timestamp > to) return false;
    }

    return true;
  });
}

// ── Filter option helpers ───────────────────────────────────────────────────
export function getFilterOptions(records = []) {
  const years = new Set([String(new Date().getFullYear())]);
  const barangays = new Set();

  records.forEach((record) => {
    if (record.timestamp) years.add(String(record.timestamp.getFullYear()));
    if (record.barangay && record.barangay !== 'Unassigned') barangays.add(record.barangay);
  });

  return {
    types: INCIDENT_TYPE_CATEGORIES,
    years: Array.from(years).sort((a, b) => Number(b) - Number(a)),
    barangays: Array.from(barangays).sort((a, b) => a.localeCompare(b)),
  };
}

// ── Aggregation ─────────────────────────────────────────────────────────────
const emptyMonthRow = (month) => ({
  month,
  total: 0,
  pending: 0,
  confirmed: 0,
  resolved: 0,
  dismissed: 0,
});

const philippineHour = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila',
  hour: '2-digit',
  hourCycle: 'h23',
});

export function summarizeDayNight(records) {
  let daytime = 0;
  let nighttime = 0;
  let undated = 0;
  records.forEach(({ timestamp }) => {
    if (!timestamp) {
      undated += 1;
      return;
    }
    const hour = Number(philippineHour.format(timestamp));
    if (hour >= 6 && hour < 18) daytime += 1;
    else nighttime += 1;
  });
  return {
    dayNight: [
      { name: 'Daytime', value: daytime, color: '#f59e0b' },
      { name: 'Nighttime', value: nighttime, color: '#1e3a8a' },
    ],
    timedTotal: daytime + nighttime,
    undated,
  };
}

/**
 * Build every value rendered by the dashboard from the filtered record set.
 *
 * @param {Array}  records                  output of combineRecords()
 * @param {Object} filters                  active analytics filters
 * @param {Object} options                  { totalBarangays, activeAdminCount }
 */
export function buildAnalytics(records = [], filters = DEFAULT_FILTERS, options = {}) {
  const filtered = filterRecords(records, filters);
  const totalBarangays = options.totalBarangays ?? BARANGAYS.length;
  const activeAdminCount = options.activeAdminCount ?? 0;

  const summary = {
    total: filtered.length,
    pending: 0,
    confirmed: 0,
    resolved: 0,
    dismissed: 0,
    totalBarangays,
    activeAdminCount,
  };

  filtered.forEach((record) => {
    summary[record.statusGroup] = (summary[record.statusGroup] || 0) + 1;
  });

  const resolutionRate = summary.total > 0
    ? (summary.resolved / summary.total) * 100
    : 0;

  // Monthly trend ignores the month filter (it always shows Jan–Dec) but
  // respects every other filter, including the selected year.
  const trendRecords = filterRecords(records, { ...filters, month: 'all' });
  const monthlyTrend = MONTH_LABELS.map(emptyMonthRow);
  trendRecords.forEach((record) => {
    if (!record.timestamp) return;
    const row = monthlyTrend[record.timestamp.getMonth()];
    row.total += 1;
    row[record.statusGroup] = (row[record.statusGroup] || 0) + 1;
  });

  const byType = summarizeIncidentTypes(filtered.map(({ typeKey }) => typeKey));

  const dayNightSummary = summarizeDayNight(filtered);

  // Per-status breakdown for the resolution panel
  const statusBreakdown = STATUS_GROUPS.map((group) => ({
    key: group.key,
    name: group.label,
    description: group.description,
    color: group.color,
    value: summary[group.key] || 0,
    percentage: summary.total > 0 ? ((summary[group.key] || 0) / summary.total) * 100 : 0,
  }));

  // Incidents per barangay (only barangays with records, highest first)
  const barangayMap = new Map();
  filtered.forEach((record) => {
    barangayMap.set(record.barangay, (barangayMap.get(record.barangay) || 0) + 1);
  });
  const byBarangay = Array.from(barangayMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  // Location analysis (barangay + named location)
  const locationMap = new Map();
  filtered.forEach((record) => {
    const normalizedLocation = record.location.toLowerCase();
    const key = `${record.barangay}::${normalizedLocation}`;
    const entry = locationMap.get(key) || {
      location: record.location,
      barangay: record.barangay,
      count: 0,
    };
    entry.count += 1;
    locationMap.set(key, entry);
  });
  const topLocations = Array.from(locationMap.values())
    .sort((a, b) => b.count - a.count || a.location.localeCompare(b.location))
    .slice(0, 12)
    .map((entry) => ({
      ...entry,
      percentage: summary.total > 0 ? (entry.count / summary.total) * 100 : 0,
    }));

  return {
    filtered,
    summary,
    resolutionRate,
    monthlyTrend,
    byType,
    ...dayNightSummary,
    statusBreakdown,
    byBarangay,
    topLocations,
    hasTimestampData: dayNightSummary.timedTotal > 0 || trendRecords.some((record) => record.timestamp),
  };
}

const analyticsUtils = {
  DEFAULT_FILTERS,
  MONTH_LABELS,
  STATUS_GROUPS,
  canonicalBarangayName,
  toAnalyticsDate,
  normalizeRecord,
  combineRecords,
  filterRecords,
  getFilterOptions,
  buildAnalytics,
};

export default analyticsUtils;
