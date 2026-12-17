import pg from 'pg';
import { hashPassword, newToken } from './security.js';
import { validViewingSchedule } from './schedule.js';

const { Pool } = pg;
const [schoolName, rawEmail] = process.argv.slice(2);
if (!process.env.DATABASE_URL || !schoolName || !rawEmail) {
  console.error('Usage: npm run bootstrap -- "School name" admin@example.com');
  process.exit(2);
}
const email = rawEmail.trim().toLowerCase();
if (schoolName.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Error('Invalid school name or administrator email');
const timezone = process.env.SCHOOL_TIMEZONE || 'Asia/Ho_Chi_Minh';
if (!validViewingSchedule('07:30', '17:00', timezone)) throw new Error('SCHOOL_TIMEZONE must be a valid IANA timezone');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: true } : undefined });
try {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE users IN EXCLUSIVE MODE');
    const existing = await client.query('SELECT 1 FROM users LIMIT 1');
    if (existing.rowCount) throw new Error('Bootstrap refused: the database already contains users. This command creates only the first administrator.');
    const password = newToken();
    const passwordHash = await hashPassword(password);
    const school = await client.query('INSERT INTO schools(name,timezone) VALUES($1,$2) RETURNING id', [schoolName.trim(), timezone]);
    const admin = await client.query(`INSERT INTO users(school_id,email,password_hash,role,password_reset_required)
      VALUES($1,$2,$3,'admin',true) RETURNING id`, [school.rows[0].id, email, passwordHash]);
    await client.query(`INSERT INTO audit_events(school_id,actor_user_id,event_type,target_type,target_id)
      VALUES($1,$2,'system.bootstrap','user',$2)`, [school.rows[0].id, admin.rows[0].id]);
    await client.query('COMMIT');
    console.log(`School ID: ${school.rows[0].id}`);
    console.log(`Administrator: ${email}`);
    console.log(`Temporary password (displayed once): ${password}`);
    console.log('Sign in on the trusted server, enroll authenticator MFA, then store the password in a password manager.');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
} finally { await pool.end(); }
