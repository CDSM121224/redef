import app, { db, auth, firebaseConfig } from './firebaseConfig';
import {
  collection, query, where, getDocsFromServer, getDocFromServer,
  updateDoc, doc, deleteDoc, setDoc, getDoc,
  serverTimestamp, orderBy, runTransaction,
} from 'firebase/firestore';
import {
  initializeApp, deleteApp,
} from 'firebase/app';
import { getFunctions, httpsCallable } from 'firebase/functions';
import {
  initializeAuth, inMemoryPersistence, createUserWithEmailAndPassword, deleteUser, sendPasswordResetEmail,
} from 'firebase/auth';
import {
  ROLES,
  normalizeRole,
  isAccountActive,
} from '../utils/roles';
import { DUTY_DAYS, getTanodScheduleError } from '../utils/tanodSchedule';

import { findBarangay, saveBarangayAssignment } from './barangayAssignments';
import { submitFabricationAction } from './fabricationActions';
import { saveCrime } from './crimeSave';
import { ACTIONS } from './activityLogger';

const functions = getFunctions(app);
const call = async (action, body) => (await httpsCallable(functions, action)(body)).data;

let boundariesRequest;
let accountCreationId = 0;

async function getBundledBoundaries() {
  const response = await fetch((process.env.PUBLIC_URL || '') + '/admin-bacolod-barangays.geojson');
  if (!response.ok) throw new Error('The barangay boundaries could not be loaded.');
  return response.json();
}

async function requireSuperAdmin() {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in as a Super Admin to continue.');
  const profile = (await getDocFromServer(doc(db, 'admins', user.uid))).data();
  if (!profile || normalizeRole(profile.role) !== ROLES.SUPER_ADMIN || !isAccountActive(profile)) {
    throw new Error('An active Super Admin account is required.');
  }
  return user;
}

async function getTanodScope() {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in to manage Tanod accounts.');

  const profile = (await getDocFromServer(doc(db, 'admins', user.uid))).data();
  const role = normalizeRole(profile?.role);
  if (!isAccountActive(profile) || ![ROLES.SUPER_ADMIN, ROLES.BRGY_ADMIN].includes(role)) {
    throw new Error('An active administrator account is required.');
  }
  if (role === ROLES.SUPER_ADMIN) return null;
  if (!profile.assignedBarangayPsgc) throw new Error('A barangay assignment is required to manage Tanod accounts.');
  return findBarangay(profile.assignedBarangayPsgc).psgc;
}

async function getTanodProfile(uid, psgc, { read = getDocFromServer, allowArchived = false } = {}) {
  const ref = doc(db, 'admins', uid);
  const profile = (await read(ref)).data();
  if (profile?.role !== ROLES.TANOD || (psgc && profile.assignedBarangayPsgc !== psgc)) {
    throw new Error('Tanod account not found.');
  }
  if (!allowArchived && profile.status === 'archived') {
    throw new Error('Restore this Tanod account before making changes.');
  }
  return { ref, profile };
}

async function createFirebaseUser(email, password, saveProfile) {
  // An isolated in-memory session keeps the operator signed in during signup.
  const signupApp = initializeApp(firebaseConfig, 'account-creator-' + (++accountCreationId));
  try {
    const signupAuth = initializeAuth(signupApp, { persistence: inMemoryPersistence });
    const { user } = await createUserWithEmailAndPassword(signupAuth, email.trim().toLowerCase(), password);
    try {
      return await saveProfile(user);
    } catch (error) {
      // A response can be lost after a successful commit. Only roll back
      // an Auth account once the server confirms no profile was created.
      try {
        if (error.code === 'permission-denied' || !(await getDocFromServer(doc(db, 'admins', user.uid))).exists()) {
          await deleteUser(user);
        }
      } catch (cleanupError) {
        console.error('Could not verify or roll back account provisioning:', cleanupError.code);
      }
      throw error;
    }
  } catch (error) {
    if (error.code === 'auth/email-already-in-use') throw new Error('An account with that email already exists.');
    if (error.code === 'auth/invalid-email') throw new Error('Invalid email address.');
    if (error.code === 'auth/weak-password') throw new Error('The password does not meet Firebase Authentication requirements.');
    if (error.code === 'permission-denied') throw new Error('Firestore declined this account change. Check your account access and try again.');
    throw error;
  } finally {
    await deleteApp(signupApp).catch(error => console.error('Could not close the signup session:', error.code));
  }
}

// Map the private administrator profile to the portal account view.
const mapAdminAccount = (docSnap) => {
  const data = docSnap.data();
  const role = normalizeRole(data.role);
  const active = isAccountActive(data);

  return {
    uid: docSnap.id,
    name: data.name || data.fullName || '',
    email: data.email || '',
    role,
    barangay: data.assignedBarangayName || data.barangay || '',
    assignedBarangayPsgc: data.assignedBarangayPsgc || null,
    assignedBarangayName: data.assignedBarangayName || null,
    isActive: active,
    status: role === ROLES.TANOD && data.status === 'archived' ? 'archived' : active ? 'active' : 'inactive',
    createdAt: data.createdAt?.toDate?.() || null,
  };
};

/**
 * Load every administrator (Super Admin + Barangay Admin) from Firestore.
 * Only Super Admins may read the collection, which Firestore rules enforce.
 */
const fetchAdminAccounts = async () => {
  const snap = await getDocsFromServer(collection(db, 'admins'));
  const accounts = snap.docs
    .map(mapAdminAccount)
    .filter((account) => account.role && account.role !== ROLES.TANOD);

  accounts.sort((a, b) => {
    if (a.role !== b.role) return a.role === ROLES.SUPER_ADMIN ? -1 : 1;
    return (a.barangay || '').localeCompare(b.barangay || '');
  });

  return accounts;
};

// A null PSGC represents citywide access. An empty string represents an
// authenticated Barangay Admin without an assignment.
export function incidentQuery(collectionName, psgc, ...constraints) {
  if (psgc === '') return null;
  const records = collection(db, collectionName);
  return psgc ? query(records, where('barangayPsgc', '==', psgc),
    where('boundaryStatus', '==', 'verified'), ...constraints) : query(records, ...constraints);
}

export const recordData = snapshot => ({ ...snapshot.data(), id: snapshot.id });

async function getScopedRecords(collectionName, psgc, ...constraints) {
  const q = incidentQuery(collectionName, psgc, ...constraints);
  return q ? (await getDocsFromServer(q)).docs.map(recordData) : [];
}

function toMillis(value) {
  return value?.toMillis?.() ?? (Date.parse(value) || 0);
}

const recentFirst = records => records.sort((a, b) =>
  toMillis(b.timestamp || b.createdAt) - toMillis(a.timestamp || a.createdAt));

async function getBarangayActivityFromFirestore(psgc) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Sign in to load activity logs.');
  const { name } = findBarangay(psgc);
  const logs = collection(db, 'activity_logs');
  const tanodActions = [ACTIONS.CREATE_TANOD_ACCOUNT, ACTIONS.ACTIVATE_TANOD_ACCOUNT,
    ACTIONS.DEACTIVATE_TANOD_ACCOUNT, ACTIONS.RESET_TANOD_PASSWORD,
    ACTIONS.ARCHIVE_TANOD_ACCOUNT, ACTIONS.RESTORE_TANOD_ACCOUNT];
  const [incidents, crimes, tanod, personal, assignments] = await Promise.all([
    getScopedRecords('incidents', psgc),
    getScopedRecords('crimes', psgc),
    getDocsFromServer(query(collection(db, 'admins'), where('role', '==', ROLES.TANOD), where('assignedBarangayPsgc', '==', psgc))),
    getDocsFromServer(query(logs, where('userId', '==', uid), where('relatedId', '==', null))),
    getDocsFromServer(query(logs, where('action', '==', 'ASSIGN_BARANGAY_BOUNDARY'), where('newValue.assignedBarangayPsgc', '==', psgc))),
  ]);

  const result = new Map();
  assignments.docs.forEach(doc => result.set(doc.id, recordData(doc)));
  personal.docs.forEach(doc => {
    const log = recordData(doc);
    const taggedName = typeof log.barangay === 'string' ? log.barangay.trim().replace(/\s*\(Pob\.\)$/i, '') : '';
    if (!taggedName || taggedName.toLowerCase() === name.toLowerCase()) result.set(doc.id, log);
  });

  const incidentIds = [...new Set([...incidents, ...crimes].map(record => record.id))];
  // Each query proves its target scope against Firestore rules.
  const queries = [
    ...incidentIds.map(id => query(logs, where('relatedId', '==', id))),
    ...tanod.docs.flatMap(({ id }) => [
      ...[null, name].map(barangay => query(logs, where('relatedId', '==', id),
        where('action', 'in', tanodActions), where('barangay', '==', barangay))),
      query(logs, where('relatedId', '==', id), where('action', '==', ACTIONS.ASSIGN_TANOD_BARANGAY), where('newValue.assignedBarangayPsgc', '==', psgc)),
    ]),
  ];
  const batchSize = 12;
  for (let offset = 0; offset < queries.length; offset += batchSize) {
    const results = await Promise.all(queries.slice(offset, offset + batchSize).map(getDocsFromServer));
    results.forEach(snapshot => snapshot.docs.forEach(doc => result.set(doc.id, recordData(doc))));
  }
  return recentFirst([...result.values()]);
}

export const INCIDENT_STATUSES = [
  'verify', 'pending', 'duplicated', 'fabricated', 'unverified', 'under_review', 'active', 'solved', 'archived',
  'approved', 'resolved', 'investigating',
];

export const isManagedIncident = record => !record.status
  || INCIDENT_STATUSES.includes(String(record.status).trim().toLowerCase());

export const apiService = {
  getBarangayBoundaries: () => {
    if (!boundariesRequest) boundariesRequest = getBundledBoundaries().catch(error => {
      boundariesRequest = undefined;
      throw error;
    });
    return boundariesRequest;
  },

  assignBarangayAdmin: async assignment => saveBarangayAssignment(db, await requireSuperAdmin(), assignment),
  relocateIncident: record => call('relocateBoundaryIncident', record),
  getIncidentPhotos: async incidentId => {
    const photos = await getDocsFromServer(query(collection(db, 'incident_photos'), where('incidentId', '==', incidentId)));
    return photos.docs.map(photo => {
      const { photoIndex, chunkIndex, chunk, dataUrl } = photo.data();
      return { photoIndex: photoIndex ?? 0, chunkIndex: chunkIndex ?? 0, chunk: chunk ?? null, dataUrl: dataUrl ?? null };
    });
  },
  getIncidentActivity: incidentId => call('getBoundaryIncidentActivity', { incidentId }),
  decideFabricatedReport: (decision, onQueued) => submitFabricationAction('decide', decision, onQueued),
  resolveFabricatedReportReview: (resolution, onQueued) => submitFabricationAction('review', resolution, onQueued),
  resolveFabricatedReportAppeal: (resolution, onQueued) => submitFabricationAction('resolve_appeal', resolution, onQueued),
  getActivityLogs: async (isSuperAdmin, psgc) => {
    if (isSuperAdmin) {
      return (await getDocsFromServer(query(collection(db, 'activity_logs'), orderBy('timestamp', 'desc')))).docs.map(recordData);
    }
    try {
      return (await httpsCallable(functions, 'listBoundaryActivity', { timeout: 7000 })()).data;
    } catch (error) {
      if (!['functions/internal', 'functions/unavailable', 'functions/deadline-exceeded', 'functions/not-found'].includes(error.code)) throw error;
      return getBarangayActivityFromFirestore(psgc);
    }
  },
  getIncidentNotifications: incidentIds => call('getBoundaryNotifications', { incidentIds }),
  getBoundaryReview: async () => {
    const statuses = where('boundaryStatus', 'in', ['invalid_coordinates', 'outside', 'conflict']);
    const [incidents, crimes] = await Promise.all(['incidents', 'crimes'].map(name => getScopedRecords(name, null, statuses)));
    return recentFirst([
      ...incidents.map(record => ({ ...record, collection: 'incidents' })),
      ...crimes.map(record => ({ ...record, collection: 'crimes' })),
    ]);
  },


  getCrimes: async (psgc = null) => recentFirst(await getScopedRecords('crimes', psgc, where('status', '==', 'active'))),
  getAllCrimes: async (psgc = null) => recentFirst(await getScopedRecords('crimes', psgc)),
  getArchivedCrimes: async (psgc = null) => recentFirst(await getScopedRecords('crimes', psgc, where('status', '==', 'archived'))),
  getSolvedCrimes: async (psgc = null) => recentFirst(await getScopedRecords('crimes', psgc, where('status', '==', 'solved'))),

  getStatistics: async (psgc = null) => {
    const [activeDocs, archived, solved] = await Promise.all([
      apiService.getCrimes(psgc), apiService.getArchivedCrimes(psgc), apiService.getSolvedCrimes(psgc),
    ]);
    return {
      activeCrimes: activeDocs.length, archivedCrimes: archived.length, solvedCrimes: solved.length,
      recentCrimes: activeDocs.slice(0, 10), activeDocs,
    };
  },

  createCrime: (record, requestId) => saveCrime(record, undefined, requestId),
  updateCrime: (id, record, requestId) => saveCrime(record, id, requestId),

  archiveCrime: async (id, archiveReason = '') => {
    const trimmedReason = archiveReason.trim();
    await updateDoc(doc(db, 'crimes', id), {
      status: 'archived',
      archiveReason: trimmedReason,
      archivedAt: new Date(),
      updatedAt: new Date(),
    });
    return { message: 'Crime report archived' };
  },

  restoreCrime: async (id) => {
    await updateDoc(doc(db, 'crimes', id), {
      status: 'active',
      updatedAt: new Date(),
    });
    return { message: 'Crime report restored' };
  },

  solveCrime: async (id, solveReason = '') => {
    await updateDoc(doc(db, 'crimes', id), {
      status: 'solved',
      solveReason: solveReason.trim(),
      solvedAt: new Date(),
      updatedAt: new Date(),
    });
    return { message: 'Crime report marked as solved' };
  },

  // Permanently delete a crime (Super Admin only)
  deleteCrime: async (id) => {
    await deleteDoc(doc(db, 'crimes', id));
    return { message: 'Crime report permanently deleted' };
  },

  // ── Incident endpoints ─────────────────────────────────────────────────────

  getIncidents: async (psgc = null) => recentFirst((await getScopedRecords('incidents', psgc)).filter(isManagedIncident)),
  getAnalyticsIncidents: (psgc = null) => getScopedRecords('incidents', psgc),
  getAnalyticsCrimes: (psgc = null) => getScopedRecords('crimes', psgc),

  getIncidentById: async (id) => {
    const snapshot = await getDocFromServer(doc(db, 'incidents', id));
    return snapshot.exists() ? recordData(snapshot) : null;
  },

  updateIncident: async (id, status, updatedBy = null) => {
    const payload = { status, updatedAt: new Date() };
    if (updatedBy) payload.updatedBy = updatedBy;
    await updateDoc(doc(db, 'incidents', id), payload);
    return { message: 'Incident updated' };
  },

  archiveIncident: async (id, archiveReason = '', updatedBy = null) => {
    const payload = {
      status: 'archived',
      archiveReason: archiveReason.trim(),
      archivedAt: new Date(),
      updatedAt: new Date(),
    };
    if (updatedBy) payload.updatedBy = updatedBy;
    await updateDoc(doc(db, 'incidents', id), payload);
    return { message: 'Incident archived' };
  },

  activateIncident: async (id, updatedBy = null) => {
    const payload = { status: 'active', updatedAt: new Date() };
    if (updatedBy) payload.updatedBy = updatedBy;
    await updateDoc(doc(db, 'incidents', id), payload);
    return { message: 'Incident moved to active' };
  },

  solveIncident: async (id, solveReason = '', updatedBy = null) => {
    const payload = {
      status: 'solved',
      solveReason: solveReason.trim(),
      solvedAt: new Date(),
      updatedAt: new Date(),
    };
    if (updatedBy) payload.updatedBy = updatedBy;
    await updateDoc(doc(db, 'incidents', id), payload);
    return { message: 'Incident marked as solved' };
  },

  deleteIncident: async (id) => {
    await deleteDoc(doc(db, 'incidents', id));
    return { message: 'Incident deleted' };
  },

  // ── Tanod Account Management ───────────────────────────────────────────────

  getTanodAccounts: async () => {
    const psgc = await getTanodScope();
    const constraints = [where('role', '==', ROLES.TANOD)];
    if (psgc) constraints.push(where('assignedBarangayPsgc', '==', psgc));
    const snap = await getDocsFromServer(query(collection(db, 'admins'), ...constraints));
    return snap.docs.map(snapshot => {
      const { schedule } = snapshot.data();
      const savedSchedule = typeof schedule === 'string'
        ? schedule.trim() || null
        : getTanodScheduleError(schedule) ? null : schedule;
      return {
        ...mapAdminAccount(snapshot),
        schedule: savedSchedule,
      };
    }).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  },

  createTanodAccount: async ({ fullName, email, password }) => {
    const name = fullName?.trim();
    if (!name || !email?.trim() || !password || password.length < 6) {
      throw new Error('Enter a full name, email, and password of at least 6 characters.');
    }
    const psgc = await getTanodScope();
    return createFirebaseUser(email, password, async user => {
      const profile = {
        uid: user.uid,
        email: user.email,
        name,
        role: ROLES.TANOD,
        status: 'active',
        isActive: true,
        createdAt: serverTimestamp(),
        ...(psgc ? { assignedBarangayPsgc: psgc } : {}),
      };
      await setDoc(doc(db, 'admins', user.uid), profile);
      return { uid: user.uid, email: user.email, name: profile.name };
    });
  },

  setTanodAccountStatus: async (uid, isActive) => {
    const psgc = await getTanodScope();
    const { ref } = await getTanodProfile(uid, psgc);
    await updateDoc(ref, {
      isActive,
      status: isActive ? 'active' : 'inactive',
      updatedAt: serverTimestamp(),
    });
    return { message: isActive ? 'Account activated.' : 'Account deactivated.' };
  },

  setTanodArchived: async (uid, archive) => {
    const psgc = await getTanodScope();
    return runTransaction(db, async transaction => {
      const { ref, profile } = await getTanodProfile(uid, psgc, {
        read: ref => transaction.get(ref), allowArchived: true,
      });
      const wasArchived = profile.status === 'archived';
      if (wasArchived === archive) return null;

      const previousStatus = wasArchived ? 'archived' : isAccountActive(profile) ? 'active' : 'inactive';
      const status = archive ? 'archived' : 'inactive';
      transaction.update(ref, { status, isActive: false, updatedAt: serverTimestamp() });
      return { previousStatus, status };
    });
  },

  setTanodSchedule: async (uid, schedule) => {
    let value = null;
    if (schedule !== null) {
      const error = getTanodScheduleError(schedule);
      if (error) throw new Error(error);

      const { dutyDays, allDay, startTime, endTime } = schedule;
      value = { dutyDays: DUTY_DAYS.filter(day => dutyDays.includes(day)), allDay, startTime, endTime };
    }
    const psgc = await getTanodScope();
    const { ref } = await getTanodProfile(uid, psgc);
    await updateDoc(ref, { schedule: value, updatedAt: serverTimestamp() });
  },

  setTanodBarangay: async (uid, psgc) => {
    await requireSuperAdmin();
    findBarangay(psgc);
    const { ref } = await getTanodProfile(uid, null);
    await updateDoc(ref, { assignedBarangayPsgc: psgc, updatedAt: serverTimestamp() });
  },

  resetTanodPassword: async (uid) => {
    const psgc = await getTanodScope();
    const { profile } = await getTanodProfile(uid, psgc);
    if (!profile.email) throw new Error('No email found for this account.');
    await sendPasswordResetEmail(auth, profile.email);
  },

  // ── Administrator Management (Super Admin only) ────────────────────────────

  /** Every administrator, including Super Admins, with role + status. */
  getAdmins: fetchAdminAccounts,

  /** Barangay Admins only (kept for existing callers). */
  getBrgyAdmins: async () => {
    const accounts = await fetchAdminAccounts();
    return accounts.filter((account) => account.role === ROLES.BRGY_ADMIN);
  },

  createBrgyAdmin: async ({ fullName, email, password, psgc, status }) => {
    const name = fullName?.trim();
    if (!name || !email?.trim() || !password || password.length < 8) {
      throw new Error('Enter a full name, email, and password of at least 8 characters.');
    }
    findBarangay(psgc);
    const actor = await requireSuperAdmin();
    const isActive = status !== 'inactive';
    return createFirebaseUser(email, password, user => saveBarangayAssignment(db, actor, {
      uid: user.uid, psgc, expectedAssignedUid: null, expectedPreviousPsgc: null,
    }, {
      uid: user.uid,
      name,
      fullName: name,
      email: user.email,
      role: ROLES.BRGY_ADMIN,
      status: isActive ? 'active' : 'inactive',
      isActive,
      createdAt: serverTimestamp(),
    }));
  },

  updateBrgyAdmin: async (uid, { fullName }) => {
    const name = fullName.trim();
    await updateDoc(doc(db, 'admins', uid), { name, fullName: name, updatedAt: serverTimestamp() });
    return { message: 'Barangay Admin updated.' };
  },

  /** Activate/deactivate any non-Super-Admin account. */
  setAdminStatus: async (uid, isActive) => {
    await updateDoc(doc(db, 'admins', uid), {
      isActive,
      status: isActive ? 'active' : 'inactive',
      updatedAt: serverTimestamp(),
    });
    return { message: `Account ${isActive ? 'activated' : 'deactivated'}.` };
  },

  setBrgyAdminStatus: async (uid, isActive) => {
    await updateDoc(doc(db, 'admins', uid), {
      isActive,
      status: isActive ? 'active' : 'inactive',
      updatedAt: serverTimestamp(),
    });
    return { message: `Account ${isActive ? 'activated' : 'deactivated'}.` };
  },

  /**
   * Send a Firebase password-reset email. Firebase stores only a salted hash
   * of the credentials, never a plaintext password, and the reset link can
   * only be delivered to the address already tied to the account.
   */
  resetBrgyAdminPassword: async (uid) => {
    const snap = await getDoc(doc(db, 'admins', uid));
    if (!snap.exists()) throw new Error('Administrator account not found.');
    const email = snap.data().email;
    if (!email) throw new Error('No email found for this account.');
    await sendPasswordResetEmail(auth, email);
    return { message: `Password reset email sent to ${email}.` };
  },
};
