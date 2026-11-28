const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const AdminModel = require('../models/AdminModel');
const { boundaryForPsgc } = require('../../../../functions/barangay-geography');
const {
  ROLES,
  ROLE_LABELS,
  normalizeRole,
  isAdminRole,
  isAccountActive,
  dashboardPathForRole,
} = require('../utils/roles');

exports.login = async (req, res) => {
  try {
    const { email, password, adminType, role: requestedRole } = req.body;
    const selectedRole = normalizeRole(adminType || requestedRole);

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    if (!isAdminRole(selectedRole)) {
      return res.status(400).json({ error: 'Please select a valid Admin Type' });
    }

    const admin = await AdminModel.findByEmail(String(email).trim().toLowerCase());
    if (!admin) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Accounts created through the web portal are Firebase-only and have no
    // bcrypt password in Firestore, so guard against a missing hash.
    if (typeof admin.password !== 'string' || !admin.password) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const isPasswordValid = await bcrypt.compare(password, admin.password);
    if (!isPasswordValid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Status always comes from the database (supports both `status` and the
    // legacy `isActive` field).
    if (!isAccountActive(admin)) {
      return res.status(403).json({
        error: 'This account has been deactivated. Please contact the Super Admin.',
      });
    }

    // The assigned role always comes from the database — never from the client.
    const assignedRole = normalizeRole(admin.role);
    if (!isAdminRole(assignedRole)) {
      return res.status(403).json({ error: 'This account is not authorized to access the admin portal' });
    }

    // Prevent privilege escalation by simply changing the dropdown value.
    if (assignedRole !== selectedRole) {
      return res.status(403).json({
        error:
          `The selected Admin Type (${ROLE_LABELS[selectedRole]}) does not match this account's assigned role. ` +
          `This account is registered as ${ROLE_LABELS[assignedRole]}.`,
      });
    }

    // A Barangay Admin must be scoped to exactly one barangay.
    const boundary = assignedRole === ROLES.BRGY_ADMIN ? boundaryForPsgc(admin.assignedBarangayPsgc) : null;
    if (assignedRole === ROLES.BRGY_ADMIN && !boundary) {
      return res.status(403).json({
        error: 'Your account has no barangay assigned. Please contact the Super Admin.',
      });
    }

    const token = jwt.sign(
      {
        id: admin.id,
        uid: admin.uid || admin.id,
        email: admin.email,
        role: assignedRole,
        barangay: boundary?.properties.name || null,
      },
      process.env.JWT_SECRET,
      { expiresIn: '24h' }
    );

    return res.json({
      token,
      admin: {
        id: admin.id,
        email: admin.email,
        role: assignedRole,
        barangay: boundary?.properties.name || null,
        assignedBarangayPsgc: boundary?.properties.psgc || null,
        name: admin.name || admin.fullName || null,
      },
      redirectTo: dashboardPathForRole(assignedRole),
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Server error' });
  }
};

/**
 * Public self-registration for administrators is intentionally disabled.
 * Administrator accounts are provisioned by a Super Admin through the Admin
 * Management screen (or the privileged server-side setup script).
 */
exports.register = async (req, res) =>
  res.status(403).json({
    error: 'Public administrator registration is disabled. Contact the Super Admin for an account.',
  });
