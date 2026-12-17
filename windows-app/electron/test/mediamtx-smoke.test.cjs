'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const mediamtx = path.resolve(__dirname, '../../vendor/mediamtx.exe');
const VIEWER_USER = 'app-viewer';
const VIEWER_PASSWORD = 'test-only-viewer-password';

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

function basicAuth(user, password) {
  return `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
}

test('bundled MediaMTX enforces reader credentials and path scope on WHEP preflight', {
  skip: !fs.existsSync(mediamtx) && 'Run npm run fetch:mediamtx to download the checksum-pinned Windows binary'
}, async t => {
  const httpPort = await freePort();
  const iceTcpPort = await freePort();
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kidscam-mediamtx-smoke-'));
  const configPath = path.join(tempDir, 'mediamtx.yml');
  const config = `logLevel: info
logDestinations: [stdout]
authMethod: internal
authInternalUsers:
  - user: ${VIEWER_USER}
    pass: ${VIEWER_PASSWORD}
    ips: []
    permissions:
      - action: read
        path: testcamera
rtsp: false
rtmp: false
hls: false
webrtc: true
webrtcAddress: 127.0.0.1:${httpPort}
webrtcEncryption: false
webrtcAllowOrigins:
  - http://127.0.0.1:${httpPort}
webrtcLocalUDPAddress: ""
webrtcLocalTCPAddress: 127.0.0.1:${iceTcpPort}
webrtcIPsFromInterfaces: false
webrtcAdditionalHosts:
  - 127.0.0.1
srt: false
playback: false
api: false
metrics: false
pprof: false
moq: false
paths:
  testcamera:
    source: rtsp://127.0.0.1:1/synthetic-test-source
    sourceOnDemand: true
    record: false
    maxReaders: 1
  othercamera:
    source: publisher
    record: false
    maxReaders: 1
`;
  await fsp.writeFile(configPath, config, { encoding: 'utf8', mode: 0o600 });

  const child = spawn(mediamtx, [configPath], {
    cwd: tempDir,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  const appendOutput = chunk => { output = `${output}${chunk.toString('utf8')}`.slice(-32_768); };
  child.stdout.on('data', appendOutput);
  child.stderr.on('data', appendOutput);
  let exited = false;
  child.once('exit', () => { exited = true; });

  t.after(async () => {
    if (!exited) {
      child.kill();
      await Promise.race([
        new Promise(resolve => child.once('exit', resolve)),
        new Promise(resolve => setTimeout(resolve, 3000))
      ]);
    }
    await fsp.rm(tempDir, { recursive: true, force: true });
  });

  const readyLine = `127.0.0.1:${httpPort} (TCP/HTTP)`;
  const deadline = Date.now() + 10_000;
  while (!output.includes(readyLine) && Date.now() < deadline) {
    if (exited) assert.fail(`MediaMTX exited during startup:\n${output}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(output.includes(readyLine), `MediaMTX did not become ready:\n${output}`);

  const endpoint = `http://127.0.0.1:${httpPort}`;
  const unauthenticated = await fetch(`${endpoint}/testcamera/whep`, {
    method: 'OPTIONS',
    headers: { Origin: endpoint }
  });
  assert.equal(unauthenticated.status, 401, 'a reader without credentials must be denied');
  assert.match(unauthenticated.headers.get('www-authenticate') || '', /^Basic\b/i);

  const authorized = await fetch(`${endpoint}/testcamera/whep`, {
    method: 'OPTIONS',
    headers: { Origin: endpoint, Authorization: basicAuth(VIEWER_USER, VIEWER_PASSWORD) }
  });
  assert.equal(authorized.status, 204, 'the scoped viewer should be allowed to negotiate WHEP');
  assert.match(authorized.headers.get('access-control-allow-methods') || '', /POST/i);

  const wrongPath = await fetch(`${endpoint}/othercamera/whep`, {
    method: 'OPTIONS',
    headers: { Origin: endpoint, Authorization: basicAuth(VIEWER_USER, VIEWER_PASSWORD) }
  });
  assert.equal(wrongPath.status, 401, 'a viewer must not read another path');
});
