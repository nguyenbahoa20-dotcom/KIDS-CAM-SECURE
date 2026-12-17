import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Request, Response, NextFunction } from 'express';
import { pool } from './db.js';
import { signSessionId, verifySessionCookie, loginIpLimit, recordLoginIpFailure, clearLoginIpFailures } from './security.js';
import { recordAccess } from './audit.js';

const cookieName = 'kidscam_session';
const lifetimeMs = 8 * 60 * 60 * 1000;
const failures = new Map<string, { count: number; until: number }>();
export const hashPassword = (password: string) => bcrypt.hash(password, 12);
export function authRoutes(app: import('express').Express): void {
  app.post('/api/auth/login', loginIpLimit, async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const now = Date.now();
    const limit = failures.get(email);
    if (limit && limit.until > now && limit.count >= 5) return res.status(401).json({ error: 'Email hoặc mật khẩu không đúng' });
    const result = await pool.query('SELECT id, email, password_hash, role, status, name, access_expires_at FROM users WHERE email = $1', [email]);
    const user = result.rows[0];
    const accessCurrent = !user?.access_expires_at || new Date(user.access_expires_at).getTime() > now;
    const valid = user?.status === 'active' && accessCurrent
      ? await bcrypt.compare(password, user.password_hash)
      : await bcrypt.compare(password, '$2a$12$C6UzMDM.H6dfI/f/IKcEe.5M4tk7Dl8b5XQj1Z3nK5S7jYkZs4m6K');
    if (!user || !valid) {
      recordLoginIpFailure(req.ip ?? 'unknown');
      await recordAccess(user ? Number(user.id) : null, 'login', 'login', false);
      const current = failures.get(email);
      if (!current || current.until <= now) failures.set(email, { count: 1, until: now + 15 * 60 * 1000 });
      else current.count++;
      return res.status(401).json({ error: 'Email hoặc mật khẩu không đúng' });
    }
    failures.delete(email);
    clearLoginIpFailures(req.ip ?? 'unknown');
    await recordAccess(Number(user.id), 'login', 'login', true);
    const id = randomBytes(32).toString('hex');
    const sessionExpiry = user.access_expires_at ? new Date(user.access_expires_at).getTime() : Number.POSITIVE_INFINITY;
    const expires = new Date(Math.min(now + lifetimeMs, sessionExpiry));
    await pool.query('INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)', [id, user.id, expires]);
    res.cookie(cookieName, signSessionId(id), { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', expires, path: '/' });
    return res.json({ id: user.id, email: user.email, role: user.role, name: user.name });
  });
  app.post('/api/auth/logout', async (req, res) => {
    const sid = verifySessionCookie(req.cookies?.[cookieName]);
    if (sid) await pool.query('DELETE FROM sessions WHERE id = $1', [sid]);
    res.clearCookie(cookieName, { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/' });
    res.sendStatus(204);
  });
  app.get('/api/auth/me', requireAuth, (req, res) => res.json(req.user));
}

declare global { namespace Express { interface Request { user?: { id: number; email: string; role: string } } } }
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const id = verifySessionCookie(req.cookies?.[cookieName]);
  if (!id) { res.sendStatus(401); return; }
  const result = await pool.query("SELECT u.id, u.email, u.role, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1 AND s.expires_at > now() AND u.status = 'active' AND (u.access_expires_at IS NULL OR u.access_expires_at > now())", [id]);
  if (!result.rowCount) { res.sendStatus(401); return; }
  req.user = result.rows[0]; next();
}
