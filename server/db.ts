import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from './config.js';

const { Pool } = pg;
export const pool = new Pool({ connectionString: config.databaseUrl });

export async function initDb(): Promise<void> {
  const schema = await readFile(fileURLToPath(new URL('./schema.sql', import.meta.url)), 'utf8');
  await pool.query(schema);
}

export async function assertSingleSchoolInstallation(): Promise<void> {
  const result = await pool.query<{ school_count: string }>('SELECT count(*)::text AS school_count FROM schools');
  if (result.rows[0]?.school_count !== '1') {
    throw new Error('Mỗi máy chủ Kids-Cam phải dùng đúng một trường và một database riêng. Hãy tạo đúng một bản ghi trong schools.');
  }
}
