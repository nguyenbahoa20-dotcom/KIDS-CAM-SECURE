'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createServer: createHttpServer } = require('node:http');
const { createServer: createTcpServer } = require('node:net');
const dgram = require('node:dgram');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const mediamtx = path.resolve(__dirname, '../../vendor/mediamtx.exe');
const edgeCandidates = [
  process.env.EDGE_BIN,
  path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
].filter(Boolean);
const edge = edgeCandidates.find(candidate => fs.existsSync(candidate));
const PUBLISH_TOKEN = 'test-only-publish-token';
const VIEW_TOKEN = 'test-only-view-token';
const MEDIA_API_USER = 'test-control';
const MEDIA_API_PASSWORD = 'test-only-control-password';
const CAMERA_PATH = 'cam-10000000-0000-4000-8000-000000000001';

async function freeTcpPort() {
  const server = createTcpServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function freeUdpPort() {
  // Windows can assign excluded ephemeral UDP ports when binding port zero.
  // Probe a bounded high-port range explicitly, then let MediaMTX bind it.
  for (let port = 50000; port <= 55000; port += 1) {
    const socket = dgram.createSocket('udp4');
    const bound = await new Promise(resolve => {
      socket.once('error', () => resolve(false));
      socket.bind(port, '127.0.0.1', () => resolve(true));
    });
    if (!bound) { try { socket.close(); } catch {} continue; }
    await new Promise(resolve => socket.close(resolve));
    return port;
  }
  throw new Error('No loopback UDP port available for MediaMTX ICE');
}

function basicAuth(user, password) {
  return 'Basic ' + Buffer.from(user + ':' + password, 'utf8').toString('base64');
}

function mediaConfig(httpPort, icePort, authPort, apiPort, origin) {
  return [
    'logLevel: info',
    'logDestinations: [stdout]',
    'authMethod: http',
    'authHTTPAddress: http://127.0.0.1:' + authPort + '/auth',
    'authHTTPExclude:',
    '  - action: api',
    'authInternalUsers:',
    '  - user: ' + MEDIA_API_USER,
    '    pass: ' + MEDIA_API_PASSWORD,
    '    ips: []',
    '    permissions:',
    '      - action: api',
    'rtsp: false',
    'rtmp: false',
    'hls: false',
    'webrtc: true',
    'webrtcAddress: 127.0.0.1:' + httpPort,
    'webrtcEncryption: false',
    'webrtcAllowOrigins:',
    '  - ' + origin,
    'webrtcLocalUDPAddress: 127.0.0.1:' + icePort,
    'webrtcLocalTCPAddress: ""',
    'webrtcIPsFromInterfaces: false',
    'webrtcAdditionalHosts:',
    '  - 127.0.0.1',
    'srt: false',
    'playback: false',
    'api: true',
    'apiAddress: 127.0.0.1:' + apiPort,
    'metrics: false',
    'pprof: false',
    'moq: false',
    'paths:',
    '  ' + CAMERA_PATH + ':',
    '    source: publisher',
    '    record: false',
    '    overridePublisher: false',
    '    maxReaders: 1',
    ''
  ].join('\n');
}

async function stopProcess(child, tree = false) {
  if (!child || child.exitCode !== null) return;
  if (tree && process.platform === 'win32' && child.pid) {
    await new Promise(resolve => {
      const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.once('exit', resolve);
      killer.once('error', resolve);
      setTimeout(resolve, 3000).unref();
    });
  } else {
    try { child.kill(); } catch {}
  }
  if (child.exitCode !== null) return;
  await Promise.race([
    new Promise(resolve => child.once('exit', resolve)),
    new Promise(resolve => setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 1500))
  ]);
}

const skipReason = !fs.existsSync(mediamtx)
  ? 'Run npm run fetch:mediamtx to download the checksum-pinned MediaMTX binary'
  : !edge ? 'Microsoft Edge was not found; set EDGE_BIN to msedge.exe' : false;

test('MediaMTX WHIP-to-WHEP loopback delivers a synthetic video frame in Edge', {
  skip: skipReason,
  timeout: 45_000
}, async t => {
  const httpPort = await freeTcpPort();
  const icePort = await freeUdpPort();
  const authPort = await freeTcpPort();
  const apiPort = await freeTcpPort();
  const browserPort = await freeTcpPort();
  const origin = 'http://127.0.0.1:' + browserPort;
  const mediaUrl = 'http://127.0.0.1:' + httpPort;
  const { mediaRequest } = await import(pathToFileURL(path.resolve(__dirname, '../../../server/src/media.js')).href);
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kidscam-webrtc-loopback-'));
  const configPath = path.join(tempDir, 'mediamtx.yml');
  await fsp.writeFile(configPath, mediaConfig(httpPort, icePort, authPort, apiPort, origin), { encoding: 'utf8', mode: 0o600 });

  const authRequests = [];
  const authServer = createHttpServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/auth') { res.writeHead(404).end(); return; }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let media;
    try { media = mediaRequest(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
    catch { media = null; }
    const permitted = media && media.path === CAMERA_PATH && (
      (media.action === 'publish' && media.token === PUBLISH_TOKEN) ||
      (media.action === 'read' && media.token === VIEW_TOKEN)
    );
    if (!permitted) { res.writeHead(401).end(); return; }
    authRequests.push({ action: media.action, path: media.path, readerId: media.readerId || null });
    res.writeHead(204).end();
  });
  await new Promise((resolve, reject) => {
    authServer.once('error', reject);
    authServer.listen(authPort, '127.0.0.1', resolve);
  });

  let report;
  let reportResolve;
  const reportPromise = new Promise(resolve => { reportResolve = resolve; });
  let revocationReportResolve;
  const revocationReportPromise = new Promise(resolve => { revocationReportResolve = resolve; });
  const html = await fsp.readFile(path.join(__dirname, 'webrtc-smoke.html'));
  const httpServer = createHttpServer(async (req, res) => {
    if (req.method === 'GET' && req.url && req.url.startsWith('/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(html);
      return;
    }
    if (req.method === 'POST' && req.url === '/report') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      try { report = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { report = { ok: false, error: 'invalid_browser_report' }; }
      res.writeHead(204).end();
      reportResolve(report);
      return;
    }
    if (req.method === 'POST' && req.url === '/report-revoked') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      let revocationReport;
      try { revocationReport = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { revocationReport = { ok: false, state: 'invalid_browser_report' }; }
      res.writeHead(204).end();
      revocationReportResolve(revocationReport);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(browserPort, '127.0.0.1', resolve);
  });

  const media = spawn(mediamtx, [configPath], { cwd: tempDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let mediaOutput = '';
  const appendMediaOutput = chunk => { mediaOutput = (mediaOutput + chunk.toString('utf8')).slice(-32768); };
  media.stdout.on('data', appendMediaOutput);
  media.stderr.on('data', appendMediaOutput);
  const profile = path.join(tempDir, 'edge-profile');
  const browser = spawn(edge, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--autoplay-policy=no-user-gesture-required',
    '--user-data-dir=' + profile,
    origin + '/?media=' + encodeURIComponent(mediaUrl) + '&path=' + encodeURIComponent(CAMERA_PATH)
  ], { cwd: tempDir, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let browserOutput = '';
  browser.stderr.on('data', chunk => { browserOutput = (browserOutput + chunk.toString('utf8')).slice(-16384); });

  t.after(async () => {
    await stopProcess(browser, true);
    await stopProcess(media);
    await new Promise(resolve => httpServer.close(() => resolve()));
    await new Promise(resolve => authServer.close(() => resolve()));
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try { await fsp.rm(tempDir, { recursive: true, force: true }); break; }
      catch (error) {
        if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error.code) || attempt === 4) break;
        await new Promise(resolve => setTimeout(resolve, 300));
      }
    }
  });

  const readyLine = '127.0.0.1:' + httpPort + ' (TCP/HTTP)';
  const readyDeadline = Date.now() + 10000;
  while (!mediaOutput.includes(readyLine) && Date.now() < readyDeadline) {
    if (media.exitCode !== null) assert.fail('MediaMTX exited during startup:\n' + mediaOutput);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(mediaOutput.includes(readyLine), 'MediaMTX did not become ready:\n' + mediaOutput);

  const rejectedViewer = await fetch(`${mediaUrl}/${CAMERA_PATH}/whep`, {
    method: 'OPTIONS',
    headers: { Origin: origin, Authorization: 'Bearer invalid-test-token' }
  });
  assert.equal(rejectedViewer.status, 401, 'MediaMTX must reject an invalid viewer ticket through its HTTP auth callback');

  let smokeTimeout;
  let result;
  try {
    result = await Promise.race([
      reportPromise,
      new Promise((_, reject) => { smokeTimeout = setTimeout(() => reject(new Error('Edge WebRTC smoke timed out. Browser output: ' + browserOutput + '\nMediaMTX output: ' + mediaOutput)), 30000); }),
      new Promise((_, reject) => browser.once('exit', code => reject(new Error('Edge exited before reporting (code ' + code + '). Browser output: ' + browserOutput + '\nMediaMTX output: ' + mediaOutput)))),
      new Promise((_, reject) => media.once('exit', code => reject(new Error('MediaMTX exited before browser reported (code ' + code + '). ' + mediaOutput))))
    ]);
  } finally {
    clearTimeout(smokeTimeout);
  }
  assert.ok(result && result.ok === true, 'Browser loopback WebRTC failed: ' + JSON.stringify(result));
  assert.ok(Number.isInteger(result.videoWidth) && result.videoWidth > 0, 'browser must decode a synthetic video frame');
  assert.ok(Number.isInteger(result.videoHeight) && result.videoHeight > 0, 'browser must report nonzero video height');
  assert.ok(Number(result.currentTime) > 0, 'browser must render at least one frame');
  assert.ok(Number.isInteger(result.snapshotBytes) && result.snapshotBytes >= 128, 'browser must encode a local PNG from the decoded WebRTC frame');
  assert.ok(authRequests.some(request => request.action === 'publish' && request.path === CAMERA_PATH), 'MediaMTX must authorize WHIP through the KidsCam media request contract');
  assert.ok(authRequests.some(request => request.action === 'read' && request.path === CAMERA_PATH && request.readerId), 'MediaMTX must bind WHEP to an authenticated reader through the KidsCam media request contract');

  const readerId = authRequests.find(request => request.action === 'read' && request.readerId)?.readerId;
  assert.ok(readerId, 'WHEP authorization must provide the MediaMTX reader ID needed for revocation');
  const kicked = await fetch(`http://127.0.0.1:${apiPort}/v3/webrtcsessions/kick/${readerId}`, {
    method: 'POST', headers: { Authorization: basicAuth(MEDIA_API_USER, MEDIA_API_PASSWORD) }
  });
  assert.equal(kicked.status, 200, 'MediaMTX Control API must accept the authenticated reader kick');
  let revokeResult;
  try {
    revokeResult = await Promise.race([
      revocationReportPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Edge did not observe the MediaMTX reader kick')), 16000))
    ]);
  } catch (error) {
    assert.fail(`${error.message}\nMediaMTX output: ${mediaOutput}\nBrowser output: ${browserOutput}`);
  }
  assert.equal(revokeResult?.ok, true, 'Edge must observe the viewer session being disconnected after the kick');
  assert.ok(['disconnected', 'failed', 'closed'].includes(revokeResult.connectionState), 'viewer connection must enter a terminal or disconnected state');
});
