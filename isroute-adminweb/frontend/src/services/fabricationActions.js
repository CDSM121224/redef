import { doc, getDocFromServer, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import app, { auth, db } from './firebaseConfig';

const callableNames = {
  decide: 'decideFabricatedReport',
  review: 'resolveFabricatedReportReview',
  resolve_appeal: 'resolveFabricatedReportAppeal',
};

function waitForDecision(ref) {
  return new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timeout);
      unsubscribe();
      if (error) reject(error);
      else resolve();
    };
    const timeout = setTimeout(() => {
      const error = new Error('The decision is still queued.');
      error.code = 'fabrication-decision-pending';
      finish(error);
    }, 25000);
    const unsubscribe = onSnapshot(ref, { includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
      const request = snapshot.data();
      if (request?.state === 'completed') finish();
      if (request?.state === 'failed') {
        const error = new Error(request.message || 'The decision could not be saved.');
        error.code = 'fabrication-decision-rejected';
        finish(error);
      }
    }, () => finish(new Error('The decision status could not be loaded. Check your connection and try again.')));
  });
}

function savedByRequester(reportCase, { requestedBy, action, decision, reason }) {
  if (action === 'decide') {
    return reportCase?.state === (decision === 'confirm' ? 'confirmed' : 'dismissed') &&
      reportCase.decidedByUid === requestedBy && reportCase.decisionReason === reason;
  }
  if (action === 'review') {
    return reportCase?.reviewStatus === 'completed' && reportCase.reviewedByUid === requestedBy && reportCase.reviewResolution === reason;
  }
  return reportCase?.appealStatus === (decision === 'uphold' ? 'upheld' : 'overturned') &&
    reportCase.appealResolvedByUid === requestedBy && reportCase.appealResolution === reason;
}

export function checkFabricationDecision(reportId, action) {
  return waitForDecision(doc(db, 'incident_fabrication_actions', `${reportId}:${action}`));
}

export async function submitFabricationAction(action, { reportId, decision = null, reason }, onQueued) {
  const requestedBy = auth.currentUser?.uid;
  if (!requestedBy) throw new Error('Sign in to save this decision.');
  const call = httpsCallable(getFunctions(app), callableNames[action], { timeout: 7000 });
  try {
    return (await call({ reportId, decision, reason })).data;
  } catch (error) {
    const missingEndpoint = error.code === 'functions/not-found' && /^(not[-_ ]found)?$/i.test(error.message || '');
    if (!['functions/internal', 'functions/unavailable', 'functions/deadline-exceeded'].includes(error.code) && !missingEndpoint) throw error;
  }

  const ref = doc(db, 'incident_fabrication_actions', `${reportId}:${action}`);
  const input = { reportId, action, decision, reason, requestedBy };
  try {
    await setDoc(ref, { ...input, state: 'pending', submittedAt: serverTimestamp() });
  } catch (error) {
    if (error.code !== 'permission-denied') throw error;
    const submitted = (await getDocFromServer(ref).catch(() => null))?.data();
    const isOwnRequest = submitted?.requestedBy === requestedBy && submitted.decision === decision && submitted.reason === reason;
    if (!isOwnRequest || !['pending', 'completed'].includes(submitted.state)) {
      const reportCase = (await getDocFromServer(doc(db, 'incident_fabrication_cases', reportId)).catch(() => null))?.data();
      if (savedByRequester(reportCase, input)) return;
      if (submitted?.state === 'pending') throw new Error('An earlier decision is queued. Refresh the case to check its result.');
      throw new Error('This decision could not be submitted. Check that the case is still awaiting your action and try again.');
    }
  }
  onQueued?.();
  return waitForDecision(ref);
}
