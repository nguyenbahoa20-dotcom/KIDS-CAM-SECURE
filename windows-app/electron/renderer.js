'use strict';

const $ = (id) => document.getElementById(id);
const setupCard = $('setupCard');
const cameraForm = $('cameraForm');
const savedState = $('savedState');
const emptyViewer = $('emptyViewer');
const statusPill = $('statusPill');
const statusText = $('statusText');
const startButton = $('startButton');
const stopButton = $('stopButton');
const forgetButton = $('forgetButton');
const startupCard = $('startupCard');
const autoStartAtLogin = $('autoStartAtLogin');
const startupMessage = $('startupMessage');
const viewerCard = $('viewerCard');
const viewer = $('viewer');
const viewerLoading = $('viewerLoading');
let configured = false;
let remoteConfigured = false;
let running = false;
let safeCameraSettings = null;

function setFormEnabled(enabled) {
  for (const control of cameraForm.querySelectorAll('input,button[type="submit"]')) control.disabled = !enabled;
}

function updateStatus(status) {
  statusPill.dataset.state = status.state;
  statusText.textContent = status.message;
  running = status.state === 'running' || status.state === 'starting' || status.state === 'reconnecting';
  startButton.disabled = !configured || running;
  stopButton.disabled = !running;
  autoStartAtLogin.disabled = !configured || running;
  if (status.state === 'error' || status.state === 'stopped') {
    viewer.removeAttribute('src');
    viewerCard.classList.add('hidden');
    emptyViewer.classList.remove('hidden');
    $('emptyViewerTitle').textContent = status.state === 'error' ? 'Chưa mở được camera' : configured ? 'Camera đang dừng' : 'Sẵn sàng kiểm tra camera';
    $('emptyViewerText').textContent = status.state === 'error' ? status.message : configured ? 'Cấu hình đã lưu trên máy. Mở camera để bắt đầu phiên xem thử.' : 'Nhập thông tin camera ở khung bên trái, sau đó mở phiên xem thử.';
  } else {
    emptyViewer.classList.add('hidden');
  }
}

function setConfigured(value) {
  configured = value;
  $('previewConnectionLabel').textContent = remoteConfigured ? 'Cấu hình gửi portal đã lưu' : 'Chỉ trên máy này';
  savedState.classList.toggle('hidden', !value);
  $('savedDescription').textContent = remoteConfigured
    ? 'Camera và token gateway được mã hóa bằng DPAPI. App chỉ kiểm tra SDP lúc bắt đầu; hãy tắt audio tại nguồn camera/NVR.'
    : 'Ứng dụng giữ bí mật được mã hóa bằng DPAPI trên tài khoản Windows này.';
  startButton.disabled = !value || running;
  forgetButton.disabled = !value || running;
  startupCard.classList.toggle('hidden', !value);
  $('configureButton').classList.toggle('hidden', !value || !cameraForm.classList.contains('hidden'));
  if (value && cameraForm.classList.contains('hidden')) setupCard.classList.add('compact');
}

function showSetup(editing) {
  cameraForm.classList.remove('hidden');
  savedState.classList.add('hidden');
  $('configureButton').classList.add('hidden');
  $('cancelConfigureButton').classList.toggle('hidden', !configured);
  if (editing && safeCameraSettings) {
    $('host').value = safeCameraSettings.host || '';
    $('port').value = String(safeCameraSettings.port || 554);
    $('streamPath').value = safeCameraSettings.streamPath || '/Streaming/channels/102';
    $('username').value = safeCameraSettings.username || '';
    $('remoteWhipUrl').value = safeCameraSettings.remoteWhipUrl || '';
    $('remoteToken').value = '';
    $('remoteToken').placeholder = remoteConfigured ? 'Token đã lưu · để trống và chọn giữ token' : 'Dán token một lần từ portal';
    $('keepRemoteTokenRow').classList.toggle('hidden', !remoteConfigured);
    $('keepRemoteToken').checked = false;
    $('remoteSettings').open = remoteConfigured;
  } else if (!editing) {
    cameraForm.reset();
    $('port').value = '554';
    $('streamPath').value = '/Streaming/channels/102';
    $('keepRemoteTokenRow').classList.add('hidden');
    $('remoteSettings').open = false;
  }
  $('password').value = '';
  $('remoteToken').value = '';
  $('remoteConsent').checked = false;
  setFormEnabled(true);
  if (!editing) $('host').focus();
}

function hideSetup() {
  cameraForm.classList.add('hidden');
  $('password').value = '';
  $('remoteToken').value = '';
  $('remoteConsent').checked = false;
  $('keepRemoteToken').checked = false;
  savedState.classList.toggle('hidden', !configured);
  $('configureButton').classList.toggle('hidden', !configured);
  $('cancelConfigureButton').classList.add('hidden');
}

function showMessage(message, isError = true) {
  const target = $('formMessage');
  target.textContent = message || '';
  target.dataset.kind = isError ? 'error' : 'success';
}

function cameraInput() {
  return {
    host: $('host').value,
    port: $('port').value,
    streamPath: $('streamPath').value,
    username: $('username').value,
    password: $('password').value,
    remoteWhipUrl: $('remoteWhipUrl').value,
    remoteToken: $('remoteToken').value,
    keepRemoteToken: $('keepRemoteToken').checked,
    remoteConsent: $('remoteConsent').checked
  };
}

cameraForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showMessage('Đang mã hóa và lưu trên máy này...', false);
  $('saveButton').disabled = true;
  const input = cameraInput();
  const result = await window.kidsCam.saveCamera(input);
  $('password').value = '';
  $('remoteToken').value = '';
  $('saveButton').disabled = false;
  if (!result.ok) { showMessage(result.error); return; }
  remoteConfigured = result.remoteConfigured === true;
  safeCameraSettings = result.cameraSettings || {
    host: input.host, port: Number(input.port), streamPath: input.streamPath,
    username: input.username, remoteWhipUrl: input.remoteWhipUrl
  };
  autoStartAtLogin.checked = false;
  setConfigured(true);
  hideSetup();
  showMessage(remoteConfigured ? 'Đã lưu cấu hình. Khi mở camera, luồng sẽ được gửi tới server đã chọn.' : 'Đã lưu an toàn. Bấm “Mở camera” để xem.', false);
});

autoStartAtLogin.addEventListener('change', async () => {
  const desired = autoStartAtLogin.checked;
  autoStartAtLogin.disabled = true;
  startupMessage.textContent = desired
    ? 'Đang đăng ký tự mở ứng dụng khi đăng nhập Windows...'
    : 'Đang tắt tự khởi động...';
  startupMessage.dataset.kind = 'success';
  const result = await window.kidsCam.setAutoStart(desired);
  autoStartAtLogin.disabled = false;
  if (!result.ok) {
    autoStartAtLogin.checked = !desired;
    startupMessage.textContent = result.error;
    startupMessage.dataset.kind = 'error';
    return;
  }
  startupMessage.textContent = desired
    ? 'Đã bật. Windows sẽ mở app và gateway ở lần đăng nhập tiếp theo.'
    : 'Đã tắt tự khởi động Windows.';
  startupMessage.dataset.kind = 'success';
});

$('configureButton').addEventListener('click', () => showSetup(true));
$('emptyConfigureButton').addEventListener('click', () => showSetup(configured));
$('cancelConfigureButton').addEventListener('click', hideSetup);
$('removeRemoteButton').addEventListener('click', () => {
  $('remoteWhipUrl').value = '';
  $('remoteToken').value = '';
  $('keepRemoteToken').checked = false;
  $('keepRemoteTokenRow').classList.add('hidden');
  $('remoteConsent').checked = false;
  showMessage('Đã chọn chỉ xem trên máy này. Lưu cấu hình để xóa đích server khỏi máy.', false);
});

startButton.addEventListener('click', async () => {
  startButton.disabled = true;
  showMessage('');
  const result = await window.kidsCam.start();
  if (!result.ok) showMessage(result.error);
});

stopButton.addEventListener('click', async () => {
  stopButton.disabled = true;
  viewer.removeAttribute('src');
  viewerCard.classList.add('hidden');
  await window.kidsCam.stop();
});

forgetButton.addEventListener('click', async () => {
  const accepted = window.confirm('Xóa thông tin camera đã mã hóa khỏi máy này? Gateway sẽ dừng nếu đang chạy.');
  if (!accepted) return;
  const result = await window.kidsCam.forget();
  if (!result.ok) { showMessage(result.error); return; }
  configured = false;
  remoteConfigured = false;
  safeCameraSettings = null;
  autoStartAtLogin.checked = false;
  viewer.removeAttribute('src');
  viewerCard.classList.add('hidden');
  setConfigured(false);
  showSetup(false);
  showMessage('Đã xóa cấu hình camera.', false);
});

window.kidsCam.onStatus(updateStatus);
window.kidsCam.onViewerUrl((url) => {
  viewerLoading.classList.remove('hidden');
  emptyViewer.classList.add('hidden');
  viewerCard.classList.remove('hidden');
  $('viewerBadge').textContent = remoteConfigured ? 'Cục bộ · đã cấu hình gửi lên portal' : 'Chỉ trên máy này';
  viewer.src = url;
  setTimeout(() => viewerLoading.classList.add('hidden'), 5500);
});

viewer.addEventListener('load', () => {
  if (viewer.src !== 'about:blank') setTimeout(() => viewerLoading.classList.add('hidden'), 1200);
});

window.kidsCam.getState().then((state) => {
  remoteConfigured = state.remoteConfigured;
  safeCameraSettings = state.cameraSettings || null;
  autoStartAtLogin.checked = state.autoStartAtLogin;
  setConfigured(state.configured);
  updateStatus(state.gateway);
  if (state.configured) hideSetup();
  else showSetup(false);
}).catch(() => showMessage('Không đọc được trạng thái ứng dụng. Hãy đóng và mở lại.'));
