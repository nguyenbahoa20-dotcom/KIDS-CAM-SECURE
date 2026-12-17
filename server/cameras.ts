import type { Express, Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { pool } from './db.js';
import { requireAuth } from './auth.js';
import { canViewCamera } from './access.js';
import { config } from './config.js';
import { recordAccess } from './audit.js';

type ActiveStream = { cameraId: number; controller: AbortController };
const activeStreams = new Map<number, Set<ActiveStream>>();
const maxStreamsPerUser = 4;
const maxStreamsPerServer = 100;
const maxTimerDelay = 2_147_000_000;

function scheduleAccessExpiryAbort(controller: AbortController, expiresAt: Date | null): (() => void) | undefined {
  if (!expiresAt) return undefined;
  let timer: ReturnType<typeof setTimeout>;
  const checkExpiry = () => {
    const remaining = expiresAt.getTime() - Date.now();
    if (remaining <= 0) controller.abort();
    else timer = setTimeout(checkExpiry, Math.min(remaining, maxTimerDelay));
  };
  timer = setTimeout(checkExpiry, Math.min(Math.max(0, expiresAt.getTime() - Date.now()), maxTimerDelay));
  return () => clearTimeout(timer);
}

function streamCount(): number {
  let count = 0;
  for (const streams of activeStreams.values()) count += streams.size;
  return count;
}

export function revokeStreamsForUser(userId: number): void {
  for (const stream of activeStreams.get(userId) ?? []) stream.controller.abort();
}

export function revokeStreamsForCamera(cameraId: number): void {
  for (const [userId, streams] of activeStreams) {
    for (const stream of streams) if (stream.cameraId === cameraId) stream.controller.abort();
  }
}

async function copyUpstreamStream(req: Request, res: Response, cameraId: number, userId: number): Promise<void> {
  if (!config.cameraStreamBase) { res.sendStatus(502); return; }
  const userStreams = activeStreams.get(userId) ?? new Set<ActiveStream>();
  if (userStreams.size >= maxStreamsPerUser || streamCount() >= maxStreamsPerServer) {
    res.status(429).json({ error: 'Đã đạt giới hạn luồng camera đang mở.' });
    return;
  }

  const controller = new AbortController();
  const activeStream = { cameraId, controller };
  userStreams.add(activeStream);
  activeStreams.set(userId, userStreams);
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  let authorized = false;
  let upstream: Awaited<ReturnType<typeof fetch>> | undefined;
  let cancelExpiryTimer: (() => void) | undefined;

  try {
    const account = await pool.query<{ access_expires_at: Date | null }>(`SELECT access_expires_at FROM users
      WHERE id = $1 AND status = 'active' AND (role = 'admin' OR (role = 'parent' AND
        (access_expires_at IS NULL OR access_expires_at > now())))`, [userId]);
    if (!account.rowCount) { res.sendStatus(401); return; }
    cancelExpiryTimer = scheduleAccessExpiryAbort(controller, account.rows[0].access_expires_at ? new Date(account.rows[0].access_expires_at) : null);
    // Register the cancellable stream first so a concurrent permission revoke
    // can always find and terminate it.
    if (!await canViewCamera(userId, cameraId)) {
      await recordAccess(userId, 'camera_stream', `camera:${cameraId}`, false);
      res.sendStatus(404);
      return;
    }
    const camera = await pool.query<{ rtsp_ref: string }>('SELECT rtsp_ref FROM cameras WHERE id = $1', [cameraId]);
    if (!camera.rowCount) { res.sendStatus(404); return; }
    const upstreamUrl = new URL('/api/stream.mp4', `${config.cameraStreamBase}/`);
    upstreamUrl.searchParams.set('src', camera.rows[0].rtsp_ref);
    const headers = new Headers();
    if (req.headers.range) headers.set('Range', req.headers.range);
    upstream = await fetch(upstreamUrl, { headers, redirect: 'error', signal: controller.signal });
    if (!upstream.ok || !upstream.body) {
      await upstream.body?.cancel();
      res.sendStatus(502);
      return;
    }

    authorized = true;
    await recordAccess(userId, 'camera_stream', `camera:${cameraId}`, true);
    res.status(upstream.status);
    for (const header of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
      const value = upstream.headers.get(header);
      if (value) res.setHeader(header, value);
    }
    await pipeline(Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream), res, { signal: controller.signal });
  } catch {
    // Audit/database failures must not leave a go2rtc request running outside
    // the active-stream registry, where a later permission revoke can't stop it.
    controller.abort();
    await upstream?.body?.cancel().catch(() => undefined);
    if (!res.headersSent) res.sendStatus(502);
    else if (!res.destroyed) res.destroy();
  } finally {
    cancelExpiryTimer?.();
    userStreams.delete(activeStream);
    if (userStreams.size === 0 && activeStreams.get(userId) === userStreams) activeStreams.delete(userId);
    if (authorized) void recordAccess(userId, 'camera_stream_end', `camera:${cameraId}`, true).catch(() => undefined);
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
    if (!Number.isSafeInteger(cameraId) || cameraId <= 0) {
      await recordAccess(req.user!.id, 'camera_stream', 'camera:invalid', false);
      return res.sendStatus(404);
    }
    return copyUpstreamStream(req, res, cameraId, req.user!.id);
  });
}
