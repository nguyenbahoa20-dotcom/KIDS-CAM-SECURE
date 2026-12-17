import { useMemo, useState } from 'react';
import { Bell, ChevronDown, CircleHelp, Clock3, Grid2X2, LogOut, Search, ShieldCheck, Video } from 'lucide-react';
import { CameraCard } from './CameraCard';
import { cameras, demoParent, type Camera } from '../mock';

type ParentDashboardProps = { onLogout: () => void };

export function ParentDashboard({ onLogout }: ParentDashboardProps) {
  const [query, setQuery] = useState('');
  const [selectedCamera, setSelectedCamera] = useState<Camera | null>(null);
  const filteredCameras = useMemo(() => cameras.filter(camera => `${camera.name} ${camera.className}`.toLowerCase().includes(query.toLowerCase())), [query]);
  const grouped = filteredCameras.reduce<Record<string, Camera[]>>((groups, camera) => {
    (groups[camera.className] ??= []).push(camera);
    return groups;
  }, {});

  return (
    <div className="min-h-screen bg-[#080d17] text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800/90 bg-[#0a111df0] backdrop-blur-xl">
        <div className="mx-auto flex h-[72px] max-w-[1440px] items-center justify-between gap-5 px-4 sm:px-7">
          <a className="flex items-center gap-3" href="#home">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-950/30"><Video size={21} /></span>
            <span><b className="block text-sm tracking-tight">Kids-Cam <span className="text-cyan-400">Secure</span></b><small className="mt-0.5 block text-[9px] font-semibold tracking-[.18em] text-slate-500">CỔNG PHỤ HUYNH</small></span>
          </a>

          <div className="hidden items-center gap-2 text-xs text-slate-500 md:flex"><ShieldCheck className="text-emerald-400" size={16} /> Kết nối riêng tư <span className="text-slate-700">/</span> {demoParent.school}</div>

          <div className="flex items-center gap-2 sm:gap-4">
            <button aria-label="Thông báo" className="relative rounded-xl p-2.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"><Bell size={18} /><i className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-cyan-400" /></button>
            <span className="hidden h-8 w-px bg-slate-800 sm:block" />
            <button className="flex items-center gap-2 rounded-xl p-1.5 pr-2 transition hover:bg-slate-800" onClick={onLogout} title="Đăng xuất">
              <span className="grid h-8 w-8 place-items-center rounded-full border border-cyan-400/20 bg-cyan-400/10 text-xs font-bold text-cyan-300">MA</span>
              <span className="hidden text-left sm:block"><b className="block text-[11px] font-semibold">{demoParent.name}</b><small className="text-[9px] text-slate-500">Phụ huynh</small></span>
              <ChevronDown className="hidden text-slate-500 sm:block" size={14} />
            </button>
            <button aria-label="Đăng xuất" className="rounded-lg p-2 text-slate-500 hover:bg-slate-800 hover:text-white sm:hidden" onClick={onLogout}><LogOut size={17} /></button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 py-7 sm:px-7 sm:py-10">
        <div className="mb-7 flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
          <div>
            <p className="text-[10px] font-bold tracking-[.2em] text-cyan-400">KHÔNG GIAN GIA ĐÌNH</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">Camera của con</h1>
            <p className="mt-2 text-sm text-slate-400">Xin chào {demoParent.name}, đây là các camera nhà trường đã cấp quyền.</p>
          </div>
          <div className="flex items-center gap-2 self-start rounded-xl border border-slate-800 bg-[#0d1522] px-3.5 py-2.5 sm:self-auto">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-violet-500/10 text-xs font-bold text-violet-300">GB</span>
            <span><small className="block text-[9px] font-semibold uppercase tracking-wider text-slate-500">Học sinh</small><b className="mt-0.5 block text-xs">{demoParent.child}</b></span>
            <span className="ml-2 h-7 w-px bg-slate-800" />
            <span className="text-xs text-slate-300">{demoParent.className}</span>
          </div>
        </div>

        <section className="mb-8 grid gap-3 rounded-2xl border border-amber-500/20 bg-amber-500/[.055] p-4 sm:grid-cols-[auto_1fr_auto] sm:items-center sm:gap-4 sm:px-5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-amber-400/10 text-amber-300"><ShieldCheck size={18} /></span>
          <div><b className="block text-xs text-amber-100">Chế độ giao diện mẫu · không phát video thật</b><p className="mt-1 text-[11px] leading-5 text-amber-100/55">Các ô camera là khung minh họa. Tài khoản, trạng thái, watermark và giờ xem đều là dữ liệu giả lập.</p></div>
          <span className="w-fit rounded-full border border-amber-400/20 px-2.5 py-1 text-[9px] font-bold tracking-wide text-amber-300">DEMO</span>
        </section>

        <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2 text-sm font-semibold"><Grid2X2 className="text-cyan-400" size={17} /> Danh sách camera <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">{filteredCameras.length}</span></div>
          <label className="relative block w-full sm:w-64"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={15} /><input className="h-10 w-full rounded-xl border border-slate-800 bg-[#0c1320] pl-9 pr-3 text-xs outline-none placeholder:text-slate-600 focus:border-cyan-500/60" onChange={event => setQuery(event.target.value)} placeholder="Tìm camera..." value={query} /></label>
        </div>

        <div className="space-y-9">
          {Object.entries(grouped).map(([className, classCameras]) => (
            <section key={className}>
              <div className="mb-4 flex items-center justify-between"><div><h2 className="text-sm font-semibold">{className}</h2><p className="mt-1 text-[11px] text-slate-500">{className === demoParent.className ? `Camera trong lớp của ${demoParent.child}` : 'Camera khu vực chung được cấp quyền'}</p></div><span className="text-[10px] text-slate-500">{classCameras.length} camera</span></div>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{classCameras.map(camera => <CameraCard camera={camera} key={camera.id} onOpen={setSelectedCamera} />)}</div>
            </section>
          ))}
          {filteredCameras.length === 0 && <div className="rounded-2xl border border-dashed border-slate-800 py-14 text-center text-sm text-slate-500">Không tìm thấy camera phù hợp.</div>}
        </div>

        <footer className="mt-12 flex flex-col gap-4 border-t border-slate-800 pt-5 text-[10px] text-slate-600 sm:flex-row sm:items-center sm:justify-between">
          <span>© 2026 {demoParent.school} · Giao diện mẫu Kids-Cam Secure</span>
          <span className="flex items-center gap-4"><span className="flex items-center gap-1.5"><Clock3 size={12} /> Giờ hệ thống: {demoTime}</span><span className="flex items-center gap-1.5"><CircleHelp size={12} /> Hỗ trợ nhà trường</span></span>
        </footer>
      </main>

      {selectedCamera && <div className="fixed inset-0 z-40 grid place-items-center bg-black/75 p-4 backdrop-blur-sm" onClick={() => setSelectedCamera(null)} role="presentation"><section aria-labelledby="camera-dialog-title" aria-modal="true" className="w-full max-w-3xl overflow-hidden rounded-2xl border border-slate-700 bg-[#0d1522] shadow-2xl" onClick={event => event.stopPropagation()} role="dialog"><div className="flex items-center justify-between border-b border-slate-800 px-5 py-4"><div><h2 className="text-sm font-semibold" id="camera-dialog-title">{selectedCamera.name}</h2><p className="mt-1 text-[10px] text-slate-500">{selectedCamera.className} · {selectedCamera.location}</p></div><button className="rounded-lg px-3 py-1.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-white" onClick={() => setSelectedCamera(null)}>Đóng</button></div><div className={`relative grid aspect-video place-items-center bg-gradient-to-br ${selectedCamera.gradient}`}><div className="absolute inset-0 opacity-[.12] [background-image:linear-gradient(rgba(255,255,255,.3)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.3)_1px,transparent_1px)] [background-size:28px_28px]" />{selectedCamera.status === 'online' ? <span className="relative rounded-lg border border-white/10 bg-black/35 px-4 py-2 text-xs text-white/60">Khung giữ chỗ · chưa có luồng video</span> : <span className="relative text-xs text-slate-400">Camera đang ngoại tuyến trong dữ liệu demo</span>}<span className="absolute bottom-4 left-4 rounded bg-black/50 px-2 py-1 text-[10px] text-white/75">{selectedCamera.watermark}</span><span className="absolute bottom-4 right-4 rounded bg-black/50 px-2 py-1 font-mono text-[10px] text-white/75">{demoTime}</span></div></section></div>}
    </div>
  );
}
