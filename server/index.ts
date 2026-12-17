import express from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { assertSingleSchoolInstallation, initDb } from './db.js';
import { authRoutes } from './auth.js';
import { cameraRoutes } from './cameras.js';
import { auditRoutes } from './audit.js';
import { adminRoutes } from './admin.js';
import { securityHeaders } from './security.js';

const app = express();
app.disable('x-powered-by');
app.use(securityHeaders);
app.use(express.json({ limit: '10kb' }));
app.use(cookieParser());
app.get('/api/health', (_req, res) => res.json({ ok: true }));
authRoutes(app);
cameraRoutes(app);
auditRoutes(app);
adminRoutes(app);

// Keep API failures as JSON and prevent unknown API URLs falling through to the SPA.
app.use('/api', (_req, res) => res.status(404).json({ error: 'Không tìm thấy API.' }));

if (process.env.NODE_ENV === 'production') {
  const clientDist = fileURLToPath(new URL('../dist/', import.meta.url));
  const indexFile = join(clientDist, 'index.html');
  if (!existsSync(indexFile)) {
    throw new Error('Không tìm thấy giao diện đã build. Hãy chạy npm run build trước khi khởi động production.');
  }
  app.use(express.static(clientDist, {
    index: false,
    setHeaders(res, filePath) {
      const assetDirectory = `${join('assets', '')}`;
      res.setHeader('Cache-Control', filePath.includes(assetDirectory) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  }));
  app.get('*', (req, res, next) => {
    if (!req.accepts('html')) return res.sendStatus(404);
    return res.sendFile(indexFile, (error) => { if (error) next(error); });
  });
}

export { app };
await initDb();
if (process.env.NODE_ENV !== 'test') {
  await assertSingleSchoolInstallation();
  app.listen(config.port, config.host, () => console.log(`Máy chủ đang chạy tại http://${config.host}:${config.port}`));
}
