const { db } = require('../config/database');
const {
  normalizeRole,
  isAdminRole,
  isAccountActive,
} = require('../utils/roles');

/**
 * Load the authoritative profile for the caller. Admin profiles are only
 * trusted at `admins/{uid}` — exactly like the Firestore rules and the
 * frontend session validator.
 */
const loadProfile = async (uid) => {
  if (!uid) return null;
  const snap = await db.collection('admins').doc(uid).get();
  if (!snap.exists) return null;
  return snap.data();
};

/**
 * Require an authenticated Firebase user with an active administrator profile.
 * Must be used after `firebaseAuthMiddleware`.
 */
const requireAdmin = async (req, res, next) => {
  try {
    const uid = req.firebaseUser?.uid;
    if (!uid) return res.status(401).json({ error: 'Unauthorized' });

    const profile = await loadProfile(uid);
    const role = normalizeRole(profile?.role);

    if (!profile || !isAdminRole(role) || !isAccountActive(profile)) {
      return res.status(403).json({ error: 'Forbidden: administrator access required' });
    }

    req.adminProfile = {
      uid,
      email: profile.email || req.firebaseUser.email || null,
      role,
      barangay: role === 'brgy_admin' ? (profile.barangay || null) : null,
      barangayId: role === 'brgy_admin' ? (profile.barangayId || null) : null,
    };

    return next();
  } catch (error) {
    console.error('[requireAdmin]', error);
    return res.status(503).json({ error: 'Unable to verify administrator access' });
  }
};

/**
 * Require an active Super Administrator. Must be used after
 * `firebaseAuthMiddleware`.
 */
const requireSuperAdmin = async (req, res, next) => {
  try {
    const uid = req.firebaseUser?.uid;
    if (!uid) return res.status(401).json({ error: 'Unauthorized' });

    const profile = await loadProfile(uid);

    if (!profile || normalizeRole(profile.role) !== 'super_admin' || !isAccountActive(profile)) {
      return res.status(403).json({ error: 'Forbidden: Super Admin access required' });
    }

    req.adminProfile = {
      uid,
      email: profile.email || req.firebaseUser.email || null,
      role: 'super_admin',
      barangay: null,
      barangayId: null,
    };

    return next();
  } catch (error) {
    console.error('[requireSuperAdmin]', error);
    return res.status(503).json({ error: 'Unable to verify administrator access' });
  }
};

module.exports = { requireAdmin, requireSuperAdmin, loadProfile };
