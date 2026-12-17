import { useEffect, useState } from 'react';
import { api } from './api';
import Login from './pages/Login';
import Cameras from './pages/Cameras';
import CameraView from './pages/CameraView';

export type Viewer = { email: string };
export default function App() {
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [loading, setLoading] = useState(true);
  const [cameraId, setCameraId] = useState<string | null>(null);
  const refresh = async () => { try { const data = await api('/api/auth/me'); setViewer(data.user ?? data); } catch { setViewer(null); } finally { setLoading(false); } };
  useEffect(() => { void refresh(); }, []);
  if (loading) return <main className="min-h-screen grid place-items-center bg-slate-950 text-white">Đang tải...</main>;
  if (!viewer) return <Login onLogin={refresh} />;
  return cameraId ? <CameraView id={cameraId} viewer={viewer} onBack={() => setCameraId(null)} /> : <Cameras onSelect={setCameraId} onLogout={() => setViewer(null)} viewer={viewer} />;
}
