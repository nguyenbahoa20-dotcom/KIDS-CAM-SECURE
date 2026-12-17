import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import pg from 'pg';
import { createHmac, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { digestToken, encryptSecret, hashPassword, newToken } from '../src/security.js';
import { cameraPath } from '../src/media.js';

const { Pool } = pg;
const databaseUrl = process.env.TEST_DATABASE_URL;
const serverDir = fileURLToPath(new URL('..', import.meta.url));

function totpCode(secret, at = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0; let value = 0; const bytes = [];
  for (const char of secret) {
    value = (value << 5) | alphabet.indexOf(char); bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const digest = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('PostgreSQL API enforces per-parent camera grants, ticket scope, publisher tokens, and revoke', { skip: !databaseUrl }, async t => {
  const databaseName = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
  assert.match(databaseName, /(?:^|_)test$/i, 'TEST_DATABASE_URL must point to a database whose name ends in test');
  const appKey = 'integration-test-app-key-32-bytes!!';
  const pool = new Pool({ connectionString: databaseUrl });
  await pool.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='kidscam_app') THEN
      CREATE ROLE kidscam_app NOLOGIN;
    END IF;
  END $$`);
  const migration = spawnSync(process.execPath, ['src/migrate.js'], {
    cwd: serverDir, encoding: 'utf8', env: { ...process.env, DATABASE_URL: databaseUrl, APP_KEY: appKey }
  });
  assert.equal(migration.status, 0, migration.stderr || migration.stdout);
  const runtimePrivileges = await pool.query(`SELECT has_schema_privilege('kidscam_app','public','CREATE') AS can_create,
    has_table_privilege('kidscam_app','users','SELECT') AS can_read_users,
    has_table_privilege('kidscam_app','users','INSERT') AS can_insert_users,
    has_sequence_privilege('kidscam_app','audit_events_id_seq','USAGE') AS can_use_audit_sequence`);
  assert.deepEqual(runtimePrivileges.rows[0], {
    can_create: false, can_read_users: true, can_insert_users: true, can_use_audit_sequence: true
  }, 'runtime database role may perform application DML but cannot create schema objects');
  const fixture = { schoolIds: [] };
  let child; let base; let adminToken; let parentAToken; let parentBToken; let parentAId; let mediaControlServer;
  const mediaKickRequests = [];
  const mediaWhepRequests = [];
  const whepReaderId = randomUUID();
  try {
    const schoolA = (await pool.query("INSERT INTO schools(name,viewing_start,viewing_end) VALUES('Integration School A','00:00','23:59') RETURNING id")).rows[0].id;
    const schoolB = (await pool.query("INSERT INTO schools(name,viewing_start,viewing_end) VALUES('Integration School B','00:00','23:59') RETURNING id")).rows[0].id;
    fixture.schoolIds.push(schoolA, schoolB);
    const addUser = async (school, email, role) => {
      const id = randomUUID(); const token = newToken();
      await pool.query(`INSERT INTO users(id,school_id,email,password_hash,role,mfa_enabled,mfa_secret_ciphertext)
        VALUES($1,$2,$3,'test-only-hash',$4,true,$5)`, [id, school, email, role, encryptSecret('TESTSEED', appKey)]);
      await pool.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval \'1 hour\')', [digestToken(token), id]);
      return { id, token };
    };
    const admin = await addUser(schoolA, 'admin@example.test', 'admin');
    const parentA = await addUser(schoolA, 'parent-a@example.test', 'parent');
    const parentB = await addUser(schoolA, 'parent-b@example.test', 'parent');
    const foreignAdmin = await addUser(schoolB, 'admin-c@example.test', 'admin');
    const foreignParent = await addUser(schoolB, 'parent-c@example.test', 'parent');
    const pendingParentId = randomUUID(); const pendingParentToken = newToken(); const pendingParentPassword = 'Enrollment test pass #2026';
    await pool.query(`INSERT INTO users(id,school_id,email,password_hash,role) VALUES($1,$2,$3,$4,'parent')`,
      [pendingParentId, schoolA, 'pending-parent@example.test', await hashPassword(pendingParentPassword)]);
    await pool.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval \'1 hour\')',
      [digestToken(pendingParentToken), pendingParentId]);
    parentAId = parentA.id;
    adminToken = admin.token; parentAToken = parentA.token; parentBToken = parentB.token;
    const addCamera = async (school, name) => {
      const id = randomUUID();
      await pool.query('INSERT INTO cameras(id,school_id,name,enabled) VALUES($1,$2,$3,true)', [id, school, name]);
      return id;
    };
    const cameraA = await addCamera(schoolA, 'Test A');
    const cameraB = await addCamera(schoolA, 'Test B');
    const cameraC = await addCamera(schoolB, 'Test C');
    await pool.query(`INSERT INTO camera_grants(school_id,user_id,camera_id,granted_by,relationship_verified_at,relationship_verified_by)
      VALUES($1,$2,$3,$4,now(),$4),($1,$5,$6,$4,now(),$4),($7,$8,$9,$10,now(),$10)`,
    [schoolA, parentA.id, cameraA, admin.id, parentB.id, cameraB, schoolB, foreignParent.id, cameraC,
      foreignAdmin.id]);

    const passwordChangeUserId = randomUUID(); const passwordChangeToken = newToken();
    const passwordChangeSecret = 'JBSWY3DPEHPK3PXP'; const passwordChangeCurrent = 'Current test passphrase #2026';
    await pool.query(`INSERT INTO users(id,school_id,email,password_hash,role,mfa_enabled,mfa_secret_ciphertext)
      VALUES($1,$2,'password-change@example.test',$3,'parent',true,$4)`,
    [passwordChangeUserId, schoolA, await hashPassword(passwordChangeCurrent), encryptSecret(passwordChangeSecret, appKey)]);
    const passwordChangeSessionHash = digestToken(passwordChangeToken);
    await pool.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval \'1 hour\')', [passwordChangeSessionHash, passwordChangeUserId]);
    await pool.query(`INSERT INTO camera_grants(school_id,user_id,camera_id,granted_by,relationship_verified_at,relationship_verified_by)
      VALUES($1,$2,$3,$4,now(),$4)`, [schoolA, passwordChangeUserId, cameraA, admin.id]);
    await pool.query(`INSERT INTO media_view_sessions(school_id,user_id,camera_id,auth_session_hash,expires_at)
      VALUES($1,$2,$3,$4,now()+interval '1 hour')`, [schoolA, passwordChangeUserId, cameraA, passwordChangeSessionHash]);

    const publisherToken = newToken();
    await pool.query('INSERT INTO camera_ingest_credentials(camera_id,school_id,secret_hash) VALUES($1,$2,$3)', [cameraA, schoolA, digestToken(publisherToken)]);

    const portServer = createServer();
    const port = await new Promise((resolve, reject) => {
      portServer.once('error', reject); portServer.listen(0, '127.0.0.1', () => resolve(portServer.address().port));
    });
    await new Promise(resolve => portServer.close(resolve));
    base = `http://127.0.0.1:${port}`;
    mediaControlServer = createHttpServer(async (req, res) => {
      if (req.url?.startsWith('/cam-')) {
        mediaWhepRequests.push({ method: req.method, url: req.url });
        const match = /^\/(cam-[0-9a-f-]+)\/whep$/i.exec(req.url);
        const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
        if (!match || !token || !['OPTIONS', 'POST'].includes(req.method)) { res.writeHead(401).end(); return; }
        const authBody = { action: 'read', protocol: 'webrtc', path: match[1], token,
          ...(req.method === 'POST' ? { id: whepReaderId } : {}) };
        const auth = await fetch(`${base}/api/v1/media/auth`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(authBody) });
        if (auth.status !== 204) { res.writeHead(401).end(); return; }
        if (req.method === 'OPTIONS') {
          res.writeHead(200, { Link: '<stun:stun.example.test:3478>; rel="ice-server"', Allow: 'OPTIONS, POST', 'Access-Control-Allow-Origin': base });
          res.end(); return;
        }
        const chunks = []; for await (const chunk of req) chunks.push(chunk);
        const offer = Buffer.concat(chunks).toString('utf8');
        if (!offer.includes('m=video')) { res.writeHead(400).end(); return; }
        res.writeHead(201, { 'Content-Type': 'application/sdp', Location: `/${match[1]}/whep/${whepReaderId}`, 'Access-Control-Allow-Origin': base });
        res.end('v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\na=rtpmap:96 H264/90000\r\n');
        return;
      }
      const expectedAuth = `Basic ${Buffer.from('test-control:test-control-secret').toString('base64')}`;
      if (req.headers.authorization !== expectedAuth) { res.writeHead(401).end(); return; }
      if (req.method === 'POST' && req.url?.startsWith('/v3/webrtcsessions/kick/')) {
        mediaKickRequests.push(req.url);
        res.writeHead(200).end('{}');
        return;
      }
      res.writeHead(404).end();
    });
    const mediaApiPort = await new Promise((resolve, reject) => {
      mediaControlServer.once('error', reject);
      mediaControlServer.listen(0, '127.0.0.1', () => resolve(mediaControlServer.address().port));
    });
    const childEnv = {
      ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), DATABASE_URL: databaseUrl,
      APP_KEY: appKey, PUBLIC_ORIGIN: base, PUBLIC_MEDIA_BASE_URL: base,
      SCHOOL_TIMEZONE: 'Asia/Ho_Chi_Minh',
      MEDIA_ADAPTER_ENABLED: 'true', MEDIA_AUTH_ALLOWED_IP: '127.0.0.1',
      MEDIA_API_URL: `http://127.0.0.1:${mediaApiPort}`, MEDIA_API_USER: 'test-control', MEDIA_API_PASSWORD: 'test-control-secret',
      MEDIA_WHEP_PROXY_URL: `http://127.0.0.1:${mediaApiPort}`
    };
    child = spawn(process.execPath, ['src/index.js'], { cwd: serverDir, env: childEnv, stdio: 'ignore' });
    t.after(async () => {
      child?.kill('SIGTERM');
      await new Promise(resolve => { if (!child || child.exitCode !== null) return resolve(); child.once('exit', resolve); setTimeout(resolve, 3000).unref(); });
      if (mediaControlServer?.listening) await new Promise(resolve => mediaControlServer.close(resolve));
      await pool.query('DELETE FROM schools WHERE id=ANY($1::uuid[])', [fixture.schoolIds]).catch(() => {});
      await pool.end();
    });

    let ready = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (child.exitCode !== null) assert.fail(`API exited early with code ${child.exitCode}`);
      try { const response = await fetch(`${base}/health/ready`); if (response.ok) { ready = true; break; } } catch { /* wait for listener */ }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.equal(ready, true, 'API should become ready');

    const request = (path, token, options = {}) => fetch(`${base}${path}`, {
      ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}), Cookie: `kidscam_session=${encodeURIComponent(token)}`, Origin: base }
    });
    const passwordChangeOtp = totpCode(passwordChangeSecret, Math.floor(Date.now() / 30_000) * 30_000 + 1000);
    const unchangedPassword = await request('/api/v1/auth/change-password', passwordChangeToken, { method: 'POST',
      body: JSON.stringify({ currentPassword: passwordChangeCurrent, otp: passwordChangeOtp, password: passwordChangeCurrent }) });
    assert.equal(unchangedPassword.status, 400, 'password change rejects reusing the current password');
    const badPasswordChange = await request('/api/v1/auth/change-password', passwordChangeToken, { method: 'POST',
      body: JSON.stringify({ currentPassword: 'wrong current password', otp: passwordChangeOtp, password: 'New test passphrase #2026' }) });
    assert.equal(badPasswordChange.status, 401, 'password change must reauthenticate the current password');
    const missingMfaChange = await request('/api/v1/auth/change-password', passwordChangeToken, { method: 'POST',
      body: JSON.stringify({ currentPassword: passwordChangeCurrent, password: 'New test passphrase #2026' }) });
    assert.equal(missingMfaChange.status, 401, 'password change must also require MFA for an enrolled account');
    const changedPassword = await request('/api/v1/auth/change-password', passwordChangeToken, { method: 'POST',
      body: JSON.stringify({ currentPassword: passwordChangeCurrent, otp: passwordChangeOtp, password: 'New test passphrase #2026' }) });
    assert.equal(changedPassword.status, 200, `reauthenticated password change should succeed: ${await changedPassword.clone().text()}`);
    assert.equal((await changedPassword.json()).status, 'password_changed_sign_in_again');
    assert.match(changedPassword.headers.get('set-cookie') || '', /kidscam_session=;/, 'password change clears the old session cookie');
    assert.equal((await request('/api/v1/me', passwordChangeToken)).status, 401, 'password change revokes existing sessions');
    const revokedView = await pool.query('SELECT revoked_at FROM media_view_sessions WHERE user_id=$1', [passwordChangeUserId]);
    assert.ok(revokedView.rows[0]?.revoked_at, 'password change revokes active media sessions');
    const setupMfa = await request('/api/v1/auth/mfa/setup', pendingParentToken, { method: 'POST', body: JSON.stringify({ password: pendingParentPassword }) });
    assert.equal(setupMfa.status, 200, 'MFA enrollment requires and accepts password reauthentication');
    const mfaSetup = await setupMfa.json();
    assert.match(mfaSetup.secret, /^[A-Z2-7]{32}$/);
    const confirmMfa = await request('/api/v1/auth/mfa/confirm', pendingParentToken, { method: 'POST', body: JSON.stringify({ code: totpCode(mfaSetup.secret) }) });
    assert.equal(confirmMfa.status, 200, 'a valid TOTP should enable MFA');
    assert.equal((await confirmMfa.json()).status, 'mfa_enabled');
    assert.match(confirmMfa.headers.get('set-cookie') || '', /kidscam_session=;/, 'MFA enrollment clears the pre-MFA session');
    assert.equal((await request('/api/v1/me', pendingParentToken)).status, 401, 'pre-MFA session must be revoked');
    const issuedReset = await request(`/api/v1/admin/users/${pendingParentId}/password-reset`, adminToken,
      { method: 'POST', body: JSON.stringify({ identityVerified: true }) });
    assert.equal(issuedReset.status, 201, 'admin password recovery requires a recorded identity verification attestation');
    const resetData = await issuedReset.json();
    assert.match(resetData.token, /^[A-Za-z0-9_-]{43}$/);
    const storedReset = await pool.query('SELECT token_hash FROM password_reset_tokens WHERE user_id=$1 AND consumed_at IS NULL', [pendingParentId]);
    assert.equal(storedReset.rowCount, 1);
    assert.deepEqual(storedReset.rows[0].token_hash, digestToken(resetData.token), 'database stores only the reset-token digest');
    const replacementPassword = 'Replacement passphrase #2026';
    const completeReset = await request('/api/v1/auth/complete-password-reset', '', { method: 'POST',
      body: JSON.stringify({ token: resetData.token, password: replacementPassword }) });
    assert.equal(completeReset.status, 200);
    assert.equal((await completeReset.json()).status, 'password_reset_complete');
    assert.equal((await request('/api/v1/auth/complete-password-reset', '', { method: 'POST',
      body: JSON.stringify({ token: resetData.token, password: replacementPassword }) })).status, 400,
    'password reset token is single-use');
    assert.equal((await request('/api/v1/me', pendingParentToken)).status, 401, 'password reset leaves pre-MFA sessions revoked');
    const preservedMfa = await pool.query('SELECT mfa_enabled,mfa_secret_ciphertext,mfa_last_counter FROM users WHERE id=$1', [pendingParentId]);
    assert.equal(preservedMfa.rows[0].mfa_enabled, true, 'password recovery must preserve MFA');
    assert.ok(preservedMfa.rows[0].mfa_secret_ciphertext);
    const replacementOtp = totpCode(mfaSetup.secret, (Number(preservedMfa.rows[0].mfa_last_counter) + 1) * 30_000 + 1000);
    const recoveredLogin = await request('/api/v1/auth/login', '', { method: 'POST', body: JSON.stringify({ email: 'pending-parent@example.test', password: replacementPassword, otp: replacementOtp }) });
    assert.equal(recoveredLogin.status, 200, `password recovery leaves the account usable with its existing MFA: ${await recoveredLogin.clone().text()}`);
    const recoveredToken = decodeURIComponent((recoveredLogin.headers.get('set-cookie') || '').split(';')[0].split('=').slice(1).join('='));
    assert.equal((await request(`/api/v1/admin/users/${pendingParentId}/reset-mfa`, adminToken,
      { method: 'POST', body: '{}' })).status, 400, 'MFA reset must require an identity verification attestation');
    const resetMfa = await request(`/api/v1/admin/users/${pendingParentId}/reset-mfa`, adminToken,
      { method: 'POST', body: JSON.stringify({ identityVerified: true }) });
    assert.equal(resetMfa.status, 200);
    assert.equal((await request('/api/v1/me', recoveredToken)).status, 401, 'admin MFA reset must revoke existing sessions');
    const mfaResetState = await pool.query('SELECT mfa_enabled,mfa_secret_ciphertext FROM users WHERE id=$1', [pendingParentId]);
    assert.equal(mfaResetState.rows[0].mfa_enabled, false);
    assert.equal(mfaResetState.rows[0].mfa_secret_ciphertext, null);
    const badInvite = await request('/api/v1/auth/accept-invite', '', { method: 'POST', body: JSON.stringify({ token: 'x'.repeat(43), password: 'short' }) });
    assert.equal(badInvite.status, 400);
    assert.equal((await badInvite.json()).error, 'invite_invalid_or_expired', 'unknown invite must be rejected before password hashing/policy checks');
    const inviteEmail = 'invited-parent@example.test'; const invitePassword = 'Invited parent pass #2026';
    const adminInvite = await request('/api/v1/admin/invites', adminToken, { method: 'POST', body: JSON.stringify({ email: 'new-admin@example.test', role: 'admin' }) });
    assert.equal(adminInvite.status, 400, 'admins cannot self-provision additional administrators via parent invites');
    const inviteResponse = await request('/api/v1/admin/invites', adminToken, { method: 'POST', body: JSON.stringify({ email: inviteEmail, role: 'parent' }) });
    assert.equal(inviteResponse.status, 201, 'admin should be able to create a single-use parent invite');
    assert.equal((await request('/api/v1/admin/invites/not-a-uuid', adminToken, { method: 'DELETE' })).status, 400,
      'invalid invite IDs should fail validation before reaching PostgreSQL');
    const inviteData = await inviteResponse.json();
    assert.match(inviteData.token, /^[A-Za-z0-9_-]{43}$/);
    const storedInvite = await pool.query('SELECT token_hash FROM invites WHERE id=$1', [inviteData.inviteId]);
    assert.deepEqual(storedInvite.rows[0].token_hash, digestToken(inviteData.token), 'database stores only the invite token digest');
    const acceptInvite = await request('/api/v1/auth/accept-invite', '', { method: 'POST', body: JSON.stringify({ token: inviteData.token, password: invitePassword }) });
    assert.equal(acceptInvite.status, 201);
    const invitedAgain = await request('/api/v1/auth/accept-invite', '', { method: 'POST', body: JSON.stringify({ token: inviteData.token, password: invitePassword }) });
    assert.equal(invitedAgain.status, 400, 'invite token must be single-use');
    const invitedLogin = await request('/api/v1/auth/login', '', { method: 'POST', body: JSON.stringify({ email: inviteEmail, password: invitePassword }) });
    assert.equal(invitedLogin.status, 200, 'accepted parent can sign in before completing MFA enrollment');
    const throttleKey = createHmac('sha256', createHmac('sha256', appKey).update('kidscam-auth-rate-limit-v1').digest())
      .update(`login-account\0${inviteEmail}`).digest();
    await pool.query(`INSERT INTO auth_rate_limits(scope,subject_hash,failures,window_started_at,blocked_until,updated_at)
      VALUES('login-account',$1,20,now(),now()+interval '15 minutes',now())`, [throttleKey]);
    const accountThrottledLogin = await request('/api/v1/auth/login', '', { method: 'POST', body: JSON.stringify({ email: inviteEmail, password: invitePassword }) });
    assert.equal(accountThrottledLogin.status, 429, 'account throttle blocks a correct password once the account bucket is active');
    await pool.query("DELETE FROM auth_rate_limits WHERE scope='login-account' AND subject_hash=$1", [throttleKey]);
    const invitedToken = decodeURIComponent((invitedLogin.headers.get('set-cookie') || '').split(';')[0].split('=').slice(1).join('='));
    const cameraListBeforeMfa = await request('/api/v1/cameras', invitedToken);
    assert.equal(cameraListBeforeMfa.status, 403, 'a parent must complete MFA before camera access');
    assert.equal((await cameraListBeforeMfa.json()).error, 'mfa_setup_required');
    for (let attempt = 1; attempt <= 8; attempt += 1) {
      const denied = await request('/api/v1/auth/login', '', { method: 'POST', body: JSON.stringify({ email: 'parent-a@example.test', password: 'incorrect-password-123' }) });
      assert.equal(denied.status, attempt < 8 ? 401 : 429, `failed login attempt ${attempt} should trigger the persistent IP throttle`);
    }
    assert.equal((await request('/api/v1/auth/login', '', { method: 'POST', body: JSON.stringify({ email: 'parent-a@example.test', password: 'incorrect-password-123' }) })).status, 429,
      'blocked IP should be denied before another password verification');
    const throttle = await pool.query("SELECT failures,blocked_until>now() AS active,octet_length(subject_hash) AS digest_bytes FROM auth_rate_limits WHERE scope='login-ip'");
    assert.equal(throttle.rowCount, 1);
    assert.equal(throttle.rows[0].failures, 8);
    assert.equal(throttle.rows[0].active, true);
    assert.equal(throttle.rows[0].digest_bytes, 32, 'rate limit table stores a fixed-size HMAC digest rather than an IP address');
    const accountThrottle = await pool.query("SELECT failures,COALESCE(blocked_until>now(),false) AS active,octet_length(subject_hash) AS digest_bytes FROM auth_rate_limits WHERE scope='login-account'");
    assert.equal(accountThrottle.rowCount, 1);
    assert.equal(accountThrottle.rows[0].failures, 8);
    assert.equal(accountThrottle.rows[0].active, false, 'account bucket records failures before its higher threshold');
    assert.equal(accountThrottle.rows[0].digest_bytes, 32, 'account limiter stores a fixed-size HMAC digest rather than an email address');
    const firstApi = child;
    firstApi.kill('SIGTERM');
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('API did not stop before rate-limit persistence check')), 5000);
      firstApi.once('exit', () => { clearTimeout(timeout); resolve(); });
    });
    child = spawn(process.execPath, ['src/index.js'], { cwd: serverDir, env: childEnv, stdio: 'ignore' });
    let restartedReady = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (child.exitCode !== null) assert.fail(`Restarted API exited early with code ${child.exitCode}`);
      try { const response = await fetch(`${base}/health/ready`); if (response.ok) { restartedReady = true; break; } } catch { /* wait for listener */ }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(restartedReady, true, 'API should restart against the same database');
    assert.equal((await request('/api/v1/auth/login', '', { method: 'POST', body: JSON.stringify({ email: 'parent-a@example.test', password: 'incorrect-password-123' }) })).status, 429,
      'blocked login must remain blocked after the API process restarts');
    const parentCameras = await request('/api/v1/cameras', parentAToken);
    assert.equal(parentCameras.status, 200);
    const parentCameraData = await parentCameras.json();
    assert.deepEqual(parentCameraData.cameras.map(camera => camera.id), [cameraA]);
    assert.equal(parentCameraData.snapshotEnabled, false, 'snapshot is disabled by default for parents');
    const parentBCameras = await request('/api/v1/cameras', parentBToken);
    assert.deepEqual((await parentBCameras.json()).cameras.map(camera => camera.id), [cameraB]);

    const schedule = await request('/api/v1/admin/settings', adminToken);
    assert.equal(schedule.status, 200);
    const initialSchedule = await schedule.json();
    assert.equal(initialSchedule.viewingStart, '00:00');
    assert.equal(initialSchedule.snapshotEnabled, false, 'school snapshot policy defaults off');
    const updatedSchedule = await request('/api/v1/admin/settings', adminToken, { method: 'PATCH', body: JSON.stringify({ timezone: 'UTC', viewingStart: '00:00', viewingEnd: '23:59', snapshotEnabled: false }) });
    assert.equal(updatedSchedule.status, 200);
    const updatedScheduleData = await updatedSchedule.json();
    assert.equal(updatedScheduleData.timezone, 'UTC');
    assert.equal(updatedScheduleData.snapshotEnabled, false);
    const parentProfile = await request('/api/v1/me', parentAToken);
    const parentProfileData = await parentProfile.json();
    assert.equal(parentProfileData.schoolTimezone, 'UTC', 'viewer watermark should use the school timezone');
    assert.equal(parentProfileData.snapshotEnabled, false);
    const invalidSchedule = await request('/api/v1/admin/settings', adminToken, { method: 'PATCH', body: JSON.stringify({ timezone: 'Asia/Ho_Chi_Minh', viewingStart: '17:00', viewingEnd: '07:30' }) });
    assert.equal(invalidSchedule.status, 400);

    await pool.query(`INSERT INTO media_view_sessions(school_id,user_id,camera_id,auth_session_hash,expires_at)
      SELECT $1,$2,$3,$4,now()+interval '10 minutes' FROM generate_series(1,50)`, [schoolB, foreignParent.id, cameraC,
      digestToken(foreignParent.token)]);

    const createView = await request(`/api/v1/cameras/${cameraA}/view-session`, parentAToken, { method: 'POST', body: '{}' });
    assert.equal(createView.status, 201, 'active-view cap in another school must not block this school');
    const view = await createView.json();
    const authRead = (path, id, token = view.token) => request('/api/v1/media/auth', '', { method: 'POST', headers: { Cookie: '', 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'read', protocol: 'webrtc', path, token, ...(id ? { id } : {}) }) });
    const preflight = await authRead(cameraPath(cameraA));
    assert.equal(preflight.status, 204, 'WHEP OPTIONS policy check without reader ID should pass');
    const readerId = randomUUID();
    assert.equal((await authRead(cameraPath(cameraA), readerId)).status, 204);
    assert.equal((await authRead(cameraPath(cameraB), readerId)).status, 401, 'ticket must not cross cameras');

    const browserViewResponse = await request(`/api/v1/cameras/${cameraA}/view-session`, parentAToken, { method: 'POST', body: '{}' });
    assert.equal(browserViewResponse.status, 201);
    const browserView = await browserViewResponse.json();
    const snapshotPath = `/api/v1/cameras/${cameraA}/view-session/${browserView.sessionId}/snapshot`;
    assert.equal((await request(snapshotPath, parentAToken, { method: 'POST', body: '{}' })).status, 403,
      'snapshot API rejects requests while school policy is off');
    const enableSnapshots = await request('/api/v1/admin/settings', adminToken, { method: 'PATCH', body: JSON.stringify({ timezone: 'UTC', viewingStart: '00:00', viewingEnd: '23:59', snapshotEnabled: true }) });
    assert.equal(enableSnapshots.status, 200);
    assert.equal((await request(snapshotPath, parentAToken, { method: 'POST', body: '{}' })).status, 204,
      'an authorized viewer may record a local snapshot request for its active camera session');
    assert.equal((await request(snapshotPath, parentBToken, { method: 'POST', body: '{}' })).status, 404,
      'another parent cannot discover or use a snapshot action against this session');
    assert.equal((await pool.query(`SELECT count(*)::int AS total FROM audit_events
      WHERE actor_user_id=$1 AND event_type='media.snapshot.requested' AND target_id=$2`, [parentA.id, cameraA])).rows[0].total, 1,
    'the server audits the request without receiving image data');
    const mediaPath = `/cam-${cameraA}/whep`;
    const corsPreflight = await fetch(`${base}${mediaPath}`, { method: 'OPTIONS', headers: { Origin: base,
      'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
    assert.equal(corsPreflight.status, 204);
    assert.equal(mediaWhepRequests.length, 0, 'browser CORS preflight must not reach MediaMTX');
    const ice = await fetch(`${base}${mediaPath}`, { method: 'OPTIONS', headers: { Origin: base, Authorization: `Bearer ${browserView.token}` } });
    assert.equal(ice.status, 200, 'ticketed WHEP OPTIONS should proxy to the media API');
    assert.match(ice.headers.get('link') || '', /stun:stun\.example\.test:3478/);
    const audioOffer = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
    const deniedAudio = await fetch(`${base}${mediaPath}`, { method: 'POST', headers: { Origin: base, Authorization: `Bearer ${browserView.token}`, 'Content-Type': 'application/sdp' }, body: audioOffer });
    assert.equal(deniedAudio.status, 400, 'WHEP proxy must refuse audio offers');
    assert.equal(mediaWhepRequests.filter(item => item.method === 'POST').length, 0, 'audio offer must not be forwarded upstream');
    const videoOffer = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\na=rtpmap:96 H264/90000\r\n';
    const answer = await fetch(`${base}${mediaPath}`, { method: 'POST', headers: { Origin: base, Authorization: `Bearer ${browserView.token}`, 'Content-Type': 'application/sdp', Accept: 'application/sdp' }, body: videoOffer });
    assert.equal(answer.status, 201, 'valid video-only WHEP offer should be forwarded after ticket authorization');
    assert.equal(answer.headers.get('location'), `/${cameraPath(cameraA)}/whep/${whepReaderId}`);
    assert.match(await answer.text(), /^v=0\r?\n/);
    assert.equal((await request(`/api/v1/cameras/${cameraA}/view-session/${browserView.sessionId}`, parentAToken, { method: 'DELETE' })).status, 204);
    assert.equal((await request(`/api/v1/cameras/${cameraA}/view-session/${view.sessionId}`, parentAToken, { method: 'DELETE' })).status, 204);

    const publish = (camera, token) => request('/api/v1/media/auth', '', { method: 'POST', headers: { Cookie: '', 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'publish', protocol: 'webrtc', path: cameraPath(camera), token }) });
    assert.equal((await publish(cameraA, publisherToken)).status, 204);
    assert.equal((await publish(cameraB, publisherToken)).status, 401, 'publisher credential must not cross cameras');

    const secondViewResponse = await request(`/api/v1/cameras/${cameraA}/view-session`, parentAToken, { method: 'POST', body: '{}' });
    assert.equal(secondViewResponse.status, 201);
    const secondView = await secondViewResponse.json();
    const secondReaderId = randomUUID();
    assert.equal((await authRead(cameraPath(cameraA), secondReaderId, secondView.token)).status, 204);
    await pool.query('UPDATE camera_grants SET relationship_verified_at=NULL,relationship_verified_by=NULL WHERE user_id=$1 AND camera_id=$2', [parentA.id, cameraA]);
    const revokeDeadline = Date.now() + 7000;
    let revokedBySweep = false;
    while (Date.now() < revokeDeadline) {
      const state = await pool.query('SELECT revoked_at FROM media_view_sessions WHERE id=$1', [secondView.sessionId]);
      if (state.rows[0]?.revoked_at) { revokedBySweep = true; break; }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.equal(revokedBySweep, true, 'sweeper must revoke an active view when relationship verification is removed');
    const kickDeadline = Date.now() + 5000;
    while (Date.now() < kickDeadline && !mediaKickRequests.includes(`/v3/webrtcsessions/kick/${secondReaderId}`)) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(mediaKickRequests.includes(`/v3/webrtcsessions/kick/${secondReaderId}`), 'sweeper must kick the revoked live WebRTC reader through the authenticated MediaMTX API');
    await pool.query('UPDATE camera_grants SET relationship_verified_at=now(),relationship_verified_by=$3 WHERE user_id=$1 AND camera_id=$2', [parentA.id, cameraA, admin.id]);

    const cors = await fetch(`${base}/cam-${cameraA}/whep`, { method: 'OPTIONS', headers: { Origin: base, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
    assert.equal(cors.status, 204);
    assert.equal(cors.headers.get('access-control-allow-origin'), base);

    const finalViewResponse = await request(`/api/v1/cameras/${cameraA}/view-session`, parentAToken, { method: 'POST', body: '{}' });
    assert.equal(finalViewResponse.status, 201);
    const finalView = await finalViewResponse.json();
    const finalReaderId = randomUUID();
    assert.equal((await authRead(cameraPath(cameraA), finalReaderId, finalView.token)).status, 204);
    const disableSnapshots = await request('/api/v1/admin/settings', adminToken, { method: 'PATCH', body: JSON.stringify({ timezone: 'UTC', viewingStart: '00:00', viewingEnd: '23:59', snapshotEnabled: false }) });
    assert.equal(disableSnapshots.status, 200);
    assert.equal((await request(`/api/v1/cameras/${cameraA}/view-session/${finalView.sessionId}/snapshot`, parentAToken,
      { method: 'POST', body: '{}' })).status, 403, 'server policy immediately disables snapshot requests');
    const reenableSnapshots = await request('/api/v1/admin/settings', adminToken, { method: 'PATCH', body: JSON.stringify({ timezone: 'UTC', viewingStart: '00:00', viewingEnd: '23:59', snapshotEnabled: true }) });
    assert.equal(reenableSnapshots.status, 200);
    const revoked = await request(`/api/v1/admin/cameras/${cameraA}/grants/${parentAId}`, adminToken, { method: 'DELETE' });
    assert.equal(revoked.status, 204);
    assert.equal((await authRead(cameraPath(cameraA), finalReaderId, finalView.token)).status, 401, 'revoked grant must reject an existing reader ticket');
    assert.equal((await request(`/api/v1/cameras/${cameraA}/view-session/${finalView.sessionId}/snapshot`, parentAToken,
      { method: 'POST', body: '{}' })).status, 404, 'a revoked camera grant cannot discover or create a snapshot audit event');
    const noLongerListed = await request('/api/v1/cameras', parentAToken);
    assert.deepEqual((await noLongerListed.json()).cameras, []);
    assert.equal((await request(`/api/v1/cameras/${cameraC}/view-session`, parentAToken, { method: 'POST', body: '{}' })).status, 404, 'cross-school camera must remain hidden');
  } finally {
    if (!child) {
      await pool.query('DELETE FROM schools WHERE id=ANY($1::uuid[])', [fixture.schoolIds]).catch(() => {});
      await pool.end();
    }
  }
});
