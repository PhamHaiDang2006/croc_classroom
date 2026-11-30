import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { StudentAssignment } from '@croc-classroom/shared';
import { exists, writeAtomic } from './files.js';

const stateSchema = z.object({ enabled: z.boolean(), sent: z.record(z.string(), z.string()) });
const day = 24 * 60 * 60 * 1000;

/** Each student/server pair owns one preference and one delivery ledger. */
export class DeadlineReminders {
  private state: z.infer<typeof stateSchema> = { enabled: false, sent: {} };
  private timer?: ReturnType<typeof setInterval>;
  private pending = Promise.resolve();
  private stopped = false;
  private checking = false;

  constructor(
    private file: string,
    private assignments: () => Promise<StudentAssignment[]>,
    private notify: (due: StudentAssignment[]) => void,
  ) {}

  get enabled() { return this.state.enabled; }

  async restore() {
    if (await exists(this.file)) {
      try {
        this.state = stateSchema.parse(JSON.parse(await readFile(this.file, 'utf8')));
      } catch {
        // Reminder history is local, non-essential state. A partial write or an
        // older invalid file must not prevent the student from opening the app.
        this.state = { enabled: false, sent: {} };
      }
    }
    this.schedule();
  }

  private serialize(work: () => Promise<void>) {
    const result = this.pending.then(work);
    this.pending = result.catch(() => {});
    return result;
  }

  setEnabled(enabled: boolean) {
    return this.serialize(async () => {
      if (this.stopped || this.enabled === enabled) return;
      const next = { ...this.state, enabled };
      await writeAtomic(this.file, JSON.stringify(next));
      this.state = next;
      this.schedule();
    });
  }

  private schedule() {
    clearInterval(this.timer);
    if (!this.enabled || this.stopped) return;
    // Network failures are retried. Only fresh server receipts can suppress a reminder.
    const tick = () => { void this.check().catch(() => {}); };
    this.timer = setInterval(tick, 60_000);
    tick();
  }

  async check() {
    if (!this.enabled || this.stopped || this.checking) return;
    this.checking = true;
    try {
      const rows = await this.assignments();
      await this.serialize(async () => {
        if (!this.enabled || this.stopped) return;
        const now = Date.now();
        const due = rows.filter(a => {
          if (a.latestReceipt || !a.deadlineAt || this.state.sent[a.id] === a.deadlineAt) return false;
          const remaining = Date.parse(a.deadlineAt) - now;
          return remaining > 0 && remaining <= day;
        }).sort((a, b) => Date.parse(a.deadlineAt!) - Date.parse(b.deadlineAt!));
        if (!due.length) return;
        const sent = { ...this.state.sent };
        for (const a of due) sent[a.id] = a.deadlineAt!;
        const next = { enabled: true, sent };
        if (this.stopped) return;
        this.notify(due);
        await writeAtomic(this.file, JSON.stringify(next));
        this.state = next;
      });
    } finally {
      this.checking = false;
    }
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    await this.pending;
  }
}
