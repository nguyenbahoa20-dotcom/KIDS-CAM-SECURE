import { randomBytes } from 'node:crypto';
import type { Express } from 'express';
import { pool } from './db.js';
import { requireAuth } from './auth.js';
import { canViewCamera } from './access.js';
import { config } from './config.js';
import { recordAccess } from './audit.js';

const tokenLifetimeMs = 60_000;
const streamTokens = new Map<string, number>();

export function cameraRoutes(app: Express): void {
  app.get('/api/cameras', requireAuth, async (req, res) => {
    const result = await pool.query(`SELECT cam.id::int AS id, cam.name, cam.class_id::int AS "classId"
      FROM cameras cam JOIN classes cls ON cls.id = cam.class_id
      JOIN users u ON u.id = $1
      WHERE (u.role = 'admin' AND cls.school_id = (SELECT school_id FROM classes WHERE id = cam.class_id))
        OR (u.role = 'parent' AND EXISTS (
          SELECT 1 FROM parent_child pc JOIN children ch ON ch.id = pc.child_id
          WHERE pc.parent_id = u.id AND ch.class_id = cam.class_id
        )) ORDER BY cam.id`, [req.user!.id]);
    await recordAccess(req.user!.id, 'camera_list', 'cameras', true);
    res.json(result.rows);
  });

  app.get('/api/cameras/:id/stream', requireAuth, async (req, res) => {
    const cameraId = Number(req.params.id);
    if (!Number.isSafeInteger(cameraId) || cameraId <= 0 || !await canViewCamera(req.user!.id, cameraId)) {
      await recordAccess(req.user!.id, 'camera_stream', `camera:${req.params.id}`, false);
      return res.sendStatus(404);
    }
    await recordAccess(req.user!.id, 'camera_stream', `camera:${cameraId}`, true);
    if (!config.cameraStreamBase) return res.sendStatus(503);
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + tokenLifetimeMs);
    streamTokens.set(token, expiresAt.getTime());
    const url = `${config.cameraStreamBase.replace(/\/$/, '')}/api/streams/${token}`;
    return res.json({ url, expiresAt: expiresAt.toISOString() });
  });

  app.get('/api/streams/:token', (req, res) => {
    const expiresAt = streamTokens.get(req.params.token);
    if (!expiresAt || expiresAt <= Date.now()) {
      streamTokens.delete(req.params.token);
      return res.sendStatus(404);
    }
    streamTokens.delete(req.params.token);
    return res.type('text/plain').send('Luồng camera tạm thời chưa khả dụng.');
  });
}
