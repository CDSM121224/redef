const { onCall } = require('firebase-functions/v2/https');
const { getFirestore } = require('firebase-admin/firestore');
const { requireAuth } = require('./barangay-access');
const fabrication = require('./incident-fabrication');

function callable(action) {
  return onCall(request => action(getFirestore(), requireAuth(request), request.data || {}));
}

exports.classifyFabricatedReport = callable(fabrication.classifyFabricatedReport);
exports.decideFabricatedReport = callable(fabrication.decideFabricatedReport);
exports.resolveFabricatedReportReview = callable(fabrication.resolveFabricatedReportReview);
exports.submitFabricatedReportAppeal = callable(fabrication.submitFabricatedReportAppeal);
exports.resolveFabricatedReportAppeal = callable(fabrication.resolveFabricatedReportAppeal);
