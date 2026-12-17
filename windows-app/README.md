# KidsCam Local for Windows

Ứng dụng desktop cho một người vận hành kiểm tra camera RTSP test tại chỗ; có thêm tùy chọn thử đẩy camera qua WHIPS tới KidsCam server tự host. Đây vẫn là pilot kỹ thuật, chưa phải bản phát hành CCTV hoàn chỉnh cho trường/phụ huynh.

## Cài và dùng

Người nhận bản test chạy `KidsCam-Local-Setup-0.1.11-x64.exe`, giữ lựa chọn mặc định và mở KidsCam Local từ Desktop. Docker, WSL, PowerShell và cài .NET riêng không cần thiết. Bộ cài Windows x64 tự mang theo runtime Electron và MediaMTX. Bản 0.1.11 là pilot chưa ký Authenticode; chỉ dùng camera test không có trẻ/người khác và không coi đây là dịch vụ xem từ xa hoàn chỉnh. Tính năng WHIPS cần KidsCam server HTTPS được triển khai và cấu hình riêng.

Trong cửa sổ app:

1. Dùng camera thử nghiệm không có trẻ; trong Video/Audio chọn **Video Only**, tắt mic/audio tại camera/NVR và tạo tài khoản camera chỉ có quyền xem.
2. Nhập IPv4 nội bộ, cổng RTSP, đường dẫn stream và tài khoản vào từng ô. Ký tự `@` trong mật khẩu được ứng dụng mã hóa đúng khi tạo URL; người dùng không cần tự ghép URL.
3. Chọn **Lưu cấu hình an toàn**, sau đó **Mở camera**. Ứng dụng tự xử lý xác thực viewer trong cửa sổ xem.
4. Chọn **Dừng** khi xong. Chọn **Xóa cấu hình camera** để xóa bản đã mã hóa khỏi profile Windows.
5. Nếu cần máy tự mở gateway sau khi đăng nhập Windows, bật **Tự khởi động gateway**. Tùy chọn này mặc định tắt, lưu bằng DPAPI và chỉ áp dụng tài khoản Windows hiện tại. Nếu đã nhập WHIP, gateway sẽ tự gửi stream khi đăng nhập; sửa cấu hình camera sẽ tắt opt-in để yêu cầu xác nhận lại. Bỏ chọn trước khi giao máy cho người khác.

### Thử gửi outbound tới server KidsCam

1. Trên portal KidsCam, tạo camera, bật camera, rồi chọn **Tạo khóa gateway**. Sao chép URL WHIP và bearer token một lần. Không gửi token qua chat hoặc ảnh chụp.
2. Trong Windows app chọn **Cấu hình lại**; dán URL và token vào phần **Kết nối server trường**. Chỉ dùng phòng test trống, tắt audio ở cấu hình camera/NVR và tick xác nhận. Thông tin được lưu bằng DPAPI.
3. Chọn **Mở camera** rồi xác nhận hộp thoại gửi stream. Trước khi khởi động MediaMTX, gateway đăng nhập RTSP bằng tài khoản đã nhập và kiểm tra SDP; nếu có audio/track khác video hoặc nguồn không yêu cầu xác thực, ứng dụng dừng và không mở WHIPS. Gateway tự kéo RTSP trong LAN và mở kết nối đi ra tới media server. Không cần mở cổng inbound ở trường. Portal chỉ báo camera online sau khi server thực sự nhận stream.
4. Đăng nhập portal bằng tài khoản đã bật MFA. Admin kiểm tra WHEP sau khi cấp camera cho phụ huynh test; token gateway chỉ có phạm vi một camera, khi tạo token mới token trước bị thu hồi.

Đây là đường test không có trẻ, chưa phải gateway dịch vụ Windows. Khi MediaMTX dừng bất ngờ trong lúc ứng dụng còn mở, app tự khởi động lại theo backoff tối đa 8 lần; mỗi lần gửi remote đều xác thực lại RTSP và kiểm tra SDP video-only. Tùy chọn tự mở khi đăng nhập Windows là user-session Run entry, mặc định tắt; ứng dụng hiện cửa sổ và bắt đầu gateway sau một lựa chọn opt-in riêng. Nó không chạy khi chưa đăng nhập, không có Windows Service, enrollment tự động, kiểm tra stream end-to-end hoặc cập nhật ký số. Bộ gỡ cài đặt xóa startup entry khi gỡ, đồng thời giữ entry khi cập nhật. Gate chỉ kiểm tra SDP tại thời điểm mở/kết nối lại; không loại audio bằng transcoding hay theo dõi thay đổi cấu hình trong phiên. Vì vậy vẫn không dùng feed có trẻ/người khác; cần kiểm thử end-to-end và đánh giá độc lập trước phát hành.

Ứng dụng không gửi URL, mật khẩu, hình ảnh hoặc telemetry đến cloud. Không sao chép ảnh, log hoặc cấu hình có thông tin camera lên GitHub, AI Studio hay chat.

## Biên bảo mật pilot

- Chỉ nhận IPv4 riêng `10/8`, `172.16/12`, `192.168/16`. Hạn chế này giảm lỗi nhập sai và ngăn việc nhập host public; nó không thay thế firewall egress tại trường.
- Thông tin RTSP lưu bằng Electron `safeStorage` trên Windows và chỉ chấp nhận backend DPAPI. Secrets không trả về renderer/UI và không ghi vào log. Khi chạy, URL RTSP và mật khẩu viewer tồn tại trong bộ nhớ/environment của tiến trình gateway; quản trị viên Windows vẫn được xem là đáng tin cậy.
- MediaMTX chạy như tiến trình con theo phiên người dùng. Viewer HTTP và ICE UDP bind vào loopback trên cổng khả dụng theo phiên; app chỉ mở WebView sau khi tiến trình MediaMTX tự xác nhận đã mở đúng cả hai listener. App tự cung cấp Basic Auth trong WebView tạm. Tùy chọn WHIPS chỉ tạo kết nối đi ra từ gateway; app không mở listener LAN/WAN hay cổng inbound tại trường.
- RTSP server đầu vào, RTMP, HLS, API, metrics, pprof, SRT, playback, recording, snapshot, PTZ và AI/cloud bị tắt trong template. Codec camera cần được trình duyệt hỗ trợ.
- Nên giới hạn firewall tại gateway/switch cho phép máy pilot đi ra đúng IP/cổng RTSP camera, server HTTPS và UDP media server. Không dùng camera trường đang có trẻ hoặc credential production.
- Thoát app sẽ dừng MediaMTX. Uninstall không xóa cấu hình DPAPI của người dùng để tránh xóa dữ liệu im lặng; mở app và bấm **Xóa cấu hình camera** trước khi gỡ nếu muốn quên camera.

## Xây dựng bộ cài trên Windows

Yêu cầu Node.js 22.12+ và mạng để tải các gói npm/binary MediaMTX. Dùng `npm ci` để cài đúng lockfile. App đang dùng Electron 45.7.0; lệnh build tải MediaMTX v1.22.1 Windows x64 từ GitHub Releases và xác minh SHA-256 đã ghim trước khi đóng gói. electron-builder khóa ở 27.0.0-alpha.17 vì thử bản stable 26.18.1 trước đó cho 11 cảnh báo advisory moderate ở dependency build, còn lockfile alpha hiện tại được audit sạch. Builder vẫn là prerelease; installer chưa ký Authenticode và chưa phù hợp phát hành thương mại. Cần đánh giá lại stable builder đã vá và ký nhà phát hành rồi build lại.

```powershell
cd windows-app
npm ci
npm run dist
```

Kết quả build nằm tại `windows-app/dist/`. MediaMTX release chính thức: [v1.22.1](https://github.com/bluenviron/mediamtx/releases/tag/v1.22.1); SHA-256 Windows x64 được ghim theo asset `checksums.sha256` của release và kiểm tra trước khi đóng gói. Ứng dụng chỉ đóng gói target Windows x64 ở phiên bản này.

## Kiểm tra tự động

Để chạy cả smoke test với binary MediaMTX thật, tải binary đã ghim phiên bản và xác minh SHA-256 trước, rồi chạy test:

```powershell
npm ci
npm run fetch:mediamtx
npm test
```

Smoke suite khởi chạy MediaMTX trên loopback với HTTP auth callback cục bộ, dùng parser `mediaRequest` của KidsCam, xác nhận ticket sai bị từ chối, rồi dùng Edge tạo canvas test không âm thanh, phát WHIP và xem bằng WHEP. Test xác nhận MediaMTX gửi đúng hành động/path/reader ID cho hợp đồng parser, browser giải mã được frame và mã hóa thử một PNG cục bộ. Callback chỉ có allowlist token dùng một lần trong test; đây chưa phải KidsCam API hay cơ sở dữ liệu thật. Test không kiểm tra giao diện snapshot của portal, watermark trên file đó, camera RTSP, app gateway, ACL qua API thật, TURN/NAT hoặc kết nối Internet. GitHub Actions Windows yêu cầu Edge và chạy cùng suite.

## Trạng thái phát hành

Bộ cài thử nghiệm được tạo bởi repo chưa có chứng thư ký mã của nhà phát hành, cập nhật tự động đã ký, SBOM/attestation riêng, kiểm thử trên nhiều phiên bản Windows/camera, hay đánh giá bảo mật độc lập. Windows SmartScreen có thể cảnh báo publisher chưa xác minh. Cần ký Authenticode, xác minh chữ ký/hash phát hành, quy trình update/rollback và kiểm thử tại chỗ trước khi phân phối cho khách.

Không dùng app này để xem hình ảnh trẻ em, cấp quyền cho phụ huynh, thay thế NVR, hay đưa stream lên Internet. Trước triển khai cho trường cần hệ thống định danh/ủy quyền server-side, audit, quản lý phiên, chính sách retention, threat model và phê duyệt quyền riêng tư/pháp lý riêng.
