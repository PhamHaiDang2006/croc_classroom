# Đề nghị hợp đồng từ A — nhánh `A-Frontend`

Các thay đổi dưới đây đã xuất hiện trong working tree để phục vụ màn hình xem lại
bài nộp và nhắc hạn. Chúng là bổ sung tương thích ngược, **chưa được coi là hợp
đồng v1 đã review** cho đến khi B (chủ IPC) và A review.

## A-CR-001 — Danh sách tệp của lựa chọn payload

- **Cũ:** `PayloadSelection` chỉ trả `selectionId`, nhãn, số tệp và tổng dung lượng.
- **Mới đề nghị:** thêm `files?: { path: string; size: number }[]`.
- **Lý do:** màn hình xác nhận nộp bài cần hiển thị chính xác tệp sẽ gửi trước khi
  gọi `student.submit`, nhưng không được nhận đường dẫn tuyệt đối của máy người dùng.
- **Bị ảnh hưởng:** B cung cấp `LocalFiles.select`; A hiển thị hộp xác nhận; mock và
  test IPC phải trả fixture cùng hình dạng.
- **Tương thích/migration:** trường là optional. Renderer cũ bỏ qua; renderer mới
  vẫn hiển thị fallback nếu một desktop cũ không trả danh sách.
- **Kiểm chứng:** test `LocalFiles.select` kiểm đường dẫn tương đối và kích thước;
  UI test kiểm hộp xác nhận chỉ hiện tên tệp tương đối.
- **Trạng thái review:** chờ B (owner IPC) và A.

## A-CR-002 — Tuỳ chọn nhắc hạn cục bộ cho sinh viên

- **Cũ:** `AppSettings` và `settings.update` không có tuỳ chọn nhắc hạn.
- **Mới đề nghị:** thêm `deadlineReminders?: boolean` vào `AppSettings` và input
  `settings.update`.
- **Lý do:** cho phép sinh viên bật/tắt thông báo desktop một lần cho từng tài khoản
  và máy chủ, không đưa token hay dữ liệu riêng tư sang renderer.
- **Bị ảnh hưởng:** B lưu preference/ledger trong vùng dữ liệu tài khoản và tạo
  thông báo; A chỉ đọc/ghi qua IPC; mock phải từ chối giảng viên như main thật.
- **Tương thích/migration:** trường optional; desktop cũ và renderer cũ tiếp tục
  hoạt động, mặc định là tắt. Không thay REST, WebSocket hoặc schema server.
- **Kiểm chứng:** kiểm IPC qua typecheck; test reminder xác nhận file ledger cục bộ
  hỏng không thể chặn mở phiên; test UI kiểm toggle ở vai trò sinh viên.
- **Trạng thái review:** chờ B (owner IPC) và A.
