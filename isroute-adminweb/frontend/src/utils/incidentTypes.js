export const INCIDENT_TYPE_CATEGORIES = [
  { value: 'theft', label: 'Theft', color: '#F59E0B' },
  { value: 'robbery', label: 'Robbery', color: '#EF4444' },
  { value: 'harassment', label: 'Harassment', color: '#EC4899' },
  { value: 'accident', label: 'Accident', color: '#38BDF8' },
  { value: 'suspicious activity', label: 'Suspicious Activity', color: '#06B6D4' },
  { value: 'other', label: 'Other', color: '#64748B' },
];

const categoryKeys = new Set(INCIDENT_TYPE_CATEGORIES.map(({ value }) => value));

export function incidentTypeKey(value) {
  const key = String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return categoryKeys.has(key) ? key : 'other';
}

export function summarizeIncidentTypes(types) {
  const counts = new Map();
  for (const type of types) {
    const key = incidentTypeKey(type);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return INCIDENT_TYPE_CATEGORIES.map(({ value, label, color }) => ({
    name: label,
    value: counts.get(value) ?? 0,
    color,
  }));
}
