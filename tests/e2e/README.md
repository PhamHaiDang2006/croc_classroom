# tests/e2e

Kiểm thử đầu–cuối với server, relay và nhiều app cùng lúc.

Thiết kế: mục 2 (chống mục tiêu), 7, 14 và 15 trong [system-design.md](../../docs/system-design.md).

## Kịch bản lớp học (`classroom.mjs`)

Dựng toàn hệ thống trên một máy: croc relay 10.7.0 trên loopback, server với CSDL tạm, và hai app Electron
(giảng viên, sinh viên) điều khiển qua Playwright bằng chính API `window.croc`. Không dùng mock hay vé giả.

```bash
npm ci
node packages/croc-engine/scripts/download.mjs
npm run build
node tests/e2e/classroom.mjs
```

Trên Linux không có màn hình, chạy lệnh cuối qua `xvfb-run`. Dữ liệu tạm bị xoá khi kịch bản kết thúc; nếu kịch bản
lỗi, nó in `main.log` của app giảng viên và sinh viên trước khi xoá. `keystore.cjs` bỏ cờ `--password-store=basic` mà
Playwright thêm vào, để app dùng kho khóa thật của hệ điều hành (cần cho mã hóa đầu–cuối).

Kịch bản kiểm tra lần lượt:

1. Giảng viên đăng nhập, nhập CSV; sinh viên kích hoạt tài khoản.
2. Giảng viên tạo bài, tải đề lên VPS và phát hành; sinh viên tham gia bằng code phrase.
3. Giữ kín lượt VPS duy nhất bằng một lượt tải lên không có bên gửi: sinh viên phải xếp hàng, vé treo hết hạn,
   sinh viên nhận `ticket.ready` rồi nhận đề từ VPS và xác minh nội dung (tên file tiếng Việt).
4. Sinh viên nộp hai phiên bản; mỗi lần có biên nhận đúng phiên bản và app giảng viên tự thu bài về thư mục.
5. Giảng viên bật chia sẻ lại; sinh viên nhận lại đề từ máy giảng viên (seeder đã xác thực).
6. Giảng viên xoá bài; sinh viên không còn thấy bài.

## Kiểm tra cấu hình triển khai (`deploy.test.mjs`)

`node --test tests/e2e/deploy.test.mjs` kiểm tra cấu hình Compose qua Docker Compose CLI với giá trị giả; không cần
Docker daemon. Đây là test cấu hình, không khởi động container hay relay.

## Chưa tự động hoá

Các tình huống sau cần nhiều máy hoặc mạng thật, chưa có trong kịch bản trên:

- Sinh viên 2 cùng LAN nhận đề từ sinh viên 1; hai máy cùng IP công khai nhưng khác subnet **không** được ghép là cùng LAN.
- Seeder gửi file sai manifest, hoặc tắt máy giữa chừng: phát hiện, hết hạn vé và nhận lại từ nguồn khác.
- Giảng viên tắt app: sinh viên vẫn nhận đề và nộp bài được.
- Nộp trễ, nộp vượt dung lượng; sinh viên không xem hay tải được bài nộp của người khác (đã có test API ở server).
- Tên file tiếng Việt truyền qua lại giữa Windows, macOS và Linux.
- Thử trong một buổi học thật: đo thời gian phát đề cho cả lớp, tỉ lệ nhận đề qua LAN, ghi lại lỗi gặp phải.

Không đánh dấu đạt các kịch bản LAN, firewall, VPS, nhiều hệ điều hành hoặc tải thật khi chỉ chạy trên cùng một máy.
