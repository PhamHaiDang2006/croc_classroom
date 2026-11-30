# apps/server/src/distribution

Phân phối đề và điều phối mọi lượt truyền: cấp vé, chọn nguồn, theo dõi seeder đang online qua WebSocket, hàng đợi,
và chạy croc phía VPS cho các lượt có VPS tham gia.

Thiết kế: mục 6, 7.4 và 10 (phần WebSocket) trong [system-design.md](../../../../docs/system-design.md).

## Cấu trúc

| File | Việc |
|---|---|
| `service.ts` | `Distribution` (triển khai `TicketIssuer`): vé, chọn nguồn, hàng đợi, worker croc, kết quả vé, route REST |
| `peers.ts` | `Peers`: WebSocket `/ws`, xác thực, heartbeat, seeder đang online, gửi/nhận thông điệp |

## Hành vi

- **WebSocket `/ws`:** xác thực bằng token phiên và subprotocol; nhận `hello { localSubnets }`; heartbeat 15 giây,
  kết nối chết bị cắt; phiên bị thu hồi hoặc tài khoản bị vô hiệu hoá thì đóng kết nối.
- **Seeder:** giữ trong bộ nhớ (kết nối, IP công khai, subnet LAN, các bài đang chia sẻ, số lượt đang phục vụ).
  Chỉ nhận `seed.announce` khi user có bản ghi `holdings` đã xác minh và không bị cấm với bài đó.
- **Chọn nguồn** cho `POST /assignments/:id/fetch`:
  1. Seeder rảnh **cùng IP công khai VÀ cùng subnet LAN**, ưu tiên người ít được dùng gần đây nhất.
  2. VPS, nếu còn lượt phát đề.
  3. Seeder rảnh bất kỳ qua Internet.
  4. Hàng đợi theo thứ tự đến; khi có nguồn rảnh thì gửi `ticket.ready`, trong lúc chờ gửi `queue.position`.
- Seeder được mời bằng `serve.request` và phải `serve.accept` trong thời hạn cấu hình; quá hạn thì thử nguồn khác.
- Nguồn lỗi hai lần (mất kết nối, sai manifest, hết hạn) bị tạm loại khỏi bài đó trong 60 giây.
- **Vé:** code croc sinh bằng `CrocEngine.generateCode()` và không lưu vào CSDL; hạn vé tính theo dung lượng
  (`ticketLifetimeMs`). Vé hết hạn thì gửi `ticket.cancel` cho hai bên và giải phóng lượt.
- Bên nhận chỉ bắt đầu sau khi bên gửi báo đã giữ phòng relay (`POST /tickets/:id/sender-ready`), vì croc 10.7.0
  lỗi bắt tay nếu bên nhận vào trước.
- **Kết quả:** `POST /tickets/:id/result` và `serve.result` cập nhật vé; người nhận đề xác minh xong thì được thêm vào
  `holdings`. Lượt VPS nhận (tải đề, nộp bài) được xác minh theo manifest rồi mới giao cho `TransferOutcomeHandler`.
- Khởi động lại: vé đang chạy bị huỷ với lý do `server_restart`, file tạm được dọn (xem [`vps-worker`](../vps-worker/README.md)).
- Không gửi IP của máy này cho máy khác.

## Kiểm thử

- `apps/server/test/transfer-lifecycle.test.ts`, `apps/server/test/distribution-ready.test.ts`.
- Luồng thật với relay và hai app Electron, gồm hàng đợi, hết hạn vé và chia sẻ lại: [`tests/e2e`](../../../../tests/e2e/README.md).
- Chưa có bộ test bảng tình huống riêng cho chọn nguồn theo LAN / CGNAT.
