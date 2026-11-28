const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue, Timestamp } = require('firebase-admin/firestore');
const { activeRole, assertAdministrator, assertInScope, idIsValid } = require('./barangay-access');
const { boundaryForPsgc, readCoordinates } = require('./barangay-geography');
const { isTanodOnDuty } = require('./tanod-duty');

const HOUR_MS = 60 * 60 * 1000;
const REPORT_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_CLASSIFICATION_DISTANCE_METERS = 50;

function reportingRestrictionRef(db, uid) {
  return db.collection('incident_reporting_restrictions').doc(uid);
}

function violationsFor(ref) {
  return ref.collection('violations');
}

function reportStatus(report) {
  const status = report.status ?? report.Status ?? report.currentStatus ?? report.incidentStatus ?? 'pending';
  return typeof status === 'string' ? status.toLowerCase() : '';
}

function markedArchived(report) {
  return ['archiveFlag', 'archivedFlag', 'isArchived', 'is_archived', 'archived', 'archive', 'archive_flag']
    .some(key => report[key] === true);
}

function validateRequest(data, maxReasonLength, decisions = null) {
  const { reportId, decision } = data;
  const reason = typeof data.reason === 'string' ? data.reason.trim() : '';
  if (!idIsValid(reportId) || Buffer.byteLength(reportId) > 1500 || !reason || reason.length > maxReasonLength ||
    (decisions && !decisions.includes(decision))) {
    throw new HttpsError('invalid-argument', `Select a valid report and enter a reason of 1 to ${maxReasonLength} characters.`);
  }
  return { reportId, decision, reason };
}

function assertNearIncident({ latitude, longitude }, report) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new HttpsError('invalid-argument', 'A valid GPS location is required.');
  }
  const point = readCoordinates(report);
  if (!point) throw new HttpsError('failed-precondition', 'This report has no valid GPS location.');

  const radians = degrees => degrees * Math.PI / 180;
  const [lng, lat] = point;
  const haversine = Math.sin(radians(lat - latitude) / 2) ** 2 +
    Math.cos(radians(latitude)) * Math.cos(radians(lat)) * Math.sin(radians(lng - longitude) / 2) ** 2;
  const distance = 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, haversine)));
  if (distance > MAX_CLASSIFICATION_DISTANCE_METERS) {
    throw new HttpsError('failed-precondition', `You must be within ${MAX_CLASSIFICATION_DISTANCE_METERS} meters of the incident to update its status.`);
  }
}

function actorName(profile, fallback) {
  return profile?.name || profile?.fullName || profile?.email || fallback;
}

function audit(tx, db, reportId, uid, name, role, action, description, prevValue, newValue) {
  tx.create(db.collection('activity_logs').doc(), {
    userId: uid, userName: name, userRole: role, action: `FABRICATED_REPORT_${action}`,
    actionType: 'status_change', description, relatedId: reportId, prevValue, newValue,
    timestamp: FieldValue.serverTimestamp(),
  });
}

function writeNotice(tx, restrictionRef, reportId, kind, title, body) {
  tx.create(restrictionRef.collection('notifications').doc(), {
    reportId, kind, title, body, createdAt: FieldValue.serverTimestamp(),
  });
}

function updateIncidentStatus(tx, ref, status, uid, name, reason) {
  tx.update(ref, {
    status, statusChangedBy: name, statusChangedByUid: uid,
    statusReason: reason ?? FieldValue.delete(), statusChangedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(), fabricationTransitionAt: FieldValue.serverTimestamp(),
  });
}

async function classifyFabricatedReport(db, uid, data) {
  const { reportId, reason } = validateRequest(data, 500);
  const reportRef = db.collection('incidents').doc(reportId);
  const caseRef = db.collection('incident_fabrication_cases').doc(reportId);
  const admins = db.collection('admins');

  return db.runTransaction(async tx => {
    const [officerSnap, reportSnap, caseSnap] = await tx.getAll(admins.doc(uid), reportRef, caseRef);
    const officer = officerSnap.data();
    if (activeRole(officer) !== 'tanod' || !boundaryForPsgc(officer.assignedBarangayPsgc)) {
      throw new HttpsError('permission-denied', 'An active Tanod assigned to this barangay is required.');
    }
    if (!reportSnap.exists) throw new HttpsError('not-found', 'Incident not found.');
    const report = reportSnap.data();
    assertInScope(officer, 'tanod', report);
    const assignment = report.tanodAssignment;
    if (assignment?.uid !== uid || assignment.barangayPsgc !== report.barangayPsgc) {
      throw new HttpsError('permission-denied', 'Only the assigned Tanod can classify this report.');
    }
    const claimedAt = assignment.claimedAt;
    if (!claimedAt || data.assignmentVersion !== `${claimedAt.seconds}:${claimedAt.nanoseconds}`) {
      throw new HttpsError('failed-precondition', 'The assignment changed. Check the latest assignment and try again.');
    }
    if (reportStatus(report) === 'fabricated' && report.statusChangedByUid === uid &&
      report.fabricationTransitionAt?.isEqual?.(report.statusChangedAt)) {
      return { status: 'fabricated' };
    }
    if (caseSnap.exists || reportStatus(report) !== 'pending' || markedArchived(report)) {
      throw new HttpsError('failed-precondition', 'Only pending reports can be classified.');
    }
    if (!isTanodOnDuty(officer.schedule)) {
      throw new HttpsError('permission-denied', 'Only on-duty Tanod officers can update an incident.');
    }
    assertNearIncident(data, report);

    // `reportedBy` is bound to the submitter on both supported submission paths.
    const residentUid = idIsValid(report.reportedBy) && !(await tx.get(admins.doc(report.reportedBy))).exists
      ? report.reportedBy : null;
    const classifiedByName = assignment.name;
    updateIncidentStatus(tx, reportRef, 'fabricated', uid, classifiedByName, reason);
    if (residentUid) {
      tx.create(caseRef, {
        reportId, residentUid, barangayPsgc: report.barangayPsgc, boundaryStatus: 'verified',
        incidentType: [report.incidentType, report.type].find(value => typeof value === 'string' && value.trim())?.slice(0, 100) || 'Incident',
        location: typeof report.location === 'string' ? report.location.slice(0, 500) : '',
        state: 'pending_confirmation', classificationReason: reason, classifiedByUid: uid, classifiedByName,
        classifiedAt: FieldValue.serverTimestamp(),
      });
    }
    audit(tx, db, reportId, uid, classifiedByName, 'tanod', 'CLASSIFIED', 'Tanod classified an incident report as Fabricated.',
      { status: 'pending' }, { status: 'fabricated', barangayPsgc: report.barangayPsgc, reason, residentReview: Boolean(residentUid) });
    return { status: 'fabricated' };
  });
}

async function readAdminCase(tx, db, uid, reportId) {
  const caseRef = db.collection('incident_fabrication_cases').doc(reportId);
  const [adminSnap, caseSnap] = await tx.getAll(db.collection('admins').doc(uid), caseRef);
  const admin = adminSnap.data();
  assertAdministrator(admin, 'brgy_admin');
  if (!caseSnap.exists) throw new HttpsError('not-found', 'Fabricated report case not found.');
  const reportCase = caseSnap.data();
  assertInScope(admin, 'brgy_admin', reportCase);
  if (reportCase.residentUid === uid) throw new HttpsError('permission-denied', 'You cannot decide your own report case.');
  return { caseRef, reportCase, name: actorName(admin, 'Barangay administrator') };
}

function hasOriginalClassification(snap, reportCase) {
  return snap.exists && snap.get('status') === 'fabricated' && snap.get('reportedBy') === reportCase.residentUid &&
    snap.get('statusChangedByUid') === reportCase.classifiedByUid &&
    snap.get('statusChangedAt')?.isEqual?.(reportCase.classifiedAt) === true;
}

function assessPenalty(violationNumber, now) {
  if (violationNumber === 1) return { penalty: 'warning', restrictedUntil: null, reviewStatus: null };
  if (violationNumber === 2 || violationNumber === 3) {
    const hours = violationNumber === 2 ? 24 : 7 * 24;
    return {
      penalty: violationNumber === 2 ? 'restriction_24h' : 'restriction_7d',
      restrictedUntil: Timestamp.fromMillis(now.toMillis() + hours * HOUR_MS), reviewStatus: null,
    };
  }
  return { penalty: 'admin_review', restrictedUntil: null, reviewStatus: 'pending' };
}

async function decideFabricatedReport(db, uid, data) {
  const { reportId, decision, reason } = validateRequest(data, 1000, ['confirm', 'dismiss']);
  return db.runTransaction(async tx => {
    const { caseRef, reportCase, name } = await readAdminCase(tx, db, uid, reportId);
    const state = decision === 'confirm' ? 'confirmed' : 'dismissed';
    if (reportCase.state === state) return { state };
    if (reportCase.state !== 'pending_confirmation') throw new HttpsError('failed-precondition', 'This classification has already been decided.');

    const reportRef = db.collection('incidents').doc(reportId);
    const reportSnap = await tx.get(reportRef);
    const decidedAt = FieldValue.serverTimestamp();
    if (decision === 'dismiss') {
      tx.update(caseRef, { state, decisionReason: reason, decidedAt, decidedByUid: uid });
      if (hasOriginalClassification(reportSnap, reportCase)) updateIncidentStatus(tx, reportRef, 'unverified', uid, name);
      audit(tx, db, reportId, uid, name, 'brgy_admin', 'DISMISSED', 'Barangay administrator dismissed a Fabricated classification.',
        { state: reportCase.state }, { state, reason });
      return { state };
    }
    if (!hasOriginalClassification(reportSnap, reportCase) || markedArchived(reportSnap.data()) ||
      reportSnap.get('boundaryStatus') !== 'verified' || reportSnap.get('barangayPsgc') !== reportCase.barangayPsgc) {
      throw new HttpsError('failed-precondition', 'The original Fabricated classification is no longer current. Dismiss this case.');
    }

    const restrictionRef = reportingRestrictionRef(db, reportCase.residentUid);
    const violationRef = violationsFor(restrictionRef).doc(reportId);
    const [restrictionSnap, violationSnap] = await tx.getAll(restrictionRef, violationRef);
    if (violationSnap.exists) throw new HttpsError('failed-precondition', 'A violation has already been recorded for this report.');
    const now = Timestamp.now();
    const violationNumber = (restrictionSnap.get('confirmedViolationCount') ?? 0) + 1;
    const penalty = assessPenalty(violationNumber, now);
    const currentExpiry = restrictionSnap.get('restrictedUntil');
    const restrictedUntil = [currentExpiry, penalty.restrictedUntil]
      .filter(expiry => expiry && expiry.toMillis() > now.toMillis())
      .sort((a, b) => b.toMillis() - a.toMillis())[0] ?? null;
    const violation = { reportId, violationNumber, ...penalty, confirmedAt: decidedAt, decisionReason: reason, appealStatus: null };
    tx.set(restrictionRef, { confirmedViolationCount: violationNumber, restrictedUntil, updatedAt: decidedAt });
    tx.create(violationRef, violation);
    tx.update(caseRef, { ...violation, state, decidedAt, decidedByUid: uid });

    const body = {
      warning: 'A barangay administrator confirmed your report was intentionally false. You received a warning.',
      restriction_24h: 'A barangay administrator confirmed your report was intentionally false. Reporting is restricted for 24 hours.',
      restriction_7d: 'A barangay administrator confirmed your report was intentionally false. Reporting is restricted for 7 days.',
      admin_review: 'A barangay administrator confirmed your report was intentionally false and referred the violation for further review.',
    }[penalty.penalty];
    writeNotice(tx, restrictionRef, reportId, 'penalty', 'Incident reporting decision', `${body} You can appeal from Reporting notices.`);
    audit(tx, db, reportId, uid, name, 'brgy_admin', 'CONFIRMED', 'Barangay administrator confirmed an incident report as intentionally false.',
      { state: reportCase.state }, { state, reason, residentUid: reportCase.residentUid, violationNumber, ...penalty });
    return { state };
  });
}

async function resolveFabricatedReportReview(db, uid, data) {
  const { reportId, reason } = validateRequest(data, 1000);
  return db.runTransaction(async tx => {
    const { caseRef, reportCase, name } = await readAdminCase(tx, db, uid, reportId);
    if (reportCase.state === 'confirmed' && reportCase.reviewStatus === 'completed') return { reviewStatus: 'completed' };
    if (reportCase.state !== 'confirmed' || reportCase.reviewStatus !== 'pending' || reportCase.appealStatus === 'open') {
      throw new HttpsError('failed-precondition', 'There is no review ready to resolve. Resolve any open appeal first.');
    }
    const restrictionRef = reportingRestrictionRef(db, reportCase.residentUid);
    const update = {
      reviewStatus: 'completed', reviewResolution: reason, reviewedByUid: uid, reviewedAt: FieldValue.serverTimestamp(),
    };
    tx.update(caseRef, update);
    tx.update(violationsFor(restrictionRef).doc(reportId), update);
    writeNotice(tx, restrictionRef, reportId, 'review_resolved', 'Reporting review completed',
      'Your barangay administrator completed the review of your reporting violation.');
    audit(tx, db, reportId, uid, name, 'brgy_admin', 'REVIEWED', 'Barangay administrator completed the reporting violation review.',
      { reviewStatus: 'pending' }, { reviewStatus: 'completed', reason });
    return { reviewStatus: 'completed' };
  });
}

async function submitFabricatedReportAppeal(db, uid, data) {
  const { reportId, reason } = validateRequest(data, 1000);
  const caseRef = db.collection('incident_fabrication_cases').doc(reportId);
  const violationRef = violationsFor(reportingRestrictionRef(db, uid)).doc(reportId);
  return db.runTransaction(async tx => {
    const [caseSnap, violationSnap] = await tx.getAll(caseRef, violationRef);
    const reportCase = caseSnap.data();
    if (!violationSnap.exists || reportCase?.residentUid !== uid) throw new HttpsError('not-found', 'Reporting violation not found.');
    if (reportCase.appealStatus === 'open') return { appealStatus: 'open' };
    if (reportCase.state !== 'confirmed' || reportCase.appealStatus) {
      throw new HttpsError('failed-precondition', 'An appeal is unavailable for this violation.');
    }
    const profile = (await tx.get(db.collection('users').doc(uid))).data();
    const update = { appealStatus: 'open', appealReason: reason, appealedAt: FieldValue.serverTimestamp() };
    tx.update(caseRef, update);
    tx.update(violationRef, update);
    audit(tx, db, reportId, uid, actorName(profile, 'Resident'), 'user', 'APPEALED', 'Resident appealed a reporting violation.',
      { appealStatus: null }, { appealStatus: 'open' });
    return { appealStatus: 'open' };
  });
}

async function resolveFabricatedReportAppeal(db, uid, data) {
  const { reportId, decision, reason } = validateRequest(data, 1000, ['uphold', 'overturn']);
  return db.runTransaction(async tx => {
    const { caseRef, reportCase, name } = await readAdminCase(tx, db, uid, reportId);
    const appealStatus = decision === 'uphold' ? 'upheld' : 'overturned';
    if (reportCase.appealStatus === appealStatus) return { appealStatus };
    if (reportCase.state !== 'confirmed' || reportCase.appealStatus !== 'open') {
      throw new HttpsError('failed-precondition', 'There is no open appeal for this violation.');
    }
    const restrictionRef = reportingRestrictionRef(db, reportCase.residentUid);
    const violations = violationsFor(restrictionRef);
    const appeal = { appealStatus, appealResolution: reason, appealResolvedByUid: uid, appealResolvedAt: FieldValue.serverTimestamp() };
    const violationRef = violations.doc(reportId);

    if (decision === 'overturn') {
      const now = Timestamp.now();
      const otherRestrictions = violations.where('restrictedUntil', '>', now).orderBy('restrictedUntil', 'desc').limit(2);
      const reportRef = db.collection('incidents').doc(reportId);
      const [restriction, report, activeSanctions] = await Promise.all([tx.get(restrictionRef), tx.get(reportRef), tx.get(otherRestrictions)]);
      const remaining = activeSanctions.docs.find(snap => snap.id !== reportId);
      const reviewStatus = reportCase.reviewStatus === 'pending' ? null : reportCase.reviewStatus;
      tx.update(restrictionRef, {
        confirmedViolationCount: restriction.get('confirmedViolationCount') - 1,
        restrictedUntil: remaining?.get('restrictedUntil') ?? null, updatedAt: FieldValue.serverTimestamp(),
      });
      tx.update(caseRef, { ...appeal, state: 'overturned', reviewStatus });
      tx.update(violationRef, { ...appeal, restrictedUntil: null, reviewStatus });
      if (hasOriginalClassification(report, reportCase)) updateIncidentStatus(tx, reportRef, 'unverified', uid, name);
    } else {
      tx.update(caseRef, appeal);
      tx.update(violationRef, appeal);
    }
    writeNotice(tx, restrictionRef, reportId, 'appeal_resolved', 'Reporting appeal decided', decision === 'overturn'
      ? 'Your barangay administrator overturned this violation and removed its penalty.'
      : 'Your barangay administrator upheld this violation. See Reporting notices for the decision.');
    audit(tx, db, reportId, uid, name, 'brgy_admin', 'APPEAL_RESOLVED', 'Barangay administrator decided a reporting appeal.',
      { appealStatus: 'open' }, { appealStatus, reason });
    return { appealStatus };
  });
}

module.exports = {
  REPORT_COOLDOWN_MS, reportingRestrictionRef, classifyFabricatedReport, decideFabricatedReport,
  resolveFabricatedReportReview, submitFabricatedReportAppeal, resolveFabricatedReportAppeal,
};
