const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing');
const appSdk = require('firebase/app');
const authSdk = require('firebase/auth');
const firestore = require('firebase/firestore');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');

const front = path.join(__dirname, '../../isroute-adminweb/frontend');
const babel = require(path.join(front, 'node_modules/@babel/core'));
const plugin = require.resolve('@babel/plugin-transform-modules-commonjs', { paths: [front] });

function load(pathFromSource, mocks) {
  const source = fs.readFileSync(path.join(front, 'src', pathFromSource), 'utf8');
  const { code } = babel.transformSync(source, { configFile: false, babelrc: false, plugins: [plugin] });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code)(module, module.exports, id => {
    if (!Object.hasOwn(mocks, id)) throw Error('Unexpected import: ' + id);
    return mocks[id];
  });
  return module.exports;
}

test('Firebase Authentication provisions accounts and Firestore enforces audited assignments without Functions', { timeout: 90000 }, async () => {
  const projectId = process.env.GCLOUD_PROJECT;
  const authEndpoint = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const firestoreEndpoint = process.env.FIRESTORE_EMULATOR_HOST;
  if (!projectId?.startsWith('demo-') || !authEndpoint || !firestoreEndpoint) {
    throw new Error('Use a demo project with the local Auth and Firestore emulators.');
  }

  const env = await initializeTestEnvironment({
    projectId,
    firestore: {
      rules: fs.readFileSync(process.env.ISROUTE_ACCOUNT_RULES || path.join(__dirname, '../../firestore.rules'), 'utf8'),
    },
  });
  const app = initializeApp({ projectId }, 'account-auth-test');
  const config = { projectId, apiKey: 'demo-key' };
  const connections = [];
  function bootAuth(clientApp, options) {
    const auth = authSdk.initializeAuth(clientApp, { persistence: authSdk.inMemoryPersistence, ...options });
    authSdk.connectAuthEmulator(auth, 'http://' + authEndpoint, { disableWarnings: true });
    return auth;
  }
  function connect(name) {
    const client = appSdk.initializeApp(config, name);
    connections.push(client);
    const [host, port] = firestoreEndpoint.split(':');
    const db = firestore.getFirestore(client);
    firestore.connectFirestoreEmulator(db, host, Number(port));
    return { client, db, auth: bootAuth(client) };
  }

  const password = 'Demo-account-password';
  const superEmail = 'super-account@example.test';
  const firstEmail = 'first-account@example.test';
  const secondEmail = 'second-account@example.test';
  const rollbackEmail = 'rollback-account@example.test';
  const alijis = '064501002';
  const taculing = '064501057';
  const { doc, getDocFromServer, getDocsFromServer, collection, query, where, updateDoc, setDoc, serverTimestamp } = firestore;
  try {
    await env.clearFirestore();
    const superUser = await getAuth(app).createUser({ email: superEmail, password });
    await env.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), 'admins', superUser.uid), { role: 'super_admin', status: 'active' });
    });
    const operator = connect('operator');
    await authSdk.signInWithEmailAndPassword(operator.auth, superEmail, password);
    const roles = load('utils/roles.js', {});
    const barangays = load('data/barangays.js', { './barangays.json': require(path.join(front, 'src/data/barangays.json')) });
    const assignments = load('services/barangayAssignments.js', {
      'firebase/firestore': firestore, '../data/barangays': barangays, '../utils/roles': roles,
    });
    const scheduleTime = load('utils/scheduleTime.js', {});
    const tanodSchedule = load('utils/tanodSchedule.js', { './scheduleTime': scheduleTime });
    const apiFor = session => load('services/apiService.js', {
      './firebaseConfig': { default: session.client, __esModule: true, ...session, firebaseConfig: config },
      'firebase/firestore': firestore, 'firebase/app': appSdk, 'firebase/auth': { ...authSdk, initializeAuth: bootAuth },
      'firebase/functions': { getFunctions: () => ({}), httpsCallable: () => { throw Error('No Cloud Functions available'); } },
      '../utils/roles': roles, './barangayAssignments': assignments,
      '../utils/tanodSchedule': tanodSchedule,
      './fabricationActions': {}, './crimeSave': {}, './activityLogger': {},
    }).apiService;
    const apiService = apiFor(operator);

    const first = await apiService.createBrgyAdmin({ fullName: 'First Administrator', email: firstEmail, password, psgc: alijis });
    const second = await apiService.createBrgyAdmin({ fullName: 'Second Administrator', email: secondEmail, password, psgc: taculing });
    assert.equal(operator.auth.currentUser.uid, superUser.uid);
    assert.equal(first.assignedBarangayPsgc, alijis);
    const firstClient = connect('first');
    await authSdk.signInWithEmailAndPassword(firstClient.auth, firstEmail, password);
    const firstRef = doc(firstClient.db, 'admins', first.uid);
    assert.equal((await getDocFromServer(firstRef)).data().assignedBarangayPsgc, alijis);
    await assertFails(updateDoc(firstRef, { assignedBarangayPsgc: taculing }));
    await assertFails(setDoc(doc(firstClient.db, 'activity_logs', 'forged'), {
      action: 'ASSIGN_BARANGAY_BOUNDARY', userId: first.uid, timestamp: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(operator.db, 'admins', first.uid), { assignedBarangayPsgc: taculing }));

    await assert.rejects(apiService.createBrgyAdmin({ fullName: 'Conflicting account', email: rollbackEmail, password, psgc: alijis }), /refresh/i);
    await assert.rejects(getAuth(app).getUserByEmail(rollbackEmail), { code: 'auth/user-not-found' });

    const secondClient = connect('second');
    await authSdk.signInWithEmailAndPassword(secondClient.auth, secondEmail, password);
    const firstApi = apiFor(firstClient);
    const secondApi = apiFor(secondClient);
    const firstTanod = await firstApi.createTanodAccount({
      fullName: 'Alijis Tanod', email: 'alijis-tanod@example.test', password,
    });
    const secondTanod = await secondApi.createTanodAccount({
      fullName: 'Taculing Tanod', email: 'taculing-tanod@example.test', password,
    });
    assert.equal(firstClient.auth.currentUser.uid, first.uid);
    const scopedTanods = await firstApi.getTanodAccounts();
    assert.deepEqual(scopedTanods.map(account => account.uid), [firstTanod.uid]);
    assert.equal(scopedTanods[0].assignedBarangayPsgc, alijis);
    assert.equal(scopedTanods[0].schedule, null);

    const legacySchedule = 'Mon–Fri, 6:00 PM–10:00 PM';
    await env.withSecurityRulesDisabled(context => updateDoc(doc(context.firestore(), 'admins', firstTanod.uid), {
      schedule: legacySchedule,
    }));
    assert.equal((await firstApi.getTanodAccounts())[0].schedule, legacySchedule);

    const schedule = { dutyDays: ['Monday', 'Sunday'], allDay: false, startTime: '22:00', endTime: '06:00' };
    await firstApi.setTanodSchedule(firstTanod.uid, { ...schedule, dutyDays: ['Sunday', 'Monday'] });
    const savedSchedule = (await firstApi.getTanodAccounts())[0].schedule;
    assert.deepEqual(savedSchedule, schedule);
    assert.equal(tanodSchedule.formatTanodSchedule(savedSchedule), 'Mon, Sun · 10:00 PM – 6:00 AM (next day)');
    assert.equal(tanodSchedule.isTanodOnDuty(savedSchedule, Date.parse('2026-11-22T21:59:59Z')), true);
    assert.equal(tanodSchedule.isTanodOnDuty(savedSchedule, Date.parse('2026-11-22T22:00:00Z')), false);
    assert.equal(tanodSchedule.isTanodOnDuty(legacySchedule), false);
    const equalTimes = { ...schedule, endTime: '22:00' };
    await assert.rejects(firstApi.setTanodSchedule(firstTanod.uid, equalTimes), /start and end times must differ/i);
    await assert.rejects(firstApi.setTanodSchedule(secondTanod.uid, schedule), { code: 'permission-denied' });
    for (const invalidSchedule of [legacySchedule, equalTimes, { ...schedule, dutyDays: [] }, { ...schedule, startTime: '22:30' }]) {
      await assertFails(updateDoc(doc(firstClient.db, 'admins', firstTanod.uid), {
        schedule: invalidSchedule, updatedAt: serverTimestamp(),
      }));
    }
    await assertFails(updateDoc(doc(secondClient.db, 'admins', firstTanod.uid), {
      schedule, updatedAt: serverTimestamp(),
    }));
    const allDay = { dutyDays: ['Tuesday'], allDay: true, startTime: null, endTime: null };
    await apiService.setTanodSchedule(firstTanod.uid, allDay);
    assert.deepEqual((await firstApi.getTanodAccounts())[0].schedule, allDay);
    await firstApi.setTanodSchedule(firstTanod.uid, null);
    assert.equal((await firstApi.getTanodAccounts())[0].schedule, null);
    await assertFails(getDocsFromServer(collection(firstClient.db, 'admins')));
    await assertFails(getDocFromServer(doc(firstClient.db, 'admins', secondTanod.uid)));
    await assertFails(updateDoc(doc(firstClient.db, 'admins', firstTanod.uid), { assignedBarangayPsgc: taculing }));
    await assertFails(updateDoc(doc(firstClient.db, 'admins', firstTanod.uid), { role: 'brgy_admin' }));
    await assertFails(updateDoc(doc(firstClient.db, 'admins', secondTanod.uid), {
      isActive: false, status: 'inactive', updatedAt: serverTimestamp(),
    }));
    await assert.rejects(firstApi.resetTanodPassword(secondTanod.uid), { code: 'permission-denied' });
    await firstApi.setTanodAccountStatus(firstTanod.uid, false);
    assert.equal((await firstApi.getTanodAccounts())[0].isActive, false);
    await firstApi.resetTanodPassword(firstTanod.uid);

    await firstApi.setTanodAccountStatus(firstTanod.uid, true);
    await firstApi.setTanodSchedule(firstTanod.uid, allDay);
    const tanodSession = connect('tanod-officer');
    await authSdk.signInWithEmailAndPassword(tanodSession.auth, firstTanod.email, password);
    const archiveWrite = { status: 'archived', isActive: false, updatedAt: serverTimestamp() };
    await assertFails(updateDoc(doc(secondClient.db, 'admins', firstTanod.uid), archiveWrite));
    await assertFails(updateDoc(doc(tanodSession.db, 'admins', firstTanod.uid), archiveWrite));
    await assertFails(updateDoc(doc(firstClient.db, 'admins', firstTanod.uid), { ...archiveWrite, isActive: true }));
    assert.deepEqual(await firstApi.setTanodArchived(firstTanod.uid, true), { previousStatus: 'active', status: 'archived' });
    assert.equal(await firstApi.setTanodArchived(firstTanod.uid, true), null);
    const [archived] = await firstApi.getTanodAccounts();
    assert.equal(archived.status, 'archived');
    assert.equal(archived.isActive, false);
    assert.deepEqual(archived.schedule, allDay);
    await assertFails(setDoc(doc(tanodSession.db, 'incidents', 'from-archived'), { reportedBy: firstTanod.uid, status: 'pending' }));
    await assert.rejects(firstApi.resetTanodPassword(firstTanod.uid), /restore/i);
    const activateWrite = { status: 'active', isActive: true, updatedAt: serverTimestamp() };
    await assertFails(updateDoc(doc(firstClient.db, 'admins', firstTanod.uid), activateWrite));
    await assertFails(updateDoc(doc(operator.db, 'admins', firstTanod.uid), activateWrite));
    assert.deepEqual(await firstApi.setTanodArchived(firstTanod.uid, false), { previousStatus: 'archived', status: 'inactive' });
    const [restored] = await firstApi.getTanodAccounts();
    assert.equal(restored.status, 'inactive');
    assert.equal(restored.isActive, false);
    assert.deepEqual(restored.schedule, allDay);

    const legacyTanod = await apiService.createTanodAccount({
      fullName: 'Legacy Tanod', email: 'legacy-tanod@example.test', password,
    });
    assert.equal((await firstApi.getTanodAccounts()).length, 1);
    await apiService.setTanodBarangay(legacyTanod.uid, alijis);
    assert.deepEqual(new Set((await firstApi.getTanodAccounts()).map(account => account.uid)), new Set([firstTanod.uid, legacyTanod.uid]));

    await apiService.assignBarangayAdmin({
      uid: first.uid, psgc: taculing, expectedPreviousPsgc: alijis, expectedAssignedUid: second.uid,
    });
    assert.equal((await getDocFromServer(firstRef)).data().assignedBarangayPsgc, taculing);
    assert.deepEqual((await firstApi.getTanodAccounts()).map(account => account.uid), [secondTanod.uid]);
    assert.equal((await getDocFromServer(doc(operator.db, 'admins', second.uid))).data().assignedBarangayPsgc, null);
    assert.equal((await getDocFromServer(doc(operator.db, 'barangay_assignments', alijis))).exists(), false);
    assert.equal((await getDocFromServer(doc(operator.db, 'barangay_assignments', taculing))).data().uid, first.uid);
    const logs = await getDocsFromServer(query(collection(operator.db, 'activity_logs'), where('action', '==', 'ASSIGN_BARANGAY_BOUNDARY')));
    assert.equal(logs.size, 3);
    assert.ok(logs.docs.some(entry => entry.data().prevValue.assignedAdminUid === second.uid));
  } finally {
    await Promise.all(connections.map(client => appSdk.deleteApp(client)));
    await deleteApp(app);
    await env.cleanup();
  }
});
