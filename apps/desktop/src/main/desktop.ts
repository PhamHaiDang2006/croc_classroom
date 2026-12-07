import { app, dialog, Notification, safeStorage, shell } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, lstat, readFile, readdir, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import {
  AppSettingsSchema,
  SessionSchema,
  CryptoKeyResponseSchema,
  checkManifestLimits,
  Sha256HexSchema,
  ReceiptSchema,
  UserSchema,
  type AppSettings,
  type EncryptedPayload,
  type Manifest,
  type Receipt,
  type IpcChannel,
  type IpcInput,
  type IpcOutput,
  type User,
  type UserCryptoKey,
} from '@croc-classroom/shared';
import { createCrocEngine } from '@croc-classroom/croc-engine';
import { assertCompatibleServer, ClientError, RestClient, serverOrigin } from './rest.js';
import { exists, LocalFiles, writeAtomic } from './files.js';
import { Jobs, type CryptoContext } from './jobs.js';
import {
  createIdentity,
  createRecoveryBackup,
  keyFingerprint,
  restoreRecoveryBackup,
  sealPayload,
  type CryptoIdentity,
} from './encryption.js';
import { withContents } from './contents.js';
import { DeadlineReminders } from './deadline-reminders.js';
import { Connection, subnets, type Emit } from './socket.js';

type Handlers = { [K in IpcChannel]: (input: IpcInput<K>) => Promise<IpcOutput<K>> };
interface Account {
  reminders?: DeadlineReminders;
  user: User;
  api: RestClient;
  files: LocalFiles;
  jobs: Jobs;
  ws: Connection;
  abort: AbortController;
  crypto: CryptoContext;
  trustPins: Map<string, string>;
  trustFile: string;
}

const CryptoIdentitySchema = z.object({
  version: z.literal(1),
  exchangePrivateKey: z.string(),
  exchangePublicKey: z.string(),
  signingPrivateKey: z.string(),
  signingPublicKey: z.string(),
  fingerprint: Sha256HexSchema,
});
const RecoveryBackupSchema = z.object({
  version: z.literal(1),
  salt: z.string(),
  nonce: z.string(),
  ciphertext: z.string(),
  tag: z.string(),
});

function assertPayloadLimits(manifest: { files: { path: string; size: number; sha256: string }[] }, maxFiles: number, maxBytes: number) {
  const problems = checkManifestLimits(manifest, { maxFiles, maxBytes });
  const tooLarge = problems.find((problem) => problem.code === 'too_large');
  if (tooLarge) throw new ClientError('PAYLOAD_TOO_LARGE', tooLarge.message);
  const tooMany = problems.find((problem) => problem.code === 'too_many_files');
  if (tooMany) throw new ClientError('MANIFEST_INVALID', tooMany.message);
}
export class Desktop {
  private account?: Account;
  private changing = false;
  private startupError?: unknown;
  private root = app.getPath('userData');
  private saved = join(this.root, 'session.bin');
  private prefs = join(this.root, 'settings.json');
  private settings: AppSettings = {
    serverUrl: 'http://127.0.0.1:3000',
    workDir: join(app.getPath('documents'), 'croc-classroom'),
    collectDir: join(app.getPath('documents'), 'croc-classroom-collected'),
    seedingEnabled: true,
    seedingConcurrency: 1,
  };
  constructor(
    readonly binary: string,
    readonly emit: Emit,
  ) {}
  private get current(): Account {
    if (!this.account) throw new ClientError('NOT_LOGGED_IN', 'Hãy đăng nhập.');
    return this.account;
  }
  private state() {
    return { serverUrl: this.settings.serverUrl, user: this.account?.user ?? null };
  }
  async init() {
    if (await exists(this.prefs))
      this.settings = AppSettingsSchema.parse(JSON.parse(await readFile(this.prefs, 'utf8')));
    if ((await exists(this.saved)) && this.canPersist()) {
      try {
        const data = JSON.parse(safeStorage.decryptString(await readFile(this.saved)));
        const api = new RestClient(serverOrigin(data.origin), data.token);
        await assertCompatibleServer(api);
        const user = await api.call('me');
        await this.open(api, user);
      } catch (e) {
        if (e instanceof ClientError && ['UNAUTHENTICATED', 'ACCOUNT_DISABLED'].includes(e.code))
          await rm(this.saved, { force: true });
        else this.startupError = e;
      }
    }
  }
  private canPersist() {
    return (
      safeStorage.isEncryptionAvailable() &&
      (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
    );
  }
  private canStoreKeys() {
    return this.canPersist();
  }
  private async receipt(account: Account, assignmentId: string): Promise<Receipt | null> {
    try {
      return await account.api.call('myReceipt', assignmentId);
    } catch (e) {
      if (e instanceof ClientError && e.code === 'NOT_FOUND') return null;
      if (e instanceof ClientError && e.code === 'OFFLINE') {
        const path = join(account.files.root, 'receipts', assignmentId);
        if (await exists(path)) return ReceiptSchema.parse(JSON.parse(await readFile(path, 'utf8')));
      }
      throw e;
    }
  }
  /** Bài chi tiết: bài cũ không mã hóa thì manifest server là thật, ghi lại để danh sách cũng hiện đúng. */
  private async contentsOf<T extends { id: string; fileCount: number; totalSize: number; manifest: Manifest; encryption: EncryptedPayload | null }>(
    account: Account,
    row: T,
  ) {
    if (row.encryption === null) await account.files.rememberContents(row.id, row.manifest);
    return withContents(row, await account.files.contents(row.id));
  }
  private async persistTrustPin(account: Account, userId: string, fingerprint: string) {
    account.trustPins.set(userId, Sha256HexSchema.parse(fingerprint));
    await writeAtomic(account.trustFile, JSON.stringify(Object.fromEntries(account.trustPins)));
  }
  private async open(login: RestClient, userInfo: User) {
    const user = UserSchema.parse(userInfo);
    const abort = new AbortController();
    const expire = (reason: 'expired' | 'revoked') => {
      if (this.account?.abort !== abort) return;
      void this.end().then(() => this.emit('session', { reason }));
    };
    const api = new RestClient(login.origin, login.token, abort.signal, expire);
    const config = await api.call('config');
    const key = createHash('sha256')
      .update(api.origin + '|' + user.id)
      .digest('hex');
    const root = join(this.root, 'accounts', key);
    await mkdir(root, { recursive: true });
    const identityFile = join(root, 'crypto-identity.bin');
    const trustFile = join(root, 'trusted-fingerprints.json');
    const trustPins = new Map<string, string>();
    if (await exists(trustFile)) {
      const savedPins = z.record(z.string(), Sha256HexSchema).parse(JSON.parse(await readFile(trustFile, 'utf8')));
      for (const [userId, fingerprint] of Object.entries(savedPins)) trustPins.set(userId, fingerprint);
    }
    let identity: CryptoIdentity | undefined;
    if ((await exists(identityFile)) && this.canStoreKeys()) {
      try {
        const parsed = CryptoIdentitySchema.parse(JSON.parse(safeStorage.decryptString(await readFile(identityFile))));
        if (keyFingerprint(parsed.exchangePublicKey, parsed.signingPublicKey) === parsed.fingerprint) identity = parsed;
      } catch {
        identity = undefined;
      }
    }
    let ownKey: UserCryptoKey | undefined;
    try {
      ownKey = CryptoKeyResponseSchema.parse(await api.call('myCryptoKey'));
    } catch (error) {
      if (!(error instanceof ClientError) || error.code !== 'NOT_FOUND') throw error;
    }
    if (identity && ownKey && (
      identity.fingerprint !== ownKey.fingerprint ||
      identity.exchangePublicKey !== ownKey.exchangePublicKey ||
      identity.signingPublicKey !== ownKey.signingPublicKey
    )) {
      identity = undefined;
    }
    if (!identity && !ownKey) {
      if (!this.canStoreKeys()) throw new ClientError('KEY_STORE_UNAVAILABLE', 'Cần kho khóa an toàn để khởi tạo mã hóa đầu cuối.');
      identity = createIdentity();
      await writeAtomic(identityFile, safeStorage.encryptString(JSON.stringify(identity)));
      ownKey = CryptoKeyResponseSchema.parse(await api.call('registerCryptoKey', undefined, {
        version: 1,
        exchangePublicKey: identity.exchangePublicKey,
        signingPublicKey: identity.signingPublicKey,
        fingerprint: identity.fingerprint,
      }));
    } else if (identity && !ownKey) {
      ownKey = CryptoKeyResponseSchema.parse(await api.call('registerCryptoKey', undefined, {
        version: 1,
        exchangePublicKey: identity.exchangePublicKey,
        signingPublicKey: identity.signingPublicKey,
        fingerprint: identity.fingerprint,
      }));
    }
    const crypto: CryptoContext = {
      identity,
      ownKey,
      trustedFingerprint: (userId) => trustPins.get(userId),
    };
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (entry.isDirectory() && /^session-[a-zA-Z0-9]{6}$/.test(entry.name))
        await rm(join(root, entry.name), { recursive: true, force: true });
    }
    const files = new LocalFiles(root, await mkdtemp(join(root, 'session-')));
    await files.restore();
    const jobs = new Jobs(
      api,
      createCrocEngine(this.binary),
      files,
      config,
      () => this.settings,
      (e) => this.emit('transfer', e),
      (id) => ws.announce(id),
      subnets,
      crypto,
    );
    const ws: Connection = new Connection(jobs, this.emit, expire, user.role === 'lecturer');
    const reminders = user.role === 'student' ? new DeadlineReminders(
      join(root, 'deadline-reminders.json'),
      async () => (await api.call('myAssignments')).assignments,
      due => {
        const first = due[0]!;
        const deadline = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(first.deadlineAt!));
        new Notification({
          title: due.length === 1 ? 'Bài tập sắp đến hạn' : `${due.length} bài tập sắp đến hạn`,
          body: `${first.title} · Hạn ${deadline}${due.length > 1 ? '. Xem các bài còn lại trong mục Cần chú ý.' : ''}`,
        }).show();
      },
    ) : undefined;
    this.account = { api, user, files, jobs, ws, abort, reminders, crypto, trustPins, trustFile };
    await reminders?.restore();
    this.settings = { ...this.settings, serverUrl: api.origin };
    await writeAtomic(this.prefs, JSON.stringify(this.settings));
    ws.connect();
    if (user.role === 'lecturer') void jobs.collect().catch(() => {});
  }
  async close() {
    const account = this.account;
    this.account = undefined;
    if (account) {
      account.abort.abort();
      account.ws.stop();
      await account.reminders?.stop();
      await account.jobs.stop();
      await rm(account.files.temp, { recursive: true, force: true });
    }
  }
  private async end() {
    await this.close();
    await rm(this.saved, { force: true });
  }
  private async authenticate(origin: string, login: (api: RestClient) => ReturnType<RestClient['call']>) {
    if (this.changing || this.account) throw new ClientError('BUSY', 'Phiên đang hoạt động.');
    this.changing = true;
    try {
      const api = new RestClient(serverOrigin(origin));
      await assertCompatibleServer(api);
      const session = SessionSchema.parse(await login(api));
      await this.open(new RestClient(api.origin, session.token), session.user);
      this.startupError = undefined;
      if (this.canPersist())
        await writeAtomic(
          this.saved,
          safeStorage.encryptString(JSON.stringify({ origin: api.origin, token: session.token })),
        );
      return this.state();
    } catch (e) {
      await this.end();
      throw e;
    } finally {
      this.changing = false;
    }
  }
  isSharing() {
    return !!this.account && this.settings.seedingEnabled && this.account.files.holdings.size > 0;
  }
  private visibleSettings(): AppSettings {
    return { ...this.settings, deadlineReminders: this.account?.reminders?.enabled ?? false };
  }
  handlers: Handlers = {
    'session.get': async () => {
      if (this.startupError) throw this.startupError;
      return this.state();
    },
    'session.login': async (p) =>
      this.authenticate(p.serverUrl, (api) => api.call('login', undefined, p.credentials)),
    'session.activate': async (p) =>
      this.authenticate(p.serverUrl, (api) => api.call('activate', undefined, p.request)),
    'session.logout': async () => {
      try {
        await this.account?.api.call('logout');
      } finally {
        await this.end();
        this.emit('session', { reason: 'logged_out' });
      }
      return this.state();
    },
    'crypto.status': async () => ({
      fingerprint: this.current.crypto.identity?.fingerprint ?? null,
      recoveryRequired: !!this.current.crypto.ownKey && !this.current.crypto.identity,
    }),
    'crypto.exportRecovery': async () => {
      const a = this.current;
      if (!a.crypto.identity) throw new ClientError('KEY_STORE_UNAVAILABLE', 'Chưa có khóa cục bộ để sao lưu.');
      const pick = await dialog.showSaveDialog({
        defaultPath: 'croc-classroom-recovery.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (pick.canceled || !pick.filePath) return { saved: false, phrase: null };
      const { phrase, backup } = await createRecoveryBackup(a.crypto.identity);
      await writeAtomic(pick.filePath, JSON.stringify(backup));
      return { saved: true, phrase };
    },
    'crypto.importRecovery': async ({ phrase }) => {
      const a = this.current;
      if (!this.canStoreKeys()) throw new ClientError('KEY_STORE_UNAVAILABLE', 'Thiết bị không có kho khóa an toàn.');
      const pick = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (pick.canceled || !pick.filePaths[0]) throw new ClientError('CANCELLED', 'Đã huỷ chọn bản sao lưu.');
      const backup = RecoveryBackupSchema.parse(JSON.parse(await readFile(pick.filePaths[0], 'utf8')));
      const identity = await restoreRecoveryBackup(backup, phrase);
      let ownKey: UserCryptoKey;
      try {
        ownKey = CryptoKeyResponseSchema.parse(await a.api.call('myCryptoKey'));
      } catch (error) {
        if (!(error instanceof ClientError) || error.code !== 'NOT_FOUND') throw error;
        ownKey = CryptoKeyResponseSchema.parse(await a.api.call('registerCryptoKey', undefined, {
          version: 1,
          exchangePublicKey: identity.exchangePublicKey,
          signingPublicKey: identity.signingPublicKey,
          fingerprint: identity.fingerprint,
        }));
      }
      if (
        ownKey.fingerprint !== identity.fingerprint ||
        ownKey.exchangePublicKey !== identity.exchangePublicKey ||
        ownKey.signingPublicKey !== identity.signingPublicKey
      ) {
        throw new ClientError('KEY_FINGERPRINT_MISMATCH', 'Bản sao lưu không khớp khóa đã đăng ký trên máy chủ.');
      }
      await writeAtomic(join(this.root, 'accounts', createHash('sha256').update(a.api.origin + '|' + a.user.id).digest('hex'), 'crypto-identity.bin'),
        safeStorage.encryptString(JSON.stringify(identity)));
      a.crypto.identity = identity;
      a.crypto.ownKey = ownKey;
      return { fingerprint: identity.fingerprint };
    },
    'crypto.roster': async () => {
      const a = this.current;
      const [{ keys }, { students }] = await Promise.all([
        a.api.call('studentCryptoKeys'),
        a.api.call('listStudents'),
      ]);
      return {
        students: keys.map((key) => {
          const student = students.find((item) => item.id === key.userId);
          if (!student) throw new ClientError('KEY_FINGERPRINT_MISMATCH', 'Roster khóa không khớp danh sách sinh viên hiện tại.');
          return { userId: key.userId, mssv: student.mssv, fullName: student.fullName, fingerprint: key.fingerprint };
        }),
      };
    },
    'settings.get': async () => this.visibleSettings(),
    'settings.update': async (p) => {
      const { deadlineReminders, ...device } = p;
      if (deadlineReminders !== undefined) {
        const reminders = this.current.reminders;
        if (!reminders) throw new ClientError('FORBIDDEN', 'Tính năng này dành cho sinh viên.');
        if (deadlineReminders && !Notification.isSupported())
          throw new ClientError('INVALID_INPUT', 'Thiết bị này chưa hỗ trợ thông báo desktop.');
        await reminders.setEnabled(deadlineReminders);
        if (Object.keys(device).length === 0) return this.visibleSettings();
      }
      this.settings = AppSettingsSchema.parse({ ...this.settings, ...device });
      await writeAtomic(this.prefs, JSON.stringify(this.settings));
      const a = this.current;
      for (const id of a.files.holdings.keys()) {
        if (this.settings.seedingEnabled) a.ws.announce(id);
        else a.ws.withdraw(id);
      }
      if (!this.settings.seedingEnabled)
        for (const { job } of a.jobs.running.values()) if (job.kind === 'seed') a.jobs.cancel(job.id);
      return this.visibleSettings();
    },
    'settings.chooseDirectory': async ({ field }) => {
      const pick = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
      if (pick.canceled) return null;
      this.settings = { ...this.settings, [field]: pick.filePaths[0]! };
      await writeAtomic(this.prefs, JSON.stringify(this.settings));
      return this.visibleSettings();
    },
    'dialog.pickPayload': async ({ mode }) => {
      const a = this.current;
      const pick = await dialog.showOpenDialog({
        properties: mode === 'files' ? ['openFile', 'multiSelections'] : ['openDirectory'],
      });
      a.abort.signal.throwIfAborted();
      return pick.canceled ? null : a.files.select(pick.filePaths, mode === 'directory');
    },
    'file.saveText': async (p) => {
      const pick = await dialog.showSaveDialog({ defaultPath: basename(p.suggestedName) });
      if (pick.canceled || !pick.filePath) return { saved: false };
      await writeAtomic(pick.filePath, p.content);
      return { saved: true };
    },
    'shell.openFolder': async (p) => {
      const jobs = this.current.jobs;
      const path = await (p.target === 'work' ? jobs.work(p.assignmentId) : jobs.collected(p.assignmentId));
      if (!path || !(await lstat(path)).isDirectory() || (await shell.openPath(path)))
        throw new ClientError('FS_ERROR', 'Không mở được thư mục.');
      return null;
    },
    'cache.clear': async (p) => {
      const a = this.current;
      for (const id of p.assignmentId ? [p.assignmentId] : [...a.files.holdings.keys()]) {
        for (const item of a.jobs.running.values())
          if (item.job.assignmentId === id) {
            a.jobs.cancel(item.job.id);
            await item.done;
          }
        a.ws.withdraw(id);
        await a.files.clear(id);
      }
      return null;
    },
    'transfer.cancel': async (p) => {
      this.current.jobs.cancel(p.operationId);
      return null;
    },
    'students.list': async () => (await this.current.api.call('listStudents')).students,
    'students.import': async (p) => this.current.api.call('importStudents', undefined, p),
    'students.setDisabled': async (p) =>
      this.current.api.call('updateStudent', p.studentId, { disabled: p.disabled }),
    'students.reissueActivation': async (p) => this.current.api.call('reissueActivationCode', p.studentId),
    'assignments.list': async () => {
      const a = this.current;
      const { assignments } = await a.api.call('listAssignments');
      return Promise.all(assignments.map(async (row) => withContents(row, await a.files.contents(row.id))));
    },
    'assignments.get': async (p) => this.contentsOf(this.current, await this.current.api.call('getAssignment', p.assignmentId)),
    'assignments.create': async ({ selectionId, verifiedFingerprints, ...info }) => {
      const a = this.current;
      const { dir, manifest } = a.files.selected(selectionId);
      assertPayloadLimits(manifest, a.jobs.config.limits.maxManifestFiles, a.jobs.config.limits.maxAssignmentBytes);
      const identity = a.crypto.identity;
      const ownKey = a.crypto.ownKey;
      if (!identity || !ownKey) throw new ClientError('KEY_STORE_UNAVAILABLE', 'Hãy khôi phục khóa mã hóa trước khi giao bài.');
      const { keys } = await a.api.call('studentCryptoKeys');
      const expected = new Map(verifiedFingerprints.map((entry) => [entry.userId, entry.fingerprint]));
      if (
        expected.size !== verifiedFingerprints.length ||
        expected.size !== keys.length ||
        keys.some((key) => expected.get(key.userId) !== key.fingerprint)
      ) {
        throw new ClientError('KEY_FINGERPRINT_MISMATCH', 'Fingerprint phải được xác minh độc lập cho toàn bộ sinh viên đang kích hoạt.');
      }
      for (const key of keys) await this.persistTrustPin(a, key.userId, key.fingerprint);
      const staged = join(a.files.root, 'uploads', `.staging-${randomUUID()}`);
      try {
        const encryption = await sealPayload(identity, a.user.id, [ownKey, ...keys], dir, staged);
        assertPayloadLimits(
          encryption.ciphertextManifest,
          1,
          a.jobs.config.limits.maxAssignmentBytes,
        );
        const { assignment, ticket } = await a.api.call('createAssignment', undefined, { ...info, encryption });
        const pending = join(a.files.root, 'uploads', assignment.id);
        await rename(staged, pending);
        await a.files.rememberContents(assignment.id, manifest);
        return {
          assignment: withContents(assignment, manifest),
          ...a.jobs.upload(ticket, pending, encryption.ciphertextManifest),
        };
      } catch (error) {
        await rm(staged, { recursive: true, force: true });
        throw error;
      }
    },
    'assignments.retryUpload': async (p) => {
      const a = this.current;
      const { manifest } = await a.api.call('getAssignment', p.assignmentId);
      const dir = join(a.files.root, 'uploads', p.assignmentId);
      const { ticket } = await a.api.call('renewUploadTicket', p.assignmentId);
      return a.jobs.upload(ticket, dir, manifest);
    },
    'assignments.update': async (p) => {
      const a = this.current;
      const row = await a.api.call('updateAssignment', p.assignmentId, p.changes);
      return withContents(row, await a.files.contents(row.id));
    },
    'assignments.delete': async (p) => {
      const a = this.current;
      await a.api.call('deleteAssignment', p.assignmentId);
      a.ws.withdraw(p.assignmentId);
      await a.files.clear(p.assignmentId);
      await a.files.forgetContents(p.assignmentId);
      await rm(join(a.files.root, 'uploads', p.assignmentId), { recursive: true, force: true });
      return null;
    },
    'submissions.list': async (p) => {
      const a = this.current;
      const { rows } = await a.api.call('listSubmissions', p.assignmentId);
      return Promise.all(
        rows.map(async (row) => ({
          ...row,
          localVersion: await a.jobs.version(p.assignmentId, row.student),
        })),
      );
    },
    'submissions.collectNow': async (p) => {
      await this.current.jobs.collect(p.assignmentId);
      return null;
    },
    'student.join': async ({ expectedFingerprint, ...p }) => {
      const a = this.current;
      const lecturerKey = CryptoKeyResponseSchema.parse(await a.api.call('lecturerCryptoKey'));
      if (lecturerKey.fingerprint !== expectedFingerprint) {
        throw new ClientError('KEY_FINGERPRINT_MISMATCH', 'Fingerprint giảng viên không khớp. Hãy xác minh qua kênh độc lập.');
      }
      await this.persistTrustPin(a, lecturerKey.userId, lecturerKey.fingerprint);
      return this.contentsOf(a, await a.api.call('join', undefined, p));
    },
    'student.listAssignments': async () => {
      const a = this.current;
      const { assignments } = await a.api.call('myAssignments');
      return Promise.all(
        assignments.map(async (row) => {
          const work = await a.jobs.work(row.id);
          return {
            ...withContents(row, await a.files.contents(row.id)),
            local: { hasWorkCopy: !!work && (await exists(work)), seeding: a.ws.sharing(row.id) },
          };
        }),
      );
    },
    'student.getAssignment': async (p) =>
      this.contentsOf(this.current, await this.current.api.call('myAssignment', p.assignmentId)),
    'student.fetch': async (p) => {
      const a = this.current;
      const detail = await a.api.call('myAssignment', p.assignmentId);
      return a.jobs.fetch(p.assignmentId, detail.manifest, detail.title, detail.encryption);
    },
    'student.submit': async (p) => {
      const a = this.current;
      const { dir, manifest } = a.files.selected(p.selectionId);
      assertPayloadLimits(manifest, a.jobs.config.limits.maxManifestFiles, a.jobs.config.limits.maxSubmissionBytes);
      const identity = a.crypto.identity;
      const ownKey = a.crypto.ownKey;
      if (!identity || !ownKey) throw new ClientError('KEY_STORE_UNAVAILABLE', 'Hãy khôi phục khóa mã hóa trước khi nộp bài.');
      const lecturerKey = CryptoKeyResponseSchema.parse(await a.api.call('lecturerCryptoKey'));
      if (a.crypto.trustedFingerprint(lecturerKey.userId) !== lecturerKey.fingerprint) {
        throw new ClientError('KEY_FINGERPRINT_MISMATCH', 'Fingerprint giảng viên chưa được xác minh qua kênh độc lập.');
      }
      const staged = join(a.files.temp, `encrypted-submit-${randomUUID()}`);
      try {
        const encryption = await sealPayload(identity, a.user.id, [lecturerKey], dir, staged);
        assertPayloadLimits(
          encryption.ciphertextManifest,
          1,
          a.jobs.config.limits.maxSubmissionBytes,
        );
        const { ticket } = await a.api.call('submit', p.assignmentId, { encryption });
        return a.jobs.submit(ticket, staged, manifest);
      } catch (error) {
        await rm(staged, { recursive: true, force: true });
        throw error;
      }
    },
    'student.getReceipt': async (p) => {
      const a = this.current;
      const receipt = await this.receipt(a, p.assignmentId);
      return receipt && withContents(receipt, await a.files.contents(receipt.submissionId, 'submission'));
    },
  };
}
