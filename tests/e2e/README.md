# tests/e2e

Kiểm thử đầu–cuối với server, relay và nhiều app (hoặc client chạy không giao diện) cùng lúc.

Thiết kế: mục 2 (chống mục tiêu), 7, 14 và 15 trong [system-design.md](../../docs/system-design.md).

## Trạng thái

`classroom.mjs` là harness E2E local: chạy server và worker thật, croc relay
loopback, cùng hai app Electron (giảng viên và sinh viên). Harness tạo DB, tài
khoản và file trong thư mục tạm, dùng mật khẩu relay ngẫu nhiên rồi dọn thư mục
khi kết thúc. Cần các cổng TCP `29881`–`29885` đang trống.

Lệnh chạy sau khi build:

```powershell
npm run build
node tests/e2e/classroom.mjs
```

Lần chạy gần nhất: Windows x64, Node 24.11.1; lệnh trên chạy đến hết với kết quả
đạt cho upload, xác minh/publish, sinh viên nhận file qua relay thật, biên nhận
hai phiên bản bài nộp, giảng viên thu bài, seeder, xoá bài, giới hạn slot, hàng
đợi và hết hạn vé. Đây là **kiểm thử thật trên một máy qua loopback**; không
chứng minh kết nối LAN, firewall, VPS, nhiều máy hoặc nhiều hệ điều hành.
Harness tự xác nhận fingerprint bằng fixture local, không kiểm thử UX xác minh
fingerprint ngoài băng.

`node --test tests/e2e/deploy.test.mjs` chỉ kiểm tra cấu hình Compose qua Docker
Compose CLI với giá trị giả; không cần Docker daemon và không thay thế E2E.

## Bộ tình huống vé và worker còn cần kiểm thử

Dùng interface thật; không xem `FakeTicketIssuer` của C là implementation của D.
Các tình huống sau chưa được bao phủ bởi `classroom.mjs` và chưa được đánh dấu đạt:

| Tình huống | Kết quả cần kiểm tra |
|---|---|
| Hai yêu cầu nộp cùng SV/bài | Vé mới thay vé cũ; callback vé cũ không tạo phiên bản. |
| Thu bài của hai SV cùng lúc | Hai vé khác phiên bản không huỷ lẫn nhau. |
| Vé nộp đã commit, callback lặp | Cùng biên nhận, không thêm version hoặc dọn file đang dùng. |
| Kết quả đến sau timeout/huỷ | Không commit hoặc phát hành sai; slot được giải phóng đúng một lần. |
| Thu v1 trong khi v2 được commit | File v1 còn đến khi lượt thu kết thúc; sau đó dọn được an toàn. |
| Queue FIFO, VPS đầy, seeder rảnh/bận | Đúng thứ tự chọn nguồn, không vượt slot; huỷ không làm kẹt hàng đợi. |
| `serve.accept` muộn hoặc lặp | Không cấp lại slot, không đánh thức sai vé. |
| Restart và reconnect | Vé chưa kết thúc được huỷ theo hợp đồng; dọn tạm và đồng bộ lại, không giữ slot mãi. |
| Manifest sai hoặc vượt giới hạn nhận | Không đưa file chưa xác minh vào kho, dọn file tạm. |
| Xoá bài đồng thời có lượt truyền | Không còn lượt/vé/file phát sinh sau khi xoá hoàn tất; retry và restart an toàn. |

## Việc cần làm

- [ ] Môi trường kiểm thử:
  - [x] Server, worker, relay loopback và hai client Electron local qua `classroom.mjs`.
  - [ ] Docker Compose chạy server và relay trên máy cục bộ.
  - [ ] Nhiều máy với IP công khai/subnet LAN có thể kiểm soát.

## Kịch bản

- [x] Giảng viên tạo bài; code phrase chỉ hoạt động sau khi worker local xác minh đề.
- [x] Sinh viên nhận đề từ worker local qua relay Croc thật.
- [x] Nộp hai phiên bản, kiểm tra biên nhận và giảng viên thu file đã giải mã.
- [x] Kiểm tra seeder có xác thực, hàng đợi một slot, hết hạn vé và xoá bài.
- [ ] Sinh viên 2 cùng LAN nhận đề từ sinh viên 1.
- [ ] Hai máy cùng IP công khai nhưng khác subnet thì **không** được ghép là cùng LAN.
- [ ] File từ seeder sai manifest: phát hiện và fallback; chỉ loại/cấm nguồn theo chính sách có bằng chứng đã được duyệt.
- [ ] Seeder tắt máy giữa chừng: vé hết hạn, sinh viên nhận lại từ nguồn khác.
- [ ] VPS đã đầy phiên: dùng seeder qua Internet, hoặc xếp hàng rồi nhận được `ticket.ready`.
- [ ] Giảng viên tắt app: sinh viên vẫn nhận đề và nộp bài được.
- [ ] Nộp bài, nộp lại, nộp trễ, nộp vượt dung lượng; biên nhận đúng.
- [ ] Giảng viên mở app thì tự tải về bản nộp mới nhất của từng sinh viên.
- [ ] Sinh viên không xem hay tải được bài nộp của người khác.
- [ ] Tên file tiếng Việt có dấu truyền qua lại giữa Windows, macOS và Linux vẫn xác minh đúng.

## Thử nghiệm thật

- [ ] Thử trong một buổi học thật: một nhóm sinh viên ở lớp, một nhóm ở nhà.
- [ ] Đo thời gian phát đề cho cả lớp.
- [ ] Đo tỉ lệ sinh viên nhận đề qua LAN.
- [ ] Ghi lại lỗi gặp phải.

## Tiêu chí báo cáo

Không đánh dấu đạt các kịch bản LAN, firewall, VPS, nhiều hệ điều hành hoặc tải
thật khi chỉ dùng mock/container trên cùng máy. Ghi rõ kịch bản chưa chạy và lý do
trong bàn giao D; giao lỗi chức năng về đúng chủ module theo `team-plan.md`.
