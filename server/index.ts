import express from 'express';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { initDb, pool } from './db.js';
import { authRoutes } from './auth.js';
import { cameraRoutes } from './cameras.js';
import { auditRoutes } from './audit.js';

const app = express();
app.use(express.json());
app.use(cookieParser());
app.get('/api/health', (_req, res) => res.json({ ok: true }));
authRoutes(app);
cameraRoutes(app);
auditRoutes(app);
export { app };
await initDb();
if (process.env.NODE_ENV !== 'test') app.listen(config.port, () => console.log(`Máy chủ đang chạy tại cổng ${config.port}`));
