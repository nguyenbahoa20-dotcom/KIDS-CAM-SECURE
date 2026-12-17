import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import type { Viewer } from '../App';

type SchoolClass = { id: number; name: string };
type Camera = { id: number; name: string; classId: number; className: string; streamName: string };
type Child = { id: number; name: string; classId: number; className: string };
type Parent = { id: number; email: string; name: string; status: 'invited' | 'active' | 'disabled'; children: Array<{ id: number; name: string; className: string }> };
type AccessLog = { id: number; user_id: number | null; action: string; target: string; allowed: boolean; created_at: string };

const inputClass = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-blue-500';
const panelClass = 'rounded-xl border border-slate-800 bg-slate-900 p-5';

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
    try { await api('/api/admin/cameras', { method: 'POST', body: JSON.stringify({ name: form.get('name'), classId: Number(form.get('classId')), streamName: form.get('streamName') }) }); element.reset(); setNotice('Đã thêm camera.'); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Không thêm được camera.'); }
  }
  async function createChild(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const element = event.currentTarget; const form = new FormData(element);
    try { await api('/api/admin/children', { method: 'POST', body: JSON.stringify({ name: form.get('name'), classId: Number(form.get('classId')) }) }); element.reset(); setNotice('Đã thêm hồ sơ trẻ.'); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Không thêm được hồ sơ trẻ.'); }
  }
  async function createInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const element = event.currentTarget; const form = new FormData(element);
    const email = String(form.get('email') || '');
    const selectedNames = children.filter(child => selectedChildren.includes(child.id)).map(child => `${child.name} (${child.className})`).join(', ');
    if (!window.confirm(`Đã xác minh phụ huynh ${email} với hồ sơ trường và xác nhận họ được xem: ${selectedNames}?`)) return;
    try {
      const result = await api('/api/admin/invitations', { method: 'POST', body: JSON.stringify({ name: form.get('name'), email, childIds: selectedChildren }) });
      if (result.linked) {
        setInviteUrl('');
        setNotice(result.addedChildren ? `Đã bổ sung ${result.addedChildren} hồ sơ trẻ cho tài khoản phụ huynh.` : 'Các hồ sơ trẻ này đã được liên kết trước đó.');
      } else {
        setInviteUrl(`${window.location.origin}/#invite=${encodeURIComponent(result.invitationToken)}`);
        setNotice('Lời mời chỉ hiện một lần. Hãy gửi cho phụ huynh qua kênh đã xác minh.');
      }
      setSelectedChildren([]); element.reset(); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Không tạo được lời mời.'); }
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
      {inviteUrl && <section className={`${panelClass} border-blue-700`}><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-medium">Link kích hoạt — chỉ hiển thị một lần</h2><p className="mt-1 text-xs text-slate-400">Gửi riêng cho phụ huynh đã xác minh. Không đăng công khai hoặc đưa vào nhật ký/chia sẻ nhóm.</p></div><button onClick={() => setInviteUrl('')} className="text-sm text-slate-300 underline">Ẩn link</button></div><div className="mt-3 flex gap-2"><input readOnly value={inviteUrl} className={`${inputClass} min-w-0`} /><button onClick={copyInvite} className="shrink-0 rounded-lg bg-blue-600 px-4 text-sm">Chép link</button></div></section>}
      {loading ? <p className="p-8 text-center text-slate-400">Đang tải dữ liệu…</p> : <>
        <div className="grid gap-4 lg:grid-cols-3">
          <section className={panelClass}><h2 className="font-medium">Thêm lớp</h2><form onSubmit={createClass} className="mt-3 flex gap-2"><input required maxLength={80} name="name" placeholder="Ví dụ: Lớp Lá 1" className={inputClass} /><button className="rounded-lg bg-blue-600 px-4 text-sm">Thêm</button></form></section>
          <section className={panelClass}><h2 className="font-medium">Thêm camera</h2>{classes.length === 0 ? <p className="mt-3 text-sm text-amber-200">Tạo lớp trước.</p> : <form onSubmit={createCamera} className="mt-3 space-y-2"><input required maxLength={100} name="name" placeholder="Tên hiển thị" className={inputClass} /><select name="classId" required className={inputClass}>{classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><input required maxLength={64} pattern="[A-Za-z0-9_-]{1,64}" name="streamName" placeholder="Tên luồng go2rtc, ví dụ la1-cam1" className={inputClass} /><button className="rounded-lg bg-blue-600 px-4 py-2 text-sm">Lưu camera</button></form>}</section>
          <section className={panelClass}><h2 className="font-medium">Thêm hồ sơ trẻ</h2>{classes.length === 0 ? <p className="mt-3 text-sm text-amber-200">Tạo lớp trước.</p> : <form onSubmit={createChild} className="mt-3 space-y-2"><input required maxLength={100} name="name" placeholder="Tên hồ sơ theo danh sách trường" className={inputClass} /><select name="classId" required className={inputClass}>{classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button className="rounded-lg bg-blue-600 px-4 py-2 text-sm">Lưu hồ sơ</button></form>}</section>
        </div>
        <section className={panelClass}><h2 className="font-medium">Mời phụ huynh</h2><p className="mt-1 text-xs text-slate-400">Một tài khoản có thể liên kết nhiều trẻ; nhiều phụ huynh có thể cùng liên kết một trẻ.</p><form onSubmit={createInvite} className="mt-4 grid gap-3 md:grid-cols-3"><input required maxLength={100} name="name" placeholder="Họ tên phụ huynh" className={inputClass} /><input required maxLength={254} type="email" name="email" placeholder="Email đăng nhập" className={inputClass} /><button disabled={selectedChildren.length === 0} className="rounded-lg bg-blue-600 px-4 py-2 text-sm disabled:opacity-40">Tạo lời mời</button><div className="md:col-span-3"><p className="mb-2 text-sm">Chọn hồ sơ trẻ được phép xem</p>{children.length === 0 ? <p className="text-sm text-amber-200">Thêm hồ sơ trẻ trước.</p> : <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{children.map(child => <label key={child.id} className="flex items-center gap-2 rounded-lg border border-slate-800 p-2 text-sm"><input type="checkbox" checked={selectedChildren.includes(child.id)} onChange={event => setSelectedChildren(list => event.target.checked ? [...list, child.id] : list.filter(id => id !== child.id))} /><span>{child.name} <span className="text-slate-400">· {child.className}</span></span></label>)}</div>}</div></form></section>
        <section className={panelClass}><h2 className="font-medium">Danh sách camera ({cameras.length})</h2><div className="mt-3 divide-y divide-slate-800">{cameras.map(camera => <div key={camera.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><span><strong>{camera.name}</strong><span className="ml-2 text-slate-400">{camera.className}</span><span className="ml-2 font-mono text-xs text-slate-500">{camera.streamName}</span></span><button onClick={() => void deleteCamera(camera)} className="text-red-300 underline">Xóa</button></div>)}{!cameras.length && <p className="py-3 text-sm text-slate-400">Chưa có camera.</p>}</div></section>
        <section className={panelClass}><h2 className="font-medium">Tài khoản phụ huynh ({parents.length})</h2><div className="mt-3 divide-y divide-slate-800">{parents.map(parent => <div key={parent.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium">{parent.name || parent.email} <span className="ml-2 rounded bg-slate-800 px-2 py-1 text-xs text-slate-300">{parent.status === 'active' ? 'Đang hoạt động' : parent.status === 'invited' ? 'Chờ kích hoạt' : 'Đã thu hồi'}</span></p><p className="mt-1 text-xs text-slate-400">{parent.email}</p><div className="mt-2 flex flex-wrap gap-2">{parent.children.map(child => <span key={child.id} className="inline-flex items-center gap-2 rounded bg-slate-800 px-2 py-1 text-xs">{child.name} · {child.className}{parent.status !== 'disabled' && <button aria-label={`Thu hồi ${child.name}`} onClick={() => void revokeChild(parent, child)} className="text-red-300 underline">Thu hồi</button>}</span>)}{!parent.children.length && <span className="text-xs text-slate-500">Chưa liên kết hồ sơ trẻ</span>}</div></div><div className="flex gap-3 text-sm">{parent.status === 'invited' && <button onClick={() => void renewInvite(parent.id)} className="text-blue-300 underline">Tạo link mới</button>}{parent.status !== 'disabled' && <button onClick={() => void disableParent(parent)} className="text-red-300 underline">Thu hồi tài khoản</button>}</div></div>)}{!parents.length && <p className="py-3 text-sm text-slate-400">Chưa có phụ huynh.</p>}</div></section>
        <section className={panelClass}>
          <div className="flex items-center justify-between gap-3"><div><h2 className="font-medium">Nhật ký truy cập gần đây</h2><p className="mt-1 text-xs text-slate-400">Tối đa 100 sự kiện gần nhất; không ghi URL RTSP hay mật khẩu.</p></div><button onClick={() => void refresh()} className="rounded-lg border border-slate-700 px-3 py-2 text-sm">Tải lại</button></div>
          <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="text-xs text-slate-400"><tr><th className="py-2 pr-3">Thời gian</th><th className="py-2 pr-3">Tài khoản</th><th className="py-2 pr-3">Sự kiện</th><th className="py-2 pr-3">Đối tượng</th><th className="py-2">Kết quả</th></tr></thead><tbody className="divide-y divide-slate-800">{logs.map(log => <tr key={log.id}><td className="py-2 pr-3 whitespace-nowrap">{new Date(log.created_at).toLocaleString('vi-VN')}</td><td className="py-2 pr-3">{log.user_id ? `#${log.user_id}` : 'Không xác định'}</td><td className="py-2 pr-3">{log.action}</td><td className="py-2 pr-3 font-mono text-xs">{log.target}</td><td className={`py-2 ${log.allowed ? 'text-emerald-300' : 'text-red-300'}`}>{log.allowed ? 'Cho phép' : 'Từ chối'}</td></tr>)}{!logs.length && <tr><td colSpan={5} className="py-5 text-center text-slate-400">Chưa có sự kiện.</td></tr>}</tbody></table></div>
        </section>
      </>}
    </div>
  </main>;
}
