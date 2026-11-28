const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');
const { createHash } = require('node:crypto');
const {
  boundaries, boundaryForPsgc, normalizeBarangayName, classifyIncident, readCoordinates,
  LOCATION_FIELDS,
} = require('./barangay-geography');

function isBarangayRole(role) {
  return typeof role === 'string' && ['brgy', 'brgy_admin', 'barangay_admin', 'admin_brgy'].includes(role.trim().toLowerCase());
}

function activeRole(profile) {
  if (!profile) return null;
  const barangayAdmin = isBarangayRole(profile.role);
  const status = barangayAdmin && typeof profile.status === 'string' ? profile.status.trim().toLowerCase() : profile.status;
  const active = 'status' in profile
    ? ['active', 'enabled', 'approved'].includes(status)
    : profile.isActive !== false;
  if (!active) return null;
  return barangayAdmin ? 'brgy_admin' : profile.role;
}

function assertAdministrator(profile, requiredRole) {
  const role = activeRole(profile);
  if (!['brgy_admin', 'super_admin'].includes(role) || (requiredRole && role !== requiredRole)) {
    throw new HttpsError('permission-denied', 'Administrator access is required.');
  }
  if (role === 'brgy_admin' && !boundaryForPsgc(profile.assignedBarangayPsgc)) {
    throw new HttpsError('permission-denied', 'Your account has no assigned barangay boundary.');
  }
  return role;
}

function assertInScope(profile, role, incident) {
  if (role === 'super_admin') return;
  if (incident.boundaryStatus !== 'verified' || incident.barangayPsgc !== profile.assignedBarangayPsgc) {
    throw new HttpsError('not-found', 'Incident not found.');
  }
}

function idIsValid(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 1500 && !value.includes('/') && value !== '.' && value !== '..';
}

function requireAuth(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to continue.');
  return request.auth.uid;
}

function assignmentFields(feature) {
  return {
    assignedBarangayPsgc: feature?.properties.psgc ?? null,
    assignedBarangayName: feature?.properties.name ?? null,
    barangay: feature ? normalizeBarangayName(feature.properties.name) : null,
    barangayId: feature?.properties.psgc ?? null,
    updatedAt: FieldValue.serverTimestamp(),
  };
}

async function assignAdministrator(db, actorUid, { uid, psgc, expectedAssignedUid, expectedPreviousPsgc, fullName }, newProfile) {
  const feature = boundaryForPsgc(psgc);
  if (!idIsValid(uid) || !feature || (expectedAssignedUid !== null && !idIsValid(expectedAssignedUid))) {
    throw new HttpsError('invalid-argument', 'Select a valid barangay and administrator.');
  }
  if (fullName !== undefined && (typeof fullName !== 'string' || !fullName.trim())) {
    throw new HttpsError('invalid-argument', 'Full name is required.');
  }
  if (expectedPreviousPsgc !== undefined && expectedPreviousPsgc !== null && !boundaryForPsgc(expectedPreviousPsgc)) {
    throw new HttpsError('invalid-argument', 'Invalid previous barangay.');
  }

  const admins = db.collection('admins');
  const assignments = db.collection('barangay_assignments');
  const actorRef = admins.doc(actorUid);
  const adminRef = admins.doc(uid);
  const assignmentRef = assignments.doc(psgc);

  return db.runTransaction(async tx => {
    const [actorSnap, adminSnap, assignmentSnap, assignedProfiles] = await Promise.all([
      tx.get(actorRef), tx.get(adminRef), tx.get(assignmentRef),
      tx.get(admins.where('assignedBarangayPsgc', '==', psgc)),
    ]);
    const actor = actorSnap.data();
    assertAdministrator(actor, 'super_admin');

    const profile = newProfile || adminSnap.data();
    if (!profile || !isBarangayRole(profile.role) || (newProfile && adminSnap.exists)) {
      throw new HttpsError('not-found', 'Barangay Administrator account not found.');
    }

    const previousPsgc = profile.assignedBarangayPsgc || null;
    if (expectedPreviousPsgc !== undefined && expectedPreviousPsgc !== previousPsgc) {
      throw new HttpsError('aborted', "This administrator's assignment changed. Reload and try again.");
    }
    const previousRef = previousPsgc && previousPsgc !== psgc ? assignments.doc(previousPsgc) : null;
    const previousSnap = previousRef ? await tx.get(previousRef) : null;
    const occupants = assignedProfiles.docs.filter(snap => isBarangayRole(snap.data().role));
    if (occupants.length > 1) {
      throw new HttpsError('failed-precondition', 'This barangay has more than one existing canonical assignment. Resolve the conflicting profiles before assigning it.');
    }

    const occupant = occupants[0];
    const occupantUid = occupant?.id || null;
    if (occupantUid !== expectedAssignedUid) {
      throw new HttpsError('aborted', "This barangay's assignment changed. Reload and try again.");
    }
    const displaced = occupantUid && occupantUid !== uid ? occupant : null;
    if (newProfile && displaced) {
      throw new HttpsError('failed-precondition', 'This barangay already has an administrator. Use Barangay Boundaries to change the assignment.');
    }
    const lockedUid = assignmentSnap.data()?.uid;
    const nameFields = fullName === undefined ? {} : { name: fullName.trim(), fullName: fullName.trim() };
    if (previousPsgc === psgc && !displaced && lockedUid === uid) {
      if (fullName !== undefined) tx.update(adminRef, nameFields);
      return { uid, assignedBarangayPsgc: psgc, assignedBarangayName: feature.properties.name };
    }

    if (displaced) tx.update(displaced.ref, assignmentFields(null));
    if (previousSnap?.data()?.uid === uid) tx.delete(previousRef);

    const fields = { ...assignmentFields(feature), ...nameFields };
    if (newProfile) tx.create(adminRef, { ...newProfile, ...fields });
    else tx.update(adminRef, fields);
    tx.set(assignmentRef, { uid, psgc, updatedAt: FieldValue.serverTimestamp() });
    tx.create(db.collection('activity_logs').doc(), {
      action: 'ASSIGN_BARANGAY_BOUNDARY',
      actionType: 'update',
      description: (nameFields.name || profile.name || profile.email || uid) + ' assigned to ' + feature.properties.name
        + (displaced ? ' (replaced ' + (displaced.data().name || displaced.data().email || displaced.id) + ')' : ''),
      userId: actorUid,
      userName: actor.name || actor.email || 'Super Admin',
      userEmail: actor.email || null,
      userRole: 'super_admin',
      barangay: feature.properties.name,
      relatedId: uid,
      prevValue: { assignedBarangayPsgc: previousPsgc, assignedAdminUid: occupantUid },
      newValue: { assignedBarangayPsgc: psgc, assignedAdminUid: uid },
      timestamp: FieldValue.serverTimestamp(),
    });
    return { uid, assignedBarangayPsgc: psgc, assignedBarangayName: feature.properties.name };
  });
}

const CRIME_FIELDS = [
  ...LOCATION_FIELDS, 'location', 'crime_type', 'crimeType', 'timestamp', 'complainant', 'respondent',
  'complainant_gender', 'respondent_gender', 'involved_person_name', 'involved_person_gender',
  'status', 'description', 'story', 'risk_level', 'riskLevel',
];

function crimeFields(input) {
  return Object.fromEntries(CRIME_FIELDS.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]));
}

const crimeRecordDigest = record => createHash('sha256').update(JSON.stringify(record)).digest('hex');

async function writeCrime(db, uid, input, id, requestId) {
  if (id !== undefined && !idIsValid(id)) throw new HttpsError('invalid-argument', 'Invalid incident ID.');
  if (requestId !== undefined && (typeof requestId !== 'string' || !/^[A-Za-z0-9]{20}$/.test(requestId))) {
    throw new HttpsError('invalid-argument', 'Invalid incident save request.');
  }
  const crimes = db.collection('crimes');
  const ref = id ? crimes.doc(id) : crimes.doc();
  const requestRef = requestId ? db.collection('admin_crime_save_requests').doc(requestId) : null;
  return db.runTransaction(async tx => {
    const data = crimeFields(input);
    const [profileSnap, crimeSnap, requestSnap] = await Promise.all([
      tx.get(db.collection('admins').doc(uid)), id ? tx.get(ref) : null, requestRef ? tx.get(requestRef) : null,
    ]);
    const profile = profileSnap.data();
    const role = assertAdministrator(profile);
    const existing = crimeSnap?.data();
    const request = requestSnap?.data();
    const digest = requestRef ? crimeRecordDigest(data) : null;
    if (request) {
      const storedDigest = request.digest ?? (request.record && crimeRecordDigest(crimeFields(request.record)));
      if (request.requestedBy !== uid || request.crimeId !== (id ?? null) || storedDigest !== digest) {
        throw new HttpsError('permission-denied', 'This save request belongs to a different incident or account.');
      }
      if (request.state === 'completed') return { id: request.resultId };
      if (request.state !== 'pending') throw new HttpsError('failed-precondition', 'This incident save could not be completed. Start a new save.');
    }

    if (id) {
      if (!existing) throw new HttpsError('not-found', 'Incident not found.');
      assertInScope(profile, role, existing);
      if (existing.status === 'solved') throw new HttpsError('permission-denied', 'Solved incidents cannot be modified.');

      const hasCoordinates = LOCATION_FIELDS.some(field => Object.hasOwn(data, field));
      if (hasCoordinates && role === 'brgy_admin') {
        const before = readCoordinates(existing);
        const proposed = readCoordinates(data);
        if (!before || !proposed || proposed.some((value, index) => value !== before[index])) {
          throw new HttpsError('permission-denied', 'Only a Super Admin can relocate an incident.');
        }
        for (const field of LOCATION_FIELDS) delete data[field];
      } else if (hasCoordinates) {
        const point = readCoordinates(data);
        if (!point) throw new HttpsError('invalid-argument', 'Valid latitude and longitude are required.');
        const [longitude, latitude] = point;
        Object.assign(data, { lat: latitude, lng: longitude, latitude, longitude }, classifyIncident({ latitude, longitude }));
      }
      tx.update(ref, { ...data, updatedAt: FieldValue.serverTimestamp() });
    } else {
      const classification = classifyIncident(data);
      if (role === 'brgy_admin') {
        if (classification.barangayPsgc !== profile.assignedBarangayPsgc) {
          throw new HttpsError('permission-denied', 'The report location must be inside your assigned barangay.');
        }
      }
      tx.create(ref, { status: 'active', ...data, ...classification, createdAt: FieldValue.serverTimestamp() });
    }
    if (requestRef) {
      tx.set(requestRef, {
        crimeId: id ?? null, requestedBy: uid, digest, resultId: ref.id,
        state: 'completed', resolvedAt: FieldValue.serverTimestamp(),
      });
    }
    return { id: ref.id };
  });
}

async function changeIncidentLocation(db, uid, collectionName, id, input) {
  if (!['incidents', 'crimes'].includes(collectionName) || !idIsValid(id)) {
    throw new HttpsError('invalid-argument', 'Invalid incident.');
  }
  const point = readCoordinates(input);
  if (!point) throw new HttpsError('invalid-argument', 'Valid latitude and longitude are required.');
  const [longitude, latitude] = point;
  const location = { lat: latitude, lng: longitude, latitude, longitude };
  const classification = classifyIncident(location);
  const ref = db.collection(collectionName).doc(id);
  return db.runTransaction(async tx => {
    const [profile, incident] = await Promise.all([
      tx.get(db.collection('admins').doc(uid)), tx.get(ref),
    ]);
    assertAdministrator(profile.data(), 'super_admin');
    if (!incident.exists) throw new HttpsError('not-found', 'Incident not found.');
    tx.update(ref, { ...location, ...classification, updatedAt: FieldValue.serverTimestamp() });
    return classification;
  });
}

module.exports = {
  activeRole, assertAdministrator, assertInScope, idIsValid, requireAuth,
  assignAdministrator, writeCrime, changeIncidentLocation, boundaries,
};
