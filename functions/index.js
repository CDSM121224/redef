/**
 * ISROUTE SafeWalk — Firebase Cloud Functions
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * sendCrimeAlert
 *   Triggers when a new doc is created in `crimes`.
 *   Sends push notifications to all registered tokens in `push_tokens`.
 *
 * onNewUserReport  ← NEW
 *   Triggers when a new doc is created in `incidents` with source != 'tanod-app'.
 *   Writes an admin_notifications record for the bell (User Report).
 *
 * onNewTanodReport  ← NEW
 *   Triggers when a new doc is created in `incidents` with source == 'tanod-app'.
 *   Writes an admin_notifications record for the bell (Tanod Report).
 *   Also sends Expo push to tanod devices.
 *
 * onIncidentStatusChange  ← NEW
 *   Triggers on EVERY update to any `incidents` document.
 *   Writes an admin_notifications record only when `status` actually changed.
 *
 * checkPendingReminders  ← NEW
 *   Runs every hour via Cloud Scheduler.
 *   For every `incidents` doc whose status == 'pending', checks how long it
 *   has been pending and emits a reminder notification every 24 hours.
 *   Stops when the status is no longer 'pending'.
 *
 * cleanupStaleTokens
 *   Scheduled daily — removes push token docs older than 60 days.
 *
 * Deployment:
 *   cd functions && npm install
 *   firebase deploy --only functions
 *
 * Requirements:
 *   - Firebase Blaze (pay-as-you-go) plan (needed for outbound HTTP calls).
 *   - firebase login && firebase use safewalk-e4af1
 */

const { onDocumentCreated, onDocumentUpdated } = require('firebase-functions/v2/firestore');
const { onSchedule }        = require('firebase-functions/v2/scheduler');
const { initializeApp }     = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const fetch                 = require('node-fetch');
const { activeRole }        = require('./barangay-access');
const { classifyIncident }  = require('./barangay-geography');

initializeApp();
const db = getFirestore();

Object.assign(exports, require('./barangay-endpoints'));
Object.assign(exports, require('./incident-fabrication-endpoints'));

// ── Expo Push API ────────────────────────────────────────────────────────────
const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const BATCH_SIZE    = 100;

// ── Type → emoji ─────────────────────────────────────────────────────────────
function incidentEmoji(type = '') {
  const t = type.toLowerCase();
  if (t.includes('robbery'))    return '🔴';
  if (t.includes('theft'))      return '🟠';
  if (t.includes('harassment')) return '🟡';
  if (t.includes('accident'))   return '🔵';
  if (t.includes('suspicious')) return '🟣';
  if (t.includes('vandalism'))  return '🟤';
  if (t.includes('disturb'))    return '🟠';
  return '⚠️';
}

// ── Send a batch to the Expo Push API ────────────────────────────────────────
async function sendExpoBatch(messages) {
  const headers = { 'Accept': 'application/json', 'Content-Type': 'application/json' };
  if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  const response = await fetch(EXPO_PUSH_URL, {
    method:  'POST',
    headers,
    body:    JSON.stringify(messages),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Expo Push API error ${response.status}: ${text}`);
  }
  return response.json();
}

exports.sendFabricatedReportNotice = onDocumentCreated({
  document: 'incident_reporting_restrictions/{uid}/notifications/{notificationId}',
  retry: true,
}, async event => {
  const notice = event.data?.data();
  if (!notice) return;
  const { uid } = event.params;
  const devices = await db.collection('mobile_push_devices').where('uid', '==', uid).get();
  const eligible = devices.docs.filter(snap => snap.get('role') === 'user' && snap.get('token') === snap.id &&
    /^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/.test(snap.id));
  for (let offset = 0; offset < eligible.length; offset += BATCH_SIZE) {
    const deviceBatch = eligible.slice(offset, offset + BATCH_SIZE);
    const messages = deviceBatch.map(device => ({
      to: device.id,
      title: 'New reporting notice',
      body: 'Open ISROUTE to view an update about your incident report.',
      sound: 'default',
      channelId: 'incident-alerts',
      data: { role: 'user', kind: 'fabricated-report-penalty', recipientUid: uid, reportId: notice.reportId, screen: 'ReportingNotices' },
    }));
    const { data: tickets } = await sendExpoBatch(messages);
    if (!Array.isArray(tickets) || tickets.length !== messages.length) throw new Error('Unexpected Expo push response.');
    await Promise.all(tickets.map(async (ticket, index) => {
      if (ticket.status !== 'error') return;
      const code = ticket.details?.error;
      if (code === 'DeviceNotRegistered') {
        const device = deviceBatch[index];
        await device.ref.delete({ lastUpdateTime: device.updateTime }).catch(() => {});
      } else if (code === 'MessageRateExceeded') {
        throw new Error('Expo rate limited a reporting notice.');
      } else {
        console.warn('[sendFabricatedReportNotice] Expo delivery failed:', code || 'UnknownError');
      }
    }));
  }
});

// ── Remove tokens reported as invalid by the Expo API ────────────────────────
async function pruneInvalidTokens(results, tokenDocs, collectionName) {
  if (!Array.isArray(results?.data)) return;
  const batch = db.batch();
  let pruned = 0;
  results.data.forEach((res, idx) => {
    if (
      res.status === 'error' &&
      (res.details?.error === 'DeviceNotRegistered' ||
       res.details?.error === 'InvalidCredentials')
    ) {
      const docRef = tokenDocs[idx]?.ref;
      if (docRef) { batch.delete(docRef); pruned++; }
    }
  });
  if (pruned > 0) {
    await batch.commit();
    console.log(`[pruneInvalidTokens] Removed ${pruned} invalid token(s) from ${collectionName}.`);
  }
}

// ── Write a notification record for the Admin Bell ───────────────────────────
async function writeAdminNotification(data) {
  try {
    await db.collection('admin_notifications').add({
      ...data,
      read:      false,
      createdAt: FieldValue.serverTimestamp(),
    });
    console.log('[writeAdminNotification] ✅ Notification saved:', data.notifType);
  } catch (err) {
    console.error('[writeAdminNotification] Failed:', err.message);
  }
}

// ── Duplicate-check helper ────────────────────────────────────────────────────
// Returns true if a notification of the given type for the same incidentId
// was already written within the last 60 seconds (prevents double-fires).
async function isDuplicate(notifType, incidentId, windowSecs = 60) {
  const since = new Date(Date.now() - windowSecs * 1000);
  const snap = await db.collection('admin_notifications')
    .where('notifType',  '==', notifType)
    .where('incidentId', '==', incidentId)
    .where('createdAt',  '>=', since)
    .limit(1)
    .get()
    .catch(() => ({ empty: true }));
  return !snap.empty;
}

// ════════════════════════════════════════════════════════════════════════════
// sendCrimeAlert — existing function (crimes collection, all tokens)
// ════════════════════════════════════════════════════════════════════════════
exports.sendCrimeAlert = onDocumentCreated(
  'crimes/{crimeId}',
  async (event) => {
    const crime   = event.data.data();
    const crimeId = event.params.crimeId;

    if (crime.status !== 'active') {
      console.log(`[sendCrimeAlert] Skipping ${crimeId} — status: ${crime.status}`);
      return null;
    }

    const rawType  = crime.crime_type || crime.crimeType || crime.type || 'Incident';
    const emoji    = incidentEmoji(rawType);
    const location = crime.location || (
      crime.latitude && crime.longitude
        ? `${parseFloat(crime.latitude).toFixed(4)}, ${parseFloat(crime.longitude).toFixed(4)}`
        : 'Unknown location'
    );
    const title = `${emoji} New Crime Alert — ${rawType}`;
    const body  = `📍 ${location}`;

    let tokenSnap;
    try { tokenSnap = await db.collection('push_tokens').get(); }
    catch (err) { console.error('[sendCrimeAlert] Failed to read push_tokens:', err); return null; }

    if (tokenSnap.empty) return null;

    const tokenDocs = tokenSnap.docs.filter((d) => {
      const t = d.data().token;
      return t && t.startsWith('ExponentPushToken[');
    });

    const messages = tokenDocs.map((d) => ({
      to: d.data().token, title, body,
      sound: 'default', badge: 1,
      data: { crimeId, type: rawType, location },
      channelId: 'crime-alerts',
    }));

    for (let i = 0; i < messages.length; i += BATCH_SIZE) {
      const batch  = messages.slice(i, i + BATCH_SIZE);
      const docs   = tokenDocs.slice(i, i + BATCH_SIZE);
      try {
        const result = await sendExpoBatch(batch);
        await pruneInvalidTokens(result, docs, 'push_tokens');
      } catch (err) {
        console.error('[sendCrimeAlert] Batch failed:', err.message);
      }
    }
    return null;
  }
);

// ════════════════════════════════════════════════════════════════════════════
// onNewUserReport — NEW: incidents from the user mobile app → admin bell
// ════════════════════════════════════════════════════════════════════════════
exports.onNewUserReport = onDocumentCreated(
  'incidents/{incidentId}',
  async (event) => {
    const incident   = event.data.data();
    const incidentId = event.params.incidentId;

    // Only handle user-app reports (not tanod)
    const source = (incident.source || '').toLowerCase();
    if (source === 'tanod-app' || source === 'tanod_app') {
      console.log(`[onNewUserReport] Skipping ${incidentId} — tanod report handled separately.`);
      return null;
    }

    // Duplicate guard (Cloud Functions can occasionally fire twice)
    if (await isDuplicate('new_user_report', incidentId)) {
      console.log(`[onNewUserReport] Duplicate detected for ${incidentId}, skipping.`);
      return null;
    }

    const rawType  = incident.incidentType || incident.type || 'Incident';
    const emoji    = incidentEmoji(rawType);
    const location = incident.location || incident.brgy || 'Unknown location';
    const reporter = incident.reportedByName || incident.userName || 'A user';

    await writeAdminNotification({
      notifType:    'new_user_report',
      incidentId,
      title:        `${emoji} New User Report`,
      body:         `${reporter} reported a ${rawType} at ${location}.`,
      category:     rawType,
      location,
      reportedBy:   reporter,
      source:       'User Report',
      incidentSource: source || 'user-app',
      status:       incident.status || 'pending',
    });

    console.log(`[onNewUserReport] ✅ Admin notified for user report ${incidentId}`);
    return null;
  }
);

// ════════════════════════════════════════════════════════════════════════════
// onNewTanodReport — NEW: incidents from the tanod app → admin bell + push
// ════════════════════════════════════════════════════════════════════════════
exports.onNewTanodReport = onDocumentCreated(
  'incidents/{incidentId}',
  async (event) => {
    const incident   = event.data.data();
    const incidentId = event.params.incidentId;

    // Only handle tanod-app reports
    const source = (incident.source || '').toLowerCase();
    if (source !== 'tanod-app' && source !== 'tanod_app') {
      return null;
    }

    // Duplicate guard
    if (await isDuplicate('new_tanod_report', incidentId)) {
      console.log(`[onNewTanodReport] Duplicate detected for ${incidentId}, skipping.`);
      return null;
    }

    const rawType    = incident.incidentType || incident.type || 'Incident';
    const emoji      = incidentEmoji(rawType);
    const location   = incident.location || 'Unknown location';
    const barangay   = incident.brgy || incident.barangay || location;
    const officerName = incident.reportedByName || incident.tanodName || 'A Tanod Officer';

    // ── Admin bell notification ──────────────────────────────────────────────
    await writeAdminNotification({
      notifType:     'new_tanod_report',
      incidentId,
      title:         `${emoji} New Tanod Report`,
      body:          `${officerName} reported a ${rawType} in ${barangay}.`,
      category:      rawType,
      location,
      barangay,
      officerName,
      source:        'Tanod Report',
      incidentSource: source,
      status:        incident.status || 'pending',
    });

    console.log(`[onNewTanodReport] ✅ Admin notified for tanod report ${incidentId}`);

    // ── Expo push to tanod devices (preserved from sendIncidentAlert) ────────
    const boundary = classifyIncident(incident);
    if (boundary.boundaryStatus !== 'verified') return null;
    let tokenSnap;
    let assignedTanods;
    try {
      const [tokens, profiles] = await Promise.all([
        db.collection('tanod_push_tokens').get(),
        db.collection('admins').where('assignedBarangayPsgc', '==', boundary.barangayPsgc).get(),
      ]);
      tokenSnap = tokens;
      assignedTanods = new Set(profiles.docs.filter(profile => activeRole(profile.data()) === 'tanod').map(profile => profile.id));
    } catch (err) {
      console.error('[onNewTanodReport] Failed to read tanod_push_tokens:', err);
      return null;
    }

    const tokenDocs = tokenSnap.docs.filter((d) => {
      const t = d.data().token;
      return assignedTanods.has(d.id) && t && t.startsWith('ExponentPushToken[');
    });

    const title  = `${emoji} New Incident Report`;
    const body   = `${officerName} reported a ${rawType} at ${location}.`;
    const messages = tokenDocs.map((d) => ({
      to:        d.data().token,
      title,
      body,
      sound:     'default',
      badge:     1,
      channelId: 'incident-alerts',
      data: { screen: 'TanodReportDetail', role: 'tanod', kind: 'incident-report', recipientUid: d.id, incidentId, barangayPsgc: boundary.barangayPsgc },
    }));

    for (let i = 0; i < messages.length; i += BATCH_SIZE) {
      const batchMsgs = messages.slice(i, i + BATCH_SIZE);
      const docs      = tokenDocs.slice(i, i + BATCH_SIZE);
      try {
        const result = await sendExpoBatch(batchMsgs);
        await pruneInvalidTokens(result, docs, 'tanod_push_tokens');
      } catch (err) {
        console.error('[onNewTanodReport] Expo batch failed:', err.message);
      }
    }

    // ── Also save to tanod_notifications for the mobile bell ────────────────
    try {
      await db.collection('tanod_notifications').add({
        title, body, incidentId,
        incidentType: rawType, location, source,
        readBy: [],
        createdAt: FieldValue.serverTimestamp(),
      });
    } catch (err) {
      console.error('[onNewTanodReport] tanod_notifications write failed:', err.message);
    }

    return null;
  }
);

// ════════════════════════════════════════════════════════════════════════════
// onIncidentStatusChange — NEW: notify admin whenever a report status changes
// ════════════════════════════════════════════════════════════════════════════
exports.onIncidentStatusChange = onDocumentUpdated(
  'incidents/{incidentId}',
  async (event) => {
    const before     = event.data.before.data();
    const after      = event.data.after.data();
    const incidentId = event.params.incidentId;

    const prevStatus = (before.status || '').toLowerCase();
    const newStatus  = (after.status  || '').toLowerCase();

    // Only notify when status actually changed
    if (prevStatus === newStatus) {
      return null;
    }

    // Duplicate guard (30-second window for status-change events)
    const dupKey = `status_change_${prevStatus}_${newStatus}`;
    if (await isDuplicate(dupKey, incidentId, 30)) {
      console.log(`[onIncidentStatusChange] Duplicate status change for ${incidentId}, skipping.`);
      return null;
    }

    const rawType    = after.incidentType || after.type || before.incidentType || before.type || 'Incident';
    const emoji      = incidentEmoji(rawType);
    const location   = after.location || before.location || 'Unknown location';
    const barangay   = after.brgy || after.barangay || before.brgy || before.barangay || location;
    const changedBy  = after.updatedBy || after.changedBy || null;
    const source     = after.source || before.source || 'user-app';
    const isTanod    = (source === 'tanod-app' || source === 'tanod_app');

    const changedByText = changedBy ? ` by ${changedBy}` : '';
    const sourceLabel   = isTanod ? 'Tanod Report' : 'User Report';

    await writeAdminNotification({
      notifType:    dupKey,
      incidentId,
      title:        `${emoji} Report Status Updated`,
      body:         `Report #${incidentId.substring(0, 8)} (${rawType}) changed from "${prevStatus}" to "${newStatus}"${changedByText}.`,
      category:     rawType,
      location,
      barangay,
      source:       sourceLabel,
      incidentSource: source,
      prevStatus,
      newStatus,
      changedBy:    changedBy || null,
      status:       newStatus,
    });

    console.log(`[onIncidentStatusChange] ✅ Notified: ${incidentId} ${prevStatus} → ${newStatus}`);
    return null;
  }
);

// ════════════════════════════════════════════════════════════════════════════
// checkPendingReminders — runs every hour, reminds about reports pending 24h+
// ════════════════════════════════════════════════════════════════════════════
exports.checkPendingReminders = onSchedule('0 * * * *', async () => {
  console.log('[checkPendingReminders] Running hourly pending-report check…');

  const now             = Date.now();
  const twentyFourHours = 24 * 60 * 60 * 1000;

  // Fetch all incidents that are currently pending
  let pendingSnap;
  try {
    pendingSnap = await db.collection('incidents')
      .where('status', '==', 'pending')
      .get();
  } catch (err) {
    console.error('[checkPendingReminders] Failed to query incidents:', err);
    return;
  }

  if (pendingSnap.empty) {
    console.log('[checkPendingReminders] No pending incidents found.');
    return;
  }

  console.log(`[checkPendingReminders] Found ${pendingSnap.size} pending incident(s).`);

  for (const doc of pendingSnap.docs) {
    const incident   = doc.data();
    const incidentId = doc.id;

    // Determine when the report entered "pending" status.
    // Priority: pendingSince (set by us) → pendingAt → createdAt → now
    const pendingSinceTs =
      incident.pendingSince?.toDate?.()   ||
      incident.pendingAt?.toDate?.()      ||
      incident.createdAt?.toDate?.()      ||
      new Date(incident.timestamp || now);

    const pendingMs      = now - pendingSinceTs.getTime();
    const pendingHours   = Math.floor(pendingMs / (60 * 60 * 1000));

    // Only remind at 24-hour multiples (24h, 48h, 72h, …)
    if (pendingHours < 24) continue;
    if (pendingMs % twentyFourHours > 60 * 60 * 1000) continue; // only in the first hour of each 24h window

    const reminderNumber = Math.floor(pendingHours / 24);
    const source         = (incident.source || '').toLowerCase();
    const isTanod        = source === 'tanod-app' || source === 'tanod_app';
    const rawType        = incident.incidentType || incident.type || 'Incident';
    const barangay       = incident.brgy || incident.barangay || incident.location || 'Unknown';
    const emoji          = incidentEmoji(rawType);

    // Duplicate guard: one reminder per 24-hour window
    const notifType = `pending_reminder_${reminderNumber}`;
    if (await isDuplicate(notifType, incidentId, twentyFourHours / 1000 * 0.9)) {
      console.log(`[checkPendingReminders] Reminder #${reminderNumber} already sent for ${incidentId}, skipping.`);
      continue;
    }

    await writeAdminNotification({
      notifType,
      incidentId,
      title:    `⏰ Pending Report Reminder`,
      body:     `Report #${incidentId.substring(0, 8)} (${rawType}) has been Pending for ${pendingHours} hours. Admin action is required.`,
      category: rawType,
      location: incident.location || barangay,
      barangay,
      source:   isTanod ? 'Tanod Report' : 'User Report',
      incidentSource: source || 'user-app',
      status:   'pending',
      pendingHours,
      reminderNumber,
    });

    console.log(`[checkPendingReminders] ✅ Reminder #${reminderNumber} sent for ${incidentId} (${pendingHours}h pending).`);
  }
});

// ════════════════════════════════════════════════════════════════════════════
// cleanupStaleTokens — prune tokens older than 60 days (daily at midnight PHT)
// ════════════════════════════════════════════════════════════════════════════
exports.cleanupStaleTokens = onSchedule('0 16 * * *', async () => {
  const sixtyDaysAgo = new Date();
  sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);

  const collections = ['push_tokens', 'tanod_push_tokens'];
  for (const col of collections) {
    const snap = await db.collection(col)
      .where('updatedAt', '<', sixtyDaysAgo)
      .get()
      .catch(() => db.collection(col).where('createdAt', '<', sixtyDaysAgo).get());

    if (snap.empty) { console.log(`[cleanup] Nothing to clean in ${col}.`); continue; }
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    console.log(`[cleanup] Removed ${snap.size} stale token(s) from ${col}.`);
  }
});

// ════════════════════════════════════════════════════════════════════════════
// ── Activity Log helpers ─────────────────────────────────────────────────────
// ════════════════════════════════════════════════════════════════════════════

/**
 * Write a single record to activity_logs.
 * Cloud Functions run as a service account — bypasses Firestore security rules.
 */
async function writeActivityLog(entry) {
  try {
    await db.collection('activity_logs').add({
      ...entry,
      timestamp: FieldValue.serverTimestamp(),
      ipAddress: null, // server-side; no client IP available
    });
    console.log('[activityLog] ✅ Logged:', entry.action, '|', entry.userName);
  } catch (err) {
    console.error('[activityLog] ❌ Failed to write log:', err.message);
  }
}

/**
 * Resolve a user's display name + role from Firestore.
 * Checks `admins` (tanod) then `users` collections.
 */
async function resolveUserInfo(uid) {
  if (!uid) return { userName: 'Unknown', userRole: 'user' };

  try {
    // Check admins (tanod)
    const adminSnap = await db.collection('admins').doc(uid).get();
    if (adminSnap.exists) {
      const d = adminSnap.data();
      return {
        userName: d.name || d.email || uid,
        userRole: d.role || 'tanod',
      };
    }
  } catch { /* ignore */ }

  try {
    // Check users (mobile user)
    const userSnap = await db.collection('users').doc(uid).get();
    if (userSnap.exists) {
      const d = userSnap.data();
      return {
        userName: d.fullName || d.name || d.email || uid,
        userRole: 'user',
      };
    }
  } catch { /* ignore */ }

  return { userName: uid, userRole: 'user' };
}

// ════════════════════════════════════════════════════════════════════════════
// logUserIncidentCreated
//   Triggers when a new user-app incident is added to `incidents`.
//   Writes a 'USER_REPORT_SUBMITTED' activity log entry.
// ════════════════════════════════════════════════════════════════════════════
exports.logUserIncidentCreated = onDocumentCreated(
  'incidents/{incidentId}',
  async (event) => {
    const incident   = event.data.data();
    const incidentId = event.params.incidentId;
    const source     = (incident.source || '').toLowerCase();

    // Skip tanod reports — handled by logTanodIncidentCreated
    if (source === 'tanod-app' || source === 'tanod_app') return null;

    const uid       = incident.reportedBy || incident.userId || incident.uid || null;
    const rawType   = incident.incidentType || incident.type || 'Incident';
    const location  = incident.location || incident.brgy || 'Unknown location';
    const reporter  = incident.reportedByName || incident.userName || null;

    // Resolve display name from Firestore if not embedded in doc
    let userName = reporter;
    let userRole = 'user';
    if (!userName && uid) {
      const info = await resolveUserInfo(uid);
      userName = info.userName;
      userRole = info.userRole;
    }
    if (!userName) userName = 'Mobile User';

    await writeActivityLog({
      userName,
      userRole,
      action:      'USER_REPORT_SUBMITTED',
      actionType:  'create',
      description: `User reported a ${rawType} at ${location}`,
      relatedId:   incidentId,
      prevValue:   null,
      newValue:    { type: rawType, location, status: incident.status || 'pending', source: source || 'user-app' },
    });

    return null;
  }
);

// ════════════════════════════════════════════════════════════════════════════
// logTanodIncidentCreated
//   Triggers when a tanod-app incident is added to `incidents`.
//   Writes a 'TANOD_REPORT_SUBMITTED' activity log entry.
// ════════════════════════════════════════════════════════════════════════════
exports.logTanodIncidentCreated = onDocumentCreated(
  'incidents/{incidentId}',
  async (event) => {
    const incident   = event.data.data();
    const incidentId = event.params.incidentId;
    const source     = (incident.source || '').toLowerCase();

    // Only tanod reports
    if (source !== 'tanod-app' && source !== 'tanod_app') return null;

    const uid        = incident.reportedBy || incident.tanodId || incident.uid || null;
    const rawType    = incident.incidentType || incident.type || 'Incident';
    const location   = incident.location || incident.brgy || 'Unknown location';
    const officerName = incident.reportedByName || incident.tanodName || null;

    let userName = officerName;
    let userRole = 'tanod';
    if (!userName && uid) {
      const info = await resolveUserInfo(uid);
      userName = info.userName;
      userRole = info.userRole;
    }
    if (!userName) userName = 'Tanod Officer';

    await writeActivityLog({
      userName,
      userRole,
      action:      'TANOD_REPORT_SUBMITTED',
      actionType:  'create',
      description: `Tanod reported a ${rawType} at ${location}`,
      relatedId:   incidentId,
      prevValue:   null,
      newValue:    { type: rawType, location, status: incident.status || 'pending', source },
    });

    return null;
  }
);

// ════════════════════════════════════════════════════════════════════════════
// logIncidentStatusChangedByMobile
//   Triggers on updates to `incidents`.
//   Logs whenever a tanod or user changes the status from the mobile app
//   (i.e., updatedBy is NOT set by the admin web — admin web sets updatedBy).
//   We log it only when the status actually changes.
// ════════════════════════════════════════════════════════════════════════════
exports.logIncidentStatusChangedByMobile = onDocumentUpdated(
  'incidents/{incidentId}',
  async (event) => {
    const before     = event.data.before.data();
    const after      = event.data.after.data();
    const incidentId = event.params.incidentId;

    const prevStatus = (before.status || '').toLowerCase();
    const newStatus  = (after.status  || '').toLowerCase();

    // Only log when status actually changed
    if (prevStatus === newStatus) return null;

    // Fabrication transitions already write their audit log in the same transaction.
    if (after.fabricationTransitionAt && !before.fabricationTransitionAt?.isEqual?.(after.fabricationTransitionAt)) return null;

    // If updatedBy is set, it was done by the admin web — admin web already
    // calls logActivity() client-side, so skip to avoid double-logging.
    const updatedBy = after.updatedBy || null;
    if (updatedBy) {
      console.log(`[logIncidentStatusChangedByMobile] Skipping ${incidentId} — updatedBy set (admin web action).`);
      return null;
    }

    const source      = (after.source || before.source || '').toLowerCase();
    const isTanod     = source === 'tanod-app' || source === 'tanod_app';
    const uid         = after.changedByUid || after.tanodId || after.reportedBy || null;
    const rawType     = after.incidentType || after.type || before.incidentType || 'Incident';
    const location    = after.location || before.location || 'Unknown';

    let userName = after.changedByName || after.tanodName || null;
    let userRole = isTanod ? 'tanod' : 'user';

    if (!userName && uid) {
      const info = await resolveUserInfo(uid);
      userName = info.userName;
      userRole = info.userRole;
    }
    if (!userName) userName = isTanod ? 'Tanod Officer' : 'Mobile User';

    const actionMap = {
      resolved: 'TANOD_RESOLVE_INCIDENT',
      verified: 'TANOD_VERIFY_INCIDENT',
      responded: 'TANOD_RESPOND_INCIDENT',
    };
    const action = actionMap[newStatus] || (isTanod ? 'TANOD_UPDATE_INCIDENT' : 'USER_UPDATE_INCIDENT');

    await writeActivityLog({
      userName,
      userRole,
      action,
      actionType:  'status_change',
      description: `${isTanod ? 'Tanod' : 'User'} changed incident status from "${prevStatus}" to "${newStatus}" — ${rawType} at ${location}`,
      relatedId:   incidentId,
      prevValue:   { status: prevStatus },
      newValue:    { status: newStatus },
    });

    return null;
  }
);

// ════════════════════════════════════════════════════════════════════════════
// logTanodLogin / logUserLogin
//   Triggered when a tanod/user signs in by detecting the push-token write
//   that happens immediately after login in the mobile app.
//   We use token upserts as a reliable "user just logged in" signal.
// ════════════════════════════════════════════════════════════════════════════
exports.logTanodLogin = onDocumentCreated(
  'tanod_push_tokens/{uid}',
  async (event) => {
    const uid = event.params.uid;
    const { userName, userRole } = await resolveUserInfo(uid);

    await writeActivityLog({
      userName,
      userRole: userRole || 'tanod',
      action:      'TANOD_LOGIN',
      actionType:  'login',
      description: `Tanod officer logged in to the mobile app`,
      relatedId:   uid,
      prevValue:   null,
      newValue:    null,
    });

    return null;
  }
);

exports.logUserLogin = onDocumentCreated(
  'push_tokens/{docId}',
  async (event) => {
    const data = event.data.data();
    const uid  = data.uid || data.userId || null;
    if (!uid) return null; // anonymous token write, skip

    const { userName } = await resolveUserInfo(uid);

    await writeActivityLog({
      userName,
      userRole:    'user',
      action:      'USER_LOGIN',
      actionType:  'login',
      description: `User logged in to the mobile app`,
      relatedId:   uid,
      prevValue:   null,
      newValue:    null,
    });

    return null;
  }
);
