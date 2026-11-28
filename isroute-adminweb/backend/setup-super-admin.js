/**
 * setup-super-admin.js
 * Run once to upgrade the existing super admin Firestore document.
 *
 * Usage (from isroute-adminweb/backend directory):
 *   node setup-super-admin.js
 *
 * What it does:
 *   1. Finds the existing admin document in Firestore (by email or uid)
 *   2. Sets its role to 'super_admin'
 *   3. Marks it active
 *
 * The Super Admin email MUST be supplied via the SUPER_ADMIN_EMAIL env var.
 * No account is created and no password is stored in this repository.
 */

const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const path = require('path');

// ── Firebase Admin SDK setup ──────────────────────────────────────────────────
// If using a service account key file, set SERVICE_ACCOUNT_PATH env var.
// Otherwise uses Application Default Credentials (gcloud auth).
let app;
try {
  if (process.env.SERVICE_ACCOUNT_PATH) {
    const serviceAccount = require(path.resolve(process.env.SERVICE_ACCOUNT_PATH));
    app = initializeApp({ credential: cert(serviceAccount) });
  } else {
    app = initializeApp({
      projectId: 'safewalk-e4af1',
    });
  }
} catch (e) {
  console.error('Failed to initialise Firebase Admin SDK:', e.message);
  console.error('Set SERVICE_ACCOUNT_PATH env var to your serviceAccountKey.json path.');
  process.exit(1);
}

const db = getFirestore(app);

const SUPER_ADMIN_EMAIL = process.env.SUPER_ADMIN_EMAIL;

async function run() {
  if (!SUPER_ADMIN_EMAIL) {
    console.error('Set SUPER_ADMIN_EMAIL to the email of the Firebase Auth user to promote.');
    process.exit(1);
  }

  console.log(`\n🔧 ISROUTE — Super Admin Setup`);
  console.log(`Looking for admin with email: ${SUPER_ADMIN_EMAIL}\n`);

  // Try to find existing admin doc by email field
  const snap = await db.collection('admins').where('email', '==', SUPER_ADMIN_EMAIL).get();

  if (snap.empty) {
    console.log('⚠️  No admin document found with that email.');
    console.log('   Please create the account first via Firebase Auth,');
    console.log('   then re-run this script.');
    console.log('\n   Or manually set role: "super_admin" in Firestore.');
    process.exit(0);
  }

  for (const doc of snap.docs) {
    const data = doc.data();
    console.log(`Found admin doc: ${doc.id}`);
    console.log(`  Current role: ${data.role || '(unset)'}`);

    await doc.ref.update({
      role: 'super_admin',
      status: 'active',
      isActive: true,
      updatedAt: new Date(),
    });

    console.log(`✅ Updated to role: super_admin`);
  }

  console.log('\nDone! The Super Admin account now has full system access.\n');
  process.exit(0);
}

run().catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});

