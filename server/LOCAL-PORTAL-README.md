# Portal local-only trên Windows

Profile này chỉ dùng để thử **control plane** trên chính máy Windows: danh mục tên camera, tài khoản test, MFA, cấp/thu hồi quyền, lịch và audit. Nó không kết nối RTSP, không chạy MediaMTX, không phát video và không chia sẻ cho phụ huynh qua Internet.

## Bắt đầu

1. Mở Docker Desktop và chờ trạng thái **Running**.
2. Mở PowerShell tại thư mục `server` của dự án rồi chạy:

   ```powershell
   .\Start-Portal-Local.ps1
   ```

3. Portal mở tại `http://localhost:8088`. Tài khoản bootstrap và mật khẩu tạm được ghi vào `.portal-local-admin.txt` trong `server`. Đăng nhập, đổi mật khẩu, bật MFA, rồi xóa file mật khẩu tạm.
4. Tạo một bản ghi tên camera demo, tạo lời mời cho email giả lập như `parent@example.test`, mở liên kết mời trong hồ sơ trình duyệt khác trên cùng máy, kích hoạt tài khoản và bật MFA. Quay lại admin để cấp rồi thu hồi quyền test.
5. Khi xong, chạy:

   ```powershell
   .\Stop-Portal-Local.ps1
   ```

Lần sau chạy lại `Start-Portal-Local.ps1`; dữ liệu test được giữ trong volume Docker. File `.env.local` chứa secret riêng cho local và đã được Git ignore.

## Ranh giới local

- Compose chỉ publish `127.0.0.1:8088`; database và API nằm trong backend network nội bộ, không có host port. Caddy có thêm network frontend để Docker Desktop forward trang về loopback Windows. Không có MediaMTX service hoặc cổng UDP. Không sửa để bind `0.0.0.0`.
- `MEDIA_ADAPTER_ENABLED=false`. Nếu bấm xem camera, portal báo video chưa được cấu hình; điều đó là có chủ đích.
- Camera trong portal chỉ là bản ghi tên để thử quyền. Nó không kết nối với camera RTSP đang chạy trong KidsCam Local.
- Dùng email/người lớn giả lập, không dùng dữ liệu phụ huynh/trẻ thật, không nhập camera credential. Admin có thể xác nhận grant trong demo; thao tác đó không xác minh quan hệ phụ huynh–trẻ thật.
- Mật khẩu bootstrap chỉ dùng lần đầu. Sau khi đổi mật khẩu và bật MFA, hãy xóa `server/.portal-local-admin.txt`.

Muốn phụ huynh truy cập từ xa sau này cần staging trên Linux server do trường kiểm soát, DNS/HTTPS, kiểm thử media gateway→server→browser, ACL và thu hồi phiên từ mạng ngoài. Local portal này không chứng minh các phần đó.
