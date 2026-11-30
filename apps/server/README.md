# apps/server

Server điều phối chạy trên VPS. Server lo tài khoản, bài tập, cấp vé, chọn nguồn phát, bài nộp, và điều khiển croc trên VPS.
Server **không** tự truyền nội dung file qua HTTP. Mọi file đi bằng croc.

Thiết kế: mục 5, 7, 8, 9, 10 và 11 trong [system-design.md](../../docs/system-design.md).

## Các module

| Module | Việc |
|---|---|
| [`src/accounts`](src/accounts/README.md) | Đăng nhập, phiên, kích hoạt, nhập danh sách sinh viên |
| [`src/assignments`](src/assignments/README.md) | Bài tập, code phrase, manifest, thống kê |
| [`src/distribution`](src/distribution/README.md) | Vé, chọn nguồn, seeder online, hàng đợi, WebSocket |
| [`src/submissions`](src/submissions/README.md) | Nộp bài, biên nhận, giảng viên thu bài |
| [`src/vps-worker`](src/vps-worker/README.md) | Kho file trên VPS |

## Cấu trúc khung

| Đường dẫn | Việc |
|---|---|
| `src/index.ts` | Đọc cấu hình, mở CSDL, migrate, ghép các module, listen, tắt êm khi SIGTERM |
| `src/app.ts` | `buildApp()`: Fastify, xử lý lỗi theo hợp đồng, nhận `modules` đăng ký route |
| `src/config.ts` | Biến môi trường → `ServerConfig` (mẫu: [`.env.example`](.env.example)) |
| `src/db/` | Mở SQLite (WAL, khoá ngoại), migration trong `migrations.ts` |
| `src/http/route.ts` | `registerEndpoint()`: xác thực, phân quyền, kiểm tra đầu vào/đầu ra theo `endpoints` của shared |
| `src/http/errors.ts` | `AppError` / `appError()` với mã lỗi hợp đồng |
| `src/http/rate-limit.ts` | Giới hạn tần suất đăng nhập, kích hoạt, nhập code phrase |
| `src/ports/` | Interface nội bộ: phiên, vé/kết quả truyền, khoá vòng đời bài, đồng hồ |
| `src/outcomes.ts` | Ghép xử lý kết quả của assignments + submissions thành `TransferOutcomeHandler` |
| `src/cli.ts` | Lệnh CLI quản trị |
| `src/testing/` | `FakeTicketIssuer` cho test và chế độ `DEV_FAKE_TRANSFERS` |

Route đăng ký qua `registerEndpoint` với định nghĩa trong `endpoints` của shared. Module mới export một `RouteModule`
và được thêm vào `buildApp({ modules })` trong `index.ts`.

## Hành vi chính

- Cấu hình từ biến môi trường: địa chỉ/mật khẩu relay, thư mục dữ liệu, các giới hạn ở mục 13 (ghi đè bằng `LIMIT_*`).
- Token Bearer, phân quyền `lecturer` / `student` trong `registerEndpoint`, tra phiên trong bảng `sessions`.
- Lấy IP thật của client khi chạy sau Caddy, chỉ tin proxy khai báo trong `TRUST_PROXY`.
- `/config` trả địa chỉ, mật khẩu relay và các giới hạn, chỉ cho người đã đăng nhập.
- Dịch vụ vé REST, WebSocket `/ws` và kho file trong `DATA_DIR/payloads`. Croc 10.7.0 lấy từ `CROC_BINARY`, binary đã
  tải trong workspace, hoặc PATH. Worker có thể dùng relay nội bộ qua `WORKER_RELAY_ADDRESS`.
- `DEV_FAKE_TRANSFERS=true` dùng vé giả, mọi lượt truyền tự "thành công" (chỉ để thử giao diện; log cảnh báo khi khởi động).
- Log có cấu trúc (pino); không ghi header Authorization, che các trường `password`, `token`, `crocCode`.
- `GET /health` cho Docker. Image xem [`Dockerfile`](Dockerfile) (build từ gốc workspace, kèm croc 10.7.0 Linux x64).

## Lệnh CLI

Mật khẩu không truyền qua tham số: có bàn phím thì nhập ẩn hai lần, không có thì đọc dòng đầu của stdin.

```bash
npm run cli -w @croc-classroom/server -- create-lecturer --username giangvien --full-name "Nguyễn Văn Giảng"
```

```bash
npm run cli -w @croc-classroom/server -- reset-lecturer-password
```

Trong container: `node apps/server/dist/cli.js <lệnh>` (xem [deploy](../../deploy/README.md)).

## Kiểm thử

Test nằm trong `apps/server/test/`, chạy bằng `npm test` từ gốc repo.
