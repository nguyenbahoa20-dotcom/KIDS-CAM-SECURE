import './test-env.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

process.env.NODE_ENV = 'test';
process.env.PORT ??= '3102';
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
let adminCookie = '';
before(async () => {
  await pool.query('TRUNCATE sessions, access_logs, parent_child, children, cameras, classes, users, schools RESTART IDENTITY CASCADE');
  await pool.query("INSERT INTO schools (name) VALUES ('Truong test')");
  await pool.query("INSERT INTO classes (name, school_id) VALUES ('Lop test', 1)");
  const hash = await hashPassword('mat-khau-audit-test');
  await pool.query('INSERT INTO users (email,password_hash,role) VALUES ($1,$2,$3),($4,$2,$5)', ['parent@audit.test', hash, 'parent', 'admin@audit.test', 'admin']);
  await pool.query("INSERT INTO children (name,class_id) VALUES ('Be test',1)");
  await pool.query('INSERT INTO parent_child VALUES (1,1)');
  await pool.query("INSERT INTO cameras (class_id,name,rtsp_ref) VALUES (1,'Cam','rtsp://private')");
  server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const [email, setter] of [['parent@audit.test', (c: string) => parentCookie = c], ['admin@audit.test', (c: string) => adminCookie = c]] as const) {
    const r = await fetch(`${base}/api/auth/login`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({email,password:'mat-khau-audit-test'}) });
    setter((r.headers.get('set-cookie') ?? '').split(';')[0]);
  }
});
after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); await pool.end(); });
test('phụ huynh xin camera ngoài quyền ghi lần từ chối', async () => {
  const r = await fetch(`${base}/api/cameras/999/stream`, {headers:{cookie:parentCookie}}); assert.equal(r.status,404);
  const logs = await pool.query("SELECT allowed,target FROM access_logs WHERE action='camera_stream' AND user_id=1");
  assert.ok(logs.rows.some((x: {allowed:boolean;target:string}) => !x.allowed && x.target === 'camera:999'));
});
test('admin lấy được log, phụ huynh bị 403', async () => {
  assert.equal((await fetch(`${base}/api/admin/logs`,{headers:{cookie:adminCookie}})).status,200);
  assert.equal((await fetch(`${base}/api/admin/logs`,{headers:{cookie:parentCookie}})).status,403);
});
test('log không chứa mật khẩu hoặc session id', async () => {
  const rows = await pool.query('SELECT * FROM access_logs'); const contents = JSON.stringify(rows.rows);
  assert.equal(contents.includes('mat-khau-audit-test'),false);
  const sessions = await pool.query('SELECT id FROM sessions');
  for (const row of sessions.rows) assert.equal(contents.includes(row.id),false);
});
