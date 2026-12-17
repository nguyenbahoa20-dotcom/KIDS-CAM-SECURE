import { useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck, Video } from 'lucide-react';
import { demoParent } from '../mock';

type LoginScreenProps = { onLogin: () => void };

export function LoginScreen({ onLogin }: LoginScreenProps) {
  const [showPassword, setShowPassword] = useState(false);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onLogin();
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#080d17] px-4 py-10 text-slate-100">
      <div className="pointer-events-none absolute -left-36 top-[-10rem] h-[28rem] w-[28rem] rounded-full bg-cyan-500/10 blur-[110px]" />
      <div className="pointer-events-none absolute -bottom-48 -right-20 h-[34rem] w-[34rem] rounded-full bg-blue-600/10 blur-[130px]" />

      <div className="relative grid w-full max-w-5xl overflow-hidden rounded-3xl border border-slate-800 bg-[#0c1320] shadow-2xl shadow-black/40 lg:grid-cols-[1.05fr_.95fr]">
        <section className="relative hidden min-h-[620px] flex-col justify-between overflow-hidden border-r border-slate-800 bg-[radial-gradient(ellipse_at_20%_10%,rgba(14,116,144,.28),transparent_45%),linear-gradient(145deg,#101c2d,#0a101b)] p-12 lg:flex">
          <div className="absolute inset-0 opacity-[.08] [background-image:linear-gradient(rgba(148,163,184,.4)_1px,transparent_1px),linear-gradient(90deg,rgba(148,163,184,.4)_1px,transparent_1px)] [background-size:42px_42px]" />
          <div className="relative flex items-center gap-3">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-950/50"><Video size={24} /></span>
            <span><b className="block text-lg tracking-tight">Kids-Cam <span className="text-cyan-400">Secure</span></b><small className="text-[10px] font-semibold tracking-[.22em] text-slate-500">CỔNG CAMERA NHÀ TRƯỜNG</small></span>
          </div>

          <div className="relative max-w-md">
            <p className="mb-4 text-xs font-bold tracking-[.2em] text-cyan-400">KẾT NỐI AN TÂM</p>
            <h1 className="text-4xl font-semibold leading-tight tracking-tight">Đồng hành cùng con, <span className="text-slate-400">mỗi ngày đến lớp.</span></h1>
            <p className="mt-5 max-w-sm text-sm leading-7 text-slate-400">Không gian riêng để phụ huynh theo dõi những khoảnh khắc học tập và vui chơi của con tại trường.</p>

            <div className="mt-10 rounded-2xl border border-slate-700/80 bg-slate-900/50 p-4 backdrop-blur">
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-500/10 text-emerald-400"><ShieldCheck size={20} /></span>
                <span><b className="block text-sm">Quyền xem được nhà trường cấp</b><small className="mt-1 block text-xs text-slate-500">Tài khoản demo · dữ liệu minh họa</small></span>
              </div>
            </div>
          </div>

          <p className="relative text-[11px] text-slate-600">© 2026 Kids-Cam Secure · Bản giao diện thử nghiệm</p>
        </section>

        <section className="flex min-h-[620px] flex-col justify-center px-6 py-10 sm:px-12 lg:px-14">
          <div className="mb-9 flex items-center gap-3 lg:hidden">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-cyan-500 text-slate-950"><Video size={22} /></span>
            <span><b className="block">Kids-Cam <span className="text-cyan-400">Secure</span></b><small className="text-[9px] font-semibold tracking-[.2em] text-slate-500">CỔNG CAMERA NHÀ TRƯỜNG</small></span>
          </div>
          <div className="mb-8">
            <p className="text-xs font-bold tracking-[.18em] text-cyan-400">CỔNG PHỤ HUYNH</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight">Chào mừng trở lại</h2>
            <p className="mt-2 text-sm text-slate-400">Đăng nhập để xem camera được cấp cho con.</p>
          </div>

          <form className="space-y-5" onSubmit={handleSubmit}>
            <label className="block text-xs font-medium text-slate-300">
              Email hoặc số điện thoại
              <input autoComplete="username" className="mt-2 h-12 w-full rounded-xl border border-slate-700 bg-[#080e18] px-4 text-sm text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-cyan-500 focus:ring-4 focus:ring-cyan-500/10" defaultValue="phuhuynh@example.test" required />
            </label>
            <label className="block text-xs font-medium text-slate-300">
              Mật khẩu
              <span className="relative mt-2 block">
                <LockKeyhole className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" size={17} />
                <input autoComplete="current-password" className="h-12 w-full rounded-xl border border-slate-700 bg-[#080e18] pl-11 pr-12 text-sm text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-cyan-500 focus:ring-4 focus:ring-cyan-500/10" defaultValue="kidscam-demo" required type={showPassword ? 'text' : 'password'} />
                <button aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate-500 hover:text-slate-200" onClick={() => setShowPassword(!showPassword)} type="button">{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
              </span>
            </label>
            <div className="flex items-center justify-between text-xs">
              <label className="flex cursor-pointer items-center gap-2 text-slate-400"><input className="h-4 w-4 accent-cyan-500" type="checkbox" /> Ghi nhớ đăng nhập</label>
              <button className="text-cyan-400 hover:text-cyan-300" type="button">Quên mật khẩu?</button>
            </div>
            <button className="group flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-950/30 transition hover:bg-cyan-400" type="submit">Đăng nhập <ArrowRight className="transition group-hover:translate-x-1" size={17} /></button>
          </form>

          <div className="mt-7 flex items-start gap-3 rounded-xl border border-amber-500/20 bg-amber-500/[.06] p-3.5 text-[11px] leading-5 text-amber-200/80">
            <ShieldCheck className="mt-0.5 shrink-0 text-amber-400" size={16} />
            <p><b className="text-amber-200">Bản giao diện mẫu.</b> Đăng nhập chỉ chuyển sang màn hình minh họa, chưa xác thực tài khoản hay kết nối camera.</p>
          </div>
          <p className="mt-7 text-center text-xs text-slate-500">Chưa có tài khoản? <span className="text-slate-300">Liên hệ nhà trường</span></p>
          <p className="mt-8 text-center text-[10px] text-slate-600">Đang đăng nhập với tư cách {demoParent.name} · Tài khoản giả lập</p>
        </section>
      </div>
    </main>
  );
}
