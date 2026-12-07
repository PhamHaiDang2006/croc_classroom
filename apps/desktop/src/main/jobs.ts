import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { CrocEngine, Transfer } from '@croc-classroom/croc-engine';
import {
  IdSchema,
  isTerminalTicketStatus,
  type AppSettings,
  type ClientConfig,
  type IssuedTicket,
  type Manifest,
  type StudentRef,
  type TransferEvent,
  type Receipt,
  type TransferFailureReason,
  type TransferStats,
} from '@croc-classroom/shared';
import { Folders } from './folders.js';
import { type LocalFiles, verify, writeAtomic } from './files.js';
import { ClientError, publicError, type RestClient } from './rest.js';
import { TransferMeter } from './transfer-meter.js';

interface Job {
  id: string;
  assignmentId: string;
  kind: TransferEvent['kind'];
  signal: AbortSignal;
  update: (phase: TransferEvent['phase'], more?: Partial<TransferEvent>) => void;
  ticket?: IssuedTicket;
  transfer?: Transfer;
  /** Số đo của lượt croc thành công gần nhất; đi kèm các sự kiện sau đó. */
  stats?: TransferStats;
}
type Runner = (job: Job) => Promise<Receipt | void>;
export class Jobs {
  readonly running = new Map<string, { job: Job; abort: AbortController; done: Promise<void> }>();
  readonly ready = new Map<string, IssuedTicket>();
  readonly queued = new Set<string>();
  constructor(
    readonly api: RestClient,
    readonly engine: CrocEngine,
    readonly files: LocalFiles,
    readonly config: ClientConfig,
    readonly settings: () => AppSettings,
    readonly emit: (event: TransferEvent) => void,
    readonly onCache: (id: string) => void,
    readonly subnets: () => string[],
  ) {
    this.folders = new Folders(files.root);
  }
  readonly folders: Folders;
  work(id: string) {
    return this.folders.locate(this.settings().workDir, id);
  }
  collected(id: string) {
    return this.folders.locate(this.settings().collectDir, id);
  }
  async version(id: string, student: StudentRef) {
    const dir = await this.collected(id);
    return dir ? this.folders.version(dir, student) : null;
  }
  start(kind: Job['kind'], assignmentId: string, runner: Runner) {
    const id = randomUUID();
    const abort = new AbortController();
    const update: Job['update'] = (phase, fields) =>
      this.emit({
        operationId: id,
        assignmentId,
        kind,
        phase,
        bytesDone: 0,
        bytesTotal: job.ticket?.totalBytes ?? 0,
        at: new Date().toISOString(),
        ...(job.stats ? { transferStats: job.stats } : {}),
        ...fields,
      });
    const job: Job = { id, assignmentId, kind, signal: abort.signal, update };
    const done = Promise.resolve()
      .then(async () => {
        update('preparing');
        try {
          const receipt = await runner(job);
          abort.signal.throwIfAborted();
          update('succeeded', { bytesDone: job.ticket?.totalBytes ?? 0, ...(receipt ? { receipt } : {}) });
        } catch (error) {
          const reason: TransferFailureReason = abort.signal.aborted
            ? 'cancelled'
            : error instanceof TransferFailure
              ? error.reason
              : error instanceof ClientError && error.code === 'MANIFEST_INVALID'
                ? 'verify_failed'
                : 'internal';
          if (job.ticket && kind !== 'seed')
            await this.api
              .call('ticketResult', job.ticket.ticketId, { outcome: 'failed', reason })
              .catch(() => {});
          update(reason === 'cancelled' ? 'cancelled' : reason === 'timeout' ? 'timeout' : 'failed', {
            error: publicError(error),
          });
        }
      })
      .finally(() => {
        this.running.delete(id);
      });
    this.running.set(id, { job, abort, done });
    return { operationId: id };
  }
  cancel(id: string) {
    const item = this.running.get(id);
    item?.abort.abort();
    item?.job.transfer?.cancel();
  }
  async stop() {
    for (const id of this.running.keys()) this.cancel(id);
    await Promise.all([...this.running.values()].map((x) => x.done));
  }
  async reconcile() {
    for (const id of this.queued) {
      if (this.ready.has(id)) continue;
      const issued = await this.api.call('fetch', id, { localSubnets: this.subnets() });
      if (this.queued.has(id) && issued.status === 'ticket') this.ready.set(id, issued.ticket);
    }
    for (const { job } of this.running.values()) {
      if (!job.ticket) continue;
      const info = await this.api.call('getTicket', job.ticket.ticketId);
      if (['huy', 'het_han', 'loi'].includes(info.status)) this.cancel(job.id);
    }
  }
  /**
   * `resume`: nhận vào thư mục tải dở cố định (`partialDir`) để lần thử lại tải tiếp phần còn thiếu
   * thay vì tải lại từ đầu. Phần tải dở bị bỏ khi đã nhận xong (dù manifest đúng hay sai).
   */
  async move(job: Job, ticket: IssuedTicket, dir: string, send: boolean, resume = false) {
    if (ticket.assignmentId !== job.assignmentId) throw new TransferFailure('internal');
    job.ticket = ticket;
    job.signal.throwIfAborted();
    // croc 10.7.0 breaks the handshake when the receiver joins the relay room first.
    if (!send) await this.waitForSender(job, ticket);
    const options = {
      relay: this.config.relay,
      code: ticket.crocCode,
      timeoutMs: Date.parse(ticket.expiresAt) - Date.now(),
    };
    const transfer = send
      ? this.engine.send({ ...options, payloadDir: dir })
      : this.engine.receive({ ...options, outDir: dir, maxBytes: ticket.totalBytes, resume });
    job.transfer = transfer;
    job.stats = undefined;
    const meter = new TransferMeter();
    // croc báo tiến trình tính cả phần đã có; mốc đầu tiên của lượt tải tiếp là phần đó.
    let rebase = resume && (await readdir(dir).catch(() => [] as string[])).length > 0;
    job.update('transferring');
    const unsub = transfer.onProgress((p) => {
      if (rebase && p.bytesDone > 0) {
        rebase = false;
        meter.rebase(p.bytesDone);
        job.update('transferring', { bytesDone: p.bytesDone });
        return;
      }
      const bytesPerSecond = meter.sample(p.bytesDone);
      job.update('transferring', { bytesDone: p.bytesDone, ...(bytesPerSecond === undefined ? {} : { bytesPerSecond }) });
    });
    let unannounced = false;
    const unready = transfer.onReady(() => {
      void this.announceSender(job, ticket).catch(() => {
        unannounced = true;
        transfer.cancel();
      });
    });
    const result = await transfer.done;
    unsub();
    unready();
    job.signal.throwIfAborted();
    if (unannounced) throw new TransferFailure('internal');
    if (!result.ok) {
      const reasons = {
        TIMEOUT: 'timeout',
        CANCELLED: 'cancelled',
        PEER_DISCONNECTED: 'peer_disconnected',
        RELAY_UNREACHABLE: 'relay_unreachable',
        RELAY_AUTH_FAILED: 'relay_auth_failed',
        SIZE_LIMIT_EXCEEDED: 'size_exceeded',
        PATH_ESCAPE: 'verify_failed',
        CROC_NOT_FOUND: 'internal',
        CROC_FAILED: 'internal',
      } as const;
      throw new TransferFailure(reasons[result.error.code]);
    }
    job.stats = meter.finish(ticket.totalBytes);
  }
  /** Receiver side: start croc only once the sender holds its relay room. */
  private async waitForSender(job: Job, ticket: IssuedTicket) {
    for (;;) {
      const info = await this.api.call('getTicket', ticket.ticketId);
      if (info.senderReady) return;
      if (isTerminalTicketStatus(info.status)) throw new TransferFailure(info.failureReason ?? 'peer_disconnected');
      if (Date.now() >= Date.parse(ticket.expiresAt)) throw new TransferFailure('timeout');
      await delay(300, undefined, { signal: job.signal });
    }
  }
  /** Sender side: tell the server croc is in the relay room so the receiver can start. */
  private async announceSender(job: Job, ticket: IssuedTicket) {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.api.call('ticketSenderReady', ticket.ticketId);
        return;
      } catch (error) {
        // A ticket that already ended will not accept the report; retry only transient failures.
        if (attempt >= 3 || job.signal.aborted || (error instanceof ClientError && error.code === 'TICKET_STATE_INVALID'))
          throw error;
        await delay(1000, undefined, { signal: job.signal });
      }
    }
  }
  async confirm(job: Job, ticket: IssuedTicket) {
    job.signal.throwIfAborted();
    let info = await this.api.call('ticketResult', ticket.ticketId, { outcome: 'succeeded' });
    while (!isTerminalTicketStatus(info.status)) {
      if (Date.now() >= Date.parse(ticket.expiresAt)) throw new TransferFailure('timeout');
      await delay(800, undefined, { signal: job.signal });
      info = await this.api.call('getTicket', ticket.ticketId);
    }
    if (
      info.ticketId !== ticket.ticketId ||
      info.assignmentId !== ticket.assignmentId ||
      info.kind !== ticket.kind ||
      info.status !== 'xong' ||
      (job.kind === 'submit' && info.receipt?.assignmentId !== ticket.assignmentId)
    )
      throw new TransferFailure(info.failureReason ?? 'internal');
    return info.receipt ?? undefined;
  }
  upload(ticket: IssuedTicket, dir: string, manifest: Manifest) {
    return this.start('upload', ticket.assignmentId, async (job) => {
      await this.move(job, ticket, dir, true);
      await this.confirm(job, ticket);
      await this.files.keep(ticket.assignmentId, dir, manifest);
      this.onCache(ticket.assignmentId);
    });
  }
  submit(ticket: IssuedTicket, dir: string) {
    return this.start('submit', ticket.assignmentId, async (job) => {
      await this.move(job, ticket, dir, true);
      job.update('verifying');
      const receipt = await this.confirm(job, ticket);
      if (receipt)
        await writeAtomic(join(this.files.root, 'receipts', ticket.assignmentId), JSON.stringify(receipt));
      return receipt;
    });
  }
  fetch(id: string, manifest: Manifest, title: string) {
    if (
      this.queued.has(id) ||
      [...this.running.values()].some((x) => x.job.kind === 'fetch' && x.job.assignmentId === id)
    )
      throw new ClientError('BUSY', 'Đang nhận đề này.');
    return this.start('fetch', id, async (job) => {
      const dir = partialDir(this.files.root, 'fetch', id);
      for (let attempt = 0; ; attempt++) {
        let discard = false;
        try {
          await preparePartial(dir);
          this.queued.add(id);
          const issued = await this.api.call('fetch', id, { localSubnets: this.subnets() });
          let ticket: IssuedTicket;
          if (issued.status === 'queued') {
            job.update('queued', { queuePosition: issued.position });
            while (!this.ready.has(id)) await delay(200, undefined, { signal: job.signal });
            ticket = this.ready.get(id)!;
          } else ticket = issued.ticket;
          this.queued.delete(id);
          await this.move(job, ticket, dir, false, true);
          // Đã nhận xong: dù đúng hay sai manifest, phần tải dở không còn dùng để tải tiếp.
          discard = true;
          job.update('verifying');
          await verify(dir, manifest);
          await this.folders.installWork(this.settings().workDir, id, title, dir, manifest);
          await this.files.keep(id, dir, manifest);
          await this.confirm(job, ticket);
          this.onCache(id);
          return;
        } catch (error) {
          if (
            attempt ||
            job.signal.aborted ||
            !(
              error instanceof TransferFailure ||
              (error instanceof ClientError && error.code === 'MANIFEST_INVALID')
            )
          )
            throw error;
          if (job.ticket)
            await this.api
              .call('ticketResult', job.ticket.ticketId, {
                outcome: 'failed',
                reason: error instanceof TransferFailure ? error.reason : 'verify_failed',
              })
              .catch(() => {});
          job.ticket = undefined;
        } finally {
          if (this.queued.delete(id)) await this.api.call('leaveFetchQueue', id).catch(() => {});
          this.ready.delete(id);
          if (discard) await rm(dir, { recursive: true, force: true });
        }
      }
    });
  }
  /** Bỏ phần tải dở (đề và bài nộp) của một bài đã bị xoá. */
  async clearPartial(assignmentId: string) {
    await rm(partialDir(this.files.root, 'fetch', assignmentId), { recursive: true, force: true });
    await rm(partialDir(this.files.root, 'collect', assignmentId), { recursive: true, force: true });
  }
  private collecting = new Set<string>();
  private collectAgain = new Set<string>();
  async collect(id?: string) {
    const ids = id ? [id] : (await this.api.call('listAssignments')).assignments.map((x) => x.id);
    for (const assignmentId of ids) {
      if (this.collecting.has(assignmentId)) {
        this.collectAgain.add(assignmentId);
        continue;
      }
      this.collecting.add(assignmentId);
      try {
        for (const row of (await this.api.call('listSubmissions', assignmentId)).rows) {
          if (!row.latest || (await this.version(assignmentId, row.student)) === row.latest.version) continue;
          const { submission, ticket } = await this.api.call('collect', row.latest.submissionId);
          const { operationId } = this.start('collect', assignmentId, async (job) => {
            const dir = partialDir(this.files.root, 'collect', assignmentId, submission.submissionId);
            let discard = false;
            try {
              await preparePartial(dir);
              await this.move(job, ticket, dir, false, true);
              discard = true;
              job.update('verifying');
              await verify(dir, submission.manifest);
              const detail = await this.api.call('getAssignment', assignmentId);
              const base = await this.folders.reserve(this.settings().collectDir, assignmentId, detail.title);
              await this.folders.replace(base, row.student, dir, submission.manifest);
              await this.confirm(job, ticket);
              await this.folders.markVersion(base, row.student, submission.version);
            } finally {
              if (discard) await rm(dir, { recursive: true, force: true });
            }
          });
          await this.running.get(operationId)?.done;
        }
      } finally {
        this.collecting.delete(assignmentId);
      }
      if (this.collectAgain.delete(assignmentId) && !this.api.signal?.aborted)
        await this.collect(assignmentId);
    }
  }
}
/**
 * Thư mục tải dở cố định của một lượt nhận, nằm trong thư mục tài khoản (không phải thư mục tạm bị
 * xoá khi đăng xuất) để tải tiếp được cả sau khi tắt app. Đề và mỗi phiên bản bài nộp không đổi sau
 * khi phát hành, nên khóa theo mã bài / mã bài nộp là đủ.
 */
export function partialDir(root: string, kind: 'fetch' | 'collect', ...ids: string[]) {
  return join(root, 'partial', kind, ...ids.map((id) => IdSchema.parse(id)));
}
/** Thư mục tải dở chỉ được chứa phần dở của croc; nội dung khác (ví dụ tắt app giữa lúc kiểm) thì bỏ. */
async function preparePartial(dir: string) {
  const entries = await readdir(dir).catch(() => [] as string[]);
  if (entries.some((name) => name !== '.receive-partial')) await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
}
class TransferFailure extends ClientError {
  constructor(readonly reason: TransferFailureReason) {
    super(reason === 'cancelled' ? 'CANCELLED' : 'INTERNAL', 'Lượt truyền thất bại (' + reason + ').');
  }
}
