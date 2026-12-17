import { createHash, randomBytes } from 'node:crypto';
import type { Express, Request, Response, NextFunction } from 'express';
import { pool } from './db.js';
import { hashPassword, requireAuth } from './auth.js';
import { recordAccess } from './audit.js';
import { revokeStreamsForCamera, revokeStreamsForUser } from './cameras.js';

const inviteLifetimeMs = 24 * 60 * 60 * 1000;
const streamNamePattern = /^[a-zA-Z0-9_-]{1,64}$/;
let inviteWindowStartedAt = Date.now();
let inviteWindowAttempts = 0;

function limitInvitationAccepts(_req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  if (now - inviteWindowStartedAt >= 60_000) { inviteWindowStartedAt = now; inviteWindowAttempts = 0; }
  if (inviteWindowAttempts >= 300) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({ error: 'Đang có quá nhiều lượt kích hoạt. Vui lòng thử lại sau một phút.' });
    return;
  }
  inviteWindowAttempts++;
  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.user?.role !== 'admin') { res.sendStatus(403); return; }
  next();
}

function text(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  return normalized.length > 0 && normalized.length <= maxLength ? normalized : null;
}

function positiveId(value: unknown): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function adminRoutes(app: Express): void {
  app.get('/api/admin/classes', requireAuth, requireAdmin, async (_req, res) => {
    const result = await pool.query('SELECT id::int AS id, name FROM classes ORDER BY name, id');
    return res.json(result.rows);
  });

  app.post('/api/admin/classes', requireAuth, requireAdmin, async (req, res) => {
    const name = text(req.body?.name, 80);
    if (!name) return res.status(400).json({ error: 'Tên lớp không hợp lệ.' });
    try {
      const result = await pool.query('INSERT INTO classes (name, school_id) SELECT $1, id FROM schools RETURNING id::int AS id, name', [name]);
      if (result.rowCount !== 1) return res.status(409).json({ error: 'Cơ sở dữ liệu phải có đúng một trường.' });
      await recordAccess(req.user!.id, 'class_create', `class:${result.rows[0].id}`, true);
      return res.status(201).json(result.rows[0]);
    } catch {
      return res.status(500).json({ error: 'Không thể tạo lớp.' });
    }
  });

  app.get('/api/admin/cameras', requireAuth, requireAdmin, async (_req, res) => {
    const result = await pool.query(`SELECT cam.id::int AS id, cam.name, cam.class_id::int AS "classId",
      cls.name AS "className", cam.rtsp_ref AS "streamName"
      FROM cameras cam JOIN classes cls ON cls.id = cam.class_id ORDER BY cls.name, cam.name, cam.id`);
    return res.json(result.rows);
  });

  app.post('/api/admin/cameras', requireAuth, requireAdmin, async (req, res) => {
    const name = text(req.body?.name, 100);
    const classId = positiveId(req.body?.classId);
    const streamName = text(req.body?.streamName, 64);
    if (!name || !classId || !streamName || !streamNamePattern.test(streamName)) {
      return res.status(400).json({ error: 'Thông tin camera không hợp lệ. Tên luồng chỉ được gồm chữ, số, gạch ngang và gạch dưới.' });
    }
    try {
      const result = await pool.query(`INSERT INTO cameras (class_id, name, rtsp_ref)
        SELECT cls.id, $1, $3 FROM classes cls WHERE cls.id = $2
        RETURNING id::int AS id, name, class_id::int AS "classId"`, [name, classId, streamName]);
      if (result.rowCount !== 1) return res.status(404).json({ error: 'Không tìm thấy lớp.' });
      await recordAccess(req.user!.id, 'camera_create', `camera:${result.rows[0].id}`, true);
      return res.status(201).json(result.rows[0]);
    } catch {
      return res.status(500).json({ error: 'Không thể tạo camera.' });
    }
  });

  app.delete('/api/admin/cameras/:id', requireAuth, requireAdmin, async (req, res) => {
    const cameraId = positiveId(req.params.id);
    if (!cameraId) return res.status(400).json({ error: 'Mã camera không hợp lệ.' });
    try {
      const result = await pool.query('DELETE FROM cameras WHERE id = $1 RETURNING id', [cameraId]);
      if (!result.rowCount) return res.sendStatus(404);
      revokeStreamsForCamera(cameraId);
      await recordAccess(req.user!.id, 'camera_delete', `camera:${cameraId}`, true);
      return res.sendStatus(204);
    } catch {
      return res.status(500).json({ error: 'Không thể xóa camera.' });
    }
  });

  app.get('/api/admin/children', requireAuth, requireAdmin, async (_req, res) => {
    const result = await pool.query(`SELECT ch.id::int AS id, ch.name, ch.class_id::int AS "classId", cls.name AS "className"
      FROM children ch JOIN classes cls ON cls.id = ch.class_id ORDER BY cls.name, ch.name, ch.id`);
    return res.json(result.rows);
  });

  app.post('/api/admin/children', requireAuth, requireAdmin, async (req, res) => {
    const name = text(req.body?.name, 100);
    const classId = positiveId(req.body?.classId);
    if (!name || !classId) return res.status(400).json({ error: 'Tên trẻ và lớp là bắt buộc.' });
    try {
      const result = await pool.query(`INSERT INTO children (name, class_id)
        SELECT $1, id FROM classes WHERE id = $2 RETURNING id::int AS id, name, class_id::int AS "classId"`, [name, classId]);
      if (!result.rowCount) return res.status(404).json({ error: 'Không tìm thấy lớp.' });
      await recordAccess(req.user!.id, 'child_create', `child:${result.rows[0].id}`, true);
      return res.status(201).json(result.rows[0]);
    } catch {
      return res.status(500).json({ error: 'Không thể tạo hồ sơ trẻ.' });
    }
  });

  app.get('/api/admin/parents', requireAuth, requireAdmin, async (_req, res) => {
    const result = await pool.query(`SELECT u.id::int AS id, u.email, u.name, u.status,
      COALESCE(json_agg(json_build_object('id', ch.id, 'name', ch.name, 'className', cls.name))
        FILTER (WHERE ch.id IS NOT NULL), '[]'::json) AS children
      FROM users u LEFT JOIN parent_child pc ON pc.parent_id = u.id
      LEFT JOIN children ch ON ch.id = pc.child_id LEFT JOIN classes cls ON cls.id = ch.class_id
      WHERE u.role = 'parent' GROUP BY u.id ORDER BY u.name, u.email`);
    return res.json(result.rows);
  });

  app.post('/api/admin/invitations', requireAuth, requireAdmin, async (req, res) => {
    const email = text(req.body?.email, 254)?.toLowerCase();
    const name = text(req.body?.name, 100);
    const rawChildIds: unknown[] = Array.isArray(req.body?.childIds) ? req.body.childIds : [];
    const childIds = rawChildIds.length > 0
      ? [...new Set(rawChildIds.map(positiveId).filter((id: number | null): id is number => id !== null))]
      : [];
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name || childIds.length < 1 || childIds.length > 10) {
      return res.status(400).json({ error: 'Cần email, họ tên và chọn từ 1 đến 10 hồ sơ trẻ.' });
    }

    const token = randomBytes(32).toString('base64url');
    const client = await pool.connect();
    let parentId: number;
    const expiresAt = new Date(Date.now() + inviteLifetimeMs);
    try {
      await client.query('BEGIN');
      const existing = await client.query('SELECT id, role, status FROM users WHERE email = $1 FOR UPDATE', [email]);
      const children = await client.query('SELECT id FROM children WHERE id = ANY($1::bigint[]) FOR SHARE', [childIds]);
      if (children.rowCount !== childIds.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Một hoặc nhiều hồ sơ trẻ không hợp lệ.' });
      }
      if (existing.rowCount) {
        if (existing.rows[0].role !== 'parent' || existing.rows[0].status === 'disabled') {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'Email này không thể được mời vào tài khoản phụ huynh.' });
        }
        parentId = Number(existing.rows[0].id);
      } else {
        const placeholderPassword = await hashPassword(randomBytes(48).toString('base64url'));
        const user = await client.query(`INSERT INTO users (email, password_hash, role, name, status)
          VALUES ($1, $2, 'parent', $3, 'invited') RETURNING id`, [email, placeholderPassword, name]);
        parentId = Number(user.rows[0].id);
      }
      let addedChildren = 0;
      for (const childId of childIds) {
        const linked = await client.query(`INSERT INTO parent_child (parent_id, child_id) VALUES ($1, $2)
          ON CONFLICT DO NOTHING RETURNING child_id`, [parentId, childId]);
        if (linked.rowCount) {
          addedChildren++;
          await client.query('INSERT INTO access_logs (user_id, action, target, allowed) VALUES ($1, $2, $3, true)',
            [req.user!.id, 'parent_child_assign', `parent:${parentId}:child:${childId}`]);
        }
      }
      if (existing.rowCount && existing.rows[0].status === 'active') {
        await client.query('INSERT INTO access_logs (user_id, action, target, allowed) VALUES ($1, $2, $3, true)',
          [req.user!.id, 'parent_child_assign', `parent:${parentId}`]);
        await client.query('COMMIT');
        return res.json({ linked: true, addedChildren });
      }
      if (existing.rowCount) {
        await client.query('UPDATE invitations SET used_at = COALESCE(used_at, now()) WHERE user_id = $1 AND used_at IS NULL', [parentId]);
      }
      await client.query('INSERT INTO invitations (user_id, token_hash, expires_at, created_by) VALUES ($1, $2, $3, $4)',
        [parentId, tokenHash(token), expiresAt, req.user!.id]);
      await client.query('INSERT INTO access_logs (user_id, action, target, allowed) VALUES ($1, $2, $3, true)',
        [req.user!.id, 'parent_invite', `parent:${parentId}`]);
      await client.query('COMMIT');
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
      return res.status(500).json({ error: 'Không thể tạo lời mời.' });
    } finally {
      client.release();
    }
    // Token is returned once only. Never put it in audit logs or database in plaintext.
    return res.status(201).json({ invitationToken: token, expiresAt: expiresAt.toISOString() });
  });

  app.post('/api/admin/parents/:id/invitation', requireAuth, requireAdmin, async (req, res) => {
    const parentId = positiveId(req.params.id);
    if (!parentId) return res.status(400).json({ error: 'Mã phụ huynh không hợp lệ.' });
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + inviteLifetimeMs);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const parent = await client.query("SELECT id FROM users WHERE id = $1 AND role = 'parent' AND status = 'invited' FOR UPDATE", [parentId]);
      if (!parent.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Tài khoản không ở trạng thái chờ kích hoạt.' }); }
      await client.query('UPDATE invitations SET used_at = COALESCE(used_at, now()) WHERE user_id = $1 AND used_at IS NULL', [parentId]);
      await client.query('INSERT INTO invitations (user_id, token_hash, expires_at, created_by) VALUES ($1, $2, $3, $4)',
        [parentId, tokenHash(token), expiresAt, req.user!.id]);
      await client.query('INSERT INTO access_logs (user_id, action, target, allowed) VALUES ($1, $2, $3, true)',
        [req.user!.id, 'parent_invite_renew', `parent:${parentId}`]);
      await client.query('COMMIT');
      return res.status(201).json({ invitationToken: token, expiresAt: expiresAt.toISOString() });
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
      return res.status(500).json({ error: 'Không thể tạo lại lời mời.' });
    } finally {
      client.release();
    }
  });

  app.post('/api/admin/parents/:id/disable', requireAuth, requireAdmin, async (req, res) => {
    const parentId = positiveId(req.params.id);
    if (!parentId) return res.status(400).json({ error: 'Mã phụ huynh không hợp lệ.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query("UPDATE users SET status = 'disabled' WHERE id = $1 AND role = 'parent' RETURNING id", [parentId]);
      if (!result.rowCount) { await client.query('ROLLBACK'); return res.sendStatus(404); }
      await client.query('DELETE FROM sessions WHERE user_id = $1', [parentId]);
      await client.query('UPDATE invitations SET used_at = COALESCE(used_at, now()) WHERE user_id = $1', [parentId]);
      await client.query('INSERT INTO access_logs (user_id, action, target, allowed) VALUES ($1, $2, $3, true)',
        [req.user!.id, 'parent_disable', `parent:${parentId}`]);
      await client.query('COMMIT');
      revokeStreamsForUser(parentId);
      return res.sendStatus(204);
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
      return res.status(500).json({ error: 'Không thể thu hồi tài khoản.' });
    } finally {
      client.release();
    }
  });

  app.delete('/api/admin/parents/:id/children/:childId', requireAuth, requireAdmin, async (req, res) => {
    const parentId = positiveId(req.params.id);
    const childId = positiveId(req.params.childId);
    if (!parentId || !childId) return res.status(400).json({ error: 'Mã tài khoản hoặc hồ sơ trẻ không hợp lệ.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const removed = await client.query(`DELETE FROM parent_child pc USING users u
        WHERE pc.parent_id = u.id AND u.role = 'parent' AND pc.parent_id = $1 AND pc.child_id = $2
        RETURNING pc.parent_id`, [parentId, childId]);
      if (!removed.rowCount) { await client.query('ROLLBACK'); return res.sendStatus(404); }
      await client.query('INSERT INTO access_logs (user_id, action, target, allowed) VALUES ($1, $2, $3, true)',
        [req.user!.id, 'parent_child_revoke', `parent:${parentId}:child:${childId}`]);
      await client.query('COMMIT');
      revokeStreamsForUser(parentId);
      return res.sendStatus(204);
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
      return res.status(500).json({ error: 'Không thể thu hồi quyền xem hồ sơ này.' });
    } finally {
      client.release();
    }
  });

  app.post('/api/invitations/accept', limitInvitationAccepts, async (req, res) => {
    const token = text(req.body?.token, 128);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const passwordBytes = Buffer.byteLength(password, 'utf8');
    if (!token || password.length < 12 || passwordBytes > 72) {
      return res.status(400).json({ error: 'Lời mời hoặc mật khẩu không hợp lệ; mật khẩu cần ít nhất 12 ký tự và tối đa 72 byte.' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const invite = await client.query(`SELECT i.id, i.user_id FROM invitations i JOIN users u ON u.id = i.user_id
        WHERE i.token_hash = $1 AND i.used_at IS NULL AND i.expires_at > now() AND u.status = 'invited' FOR UPDATE OF i, u`, [tokenHash(token)]);
      if (!invite.rowCount) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Lời mời không hợp lệ hoặc đã hết hạn.' }); }
      const passwordHash = await hashPassword(password);
      await client.query("UPDATE users SET password_hash = $1, status = 'active' WHERE id = $2", [passwordHash, invite.rows[0].user_id]);
      await client.query('UPDATE invitations SET used_at = now() WHERE id = $1', [invite.rows[0].id]);
      await client.query('INSERT INTO access_logs (user_id, action, target, allowed) VALUES ($1, $2, $3, true)',
        [invite.rows[0].user_id, 'parent_invite_accept', `parent:${invite.rows[0].user_id}`]);
      await client.query('COMMIT');
      return res.json({ ok: true });
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
      return res.status(500).json({ error: 'Không thể kích hoạt tài khoản.' });
    } finally {
      client.release();
    }
  });
}
