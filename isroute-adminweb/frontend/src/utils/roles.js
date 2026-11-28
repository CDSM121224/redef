/**
 * roles.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Single source of truth for admin roles and account status.
 *
 * The Firestore `admins` collection historically used `role: 'brgy'` and an
 * `isActive` boolean. New records use `role: 'brgy_admin'` and a `status`
 * field. These helpers normalise both shapes so the UI never has to care
 * which version of the schema a document was written with.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export const ROLES = {
  SUPER_ADMIN: 'super_admin',
  BRGY_ADMIN: 'brgy_admin',
  TANOD: 'tanod',
};

export const ROLE_LABELS = {
  [ROLES.SUPER_ADMIN]: 'Super Admin',
  [ROLES.BRGY_ADMIN]: 'Admin Brgy',
  [ROLES.TANOD]: 'Tanod',
};

// Legacy / alternate spellings accepted for backwards compatibility.
const ROLE_ALIASES = {
  brgy: ROLES.BRGY_ADMIN,
  brgy_admin: ROLES.BRGY_ADMIN,
  barangay_admin: ROLES.BRGY_ADMIN,
  admin_brgy: ROLES.BRGY_ADMIN,
  super_admin: ROLES.SUPER_ADMIN,
  superadmin: ROLES.SUPER_ADMIN,
  'super-admin': ROLES.SUPER_ADMIN,
  tanod: ROLES.TANOD,
};

/**
 * Convert any stored role value into one of the canonical ROLES values.
 * Returns null for unknown/empty values so callers can fail closed.
 */
export const normalizeRole = (role) => {
  if (!role) return null;
  const key = String(role).trim().toLowerCase();
  return ROLE_ALIASES[key] || null;
};

export const isSuperAdminRole = (role) => normalizeRole(role) === ROLES.SUPER_ADMIN;
export const isBrgyAdminRole = (role) => normalizeRole(role) === ROLES.BRGY_ADMIN;
export const isAdminRole = (role) => isSuperAdminRole(role) || isBrgyAdminRole(role);

/** Route to which a role should be sent after authentication. */
export const dashboardPathForRole = (role) =>
  isSuperAdminRole(role) ? '/super-admin/dashboard' : '/brgy-admin/dashboard';

/**
 * Is the account allowed to sign in / use protected resources?
 *
 * A document is considered active when:
 *   - `status` is present → it must be one of the active values.
 *   - otherwise `isActive` (legacy) must not be false.
 *   - neither field present → treat as active (legacy records).
 */
export const isAccountActive = (account) => {
  if (!account) return false;

  const rawStatus = account.status;
  if (typeof rawStatus === 'string' && rawStatus.trim() !== '') {
    return ['active', 'enabled', 'approved'].includes(rawStatus.trim().toLowerCase());
  }

  if (typeof account.isActive === 'boolean') return account.isActive;

  return true;
};

export const accountStatusLabel = (account) =>
  isAccountActive(account) ? 'Active' : 'Inactive';

const roles = {
  ROLES,
  ROLE_LABELS,
  normalizeRole,
  isSuperAdminRole,
  isBrgyAdminRole,
  isAdminRole,
  dashboardPathForRole,
  isAccountActive,
  accountStatusLabel,
};

export default roles;
