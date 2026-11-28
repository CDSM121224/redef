const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getFirestore, FieldPath } = require('firebase-admin/firestore');
const { classifyIncident, hasCanonicalBoundary } = require('./barangay-geography');

const PAGE_SIZE = 200;
const CONCURRENCY = 15;

async function migrateCollection(db, collectionName, apply) {
  const collection = db.collection(collectionName);
  const counts = { scanned: 0, changed: 0, review: 0 };
  let cursor;

  while (true) {
    const pageQuery = collection.orderBy(FieldPath.documentId()).limit(PAGE_SIZE);
    const page = await (cursor ? pageQuery.startAfter(cursor) : pageQuery).get();
    if (page.empty) break;

    for (let offset = 0; offset < page.docs.length; offset += CONCURRENCY) {
      await Promise.all(page.docs.slice(offset, offset + CONCURRENCY).map(async doc => {
        const processRecord = (snapshot, tx) => {
          if (!snapshot.exists) return null;
          const record = snapshot.data();
          const classification = classifyIncident(record);
          const changed = !hasCanonicalBoundary(record, classification);
          if (tx && changed) tx.update(snapshot.ref, classification);
          return { changed, status: classification.boundaryStatus };
        };

        const result = apply
          ? await db.runTransaction(async tx => processRecord(await tx.get(doc.ref), tx))
          : processRecord(doc);
        if (!result) return;
        counts.scanned++;
        if (result.changed) counts.changed++;
        if (result.status !== 'verified') {
          counts.review++;
          console.warn(collectionName + '/' + doc.id + ' requires review: ' + result.status);
        }
      }));
    }
    cursor = page.docs.at(-1);
  }

  console.log(collectionName, counts);
  return counts;
}

async function main() {
  const args = process.argv.slice(2);
  const projectId = args.find(arg => arg.startsWith('--project='))?.slice('--project='.length);
  if (!projectId || args.some(arg => arg !== '--apply' && arg !== '--project=' + projectId)) {
    throw new Error('Usage: node migrate-incident-boundaries.js --project=PROJECT_ID [--apply]');
  }
  const apply = args.includes('--apply');
  console.log((apply ? 'Applying migration to ' : 'Dry run for ') + projectId);
  const db = getFirestore(initializeApp({ projectId, credential: applicationDefault() }));
  for (const collection of ['incidents', 'crimes']) {
    await migrateCollection(db, collection, apply);
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { migrateCollection };
