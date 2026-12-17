import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

process.env.NODE_ENV = 'test';
process.env.PORT ??= '3101';
process.env.DATABASE_URL = 'postgres://postgres:testpass@localhost:5433/kidscam_test';
process.env.SESSION_SECRET ??= 'test-secret';
process.env.SCHOOL_NAME ??= 'Test School';
process.env.CAMERA_STREAM_BASE = 'http://stream.test';

const { pool } = await import('./db.js');
const { app } = await import('./index.js');
const { hashPassword } = await import('./auth.js');

let server: Server;
let base = '';
let parentCookie = '';

before(async () => {
  await pool.query('TRUNCATE sessions, access_logs, parent_child, children, cameras, classes, users, schools RESTART IDENTITY CASCADE');
  await pool.query("INSERT INTO schools (id, name) VALUES (1, 'Trường A')");
  await pool.query("INSERT INTO classes (id, name, school_id) VALUES (1, 'Lớp A', 1), (2, 'Lớp B', 1)");
  const hash = await hashPassword('mat-khau-test');
  await pool.query('INSERT INTO users (id, email, password_hash, role) VALUES (1, $1, $2, $3)', ['phu-huynh@camera.test', hash, 'parent']);
  await pool.query("INSERT INTO children (id, name, class_id) VALUES (1, 'Bé A', 1)");
  await pool.query('INSERT INTO parent_child (parent_id, child_id) VALUES (1, 1)');
  await pool.query("INSERT INTO cameras (id, class_id, name, rtsp_ref) VALUES (10, 1, 'Camera lớp A', 'rtsp://secret'), (20, 2, 'Camera lớp B', 'rtsp://secret-b')");
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'phu-huynh@camera.test', password: 'mat-khau-test' }) });
  assert.equal(login.status, 200);
  parentCookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await pool.end();
});

const authorized = (path: string) => fetch(`${base}${path}`, { headers: { Cookie: parentCookie } });

test('danh sách chỉ trả trường công khai và camera lớp được phép', async () => {
  const response = await authorized('/api/cameras');
  assert.equal(response.status, 200);
  const cameras = await response.json() as Array<Record<string, unknown>>;
  assert.deepEqual(cameras, [{ id: 10, name: 'Camera lớp A', classId: 1 }]);
  assert.equal(JSON.stringify(cameras).includes('rtsp'), false);
});

test('phụ huynh lớp A gọi luồng lớp B nhận 404', async () => {
  assert.equal((await authorized('/api/cameras/20/stream')).status, 404);
});

test('luồng hợp lệ phát token dùng một lần', async () => {
  const response = await authorized('/api/cameras/10/stream');
  assert.equal(response.status, 200);
  const payload = await response.json() as { url: string; expiresAt: string };
  assert.ok(Date.parse(payload.expiresAt) > Date.now());
  const streamPath = new URL(payload.url).pathname;
  assert.equal((await fetch(`${base}${streamPath}`)).status, 200);
  assert.equal((await fetch(`${base}${streamPath}`)).status, 404);
});

test('không đăng nhập không xem được danh sách camera', async () => {
  assert.equal((await fetch(`${base}/api/cameras`)).status, 401);
});