# Chạy pilot Kids-Cam trên Windows

Hướng dẫn này dành cho **pilot nội bộ bằng camera test không có trẻ**. Nó chỉ mở app trên máy gateway tại `127.0.0.1`; chưa chia sẻ phụ huynh từ Internet, chưa cài Windows Service và chưa tự chạy sau khi khởi động lại máy. Không cần Docker hoặc WSL.

## Cần chuẩn bị một lần

- Windows 10/11 64-bit.
- Node.js 20+ và npm.
- PostgreSQL 14+ đã chạy, cùng một database riêng cho Kids-Cam.
- go2rtc đang chạy trên chính gateway, API chỉ lắng nghe `127.0.0.1:1984`.
- Tài khoản camera chỉ có quyền xem; tắt audio trên camera/NVR. Dùng camera test không có trẻ.

Tạo database và user riêng bằng pgAdmin hoặc công cụ PostgreSQL mà trường đang dùng. Không dùng tài khoản `postgres` của ứng dụng. Ví dụ SQL (đổi mật khẩu mạnh riêng tại máy trường):

```sql
CREATE ROLE kidscam_app LOGIN PASSWORD 'THAY_BANG_MAT_KHAU_RIENG';
CREATE DATABASE kidscam OWNER kidscam_app;
```

Tạo file `.env` ở thư mục dự án bằng cách sao chép `.env.example`. Đặt:

```powershell
Copy-Item .env.example .env
notepad .env
```

```dotenv
PORT=3001
HOST=127.0.0.1
DATABASE_URL=postgres://kidscam_app:MAT_KHAU_URL_ENCODED@127.0.0.1:5432/kidscam
SESSION_SECRET=CHUOI_NGAU_NHIEN_DAI_IT_NHAT_32_BYTE
SCHOOL_NAME=Ten truong
CAMERA_STREAM_BASE=http://127.0.0.1:1984
```

Tạo `SESSION_SECRET` ngay trên gateway bằng lệnh:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Mật khẩu PostgreSQL có ký tự đặc biệt phải URL-encode trong `DATABASE_URL`. Không dán `.env`, RTSP URL, mật khẩu camera hay token lên chat/GitHub. File `.env` và `go2rtc.yaml` đã bị loại khỏi Git.

## Đưa camera test vào go2rtc

Sao chép `docs/go2rtc.example.yaml` thành `go2rtc.yaml`; mẫu này chỉ để API lắng nghe loopback và tắt listener RTSP/WebRTC/SRTP của go2rtc. Thêm từng luồng test. Chỉ dùng tài khoản camera chỉ xem; để RTSP URL ở file cục bộ này, không đưa vào app hoặc Git. Có thể dùng biến môi trường để giữ mật khẩu ngoài YAML, theo [cách cấu hình go2rtc](https://go2rtc.org/internal/app/). Tắt audio tại camera/NVR và kiểm tra luồng không có track audio trước khi dùng. Giới hạn firewall để cổng 1984 chỉ dùng trên gateway.

Khởi chạy go2rtc từ thư mục chứa file cấu hình:

```powershell
.\go2rtc.exe -c .\go2rtc.yaml
```

Nếu ứng dụng báo **“go2rtc đã nhận camera nhưng không lưu được cấu hình”**, mở `C:\Users\<tên người dùng>\AppData\Local\KidsCamPilot\go2rtc.yaml`, sao lưu file, rồi xóa riêng dòng `streams: {}` (nếu có). Giữ nguyên các phần `api`, `rtsp`, `webrtc`, `srtp`; lưu file và khởi động lại go2rtc. Dòng `{}` dạng flow có thể khiến API không thêm được luồng động vào YAML. Không xóa `streams:` có các luồng con đang dùng.

Giao diện admin Kids-Cam nhận **tên luồng** (ví dụ `la1-cam1`), không nhận URL RTSP. Tạo tên luồng trong go2rtc trước, sau đó đăng nhập admin, tạo lớp, camera và nhập đúng tên luồng đó.

## Chuẩn bị và chạy

Mở PowerShell tại thư mục dự án:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\Setup-Pilot-Windows.ps1
```

Lệnh này cài dependency theo lockfile, khởi tạo schema, tạo một bản ghi trường nếu database chưa có, rồi build giao diện. Sau đó tạo tài khoản admin bằng mật khẩu nhập ẩn:

```powershell
$secure = Read-Host "Mật khẩu admin (tối thiểu 12 ký tự)" -AsSecureString
$env:INITIAL_PASSWORD = [Net.NetworkCredential]::new("", $secure).Password
npm run admin:create -- --role admin --email admin@truong.vn --name "Quản trị"
Remove-Item Env:INITIAL_PASSWORD
Remove-Variable secure
```

Khởi động go2rtc trước, rồi chạy:

```powershell
.\scripts\Start-Pilot-Windows.ps1
```

App mở tại `http://localhost:3001`. Dừng bằng:

```powershell
.\scripts\Stop-Pilot-Windows.ps1
```

Log ứng dụng ở `logs/server.log` và `logs/server-error.log`; không gửi log công khai nếu chưa kiểm tra thông tin nhạy cảm.

## Kiểm tra pilot

1. Đăng nhập admin, tạo lớp và camera với đúng tên luồng go2rtc.
2. Tạo hồ sơ test (không dùng thông tin trẻ thật), mời một tài khoản test và cấp quyền đúng hồ sơ.
3. Đăng nhập tài khoản phụ huynh test; xác nhận chỉ thấy camera đã cấp.
4. Thu hồi liên kết khi video đang mở; xác nhận luồng bị ngắt.
5. Dừng và chạy lại app; tài khoản test và cấu hình vẫn còn trong PostgreSQL/go2rtc.

Không cấp tài khoản phụ huynh thật và không dùng hình ảnh trẻ trong giai đoạn này. Watermark là lớp hiển thị có thể bị che/crop/quay màn hình, không ngăn ghi hình. Mời phụ huynh hiện được gửi thủ công sau khi trường xác minh danh tính; cần ghi nhận đồng ý và kiểm tra người nhận trước khi gửi.

## Trước khi chia sẻ từ xa

Chưa dùng port forwarding hoặc mở cổng RTSP/go2rtc/PostgreSQL lên Internet. Bản pilot hiện chưa có MFA quản trị, tự phục hồi mật khẩu, cài đặt service/tự khởi động, quy trình cấp phát tunnel/domain HTTPS, và kiểm thử camera trên nhiều trình duyệt/mạng. Phải hoàn thiện và kiểm tra riêng các điểm đó trước khi đưa footage có trẻ hoặc quyền phụ huynh thật vào dùng.
