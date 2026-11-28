const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, collection, getDocFromServer, getDocsFromServer, setDoc, updateDoc, deleteDoc, onSnapshot, query, where, orderBy, limit, runTransaction, serverTimestamp } = require('firebase/firestore');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { classifyIncident, boundaryForPsgc } = require('../barangay-geography');
const { assignAdministrator, changeIncidentLocation, writeCrime } = require('../barangay-access');
const { getBoundaryNotifications, listBoundaryActivity } = require('../barangay-endpoints');
const { listRecords, withRecord } = require('../scoped-records');
const { migrateCollection } = require('../migrate-incident-boundaries');
const { watchIncidentBoundaries } = require('../incident-boundary-worker');
const { watchFabricationRequests } = require('../incident-fabrication-worker');
const { watchMobilePush } = require('../mobile-push-worker');
const { reportBatch } = require('./report-submission');

const projectId = process.env.GCLOUD_PROJECT || 'demo-isroute';
const TACULING = '064501057';
const ALIJIS = '064501002';
const ALANGILAN = '064501001';
const taculing = { lat: 10.65, lng: 122.95 };
const alijisFeature = boundaryForPsgc(ALIJIS);
function interiorPoint(feature) {
  const ring = feature.geometry.coordinates[0];
  const minLat = Math.min(...ring.map(position => position[1]));
  const maxLat = Math.max(...ring.map(position => position[1]));
  const minLng = Math.min(...ring.map(position => position[0]));
  const maxLng = Math.max(...ring.map(position => position[0]));
  for (let y = 1; y < 20; y++) {
    for (let x = 1; x < 20; x++) {
      const candidate = { lat: minLat + (maxLat - minLat) * y / 20, lng: minLng + (maxLng - minLng) * x / 20 };
      if (classifyIncident(candidate).barangayPsgc === feature.properties.psgc) return candidate;
    }
  }
  throw new Error('No interior point for ' + feature.properties.name);
}
const alijis = interiorPoint(alijisFeature);
const alangilan = interiorPoint(boundaryForPsgc(ALANGILAN));
let env;
let db;
let app;

const client = uid => env.authenticatedContext(uid).firestore();
const scoped = (db, name, psgc, ...constraints) => query(collection(db, name),
  where('barangayPsgc', '==', psgc), where('boundaryStatus', '==', 'verified'), ...constraints);

const claimFields = (uid, name, barangayPsgc) => ({
  tanodAssignment: { uid, name, barangayPsgc, claimedAt: serverTimestamp(), backupUid: null },
  updatedAt: serverTimestamp(),
});
const reviewFields = (uid, name, status = 'verify') => ({
  status, statusChangedByUid: uid, statusChangedBy: name,
  statusChangedAt: serverTimestamp(), updatedAt: serverTimestamp(),
});
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const allWeekDuty = { dutyDays: weekdays, allDay: true, startTime: null, endTime: null };

before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !projectId.startsWith('demo-')) {
    throw new Error('Run this suite with a local Firestore emulator and a demo project.');
  }
  env = await initializeTestEnvironment({
    projectId,
    firestore: { rules: fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8') },
  });
  app = initializeApp({ projectId });
  db = getFirestore(app);
  await env.clearFirestore();
  const verifiedTaculing = { ...taculing, ...classifyIncident(taculing), status: 'active', brgy: 'Alijis', timestamp: '2025-01-01', createdAt: new Date('2025-01-01') };
  const verifiedAlijis = { ...alijis, ...classifyIncident(alijis), status: 'active', brgy: 'Taculing', timestamp: '2025-02-01' };
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await Promise.all(Object.entries({
      'admins/super': { role: 'super_admin', status: 'active', email: 'super@example.test' },
      'admins/tac': { role: ' Barangay_Admin ', status: ' Active ', assignedBarangayPsgc: TACULING, name: 'Taculing admin' },
      'admins/ali': { role: 'brgy', status: 'active', assignedBarangayPsgc: ALIJIS, name: 'Alijis admin' },
      'admins/extra': { role: 'brgy_admin', status: 'active', barangay: 'Taculing' },
      'admins/inactive': { role: 'brgy_admin', status: 'inactive', assignedBarangayPsgc: ALANGILAN },
      'incidents/taculing-report': verifiedTaculing,
      'incidents/alijis-report': verifiedAlijis,
      'incidents/alangilan-report': { ...alangilan, ...classifyIncident(alangilan), status: 'active' },
      'incidents/legacy-report': { ...taculing, brgy: 'Alijis', description: 'preserve this', status: 'pending', timestamp: '2025-03-01' },
      'incidents/review-report': { lat: null, lng: null, status: 'archived' },
      'crimes/taculing-crime': verifiedTaculing,
      'crimes/alijis-crime': verifiedAlijis,
      'crimes/legacy-crime': { ...alijis, status: 'solved', timestamp: '2025-05-01' },
      'admin_notifications/inside': { incidentId: 'taculing-report', barangay: 'Alijis', body: 'Within the boundary' },
      'admin_notifications/other': { incidentId: 'alijis-report', barangay: 'Taculing', body: 'Outside the boundary' },
      'incident_photos/other': { incidentId: 'alijis-report', chunk: 'data' },
      'incident_photos/inside': { incidentId: 'taculing-report', chunk: 'data' },
      'activity_logs/other': { relatedId: 'alijis-report', userId: 'tac', action: 'UPDATE_INCIDENT' },
    }).map(([name, data]) => setDoc(doc(db, name), data)));
  });
});

after(async () => {
  if (app) await deleteApp(app);
  if (env) await env.cleanup();
});

test('signup can create an unverified profile only for the authenticated account', async () => {
  const email = 'signup@example.test';
  const signupDb = env.authenticatedContext('signup-user', { email, email_verified: false }).firestore();
  const profileRef = doc(signupDb, 'users', 'signup-user');
  const profile = {
    fullName: 'Signup User', firstName: 'Signup', middleName: '', lastName: 'User',
    email, mobileNumber: '09123456789', createdAt: serverTimestamp(), emailVerified: false,
  };

  await assertFails(setDoc(doc(signupDb, 'users', 'another-user'), profile));
  await assertFails(setDoc(profileRef, { ...profile, email: 'another@example.test' }));
  await assertFails(setDoc(profileRef, { ...profile, emailVerified: true }));
  await assertSucceeds(runTransaction(signupDb, async (transaction) => {
    assert.equal((await transaction.get(profileRef)).exists(), false);
    transaction.set(profileRef, profile);
  }));
  await assertFails(setDoc(profileRef, { ...profile, fullName: 'Replacement' }));
});

test('rules reject citywide, cross-barangay and name-only reads for both record collections', async () => {
  const tac = client('tac');
  const ali = client('ali');
  const superAdmin = client('super');
  for (const name of ['incidents', 'crimes']) {
    await assertFails(getDocsFromServer(collection(tac, name)));
    await assertFails(getDocsFromServer(query(collection(tac, name), where('brgy', '==', 'Taculing'))));
    await assertFails(getDocsFromServer(query(collection(tac, name), where('barangayPsgc', '==', TACULING))));
    await assertFails(getDocsFromServer(scoped(tac, name, ALIJIS)));
    assert.equal((await assertSucceeds(getDocsFromServer(scoped(tac, name, TACULING)))).size, 1);
    assert.equal((await assertSucceeds(getDocsFromServer(scoped(ali, name, ALIJIS)))).size, 1);
    assert.ok((await assertSucceeds(getDocsFromServer(collection(superAdmin, name)))).size >= 2);
  }
  await assertSucceeds(getDocFromServer(doc(tac, 'incidents/taculing-report')));
  const dashboard = await assertSucceeds(getDocsFromServer(scoped(tac, 'crimes', TACULING, where('status', '==', 'active'))));
  assert.deepEqual(dashboard.docs.map(doc => doc.id), ['taculing-crime']);
  const bell = await assertSucceeds(getDocsFromServer(scoped(tac, 'incidents', TACULING, orderBy('createdAt', 'desc'), limit(40))));
  assert.deepEqual(bell.docs.map(doc => doc.id), ['taculing-report']);
  await assertFails(getDocFromServer(doc(tac, 'incidents/alijis-report')));
  await assertFails(getDocFromServer(doc(tac, 'incidents/legacy-report')));
  await assertFails(getDocFromServer(doc(tac, 'incidents/review-report')));
  await assertFails(getDocFromServer(doc(client('extra'), 'incidents/taculing-report')));
  await assertFails(getDocFromServer(doc(client('inactive'), 'incidents/alangilan-report')));
  await assertFails(getDocFromServer(doc(env.unauthenticatedContext().firestore(), 'incidents/taculing-report')));
  await assertFails(getDocFromServer(doc(tac, 'admin_notifications/other')));
  await assertFails(getDocFromServer(doc(tac, 'incident_photos/other')));
  await assertSucceeds(getDocFromServer(doc(tac, 'incident_photos/inside')));
  const photosFor = (db, incidentId) => query(collection(db, 'incident_photos'), where('incidentId', '==', incidentId));
  const localPhotos = await assertSucceeds(getDocsFromServer(photosFor(tac, 'taculing-report')));
  assert.deepEqual(localPhotos.docs.map(photo => photo.id), ['inside']);
  await assertFails(getDocsFromServer(photosFor(tac, 'alijis-report')));
  await assertFails(getDocsFromServer(photosFor(tac, 'legacy-report')));
  await assertFails(getDocsFromServer(collection(tac, 'incident_photos')));
  await assertFails(getDocsFromServer(photosFor(client('reporter'), 'taculing-report')));
  await assertFails(getDocFromServer(doc(tac, 'activity_logs/other')));
});

test('rules allow in-scope work and reserve coordinates, verification and assignment for trusted code', async () => {
  const tac = client('tac');
  const record = doc(tac, 'incidents/taculing-report');
  await assertSucceeds(updateDoc(record, { status: 'solved', solveReason: 'Completed' }));
  await assertFails(updateDoc(record, { lat: alijis.lat, lng: alijis.lng }));
  await assertFails(updateDoc(record, { coordinates: { latitude: alijis.lat, longitude: alijis.lng } }));
  await assertFails(updateDoc(record, { barangayPsgc: ALIJIS }));
  await assertFails(updateDoc(doc(tac, 'incidents/alijis-report'), { status: 'archived' }));
  await assertFails(updateDoc(doc(tac, 'admins/tac'), { assignedBarangayPsgc: ALIJIS }));
  await assertFails(updateDoc(doc(client('super'), 'admins/tac'), { assignedBarangayPsgc: ALIJIS }));
  await assertFails(setDoc(doc(tac, 'crimes/forged'), { barangayPsgc: TACULING, boundaryStatus: 'verified' }));
  await assertFails(setDoc(doc(client('reporter'), 'incidents/forged'), { ...alijis, barangayPsgc: TACULING, boundaryStatus: 'verified' }));
  const reporter = client('reporter');
  await assertSucceeds(reportBatch(reporter, doc(reporter, 'incidents/new-mobile'), 'reporter', { ...taculing, status: 'pending' }).commit());
  await assertFails(getDocFromServer(doc(tac, 'incidents/new-mobile')));
});

test('activity lists include assigned barangay incident and account history', async t => {
  const entries = {
    'resident-report': { action: 'USER_REPORT_SUBMITTED', relatedId: 'taculing-report', barangay: 'Alijis' },
    'tanod-status': { action: 'TANOD_RESOLVE_INCIDENT', relatedId: 'taculing-report' },
    'admin-crime': { action: 'ARCHIVE_INCIDENT', relatedId: 'taculing-crime' },
    'old-admin-assignment': {
      action: 'ASSIGN_BARANGAY_BOUNDARY', relatedId: 'previous-admin',
      newValue: { assignedBarangayPsgc: TACULING, assignedAdminUid: 'previous-admin' },
    },
    'current-admin-assignment': {
      action: 'ASSIGN_BARANGAY_BOUNDARY', relatedId: 'tac',
      newValue: { assignedBarangayPsgc: TACULING, assignedAdminUid: 'tac' },
    },
    'old-admin-unlinked': { action: 'CREATE_TANOD_ACCOUNT', userId: 'previous-admin', barangay: 'TACULING' },
    'current-admin-unlinked': { action: 'CREATE_TANOD_ACCOUNT', userId: 'tac' },
    'current-admin-tagged': { action: 'CREATE_TANOD_ACCOUNT', userId: 'tac', barangay: 'Taculing' },
    'tanod-created': { action: 'CREATE_TANOD_ACCOUNT', newValue: { email: 'officer@example.test' } },
    'tanod-assignment': { action: 'ASSIGN_TANOD_BARANGAY', relatedId: 'locally-assigned-officer', newValue: { assignedBarangayPsgc: TACULING } },
    'tanod-reset': { action: 'RESET_TANOD_PASSWORD', relatedId: 'locally-assigned-officer' },
    'brgy-admin-status': { action: 'ACTIVATE_BRGY_ADMIN', relatedId: 'tac' },
    'foreign-report-with-local-label': { action: 'UPDATE_INCIDENT', relatedId: 'alijis-report', barangay: 'Taculing', userId: 'tac' },
    'foreign-tanod': { action: 'RESET_TANOD_PASSWORD', relatedId: 'foreign-officer', barangay: 'Taculing', userId: 'tac' },
    'foreign-tanod-assignment': { action: 'ASSIGN_TANOD_BARANGAY', relatedId: 'locally-assigned-officer', newValue: { assignedBarangayPsgc: ALIJIS } },
    'own-previous-barangay': { action: 'CREATE_TANOD_ACCOUNT', userId: 'tac', barangay: 'Alijis' },
    'unverified-tag': { action: 'CREATE_TANOD_ACCOUNT', userId: 'ali', barangay: 'Taculing' },
  };
  const officer = db.doc('admins/locally-assigned-officer');
  const foreignOfficer = db.doc('admins/foreign-officer');
  t.after(async () => {
    const cleanup = db.batch();
    Object.keys(entries).forEach(id => cleanup.delete(db.doc('activity_logs/' + id)));
    cleanup.delete(officer);
    cleanup.delete(foreignOfficer);
    await cleanup.commit();
  });
  const batch = db.batch();
  batch.set(officer, { role: 'tanod', assignedBarangayPsgc: TACULING, email: 'officer@example.test' });
  batch.set(foreignOfficer, { role: 'tanod', assignedBarangayPsgc: ALIJIS });
  Object.entries(entries).forEach(([id, data], index) => {
    batch.set(db.doc('activity_logs/' + id), { ...data, timestamp: new Date(Date.UTC(2025, 0, index + 1)) });
  });
  await batch.commit();

  const list = uid => listBoundaryActivity.run({ auth: { uid }, data: { psgc: ALIJIS } });
  const logs = await list('tac');
  assert.deepEqual(logs.map(log => log.id), [
    'brgy-admin-status', 'tanod-reset', 'tanod-assignment', 'tanod-created', 'current-admin-tagged',
    'current-admin-unlinked', 'old-admin-unlinked', 'current-admin-assignment', 'old-admin-assignment',
    'admin-crime', 'tanod-status', 'resident-report',
  ]);
  assert.equal(logs.at(-1).timestamp, '2025-01-01T00:00:00.000Z');
  assert.ok((await list('super')).some(log => log.id === 'foreign-report-with-local-label'));
  await assert.rejects(list('inactive'), { code: 'permission-denied' });
  await assert.rejects(list('extra'), { code: 'permission-denied' });
  await assert.rejects(listBoundaryActivity.run({ data: {} }), { code: 'unauthenticated' });
});

test('trusted endpoints apply the same scope to list, details, creation, relocation and status changes', async () => {
  const tacResults = await listRecords(db, 'tac', 'incidents');
  assert.deepEqual(tacResults.map(record => record.id), ['taculing-report']);
  const notifications = { auth: { uid: 'tac' }, data: { incidentIds: ['taculing-report', 'alijis-report', 'legacy-report'] } };
  assert.deepEqual((await getBoundaryNotifications.run(notifications)).map(item => item.id), ['inside']);
  await assert.rejects(listRecords(db, 'inactive', 'incidents'), { code: 'permission-denied' });
  await assert.rejects(listRecords(db, 'extra', 'crimes'), { code: 'permission-denied' });
  await assert.rejects(withRecord(db, 'tac', 'incidents', 'alijis-report'), { code: 'not-found' });
  await assert.rejects(writeCrime(db, 'tac', { ...alijis, status: 'active' }), { code: 'permission-denied' });
  await assert.rejects(writeCrime(db, 'tac', alijis, 'taculing-crime'), { code: 'permission-denied' });
  await assert.rejects(changeIncidentLocation(db, 'tac', 'incidents', 'taculing-report', alijis), { code: 'permission-denied' });
  await withRecord(db, 'tac', 'crimes', 'taculing-crime', (crime, ref, tx) => tx.update(ref, { status: 'archived' }));
  assert.equal((await listRecords(db, 'tac', 'crimes', 'active')).length, 0);
  assert.equal((await listRecords(db, 'ali', 'crimes', 'active')).length, 1);
  const updated = await changeIncidentLocation(db, 'super', 'incidents', 'taculing-report', alijis);
  assert.equal(updated.barangayPsgc, ALIJIS);
  await assertFails(getDocFromServer(doc(client('tac'), 'incidents/taculing-report')));
  await assertSucceeds(getDocFromServer(doc(client('ali'), 'incidents/taculing-report')));
  assert.deepEqual(await getBoundaryNotifications.run(notifications), []);
});

test('repeatable migration preserves records, backfills canonical values and flags review cases', async () => {
  const dryRun = await migrateCollection(db, 'incidents', false);
  assert.ok(dryRun.changed >= 3);
  assert.equal((await db.doc('incidents/legacy-report').get()).data().barangayPsgc, undefined);
  await migrateCollection(db, 'incidents', true);
  await migrateCollection(db, 'crimes', true);
  assert.equal((await migrateCollection(db, 'incidents', true)).changed, 0);
  assert.equal((await migrateCollection(db, 'crimes', true)).changed, 0);
  const legacy = (await db.doc('incidents/legacy-report').get()).data();
  assert.equal(legacy.barangayPsgc, TACULING);
  assert.equal(legacy.brgy, 'Alijis');
  assert.equal(legacy.description, 'preserve this');
  assert.equal(legacy.status, 'pending');
  assert.equal(legacy.timestamp, '2025-03-01');
  assert.equal((await db.doc('incidents/review-report').get()).data().boundaryStatus, 'invalid_coordinates');
  assert.equal((await db.doc('crimes/legacy-crime').get()).data().status, 'solved');
});

test('assignment and reassignment are atomic, audited and rechecked for existing and new sessions', async () => {
  const uid = 'tac';
  const moving = client(uid);
  const former = client('ali');
  await assert.rejects(assignAdministrator(db, uid, { uid, psgc: ALIJIS, expectedAssignedUid: 'ali' }), { code: 'permission-denied' });
  await assertFails(getDocFromServer(doc(moving, 'incidents/alijis-report')));
  const assign = { uid, psgc: ALIJIS, expectedAssignedUid: 'ali', expectedPreviousPsgc: TACULING };
  await assignAdministrator(db, 'super', assign);
  await assert.rejects(assignAdministrator(db, 'super', assign), { code: 'aborted' });
  await assertFails(getDocFromServer(doc(moving, 'incidents/legacy-report')));
  await assertFails(getDocFromServer(doc(former, 'incidents/alijis-report')));
  await assertSucceeds(getDocFromServer(doc(moving, 'incidents/alijis-report')));
  await assertSucceeds(getDocFromServer(doc(client(uid), 'incidents/alijis-report')));

  await assignAdministrator(db, 'super', { uid: 'extra', psgc: TACULING, expectedAssignedUid: null, expectedPreviousPsgc: null });
  assert.equal((await db.doc('admins/ali').get()).data().assignedBarangayPsgc, null);
  assert.equal((await db.doc('barangay_assignments/' + ALIJIS).get()).data().uid, uid);
  assert.equal((await db.doc('barangay_assignments/' + TACULING).get()).data().uid, 'extra');
  const logs = await db.collection('activity_logs').where('action', '==', 'ASSIGN_BARANGAY_BOUNDARY').get();
  assert.equal(logs.size, 2);
  assert.ok(logs.docs.some(doc => doc.data().prevValue.assignedAdminUid === 'ali'));
});

test('standalone worker classifies backlog and new mobile reports for the correct barangay', async () => {
  const backlog = db.doc('incidents/worker-backlog');
  const arriving = db.doc('incidents/worker-arriving');
  const coordinates = { latitude: taculing.lat, longitude: taculing.lng };
  const localAdmin = 'worker-alijis-admin';
  const otherAdmin = 'worker-taculing-admin';
  await Promise.all([
    backlog.set({ coordinates, brgy: 'Alijis', status: 'verify' }),
    db.doc('admins/' + localAdmin).set({ role: 'brgy_admin', status: 'active', assignedBarangayPsgc: ALIJIS }),
    db.doc('admins/' + otherAdmin).set({ role: 'brgy_admin', status: 'active', assignedBarangayPsgc: TACULING }),
  ]);

  const controller = new AbortController();
  const worker = watchIncidentBoundaries(db, controller.signal);
  async function waitForClassification(ref) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const report = (await ref.get()).data();
      if (report?.boundaryStatus) return report;
      await pause(150);
    }
    assert.fail('The worker did not classify ' + ref.id);
  }

  try {
    const backlogReport = await Promise.race([worker, waitForClassification(backlog)]);
    assert.equal(backlogReport.barangayPsgc, TACULING);
    assert.equal(backlogReport.status, 'verify');

    const reporter = client('worker-reporter');
    await reportBatch(reporter, doc(reporter, arriving.path), 'worker-reporter', { ...alijis, brgy: 'Taculing', status: 'pending' }).commit();
    const routed = await Promise.race([worker, waitForClassification(arriving)]);
    assert.equal(routed.barangayPsgc, ALIJIS);
    assert.equal(routed.status, 'pending');
    await assertFails(getDocFromServer(doc(client(otherAdmin), arriving.path)));
    const local = client(localAdmin);
    await assertSucceeds(getDocFromServer(doc(local, arriving.path)));
    const reports = await assertSucceeds(getDocsFromServer(scoped(local, 'incidents', ALIJIS)));
    assert.ok(reports.docs.some(report => report.id === arriving.id));
  } finally {
    controller.abort();
    await worker;
  }
});

test('citizen reports require an atomic photo and enforce a Firebase cooldown across sessions', async () => {
  const uid = 'cooldown-reporter';
  const firstSession = client(uid);
  const secondSession = client(uid);
  const tracker = doc(firstSession, 'incident_report_cooldowns', uid);
  const data = { ...alijis, status: 'pending', source: 'user_app' };
  const report = (session, id, options) => reportBatch(session, doc(session, 'incidents', id), uid, data, options).commit();

  await assertFails(report(firstSession, 'report-no-photo', { attachPhoto: false }));
  await assertFails(report(firstSession, 'report-no-tracker', { writeCooldown: false }));
  assert.equal((await getDocFromServer(tracker)).exists(), false);
  const outcomes = await Promise.allSettled([report(firstSession, 'cooldown-first'), report(secondSession, 'cooldown-second')]);
  assert.equal(outcomes.filter(outcome => outcome.status === 'fulfilled').length, 1);
  assert.equal(outcomes.find(outcome => outcome.status === 'rejected').reason.code, 'permission-denied');
  await assertFails(report(client(uid), 'cooldown-relogin'));
  await assertFails(updateDoc(tracker, { lastSubmittedAt: new Date(0) }));
  await assertFails(deleteDoc(tracker));
  const anotherUser = client('independent-reporter');
  await assertFails(getDocFromServer(doc(anotherUser, tracker.path)));
  await assertSucceeds(reportBatch(anotherUser, doc(anotherUser, 'incidents/independent-report'), 'independent-reporter', data).commit());

  await db.doc(tracker.path).update({ lastSubmittedAt: new Date(Date.now() - 300_000) });
  await assertSucceeds(report(secondSession, 'cooldown-expired'));
});

test('only the resident can read their reporting records and a restriction blocks incident submission until it expires', async () => {
  const uid = 'restricted-reporter';
  const resident = client(uid);
  const otherResident = client('unrestricted-reporter');
  const restriction = `incident_reporting_restrictions/${uid}`;
  const violation = `${restriction}/violations/restriction-report`;
  const notification = `${restriction}/notifications/penalty_restriction-report`;
  const restrictedUntil = new Date(Date.now() + 24 * 60 * 60_000);
  await Promise.all([
    db.doc(restriction).set({ restrictedUntil, confirmedViolationCount: 2 }),
    db.doc(violation).set({ reportId: 'restriction-report', penalty: 'restriction_24h' }),
    db.doc(notification).set({ reportId: 'restriction-report', kind: 'penalty' }),
  ]);

  for (const path of [restriction, violation, notification]) {
    await assertSucceeds(getDocFromServer(doc(resident, path)));
    await assertFails(getDocFromServer(doc(otherResident, path)));
    await assertFails(getDocFromServer(doc(client('super'), path)));
    await assertFails(updateDoc(doc(resident, path), { restrictedUntil: null }));
    await assertFails(deleteDoc(doc(resident, path)));
  }
  await assertSucceeds(getDocsFromServer(collection(resident, restriction, 'notifications')));
  await assertFails(getDocsFromServer(collection(otherResident, restriction, 'notifications')));
  await assertFails(setDoc(doc(resident, `${restriction}/violations/forged-report`), { penalty: 'warning' }));

  const data = { ...taculing, status: 'pending', source: 'user_app' };
  const report = (session, id, reporter = uid) => reportBatch(session, doc(session, 'incidents', id), reporter, data).commit();
  await assertFails(report(resident, 'restricted-submission'));
  assert.equal((await getDocFromServer(doc(resident, 'incident_report_cooldowns', uid))).exists(), false);
  await assertFails(report(client(uid), 'restricted-resubmission'));
  await assertSucceeds(report(otherResident, 'unrestricted-submission', 'unrestricted-reporter'));

  await db.doc(restriction).update({ restrictedUntil: new Date(0) });
  await assertSucceeds(report(resident, 'restriction-expired-submission'));
  await assertFails(report(client(uid), 'cooldown-after-restriction'));
});

test('fabricated report cases and audit actions cannot be forged by clients', async () => {
  const casePath = 'incident_fabrication_cases/restriction-report';
  const caseData = { barangayPsgc: TACULING, boundaryStatus: 'verified', state: 'pending_confirmation' };
  const localAdmin = client('fabrication-local-admin');
  const otherAdmin = client('fabrication-other-admin');
  const inactiveAdmin = client('fabrication-inactive-admin');
  const superAdmin = client('super');
  const resident = client('restriction-case-resident');
  const localTanod = client('restriction-case-tanod');
  const classifiedReportPath = 'incidents/fabrication-classified-report';
  const confirmedCasePath = 'incident_fabrication_cases/fabrication-classified-report';
  await Promise.all([
    db.doc(casePath).set(caseData),
    db.doc(confirmedCasePath).set({ ...caseData, state: 'confirmed' }),
    db.doc('admins/fabrication-local-admin').set({ role: 'brgy_admin', status: 'active', assignedBarangayPsgc: TACULING }),
    db.doc('admins/fabrication-other-admin').set({ role: 'brgy_admin', status: 'active', assignedBarangayPsgc: ALIJIS }),
    db.doc('admins/fabrication-inactive-admin').set({ role: 'brgy_admin', status: 'inactive', assignedBarangayPsgc: TACULING }),
    db.doc('admins/restriction-case-tanod').set({ role: 'tanod', status: 'active', assignedBarangayPsgc: TACULING }),
    db.doc(classifiedReportPath).set({ ...taculing, ...classifyIncident(taculing), status: 'fabricated', fabricationTransitionAt: new Date() }),
  ]);

  await assertSucceeds(getDocFromServer(doc(localAdmin, casePath)));
  await assertSucceeds(getDocsFromServer(query(collection(localAdmin, 'incident_fabrication_cases'), where('barangayPsgc', '==', TACULING))));
  await assertFails(getDocsFromServer(collection(localAdmin, 'incident_fabrication_cases')));
  for (const session of [otherAdmin, inactiveAdmin, superAdmin, resident, localTanod]) {
    await assertFails(getDocFromServer(doc(session, casePath)));
  }
  for (const [session, uid] of [[localAdmin, 'fabrication-local-admin'], [superAdmin, 'super'], [resident, 'restriction-case-resident'], [localTanod, 'restriction-case-tanod']]) {
    await assertFails(setDoc(doc(session, 'incident_fabrication_cases/forged-report'), caseData));
    await assertFails(updateDoc(doc(session, casePath), { state: 'confirmed' }));
    await assertFails(setDoc(doc(session, 'activity_logs/forged-case-decision'), {
      action: 'FABRICATED_REPORT_CONFIRMED', userId: uid, relatedId: 'restriction-report',
    }));
  }
  const classified = doc(localAdmin, classifiedReportPath);
  await assertFails(updateDoc(classified, { fabricationTransitionAt: serverTimestamp() }));
  await assertFails(updateDoc(classified, { status: 'active' }));
  await assertSucceeds(updateDoc(classified, { status: 'archived' }));
  await assertFails(updateDoc(classified, { status: 'active' }));
  await db.doc(confirmedCasePath).update({ state: 'overturned' });
  await assertSucceeds(updateDoc(classified, { status: 'active' }));

  await assertFails(reportBatch(resident, doc(resident, 'incidents/forged-fabrication-transition'), 'restriction-case-resident', {
    ...taculing, status: 'pending', source: 'user_app', fabricationTransitionAt: serverTimestamp(),
  }).commit());
  await assertFails(reportBatch(resident, doc(resident, 'incidents/restriction-report'), 'restriction-case-resident', {
    ...taculing, status: 'pending', source: 'user_app',
  }).commit());
  await assertFails(setDoc(doc(localTanod, 'incidents/restriction-report'), { reportedBy: 'restriction-case-tanod', status: 'pending' }));
});

test('the standalone fabrication worker enforces scoped Tanod, admin, and resident requests', async () => {
  const officer = 'fabrication-request-officer';
  const other = 'fabrication-request-other';
  const owner = client(officer);
  const requester = client(other);
  const reportId = 'fabrication-worker-incident';
  const path = 'incident_fabrication_requests/' + reportId;
  const requestRef = doc(owner, path);
  const claimedAt = new Date();
  await Promise.all([
    ...[officer, other].map(uid => db.doc('admins/' + uid).set({ role: 'tanod', status: 'active', assignedBarangayPsgc: TACULING, schedule: allWeekDuty })),
    db.doc('incidents/' + reportId).set({
      ...taculing, ...classifyIncident(taculing), status: 'pending', reportedBy: 'fabrication-request-reporter',
      tanodAssignment: { uid: officer, name: 'Officer', claimedAt, barangayPsgc: TACULING },
    }),
  ]);
  const request = {
    requestedBy: officer, claimedAt, reason: 'Checked the evidence', latitude: taculing.lat, longitude: taculing.lng,
    state: 'pending', submittedAt: serverTimestamp(),
  };
  await assertFails(setDoc(doc(requester, path), { ...request, requestedBy: other }));
  await assertFails(setDoc(doc(client('fabrication-request-reporter'), path), request));
  await assertFails(setDoc(requestRef, { ...request, state: 'completed' }));
  await assertFails(setDoc(requestRef, { ...request, claimedAt: new Date(0) }));
  await assertFails(setDoc(requestRef, { ...request, latitude: 91 }));
  await db.doc('admins/' + officer).update({ schedule: null });
  await assertFails(setDoc(requestRef, request));
  await db.doc('admins/' + officer).update({ schedule: allWeekDuty });
  await assertSucceeds(setDoc(requestRef, { ...request, latitude: 0 }));
  await assertFails(getDocFromServer(doc(requester, path)));
  await assertFails(updateDoc(requestRef, { state: 'failed' }));
  await assertFails(setDoc(requestRef, request));

  const controller = new AbortController();
  const worker = watchFabricationRequests(db, controller.signal);
  async function waitForResult(state, ref = requestRef) {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const result = (await getDocFromServer(ref)).data();
      if (result?.state === state) return result;
      await pause(150);
    }
    assert.fail(`The classification request did not reach state ${state}`);
  }
  try {
    const rejected = await waitForResult('failed');
    assert.match(rejected.message, /within 50 meters/);
    assert.equal(rejected.latitude, undefined);
    assert.equal((await db.doc('incidents/' + reportId).get()).get('status'), 'pending');
    await assertSucceeds(setDoc(requestRef, request));
    const completed = await waitForResult('completed');
    assert.equal(completed.longitude, undefined);
    assert.equal((await db.doc('incidents/' + reportId).get()).get('status'), 'fabricated');
    assert.equal((await db.doc('incident_fabrication_cases/' + reportId).get()).get('state'), 'pending_confirmation');
    assert.equal((await db.doc('incident_reporting_restrictions/fabrication-request-reporter').get()).exists, false);
    await assertFails(setDoc(requestRef, request));

    const admin = 'fabrication-worker-admin';
    const foreignAdmin = 'fabrication-worker-foreign-admin';
    const resident = 'fabrication-request-reporter';
    await Promise.all([
      db.doc('admins/' + admin).set({ role: 'brgy_admin', status: 'active', assignedBarangayPsgc: TACULING }),
      db.doc('admins/' + foreignAdmin).set({ role: 'brgy_admin', status: 'active', assignedBarangayPsgc: ALIJIS }),
    ]);
    const actionRef = (uid, action) => doc(client(uid), 'incident_fabrication_actions', `${reportId}:${action}`);
    const actionData = (uid, action, decision = null) => ({
      reportId, action, decision, requestedBy: uid, reason: 'Reviewed the evidence', state: 'pending', submittedAt: serverTimestamp(),
    });
    const confirmRef = actionRef(admin, 'decide');
    const appealRef = actionRef(resident, 'submit_appeal');
    const resolveRef = actionRef(admin, 'resolve_appeal');
    await assertFails(setDoc(actionRef(officer, 'decide'), actionData(officer, 'decide', 'confirm')));
    await assertFails(setDoc(actionRef(foreignAdmin, 'decide'), actionData(foreignAdmin, 'decide', 'confirm')));
    await assertFails(setDoc(appealRef, actionData(resident, 'submit_appeal')));
    await assertFails(setDoc(confirmRef, { ...actionData(admin, 'decide', 'confirm'), state: 'completed' }));
    await assertFails(setDoc(confirmRef, actionData(foreignAdmin, 'decide', 'confirm')));
    await assertSucceeds(setDoc(confirmRef, actionData(admin, 'decide', 'confirm')));
    await waitForResult('completed', confirmRef);
    const restrictionRef = db.doc('incident_reporting_restrictions/' + resident);
    const caseRef = db.doc('incident_fabrication_cases/' + reportId);
    assert.equal((await caseRef.get()).get('state'), 'confirmed');
    assert.equal((await restrictionRef.collection('violations').doc(reportId).get()).get('penalty'), 'warning');
    assert.equal((await restrictionRef.collection('notifications').get()).size, 1);
    await assertFails(setDoc(confirmRef, actionData(admin, 'decide', 'confirm')));
    await assertFails(getDocFromServer(actionRef(resident, 'decide')));
    await assertFails(setDoc(actionRef(officer, 'submit_appeal'), actionData(officer, 'submit_appeal')));
    await assertFails(setDoc(resolveRef, actionData(admin, 'resolve_appeal', 'overturn')));
    await assertSucceeds(setDoc(appealRef, actionData(resident, 'submit_appeal')));
    await waitForResult('completed', appealRef);
    assert.equal((await caseRef.get()).get('appealStatus'), 'open');
    await assertSucceeds(setDoc(resolveRef, actionData(admin, 'resolve_appeal', 'overturn')));
    await waitForResult('completed', resolveRef);
    assert.equal((await caseRef.get()).get('state'), 'overturned');
    assert.equal((await restrictionRef.get()).get('confirmedViolationCount'), 0);
    assert.equal((await restrictionRef.collection('notifications').get()).size, 2);
  } finally {
    controller.abort();
    await worker;
  }
});

test('queued admin incident saves enforce barangay scope and complete only once', async t => {
  const uid = 'crime-save-banago';
  const otherUid = 'crime-save-other';
  const residentUid = 'crime-save-resident';
  const banagoPsgc = '064501003';
  const banago = { latitude: '10.706112', longitude: '122.950141' };
  await Promise.all([
    db.doc('admins/' + uid).set({ role: 'brgy_admin', status: 'active', assignedBarangayPsgc: banagoPsgc }),
    db.doc('admins/' + otherUid).set({ role: 'brgy_admin', status: 'active', assignedBarangayPsgc: ALIJIS }),
  ]);
  const owner = client(uid);
  const requests = 'admin_crime_save_requests';
  const startSave = (requestedBy, record, crimeId = null) => ({
    requestedBy, record, crimeId, state: 'pending', submittedAt: serverTimestamp(),
  });
  const record = { ...banago, crimeType: 'Theft', location: 'Banago', description: 'Test report', timestamp: '2025-01-01T12:00:00.000Z', status: 'active' };
  const create = doc(collection(owner, requests));
  const outside = doc(collection(owner, requests));
  await assertFails(setDoc(doc(client(residentUid), create.path), startSave(residentUid, record)));
  await assertFails(setDoc(create, startSave(otherUid, record)));
  await assertFails(setDoc(create, { ...startSave(uid, record), state: 'completed' }));
  await assertSucceeds(setDoc(create, startSave(uid, record)));
  await assertFails(updateDoc(create, { state: 'completed' }));
  await assertFails(getDocFromServer(doc(client(otherUid), create.path)));
  await assertSucceeds(setDoc(outside, startSave(uid, { ...record, latitude: alijis.lat, longitude: alijis.lng })));

  const unrelatedAction = db.doc('incident_fabrication_actions/crime-save:unsupported');
  t.after(() => unrelatedAction.delete());
  await unrelatedAction.set({ state: 'pending', action: 'unsupported', reportId: 'crime-save', requestedBy: uid });

  const controller = new AbortController();
  const ready = Promise.withResolvers();
  const worker = watchFabricationRequests(db, controller.signal, ready.resolve, { crimeSavesOnly: true });
  async function waitForResult(ref, state) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const result = (await getDocFromServer(ref)).data();
      if (result?.state === state) return result;
      await pause(150);
    }
    assert.fail(`The incident save did not reach state ${state}`);
  }
  try {
    await Promise.race([ready.promise, worker]);
    const { resultId } = await waitForResult(create, 'completed');
    const saved = db.collection('crimes').doc(resultId);
    assert.equal((await saved.get()).get('barangayPsgc'), banagoPsgc);
    assert.equal((await saved.get()).get('status'), 'active');
    assert.equal((await db.doc(create.path).get()).get('record'), undefined);
    assert.deepEqual(await writeCrime(db, uid, record, undefined, create.id), { id: resultId });
    await assert.rejects(writeCrime(db, uid, { ...record, description: 'Changed payload' }, undefined, create.id), { code: 'permission-denied' });
    assert.equal((await db.collection('crimes').where('barangayPsgc', '==', banagoPsgc).get()).size, 1);
    const rejected = await waitForResult(outside, 'failed');
    assert.match(rejected.message, /inside your assigned barangay/);
    assert.equal(rejected.record, undefined);

    const edit = doc(collection(owner, requests));
    const foreignEdit = doc(collection(client(otherUid), requests));
    await assertFails(setDoc(foreignEdit, startSave(otherUid, { description: 'Changed' }, resultId)));
    await assertSucceeds(setDoc(edit, startSave(uid, { description: 'Updated' }, resultId)));
    await waitForResult(edit, 'completed');
    assert.equal((await saved.get()).get('description'), 'Updated');
    assert.equal((await unrelatedAction.get()).get('state'), 'pending');
  } finally {
    controller.abort();
    await worker;
  }
});

test('tracking requires owner approval and revokes reads immediately', async () => {
  const ownerUid = 'tracking-owner';
  const viewerUid = 'tracking-viewer';
  const owner = client(ownerUid);
  const viewer = client(viewerUid);
  const stranger = client('tracking-stranger');
  const guest = env.unauthenticatedContext().firestore();
  const code = 'A3B9FX7K2D';
  const locationRef = db => doc(db, 'user_locations', code);
  const grant = (db, uid = viewerUid) => doc(db, 'user_locations', code, 'viewers', uid);
  const location = {
    shareCode: code, ownerUid, userName: 'Test resident', active: true, sharingVersion: 2,
    arrivalZone: { lat: 10.65, lng: 122.95 }, lat: 10.65, lng: 122.95, accuracyM: 12,
    batteryPercent: 86, connection: 'wifi', fixAt: serverTimestamp(), createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  };
  const request = { state: 'pending', viewerName: 'Test viewer', requestedAt: serverTimestamp() };

  await assertFails(setDoc(locationRef(viewer), location));
  await assertFails(setDoc(doc(owner, 'user_locations', 'SHORT'), { ...location, shareCode: 'SHORT' }));
  await assertSucceeds(setDoc(locationRef(owner), location));
  await assertFails(setDoc(locationRef(owner), { ...location, lat: 0 }));
  await assertFails(getDocFromServer(locationRef(guest)));
  await assertFails(getDocsFromServer(collection(viewer, 'user_locations')));
  await assertFails(getDocFromServer(locationRef(viewer)));
  assert.equal((await assertSucceeds(getDocFromServer(grant(viewer)))).exists(), false);
  await assertFails(setDoc(grant(owner, ownerUid), request));
  await assertFails(setDoc(grant(stranger), request));
  await assertFails(setDoc(grant(viewer), { ...request, state: 'approved' }));
  await assertSucceeds(setDoc(grant(viewer), request));
  await assertFails(getDocFromServer(grant(stranger)));
  await assertFails(getDocsFromServer(collection(viewer, 'user_locations', code, 'viewers')));
  const incoming = await assertSucceeds(getDocsFromServer(collection(owner, 'user_locations', code, 'viewers')));
  assert.equal(incoming.docs[0].id, viewerUid);
  await assertFails(getDocFromServer(locationRef(viewer)));
  await assertFails(updateDoc(grant(viewer), { state: 'approved' }));
  await assertSucceeds(updateDoc(grant(owner), { state: 'approved' }));
  const approved = await assertSucceeds(getDocFromServer(locationRef(viewer)));
  assert.equal(approved.get('lat'), 10.65);
  assert.equal(approved.get('batteryPercent'), 86);
  assert.equal(approved.get('arrivalZone.lat'), 10.65);
  await assertFails(getDocFromServer(locationRef(stranger)));
  await assertFails(updateDoc(locationRef(viewer), { lat: 0, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(locationRef(owner), { ownerUid: 'other-owner', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(locationRef(owner), { lat: 91, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(locationRef(owner), { batteryPercent: 101, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(locationRef(owner), { arrivalZone: null, updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(locationRef(viewer)));
  await assertSucceeds(updateDoc(locationRef(owner), { lat: null, lng: null, fixAt: null, accuracyM: null, updatedAt: serverTimestamp() }));
  assert.equal((await assertSucceeds(getDocFromServer(locationRef(viewer)))).get('lat'), null);
  await assertSucceeds(deleteDoc(grant(owner)));
  await assertFails(getDocFromServer(locationRef(viewer)));
  await assertSucceeds(setDoc(grant(viewer), request));
  await assertFails(getDocFromServer(locationRef(viewer)));
  await assertSucceeds(updateDoc(grant(owner), { state: 'approved' }));

  const lastHeartbeat = approved.get('updatedAt').toMillis();
  await db.doc(locationRef(owner).path).update({ updatedAt: new Date(lastHeartbeat - 180_000) });
  await assertFails(getDocFromServer(locationRef(viewer)));
  await assertSucceeds(getDocFromServer(grant(viewer)));
  await assertSucceeds(setDoc(grant(stranger, 'tracking-stranger'), request));
  await assertSucceeds(updateDoc(grant(owner, 'tracking-stranger'), { state: 'approved' }));
  await assertFails(getDocFromServer(locationRef(stranger)));
  await assertSucceeds(updateDoc(locationRef(owner), { updatedAt: serverTimestamp() }));
  await assertSucceeds(getDocFromServer(locationRef(viewer)));
  await assertSucceeds(getDocFromServer(locationRef(stranger)));

  await db.doc(locationRef(owner).path).update({ updatedAt: new Date(0) });
  await assertFails(updateDoc(locationRef(owner), { updatedAt: serverTimestamp() }));
  await assertFails(getDocFromServer(grant(viewer)));
  await assertSucceeds(deleteDoc(locationRef(owner)));
  await assertFails(getDocFromServer(locationRef(viewer)));
  await assertSucceeds(setDoc(locationRef(owner), location));
  await assertFails(getDocFromServer(locationRef(viewer)));
  await assertSucceeds(deleteDoc(grant(viewer)));
});

test('mobile push registrations stay private and alerts reach only the matching role', async () => {
  const resident = client('push-resident');
  const tanod = client('push-tanod');
  await db.doc('admins/push-tanod').set({ role: 'tanod', status: 'active', assignedBarangayPsgc: TACULING });
  await db.doc('admins/inactive-push-tanod').set({ role: 'tanod', status: 'inactive', assignedBarangayPsgc: TACULING });
  await db.doc('admins/other-push-tanod').set({ role: 'tanod', status: 'active', assignedBarangayPsgc: ALIJIS });
  const userToken = 'ExpoPushToken[demo_user_token]';
  const tanodToken = 'ExponentPushToken[demo_tanod_token]';
  const tokenRef = (device, token) => doc(device, 'mobile_push_devices', token);
  const registration = (uid, role, token) => ({ uid, role, token, platform: 'android', updatedAt: serverTimestamp() });
  await assertFails(setDoc(tokenRef(resident, userToken), registration('push-resident', 'tanod', userToken)));
  await assertFails(setDoc(tokenRef(resident, tanodToken), registration('push-tanod', 'user', tanodToken)));
  await assertSucceeds(setDoc(tokenRef(resident, userToken), registration('push-resident', 'user', userToken)));
  await assertSucceeds(setDoc(tokenRef(tanod, tanodToken), registration('push-tanod', 'tanod', tanodToken)));
  await assertFails(getDocFromServer(tokenRef(resident, tanodToken)));
  await assertFails(getDocsFromServer(collection(resident, 'mobile_push_devices')));
  const inactiveToken = 'ExpoPushToken[demo_inactive_tanod]';
  await db.doc('mobile_push_devices/' + inactiveToken).set({ token: inactiveToken, uid: 'inactive-push-tanod', role: 'tanod' });
  const otherToken = 'ExpoPushToken[demo_other_tanod]';
  await db.doc('mobile_push_devices/' + otherToken).set({ token: otherToken, uid: 'other-push-tanod', role: 'tanod' });

  const controller = new AbortController();
  const sent = [];
  let ready;
  const watching = new Promise(resolve => { ready = resolve; });
  const worker = watchMobilePush(db, controller.signal, {
    onReady: ready,
    transport: async (url, options) => {
      assert.match(url, /\/push\/send$/);
      const messages = JSON.parse(options.body);
      sent.push(...messages);
      return { ok: true, json: async () => ({ data: messages.map(() => ({ status: 'ok' })) }) };
    },
  });
  try {
    await Promise.race([watching, worker]);
    await db.doc('incidents/push-arriving').set({ status: 'pending' });
    await db.doc('incidents/push-arriving').update({ boundaryStatus: 'verified', barangayPsgc: TACULING });
    await db.doc('crimes/push-published').set({ status: 'active' });
    for (let attempt = 0; sent.length < 2 && attempt < 40; attempt++) await pause(100);
    assert.deepEqual(sent.map(message => [message.to, message.channelId, message.data.kind]).sort(), [
      [tanodToken, 'incident-alerts', 'incident-report'], [userToken, 'crime-alerts', 'safety-alert'],
    ].sort());
    assert.ok(sent.every(message => message.title && message.body && message.priority === 'high'));
  } finally {
    controller.abort();
    await worker;
  }
});

test('Tanod reads, attachments and status changes follow the current assigned barangay', async () => {
  const uid = 'scope-tanod';
  const tanod = client(uid);
  const resident = client('scope-resident');
  const profile = db.doc('admins/' + uid);
  const inside = 'incidents/tanod-scope-inside';
  const outside = 'incidents/tanod-scope-outside';
  const unverified = 'incidents/tanod-scope-unverified';
  const insidePhoto = 'incident_photos/tanod-scope-inside';
  const outsidePhoto = 'incident_photos/tanod-scope-outside';
  const update = reviewFields(uid, 'Officer');

  await Promise.all([
    profile.set({ role: 'tanod', status: 'active', assignedBarangayPsgc: TACULING, schedule: 'Legacy duty schedule' }),
    db.doc('admins/unassigned-tanod').set({ role: 'tanod', status: 'active' }),
    db.doc(inside).set({ ...taculing, ...classifyIncident(taculing), status: 'pending' }),
    db.doc(outside).set({ ...alijis, ...classifyIncident(alijis), status: 'pending' }),
    db.doc(unverified).set({ ...taculing, barangayPsgc: TACULING, boundaryStatus: 'invalid_coordinates', status: 'pending' }),
    db.doc(insidePhoto).set({ incidentId: inside.split('/').at(-1) }),
    db.doc(outsidePhoto).set({ incidentId: outside.split('/').at(-1) }),
    db.doc('tanod_notifications/tanod-scope-outside').set({ incidentId: outside.split('/').at(-1) }),
  ]);

  await assertFails(getDocsFromServer(collection(tanod, 'incidents')));
  await assertFails(getDocsFromServer(scoped(tanod, 'incidents', ALIJIS)));
  const reports = await assertSucceeds(getDocsFromServer(scoped(tanod, 'incidents', TACULING)));
  assert.ok(reports.docs.some(report => report.ref.path === inside));
  await assertSucceeds(getDocFromServer(doc(tanod, inside)));
  await assertFails(getDocFromServer(doc(tanod, outside)));
  await assertFails(getDocFromServer(doc(tanod, unverified)));
  await assertFails(getDocFromServer(doc(client('unassigned-tanod'), inside)));
  await assertSucceeds(getDocFromServer(doc(tanod, insidePhoto)));
  await assertFails(getDocFromServer(doc(tanod, outsidePhoto)));
  await assertFails(getDocFromServer(doc(tanod, 'tanod_notifications/tanod-scope-outside')));
  await assertSucceeds(getDocFromServer(doc(resident, outside)));
  await assertFails(updateDoc(doc(tanod, outside), update));
  await assertFails(updateDoc(doc(tanod, unverified), update));
  await assertFails(updateDoc(doc(tanod, inside), { ...update, barangayPsgc: ALIJIS }));
  await assertFails(updateDoc(doc(tanod, inside), update));
  await assertFails(updateDoc(doc(tanod, inside), claimFields(uid, 'Officer', TACULING)));
  await assertFails(updateDoc(doc(tanod, 'admins/' + uid), { schedule: allWeekDuty }));
  const pht = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const day = pht.getUTCDay();
  await profile.update({ schedule: { ...allWeekDuty, dutyDays: [weekdays[(day + 2) % 7]] } });
  await assertFails(updateDoc(doc(tanod, inside), claimFields(uid, 'Officer', TACULING)));
  const overnight = pht.getUTCHours() < 21
    ? { dutyDays: [weekdays[(day + 6) % 7]], allDay: false, startTime: '23:00', endTime: '22:00' }
    : { dutyDays: [weekdays[day]], allDay: false, startTime: '20:00', endTime: '06:00' };
  await profile.update({ schedule: overnight });
  await assertSucceeds(updateDoc(doc(tanod, inside), claimFields(uid, 'Officer', TACULING)));
  await profile.update({ schedule: null });
  await assertFails(updateDoc(doc(tanod, inside), update));
  await assertFails(updateDoc(doc(tanod, inside), { tanodAssignment: null, updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(tanod, 'incidents/tanod-preverified'), { reportedBy: uid, status: 'verify' }));
  await assertSucceeds(setDoc(doc(tanod, 'incidents/tanod-created'), { reportedBy: uid, status: 'pending' }));
  await profile.update({ schedule: { ...allWeekDuty, dutyDays: [weekdays[day], weekdays[(day + 1) % 7]] } });
  await assertSucceeds(updateDoc(doc(tanod, inside), update));
  await assertFails(updateDoc(doc(tanod, 'admins/' + uid), { assignedBarangayPsgc: ALIJIS }));

  await profile.update({ assignedBarangayPsgc: ALIJIS });
  await assertFails(getDocFromServer(doc(tanod, inside)));
  await assertFails(getDocsFromServer(scoped(tanod, 'incidents', TACULING)));
  await assertSucceeds(getDocFromServer(doc(tanod, outside)));
  await assertSucceeds(updateDoc(doc(tanod, outside), claimFields(uid, 'Officer', ALIJIS)));
  await assertSucceeds(updateDoc(doc(tanod, outside), update));
});

test('Tanod claims are exclusive and live, with secure release and authorized backup takeover', async () => {
  const first = 'claim-first';
  const second = 'claim-second';
  const peer = 'claim-peer';
  const foreign = 'claim-foreign';
  const inactive = 'claim-inactive';
  const resident = client('claim-reporter');
  const officer = uid => doc(client(uid), 'incidents/tanod-claim-race');
  const backup = (ref, uid) => updateDoc(ref, { 'tanodAssignment.backupUid': uid, updatedAt: serverTimestamp() });
  const release = ref => updateDoc(ref, { tanodAssignment: null, updatedAt: serverTimestamp() });
  const profile = (name, assignedBarangayPsgc = TACULING, status = 'active') =>
    ({ name, role: 'tanod', assignedBarangayPsgc, status, schedule: allWeekDuty });
  const profiles = { [first]: profile('First'), [second]: profile('Second'), [peer]: profile('Peer'),
    [foreign]: profile('Foreign', ALIJIS), [inactive]: profile('Inactive', TACULING, 'inactive') };
  await Promise.all([
    ...Object.entries(profiles).map(([uid, data]) => db.doc('admins/' + uid).set(data)),
    db.doc('admins/claim-supervisor').set({ role: 'brgy_admin', status: 'active', assignedBarangayPsgc: TACULING }),
    db.doc('admins/claim-foreign-supervisor').set({ role: 'brgy_admin', status: 'active', assignedBarangayPsgc: ALIJIS }),
  ]);
  const path = officer(first).path;
  await db.doc(path).set({ ...taculing, ...classifyIncident(taculing), status: 'pending', reportedBy: 'claim-reporter' });

  await assertFails(reportBatch(resident, doc(resident, 'incidents/forged-lock'), 'claim-reporter',
    { status: 'pending', ...claimFields(first, 'First', TACULING) }).commit());
  await assertFails(reportBatch(resident, doc(resident, 'incidents/forged-review'), 'claim-reporter',
    reviewFields(first, 'First')).commit());
  await assertFails(updateDoc(doc(resident, path), reviewFields(first, 'First')));
  await assertFails(updateDoc(officer(first), reviewFields(first, 'First')));
  await assertFails(updateDoc(officer(foreign), claimFields(foreign, 'Foreign', TACULING)));
  await assertFails(updateDoc(officer(first), claimFields(second, 'Second', TACULING)));
  await assertFails(updateDoc(officer(first), claimFields(first, 'Forged name', TACULING)));
  await assertFails(updateDoc(officer(first), { ...claimFields(first, 'First', TACULING), status: 'verify' }));

  let unsubscribe;
  let observedAssignment;
  const peerSawClaim = new Promise((resolve, reject) => {
    unsubscribe = onSnapshot(officer(peer), snapshot => {
      if (snapshot.metadata.fromCache) return;
      observedAssignment = snapshot.data()?.tanodAssignment;
      if (observedAssignment?.uid) resolve(observedAssignment);
    }, reject);
  });
  const race = [first, second].map(uid => {
    const ref = officer(uid);
    return runTransaction(ref.firestore, async tx => {
      const record = (await tx.get(ref)).data();
      if (record.tanodAssignment) throw new Error('Already claimed');
      tx.update(ref, claimFields(uid, profiles[uid].name, TACULING));
      return uid;
    });
  });
  let winner;
  try {
    const results = await Promise.allSettled(race);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    winner = results.find(result => result.status === 'fulfilled').value;
    await peerSawClaim;
    assert.equal(observedAssignment.uid, winner);
    assert.equal(observedAssignment.name, profiles[winner].name);
  } finally {
    unsubscribe();
  }
  const other = winner === first ? second : first;
  const owner = officer(winner);
  const designated = officer(other);
  await assertFails(updateDoc(designated, claimFields(other, profiles[other].name, TACULING)));
  await assertFails(release(designated));
  await assertFails(updateDoc(designated, reviewFields(other, profiles[other].name)));
  await assertFails(backup(owner, foreign));
  await assertFails(backup(owner, inactive));
  await assertFails(backup(owner, winner));

  await assertSucceeds(release(owner));
  await assertFails(updateDoc(owner, reviewFields(winner, profiles[winner].name)));
  await assertSucceeds(updateDoc(designated, claimFields(other, profiles[other].name, TACULING)));
  await assertSucceeds(backup(designated, winner));
  await assertFails(updateDoc(owner, reviewFields(winner, profiles[winner].name)));
  await assertSucceeds(backup(designated, null));
  await assertFails(updateDoc(owner, claimFields(winner, profiles[winner].name, TACULING)));
  await assertFails(release(officer('claim-foreign-supervisor')));
  await assertSucceeds(release(officer('claim-supervisor')));
  await assertSucceeds(updateDoc(designated, claimFields(other, profiles[other].name, TACULING)));
  await assertSucceeds(backup(designated, winner));

  await db.doc('admins/' + winner).update({ schedule: null });
  await assertFails(updateDoc(owner, claimFields(winner, profiles[winner].name, TACULING)));
  await db.doc('admins/' + winner).update({ schedule: allWeekDuty });
  await assertSucceeds(updateDoc(owner, claimFields(winner, profiles[winner].name, TACULING)));
  await assertFails(updateDoc(designated, reviewFields(other, profiles[other].name)));
  await assertFails(updateDoc(officer('super'), { status: 'verified' }));
  const decision = reviewFields(winner, profiles[winner].name, 'fabricated');
  await assertFails(updateDoc(owner, { ...decision, statusReason: '   ' }));
  await assertFails(updateDoc(owner, { ...decision, statusReason: 'No incident occurred at the reported location.' }));
  await assertSucceeds(updateDoc(owner, {
    ...reviewFields(winner, profiles[winner].name, 'duplicated'), statusReason: 'An earlier report covers the same incident.',
  }));
  const saved = (await getDocFromServer(owner)).data();
  assert.equal(saved.status, 'duplicated');
  assert.equal(saved.tanodAssignment.uid, winner);
  assert.equal(saved.tanodAssignment.backupUid, null);
  await assertFails(release(owner));
  await assertFails(updateDoc(owner, reviewFields(winner, profiles[winner].name)));
  await assertSucceeds(updateDoc(officer('claim-supervisor'), { status: 'archived' }));
});
