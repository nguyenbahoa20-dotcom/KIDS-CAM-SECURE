# Phạm vi portal demo KidsCam

## Những gì bản demo thể hiện so với mục tiêu sản phẩm

Yêu cầu gốc là một hệ thống camera trường tự dựng cho 50–100 phụ huynh: trường gán camera theo tài khoản, phụ huynh xem từ xa không cần cài VPN. Bản demo chỉ minh họa giao diện/quy trình dưới đây; yêu cầu đầy đủ nằm trong [PRODUCT-REQUIREMENTS.md](PRODUCT-REQUIREMENTS.md).

| Tính năng | Trạng thái trong portal | Giới hạn cần hiểu |
|---|---|---|
| Giao diện CCTV dark theme | Có | Tải Tailwind và icon từ CDN; cần pin hoặc tự host trước khi public rộng. |
| Camera Canvas, timestamp, FPS, bitrate | Có | Hình và thông số được vẽ/tạo giả trong trình duyệt; không phải WebRTC, H.264 hay RTSP. |
| Watermark động tên/số điện thoại | Có | Dùng hồ sơ giả trong state client; chỉ là minh họa, không ngăn chụp/quay hoặc truy cập trái phép. |
| Snapshot tải xuống | Có | Xuất ảnh Canvas mô phỏng; không phải ảnh từ camera thật. |
| Khóa ngoài khung giờ 07:30–17:00 | Có | Mô phỏng phía client và có thể bị sửa; không phải kiểm soát truy cập. |
| Quản trị camera và luồng RTSP | Có giao diện | CRUD và stream URI chỉ là dữ liệu demo; không kết nối camera. |
| Gán camera theo phụ huynh | Có giao diện | ACL trong JavaScript, không có danh tính hay kiểm tra quyền ở server. |
| Access log / tải CSV | Có giao diện | Dữ liệu giả; không phải audit trail có tính chứng cứ. |
| go2rtc / MediaMTX / Cloudflare Tunnel | Có thẻ cấu hình minh họa | Nút chỉ hiển thị thông báo demo; không cấu hình hoặc khởi động dịch vụ. |

## Hai sản phẩm cần phân biệt

- **Portal SPA**: demo tương tác để trình bày luồng màn hình/quy trình quản trị. Chỉ dùng dữ liệu tổng hợp, không nhập URL RTSP, mật khẩu, địa chỉ camera hoặc thông tin phụ huynh/trẻ thật.
- **KidsCam Local cho Windows**: ứng dụng pilot riêng để xem một camera RTSP tại chỗ. Luồng thật không đi qua portal, AI Studio, Cloudflare hay Internet. Người dùng đã xác nhận app hiển thị được camera; điều đó chưa chứng minh app đủ an toàn để triển khai ở trường hoặc cho khách.
- **Dịch vụ CCTV cho trường/phụ huynh**: chưa được xây dựng. Cần backend, định danh, phân quyền phía server, cấp phiên media, vận hành, quy trình quyền riêng tư/pháp lý và kiểm thử độc lập trước khi triển khai.

## Tiêu chí public portal

Có thể public trang này **chỉ như demo UI**, với banner DEMO luôn thấy được, dữ liệu hoàn toàn giả, không có trường nhập RTSP/secret, và hosting bật HTTPS/security headers. Trước khi quảng bá rộng nên self-host/pin CDN dependencies và đặt CSP phù hợp. Không quảng bá trang là hệ thống camera đang hoạt động hoặc an toàn để xem hình trẻ em.
