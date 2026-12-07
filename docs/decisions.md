# Quyết định và vấn đề đang mở

Yêu cầu nghiệp vụ gốc nằm trong `system-design.md`. Tài liệu phối hợp không tự động
thay đổi các yêu cầu đã chốt ở đó.

## Quy ước phối hợp được đề xuất cho nhóm

- Bốn vai trò A/B/C/D theo `team-plan.md`; chưa gán tên thành viên.
- Chốt hợp đồng và dựng nền chung ở M0 trước khi triển khai song song phần phụ thuộc.
- C quản lý cấu hình gốc/shared; bên sử dụng cùng review thay đổi interface.
- Kiểm chứng bằng mock và tích hợp thật phải báo cáo riêng.

## Cần chốt ở M0

| Vấn đề | Người điều phối | Trạng thái |
|---|---|---|
| Tên thành viên, thời hạn và người tích hợp/review thực tế | Nhóm | Chưa chốt |
| Package manager, phiên bản công cụ, schema library, test runner | C, phối hợp B/D | Đề xuất: D-001 |
| Hợp đồng v1 REST/WS/IPC/engine/worker | C, phối hợp A/B/D | Đề xuất: D-002 – D-006, chờ review |
| Vòng đời vé và phục hồi sau restart | D, phối hợp B/C | Đề xuất trong contracts.md, chờ D |
| Nộp lại đồng thời, lưu version và xác nhận thu bài | C, phối hợp B/D | Đề xuất: D-005 |
| Chính sách xử lý báo cáo hash sai và mật khẩu relay lộ | D, phối hợp C | Cần review thay đổi thiết kế; chưa có đề xuất |
| Quy tắc file đa nền tảng và manifest hash tổng | B, phối hợp C/D | Đề xuất: D-004 |
| Máy Mac, VPS, mạng trường và tiêu chí hiệu năng | Nhóm | Chưa xác nhận môi trường |

## Quyết định

### D-001 — Công cụ của workspace

- 2026-11-17 · **Đề xuất** · Người đề xuất: C · Review: B, D (chưa)
- Chọn: npm workspaces (npm 11), Node 24 LTS, TypeScript 6.0, zod 4 (schema dùng chung cho
  server, main, renderer), vitest 5, ESLint 10 + typescript-eslint, Fastify 5, better-sqlite3 13
  với migration SQL viết tay, CI GitHub Actions (Ubuntu, Node 24).
- Lý do: npm có sẵn, không cần cài thêm; zod chạy được ở cả trình duyệt lẫn Node, cho phép kiểm
  tra runtime ở cả hai đầu từ một định nghĩa; better-sqlite3 đồng bộ, đơn giản cho một server.
- Đánh đổi: TypeScript ghim `~6.0` vì typescript-eslint 8.73 chưa hỗ trợ TypeScript 7.
  better-sqlite3 là module native nhưng gói 13.x kèm sẵn bản build trong `prebuilds/` cho Linux
  (glibc và musl), Windows, macOS, x64 và arm64. npm 11 không chạy install script khi chưa được
  duyệt (`allowScripts`) nên `npm ci` in cảnh báo về `node-gyp rebuild` của better-sqlite3 —
  **cảnh báo này bình thường, không duyệt script đó**; duyệt sẽ bắt biên dịch lại bằng node-gyp.
  Đã kiểm chứng: sau `npm ci`, server mở được SQLite từ bản build sẵn (Linux x64).
- Ảnh hưởng: mọi gói. Khung Electron (electron-vite, React, electron-builder) do B chọn và dựng.

### D-002 — Dạng hợp đồng: định nghĩa trong mã, không chép lại trong tài liệu

- 2026-11-17 · **Đề xuất** · Người đề xuất: C · Review: A, B, D (chưa)
- Chọn: mỗi endpoint REST là một đối tượng `defineEndpoint` (method, path, quyền, schema
  params/query/body/response, mã thành công, mã lỗi). Server đăng ký route qua `registerEndpoint`,
  tự kiểm tra đầu vào và phản hồi. Client B dùng cùng đối tượng để gọi. WS là union phân biệt theo `type`.
  IPC là bảng kênh → schema đầu vào + bảng kiểu đầu ra; `window.croc` chỉ có `invoke` và `on`.
- Lý do: một nguồn sự thật, lệch hợp đồng bị bắt bằng typecheck hoặc lúc chạy.
- `shared` tách hai phần: phần dùng cho renderer (không Node.js, ESLint chặn) và `shared/node`.

### D-003 — Tên, đường dẫn và hình dạng API khác bản phác thảo system-design mục 10

- 2026-11-17 · **Đề xuất** · Người đề xuất: C · Review: B, D (chưa)
- Mục 10 cho phép builder đổi tên và hình dạng. Thay đổi so với bản phác thảo:
  - Thêm `POST /assignments/:id/upload-ticket`, `GET /my/assignments/:id`,
    `GET /assignments/:id/receipt`, `GET /tickets/:id`, `DELETE /assignments/:id/fetch`, `GET /health`.
  - Cấp lại mã kích hoạt tách thành `POST /students/:id/activation-code` (trả secret, không lặp
    lại được), `PATCH /students/:id` chỉ còn vô hiệu hoá / mở lại.
  - `POST /auth/activate` trả luôn phiên đăng nhập.
  - Nhập CSV có lỗi định dạng thì không tạo tài khoản nào.
  - WS thêm `welcome`, `ticket.updated`, `queue.position`, `assignment.published`,
    `assignment.deleted`, `seed.rejected`, `error`.
  - Trạng thái vé thêm `huy`.

### D-004 — Quy tắc manifest và mã băm tổng

- 2026-11-17 · **Đề xuất** · Người đề xuất: C (bootstrap) · Review: B, D (chưa)
- Chi tiết trong contracts.md mục "Manifest". Điểm có thể gây tranh luận: tên trùng tên dành riêng
  của Windows bị từ chối trên mọi hệ điều hành, kể cả từ tiếng Việt `con`, vì không tạo được trên
  Windows; manifest không được rỗng; giới hạn 10.000 file.
- Code phrase dạng `tu-tu-tu-NNN` với 128 từ (≈ 31 bit); khác ví dụ `sao-mai-xanh-42` ở số có 3 chữ số.

### D-005 — Phiên bản bài nộp và thu bài

- 2026-11-17 · **Đề xuất** · Người đề xuất: C · Review: D, B (chưa)
- Mỗi lần nộp thành công là một dòng `submissions`; chỉ phiên bản mới nhất còn file. Yêu cầu nộp mới
  thay vé nộp cũ; commit kiểm tra vé còn `dang_chay`. GV thu theo ID phiên bản. Chi tiết trong
  contracts.md mục "Phiên bản bài nộp".
- Cột `storage_path` của system-design mục 9 đổi thành `storage_ref`: tham chiếu mờ do worker (D) cấp.
- Cần D xác nhận: worker giữ file của phiên bản đang được thu đến khi vé `gv_thu_bai` kết thúc.

### D-006 — Code croc sinh trong croc-engine thay vì shared

- 2026-11-17 · **Đề xuất** · Người đề xuất: C · Review: B (chưa)
- README của shared ghi code croc nằm trong shared. Đề xuất chuyển sang `CrocEngine.generateCode()`
  vì định dạng phụ thuộc croc (cách relay chia phòng theo code). B kiểm chứng với croc 10.7.0.

### D-007 — Cách làm phần tài khoản (M1)

- 2026-11-17 · **Đề xuất** · Người đề xuất: C · Review: B, D (chưa)
- **Argon2id có sẵn trong Node 24** (`crypto.argon2`, có từ 24.7): không thêm thư viện native. Đã đối
  chiếu với vector kiểm thử RFC 9106 §5.3 (test tự động). Tham số tối thiểu theo OWASP: 19 MiB, 2 lượt,
  1 luồng (~20 ms mỗi lần băm trên máy phát triển). Lưu dạng PHC nên đổi thư viện sau này vẫn đọc được.
- **Token phiên và mã kích hoạt băm bằng SHA-256**, không dùng Argon2: đây là bí mật ngẫu nhiên entropy
  cao (256 bit / 60 bit, mã sống 14 ngày, có giới hạn tần suất), không đoán theo từ điển được; nhập
  100 SV không phải chạy 100 lần Argon2.
- **Giới hạn tần suất theo (tài khoản + nhóm IP)**; bộ đếm trong bộ nhớ, mất khi khởi động lại.
  *Sửa sau review M0–M3 (2026-11-17):* bản đầu bỏ hẳn giới hạn theo IP để không khoá cả lớp chung NAT,
  nhưng như vậy không có gì chặn dò hàng loạt từ một nguồn (và IPv6 đổi địa chỉ trong dải /64 tuỳ ý).
  Nay: IPv6 đếm theo dải /64; thêm trần cao 1000 lần sai / 5 phút theo nhóm IP (xa mức cả lớp gõ sai);
  Argon2 chạy tối đa 2 lượt cùng lúc, hàng chờ 64 (thread pool libuv dùng chung với thao tác file).
- **Tiết lộ tối thiểu**: `ACCOUNT_DISABLED` chỉ báo khi mật khẩu đúng. `ACCOUNT_NOT_ACTIVATED` có tiết lộ
  MSSV tồn tại nhưng chưa kích hoạt — chấp nhận vì danh sách MSSV vốn không bí mật và SV cần biết để kích hoạt.
- Kích hoạt lại (sau khi GV cấp lại mã) thu hồi mọi phiên cũ; mật khẩu cũ vẫn dùng được đến khi kích hoạt lại.
- `POST /auth/logout` đổi sang `auth: 'none'` (xem contracts.md, bảng phiên bản).
- CLI không nhận mật khẩu qua tham số dòng lệnh (lộ trong lịch sử shell và danh sách tiến trình).

### D-008 — Bài tập và nhập code (M2, phía C)

- 2026-11-17 · **Đề xuất** · Người đề xuất: C · Review: D, B (chưa)
- Tạo bài: ghi bài trước (vé của D tham chiếu `assignments` qua khoá ngoại) rồi mới mở vé `gv_tai_len`;
  mở vé lỗi thì xoá bài, để không có bài treo mà GV không tải lên được.
- Xoá bài: gọi `purgeAssignment` của D (huỷ vé, báo seeder, xoá file) TRƯỚC, xong mới xoá dữ liệu; D lỗi
  thì bài còn nguyên để GV xoá lại, tránh trường hợp xoá dữ liệu mà file vẫn nằm trên VPS.
- Phân chia ghi dữ liệu với D: C ghi `assignments.status/published_at/storage_ref` (qua `onUploadStored`)
  và `participants.received_*` (qua `onFetchVerified` — bổ sung vào interface). D ghi `holdings` và gửi
  WS `assignment.published` sau khi `onUploadStored` trả về. `stats.seeding` lấy từ `SeedingStats` của D.
- Thêm cột `assignments.storage_ref` (migration 2): tham chiếu mờ tới bản đề trong kho, do worker cấp.
- Server chạy được trước khi có D: mặc định `unavailableTicketIssuer` (tạo bài → 503 có thông báo rõ);
  `DEV_FAKE_TRANSFERS=true` dùng vé giả, bài tự phát hành sau ~1 giây, log cảnh báo khi khởi động —
  chỉ để A/B thử giao diện với server thật, không bao giờ bật trên VPS.

### D-009 — Nộp bài, phiên bản và thu bài (M3, phía C)

- 2026-11-17 · **Đề xuất** · Người đề xuất: C · Review: D (chưa)
- **Commit phiên bản nguyên tử**: `onSubmissionStored` chạy trong một transaction SQLite đồng bộ: kiểm vé
  `nop_bai` còn `dang_chay` và khớp (bài, SV) → ghi phiên bản mới → bỏ `storage_ref` của bản cũ → chuyển vé
  sang `xong` và ghi `tickets.submission_id`. C ghi vào bảng `tickets` (của D) ở bước cuối để việc kiểm
  vé và commit không thể bị chen giữa; D không cần tự chuyển vé nộp bài sang `xong`.
- **An toàn khi D thử lại**: gọi lặp cho vé đã commit trả lại cùng biên nhận thay vì từ chối — nếu từ chối,
  worker sẽ xoá file của một phiên bản đã được ghi nhận.
- **Mã băm tổng do C tự tính** từ manifest (bỏ `manifestHash` khỏi sự kiện), một nguồn duy nhất.
- **Sửa quy tắc "một vé chưa kết thúc"**: khoá theo loại vé (bài / (SV, bài) / phiên bản bài nộp). Quy tắc
  cũ "(bên nhận, bài, loại vé)" sẽ khiến GV thu bài của SV này huỷ vé thu bài của SV khác, và vé nộp của
  SV này huỷ vé nộp của SV khác (bên nhận đều là VPS).
- **Không tiết lộ biên nhận**: SV chưa tham gia / chưa nộp → `NOT_FOUND`; nộp vào bài chưa tham gia →
  `NOT_PARTICIPANT` (theo hợp đồng; ID bài là UUID không đoán được).
- `DEV_FAKE_TRANSFERS=true` giờ tự hoàn tất cả tải đề, nộp bài và thu bài (không truyền file).

### D-010 — Sửa tích hợp trên nhánh frontend

- 2026-11-21: người dùng giao tạo nhánh frontend chứa C/D và sửa vấn đề tích hợp.
- Dùng `codex/frontend` từ `origin/D_role@7812ecd`, đã chứa `C/Backend@1e0ab59`.
- Backend đơn tiến trình dùng lock theo bài trên cùng Db; không giữ transaction SQLite
  qua await. Issuer trả sau khi đăng ký vé, không chờ callback hoàn thành.
- Migration 3 giữ dấu xoá và hàng đợi dọn payload qua restart. Phần worker tương lai phải
  sử dụng gate/GC chung; không tuyên bố đã có truyền file hoặc phục hồi filesystem thật.
- Callback upload trả kết quả chấp nhận và ref đã commit; callback thu kiểm vé và kết thúc
  vé trong transaction. REST/WS/IPC không đổi hình dạng; interface nội bộ C–D có thay đổi.
- Docker build context là gốc workspace; runtime user UID 1000. CI thêm test Compose/build image.
- Chưa thay chính sách báo sai hash, mật khẩu relay hoặc reconnect chưa có consumer thật.
- Chưa có review của thành viên C/D/B; cần đọc bản sửa này trước khi tích hợp worker.

### D-011 — Bên nhận croc chờ bên gửi vào relay trước

- 2026-11-30, đã làm trên `maybe-final`, chờ B/D review.
- croc 10.7.0 hỏng bắt tay ở cả hai bên khi bên nhận vào phòng relay trước (đã thử qua relay
  VPS và relay cục bộ). Worker nhận ngay khi cấp vé nên tải đề và nộp bài luôn hỏng.
- Chọn tín hiệu sẵn sàng thay vì chờ cố định theo dung lượng: croc băm file trước khi vào relay
  nên thời gian phụ thuộc tốc độ đĩa. Mốc sẵn sàng lấy từ dòng `connection established` của
  `croc --debug` (chỉ bật cho lượt gửi). Đầu ra debug có mật khẩu relay bị che một phần; engine
  không ghi log đầu ra croc (đầu ra thường cũng in mật khẩu relay đầy đủ trong hướng dẫn nhận).
- Chi tiết hợp đồng: `docs/handoffs/D-contract-requests.md`, mục D-CR-ready.

### D-012 — Mã hóa payload đầu-cuối

- 2026-11-30 · Người dùng giao đưa phần mã hóa từ `D_role` (commit `c22f204`, chính sách
  D-CR-e2ee trong handoff của D) vào `maybe-final`. Chưa có review hợp đồng của A/B/D.
- Mã hóa nội dung, tên/đường dẫn và manifest ở client; server lưu ciphertext cùng descriptor
  đã ký và wrapped key. Fingerprint xác minh ngoài băng: SV nhập fingerprint GV khi tham gia,
  GV nhập fingerprint từng SV đã kích hoạt khi giao đề. Payload cũ giữ plaintext (descriptor null).
- Không mang theo tài khoản vận hành, dashboard giám sát và bảng `transfer_audit` của `D_role`
  (contract v3 ở nhánh đó). Vì vậy contract ở đây là v2 và chỉ có migration 4; CSDL đã chạy
  migration 5 của `D_role` sẽ bị server này từ chối vì mới hơn mã nguồn.
- Đánh đổi: tạo bài và nộp bài bắt buộc mã hóa nên desktop 0.1.1 không làm việc được với server
  mới; phải triển khai server và desktop cùng lúc.

### D-013 — Hiển thị tốc độ truyền cho GV/SV

- 2026-11-30 · Người dùng chọn đo ở app GV/SV, không ghi phía server.
- Main đo từ tiến trình croc: tốc độ hiện tại theo cửa sổ trượt khoảng 3 giây; khi lượt croc
  xong, trung bình = số byte / thời gian croc chạy (gồm bắt tay). Gửi qua hai trường tùy chọn của
  `TransferEvent`; renderer hiện trong khung tiến trình của bài. Không thêm endpoint hay migration.

### D-014 — Hiện số file thật của đề đã mã hóa

- 2026-12-07 · Người dùng giao sửa lỗi GV/SV thấy "1 file" cho đề nhiều file sau khi có D-012.
- Server chỉ biết gói mã hóa nên không thể trả số file thật mà không lộ tên file. App desktop tự
  nhớ danh sách file thật (GV khi tạo bài, SV khi nhận đề; bài cũ không mã hóa thì lấy manifest
  server khi mở chi tiết) và ghép vào dữ liệu IPC; thêm `filesHidden` cho trường hợp chưa biết.
- Không chọn cách thêm manifest mã hóa riêng vào descriptor để SV xem trước danh sách file: phải
  đổi REST/descriptor đã ký và migration; có thể làm sau nếu cần.
- Biên nhận của SV làm cùng cách: máy SV nhớ danh sách file của bản đã nộp theo mã bài nộp.
- Giới hạn: máy chưa nhận đề (hoặc GV đăng nhập máy khác) thấy "Gói mã hóa"; dòng danh sách của
  bài cũ không mã hóa cũng vậy cho tới khi mở chi tiết. Biên nhận của bản nộp từ máy khác (hoặc
  bài cũ không mã hóa) cũng hiện "Gói mã hóa". Bảng bài nộp của GV không hiện số file nên
  `submissions.list` giữ nguyên số liệu server.

### D-015 — Log tiến trình chính của app desktop

- 2026-12-07 · Người dùng giao sau khi app GV tự thoát giữa lúc thu bài trong 1/22 lần chạy e2e mà
  không để lại dấu vết (lỗi khởi động bị nuốt bởi `app.exit(1)`, không có log).
- Ghi `logs/main.log` trong thư mục dữ liệu app, đồng bộ, tối đa 1 MB + một bản cũ. Chỉ sự kiện vòng
  đời và lỗi, che chuỗi dài giống bí mật; UUID và đường dẫn được giữ để tra cứu.
- Dùng `uncaughtExceptionMonitor` để không đổi hành vi mặc định của Electron; thêm listener
  `unhandledRejection` không đổi hành vi vì tiến trình chính Electron chỉ cảnh báo (đã thử).
- Chưa có nút mở thư mục log trong giao diện; người dùng tự mở theo đường dẫn ở README của main.

### D-016 — Bỏ xác minh fingerprint ngoài băng (thay một phần D-012)

- 2026-12-07 · Người dùng chọn bỏ hẳn: GV không nhập fingerprint từng SV khi giao đề, SV không nhập
  fingerprint GV khi tham gia; app luôn tin public key máy chủ trả, không ghim khóa (file
  `trusted-fingerprints.json` cũ bị xóa khi đăng nhập).
- Lý do: lớp nhỏ, nhập 64 ký tự hex cho từng người mỗi lần giao bài quá nặng so với rủi ro.
- Đánh đổi: ai chiếm được máy chủ có thể thay public key của một người để đọc đề và bài nộp gửi
  sau đó. Vẫn giữ: nội dung trên VPS là ciphertext, chữ ký descriptor, kiểm khóa khớp fingerprint
  trong gói, máy chủ kiểm khóa đã đăng ký và roster người nhận.
- Đã cân nhắc "tin lần đầu, chặn khi khóa đổi" (TOFU); người dùng không chọn.
- Vẫn còn: mọi SV đã kích hoạt phải đăng nhập app một lần (đăng ký khóa) trước khi GV giao đề.

### D-017 — Gỡ mã hóa đầu-cuối (thay D-012, D-014, D-016)

- 2026-12-07 · Người dùng quyết định bỏ hẳn mã hóa đầu-cuối sau khi đã bỏ xác minh fingerprint.
- Quay về thiết kế gốc: system-design mục 2 ghi "mã hoá bài nộp chỉ GV đọc được khi lưu trên VPS"
  là việc không làm. File vẫn được croc mã hóa trên đường truyền (PAKE), nhưng nằm trên VPS ở dạng
  đọc được; ai quản trị được VPS đọc được đề và bài nộp.
- REST, DTO, mã lỗi về đúng v1 (`CONTRACT_VERSION = 1`); bỏ khóa, `safeStorage` cho khóa, sao lưu
  khóa, `filesHidden` (server lại biết danh sách file thật). Giữ: đo tốc độ (D-013), kiểm phiên bản
  máy chủ, log tiến trình chính (D-015), sửa giao diện.
- Giữ migration 4 (bảng `crypto_public_keys`, cột `encryption_json` để trống) để CSDL đã chạy v2,
  như VPS hiện tại, mở được mà không mất tài khoản. Bài/bài nộp đã mã hóa trước đó (nếu có) không
  đọc được nữa; VPS hiện chưa có bài nào.
- Bộ cài desktop 0.1.1 lại dùng được với server này (cùng v1), nhưng thiếu các bản sửa của 0.2.0.

### D-018 — Tải tiếp khi lượt nhận bị ngắt

- 2026-12-07 · Người dùng giao. croc 10.7.0 tự tải tiếp khi file đích đã có đủ kích thước (croc tạo
  sẵn file, chỉ xin các đoạn 32 KB còn toàn số 0; với `--overwrite` không hỏi lại). Đã đo: tải dở
  592/1000 MB rồi tải tiếp chỉ truyền khoảng 406 MB.
- croc-engine thêm `ReceiveOptions.resume`: thư mục nhận cố định, phần dở nằm ở `.receive-partial`
  và được giữ khi lỗi (trừ `PATH_ESCAPE`, `SIZE_LIMIT_EXCEEDED`). Giới hạn dung lượng cộng thêm phần
  dở đã có. croc đặt phần dở dưới thư mục mang tên thư mục nguồn của bên gửi, nên chỉ tải tiếp được
  khi cùng loại nguồn (VPS gửi từ `<storageRef>`, máy bạn gửi từ `payload`); đổi nguồn thì nhận mới
  và engine chỉ giữ phần dở của nguồn mới nhất.
- Desktop: nhận đề dùng `partial/fetch/<mã bài>`, thu bài dùng `partial/collect/<mã bài>/<mã bài
  nộp>` trong thư mục tài khoản, nên tải tiếp được cả sau khi tắt app. Bỏ phần dở khi đã nhận xong
  (manifest đúng hay sai) và khi bài bị xoá. Bộ đo tốc độ lấy mốc đầu của lượt tải tiếp làm gốc.
- Chưa làm: tải tiếp chiều gửi (GV tải đề lên, SV nộp bài) vì bên nhận là VPS worker.

## Mẫu ghi một quyết định

- Mã / ngày / trạng thái: đề xuất, đã thống nhất hoặc thay thế.
- Vấn đề và bằng chứng.
- Phương án chọn, lý do và đánh đổi.
- Module và bên sử dụng bị ảnh hưởng.
- Người đề xuất và người review.
- Hợp đồng/migration/kiểm thử cần cập nhật.

Không đánh dấu “đã thống nhất” chỉ vì một AI tự chọn phương án ảnh hưởng cả nhóm.
