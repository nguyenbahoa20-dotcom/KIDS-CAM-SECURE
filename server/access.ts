import { pool } from './db.js';

export async function canViewCamera(userId: number, cameraId: number): Promise<boolean> {
  const result = await pool.query<{ allowed: boolean }>(`SELECT EXISTS (
    SELECT 1 FROM users u JOIN cameras cam ON cam.id = $2 JOIN classes cls ON cls.id = cam.class_id
    WHERE u.id = $1 AND ((u.role = 'admin' AND cls.school_id = (SELECT school_id FROM classes WHERE id = cam.class_id))
      OR (u.role = 'parent' AND EXISTS (SELECT 1 FROM parent_child pc JOIN children ch ON ch.id = pc.child_id
      WHERE pc.parent_id = u.id AND ch.class_id = cam.class_id)))
  ) AS allowed`, [userId, cameraId]);
  return result.rows[0]?.allowed === true;
}
