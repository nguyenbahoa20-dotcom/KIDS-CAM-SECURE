# KidsCam — rà soát bảo mật và mức sẵn sàng phát hành

> **Cập nhật trạng thái 15/12/2026:** đã thêm khung portal/API self-hosted, compose HTTPS và MediaMTX auth callback; buộc đổi mật khẩu admin bootstrap lần đầu; MFA bắt buộc cho mọi tài khoản trước khi xem camera, enrollment yêu cầu xác nhận lại mật khẩu, giới hạn thử sai và thu hồi phiên cũ; parent session được gia hạn mỗi 4 phút và server kiểm tra lại quyền/lịch. Lịch và múi giờ được admin cấu hình trong portal, lưu trong PostgreSQL và đã qua integration test API trên PGlite tương thích giao thức PostgreSQL; cần xác minh lại trên PostgreSQL 16. Admin có thể reset MFA và cấp reset mật khẩu cho phụ huynh sau khi nhân viên xác nhận danh tính; các luồng này có integration scenario trên PGlite nhưng chưa được xác minh PostgreSQL 16. Reader ID không được đổi liên kết giữa phiên. Camera ACL yêu cầu admin ghi nhận đã đối chiếu danh sách chính thức; migration thu hồi quyền cũ chưa xác minh. MediaMTX 1.22.1 chạy dưới callback auth riêng tư; WHEP offer qua API chỉ nhận một media section video và browser lấy ICE/TURN Link từ WHEP OPTIONS. Portal có overlay watermark email tài khoản + thời gian, đổi vị trí ngẫu nhiên mỗi 10 giây; chưa có tên/số điện thoại đã xác minh và watermark không được đóng vào video. Admin camera list truy vấn trạng thái từ Control API riêng tư, nhưng chưa được integration test với MediaMTX thật. Windows app 0.1.11 chạy RTSP preflight bằng Digest/Basic, từ chối SDP có audio/non-video trước khi khởi động outbound và chờ MediaMTX thoát khi đóng app; có opt-in auto-start theo phiên đăng nhập. Bộ cài 0.1.11 vừa được build làm pilot chưa ký, chưa được cài/chạy kiểm thử trên Windows thật. Gate chỉ kiểm tra lúc mở phiên; không filter/transcode hoặc giám sát thay đổi nguồn. Coturn/TCP overlay chưa chạy. Smoke suite hiện chạy MediaMTX 1.22.1 thật qua callback HTTP test-only dùng parser `mediaRequest`, từ chối ticket sai, xác nhận Edge giải mã frame WHIP/WHEP và quan sát viewer bị ngắt khi gọi MediaMTX Control API kick. Đây chưa phải KidsCam API/DB, thu hồi từ ACL thật hay truy cập mạng ngoài. Chưa xác minh tích hợp PostgreSQL 16/luồng video/gateway/browser từ mạng ngoài. Kết luận **NO-GO** cho CCTV public hoặc camera có trẻ: còn thiếu nguồn video-only bền vững, kiểm thử ACL/thu hồi từ mạng ngoài, Windows Service, đánh giá độc lập, kiểm thử TURN và tải.

Ngày rà soát: 15/12/2026
Phạm vi: web demo trong repo, ứng dụng Windows `windows-app/`, gateway Docker cũ `pilot-gateway/`, hướng dẫn và cấu hình trong checkout.

## Quyết định phát hành

| Cách sử dụng | Quyết định | Điều kiện |
|---|---|---|
| Công khai repo/trang như **demo giao diện** | Có điều kiện | Giữ banner demo, chỉ dùng dữ liệu giả, không nhập URL camera/dữ liệu trường thật; cấu hình header bảo mật ở hosting và giảm phụ thuộc CDN trước khi quảng bá rộng. |
| KidsCam Local với **camera thử nghiệm tại chỗ** | Có điều kiện | Máy Windows do một người vận hành tin cậy kiểm soát, mạng camera riêng, tài khoản view-only riêng, camera không có trẻ; tắt audio và giới hạn firewall. Người dùng đã báo xem được hình bằng VLC và app, nhưng đây là kết quả trên máy người dùng, không phải kiểm định độc lập. |
| Công khai hệ thống CCTV cho trường/phụ huynh qua Internet | **NO-GO** | Đã có backend/ACL scaffold và loopback WHIP→MediaMTX→WHEP video smoke với Edge; overlay TURN/TCP chưa chạy. Chưa có kiểm thử PostgreSQL 16, RTSP→Windows gateway→KidsCam API→browser end-to-end, TLS/ICE từ mạng ngoài, video-only bền vững, roster phụ huynh-trẻ-lớp, đo tải, ký bản phát hành và rà soát độc lập. |
| Dùng với hình ảnh/âm thanh trẻ em hoặc phát hành thương mại | **NO-GO** | Cần hoàn thiện kiến trúc, quyền riêng tư/pháp lý, ký phát hành, kiểm thử và duyệt độc lập trước. |

> Mã nguồn hiện tại không chứng minh an toàn cho production. Đây là rà soát tĩnh có giới hạn, không phải chứng nhận, kiểm thử xâm nhập hay ý kiến pháp lý.

> **Hardening local ngày 15/12/2026, chưa phát hành:** đổi mật khẩu yêu cầu mật khẩu hiện tại và TOTP mới nếu tài khoản đã bật MFA, sau đó thu hồi phiên đăng nhập/media; đăng nhập bị giới hạn theo IP và định danh tài khoản bằng HMAC; API portal chỉ tạo lời mời phụ huynh, không tự cấp admin; Windows gateway tiếp tục drain stdout/stderr của MediaMTX suốt vòng đời tiến trình. Kết quả xác minh nguồn hiện tại: server npm test 16 passed/1 PostgreSQL test skipped do DB không sẵn có; lần chạy Windows cũ 12/13 từng có smoke WHIP/WHEP trả 401; lần chạy riêng và hai lần chạy toàn suite ngày 17/12/2026 đều đạt 13/13, lỗi cũ chưa tái hiện; portal lint/build đạt. Smoke loopback dùng callback HTTP test-only dựa trên parser `mediaRequest`, từ chối ticket sai và quan sát viewer disconnect sau lệnh kick MediaMTX; nó chưa chạy KidsCam API/DB. HTTP media URL chỉ được cho phép trong `NODE_ENV=test` và chỉ trên loopback; môi trường khác yêu cầu HTTPS. Bộ cài Windows 0.1.11 đã build và có SHA-256, nhưng chưa được cài/chạy trên máy Windows sạch. Đây không phải kết quả PostgreSQL 16, Compose runtime, cài Windows installer hay mạng ngoài; các cổng NO-GO bên dưới vẫn giữ nguyên.

Lượt rà soát phụ auth/ACL bổ sung: portal không còn mời admin, nhưng chưa có luồng cấp admin thứ hai hoặc khôi phục admin theo dual-control. Endpoint cấp grant/reset mật khẩu/reset MFA vẫn nhận boolean xác nhận từ cùng quản trị viên; audit ghi người/thời gian nhưng không đối chiếu độc lập roster hay danh tính. Đây là lời cam kết vận hành, không phải xác minh quan hệ phụ huynh–trẻ. Không cấp quyền xem camera có trẻ cho đến khi roster hoặc quy trình hai người được xây dựng và kiểm thử.

## Phát hiện ưu tiên

### P0 — Web demo không phải hệ thống CCTV

- `index.html` chạy toàn bộ vai trò, hồ sơ giả, quyền camera, giờ xem, phiên xem và nhật ký trong trình duyệt. Chuyển vai trò/quyền chỉ đổi state phía client; khách có thể sửa state/mã. Không có đăng nhập, API, database hay camera thật. Các điểm chính: banner và role switch quanh dòng 113–1205; lọc quyền quanh dòng 1270–1311.
- Mọi quyền phụ huynh/quản trị, giới hạn giờ và watermark trong demo đều không bảo vệ tài nguyên. Nếu thêm media URL vào trang này, người dùng có thể lấy URL hoặc bỏ qua logic client.
- Không đưa dữ liệu phụ huynh/trẻ, camera, credential, log hoặc URL media thật vào trang, `INITIAL_STATE`, GitHub, AI Studio hay mã frontend.

### P1 — Quan hệ phụ huynh/trẻ và tích hợp server chưa được xác minh

- `server/` hiện có lời mời mời-only, camera ACL server-side, MFA mọi tài khoản, ticket xem ngắn hạn, lịch, audit metadata và API thu hồi. Admin phải xác nhận đã đối chiếu danh sách chính thức trước khi cấp từng camera; hệ thống lưu người/thời điểm xác nhận và khóa quyền cũ chưa xác minh. Luồng reset mật khẩu admin cấp token một lần (chỉ lưu hash, hết hạn 30 phút), thu hồi phiên cũ và giữ MFA; bước xác minh danh tính là attestation của nhân viên, chưa tích hợp roster phụ huynh-trẻ-lớp và chưa qua kiểm thử DB tích hợp.
- Integration API bao phủ invite phụ huynh một lần, gate MFA, MFA/password recovery, identity attestation, grant/cách ly trường, lịch, ticket WHEP, publisher token, thu hồi/kick reader, throttle lưu bền và proxy qua mock MediaMTX API; chạy qua PGlite tương thích PostgreSQL. Smoke suite dùng MediaMTX 1.22.1 thật cùng HTTP callback test-only dùng parser media thật: từ chối ticket sai, sau đó WHIP canvas tổng hợp → WHEP → Edge giải mã frame. Callback test không chạy KidsCam API/DB. Chưa xác minh KidsCam API với MediaMTX thật, camera RTSP qua Windows gateway, hoặc signaling/ICE qua mạng ngoài. Không thể coi code hay harness tương thích là bằng chứng an toàn production.
- `windows-app/` là pilot tương tác, chưa phải Windows Service. v0.1.11 có opt-in user-session Run entry để mở app/gateway lúc đăng nhập, mặc định tắt; app chờ tiến trình MediaMTX thoát khi đóng và có force-stop timeout. Installer đã build và kiểm tra nội dung đóng gói, nhưng chưa cài/chạy hoặc kiểm thử đăng nhập/uninstall trên Windows thật. App không chạy trước khi người dùng đăng nhập và không có stream-level health monitoring. Khi MediaMTX crash lúc app đang mở, app thử restart tối đa 8 lần. DPAPI bảo vệ file trên cùng tài khoản Windows; không bảo vệ khỏi malware chạy dưới cùng tài khoản hoặc quản trị viên máy.

### P1 — Luồng RTSP thường không mã hóa trên mạng camera

- `windows-app/electron/main.cjs` dựng `rtsp://...` tại `buildRtspUrl()` và chuyển URL đến MediaMTX qua environment. Thông tin xác thực/lưu lượng video không được mã hóa ở lớp transport RTSP thường.
- Giới hạn pilot: VLAN/mạng camera cô lập, firewall chỉ cho máy gateway tới đúng IP+cổng, tài khoản riêng chỉ xem. Trước triển khai khách cần RTSPS hoặc lớp bảo vệ mạng tương đương được kiểm thử.

### P1 — Viewer Windows cổng cố định/readiness yếu (đã sửa trong nguồn 0.1.8; chưa kiểm thử trên máy khách)

- Bản 0.1.8 chọn cổng TCP/UDP khả dụng theo phiên và chỉ hiển thị viewer sau khi stdout của đúng tiến trình MediaMTX xác nhận mở hai listener loopback. Header Basic Auth chỉ thêm cho cổng viewer đang chạy.
- Cần kiểm tra trên Windows thật tình huống cổng đang bị chiếm, tiến trình MediaMTX không khởi động, và đóng/mở app nhiều lần; hiện mới xác nhận thông báo listener từ binary MediaMTX trực tiếp, chưa chạy smoke test cả Electron UI.

### P2 — Giảm thiểu thông tin bí mật trong tiến trình desktop

- Phát hiện ban đầu: tiến trình MediaMTX kế thừa toàn bộ `process.env`. Trong checkout hiện tại đã đổi sang chỉ truyền `SystemRoot`, `WINDIR`, `TEMP`, `TMP` cùng các biến cần thiết. Người dùng cần tự cài bản mới; môi trường tiến trình vẫn chứa credential khi camera đang chạy, nên local admin/tiến trình cùng tài khoản vẫn là trust boundary.
- Credential giải mã vẫn tồn tại trong bộ nhớ và environment khi chạy; DPAPI chỉ bảo vệ lúc lưu. Local admin/malware cùng tài khoản có thể đọc chúng. Không thu log/debug bundle có thông tin camera.
- `pilot-gateway/` cũ lưu RTSP URL và viewer password trong `.env`, sau đó đưa vào environment container. Chỉ giữ làm đường di trú/pilot; không phân phối như bản sản phẩm.

### P2 — Build/phát hành chưa đủ tin cậy để phân phối rộng

- Installer Windows chưa ký Authenticode; chưa có kênh cập nhật có chữ ký, SBOM/attestation, quy trình rollback hay kiểm thử độc lập. Hash artifact không thay thế chữ ký nhà phát hành.
- Root portal hiện có `package-lock.json` và CI chạy `npm ci`, typecheck, build, audit; dải `esbuild` đã chỉnh để khớp peer của Vite. Web demo vẫn tải Tailwind từ CDN và `lucide@latest` từ unpkg (`index.html` quanh dòng 13–46), chưa pin/đóng gói và chưa có CSP/security headers trong repo. Trước khi public rộng nên self-host/pin asset và định nghĩa CSP/header theo hosting. `npm run clean` dùng Node nên tương thích Windows.
- Web demo tải Tailwind từ CDN và `lucide@latest` từ unpkg (`index.html` quanh dòng 13–46), chưa pin/đóng gói và chưa có CSP/security headers trong repo. Trước khi public rộng nên self-host/pin asset và định nghĩa CSP/header theo hosting.

### P2 — Audio/riêng tư và vận hành trường chưa được cưỡng chế bằng app

- WHEP API gate chỉ cho phép viewer thương lượng một media section video; Windows gateway kiểm tra SDP RTSP đã xác thực và từ chối audio/track khác video trước khi upload. Gate chỉ chạy lúc kết nối, không strip/transcode track và không monitor cấu hình camera giữa phiên; không được dùng luồng có trẻ cho đến khi pipeline video-only bền vững được xác minh.
- App không ghi video liên tục. Snapshot browser-only mặc định tắt; admin phải bật chính sách trường. Khi bật, browser đóng watermark vào PNG và chỉ tải sau khi API kiểm tra quyền camera, lịch, phiên và chính sách rồi ghi audit event. Server không nhận ảnh; log chỉ xác nhận yêu cầu, không chứng minh tải thành công.
- Không thể ngăn chụp/quay màn hình tuyệt đối. Watermark chỉ hỗ trợ truy vết, không phải bảo vệ nội dung; vẫn cần retention/xóa có kiểm chứng và quy trình ứng phó nếu trường cho phép lưu ảnh trên thiết bị.

## Các bảo vệ hiện có qua mã nguồn

- `server/` bổ sung API Express 5, schema PostgreSQL, bootstrap admin một lần, TOTP MFA cho mọi tài khoản, lời mời thủ công, thu hồi user/session, camera/grant/audit server-side. Danh sách camera được lọc tại server; lịch được kiểm tra phía server; view-session vẫn bị khóa 503 cho đến khi media adapter thực sự bật. Compose scaffold không publish DB và chỉ publish API trên loopback host, nhưng chưa chạy build/runtime.
- Tài khoản PostgreSQL của API chỉ cần quyền DML và sequence; migration one-shot chạy bằng database owner, chuyển ownership các bảng/sequence cũ nếu trước đây API role tạo chúng, rồi thu hồi quyền tạo schema khỏi API role và `PUBLIC`. Integration assertion đã kiểm tra grants trên PGlite; cần xác nhận trên PostgreSQL 16 và chạy `docker compose --profile migrate run --rm migrate` trên deployment thử nghiệm.
- Server hiện có giao diện đăng nhập/quản trị cơ bản và auth callback. Integration suite khởi động API thật và đã chạy đạt qua PGlite tương thích giao thức PostgreSQL với mock MediaMTX Control/WHEP endpoints; kiểm tra lời mời phụ huynh dùng một lần, MFA bắt buộc trước khi xem, MFA enrollment, reset mật khẩu one-time (giữ MFA và thu hồi phiên), MFA reset từ admin với identity attestation, throttle lưu bền, quyền DB, lịch xem, grant/cách ly tenant, ticket/publisher, thu hồi/kick reader, CORS preflight, ICE OPTIONS, video-only SDP forwarding và audio rejection. PGlite không thay thế PostgreSQL 16; mock không xác minh MediaMTX thật hoặc ICE negotiation qua NAT. Chưa có kiểm soát rate limit ở edge chống lưu lượng lớn hoặc Windows gateway service; overlay TURN/TCP tồn tại nhưng chưa chạy. Chưa dùng được như dịch vụ cho trường.
- Kiểm tra hiện tại: server npm test đạt 16 bài, bỏ qua 1 bài PostgreSQL do DB không sẵn có; chưa thay PostgreSQL 16. Một lần chạy trước đạt 12/13 do smoke Edge/MediaMTX WHIP-to-WHEP trả HTTP auth 401; lần chạy riêng và hai lần chạy toàn suite ngày 17/12/2026 đều đạt 13/13, nên lỗi cũ chưa tái hiện và chưa xác định nguyên nhân. Bản smoke loopback trước đó đã xác nhận MediaMTX test-only từ chối ticket sai và Edge giải mã frame tổng hợp; không dùng KidsCam API/DB. Portal đã qua lint/build. `npm audit --audit-level=moderate` trên lockfile root, server và Windows đều báo 0 advisory ngày 15/12/2026; đây không bao gồm image/container OS, triển khai, SAST, pentest hoặc runtime đa máy. Máy Windows đã cài Docker Desktop; Compose stack chưa chạy và PostgreSQL 16 integration trên DB đích vẫn chưa được xác minh. Workflow CI hiện có web build/lint/audit, PostgreSQL integration, Windows MediaMTX smoke và kiểm tra Compose; chưa chạy trên GitHub. Installer pilot 0.1.11 vừa build với Electron 45.7.0; electron-builder vẫn 27.0.0-alpha.17. Installer chưa ký Authenticode và chưa được cài/chạy trên Windows thật.

- Ứng dụng Windows lưu cấu hình bằng Electron `safeStorage` trên Windows/DPAPI, không đưa mật khẩu sang renderer.
- Electron bật `contextIsolation`, `sandbox`, `nodeIntegration: false`, CSP cho renderer, chặn mở cửa sổ và điều hướng ra ngoài.
- MediaMTX trong app Windows bind WebRTC/ICE loopback; tắt RTSP server, RTMP, HLS, SRT, API, metrics, playback và recording; viewer chỉ có quyền `read` một path và giới hạn một reader.
- Input app từ chối hostname và IP công cộng, chỉ nhận IPv4 riêng; user/password được URL-encode.
- MediaMTX binary được pin phiên bản và kiểm tra SHA-256 khi tải.
- README/metadata/banner nói rõ web UI là demo. `pilot-gateway/.env` là file cục bộ bị ignore; không đọc nội dung hoặc đưa vào Git. Vì credential camera đã từng được chia sẻ trong chat, hãy đổi credential đó trên camera trước khi tiếp tục dùng.

## Team review và giới hạn xác minh

Ba lượt độc lập đã rà soát: (1) web demo/frontend, (2) gateway/app Windows và đóng gói, (3) threat model/quyền riêng tư. Đây là rà soát tĩnh; chưa kiểm tra hosting, chưa chạy test chéo tenant/media vì media backend chưa tồn tại.

## Cổng cần qua trước khi mở dịch vụ thật

1. Chốt mô hình trường/người dùng, vai trò xử lý dữ liệu, mục đích camera/audio/video, nhóm người xem và chính sách thông báo/đồng ý với trường và luật sư.
2. Xây control plane server-side: định danh mời-only, MFA mọi người xem camera, ACL trường/camera, quan hệ phụ huynh-học sinh được trường phê duyệt, thu hồi phiên theo SLO đo được và audit metadata.
3. Xây media plane: gateway outbound-only, credential từ OS/secret manager, egress allowlist, ticket ngắn hạn theo camera/người xem, TURN/WebRTC được kiểm thử; không chuyển RTSP URL cho browser.
4. Cưỡng chế audio/recording mặc định tắt; nếu có lưu video thì bổ sung retention/xóa/backup/restore, audit export và quy trình sự cố.
5. Chạy workflow CI trên GitHub; bổ sung secret/SAST scans và test phân quyền âm tính (chéo trường/camera, replay, ticket hết hạn, revoke, SSRF), kiểm thử mạng và pentest độc lập theo baseline OWASP ASVS 5.0.0. Tự host/pin CDN assets nếu public rộng.
6. Ký installer/binary và cập nhật; phát hành artifact có hash + SBOM/attestation, rollback; kiểm thử trên máy Windows sạch và mạng camera cô lập.
7. Chỉ mở rộng pilot trường sau khi các cổng trên, rà soát pháp lý/riêng tư và kế hoạch vận hành/ứng cứu sự cố được phê duyệt.

## Căn cứ cần chuyên gia pháp lý đối chiếu

Áp dụng theo trường hợp và vai trò thực tế; tài liệu này không kết luận tuân thủ. Tham chiếu tối thiểu: Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15, Nghị định 356/2025/NĐ-CP, Luật Trẻ em 102/2016/QH13, Nghị định 56/2017/NĐ-CP và Luật An ninh mạng 116/2025/QH15. Luật sư cần đối chiếu căn cứ xử lý, thông báo/đồng ý, dữ liệu trẻ em, lưu trữ và chuyển dữ liệu trước khi triển khai.

Baseline kỹ thuật: OWASP ASVS 5.0.0 cho web/backend và kiểm thử theo rủi ro; không tuyên bố “đạt chuẩn” nếu chưa có kết quả xác minh.
