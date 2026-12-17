export type Camera = {
  id: string;
  name: string;
  className: string;
  location: string;
  status: 'online' | 'offline';
  gradient: string;
  watermark: string;
};

export const demoParent = {
  name: 'Nguyễn Minh Anh',
  child: 'Nguyễn Gia Bảo',
  className: 'Lớp Mầm 1',
  school: 'Mầm non Hoa Sen',
};

export const cameras: Camera[] = [
  {
    id: 'mam-01',
    name: 'Phòng sinh hoạt',
    className: 'Lớp Mầm 1',
    location: 'Tầng 1 · Khu A',
    status: 'online',
    gradient: 'from-amber-950 via-orange-900 to-slate-950',
    watermark: 'PH: NGUYỄN MINH ANH',
  },
  {
    id: 'mam-02',
    name: 'Góc đọc sách',
    className: 'Lớp Mầm 1',
    location: 'Tầng 1 · Khu A',
    status: 'online',
    gradient: 'from-emerald-950 via-teal-900 to-slate-950',
    watermark: 'PH: NGUYỄN MINH ANH',
  },
  {
    id: 'yard-01',
    name: 'Sân chơi ngoài trời',
    className: 'Khu sinh hoạt chung',
    location: 'Sân phía Đông',
    status: 'offline',
    gradient: 'from-sky-950 via-blue-900 to-slate-950',
    watermark: 'PH: NGUYỄN MINH ANH',
  },
];

export const demoTime = '08:42:16';
