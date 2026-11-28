const { initializeApp, applicationDefault, deleteApp } = require('firebase-admin/app');
const { FieldValue, initializeFirestore } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const { setTimeout: pause } = require('node:timers/promises');
const { writeCrime } = require('./barangay-access');
const {
  classifyFabricatedReport, decideFabricatedReport, resolveFabricatedReportReview,
  submitFabricatedReportAppeal, resolveFabricatedReportAppeal,
} = require('./incident-fabrication');

const actionHandlers = new Map([
  ['decide', decideFabricatedReport],
  ['review', resolveFabricatedReportReview],
  ['submit_appeal', submitFabricatedReportAppeal],
  ['resolve_appeal', resolveFabricatedReportAppeal],
]);
const crimeSaveRequests = 'admin_crime_save_requests';
const requestCollections = ['incident_fabrication_requests', 'incident_fabrication_actions', crimeSaveRequests];

function performRequest(db, ref, request) {
  if (ref.parent.id === crimeSaveRequests) {
    return writeCrime(db, request.requestedBy, request.record, request.crimeId ?? undefined, ref.id);
  }
  if (ref.parent.id === 'incident_fabrication_requests') {
    const { seconds, nanoseconds } = request.claimedAt ?? {};
    return classifyFabricatedReport(db, request.requestedBy, {
      reportId: ref.id,
      reason: request.reason,
      latitude: request.latitude,
      longitude: request.longitude,
      assignmentVersion: `${seconds}:${nanoseconds}`,
    });
  }
  const handler = actionHandlers.get(request.action);
  if (!handler || ref.id !== `${request.reportId}:${request.action}`) {
    throw new HttpsError('invalid-argument', 'Invalid fabrication case action.');
  }
  return handler(db, request.requestedBy, request);
}

async function processRequest(db, ref) {
  const snapshot = await ref.get();
  const request = snapshot.data();
  if (request?.state !== 'pending') return;

  let result = { state: 'completed' };
  try {
    await performRequest(db, ref, request);
  } catch (error) {
    if (!(error instanceof HttpsError)) throw error;
    result = { state: 'failed', message: error.message };
  }

  await db.runTransaction(async tx => {
    const latest = await tx.get(ref);
    if (latest.updateTime?.isEqual(snapshot.updateTime)) {
      tx.update(ref, {
        ...result,
        latitude: FieldValue.delete(),
        longitude: FieldValue.delete(),
        record: FieldValue.delete(),
        resolvedAt: FieldValue.serverTimestamp(),
      });
    }
  });
}

const retryableErrors = new Set([
  4, 8, 10, 13, 14,
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ESOCKETTIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'ENETUNREACH',
]);

async function watchFabricationRequests(db, signal, onReady, { crimeSavesOnly = false } = {}) {
  const collections = crimeSavesOnly ? [crimeSaveRequests] : requestCollections;
  const batchSize = 25;
  // Poll by document reference so the worker can run over the REST transport.
  const queues = collections.map(name => db.collection(name).where('state', '==', 'pending').select().limit(batchSize));
  let retryDelay = 5000;
  while (!signal.aborted) {
    let delay = 10000;
    try {
      const batches = await Promise.all(queues.map(queue => queue.get()));
      if (signal.aborted) return;
      onReady?.();
      onReady = undefined;
      for (const pending of batches) {
        for (const { ref } of pending.docs) {
          if (signal.aborted) return;
          await processRequest(db, ref);
        }
      }
      retryDelay = 5000;
      if (batches.some(batch => batch.size === batchSize)) continue;
    } catch (error) {
      if (signal.aborted) return;
      if (!retryableErrors.has(error.code) && !retryableErrors.has(error.cause?.code)) throw error;
      delay = retryDelay;
      retryDelay = Math.min(retryDelay * 2, 60000);
    }
    await pause(delay, null, { signal }).catch(error => {
      if (error.name !== 'AbortError') throw error;
    });
  }
}

async function main() {
  const [project, scope, ...extra] = process.argv.slice(2);
  const projectId = project?.startsWith('--project=') && project.slice('--project='.length);
  const crimeSavesOnly = scope === '--only=crime-saves';
  if (!projectId || (scope !== undefined && !crimeSavesOnly) || extra.length) {
    throw new Error('Usage: node incident-fabrication-worker.js --project=PROJECT_ID [--only=crime-saves]');
  }
  const app = initializeApp({ projectId, credential: applicationDefault() });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const requestType = crimeSavesOnly ? 'incident save' : 'fabrication and incident save';
    const db = initializeFirestore(app, { preferRest: true });
    await watchFabricationRequests(db, controller.signal,
      () => console.log(`Watching ${requestType} requests in ${projectId}.`), { crimeSavesOnly });
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await deleteApp(app);
  }
}

if (require.main === module) {
  main().catch(error => {
    if (error.name === 'AbortError') return;
    console.error('Fabrication worker stopped:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { watchFabricationRequests };
