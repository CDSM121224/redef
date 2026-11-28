const { db } = require('../config/database');
const scope = require('../../../../functions/scoped-records');

function respondToError(res, error) {
  const status = {
    'not-found': 404,
    'permission-denied': 403,
    'invalid-argument': 400,
    'failed-precondition': 409,
    'unauthenticated': 401,
    'resource-exhausted': 429,
  }[error.code];
  if (status) return res.status(status).json({ error: error.message });
  console.error(error);
  return res.status(500).json({ error: 'Unable to process the incident request.' });
}

function recordUid(req) {
  const uid = req.firebaseUser?.uid || req.admin?.id;
  if (!uid) throw Object.assign(new Error('Unauthorized'), { code: 'unauthenticated' });
  return uid;
}

module.exports = {
  recordUid, respondToError,
  listRecords: (...args) => scope.listRecords(db, ...args),
  withRecord: (...args) => scope.withRecord(db, ...args),
};
