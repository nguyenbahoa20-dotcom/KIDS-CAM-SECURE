import 'dotenv/config';

const required = ['PORT', 'DATABASE_URL', 'SESSION_SECRET', 'SCHOOL_NAME'] as const;
const cameraVars = Object.keys(process.env).filter((key) => key.startsWith('CAMERA_'));
const missing = required.filter((key) => !process.env[key]?.trim());
const emptyCamera = cameraVars.filter((key) => !process.env[key]?.trim());

if (missing.length || emptyCamera.length) {
  throw new Error(`Thiếu cấu hình môi trường bắt buộc: ${[...missing, ...emptyCamera].join(', ')}`);
}

const port = Number(process.env.PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT phải là số nguyên từ 1 đến 65535.');
}

export const config = {
  port,
  databaseUrl: process.env.DATABASE_URL!,
  sessionSecret: process.env.SESSION_SECRET!,
  schoolName: process.env.SCHOOL_NAME!,
  cameraStreamBase: process.env.CAMERA_STREAM_BASE,
};
