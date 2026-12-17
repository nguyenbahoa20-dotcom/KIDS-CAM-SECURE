import './test-env.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.PORT = '3103';
process.env.DATABASE_URL = 'postgres://postgres:testpass@localhost:5433/kidscam_test';
process.env.SESSION_SECRET = 'test-secret';
process.env.SCHOOL_NAME = 'Test School';

const { pool, initDb } = await import('./db.js');
const { createUser } = await import('./cli.js');
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const adminEmail = `admin-${suffix}@test.invalid`;
const parentEmail = `parent-${suffix}@test.invalid`;
const missingClassEmail = `no-class-${suffix}@test.invalid`;
let classId: number;

before(async () => {
  await initDb();
  await pool.query('TRUNCATE sessions, access_logs, parent_child, children, cameras, classes, users, schools RESTART IDENTITY CASCADE');
  const school = await pool.query('INSERT INTO schools (name) VALUES ($1) RETURNING id', [`Test school ${suffix}`]);
  const klass = await pool.query('INSERT INTO classes (name, school_id) VALUES ($1, $2) RETURNING id', [`Test class ${suffix}`, school.rows[0].id]);
  classId = Number(klass.rows[0].id);
});

after(async () => {
  await pool.query('DELETE FROM parent_child WHERE parent_id IN (SELECT id FROM users WHERE email = ANY($1))', [[adminEmail, parentEmail, missingClassEmail]]);
  await pool.query('DELETE FROM children WHERE class_id = $1', [classId]);
  await pool.query('DELETE FROM users WHERE email = ANY($1)', [[adminEmail, parentEmail, missingClassEmail]]);
  await pool.query('DELETE FROM classes WHERE id = $1', [classId]);
  await pool.query('DELETE FROM schools WHERE name = $1', [`Test school ${suffix}`]);
  await pool.end();
});

test('tạo admin và chỉ lưu hash mật khẩu', async () => {
  const password = `Admin-${suffix}-Secret`;
  const id = await createUser({ role: 'admin', email: adminEmail, name: 'Quản trị viên', password });
  const row = await pool.query('SELECT password_hash FROM users WHERE id = $1', [id]);
  assert.equal(row.rowCount, 1);
  assert.notEqual(row.rows[0].password_hash, password);
  assert.match(row.rows[0].password_hash, /^\$2[aby]\$/);
  assert.equal(JSON.stringify(row.rows).includes(password), false);
});

test('từ chối email trùng', async () => {
  await assert.rejects(createUser({ role: 'admin', email: adminEmail, name: 'Trùng', password: `Admin-${suffix}-Another` }), /Email đã tồn tại/);
});

test('từ chối mật khẩu ngắn', async () => {
  await assert.rejects(createUser({ role: 'admin', email: `short-${suffix}@test.invalid`, name: 'Ngắn', password: 'short' }), /ít nhất 12 ký tự/);
});

test('từ chối parent khi lớp không tồn tại', async () => {
  await assert.rejects(createUser({ role: 'parent', email: missingClassEmail, name: 'Phụ huynh', password: `Parent-${suffix}-Secret`, childName: 'Bé An', classId: -1 }), /Lớp không tồn tại/);
  const row = await pool.query('SELECT 1 FROM users WHERE email = $1', [missingClassEmail]);
  assert.equal(row.rowCount, 0);
});

test('tạo parent, trẻ và liên kết với lớp tồn tại', async () => {
  const id = await createUser({ role: 'parent', email: parentEmail, name: 'Phụ huynh', password: `Parent-${suffix}-Secret`, childName: 'Bé Bình', classId });
  const linked = await pool.query('SELECT c.name FROM parent_child pc JOIN children c ON c.id = pc.child_id WHERE pc.parent_id = $1', [id]);
  assert.deepEqual(linked.rows, [{ name: 'Bé Bình' }]);
});
