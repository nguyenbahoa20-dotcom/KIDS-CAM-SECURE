import express from 'express';
import { config } from './config.js';

const app = express();
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.listen(config.port, () => console.log(`Máy chủ đang chạy tại cổng ${config.port}`));