const jwt = require('jsonwebtoken');
const AdminModel = require('../models/AdminModel');
const {
  normalizeRole,
  isAdminRole,
  isAccountActive,
} = require('../utils/roles');

/**
 * Verify the JWT and re-check the account against Firestore on every request.
 * Tokens are never trusted on their own: the user may have been deactivated,
 * demoted, or deleted since the token was issued.
 */
const authMiddleware = async (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'No token provided' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    return res.status(403).json({ error: 'Invalid or expired token' });
  }

  try {
    const accountId = decoded.id || decoded.uid;
    const admin = await AdminModel.findByIdOrUid(accountId);

    if (!admin) {
      return res.status(403).json({ error: 'Admin account no longer exists' });
    }

    if (!isAccountActive(admin)) {
      return res.status(403).json({ error: 'This account has been deactivated' });
    }

    const actualRole = normalizeRole(admin.role);
    if (!isAdminRole(actualRole)) {
      return res.status(403).json({ error: 'Forbidden: not an administrator account' });
    }

    // The role embedded in the token must still match the database.
    if (decoded.role && normalizeRole(decoded.role) !== actualRole) {
      return res.status(403).json({ error: 'Forbidden: account role has changed' });
    }

    req.admin = {
      ...decoded,
      id: admin.id,
      uid: admin.uid || admin.id,
      email: admin.email || decoded.email,
      role: actualRole,
      barangay: actualRole === 'brgy_admin' ? (admin.barangay || null) : null,
    };

    return next();
  } catch (error) {
    console.error('[authMiddleware] Account verification failed:', error);
    return res.status(503).json({ error: 'Unable to verify account status' });
  }
};

/**
 * Role guard for routes that require a specific admin role.
 * Must be used after authMiddleware.
 *
 * @param {...string} allowedRoles - e.g. requireRole('super_admin')
 */
const requireRole = (...allowedRoles) => (req, res, next) => {
  if (!req.admin) {
    return res.status(401).json({ error: 'No token provided' });
  }

  const allowed = allowedRoles.map(normalizeRole).filter(Boolean);
  const actual = normalizeRole(req.admin.role);

  if (!actual || !allowed.includes(actual)) {
    return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
  }

  return next();
};

module.exports = authMiddleware;
module.exports.requireRole = requireRole;
module.exports.requireSuperAdmin = requireRole('super_admin');
module.exports.requireBrgyAdmin = requireRole('brgy_admin', 'brgy');
