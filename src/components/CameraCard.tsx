import { Clock3, MapPin, Maximize2, Radio, VideoOff } from 'lucide-react';
import type { Camera } from '../mock';
import { demoTime } from '../mock';

type CameraCardProps = { camera: Camera; onOpen: (camera: Camera) => void };

export function CameraCard({ camera, onOpen }: CameraCardProps) {
  const online = camera.status === 'online';

  return (
    <article className="overflow-hidden rounded-2xl border border-slate-800 bg-[#0d1522] transition hover:border-slate-700">
      <button aria-label={`Mở ${camera.name}`} className={`group relative block aspect-video w-full overflow-hidden bg-gradient-to-br ${camera.gradient} text-left`} onClick={() => onOpen(camera)} type="button">
        <div className="absolute inset-0 opacity-20 [background-image:linear-gradient(160deg,transparent_35%,rgba(0,0,0,.7)),radial-gradient(ellipse_at_70%_75%,rgba(148,163,184,.6),transparent_40%)]" />
        <div className="absolute inset-0 opacity-[.12] [background-image:linear-gradient(rgba(255,255,255,.3)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.3)_1px,transparent_1px)] [background-size:24px_24px]" />
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(2,6,23,.5),transparent_30%,transparent_65%,rgba(2,6,23,.68))]" />

        <div className="absolute left-3 top-3 flex items-center gap-2">
          <span className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[9px] font-bold uppercase tracking-wider backdrop-blur ${online ? 'bg-emerald-950/80 text-emerald-300' : 'bg-slate-950/80 text-slate-400'}`}>
            <i className={`h-1.5 w-1.5 rounded-full ${online ? 'bg-emerald-400' : 'bg-slate-500'}`} />{online ? 'Demo · Online' : 'Demo · Offline'}
          </span>
          <span className="rounded-md bg-black/40 px-2 py-1 text-[9px] text-slate-300 backdrop-blur">CAM-{camera.id.toUpperCase()}</span>
        </div>
        <span className="absolute right-3 top-3 rounded-lg bg-black/30 p-2 text-slate-300 opacity-0 transition group-hover:opacity-100"><Maximize2 size={15} /></span>

        {!online && <div className="absolute inset-0 grid place-items-center bg-slate-950/45"><span className="grid h-12 w-12 place-items-center rounded-full border border-white/10 bg-black/30 text-slate-300"><VideoOff size={20} /></span></div>}
        {online && <div className="absolute inset-x-3 bottom-3 flex items-end justify-between gap-2 text-[9px] font-medium text-white/70"><span className="rounded bg-black/40 px-2 py-1 backdrop-blur">{camera.watermark}</span><span className="flex items-center gap-1 rounded bg-black/40 px-2 py-1 font-mono backdrop-blur"><Clock3 size={11} />{demoTime}</span></div>}
      </button>

      <div className="flex items-center justify-between gap-3 p-4">
        <div className="min-w-0"><h3 className="truncate text-sm font-semibold text-slate-100">{camera.name}</h3><p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500"><MapPin size={12} />{camera.location}</p></div>
        <span className={`flex shrink-0 items-center gap-1.5 text-[10px] ${online ? 'text-emerald-400' : 'text-slate-500'}`}><Radio size={13} />{online ? 'Sẵn sàng' : 'Mất kết nối'}</span>
      </div>
    </article>
  );
}
