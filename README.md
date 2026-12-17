# KidsCam — hệ thống tự quản lý camera trường mầm non

> **Mục tiêu sản phẩm:** trường tự quản lý camera, tài khoản và quyền xem cho khoảng 50–100 phụ huynh; phụ huynh xem từ xa qua web mà không phải cài VPN. Không công khai camera/RTSP ra Internet.

**Mục tiêu này chưa được repository hiện tại đáp ứng đầy đủ.** Trang `index.html` vẫn là demo; hồ sơ, lịch, quyền và thao tác quản trị ở đó được mô phỏng trong trình duyệt. `server/` có portal/API self-hosted sơ bộ, còn `windows-app/` có tùy chọn pilot đẩy camera test ra server qua WHIPS. API và các đường kiểm tra ACL/ticket đã có integration test chạy qua PGlite tương thích giao thức PostgreSQL; chưa chạy trên PostgreSQL 16 thật hoặc tích hợp media/gateway/browser từ mạng ngoài nên chưa dùng như dịch vụ CCTV.

Đọc [yêu cầu sản phẩm gốc](docs/PRODUCT-REQUIREMENTS.md) để biết tiêu chí cần xây, [bảng phạm vi demo](docs/DEMO-SCOPE.md) để phân biệt mô phỏng và chức năng thật, cùng [báo cáo rà soát bảo mật](docs/SECURITY-REVIEW.md).

## Ứng dụng Windows kiểm tra camera thật

Xem [hướng dẫn và giới hạn của KidsCam Local](windows-app/README.md). Bộ cài Windows kèm MediaMTX, không yêu cầu Docker Desktop hoặc WSL. Người vận hành nhập camera trên máy Windows; cấu hình được mã hóa bằng DPAPI và viewer cục bộ chỉ bind loopback. Mặc định app chỉ xem tại máy. Nếu tự cấu hình URL/token WHIPS của server và xác nhận từng lần chạy, app sẽ gửi nguyên các track nguồn tới server tự host; không bật với luồng có trẻ/người khác hoặc audio.

Đây vẫn là pilot kỹ thuật cho camera thử nghiệm không có trẻ. Bộ cài unsigned không phải bản phát hành thương mại đã chứng nhận; ứng dụng chưa có dịch vụ gateway nền/enrollment tự động, cập nhật ký số, kiểm chứng lọc track ở media plane, TURN, kiểm thử quyền/thu hồi end-to-end hoặc đánh giá bảo mật độc lập.

Xem [báo cáo rà soát bảo mật và cổng phát hành](docs/SECURITY-REVIEW.md) trước khi public hoặc đưa app tới trường. Portal chỉ có thể public như prototype có nhãn DEMO; **không public như dịch vụ CCTV và không dùng với hình ảnh/âm thanh trẻ em**.

Xem [bảng đối chiếu portal với yêu cầu SPA ban đầu](docs/DEMO-SCOPE.md) để biết tính năng nào đang mô phỏng và giới hạn của từng mục.

## Chạy giao diện demo

Yêu cầu Node.js 22.14+ và npm. Cài dependency đúng lockfile rồi chạy giao diện:

```sh
npm ci
npm run dev
```

Máy chủ phát triển chỉ bind localhost theo mặc định. Không đưa thông tin camera, mật khẩu, dữ liệu trẻ/phụ huynh hay cấu hình hệ thống thật vào các biểu mẫu demo.

## Kiến trúc cần có để đáp ứng mục tiêu

- Gateway tại trường chủ động kết nối outbound tới máy chủ tự quản lý; phụ huynh đăng nhập qua HTTPS và nhận luồng WebRTC có hạn, không cần VPN.
- Tự host control plane, database và media relay; mọi API, signaling và cấp phiên media kiểm tra quyền ở phía máy chủ theo người dùng, trường và camera.
- Giữ camera/NVR trong mạng riêng; không công khai RTSP, ONVIF hoặc trang quản trị. Cấp quyền stream có thời hạn, phạm vi hẹp và có thể thu hồi.
- Lưu secrets ở kho bí mật phía máy chủ; không đưa credential vào frontend, HTML, log, Git hay URL.
- Xác định mục đích, thông báo, phạm vi thu hình/âm thanh, thời hạn lưu/xóa, quyền trích xuất, nhật ký truy cập, quy trình sự cố và trách nhiệm bảo vệ dữ liệu trẻ em.
- Thêm kiểm thử quyền truy cập chéo trường/camera, rate limits, security headers/CSP, quét dependency, backup/restore và kiểm thử xâm nhập trước mọi triển khai.

Không thể xem các nhãn giao diện, watermark canvas hoặc lịch chạy trong trình duyệt là biện pháp bảo mật.

## Kế hoạch pilot

Xem [kiến trúc pilot và các cổng an toàn](docs/ARCHITECTURE-PILOT.md). Pilot đầu tiên chỉ dùng camera thử nghiệm không có trẻ. Tài liệu là kế hoạch kỹ thuật, chưa phải hệ thống đã triển khai hoặc chứng nhận.

`pilot-gateway/` là đường chạy Docker cũ để tham khảo/di chuyển. Ưu tiên ứng dụng Windows trong `windows-app/` cho pilot mới; không nhập lại mật khẩu camera đã được chia sẻ trong chat.
