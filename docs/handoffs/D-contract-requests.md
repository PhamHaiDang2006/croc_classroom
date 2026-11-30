# Yêu cầu hợp đồng của vai trò D

> Review D đối với bản tích hợp 2026-11-21. Các nguyên tắc C–D dưới đây là
> phương án D đồng ý để đưa ra review, không phải phê duyệt thay cho B hoặc C.
> Không thay schema hay triển khai phần phụ thuộc trước khi các bên thống nhất.

- Mốc: review đề xuất v1 sau khi tích hợp C/Backend
- Trạng thái: D đã đối chiếu phần lifecycle và ghi nhận các điểm còn mở; chờ B/C review
- Phiên bản hợp đồng: v1 đề xuất, chưa được các bên sử dụng chốt

## Phần D đồng ý đưa ra review

- Upload và nộp bài chỉ được báo hoàn tất sau khi worker xác minh manifest và C
  chấp nhận commit vé cùng dữ liệu nghiệp vụ; D không tự commit dữ liệu đó.
  Khi retry upload, giữ `storageRef` đã commit, không xoá nhầm file đang dùng.
  Kết quả bị từ chối thì dọn payload riêng của lượt đó.
- Dùng `withAssignmentLock` theo bài trên cùng `Db` trong một tiến trình server.
  Khi C gọi `open*`/`purgeAssignment` dưới lock, D không lấy lại lock và không
  chờ callback cần lock đó. Fetch và GC thông thường do D khởi tạo dùng cùng lock
  và kiểm tra bài khả dụng; purge xử lý riêng bài đã mang dấu `deleting`.
- `openCollect` ghi vé hoạt động trước khi trả về. File bản nộp đang được thu
  phải được giữ đến khi vé kết thúc. `payload_gc` là nguồn công việc dọn bền vững:
  dưới lock, dùng `pendingPayloadCleanup`, xoá file trước rồi mới xoá dòng GC;
  retry sau crash phải an toàn, không chỉ dựa vào `supersededStorageRefs` trong RAM.
- `onCollectConfirmed` trả `void`: D đọc lại trạng thái vé trước khi phát sự kiện
  hoàn tất. Sau restart cần huỷ vé chưa kết thúc, tiếp tục purge bài `deleting`,
  GC và dọn payload mồ côi chưa commit.
- `onFetchVerified` không tự xác thực vé hay lấy lock: D phải kiểm tra quyền,
  loại vé, bài, người nhận, trạng thái và hạn trước khi gọi; chỉ ghi holdings
  và báo thành công cho kết quả hợp lệ. Chi tiết đồng bộ với huỷ/restart cần C review.

Các nguyên tắc này khớp interface và đường xử lý C hiện có, không chứng minh
worker D đã được triển khai hoặc tích hợp thật. Xem các mục còn mở bên dưới.

## 1. Quyền xác nhận và vòng đời vé

- Hiện tại: `contracts.md` v1 đã quy định nguồn xác nhận theo loại vé, trạng thái
  cuối và xử lý lặp. Cần review việc thực thi khi worker hoàn tất đồng thời với
  huỷ, hết hạn, xin lại vé hoặc xoá bài.
- Đề xuất: mỗi vé có ID ổn định và chuyển trạng thái idempotent; worker là bên duy
  nhất xác nhận upload đề/nộp bài đã lưu trên VPS sau khi xác minh manifest. Với
  `phat_de` và `gv_thu_bai`, client bên nhận báo hoàn tất sau khi tự xác minh
  manifest; lời báo thành công của bên gửi không thay cho xác nhận của bên nhận.
- Bên ảnh hưởng: C (REST, DB, quyền), B (engine/client), D (worker, queue).
- Tương thích/migration: chốt trước khi có schema/ticket implementation; không
  thay endpoint hoặc payload đã triển khai.
- Kiểm chứng: gửi lặp cùng kết quả không tăng version/giải phóng slot hai lần;
  kết quả sai vai trò bị từ chối; restart không làm vé hoàn tất giả.

### Upload đề bị thay hoặc hết hạn

- Đã sửa trong bản đề xuất: C kiểm tra vé đúng loại/bài, trạng thái và hạn;
  transaction phát hành bài và kết thúc vé. `UploadCommitResult` phân biệt từ
  chối, commit mới và retry với tham chiếu đã commit.
- D đồng ý với hướng này, chờ C/B review; worker thật phải xử lý kết quả và
  cleanup theo phần trên. Không cần yêu cầu lại interface `void` cũ.
- Test C hiện có bao phủ vé bị thay/hết hạn, retry, vé sai và callback sau xoá;
  chưa kiểm chứng cleanup hoặc WS của worker thật.

## 2. Vé truyền và worker

- Hiện tại: C đã đề xuất `TicketIssuer`, `TransferOutcomeHandler`, `SeedingStats`
  và B có `CrocEngine` interface/loopback. Các interface chưa được B/C/D review.
- Đề xuất: C, B, D thống nhất schema request/result có `ticketId`, loại vé, bên
  gửi/nhận, assignment/submission version, manifest/dung lượng, hạn UTC và nguồn
  relay; code croc chỉ trả về tiến trình liên quan, không lưu trong DB hay log.
  Worker chỉ đưa file từ vùng tạm vào kho sau khi giới hạn dung lượng và manifest
  hợp lệ; commit kho phải nguyên tử và có thể truy vấn trạng thái sau reconnect.
- Bên ảnh hưởng: C (orchestration/DB), B (croc-engine), D (worker).
- Tương thích/migration: xác định API nội bộ và trạng thái vé cùng lúc với shared
  v1; không tạo DTO riêng trong D.
- Kiểm chứng: upload hợp lệ, hash sai, vượt dung lượng, hết hạn, hủy, gửi lại
  lệnh cùng ticket ID, restart khi đang truyền; không để file dở dang trong kho.

### Cô lập đường dẫn khi nhận

- Interface B yêu cầu `receive` không ghi ngoài `outDir`, nhưng gợi ý kiểm tra
  sau khi nhận; kiểm tra sau không ngăn được ghi ra ngoài nếu điều đó đã xảy ra.
- Đề nghị B xác định và kiểm chứng cơ chế ngăn thoát thư mục trong lúc nhận,
  kể cả đường dẫn và liên kết không an toàn; D cần bảo đảm này cho vùng tạm VPS.
  Không kết luận croc thật hiện an toàn hay không khi chưa thử.
- Bên ảnh hưởng: B (engine), D (worker). Không đổi interface hiện tại; cần B/D
  review cách thực thi trước khi dùng thật.
- Test: dữ liệu đầu vào có đường dẫn thoát và liên kết, xác nhận không tạo hoặc
  sửa file ngoài `outDir`, đồng thời trả lỗi rõ ràng.

### Giữ phiên bản đang thu và xoá bài đồng thời

- Đã sửa trong bản đề xuất: lock theo bài, dấu `deleting` bền vững và bảng
  `payload_gc` giải quyết phần đồng bộ và lưu công việc dọn ở phía C.
- D đồng ý với các trách nhiệm worker nêu trên; C quản lý schema, D quản lý kho
  và phục hồi. Cần B/C review trước khi triển khai phần phụ thuộc.
- Test C hiện có kiểm tra thu v1 đồng thời nộp v2, GC và purge lỗi rồi retry.
  Còn cần test worker thật và crash trước/sau commit, xoá file và xoá dòng GC.

## 3. WebSocket, nguồn phát và hàng đợi

- Hiện tại: `packages/shared/src/ws.ts` đã định nghĩa union theo `type`, tương quan
  theo ticket ID, heartbeat và reconnect. Cần B/C/D review ngữ nghĩa queue/slot,
  quyền gửi và thứ tự đồng bộ lại với trạng thái vé.
- Đề xuất: mỗi request/response có correlation theo ticket ID; server là nguồn sự
  thật cho lease/slot và là nơi duy nhất cấp hoặc hủy vé. `serve.accept` phải gắn
  đúng ticket và có deadline; timeout/disconnect/hủy giải phóng lease đúng một lần.
  Chốt thứ tự reconnect: v1 hiện ghi announce seed trước, sau đó đồng bộ vé;
  cần thống nhất cách tránh cấp thêm lượt khi trạng thái cũ chưa được xử lý.
- Bên ảnh hưởng: B (WS client), C (auth/session), D (distribution).
- Tương thích/migration: chốt event schema và chính sách reconnect trong shared v1
  trước khi A/B/C/D triển khai consumer.
- Kiểm chứng: LAN cùng public IP và subnet, CGNAT khác subnet, VPS đầy, hàng đợi
  FIFO, accept trễ, disconnect, restart, sự kiện trùng và hủy đồng thời.

### Thu hồi phiên WebSocket

- `SessionService.onUserSessionsRevoked` thông báo khi thu hồi mọi phiên của user;
  `revoke` và `revokeByToken` không phát thông báo đó. Không được giả định logout
  một phiên đã tự đóng WS đang mở hoặc phiên đã hết hạn được kiểm tra lại.
- Đề nghị C/D/B chốt cách kiểm tra/thu hồi theo từng session và hết hạn cho WS,
  không thay `SessionResolver` hay schema đơn phương.
- Kiểm chứng: logout một phiên chỉ đóng đúng kết nối liên quan; hết hạn và vô hiệu
  hoá tài khoản đóng kết nối phù hợp, không cho tiếp tục nhận hoặc gửi lệnh.

## 4. Báo cáo sai hash và loại nguồn

- Hiện tại: system design đề xuất cấm nguồn khi client báo sai hash; contracts.md
  ghi rõ chưa chốt và cảnh báo không cấm chỉ dựa trên cáo buộc chưa xác minh.
- Đề xuất: không cấm nguồn chỉ từ một báo cáo client. Ghi nhận kết quả và bằng
  chứng; chỉ áp dụng trạng thái loại/cấm theo chính sách được C/B/D review, có
  phân biệt lỗi truyền, lỗi xác minh độc lập và nguồn gửi sai dữ liệu.
- Bên ảnh hưởng: C (lưu trạng thái), B (xác minh ở client), D (chọn nguồn).
- Tương thích/migration: quyết định trước khi bật chính sách `banned` trong
  distribution; cập nhật system-design/contracts sau khi được duyệt.
- Kiểm chứng: client báo sai nhưng manifest hợp lệ không tự cấm nguồn; lỗi truyền
  không bị ghi nhầm là cố ý; nguồn bị loại được chọn fallback theo chính sách.

## 5. Deploy và healthcheck

- Hiện tại: C đã cung cấp `GET /health` (kiểm tra DB và trả contract version);
  Compose đã cập nhật dùng route này. Không cần thêm `/healthz`.
- Đề xuất: C review Dockerfile trong workspace, Node 24, quyền ghi `/data` và
  image/CLI. D cấu hình `RELAY_ADDRESS`, `LIMIT_*` và `TRUST_PROXY` theo server;
  relay dùng healthcheck TCP của image croc, Caddy dùng admin API nội bộ.
- Cần C xác nhận user/UID của container và quyền ghi `/data`; deploy dùng bind
  mount để sao lưu file và SQLite thuận tiện.
- Bên ảnh hưởng: C (server route), D (Compose/ops).
- Tương thích/migration: không đổi endpoint; xác nhận port, build context và
  đường dẫn trước khi chốt Dockerfile.
- Kiểm chứng: cấu hình sai/tiến trình dừng được phát hiện; health response không
  tiết lộ relay password, token hoặc đường dẫn dữ liệu.

## Review cần thiết

| Reviewer | Phạm vi | Trạng thái |
|---|---|---|
| C | REST, DB, ticket authority, health endpoint, trạng thái chia sẻ | Chưa review |
| B | croc-engine, WS client, xác minh/tiến trình | Chưa review |
| D | lifecycle C–D | Đã đối chiếu, đồng ý đưa các nguyên tắc ở trên ra review |
| D | WS, queue, relay, engine và deploy | Còn đề xuất/cần làm rõ; chưa chốt toàn bộ |

## Chính sách relay bị lộ / truyền treo

- Hiện tại: mật khẩu relay dùng chung được cấp cho client đăng nhập; thu hồi một
  phiên không tự làm mật khẩu đã biết mất hiệu lực. Timeout vé tối thiểu dựa trên
  dung lượng có thể dài nhiều giờ và chưa có ngưỡng không tiến triển.
- Đề xuất C/B/D review: khi lộ mật khẩu, điều phối dừng/cấp lại các lượt đang chạy,
  đổi đồng thời cấu hình relay/server, buộc client lấy lại cấu hình sau đăng nhập
  và thông báo giới hạn: client đã biết mật khẩu cũ còn dùng được đến lúc xoay.
  B/D thử nghiệm một ngưỡng idle timeout dựa trên tiến độ đáng tin cậy, phân biệt
  thời gian chờ ghép và đang truyền; không tự chốt trị số khi chưa có số đo.
- Ảnh hưởng/migration: B xử lý cấu hình lại/cancel, C cấp cấu hình và thu hồi
  phiên, D quản lý relay/worker. Mọi thay đổi hợp đồng cần review trước khi merge.
- Test: xoay mật khẩu khi truyền và khi client offline; client cũ thất bại rõ ràng,
  client có quyền lấy được cấu hình mới; truyền thật chậm không bị nhầm là treo.

## D-CR-ready — Bên gửi vào relay trước bên nhận (2026-11-30)

- **Bằng chứng:** croc 10.7.0 qua relay thật: bên gửi vào trước thì thành công; bên nhận vào
  trước thì cả hai bên thoát với "could not secure channel" / "problem with decoding". Worker cũ
  chạy `receive` ngay khi cấp vé nên mọi lượt GV tải đề và SV nộp bài đều hỏng sau khoảng 2 giây.
  croc băm toàn bộ file trước khi vào relay (1 GB: 2 s khi có cache, lâu hơn trên đĩa chậm), nên
  chờ một khoảng cố định không đủ tin cậy.
- **Thay đổi:**
  - croc-engine: `Transfer.onReady(listener)`; lượt `send` chạy croc với `--debug` và báo sẵn sàng
    khi croc in `connection established` (sau khi relay xác nhận phòng). Engine giả báo ngay.
  - REST: `POST /tickets/:id/sender-ready` (chỉ bên gửi là người dùng, vé đang chạy; khác bên gửi
    hoặc vé đã kết thúc → `TICKET_STATE_INVALID`, không tham gia vé → `NOT_FOUND`).
  - `TicketInfo.senderReady: boolean`.
  - Server: worker nhận (`gv_tai_len`, `nop_bai`) chờ báo sẵn sàng; worker gửi (`phat_de` từ VPS,
    `gv_thu_bai`) tự đặt `senderReady` theo `onReady` của engine.
  - Desktop: bên gửi (kể cả seeder) gọi `sender-ready` khi engine báo; bên nhận hỏi
    `GET /tickets/:id` mỗi 300 ms đến khi `senderReady`, dừng nếu vé kết thúc hoặc hết hạn.
- **Bị ảnh hưởng:** B (engine, desktop main), D (worker, vé), C (shared).
- **Tương thích:** trường và endpoint mới; client cũ không báo sẵn sàng nên lượt tải lên/nộp bài
  hết hạn thay vì hỏng ngay — vốn đã không chạy được với croc 10.7.0. Cần cập nhật app cùng server.
- **Kiểm chứng:** `packages/croc-engine/test/relay.test.ts` (relay croc thật cục bộ, gồm trường hợp
  bên nhận vào trước hỏng), `apps/server/test/distribution-ready.test.ts`,
  `apps/desktop/test/transfers.test.ts`, và chạy đầu–cuối qua VPS.
- **Trạng thái review:** chờ B và D.

## D-CR-e2ee — Mã hóa payload phía client (2026-11-30)

- **Yêu cầu/chính sách được người dùng duyệt để triển khai:** server/VPS và relay
  không thể giải mã file, tên/đường dẫn hoặc manifest plaintext. Server vẫn thấy
  ciphertext, kích thước truyền tải, thời gian, tài khoản và metadata bài như
  tiêu đề/mô tả. Người nhận hợp lệ vẫn có thể sao chép plaintext.
- Khóa riêng chỉ ở desktop, lưu bằng Electron `safeStorage`; recovery backup được
  mã hóa với cụm entropy cao do client tạo. Không gửi private key hoặc cụm này lên
  server. Key không được tự thay thế sau đăng ký.
- Trust chống tráo public key dùng xác minh fingerprint ngoài băng: SV xác minh
  fingerprint GV khi tham gia; GV xác minh fingerprint từng SV đã kích hoạt trước
  khi giao đề. SV kích hoạt sau lúc phát hành không được tham gia vì không có
  wrapped key. Server vẫn không thể ngăn từ chối/xóa/trì hoãn ciphertext.
- **Đã triển khai trong working tree:**
  - Shared contract v2 thêm public-key endpoints, encrypted payload descriptor,
    wrapped recipient keys và `encryption` ở các DTO/create/submit/collect. `CROCPAY1`
    là gói AES-256-GCM streaming; descriptor ký Ed25519; data key bọc từng người
    nhận bằng X25519 + HKDF-SHA256. Server kiểm tra chữ ký, fingerprint và roster,
    chỉ lưu manifest ciphertext.
  - Migration thêm public-key table và descriptor JSON. Bản ghi cũ có descriptor
    null được giữ ở chế độ legacy/plaintext; không tự chuyển đổi hoặc tuyên bố đã
    mã hóa. Yêu cầu tạo/nộp mới qua client yêu cầu descriptor mã hóa.
  - Desktop khởi tạo/đăng ký khóa, lưu riêng tư qua `safeStorage`, backup/restore,
    giao diện pin fingerprint, mã hóa trước upload/nộp, giải mã sau nhận/thu.
    Cache seeder chỉ giữ gói ciphertext; bản làm/thu mới được ghi plaintext sau
    khi giải mã và xác minh.
  - Server từ chối join của tài khoản không có wrapped key trong descriptor bài.
    Client kiểm giới hạn số file/dung lượng plaintext trước mã hóa; server kiểm
    giới hạn gói ciphertext.
- **Kiểm chứng trong môi trường hiện tại:** typecheck và test mục tiêu chạy dưới
  Node 24.11.1; gồm round-trip, tamper/wrong-key, chữ ký/fingerprint, late
  activation, server limits, worker callback metadata và transfer loopback.

## D-CR-operator-monitoring — Tài khoản vận hành và dashboard giám sát

- **Yêu cầu người dùng:** dashboard trong desktop app, dành cho tài khoản vận hành
  riêng; xem tài khoản giảng viên/sinh viên, phiên đang hoạt động và lịch sử 7 ngày.
- **Thay đổi đề xuất trong working tree (contract v3):** role `operator` đăng nhập
  riêng và lưu session ở bảng riêng; `GET /operator/me` khôi phục session,
  `GET /operator/monitor` chỉ cho operator; IPC `operator.monitor` đưa dữ liệu
  sang renderer. Operator không được gọi API lớp học (`auth: 'any'`).
- Migration 5 thêm `operator_accounts`, `operator_sessions`, `transfer_audit`.
  Audit ghi metadata phiên, trạng thái, tuyến, thời gian/byte, tài khoản hai đầu
  và IP server quan sát cùng provenance. Retention 7 ngày; không lưu tên file,
  nội dung, Croc code hay relay secret. Không khẳng định IP quan sát HTTP/WS là
  IP peer Croc qua relay. Peer không có byte đo server dùng manifest và đánh dấu
  tốc độ trung bình là ước tính.
- **Bên ảnh hưởng:** C quản lý shared contract, schema và tài khoản/API; B quản lý
  desktop main/IPC; A review IPC và renderer; D ghi audit từ distribution/worker.
- **Tương thích/migration:** migration cộng dồn, giữ nguyên tài khoản giảng viên/
  sinh viên; API/IPC mới additive nhưng version được nâng v2 → v3 do thêm role
  và contract mới. Cần build đồng thời server và desktop v3; CLI tạo operator.
- **Kiểm chứng:** test đăng nhập/quyền tách biệt, IP provenance, audit khi transfer
  loopback kết thúc, ước tính peer, phân trang và pruning quá 7 ngày; còn cần review
  vai trò và tích hợp trên server/VPS thật.
  Chưa chạy `npm run check` toàn workspace hoặc E2E đa máy/qua VPS; mock không
  chứng minh ứng dụng production đã tích hợp. Xem kết quả ở bàn giao A/B/C/D.
- **Giới hạn còn lại:** tiêu đề/mô tả vẫn plaintext; cần yêu cầu riêng nếu muốn mã
  hóa metadata đó. Payload trước khi nâng cấp vẫn plaintext. Chưa kiểm chứng
  backup của hệ điều hành/VPS hoặc truyền croc production với dữ liệu E2EE.
- **Review hợp đồng:** người dùng đã duyệt chính sách triển khai; review của C/B/D
  đối với contract v2 và A đối với UX vẫn cần ghi nhận trước khi tích hợp nhánh
  nhóm. Không coi việc code hay test cục bộ là review của các vai trò.
