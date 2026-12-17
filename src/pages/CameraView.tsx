import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Viewer } from '../App';
import Watermark from '../components/Watermark';
export default function CameraView({id,viewer,onBack}:{id:string;viewer:Viewer;onBack:()=>void}) { const [loading,setLoading]=useState(true);const [error,setError]=useState(''); useEffect(()=>{api(`/api/cameras/${encodeURIComponent(id)}/stream`).catch(e=>setError(e.message)).finally(()=>setLoading(false));},[id]);return <main className="min-h-screen bg-slate-950 p-6 text-white"><button onClick={onBack} className="mb-5 rounded-lg border border-slate-600 px-4 py-2">← Quay lại</button><div className="relative mx-auto grid aspect-video max-w-5xl place-items-center overflow-hidden rounded-xl border border-slate-700 bg-black text-slate-300">{loading?'Đang tải luồng...':'Luồng video chưa được kết nối'}<Watermark email={viewer.email}/></div>{error&&<p role="alert" className="mx-auto mt-3 max-w-5xl text-red-300">{error}</p>}</main>; }
