import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Viewer } from '../App';
type Camera = { id: string | number; name?: string; label?: string };
export default function Cameras({ onSelect, onLogout, viewer }: { onSelect: (id:string)=>void; onLogout:()=>void; viewer:Viewer }) {
 const [items,setItems]=useState<Camera[]>([]); const [loading,setLoading]=useState(true); const [error,setError]=useState('');
 useEffect(()=>{ api('/api/cameras').then(data=>setItems(Array.isArray(data)?data:data.cameras??[])).catch(e=>setError(e.message)).finally(()=>setLoading(false)); },[]);
 async function logout(){ try{await api('/api/auth/logout',{method:'POST'});}finally{onLogout();} }
 return <main className="min-h-screen bg-slate-950 p-6 text-white"><header className="mx-auto flex max-w-5xl items-center justify-between"><div><h1 className="text-2xl font-semibold">Camera của con</h1><p className="text-slate-400">{viewer.email}</p></div><button onClick={logout} className="rounded-lg border border-slate-600 px-4 py-2">Đăng xuất</button></header><section className="mx-auto mt-8 grid max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-3">{loading?<p>Đang tải danh sách camera...</p>:error?<p role="alert">{error}</p>:items.length===0?<p>Chưa có camera nào được cấp quyền cho con của bạn</p>:items.map(camera=><button key={camera.id} onClick={()=>onSelect(String(camera.id))} className="rounded-xl border border-slate-700 bg-slate-900 p-6 text-left">{camera.name||camera.label||'Camera'}</button>)}</section></main>;
}
