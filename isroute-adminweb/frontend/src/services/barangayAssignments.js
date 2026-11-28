import { collection, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { BARANGAYS } from '../data/barangays';
import { ROLES, normalizeRole } from '../utils/roles';

export function findBarangay(psgc) {
  const barangay = BARANGAYS.find(entry => entry.psgc === psgc);
  if (!barangay) throw new Error('Select a valid Bacolod City barangay.');
  return barangay;
}

export async function saveBarangayAssignment(db, actor, input, newProfile) {
  const { uid, psgc, expectedAssignedUid, expectedPreviousPsgc, fullName } = input;
  const { name: barangayName } = findBarangay(psgc);
  const profileRef = doc(db, 'admins', uid);
  const assignmentRef = doc(db, 'barangay_assignments', psgc);
  const auditRef = doc(collection(db, 'activity_logs'));

  return runTransaction(db, async transaction => {
    const [profileSnapshot, assignmentSnapshot] = await Promise.all([
      transaction.get(profileRef),
      transaction.get(assignmentRef),
    ]);
    const profile = newProfile || profileSnapshot.data();
    if (normalizeRole(profile?.role) !== ROLES.BRGY_ADMIN || (newProfile && profileSnapshot.exists())) {
      throw new Error('Barangay Administrator account not found or already registered.');
    }

    const previousPsgc = profile.assignedBarangayPsgc || null;
    const occupantUid = assignmentSnapshot.data()?.uid || expectedAssignedUid || null;
    if (occupantUid !== (expectedAssignedUid || null)
      || (expectedPreviousPsgc !== undefined && expectedPreviousPsgc !== previousPsgc)) {
      throw new Error('The barangay assignment changed. Refresh the account list and try again.');
    }

    const previousRef = previousPsgc && previousPsgc !== psgc
      ? doc(db, 'barangay_assignments', previousPsgc) : null;
    const displacedRef = occupantUid && occupantUid !== uid ? doc(db, 'admins', occupantUid) : null;
    const [previousAssignment, displaced] = await Promise.all([
      previousRef && transaction.get(previousRef),
      displacedRef && transaction.get(displacedRef),
    ]);
    if (displacedRef && (normalizeRole(displaced.data()?.role) !== ROLES.BRGY_ADMIN
      || displaced.data().assignedBarangayPsgc !== psgc)) {
      throw new Error('The current barangay assignment could not be verified. Refresh the account list and try again.');
    }

    const result = { uid, assignedBarangayPsgc: psgc, assignedBarangayName: barangayName };
    const nameFields = fullName ? { name: fullName, fullName } : {};
    if (previousPsgc === psgc && assignmentSnapshot.data()?.uid === uid) {
      if (fullName) transaction.update(profileRef, nameFields);
      return result;
    }

    if (previousAssignment?.data()?.uid === uid) transaction.delete(previousRef);
    if (displacedRef) {
      transaction.update(displacedRef, {
        assignedBarangayPsgc: null,
        assignedBarangayName: null,
        barangay: null,
        barangayId: null,
        assignmentChangeId: auditRef.id,
        updatedAt: serverTimestamp(),
      });
    }
    const assignmentFields = {
      assignedBarangayPsgc: psgc,
      assignedBarangayName: barangayName,
      barangay: barangayName,
      barangayId: psgc,
      assignmentChangeId: auditRef.id,
      updatedAt: serverTimestamp(),
    };
    if (newProfile) transaction.set(profileRef, { ...newProfile, ...assignmentFields });
    else transaction.update(profileRef, { ...nameFields, ...assignmentFields });

    transaction.set(assignmentRef, { uid, psgc, auditId: auditRef.id, updatedAt: serverTimestamp() });
    transaction.set(auditRef, {
      action: 'ASSIGN_BARANGAY_BOUNDARY',
      actionType: 'update',
      userId: actor.uid,
      userRole: ROLES.SUPER_ADMIN,
      userName: actor.displayName || actor.email || 'Super Admin',
      userEmail: actor.email || null,
      description: (fullName || profile.name || profile.email || uid) + ' assigned to ' + barangayName,
      relatedId: uid,
      barangay: barangayName,
      prevValue: { assignedBarangayPsgc: previousPsgc, assignedAdminUid: occupantUid },
      newValue: { assignedBarangayPsgc: psgc, assignedAdminUid: uid },
      timestamp: serverTimestamp(),
    });
    return result;
  });
}
