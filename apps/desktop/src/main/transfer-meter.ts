import type { TransferStats } from '@croc-classroom/shared';

/** Cửa sổ tính tốc độ hiện tại. Đủ dài để san phẳng các lần croc vẽ lại thanh tiến trình. */
const WINDOW_MS = 3000;
/** Khoảng đo ngắn hơn mức này cho số vô nghĩa (croc thường báo vài mốc sát nhau). */
const MIN_SPAN_MS = 250;

/**
 * Đo tốc độ của một lượt croc từ các mốc tiến trình. Croc chỉ báo tiến trình khi số byte tăng và
 * hay báo theo cụm, nên mốc 0 byte lúc bắt đầu được giữ làm mẫu đầu: tốc độ hiện tại tính trên
 * khoảng thời gian thật đã trôi qua, không phải khoảng vài mili giây giữa hai mốc trong một cụm.
 * Tốc độ trung bình tính trên cả lượt, gồm thời gian bắt tay.
 */
export class TransferMeter {
  private readonly startedAt: number;
  private samples: { at: number; bytes: number }[];

  constructor(private readonly now: () => number = () => performance.now()) {
    this.startedAt = now();
    this.samples = [{ at: this.startedAt, bytes: 0 }];
  }

  /** Ghi một mốc tiến trình; trả về tốc độ hiện tại (byte/giây) hoặc undefined khi khoảng đo quá ngắn. */
  sample(bytesDone: number): number | undefined {
    const at = this.now();
    this.samples.push({ at, bytes: bytesDone });
    // Giữ lại một mẫu ngay trước cửa sổ để khoảng đo luôn phủ đủ WINDOW_MS khi tiến trình thưa.
    while (this.samples.length > 2 && this.samples[1]!.at <= at - WINDOW_MS) this.samples.shift();
    const first = this.samples[0]!;
    const elapsed = at - first.at;
    if (elapsed < MIN_SPAN_MS) return undefined;
    return Math.max(0, ((bytesDone - first.bytes) * 1000) / elapsed);
  }

  /** Kết thúc lượt truyền thành công với tổng số byte đã chuyển. */
  finish(bytes: number): TransferStats {
    const durationMs = Math.max(1, Math.round(this.now() - this.startedAt));
    return { bytes, durationMs, averageBytesPerSecond: (bytes * 1000) / durationMs };
  }
}
