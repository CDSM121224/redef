const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: pause } = require('node:timers/promises');
const { initializeApp, deleteApp } = require('firebase/app');
const { connectAuthEmulator, getAuth, signInWithEmailAndPassword, signOut } = require('firebase/auth');
const { connectFirestoreEmulator, getFirestore, getDocFromServer, getDocsFromServer, doc, collection, query, where } = require('firebase/firestore');
const { connectFunctionsEmulator, getFunctions, httpsCallable } = require('firebase/functions');
const { initializeApp: adminApp, deleteApp: deleteAdminApp } = require('firebase-admin/app');
const { getAuth: adminAuth } = require('firebase-admin/auth');
const { getFirestore: adminFirestore } = require('firebase-admin/firestore');
const { connectStorageEmulator, getStorage, getMetadata, ref, uploadString } = require('firebase/storage');
const { assertFails } = require('@firebase/rules-unit-testing');
const { reportBatch } = require('./report-submission');

test('Firebase login, assignment, report trigger and reassignment enforce the live PSGC', { timeout: 180000 }, async () => {
  const projectId = process.env.GCLOUD_PROJECT;
  const firestoreEndpoint = process.env.FIRESTORE_EMULATOR_HOST;
  const authEndpoint = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (!projectId?.startsWith('demo-') || !firestoreEndpoint || !authEndpoint) {
    throw new Error('Start the Auth, Firestore and Functions emulators with a demo project.');
  }

  const app = adminApp({ projectId }, 'flow-admin');
  const db = adminFirestore(app);
  const [host, port] = firestoreEndpoint.split(':');
  const clients = new Map();
  let restServer;

  async function signIn(name, email, password) {
    let client = clients.get(name);
    if (!client) {
      const app = initializeApp({ projectId, apiKey: 'demo-key', storageBucket: projectId + '.appspot.com' }, name);
      const auth = getAuth(app);
      connectAuthEmulator(auth, 'http://' + authEndpoint, { disableWarnings: true });
      const db = getFirestore(app);
      connectFirestoreEmulator(db, host, Number(port));
      const functions = getFunctions(app);
      connectFunctionsEmulator(functions, '127.0.0.1', 5001);
      const storage = getStorage(app);
      connectStorageEmulator(storage, '127.0.0.1', 9199);
      client = { app, auth, db, functions, storage };
      clients.set(name, client);
    }
    await signInWithEmailAndPassword(client.auth, email, password);
    return client;
  }

  const TACULING = '064501057';
  const ALIJIS = '064501002';
  const adminPassword = 'Demo-password-2026';
  const superEmail = 'boundary-super@example.test';
  const barangayEmail = 'boundary-brgy@example.test';
  const reporterEmail = 'boundary-reporter@example.test';
  const scoped = client => query(collection(client.db, 'incidents'),
    where('barangayPsgc', '==', TACULING), where('boundaryStatus', '==', 'verified'));

  try {
    const [superUser, reporterUser] = await Promise.all([
      adminAuth(app).createUser({ email: superEmail, password: adminPassword }),
      adminAuth(app).createUser({ email: reporterEmail, password: adminPassword }),
    ]);
    await db.doc('admins/' + superUser.uid).set({ role: 'super_admin', status: 'active', email: superEmail });
    const superPortal = await signIn('super', superEmail, adminPassword);
    const featureCollection = (await httpsCallable(superPortal.functions, 'getBarangayBoundaries')()).data;
    assert.equal(featureCollection.features.length, 61);

    const create = httpsCallable(superPortal.functions, 'createBarangayAdministrator');
    const created = (await create({ fullName: 'Demo Barangay Admin', email: barangayEmail,
      password: adminPassword, psgc: TACULING, status: 'active' })).data;
    assert.equal(created.assignedBarangayPsgc, TACULING);
    const barangayPortal = await signIn('barangay', barangayEmail, adminPassword);
    const reporter = await signIn('reporter', reporterEmail, adminPassword);

    const report = doc(reporter.db, 'incidents/auto-boundary');
    await reportBatch(reporter.db, report, reporterUser.uid, { lat: 10.65, lng: 122.95, brgy: 'Alijis', status: 'pending' }).commit();
    let classified;
    for (let attempt = 0; attempt < 160; attempt++) {
      const snapshot = await db.doc('incidents/auto-boundary').get();
      classified = snapshot.data();
      if (classified?.boundaryStatus === 'verified') break;
      await pause(500);
    }

    assert.equal(classified?.boundaryStatus, 'verified', 'The report trigger should verify the GPS location.');

    const before = await getDocFromServer(doc(barangayPortal.db, report.path));
    assert.equal(before.data().barangayPsgc, TACULING);
    assert.equal((await getDocsFromServer(scoped(barangayPortal))).size, 1);

    const attachmentPath = 'incidents/auto-boundary/proof.txt';
    await uploadString(ref(reporter.storage, attachmentPath), 'demo attachment');
    assert.equal((await getMetadata(ref(barangayPortal.storage, attachmentPath))).name, 'proof.txt');

    const tanodEmail = 'boundary-tanod@example.test';
    const tanodAuthUser = await adminAuth(app).createUser({ email: tanodEmail, password: adminPassword });
    const tanodProfile = db.doc('admins/' + tanodAuthUser.uid);
    await tanodProfile.set({ role: 'tanod', status: 'active', assignedBarangayPsgc: TACULING });
    const tanodPortal = await signIn('tanod', tanodEmail, adminPassword);
    assert.equal((await getMetadata(ref(tanodPortal.storage, attachmentPath))).name, 'proof.txt');
    await tanodProfile.update({ assignedBarangayPsgc: ALIJIS });
    await assert.rejects(getMetadata(ref(tanodPortal.storage, attachmentPath)), { code: 'storage/unauthorized' });

    const databaseModule = require.resolve('../../isroute-adminweb/backend/src/config/database');
    require.cache[databaseModule] = {
      id: databaseModule, filename: databaseModule, loaded: true,
      exports: { db, admin: { auth: () => adminAuth(app) } },
    };
    const express = require('../../isroute-adminweb/backend/node_modules/express');
    const routes = express();
    routes.use(express.json());
    routes.use('/incidents', require('../../isroute-adminweb/backend/src/routes/incidents'));
    routes.use('/crimes', require('../../isroute-adminweb/backend/src/routes/crimes'));
    restServer = routes.listen(0, '127.0.0.1');
    await once(restServer, 'listening');
    const base = 'http://127.0.0.1:' + restServer.address().port;
    const firebaseToken = await barangayPortal.auth.currentUser.getIdToken();
    process.env.JWT_SECRET = 'emulator-only-signing-key';
    const jwt = require('../../isroute-adminweb/backend/node_modules/jsonwebtoken');
    const legacyToken = jwt.sign({ id: created.uid, role: 'brgy_admin' }, process.env.JWT_SECRET);

    const callRest = (path, token) => fetch(base + path, { headers: { Authorization: 'Bearer ' + token } });
    assert.equal((await callRest('/incidents/auto-boundary', firebaseToken)).status, 200);
    assert.equal((await (await callRest('/incidents/stats/summary', firebaseToken)).json()).total, 1);
    await httpsCallable(barangayPortal.functions, 'saveBoundaryCrime')({
      record: { latitude: 10.65, longitude: 122.95, timestamp: '2026-01-01', crimeType: 'Theft' },
    });
    assert.equal((await (await callRest('/crimes/statistics', legacyToken)).json()).activeCrimes, 1);

    const assign = httpsCallable(superPortal.functions, 'assignBarangayAdministrator');
    await assign({ uid: created.uid, psgc: ALIJIS, expectedAssignedUid: null, expectedPreviousPsgc: TACULING });
    await assertFails(getDocFromServer(doc(barangayPortal.db, report.path)));
    await assertFails(getDocsFromServer(scoped(barangayPortal)));
    await assert.rejects(getMetadata(ref(barangayPortal.storage, attachmentPath)), { code: 'storage/unauthorized' });
    assert.equal((await callRest('/incidents/auto-boundary', firebaseToken)).status, 404);
    assert.equal((await (await callRest('/incidents/stats/summary', firebaseToken)).json()).total, 0);
    assert.equal((await (await callRest('/crimes/statistics', legacyToken)).json()).activeCrimes, 0);
    await signOut(barangayPortal.auth);
    const afterSignIn = await signIn('barangay', barangayEmail, adminPassword);
    await assertFails(getDocFromServer(doc(afterSignIn.db, report.path)));
    const profile = await getDocFromServer(doc(afterSignIn.db, 'admins/' + created.uid));
    assert.equal(profile.data().assignedBarangayPsgc, ALIJIS);
    assert.ok((await getDocFromServer(doc(superPortal.db, report.path))).exists());
  } finally {
    if (restServer) await new Promise((resolve, reject) => restServer.close(error => error ? reject(error) : resolve()));
    await Promise.all([...clients.values()].map(client => deleteApp(client.app)));
    await deleteAdminApp(app);
  }
});
