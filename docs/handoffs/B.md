# Bàn giao B trên A-Frontend — 24/11/2026

Bản này triển khai phạm vi desktop của B trực tiếp trên nền hợp đồng v1 đang có trong A-Frontend. Nhánh B_DesktopTransfer được đối chiếu ở commit 66bf1de. Các định nghĩa IPC, REST, WebSocket, manifest và CrocEngine giữ nguyên để A và D cùng sử dụng.

| Thành phần | Hành vi có thể kiểm tra |
|---|---|
| Main và preload | Mở ứng dụng Electron một phiên, thu xuống khay khi đang chia sẻ, gọi REST đã kiểm schema, dùng safeStorage khi hệ điều hành hỗ trợ. Renderer chỉ có invoke và on. |
| File | Chọn qua dialog, giữ selectionId trong main, tính và kiểm manifest bằng shared/node. Bản làm bài tách khỏi cache. Thư mục bài thu được thay sau khi xác minh bản mới. |
| Truyền | Gửi/nhận bằng croc 10.7.0, mã ngẫu nhiên 160 bit, timeout, huỷ, progress, phân loại lỗi, giới hạn dung lượng nhận. Có tác vụ tải đề, nhận đề, nộp và thu. Lượt nộp thành công cần biên nhận của đúng vé. |
| Chia sẻ | WS có xác thực, hello, heartbeat, reconnect, thông báo cache, phục vụ theo slot, xử lý vé hàng đợi và huỷ. Cache được xác minh khi khôi phục và trước khi phát. |
| Bộ cài | Script chọn binary theo nền tảng, kiểm SHA-256 đã ghim, đóng cùng giấy phép MIT. Bộ cài Windows NSIS đã build. Có cấu hình DMG x64/arm64 và AppImage x64. |

## Kiểm chứng trên Windows x64

| Kịch bản | Kết quả và phạm vi |
|---|---|
| `npm run check` | Lint, typecheck, build thành công. Vitest 289 đạt, 3 skip. |
| Test relay trong croc-engine | Hai tiến trình croc qua relay 10.7.0 cục bộ, file tiếng Việt trong thư mục lồng nhau, kiểm đường dẫn và nội dung. Nhận lần hai hết hạn, huỷ lặp kết thúc. |
| Test phần desktop | File thật trên đĩa cho chọn file, cache, bản làm việc và thay phiên bản. Test biên nhận dùng REST giả và engine loopback. Test seeder dùng kết nối WebSocket thật đến server kiểm thử và engine loopback. |
| `npm run package -w apps/desktop` | Tạo NSIS chưa ký. Bản ứng dụng đóng gói khởi động, preload kiểm dữ liệu sai, đăng nhập giảng viên vào server/SQLite cục bộ, đọc danh sách sinh viên và đăng xuất. |
| Binary đa nền tảng | Đã tải và kiểm hash đủ Windows x64, Linux x64, macOS x64 và arm64. Chỉ thực thi trên Windows. |

[Cách chạy](../../apps/desktop/README.md). Để lặp lại kiểm tra IPC, build toàn workspace rồi chạy `node scripts/smoke.mjs` từ apps/desktop. Đặt CLASSROOM_SMOKE_EXECUTABLE thành đường dẫn file thực thi đã đóng gói để thử bản đó. Test tạo profile và DB riêng.

## Việc còn lại khi nhóm cho phép tích hợp

- A/B/D chạy với dịch vụ vé, WebSocket và VPS worker thật. Kiểm tra GV phát hành, SV nhận và nộp, GV thu đúng phiên bản, seeder mất kết nối và chuyển nguồn. Server trên nhánh này có phần giả/placeholder, nên chưa nghiệm thu E2E nhiều máy.
- B và người có máy đích build, cài và thực hiện gửi/nhận trên Linux và hai kiến trúc macOS. Windows đã thử ứng dụng đóng gói, chưa thử toàn bộ trải nghiệm cài/gỡ trên máy sạch.
- A review IPC, D review engine v1. Bản bàn giao này không thay cho xác nhận review hợp đồng của các bên.

## Cập nhật 2026-11-30: mã hóa đầu-cuối và tốc độ truyền (contract v2)

- **Đã code:** phần desktop mã hóa lấy từ `D_role` (`c22f204`), bỏ tài khoản vận hành. Main tạo và
  đăng ký identity key, lưu bằng `safeStorage`, có backup/restore bằng recovery phrase và ghim
  fingerprint. Jobs mã hóa trước khi tải đề/nộp bài, giải mã sau khi nhận đề/thu bài; cache seeder
  chỉ giữ ciphertext. Thêm `transfer-meter.ts`: sự kiện `transfer` mang `bytesPerSecond` khi đang
  truyền và `transferStats` khi lượt croc xong; renderer hiện trong khung tiến trình của bài.
- **Đã test:** `npm run check` trên Linux x64, Node 24.21.0: 24 file, 322 test đạt, gồm unit test
  bộ đo, test loopback kiểm `transferStats` và test relay croc cục bộ. Bản xem thử renderer (mock)
  hiện dòng số đo sau khi nhận đề; mock không chứng minh luồng thật.
- **Chưa làm:** chưa chạy app Electron với server và relay thật trên nhánh này, chưa thử đa máy qua
  VPS với dữ liệu mã hóa, chưa đóng gói bản mới. A cần review IPC `crypto.*` và hai trường tốc độ.

## Cập nhật 2026-12-07: lên `main`, phiên bản 0.2.0, VPS mới

- **Đã code (trên `main`, chưa push):**
  - Lấy mã hóa đầu-cuối và tốc độ truyền từ `maybe-final` (`0fea615`).
  - Sửa bộ đo tốc độ khi croc báo tiến trình theo cụm.
  - Kiểm `contractVersion` của máy chủ trước khi đăng nhập (`SERVER_INCOMPATIBLE`).
  - Hiện số file thật của đề và biên nhận đã mã hóa: IPC thêm `filesHidden`, xem D-014.
  - Log tiến trình chính `logs/main.log`, xem D-015.
  - Sửa bố cục form tham gia bài và cảnh báo GSAP (phần renderer, A cần review).
  - Nâng `apps/desktop` lên **0.2.0**: không làm việc với server v1, và desktop 0.1.1 không làm việc
    với server v2.
- **Đã test (Linux x64, Node 24.21.0):**
  - `npm run check`: 27 file, 335 test đạt. UI test renderer 7/7.
  - `tests/e2e/classroom.mjs` (relay, server, hai app Electron thật trên một máy) đạt 21/22 lần.
    Lần lỗi duy nhất là app GV tự thoát lúc thu bài, chưa tái hiện được; log D-015 dùng để bắt lần sau.
  - Kịch bản e2e cần `tests/e2e/keystore.cjs` để Playwright không tắt kho khóa hệ điều hành.
  - Chạy app thật bằng tay qua relay cục bộ: đề 200 MB và bài nộp 2 file mã hóa đúng; GV và SV thấy
    đúng số file và tốc độ.
- **Đã triển khai:** VPS CloudFly `103.179.172.232` (1 vCPU, 1 GB RAM, 20 GB SSD, Ubuntu 24.04, thêm
  2 GB swap), `https://103-179-172-232.sslip.io`, mã nguồn ở `/opt/croc_classroom`.
  - `/health` trả 200 với TLS hợp lệ, `contractVersion` 2.
  - Năm cổng relay 9009–9013 mở từ ngoài.
  - Ba container dùng khoảng 80 MB RAM lúc rảnh.
- **Chưa làm:**
  - Tài khoản giảng viên trên VPS (người dùng tự tạo và đặt mật khẩu).
  - Chưa truyền file thật qua VPS, chưa thử nhiều máy, nhiều hệ điều hành hay mạng trường.
- **Bộ cài 0.2.0 (đã build, chưa phát hành):**
  - `Croc Classroom-0.2.0.AppImage` (Linux x64) và `Croc Classroom Setup 0.2.0.exe` (Windows x64 NSIS,
    build từ Linux qua `electronuserland/builder:wine`); cả hai đều có croc 10.7.0 và đều chưa ký.
  - AppImage đã mở được trên Ubuntu 24.04 (cần FUSE 2 hoặc `--appimage-extract-and-run`): màn hình
    đăng nhập, `app.getVersion()` 0.2.0, có `main.log`.
  - Bộ cài Windows chưa chạy thử trên máy Windows.
- **Bỏ xác minh fingerprint (D-016, cùng ngày):** không còn ô nhập fingerprint khi giao đề và khi
  tham gia bài; app tin khóa máy chủ trả. Kênh IPC `crypto.roster` bị bỏ. A cần review phần renderer.
- **Gỡ mã hóa đầu-cuối (D-017, cùng ngày):** server, shared và desktop về hợp đồng v1; desktop bỏ
  `encryption.ts`, khóa và sao lưu khóa, `filesHidden`. Giữ đo tốc độ, kiểm phiên bản máy chủ, log.
  Kịch bản e2e không còn cần `keystore.cjs`.
- **Tải tiếp khi bị ngắt (D-018, cùng ngày):** croc-engine có `resume`; desktop giữ phần tải dở khi
  nhận đề và thu bài. Đã test: relay croc thật trong `relay.test.ts` (tải tiếp, đổi nguồn, giữ phần
  dở khi huỷ, từ chối file lạ) và app Electron thật với relay/server cục bộ (đề 400 MB, huỷ giữa
  chừng, lượt sau bắt đầu ở 199 MB và chỉ truyền 201 MB, nội dung khớp). Chưa thử qua VPS và mạng thật.
