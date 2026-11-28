const { doc, serverTimestamp, writeBatch } = require('firebase/firestore');

const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/tokAAAAASUVORK5CYII=';

function reportBatch(db, ref, uid, data, { attachPhoto = true, writeCooldown = true } = {}) {
  const batch = writeBatch(db);
  batch.set(ref, { ...data, reportedBy: uid, photoCount: 1, createdAt: serverTimestamp() });
  if (writeCooldown) {
    batch.set(doc(db, 'incident_report_cooldowns', uid), { incidentId: ref.id, lastSubmittedAt: serverTimestamp() });
  }
  if (attachPhoto) {
    batch.set(doc(db, 'incident_photos', `${ref.id}_0_0`), {
      incidentId: ref.id, photoIndex: 0, chunkIndex: 0, totalChunks: 1, chunk: PHOTO, createdAt: serverTimestamp(),
    });
  }
  return batch;
}

module.exports = { PHOTO, reportBatch };
