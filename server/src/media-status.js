import { cameraPath, isUuid } from './media.js';

// Return null for an unavailable/malformed API response, and a Map for a
// successfully queried instance (where absent camera paths are offline).
export function mediaPathStatuses(payload, cameraIds) {
  if (!payload || !Array.isArray(payload.items) || !Number.isInteger(payload.pageCount) || payload.pageCount < 0 || payload.pageCount > 1 || !Array.isArray(cameraIds)) return null;
  const paths = new Map();
  for (const path of payload.items) {
    if (!path || typeof path.name !== 'string' || typeof path.online !== 'boolean') continue;
    paths.set(path.name, path);
  }
  const result = new Map();
  for (const id of cameraIds) {
    if (!isUuid(id)) continue;
    const path = paths.get(cameraPath(id));
    result.set(id, path
      ? { sourceOnline: path.online, activeViewers: Number.isInteger(path.readerCount) && path.readerCount >= 0 ? path.readerCount : Array.isArray(path.readers) ? path.readers.length : null }
      : { sourceOnline: false, activeViewers: 0 });
  }
  return result;
}
