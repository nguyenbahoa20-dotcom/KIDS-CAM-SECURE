import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.NODE_ENV = 'test';
process.env.PORT ??= '3101';
process.env.DATABASE_URL = 'postgres://postgres:testpass@localhost:5433/kidscam_test';
process.env.SESSION_SECRET ??= 'test-secret';
process.env.SCHOOL_NAME ??= 'Test School';

let seenUrl = '';
let seenCookie: string | undefined;
const upstream: Server = createServer((req, res) => {
  seenUrl = req.url ?? '';
  seenCookie = req.headers.cookie;
  res.writeHead(200, { 'Content-Type': 'video/mp4; test=1' });
  res.end('video-test-content');
});
await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
const upstreamPort = (upstream.address() as AddressInfo).port;
const upstreamBase = `http://127.0.0.1:${upstreamPort}`;
process.env.CAMERA_STREAM_BASE = upstreamBase;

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
  await pool.query("INSERT INTO cameras (id, class_id, name, rtsp_ref) VALUES (10, 1, 'Camera lớp A', 'lop-la-cam1'), (20, 2, 'Camera lớp B', 'lop-b-cam2')");
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'phu-huynh@camera.test', password: 'mat-khau-test' }) });
  assert.equal(login.status, 200);
  parentCookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
});

after(async () => {
  await pool.query('TRUNCATE sessions, access_logs, parent_child, children, cameras, classes, users, schools RESTART IDENTITY CASCADE');
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
  await pool.end();
});

const authorized = (path: string) => fetch(`${base}${path}`, { headers: { Cookie: parentCookie } });

async function streamUrl(): Promise<string> {
  const response = await authorized('/api/cameras/10/stream');
  assert.equal(response.status, 200);
  const payload = await response.json() as { url: string; expiresAt: string };
  assert.ok(Date.parse(payload.expiresAt) > Date.now());
  assert.match(payload.url, /^\/api\/streams\//);
  return payload.url;
}

test('Danh sách chỉ trả camera được phép và luồng chuyển tiếp đúng nội dung', async () => {
  const cameras = await (await authorized('/api/cameras')).json() as Array<Record<string, unknown>>;
  assert.deepEqual(cameras, [{ id: 10, name: 'Camera lớp A', classId: 1 }]);
  assert.equal(JSON.stringify(cameras).includes('lop-la-cam1'), false);
  const response = await fetch(`${base}${await streamUrl()}`, { headers: { Cookie: parentCookie } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'video/mp4; test=1');
  assert.equal(await response.text(), 'video-test-content');
  assert.equal(new URL(seenUrl, upstreamBase).searchParams.get('src'), 'lop-la-cam1');
  assert.equal(seenCookie, undefined);
});

test('Phụ huynh lớp A không xem được luồng lớp B', async () => {
  assert.equal((await authorized('/api/cameras/20/stream')).status, 404);
});

test('Token chỉ được dùng một lần', async () => {
  const path = await streamUrl();
  assert.equal((await fetch(`${base}${path}`)).status, 200);
  assert.equal((await fetch(`${base}${path}`)).status, 404);
});

test('go2rtc ngừng hoạt động trả 502 và không lộ thông tin nội bộ', async () => {
  const path = await streamUrl();
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
  const response = await fetch(`${base}${path}`);
  assert.equal(response.status, 502);
  const body = await response.text();
  assert.equal(body.includes(upstreamBase), false);
  assert.equal(body.includes('lop-la-cam1'), false);
});

test('Chưa đăng nhập không xem được danh sách camera', async () => {
  assert.equal((await fetch(`${base}/api/cameras`)).status, 401);
});