const { HttpsError } = require('firebase-functions/v2/https');
const { assertAdministrator, assertInScope, idIsValid } = require('./barangay-access');

function incidentScope(collection, profile, role) {
  return role === 'super_admin' ? collection
    : collection.where('barangayPsgc', '==', profile.assignedBarangayPsgc)
      .where('boundaryStatus', '==', 'verified');
}

function snapshotRecord(doc) {
  return { ...doc.data(), id: doc.id };
}

async function listRecords(db, uid, collectionName, status) {
  return db.runTransaction(async tx => {
    const profile = (await tx.get(db.collection('admins').doc(uid))).data();
    const role = assertAdministrator(profile);
    let query = incidentScope(db.collection(collectionName), profile, role);
    if (status) query = query.where('status', '==', status);
    const results = await tx.get(query);
    return results.docs.map(snapshotRecord);
  }, { readOnly: true });
}

async function withRecord(db, uid, collectionName, id, action, readOnly = !action) {
  if (!idIsValid(id)) throw new HttpsError('invalid-argument', 'Invalid incident ID.');
  return db.runTransaction(async tx => {
    const collection = db.collection(collectionName);
    const [account, direct] = await Promise.all([
      tx.get(db.collection('admins').doc(uid)), tx.get(collection.doc(id)),
    ]);
    const profile = account.data();
    const role = assertAdministrator(profile);
    let snapshot = direct;

    if (!snapshot.exists && collectionName === 'incidents') {
      const matches = await tx.get(incidentScope(collection, profile, role).where('id', '==', id).limit(1));
      snapshot = matches.docs[0];
    }
    if (!snapshot?.exists) throw new HttpsError('not-found', 'Incident not found.');
    const record = snapshotRecord(snapshot);
    assertInScope(profile, role, record);
    return action ? action(record, snapshot.ref, tx, role) : record;
  }, readOnly ? { readOnly: true } : undefined);
}

module.exports = { listRecords, withRecord, incidentScope };
