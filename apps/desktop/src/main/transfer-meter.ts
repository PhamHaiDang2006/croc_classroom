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
  /** Số byte đã có sẵn từ lần tải dở trước (croc báo tiến trình tính cả phần này). */
  private resumedBytes = 0;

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

  /**
   * Lượt nhận tiếp phần tải dở: mốc tiến trình đầu tiên của croc nhảy lên phần đã có. Lấy mốc đó
   * làm gốc để tốc độ không vọt lên ảo, và để số đo cuối chỉ tính phần thật sự đi qua mạng.
   */
  rebase(bytesDone: number) {
    this.resumedBytes = bytesDone;
    this.samples = [{ at: this.now(), bytes: bytesDone }];
  }

  /** Kết thúc lượt truyền thành công; `bytes` là tổng dung lượng, trừ phần đã có sẵn khi tải tiếp. */
  finish(bytes: number): TransferStats {
    const durationMs = Math.max(1, Math.round(this.now() - this.startedAt));
    const sent = Math.max(0, bytes - this.resumedBytes);
    return { bytes: sent, durationMs, averageBytesPerSecond: (sent * 1000) / durationMs };
  }
}
