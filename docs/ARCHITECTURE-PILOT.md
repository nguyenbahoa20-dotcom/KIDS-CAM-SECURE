# Kids-Cam Secure — kiến trúc pilot và cổng an toàn

> **Trạng thái cập nhật 15/12/2026:** `server/` có portal/API self-hosted sơ bộ, Caddy/Compose scaffold, WHEP reader và cấu hình lịch xem theo trường trong admin. Trình duyệt trao đổi ICE/TURN qua WHEP OPTIONS; admin thấy trạng thái nguồn camera nếu Control API sẵn sàng. Portal WHEP có watermark email + timestamp theo múi giờ trường, đổi vị trí mỗi 10 giây; họ tên/số điện thoại chưa được xác minh. Integration suite của API chạy đạt qua PGlite tương thích giao thức PostgreSQL, gồm grant riêng từng phụ huynh, cách ly trường, ticket WHEP, publisher token và thu hồi; đây chưa phải xác minh trên PostgreSQL 16. `windows-app/` có tùy chọn gửi camera tới server qua WHIPS khởi tạo outbound; khi MediaMTX dừng bất ngờ, app có thể thử khởi động lại tối đa 8 lần và kiểm tra lại RTSP/SDP trước mỗi lần remote retry. Installer pilot v0.1.11 vừa được build với Electron 45.7.0, chưa cài/chạy trên máy Windows sạch và chưa ký. App không phải Windows Service và không chạy khi chưa đăng nhập. MediaMTX vẫn có thể chuyển tiếp mọi track gồm audio. Đã thêm Compose overlay Coturn/TCP tùy chọn cho Linux host nhưng chưa chạy hoặc kiểm thử. Smoke test hiện chạy MediaMTX 1.22.1 với HTTP auth callback cục bộ dùng parser `mediaRequest`, từ chối ticket sai, Edge phát/nhận frame canvas tổng hợp qua WHIP/WHEP loopback và quan sát disconnect sau lệnh kick. Callback này không phải API/DB thật. Chưa kiểm thử camera RTSP qua app gateway/KidsCam server hoặc ACL/thu hồi qua media server từ mạng ngoài. Chưa sẵn sàng public như dịch vụ CCTV.

Ngày rà soát: 15/12/2026<br>
Phạm vi được thống nhất: gateway Windows 10/11 đặt tại trường, kết nối outbound; camera kiểm thử không có trẻ; trường chưa có hệ thống danh tính.

## Kết luận hiện tại

Portal web trong repo là SPA demo giao diện. Canvas tạo hình camera giả, timestamp/FPS/bitrate và watermark động; chức năng lịch, hồ sơ, quyền camera, access log và trang quản trị chỉ chạy trên state trong trình duyệt. Các thẻ go2rtc/MediaMTX và Cloudflare Tunnel là giao diện minh họa, chưa điều khiển dịch vụ thật. Portal không có đăng nhập, API phân quyền, kho dữ liệu hoặc stream camera.

Ứng dụng desktop Windows pilot một máy nằm riêng tại `windows-app/`; người dùng đã báo xem được camera test trên app và VLC. Đây là kết quả do người dùng xác nhận, chưa được kiểm thử độc lập trong checkout hiện tại. Desktop app không biến web demo thành dịch vụ CCTV và không có tài khoản phụ huynh.

Mục tiêu sản phẩm ban đầu là hệ thống **tự dựng/tự quản lý cho một trường**, khoảng 50–100 phụ huynh, phân quyền theo camera và xem từ xa không cần VPN phía phụ huynh. Gateway trường kết nối outbound tới máy chủ tự quản lý; phụ huynh xem qua HTTPS/WebRTC. Portal `index.html` vẫn là demo SPA. Server/API và luồng WHIPS mới chỉ là nền tảng thử nghiệm, chưa được kiểm chứng end-to-end; chưa đáp ứng mục tiêu dịch vụ sản phẩm. Không dùng luồng có trẻ trong giai đoạn kỹ thuật.

## Kiến trúc đề xuất

```mermaid
flowchart LR
  subgraph School[Trường: mạng camera riêng]
    Cam[Camera/NVR\nRTSP chỉ trong LAN]
    GW[Gateway Windows 10/11\nservice + RTSP secret]
    Cam -->|RTSP nội bộ| GW
  end
  subgraph Server[Máy chủ tự quản lý, IP công khai]
    RP[Reverse proxy HTTPS]
    API[Control API + xác thực]
    DB[(PostgreSQL\ntài khoản + quyền + audit metadata)]
    MTX[Media relay WebRTC]
    TURN[TURN relay tự host]
    RP --> API
    API --> DB
  end
  GW -->|Gateway-only tunnel khởi tạo outbound| MTX
  Parent[Phụ huynh\ntrình duyệt, không VPN] -->|HTTPS đăng nhập| RP
  Parent -->|WebRTC ticket ngắn hạn\nDTLS-SRTP| MTX
  Parent -->|ICE relay khi cần| TURN
```

- **Tự host**: ứng dụng web/API, PostgreSQL, media relay và TURN chạy trên hạ tầng do trường/người vận hành quản lý. Cần domain, HTTPS, backup ngoài máy, cập nhật và giám sát. DNS/nhà đăng ký tên miền hoặc CA cấp chứng thư có thể là dịch vụ ngoài; không gửi video/RTSP credential qua AI Studio hoặc Cloudflare Tunnel.
- **Gateway**: Windows 10/11 tại trường chạy agent/service riêng; kết nối khởi tạo outbound và tự phục hồi. Có thể dùng tunnel gateway-only được tự quản lý (ví dụ WireGuard giữa gateway và máy chủ); phụ huynh không tham gia tunnel/VPN. Nếu mạng trường chặn UDP hoặc yêu cầu proxy, phải kiểm tra trước và thiết kế fallback an toàn. Không port-forward RTSP/ONVIF.
- **Control plane**: xác minh danh tính và quyền theo trường, tài khoản, lớp/trẻ, camera, lịch và trạng thái. PostgreSQL chỉ giữ metadata/phân quyền/audit; không lưu video mặc định. Không tin role, schoolId hoặc camera ID do trình duyệt tự khai.
- **Media plane**: media relay/WebRTC và TURN tự host; phiên ngắn hạn theo đúng user-camera, có giới hạn người xem đồng thời và thu hồi. Gateway không phát URL RTSP cho trình duyệt. Dùng substream mặc định. TURN là relay media có thể tiêu thụ nhiều băng thông; đo tải trước khi chốt máy chủ/chi phí.
- **Cưỡng chế ở media relay**: tên path/stream không phải bí mật. Viewer token phải ngắn hạn, scoped theo camera/user/session, chống replay và được chính media relay hoặc auth hook kiểm tra; publisher của gateway có danh tính riêng. Thu hồi quyền phải đóng peer đang xem, không chỉ chặn lần cấp token tiếp theo. Đặt SLO thu hồi ban đầu (đề xuất tối đa 10 giây) rồi kiểm thử.
- **Mạng và dung lượng**: chỉ public HTTPS và các cổng media/TURN đã cấu hình; PostgreSQL, giao diện quản trị hệ thống, API quản lý MediaMTX và ingest camera không mở công khai. WireGuard gateway-only là phương án tunnel đơn giản nếu UDP outbound được phép; phải kiểm tra mạng trường và phương án fallback trước lắp đặt. Test cả Wi-Fi gia đình/di động, TURN/TLS fallback, NAT timeout và mạng doanh nghiệp.
- **Quy mô**: 50–100 tài khoản không bằng 50–100 phiên đồng thời. Tính băng thông theo bitrate × peak viewers; ví dụ 100 × 256 kbit/s ≈25.6 Mbit/s outbound thuần trước overhead, 100 × 2 Mbit/s ≈200 Mbit/s. Thực đo số camera, substream, mức TURN relay và headroom trước khi chọn VPS/uplink.
- **Danh tính**: đăng ký phụ huynh theo lời mời; MFA bắt buộc cho mọi tài khoản có thể xem camera hoặc quản trị. Trường xác minh admin đầu tiên và gán camera sau khi đối chiếu hồ sơ. Admin chỉ đặt lại MFA cho phụ huynh sau khi xác minh danh tính qua kênh của trường; cần bổ sung quy trình khôi phục mật khẩu. Không thu CCCD nếu không có căn cứ và nhu cầu đã được duyệt.
- **Pilot**: test pattern hoặc camera không có trẻ; audio, recording, PTZ và phân phối snapshot tắt ban đầu. Không kết nối phụ huynh thật cho tới khi kiểm thử quyền, đường truyền, thu hồi phiên và quy trình riêng tư hoàn tất.

## Các giai đoạn và tiêu chí qua cổng

### 0. Làm sạch demo — thay đổi đang có trong checkout

- Xóa dữ liệu mẫu nhạy cảm giống thật, RTSP/password, ID tunnel/IP có vẻ thật; gắn banner prototype; mặc định Vite localhost; escaping dữ liệu HTML/CSV.
- Chỉ dùng preview cũ như tài liệu tham khảo nội bộ; không chia sẻ link staging.
- Portal hiện giữ dữ liệu giả và nhãn DEMO; không nhập camera hoặc thông tin trường thật. Root portal có `package-lock.json`; CI chạy `npm ci`, lint, build và dependency audit. Cần xác nhận kết quả workflow trên GitHub sau khi push; tài nguyên CDN của bản demo vẫn cần pin/tự host nếu public rộng.

### Ứng dụng Windows local pilot

- `windows-app/` tạo bộ cài Windows x64, mang theo MediaMTX v1.22.1 đã kiểm tra checksum; không yêu cầu Docker/WSL. Cấu hình camera lưu mã hóa bằng Windows DPAPI; MediaMTX chỉ bind loopback; auth viewer được cấp trong phiên WebView nội bộ. Khi tiến trình MediaMTX crash ngoài ý muốn, app thử restart có backoff tối đa 8 lần và re-probe nguồn trước remote retry. Đã thêm opt-in user-session Run entry để tự mở sau đăng nhập; installer v0.1.11 đã build nhưng chưa cài/chạy trên Windows thật. Thay đổi không chạy trước đăng nhập và chưa phải Windows Service.
- Người dùng báo đã xem được camera test trên app và xác nhận cùng luồng phát được trong VLC. Đây không phải kiểm thử độc lập, kiểm thử trên máy sạch hay bằng chứng sẵn sàng phát hành.
- Bộ cài hiện chưa ký Authenticode; chưa kiểm thử độc lập, không có auto-update có chữ ký, multi-user, cloud/backend, phụ huynh hoặc service gateway. TURN overlay phía server chưa được tích hợp/kiểm thử cùng gateway. Không phát hành cho khách/trường và không dùng với hình ảnh trẻ em.

### Pilot camera Docker cũ — không dùng để cài mới

- `pilot-gateway/` dùng MediaMTX ghim phiên bản để kéo một camera RTSP riêng tư và hiển thị WebRTC trên chính máy gateway qua loopback.
- RTSP URL được nhập ẩn tại PowerShell, không nằm trong frontend/AI Studio/Git; viewer có mật khẩu riêng, chỉ quyền đọc một path và tối đa một phiên.
- Gateway tắt RTSP server, HLS, API, metrics, playback và recording; không có tunnel/cloud access.
- Đây là kiểm tra codec/kết nối tại chỗ, không phải app multi-user cho khách. Docker host vẫn là trust boundary, firewall egress cần giới hạn tại trường. Tài khoản camera thử nghiệm có thể xuất hiện trong process environment/log; không dùng credential production.
- Đường chạy Docker còn giữ để tham khảo/di chuyển; không dùng credential đã từng chia sẻ trong chat.

### 1. Pilot kỹ thuật không có trẻ — control-plane foundation đã bắt đầu

- `server/` hiện có API Express 5, schema PostgreSQL, bootstrap admin một lần, mời-only account acceptance, đăng nhập/session cookie, TOTP MFA bắt buộc trước khi dùng camera hoặc chức năng admin, danh sách camera có lọc grant tại server, mời/thu hồi user, tạo/revoke grant admin, bật/tắt camera, lịch xem theo trường, trạng thái nguồn media và audit metadata. MFA enrollment yêu cầu mật khẩu lại và thu hồi session trước đó; admin có thể reset MFA phụ huynh sau khi xác minh danh tính. Mật khẩu dùng scrypt; seed MFA được mã hóa AES-GCM; session/invite lưu digest. Có Docker Compose scaffold với DB không publish port và API chỉ publish loopback host.
- API cố ý bind loopback để đặt sau TLS reverse proxy. Route tạo phiên xem từ chối với 503 cho tới khi media adapter thực sự được cấu hình; không có RTSP URL hoặc credential trong schema control-plane.
- Đây mới là nền móng mã nguồn, chưa phải pilot trường đã kiểm định: server có portal/API, Caddy/Compose scaffold và overlay TURN/TCP tùy chọn; Windows app có forward WHIPS tương tác cho một camera. Chưa có service gateway tự phục hồi, kiểm thử API với PostgreSQL, TURN, ACL/revocation end-to-end, backup/restore drill hoặc triển khai HTTPS thực tế. Đã thêm GitHub Actions CI nhưng workflow chưa chạy trên GitHub. Token invite vẫn cần trường gửi thủ công qua kênh đã xác minh.
- Server npm test hiện đạt 16 bài, bỏ qua 1 bài PostgreSQL do môi trường không có DB; lint và build portal đạt. HTTP cho URL media chỉ được phép trong `NODE_ENV=test` và chỉ tới loopback; cấu hình khác vẫn bắt buộc HTTPS. Sau một lần chạy cũ 12/13 với smoke WHIP/WHEP trả 401, lần chạy riêng và hai lần chạy toàn suite ngày 17/12/2026 đều đạt 13/13; lỗi cũ chưa tái hiện, hiện xem là lỗi gián đoạn chưa rõ nguyên nhân. Callback đó không chạy API/DB KidsCam. Installer pilot 0.1.11 đã build nhưng chưa cài trên máy Windows sạch. CI đã được cấu hình để tải binary MediaMTX bằng SHA-256 đã ghim trước khi chạy test, nhưng chưa có run xác nhận trên GitHub. Chưa có kiểm thử PostgreSQL 16–KidsCam API–gateway RTSP–browser end-to-end hoặc TURN từ mạng ngoài.
- Tiếp theo: chạy server trên môi trường test có TLS, xác thực gateway/browser thật, khóa audio ở media plane, kiểm thử ACL/thu hồi và kiểm thử TURN/TCP từ mạng ngoài; sau đó mới xây service gateway tự phục hồi và hoàn tất kiểm định.
- Gateway outbound-only; RTSP secret cục bộ; allowlist camera test; health/status chỉ metadata và không lộ địa chỉ/credential.
- Auth mời-only, MFA mọi người xem camera và admin, tenant/camera authorization server-side, audit metadata, rate limits, session revoke.
- Media qua WebRTC edge và TURN; không phát RTSP/HLS URL cho trình duyệt. Chưa bật recording/audio/snapshot/PTZ.
- Kiểm thử âm: không thể truy cập chéo tenant/camera, đổi role ở client, replay ticket, SSRF bằng RTSP URL, đọc log thấy secret, hoặc mở thẳng cổng camera.
- Cổng hoàn tất: kiểm thử trên mạng test riêng, threat model được review, dependency/SAST/secret scan và kiểm thử bảo mật chạy thành công; xác nhận khôi phục/thu hồi cert và phiên.

### 2. Thử nghiệm tại trường với người lớn, có thông báo

- Chỉ khu vực staff/camera test không có trẻ; trường phê duyệt vị trí/góc quay, thông báo nhân viên/khách, danh tính người xem, vendor/địa điểm dữ liệu, chính sách live-only và quy trình sự cố.
- Chỉ mở một camera đã duyệt, thời gian ngắn, không ghi hình; danh sách người xem được phê duyệt; có nút thu hồi toàn bộ.
- Thu kết quả đánh giá quyền riêng tư và kiểm tra bảo mật độc lập trước khi mở rộng.

### 3. Chỉ xem xét luồng có trẻ sau khi cổng privacy/legal được ký duyệt

- Trường và luật sư chốt vai trò xử lý dữ liệu, căn cứ, thông báo/đồng ý theo độ tuổi và đại diện, người nhận stream, khiếu nại/quyền chủ thể. Việc phụ huynh đăng ký tài khoản không tự động cho phép xem mọi trẻ trong lớp.
- Duyệt bản đồ camera/góc quay, có loại trừ vùng riêng tư, chính sách đối với staff/visitor và quyết định riêng về chia sẻ camera lớp.
- Đánh giá nơi xử lý/backup/support/TURN và chuyển dữ liệu xuyên biên giới nếu áp dụng; duyệt vendor và telemetry. Không giả định một thời hạn CCTV chung cho tất cả trường.
- Live-only phải không lưu frame/thumbnail/cache khôi phục được. Nếu bật recording/snapshot sau này, phải có TTL theo mục đích, xóa có kiểm chứng trên bản sao, legal hold và quyền xuất được kiểm toán.
- Chỉ mở camera sau khi trường lưu phê duyệt, thông báo, căn cứ/đồng ý, retention, xử lý yêu cầu và quy trình sự cố. Không thể ngăn quay màn hình tuyệt đối; watermark chỉ hỗ trợ truy vết.

## Lựa chọn đăng nhập ban đầu

Đề xuất **dịch vụ tài khoản do KidsCam tự quản lý trên máy chủ**, không yêu cầu trường đã có IdP. Đăng ký mời-only; mật khẩu được băm bằng thuật toán password hashing chuẩn; MFA bắt buộc cho mọi người xem camera và admin; phụ huynh xác minh kênh liên hệ theo quy trình trường. Mời bằng token một lần, thời hạn ngắn, lưu trữ dạng hash và có thể thu hồi. Không cho phụ huynh tự chọn trẻ/lớp/camera. Trường xác minh admin đầu tiên ngoài hệ thống; admin mời phụ huynh sau khi đối chiếu hồ sơ. Cần có thu hồi phiên, khóa tài khoản, khôi phục MFA/mật khẩu an toàn và nhật ký quản trị.

## Chuẩn và pháp lý cần đối chiếu

- Dùng OWASP ASVS 5.0.0 làm baseline yêu cầu ứng dụng; đánh giá theo mức rủi ro và kiểm chứng, không tuyên bố “đạt chuẩn” chỉ vì checklist.
- Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 và Nghị định 356/2025/NĐ-CP có hiệu lực từ 01/01/2026. Luật Trẻ em 102/2016/QH13 và Nghị định 56/2017/NĐ-CP bảo vệ thông tin riêng tư của trẻ. Luật An ninh mạng 116/2025/QH15 có hiệu lực 01/07/2026; áp dụng cụ thể tùy dịch vụ/vai trò và cần luật sư đối chiếu.
- Không suy ra một thời hạn lưu CCTV chung áp dụng cho mọi trường. Trường và luật sư cần xác định thời hạn/căn cứ cụ thể, nghĩa vụ hồ sơ, thông báo và chuyển dữ liệu theo trường hợp.

## Nguồn tham chiếu

- [OWASP ASVS 5.0](https://owasp.org/www-project-application-security-verification-standard/) — baseline xác minh authentication, session, authorization, WebRTC, logging và bảo vệ dữ liệu.
- [Luật 91/2025/QH15](https://vanban.chinhphu.vn/?docid=214590&pageid=27160), [Nghị định 356/2025/NĐ-CP](https://vanban.chinhphu.vn/?classid=1&docid=216387&pageid=27160), [Luật Trẻ em 102/2016/QH13](https://vanban.chinhphu.vn/?docid=184566&pageid=27160), [Nghị định 56/2017/NĐ-CP](https://vanban.chinhphu.vn/?classid=1&docid=189758&pageid=27160), [Luật An ninh mạng 116/2025/QH15](https://vanban.chinhphu.vn/?classid=1&docid=216499&orggroupid=1&pageid=27160).

Tài liệu này là định hướng kỹ thuật ban đầu, không phải chứng nhận an toàn hoặc ý kiến pháp lý. Không có hệ thống nào “hoàn hảo”; go-live phụ thuộc vào kiểm thử, cấu hình, vận hành và phê duyệt của trường.
