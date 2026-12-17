import { FormEvent, useCallback, useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../api';
import type { Viewer } from '../App';

type SchoolClass = { id: number; name: string };
type Camera = { id: number; name: string; classId: number; className: string; streamName: string };
type Child = { id: number; name: string; classId: number; className: string };
type Parent = { id: number; email: string; name: string; status: 'invited' | 'active' | 'disabled'; accessExpiresAt: string | null; children: Array<{ id: number; name: string; classId: number; className: string }> };
type AccessLog = { id: number; user_id: number | null; action: string; target: string; allowed: boolean; created_at: string };

const inputClass = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-blue-500';
const panelClass = 'rounded-xl border border-slate-800 bg-slate-900 p-5';

function toDateTimeLocal(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export default function AdminDashboard({ viewer, onLogout }: { viewer: Viewer; onLogout: () => void }) {
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [children, setChildren] = useState<Child[]>([]);
  const [parents, setParents] = useState<Parent[]>([]);
  const [logs, setLogs] = useState<AccessLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [inviteUrl, setInviteUrl] = useState('');
  const [selectedChildren, setSelectedChildren] = useState<number[]>([]);
  const [customInviteDuration, setCustomInviteDuration] = useState(false);
  const [editingParent, setEditingParent] = useState<Parent | null>(null);
  const [parentEditChildren, setParentEditChildren] = useState<number[]>([]);
  const [parentEditExpiry, setParentEditExpiry] = useState('');
  const [parentEditUnlimited, setParentEditUnlimited] = useState(false);
  const [parentEditReactivate, setParentEditReactivate] = useState(false);
  const [editingCamera, setEditingCamera] = useState<Camera | null>(null);
  const localOnlyOrigin = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);

  const refresh = useCallback(async () => {
    setError('');
    try {
      const [classRows, cameraRows, childRows, parentRows, logRows] = await Promise.all([
        api('/api/admin/classes'), api('/api/admin/cameras'), api('/api/admin/children'), api('/api/admin/parents'), api('/api/admin/logs'),
      ]);
      setClasses(classRows); setCameras(cameraRows); setChildren(childRows); setParents(parentRows); setLogs(logRows);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Không tải được dữ liệu quản trị.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function createClass(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const element = event.currentTarget; const form = new FormData(element);
    try { await api('/api/admin/classes', { method: 'POST', body: JSON.stringify({ name: form.get('name') }) }); element.reset(); setNotice('Đã thêm lớp.'); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Không thêm được lớp.'); }
  }
  async function createCamera(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const element = event.currentTarget; const form = new FormData(element);
    const submit = element.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const result = await api('/api/admin/cameras/connect', { method: 'POST', body: JSON.stringify({
        name: form.get('name'), classId: Number(form.get('classId')), host: form.get('host'),
        onvifPort: Number(form.get('onvifPort')), username: form.get('username'), password: form.get('password'),
      }) });
      element.reset(); setNotice(`Đã thêm ${result.name}. Tên luồng ${result.streamName} được tạo tự động; mở camera để kiểm tra hình.`); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Không thêm được camera.'); }
    finally { if (submit) submit.disabled = false; }
  }
  async function createChild(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const element = event.currentTarget; const form = new FormData(element);
    try { await api('/api/admin/children', { method: 'POST', body: JSON.stringify({ name: form.get('name'), classId: Number(form.get('classId')) }) }); element.reset(); setNotice('Đã thêm hồ sơ trẻ.'); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Không thêm được hồ sơ trẻ.'); }
  }
  async function createInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const element = event.currentTarget; const form = new FormData(element);
    const email = String(form.get('email') || '');
    const existingParent = parents.find(parent => parent.email.toLowerCase() === email.trim().toLowerCase());
    if (existingParent?.status === 'disabled') {
      setError('Email này đã có tài khoản bị thu hồi. Dùng “Chỉnh sửa quyền” trong danh sách phụ huynh để cập nhật hoặc kích hoạt lại.');
      return;
    }
    const selectedNames = children.filter(child => selectedChildren.includes(child.id)).map(child => `${child.name} (${child.className})`).join(', ');
    if (!window.confirm(`Đã xác minh phụ huynh ${email} với hồ sơ trường và xác nhận họ được xem: ${selectedNames}?`)) return;
    try {
      const accessDurationDays = String(form.get('accessDurationDays'));
      const result = await api('/api/admin/invitations', { method: 'POST', body: JSON.stringify({
        name: form.get('name'), email, childIds: selectedChildren, accessDurationDays,
        ...(accessDurationDays === 'custom' ? { accessExpiresAt: new Date(String(form.get('accessExpiresAt'))).toISOString() } : {}),
      }) });
      if (result.linked) {
        setInviteUrl('');
        setNotice(`${result.addedChildren ? `Đã bổ sung ${result.addedChildren} hồ sơ trẻ cho tài khoản phụ huynh.` : 'Các hồ sơ trẻ này đã được liên kết trước đó.'} Hạn quyền hiện tại không đổi; dùng “Chỉnh sửa quyền” nếu cần gia hạn.`);
      } else {
        setInviteUrl(`${window.location.origin}/#invite=${encodeURIComponent(result.invitationToken)}`);
        setNotice('Lời mời chỉ hiện một lần. Hãy gửi cho phụ huynh qua kênh đã xác minh.');
      }
      setSelectedChildren([]); element.reset(); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Không tạo được lời mời.'); }
  }
  function openParentEditor(parent: Parent) {
    setEditingParent(parent);
    setParentEditChildren(parent.children.map(child => child.id));
    setParentEditExpiry(toDateTimeLocal(parent.accessExpiresAt));
    setParentEditUnlimited(!parent.accessExpiresAt);
    setParentEditReactivate(false);
  }
  async function saveParentEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingParent) return;
    const form = new FormData(event.currentTarget);
    if (parentEditReactivate && !window.confirm(`Kích hoạt lại ${editingParent.name || editingParent.email} với quyền xem ${parentEditChildren.length} hồ sơ trẻ? Tài khoản sẽ đăng nhập lại bằng mật khẩu cũ.`)) return;
    try {
      const saved = await api(`/api/admin/parents/${editingParent.id}`, { method: 'PUT', body: JSON.stringify({
        name: form.get('name'), accessExpiresAt: parentEditUnlimited ? null : new Date(parentEditExpiry).toISOString(),
        childIds: parentEditChildren, reactivate: parentEditReactivate,
      }) });
      const expectedStatus = parentEditReactivate ? 'active' : editingParent.status;
      if (saved.status !== expectedStatus) {
        throw new Error(parentEditReactivate
          ? 'Máy chủ chưa xác nhận trạng thái Đang hoạt động. Tài khoản chưa được coi là đã kích hoạt; hãy tải lại trang hoặc cập nhật máy chủ.'
          : 'Máy chủ chưa xác nhận trạng thái tài khoản đã lưu. Hãy tải lại trang trước khi tiếp tục.');
      }
      const updatedChildren = children.filter(child => parentEditChildren.includes(child.id));
      setParents(current => current.map(parent => parent.id === editingParent.id ? {
        ...parent,
        name: String(form.get('name')),
        status: saved.status,
        accessExpiresAt: saved.accessExpiresAt ?? null,
        children: updatedChildren.map(child => ({ id: child.id, name: child.name, classId: child.classId, className: child.className })),
      } : parent));
      setNotice(parentEditReactivate ? 'Đã xác nhận trạng thái Đang hoạt động và cập nhật quyền. Phụ huynh đăng nhập lại bằng mật khẩu cũ.' : 'Đã cập nhật tài khoản, hạn quyền và hồ sơ trẻ được phép xem.');
      setEditingParent(null);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Không cập nhật được tài khoản phụ huynh.'); }
  }
  async function updateCamera(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingCamera) return;
    const form = new FormData(event.currentTarget);
    const submit = event.currentTarget.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const result = await api(`/api/admin/cameras/${editingCamera.id}/connect`, { method: 'PUT', body: JSON.stringify({
        name: form.get('name'), classId: Number(form.get('classId')), host: form.get('host'),
        onvifPort: Number(form.get('onvifPort')), username: form.get('username'), password: form.get('password'),
      }) });
      setEditingCamera(null);
      setNotice(`Đã cập nhật camera ${result.name} và kết nối nguồn mới.${result.oldSourceCleanupPending ? ' Nguồn cũ chưa dọn được; khởi động lại gateway để thu hồi.' : ''}`);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Không cập nhật được camera.'); }
    finally { if (submit) submit.disabled = false; }
  }
  async function renewInvite(parentId: number) {
    try { const result = await api(`/api/admin/parents/${parentId}/invitation`, { method: 'POST' }); setInviteUrl(`${window.location.origin}/#invite=${encodeURIComponent(result.invitationToken)}`); setNotice('Link mới chỉ hiện một lần; link cũ đã bị thu hồi.'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Không tạo lại được lời mời.'); }
  }
  async function disableParent(parent: Parent) {
    if (!window.confirm(`Thu hồi đăng nhập của ${parent.name || parent.email}?`)) return;
    try { await api(`/api/admin/parents/${parent.id}/disable`, { method: 'POST' }); setNotice('Đã thu hồi tài khoản và các phiên đăng nhập.'); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Không thu hồi được tài khoản.'); }
  }
  async function revokeChild(parent: Parent, child: Parent['children'][number]) {
    if (!window.confirm(`Thu hồi quyền xem của ${parent.email} đối với hồ sơ ${child.name} (${child.className})? Các luồng đang mở của tài khoản sẽ bị dừng.`)) return;
    try { await api(`/api/admin/parents/${parent.id}/children/${child.id}`, { method: 'DELETE' }); setNotice('Đã thu hồi liên kết và dừng các luồng đang mở của tài khoản.'); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Không thu hồi được liên kết.'); }
  }
  async function deleteCamera(camera: Camera) {
    if (!window.confirm(`Xóa ${camera.name}? Phụ huynh sẽ không còn thấy camera này.`)) return;
    try { await api(`/api/admin/cameras/${camera.id}`, { method: 'DELETE' }); setNotice('Đã xóa camera.'); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Không xóa được camera.'); }
  }
  async function copyInvite() {
    try { await navigator.clipboard.writeText(inviteUrl); setInviteUrl(''); setNotice('Đã chép link vào clipboard. Hãy gửi riêng qua kênh đã xác minh.'); }
    catch { setError('Không truy cập được clipboard; hãy chọn và chép link đang hiển thị.'); }
  }
  async function logout() { try { await api('/api/auth/logout', { method: 'POST' }); } finally { onLogout(); } }

  return <main className="min-h-screen bg-slate-950 p-4 text-white sm:p-8">
    <header className="mx-auto flex max-w-6xl items-center justify-between gap-4">
      <div><p className="text-xs uppercase tracking-[.2em] text-blue-300">Kids-Cam Secure · Quản trị trường</p><h1 className="mt-2 text-2xl font-semibold">Camera và quyền phụ huynh</h1><p className="mt-1 text-sm text-slate-400">{viewer.email}</p></div>
      <button onClick={logout} className="rounded-lg border border-slate-700 px-4 py-2 text-sm">Đăng xuất</button>
    </header>
    <div className="mx-auto mt-6 max-w-6xl space-y-4">
      <aside className="rounded-xl border border-amber-700/60 bg-amber-950/40 p-4 text-sm text-amber-100">Xác minh phụ huynh trực tiếp với hồ sơ của trường trước khi tạo lời mời. Link kích hoạt chỉ dùng một lần, hết hạn sau 24 giờ. Không nhập URL RTSP hay mật khẩu camera tại đây.</aside>
      {error && <p role="alert" className="rounded-lg border border-red-800 bg-red-950/50 p-3 text-sm text-red-200">{error}<button className="ml-3 underline" onClick={() => setError('')}>Đóng</button></p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-800 bg-emerald-950/40 p-3 text-sm text-emerald-200">{notice}<button className="ml-3 underline" onClick={() => setNotice('')}>Đóng</button></p>}
      {editingCamera && <div role="dialog" aria-modal="true" aria-labelledby="camera-edit-title" className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4"><form onSubmit={updateCamera} className={`${panelClass} w-full max-w-xl space-y-3 shadow-2xl`}><div className="flex items-start justify-between gap-4"><div><h2 id="camera-edit-title" className="text-lg font-medium">Sửa kết nối camera</h2><p className="mt-1 text-xs text-slate-400">Nhập IP/cổng mới và tài khoản chỉ xem. KidsCam không đọc lại mật khẩu đã lưu; nguồn cũ vẫn được giữ nếu kết nối mới thất bại.</p></div><button type="button" onClick={() => setEditingCamera(null)} className="text-slate-300 underline">Đóng</button></div><input required maxLength={100} name="name" defaultValue={editingCamera.name} placeholder="Tên camera" className={inputClass} /><select name="classId" required defaultValue={editingCamera.classId} className={inputClass}>{classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><div className="grid grid-cols-[minmax(0,1fr)_110px] gap-2"><input required name="host" inputMode="decimal" pattern="[0-9.]+" placeholder="IP nội bộ mới" className={inputClass} /><input required type="number" min="1" max="65535" name="onvifPort" defaultValue="8899" aria-label="Cổng ONVIF" className={inputClass} /></div><input required maxLength={128} name="username" autoComplete="off" placeholder="Tài khoản chỉ xem" className={inputClass} /><input required maxLength={128} type="password" name="password" autoComplete="new-password" placeholder="Mật khẩu camera" className={inputClass} /><div className="flex justify-end gap-2"><button type="button" onClick={() => setEditingCamera(null)} className="rounded-lg border border-slate-700 px-4 py-2 text-sm">Hủy</button><button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-sm">Kiểm tra và cập nhật</button></div></form></div>}
      {editingParent && <div role="dialog" aria-modal="true" aria-labelledby="parent-edit-title" className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4"><form onSubmit={saveParentEdit} className={`${panelClass} max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto shadow-2xl`}><div className="flex items-start justify-between gap-4"><div><h2 id="parent-edit-title" className="text-lg font-medium">Chỉnh sửa tài khoản phụ huynh</h2><p className="mt-1 text-xs text-slate-400">{editingParent.email}. Chỉ gia hạn quyền khi nhà trường đã xác minh lại phụ huynh.</p></div><button type="button" onClick={() => setEditingParent(null)} className="text-slate-300 underline">Đóng</button></div><label className="block text-sm">Họ tên<input required maxLength={100} name="name" defaultValue={editingParent.name} className={`${inputClass} mt-1`} /></label><div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={parentEditUnlimited} onChange={event => setParentEditUnlimited(event.target.checked)} />Không đặt ngày hết hạn</label><input type="datetime-local" value={parentEditExpiry} onChange={event => setParentEditExpiry(event.target.value)} disabled={parentEditUnlimited} required={!parentEditUnlimited} className={`${inputClass} mt-2 disabled:opacity-50`} /></div><div><p className="mb-2 text-sm">Hồ sơ trẻ được phép xem</p><div className="grid gap-2 sm:grid-cols-2">{children.map(child => <label key={child.id} className="flex items-center gap-2 rounded-lg border border-slate-800 p-2 text-sm"><input type="checkbox" checked={parentEditChildren.includes(child.id)} onChange={event => setParentEditChildren(ids => event.target.checked ? [...ids, child.id] : ids.filter(id => id !== child.id))} /><span>{child.name} · {child.className}</span></label>)}</div></div>{editingParent.status === 'disabled' && <label className="flex items-start gap-2 rounded-lg border border-amber-700/60 bg-amber-950/30 p-3 text-sm text-amber-100"><input type="checkbox" checked={parentEditReactivate} onChange={event => setParentEditReactivate(event.target.checked)} className="mt-1" /><span>Kích hoạt lại đăng nhập bằng mật khẩu cũ. Chỉ bật sau khi trường xác minh lại danh tính và quyền xem.</span></label>}<div className="flex justify-end gap-2"><button type="button" onClick={() => setEditingParent(null)} className="rounded-lg border border-slate-700 px-4 py-2 text-sm">Hủy</button><button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-sm">Lưu thay đổi</button></div></form></div>}
      {inviteUrl && <section className={`${panelClass} border-blue-700`}><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-medium">Link kích hoạt và QR — chỉ hiển thị một lần</h2><p className="mt-1 text-xs text-slate-400">Gửi riêng cho phụ huynh đã xác minh. QR được tạo ngay trên máy; mã chứa link kích hoạt cá nhân, không đăng công khai hoặc gửi vào nhóm.</p></div><button onClick={() => setInviteUrl('')} className="text-sm text-slate-300 underline">Ẩn lời mời</button></div><div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_240px] md:items-center"><div className="flex min-w-0 gap-2"><input readOnly value={inviteUrl} aria-label="Link kích hoạt phụ huynh" className={`${inputClass} min-w-0`} /><button onClick={copyInvite} className="shrink-0 rounded-lg bg-blue-600 px-4 text-sm">Chép link</button></div><div className="justify-self-center rounded-xl bg-white p-3 text-center"><QRCodeSVG value={inviteUrl} size={200} level="M" marginSize={4} title="QR link kích hoạt phụ huynh" /><p className="mt-2 text-xs text-slate-700">Quét bằng camera điện thoại</p></div></div>{localOnlyOrigin && <p className="mt-3 rounded-lg border border-amber-700/60 bg-amber-950/40 p-3 text-xs text-amber-100">Portal hiện đang chạy tại localhost trên máy này. QR sẽ chưa mở được trên điện thoại phụ huynh; cần triển khai portal bằng HTTPS có thể truy cập trước khi gửi lời mời thật.</p>}</section>}
      {loading ? <p className="p-8 text-center text-slate-400">Đang tải dữ liệu…</p> : <>
        <div className="grid gap-4 lg:grid-cols-3">
          <section className={panelClass}><h2 className="font-medium">Thêm lớp</h2><form onSubmit={createClass} className="mt-3 flex gap-2"><input required maxLength={80} name="name" placeholder="Ví dụ: Lớp Lá 1" className={inputClass} /><button className="rounded-lg bg-blue-600 px-4 text-sm">Thêm</button></form></section>
          <section className={panelClass}><h2 className="font-medium">Thêm camera</h2>
            {classes.length === 0 ? <p className="mt-3 text-sm text-amber-200">Tạo lớp trước.</p> : <form onSubmit={createCamera} className="mt-3 space-y-2">
              <input required maxLength={100} name="name" placeholder="Tên camera, ví dụ CAM 1" className={inputClass} />
              <select name="classId" required className={inputClass}>{classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
              <div className="grid grid-cols-[minmax(0,1fr)_100px] gap-2"><input required name="host" inputMode="decimal" pattern="[0-9.]+" title="Nhập IP nội bộ dạng 192.168.1.10" placeholder="IP camera, ví dụ 192.168.1.10" className={inputClass} /><input required type="number" min="1" max="65535" name="onvifPort" defaultValue="8899" aria-label="Cổng ONVIF" title="Cổng ONVIF (mặc định 8899)" className={inputClass} /></div>
              <input required maxLength={128} name="username" autoComplete="off" placeholder="Tài khoản xem camera" className={inputClass} />
              <input required maxLength={128} type="password" name="password" autoComplete="new-password" placeholder="Mật khẩu camera" className={inputClass} />
              <p className="text-xs leading-relaxed text-slate-400">Gateway sẽ lấy luồng qua ONVIF và tự tạo tên. Mật khẩu không lưu trong database ứng dụng; go2rtc giữ cấu hình nguồn trên máy gateway. Chỉ dùng tài khoản camera có quyền xem.</p>
              <button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-sm disabled:opacity-50">Thêm và kết nối</button>
            </form>}
          </section>
          <section className={panelClass}><h2 className="font-medium">Thêm hồ sơ trẻ</h2>{classes.length === 0 ? <p className="mt-3 text-sm text-amber-200">Tạo lớp trước.</p> : <form onSubmit={createChild} className="mt-3 space-y-2"><input required maxLength={100} name="name" placeholder="Tên hồ sơ theo danh sách trường" className={inputClass} /><select name="classId" required className={inputClass}>{classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button className="rounded-lg bg-blue-600 px-4 py-2 text-sm">Lưu hồ sơ</button></form>}</section>
        </div>
        <section className={panelClass}><h2 className="font-medium">Mời phụ huynh</h2><p className="mt-1 text-xs text-slate-400">Một tài khoản có thể liên kết nhiều trẻ; quyền xem có thời hạn riêng và chỉnh sửa được.</p><form onSubmit={createInvite} className="mt-4 grid gap-3 md:grid-cols-4"><input required maxLength={100} name="name" placeholder="Họ tên phụ huynh" className={inputClass} /><input required maxLength={254} type="email" name="email" placeholder="Email đăng nhập" className={inputClass} /><div className="space-y-2"><select name="accessDurationDays" defaultValue="365" aria-label="Thời hạn quyền xem" className={inputClass} onChange={event => setCustomInviteDuration(event.target.value === 'custom')}><option value="90">90 ngày</option><option value="365">1 năm</option><option value="1095">3 năm</option><option value="0">Không tự hết hạn</option><option value="custom">Chọn ngày hết hạn…</option></select>{customInviteDuration && <input required type="datetime-local" name="accessExpiresAt" aria-label="Ngày hết hạn quyền xem" className={inputClass} />}</div><button disabled={selectedChildren.length === 0} className="rounded-lg bg-blue-600 px-4 py-2 text-sm disabled:opacity-40">Tạo lời mời</button><div className="md:col-span-4"><p className="mb-2 text-sm">Chọn hồ sơ trẻ được phép xem</p>{children.length === 0 ? <p className="text-sm text-amber-200">Thêm hồ sơ trẻ trước.</p> : <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{children.map(child => <label key={child.id} className="flex items-center gap-2 rounded-lg border border-slate-800 p-2 text-sm"><input type="checkbox" checked={selectedChildren.includes(child.id)} onChange={event => setSelectedChildren(list => event.target.checked ? [...list, child.id] : list.filter(id => id !== child.id))} /><span>{child.name} <span className="text-slate-400">· {child.className}</span></span></label>)}</div>}</div></form></section>
        <section className={panelClass}><h2 className="font-medium">Danh sách camera ({cameras.length})</h2><div className="mt-3 divide-y divide-slate-800">{cameras.map(camera => <div key={camera.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><span><strong>{camera.name}</strong><span className="ml-2 text-slate-400">{camera.className}</span><span className="ml-2 font-mono text-xs text-slate-500">{camera.streamName}</span></span><div className="flex gap-4"><button onClick={() => setEditingCamera(camera)} className="text-blue-300 underline">Sửa kết nối</button><button onClick={() => void deleteCamera(camera)} className="text-red-300 underline">Xóa</button></div></div>)}{!cameras.length && <p className="py-3 text-sm text-slate-400">Chưa có camera.</p>}</div></section>
        <section className={panelClass}><h2 className="font-medium">Tài khoản phụ huynh ({parents.length})</h2><div className="mt-3 divide-y divide-slate-800">{parents.map(parent => { const expired = parent.accessExpiresAt !== null && new Date(parent.accessExpiresAt).getTime() <= Date.now(); const statusLabel = parent.status === 'disabled' ? 'Đã thu hồi' : expired ? 'Hết hạn' : parent.status === 'active' ? 'Đang hoạt động' : 'Chờ kích hoạt'; return <div key={parent.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium">{parent.name || parent.email} <span className="ml-2 rounded bg-slate-800 px-2 py-1 text-xs text-slate-300">{statusLabel}</span></p><p className="mt-1 text-xs text-slate-400">{parent.email} · {parent.accessExpiresAt ? `Quyền đến ${new Date(parent.accessExpiresAt).toLocaleString('vi-VN')}` : 'Không đặt ngày hết hạn'}</p><div className="mt-2 flex flex-wrap gap-2">{parent.children.map(child => <span key={child.id} className="inline-flex items-center gap-2 rounded bg-slate-800 px-2 py-1 text-xs">{child.name} · {child.className}{parent.status !== 'disabled' && <button aria-label={`Thu hồi ${child.name}`} onClick={() => void revokeChild(parent, child)} className="text-red-300 underline">Thu hồi</button>}</span>)}{!parent.children.length && <span className="text-xs text-slate-500">Chưa liên kết hồ sơ trẻ</span>}</div></div><div className="flex gap-3 text-sm"><button onClick={() => openParentEditor(parent)} className="text-blue-300 underline">Chỉnh sửa quyền</button>{parent.status === 'invited' && <button onClick={() => void renewInvite(parent.id)} className="text-blue-300 underline">Tạo link mới</button>}{parent.status !== 'disabled' && <button onClick={() => void disableParent(parent)} className="text-red-300 underline">Thu hồi tài khoản</button>}</div></div>; })}{!parents.length && <p className="py-3 text-sm text-slate-400">Chưa có phụ huynh.</p>}</div></section>
        <section className={panelClass}>
          <div className="flex items-center justify-between gap-3"><div><h2 className="font-medium">Nhật ký truy cập gần đây</h2><p className="mt-1 text-xs text-slate-400">Tối đa 100 sự kiện gần nhất; không ghi URL RTSP hay mật khẩu.</p></div><button onClick={() => void refresh()} className="rounded-lg border border-slate-700 px-3 py-2 text-sm">Tải lại</button></div>
          <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="text-xs text-slate-400"><tr><th className="py-2 pr-3">Thời gian</th><th className="py-2 pr-3">Tài khoản</th><th className="py-2 pr-3">Sự kiện</th><th className="py-2 pr-3">Đối tượng</th><th className="py-2">Kết quả</th></tr></thead><tbody className="divide-y divide-slate-800">{logs.map(log => <tr key={log.id}><td className="py-2 pr-3 whitespace-nowrap">{new Date(log.created_at).toLocaleString('vi-VN')}</td><td className="py-2 pr-3">{log.user_id ? `#${log.user_id}` : 'Không xác định'}</td><td className="py-2 pr-3">{log.action}</td><td className="py-2 pr-3 font-mono text-xs">{log.target}</td><td className={`py-2 ${log.allowed ? 'text-emerald-300' : 'text-red-300'}`}>{log.allowed ? 'Cho phép' : 'Từ chối'}</td></tr>)}{!logs.length && <tr><td colSpan={5} className="py-5 text-center text-slate-400">Chưa có sự kiện.</td></tr>}</tbody></table></div>
        </section>
      </>}
    </div>
  </main>;
}
