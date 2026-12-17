import './test-env.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

process.env.NODE_ENV = 'test';
process.env.PORT ??= '3104';
process.env.DATABASE_URL = 'postgres://postgres:testpass@localhost:5433/kidscam_test';
process.env.SESSION_SECRET = 'bi-mat-kiem-thu-dai-hon-32-ky-tu-000';
process.env.SCHOOL_NAME ??= 'Test School';
process.env.CAMERA_STREAM_BASE ??= 'http://127.0.0.1:1984';

const { pool } = await import('./db.js');
const { app } = await import('./index.js');
const { hashPassword } = await import('./auth.js');

let server: Server;
let base = '';

before(async () => {
  await pool.query('TRUNCATE sessions, access_logs, parent_child, children, cameras, classes, users, schools RESTART IDENTITY CASCADE');
  await pool.query("INSERT INTO schools (id, name) VALUES (1, 'Trường A')");
  await pool.query("INSERT INTO classes (id, name, school_id) VALUES (1, 'Lớp A', 1)");
  await pool.query('INSERT INTO users (id, email, password_hash, role, name) VALUES (1, $1, $2, $3, $4)', ['sec@test.invalid', await hashPassword('mat-khau-bao-mat-12'), 'parent', 'Phụ huynh kiểm thử']);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await pool.end();
});

test('phản hồi có các header bảo mật', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('cookie bị sửa chữ ký bị từ chối', async () => {
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'sec@test.invalid', password: 'mat-khau-bao-mat-12' }) });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const [, value] = cookie.split('=');
  const forged = `kidscam_session=${value.slice(0, -1)}${value.endsWith('0') ? '1' : '0'}`;
  assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Cookie: forged } })).status, 401);
  const genuine = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(genuine.status, 200);
  assert.equal((await genuine.json()).name, 'Phụ huynh kiểm thử');
});

test('body JSON quá 10kb bị từ chối', async () => {
  const big = JSON.stringify({ email: 'x', password: 'a'.repeat(11_000) });
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: big });
  assert.equal(res.status, 413);
});
