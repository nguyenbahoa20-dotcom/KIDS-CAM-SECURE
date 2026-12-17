import { useEffect, useState } from 'react';
import { api } from './api';
import Login from './pages/Login';
import Cameras from './pages/Cameras';
import CameraView from './pages/CameraView';
import AdminDashboard from './pages/AdminDashboard';
import InviteAccept from './pages/InviteAccept';

export type Viewer = { id: number; email: string; role: 'admin' | 'parent'; name?: string };
export default function App() {
  const [inviteToken, setInviteToken] = useState(() => {
    const token = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('invite');
    if (token) window.history.replaceState(null, '', window.location.pathname + window.location.search);
    return token;
  });
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [loading, setLoading] = useState(() => !inviteToken);
  const [cameraId, setCameraId] = useState<string | null>(null);
  const refresh = async () => { try { const data = await api('/api/auth/me'); setViewer(data.user ?? data); } catch { setViewer(null); } finally { setLoading(false); } };
  useEffect(() => { if (!inviteToken) void refresh(); }, [inviteToken]);
  if (inviteToken) return <InviteAccept token={inviteToken} onComplete={() => { setInviteToken(null); setLoading(false); }} />;
  if (loading) return <main className="min-h-screen grid place-items-center bg-slate-950 text-white">Đang tải...</main>;
  if (!viewer) return <Login onLogin={refresh} />;
  if (viewer.role === 'admin') return <AdminDashboard viewer={viewer} onLogout={() => setViewer(null)} />;
  return cameraId ? <CameraView id={cameraId} viewer={viewer} onBack={() => setCameraId(null)} /> : <Cameras onSelect={setCameraId} onLogout={() => setViewer(null)} viewer={viewer} />;
}
