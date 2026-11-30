# Bàn giao vai trò D

> Baseline bàn giao D trước bản sửa tích hợp frontend. Nhánh frontend đã thêm Dockerfile,
> thay build context và sửa lifecycle C–D; xem `A.md` để biết kết quả kiểm chứng mới.

## Cập nhật review hợp đồng D

- D đã đối chiếu lifecycle C–D sau bản sửa tích hợp và ghi các nguyên tắc đồng ý,
  trách nhiệm worker cùng vấn đề còn mở trong `D-contract-requests.md`. Đây chỉ là
  review phía D, không thay phê duyệt B/C; các thay đổi v2/v3 vẫn chờ review nhóm.
- Distribution và CrocEngine-backed worker đã có implementation trong source.
  Restart recovery, WS/queue production và kiểm thử VPS thật vẫn cần xác nhận.
- Dockerfile server đã có; thông tin thiếu Dockerfile ở baseline bên dưới không
  còn hiện hành. Chưa xác nhận deploy container hoặc VPS trong lượt review này.
- `npm test -- apps/server/test/transfer-lifecycle.test.ts packages/shared/test/contracts.test.ts --testTimeout=30000`
  trên Windows/Node 24.11.1: 2 file, 100 test đạt. Lần đầu với timeout mặc định
  có một test timeout; chạy lại đạt. Đây là test schema và lifecycle C với
  `TicketIssuer` giả, không chứng minh worker, truyền file hay WS thật.

- Mốc: M0 — review v1, deploy scaffold và chuẩn bị kiểm thử
- Branch / commit hoặc PR: `D_role`, dựa trên merge `8ece671`; thay đổi mới chưa commit
- Phiên bản hợp đồng đang sử dụng: v3 trong working tree, review A/B/C/D còn chờ

## Đã làm

- Cập nhật Docker Compose dùng `/health`, `RELAY_ADDRESS`, `LIMIT_*` theo server C;
  cố định IP Caddy trên mạng proxy và chỉ tin IP đó qua `TRUST_PROXY`.
- Cập nhật tài liệu deploy, kịch bản kiểm thử vé/worker và test cấu hình Compose.
- Review đề xuất v1 và ghi các vấn đề cần C/B thống nhất vào `D-contract-requests.md`:
  callback upload cũ, giữ phiên bản khi thu, xoá bài, reconnect và chính sách relay.
- Ghi chú “chưa code distribution/worker” ở baseline cũ đã lỗi thời; implementation
  hiện có nhưng chưa thay thế việc review hợp đồng hoặc kiểm thử VPS thật.

## Giao tiếp

- Compose dùng server `0.0.0.0:3000`, `/data`, `GET /health`, `RELAY_ADDRESS`,
  `RELAY_PASS`, `TRUST_PROXY` và `LIMIT_*` theo cấu hình server C hiện tại.
- C đã cung cấp interface vé/worker, session, schema v1 và khung croc-engine cùng
  loopback giả. Croc-engine do B quản lý; chưa có phê duyệt review hoặc engine thật.

## Kiểm chứng

| Lệnh hoặc kịch bản | Môi trường | Kết quả | Mock hay thật |
|---|---|---|---|
| Đối chiếu image croc 10.7.0, lệnh relay và healthcheck của image | Tài liệu Docker Hub/GitHub công khai | Đã đối chiếu; chưa pull/chạy image | Tài liệu |
| `node --test tests/e2e/deploy.test.mjs` | Windows, Node 22 + Docker Compose CLI | 3 test đạt: health/config, port mapping, thiếu password | Kiểm tra cấu hình; không chạy container |
| croc 10.7.0, relay loopback, `send --no-local` và receive, so SHA-256 | Windows; binary release kiểm tra SHA-256 | Gửi/nhận một file giả thành công; relay và client đã dừng | Relay thật cục bộ; không qua Docker/VPS |
| `npm test -- packages/croc-engine/test/loopback.test.ts apps/server/test/fake-ticket-issuer.test.ts apps/server/test/submissions.test.ts` | Windows, Node 24.11.1 | 3 file, 26 test đạt | Engine/vé giả; test do B/C cung cấp, không phải implementation D |
| `npm run lint`, `npm run typecheck`, `npm run build` | Windows, Node 24.11.1 | Đạt | Workspace hiện tại |
| `npm ci` | Windows, Node 24.11.1 / npm 11.6.2 | Lỗi: native rebuild cần Visual Studio C++; sau đó dùng `npm install --ignore-scripts --no-save --package-lock=false` và test trên chạy được | Khôi phục dependency, không thay lockfile |
| Docker daemon / Caddy validate | Windows | Không kết nối được daemon `dockerDesktopLinuxEngine` | Chưa chạy |
| Deploy VPS, HTTPS/WSS, relay từ mạng trường | VPS/domain/mạng trường | Chưa chạy; chưa có server Dockerfile và môi trường thực tế | Chưa chạy |
| E2E đa client | Server, engine và client | Chưa chạy; chưa có implementation | Chưa chạy |

## Cách chạy

Sau khi C cung cấp `apps/server/Dockerfile` tương thích workspace:

1. Sao chép `deploy/.env.example` thành `deploy/.env`, điền domain, relay host và
   mật khẩu relay đủ mạnh.
2. Chọn subnet proxy không xung đột và địa chỉ Caddy trong subnet đó.
3. Tại thư mục `deploy`, chạy `docker compose config --quiet`, sau đó `docker compose up -d --build`.
4. Tạo tài khoản giảng viên theo hướng dẫn CLI của C.

Không đưa `.env` hoặc bí mật thật vào repository.

## Còn thiếu / đang bị chặn

- Distribution, CrocEngine worker và PayloadStore đã có implementation trong source;
  chưa có kiểm thử server/app end-to-end qua VPS, mạng trường, backup/restore hoặc LAN thật.
- Dockerfile đã có, nhưng Docker daemon máy hiện tại không hoạt động nên chưa build/chạy
  container hoặc xác nhận deploy.
- Restart recovery, load, seeder/queue đa client và các tình huống relay production vẫn cần
  kiểm chứng trong môi trường thật.
- `npm install` báo 11 high trong dependency audit; chưa phân tích chi tiết, cần C
  xem xét theo quy trình quản lý dependency; không tự chạy `npm audit fix`.

## Yêu cầu bên khác

- C: review `D-contract-requests.md`; chốt callback upload, đồng bộ thu/xoá,
  ticket/worker và cung cấp server Dockerfile cùng quyền ghi volume.
- B: review croc-engine lifecycle, mã croc, hủy/timeout và WS reconnect/correlation.
- C/B/D: chốt chính sách sai hash trước khi triển khai ban/blacklist.

## Cập nhật D-CR-e2ee

- D-CR-e2ee đã được người dùng duyệt; server contract hiện nhận encrypted
  descriptors và test phân phối/callback kiểm tra dữ liệu ciphertext.
- Chưa có thay đổi production trong `distribution/`, `vps-worker/` hoặc deploy để
  chứng minh worker/VPS chỉ lưu ciphertext. E2E qua VPS, kiểm tra backup và
  multi-client vẫn chưa chạy.
- Review D về cách worker xử lý opaque payload và xác nhận giới hạn kiểm chứng
  production còn cần được ghi nhận trong `docs/contracts.md`.

## Dashboard operator (contract v3)

- Distribution tạo audit nguyên tử cùng ticket, chụp danh tính và IP HTTP/WS đúng
  provenance, ghi mốc bắt đầu/kết thúc, progress CrocEngine và trạng thái cuối.
- VPS truyền đo byte từ CrocEngine; peer dùng dung lượng manifest, được API đánh
  dấu để UI hiển thị tốc độ là ước tính. Không lưu tên file/nội dung/Croc code.
- Test loopback kiểm tra audit sau upload thật qua engine loopback; test API kiểm
  retention 7 ngày. Peer/LAN, VPS và multi-client production chưa được kiểm tra.
- Với Node 24.11.1: typecheck/build và toàn bộ test tuần tự đạt (323 passed, 1
  skipped); test relay Croc thất bại một lần khi chạy song song nhưng chạy riêng
  đạt. ESLint trên các file dashboard đạt; full lint còn lỗi có sẵn tại
  `apps/server/src/crypto.ts:55` (ngoài phạm vi dashboard).
