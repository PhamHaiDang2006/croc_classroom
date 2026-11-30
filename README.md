# croc-classroom — Giao–Nộp bài tập qua croc

Ứng dụng desktop (Electron) giúp **một giảng viên** giao bài cho sinh viên bằng **một code phrase duy nhất**
và nhận bài nộp. File được truyền bằng [croc](https://github.com/schollz/croc), có mã hoá đầu–cuối, qua relay
riêng đặt trên VPS. Sinh viên đã nhận đề sẽ tự chia sẻ lại cho bạn **cùng mạng LAN**.

Repository gồm app desktop (React + Electron), server điều phối (Fastify + SQLite) có dịch vụ vé, WebSocket
và worker croc, cùng cấu hình triển khai Docker Compose.

## Tính năng chính

- **Giao bài:** giảng viên tạo bài và nhận về một code phrase (ví dụ `sao-mai-xanh-042`) để đưa cho cả lớp.
- **Nhận bài:** sinh viên đăng nhập rồi nhập code. App nhận đề theo thứ tự ưu tiên: bạn cùng mạng LAN, rồi VPS, rồi bạn ở mạng khác qua Internet.
- **Chia sẻ lại:** sinh viên đã nhận và đã kiểm tra xong file sẽ tự động trở thành nguồn phát cho người đến sau.
- **Nộp bài:** đường đi sinh viên → VPS → giảng viên. Sinh viên nhận biên nhận; hệ thống ghi giờ nộp theo giờ VPS và đánh dấu nếu trễ hạn.
- **Đăng nhập:** giảng viên là admin. Tài khoản sinh viên do giảng viên tạo từ file CSV, sinh viên kích hoạt bằng mã một lần.
- **Toàn vẹn:** mọi file nhận về đều được kiểm tra SHA-256 theo manifest do server cung cấp.

## Kiến trúc tóm tắt

```
App Electron (GV/SV) ──HTTPS/WSS──► Caddy ─► Server điều phối (Node.js + SQLite) ─► VPS worker ─► /data
        │                                                                              │
        └──────────────── croc ──────────► croc relay riêng (9009–9013) ◄──── croc ───┘
App SV ◄── croc trực tiếp trong LAN ──► App SV
```

Chi tiết xem mục 5 của [tài liệu thiết kế](docs/system-design.md).

## Lệnh phát triển

Cần Node.js 24 LTS (≥ 24.11) và npm 11. Mọi lệnh chạy ở thư mục gốc.

| Lệnh | Việc |
|---|---|
| `npm install` | Cài phụ thuộc cho mọi gói (workspaces); CI dùng `npm ci` |
| `npm run lint` | ESLint, gồm luật chặn renderer và phần shared dùng cho renderer import Node.js |
| `npm run typecheck` | Kiểm tra kiểu toàn bộ mã nguồn và test (`tsc -p tsconfig.json`) |
| `npm test` | Vitest cho mọi gói; test trỏ thẳng vào mã nguồn, không cần build trước |
| `npm run build` | Build mọi gói: `shared`, `croc-engine`, `server`, `desktop` (ra `dist/`) |
| `npm run check` | Chạy cả bốn lệnh trên |
| `node packages/croc-engine/scripts/download.mjs` | Tải croc 10.7.0 cho máy hiện tại, kiểm checksum |

CI (`.github/workflows/ci.yml`) chạy thêm UI test của renderer, test cấu hình Compose và build image server.

### Chạy server ở máy

```bash
cp apps/server/.env.example apps/server/.env   # sửa RELAY_ADDRESS, RELAY_PASS
node packages/croc-engine/scripts/download.mjs
npm run build
npm run cli -w @croc-classroom/server -- create-lecturer --username giangvien --full-name "Nguyễn Văn Giảng"
npm start -w @croc-classroom/server
```

Server tạo CSDL SQLite và áp dụng migration khi khởi động; `GET /health` trả trạng thái. Server cần một croc relay
đúng `RELAY_ADDRESS`/`RELAY_PASS` để truyền file thật. Đặt `DEV_FAKE_TRANSFERS=true` trong `.env` để các lượt
truyền tự "thành công" mà không truyền file (chỉ để thử giao diện, không bật trên VPS).

### Chạy app desktop

```bash
npm start -w apps/desktop
```

Chỉ làm giao diện thì dùng `npm run dev -w @croc-classroom/desktop` và mở `http://127.0.0.1:5173` (dữ liệu mock,
xem [docs/frontend.md](docs/frontend.md)). Đóng gói bộ cài: xem [`apps/desktop`](apps/desktop/README.md).

### Chạy toàn hệ thống trên một máy

[`tests/e2e`](tests/e2e/README.md) có kịch bản dựng relay, server và hai app Electron (giảng viên, sinh viên)
rồi chạy trọn luồng giao đề, nhận đề, nộp bài, thu bài, chia sẻ lại và xoá bài.

## Cấu trúc thư mục

| Thư mục | Nội dung |
|---|---|
| [`apps/desktop`](apps/desktop/README.md) | App Electron cho cả giảng viên và sinh viên |
| [`apps/desktop/src/main`](apps/desktop/src/main/README.md) | Tiến trình chính: REST, WebSocket, croc, chia sẻ lại, cache, IPC |
| [`apps/desktop/src/preload`](apps/desktop/src/preload/README.md) | Cầu IPC an toàn giữa tiến trình chính và giao diện |
| [`apps/desktop/src/renderer`](apps/desktop/src/renderer/README.md) | Giao diện React: các màn hình của giảng viên và sinh viên |
| [`apps/server`](apps/server/README.md) | Server điều phối |
| [`apps/server/src/accounts`](apps/server/src/accounts/README.md) | Đăng nhập, phiên, kích hoạt, nhập danh sách sinh viên |
| [`apps/server/src/assignments`](apps/server/src/assignments/README.md) | Bài tập, code phrase, manifest, thống kê |
| [`apps/server/src/distribution`](apps/server/src/distribution/README.md) | Vé, chọn nguồn, seeder online, hàng đợi, WebSocket |
| [`apps/server/src/submissions`](apps/server/src/submissions/README.md) | Nộp bài, biên nhận, giảng viên thu bài |
| [`apps/server/src/vps-worker`](apps/server/src/vps-worker/README.md) | Kho file trên VPS |
| [`packages/shared`](packages/shared/README.md) | Kiểu dữ liệu, hợp đồng REST/WebSocket/IPC, manifest, code phrase |
| [`packages/croc-engine`](packages/croc-engine/README.md) | Bọc croc CLI: gửi, nhận, tiến trình, huỷ, timeout |
| [`deploy`](deploy/README.md) | Docker Compose, Caddy, relay, cấu hình VPS |
| [`tests/e2e`](tests/e2e/README.md) | Kiểm thử đầu–cuối |

## Tài liệu

| Tài liệu | Nội dung |
|---|---|
| [Thiết kế hệ thống](docs/system-design.md) | Yêu cầu, kiến trúc, luồng nghiệp vụ, bảo mật, dữ liệu, API, rủi ro |
| [Hợp đồng giao tiếp](docs/contracts.md) | Hợp đồng REST/WebSocket/IPC và quy tắc ngữ nghĩa |
| [Quyết định kỹ thuật](docs/decisions.md) | Các quyết định đã chốt và vấn đề còn mở |
| [Frontend](docs/frontend.md) | Chạy giao diện với mock, các chế độ xem thử |

## Yêu cầu môi trường

- Node.js 24 LTS, npm 11 (workspaces) — xem quyết định D-001.
- croc **10.7.0**, được khoá phiên bản và đóng gói kèm app.
- VPS chạy Docker và Docker Compose, có tên miền (tên miền miễn phí như DuckDNS hay sslip.io cũng được).
- Một máy Mac để build bản macOS; bản Windows build được từ Linux (xem [`apps/desktop`](apps/desktop/README.md)).
