const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { FieldValue } = require('firebase-admin/firestore');
const firebaseAuthMiddleware = require('../middleware/firebaseAuth');
const { requireAdmin, requireSuperAdmin } = require('../middleware/requireAdmin');
const { classifyIncident } = require('../../../../functions/barangay-geography');
const { activeRole, assertAdministrator, assertInScope } = require('../../../../functions/barangay-access');
const { reportingRestrictionRef, REPORT_COOLDOWN_MS } = require('../../../../functions/incident-fabrication');
const { listRecords, withRecord, recordUid, respondToError } = require('../middleware/incidentScope');
const path = require('path');
const fs = require('fs');

const uploadsDir = path.join(__dirname, '../../../uploads');

// POST /incidents/upload-photo — accepts base64 image, saves to disk, returns URL
router.post('/upload-photo', firebaseAuthMiddleware, requireSuperAdmin, async (req, res) => {
  try {
    const { base64, mimeType } = req.body;
    if (!base64) return res.status(400).json({ error: 'No image data provided' });

    const ext = (mimeType || 'image/jpeg').includes('png') ? 'png' : 'jpg';
    const filename = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const filePath = path.join(uploadsDir, filename);

    // Ensure directory exists
    if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

    // Strip data URL prefix if present and write to disk
    const data = base64.replace(/^data:image\/\w+;base64,/, '');
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));

    const PORT = process.env.PORT || 5000;
    const url = `http://localhost:${PORT}/uploads/${filename}`;
    console.log(`📸 Photo saved: ${filename}`);
    res.json({ url });
  } catch (error) {
    console.error('Photo upload error:', error);
    res.status(500).json({ error: 'Failed to save photo' });
  }
});

function route(handler) {
  return async (req, res) => {
    try {
      return await handler(req, res, recordUid(req));
    } catch (error) {
      return respondToError(res, error);
    }
  };
}

function recentFirst(records) {
  const time = record => {
    const stamp = record.createdAt || record.timestamp;
    return stamp?.toMillis?.() ?? (Date.parse(stamp) || 0);
  };
  return records.sort((a, b) => time(b) - time(a));
}

router.post('/report', firebaseAuthMiddleware, route(async (req, res, uid) => {
  const { type, description, location, lat, lng, timestamp, accuracy, photos } = req.body;
  if (!type || !description || !location) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const classification = classifyIncident({ lat, lng });
  const ref = db.collection('incidents').doc();
  await db.runTransaction(async tx => {
    const account = await tx.get(db.collection('admins').doc(uid));
    const citizenFields = {};
    if (account.exists) {
      const profile = account.data();
      const role = activeRole(profile);
      if (role !== 'tanod') {
        assertAdministrator(profile);
        assertInScope(profile, role, classification);
      }
    } else {
      if (!Array.isArray(photos) || photos.length < 1 || photos.length > 4 || photos.some(photo =>
        typeof photo !== 'string' || photo.length > 900_000 || !/^data:image\/[A-Za-z0-9.+-]+;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo))) {
        throw Object.assign(new Error('Attach 1 to 4 valid photos of up to 900 KB each.'), { code: 'invalid-argument' });
      }
      const cooldown = db.collection('incident_report_cooldowns').doc(uid);
      const [cooldownSnap, restrictionSnap] = await tx.getAll(cooldown, reportingRestrictionRef(db, uid));
      const restrictedUntil = restrictionSnap.get('restrictedUntil');
      const now = Date.now();
      if (restrictedUntil && now < restrictedUntil.toMillis()) {
        throw Object.assign(new Error('Your account is temporarily restricted from reporting incidents.'), { code: 'permission-denied' });
      }
      const lastSubmittedAt = cooldownSnap.get('lastSubmittedAt');
      if (lastSubmittedAt && now - lastSubmittedAt.toMillis() < REPORT_COOLDOWN_MS) {
        throw Object.assign(new Error('Wait five minutes between reports.'), { code: 'resource-exhausted' });
      }
      tx.set(cooldown, { incidentId: ref.id, lastSubmittedAt: FieldValue.serverTimestamp() });
      photos.forEach((dataUrl, photoIndex) => {
        tx.create(db.collection('incident_photos').doc(`${ref.id}_${photoIndex}_0`), {
          incidentId: ref.id, photoIndex, dataUrl, createdAt: FieldValue.serverTimestamp(),
        });
      });
      Object.assign(citizenFields, { photoCount: photos.length, source: 'user_app' });
    }
    tx.create(ref, {
      id: ref.id, type, description, location, lat: lat ?? null, lng: lng ?? null,
      ...(accuracy === undefined ? {} : { accuracy }),
      timestamp: timestamp || new Date().toISOString(),
      status: 'pending',
      createdAt: FieldValue.serverTimestamp(),
      reportedBy: uid,
      ...citizenFields,
      ...classification,
    });
  });

  return res.json({ success: true, message: 'Incident report submitted successfully', incidentId: ref.id });
}));

router.get('/', firebaseAuthMiddleware, requireAdmin, route(async (req, res, uid) => {
  const incidents = recentFirst(await listRecords(uid, 'incidents'));
  return res.json({ count: incidents.length, incidents: incidents.slice(0, 50) });
}));

router.get('/stats/summary', firebaseAuthMiddleware, requireAdmin, route(async (req, res, uid) => {
  const incidents = recentFirst(await listRecords(uid, 'incidents'));
  const byType = Object.create(null);
  const byStatus = Object.assign(Object.create(null), { pending: 0, under_review: 0, resolved: 0 });
  for (const incident of incidents) {
    byType[incident.type] = (byType[incident.type] || 0) + 1;
    byStatus[incident.status] = (byStatus[incident.status] || 0) + 1;
  }
  return res.json({ total: incidents.length, byType, byStatus, recentIncidents: incidents.slice(0, 10) });
}));

router.get('/:id', firebaseAuthMiddleware, requireAdmin, route(async (req, res, uid) =>
  res.json(await withRecord(uid, 'incidents', req.params.id))));

function setStatus(statusFor, message, extra = {}) {
  return route(async (req, res, uid) => {
    const status = statusFor(req);
    const allowed = ['pending', 'under_review', 'approved', 'active', 'archived', 'resolved', 'solved', 'investigating'];
    if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid incident status' });
    const incident = await withRecord(uid, 'incidents', req.params.id, async (record, ref, tx) => {
      const isFabricated = record.status === 'fabricated' && Boolean(record.fabricationTransitionAt);
      const archivedWithConfirmedViolation = status !== 'archived' && record.status === 'archived' &&
        (await tx.get(db.collection('incident_fabrication_cases').doc(ref.id))).get('state') === 'confirmed';
      if (status !== 'archived' && (isFabricated || archivedWithConfirmedViolation)) {
        throw Object.assign(new Error('Resolve the Fabricated classification through the barangay review process.'), { code: 'failed-precondition' });
      }
      const now = new Date();
      const updated = { status, updatedAt: now, ...(extra.approval ? { approvedAt: now } : {}) };
      tx.update(ref, updated);
      return { ...record, ...updated };
    });
    return res.json({ success: true, message, incident });
  });
}

router.patch('/:id', firebaseAuthMiddleware, requireAdmin, setStatus(req => req.body.status, 'Incident updated'));
router.post('/:id/approve', firebaseAuthMiddleware, requireAdmin, setStatus(() => 'approved', 'Incident approved', { approval: true }));
router.delete('/:id', firebaseAuthMiddleware, requireSuperAdmin, setStatus(() => 'archived', 'Incident archived'));

module.exports = router;
