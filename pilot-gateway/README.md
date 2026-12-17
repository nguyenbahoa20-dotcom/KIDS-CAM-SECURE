# Pilot gateway RTSP cục bộ — chỉ dùng với camera test

Thư mục này tạo đường chạy camera RTSP thật trên cùng máy Windows có Docker Desktop và đang ở mạng camera. MediaMTX kéo RTSP bên trong gateway; trang WebRTC bind vào `127.0.0.1`, yêu cầu mật khẩu viewer riêng và chỉ cho phép một người xem. Trình duyệt không nhận URL RTSP hoặc mật khẩu camera.

Đây là pilot kỹ thuật một người vận hành, **không phải** phiên bản cho khách/phụ huynh và không thay thế login/ACL theo trường. Chỉ dùng camera test không có trẻ; tắt mic/audio trực tiếp trên camera/NVR trước khi chạy. Không bật recording, PTZ, snapshots hoặc chia sẻ mạng. Không mở port router, không dùng tunnel công khai, không đưa `.env`, URL, log hoặc ảnh chụp vào GitHub/AI Studio/chat.

## Chuẩn bị

1. Cài [Docker Desktop](https://www.docker.com/products/docker-desktop/) từ nguồn chính thức và khởi động Docker.
2. Đặt máy này trong mạng thử nghiệm. Dùng một tài khoản camera riêng chỉ có quyền xem. Cấu hình firewall của gateway/switch để giới hạn egress tới đúng IP và cổng RTSP của camera; không cho gateway truy cập toàn bộ thiết bị trường.
3. Mở PowerShell ở thư mục repo và chạy:

   ```powershell
   .\pilot-gateway\Setup-Windows.ps1
   ```

4. Nhập URL RTSP khi được hỏi; nội dung được ẩn, không gửi cho AI Studio/chat. Script chỉ nhận IPv4 riêng tư, ghi `.env` cục bộ với ACL chỉ tài khoản Windows hiện tại và không ghi đè cấu hình đã có. URL nên dùng tài khoản camera view-only; URL-encode ký tự đặc biệt trong user/password. Tạo mật khẩu viewer riêng tối thiểu 24 ký tự.
5. Script khởi động gateway và mở `http://127.0.0.1:8889/testcamera/`. Khi được hỏi HTTP Basic Auth, tên đăng nhập là `pilot-viewer`; nhập mật khẩu viewer vừa tạo. Trang chỉ chạy trên chính máy gateway.
6. Dừng khi xong:

   ```powershell
   .\pilot-gateway\Stop-Windows.ps1
   ```

`.env` được giữ cục bộ để lần chạy sau dùng lại. Không đồng bộ file này lên cloud. Khi kết thúc pilot, dừng container, xóa `.env` bằng File Explorer/Windows và đổi mật khẩu camera dùng cho thử nghiệm.

## Giới hạn và xử lý lỗi

- Máy gateway phải tự kết nối được tới camera qua LAN. Script từ chối hostname và IP public; nếu thiết bị chỉ hỗ trợ DNS, không bỏ qua kiểm tra bằng cách dùng URL Internet.
- MediaMTX kéo stream khi viewer kết nối, giới hạn một viewer, tắt RTSP server/HLS/API/metrics/playback/recording và chỉ bind web/ICE tại loopback. WebRTC ở chế độ này chỉ dùng trình duyệt trên cùng máy.
- Nếu trang mở nhưng không có hình, kiểm tra URL/path/substream và codec camera. Trình duyệt không hỗ trợ mọi codec; H.265 có thể cần bước chuyển mã riêng.
- Docker admin có thể đọc file `.env` và biến môi trường container; log dịch vụ cũng có thể chứa chi tiết kết nối tùy lỗi. Không chia sẻ log/config/support bundle. Chỉ dùng camera thử nghiệm với mật khẩu riêng, trên máy gateway do bạn kiểm soát. Đây chưa phải nơi lưu secret cấp production.
- Không thể báo kết quả kết nối camera thật cho tới khi bạn chạy script với camera trong mạng của bạn; tôi không có thông tin RTSP và không đưa yêu cầu này ra Internet.

Thiết kế dựa trên tài liệu chính thức [cấu hình MediaMTX](https://mediamtx.org/docs/references/configuration-file), [xác thực](https://mediamtx.org/docs/features/authentication) và [xem WebRTC trong trình duyệt](https://mediamtx.org/docs/read/web-browsers). Xác minh firewall và tương thích codec vẫn cần làm tại chỗ.
