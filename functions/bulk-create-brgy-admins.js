/**
 * bulk-create-brgy-admins.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Provision Barangay Admin accounts from a LOCAL, UNTRACKED seed file.
 *
 * This script intentionally contains NO accounts, emails, or passwords.
 * Credentials must never be committed to the repository.
 *
 * HOW TO RUN:
 *   1. Place your Firebase service-account key in this directory as
 *      `service-account-key.json`, or set SERVICE_ACCOUNT_PATH to its path.
 *
 *   2. Create a seed file (for example `brgy-admins.seed.json`) following the
 *      format below. Keep it out of version control.
 *
 *        [
 *          {
 *            "fullName": "Barangay Administrator",
 *            "email": "admin@example.com",
 *            "password": "a-strong-temporary-password",
 *            "barangay": "Alijis",
 *            "barangayId": "alijis"
 *          }
 *        ]
 *
 *   3. Run:
 *        node bulk-create-brgy-admins.js brgy-admins.seed.json
 *      or:
 *        BRGY_ADMIN_SEED_FILE=brgy-admins.seed.json node bulk-create-brgy-admins.js
 *
 * Passwords are sent only to Firebase Authentication, which stores a salted
 * hash. They are never written to Firestore or printed to the console.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const fs = require('fs');
const path = require('path');
const admin = require('firebase-admin');

const SERVICE_ACCOUNT_PATH = process.env.SERVICE_ACCOUNT_PATH
  || path.join(__dirname, 'service-account-key.json');
const SEED_FILE = process.argv[2] || process.env.BRGY_ADMIN_SEED_FILE;

if (!SEED_FILE) {
  console.error('\n❌  No seed file supplied.');
  console.error('    Usage: node bulk-create-brgy-admins.js <seed-file.json>\n');
  process.exit(1);
}

let serviceAccount;
try {
  serviceAccount = require(path.resolve(SERVICE_ACCOUNT_PATH));
} catch {
  console.error('\n❌  Service account key not found.');
  console.error('    Set SERVICE_ACCOUNT_PATH or place service-account-key.json here.\n');
  process.exit(1);
}

let accounts;
try {
  accounts = JSON.parse(fs.readFileSync(path.resolve(SEED_FILE), 'utf8'));
} catch (err) {
  console.error(`\n❌  Could not read seed file: ${err.message}\n`);
  process.exit(1);
}

if (!Array.isArray(accounts) || accounts.length === 0) {
  console.error('\n❌  Seed file must contain a non-empty JSON array.\n');
  process.exit(1);
}

admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
const db = admin.firestore();
const authAdmin = admin.auth();

const VALID_BRGY_ROLES = ['brgy', 'brgy_admin'];

async function main() {
  console.log('\n════════════════════════════════════════════════════════════');
  console.log('  ISROUTE — Barangay Admin Provisioning');
  console.log(`  Accounts in seed file: ${accounts.length}`);
  console.log('════════════════════════════════════════════════════════════\n');

  const results = { created: 0, skipped: 0, failed: 0 };
  const failed = [];

  for (const entry of accounts) {
    const label = entry?.barangay || entry?.email || '(unknown)';
    process.stdout.write(`  Processing: ${String(label).padEnd(24)}`);

    const missing = ['fullName', 'email', 'password', 'barangay', 'barangayId']
      .filter((field) => !entry?.[field] || String(entry[field]).trim() === '');

    if (missing.length > 0) {
      process.stdout.write(`❌ Missing: ${missing.join(', ')}\n`);
      results.failed++;
      failed.push({ label, error: `Missing fields: ${missing.join(', ')}` });
      continue;
    }

    const email = String(entry.email).trim().toLowerCase();

    try {
      let userRecord;
      try {
        userRecord = await authAdmin.createUser({
          email,
          password: entry.password,
          displayName: String(entry.fullName).trim(),
          emailVerified: true,
        });
        process.stdout.write('✅ Auth created  ');
      } catch (authErr) {
        if (authErr.code === 'auth/email-already-exists') {
          userRecord = await authAdmin.getUserByEmail(email);
          process.stdout.write('⚠  Auth exists   ');
        } else {
          throw authErr;
        }
      }

      const uid = userRecord.uid;
      const adminRef = db.collection('admins').doc(uid);
      const snap = await adminRef.get();

      if (snap.exists && VALID_BRGY_ROLES.includes(snap.data().role)) {
        process.stdout.write('⚠  Profile exists → skipped\n');
        results.skipped++;
      } else {
        await adminRef.set({
          uid,
          email,
          name: String(entry.fullName).trim(),
          fullName: String(entry.fullName).trim(),
          role: 'brgy_admin',
          barangay: String(entry.barangay).trim(),
          barangayId: String(entry.barangayId).trim(),
          status: 'active',
          isActive: true,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        process.stdout.write('✅ Profile saved\n');
        results.created++;
      }
    } catch (err) {
      process.stdout.write(`❌ FAILED — ${err.message}\n`);
      results.failed++;
      failed.push({ label, error: err.message });
    }
  }

  console.log('\n════════════════════════════════════════════════════════════');
  console.log('  Summary');
  console.log('────────────────────────────────────────────────────────────');
  console.log(`  ✅  Created:  ${results.created}`);
  console.log(`  ⚠   Skipped:  ${results.skipped}  (already exist)`);
  console.log(`  ❌  Failed:   ${results.failed}`);
  console.log('════════════════════════════════════════════════════════════\n');

  if (failed.length > 0) {
    console.log('Failed accounts:');
    failed.forEach((f) => console.log(`  • ${f.label}: ${f.error}`));
    console.log('');
  }

  process.exit(results.failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('\nFatal error:', err.message);
  process.exit(1);
});
