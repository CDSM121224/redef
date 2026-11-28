import barangays from './barangays.json';

// Names and PSGC codes are extracted from admin-bacolod-barangays.geojson.
export const BARANGAYS = barangays;

/**
 * Returns the barangay display name from an id, or the id itself as fallback.
 */
export const getBarangayName = (id) => {
  if (!id) return '';
  const found = BARANGAYS.find(b => b.id === id);
  return found ? found.name : id;
};

/**
 * Normalizes a barangay name string to its canonical id slug.
 * Useful when incident records store name instead of id.
 */
export const normalizeBarangayId = (nameOrId) => {
  if (!nameOrId) return '';
  const lower = String(nameOrId).toLowerCase().trim();
  // Direct id match
  const direct = BARANGAYS.find(b => b.id === lower);
  if (direct) return direct.id;
  // Name match (case-insensitive)
  const byName = BARANGAYS.find(
    b => b.name.toLowerCase() === lower || b.id.replace(/-/g, ' ') === lower
  );
  if (byName) return byName.id;
  // Slug-ify and try again
  const slug = lower.replace(/\s+/g, '-');
  const bySlug = BARANGAYS.find(b => b.id === slug);
  return bySlug ? bySlug.id : lower;
};

export default BARANGAYS;

