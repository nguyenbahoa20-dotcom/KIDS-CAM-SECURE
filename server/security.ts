import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { config } from './config.js';

export function signSessionId(id: string): string {
  const signature = createHmac('sha256', config.sessionSecret).update(id).digest('hex');
  return `${id}.${signature}`;
}
export function verifySessionCookie(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const split = value.lastIndexOf('.');
  if (split < 1) return null;
  const id = value.slice(0, split), signature = value.slice(split + 1);
  if (!/^[a-f0-9]{64}$/.test(signature)) return null;
  const expected = createHmac('sha256', config.sessionSecret).update(id).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return null;
  return id;
}
export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
}
export function loginIpLimit(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now(), key = req.ip ?? 'unknown';
  const old = ipFailures.get(key);
  if (old && old.until > now && old.count >= 30) { res.status(429).json({ error: 'Vui lòng thử lại sau.' }); return; }
  next();
}
export function recordLoginIpFailure(ip: string): void {
  const now = Date.now(), old = ipFailures.get(ip);
  if (!old || old.until <= now) ipFailures.set(ip, { count: 1, until: now + 15 * 60_000 }); else old.count++;
}
export function clearLoginIpFailures(ip: string): void { ipFailures.delete(ip); }
const ipFailures = new Map<string, { count: number; until: number }>();
