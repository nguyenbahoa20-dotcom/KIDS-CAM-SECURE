export function formatViewerWatermark(identity, now = new Date(), timeZone = 'Asia/Ho_Chi_Minh') {
  const safeIdentity = typeof identity === 'string' ? identity.slice(0, 254) : 'Tài khoản đã xác thực';
  const date = now instanceof Date ? now : new Date(now);
  let timestamp;
  try { timestamp = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'medium', timeZone }).format(date); }
  catch { timestamp = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Ho_Chi_Minh' }).format(date); }
  return `${safeIdentity} · ${timestamp}`;
}

export function randomWatermarkPosition(width, height, markWidth, markHeight, random = Math.random) {
  const areaWidth = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0;
  const areaHeight = Number.isFinite(height) ? Math.max(0, Math.floor(height)) : 0;
  const labelWidth = Number.isFinite(markWidth) ? Math.max(0, Math.ceil(markWidth)) : 0;
  const labelHeight = Number.isFinite(markHeight) ? Math.max(0, Math.ceil(markHeight)) : 0;
  const maxX = Math.max(0, areaWidth - labelWidth);
  const maxY = Math.max(0, areaHeight - labelHeight);
  const sample = () => {
    const value = Number(random());
    return Number.isFinite(value) ? Math.min(0.999999999, Math.max(0, value)) : 0;
  };
  return { x: Math.floor(sample() * (maxX + 1)), y: Math.floor(sample() * (maxY + 1)) };
}
