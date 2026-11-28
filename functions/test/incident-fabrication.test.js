const { test } = require('node:test');
const assert = require('node:assert/strict');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { classifyIncident } = require('../barangay-geography');
const { isTanodOnDuty } = require('../tanod-duty');
const {
  reportingRestrictionRef, classifyFabricatedReport, decideFabricatedReport, resolveFabricatedReportReview,
  submitFabricatedReportAppeal, resolveFabricatedReportAppeal,
} = require('../incident-fabrication');

const projectId = process.env.GCLOUD_PROJECT || 'demo-isroute';
const coordinates = { lat: 10.65, lng: 122.95 };
const boundary = classifyIncident(coordinates);
const hour = 60 * 60 * 1000;
const allWeekDuty = {
  dutyDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  allDay: true, startTime: null, endTime: null,
};

test('duty schedules use Philippine time and include an overnight shift until its end hour', () => {
  const overnight = { dutyDays: ['Sunday'], allDay: false, startTime: '22:00', endTime: '06:00' };
  assert.equal(isTanodOnDuty(overnight, Date.parse('2026-11-22T13:59:59Z')), false);
  assert.equal(isTanodOnDuty(overnight, Date.parse('2026-11-22T14:00:00Z')), true);
  assert.equal(isTanodOnDuty(overnight, Date.parse('2026-11-22T21:59:59Z')), true);
  assert.equal(isTanodOnDuty(overnight, Date.parse('2026-11-22T22:00:00Z')), false);
  const monday = { ...allWeekDuty, dutyDays: ['Monday'] };
  assert.equal(isTanodOnDuty(monday, Date.parse('2026-11-22T15:59:59Z')), false);
  assert.equal(isTanodOnDuty(monday, Date.parse('2026-11-22T16:00:00Z')), true);
});

test('only scoped Tanod classification and admin confirmation escalate penalties, and appeals restore reporting access', async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST && projectId.startsWith('demo-'), 'Use the Firestore emulator with a demo project.');
  const app = initializeApp({ projectId }, 'incident-fabrication-tests');
  try {
    const db = getFirestore(app);
    const prefix = db.collection('incidents').doc().id;
    const resident = `${prefix}-resident`;
    const officer = `${prefix}-officer`;
    const admin = `${prefix}-admin`;
    const foreignAdmin = `${prefix}-foreign-admin`;
    const inactiveAdmin = `${prefix}-inactive-admin`;
    const superAdmin = `${prefix}-super`;
    const restrictionRef = reportingRestrictionRef(db, resident);
    const cases = db.collection('incident_fabrication_cases');
    const violations = restrictionRef.collection('violations');
    const notices = restrictionRef.collection('notifications');
    const profiles = {
      [officer]: { role: 'tanod', status: 'active', name: 'Responder' },
      [admin]: { role: 'brgy_admin', status: 'active' },
      [foreignAdmin]: { role: 'brgy_admin', status: 'active', assignedBarangayPsgc: '064501002' },
      [inactiveAdmin]: { role: 'brgy_admin', status: 'inactive' },
      [superAdmin]: { role: 'super_admin', status: 'active' },
    };
    await Promise.all(Object.entries(profiles).map(([uid, profile]) =>
      db.collection('admins').doc(uid).set({ assignedBarangayPsgc: boundary.barangayPsgc, ...profile })));

    const claimedAt = Timestamp.now();
    async function report(name, overrides = {}) {
      const ref = db.collection('incidents').doc(`${prefix}-${name}`);
      await ref.set({ ...coordinates, ...boundary, status: 'pending', reportedBy: resident,
        tanodAssignment: { uid: officer, name: 'Responder', claimedAt, barangayPsgc: boundary.barangayPsgc }, ...overrides });
      return ref;
    }
    const classify = (ref, actor = officer, overrides = {}) => classifyFabricatedReport(db, actor, {
      reportId: ref.id, reason: 'Recorded evidence', latitude: coordinates.lat, longitude: coordinates.lng,
      assignmentVersion: `${claimedAt.seconds}:${claimedAt.nanoseconds}`, ...overrides,
    });
    const decide = (ref, actor = admin, decision = 'confirm') => decideFabricatedReport(db, actor, {
      reportId: ref.id, decision, reason: 'Reviewed the submitted evidence',
    });
    const appeal = (ref, actor = resident) => submitFabricatedReportAppeal(db, actor, {
      reportId: ref.id, reason: 'This report was made in good faith.',
    });
    const resolve = (ref, decision) => resolveFabricatedReportAppeal(db, admin, {
      reportId: ref.id, decision, reason: 'Reviewed the appeal evidence',
    });

    const first = await report('first', { source: 'tanod-app', reportedByRole: 'tanod' });
    await assert.rejects(decide(first), { code: 'not-found' });
    await assert.rejects(classify(first, resident), { code: 'permission-denied' });
    await assert.rejects(classify(first), { code: 'permission-denied', message: /on-duty/ });
    await db.collection('admins').doc(officer).update({ schedule: allWeekDuty });
    await assert.rejects(classify(first, officer, { latitude: 0 }), { code: 'failed-precondition' });
    await assert.rejects(classify(first, officer, { assignmentVersion: '0:0' }), { code: 'failed-precondition' });
    for (const status of ['verify', 'verified', 'duplicated', 'unverified', 'fabricated']) {
      const ineligible = await report(status, { status });
      await assert.rejects(classify(ineligible), { code: 'failed-precondition' });
      await assert.rejects(decide(ineligible), { code: 'not-found' });
    }
    const staffReport = await report('staff', { reportedBy: officer });
    await classify(staffReport);
    await assert.rejects(decide(staffReport), { code: 'not-found' });

    await classify(first);
    await classify(first);
    assert.equal((await cases.doc(first.id).get()).get('state'), 'pending_confirmation');
    assert.equal((await restrictionRef.get()).exists, false);
    await assert.rejects(decide(first, officer), { code: 'permission-denied' });
    await assert.rejects(decide(first, superAdmin), { code: 'permission-denied' });
    await assert.rejects(decide(first, inactiveAdmin), { code: 'permission-denied' });
    await assert.rejects(decide(first, foreignAdmin), { code: 'not-found' });
    await Promise.all([decide(first), decide(first)]);
    assert.equal((await violations.doc(first.id).get()).get('penalty'), 'warning');
    assert.equal((await restrictionRef.get()).get('restrictedUntil'), null);
    assert.equal((await notices.get()).size, 1);

    const dismissed = await report('dismissed');
    await classify(dismissed);
    await decide(dismissed, admin, 'dismiss');
    assert.equal((await dismissed.get()).get('status'), 'unverified');
    assert.equal((await violations.doc(dismissed.id).get()).exists, false);

    const archived = await report('archived');
    await classify(archived);
    await archived.update({ status: 'archived' });
    await assert.rejects(decide(archived), { code: 'failed-precondition' });
    await decide(archived, admin, 'dismiss');
    assert.equal((await archived.get()).get('status'), 'archived');

    const moved = await report('moved');
    await classify(moved);
    await moved.update({ barangayPsgc: '064501002' });
    await assert.rejects(decide(moved), { code: 'failed-precondition' });
    await assert.rejects(decide(moved, foreignAdmin), { code: 'not-found' });
    await decide(moved, admin, 'dismiss');
    assert.equal((await moved.get()).get('status'), 'unverified');

    const nextReports = await Promise.all([report('next'), report('concurrent')]);
    await Promise.all(nextReports.map(ref => classify(ref)));
    const start = Date.now();
    await Promise.all(nextReports.map(ref => decide(ref)));
    const timedViolations = await Promise.all(nextReports.map(ref => violations.doc(ref.id).get()));
    const second = timedViolations.find(snap => snap.get('violationNumber') === 2);
    const third = timedViolations.find(snap => snap.get('violationNumber') === 3);
    assert.equal(second.get('penalty'), 'restriction_24h');
    assert.equal(third.get('penalty'), 'restriction_7d');
    for (const [violation, hours] of [[second, 24], [third, 7 * 24]]) {
      const started = violation.get('restrictedUntil').toMillis() - hours * hour;
      assert.ok(started >= start && started <= Date.now());
    }

    const fourth = await report('fourth');
    const fifth = await report('fifth');
    for (const ref of [fourth, fifth]) {
      await classify(ref);
      await decide(ref);
      const violation = (await violations.doc(ref.id).get()).data();
      assert.equal(violation.penalty, 'admin_review');
      assert.equal(violation.reviewStatus, 'pending');
      assert.equal(violation.restrictedUntil, null);
    }
    assert.equal((await restrictionRef.get()).get('confirmedViolationCount'), 5);
    assert.equal((await restrictionRef.get()).get('restrictedUntil').toMillis(), third.get('restrictedUntil').toMillis());
    const completeReview = () => resolveFabricatedReportReview(db, admin, { reportId: fourth.id, reason: 'Review completed' });
    await Promise.all([completeReview(), completeReview()]);
    assert.equal((await violations.doc(fourth.id).get()).get('reviewStatus'), 'completed');

    const thirdReport = db.collection('incidents').doc(third.id);
    await assert.rejects(appeal(thirdReport, 'different-resident'), { code: 'not-found' });
    await Promise.all([appeal(thirdReport), appeal(thirdReport)]);
    await Promise.all([resolve(thirdReport, 'overturn'), resolve(thirdReport, 'overturn')]);
    assert.equal((await thirdReport.get()).get('status'), 'unverified');
    assert.equal((await restrictionRef.get()).get('restrictedUntil').toMillis(), second.get('restrictedUntil').toMillis());
    assert.equal((await restrictionRef.get()).get('confirmedViolationCount'), 4);
    await assert.rejects(decide(thirdReport), { code: 'failed-precondition' });

    const secondReport = db.collection('incidents').doc(second.id);
    await appeal(secondReport);
    await resolve(secondReport, 'overturn');
    assert.equal((await restrictionRef.get()).get('restrictedUntil'), null);
    assert.equal((await restrictionRef.get()).get('confirmedViolationCount'), 3);
    await appeal(first);
    await resolve(first, 'uphold');
    assert.equal((await cases.doc(first.id).get()).get('appealStatus'), 'upheld');
    assert.equal((await first.get()).get('status'), 'fabricated');
    assert.equal((await notices.get()).size, 9);

    const audit = await db.collection('activity_logs').where('relatedId', '==', thirdReport.id).get();
    assert.deepEqual(audit.docs.map(snap => snap.get('action')).sort(), [
      'FABRICATED_REPORT_APPEALED', 'FABRICATED_REPORT_APPEAL_RESOLVED', 'FABRICATED_REPORT_CLASSIFIED', 'FABRICATED_REPORT_CONFIRMED',
    ]);
  } finally {
    await deleteApp(app);
  }
});
