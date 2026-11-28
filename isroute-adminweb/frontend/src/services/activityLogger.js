/**
 * activityLogger.js
 * Centralized activity logging utility for the ISROUTE admin dashboard.
 * Pure JS module — no React imports, no hooks.
 */

import { auth, db } from './firebaseConfig';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';

// ── Constants ─────────────────────────────────────────────────────────────────

export const ACTION_TYPES = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LOGIN: 'login',
  LOGOUT: 'logout',
  STATUS_CHANGE: 'status_change',
};

export const ACTIONS = {
  LOGIN: 'LOGIN',
  LOGOUT: 'LOGOUT',
  CREATE_INCIDENT: 'CREATE_INCIDENT',
  UPDATE_INCIDENT: 'UPDATE_INCIDENT',
  ARCHIVE_INCIDENT: 'ARCHIVE_INCIDENT',
  RESTORE_INCIDENT: 'RESTORE_INCIDENT',
  SOLVE_INCIDENT: 'SOLVE_INCIDENT',
  APPROVE_INCIDENT: 'APPROVE_INCIDENT',
  ARCHIVE_USER_REPORT: 'ARCHIVE_USER_REPORT',
  CREATE_TANOD_ACCOUNT: 'CREATE_TANOD_ACCOUNT',
  ASSIGN_TANOD_BARANGAY: 'ASSIGN_TANOD_BARANGAY',
  ACTIVATE_TANOD_ACCOUNT: 'ACTIVATE_TANOD_ACCOUNT',
  DEACTIVATE_TANOD_ACCOUNT: 'DEACTIVATE_TANOD_ACCOUNT',
  ARCHIVE_TANOD_ACCOUNT: 'ARCHIVE_TANOD_ACCOUNT',
  RESTORE_TANOD_ACCOUNT: 'RESTORE_TANOD_ACCOUNT',
  RESET_TANOD_PASSWORD: 'RESET_TANOD_PASSWORD',
  // Barangay Admin management
  CREATE_BRGY_ADMIN: 'CREATE_BRGY_ADMIN',
  EDIT_BRGY_ADMIN: 'EDIT_BRGY_ADMIN',
  ACTIVATE_BRGY_ADMIN: 'ACTIVATE_BRGY_ADMIN',
  DEACTIVATE_BRGY_ADMIN: 'DEACTIVATE_BRGY_ADMIN',
  RESET_BRGY_ADMIN_PASSWORD: 'RESET_BRGY_ADMIN_PASSWORD',
  // Mobile app actions (written by Cloud Functions)
  USER_REPORT_SUBMITTED: 'USER_REPORT_SUBMITTED',
  TANOD_REPORT_SUBMITTED: 'TANOD_REPORT_SUBMITTED',
  TANOD_LOGIN: 'TANOD_LOGIN',
  USER_LOGIN: 'USER_LOGIN',
  TANOD_RESOLVE_INCIDENT: 'TANOD_RESOLVE_INCIDENT',
  TANOD_VERIFY_INCIDENT: 'TANOD_VERIFY_INCIDENT',
  TANOD_RESPOND_INCIDENT: 'TANOD_RESPOND_INCIDENT',
  TANOD_UPDATE_INCIDENT: 'TANOD_UPDATE_INCIDENT',
  USER_UPDATE_INCIDENT: 'USER_UPDATE_INCIDENT',
};

// Map action strings to their action type category
const ACTION_TO_TYPE = {
  [ACTIONS.LOGIN]: ACTION_TYPES.LOGIN,
  [ACTIONS.LOGOUT]: ACTION_TYPES.LOGOUT,
  [ACTIONS.CREATE_INCIDENT]: ACTION_TYPES.CREATE,
  [ACTIONS.UPDATE_INCIDENT]: ACTION_TYPES.UPDATE,
  [ACTIONS.ARCHIVE_INCIDENT]: ACTION_TYPES.UPDATE,
  [ACTIONS.RESTORE_INCIDENT]: ACTION_TYPES.UPDATE,
  [ACTIONS.SOLVE_INCIDENT]: ACTION_TYPES.STATUS_CHANGE,
  [ACTIONS.APPROVE_INCIDENT]: ACTION_TYPES.STATUS_CHANGE,
  [ACTIONS.ARCHIVE_USER_REPORT]: ACTION_TYPES.UPDATE,
  [ACTIONS.CREATE_TANOD_ACCOUNT]: ACTION_TYPES.CREATE,
  [ACTIONS.ACTIVATE_TANOD_ACCOUNT]: ACTION_TYPES.STATUS_CHANGE,
  [ACTIONS.DEACTIVATE_TANOD_ACCOUNT]: ACTION_TYPES.STATUS_CHANGE,
  [ACTIONS.ARCHIVE_TANOD_ACCOUNT]: ACTION_TYPES.STATUS_CHANGE,
  [ACTIONS.RESTORE_TANOD_ACCOUNT]: ACTION_TYPES.STATUS_CHANGE,
  [ACTIONS.RESET_TANOD_PASSWORD]: ACTION_TYPES.UPDATE,
  [ACTIONS.CREATE_BRGY_ADMIN]: ACTION_TYPES.CREATE,
  [ACTIONS.EDIT_BRGY_ADMIN]: ACTION_TYPES.UPDATE,
  [ACTIONS.ACTIVATE_BRGY_ADMIN]: ACTION_TYPES.STATUS_CHANGE,
  [ACTIONS.DEACTIVATE_BRGY_ADMIN]: ACTION_TYPES.STATUS_CHANGE,
  [ACTIONS.RESET_BRGY_ADMIN_PASSWORD]: ACTION_TYPES.UPDATE,
};

// ── Module-level state ────────────────────────────────────────────────────────

let _currentUserEmail = null;
let _currentUserRole = null;
let _currentUserBarangay = null;
let _cachedIp = null;
let _ipFetchPromise = null;

/**
 * Set the current user info. Call this after login from AuthContext.
 * @param {string} email
 * @param {string} role
 * @param {string} barangay
 */
export const setCurrentUser = (email, role, barangay = null) => {
  _currentUserEmail = email;
  _currentUserRole = role;
  _currentUserBarangay = barangay;
  // Cache in localStorage as fallback
  if (email) localStorage.setItem('admin_email', email);
  if (role) localStorage.setItem('admin_role', role);
  if (barangay) localStorage.setItem('admin_barangay', barangay);
  else localStorage.removeItem('admin_barangay');
};

/**
 * Clear the current user info. Call this on logout.
 */
export const clearCurrentUser = () => {
  _currentUserEmail = null;
  _currentUserRole = null;
  _currentUserBarangay = null;
};

// ── IP Address Fetcher ────────────────────────────────────────────────────────

const fetchIpAddress = async () => {
  if (_cachedIp) return _cachedIp;
  if (_ipFetchPromise) return _ipFetchPromise;

  _ipFetchPromise = (async () => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);
      const res = await fetch('https://api.ipify.org?format=json', {
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      const data = await res.json();
      _cachedIp = data.ip || null;
      return _cachedIp;
    } catch {
      return null;
    } finally {
      _ipFetchPromise = null;
    }
  })();

  return _ipFetchPromise;
};

// ── Main Logger ───────────────────────────────────────────────────────────────

/**
 * Log an admin activity to Firestore `activity_logs` collection.
 *
 * @param {string} action        - One of ACTIONS constants, e.g. 'CREATE_INCIDENT'
 * @param {string} description   - Human-readable description
 * @param {Object} details       - Optional extra fields:
 *   - relatedId {string}        - ID of the related entity (incident, account, etc.)
 *   - prevValue {any}           - Previous value (for updates)
 *   - newValue {any}            - New value (for updates)
 *   - userRole {string}         - Override the role (e.g. 'admin', 'tanod', 'user')
 *   - userName {string}         - Override the username
 *   - barangay {string}         - Override the barangay
 */
export const logActivity = async (action, description, details = {}) => {
  try {
    const userId = auth.currentUser?.uid;
    if (!userId) return;

    // Resolve user info
    const userName =
      details.userName ||
      _currentUserEmail ||
      localStorage.getItem('admin_email') ||
      'Unknown';

    const userRole =
      details.userRole ||
      _currentUserRole ||
      localStorage.getItem('admin_role') ||
      'admin';

    const barangay =
      details.barangay ||
      _currentUserBarangay ||
      localStorage.getItem('admin_barangay') ||
      null;

    const actionType = ACTION_TO_TYPE[action] || ACTION_TYPES.UPDATE;

    // Fetch IP best-effort — skip to avoid blocking on slow/unavailable network
    let ipAddress = null;
    try {
      ipAddress = await Promise.race([
        fetchIpAddress(),
        new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
    } catch {
      ipAddress = null;
    }

    if (auth.currentUser?.uid !== userId) return;
    const logEntry = {
      userId,
      userName,
      userRole,
      barangay,
      action,
      actionType,
      description,
      relatedId: details.relatedId || null,
      prevValue: details.prevValue !== undefined ? details.prevValue : null,
      newValue: details.newValue !== undefined ? details.newValue : null,
      timestamp: serverTimestamp(),
      ipAddress,
    };

    console.log('[activityLogger] Writing log entry:', action, logEntry);
    const ref = await addDoc(collection(db, 'activity_logs'), logEntry);
    console.log('[activityLogger] ✅ Log saved with ID:', ref.id);
  } catch (err) {
    // Surface errors clearly so we can diagnose rule/auth issues
    console.error('[activityLogger] ❌ Failed to log activity:', action, err?.code, err?.message, err);
  }
};

export default logActivity;
