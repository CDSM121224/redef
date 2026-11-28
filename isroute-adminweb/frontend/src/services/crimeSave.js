import { collection, doc, getDocFromServer, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import app, { auth, db } from './firebaseConfig';

export const newCrimeSaveId = () => doc(collection(db, 'admin_crime_save_requests')).id;

const pendingSaveKey = uid => `isroute:incident-save:${uid}`;

export function restoreCrimeSave(uid) {
  if (!uid) return null;
  try {
    const requestId = sessionStorage.getItem(pendingSaveKey(uid));
    return /^[A-Za-z0-9]{20}$/.test(requestId || '') ? requestId : null;
  } catch {
    return null;
  }
}

export function rememberCrimeSave(uid, requestId) {
  if (!uid) return;
  try {
    if (requestId) sessionStorage.setItem(pendingSaveKey(uid), requestId);
    else sessionStorage.removeItem(pendingSaveKey(uid));
  } catch {
    // Confirmation can still be tracked while the page remains open.
  }
}

export async function saveCrime(record, id, requestId = newCrimeSaveId()) {
  const requestedBy = auth.currentUser?.uid;
  if (!requestedBy) throw new Error('Sign in to save an incident.');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Reconnect to the internet to save this incident.');
  }
  try {
    const request = id ? { id, record, requestId } : { record, requestId };
    return (await httpsCallable(getFunctions(app), 'saveBoundaryCrime', { timeout: 7000 })(request)).data;
  } catch (error) {
    const missingEndpoint = error.code === 'functions/not-found' && /^(not[-_ ]found)?$/i.test(error.message || '');
    if (!['functions/internal', 'functions/unavailable', 'functions/deadline-exceeded'].includes(error.code) && !missingEndpoint) throw error;
  }

  const ref = doc(db, 'admin_crime_save_requests', requestId);
  let timer;
  try {
    const submit = setDoc(ref, { crimeId: id ?? null, record, requestedBy, state: 'pending', submittedAt: serverTimestamp() })
      .catch(async error => {
        if (error.code !== 'permission-denied') throw error;
        const saved = (await getDocFromServer(ref).catch(() => null))?.data();
        if (saved?.requestedBy !== requestedBy) {
          throw new Error('This incident could not be submitted. Check your barangay access and try again.');
        }
      });
    const acknowledged = await Promise.race([
      submit.then(() => true),
      new Promise(resolve => { timer = setTimeout(resolve, 8000, false); }),
    ]);
    return { requestId, acknowledged };
  } finally {
    clearTimeout(timer);
  }
}

export function watchCrimeSave(requestId, onChange, onError) {
  const ref = doc(db, 'admin_crime_save_requests', requestId);
  return onSnapshot(ref, { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
    const outcome = snapshot.data();
    if (outcome) onChange(outcome);
  }, onError);
}
