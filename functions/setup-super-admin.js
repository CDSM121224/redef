/**
 * setup-super-admin.js
 * ─────────────────────────────────────────────────────────────────────────────
 * One-time script to tag the existing admin account as `super_admin` in
 * Firestore. Run this ONCE from the functions/ directory:
 *
 *   node setup-super-admin.js
 *
 * Requirements:
 *  1. Place your Firebase service-account JSON key in this directory as:
 *       service-account-key.json
 *     (Download from Firebase Console → Project Settings → Service Accounts)
 *
 *  2. Set the SUPER_ADMIN_EMAIL environment variable to the email of the
 *     account you want to promote to super_admin. No account or password is
 *     stored in this repository.
 *
 * The script will:
 *   • Look up the user by email in Firebase Auth
 *   • Find or create their Firestore document in the `admins` collection
 *   • Set role = 'super_admin' and status = 'active'
 * ─────────────────────────────────────────────────────────────────────────────
 */

const admin = require('firebase-admin');
const path = require('path');

// ── CONFIG ────────────────────────────────────────────────────────────────────
const SERVICE_ACCOUNT_PATH = path.join(__dirname, 'service-account-key.json');
const SUPER_ADMIN_EMAIL = process.env.SUPER_ADMIN_EMAIL;
// ─────────────────────────────────────────────────────────────────────────────

async function main() {
  if (!SUPER_ADMIN_EMAIL) {
    console.error('❌  Set SUPER_ADMIN_EMAIL to the email of the Firebase Auth user to promote.');
    process.exit(1);
  }

  // Initialize Firebase Admin
  let serviceAccount;
  try {
    serviceAccount = require(SERVICE_ACCOUNT_PATH);
  } catch {
    console.error('❌  Could not load service-account-key.json');
    console.error('    Download it from Firebase Console → Project Settings → Service Accounts');
    process.exit(1);
  }

  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
  });

  const db = admin.firestore();
  const authAdmin = admin.auth();

  console.log(`\n🔍  Looking up user: ${SUPER_ADMIN_EMAIL}`);

  let userRecord;
  try {
    userRecord = await authAdmin.getUserByEmail(SUPER_ADMIN_EMAIL);
    console.log(`✅  Found Auth user: ${userRecord.uid}`);
  } catch (err) {
    console.error('❌  User not found in Firebase Auth:', err.message);
    process.exit(1);
  }

  const uid = userRecord.uid;
  const adminRef = db.collection('admins').doc(uid);
  const snap = await adminRef.get();

  const updateData = {
    role: 'super_admin',
    status: 'active',
    isActive: true,
    email: SUPER_ADMIN_EMAIL,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  };

  if (!snap.exists) {
    // Create the document if it doesn't exist
    updateData.uid = uid;
    updateData.createdAt = admin.firestore.FieldValue.serverTimestamp();
    await adminRef.set(updateData);
    console.log('✅  Created new admin document with role: super_admin');
  } else {
    // Merge into existing document
    await adminRef.set(updateData, { merge: true });
    console.log('✅  Updated existing admin document → role: super_admin, isActive: true');
  }

  console.log('\n🎉  Done! The account is now a Super Admin.');
  console.log('    Log in to the ISROUTE Admin Web with this account to access all features.\n');
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});

