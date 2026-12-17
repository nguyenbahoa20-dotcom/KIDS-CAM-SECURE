# Triển khai Kids-Cam Secure cho một trường

Mỗi trường chạy một máy chủ và một cơ sở dữ liệu PostgreSQL riêng. Mỗi database chỉ được có đúng một bản ghi trong bảng `schools`; máy chủ từ chối khởi động nếu không đúng điều kiện này. Không đưa nhiều trường vào cùng database.

## 1. Chuẩn bị
- Node.js 20 trở lên, PostgreSQL 14 trở lên, go2rtc.
- Một tên miền HTTPS cho trường (ví dụ qua Cloudflare Tunnel). Không mở cổng camera ra internet.
- Đồng ý bằng văn bản của phụ huynh trước khi cho con xem camera.

## 2. Cấu hình
Sao chép `.env.example` thành `.env` trên máy chủ của trường rồi điền giá trị thật. Không commit file `.env`. Tạo `SESSION_SECRET` trên máy Windows bằng `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"`; lưu giá trị đó trong `.env` tại máy trường và không gửi qua chat.

| Biến | Ý nghĩa |
|---|---|
| `PORT` | Cổng máy chủ API (mặc định dùng 3001) |
| `DATABASE_URL` | Chuỗi kết nối PostgreSQL của trường |
| `SESSION_SECRET` | Bí mật ngẫu nhiên tối thiểu 32 byte; production từ chối giá trị ngắn hơn |
| `SCHOOL_NAME` | Tên trường hiển thị |
| `CAMERA_STREAM_BASE` | Địa chỉ nội bộ của go2rtc, ví dụ `http://127.0.0.1:1984` |
| `NODE_ENV` | Đặt `production` khi chạy thật để bật cookie `Secure` |

## 3. Tạo cơ sở dữ liệu và dữ liệu nền
Sau khi điền `.env`, tạo/cập nhật schema trước khi chạy server. Lệnh có thể chạy lại sau khi nâng cấp để áp dụng migration mới:

```powershell
npm run db:init
```

Sau đó tạo đúng một trường. Tạo lớp, hồ sơ trẻ và camera trong giao diện admin sau khi khởi động:

```sql
INSERT INTO schools (name) VALUES ('Tên trường');
```

Có thể chạy SQL trên bằng `psql` hoặc công cụ PostgreSQL đang dùng. Không thêm bản ghi trường thứ hai vào database này.

## 4. Tạo tài khoản
Mật khẩu chỉ truyền qua biến môi trường `INITIAL_PASSWORD`, không truyền qua dòng lệnh (để khỏi lưu trong lịch sử shell). Mật khẩu tối thiểu 12 ký tự.

```bash
INITIAL_PASSWORD='mat-khau-dai-tren-12-ky-tu' npm run admin:create -- --role admin --email admin@truong.vn --name "Quản trị"
```

Trên Windows PowerShell, nhập mật khẩu admin ở dấu nhắc ẩn:

```powershell
$secure = Read-Host "Mật khẩu admin (tối thiểu 12 ký tự)" -AsSecureString
$env:INITIAL_PASSWORD = [Net.NetworkCredential]::new("", $secure).Password
npm run admin:create -- --role admin --email admin@truong.vn --name "Quản trị"
Remove-Item Env:INITIAL_PASSWORD
Remove-Variable secure
```

## 5. Camera, hồ sơ trẻ và phụ huynh
- Địa chỉ RTSP và mật khẩu camera chỉ nằm trong file cấu hình của go2rtc trên máy chủ trường (xem `docs/go2rtc.example.yaml`). Không đưa vào repo hay cơ sở dữ liệu.
- Đăng nhập app bằng tài khoản admin. Tạo lớp, hồ sơ trẻ, camera và nhập tên luồng go2rtc (ví dụ `la1-cam1`) trong trang quản trị. Không dán URL RTSP hoặc mật khẩu camera vào app.
- Xác minh phụ huynh ngoài hệ thống theo hồ sơ của trường trước khi mời. Chọn trẻ được phép xem rồi tạo link kích hoạt; link chỉ hiện một lần, dùng một lần và hết hạn sau 24 giờ. Gửi qua kênh riêng đã xác minh; app không gửi email và không có đăng ký tự do.
- Thời hạn link kích hoạt (24 giờ) độc lập với thời hạn tài khoản phụ huynh. Tài khoản mới mặc định 1 năm; admin có thể chọn 90 ngày, 1 năm, 3 năm hoặc không tự hết hạn. Có thể chỉnh ngày hết hạn, hồ sơ được xem, thông tin tên; tài khoản hết hạn không đăng nhập hoặc mở luồng mới được. Luồng đang mở sẽ bị ngắt khi quyền hết hạn.
- Tài khoản bị thu hồi không thể được mời lại bằng email trùng; admin mở “Chỉnh sửa quyền”, xác minh lại phụ huynh, chọn hồ sơ/hạn quyền rồi chủ động bật “Kích hoạt lại”. Phụ huynh dùng mật khẩu cũ; nếu quên mật khẩu, chưa có quy trình đặt lại trong bản pilot.
- Để sửa camera khi đổi IP hoặc thông tin ONVIF, dùng “Sửa kết nối”, nhập lại tài khoản chỉ xem và mật khẩu camera. Nguồn mới được tạo trước; chỉ sau khi lưu thành công mới thay alias trong database và thu hồi nguồn cũ. Mật khẩu không được đọc ngược từ go2rtc hay hiện lại trên form.
- Phụ huynh mở link để tự đặt mật khẩu tối thiểu 12 ký tự. Admin có thể thu hồi tài khoản; phiên đăng nhập bị vô hiệu ngay.

## 6. Chạy
```bash
npm ci
npm run build
NODE_ENV=production npm start
```
Máy chủ production phục vụ cả giao diện đã build và API trên cùng một origin. Trên Windows PowerShell, sau khi cài PostgreSQL và điền `.env`, dùng:

```powershell
npm ci
npm run build
$env:NODE_ENV = "production"
npm start
```

Đặt sau HTTPS. Cookie phiên chỉ gửi qua HTTPS khi `NODE_ENV=production`. Không mở cổng PostgreSQL, go2rtc hoặc RTSP ra Internet.

## 7. Chạy test an toàn
Các test xóa và tạo lại dữ liệu. Chúng từ chối chạy nếu không có `KIDSCAM_TEST_DATABASE_URL`, hoặc URL không trỏ tới PostgreSQL cục bộ có tên database kết thúc bằng `_test`. Không dùng URL production.

```powershell
$env:KIDSCAM_TEST_DATABASE_URL = "postgres://postgres:mat-khau-local@127.0.0.1:5433/kidscam_test"
npm test
Remove-Item Env:KIDSCAM_TEST_DATABASE_URL
```

## 8. Kiểm tra trước khi đưa vào dùng
- Đăng nhập bằng tài khoản phụ huynh, chỉ thấy camera của lớp con.
- Đăng nhập bằng tài khoản phụ huynh khác lớp, không thấy và không xem được camera đó.
- Gọi `GET /api/admin/logs` bằng tài khoản phụ huynh phải nhận 403.
- Tắt go2rtc, thử xem camera phải báo lỗi chung, không lộ địa chỉ hay tên luồng.

## 9. Vận hành
- Sao lưu PostgreSQL hằng ngày.
- Đổi mật khẩu camera định kỳ và cập nhật trong go2rtc.
- Xóa tài khoản phụ huynh khi trẻ rời trường hoặc phụ huynh không còn quyền.
- Xem nhật ký truy cập định kỳ qua `/api/admin/logs?allowed=false`.
