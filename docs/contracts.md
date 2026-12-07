# Hợp đồng giao tiếp

**Mã nguồn hiện dùng hợp đồng v2 (`CONTRACT_VERSION = 2`)**: v2 thêm mã hóa payload đầu-cuối và số
đo tốc độ truyền trong sự kiện IPC `transfer`. Phần này chưa được A/B/D review; xem bảng phiên bản.

**Trạng thái: hợp đồng v1 đã có định nghĩa thực thi trong mã nguồn (bootstrap M0, C, 2026-11-17)
nhưng CHƯA được các bên sử dụng review.** Chưa phần nào được coi là đã chốt. Không bắt đầu
triển khai phần phụ thuộc vào một nhóm hợp đồng khi cột "Review" của nhóm đó còn trống.

## Phiên bản

**Bản sửa tích hợp frontend 2026-11-21:** người dùng cho phép sửa C/D trên nhánh
`codex/frontend`. REST/WS/IPC giữ version 1; interface nội bộ C–D thay đổi như dưới.
Đây không phải xác nhận rằng các thành viên C/D/B đã review.

- `onUploadStored` trả `UploadCommitResult`: kiểm vé đúng loại/bài, trạng thái và hạn;
  commit bài + vé nguyên tử; retry trả `storageRef` đã lưu. D chỉ phát WS/holdings khi accepted.
- C đồng bộ create/renew/delete/submit/collect và callback bằng `withAssignmentLock`
  theo bài, dùng cùng một Db trong một tiến trình server. D không lấy lại lock bên
  trong open/purge do C gọi và không chờ callback ngay trong open/purge (tránh deadlock).
  Fetch và cleanup do D khởi tạo phải dùng lock này và `requireAvailableAssignment`.
- Migration 3 thêm `assignments.deleting`: lưu trước purge. Purge lỗi/restart vẫn chặn
  join, mở vé và commit mới; gọi lại DELETE để tiếp tục dọn, không tự mở bài trở lại.
- `openCollect` phải ghi vé đang hoạt động trước khi trả về. Commit phiên bản mới ghi
  `payload_gc` trước khi bỏ storage_ref cũ. D dùng `pendingPayloadCleanup` dưới cùng lock,
  xoá file rồi mới xoá dòng GC; nếu crash thì retry xoá file phải vô hại. Không chỉ dựa
  trên `supersededStorageRefs` trong RAM. Vé đang thu giữ file sống đến khi kết thúc.
- `onCollectConfirmed` kiểm vé/version/hạn và C kết thúc vé nguyên tử; D đọc lại vé
  để biết callback được chấp nhận trước khi phát sự kiện. Upload/submission kiểm hạn
  ngay tại commit, không chỉ trông chờ vòng quét timeout của D.
- Sau restart D vẫn phải huỷ vé chưa kết thúc, tiếp tục các bài `deleting = 1`, dọn
  hàng đợi GC và orphan payload chưa commit. Worker thực tế chưa được triển khai.

| Phiên bản | Ngày | Branch / PR | Nội dung | Trạng thái |
|---|---|---|---|---|
| v1 (đề xuất) | 2026-11-17 | `C/Backend` | Bản đầu cho REST, WS, IPC, engine, vé/worker, dữ liệu, manifest | Chờ review |
| v1 (sửa trong bản đề xuất) | 2026-11-17 | `C/Backend` | `POST /auth/logout` đổi `auth: 'any'` → `'none'` để gọi lại bằng token đã hết hạn vẫn 204 | Chờ review |
| v1 (bổ sung nội bộ server, M2) | 2026-11-17 | `C/Backend` | `TransferOutcomeHandler.onFetchVerified`; port `SeedingStats`; cột `assignments.storage_ref` (migration 2) | Chờ D review |
| v1 (sửa nội bộ server, M3) | 2026-11-17 | `C/Backend` | Khoá "một vé chưa kết thúc" theo từng loại vé; `onSubmissionStored` bỏ `manifestHash` (C tự tính), trả `supersededStorageRefs`, C chuyển vé sang `xong`; D ghi vé vào `tickets` khi mở | Chờ D review |
| v1 (bổ sung, tương thích) | 2026-11-30 | `maybe-final` | `POST /tickets/:id/sender-ready`; `TicketInfo.senderReady`; `Transfer.onReady` trong croc-engine. Bên nhận chỉ chạy croc sau khi bên gửi đã vào phòng relay (croc 10.7.0 hỏng bắt tay nếu bên nhận vào trước). Xem D-011 | Chờ B/D review |
| v2 | 2026-11-30 | `maybe-final` | Mã hóa payload đầu-cuối lấy từ `D_role` (`c22f204`), bỏ phần tài khoản vận hành: endpoint khóa công khai, `encryption` thay `manifest` khi tạo bài/nộp bài, descriptor trong DTO bài/thu bài, IPC `crypto.*`, `verifiedFingerprints`, `expectedFingerprint` (bỏ ở D-016), migration 4. IPC `TransferEvent` thêm `bytesPerSecond`, `transferStats` (tùy chọn). Xem D-012, D-013 | Người dùng giao tính năng; chờ A/B/D review |

`CONTRACT_VERSION` trong `packages/shared/src/constants.ts` phải khớp bảng này; `/health` trả về số này.

## Nguồn sự thật

Mã nguồn là nguồn sự thật. File này chỉ ghi vị trí, quy tắc ngữ nghĩa và trạng thái review;
không chép lại schema.

| Nhóm | Định nghĩa | Bên quản lý | Bên review | Review |
|---|---|---|---|---|
| REST | [`packages/shared/src/rest.ts`](../packages/shared/src/rest.ts) — đối tượng `endpoints` | C | B, D | |
| DTO, mã lỗi, hằng số | [`dto.ts`](../packages/shared/src/dto.ts), [`errors.ts`](../packages/shared/src/errors.ts), [`constants.ts`](../packages/shared/src/constants.ts), [`common.ts`](../packages/shared/src/common.ts) | C | A, B, D | |
| WebSocket | [`packages/shared/src/ws.ts`](../packages/shared/src/ws.ts) | D | B, C | |
| IPC | [`packages/shared/src/ipc.ts`](../packages/shared/src/ipc.ts) | B | A | |
| croc-engine | [`packages/croc-engine/src/types.ts`](../packages/croc-engine/src/types.ts) | B | D | |
| Vé và worker (nội bộ server) | [`apps/server/src/ports/transfers.ts`](../apps/server/src/ports/transfers.ts) | D | C, B | |
| Thống kê seeder (nội bộ server) | [`apps/server/src/ports/seeding.ts`](../apps/server/src/ports/seeding.ts) | D | C | |
| Manifest | [`packages/shared/src/manifest.ts`](../packages/shared/src/manifest.ts), [`node/manifest-fs.ts`](../packages/shared/src/node/manifest-fs.ts) | B, C | D | |
| Schema CSDL | [`apps/server/src/db/migrations.ts`](../apps/server/src/db/migrations.ts) | C | D | |
| Mã hóa payload / khóa công khai | [`packages/shared/src/crypto.ts`](../packages/shared/src/crypto.ts), `rest.ts`, `dto.ts`, `ipc.ts`; cài đặt ở [`apps/desktop/src/main/encryption.ts`](../apps/desktop/src/main/encryption.ts), [`apps/server/src/crypto.ts`](../apps/server/src/crypto.ts) | C; B cung cấp crypto phía client | A, B, D | |

Người review ghi tên + ngày vào cột "Review" khi đồng ý, hoặc ghi đề xuất sửa vào
`docs/handoffs/<vai-tro>-contract-requests.md`.

## Mock và fixture dùng chung

| Thứ | Vị trí | Dùng cho |
|---|---|---|
| Dữ liệu mẫu đúng schema | `@croc-classroom/shared/fixtures` | Mọi bên; test `contracts.test.ts` kiểm tra từng mẫu |
| Mock `window.croc` trong bộ nhớ | `@croc-classroom/shared/mocks` → `createMockCrocApi()` | A làm giao diện khi chưa có main/preload |
| Engine giả ghép send/receive cùng tiến trình | `@croc-classroom/croc-engine/testing` → `createLoopbackEngine()` | B, D test khi chưa có engine thật |
| TicketIssuer giả | `apps/server/src/testing/fake-ticket-issuer.ts` | C test nghiệp vụ khi chưa có dịch vụ vé của D |

Kết quả chạy với mock không chứng minh luồng thật. Thông tin đăng nhập trong fixture là giả.

## Quy tắc ngữ nghĩa chung

**Dữ liệu**
- ID: UUID do server sinh. Client coi là chuỗi mờ.
- Thời gian: chuỗi ISO 8601 UTC có `Z`. Server lưu UTC; app hiển thị theo giờ máy.
- MSSV so sánh sau khi bỏ khoảng trắng hai đầu và viết hoa (`normalizeMssv`).
- Code phrase dạng `tu-tu-tu-NNN` (≈ 31 bit), không phân biệt hoa thường; client gõ lỏng được
  chuẩn hoá bằng `normalizeCodePhrase`.
- Mã kích hoạt Crockford base32 `XXXX-XXXX-XXXX`; so sánh sau `normalizeActivationCode`.

**Payload mã hóa đầu-cuối (v2)**
- Bài và bài nộp mới bắt buộc có encrypted descriptor; bản ghi cũ có descriptor `null` là
  legacy/plaintext và không được hiển thị như đã mã hóa. Không tự chuyển đổi bản cũ.
- Client mã hóa nội dung, tên/đường dẫn và manifest plaintext thành một gói `CROCPAY1`
  (AES-256-GCM); descriptor ký Ed25519; khóa dữ liệu bọc cho từng người nhận bằng
  X25519 + HKDF-SHA256. Server chỉ lưu manifest ciphertext, kiểm tra key đã đăng ký, chữ ký,
  fingerprint và roster nhưng không thể kiểm tra manifest plaintext.
- Khóa riêng chỉ ở desktop (Electron `safeStorage`). Private key và recovery phrase không đi
  qua API hay log server.
- Từ D-016, client tin public key mà server trả, không xác minh fingerprint ngoài băng và không
  ghim khóa. IPC bỏ `verifiedFingerprints` (`assignments.create`), `expectedFingerprint`
  (`student.join`) và kênh `crypto.roster`.
- Tiêu đề/mô tả bài, tài khoản, thời điểm và metadata truyền tải vẫn hiển thị với server.
- Client từ chối giải mã khi thiếu wrapped key, sai fingerprint/chữ ký hoặc xác thực
  ciphertext thất bại. SV kích hoạt sau lúc phát hành không join được bài đã mã hóa.

**Tốc độ truyền (IPC, v2)**
- Main đo ở chính máy GV/SV cho mọi lượt croc (tải đề, nhận đề, nộp bài, thu bài, chia sẻ).
  `bytesPerSecond` chỉ có khi `phase = transferring`, tính trên cửa sổ trượt khoảng 3 giây với
  mốc 0 byte lúc croc bắt đầu làm mẫu đầu, và bỏ qua khi khoảng đo ngắn hơn 250 ms (croc chỉ báo
  khi số byte tăng và hay báo theo cụm, nên file nhỏ có thể không có).
- `transferStats` có từ khi lượt croc thành công: `bytes` là số byte qua croc (gói mã hóa,
  không phải dung lượng plaintext), `durationMs` tính từ lúc croc chạy nên gồm thời gian bắt
  tay; lượt nhận đề thử lại thay bằng số đo mới. Đây là số đo phía client, server không lưu.

**Nội dung đề hiển thị (IPC, v2)**
- Server chỉ thấy gói mã hóa nên `fileCount`/`totalSize`/`manifest` trong DTO bài tập là của một
  file `payload.bin`. Các kênh IPC trả bài tập (`assignments.list/get/create/update`,
  `student.join/listAssignments/getAssignment`) thêm `filesHidden` (bắt buộc): main thay ba trường
  trên bằng danh sách file thật khi máy đã biết (GV từ lúc tạo bài, SV sau khi nhận và giải mã đề;
  lưu ở `contents/<assignmentId>.json` trong thư mục tài khoản) và đặt `filesHidden = false`.
  Chưa biết thì giữ số liệu gói mã hóa và `filesHidden = true`; renderer hiện "Gói mã hóa".
- `student.getReceipt` trả `Receipt` kèm `filesHidden` theo cùng quy tắc: máy SV nhớ danh sách
  file thật của bản nộp ở `submission-contents/<submissionId>.json` khi nhận được biên nhận.
  `manifestHash` giữ nguyên (mã băm manifest gói mã hóa mà server xác nhận).
- Chỉ đổi IPC, không đổi REST hay `CONTRACT_VERSION`. Xem D-014.

**Lỗi REST**
- Body lỗi luôn là `{ error: { code, message, details? } }`; HTTP status theo `ERROR_HTTP_STATUS`.
- `VALIDATION_FAILED` liệt kê mọi trường sai của params/query/body cùng lúc trong `details`.
- Tài nguyên không thuộc quyền người gọi trả `NOT_FOUND`, không tiết lộ sự tồn tại.
- Code phrase sai hoặc bài chưa phát hành đều trả `CODE_PHRASE_INVALID`.
- Đăng nhập: không có tài khoản hoặc sai mật khẩu → `INVALID_CREDENTIALS`; SV chưa kích hoạt →
  `ACCOUNT_NOT_ACTIVATED`; `ACCOUNT_DISABLED` chỉ trả khi mật khẩu đúng. Kích hoạt: sai/hết hạn/đã
  dùng mã hoặc MSSV không có đều là `ACTIVATION_INVALID`.
- `RATE_LIMITED` có `details.retryAfterSeconds`. Đếm sai theo (tài khoản + nhóm IP), cộng thêm trần
  1000 lần sai / 5 phút theo nhóm IP cho đăng nhập + kích hoạt. Nhóm IP: IPv4 giữ nguyên, IPv6 theo dải /64.
  Server bận băm mật khẩu (hàng chờ đầy) cũng trả `RATE_LIMITED`.
- POST không có body: client được gửi hoặc không gửi `Content-Type: application/json`; body rỗng coi như không có body.
- Tạo bài: manifest sai cú pháp/đường dẫn → `VALIDATION_FAILED` (`details` chỉ vị trí); quá số file →
  `MANIFEST_INVALID`; quá dung lượng → `PAYLOAD_TOO_LARGE`; không mở được vé → lỗi của dịch vụ vé
  (thường `CAPACITY_EXHAUSTED`) và bài KHÔNG được tạo.
- `/join`: nhập sai code tính vào giới hạn 10 lần / 5 phút / (SV + nhóm IP), chỉ xoá khi vào bài MỚI (vào lại
  bài đã tham gia không xoá bộ đếm); code sai định dạng là
  `VALIDATION_FAILED` và không tính. Đủ `maxStudentsPerAssignment` → `ASSIGNMENT_FULL` (SV đã tham gia vẫn vào lại được).
- Thống kê bài: xem chú thích `AssignmentStatsSchema` trong `dto.ts` (`late` tính theo bản nộp mới nhất).
- Server kiểm tra phản hồi theo schema trước khi gửi (`VALIDATE_RESPONSES`); lệch hợp đồng thành `INTERNAL`.

**Xử lý yêu cầu lặp**
- `POST /auth/logout`, `DELETE /assignments/:id/fetch`: gọi lại vô hại.
- `POST /join`: đã tham gia thì trả lại cùng thông tin.
- `POST /students/import`: MSSV đã tồn tại bị bỏ qua và báo lại (mã kích hoạt chỉ trả một lần).
- Mỗi khoá chỉ có một vé chưa kết thúc; yêu cầu mới huỷ vé cũ cùng khoá (`huy`, lý do `superseded`)
  rồi cấp vé mới. Khoá: `/upload-ticket` (gv_tai_len) → bài; `/submit` (nop_bai) → (SV, bài);
  `/fetch` (phat_de) → (SV, bài); `/collect` (gv_thu_bai) → phiên bản bài nộp — nên GV thu bài của
  nhiều SV cùng lúc không huỷ lẫn nhau. (Sửa ở M3: bản trước ghi "(bên nhận, bài, loại vé)", sai với
  `nop_bai` và `gv_thu_bai`.)
- `POST /tickets/:id/result`: báo lặp cùng kết quả trả trạng thái hiện tại. Báo khác kết quả
  sau khi vé đã kết thúc trả `TICKET_STATE_INVALID`.
- `POST /assignments` không chống tạo trùng; GV xoá bài thừa.

**Vé** (D quản lý vòng đời)
- Trạng thái: `cho` → `dang_chay` → `xong` | `loi` | `het_han` | `huy`; hoặc `cho` → `het_han` | `huy`.
  Trạng thái kết thúc là cuối cùng. `huy` là bổ sung so với system-design mục 9.
- Hạn vé = `ticketLifetimeMs(bytes)` = max(2 phút, dung lượng / 100 KB/s).
- Ai xác nhận thành công:

  | Loại | Gửi → nhận | Xác nhận thành công |
  |---|---|---|
  | `gv_tai_len` | GV → VPS | Worker xác minh manifest và lưu vào kho (`onUploadStored`) |
  | `nop_bai` | SV → VPS | Worker xác minh và C commit trong transaction (`onSubmissionStored`) |
  | `phat_de` | nguồn → SV | SV báo `succeeded` sau khi xác minh manifest |
  | `gv_thu_bai` | VPS → GV | GV báo `succeeded` sau khi xác minh (`onCollectConfirmed`) |

  Báo cáo của bên gửi chỉ để tham khảo, không bao giờ xác nhận VPS đã lưu file.
- Server khởi động lại: mọi vé chưa kết thúc chuyển `huy` (lý do `server_restart`), dọn `tmp/`.

**Phiên bản bài nộp** (C)
- Mỗi lần nộp thành công là một dòng `submissions` với `version` = lớn nhất + 1, gán trong
  transaction khi worker báo đã lưu. Bản mới chỉ thay bản cũ sau khi đã xác minh.
- Trong cùng transaction đó C kiểm tra vé `nop_bai` khớp (bài, SV) và còn `dang_chay`, tự tính mã băm
  tổng từ manifest, rồi chuyển vé sang `xong` và ghi `tickets.submission_id`. Gọi lặp cho vé đã commit
  trả lại cùng biên nhận (an toàn khi D thử lại).
- Vé `nop_bai` bị thay bằng vé mới (hoặc hết hạn) trong lúc worker đang xác minh thì kết quả bị từ chối
  (`ticket_not_active`) và worker xoá bản vừa lưu. Vì mỗi SV chỉ có một vé nộp đang chạy cho một
  bài, các phiên bản không thể commit lẫn thứ tự.
- Commit thành công trả `supersededStorageRefs`: D xoá file của bản cũ khi không còn vé `gv_thu_bai` dùng chúng.
- Chỉ phiên bản mới nhất còn file (`storage_ref`). GV thu theo `submissionId` của một phiên bản cụ
  thể; phiên bản đã bị thay trả `SUBMISSION_SUPERSEDED`. `collected_at` gắn với đúng phiên bản đó.
- Đổi hạn nộp không tính lại cờ trễ của các bản đã nộp.

**Manifest**
- Đường dẫn tương đối, dấu `/`, Unicode NFC. Cấm `.`/`..`, đường dẫn tuyệt đối, ký tự điều khiển,
  `\ < > : " | ? *`, tên kết thúc bằng dấu cách hoặc dấu chấm, tên dành riêng của Windows.
- Không trùng khi bỏ qua hoa thường; một đường dẫn không vừa là file vừa là thư mục cha.
- Chỉ có file thường; symlink bị từ chối khi tính, coi là thừa khi xác minh; thư mục rỗng không truyền.
- Khi xác minh, hai file trên đĩa trùng đường dẫn sau chuẩn hoá NFC (ví dụ `Đề.txt` NFC và NFD — Linux,
  Windows cho phép) bị báo `duplicate` và không đạt: không để file giả lọt qua dưới tên giống hệt.
- Giới hạn số file: `maxManifestFiles` (mặc định 10.000).
- Mã băm tổng: SHA-256 của `croc-classroom-manifest-v1\n` nối các dòng `<sha256> <size> <path>\n`
  sắp theo byte UTF-8 của đường dẫn. Giá trị tham chiếu nằm trong `manifest-fs.test.ts`.
- Quy ước gốc bộ file khi truyền: B định nghĩa trong croc-engine. Yêu cầu: sau `receive` thành công,
  file nằm ngay dưới `outDir` theo đúng đường dẫn trong manifest.

**IPC**
- `window.croc.invoke(channel, input)` luôn trả `IpcResult`, không ném lỗi. `on(event, listener)` trả
  hàm huỷ đăng ký.
- Renderer không nhận token, mật khẩu relay, code croc. Không gửi đường dẫn file: chọn qua
  `dialog.pickPayload` để nhận `selectionId`.
- Chỉ báo "đã nộp" khi sự kiện `transfer` của lượt nộp có `receipt`.

## Vấn đề còn mở

| Vấn đề | Đề xuất trong v1 | Còn thiếu | Người chốt |
|---|---|---|---|
| Xin lại vé tải đề, trạng thái phát hành, biên nhận sau mất kết nối | `POST /assignments/:id/upload-ticket`, WS `assignment.published`, `GET /tickets/:id`, `GET /assignments/:id/receipt` | Review | C, D |
| Báo bài phát hành / bị xoá, huỷ vé, dọn cache | WS `assignment.published`, `assignment.deleted`; `TicketIssuer.purgeAssignment` | Review | D, B |
| Thu đúng phiên bản, nộp đồng thời, kết quả đến lệch thứ tự | Xem "Phiên bản bài nộp"; C đã triển khai và test (M3) với vé giả | D xác nhận worker giữ file phiên bản đang thu đến khi vé kết thúc, và xoá `supersededStorageRefs` sau đó | C, D |
| Nguồn xác nhận thành công từng loại vé | Bảng trong mục "Vé" | Review | D, C |
| Giải phóng slot đúng một lần, kết quả lặp, phục hồi sau restart | Trạng thái kết thúc là cuối cùng; restart → `huy` | Cách D cài đặt bể tiến trình | D |
| **Báo cáo sai hash** | Chưa đề xuất; `holdings.banned` có sẵn nhưng chưa dùng | Chính sách thay cho "cấm vĩnh viễn" của system-design 7.4 | D, cả nhóm |
| Tên file hoa/thường, tên không hợp lệ, symlink, số file | Xem "Manifest" | Review | B, C, D |
| **Mật khẩu relay bị lộ** | Chưa đề xuất | Cách đổi mật khẩu relay và giới hạn thu hồi | D, cả nhóm |
| Lượt truyền treo giữ slot VPS đến hết hạn (đề 1 GB ≈ 2,9 giờ) | Chưa đề xuất | Huỷ khi tiến trình không tăng sau một khoảng thời gian | D, B |
| Định dạng code croc và cách relay chia phòng | `CrocEngine.generateCode()` | B kiểm chứng với croc 10.7.0 khi nhiều lượt chạy song song | B |
| Tiêu chí hiệu năng và thử LAN thật | Chưa đề xuất | Con số đo được | Cả nhóm |
| Review contract v2 (E2EE, số đo tốc độ, `filesHidden`) và thử đa máy/VPS | Đã có trên `main` (2026-12-07, chưa push); server v2 đã chạy trên VPS `103-179-172-232.sslip.io` | Review A/B/D; E2E qua VPS với dữ liệu mã hóa | A, B, D |

## Quy trình thay đổi

Đề xuất trong `handoffs/<vai-tro>-contract-requests.md`, ghi old/new, lý do, bên ảnh hưởng,
phương án tương thích/migration và test. C điều phối review; bên sử dụng phải biết thay đổi.
Merge hợp đồng vào nền chung trước, rồi cập nhật bên cung cấp và bên sử dụng. Thay đổi
không tương thích thì tăng `CONTRACT_VERSION` và thêm dòng vào bảng phiên bản.
