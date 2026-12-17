const TEST_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function publicMediaBaseUrl(value, environment = process.env.NODE_ENV) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const testLoopback = environment === 'test' && url.protocol === 'http:' && TEST_LOOPBACK_HOSTS.has(url.hostname);
    if ((url.protocol !== 'https:' && !testLoopback) || url.username || url.password || url.search || url.hash) return null;
    return url.toString().replace(/\/$/, '');
  } catch { return null; }
}
