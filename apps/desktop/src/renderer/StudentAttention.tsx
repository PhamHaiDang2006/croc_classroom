import { useEffect, useState } from 'react';
import type { StudentAssignmentView, TransferEvent } from '@croc-classroom/shared';

export function attentionItems(assignments: StudentAssignmentView[], transfers: TransferEvent[]) {
  const latest = new Map<string, TransferEvent>();
  for (const event of transfers) {
    if (event.kind === 'fetch' || event.kind === 'submit') latest.set(event.assignmentId, event);
  }
  return assignments.flatMap(assignment => {
    const event = latest.get(assignment.id);
    const failure = event && (event.phase === 'failed' || event.phase === 'timeout') ? event : undefined;
    // A failed replacement still needs attention even if the previous version has a receipt.
    if (assignment.latestReceipt && !(failure?.kind === 'submit' &&
      Date.parse(failure.at) > Date.parse(assignment.latestReceipt.receivedAt))) return [];
    return [{ assignment, failure }];
  }).sort((a, b) => {
    const left = a.assignment.deadlineAt, right = b.assignment.deadlineAt;
    if (!left && !right) return a.assignment.title.localeCompare(b.assignment.title, 'vi');
    if (!left) return 1;
    if (!right) return -1;
    return Date.parse(left) - Date.parse(right) || a.assignment.title.localeCompare(b.assignment.title, 'vi');
  });
}

type Item = ReturnType<typeof attentionItems>[number];
export function StudentAttention({ items, busy, loading, failed, open, retry, formatDate }: {
  items: Item[];
  busy: boolean;
  loading: boolean;
  failed: boolean;
  open: (id: string) => void;
  retry: (item: Item) => void;
  formatDate: (deadline: string | null) => string;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return <section className="surface attention-list motion-panel" aria-label="Bài tập cần chú ý">
    {loading ? <p role="status">Đang tải bài tập…</p> : !items.length && (
      <p>{failed ? 'Chưa thể xác nhận danh sách bài tập.' : 'Bạn không có bài nào cần xử lý.'}</p>
    )}
    {items.map(({ assignment, failure }) => {
      const remaining = assignment.deadlineAt ? Date.parse(assignment.deadlineAt) - now : Infinity;
      const reason = remaining < 0 ? 'Đã quá hạn' : remaining <= 86_400_000 ? 'Đến hạn trong 24 giờ' : 'Chưa nộp';
      return <article className="attention-row" key={assignment.id}>
        <div>
          <small>{failure ? (failure.kind === 'submit' ? 'Nộp bài chưa thành công' : 'Nhận đề chưa thành công') : reason}</small>
          <h2>{assignment.title}</h2>
          <p>{assignment.deadlineAt ? 'Hạn nộp · ' : ''}{formatDate(assignment.deadlineAt)}</p>
        </div>
        <div className="actions">
          <button onClick={() => open(assignment.id)}>Mở bài tập</button>
          {failure && <button className="primary" disabled={busy} onClick={() => retry({ assignment, failure })}>
            {failure.kind === 'fetch' ? 'Nhận lại đề' : 'Thử nộp lại'}
          </button>}
        </div>
      </article>;
    })}
  </section>;
}
