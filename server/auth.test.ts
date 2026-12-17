import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

process.env.NODE_ENV = 'test';
process.env.PORT ??= '3101';
process.env.DATABASE_URL ??= 'postgres://postgres:testpass@localhost:5433/kidscam_test';
process.env.SESSION_SECRET ??= 'test-secret';
process.env.SCHOOL_NAME ??= 'Test School';

const { pool } = await import('./db.js');
const { app } = await import('./index.js');
const { hashPassword } = await import('./auth.js');

let server: Server;
let base = '';

before(async () => {
  await pool.query('TRUNCATE sessions, access_logs, parent_child, children, cameras, classes, users, schools RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO schools (id, name) VALUES (1, 'Trường A')`);
  await pool.query(`INSERT INTO classes (id, name, school_id) VALUES (1, 'Lớp A', 1)`);
  await pool.query('INSERT INTO users (id, email, password_hash, role) VALUES (1, $1, $2, $3)', ['ph@x.test', await hashPassword('dung-mat-khau'), 'parent']);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => { server.close(); await pool.end(); });

const login = (email: string, password: string) =>
  fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];

test('đăng nhập đúng trả về cookie HttpOnly và /me hoạt động', async () => {
  const res = await login('ph@x.test', 'dung-mat-khau');
  assert.equal(res.status, 200);
  const setCookie = res.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  const me = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookieOf(res) } });
  assert.equal(me.status, 200);
});

test('sai mật khẩu trả 401 với thông báo chung', async () => {
  const res = await login('ph@x.test', 'sai');
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'Email hoặc mật khẩu không đúng');
});

test('email không tồn tại cũng trả 401 giống hệt', async () => {
  const res = await login('khong-co@x.test', 'bat-ky');
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'Email hoặc mật khẩu không đúng');
});

test('sau 5 lần sai, mật khẩu đúng cũng bị chặn', async () => {
  for (let i = 0; i < 5; i++) await login('chan@x.test', 'sai');
  const res = await login('chan@x.test', 'dung-mat-khau');
  assert.equal(res.status, 401);
});

test('đăng xuất làm phiên không còn hiệu lực', async () => {
  const res = await login('ph@x.test', 'dung-mat-khau');
  const cookie = cookieOf(res);
  const out = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie } });
  assert.equal(out.status, 204);
  const me = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(me.status, 401);
});

test('phiên hết hạn bị từ chối', async () => {
  const res = await login('ph@x.test', 'dung-mat-khau');
  const cookie = cookieOf(res);
  await pool.query(`UPDATE sessions SET expires_at = now() - interval '1 minute'`);
  const me = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(me.status, 401);
});

test('không có cookie thì bị từ chối', async () => {
  assert.equal((await fetch(`${base}/api/auth/me`)).status, 401);
});