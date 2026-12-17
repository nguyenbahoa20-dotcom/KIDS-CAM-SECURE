import { initDb, pool } from './db.js';

try {
  await initDb();
  console.log('Đã tạo cấu trúc database Kids-Cam. Hãy tạo đúng một trường và ít nhất một lớp trước khi chạy server.');
} finally {
  await pool.end();
}
