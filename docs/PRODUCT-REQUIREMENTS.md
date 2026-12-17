# Mục tiêu sản phẩm KidsCam

## Nhu cầu gốc

Triển khai hệ thống camera từ đầu cho trường mầm non quy mô nhỏ, khoảng 50–100 phụ huynh, vận hành đơn giản. Nhà trường quản lý tài khoản; mỗi phụ huynh chỉ được xem các camera được gán; phụ huynh xem từ xa bằng trình duyệt mà không phải tự kết nối VPN.

“Hệ thống tự dựng hoàn toàn” được hiểu là sản phẩm riêng cho trường, không phụ thuộc Home Assistant hay nền tảng CCTV bên thứ ba. Các thành phần ứng dụng, tài khoản, phân quyền, dữ liệu và media do người vận hành kiểm soát. Máy chủ có thể đặt trên VPS/dedicated server tự quản lý; nếu yêu cầu máy chủ vật lý chỉ ở trường thì cần public IP, firewall, uplink, nguồn điện dự phòng và kế hoạch sẵn sàng cao. Lựa chọn nơi đặt máy chủ chưa được chốt. Domain/DNS và chứng thư HTTPS là phần vận hành cần cấu hình. Không dùng AI Studio, Cloudflare Tunnel hoặc dịch vụ identity/media cloud làm nền tảng production mặc định.

## Luồng truy cập mong muốn

```mermaid
flowchart LR
  Cam[Camera/NVR trong LAN trường<br/>RTSP riêng tư] --> GW[Gateway trường<br/>Windows 10/11 ban đầu]
  GW -->|Kết nối outbound được xác thực<br/>kênh riêng gateway-server| Server[Máy chủ tự quản lý<br/>Web + API + DB + Media relay]
  Parent[Phụ huynh<br/>trình duyệt, không VPN] -->|HTTPS đăng nhập| Server
  Server -->|Luồng WebRTC có ticket ngắn hạn<br/>chỉ camera được phép| Parent
```

Không mở RTSP/ONVIF hoặc trang quản trị camera ra Internet. Gateway không nhận kết nối mới từ Internet. Gateway gửi luồng đã chọn qua một kênh outbound được mã hóa tới máy chủ; máy chủ kiểm tra quyền trước khi cấp phiên WebRTC ngắn hạn. Phụ huynh chỉ dùng HTTPS/WebRTC, không cài VPN.

## Phạm vi chức năng production

- Portal tiếng Việt, responsive, kiểu CCTV dark theme; trang phụ huynh chỉ hiện danh sách camera đang được phép xem, trạng thái kết nối và luồng trực tiếp.
- Quản trị viên trường mời/tạo phụ huynh, khóa/thu hồi tài khoản và gán camera theo quan hệ lớp/trẻ đã được trường xác nhận.
- Mọi API và yêu cầu tạo phiên video kiểm tra quyền ở server cho từng trường, tài khoản, camera, lịch và trạng thái hoạt động. Không dùng role hoặc ACL ở giao diện làm ranh giới bảo mật.
- Xem live camera từ xa qua WebRTC; dùng substream mặc định để giảm băng thông. Main stream chỉ bật khi người dùng được phép và mạng đủ khả năng. Video có watermark theo phiên xem để hỗ trợ truy vết; hạn chế tối đa PII hiển thị.
- Trạng thái pilot: portal WHEP thực hiển thị email tài khoản và giờ hiện tại, di chuyển ngẫu nhiên trong khung hình mỗi 10 giây. Watermark này là lớp phủ trình duyệt, không được ghi vào nguồn video và không thể ngăn quay màn hình/cắt khung; email chưa được đối chiếu với họ tên/số điện thoại phụ huynh. Danh tính watermark chính thức cần tích hợp danh sách trường và rà soát riêng tư trước pilot phụ huynh.
- Lịch xem mặc định có thể là 07:30–17:00 theo múi giờ của trường, nhưng phải cấu hình được và kiểm tra ở server. Hết giờ thì API/media gateway từ chối phiên mới và kết thúc phiên hiện hành theo chính sách.
- Snapshot có thể bật/tắt theo chính sách trường; mặc định tắt. Admin chỉ bật sau khi trường duyệt. Nếu bật, ảnh được tạo và tải ngay trên thiết bị, gắn watermark tài khoản + thời gian; server kiểm tra quyền/lịch/phiên và ghi nhận yêu cầu chụp nhưng không nhận ảnh. Ghi log không chứng minh được người dùng đã tải hay không thể chụp màn hình bằng cách khác.
- Admin có màn hình quản lý camera/stream, lớp/quan hệ, ACL phụ huynh, lịch, session đang hoạt động, access log và trạng thái gateway/media. Không cho form admin thay đổi cấu hình mạng tùy ý mà không có validation/role/audit.
- Gateway Windows chạy nền sau cài đặt, tự kết nối lại khi mất mạng và báo trạng thái rõ ràng. RTSP credential được lưu cục bộ bằng cơ chế bảo vệ của Windows, không đưa lên trình duyệt hoặc log.
- Nhật ký ghi nhận đăng nhập, cấp/thu hồi quyền, bắt đầu/kết thúc phiên xem và thao tác quản trị; không ghi URL RTSP, mật khẩu hoặc nội dung video.
- Âm thanh, ghi hình, PTZ và chia sẻ liên kết tắt mặc định; từng chức năng cần quyết định riêng về quyền, thông báo, lưu giữ và kiểm toán trước khi bật.
- Bản cài và giao diện có wizard tiếng Việt, kiểm tra mạng/camera, hướng dẫn người không chuyên và trạng thái lỗi có cách xử lý cụ thể.

## Cổng riêng tư bắt buộc trước khi dùng hình ảnh người thật

- Trường và luật sư xác định vai trò xử lý dữ liệu, mục đích, căn cứ, phạm vi người xem, nghĩa vụ thông báo/đồng ý phù hợp tuổi và cách xử lý quyền/khiếu nại. Phụ huynh tạo tài khoản không tự động đồng nghĩa được đồng ý xem mọi trẻ trong lớp.
- Trường duyệt sơ đồ/vị trí/góc quay và quyết định bằng văn bản liệu phụ huynh có thể xem các trẻ khác cùng lớp hay không. Loại trừ nhà vệ sinh, phòng thay đồ và không gian chăm sóc riêng tư; kiểm soát riêng việc ghi âm và xem của nhân viên.
- Có thông báo dễ hiểu cho phụ huynh, nhân viên và khách trong vùng quay; lưu phiên bản thông báo/chính sách và bằng chứng phê duyệt cần thiết.
- Lập danh mục mọi nơi dữ liệu đi qua hoặc được hỗ trợ: máy chủ, WebRTC/TURN, backup, log, hỗ trợ kỹ thuật, telemetry và nhà cung cấp. Luật sư xác định nghĩa vụ đánh giá tác động/chuyển dữ liệu theo tình huống; không tự giả định có một thời hạn CCTV chung hoặc quy tắc lưu trú áp dụng cho mọi trường hợp.
- Chế độ live-only không ghi hình và không tạo thumbnail/cache có thể khôi phục. Nếu về sau bật recording/snapshot, phải đặt thời hạn theo mục đích ngắn nhất có thể, tự xóa cả bản sao/exports/backups theo chính sách và thử nghiệm xóa; có luồng legal-hold cho sự cố được phê duyệt.
- Không đưa video, ảnh, RTSP URL, log khách hàng hoặc dữ liệu trẻ lên AI Studio/dịch vụ AI bên ngoài; không nhận diện khuôn mặt. Rà soát và xóa cả đường telemetry/support có thể vô tình nhận frame hoặc dữ liệu camera.
- Bảo toàn quy trình xác minh người giám hộ/custody dispute, xử lý yêu cầu thu hồi và trường hợp chuyển lớp/thôi học. Thu thập tối thiểu; không yêu cầu CCCD hàng loạt nếu chưa chứng minh cần thiết và có căn cứ được duyệt.

## Khởi tạo danh tính khi trường chưa có hệ thống tài khoản

- Không có đăng ký công khai và không cho phụ huynh tự chọn tên trẻ/lớp để lấy quyền.
- Trường xác minh người quản trị đầu tiên ngoài hệ thống; bắt buộc MFA cho mọi tài khoản được xem camera và quản trị viên. Có quy trình trường xác minh danh tính trước khi reset MFA hoặc mật khẩu.
- Quản trị viên nhập hoặc tải danh sách theo quy trình được trường phê duyệt, tạo lời mời một lần, có hạn dùng; phụ huynh xác minh kênh liên hệ rồi đặt mật khẩu.
- Tài khoản phụ huynh chỉ được gán camera sau khi trường đối chiếu quan hệ. Khi học sinh chuyển lớp/thôi học hoặc phụ huynh mất quyền, thu hồi ngay.
- Có quy trình đặt lại tài khoản không làm lộ dữ liệu trẻ; có thể khóa toàn trường và chấm dứt mọi phiên đang xem.

## Ràng buộc quy mô và vận hành

50–100 tài khoản không đồng nghĩa 50–100 luồng xem đồng thời. Cần đo bitrate substream, số phiên đồng thời cao điểm và tỷ lệ phải relay TURN trước khi chọn CPU, RAM, uplink và lưu lượng máy chủ. Ví dụ giả định 100 phiên cùng xem luồng 256 kbit/s cần xấp xỉ 25.6 Mbit/s media outbound trước overhead; 100 phiên 2 Mbit/s cần khoảng 200 Mbit/s. Dùng số đo thực tế của camera/mạng để chốt cấu hình và chi phí.

Ưu tiên bản đầu cho một trường trên một máy chủ tự quản lý; backup mã hóa, cập nhật có kiểm soát, giám sát dung lượng/băng thông và phục hồi phải được hướng dẫn. Không xem “chạy được trên máy phát triển” là sẵn sàng vận hành.

## Trạng thái repository hiện tại

- `index.html` là portal Canvas demo: vai trò, ACL, lịch, watermark, snapshot và access log đều là mô phỏng phía trình duyệt. Giữ nó làm prototype/preview; không biến nó thành bằng chứng đã có chức năng production.
- `windows-app/` là ứng dụng xem một camera RTSP tại Windows; người dùng đã báo chạy được với camera test. Nguồn hiện có chế độ WHIPS outbound thử nghiệm, nhưng chưa phải service nền/reconnect và chưa kiểm thử kết nối end-to-end với server/browser.
- `pilot-gateway/` là pilot Docker cũ; không đáp ứng quy trình cài đặt đơn giản cho khách và không phải kiến trúc production.
- Vì vậy, **yêu cầu sản phẩm gốc chưa được đáp ứng**. Cần kiểm thử và hoàn thiện control plane, gateway kết nối outbound và media relay trước khi thử phụ huynh xem thật.

## Tiêu chí chấp nhận trước pilot người lớn

1. Hai tài khoản phụ huynh thử nghiệm không thể đổi URL/API/ticket để xem camera của nhau; kiểm tra âm tính chạy tự động.
2. Khóa hoặc bỏ gán một tài khoản chặn được phiên xem mới ngay và kết thúc phiên đang hoạt động theo giới hạn đã công bố.
3. RTSP/ONVIF chỉ đi trong mạng trường; quét từ Internet không thấy camera hoặc cổng quản trị.
4. Gateway vẫn kết nối lại an toàn sau reboot/mất Internet, không cần mở inbound port ở trường; phụ huynh không cài VPN.
5. Log không chứa credential/RTSP URL; bản sao lưu được mã hóa và quy trình khôi phục đã thử.
6. Tải và chất lượng được kiểm tra ở số phiên đồng thời mục tiêu; có giới hạn phiên để tránh quá tải và chi phí ngoài dự kiến.
7. **Thử người lớn trước**: chỉ camera test/khu vực staff đã thông báo, không có trẻ, không audio/recording; hoàn tất kiểm thử kỹ thuật và quy trình vận hành.
8. Trước bất kỳ camera nào có trẻ: lưu phê duyệt của trường và luật sư về mục đích/căn cứ, thông báo/đồng ý, phạm vi lộ hình của trẻ khác, bản đồ/góc camera, lưu giữ/xóa, nơi xử lý/backup/TURN và xử lý quyền/sự cố. Đây là điều kiện phát hành riêng, không mặc định được bao phủ bởi việc phụ huynh đăng ký.

## Tham chiếu

Các văn bản cần chuyên gia pháp lý đối chiếu theo vai trò triển khai: [Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15](https://vanban.chinhphu.vn/?classid=1&docid=214590&pageid=27160), [Nghị định 356/2025/NĐ-CP](https://vanban.chinhphu.vn/?classid=1&docid=216387&pageid=27160), [Luật Trẻ em 102/2016/QH13](https://vanban.chinhphu.vn/?docid=184566&pageid=27160) và [Nghị định 56/2017/NĐ-CP](https://vanban.chinhphu.vn/?classid=1&docid=189758&pageid=27160). Dùng [OWASP ASVS 5.0](https://owasp.org/www-project-application-security-verification-standard/) để lập yêu cầu và kiểm chứng kỹ thuật, không tự tuyên bố tuân thủ pháp luật hoặc đạt chuẩn khi chưa đánh giá.
