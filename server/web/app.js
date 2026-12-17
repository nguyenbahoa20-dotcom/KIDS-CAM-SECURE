import { parseIceServers } from './ice-servers.js';

import { formatViewerWatermark, randomWatermarkPosition } from './watermark.js';

const $ = (selector, root = document) => root.querySelector(selector);
const state = { user: null, cameraData: [], activeView: null, inviteToken: null, passwordResetToken: null };
const localOnlyPortal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname.toLowerCase());
if (localOnlyPortal) {
  $('#local-only-banner').hidden = false;
  $('#camera-admin-help').textContent = 'Mỗi mục chỉ là tên để thử quyền. Portal local chưa kết nối RTSP hoặc phát video.';
}

const errorText = {
  authentication_required: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
  reauthentication_required: 'Nhập lại mật khẩu hiện tại để tiếp tục.',
  reauthentication_failed: 'Mật khẩu hiện tại không đúng.',
  mfa_setup_required: 'Hãy bật xác thực hai bước trước khi xem camera.',
  active_parent_mfa_not_found: 'Không tìm thấy tài khoản phụ huynh đang bật MFA.',
  password_change_required: 'Hãy đổi mật khẩu tạm thời trước khi dùng chức năng quản trị.',
  invalid_credentials: 'Thông tin đăng nhập hoặc mã xác thực không đúng. Nếu tài khoản đã bật MFA, hãy nhập mã 6 số.',
  try_later: 'Đăng nhập tạm khóa do có nhiều lần thử sai. Hãy chờ 15 phút.',
  outside_viewing_hours: 'Đã ngoài khung giờ xem do nhà trường cấu hình.',
  media_adapter_not_configured: localOnlyPortal ? 'Chế độ local chỉ thử quản lý và phân quyền; video chưa được bật.' : 'Máy chủ video chưa được cấu hình an toàn; hiện chưa mở xem từ xa.',
  view_session_limit_reached: 'Đã đạt giới hạn phiên xem. Hãy dừng một phiên khác rồi thử lại.',
  camera_not_found_or_outside_schedule: 'Camera không tồn tại, chưa được cấp quyền hoặc ngoài giờ xem.',
  relationship_verification_required: 'Phải xác nhận đã đối chiếu danh sách chính thức của trường trước khi cấp quyền camera.',
  video_only_offer_required: 'Luồng xem chỉ chấp nhận kết nối video. Không gửi audio hoặc data channel.',
  view_session_not_found: 'Phiên xem đã kết thúc. Hãy mở lại camera trước khi chụp ảnh.',
  view_not_allowed: 'Bạn không còn quyền xem camera này.',
  snapshot_disabled: 'Nhà trường hiện chưa cho phép chụp ảnh.',
  invalid_snapshot_policy: 'Cấu hình chính sách chụp ảnh không hợp lệ.',
  request_too_large: 'Yêu cầu vượt giới hạn kích thước cho phép.',
  invalid_request: 'Dữ liệu gửi lên không hợp lệ.',
  invite_invalid_or_expired: 'Lời mời không hợp lệ hoặc đã hết hạn.',
  password_reset_invalid_or_expired: 'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Hãy liên hệ nhà trường để được cấp liên kết mới.',
  identity_verification_required: 'Nhà trường phải xác minh danh tính qua kênh đã đăng ký trước khi cấp liên kết.',
  active_parent_not_found: 'Không tìm thấy tài khoản phụ huynh đang hoạt động.',
  password_policy: 'Mật khẩu phải dài từ 12 đến 256 ký tự.',
  password_unchanged: 'Mật khẩu mới phải khác mật khẩu hiện tại.',
  account_already_exists: 'Email này đã có tài khoản trong hệ thống.',
  invalid_viewing_schedule: 'Lịch không hợp lệ. Hãy dùng giờ bắt đầu trước giờ kết thúc và múi giờ IANA hợp lệ.'
};

function notice(message, kind = '') {
  const box = $('#notice'); box.textContent = message; box.className = kind; box.hidden = !message;
}
async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin', cache: 'no-store', ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) }
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) { const e = new Error(errorText[data.error] || `Yêu cầu thất bại (${response.status}).`); e.status = response.status; e.code = data.error; throw e; }
  return data;
}
const json = value => JSON.stringify(value);
const el = (tag, cls, value) => { const node = document.createElement(tag); if (cls) node.className = cls; if (value !== undefined) node.textContent = value; return node; };
function clear(node) { node.replaceChildren(); }

function renderAuth() {
  $('#auth-panel').hidden = Boolean(state.user);
  $('#mfa-setup').hidden = true;
  $('#password-change').hidden = true;
  $('#parent-panel').hidden = true; $('#admin-panel').hidden = true;
  $('#viewer-panel').hidden = true;
  const tools = $('#user-tools'); clear(tools);
  const sidebar = $('#app-sidebar');
  const canEnterWorkspace = Boolean(state.user && state.user.mfaEnabled && !state.user.passwordChangeRequired);
  sidebar.hidden = !canEnterWorkspace;
  const role = state.user?.role || '';
  document.querySelectorAll('[data-role]').forEach(link => { link.hidden = !canEnterWorkspace || link.dataset.role !== role; });
  $('#sidebar-role').textContent = role === 'admin' ? 'Quản trị trường' : 'Khu vực phụ huynh';
  $('#sidebar-school').textContent = role === 'admin' ? 'Điều hành camera' : 'Camera được cấp quyền';
  document.querySelectorAll('[data-nav]').forEach(link => {
    const isDefault = role === 'admin' ? link.getAttribute('href') === '#admin-panel' : link.getAttribute('href') === '#parent-panel';
    if (link.dataset.role === role && canEnterWorkspace && isDefault) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (state.user) {
    const userCard = el('span', 'user-identity');
    userCard.append(el('span', 'user-avatar', (state.user.email || 'U').slice(0, 1).toUpperCase()));
    const userName = el('span', 'user-name');
    userName.append(el('b', '', state.user.email), el('small', '', role === 'admin' ? 'Quản trị viên' : 'Phụ huynh'));
    userCard.append(userName);
    tools.append(userCard);
    const logout = el('button', 'secondary', 'Đăng xuất'); logout.addEventListener('click', signOut); tools.append(logout);
  }
  const params = new URLSearchParams(location.hash.slice(1));
  state.inviteToken = params.get('invite');
  state.passwordResetToken = params.get('reset');
  $('#login-form').hidden = Boolean(state.inviteToken || state.passwordResetToken);
  $('#invite-form').hidden = !state.inviteToken;
  $('#password-reset-form').hidden = !state.passwordResetToken;
  $('#auth-title').textContent = state.inviteToken ? 'Kích hoạt tài khoản' : state.passwordResetToken ? 'Đặt lại mật khẩu' : 'Đăng nhập KidsCam';
}
async function signOut() {
  await stopView(false).catch(() => {});
  try { await api('/api/v1/auth/logout', { method: 'POST' }); } catch {}
  state.user = null; renderAuth(); notice('Đã đăng xuất.', 'ok');
}
async function loadMe() {
  try { state.user = await api('/api/v1/me'); } catch { state.user = null; }
  renderAuth();
  if (!state.user) return;
  if (state.user.passwordChangeRequired) { $('#password-change').hidden = false; return; }
  if (!state.user.mfaEnabled) showMfaSetup();
  else if (state.user.role === 'admin') { $('#admin-panel').hidden = false; await loadAdmin(); }
  else { $('#parent-panel').hidden = false; await loadCameras(); }
}
$('#login-form').addEventListener('submit', async event => {
  event.preventDefault(); const form = new FormData(event.currentTarget);
  try {
    await api('/api/v1/auth/login', { method: 'POST', body: json({ email: form.get('email'), password: form.get('password'), otp: form.get('otp') || '' }) });
    notice('Đăng nhập thành công.', 'ok'); await loadMe();
  } catch (e) { notice(e.message, 'error'); }
});
$('#invite-form').addEventListener('submit', async event => {
  event.preventDefault(); const password = new FormData(event.currentTarget).get('password');
  try {
    await api('/api/v1/auth/accept-invite', { method: 'POST', body: json({ token: state.inviteToken, password }) });
    history.replaceState(null, '', location.pathname); state.inviteToken = null; notice('Tài khoản đã được tạo. Hãy đăng nhập rồi bật MFA trước khi xem camera.', 'ok'); renderAuth();
  } catch (e) { notice(e.message, 'error'); }
});
$('#password-reset-form').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.currentTarget; const password = new FormData(form).get('password');
  try {
    await api('/api/v1/auth/complete-password-reset', { method: 'POST', body: json({ token: state.passwordResetToken, password }) });
    history.replaceState(null, '', location.pathname); state.passwordResetToken = null; form.reset(); renderAuth();
    notice('Đã đặt mật khẩu mới. Các phiên cũ đã bị thu hồi; hãy đăng nhập lại bằng MFA.', 'ok');
  } catch (e) { notice(e.message, 'error'); }
});
$('#password-change-form').addEventListener('submit', async event => {
  event.preventDefault(); const values = new FormData(event.currentTarget);
  try { await api('/api/v1/auth/change-password', { method: 'POST', body: json({ currentPassword: values.get('currentPassword'), otp: values.get('otp') || '', password: values.get('password') }) }); event.currentTarget.reset(); state.user = null; renderAuth(); notice('Đã đổi mật khẩu và thu hồi các phiên xem. Hãy đăng nhập lại.', 'ok'); }
  catch (e) { notice(e.message, 'error'); }
});

async function showMfaSetup() {
  $('#auth-panel').hidden = false; $('#auth-title').textContent = 'Hoàn tất bảo vệ quản trị';
  $('#login-form').hidden = true; $('#invite-form').hidden = true; $('#password-reset-form').hidden = true;
  $('#admin-panel').hidden = true; $('#parent-panel').hidden = true;
  const panel = $('#mfa-setup'); panel.hidden = false; clear(panel);
  panel.append(el('h2', '', 'Bật xác thực hai bước cho tài khoản'));
  panel.append(el('p', 'muted', 'Xác nhận mật khẩu hiện tại trước khi tạo khóa MFA. Quét bằng ứng dụng Authenticator; không gửi khóa này cho người khác.'));
  const passwordForm = document.createElement('form'); passwordForm.className = 'inline-form';
  const passwordLabel = el('label', 'grow', 'Mật khẩu hiện tại'); const passwordInput = document.createElement('input'); passwordInput.type = 'password'; passwordInput.autocomplete = 'current-password'; passwordInput.required = true; passwordLabel.append(passwordInput);
  const passwordButton = el('button', 'primary', 'Tiếp tục bật MFA'); passwordButton.type = 'submit'; passwordForm.append(passwordLabel, passwordButton); panel.append(passwordForm);
  passwordForm.addEventListener('submit', async event => {
    event.preventDefault(); passwordButton.disabled = true;
    try {
      const setup = await api('/api/v1/auth/mfa/setup', { method: 'POST', body: json({ password: passwordInput.value }) });
      passwordForm.remove(); panel.append(el('p', '', 'Khóa cài đặt chỉ hiện trên màn hình này. Hãy lưu vào ứng dụng Authenticator rồi xác nhận mã 6 số.'));
      const secret = el('code', '', setup.secret); panel.insertBefore(secret, form);
      const link = el('a', '', 'Mở ứng dụng Authenticator'); link.href = setup.otpauthUrl; panel.insertBefore(link, form);
      form.hidden = false;
      passwordInput.value = '';
    } catch (e) { passwordButton.disabled = false; notice(e.message, 'error'); }
  });
  const form = document.createElement('form'); form.className = 'inline-form';
  form.hidden = true;
  const label = el('label', 'grow', 'Mã 6 số hiện tại'); const input = document.createElement('input'); input.inputMode = 'numeric'; input.pattern = '[0-9]{6}'; input.maxLength = 6; input.required = true; label.append(input);
  const button = el('button', 'primary', 'Xác nhận MFA'); button.type = 'submit'; form.append(label, button); panel.append(form);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    try { await api('/api/v1/auth/mfa/confirm', { method: 'POST', body: json({ code: input.value }) }); clear(panel); panel.hidden = true; notice('MFA đã bật. Hãy đăng nhập lại bằng mật khẩu và mã Authenticator.', 'ok'); await loadMe(); }
    catch (e) { notice(e.message, 'error'); }
  });
}

async function loadCameras() {
  const list = $('#camera-list'); clear(list);
  try {
    const { cameras, snapshotEnabled } = await api('/api/v1/cameras'); state.cameraData = cameras;
    $('#parent-camera-count').textContent = String(cameras.length);
    state.user.snapshotEnabled = snapshotEnabled === true;
    $('#take-snapshot').hidden = !state.user.snapshotEnabled;
    if (!cameras.length) {
      const empty = el('article', 'empty-state');
      empty.append(el('span', 'empty-icon', '▣'), el('h2', '', 'Chưa có camera được cấp quyền'), el('p', 'muted', 'Nếu bạn cần xem camera, hãy liên hệ nhà trường. Danh sách này chỉ hiển thị camera đã được cấp cho tài khoản của bạn và trong khung giờ xem.'));
      list.append(empty); return;
    }
    for (const camera of cameras) {
      const card = el('article', 'card camera-card');
      const visual = el('div', 'camera-visual');
      visual.append(el('span', 'camera-visual-icon', '▣'), el('span', 'camera-visual-label', 'MỞ PHIÊN ĐỂ XEM HÌNH'));
      const details = el('div', 'camera-card-details');
      details.append(el('div', 'camera-state', 'ĐƯỢC CẤP QUYỀN'), el('h2', '', camera.name), el('p', 'muted', 'Xem trực tiếp · không ghi hình'));
      const button = el('button', 'primary', 'Xem trực tiếp  →'); button.addEventListener('click', () => startView(camera));
      card.append(visual, details, button); list.append(card);
    }
  } catch (e) { notice(e.message, 'error'); }
}
$('#reload-cameras').addEventListener('click', loadCameras);

async function loadAdmin() {
  try {
    const [cameraResult, userResult, auditResult, settings] = await Promise.all([
      api('/api/v1/admin/cameras'), api('/api/v1/admin/users'), api('/api/v1/admin/audit?limit=100'), api('/api/v1/admin/settings')
    ]);
    state.cameraData = cameraResult.cameras;
    const cameras = cameraResult.cameras;
    const users = userResult.users;
    $('#metric-cameras').textContent = String(cameras.length);
    const online = cameras.filter(camera => camera.sourceOnline === true).length;
    const knownSources = cameras.filter(camera => typeof camera.sourceOnline === 'boolean').length;
    $('#metric-online').textContent = knownSources === cameras.length ? `${online} / ${cameras.length}` : `${online} · ?`;
    $('#metric-parents').textContent = String(users.filter(user => user.role === 'parent' && user.active).length);
    const allViewerCountsKnown = cameras.every(camera => Number.isInteger(camera.activeViewers));
    $('#metric-viewers').textContent = allViewerCountsKnown
      ? String(cameras.reduce((sum, camera) => sum + camera.activeViewers, 0))
      : '—';
    renderAdminCameras(cameraResult.cameras); renderUsers(userResult.users, cameraResult.cameras); renderAudit(auditResult.events); renderSchedule(settings);
  } catch (e) { notice(e.message, 'error'); }
}
$('#reload-admin').addEventListener('click', loadAdmin);
document.querySelectorAll('[data-nav]').forEach(link => link.addEventListener('click', () => {
  document.querySelectorAll('[data-nav]').forEach(item => item.removeAttribute('aria-current'));
  if (!link.hidden) link.setAttribute('aria-current', 'page');
}));
function renderSchedule(settings) {
  const form = $('#schedule-form');
  form.elements.timezone.value = settings.timezone;
  form.elements.viewingStart.value = settings.viewingStart;
  form.elements.viewingEnd.value = settings.viewingEnd;
  form.elements.snapshotEnabled.checked = settings.snapshotEnabled === true;
}
$('#schedule-form').addEventListener('submit', async event => {
  event.preventDefault(); const values = new FormData(event.currentTarget);
  try {
    const result = await api('/api/v1/admin/settings', { method: 'PATCH', body: json({ timezone: values.get('timezone'), viewingStart: values.get('viewingStart'), viewingEnd: values.get('viewingEnd'), snapshotEnabled: values.has('snapshotEnabled') }) });
    renderSchedule(result); notice('Đã lưu lịch và chính sách ảnh chụp; thay đổi được ghi vào nhật ký quản trị.', 'ok');
  } catch (e) { notice(e.message, 'error'); }
});
$('#camera-form').addEventListener('submit', async event => {
  event.preventDefault(); const name = new FormData(event.currentTarget).get('name');
  try { await api('/api/v1/admin/cameras', { method: 'POST', body: json({ name }) }); event.currentTarget.reset(); notice('Camera đã thêm ở trạng thái tắt. Bật sau khi gateway kiểm tra luồng.', 'ok'); await loadAdmin(); }
  catch (e) { notice(e.message, 'error'); }
});
$('#invite-admin-form').addEventListener('submit', async event => {
  event.preventDefault(); const form = new FormData(event.currentTarget);
  try {
    const result = await api('/api/v1/admin/invites', { method: 'POST', body: json({ email: form.get('email'), role: 'parent' }) });
    const box = $('#invite-result'); clear(box); box.hidden = false;
    box.append(el('b', '', 'Liên kết mời dùng một lần (hết hạn sau 24 giờ):'));
    const inviteUrl = `${location.origin}/#invite=${encodeURIComponent(result.token)}`; const code = el('code', '', inviteUrl); box.append(code);
    const copy = el('button', 'secondary', 'Sao chép liên kết'); copy.addEventListener('click', async () => { await navigator.clipboard.writeText(inviteUrl); notice('Đã sao chép. Gửi qua kênh đã xác minh của trường.', 'ok'); }); box.append(copy);
    event.currentTarget.reset(); await loadAdmin();
  } catch (e) { notice(e.message, 'error'); }
});
function renderAdminCameras(cameras) {
  const root = $('#admin-cameras'); clear(root);
  $('#gateway-token-result').hidden = true; clear($('#gateway-token-result'));
  if (!cameras.length) root.append(el('p', 'muted', 'Chưa có camera.'));
  for (const camera of cameras) {
    const row = el('div', 'row'); const info = el('div');
    const sourceState = localOnlyPortal ? 'Bản ghi local · chưa kết nối video' : camera.sourceOnline === true ? 'Nguồn trực tuyến' : camera.sourceOnline === false ? 'Nguồn ngoại tuyến' : 'Trạng thái nguồn chưa xác định';
    const viewerState = Number.isInteger(camera.activeViewers) ? ` · ${camera.activeViewers} lượt xem` : '';
    info.append(el('b', '', camera.name), el('small', '', `${sourceState}${viewerState} · ${camera.grant_count} tài khoản có quyền`));
    const toggle = el('button', camera.enabled ? 'danger' : 'primary', localOnlyPortal ? (camera.enabled ? 'Ẩn camera demo' : 'Kích hoạt camera demo') : (camera.enabled ? 'Tắt camera' : 'Bật camera'));
    toggle.addEventListener('click', async () => { try { await api(`/api/v1/admin/cameras/${camera.id}`, { method: 'PATCH', body: json({ enabled: !camera.enabled }) }); await loadAdmin(); } catch (e) { notice(e.message, 'error'); } });
    row.append(info, toggle);
    if (camera.enabled && !localOnlyPortal) {
      const credential = el('button', 'secondary', 'Tạo khóa gateway'); credential.title = 'Tạo URL WHIP và token dùng trong KidsCam Local 0.1.11.';
      credential.addEventListener('click', async () => {
        if (!confirm('Tạo khóa sẽ thay thế khóa publish hiện tại của camera. Tiếp tục?')) return;
        try {
          const result = await api(`/api/v1/admin/cameras/${camera.id}/ingest-credential`, { method: 'POST', body: '{}' });
          const box = $('#gateway-token-result'); clear(box); box.hidden = false;
          box.append(el('b', '', `Khóa gateway cho ${camera.name} (chỉ hiển thị lần này):`));
          box.append(el('p', 'muted', 'Dán URL và bearer token vào phần “Kết nối server trường” trong KidsCam Local 0.1.11. Giữ khóa bí mật; tạo khóa mới sẽ thu hồi khóa cũ.'));
          box.append(el('small', '', 'Địa chỉ WHIP')); box.append(el('code', '', result.publishUrl));
          box.append(el('small', '', 'Bearer token')); box.append(el('code', '', result.publishToken));
          box.append(el('small', '', 'Đường dẫn camera')); box.append(el('code', '', result.cameraPath));
          notice('Đã tạo khóa ingest và ghi audit. Không chụp ảnh màn hình hoặc gửi khóa qua chat.', 'ok');
        } catch (e) { notice(e.message, 'error'); }
      });
      row.append(credential);
    }
    root.append(row);
  }
}
function renderUsers(users, cameras) {
  const root = $('#admin-users'); clear(root);
  for (const user of users) {
    const row = el('div', 'row'); const info = el('div');
    info.append(el('b', '', user.email), el('small', '', `${user.role === 'admin' ? 'Quản trị viên' : 'Phụ huynh'} · ${user.active ? 'đang hoạt động' : 'đã thu hồi'} · MFA ${user.mfa_enabled ? 'đã bật' : 'chưa bật'}`)); row.append(info);
    if (user.role === 'parent' && user.active) {
      const controls = el('div', 'grant-control'); const select = document.createElement('select'); select.setAttribute('aria-label', `Camera cho ${user.email}`);
      select.append(new Option('Chọn camera', ''));
      for (const camera of cameras) select.append(new Option(camera.name, camera.id));
      const grant = el('button', 'secondary', 'Cấp quyền'); grant.addEventListener('click', async () => {
        if (!select.value) return notice('Chọn camera trước.', 'error');
        if (!confirm(`Xác nhận bạn đã đối chiếu danh sách chính thức của trường và xác minh phụ huynh ${user.email} được xem camera này. Việc xác nhận sẽ được ghi vào audit log.`)) return;
        try { await api(`/api/v1/admin/cameras/${select.value}/grants/${user.id}`, { method: 'PUT', body: json({ relationshipVerified: true }) }); notice('Đã cấp quyền sau khi ghi nhận xác minh của trường.', 'ok'); await loadAdmin(); } catch (e) { notice(e.message, 'error'); }
      });
      controls.append(select, grant);
      for (const id of user.granted_camera_ids || []) {
        const camera = cameras.find(c => c.id === id); if (!camera) continue;
        const revoke = el('button', 'danger', `Thu hồi: ${camera.name}`); revoke.addEventListener('click', async () => {
          try { await api(`/api/v1/admin/cameras/${id}/grants/${user.id}`, { method: 'DELETE' }); notice('Đã thu hồi quyền và yêu cầu dừng phiên xem.', 'ok'); await loadAdmin(); } catch (e) { notice(e.message, 'error'); }
        }); controls.append(revoke);
      }
      row.append(controls);
    }
    if (user.role === 'parent' && user.active && user.mfa_enabled) {
      const resetMfa = el('button', 'secondary', 'Đặt lại MFA');
      resetMfa.title = 'Chỉ dùng sau khi trường xác minh yêu cầu hỗ trợ. Tất cả phiên hiện tại sẽ bị thu hồi.';
      resetMfa.addEventListener('click', async () => {
        if (!confirm(`Đặt lại MFA cho ${user.email}? Hãy chỉ tiếp tục sau khi xác minh danh tính phụ huynh qua kênh của trường.`)) return;
        try { await api(`/api/v1/admin/users/${user.id}/reset-mfa`, { method: 'POST', body: json({ identityVerified: true }) }); notice('Đã đặt lại MFA, thu hồi phiên đăng nhập và yêu cầu dừng media đang mở. Phụ huynh phải đăng nhập và đăng ký MFA lại.', 'ok'); await loadAdmin(); }
        catch (e) { notice(e.message, 'error'); }
      }); row.append(resetMfa);
    }
    if (user.role === 'parent' && user.active) {
      const resetPassword = el('button', 'secondary', 'Cấp liên kết đặt lại mật khẩu');
      resetPassword.title = 'Xác minh danh tính phụ huynh qua kênh đã đăng ký trước khi tiếp tục.';
      resetPassword.addEventListener('click', async () => {
        if (!confirm(`Chỉ tiếp tục nếu đã xác minh danh tính ${user.email} qua kênh liên hệ chính thức mà trường lưu. Liên kết chỉ dùng một lần, hết hạn sau 30 phút và sẽ thu hồi các phiên đang mở. Tiếp tục?`)) return;
        try {
          const result = await api(`/api/v1/admin/users/${user.id}/password-reset`, { method: 'POST', body: json({ identityVerified: true }) });
          const url = `${location.origin}/#reset=${encodeURIComponent(result.token)}`;
          const box = $('#invite-result'); clear(box); box.hidden = false;
          box.append(el('b', '', `Liên kết đặt lại cho ${user.email} · hết hạn ${new Date(result.expiresAt).toLocaleString('vi-VN')}`));
          box.append(el('code', '', url));
          const copy = el('button', 'secondary', 'Sao chép liên kết đặt lại'); copy.addEventListener('click', async () => { await navigator.clipboard.writeText(url); notice('Đã sao chép. Gửi riêng qua kênh liên hệ đã xác minh của trường.', 'ok'); }); box.append(copy);
          notice('Liên kết chỉ hiển thị một lần trên màn hình này. Hãy gửi an toàn cho đúng phụ huynh.', 'ok');
        } catch (e) { notice(e.message, 'error'); }
      }); row.append(resetPassword);
    }
    if (user.active && user.id !== state.user.id) {
      const revoke = el('button', 'danger', 'Thu hồi tài khoản'); revoke.addEventListener('click', async () => {
        if (!confirm(`Thu hồi tài khoản ${user.email}?`)) return;
        try { await api(`/api/v1/admin/users/${user.id}/revoke`, { method: 'POST', body: '{}' }); notice('Đã khóa tài khoản, thu hồi đăng nhập và yêu cầu MediaMTX dừng phiên đang mở.', 'ok'); await loadAdmin(); } catch (e) { notice(e.message, 'error'); }
      }); row.append(revoke);
    }
    root.append(row);
  }
}
function renderAudit(events) {
  const root = $('#audit-list'); clear(root);
  for (const item of events) {
    const row = el('div', 'row'); const info = el('div');
    info.append(el('b', '', item.event_type), el('small', '', new Date(item.created_at).toLocaleString('vi-VN'))); row.append(info); root.append(row);
  }
  if (!events.length) root.append(el('p', 'muted', 'Chưa có sự kiện.'));
}

async function startView(camera) {
  if (state.activeView) await stopView();
  notice('Đang xin phiên xem có thời hạn…');
  let data, pc;
  try {
    data = await api(`/api/v1/cameras/${camera.id}/view-session`, { method: 'POST', body: '{}' });
    const iceResponse = await fetch(data.mediaUrl, { method: 'OPTIONS', credentials: 'omit', cache: 'no-store', headers: { Authorization: `Bearer ${data.token}` } });
    if (!iceResponse.ok) throw new Error(`Media server refused ICE configuration (${iceResponse.status}).`);
    pc = new RTCPeerConnection({ iceServers: parseIceServers(iceResponse.headers.get('link')) });
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.ontrack = event => {
      $('#camera-video').srcObject = event.streams[0] || new MediaStream([event.track]);
      $('#viewer-connection-state').textContent = 'Đã nhận track video';
      $('.live-indicator').dataset.state = 'receiving';
    };
    const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
    await waitIce(pc, 8000);
    const response = await fetch(data.mediaUrl, { method: 'POST', credentials: 'omit', cache: 'no-store', headers: { Authorization: `Bearer ${data.token}`, 'Content-Type': 'application/sdp', Accept: 'application/sdp' }, body: pc.localDescription.sdp });
    if (!response.ok) throw new Error(`Media server refused the video handshake (${response.status}).`);
    await pc.setRemoteDescription({ type: 'answer', sdp: await response.text() });
    state.activeView = { cameraId: camera.id, sessionId: data.sessionId, pc, timer: null, watermarkTimer: null };
    scheduleViewRenewal(state.activeView, data.renewAfterSeconds || 240);
    $('#viewer-title').textContent = camera.name;
    $('#viewer-connection-state').textContent = 'Đang chờ hình từ camera';
    $('.live-indicator').dataset.state = 'connecting';
    $('#take-snapshot').hidden = state.user?.snapshotEnabled !== true;
    $('#viewer-panel').hidden = false;
    startWatermark(state.activeView);
    notice('Phiên xem đã được thiết lập; đang chờ khung hình. Hãy bảo đảm audio đã tắt tại camera/NVR.', 'ok');
    $('#viewer-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    pc?.close(); if (data?.sessionId) api(`/api/v1/cameras/${camera.id}/view-session/${data.sessionId}`, { method: 'DELETE' }).catch(() => {});
    notice(e.message || 'Không thể mở camera. Kiểm tra gateway, DNS và kết nối WebRTC.', 'error');
  }
}
$('#camera-video').addEventListener('loadeddata', () => {
  $('#viewer-connection-state').textContent = 'Đang nhận hình';
  $('.live-indicator').dataset.state = 'live';
});
function startWatermark(active) {
  const watermark = $('#watermark');
  const positionWatermark = () => {
    if (state.activeView !== active) return;
    const area = $('.video-wrap');
    watermark.textContent = formatViewerWatermark(state.user?.email, new Date(), state.user?.schoolTimezone);
    const position = randomWatermarkPosition(area.clientWidth, area.clientHeight, watermark.offsetWidth, watermark.offsetHeight);
    watermark.style.left = `${position.x}px`;
    watermark.style.top = `${position.y}px`;
  };
  positionWatermark();
  active.watermarkTimer = setInterval(positionWatermark, 10_000);
}
function scheduleViewRenewal(active, seconds) {
  active.timer = setTimeout(async () => {
    if (state.activeView !== active) return;
    try {
      const renewed = await api(`/api/v1/cameras/${active.cameraId}/view-session/${active.sessionId}/renew`, { method: 'POST', body: '{}' });
      if (state.activeView === active) scheduleViewRenewal(active, renewed.renewAfterSeconds || 240);
    } catch (e) {
      if (state.activeView !== active) return;
      clearTimeout(active.timer); clearInterval(active.watermarkTimer); active.pc.close(); state.activeView = null; $('#camera-video').srcObject = null; $('#watermark').textContent = ''; $('#viewer-panel').hidden = true;
      api(`/api/v1/cameras/${active.cameraId}/view-session/${active.sessionId}`, { method: 'DELETE' }).catch(() => {});
      notice(`Phiên xem không thể gia hạn: ${e.message}`, 'error');
    }
  }, Math.max(60, Number(seconds) || 240) * 1000);
}
function waitIce(pc, timeoutMs) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise(resolve => {
    const done = () => { if (pc.iceGatheringState === 'complete') { clearTimeout(timer); pc.removeEventListener('icegatheringstatechange', done); resolve(); } };
    const timer = setTimeout(() => { pc.removeEventListener('icegatheringstatechange', done); resolve(); }, timeoutMs);
    pc.addEventListener('icegatheringstatechange', done);
  });
}
async function stopView(send = true) {
  const active = state.activeView; if (!active) return;
  state.activeView = null; clearTimeout(active.timer); clearInterval(active.watermarkTimer); active.pc.close();
  $('#camera-video').srcObject = null; $('#watermark').textContent = ''; $('#viewer-panel').hidden = true;
  if (send) await api(`/api/v1/cameras/${active.cameraId}/view-session/${active.sessionId}`, { method: 'DELETE' });
}
async function takeSnapshot() {
  const active = state.activeView;
  const video = $('#camera-video');
  if (state.user?.snapshotEnabled !== true) {
    notice('Nhà trường hiện chưa cho phép chụp ảnh.', 'error');
    return;
  }
  if (!active || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) {
    notice('Camera chưa có khung hình để chụp.', 'error');
    return;
  }
  const button = $('#take-snapshot');
  button.disabled = true;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Trình duyệt không tạo được ảnh chụp.');
    context.drawImage(video, 0, 0, canvas.width, canvas.height);

    const mark = formatViewerWatermark(state.user?.email, new Date(), state.user?.schoolTimezone);
    const fontSize = Math.max(14, Math.round(canvas.width / 100));
    const padding = Math.max(6, Math.round(fontSize * 0.45));
    context.font = `600 ${fontSize}px monospace`;
    const textWidth = Math.ceil(context.measureText(mark).width);
    const lineHeight = Math.ceil(fontSize * 1.5);
    const markWidth = Math.min(canvas.width, textWidth + padding * 2);
    const markHeight = lineHeight + padding * 2;
    const position = randomWatermarkPosition(canvas.width, canvas.height, markWidth, markHeight);
    context.fillStyle = 'rgba(0, 0, 0, 0.58)';
    context.fillRect(position.x, position.y, markWidth, markHeight);
    context.font = `600 ${fontSize}px monospace`;
    context.fillStyle = 'rgba(255, 255, 255, 0.94)';
    context.shadowColor = '#000';
    context.shadowBlur = Math.max(2, Math.round(fontSize / 4));
    context.textBaseline = 'top';
    context.fillText(mark, position.x + padding, position.y + padding, Math.max(0, markWidth - padding * 2));

    const image = await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Không tạo được file PNG.')), 'image/png'));
    // Record the action before allowing the local download. The server stores
    // no image bytes; this is an audit record, not proof that capture is impossible.
    await api(`/api/v1/cameras/${active.cameraId}/view-session/${active.sessionId}/snapshot`, { method: 'POST', body: '{}' });
    const url = URL.createObjectURL(image);
    const link = document.createElement('a');
    const safeName = ($('#viewer-title').textContent || 'camera').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'camera';
    link.href = url;
    link.download = `KidsCam-${safeName}-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    notice('Đã tải ảnh PNG có watermark. Ảnh chỉ được tạo trên thiết bị này; nhật ký ghi nhận yêu cầu chụp.', 'ok');
  } catch (error) {
    notice(error.message || 'Không thể tạo ảnh chụp.', 'error');
  } finally {
    button.disabled = false;
  }
}
$('#take-snapshot').addEventListener('click', takeSnapshot);
$('#stop-view').addEventListener('click', async () => { try { await stopView(); notice('Đã dừng video và thu hồi phiên xem.', 'ok'); } catch (e) { notice(e.message, 'error'); } });
window.addEventListener('pagehide', () => {
  const active = state.activeView; if (!active) return;
  clearTimeout(active.timer); clearInterval(active.watermarkTimer); active.pc.close(); state.activeView = null;
  fetch(`/api/v1/cameras/${active.cameraId}/view-session/${active.sessionId}`, { method: 'DELETE', credentials: 'same-origin', keepalive: true }).catch(() => {});
});

renderAuth();
if (!state.inviteToken && !state.passwordResetToken) loadMe();
