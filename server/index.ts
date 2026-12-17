import express from 'express';
import { config } from './config.js';
import { initDb } from './db.js';

const app = express();
app.get('/api/health', (_req, res) => res.json({ ok: true }));
await initDb();
app.listen(config.port, () => console.log(`Máy chủ đang chạy tại cổng ${config.port}`));
