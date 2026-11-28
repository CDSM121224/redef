import React, { createContext, useCallback, useEffect, useState } from 'react';
import { auth, db } from '../services/firebaseConfig';
import { signInWithEmailAndPassword, signOut, onAuthStateChanged } from 'firebase/auth';
import { doc, getDocFromServer, onSnapshot } from 'firebase/firestore';
import { logActivity, setCurrentUser, clearCurrentUser, ACTIONS } from '../services/activityLogger';
import { ROLES, ROLE_LABELS, normalizeRole, isAdminRole, isAccountActive } from '../utils/roles';
import { BARANGAYS } from '../data/barangays';

const AuthContext = createContext();

const SESSION_FIELDS = [
  'token', 'role', 'barangay', 'barangayId', 'adminName',
  'admin_email', 'admin_role', 'admin_barangay',
];

const authMessages = {
  'auth/invalid-credential': 'Invalid email or password.',
  'auth/invalid-login-credentials': 'Invalid email or password.',
  'auth/wrong-password': 'Invalid email or password.',
  'auth/user-not-found': 'Invalid email or password.',
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/user-disabled': 'This account has been disabled. Please contact the Super Admin.',
  'auth/too-many-requests': 'Too many failed login attempts. Please wait a moment and try again.',
  'auth/network-request-failed': 'Unable to connect. Check your internet connection and try again.',
};

function readProfile(snapshot) {
  const data = snapshot.data();
  const role = normalizeRole(data?.role);
  if (!data || !isAdminRole(role)) throw new Error('This account is not authorized to access the admin portal.');
  if (!isAccountActive(data)) throw new Error('Your account has been deactivated. Please contact the Super Admin.');

  const assignment = role === ROLES.BRGY_ADMIN
    ? BARANGAYS.find(barangay => barangay.psgc === data.assignedBarangayPsgc)
    : undefined;
  return {
    role,
    barangay: assignment?.name ?? null,
    assignedBarangayPsgc: assignment?.psgc ?? null,
    adminName: data.name || data.fullName || null,
  };
}

export const AuthProvider = ({ children }) => {
  const [session, setSession] = useState(null);
  const [restoring, setRestoring] = useState(() => Boolean(localStorage.getItem('token')));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const clearError = useCallback(() => setError(null), []);

  const resetSession = useCallback(() => {
    setSession(null);
    SESSION_FIELDS.forEach(key => localStorage.removeItem(key));
    clearCurrentUser();
  }, []);

  const acceptProfile = useCallback((user, profile, token) => {
    const admin = { id: user.uid, email: user.email };
    setSession({ admin, token, ...profile });
    localStorage.setItem('token', token);
    localStorage.setItem('role', profile.role);
    for (const [key, value] of Object.entries({
      barangay: profile.barangay,
      barangayId: profile.assignedBarangayPsgc,
      adminName: profile.adminName,
    })) {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    }
    setCurrentUser(user.email, profile.role, profile.barangay);
  }, []);

  const login = useCallback(async (email, password, adminType = ROLES.BRGY_ADMIN) => {
    const selectedRole = normalizeRole(adminType);
    if (!isAdminRole(selectedRole)) {
      setError('Please select a valid Admin Type.');
      return { success: false };
    }

    setLoading(true);
    setError(null);
    let signedIn = false;
    try {
      const { user } = await signInWithEmailAndPassword(auth, String(email || '').trim().toLowerCase(), password);
      signedIn = true;
      const profile = readProfile(await getDocFromServer(doc(db, 'admins', user.uid)));
      if (profile.role !== selectedRole) {
        throw new Error('This account is registered as ' + ROLE_LABELS[profile.role] + '. Select that Admin Type to sign in.');
      }
      acceptProfile(user, profile, await user.getIdToken());
      logActivity(ACTIONS.LOGIN, 'Admin logged in: ' + user.email);
      return { success: true, role: profile.role };
    } catch (error) {
      if (signedIn) await signOut(auth).catch(() => {});
      resetSession();
      setError(authMessages[error.code] || error.message || 'Login failed. Please try again.');
      return { success: false };
    } finally {
      setLoading(false);
    }
  }, [acceptProfile, resetSession]);

  useEffect(() => {
    let current = true;
    const unsubscribe = onAuthStateChanged(auth, async user => {
      if (!user) {
        resetSession();
        setRestoring(false);
        return;
      }
      if (!localStorage.getItem('token')) {
        setRestoring(false);
        return;
      }

      try {
        const profile = readProfile(await getDocFromServer(doc(db, 'admins', user.uid)));
        const storedRole = normalizeRole(localStorage.getItem('role'));
        if (storedRole && storedRole !== profile.role) throw new Error('Your account role changed. Please sign in again.');
        const token = await user.getIdToken();
        if (current && auth.currentUser?.uid === user.uid) acceptProfile(user, profile, token);
      } catch (error) {
        if (!current || auth.currentUser?.uid !== user.uid) return;
        resetSession();
        setError(error.message || 'Your session could not be verified.');
        await signOut(auth).catch(() => {});
      } finally {
        if (current) setRestoring(false);
      }
    });
    return () => {
      current = false;
      unsubscribe();
    };
  }, [acceptProfile, resetSession]);

  const uid = session?.admin.id;
  const role = session?.role;
  const token = session?.token;
  useEffect(() => {
    if (!uid) return undefined;
    const closeSession = error => {
      resetSession();
      setError(error.message || 'Your account could not be verified. Please sign in again.');
      signOut(auth).catch(() => {});
    };
    return onSnapshot(doc(db, 'admins', uid), { includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.fromCache || auth.currentUser?.uid !== uid) return;
      try {
        const profile = readProfile(snapshot);
        if (role !== profile.role) throw new Error('Your account role changed. Please sign in again.');
        acceptProfile(auth.currentUser, profile, token);
      } catch (error) {
        closeSession(error);
      }
    }, closeSession);
  }, [acceptProfile, resetSession, role, token, uid]);

  const logout = useCallback(async () => {
    setLoading(true);
    try {
      await logActivity(ACTIONS.LOGOUT, 'Admin logged out');
      await signOut(auth);
      resetSession();
    } catch (error) {
      setError(error.message || 'Logout failed');
    } finally {
      setLoading(false);
    }
  }, [resetSession]);

  return (
    <AuthContext.Provider value={{
      admin: session?.admin || null,
      role: role || null,
      token: token || null,
      barangay: session?.barangay || null,
      assignedBarangayPsgc: session?.assignedBarangayPsgc || null,
      adminName: session?.adminName || null,
      loading, restoring, error, login, logout, clearError,
      isSuperAdmin: role === ROLES.SUPER_ADMIN,
      isBrgyAdmin: role === ROLES.BRGY_ADMIN,
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = React.useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
};
