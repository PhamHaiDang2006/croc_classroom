# Croc Classroom Desktop

Ứng dụng Electron dùng chung cho giảng viên và sinh viên. Renderer gọi preload qua IPC v1. Main quản lý phiên, REST, WebSocket, file và tiến trình croc.

## Chạy từ gốc repository

Dùng Node theo engines của workspace. Sau khi cài dependency, tải croc và build trước khi mở Electron.

```sh
npm ci
node packages/croc-engine/scripts/download.mjs
npm run build
npm start -w apps/desktop
```

Nếu môi trường npm chưa tải Electron sau khi cài dependency, chạy `npx --no-install install-electron`. Server chạy riêng. Dùng HTTPS với máy chủ từ xa, hoặc HTTP qua localhost để thử trên cùng máy. Phiên thật cần endpoint đăng nhập và cấu hình. Chức năng truyền file của lớp học cần thêm dịch vụ vé, WebSocket, worker và relay.

Để phát triển riêng giao diện, dùng `npm run dev -w apps/desktop`. Vite preview dùng mock, xem [docs/frontend.md](../../docs/frontend.md).

## Đóng gói và cài thử

Chạy `npm run package -w apps/desktop` trên hệ điều hành đích. Trên macOS, dùng thêm `-- x64` hoặc `-- arm64` để chọn kiến trúc. Kết quả nằm trong `apps/desktop/dist/installers`. Binary croc được kiểm SHA-256 và đặt trong resources bên cạnh giấy phép MIT.

Build bộ cài Windows từ Linux: truyền hệ điều hành đích làm tham số thứ hai. Bước NSIS cần `wine`;
nếu máy không có, chạy trong image chính thức của electron-builder (từ gốc repo, sau `npm ci` và `npm run build`
của desktop):

```sh
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD":/project -w /project/apps/desktop \
  electronuserland/builder:wine \
  bash -c 'export HOME=$(mktemp -d /tmp/home.XXXX); node scripts/package.mjs x64 win32'
```

DMG cho macOS vẫn phải build trên Mac.

- Windows x64 tạo bộ cài NSIS. Với bản nội bộ chưa ký, kiểm tra nguồn gốc và checksum của bộ cài trước khi chọn **More info → Run anyway** nếu Windows cho phép.
- macOS tạo DMG. Kéo ứng dụng vào Applications. Nếu Gatekeeper chặn bản nội bộ đã xác minh, dùng mục Privacy & Security của macOS để cho phép riêng ứng dụng.
- Linux x64 tạo AppImage. Cấp quyền thực thi cho file (`chmod +x`) rồi mở. Ubuntu 22.04 trở đi không cài sẵn
  FUSE 2 nên AppImage báo `dlopen(): error loading libfuse.so.2`. Khi đó cài `libfuse2t64` (Ubuntu 24.04) hoặc
  `libfuse2` (22.04), hoặc chạy không cần FUSE: `./"Croc Classroom-0.2.0.AppImage" --appimage-extract-and-run`.
