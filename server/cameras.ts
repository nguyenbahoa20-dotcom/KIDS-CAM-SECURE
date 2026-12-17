import { randomBytes } from 'node:crypto';
import type { Express } from 'express';
import { pool } from './db.js';
import { requireAuth } from './auth.js';
import { canViewCamera } from './access.js';
import { config } from './config.js';
import { recordAccess } from './audit.js';

const tokenLifetimeMs = 60_000;
const maxPendingStreamTokens = 500;
const streamTokens = new Map<string, { userId: number; cameraId: number; expiresAt: number }>();

function removeExpiredStreamTokens(now: number): void {
  for (const [token, item] of streamTokens) {
    if (item.expiresAt <= now) streamTokens.delete(token);
  }
}

export function cameraRoutes(app: Express): void {
  app.get('/api/cameras', requireAuth, async (req, res) => {
    const result = await pool.query(`SELECT cam.id::int AS id, cam.name, cam.class_id::int AS "classId"
      FROM cameras cam JOIN classes cls ON cls.id = cam.class_id
      JOIN users u ON u.id = $1
      WHERE (u.role = 'admin')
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
    if (!config.cameraStreamBase) return res.sendStatus(502);
    const now = Date.now();
    removeExpiredStreamTokens(now);
    if (streamTokens.size >= maxPendingStreamTokens) {
      return res.status(429).json({ error: 'Đang có nhiều yêu cầu xem camera. Vui lòng thử lại sau.' });
    }
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(now + tokenLifetimeMs);
    streamTokens.set(token, { userId: req.user!.id, cameraId, expiresAt: expiresAt.getTime() });
    const url = `/api/streams/${token}`;
    return res.json({ url, expiresAt: expiresAt.toISOString() });
  });

  app.get('/api/streams/:token', async (req, res) => {
    const token = streamTokens.get(req.params.token);
    if (!token || token.expiresAt <= Date.now()) {
      streamTokens.delete(req.params.token);
      return res.sendStatus(404);
    }
    streamTokens.delete(req.params.token);
    try {
      const camera = await pool.query<{ rtsp_ref: string }>('SELECT rtsp_ref FROM cameras WHERE id = $1', [token.cameraId]);
      if (!camera.rowCount || !config.cameraStreamBase) return res.sendStatus(502);
      const upstreamUrl = new URL('/api/stream.mp4', `${config.cameraStreamBase}/`);
      upstreamUrl.searchParams.set('src', camera.rows[0].rtsp_ref);
      const upstream = await fetch(upstreamUrl, { redirect: 'error' });
      if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel();
        return res.sendStatus(502);
      }
      res.status(upstream.status);
      const contentType = upstream.headers.get('content-type');
      if (contentType) res.setHeader('Content-Type', contentType);
      const { Readable } = await import('node:stream');
      Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream).pipe(res);
    } catch {
      if (!res.headersSent) res.sendStatus(502);
      else res.destroy();
    }
  });
}
