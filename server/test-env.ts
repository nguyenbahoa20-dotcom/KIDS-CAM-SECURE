import process from 'node:process';

// Test suites contain destructive TRUNCATE statements. Require an explicitly
// named local test database and never inherit DATABASE_URL from a real .env.
process.env.NODE_ENV = 'test';

const testDatabaseUrl = process.env.KIDSCAM_TEST_DATABASE_URL?.trim();
if (!testDatabaseUrl) {
  throw new Error('Thiếu KIDSCAM_TEST_DATABASE_URL. Chỉ chạy test với PostgreSQL cục bộ riêng có tên database kết thúc bằng _test.');
}

let parsedUrl: URL;
try {
  parsedUrl = new URL(testDatabaseUrl);
} catch {
  throw new Error('KIDSCAM_TEST_DATABASE_URL không hợp lệ.');
}

const databaseName = decodeURIComponent(parsedUrl.pathname.replace(/^\//, ''));
if (!['postgres:', 'postgresql:'].includes(parsedUrl.protocol)
  || !['localhost', '127.0.0.1', '::1'].includes(parsedUrl.hostname)
  || !databaseName.endsWith('_test')) {
  throw new Error('Từ chối test: chỉ cho phép PostgreSQL trên máy cục bộ với tên database kết thúc bằng _test.');
}

process.env.DATABASE_URL = testDatabaseUrl;
process.env.PORT = '3101';
process.env.SESSION_SECRET = 'test-secret-for-local-only';
process.env.SCHOOL_NAME = 'Test School';
