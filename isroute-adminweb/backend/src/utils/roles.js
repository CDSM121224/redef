/**
 * Backend role/status helpers.
 * Mirrors frontend/src/utils/roles.js so API and UI agree on what a valid
 * admin role and active account look like.
 */

const ROLES = {
  SUPER_ADMIN: 'super_admin',
  BRGY_ADMIN: 'brgy_admin',
  TANOD: 'tanod',
};

const ROLE_LABELS = {
  [ROLES.SUPER_ADMIN]: 'Super Admin',
  [ROLES.BRGY_ADMIN]: 'Admin Brgy',
  [ROLES.TANOD]: 'Tanod',
};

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

const normalizeRole = (role) => {
  if (!role) return null;
  const key = String(role).trim().toLowerCase();
  return ROLE_ALIASES[key] || null;
};

const isSuperAdminRole = (role) => normalizeRole(role) === ROLES.SUPER_ADMIN;
const isBrgyAdminRole = (role) => normalizeRole(role) === ROLES.BRGY_ADMIN;
const isAdminRole = (role) => isSuperAdminRole(role) || isBrgyAdminRole(role);

const dashboardPathForRole = (role) =>
  isSuperAdminRole(role) ? '/super-admin/dashboard' : '/brgy-admin/dashboard';

const isAccountActive = (account) => {
  if (!account) return false;

  const rawStatus = account.status;
  if (typeof rawStatus === 'string' && rawStatus.trim() !== '') {
    return ['active', 'enabled', 'approved'].includes(rawStatus.trim().toLowerCase());
  }

  if (typeof account.isActive === 'boolean') return account.isActive;

  return true;
};

module.exports = {
  ROLES,
  ROLE_LABELS,
  normalizeRole,
  isSuperAdminRole,
  isBrgyAdminRole,
  isAdminRole,
  dashboardPathForRole,
  isAccountActive,
};
