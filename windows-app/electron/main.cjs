'use strict';

const { app, BrowserWindow, ipcMain, session, safeStorage, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const net = require('node:net');
const dgram = require('node:dgram');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { probeRtspTracks } = require('./rtsp-probe.cjs');
const { retryDelayMs } = require('./gateway-retry.cjs');
const { drainChildOutput, stopChildProcess } = require('./gateway-process.cjs');

const PRODUCT = 'KidsCam Local';
let viewerHttpPort;
let viewerUdpPort;
const VIEWER_USER = 'app-viewer';
const PATH_NAME = 'testcamera';
const CAMERA_FILE = 'camera-settings.dpapi';
let mainWindow;
let gateway;
let viewerPassword;
let authChallengeCount = 0;
let gatewayState = { state: 'stopped', message: 'Chưa kết nối camera.' };
let closing = false;
let autoRestartEnabled = false;
let retryCount = 0;
let restartTimer;
let stabilityTimer;
let quitInProgress = false;
let allowFinalQuit = false;
const MAX_RESTART_ATTEMPTS = 8;
const LOGIN_STARTUP_ARG = '--kids-cam-autostart';
const LOGIN_ITEM_NAME = 'KidsCamLocalGateway';
const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) app.quit();
else app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

function emitStatus(state, message) {
  gatewayState = { state, message };
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('gateway:status', gatewayState);
}

function settingsPath() {
  return path.join(app.getPath('userData'), CAMERA_FILE);
}

function privateIpv4(host) {
  if (net.isIP(host) !== 4) return false;
  const octets = host.split('.').map(Number);
  if (octets.some((part) => part < 0 || part > 255)) return false;
  return octets[0] === 10 ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168);
}

function validateCamera(input, previous = null) {
  if (!input || typeof input !== 'object') throw new Error('Thiếu thông tin camera.');
  const host = String(input.host || '').trim();
  if (!privateIpv4(host)) throw new Error('Nhập IPv4 riêng của camera (10.x, 172.16–31.x hoặc 192.168.x).');
  const port = Number(input.port || 554);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Cổng RTSP không hợp lệ.');
  const streamPath = String(input.streamPath || '').trim();
  if (!streamPath || streamPath.length > 240 || /[?#\\\s\u0000-\u001f]/.test(streamPath)) {
    throw new Error('Đường dẫn luồng không hợp lệ. Nhập dạng /Streaming/channels/102.');
  }
  const username = String(input.username || '');
  const password = String(input.password || '');
  if (!username || !password) throw new Error('Nhập tài khoản chỉ có quyền xem và mật khẩu camera.');
  if (/[\r\n\u0000]/.test(username + password)) throw new Error('Thông tin camera chứa ký tự không hợp lệ.');
  const remoteWhipUrl = String(input.remoteWhipUrl || '').trim();
  let remoteToken = String(input.remoteToken || '').trim();
  let sameSavedDestination = false;
  if (previous?.remoteWhipUrl && remoteWhipUrl) {
    try { sameSavedDestination = new URL(remoteWhipUrl).href === new URL(previous.remoteWhipUrl).href; } catch {}
  }
  if (!remoteWhipUrl && remoteToken) throw new Error('Đã bỏ URL server nhưng vẫn còn token. Hãy xóa token để chỉ xem tại chỗ.');
  if (remoteWhipUrl && !remoteToken && input.keepRemoteToken === true && sameSavedDestination) remoteToken = previous.remoteToken;
  if (Boolean(remoteWhipUrl) !== Boolean(remoteToken)) throw new Error('Để gửi lên server, nhập token mới hoặc chọn giữ token đã lưu khi URL không đổi.');
  if (remoteWhipUrl) {
    let target;
    try { target = new URL(remoteWhipUrl); } catch { throw new Error('URL WHIP không hợp lệ.'); }
    const cameraPath = /^\/cam-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/whip$/i;
    const host = target.hostname.toLowerCase();
    const literalHost = host.replace(/^\[|\]$/g, '');
    const localSuffixes = ['.local', '.internal', '.localhost', '.test', '.invalid', '.example', '.home.arpa'];
    const localOrLiteralHost = net.isIP(literalHost) !== 0 || !host.includes('.') || localSuffixes.some(suffix => host.endsWith(suffix)) || host === 'localhost';
    if (target.protocol !== 'https:' || !host || localOrLiteralHost || target.username || target.password || target.search || target.hash || (target.port && target.port !== '443') || !cameraPath.test(target.pathname)) {
      throw new Error('URL WHIP phải là HTTPS trên hostname public và đúng dạng /cam-ID/whip do portal cấp.');
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(remoteToken)) throw new Error('Token WHIP không đúng định dạng. Hãy tạo lại token camera trong portal.');
    if (input.remoteConsent !== true) throw new Error('Hãy xác nhận camera test trống, đã tắt audio tại nguồn và chỉ dùng cho thử nghiệm.');
  }
  return { host, port, streamPath: streamPath.startsWith('/') ? streamPath : `/${streamPath}`, username, password, remoteWhipUrl: remoteWhipUrl || null, remoteToken: remoteToken || null, remoteConsent: remoteWhipUrl ? true : false, autoStartAtLogin: false };
}

function cameraDisplaySettings(camera) {
  if (!camera) return null;
  return {
    host: camera.host,
    port: camera.port,
    streamPath: camera.streamPath,
    username: camera.username,
    remoteWhipUrl: camera.remoteWhipUrl || '',
    hasRemoteToken: Boolean(camera.remoteWhipUrl && camera.remoteToken)
  };
}

function requireProtectedStorage() {
  if (process.platform !== 'win32' || !safeStorage.isEncryptionAvailable()) {
    throw new Error('Windows chưa sẵn sàng mã hóa thông tin. Không lưu mật khẩu.');
  }
  // Electron versions that expose the backend selector let us enforce DPAPI
  // explicitly. Older Windows builds use DPAPI but do not provide this method.
  if (typeof safeStorage.getSelectedStorageBackend === 'function') {
    const backend = safeStorage.getSelectedStorageBackend();
    if (backend !== 'dpapi') throw new Error('Mã hóa DPAPI của Windows không khả dụng; ứng dụng đã từ chối lưu bí mật.');
  }
}

async function readCamera() {
  requireProtectedStorage();
  const encrypted = await fsp.readFile(settingsPath());
  const camera = JSON.parse(safeStorage.decryptString(encrypted));
  return { ...camera, remoteConsent: camera.remoteConsent === true, autoStartAtLogin: camera.autoStartAtLogin === true };
}

function setLoginItem(enabled) {
  if (!app.isPackaged) throw new Error('Tự khởi động chỉ bật được sau khi cài bản Windows chính thức.');
  app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: [LOGIN_STARTUP_ARG], name: LOGIN_ITEM_NAME });
  const state = app.getLoginItemSettings({ path: process.execPath, args: [LOGIN_STARTUP_ARG] });
  if (state.openAtLogin !== enabled || (enabled && state.executableWillLaunchAtLogin !== true)) {
    throw new Error('Windows không xác nhận được thiết lập tự khởi động.');
  }
}

async function writeCamera(camera) {
  requireProtectedStorage();
  const folder = app.getPath('userData');
  await fsp.mkdir(folder, { recursive: true });
  const encrypted = safeStorage.encryptString(JSON.stringify(camera));
  const target = settingsPath();
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  await fsp.writeFile(temporary, encrypted, { flag: 'wx' });
  await fsp.rename(temporary, target);
}

function resolveMediaFiles() {
  if (app.isPackaged) {
    return {
      executable: path.join(process.resourcesPath, 'media', 'mediamtx.exe'),
      config: path.join(process.resourcesPath, 'media', 'mediamtx.yml'),
      remoteConfig: path.join(process.resourcesPath, 'media', 'mediamtx-remote.yml')
    };
  }
  const base = path.resolve(__dirname, '..');
  return {
    executable: path.join(base, 'vendor', 'mediamtx.exe'),
    config: path.join(__dirname, 'mediamtx.yml'),
    remoteConfig: path.join(__dirname, 'mediamtx-remote.yml')
  };
}

function buildRtspUrl(camera) {
  const user = encodeURIComponent(camera.username);
  const password = encodeURIComponent(camera.password);
  return `rtsp://${user}:${password}@${camera.host}:${camera.port}${camera.streamPath}`;
}

function freeTcpPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function freeUdpPort() {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    socket.once('error', reject);
    socket.bind(0, '127.0.0.1', () => {
      const port = socket.address().port;
      socket.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function waitForListener(child, port, udpPort, maxMs = 12000) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const expected = `[WebRTC] started with listeners on 127.0.0.1:${port} (TCP/HTTP), 127.0.0.1:${udpPort} (UDP/ICE)`;
    const finish = (error) => {
      clearTimeout(timeout);
      child.stdout.removeListener('data', onData);
      child.removeListener('exit', onExit);
      child.removeListener('error', onError);
      if (error) reject(error); else resolve();
    };
    const onData = chunk => {
      buffer = (buffer + chunk.toString('utf8')).slice(-8192);
      if (buffer.includes(expected)) finish();
    };
    const onExit = () => finish(new Error('Gateway dừng trước khi MediaMTX mở đủ cổng xem cục bộ. Kiểm tra camera test hoặc bản cài.'));
    const onError = () => finish(new Error('Không khởi động được tiến trình MediaMTX đi kèm bản cài.'));
    const timeout = setTimeout(() => finish(new Error('Hết thời gian chờ MediaMTX mở cổng xem cục bộ. Hãy thử khởi động lại ứng dụng.')), maxMs);
    child.stdout.on('data', onData);
    child.once('exit', onExit);
    child.once('error', onError);
  });
}

async function startGateway({ retry = false, loginStartup = false } = {}) {
  if (gateway && gateway.exitCode === null) return { ok: true };
  const camera = await readCamera();
  const files = resolveMediaFiles();
  const configFile = camera.remoteWhipUrl ? files.remoteConfig : files.config;
  if (!fs.existsSync(files.executable) || !fs.existsSync(files.config) || (camera.remoteWhipUrl && !fs.existsSync(configFile))) {
    throw new Error('Thiếu MediaMTX trong bộ cài. Cài lại ứng dụng từ bộ cài đầy đủ.');
  }
  if (camera.remoteWhipUrl) {
    if (loginStartup && (!camera.autoStartAtLogin || !camera.remoteConsent)) {
      throw new Error('Tự khởi động từ chối gửi stream vì chưa có xác nhận lưu trữ hợp lệ. Mở ứng dụng và bật lại tùy chọn tự khởi động nếu camera test vẫn đáp ứng điều kiện.');
    }
    if (!retry && !loginStartup) {
      const choice = await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        buttons: ['Hủy', 'Bắt đầu gửi'],
        defaultId: 0,
        cancelId: 0,
        title: 'Xác nhận gửi camera test',
        message: 'Luồng camera sẽ được gửi tới server trường qua kết nối mã hóa.',
        detail: 'Trước khi mở gateway, ứng dụng sẽ đăng nhập RTSP và đọc SDP; nếu nguồn có audio hoặc track khác video thì sẽ dừng, không gửi stream. Vẫn phải tắt audio ở camera/NVR, dùng phòng test trống không có trẻ/người khác và tài khoản chỉ xem.'
      });
      if (choice.response !== 1) return { ok: false, error: 'Đã hủy kết nối server.' };
    }
    emitStatus('starting', 'Đang xác minh tài khoản RTSP và kiểm tra chỉ có track video...');
    await probeRtspTracks(camera, { requireAuthentication: true });
  }
  viewerHttpPort = await freeTcpPort();
  viewerUdpPort = await freeUdpPort();
  viewerPassword = crypto.randomBytes(32).toString('base64url');
  authChallengeCount = 0;
  const childEnv = {};
  for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP']) {
    if (process.env[name]) childEnv[name] = process.env[name];
  }
  childEnv.MTX_PATHS_TESTCAMERA_SOURCE = buildRtspUrl(camera);
  childEnv.MTX_AUTHINTERNALUSERS_0_PASS = viewerPassword;
  childEnv.MTX_WEBRTCADDRESS = `127.0.0.1:${viewerHttpPort}`;
  childEnv.MTX_WEBRTCLOCALUDPADDRESS = `127.0.0.1:${viewerUdpPort}`;
  childEnv.MTX_WEBRTCALLOWORIGINS_0 = `http://127.0.0.1:${viewerHttpPort}`;
  if (camera.remoteWhipUrl) {
    const destination = new URL(camera.remoteWhipUrl);
    childEnv.MTX_PATHS_TESTCAMERA_FORWARD_0_DEST = `whips://${destination.host}${destination.pathname}`;
    childEnv.MTX_PATHS_TESTCAMERA_FORWARD_0_WHIPBEARERTOKEN = camera.remoteToken;
  }
  const child = spawn(files.executable, [configFile], {
    cwd: app.getPath('userData'),
    env: childEnv,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  gateway = child;
  autoRestartEnabled = true;
  if (!retry) retryCount = 0;
  // Drain vendor output for the full child lifetime; never persist vendor logs.
  drainChildOutput(child);
  let rejectLaunch;
  const launchFailure = new Promise((_resolve, reject) => { rejectLaunch = reject; });
  child.once('error', (error) => {
    if (gateway === child) gateway = null;
    emitStatus('error', 'Không khởi động được dịch vụ xem camera.');
    rejectLaunch(error);
  });
  child.on('exit', (code) => {
    if (stabilityTimer) clearTimeout(stabilityTimer);
    if (gateway === child) gateway = null;
    viewerPassword = undefined;
    viewerHttpPort = undefined;
    viewerUdpPort = undefined;
    if (!closing && autoRestartEnabled && gatewayState.state === 'running') scheduleGatewayRestart(code);
    else if (!closing && gatewayState.state === 'running') emitStatus('error', code === 0 ? 'Dịch vụ camera đã dừng.' : 'Dịch vụ camera bị dừng bất ngờ.');
  });
  emitStatus('starting', 'Đang khởi động gateway cục bộ...');
  try {
    await Promise.race([waitForListener(child, viewerHttpPort, viewerUdpPort), launchFailure]);
  } catch (error) {
    await stopGateway({ keepRetry: retry });
    viewerHttpPort = undefined;
    viewerUdpPort = undefined;
    throw error;
  }
  emitStatus('running', camera.remoteWhipUrl
    ? 'Gateway đang chạy. Đang thử gửi stream ra server trường; kiểm tra portal để xác nhận camera online.'
    : 'Gateway đang chạy trên máy này. Mở hình để bắt đầu kết nối camera.');
  if (stabilityTimer) clearTimeout(stabilityTimer);
  stabilityTimer = setTimeout(() => { retryCount = 0; }, 120_000);
  stabilityTimer.unref?.();
  if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('gateway:viewer-url', `http://127.0.0.1:${viewerHttpPort}/${PATH_NAME}/`);
  }
  return { ok: true };
}

function scheduleGatewayRestart(exitCode = 'unknown') {
  if (!autoRestartEnabled || closing || restartTimer) return;
  if (retryCount >= MAX_RESTART_ATTEMPTS) {
    autoRestartEnabled = false;
    emitStatus('error', 'Gateway đã thử kết nối lại nhiều lần nhưng chưa thành công. Kiểm tra máy, camera và mạng rồi bấm Mở camera.');
    return;
  }
  const attempt = retryCount++;
  const delay = retryDelayMs(attempt);
  emitStatus('reconnecting', `Gateway dừng bất ngờ (mã ${exitCode}). Sẽ tự thử lại sau ${Math.ceil(delay / 1000)} giây · lần ${attempt + 1}/${MAX_RESTART_ATTEMPTS}...`);
  restartTimer = setTimeout(async () => {
    restartTimer = undefined;
    if (!autoRestartEnabled || closing) return;
    try { await startGateway({ retry: true }); }
    catch (error) {
      emitStatus('reconnecting', `Chưa kết nối lại được: ${safeError(error)}. Đang chờ lần thử tiếp theo...`);
      scheduleGatewayRestart('retry-failed');
    }
  }, delay);
}

async function stopGateway({ keepRetry = false } = {}) {
  if (!keepRetry) {
    autoRestartEnabled = false;
    if (restartTimer) clearTimeout(restartTimer);
    if (stabilityTimer) clearTimeout(stabilityTimer);
    restartTimer = undefined;
    stabilityTimer = undefined;
  }
  const current = gateway;
  if (!current) {
    emitStatus(keepRetry ? 'reconnecting' : 'stopped', keepRetry ? 'Gateway sẽ tiếp tục thử kết nối lại.' : 'Gateway đã dừng.');
    viewerPassword = undefined;
    viewerHttpPort = undefined;
    viewerUdpPort = undefined;
    return { ok: true };
  }
  closing = true;
  await stopChildProcess(current);
  closing = false;
  gateway = null;
  viewerPassword = undefined;
  viewerHttpPort = undefined;
  viewerUdpPort = undefined;
  emitStatus(keepRetry ? 'reconnecting' : 'stopped', keepRetry ? 'Gateway sẽ tiếp tục thử kết nối lại.' : 'Gateway đã dừng.');
  return { ok: true };
}

function installAuthHandler(viewerSession) {
  // Electron's automatic HTTP-auth challenge handling is not consistently
  // applied to every fetch made by MediaMTX's WebRTC page. Add Basic auth only
  // to this app's exact loopback stream path; the renderer never receives it.
  viewerSession.webRequest.onBeforeSendHeaders(
    { urls: ['http://127.0.0.1/*'] },
    (details, callback) => {
      const requestHeaders = { ...details.requestHeaders };
      for (const key of Object.keys(requestHeaders)) {
        if (key.toLowerCase() === 'authorization') delete requestHeaders[key];
      }
      if (viewerPassword && viewerHttpPort && details.url.startsWith(`http://127.0.0.1:${viewerHttpPort}/${PATH_NAME}/`)) {
        const credentials = Buffer.from(`${VIEWER_USER}:${viewerPassword}`, 'utf8').toString('base64');
        requestHeaders.Authorization = `Basic ${credentials}`;
      }
      callback({ requestHeaders });
    }
  );

  viewerSession.on('login', (event, details, authInfo, callback) => {
    const permitted = !authInfo.isProxy && authInfo.host === '127.0.0.1' && Number(authInfo.port) === viewerHttpPort;
    if (!permitted || !viewerPassword) {
      event.preventDefault();
      callback();
      return;
    }
    authChallengeCount += 1;
    if (authChallengeCount > 12) {
      event.preventDefault();
      callback();
      emitStatus('error', 'Viewer bị từ chối xác thực. Hãy dừng gateway và lưu lại thông tin camera để tạo phiên mới.');
      return;
    }
    event.preventDefault();
    callback(VIEWER_USER, viewerPassword);
  });
}

function safeError(error) {
  const message = error && typeof error.message === 'string' ? error.message : 'Có lỗi không xác định.';
  return message.replace(/rtsp(s)?:\/\/[^\s"']+/gi, 'RTSP_URL_REDACTED').slice(0, 300);
}

async function createWindow() {
  const viewerSession = session.fromPartition('temp:kidscam-viewer', { cache: false });
  installAuthHandler(viewerSession);
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 860,
    minHeight: 620,
    title: PRODUCT,
    backgroundColor: '#f4f7fb',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      partition: 'temp:kidscam-viewer',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) event.preventDefault();
  });
  await mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  app.setAppUserModelId('com.kidscam.localviewer');
  await createWindow();
  if (process.argv.includes(LOGIN_STARTUP_ARG)) {
    try {
      const camera = await readCamera();
      if (!camera.autoStartAtLogin) return;
      if (camera.remoteWhipUrl && !camera.remoteConsent) {
        emitStatus('error', 'Gateway tự khởi động đã dừng: thiếu xác nhận remote đã lưu. Mở app để kiểm tra cấu hình.');
        return;
      }
      emitStatus('starting', 'Đang khởi động gateway theo lựa chọn đã lưu khi đăng nhập Windows...');
      await startGateway({ loginStartup: true });
    } catch (error) {
      emitStatus('error', safeError(error));
    }
  }
}).catch((error) => {
  dialog.showErrorBox(PRODUCT, safeError(error));
  app.quit();
});

app.on('before-quit', (event) => {
  // Electron may terminate immediately after before-quit. Wait for MediaMTX
  // to exit (or be force-stopped) before allowing the application to close.
  if (allowFinalQuit) return;
  event.preventDefault();
  if (quitInProgress) return;
  quitInProgress = true;
  autoRestartEnabled = false;
  if (restartTimer) clearTimeout(restartTimer);
  if (stabilityTimer) clearTimeout(stabilityTimer);
  restartTimer = undefined;
  stabilityTimer = undefined;
  stopGateway().catch(() => {}).finally(() => {
    allowFinalQuit = true;
    app.quit();
  });
});

ipcMain.handle('app:get-state', async () => {
  let configured = false;
  let remoteConfigured = false;
  let autoStartAtLogin = false;
  let cameraSettings = null;
  try {
    const camera = await readCamera();
    configured = true;
    remoteConfigured = Boolean(camera.remoteWhipUrl && camera.remoteToken);
    autoStartAtLogin = camera.autoStartAtLogin;
    cameraSettings = cameraDisplaySettings(camera);
  } catch {}
  return { configured, remoteConfigured, autoStartAtLogin, cameraSettings, gateway: gatewayState };
});

ipcMain.handle('camera:save', async (_event, input) => {
  try {
    if (gateway) throw new Error('Hãy dừng gateway trước khi thay đổi camera.');
    let previous = null;
    try { previous = await readCamera(); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const camera = validateCamera(input, previous);
    // Changing camera credentials or destination clears the durable login-start consent.
    camera.autoStartAtLogin = false;
    try { setLoginItem(false); } catch (error) {
      // Development builds have no installed login item; local camera testing remains available.
      if (app.isPackaged) throw error;
    }
    try { await writeCamera(camera); }
    catch (error) {
      if (app.isPackaged && previous?.autoStartAtLogin) {
        try { setLoginItem(true); } catch {}
      }
      throw error;
    }
    return { ok: true, remoteConfigured: Boolean(camera.remoteWhipUrl && camera.remoteToken), cameraSettings: cameraDisplaySettings(camera) };
  } catch (error) {
    return { ok: false, error: safeError(error) };
  }
});

ipcMain.handle('gateway:set-auto-start', async (_event, enabled) => {
  if (typeof enabled !== 'boolean') return { ok: false, error: 'Tùy chọn tự khởi động không hợp lệ.' };
  try {
    if (gateway) throw new Error('Hãy dừng gateway trước khi đổi tùy chọn tự khởi động.');
    const camera = await readCamera();
    if (enabled && camera.remoteWhipUrl && !camera.remoteConsent) {
      throw new Error('Chưa có xác nhận camera test cần thiết để tự gửi stream. Cấu hình lại camera và xác nhận điều kiện thử nghiệm.');
    }
    const previous = camera.autoStartAtLogin;
    camera.autoStartAtLogin = enabled;
    await writeCamera(camera);
    try { setLoginItem(enabled); }
    catch (error) {
      camera.autoStartAtLogin = previous;
      await writeCamera(camera);
      throw error;
    }
    return { ok: true, enabled };
  } catch (error) {
    return { ok: false, error: safeError(error) };
  }
});

ipcMain.handle('gateway:start', async () => {
  try { return await startGateway(); }
  catch (error) { emitStatus('error', safeError(error)); return { ok: false, error: safeError(error) }; }
});

ipcMain.handle('gateway:stop', async () => stopGateway());

ipcMain.handle('camera:forget', async () => {
  await stopGateway();
  try { setLoginItem(false); } catch (error) {
    if (app.isPackaged) return { ok: false, error: 'Không tắt được tự khởi động Windows; chưa xóa cấu hình.' };
  }
  try { await fsp.unlink(settingsPath()); } catch (error) { if (error.code !== 'ENOENT') return { ok: false, error: 'Không xóa được cấu hình đã mã hóa.' }; }
  return { ok: true };
});
