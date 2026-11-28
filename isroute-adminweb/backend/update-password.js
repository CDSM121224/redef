/**
 * Legacy MySQL helper — updates an admin's bcrypt password hash.
 * Credentials must be supplied via environment variables; nothing is
 * hardcoded in this repository.
 *
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... node update-password.js
 */

const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

(async () => {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;

  if (!email || !password) {
    console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD before running this script.');
    process.exit(1);
  }

  try {
    const conn = await mysql.createConnection({
      host: process.env.DB_HOST || 'localhost',
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'safewalk_admin',
    });

    const hash = await bcrypt.hash(password, 10);
    await conn.query('UPDATE admins SET password = ? WHERE email = ?', [hash, email]);

    console.log('✅ Password updated for', email);

    const [rows] = await conn.query('SELECT password FROM admins WHERE email = ?', [email]);
    if (rows.length > 0) {
      const matches = await bcrypt.compare(password, rows[0].password);
      console.log('Password verification:', matches ? '✅ PASS' : '❌ FAIL');
    }

    await conn.end();
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
})();
