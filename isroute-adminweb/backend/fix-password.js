/**
 * Legacy MySQL helper — replaces an admin's password hash.
 * Credentials must be supplied via environment variables; nothing is
 * hardcoded in this repository.
 *
 *   ADMIN_EMAIL=... ADMIN_PASSWORD_HASH=... node fix-password.js
 */

const mysql = require('mysql2/promise');

(async () => {
  const email = process.env.ADMIN_EMAIL;
  const passwordHash = process.env.ADMIN_PASSWORD_HASH;

  if (!email || !passwordHash) {
    console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD_HASH before running this script.');
    process.exit(1);
  }

  try {
    const connection = await mysql.createConnection({
      host: process.env.DB_HOST || 'localhost',
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'safewalk_admin',
    });

    await connection.query(
      'UPDATE admins SET password = ? WHERE email = ?',
      [passwordHash, email]
    );

    console.log('✅ Password hash updated for', email);
    await connection.end();
  } catch (error) {
    console.error('❌ Error:', error.message);
    process.exit(1);
  }
})();
