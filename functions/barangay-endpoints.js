const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { boundaryForPsgc, normalizeBarangayName, classifyIncident, hasCanonicalBoundary } = require('./barangay-geography');
const {
  assertAdministrator, requireAuth, idIsValid, assignAdministrator, writeCrime, changeIncidentLocation, boundaries,
} = require('./barangay-access');

exports.getBarangayBoundaries = onCall(async request => {
  const uid = requireAuth(request);
  const snap = await getFirestore().collection('admins').doc(uid).get();
  assertAdministrator(snap.data());
  return boundaries;
});

exports.assignBarangayAdministrator = onCall(async request =>
  assignAdministrator(getFirestore(), requireAuth(request), request.data || {}));

exports.createBarangayAdministrator = onCall(async request => {
  const actorUid = requireAuth(request);
  const db = getFirestore();
  const actor = await db.collection('admins').doc(actorUid).get();
  assertAdministrator(actor.data(), 'super_admin');
  const { fullName, email, password, psgc, status } = request.data || {};
  const name = typeof fullName === 'string' ? fullName.trim() : '';
  if (!name || typeof email !== 'string' || typeof password !== 'string' || password.length < 8) {
    throw new HttpsError('invalid-argument', 'Full name, email and a password of at least 8 characters are required.');
  }

  if (!boundaryForPsgc(psgc)) throw new HttpsError('invalid-argument', 'Select a valid barangay.');

  const auth = getAuth();
  let user;
  try {
    user = await auth.createUser({ email: email.trim().toLowerCase(), password, displayName: name, disabled: true });
  } catch (error) {
    if (error.code === 'auth/email-already-exists') throw new HttpsError('already-exists', 'An account with that email already exists.');
    if (error.code === 'auth/invalid-email') throw new HttpsError('invalid-argument', 'Enter a valid email address.');
    throw error;
  }

  let assignment;
  try {
    const isActive = status !== 'inactive';
    assignment = await assignAdministrator(db, actorUid, { uid: user.uid, psgc, expectedAssignedUid: null }, {
      uid: user.uid, name, fullName: name, email: user.email, role: 'brgy_admin',
      status: isActive ? 'active' : 'inactive', isActive, createdAt: FieldValue.serverTimestamp(),
    });
  } catch (error) {
    try {
      const profile = await db.collection('admins').doc(user.uid).get();
      if (!profile.exists) await auth.deleteUser(user.uid);
    } catch (rollbackError) {
      console.error('Could not check or roll back administrator account:', user.uid, rollbackError);
    }
    throw error;
  }

  try {
    await auth.updateUser(user.uid, { disabled: false });
  } catch (error) {
    console.error('Could not enable sign-in for assigned account:', user.uid, error);
    throw new HttpsError('unavailable', 'The account and assignment were saved, but sign-in could not be enabled in Firebase Authentication.');
  }
  return assignment;
});

exports.saveBoundaryCrime = onCall(async request => {
  const uid = requireAuth(request);
  const { id, record, requestId } = request.data || {};
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new HttpsError('invalid-argument', 'Report data is required.');
  }
  return writeCrime(getFirestore(), uid, record, id, requestId);
});

exports.relocateBoundaryIncident = onCall(async request => {
  const uid = requireAuth(request);
  const { collection, id, lat, lng } = request.data || {};
  return changeIncidentLocation(getFirestore(), uid, collection, id, { lat, lng });
});

exports.classifyNewMobileIncident = onDocumentCreated({ document: 'incidents/{incidentId}', retry: true }, async event => {
  if (!event.data) return;
  const db = getFirestore();
  const ref = event.data.ref;
  await db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (!current.exists) return;
    const record = current.data();
    const classification = classifyIncident(record);
    if (!hasCanonicalBoundary(record, classification)) tx.update(ref, classification);
  });
});

const { withRecord, incidentScope } = require('./scoped-records');

function logData(doc) {
  const data = doc.data();
  const timestamp = typeof data.timestamp?.toDate === 'function' ? data.timestamp.toDate().toISOString() : data.timestamp;
  return { ...data, id: doc.id, timestamp: timestamp || null };
}

function relatedCollection(request, name, mapDocument) {
  const uid = requireAuth(request);
  const id = request.data?.incidentId;
  const db = getFirestore();
  const linkField = name === 'incident_photos' ? 'incidentId' : 'relatedId';

  return withRecord(db, uid, 'incidents', id, async (incident, ref, tx) => {
    const results = await tx.get(db.collection(name).where(linkField, '==', ref.id));
    return results.docs.map(mapDocument);
  }, true);
}

exports.getBoundaryIncidentPhotos = onCall(request => relatedCollection(request, 'incident_photos', doc => {
  const { photoIndex, chunkIndex, chunk, dataUrl } = doc.data();
  return { photoIndex: photoIndex ?? 0, chunkIndex: chunkIndex ?? 0, chunk: chunk ?? null, dataUrl: dataUrl ?? null };
}));

exports.getBoundaryIncidentActivity = onCall(request => relatedCollection(request, 'activity_logs', logData));

const TANOD_ACCOUNT_ACTIONS = new Set([
  'CREATE_TANOD_ACCOUNT', 'ACTIVATE_TANOD_ACCOUNT', 'DEACTIVATE_TANOD_ACCOUNT', 'RESET_TANOD_PASSWORD',
  'ARCHIVE_TANOD_ACCOUNT', 'RESTORE_TANOD_ACCOUNT',
]);
const BARANGAY_ADMIN_ACCOUNT_ACTIONS = new Set([
  'CREATE_BRGY_ADMIN', 'EDIT_BRGY_ADMIN', 'ACTIVATE_BRGY_ADMIN', 'DEACTIVATE_BRGY_ADMIN', 'RESET_BRGY_ADMIN_PASSWORD',
]);

exports.listBoundaryActivity = onCall(async request => {
  const uid = requireAuth(request);
  const db = getFirestore();

  return db.runTransaction(async tx => {
    const profile = (await tx.get(db.collection('admins').doc(uid))).data();
    const role = assertAdministrator(profile);
    const logs = db.collection('activity_logs');
    if (role === 'super_admin') {
      return (await tx.get(logs.orderBy('timestamp', 'desc'))).docs.map(logData);
    }

    const psgc = profile.assignedBarangayPsgc;
    const officialName = boundaryForPsgc(psgc).properties.name;
    const barangayName = normalizeBarangayName(officialName);
    const barangayNames = [...new Set([officialName, barangayName, barangayName.toUpperCase(), barangayName.toLowerCase()])];
    const [incidentDocs, crimeDocs, tanodDocs, personal, tagged, assignments] = await Promise.all([
      tx.get(incidentScope(db.collection('incidents'), profile, role)),
      tx.get(incidentScope(db.collection('crimes'), profile, role)),
      tx.get(db.collection('admins').where('role', '==', 'tanod').where('assignedBarangayPsgc', '==', psgc)),
      tx.get(logs.where('userId', '==', uid)),
      tx.get(logs.where('barangay', 'in', barangayNames)),
      tx.get(logs.where('newValue.assignedBarangayPsgc', '==', psgc)),
    ]);

    const incidentIds = new Set([...incidentDocs.docs, ...crimeDocs.docs].map(doc => doc.id));
    const tanodIds = new Set(tanodDocs.docs.map(doc => doc.id));
    const barangayAdminIds = new Set([uid]);
    const result = new Map();
    const addLog = doc => result.set(doc.id, logData(doc));
    const matchesBarangay = name => typeof name === 'string' && normalizeBarangayName(name).toLowerCase() === barangayName.toLowerCase();

    for (const doc of assignments.docs) {
      const log = doc.data();
      if (log.action === 'ASSIGN_BARANGAY_BOUNDARY') {
        if (idIsValid(log.newValue.assignedAdminUid)) barangayAdminIds.add(log.newValue.assignedAdminUid);
        addLog(doc);
      } else if (log.action === 'ASSIGN_TANOD_BARANGAY' && tanodIds.has(log.relatedId)) {
        addLog(doc);
      }
    }

    for (const doc of [...personal.docs, ...tagged.docs]) {
      const log = doc.data();
      // Barangay labels describe the actor on legacy web logs. Linked records use the target's scope.
      if (log.relatedId != null || !barangayAdminIds.has(log.userId)) continue;
      if (matchesBarangay(log.barangay) || (!log.barangay && log.userId === uid)) addLog(doc);
    }

    const ids = [...new Set([...incidentIds, ...tanodIds, uid])];

    for (let offset = 0; offset < ids.length; offset += 30) {
      const related = await tx.get(logs.where('relatedId', 'in', ids.slice(offset, offset + 30)));
      for (const doc of related.docs) {
        const log = doc.data();
        if (TANOD_ACCOUNT_ACTIONS.has(log.action)) {
          if (tanodIds.has(log.relatedId) && (!log.barangay || matchesBarangay(log.barangay))) addLog(doc);
        } else if (BARANGAY_ADMIN_ACCOUNT_ACTIONS.has(log.action)) {
          if (log.relatedId === uid && (!log.newValue?.barangay || matchesBarangay(log.newValue.barangay))) addLog(doc);
        } else if (incidentIds.has(log.relatedId) && !['ASSIGN_BARANGAY_BOUNDARY', 'ASSIGN_TANOD_BARANGAY'].includes(log.action)) {
          addLog(doc);
        }
      }
    }

    const tanodEmails = new Set(tanodDocs.docs.flatMap(doc => {
      const { email } = doc.data();
      return typeof email === 'string' && email ? [email.toLowerCase()] : [];
    }));
    const adminEmail = typeof profile.email === 'string' ? profile.email.toLowerCase() : '';
    const emails = [...new Set([...tanodEmails, adminEmail].filter(Boolean))];
    for (let offset = 0; offset < emails.length; offset += 30) {
      const created = await tx.get(logs.where('newValue.email', 'in', emails.slice(offset, offset + 30)));
      for (const doc of created.docs) {
        const log = doc.data();
        // Older account creation logs identify the account by email alone.
        if (log.relatedId != null) continue;
        if (log.action === 'CREATE_TANOD_ACCOUNT' && tanodEmails.has(log.newValue.email)
          && (!log.barangay || matchesBarangay(log.barangay))) addLog(doc);
        if (log.action === 'CREATE_BRGY_ADMIN' && log.newValue.email === adminEmail
          && matchesBarangay(log.newValue.barangay)) addLog(doc);
      }
    }
    return [...result.values()].sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
  }, { readOnly: true });
});

exports.getBoundaryNotifications = onCall(async request => {
  const uid = requireAuth(request);
  const ids = request.data?.incidentIds;
  if (!Array.isArray(ids) || ids.length > 40 || !ids.every(idIsValid)) {
    throw new HttpsError('invalid-argument', 'Invalid incident selection.');
  }
  const db = getFirestore();
  return db.runTransaction(async tx => {
    const profile = (await tx.get(db.collection('admins').doc(uid))).data();
    assertAdministrator(profile, 'brgy_admin');
    if (!ids.length) return [];

    const incidents = await tx.getAll(...[...new Set(ids)].map(id => db.collection('incidents').doc(id)));
    const authorized = incidents.filter(snap => {
      const data = snap.data();
      return data?.boundaryStatus === 'verified' && data.barangayPsgc === profile.assignedBarangayPsgc;
    }).map(snap => snap.id);
    const notifications = [];
    for (let offset = 0; offset < authorized.length; offset += 30) {
      const batch = await tx.get(db.collection('admin_notifications')
        .where('incidentId', 'in', authorized.slice(offset, offset + 30)));
      notifications.push(...batch.docs.map(snap => {
        const data = snap.data();
        return { ...data, id: snap.id, createdAt: data.createdAt?.toDate?.().toISOString() || null };
      }));
    }
    return notifications.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)).slice(0, 50);
  }, { readOnly: true });
});
