import type { Express } from 'express';
import { pool } from './db.js';
import { requireAuth } from './auth.js';

export async function recordAccess(userId: number | null, action: string, target: string, allowed: boolean): Promise<void> {
  // Chỉ nhận nhãn hành động và định danh tài nguyên; không truyền dữ liệu xác thực hay URL.
  await pool.query('INSERT INTO access_logs (user_id, action, target, allowed) VALUES ($1, $2, $3, $4)', [userId, action, target, allowed]);
}

export function auditRoutes(app: Express): void {
  app.get('/api/admin/logs', requireAuth, async (req, res) => {
    if (req.user!.role !== 'admin') return res.sendStatus(403);
    const deniedOnly = req.query.allowed === 'false';
    const result = await pool.query(`SELECT id, user_id, action, target, allowed, created_at FROM access_logs ${deniedOnly ? 'WHERE allowed = false' : ''} ORDER BY created_at DESC, id DESC LIMIT 100`);
    return res.json(result.rows);
  });
}
