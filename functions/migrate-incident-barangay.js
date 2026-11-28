/**
 * migrate-incident-barangay.js
 * ─────────────────────────────────────────────────────────────────────────────
 * One-time Firestore migration script.
 *
 * PURPOSE:
 *   Existing incident records in Firestore may not have a `barangay` field,
 *   which is required for barangay-based filtering in the new RBAC system.
 *
 *   This script reads all documents from the `incidents` collection (and
 *   optionally `crimes`) and attempts to populate the `barangay` field from
 *   existing location data fields (brgy, barangay, location, address).
 *
 * HOW TO RUN:
 *   node migrate-incident-barangay.js
 *
 *   Place service-account-key.json in this directory first (same as
 *   setup-super-admin.js).
 *
 * FIELD RESOLUTION ORDER (tries each in turn):
 *   1. doc.barangay     — already set, skip
 *   2. doc.brgy         — mobile app field
 *   3. doc.location     — sometimes used by mobile
 *   4. doc.address      — fallback
 *
 * BARANGAY NAME NORMALIZATION:
 *   The script normalises the found value against the official 61-barangay list
 *   using fuzzy matching (case-insensitive substring). If no match is found,
 *   the raw value is kept as-is and flagged with `barangayMigrationStatus: 'unmatched'`.
 *
 * DRY RUN:
 *   Set DRY_RUN = true below to preview changes without writing.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const admin = require('firebase-admin');
const path = require('path');

// ── CONFIG ────────────────────────────────────────────────────────────────────
const SERVICE_ACCOUNT_PATH = path.join(__dirname, 'service-account-key.json');
const DRY_RUN = false; // Set to true to preview without writing
const COLLECTIONS = ['incidents', 'crimes']; // Add or remove as needed
// ─────────────────────────────────────────────────────────────────────────────

/** Official 61 Bacolod City barangays */
const BARANGAYS = [
  'Alangilan', 'Alijis', 'Banago', 'Bata', 'Cabug', 'Caduhaan', 'Camingawan',
  'Campulay', 'Causwagan', 'Cubay-Bacolod', 'Cubay-South', 'Estefania',
  'Expression', 'Felisa', 'Granada', 'Handumanan', 'Lag-asan', 'Lago',
  'Lagud', 'Look', 'Lopue\'s East', 'Lopue\'s West', 'Lucena an', 'Lupit',
  'Luzuriaga', 'Mambulac', 'Mandalagan', 'Mansilingan', 'Magsungay',
  'Matab-ang', 'Montevista', 'Pahanocoy', 'Punta', 'Puntod', 'Rincón',
  'Riverside', 'Salvador', 'Sampinit', 'Singcang-Airport', 'Sum-ag', 'Taculing',
  'Tangub', 'Tanza', 'Villamonte', 'Vista Alegre', 'Bagumbayan', 'Balaring',
  'Baliwag', 'Banaohan', 'Barangay 1', 'Barangay 2', 'Barangay 3', 'Barangay 4',
  'Barangay 5', 'Barangay 6', 'Barangay 7', 'Barangay 8', 'Barangay 9',
  'Barangay 10', 'Barangay 11', 'Circumferential Road'
];

function matchBarangay(raw) {
  if (!raw) return null;
  const val = String(raw).trim();
  if (!val) return null;

  // Exact match first
  const exact = BARANGAYS.find(b => b.toLowerCase() === val.toLowerCase());
  if (exact) return { name: exact, matched: true };

  // Substring match
  const sub = BARANGAYS.find(b =>
    val.toLowerCase().includes(b.toLowerCase()) ||
    b.toLowerCase().includes(val.toLowerCase())
  );
  if (sub) return { name: sub, matched: true };

  // No match — keep raw value
  return { name: val, matched: false };
}

function extractBarangaySource(data) {
  // Try fields in order of reliability
  for (const field of ['brgy', 'barangayName', 'location', 'address', 'area']) {
    if (data[field] && String(data[field]).trim()) {
      return { value: String(data[field]).trim(), sourceField: field };
    }
  }
  return null;
}

async function migrateCollection(db, collectionName, stats) {
  console.log(`\n📂  Processing collection: ${collectionName}`);
  const snap = await db.collection(collectionName).get();

  if (snap.empty) {
    console.log('    No documents found.');
    return;
  }

  console.log(`    Found ${snap.size} documents.`);
  const batch = db.batch(); // Firestore batch max 500 ops
  let batchCount = 0;
  let batchIndex = 0;
  const batches = [db.batch()];

  for (const doc of snap.docs) {
    const data = doc.data();

    // Already has a valid barangay field — skip
    if (data.barangay && String(data.barangay).trim()) {
      stats.skipped++;
      continue;
    }

    const source = extractBarangaySource(data);
    if (!source) {
      stats.noSource++;
      if (!DRY_RUN) {
        batches[batchIndex].update(doc.ref, {
          barangay: null,
          barangayMigrationStatus: 'no_source',
          barangayMigratedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        batchCount++;
      }
      console.log(`  ⚠  ${doc.id}: No source field found — marked as no_source`);
      continue;
    }

    const match = matchBarangay(source.value);
    if (!match) {
      stats.noSource++;
      continue;
    }

    const updatePayload = {
      barangay: match.name,
      barangayMigrationStatus: match.matched ? 'matched' : 'unmatched',
      barangaySourceField: source.sourceField,
      barangayMigratedAt: admin.firestore.FieldValue.serverTimestamp(),
    };

    if (match.matched) {
      stats.matched++;
      console.log(`  ✅  ${doc.id}: "${source.value}" → "${match.name}" (from: ${source.sourceField})`);
    } else {
      stats.unmatched++;
      console.log(`  ❓  ${doc.id}: "${source.value}" → kept as-is (unmatched)`);
    }

    if (!DRY_RUN) {
      batches[batchIndex].update(doc.ref, updatePayload);
      batchCount++;
      // Firestore batch limit: 500 writes
      if (batchCount >= 490) {
        batches.push(db.batch());
        batchIndex++;
        batchCount = 0;
      }
    }
  }

  if (!DRY_RUN && batches.length > 0) {
    for (let i = 0; i <= batchIndex; i++) {
      await batches[i].commit();
    }
    console.log(`    ✅  Committed ${batchIndex + 1} batch(es) for ${collectionName}`);
  }
}

async function main() {
  let serviceAccount;
  try {
    serviceAccount = require(SERVICE_ACCOUNT_PATH);
  } catch {
    console.error('❌  Could not load service-account-key.json');
    console.error('    Download it from Firebase Console → Project Settings → Service Accounts');
    process.exit(1);
  }

  admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  const db = admin.firestore();

  console.log('════════════════════════════════════════════════════════════');
  console.log('  ISROUTE — Incident Barangay Migration Script');
  if (DRY_RUN) console.log('  ⚠  DRY RUN MODE — No writes will be made');
  console.log('════════════════════════════════════════════════════════════');

  const stats = { skipped: 0, matched: 0, unmatched: 0, noSource: 0 };

  for (const col of COLLECTIONS) {
    await migrateCollection(db, col, stats);
  }

  console.log('\n════════════════════════════════════════════════════════════');
  console.log('  Migration Summary');
  console.log('────────────────────────────────────────────────────────────');
  console.log(`  Already had barangay (skipped): ${stats.skipped}`);
  console.log(`  Successfully matched:           ${stats.matched}`);
  console.log(`  Kept raw (unmatched):           ${stats.unmatched}`);
  console.log(`  No source field found:          ${stats.noSource}`);
  console.log('════════════════════════════════════════════════════════════\n');

  if (stats.unmatched > 0) {
    console.log('⚠  Some records had unmatched barangay values.');
    console.log('   Search Firestore for barangayMigrationStatus == "unmatched" to review and fix them manually.\n');
  }

  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});

