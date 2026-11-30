# apps/desktop/src/renderer

Giao diện React, viết bằng tiếng Việt. Giao diện chỉ gọi API do [`preload`](../preload/README.md) mở ra
(`window.croc`), không tự truy cập file, HTTP/WebSocket hay croc.

Thiết kế: mục 7 trong [system-design.md](../../../../docs/system-design.md). Cách chạy với mock và các chế độ xem thử:
[docs/frontend.md](../../../../docs/frontend.md).

## Cấu trúc

| File | Việc |
|---|---|
| `main.tsx` | Điểm vào, gắn `App` vào trang |
| `App.tsx` | Các màn hình giảng viên, sinh viên, đăng nhập và cài đặt |
| `StudentAttention.tsx` | Ô nhắc bài sắp hết hạn / lượt nhận, nộp bị lỗi của sinh viên |
| `api.ts` | Chọn `window.croc` thật; chỉ dùng mock ở Vite dev hoặc build có `VITE_DEMO=true` |
| `styles.css` | Bộ quy tắc giao diện |

Kiểu dữ liệu lấy từ `@croc-classroom/shared`, không tự định nghĩa DTO. Build production thiếu preload sẽ báo lỗi rõ,
không tự chuyển sang mock.

## Màn hình

**Chung**

- Đăng nhập (có ô sửa địa chỉ server), kích hoạt tài khoản sinh viên (MSSV, mã kích hoạt, mật khẩu mới), đăng xuất.
- Cài đặt: thư mục làm bài / thu bài, bật/tắt chia sẻ lại, số lượt chia sẻ cùng lúc, xoá cache có xác nhận.
- Trạng thái tải / rỗng / lỗi với thông báo dễ hiểu; dialog có focus và Escape; bố cục desktop và màn hình hẹp.

**Sinh viên**

- Tham gia bài bằng code phrase; danh sách bài với trạng thái nhận đề, chia sẻ, hạn nộp, đã nộp / trễ.
- Nhận đề với tiến trình, báo xếp hàng khi phải chờ nguồn; mở thư mục làm bài.
- Nộp bài: chọn file lẻ hoặc thư mục, theo dõi tiến trình; biên nhận gồm giờ nộp và mã băm.
  Chỉ coi là đã nộp khi có biên nhận của server, không dựa vào tiến trình 100%.

**Giảng viên**

- Danh sách và tìm bài; tạo bài (tiêu đề, mô tả, hạn nộp tuỳ chọn, chọn file lẻ hoặc thư mục), theo dõi tải lên VPS,
  hiện code phrase cỡ lớn kèm nút sao chép.
- Chi tiết bài: thống kê, danh sách file, sửa hạn nộp, bảng bài nộp (chưa nộp / đã nộp / trễ, giờ nộp, số lần nộp),
  mở thư mục bài nộp, xoá bài có xác nhận.
- Quản lý sinh viên: nhập CSV và xem dòng lỗi, xuất mã kích hoạt, cấp lại mã, vô hiệu hoá / mở lại tài khoản.

## Kiểm thử

`npm run test:ui -w @croc-classroom/desktop` chạy Playwright (`apps/desktop/ui-tests/`) trên bản build với mock IPC.
Đây là test giao diện; luồng truyền file thật được kiểm ở [`tests/e2e`](../../../../tests/e2e/README.md).
