import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Viewer } from '../App';
import Watermark from '../components/Watermark';

type StreamPayload = { url: string; expiresAt: string };

export default function CameraView({ id, viewer, onBack }: { id: string; viewer: Viewer; onBack: () => void }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [url, setUrl] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    setUrl('');
    api(`/api/cameras/${encodeURIComponent(id)}/stream`)
      .then((payload: StreamPayload) => { if (active) setUrl(payload.url); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id]);

  return <main className="min-h-screen bg-slate-950 p-6 text-white">
    <button onClick={onBack} className="mb-5 rounded-lg border border-slate-600 px-4 py-2">← Quay lại</button>
    <div className="relative mx-auto grid aspect-video max-w-5xl place-items-center overflow-hidden rounded-xl border border-slate-700 bg-black text-slate-300">
      {url ? <video className="h-full w-full object-contain" src={url} autoPlay muted playsInline onError={() => setError(true)} /> : <span>{loading ? 'Đang tải luồng...' : 'Không thể tải luồng video.'}</span>}
      <Watermark email={viewer.email} />
    </div>
    {error && <p role="alert" className="mx-auto mt-3 max-w-5xl text-red-300">Không thể tải luồng video. Vui lòng thử lại.</p>}
  </main>;
}
