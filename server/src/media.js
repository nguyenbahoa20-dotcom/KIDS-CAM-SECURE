const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value) { return typeof value === 'string' && UUID.test(value); }

export function cameraPath(cameraId) {
  if (!isUuid(cameraId)) throw new Error('Invalid camera ID');
  return `cam-${cameraId}`;
}

export function mediaRequest(payload) {
  if (!payload || typeof payload !== 'object' || typeof payload.path !== 'string') return null;
  const match = /^cam-([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(payload.path);
  if (!match) return null;
  if (payload.action === 'publish' && payload.protocol === 'webrtc' && typeof payload.token === 'string') {
    return { action: 'publish', path: payload.path, cameraId: match[1], token: payload.token };
  }
  if (payload.action === 'read' && payload.protocol === 'webrtc' && typeof payload.token === 'string') {
    // MediaMTX calls external auth for WHEP OPTIONS before it has a reader ID.
    // This is a policy-only check; the offer POST later binds the ticket to an ID.
    if (payload.id === undefined || payload.id === null || payload.id === '') {
      return { action: 'read', path: payload.path, cameraId: match[1], token: payload.token, readerId: null };
    }
    if (isUuid(payload.id)) return { action: 'read', path: payload.path, cameraId: match[1], token: payload.token, readerId: payload.id };
  }
  return null;
}
