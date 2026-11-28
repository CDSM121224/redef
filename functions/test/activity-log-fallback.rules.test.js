const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { assertFails, initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const { collection, doc, getDocFromServer, getDocsFromServer, query, setDoc, where } = require('firebase/firestore');

const projectId = 'demo-isroute-activity';
const BANAGO = '064501003';
const ALIJIS = '064501002';
const TANOD_ACCOUNT_ACTIONS = [
  'CREATE_TANOD_ACCOUNT', 'ACTIVATE_TANOD_ACCOUNT', 'DEACTIVATE_TANOD_ACCOUNT', 'RESET_TANOD_PASSWORD',
  'ARCHIVE_TANOD_ACCOUNT', 'RESTORE_TANOD_ACCOUNT',
];

let env;

before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('Run this suite with a local Firestore emulator and a demo project.');
  }
  env = await initializeTestEnvironment({
    projectId,
    firestore: { rules: fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8') },
  });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await Promise.all(Object.entries({
      'admins/operator': { role: 'brgy_admin', assignedBarangayPsgc: BANAGO },
      'admins/foreign-admin': { role: 'brgy_admin', assignedBarangayPsgc: ALIJIS },
      'admins/unassigned': { role: 'brgy_admin' },
      'admins/inactive': { role: 'brgy_admin', assignedBarangayPsgc: BANAGO, status: 'inactive' },
      'admins/super': { role: 'super_admin' },
      'admins/local-tanod': { role: 'tanod', assignedBarangayPsgc: BANAGO },
      'admins/foreign-tanod': { role: 'tanod', assignedBarangayPsgc: ALIJIS },
      'incidents/local-report': { barangayPsgc: BANAGO, boundaryStatus: 'verified' },
      'incidents/foreign-report': { barangayPsgc: ALIJIS, boundaryStatus: 'verified' },
      'incidents/unverified-report': { barangayPsgc: BANAGO, boundaryStatus: 'conflict' },
      'crimes/local-crime': { barangayPsgc: BANAGO, boundaryStatus: 'verified' },
      'activity_logs/local-report-log': { relatedId: 'local-report', action: 'USER_REPORT_SUBMITTED' },
      'activity_logs/foreign-report-log': { relatedId: 'foreign-report', action: 'UPDATE_INCIDENT', barangay: 'Banago', userId: 'operator' },
      'activity_logs/unverified-report-log': { relatedId: 'unverified-report', action: 'UPDATE_INCIDENT' },
      'activity_logs/local-crime-log': { relatedId: 'local-crime', action: 'CREATE_INCIDENT' },
      'activity_logs/own-log': { userId: 'operator', relatedId: null, action: 'CREATE_TANOD_ACCOUNT' },
      'activity_logs/legacy-own-log': { userId: 'operator', action: 'CREATE_TANOD_ACCOUNT' },
      'activity_logs/foreign-personal-log': { userId: 'foreign-admin', relatedId: null, action: 'CREATE_TANOD_ACCOUNT' },
      'activity_logs/local-boundary': { action: 'ASSIGN_BARANGAY_BOUNDARY', newValue: { assignedBarangayPsgc: BANAGO } },
      'activity_logs/foreign-boundary': { action: 'ASSIGN_BARANGAY_BOUNDARY', newValue: { assignedBarangayPsgc: ALIJIS } },
      'activity_logs/local-tanod-tagged': { relatedId: 'local-tanod', action: 'ACTIVATE_TANOD_ACCOUNT', barangay: 'Banago' },
      'activity_logs/local-tanod-archived': { relatedId: 'local-tanod', action: 'ARCHIVE_TANOD_ACCOUNT', barangay: 'Banago' },
      'activity_logs/local-tanod-restored': { relatedId: 'local-tanod', action: 'RESTORE_TANOD_ACCOUNT', barangay: 'Banago' },
      'activity_logs/local-tanod-untagged': { relatedId: 'local-tanod', action: 'RESET_TANOD_PASSWORD', barangay: null },
      'activity_logs/local-tanod-foreign-tag': { relatedId: 'local-tanod', action: 'DEACTIVATE_TANOD_ACCOUNT', barangay: 'Alijis' },
      'activity_logs/foreign-tanod-tagged': { relatedId: 'foreign-tanod', action: 'ACTIVATE_TANOD_ACCOUNT', barangay: 'Banago' },
      'activity_logs/local-tanod-assignment': { relatedId: 'local-tanod', action: 'ASSIGN_TANOD_BARANGAY', newValue: { assignedBarangayPsgc: BANAGO } },
      'activity_logs/foreign-tanod-assignment': { relatedId: 'local-tanod', action: 'ASSIGN_TANOD_BARANGAY', newValue: { assignedBarangayPsgc: ALIJIS } },
    }).map(([name, record]) => setDoc(doc(db, name), record)));
  });
});

after(async () => {
  if (env) await env.cleanup();
});

const logs = (uid, ...filters) => getDocsFromServer(query(collection(env.authenticatedContext(uid).firestore(), 'activity_logs'), ...filters));
const related = id => where('relatedId', '==', id);
const action = name => where('action', '==', name);
const assignment = psgc => where('newValue.assignedBarangayPsgc', '==', psgc);
const accountActions = where('action', 'in', TANOD_ACCOUNT_ACTIONS);
const barangayTag = tag => where('barangay', '==', tag);
const ids = async query => (await query).docs.map(record => record.id).sort();

test('assigned admins can list scoped incident, crime, and personal logs', async () => {
  assert.deepEqual(await ids(logs('operator', related('local-report'))), ['local-report-log']);
  assert.deepEqual(await ids(logs('operator', related('local-crime'))), ['local-crime-log']);
  assert.deepEqual(await ids(logs('operator', where('userId', '==', 'operator'), related(null))), ['own-log']);
  const db = env.authenticatedContext('operator').firestore();
  assert.ok((await getDocFromServer(doc(db, 'activity_logs', 'legacy-own-log'))).exists());
  await assertFails(logs('operator', related('foreign-report')));
  await assertFails(logs('operator', related('unverified-report')));
  await assertFails(logs('operator', where('userId', '==', 'operator')));
  await assertFails(logs('operator', where('userId', '==', 'foreign-admin'), related(null)));
  await assertFails(logs('operator', where('relatedId', 'in', ['local-report', 'foreign-report'])));
});

test('barangay and Tanod audits require their assigned scopes', async () => {
  assert.deepEqual(await ids(logs('operator', action('ASSIGN_BARANGAY_BOUNDARY'), assignment(BANAGO))), ['local-boundary']);
  await assertFails(logs('operator', action('ASSIGN_BARANGAY_BOUNDARY')));
  await assertFails(logs('operator', action('ASSIGN_BARANGAY_BOUNDARY'), assignment(ALIJIS)));
  assert.deepEqual(await ids(logs('operator', related('local-tanod'), accountActions, barangayTag('Banago'))), [
    'local-tanod-archived', 'local-tanod-restored', 'local-tanod-tagged',
  ]);
  assert.deepEqual(await ids(logs('operator', related('local-tanod'), accountActions, barangayTag(null))), ['local-tanod-untagged']);
  await assertFails(logs('operator', related('local-tanod'), accountActions));
  await assertFails(logs('operator', related('local-tanod'), accountActions, barangayTag('Alijis')));
  await assertFails(logs('operator', related('foreign-tanod'), accountActions, barangayTag('Banago')));
  assert.deepEqual(await ids(logs('operator', related('local-tanod'), action('ASSIGN_TANOD_BARANGAY'), assignment(BANAGO))), ['local-tanod-assignment']);
  await assertFails(logs('operator', related('local-tanod'), action('ASSIGN_TANOD_BARANGAY'), assignment(ALIJIS)));
});

test('activity logs retain administrator access and reject broad queries', async () => {
  assert.ok((await ids(logs('super'))).includes('foreign-report-log'));
  await assertFails(logs('operator'));
  await assertFails(logs('operator', barangayTag('Banago')));
  for (const uid of ['resident', 'local-tanod', 'unassigned', 'inactive']) {
    await assertFails(logs(uid, related('local-report')));
  }
});
