import { manifestTotalSize, type EncryptedPayload, type Manifest } from '@croc-classroom/shared';

interface AssignmentRow {
  fileCount: number;
  totalSize: number;
  manifest?: Manifest;
  encryption?: EncryptedPayload | null;
}

/**
 * Ghép danh sách file thật (nếu máy đã biết) vào bài tập server trả về. Server chỉ thấy gói mã hóa
 * nên `fileCount`/`totalSize`/`manifest` của nó là của một file `payload.bin`.
 *
 * - Đã biết danh sách thật: thay số liệu, `filesHidden = false`.
 * - Bài cũ không mã hóa (`encryption === null`): số liệu server là thật.
 * - Còn lại: chưa biết, giữ số liệu gói mã hóa và báo `filesHidden = true`. Dòng trong danh sách
 *   không có `encryption` nên bài cũ không mã hóa cũng rơi vào đây cho tới khi mở chi tiết hoặc nhận đề.
 */
export function withContents<T extends AssignmentRow>(row: T, known: Manifest | undefined): T & { filesHidden: boolean } {
  if (known) {
    return {
      ...row,
      fileCount: known.files.length,
      totalSize: manifestTotalSize(known),
      ...(row.manifest ? { manifest: known } : {}),
      filesHidden: false,
    };
  }
  return { ...row, filesHidden: row.encryption !== null };
}
