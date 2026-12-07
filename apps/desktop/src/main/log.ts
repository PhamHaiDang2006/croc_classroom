import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

/** Kích thước tối đa của file log; vượt thì đổi tên thành `<file>.1` (giữ một bản cũ). */
const MAX_BYTES = 1024 * 1024;
/**
 * Chuỗi liền dài từ 32 ký tự: code croc (40 hex), token phiên (base64url), mật khẩu relay, khóa.
 * Không gồm `/` để giữ được đường dẫn trong stack trace.
 */
const LONG_TOKEN = /[A-Za-z0-9_\-+=]{32,}/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Che những gì có thể là bí mật trước khi ghi ra đĩa. UUID (mã bài, mã bài nộp) được giữ để tra cứu;
 * fingerprint và mã băm bị che theo.
 */
export function redact(text: string): string {
  return text
    .replace(/(bearer\s+)\S+/gi, '$1[đã che]')
    .replace(LONG_TOKEN, (match) => (UUID.test(match) ? match : '[đã che]'));
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`;
  return String(error);
}

/**
 * Log của tiến trình chính, để biết vì sao app thoát hay cửa sổ biến mất. Ghi đồng bộ để dòng
 * cuối vẫn kịp ra đĩa khi tiến trình sắp thoát. Không ghi dữ liệu người dùng, chỉ sự kiện vòng đời
 * và lỗi; mọi dòng đều qua `redact`. Lỗi khi ghi log bị bỏ qua để không làm hỏng app.
 */
export class MainLog {
  constructor(
    readonly file: string,
    private readonly now: () => Date = () => new Date(),
    private readonly maxBytes = MAX_BYTES,
  ) {}

  write(event: string, detail?: unknown) {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      this.rotate();
      const text = detail === undefined ? '' : ' ' + (typeof detail === 'string' ? detail : describeError(detail));
      appendFileSync(this.file, redact(`${this.now().toISOString()} ${event}${text}`) + '\n', { mode: 0o600 });
    } catch {
      // Không có log thì thôi; app vẫn chạy.
    }
  }

  private rotate() {
    try {
      if (statSync(this.file).size >= this.maxBytes) renameSync(this.file, this.file + '.1');
    } catch {
      // Chưa có file.
    }
  }
}
