import './test-env.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

let markStreamStarted!: () => void;
let markStreamClosed!: () => void;
const streamStarted = new Promise<void>(resolve => { markStreamStarted = resolve; });
const streamClosed = new Promise<void>(resolve => { markStreamClosed = resolve; });
const fakeGo2rtc = createServer((_req, res) => {
  markStreamStarted();
  res.writeHead(200, { 'Content-Type': 'video/mp4' });
  res.write('stream-start');
  res.on('close', markStreamClosed);
});
await new Promise<void>(resolve => fakeGo2rtc.listen(0, '127.0.0.1', resolve));
process.env.CAMERA_STREAM_BASE = `http://127.0.0.1:${(fakeGo2rtc.address() as AddressInfo).port}`;
const { pool } = await import('./db.js');
const { app } = await import('./index.js');
const { hashPassword } = await import('./auth.js');
let server: Server;
let base = '';
let adminCookie = '';
let parentCookie = '';

before(async () => {
  await pool.query('TRUNCATE sessions, invitations, access_logs, parent_child, children, cameras, classes, users, schools RESTART IDENTITY CASCADE');
  await pool.query("INSERT INTO schools (name) VALUES ('Trường thử nghiệm')");
  await pool.query("INSERT INTO classes (name, school_id) VALUES ('Lớp Lá', 1), ('Lớp Chồi', 1)");
  const passwordHash = await hashPassword('mat-khau-kiem-thu-dai');
  await pool.query("INSERT INTO users (email, password_hash, role, name) VALUES ('admin@test.invalid', $1, 'admin', 'Admin test')", [passwordHash]);
  await pool.query("INSERT INTO users (email, password_hash, role, name) VALUES ('parent@test.invalid', $1, 'parent', 'Parent test')", [passwordHash]);
  await pool.query("INSERT INTO children (name, class_id) VALUES ('Bé thử', 1)");
  await pool.query("INSERT INTO parent_child (parent_id, child_id) VALUES (2, 1)");
  await pool.query("INSERT INTO cameras (class_id, name, rtsp_ref) VALUES (1, 'Camera Lá', 'la1-cam1'), (2, 'Camera Chồi', 'choi-cam1')");
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const [email, save] of [['admin@test.invalid', (cookie: string) => adminCookie = cookie], ['parent@test.invalid', (cookie: string) => parentCookie = cookie]] as const) {
    const response = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'mat-khau-kiem-thu-dai' }) });
    assert.equal(response.status, 200);
    save((response.headers.get('set-cookie') ?? '').split(';')[0]);
  }
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await new Promise<void>(resolve => fakeGo2rtc.close(() => resolve()));
  await pool.end();
});

const adminRequest = (path: string, init: RequestInit = {}) => fetch(`${base}${path}`, { ...init, headers: { Cookie: adminCookie, ...(init.headers ?? {}) } });

test('chỉ admin mới được quản lý camera và hồ sơ', async () => {
  assert.equal((await adminRequest('/api/admin/classes')).status, 200);
  assert.equal((await fetch(`${base}/api/admin/classes`, { headers: { Cookie: parentCookie } })).status, 403);
});

test('camera chỉ nhận tên luồng, không nhận URL RTSP tùy ý', async () => {
  const denied = await adminRequest('/api/admin/cameras', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Không hợp lệ', classId: 1, streamName: 'rtsp://user:secret@camera' }) });
  assert.equal(denied.status, 400);
  const accepted = await adminRequest('/api/admin/cameras', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Camera mới', classId: 1, streamName: 'la1-cam2' }) });
  assert.equal(accepted.status, 201);
});

test('lời mời một lần kích hoạt phụ huynh và chỉ cấp quyền theo hồ sơ trẻ', async () => {
  const response = await adminRequest('/api/admin/invitations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Phụ huynh mới', email: 'new-parent@test.invalid', childIds: [1] }) });
  assert.equal(response.status, 201);
  const { invitationToken } = await response.json() as { invitationToken: string };
  const stored = await pool.query('SELECT token_hash, used_at FROM invitations');
  assert.equal(stored.rows.length, 1);
  assert.notEqual(stored.rows[0].token_hash, invitationToken);
  assert.equal(stored.rows[0].used_at, null);

  const premature = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'new-parent@test.invalid', password: 'mat-khau-moi-dai' }) });
  assert.equal(premature.status, 401);
  const activate = () => fetch(`${base}/api/invitations/accept`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: invitationToken, password: 'mat-khau-moi-dai' }) });
  assert.equal((await activate()).status, 200);
  assert.equal((await activate()).status, 400);
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'new-parent@test.invalid', password: 'mat-khau-moi-dai' }) });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const cameras = await fetch(`${base}/api/cameras`, { headers: { Cookie: cookie } });
  assert.deepEqual(await cameras.json(), [{ id: 1, name: 'Camera Lá', classId: 1 }]);
});

test('tài khoản phụ huynh hiện có thêm được trẻ; thu hồi liên kết chặn token stream đang chờ', async () => {
  await pool.query("INSERT INTO children (name, class_id) VALUES ('Bé thứ hai', 2)");
  const added = await adminRequest('/api/admin/invitations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Parent test', email: 'parent@test.invalid', childIds: [2] }) });
  assert.equal(added.status, 200);
  assert.deepEqual(await added.json(), { linked: true, addedChildren: 1 });
  const pendingResponse = await fetch(`${base}/api/cameras/2/stream`, { headers: { Cookie: parentCookie } });
  assert.equal(pendingResponse.status, 200);
  const pending = await pendingResponse.json() as { url: string };
  const activeResponsePromise = fetch(`${base}${pending.url}`);
  await streamStarted;
  const activeResponse = await activeResponsePromise;
  const nextPendingResponse = await fetch(`${base}/api/cameras/2/stream`, { headers: { Cookie: parentCookie } });
  const nextPending = await nextPendingResponse.json() as { url: string };
  assert.equal((await adminRequest('/api/admin/parents/2/children/2', { method: 'DELETE' })).status, 204);
  assert.equal((await fetch(`${base}${nextPending.url}`)).status, 404);
  await streamClosed;
  await assert.rejects(() => activeResponse.arrayBuffer());
  const visible = await fetch(`${base}/api/cameras`, { headers: { Cookie: parentCookie } });
  assert.deepEqual(await visible.json(), [{ id: 1, name: 'Camera Lá', classId: 1 }]);
});

test('thu hồi phụ huynh vô hiệu hóa ngay phiên đăng nhập', async () => {
  const result = await adminRequest('/api/admin/parents');
  const parents = await result.json() as Array<{ id: number; email: string }>;
  const parent = parents.find(item => item.email === 'parent@test.invalid');
  assert.ok(parent);
  assert.equal((await adminRequest(`/api/admin/parents/${parent.id}/disable`, { method: 'POST' })).status, 204);
  assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Cookie: parentCookie } })).status, 401);
});
