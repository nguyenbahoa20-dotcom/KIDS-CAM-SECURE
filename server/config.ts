import 'dotenv/config';

const required = ['PORT', 'DATABASE_URL', 'SESSION_SECRET', 'SCHOOL_NAME'] as const;
const missing = required.filter((key) => !process.env[key]?.trim());

if (missing.length) {
  throw new Error(`Thiếu cấu hình môi trường bắt buộc: ${missing.join(', ')}`);
}

const port = Number(process.env.PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT phải là số nguyên từ 1 đến 65535.');
}
const host = process.env.HOST?.trim() || '127.0.0.1';
if (!['127.0.0.1', 'localhost'].includes(host)) {
  throw new Error('HOST phải là 127.0.0.1 hoặc localhost; app không bind trực tiếp ra mạng.');
}

const sessionSecret = process.env.SESSION_SECRET!;
if (process.env.NODE_ENV === 'production' && Buffer.byteLength(sessionSecret, 'utf8') < 32) {
  throw new Error('SESSION_SECRET production phải có ít nhất 32 byte ngẫu nhiên.');
}

export const config = {
  port,
  // Keep the pilot private to this PC. A local HTTPS tunnel can still connect
  // to this origin without exposing the app on every school LAN interface.
  host,
  databaseUrl: process.env.DATABASE_URL!,
  sessionSecret,
  schoolName: process.env.SCHOOL_NAME!,
  cameraStreamBase: process.env.CAMERA_STREAM_BASE?.trim().replace(/\/$/, ''),
};
