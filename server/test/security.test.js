import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraPath, isUuid, mediaRequest } from '../src/media.js';
import { mediaPathStatuses } from '../src/media-status.js';
import { validViewingSchedule } from '../src/schedule.js';
import { isVideoOnlyOffer } from '../src/whep.js';
import { parseIceServers } from '../web/ice-servers.js';
import { createTotpSecret, decryptSecret, digestToken, encryptSecret, hashPassword, isWithinViewingWindow, matchTotpCounter, newToken, verifyPassword, verifyTotp } from '../src/security.js';

test('opaque tokens have high entropy and store stable digests only', () => {
  const token = newToken();
  assert.equal(Buffer.from(token, 'base64url').length, 32);
  assert.deepEqual(digestToken(token), digestToken(token));
  assert.notDeepEqual(digestToken(token), digestToken(newToken()));
});

test('password hash is salted, verifiable, and not the submitted password', async () => {
  const password = 'Correct Horse Battery 77!';
  const hash = await hashPassword(password);
  assert.match(hash, /^scrypt\$/);
  assert.notEqual(hash, password);
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword('wrong password here', hash), false);
  assert.notEqual(await hashPassword(password), hash);
});

test('viewing schedule is evaluated in school timezone with exclusive end', () => {
  assert.equal(isWithinViewingWindow(new Date('2026-10-16T00:30:00Z'), '07:30', '17:00', 'Asia/Ho_Chi_Minh'), true);
  assert.equal(isWithinViewingWindow(new Date('2026-10-16T10:00:00Z'), '07:30', '17:00', 'Asia/Ho_Chi_Minh'), false);
  assert.throws(() => isWithinViewingWindow(new Date(), '25:00', '17:00', 'Asia/Ho_Chi_Minh'));
});

test('admin viewing schedule requires a valid IANA timezone and a same-day forward window', () => {
  assert.equal(validViewingSchedule('07:30', '17:00', 'Asia/Ho_Chi_Minh'), true);
  assert.equal(validViewingSchedule('17:00', '07:30', 'Asia/Ho_Chi_Minh'), false);
  assert.equal(validViewingSchedule('07:30', '07:30', 'Asia/Ho_Chi_Minh'), false);
  assert.equal(validViewingSchedule('07:30', '17:00', 'Invalid/Zone'), false);
  assert.equal(validViewingSchedule('24:00', '25:00', 'UTC'), false);
});

test('TOTP follows RFC 6238 SHA-1 vector and accepts only six digits', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(verifyTotp(secret, '287082', 59_000), true);
  assert.equal(verifyTotp(secret, '287083', 59_000), false);
  assert.equal(verifyTotp(secret, '287082x', 59_000), false);
  assert.equal(verifyTotp(createTotpSecret(), '000000', 59_000), false);
  assert.equal(matchTotpCounter(secret, '287082', 59_000), 1);
});

test('MFA seed encryption authenticates ciphertext and key', () => {
  const key = 'k'.repeat(32); const seed = createTotpSecret();
  const ciphertext = encryptSecret(seed, key);
  assert.equal(decryptSecret(ciphertext, key), seed);
  assert.throws(() => decryptSecret(ciphertext, 'x'.repeat(32)));
});

test('MediaMTX adapter accepts only camera-scoped WHIP publish and WebRTC read shapes', () => {
  const cameraId = '123e4567-e89b-42d3-a456-426614174000';
  assert.equal(cameraPath(cameraId), `cam-${cameraId}`);
  assert.equal(isUuid(cameraId), true);
  assert.equal(isUuid('../not-a-uuid'), false);
  assert.deepEqual(mediaRequest({ action: 'publish', protocol: 'webrtc', path: cameraPath(cameraId), token: 'opaque-publisher-token' }), {
    action: 'publish', path: cameraPath(cameraId), cameraId, token: 'opaque-publisher-token'
  });
  assert.deepEqual(mediaRequest({ action: 'read', protocol: 'webrtc', path: cameraPath(cameraId), token: 'opaque', id: '123e4567-e89b-42d3-a456-426614174001' }), {
    action: 'read', path: cameraPath(cameraId), cameraId, token: 'opaque', readerId: '123e4567-e89b-42d3-a456-426614174001'
  });
  assert.deepEqual(mediaRequest({ action: 'read', protocol: 'webrtc', path: cameraPath(cameraId), token: 'opaque' }), {
    action: 'read', path: cameraPath(cameraId), cameraId, token: 'opaque', readerId: null
  });
  assert.equal(mediaRequest({ action: 'read', protocol: 'hls', path: cameraPath(cameraId), token: 'opaque', id: '123e4567-e89b-42d3-a456-426614174001' }), null);
  assert.equal(mediaRequest({ action: 'read', protocol: 'webrtc', path: 'cam-../etc/passwd', token: 'opaque', id: '123e4567-e89b-42d3-a456-426614174001' }), null);
});

test('WHEP ICE Link parsing accepts STUN and authenticated TURN and ignores unsafe URLs', () => {
  assert.deepEqual(parseIceServers('<stun:stun.example.net:3478>; rel="ice-server", <turns:turn.example.net:5349?transport=tcp>; rel="ice-server"; username="abc"; credential="secret", <https://evil.example>; rel="ice-server"'), [
    { urls: 'stun:stun.example.net:3478' },
    { urls: 'turns:turn.example.net:5349?transport=tcp', username: 'abc', credential: 'secret' }
  ]);
});

test('admin media status distinguishes an offline path from an unavailable media API', () => {
  const cameraId = '123e4567-e89b-42d3-a456-426614174000';
  assert.equal(mediaPathStatuses(null, [cameraId]), null);
  assert.deepEqual(mediaPathStatuses({ pageCount: 1, items: [{ name: cameraPath(cameraId), online: true, readerCount: 1 }] }, [cameraId]).get(cameraId), {
    sourceOnline: true, activeViewers: 1
  });
  assert.deepEqual(mediaPathStatuses({ pageCount: 0, items: [] }, [cameraId]).get(cameraId), {
    sourceOnline: false, activeViewers: 0
  });
  assert.equal(mediaPathStatuses({ pageCount: 2, items: [] }, [cameraId]), null);
});

test('WHEP policy accepts only bounded one-video browser offers and rejects audio/data sections', () => {
  const video = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n';
  assert.equal(isVideoOnlyOffer(video), true);
  assert.equal(isVideoOnlyOffer(`${video}m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n`), false);
  assert.equal(isVideoOnlyOffer(`${video}m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n`), false);
  assert.equal(isVideoOnlyOffer('v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'), false);
  assert.equal(isVideoOnlyOffer(`${video}${'x'.repeat(65 * 1024)}`), false);
});
