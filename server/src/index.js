import express from 'express';
import pg from 'pg';
import { createHmac } from 'node:crypto';
import { createTotpSecret, decryptSecret, digestToken, encryptSecret, hashPassword, isWithinViewingWindow, matchTotpCounter, newToken, safeDigestEqual, verifyPassword } from './security.js';
import { cameraPath, isUuid, mediaRequest } from './media.js';
import { mediaPathStatuses } from './media-status.js';
import { publicMediaBaseUrl } from './media-config.js';
import { validViewingSchedule } from './schedule.js';
import { isVideoOnlyOffer } from './whep.js';

const { Pool } = pg;
const app = express();
const production = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || '127.0.0.1';
if (!process.env.DATABASE_URL || !process.env.APP_KEY || Buffer.byteLength(process.env.APP_KEY) < 32) throw new Error('Set DATABASE_URL and a random APP_KEY of at least 32 bytes');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10, ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: true } : undefined });
const sessionCookie = production ? '__Host-kidscam_session' : 'kidscam_session';
const dummyPasswordHash = await hashPassword(newToken());
const rateLimitSecret = createHmac('sha256', process.env.APP_KEY).update('kidscam-auth-rate-limit-v1').digest();

app.disable('x-powered-by');
app.set('trust proxy', production ? 1 : false);
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'" });
  if (production) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});
app.use(express.json({ limit: '16kb', type: 'application/json' }));
app.use(express.text({ limit: '64kb', type: 'application/sdp' }));

const failKey = req => String(req.ip || 'unknown').slice(0, 128);
function rateLimitHash(scope, key) {
  return createHmac('sha256', rateLimitSecret).update(`${scope}\0${key}`).digest();
}
async function rateLimitActive(scope, key) {
  const result = await pool.query(`SELECT blocked_until>now() AS active FROM auth_rate_limits
    WHERE scope=$1 AND subject_hash=$2`, [scope, rateLimitHash(scope, key)]);
  return result.rows[0]?.active === true;
}
async function recordRateFailure(scope, key, threshold, windowSeconds = 900, blockSeconds = 900) {
  const result = await pool.query(`INSERT INTO auth_rate_limits(scope,subject_hash,failures,window_started_at,blocked_until,updated_at)
    VALUES($1,$2,1,now(),NULL,now())
    ON CONFLICT(scope,subject_hash) DO UPDATE SET
      failures=CASE WHEN auth_rate_limits.window_started_at<=now()-($3::int*interval '1 second')
          OR (auth_rate_limits.blocked_until IS NOT NULL AND auth_rate_limits.blocked_until<=now())
        THEN 1 ELSE auth_rate_limits.failures+1 END,
      window_started_at=CASE WHEN auth_rate_limits.window_started_at<=now()-($3::int*interval '1 second')
          OR (auth_rate_limits.blocked_until IS NOT NULL AND auth_rate_limits.blocked_until<=now())
        THEN now() ELSE auth_rate_limits.window_started_at END,
      blocked_until=CASE WHEN (CASE WHEN auth_rate_limits.window_started_at<=now()-($3::int*interval '1 second')
          OR (auth_rate_limits.blocked_until IS NOT NULL AND auth_rate_limits.blocked_until<=now())
        THEN 1 ELSE auth_rate_limits.failures+1 END)>=$4
        THEN now()+($5::int*interval '1 second') ELSE NULL END,
      updated_at=now()
    RETURNING blocked_until>now() AS active`, [scope, rateLimitHash(scope, key), windowSeconds, threshold, blockSeconds]);
  return result.rows[0]?.active === true;
}
async function clearRateFailures(scope, key) {
  await pool.query('DELETE FROM auth_rate_limits WHERE scope=$1 AND subject_hash=$2', [scope, rateLimitHash(scope, key)]);
}
const cleanupRateLimits = setInterval(() => {
  pool.query("DELETE FROM auth_rate_limits WHERE updated_at<now()-interval '1 day'").catch(error => {
    console.error('rate_limit_cleanup_failed', { name: error?.name || 'Error', code: error?.code || 'unknown' });
  });
}, 60 * 60_000);
cleanupRateLimits.unref();
function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map(v => v.trim()).filter(Boolean).map(v => {
    const i = v.indexOf('='); return [v.slice(0, i), decodeURIComponent(v.slice(i + 1))];
  }));
}
function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie', `${sessionCookie}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${production ? '; Secure' : ''}`);
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${sessionCookie}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${production ? '; Secure' : ''}`);
}
async function requireSession(req, res, next) {
  try {
    const token = cookies(req)[sessionCookie];
    if (!token) return res.status(401).json({ error: 'authentication_required' });
    const result = await pool.query(`SELECT s.token_hash, u.id, u.school_id, u.email, u.role, u.active, u.mfa_enabled,u.password_reset_required
      FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.expires_at>now() AND s.revoked_at IS NULL`, [digestToken(token)]);
    if (!result.rowCount || !result.rows[0].active) return res.status(401).json({ error: 'authentication_required' });
    req.user = result.rows[0];
    await pool.query('UPDATE sessions SET last_seen_at=now() WHERE token_hash=$1', [result.rows[0].token_hash]);
    next();
  } catch (error) { next(error); }
}
function requireAdmin(req, res, next) {
  if (req.user.password_reset_required) return res.status(403).json({ error: 'password_change_required' });
  if (req.user.role !== 'admin' || !req.user.mfa_enabled) return res.status(403).json({ error: 'admin_mfa_required' });
  next();
}
function requireMfa(req, res, next) {
  if (req.user.password_reset_required) return res.status(403).json({ error: 'password_change_required' });
  if (!req.user.mfa_enabled) return res.status(403).json({ error: 'mfa_setup_required' });
  next();
}
function sameOrigin(req, res, next) {
  const origin = req.get('origin');
  if (!origin || origin !== `${req.protocol}://${req.get('host')}`) return res.status(403).json({ error: 'origin_check_failed' });
  next();
}
async function audit(client, user, type, targetType = null, targetId = null) {
  await client.query('INSERT INTO audit_events(school_id,actor_user_id,event_type,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [user.school_id, user.id, type, targetType, targetId]);
}
function mediaBaseUrl() {
  return publicMediaBaseUrl(process.env.PUBLIC_MEDIA_BASE_URL, process.env.NODE_ENV);
}
function mediaAdapterReady() {
  return process.env.MEDIA_ADAPTER_ENABLED === 'true' && Boolean(mediaBaseUrl() && process.env.MEDIA_AUTH_ALLOWED_IP &&
    process.env.MEDIA_API_URL && process.env.MEDIA_API_USER && process.env.MEDIA_API_PASSWORD && mediaWhepProxyReady());
}
function mediaWhepProxyReady() {
  try {
    const url = new URL(process.env.MEDIA_WHEP_PROXY_URL || '');
    const productionTarget = url.hostname === 'mediamtx' && url.port === '8889';
    const testTarget = process.env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' && Boolean(url.port);
    return url.protocol === 'http:' && (productionTarget || testTarget) && !url.username && !url.password && !url.search && !url.hash && (url.pathname === '/' || url.pathname === '');
  } catch { return false; }
}
function normalizedIp(ip) { return String(ip || '').replace(/^::ffff:/i, ''); }
function mediaCallbackAllowed(req) {
  return Boolean(process.env.MEDIA_AUTH_ALLOWED_IP) && normalizedIp(req.socket.remoteAddress) === normalizedIp(process.env.MEDIA_AUTH_ALLOWED_IP);
}
async function canViewCamera(user, cameraId) {
  const userId = user.id ?? user.user_id;
  const schedule = (await pool.query(`SELECT timezone,to_char(viewing_start,'HH24:MI') AS viewing_start,
    to_char(viewing_end,'HH24:MI') AS viewing_end FROM schools WHERE id=$1`, [user.school_id])).rows[0];
  if (!schedule || !isWithinViewingWindow(new Date(), schedule.viewing_start, schedule.viewing_end, schedule.timezone)) return false;
  const result = user.role === 'admin'
    ? await pool.query('SELECT id FROM cameras WHERE id=$1 AND school_id=$2 AND enabled=true', [cameraId, user.school_id])
    : await pool.query(`SELECT c.id FROM cameras c JOIN camera_grants g ON g.camera_id=c.id AND g.school_id=c.school_id
        WHERE c.id=$1 AND c.school_id=$2 AND c.enabled=true AND g.user_id=$3 AND g.revoked_at IS NULL
          AND g.relationship_verified_at IS NOT NULL AND EXISTS
        (SELECT 1 FROM users u WHERE u.id=$3 AND u.school_id=$2 AND u.active)`, [cameraId, user.school_id, userId]);
  return result.rowCount > 0;
}
async function issueViewTicket(viewSessionId) {
  const token = newToken();
  await pool.query(`INSERT INTO media_view_tickets(token_hash,view_session_id,expires_at)
    VALUES($1,$2,now()+interval '2 minutes')`, [digestToken(token), viewSessionId]);
  return token;
}
async function runMediaRevocations() {
  if (!mediaAdapterReady()) return;
  await pool.query(`UPDATE media_view_sessions m SET revoked_at=now()
    FROM sessions s, users u, cameras c
    WHERE m.auth_session_hash=s.token_hash AND m.user_id=u.id AND m.school_id=u.school_id
      AND m.camera_id=c.id AND m.school_id=c.school_id AND m.revoked_at IS NULL
      AND (s.revoked_at IS NOT NULL OR s.expires_at<=now() OR NOT u.active OR NOT c.enabled OR m.expires_at<=now()
        OR (u.role='parent' AND NOT EXISTS (SELECT 1 FROM camera_grants g WHERE g.user_id=m.user_id
          AND g.camera_id=m.camera_id AND g.school_id=m.school_id AND g.revoked_at IS NULL
          AND g.relationship_verified_at IS NOT NULL)))`);
  const sessions = await pool.query(`SELECT m.id,m.school_id,s.timezone,to_char(s.viewing_start,'HH24:MI') AS viewing_start,
    to_char(s.viewing_end,'HH24:MI') AS viewing_end FROM media_view_sessions m
    JOIN schools s ON s.id=m.school_id WHERE m.revoked_at IS NULL`);
  const timedOut = sessions.rows.filter(row => !isWithinViewingWindow(new Date(), row.viewing_start, row.viewing_end, row.timezone)).map(row => row.id);
  if (timedOut.length) await pool.query('UPDATE media_view_sessions SET revoked_at=now() WHERE id=ANY($1::uuid[]) AND revoked_at IS NULL', [timedOut]);

  if (!process.env.MEDIA_API_URL || !process.env.MEDIA_API_USER || !process.env.MEDIA_API_PASSWORD) return;
  const pending = await pool.query(`SELECT r.reader_id,r.view_session_id,r.absent_since FROM media_reader_sessions r
    JOIN media_view_sessions m ON m.id=r.view_session_id
    WHERE r.kicked_at IS NULL AND (m.revoked_at IS NOT NULL OR m.expires_at<=now())
      AND (r.last_kick_attempt_at IS NULL OR r.last_kick_attempt_at<now()-interval '2 seconds')
    ORDER BY r.created_at LIMIT 100`);
  const auth = Buffer.from(`${process.env.MEDIA_API_USER}:${process.env.MEDIA_API_PASSWORD}`).toString('base64');
  for (const row of pending.rows) {
    await pool.query(`UPDATE media_reader_sessions SET last_kick_attempt_at=now(),kick_attempts=kick_attempts+1
      WHERE reader_id=$1 AND kicked_at IS NULL`, [row.reader_id]);
    try {
      const response = await fetch(`${process.env.MEDIA_API_URL.replace(/\/$/, '')}/v3/webrtcsessions/kick/${row.reader_id}`, {
        method: 'POST', headers: { Authorization: `Basic ${auth}` }, signal: AbortSignal.timeout(2500)
      });
      if (response.ok) {
        await pool.query('UPDATE media_reader_sessions SET kicked_at=now() WHERE reader_id=$1', [row.reader_id]);
      } else if (response.status === 404) {
        const mark = await pool.query(`UPDATE media_reader_sessions SET absent_since=COALESCE(absent_since,now())
          WHERE reader_id=$1 RETURNING absent_since`, [row.reader_id]);
        if (Date.now() - new Date(mark.rows[0].absent_since).getTime() > 12_000) await pool.query('UPDATE media_reader_sessions SET kicked_at=now() WHERE reader_id=$1', [row.reader_id]);
      }
    } catch (error) {
      console.error('media_revoke_retry', { name: error?.name || 'Error' });
    }
  }
  await pool.query(`DELETE FROM media_view_tickets WHERE expires_at<now()-interval '1 day'`);
  await pool.query(`DELETE FROM media_view_sessions WHERE expires_at<now()-interval '1 day'
    AND NOT EXISTS (SELECT 1 FROM media_reader_sessions r WHERE r.view_session_id=media_view_sessions.id AND r.kicked_at IS NULL)`);
}
let mediaSweepRunning = false;
const mediaSweep = setInterval(async () => {
  if (mediaSweepRunning) return;
  mediaSweepRunning = true;
  try { await runMediaRevocations(); } catch (error) {
    console.error('media_revoke_sweep_failed', { name: error?.name || 'Error', code: error?.code || 'unknown' });
  } finally { mediaSweepRunning = false; }
}, 2000);
mediaSweep.unref();

app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
app.get('/health/ready', async (_req, res, next) => {
  try { await pool.query('SELECT 1'); res.json({ status: 'ready' }); } catch (error) { next(error); }
});

app.post('/api/v1/auth/accept-invite', sameOrigin, async (req, res, next) => {
  const { token, password } = req.body || {};
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token) || typeof password !== 'string') return res.status(400).json({ error: 'invalid_request' });
  try {
    const candidate = await pool.query(`SELECT id FROM invites
      WHERE token_hash=$1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now()`, [digestToken(token)]);
    if (!candidate.rowCount) return res.status(400).json({ error: 'invite_invalid_or_expired' });
  } catch (error) { return next(error); }
  let passwordHash;
  try { passwordHash = await hashPassword(password); } catch (error) {
    return res.status(error.code === 'PASSWORD_SERVICE_BUSY' ? 503 : 400).json({ error: error.code === 'PASSWORD_SERVICE_BUSY' ? 'temporarily_unavailable' : error.message });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const invite = await client.query(`SELECT * FROM invites WHERE token_hash=$1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now() FOR UPDATE`, [digestToken(token)]);
    if (!invite.rowCount) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'invite_invalid_or_expired' }); }
    const row = invite.rows[0];
    const user = await client.query(`INSERT INTO users(school_id,email,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id,school_id`, [row.school_id, row.email, passwordHash, row.role]);
    await client.query('UPDATE invites SET used_at=now() WHERE id=$1', [row.id]);
    await client.query('INSERT INTO audit_events(school_id,actor_user_id,event_type,target_type,target_id) VALUES($1,$2,$3,$4,$5)', [row.school_id, user.rows[0].id, 'invite.accepted', 'user', user.rows[0].id]);
    await client.query('COMMIT');
    res.status(201).json({ status: 'account_created', next: 'sign_in_and_enroll_mfa' });
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.post('/api/v1/auth/login', sameOrigin, async (req, res, next) => {
  try {
    const key = failKey(req);
    const email = String(req.body?.email || '').trim().toLowerCase(); const password = req.body?.password;
    const accountKey = email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
    if (await rateLimitActive('login-ip', key) || (accountKey && await rateLimitActive('login-account', accountKey))) return res.status(429).json({ error: 'try_later' });
    const found = await pool.query('SELECT id,school_id,email,password_hash,role,active,mfa_enabled,mfa_secret_ciphertext FROM users WHERE lower(email)=$1', [email]);
    const user = found.rows[0];
    const passwordCandidate = typeof password === 'string' && password.length <= 256 ? password : 'invalid-placeholder-password';
    const passwordValid = await verifyPassword(passwordCandidate, user?.password_hash || dummyPasswordHash);
    const ok = Boolean(user && user.active && passwordValid);
    let mfaOk = ok && !user.mfa_enabled;
    if (ok && user.mfa_enabled && user.mfa_secret_ciphertext) {
      const counter = matchTotpCounter(decryptSecret(user.mfa_secret_ciphertext, process.env.APP_KEY), req.body?.otp);
      if (counter !== null) {
        const accepted = await pool.query(`UPDATE users SET mfa_last_counter=$1 WHERE id=$2 AND school_id=$3
          AND (mfa_last_counter IS NULL OR mfa_last_counter<$1) RETURNING id`, [counter, user.id, user.school_id]);
        mfaOk = accepted.rowCount === 1;
      }
    }
    if (!ok || !mfaOk) {
      const ipBlocked = await recordRateFailure('login-ip', key, 8);
      const accountBlocked = accountKey ? await recordRateFailure('login-account', accountKey, 20) : false;
      if (ipBlocked || accountBlocked) return res.status(429).json({ error: 'try_later' });
      return res.status(401).json({ error: 'invalid_credentials' });
    }
    await clearRateFailures('login-ip', key);
    if (accountKey) await clearRateFailures('login-account', accountKey);
    const token = newToken();
    await pool.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval \'8 hours\')', [digestToken(token), user.id]);
    await pool.query('INSERT INTO audit_events(school_id,actor_user_id,event_type) VALUES($1,$2,$3)', [user.school_id, user.id, 'auth.login']);
    setSessionCookie(res, token);
    res.json({ status: 'authenticated', role: user.role });
  } catch (error) { next(error); }
});

app.post('/api/v1/auth/logout', sameOrigin, requireSession, async (req, res, next) => {
  try {
    await pool.query('UPDATE sessions SET revoked_at=now(),expires_at=now() WHERE token_hash=$1', [req.user.token_hash]);
    await pool.query('UPDATE media_view_sessions SET revoked_at=now() WHERE auth_session_hash=$1 AND revoked_at IS NULL', [req.user.token_hash]);
    await pool.query('INSERT INTO audit_events(school_id,actor_user_id,event_type) VALUES($1,$2,$3)', [req.user.school_id, req.user.id, 'auth.logout']);
    clearSessionCookie(res); res.json({ status: 'signed_out' });
  } catch (error) { next(error); }
});

app.post('/api/v1/auth/mfa/setup', sameOrigin, requireSession, async (req, res, next) => {
  if (req.user.mfa_enabled || req.user.password_reset_required) return res.status(403).json({ error: 'mfa_setup_not_allowed' });
  try {
    const key = `${failKey(req)}:${req.user.id}:setup`;
    if (await rateLimitActive('mfa-setup', key)) return res.status(429).json({ error: 'try_later' });
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length > 256) return res.status(400).json({ error: 'reauthentication_required' });
    const account = await pool.query('SELECT password_hash FROM users WHERE id=$1 AND school_id=$2 AND active AND mfa_enabled=false', [req.user.id, req.user.school_id]);
    if (!account.rowCount || !await verifyPassword(password, account.rows[0].password_hash)) {
      if (await recordRateFailure('mfa-setup', key, 5)) return res.status(429).json({ error: 'try_later' });
      return res.status(401).json({ error: 'reauthentication_failed' });
    }
    await clearRateFailures('mfa-setup', key);
    const secret = createTotpSecret();
    const saved = await pool.query('UPDATE users SET mfa_secret_ciphertext=$1 WHERE id=$2 AND school_id=$3 AND active AND mfa_enabled=false RETURNING id', [encryptSecret(secret, process.env.APP_KEY), req.user.id, req.user.school_id]);
    if (!saved.rowCount) return res.status(409).json({ error: 'mfa_setup_conflict' });
    const label = encodeURIComponent(`KidsCam:${req.user.email}`);
    res.json({ secret, otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=KidsCam&algorithm=SHA1&digits=6&period=30`, warning: 'Shown once. Add it to an authenticator app and confirm to enable MFA.' });
  } catch (error) { next(error); }
});

app.post('/api/v1/auth/mfa/confirm', sameOrigin, requireSession, async (req, res, next) => {
  if (req.user.mfa_enabled || req.user.password_reset_required) return res.status(403).json({ error: 'mfa_setup_not_allowed' });
  try {
    const key = `${failKey(req)}:${req.user.id}`;
    if (await rateLimitActive('mfa-confirm', key)) return res.status(429).json({ error: 'try_later' });
    const row = await pool.query('SELECT mfa_secret_ciphertext FROM users WHERE id=$1 AND school_id=$2', [req.user.id, req.user.school_id]);
    if (!row.rows[0]?.mfa_secret_ciphertext) return res.status(400).json({ error: 'invalid_mfa_code' });
    const counter = matchTotpCounter(decryptSecret(row.rows[0].mfa_secret_ciphertext, process.env.APP_KEY), req.body?.code);
    if (counter === null) {
      if (await recordRateFailure('mfa-confirm', key, 5)) return res.status(429).json({ error: 'try_later' });
      return res.status(400).json({ error: 'invalid_mfa_code' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const enabled = await client.query(`UPDATE users SET mfa_enabled=true,mfa_last_counter=$1
        WHERE id=$2 AND school_id=$3 AND active AND mfa_enabled=false RETURNING id`, [counter, req.user.id, req.user.school_id]);
      if (!enabled.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'mfa_setup_conflict' }); }
      await client.query('UPDATE sessions SET revoked_at=now(),expires_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [req.user.id]);
      await audit(client, req.user, 'auth.mfa.enabled');
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    await clearRateFailures('mfa-confirm', key);
    clearSessionCookie(res);
    res.json({ status: 'mfa_enabled' });
  } catch (error) { next(error); }
});

app.post('/api/v1/auth/change-password', sameOrigin, requireSession, async (req, res, next) => {
  const currentPassword = req.body?.currentPassword;
  const password = req.body?.password;
  const otp = req.body?.otp || '';
  if (typeof currentPassword !== 'string' || currentPassword.length > 256) return res.status(400).json({ error: 'reauthentication_required' });
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) return res.status(400).json({ error: 'password_policy' });
  const key = `${failKey(req)}:${req.user.id}:password-change`;
  try {
    if (await rateLimitActive('password-change', key)) return res.status(429).json({ error: 'try_later' });
    const current = await pool.query(`SELECT password_hash,mfa_enabled,mfa_secret_ciphertext,mfa_last_counter FROM users
      WHERE id=$1 AND school_id=$2 AND active`, [req.user.id, req.user.school_id]);
    const account = current.rows[0];
    if (!account || !await verifyPassword(currentPassword, account.password_hash)) {
      if (await recordRateFailure('password-change', key, 5)) return res.status(429).json({ error: 'try_later' });
      return res.status(401).json({ error: 'reauthentication_failed' });
    }
    if (await verifyPassword(password, account.password_hash)) return res.status(400).json({ error: 'password_unchanged' });
    let acceptedCounter = null;
    if (account.mfa_enabled) {
      acceptedCounter = matchTotpCounter(decryptSecret(account.mfa_secret_ciphertext, process.env.APP_KEY), otp);
      if (acceptedCounter === null || (account.mfa_last_counter !== null && acceptedCounter <= Number(account.mfa_last_counter))) {
        if (await recordRateFailure('password-change', key, 5)) return res.status(429).json({ error: 'try_later' });
        return res.status(401).json({ error: 'reauthentication_failed' });
      }
    }
    const passwordHash = await hashPassword(password);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (acceptedCounter !== null) {
        const consumed = await client.query(`UPDATE users SET mfa_last_counter=$1 WHERE id=$2 AND school_id=$3
          AND (mfa_last_counter IS NULL OR mfa_last_counter<$1) RETURNING id`, [acceptedCounter, req.user.id, req.user.school_id]);
        if (!consumed.rowCount) { await client.query('ROLLBACK'); return res.status(401).json({ error: 'reauthentication_failed' }); }
      }
      const changed = await client.query(`UPDATE users SET password_hash=$1,password_reset_required=false
        WHERE id=$2 AND school_id=$3 AND active AND password_hash=$4 RETURNING id`, [passwordHash, req.user.id, req.user.school_id, account.password_hash]);
      if (!changed.rowCount) { await client.query('ROLLBACK'); return res.status(401).json({ error: 'authentication_required' }); }
      await client.query('UPDATE sessions SET revoked_at=now(),expires_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [req.user.id]);
      await client.query('UPDATE media_view_sessions SET revoked_at=now() WHERE user_id=$1 AND school_id=$2 AND revoked_at IS NULL', [req.user.id, req.user.school_id]);
      await audit(client, req.user, 'auth.password.changed');
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    await clearRateFailures('password-change', key);
    clearSessionCookie(res); res.json({ status: 'password_changed_sign_in_again' });
  } catch (error) { next(error); }
});

app.post('/api/v1/auth/complete-password-reset', sameOrigin, async (req, res, next) => {
  const token = req.body?.token;
  const password = req.body?.password;
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return res.status(400).json({ error: 'password_reset_invalid_or_expired' });
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) return res.status(400).json({ error: 'password_policy' });
  const key = failKey(req);
  try {
    if (await rateLimitActive('password-reset', key)) return res.status(429).json({ error: 'try_later' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const candidate = await client.query(`SELECT user_id,school_id FROM password_reset_tokens
        WHERE token_hash=$1 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now()`, [digestToken(token)]);
      if (!candidate.rowCount) {
        await client.query('ROLLBACK');
        if (await recordRateFailure('password-reset', key, 8)) return res.status(429).json({ error: 'try_later' });
        return res.status(400).json({ error: 'password_reset_invalid_or_expired' });
      }
      const row = candidate.rows[0];
      const lockedUser = await client.query('SELECT id FROM users WHERE id=$1 AND school_id=$2 AND role=\'parent\' AND active FOR UPDATE', [row.user_id, row.school_id]);
      const reset = lockedUser.rowCount ? await client.query(`SELECT user_id,school_id FROM password_reset_tokens
        WHERE token_hash=$1 AND user_id=$2 AND school_id=$3 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now() FOR UPDATE`, [digestToken(token), row.user_id, row.school_id]) : { rowCount: 0 };
      if (!reset.rowCount) {
        await client.query('ROLLBACK');
        if (await recordRateFailure('password-reset', key, 8)) return res.status(429).json({ error: 'try_later' });
        return res.status(400).json({ error: 'password_reset_invalid_or_expired' });
      }
      const passwordHash = await hashPassword(password);
      await client.query(`UPDATE users SET password_hash=$1,password_reset_required=false WHERE id=$2 AND school_id=$3`, [passwordHash, row.user_id, row.school_id]);
      await client.query('UPDATE password_reset_tokens SET consumed_at=now() WHERE token_hash=$1', [digestToken(token)]);
      await client.query(`UPDATE password_reset_tokens SET revoked_at=now() WHERE user_id=$1 AND school_id=$2
        AND token_hash<>$3 AND consumed_at IS NULL AND revoked_at IS NULL`, [row.user_id, row.school_id, digestToken(token)]);
      await client.query('UPDATE sessions SET revoked_at=now(),expires_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [row.user_id]);
      await client.query('UPDATE media_view_sessions SET revoked_at=now() WHERE user_id=$1 AND school_id=$2 AND revoked_at IS NULL', [row.user_id, row.school_id]);
      await client.query(`INSERT INTO audit_events(school_id,event_type,target_type,target_id)
        VALUES($1,'auth.password.reset.completed','user',$2)`, [row.school_id, row.user_id]);
      await client.query('COMMIT');
      await clearRateFailures('password-reset', key);
      res.json({ status: 'password_reset_complete' });
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  } catch (error) { next(error); }
});

app.get('/api/v1/me', requireSession, async (req, res, next) => {
  try {
    const school = await pool.query('SELECT timezone,snapshot_enabled FROM schools WHERE id=$1', [req.user.school_id]);
    res.json({ id: req.user.id, email: req.user.email, role: req.user.role, mfaEnabled: req.user.mfa_enabled,
      passwordChangeRequired: req.user.password_reset_required, schoolTimezone: school.rows[0]?.timezone || 'Asia/Ho_Chi_Minh',
      snapshotEnabled: school.rows[0]?.snapshot_enabled === true });
  } catch (error) { next(error); }
});

app.get('/api/v1/cameras', requireSession, requireMfa, async (req, res, next) => {
  try {
    const schedule = (await pool.query(`SELECT timezone,to_char(viewing_start,'HH24:MI') AS viewing_start,
      to_char(viewing_end,'HH24:MI') AS viewing_end,snapshot_enabled FROM schools WHERE id=$1`, [req.user.school_id])).rows[0];
    if (!schedule || !isWithinViewingWindow(new Date(), schedule.viewing_start, schedule.viewing_end, schedule.timezone)) return res.status(403).json({ error: 'outside_viewing_hours' });
    const result = req.user.role === 'admin'
      ? await pool.query('SELECT id,name,enabled FROM cameras WHERE school_id=$1 AND enabled=true ORDER BY name', [req.user.school_id])
      : await pool.query(`SELECT c.id,c.name,c.enabled FROM cameras c JOIN camera_grants g ON g.camera_id=c.id AND g.school_id=c.school_id
        WHERE c.school_id=$1 AND c.enabled=true AND g.user_id=$2 AND g.revoked_at IS NULL
          AND g.relationship_verified_at IS NOT NULL ORDER BY c.name`, [req.user.school_id, req.user.id]);
    res.json({ cameras: result.rows, snapshotEnabled: schedule.snapshot_enabled === true });
  } catch (error) { next(error); }
});

// WHEP OPTIONS returns the per-session ICE/TURN credentials. Keep both that
// request and the subsequent offer behind the same short-lived viewing ticket.
app.options('/cam-:cameraId/whep', async (req, res, next) => {
  const { cameraId } = req.params;
  if (!isUuid(cameraId)) return res.sendStatus(404);
  if (!mediaAdapterReady()) return res.sendStatus(503);
  const expectedOrigin = String(process.env.PUBLIC_ORIGIN || '').replace(/\/$/, '');
  if (!expectedOrigin || req.get('origin') !== expectedOrigin) return res.sendStatus(403);
  res.set({ 'Access-Control-Allow-Origin': expectedOrigin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600', Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers' });
  // Browser CORS preflight has no Authorization header and must never reach the media server.
  if (req.get('access-control-request-method')) return res.sendStatus(204);
  try {
    const upstreamUrl = new URL(`/${cameraPath(cameraId)}/whep`, process.env.MEDIA_WHEP_PROXY_URL);
    const response = await fetch(upstreamUrl, { method: 'OPTIONS', headers: { Authorization: req.get('authorization') || '', Origin: expectedOrigin }, signal: AbortSignal.timeout(10_000) });
    const responseBody = Buffer.from(await response.arrayBuffer());
    if (responseBody.length > 16 * 1024) return res.status(502).json({ error: 'media_response_too_large' });
    for (const header of ['access-control-allow-origin', 'access-control-allow-credentials', 'access-control-expose-headers', 'cache-control', 'link', 'allow']) {
      const value = response.headers.get(header);
      if (value) res.setHeader(header, value);
    }
    res.setHeader('Access-Control-Allow-Origin', expectedOrigin);
    res.setHeader('Access-Control-Expose-Headers', 'Link');
    res.setHeader('Vary', 'Origin');
    res.status(response.status).end(responseBody);
  } catch (error) { next(error); }
});

// Keep WHEP offers behind this policy gate. MediaMTX only receives an offer with exactly one video m-line.
app.post('/cam-:cameraId/whep', async (req, res, next) => {
  const { cameraId } = req.params;
  if (!isUuid(cameraId)) return res.sendStatus(404);
  if (!mediaAdapterReady()) return res.sendStatus(503);
  const expectedOrigin = String(process.env.PUBLIC_ORIGIN || '').replace(/\/$/, '');
  if (!expectedOrigin || req.get('origin') !== expectedOrigin) return res.sendStatus(403);
  res.set({ 'Access-Control-Allow-Origin': expectedOrigin, Vary: 'Origin', 'Access-Control-Expose-Headers': 'Location, Link, ETag' });
  if (!/^application\/sdp(?:\s*;|\s*$)/i.test(req.get('content-type') || '') || !isVideoOnlyOffer(req.body)) {
    return res.status(400).json({ error: 'video_only_offer_required' });
  }
  try {
    const upstreamUrl = new URL(`/${cameraPath(cameraId)}/whep`, process.env.MEDIA_WHEP_PROXY_URL);
    const response = await fetch(upstreamUrl, {
      method: 'POST',
      headers: {
        Authorization: req.get('authorization') || '',
        'Content-Type': 'application/sdp',
        Accept: 'application/sdp',
        Origin: expectedOrigin
      },
      body: req.body,
      signal: AbortSignal.timeout(10_000)
    });
    const responseBody = Buffer.from(await response.arrayBuffer());
    if (responseBody.length > 128 * 1024) return res.status(502).json({ error: 'media_response_too_large' });
    for (const header of ['access-control-allow-origin', 'access-control-allow-credentials', 'access-control-expose-headers', 'cache-control', 'content-type', 'location', 'etag', 'link']) {
      const value = response.headers.get(header);
      if (value) res.setHeader(header, value);
    }
    res.setHeader('Access-Control-Allow-Origin', expectedOrigin);
    res.setHeader('Vary', 'Origin');
    res.status(response.status).end(responseBody);
  } catch (error) { next(error); }
});

app.get('/api/v1/admin/cameras', requireSession, requireAdmin, async (req, res, next) => {
  try {
    const cameras = await pool.query(`SELECT c.id,c.name,c.enabled,c.created_at,
      (SELECT count(*)::int FROM camera_grants g WHERE g.camera_id=c.id AND g.school_id=c.school_id AND g.revoked_at IS NULL AND g.relationship_verified_at IS NOT NULL) AS grant_count
      FROM cameras c WHERE c.school_id=$1 ORDER BY c.name`, [req.user.school_id]);
    let statuses = null;
    if (mediaAdapterReady()) {
      try {
        const auth = Buffer.from(`${process.env.MEDIA_API_USER}:${process.env.MEDIA_API_PASSWORD}`).toString('base64');
        const response = await fetch(`${process.env.MEDIA_API_URL.replace(/\/$/, '')}/v3/paths/list?itemsPerPage=100`, {
          headers: { Authorization: `Basic ${auth}` }, signal: AbortSignal.timeout(2500)
        });
        if (response.ok) {
          const body = Buffer.from(await response.arrayBuffer());
          if (body.length <= 512 * 1024) statuses = mediaPathStatuses(JSON.parse(body.toString('utf8')), cameras.rows.map(camera => camera.id));
        }
      } catch { /* Report unknown state; never fail the admin page on telemetry. */ }
    }
    res.json({ cameras: cameras.rows.map(camera => ({ ...camera, ...(statuses?.get(camera.id) || { sourceOnline: null, activeViewers: null }) })) });
  } catch (error) { next(error); }
});

app.get('/api/v1/admin/settings', requireSession, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(`SELECT timezone,to_char(viewing_start,'HH24:MI') AS viewing_start,
      to_char(viewing_end,'HH24:MI') AS viewing_end,snapshot_enabled FROM schools WHERE id=$1`, [req.user.school_id]);
    if (!result.rowCount) return res.status(404).json({ error: 'school_not_found' });
    res.json({ timezone: result.rows[0].timezone, viewingStart: result.rows[0].viewing_start, viewingEnd: result.rows[0].viewing_end,
      snapshotEnabled: result.rows[0].snapshot_enabled });
  } catch (error) { next(error); }
});

app.patch('/api/v1/admin/settings', sameOrigin, requireSession, requireAdmin, async (req, res, next) => {
  const { timezone, viewingStart, viewingEnd, snapshotEnabled } = req.body || {};
  if (!validViewingSchedule(viewingStart, viewingEnd, timezone)) return res.status(400).json({ error: 'invalid_viewing_schedule' });
  if (typeof snapshotEnabled !== 'boolean') return res.status(400).json({ error: 'invalid_snapshot_policy' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const previous = await client.query('SELECT snapshot_enabled FROM schools WHERE id=$1 FOR UPDATE', [req.user.school_id]);
    if (!previous.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'school_not_found' }); }
    const updated = await client.query(`UPDATE schools SET timezone=$1,viewing_start=$2::time,viewing_end=$3::time,snapshot_enabled=$4
      WHERE id=$5 RETURNING timezone,to_char(viewing_start,'HH24:MI') AS viewing_start,
      to_char(viewing_end,'HH24:MI') AS viewing_end,snapshot_enabled`, [timezone, viewingStart, viewingEnd, snapshotEnabled, req.user.school_id]);
    if (!updated.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'school_not_found' }); }
    await audit(client, req.user, 'school.viewing_schedule.updated', 'school', req.user.school_id);
    if (previous.rows[0].snapshot_enabled !== snapshotEnabled) {
      await audit(client, req.user, snapshotEnabled ? 'school.snapshot_policy.enabled' : 'school.snapshot_policy.disabled', 'school', req.user.school_id);
    }
    await client.query('COMMIT');
    res.json({ timezone: updated.rows[0].timezone, viewingStart: updated.rows[0].viewing_start, viewingEnd: updated.rows[0].viewing_end,
      snapshotEnabled: updated.rows[0].snapshot_enabled });
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.post('/api/v1/admin/cameras', sameOrigin, requireSession, requireAdmin, async (req, res, next) => {
  const name = String(req.body?.name || '').trim();
  if (!name || name.length > 120) return res.status(400).json({ error: 'invalid_camera_name' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query('INSERT INTO cameras(school_id,name,enabled) VALUES($1,$2,false) RETURNING id,name,enabled', [req.user.school_id, name]);
    await audit(client, req.user, 'camera.created', 'camera', result.rows[0].id);
    await client.query('COMMIT'); res.status(201).json({ camera: result.rows[0] });
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.post('/api/v1/admin/cameras/:id/ingest-credential', sameOrigin, requireSession, requireAdmin, async (req, res, next) => {
  if (!isUuid(req.params.id)) return res.status(400).json({ error: 'invalid_camera_id' });
  const token = newToken();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const camera = await client.query('SELECT id FROM cameras WHERE id=$1 AND school_id=$2', [req.params.id, req.user.school_id]);
    if (!camera.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'camera_not_found' }); }
    await client.query(`INSERT INTO camera_ingest_credentials(camera_id,school_id,secret_hash,active)
      VALUES($1,$2,$3,true) ON CONFLICT(camera_id) DO UPDATE SET
      secret_hash=EXCLUDED.secret_hash,active=true,created_at=now()`, [req.params.id, req.user.school_id, digestToken(token)]);
    await audit(client, req.user, 'camera.ingest_credential.rotated', 'camera', req.params.id);
    await client.query('COMMIT');
    res.status(201).json({ cameraPath: cameraPath(req.params.id), publishToken: token, publishUrl: `${mediaBaseUrl() || '<PUBLIC_MEDIA_BASE_URL>'}/${cameraPath(req.params.id)}/whip`, shownOnce: true });
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.post('/api/v1/admin/invites', sameOrigin, requireSession, requireAdmin, async (req, res, next) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const role = req.body?.role;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || role !== 'parent') return res.status(400).json({ error: 'invalid_invite' });
  const token = newToken(); const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const duplicate = await client.query('SELECT 1 FROM users WHERE lower(email)=$1', [email]);
    if (duplicate.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'account_already_exists' }); }
    await client.query('UPDATE invites SET revoked_at=now() WHERE lower(email)=$1 AND school_id=$2 AND used_at IS NULL AND revoked_at IS NULL', [email, req.user.school_id]);
    const invite = await client.query(`INSERT INTO invites(school_id,email,role,token_hash,expires_at)
      VALUES($1,$2,$3,$4,now()+interval '24 hours') RETURNING id,expires_at`, [req.user.school_id, email, role, digestToken(token)]);
    await audit(client, req.user, 'invite.created', 'invite', invite.rows[0].id);
    await client.query('COMMIT');
    res.status(201).json({ inviteId: invite.rows[0].id, expiresAt: invite.rows[0].expires_at, token, delivery: 'copy-once; deliver through the school-approved verified contact channel' });
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.delete('/api/v1/admin/invites/:id', sameOrigin, requireSession, requireAdmin, async (req, res, next) => {
  if (!isUuid(req.params.id)) return res.status(400).json({ error: 'invalid_invite_id' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const invite = await client.query(`UPDATE invites SET revoked_at=now() WHERE id=$1 AND school_id=$2
      AND used_at IS NULL AND revoked_at IS NULL RETURNING id`, [req.params.id, req.user.school_id]);
    if (!invite.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'invite_not_found' }); }
    await audit(client, req.user, 'invite.revoked', 'invite', req.params.id);
    await client.query('COMMIT'); res.status(204).end();
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.get('/api/v1/admin/users', requireSession, requireAdmin, async (req, res, next) => {
  try {
    const users = await pool.query(`SELECT u.id,u.email,u.role,u.active,u.mfa_enabled,u.created_at,
      COALESCE((SELECT json_agg(g.camera_id) FROM camera_grants g WHERE g.user_id=u.id AND g.school_id=u.school_id AND g.revoked_at IS NULL AND g.relationship_verified_at IS NOT NULL),'[]'::json) AS granted_camera_ids
      FROM users u WHERE u.school_id=$1 ORDER BY u.created_at DESC LIMIT 500`, [req.user.school_id]);
    res.json({ users: users.rows });
  } catch (error) { next(error); }
});

app.post('/api/v1/admin/users/:id/password-reset', sameOrigin, requireSession, requireAdmin, async (req, res, next) => {
  if (!isUuid(req.params.id) || req.params.id === req.user.id) return res.status(400).json({ error: 'invalid_user_id' });
  if (req.body?.identityVerified !== true) return res.status(400).json({ error: 'identity_verification_required' });
  const token = newToken(); const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const target = await client.query(`SELECT id FROM users WHERE id=$1 AND school_id=$2 AND role='parent' AND active FOR UPDATE`, [req.params.id, req.user.school_id]);
    if (!target.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'active_parent_not_found' }); }
    await client.query(`UPDATE password_reset_tokens SET revoked_at=now() WHERE user_id=$1 AND school_id=$2
      AND consumed_at IS NULL AND revoked_at IS NULL`, [req.params.id, req.user.school_id]);
    const reset = await client.query(`INSERT INTO password_reset_tokens(token_hash,user_id,school_id,issued_by,expires_at)
      VALUES($1,$2,$3,$4,now()+interval '30 minutes') RETURNING expires_at`, [digestToken(token), req.params.id, req.user.school_id, req.user.id]);
    await audit(client, req.user, 'auth.password.reset.issued', 'user', req.params.id);
    await client.query('COMMIT');
    res.status(201).json({ token, expiresAt: reset.rows[0].expires_at, delivery: 'copy-once; deliver only through the school-verified contact channel' });
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.post('/api/v1/admin/users/:id/revoke', sameOrigin, requireSession, requireAdmin, async (req, res, next) => {
  if (!isUuid(req.params.id)) return res.status(400).json({ error: 'invalid_user_id' });
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'cannot_revoke_current_admin' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const user = await client.query(`UPDATE users SET active=false WHERE id=$1 AND school_id=$2 RETURNING id`, [req.params.id, req.user.school_id]);
    if (!user.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'user_not_found' }); }
    await client.query('UPDATE sessions SET revoked_at=now(),expires_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [req.params.id]);
    await client.query('UPDATE media_view_sessions SET revoked_at=now() WHERE user_id=$1 AND school_id=$2 AND revoked_at IS NULL', [req.params.id, req.user.school_id]);
    await client.query('UPDATE camera_grants SET revoked_at=now() WHERE user_id=$1 AND school_id=$2 AND revoked_at IS NULL', [req.params.id, req.user.school_id]);
    await audit(client, req.user, 'user.revoked', 'user', req.params.id);
    await client.query('COMMIT'); res.json({ status: 'user_revoked_media_stop_requested' });
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.post('/api/v1/admin/users/:id/reset-mfa', sameOrigin, requireSession, requireAdmin, async (req, res, next) => {
  if (!isUuid(req.params.id) || req.params.id === req.user.id) return res.status(400).json({ error: 'invalid_user_id' });
  if (req.body?.identityVerified !== true) return res.status(400).json({ error: 'identity_verification_required' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const target = await client.query(`SELECT id FROM users WHERE id=$1 AND school_id=$2 AND role='parent' AND active AND mfa_enabled FOR UPDATE`, [req.params.id, req.user.school_id]);
    if (!target.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'active_parent_mfa_not_found' }); }
    await client.query(`UPDATE users SET mfa_enabled=false,mfa_secret_ciphertext=NULL,mfa_last_counter=NULL WHERE id=$1 AND school_id=$2`, [req.params.id, req.user.school_id]);
    await client.query('UPDATE sessions SET revoked_at=now(),expires_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [req.params.id]);
    await client.query('UPDATE media_view_sessions SET revoked_at=now() WHERE user_id=$1 AND school_id=$2 AND revoked_at IS NULL', [req.params.id, req.user.school_id]);
    await audit(client, req.user, 'auth.mfa.reset', 'user', req.params.id);
    await client.query('COMMIT');
    res.json({ status: 'mfa_reset_sessions_revoked' });
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.get('/api/v1/admin/audit', requireSession, requireAdmin, async (req, res, next) => {
  try {
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 100, 500));
    const events = await pool.query(`SELECT id,actor_user_id,event_type,target_type,target_id,created_at FROM audit_events
      WHERE school_id=$1 ORDER BY id DESC LIMIT $2`, [req.user.school_id, limit]);
    res.json({ events: events.rows });
  } catch (error) { next(error); }
});

app.patch('/api/v1/admin/cameras/:id', sameOrigin, requireSession, requireAdmin, async (req, res, next) => {
  if (!isUuid(req.params.id)) return res.status(400).json({ error: 'invalid_camera_id' });
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'enabled_boolean_required' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const camera = await client.query('UPDATE cameras SET enabled=$1 WHERE id=$2 AND school_id=$3 RETURNING id,name,enabled', [req.body.enabled, req.params.id, req.user.school_id]);
    if (!camera.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'camera_not_found' }); }
    if (!req.body.enabled) await client.query('UPDATE media_view_sessions SET revoked_at=now() WHERE camera_id=$1 AND school_id=$2 AND revoked_at IS NULL', [req.params.id, req.user.school_id]);
    await audit(client, req.user, req.body.enabled ? 'camera.enabled' : 'camera.disabled', 'camera', req.params.id);
    await client.query('COMMIT'); res.json({ camera: camera.rows[0] });
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.put('/api/v1/admin/cameras/:id/grants/:userId', sameOrigin, requireSession, requireAdmin, async (req, res, next) => {
  if (!isUuid(req.params.id) || !isUuid(req.params.userId)) return res.status(400).json({ error: 'invalid_id' });
  if (req.body?.relationshipVerified !== true) return res.status(400).json({ error: 'relationship_verification_required' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const check = await client.query(`SELECT u.id FROM users u JOIN cameras c ON c.school_id=u.school_id
      WHERE u.id=$1 AND u.school_id=$2 AND u.role='parent' AND u.active AND c.id=$3 FOR UPDATE`, [req.params.userId, req.user.school_id, req.params.id]);
    if (!check.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'user_or_camera_not_found' }); }
    await client.query(`INSERT INTO camera_grants(school_id,user_id,camera_id,granted_by,relationship_verified_at,relationship_verified_by)
      VALUES($1,$2,$3,$4,now(),$4)
      ON CONFLICT(user_id,camera_id) DO UPDATE SET granted_by=EXCLUDED.granted_by,
        relationship_verified_at=now(),relationship_verified_by=EXCLUDED.relationship_verified_by,granted_at=now(),revoked_at=NULL`,
      [req.user.school_id, req.params.userId, req.params.id, req.user.id]);
    await audit(client, req.user, 'camera.grant.created', 'camera', req.params.id);
    await client.query('COMMIT'); res.status(204).end();
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.delete('/api/v1/admin/cameras/:id/grants/:userId', sameOrigin, requireSession, requireAdmin, async (req, res, next) => {
  if (!isUuid(req.params.id) || !isUuid(req.params.userId)) return res.status(400).json({ error: 'invalid_id' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(`UPDATE camera_grants g SET revoked_at=now() FROM cameras c
      WHERE g.camera_id=c.id AND g.school_id=c.school_id AND c.school_id=$1 AND c.id=$2 AND g.user_id=$3 AND g.revoked_at IS NULL RETURNING g.camera_id`, [req.user.school_id, req.params.id, req.params.userId]);
    if (result.rowCount) await audit(client, req.user, 'camera.grant.revoked', 'camera', req.params.id);
    if (result.rowCount) await client.query('UPDATE media_view_sessions SET revoked_at=now() WHERE camera_id=$1 AND user_id=$2 AND school_id=$3 AND revoked_at IS NULL', [req.params.id, req.params.userId, req.user.school_id]);
    await client.query('COMMIT'); res.status(204).end();
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.post('/api/v1/media/auth', async (req, res, next) => {
  if (!mediaCallbackAllowed(req) || !mediaAdapterReady()) return res.sendStatus(403);
  const media = mediaRequest(req.body);
  if (!media) return res.sendStatus(401);
  try {
    const { cameraId } = media;
    if (media.action === 'publish') {
      const row = await pool.query(`SELECT i.secret_hash FROM cameras c JOIN camera_ingest_credentials i
        ON i.camera_id=c.id AND i.school_id=c.school_id
        WHERE c.id=$1 AND c.enabled=true AND i.active`, [cameraId]);
      if (!row.rowCount || !safeDigestEqual(row.rows[0].secret_hash, digestToken(media.token))) return res.sendStatus(401);
      return res.sendStatus(204);
    }
    if (media.action === 'read') {
      if (media.readerId === null) {
        const ticket = await pool.query(`SELECT m.id AS view_session_id,m.user_id,m.school_id,m.camera_id,u.role,u.active
          FROM media_view_tickets t JOIN media_view_sessions m ON m.id=t.view_session_id
          JOIN users u ON u.id=m.user_id AND u.school_id=m.school_id
          JOIN sessions s ON s.token_hash=m.auth_session_hash
          WHERE t.token_hash=$1 AND t.expires_at>now() AND m.expires_at>now() AND m.revoked_at IS NULL
            AND s.revoked_at IS NULL AND s.expires_at>now() AND u.active AND m.camera_id=$2 AND $3=$4
            AND (t.reader_id IS NULL OR t.reader_id IN (SELECT reader_id FROM media_reader_sessions WHERE view_session_id=m.id))`,
          [digestToken(media.token), cameraId, media.path, cameraPath(cameraId)]);
        if (!ticket.rowCount || !await canViewCamera(ticket.rows[0], cameraId)) return res.sendStatus(401);
        return res.sendStatus(204);
      }
      const ticket = await pool.query(`UPDATE media_view_tickets t SET reader_id=COALESCE(t.reader_id,$3)
        FROM media_view_sessions m JOIN users u ON u.id=m.user_id AND u.school_id=m.school_id
        JOIN sessions s ON s.token_hash=m.auth_session_hash
        WHERE t.view_session_id=m.id AND t.token_hash=$1 AND t.expires_at>now()
          AND (t.reader_id IS NULL OR t.reader_id=$3) AND m.expires_at>now() AND m.revoked_at IS NULL
          AND s.revoked_at IS NULL AND s.expires_at>now() AND u.active AND m.camera_id=$2 AND $4=$5
        RETURNING m.id AS view_session_id,m.user_id,m.school_id,m.camera_id,u.role,u.active`,
        [digestToken(media.token), cameraId, media.readerId, media.path, cameraPath(cameraId)]);
      if (!ticket.rowCount || !await canViewCamera(ticket.rows[0], cameraId)) return res.sendStatus(401);
      const reader = await pool.query(`INSERT INTO media_reader_sessions(reader_id,view_session_id) VALUES($1,$2)
        ON CONFLICT(reader_id) DO UPDATE SET last_kick_attempt_at=NULL,absent_since=NULL,kicked_at=NULL
        WHERE media_reader_sessions.view_session_id=EXCLUDED.view_session_id RETURNING reader_id`, [media.readerId, ticket.rows[0].view_session_id]);
      if (!reader.rowCount) return res.sendStatus(401);
      return res.sendStatus(204);
    }
    return res.sendStatus(401);
  } catch (error) { next(error); }
});

app.post('/api/v1/cameras/:id/view-session', sameOrigin, requireSession, requireMfa, async (req, res, next) => {
  try {
    const baseUrl = mediaBaseUrl();
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'invalid_camera_id' });
    if (!mediaAdapterReady()) return res.status(503).json({ error: 'media_adapter_not_configured' });
    if (!await canViewCamera(req.user, req.params.id)) return res.status(404).json({ error: 'camera_not_found_or_outside_schedule' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(121234,1)');
      await client.query(`UPDATE media_view_sessions SET revoked_at=now() WHERE revoked_at IS NULL AND expires_at<=now()`);
      const active = await client.query(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE user_id=$1)::int AS per_user
        FROM media_view_sessions WHERE school_id=$2 AND revoked_at IS NULL AND expires_at>now()`, [req.user.id, req.user.school_id]);
      if (active.rows[0].total >= 50 || active.rows[0].per_user >= 2) {
        await client.query('ROLLBACK');
        return res.status(429).json({ error: 'view_session_limit_reached' });
      }
      const session = await client.query(`INSERT INTO media_view_sessions(school_id,user_id,camera_id,auth_session_hash,expires_at)
        VALUES($1,$2,$3,$4,now()+interval '10 minutes') RETURNING id,expires_at`, [req.user.school_id, req.user.id, req.params.id, req.user.token_hash]);
      const ticket = newToken();
      await client.query(`INSERT INTO media_view_tickets(token_hash,view_session_id,expires_at)
        VALUES($1,$2,now()+interval '2 minutes')`, [digestToken(ticket), session.rows[0].id]);
      await audit(client, req.user, 'media.view.started', 'camera', req.params.id);
      await client.query('COMMIT');
      res.status(201).json({ sessionId: session.rows[0].id, mediaUrl: `${baseUrl}/${cameraPath(req.params.id)}/whep`, token: ticket, expiresAt: session.rows[0].expires_at, renewAfterSeconds: 240 });
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  } catch (error) { next(error); }
});

app.post('/api/v1/cameras/:id/view-session/:sessionId/renew', sameOrigin, requireSession, requireMfa, async (req, res, next) => {
  try {
    const baseUrl = mediaBaseUrl();
    if (!isUuid(req.params.id) || !isUuid(req.params.sessionId)) return res.status(400).json({ error: 'invalid_id' });
    if (!baseUrl || !mediaAdapterReady()) return res.status(503).json({ error: 'media_adapter_not_configured' });
    if (!await canViewCamera(req.user, req.params.id)) return res.status(403).json({ error: 'view_not_allowed' });
    const updated = await pool.query(`UPDATE media_view_sessions SET expires_at=now()+interval '10 minutes'
      WHERE id=$1 AND user_id=$2 AND school_id=$3 AND camera_id=$4 AND auth_session_hash=$5
        AND revoked_at IS NULL AND expires_at>now() RETURNING expires_at`, [req.params.sessionId, req.user.id, req.user.school_id, req.params.id, req.user.token_hash]);
    if (!updated.rowCount) return res.status(404).json({ error: 'view_session_not_found' });
    res.json({ sessionId: req.params.sessionId, expiresAt: updated.rows[0].expires_at, renewAfterSeconds: 240 });
  } catch (error) { next(error); }
});

// Snapshot bytes stay in the viewer's browser. This endpoint records only the
// authenticated request and never accepts image data or client-supplied names.
app.post('/api/v1/cameras/:id/view-session/:sessionId/snapshot', sameOrigin, requireSession, requireMfa, async (req, res, next) => {
  if (!isUuid(req.params.id) || !isUuid(req.params.sessionId)) return res.status(400).json({ error: 'invalid_id' });
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const active = await client.query(`SELECT m.id,s.snapshot_enabled,s.timezone,
          to_char(s.viewing_start,'HH24:MI') AS viewing_start,to_char(s.viewing_end,'HH24:MI') AS viewing_end,
          (c.enabled AND ($6='admin' OR EXISTS (SELECT 1 FROM camera_grants g WHERE g.user_id=$3 AND g.school_id=$4
            AND g.camera_id=$2 AND g.revoked_at IS NULL AND g.relationship_verified_at IS NOT NULL))) AS can_view
        FROM media_view_sessions m JOIN schools s ON s.id=m.school_id JOIN cameras c ON c.id=m.camera_id AND c.school_id=m.school_id
        WHERE m.id=$1 AND m.camera_id=$2 AND m.user_id=$3 AND m.school_id=$4 AND m.auth_session_hash=$5
          AND m.revoked_at IS NULL AND m.expires_at>now() FOR UPDATE OF m`,
      [req.params.sessionId, req.params.id, req.user.id, req.user.school_id, req.user.token_hash, req.user.role]);
      if (!active.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'view_session_not_found' }); }
      const row = active.rows[0];
      if (!row.can_view) { await client.query('ROLLBACK'); return res.status(403).json({ error: 'view_not_allowed' }); }
      if (!isWithinViewingWindow(new Date(), row.viewing_start, row.viewing_end, row.timezone)) {
        await client.query('ROLLBACK'); return res.status(403).json({ error: 'outside_viewing_hours' });
      }
      if (row.snapshot_enabled !== true) { await client.query('ROLLBACK'); return res.status(403).json({ error: 'snapshot_disabled' }); }
      await audit(client, req.user, 'media.snapshot.requested', 'camera', req.params.id);
      await client.query('COMMIT');
      res.sendStatus(204);
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  } catch (error) { next(error); }
});

app.delete('/api/v1/cameras/:id/view-session/:sessionId', sameOrigin, requireSession, requireMfa, async (req, res, next) => {
  if (!isUuid(req.params.id) || !isUuid(req.params.sessionId)) return res.status(400).json({ error: 'invalid_id' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const stopped = await client.query(`UPDATE media_view_sessions SET revoked_at=now()
      WHERE id=$1 AND camera_id=$2 AND user_id=$3 AND school_id=$4 AND auth_session_hash=$5
        AND revoked_at IS NULL RETURNING id`, [req.params.sessionId, req.params.id, req.user.id, req.user.school_id, req.user.token_hash]);
    if (stopped.rowCount) await audit(client, req.user, 'media.view.stopped', 'camera', req.params.id);
    await client.query('COMMIT');
    res.status(204).end();
  } catch (error) { await client.query('ROLLBACK'); next(error); } finally { client.release(); }
});

app.use((error, _req, res, _next) => {
  // Never return driver errors or submitted secrets to the client.
  console.error('request_failed', { name: error?.name || 'Error', code: error?.code || 'unknown' });
  if (res.headersSent) return;
  if (error?.code === 'PASSWORD_SERVICE_BUSY') return res.status(503).json({ error: 'temporarily_unavailable' });
  if (error?.message === 'Password must be 12-256 characters') return res.status(400).json({ error: 'password_policy' });
  if (error?.status === 413) return res.status(413).json({ error: 'request_too_large' });
  if (error?.status === 400) return res.status(400).json({ error: 'invalid_request' });
  res.status(500).json({ error: 'internal_error' });
});

const server = app.listen(port, host, () => console.log(`KidsCam API listening on ${host}:${port}`));
async function shutdown() { server.close(); await pool.end(); }
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);

export { app };
