const { initializeApp, applicationDefault, deleteApp } = require('firebase-admin/app');
const { FieldPath, initializeFirestore } = require('firebase-admin/firestore');
const { setTimeout: pause } = require('node:timers/promises');
const { classifyIncident, hasCanonicalBoundary, LOCATION_FIELDS } = require('./barangay-geography');

const BATCH_SIZE = 20;
const PAGE_SIZE = 100;
const POLL_INTERVAL_MS = 8000;
const LEGACY_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const boundaryFields = [...LOCATION_FIELDS, 'coordinates', 'barangayPsgc', 'barangayName', 'boundaryStatus'];
const retryableErrors = new Set([
  4, 8, 10, 13, 14,
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ESOCKETTIMEDOUT',
  'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH',
]);

function boundaryUpdate(record) {
  const classification = classifyIncident(record);
  return hasCanonicalBoundary(record, classification) ? null : classification;
}

async function classifyReports(db, query, signal) {
  let cursor;
  let firstRead;
  while (!signal.aborted) {
    const page = await (cursor ? query.startAfter(cursor) : query).limit(PAGE_SIZE).get();
    firstRead ??= page.readTime;
    const refs = page.docs.filter(doc => boundaryUpdate(doc.data())).map(doc => doc.ref);
    for (let offset = 0; offset < refs.length && !signal.aborted; offset += BATCH_SIZE) {
      await db.runTransaction(async transaction => {
        const current = await transaction.getAll(...refs.slice(offset, offset + BATCH_SIZE), { fieldMask: boundaryFields });
        for (const doc of current) {
          if (!doc.exists) continue;
          const update = boundaryUpdate(doc.data());
          if (update) transaction.update(doc.ref, update);
        }
      });
    }
    if (page.size < PAGE_SIZE) break;
    cursor = page.docs[page.size - 1];
  }
  return firstRead;
}

async function watchIncidentBoundaries(db, signal, onReady) {
  const reports = db.collection('incidents').select(...boundaryFields, 'createdAt');
  const historical = reports.orderBy(FieldPath.documentId());
  const recent = reports.orderBy('createdAt');
  let since;
  let nextSweep = 0;
  let retryDelay = 5000;

  while (!signal.aborted) {
    let delay = POLL_INTERVAL_MS;
    try {
      // The startup sweep includes reports from older clients without createdAt.
      // Subsequent passes read new reports, with a periodic sweep for legacy data.
      const sweep = Date.now() >= nextSweep;
      const readTime = await classifyReports(db, sweep ? historical : recent.startAt(since), signal);
      if (signal.aborted) return;
      // Use the first page's server read time so reports created during a scan
      // are included in a subsequent pass, even if their document ID sorts earlier.
      since = readTime;
      if (sweep) nextSweep = Date.now() + LEGACY_SWEEP_INTERVAL_MS;
      if (retryDelay > 5000) console.log('[Incident routing] Firestore connection recovered.');
      onReady?.();
      onReady = undefined;
      retryDelay = 5000;
    } catch (error) {
      if (signal.aborted) return;
      const code = retryableErrors.has(error.code) ? error.code : error.cause?.code;
      if (!retryableErrors.has(code)) throw error;
      if (retryDelay === 5000) console.warn(`[Incident routing] Retrying Firestore after ${code}.`);
      delay = retryDelay;
      retryDelay = Math.min(retryDelay * 2, 60000);
    }
    await pause(delay, null, { signal }).catch(error => {
      if (error.name !== 'AbortError') throw error;
    });
  }
}

async function main() {
  const [projectOption, ...extra] = process.argv.slice(2);
  const projectId = projectOption?.startsWith('--project=') ? projectOption.slice('--project='.length) : '';
  if (!projectId || extra.length) throw new Error('Usage: node incident-boundary-worker.js --project=PROJECT_ID');

  const app = initializeApp({ projectId, credential: applicationDefault() });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const db = initializeFirestore(app, { preferRest: true });
    await watchIncidentBoundaries(db, controller.signal, () => {
      console.log(`Incident routing ready in ${projectId}.`);
    });
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await deleteApp(app);
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('Incident boundary worker stopped:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { watchIncidentBoundaries };
