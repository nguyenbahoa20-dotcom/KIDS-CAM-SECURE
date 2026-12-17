import { FormEvent, useState } from 'react';
import { api } from '../api';

export default function InviteAccept({ token, onComplete }: { token: string; onComplete: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (password.length < 12 || new TextEncoder().encode(password).length > 72) { setError('Mật khẩu cần ít nhất 12 ký tự và tối đa 72 byte.'); return; }
    if (password !== confirm) { setError('Hai mật khẩu chưa khớp.'); return; }
    setBusy(true);
    try {
      await api('/api/invitations/accept', { method: 'POST', body: JSON.stringify({ token, password }) });
      setDone(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể kích hoạt tài khoản.');
    } finally { setBusy(false); }
  }
  return <main className="min-h-screen grid place-items-center bg-slate-950 p-6 text-white">
    <section className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-8">
      <h1 className="text-2xl font-semibold">Kích hoạt tài khoản phụ huynh</h1>
      {done ? <div className="mt-5 space-y-4"><p className="text-emerald-300">Tài khoản đã được kích hoạt. Bạn có thể đăng nhập bằng email của mình.</p><button onClick={onComplete} className="w-full rounded-lg bg-blue-600 p-3">Đến trang đăng nhập</button></div> : <form onSubmit={submit} className="mt-5 space-y-4">
        <label className="block space-y-2">Mật khẩu mới<input required minLength={12} maxLength={72} autoComplete="new-password" type="password" value={password} onChange={event => setPassword(event.target.value)} className="w-full rounded-lg bg-slate-800 p-3" /></label>
        <label className="block space-y-2">Nhập lại mật khẩu<input required minLength={12} maxLength={72} autoComplete="new-password" type="password" value={confirm} onChange={event => setConfirm(event.target.value)} className="w-full rounded-lg bg-slate-800 p-3" /></label>
        {error && <p role="alert" className="text-red-300">{error}</p>}
        <button disabled={busy} className="w-full rounded-lg bg-blue-600 p-3 disabled:opacity-50">{busy ? 'Đang kích hoạt...' : 'Đặt mật khẩu và kích hoạt'}</button>
      </form>}
      <p className="mt-5 text-xs text-slate-400">Chỉ mở lời mời do nhà trường cấp cho bạn. Lời mời chỉ dùng được một lần và hết hạn sau 24 giờ.</p>
    </section>
  </main>;
}
