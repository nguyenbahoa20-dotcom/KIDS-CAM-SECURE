import { pool } from './db.js';
import { config } from './config.js';

try {
  const existing = await pool.query<{ id: number; name: string }>('SELECT id::int AS id, name FROM schools ORDER BY id');
  if (existing.rowCount === 1) {
    console.log(`Đã có một trường: ${existing.rows[0].name}`);
  } else if (existing.rowCount === 0) {
    await pool.query('INSERT INTO schools (name) VALUES ($1)', [config.schoolName]);
    console.log(`Đã tạo trường: ${config.schoolName}`);
  } else {
    throw new Error('Database đã có nhiều trường. Không tự thay đổi dữ liệu.');
  }
} finally {
  await pool.end();
}
