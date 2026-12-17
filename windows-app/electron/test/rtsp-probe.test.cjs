'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { parseRtspResponse, probeRtspTracks } = require('../rtsp-probe.cjs');
const { retryDelayMs } = require('../gateway-retry.cjs');

async function mockRtsp(t, { sdp, status = 200, challenge = 'Digest realm="KidsCam", nonce="test-nonce", qop="auth", algorithm=MD5' }) {
  const requests = [];
  const server = net.createServer(socket => {
    let request = '';
    socket.on('data', chunk => {
      request += chunk.toString('latin1');
      if (!request.includes('\r\n\r\n')) return;
      requests.push(request);
      const authorization = request.match(/^Authorization:\s*(.+)$/im)?.[1];
      if (challenge && !authorization) {
        socket.end(`RTSP/1.0 401 Unauthorized\r\nCSeq: 1\r\nWWW-Authenticate: ${challenge}\r\nContent-Length: 0\r\n\r\n`);
        return;
      }
      if (status !== 200) {
        socket.end(`RTSP/1.0 ${status} Rejected\r\nCSeq: 2\r\nContent-Length: 0\r\n\r\n`);
        return;
      }
      const body = Buffer.from(sdp, 'utf8');
      socket.end(Buffer.concat([
        Buffer.from(`RTSP/1.0 200 OK\r\nCSeq: 2\r\nContent-Type: application/sdp\r\nContent-Length: ${body.length}\r\n\r\n`), body
      ]));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { port: server.address().port, requests };
}

const videoSdp = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 0 RTP/AVP 96\r\na=control:trackID=1\r\n';
const testCamera = port => ({ host: '127.0.0.1', port, streamPath: '/Streaming/channels/102', username: 'viewer', password: 'test-pass' });

test('RTSP gate authenticates with Digest and accepts a video-only SDP', async t => {
  const server = await mockRtsp(t, { sdp: videoSdp });
  const result = await probeRtspTracks(testCamera(server.port));
  assert.deepEqual(result, { videoOnly: true, authenticated: true, mediaTypes: ['video'] });
  assert.equal(server.requests.length, 2);
  assert.match(server.requests[0], /^DESCRIBE rtsp:\/\/127\.0\.0\.1:\d+\/Streaming\/channels\/102 RTSP\/1\.0/m);
  const authLine = server.requests[1].match(/^Authorization:\s*(.+)$/im)?.[1] || '';
  assert.match(authLine, /^Digest /);
  assert.equal(authLine.includes('test-pass'), false);
  const params = Object.fromEntries([...authLine.slice(7).matchAll(/([A-Za-z][\w-]*)=(?:"([^"]*)"|([^,\s]+))/g)].map(match => [match[1], match[2] ?? match[3]]));
  const md5 = value => require('node:crypto').createHash('md5').update(value).digest('hex');
  const uri = params.uri;
  const ha1 = md5('viewer:KidsCam:test-pass');
  const ha2 = md5(`DESCRIBE:${uri}`);
  assert.equal(params.response, md5(`${ha1}:test-nonce:${params.nc}:${params.cnonce}:auth:${ha2}`));
});

test('RTSP gate rejects an audio section before the caller can start remote forwarding', async t => {
  const server = await mockRtsp(t, { sdp: `${videoSdp}m=audio 0 RTP/AVP 0\r\na=control:trackID=2\r\n` });
  await assert.rejects(probeRtspTracks(testCamera(server.port)), /Không gửi stream: RTSP đang có audio/);
});

test('RTSP gate rejects streams that do not require authentication', async t => {
  const server = await mockRtsp(t, { sdp: videoSdp, challenge: null });
  await assert.rejects(probeRtspTracks(testCamera(server.port)), /không yêu cầu đăng nhập/);
});

test('RTSP gate rejects non-video media and malformed endpoints', async t => {
  const server = await mockRtsp(t, { sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=application 0 RTP/AVP 107\r\n' });
  await assert.rejects(probeRtspTracks(testCamera(server.port)), /Không gửi stream/);
  await assert.rejects(probeRtspTracks({ ...testCamera(server.port), host: 'example.com' }), /cấu hình không hợp lệ/);
});

test('RTSP gate times out a camera that accepts a connection but never answers', async t => {
  const sockets = [];
  const server = net.createServer(socket => sockets.push(socket));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise(resolve => server.close(resolve));
  });
  await assert.rejects(probeRtspTracks(testCamera(server.address().port), { timeoutMs: 80 }), /Hết thời gian kiểm tra RTSP/);
});

test('RTSP parser refuses oversized headers and SDP bodies', () => {
  assert.throws(() => parseRtspResponse(Buffer.from(`RTSP/1.0 200 OK\r\n${'X: a\r\n'.repeat(3000)}`)), /rtsp_headers_too_large/);
  assert.throws(() => parseRtspResponse(Buffer.from('RTSP/1.0 200 OK\r\nContent-Length: 200000\r\n\r\n')), /invalid_rtsp_content_length/);
});

test('gateway restart uses bounded exponential backoff', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 8].map(retryDelayMs), [2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  assert.throws(() => retryDelayMs(-1), /attempt/);
  assert.throws(() => retryDelayMs(1.5), /attempt/);
});
