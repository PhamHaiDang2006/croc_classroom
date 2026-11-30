# apps/server/src/vps-worker

Kho file trên VPS. Tiến trình croc của VPS do [`distribution`](../distribution/README.md) chạy qua
[`packages/croc-engine`](../../../../packages/croc-engine/README.md); module này chỉ quản lý thư mục lưu trữ.

Thiết kế: mục 5, 7.3, 7.5, 7.6 và 13 trong [system-design.md](../../../../docs/system-design.md).

## Bố cục

Dữ liệu nằm dưới `DATA_DIR/payloads/<assignmentId>/<storageRef>/`. `storageRef` là ID vé đã nhận file đó:
bản đề của bài, hoặc từng phiên bản bài nộp. Lượt nhận ghi thẳng vào thư mục của vé, được xác minh theo manifest
rồi mới được ghi nhận; lỗi hoặc bị từ chối thì thư mục bị xoá.

## `PayloadStore` (`store.ts`)

- `create` / `path` / `remove` / `purge`: tạo, tra, xoá thư mục của một vé hoặc cả bài; ID được kiểm tra trước khi ghép đường dẫn.
- `gc`: xoá các bản bài nộp cũ đã được thay (bảng `payload_gc`) sau khi không còn lượt thu nào dùng.
- `recover` (khi khởi động): huỷ vé dở dang, hoàn tất xoá các bài đang xoá dở, khôi phục `holdings` của giảng viên,
  và xoá mọi thư mục không còn được bài hoặc bài nộp nào tham chiếu.

## Giới hạn

- Số lượt croc đồng thời của VPS theo `LIMIT_VPS_TRANSFER_SLOTS`, trong đó phát đề tối đa `LIMIT_VPS_DISTRIBUTION_SLOTS` (mặc định 10 / 10).
- Lượt nhận bị croc-engine dừng khi vượt dung lượng khai báo trong manifest.
