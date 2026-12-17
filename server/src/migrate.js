import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: true } : undefined });
try {
  const sql = await readFile(fileURLToPath(new URL('../migrations/001_init.sql', import.meta.url)), 'utf8');
  await pool.query(sql);
  console.log('Database migration complete.');
} finally {
  await pool.end();
}
