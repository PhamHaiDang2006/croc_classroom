// Playwright mở Electron với --password-store=basic, làm safeStorage trên Linux rơi về basic_text
// và app từ chối tạo khóa mã hóa (KEY_STORE_UNAVAILABLE). Nạp sau loader của Playwright để bỏ
// cờ đó, cho app dùng kho khóa thật của hệ điều hành như khi người dùng tự mở app.
// Electron nạp file này bằng `-r`, nên phải là CommonJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
require('electron').app.commandLine.removeSwitch('password-store');
