import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { CrocEngine, Transfer } from '@croc-classroom/croc-engine';
import {
  isTerminalTicketStatus,
  type AppSettings,
  type ClientConfig,
  type EncryptedPayload,
  type IssuedTicket,
  type Manifest,
  type StudentRef,
  type TransferEvent,
  type Receipt,
  type TransferFailureReason,
  type TransferStats,
  type UserCryptoKey,
} from '@croc-classroom/shared';
import { Folders } from './folders.js';
import { type LocalFiles, verify, writeAtomic } from './files.js';
import { ClientError, publicError, type RestClient } from './rest.js';
import { EncryptionError, openPayload, type CryptoIdentity } from './encryption.js';
import { TransferMeter } from './transfer-meter.js';

export interface CryptoContext {
  identity?: CryptoIdentity;
  ownKey?: UserCryptoKey;
  trustedFingerprint(userId: string): string | undefined;
}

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
    readonly crypto: CryptoContext,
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
              : error instanceof ClientError && ['MANIFEST_INVALID', 'ENCRYPTION_FAILED', 'KEY_FINGERPRINT_MISMATCH'].includes(error.code)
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
  async move(job: Job, ticket: IssuedTicket, dir: string, send: boolean) {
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
      : this.engine.receive({ ...options, outDir: dir, maxBytes: ticket.totalBytes });
    job.transfer = transfer;
    job.stats = undefined;
    const meter = new TransferMeter();
    job.update('transferring');
    const unsub = transfer.onProgress((p) => {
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
  /** `contents`: danh sách file thật trước khi mã hóa, để biên nhận hiện đúng số file. */
  submit(ticket: IssuedTicket, dir: string, contents: Manifest) {
    return this.start('submit', ticket.assignmentId, async (job) => {
      try {
        await this.move(job, ticket, dir, true);
        job.update('verifying');
        const receipt = await this.confirm(job, ticket);
        if (receipt) {
          await this.files.rememberContents(receipt.submissionId, contents, 'submission');
          await writeAtomic(join(this.files.root, 'receipts', ticket.assignmentId), JSON.stringify(receipt));
        }
        return receipt;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  }
  fetch(id: string, manifest: Manifest, title: string, encryption: EncryptedPayload | null) {
    if (
      this.queued.has(id) ||
      [...this.running.values()].some((x) => x.job.kind === 'fetch' && x.job.assignmentId === id)
    )
      throw new ClientError('BUSY', 'Đang nhận đề này.');
    return this.start('fetch', id, async (job) => {
      for (let attempt = 0; ; attempt++) {
        const dir = await mkdtemp(join(this.files.temp, 'fetch-'));
        let plaintextDir: string | undefined;
        try {
          this.queued.add(id);
          const issued = await this.api.call('fetch', id, { localSubnets: this.subnets() });
          let ticket: IssuedTicket;
          if (issued.status === 'queued') {
            job.update('queued', { queuePosition: issued.position });
            while (!this.ready.has(id)) await delay(200, undefined, { signal: job.signal });
            ticket = this.ready.get(id)!;
          } else ticket = issued.ticket;
          this.queued.delete(id);
          await this.move(job, ticket, dir, false);
          job.update('verifying');
          await verify(dir, manifest);
          await this.files.keep(id, dir, manifest);
          let workDir = dir;
          let workManifest = manifest;
          if (encryption) {
            this.assertTrustedPayload(encryption);
            plaintextDir = join(this.files.temp, `decrypted-${randomUUID()}`);
            workManifest = await this.decryptPayload(
              this.requireIdentity(),
              this.requireOwnKey(),
              encryption,
              dir,
              plaintextDir,
            );
            workDir = plaintextDir;
          }
          await this.folders.installWork(this.settings().workDir, id, title, workDir, workManifest);
          await this.files.rememberContents(id, workManifest);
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
          if (plaintextDir) await rm(plaintextDir, { recursive: true, force: true });
          await rm(dir, { recursive: true, force: true });
        }
      }
    });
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
          const descriptor = submission.encryption;
          if (descriptor) this.assertTrustedPayload(descriptor);
          const { operationId } = this.start('collect', assignmentId, async (job) => {
            const dir = await mkdtemp(join(this.files.temp, 'collect-'));
            let plaintextDir: string | undefined;
            try {
              await this.move(job, ticket, dir, false);
              job.update('verifying');
              let collectedDir = dir;
              let collectedManifest = submission.manifest;
              await verify(dir, descriptor?.ciphertextManifest ?? submission.manifest);
              if (descriptor) {
                plaintextDir = join(this.files.temp, `decrypted-${randomUUID()}`);
                collectedManifest = await this.decryptPayload(
                  this.requireIdentity(),
                  this.requireOwnKey(),
                  descriptor,
                  dir,
                  plaintextDir,
                );
                collectedDir = plaintextDir;
              }
              const detail = await this.api.call('getAssignment', assignmentId);
              const base = await this.folders.reserve(this.settings().collectDir, assignmentId, detail.title);
              await this.folders.replace(base, row.student, collectedDir, collectedManifest);
              await this.confirm(job, ticket);
              await this.folders.markVersion(base, row.student, submission.version);
            } finally {
              if (plaintextDir) await rm(plaintextDir, { recursive: true, force: true });
              await rm(dir, { recursive: true, force: true });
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
  private assertTrustedPayload(payload: EncryptedPayload): void {
    if (this.crypto.trustedFingerprint(payload.authorId) !== payload.authorFingerprint) {
      throw new ClientError('KEY_FINGERPRINT_MISMATCH', 'Fingerprint người gửi chưa được xác minh trên kênh độc lập.');
    }
    if (!this.crypto.identity || !this.crypto.ownKey)
      throw new ClientError('KEY_STORE_UNAVAILABLE', 'Hãy khôi phục khóa mã hóa từ bản sao lưu.');
  }
  private async decryptPayload(
    identity: CryptoIdentity,
    recipient: UserCryptoKey,
    descriptor: EncryptedPayload,
    packageDir: string,
    destinationDir: string,
  ): Promise<Manifest> {
    try {
      return await openPayload(identity, recipient, descriptor, packageDir, destinationDir);
    } catch (error) {
      if (error instanceof EncryptionError) throw new ClientError('ENCRYPTION_FAILED', error.message);
      throw error;
    }
  }
  private requireIdentity(): CryptoIdentity {
    if (!this.crypto.identity) throw new ClientError('KEY_STORE_UNAVAILABLE', 'Hãy khôi phục khóa mã hóa từ bản sao lưu.');
    return this.crypto.identity;
  }
  private requireOwnKey(): UserCryptoKey {
    if (!this.crypto.ownKey) throw new ClientError('KEY_STORE_UNAVAILABLE', 'Hãy khôi phục khóa mã hóa từ bản sao lưu.');
    return this.crypto.ownKey;
  }
}
class TransferFailure extends ClientError {
  constructor(readonly reason: TransferFailureReason) {
    super(reason === 'cancelled' ? 'CANCELLED' : 'INTERNAL', 'Lượt truyền thất bại (' + reason + ').');
  }
}
