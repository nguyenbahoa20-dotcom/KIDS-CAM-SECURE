import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.PORT ??= '3101';
process.env.DATABASE_URL ??= 'postgres://postgres:testpass@localhost:5433/kidscam_test';
process.env.SESSION_SECRET ??= 'test-secret';
process.env.SCHOOL_NAME ??= 'Test School';

const { pool, initDb } = await import('./db.js');
const { canViewCamera } = await import('./access.js');

before(async () => {
  await initDb();
  await pool.query('TRUNCATE access_logs, parent_child, children, cameras, classes, users, schools RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO schools (id, name) VALUES (1, 'Trường A')`);
  await pool.query(`INSERT INTO classes (id, name, school_id) VALUES (1, 'Lớp A', 1), (2, 'Lớp B', 1)`);
  await pool.query(`INSERT INTO cameras (id, class_id, name, rtsp_ref) VALUES (10, 1, 'Cam A', 'ref-a'), (20, 2, 'Cam B', 'ref-b')`);
  await pool.query(`INSERT INTO users (id, email, password_hash, role) VALUES (1, 'pa@x.test', 'x', 'parent'), (2, 'pn@x.test', 'x', 'parent'), (3, 'ad@x.test', 'x', 'admin')`);
  await pool.query(`INSERT INTO children (id, name, class_id) VALUES (100, 'Bé A', 1)`);
  await pool.query(`INSERT INTO parent_child (parent_id, child_id) VALUES (1, 100)`);
});

after(async () => { await pool.end(); });

test('phụ huynh lớp A xem được camera lớp A', async () => {
  assert.equal(await canViewCamera(1, 10), true);
});

test('phụ huynh lớp A không xem được camera lớp B', async () => {
  assert.equal(await canViewCamera(1, 20), false);
});

test('phụ huynh chưa liên kết trẻ không xem được camera nào', async () => {
  assert.equal(await canViewCamera(2, 10), false);
  assert.equal(await canViewCamera(2, 20), false);
});

test('admin xem được camera trong trường', async () => {
  assert.equal(await canViewCamera(3, 10), true);
  assert.equal(await canViewCamera(3, 20), true);
});

test('camera không tồn tại trả về false', async () => {
  assert.equal(await canViewCamera(1, 999), false);
});