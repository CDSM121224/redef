const { initializeApp, applicationDefault, deleteApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { setTimeout: pause } = require('node:timers/promises');
const { activeRole } = require('./barangay-access');
const { boundaryForPsgc } = require('./barangay-geography');

const pushUrl = 'https://exp.host/--/api/v2/push/send';
const receiptUrl = 'https://exp.host/--/api/v2/push/getReceipts';
const alertTypes = [
  { collection: 'crimes', field: 'status', value: 'active', role: 'user', kind: 'safety-alert', channelId: 'crime-alerts', title: 'New safety alert', idField: 'crimeId' },
  { collection: 'incidents', field: 'boundaryStatus', value: 'verified', role: 'tanod', kind: 'incident-report', channelId: 'incident-alerts', title: 'New incident report', idField: 'incidentId' },
];

async function callExpo(url, payload, transport) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await transport(url, {
      method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) return (await response.json()).data;
    if (attempt === 2 || (response.status !== 429 && response.status < 500)) {
      throw new Error(`Expo returned HTTP ${response.status}.`);
    }
    await pause(1_000 * 2 ** attempt);
  }
}

async function handleDeliveryError(result, device) {
  const error = result.details?.error || 'UnknownError';
  if (error === 'DeviceNotRegistered') {
    // A failed delivery for an older registration must not delete a refreshed one.
    await device.ref.delete({ lastUpdateTime: device.updateTime }).catch(() => {});
  } else {
    console.warn('[Mobile push] Expo delivery:', error);
  }
}

async function deliverAlert(db, alert, incident, transport, receipts) {
  const current = alert.role === 'tanod' ? await incident.ref.get() : null;
  const psgc = current?.get('barangayPsgc');
  if (alert.role === 'tanod' && (current?.get('boundaryStatus') !== 'verified' || !boundaryForPsgc(psgc))) return;
  const devices = (await db.collection('mobile_push_devices').where('role', '==', alert.role).get()).docs;
  const activeTanods = alert.role === 'tanod'
    ? new Set((await db.collection('admins').where('role', '==', 'tanod').get()).docs
      .filter(profile => activeRole(profile.data()) === 'tanod' && profile.get('assignedBarangayPsgc') === psgc)
      .map(profile => profile.id))
    : null;

  const eligible = devices.filter(device => {
    const { uid, token } = device.data();
    return uid && token === device.id && /^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/.test(token)
      && (!activeTanods || activeTanods.has(uid));
  });
  for (let offset = 0; offset < eligible.length; offset += 100) {
    const batch = eligible.slice(offset, offset + 100);
    const tickets = await callExpo(pushUrl, batch.map(device => ({
      to: device.id,
      title: alert.title,
      body: 'Open ISROUTE for details.',
      channelId: alert.channelId,
      sound: 'default',
      priority: 'high',
      ttl: 3600,
      data: { role: alert.role, kind: alert.kind, recipientUid: device.get('uid'), [alert.idField]: incident.id, ...(psgc ? { barangayPsgc: psgc } : {}) },
    })), transport);
    if (!Array.isArray(tickets) || tickets.length !== batch.length) throw new Error('Unexpected Expo push response.');
    await Promise.all(tickets.map(async (ticket, index) => {
      if (ticket.status === 'error') await handleDeliveryError(ticket, batch[index]);
      if (ticket.status === 'ok' && ticket.id) {
        receipts.set(ticket.id, { device: batch[index], checkAt: Date.now() + 15 * 60_000 });
      }
    }));
  }
}

async function checkReceipts(receipts, transport) {
  const now = Date.now();
  const due = [];
  for (const [id, { checkAt }] of receipts) {
    if (now - checkAt > 60 * 60_000) receipts.delete(id);
    else if (now >= checkAt) due.push(id);
  }
  for (let offset = 0; offset < due.length; offset += 100) {
    const result = await callExpo(receiptUrl, { ids: due.slice(offset, offset + 100) }, transport);
    for (const [id, receipt] of Object.entries(result || {})) {
      const pending = receipts.get(id);
      if (!pending) continue;
      receipts.delete(id);
      if (receipt.status === 'error') await handleDeliveryError(receipt, pending.device);
    }
  }
}

async function watchMobilePush(db, signal, { onReady, transport = fetch } = {}) {
  if (signal.aborted) return;
  const unsubscribes = [];
  const receipts = new Map();
  let delivery = Promise.resolve();
  let initialized = 0;
  let stop;
  const enqueue = job => {
    delivery = delivery.then(job).catch(error => console.error('[Mobile push] Delivery failed:', error.message));
  };
  const receiptTimer = setInterval(() => enqueue(() => checkReceipts(receipts, transport)), 60_000);
  try {
    await new Promise((resolve, reject) => {
      stop = resolve;
      signal.addEventListener('abort', stop, { once: true });
      for (const alert of alertTypes) {
        let first = true;
        const query = db.collection(alert.collection).where(alert.field, '==', alert.value);
        unsubscribes.push(query.onSnapshot(snapshot => {
          if (signal.aborted) return;
          if (first) {
            first = false;
            if (++initialized === alertTypes.length) onReady?.();
            return;
          }
          for (const change of snapshot.docChanges()) {
            if (change.type !== 'added') continue;
            enqueue(() => deliverAlert(db, alert, change.doc, transport, receipts));
          }
        }, reject));
      }
    });
  } finally {
    clearInterval(receiptTimer);
    unsubscribes.forEach(unsubscribe => unsubscribe());
    signal.removeEventListener('abort', stop);
    await delivery;
  }
}

async function main() {
  const [option, ...extra] = process.argv.slice(2);
  const projectId = option?.startsWith('--project=') ? option.slice('--project='.length) : '';
  if (!projectId || extra.length) throw new Error('Usage: node mobile-push-worker.js --project=PROJECT_ID');

  const app = initializeApp({ projectId, credential: applicationDefault() });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    await watchMobilePush(getFirestore(app), controller.signal, {
      onReady: () => console.log(`Watching mobile push events in ${projectId}.`),
    });
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await deleteApp(app);
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('Mobile push worker stopped:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { watchMobilePush };
