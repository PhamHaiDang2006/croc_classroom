import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  randomUUID,
  sign as cryptoSign,
  scrypt as scryptCallback,
  verify as cryptoVerify,
  type KeyObject,
} from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, open, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  canonicalJson,
  EncryptedPayloadSchema,
  ManifestSchema,
  manifestTotalSize,
  type EncryptedPayload,
  type Manifest,
  type RecipientKeyEnvelope,
  type UserCryptoKey,
} from '@croc-classroom/shared';
import { computeManifest, verifyDirectory } from '@croc-classroom/shared/node';

const CONTAINER_MAGIC = Buffer.from('CROCPAY1');
const CONTAINER_PREFIX_BYTES = CONTAINER_MAGIC.length + 12;
const CONTAINER_OVERHEAD = CONTAINER_PREFIX_BYTES + 16;
const PAYLOAD_AAD = Buffer.from('croc-classroom-payload-v1');
const WRAP_AAD = Buffer.from('croc-classroom-key-wrap-v1');
const RECOVERY_AAD = Buffer.from('croc-classroom-recovery-v1');
const MAX_ENCRYPTED_MANIFEST_BYTES = 16 * 1024 * 1024;
const MAX_PACKAGE_BYTES = Number.MAX_SAFE_INTEGER;

function deriveRecoveryKey(phrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(phrase, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export interface CryptoIdentity {
  version: 1;
  exchangePrivateKey: string;
  exchangePublicKey: string;
  signingPrivateKey: string;
  signingPublicKey: string;
  fingerprint: string;
}

export interface WrappedDataKey {
  version: 1;
  ephemeralPublicKey: string;
  nonce: string;
  ciphertext: string;
  tag: string;
}

export interface RecoveryBackup {
  version: 1;
  salt: string;
  nonce: string;
  ciphertext: string;
  tag: string;
}

export class EncryptionError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'EncryptionError';
  }
}

function exportBase64(key: KeyObject, type: 'pkcs8' | 'spki'): string {
  return key.export({ format: 'der', type }).toString('base64');
}

function importPrivateKey(value: string): KeyObject {
  return createPrivateKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'pkcs8' });
}

function importPublicKey(value: string): KeyObject {
  return createPublicKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'spki' });
}

export function keyFingerprint(exchangePublicKey: string, signingPublicKey: string): string {
  const exchange = Buffer.from(exchangePublicKey, 'base64');
  const signing = Buffer.from(signingPublicKey, 'base64');
  return createHash('sha256').update('croc-classroom-key-fingerprint-v1\0').update(exchange).update(signing).digest('hex');
}

export function createIdentity(): CryptoIdentity {
  const exchange = generateKeyPairSync('x25519');
  const signing = generateKeyPairSync('ed25519');
  const exchangePublicKey = exportBase64(exchange.publicKey, 'spki');
  const signingPublicKey = exportBase64(signing.publicKey, 'spki');
  return {
    version: 1,
    exchangePrivateKey: exportBase64(exchange.privateKey, 'pkcs8'),
    exchangePublicKey,
    signingPrivateKey: exportBase64(signing.privateKey, 'pkcs8'),
    signingPublicKey,
    fingerprint: keyFingerprint(exchangePublicKey, signingPublicKey),
  };
}

export function signPayload(identity: CryptoIdentity, value: unknown): string {
  return cryptoSign(null, Buffer.from(canonicalJson(value)), importPrivateKey(identity.signingPrivateKey)).toString('base64');
}

export function verifyPayloadSignature(signingPublicKey: string, value: unknown, signature: string): boolean {
  try {
    return cryptoVerify(
      null,
      Buffer.from(canonicalJson(value)),
      importPublicKey(signingPublicKey),
      Buffer.from(signature, 'base64'),
    );
  } catch {
    return false;
  }
}

export async function sealPayload(
  identity: CryptoIdentity,
  authorId: string,
  recipients: readonly UserCryptoKey[],
  sourceDir: string,
  destinationDir: string,
): Promise<EncryptedPayload> {
  const dataKey = randomBytes(32);
  const payloadId = randomUUID();
  const ciphertextManifest = await encryptPayload(sourceDir, destinationDir, dataKey);
  const wrappedRecipients: RecipientKeyEnvelope[] = recipients
    .map((recipient) => ({
      userId: recipient.userId,
      fingerprint: recipient.fingerprint,
      wrappedKey: wrapDataKey(dataKey, recipient.exchangePublicKey, `${payloadId}:${recipient.userId}`),
    }))
    .sort((a, b) => a.userId.localeCompare(b.userId));
  const unsigned = {
    version: 1 as const,
    payloadId,
    ciphertextManifest,
    authorId,
    authorFingerprint: identity.fingerprint,
    authorExchangePublicKey: identity.exchangePublicKey,
    signingPublicKey: identity.signingPublicKey,
    recipients: wrappedRecipients,
  };
  return EncryptedPayloadSchema.parse({ ...unsigned, signature: signPayload(identity, unsigned) });
}

export async function openPayload(
  identity: CryptoIdentity,
  recipient: UserCryptoKey,
  descriptorInput: EncryptedPayload,
  packageDir: string,
  destinationDir: string,
): Promise<Manifest> {
  const descriptor = EncryptedPayloadSchema.parse(descriptorInput);
  if (
    keyFingerprint(descriptor.authorExchangePublicKey, descriptor.signingPublicKey) !== descriptor.authorFingerprint
  ) {
    throw new EncryptionError('Author key does not match its fingerprint.');
  }
  const { signature, ...unsigned } = descriptor;
  if (!verifyPayloadSignature(descriptor.signingPublicKey, unsigned, signature)) {
    throw new EncryptionError('Encrypted payload signature is invalid.');
  }
  if (recipient.fingerprint !== identity.fingerprint) {
    throw new EncryptionError('Recipient key does not match this device identity.');
  }
  const wrapped = descriptor.recipients.find((entry) => entry.userId === recipient.userId);
  if (!wrapped || wrapped.fingerprint !== recipient.fingerprint) {
    throw new EncryptionError('This identity was not granted access to the payload.');
  }
  const dataKey = unwrapDataKey(
    wrapped.wrappedKey,
    identity.exchangePrivateKey,
    `${descriptor.payloadId}:${recipient.userId}`,
  );
  return decryptPayload(packageDir, destinationDir, dataKey, descriptor.ciphertextManifest);
}

function deriveWrapKey(sharedSecret: Buffer, context: string): Buffer {
  return Buffer.from(hkdfSync('sha256', sharedSecret, Buffer.from(context), WRAP_AAD, 32));
}

export function wrapDataKey(dataKey: Buffer, recipientPublicKey: string, context: string): WrappedDataKey {
  if (dataKey.length !== 32) throw new EncryptionError('Data key must be 32 bytes.');
  const ephemeral = generateKeyPairSync('x25519');
  const sharedSecret = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: importPublicKey(recipientPublicKey) });
  const wrappingKey = deriveWrapKey(sharedSecret, context);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', wrappingKey, nonce);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(dataKey), cipher.final()]);
  return {
    version: 1,
    ephemeralPublicKey: exportBase64(ephemeral.publicKey, 'spki'),
    nonce: nonce.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
}

export function unwrapDataKey(
  wrapped: WrappedDataKey,
  recipientPrivateKey: string,
  context: string,
): Buffer {
  try {
    const sharedSecret = diffieHellman({
      privateKey: importPrivateKey(recipientPrivateKey),
      publicKey: importPublicKey(wrapped.ephemeralPublicKey),
    });
    const decipher = createDecipheriv('aes-256-gcm', deriveWrapKey(sharedSecret, context), Buffer.from(wrapped.nonce, 'base64'));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(wrapped.tag, 'base64'));
    const key = Buffer.concat([decipher.update(Buffer.from(wrapped.ciphertext, 'base64')), decipher.final()]);
    if (key.length !== 32) throw new EncryptionError('Invalid wrapped data key.');
    return key;
  } catch (error) {
    if (error instanceof EncryptionError) throw error;
    throw new EncryptionError('Unable to unwrap the data key.', { cause: error });
  }
}

function writeChunk(stream: NodeJS.WritableStream, chunk: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      stream.off('error', onError);
      reject(error);
    };
    stream.once('error', onError);
    if (stream.write(chunk)) {
      stream.off('error', onError);
      resolve();
    } else {
      stream.once('drain', () => {
        stream.off('error', onError);
        resolve();
      });
    }
  });
}

async function* packagePlaintext(sourceDir: string, manifest: Manifest): AsyncGenerator<Buffer> {
  const manifestJson = Buffer.from(JSON.stringify(manifest), 'utf8');
  if (manifestJson.length > MAX_ENCRYPTED_MANIFEST_BYTES) {
    throw new EncryptionError('Plaintext manifest exceeds the supported size.');
  }
  const length = Buffer.allocUnsafe(4);
  length.writeUInt32BE(manifestJson.length);
  yield length;
  yield manifestJson;

  for (const entry of manifest.files) {
    const hash = createHash('sha256');
    let size = 0;
    const file = join(sourceDir, ...entry.path.split('/'));
    for await (const chunk of createReadStream(file)) {
      const data = chunk as Buffer;
      hash.update(data);
      size += data.length;
      yield data;
    }
    if (size !== entry.size || hash.digest('hex') !== entry.sha256) {
      throw new EncryptionError(`Payload changed while encrypting: ${entry.path}`);
    }
  }
}

/** Encrypts files and their plaintext manifest into a single opaque, streamable package file. */
export async function encryptPayload(
  sourceDir: string,
  destinationDir: string,
  dataKey: Buffer,
): Promise<Manifest> {
  if (dataKey.length !== 32) throw new EncryptionError('Data key must be 32 bytes.');
  const manifest = ManifestSchema.parse(await computeManifest(sourceDir));
  const before = await verifyDirectory(sourceDir, manifest);
  if (!before.ok) throw new EncryptionError('Source payload changed before encryption.');

  const jsonBytes = Buffer.byteLength(JSON.stringify(manifest), 'utf8');
  const plainBytes = 4 + jsonBytes + manifestTotalSize(manifest);
  const expectedSize = plainBytes + CONTAINER_OVERHEAD;
  if (!Number.isSafeInteger(expectedSize) || expectedSize > MAX_PACKAGE_BYTES) {
    throw new EncryptionError('Encrypted payload size exceeds the supported range.');
  }

  await mkdir(dirname(destinationDir), { recursive: true });
  await mkdir(destinationDir);
  const tempDir = await mkdtemp(join(dirname(destinationDir), '.encrypt-'));
  const encryptedBody = join(tempDir, 'ciphertext');
  const outputPath = join(destinationDir, 'payload.bin');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', dataKey, nonce);
  cipher.setAAD(PAYLOAD_AAD);

  try {
    await pipeline(
      async function* () {
        yield* packagePlaintext(sourceDir, manifest);
      },
      cipher,
      createWriteStream(encryptedBody, { flags: 'wx', mode: 0o600 }),
    );

    const output = createWriteStream(outputPath, { flags: 'wx', mode: 0o600 });
    await new Promise<void>((resolve, reject) => {
      output.once('error', reject);
      output.once('open', () => resolve());
    });
    try {
      await writeChunk(output, Buffer.concat([CONTAINER_MAGIC, nonce]));
      await pipeline(createReadStream(encryptedBody), output, { end: false });
      await writeChunk(output, cipher.getAuthTag());
      await new Promise<void>((resolve, reject) => {
        output.once('error', reject);
        output.end(resolve);
      });
    } catch (error) {
      output.destroy();
      throw error;
    }

    const result = await computeManifest(destinationDir);
    if (result.files.length !== 1 || result.files[0]?.path !== basename(outputPath) || result.files[0]?.size !== expectedSize) {
      throw new EncryptionError('Encrypted payload size did not match the generated manifest.');
    }
    return result;
  } catch (error) {
    await rm(destinationDir, { recursive: true, force: true });
    throw error;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

class BufferReader {
  private readonly iterator: AsyncIterator<Buffer>;
  private pending: Buffer = Buffer.alloc(0);

  constructor(source: AsyncIterable<Buffer>) {
    this.iterator = source[Symbol.asyncIterator]();
  }

  async *readChunks(length: number): AsyncGenerator<Buffer> {
    let remaining = length;
    while (remaining > 0) {
      if (this.pending.length === 0) {
        const next = await this.iterator.next();
        if (next.done) throw new EncryptionError('Encrypted payload ended unexpectedly.');
        this.pending = next.value;
      }
      const count = Math.min(remaining, this.pending.length);
      const chunk = this.pending.subarray(0, count);
      this.pending = this.pending.subarray(count);
      remaining -= count;
      yield chunk;
    }
  }

  async readBuffer(length: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of this.readChunks(length)) chunks.push(chunk);
    return Buffer.concat(chunks, length);
  }

  async assertEnd(): Promise<void> {
    if (this.pending.length !== 0 || !(await this.iterator.next()).done) {
      throw new EncryptionError('Encrypted payload contains trailing data.');
    }
  }
}

async function writeFileChunks(path: string, chunks: AsyncIterable<Buffer>): Promise<void> {
  const output = createWriteStream(path, { flags: 'wx', mode: 0o600 });
  await new Promise<void>((resolve, reject) => {
    output.once('error', reject);
    output.once('open', () => resolve());
  });
  try {
    for await (const chunk of chunks) await writeChunk(output, chunk);
    await new Promise<void>((resolve, reject) => {
      output.once('error', reject);
      output.end(resolve);
    });
  } catch (error) {
    output.destroy();
    throw error;
  }
}

async function* decipheredPackage(path: string, dataKey: Buffer, fileSize: number): AsyncGenerator<Buffer> {
  const handle = await open(path, 'r');
  try {
    const prefix = Buffer.alloc(CONTAINER_PREFIX_BYTES);
    const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0);
    if (bytesRead !== prefix.length || !prefix.subarray(0, CONTAINER_MAGIC.length).equals(CONTAINER_MAGIC)) {
      throw new EncryptionError('Unsupported encrypted payload format.');
    }
    if (fileSize < CONTAINER_OVERHEAD) throw new EncryptionError('Encrypted payload is truncated.');
    const tag = Buffer.alloc(16);
    const tagRead = await handle.read(tag, 0, tag.length, fileSize - tag.length);
    if (tagRead.bytesRead !== tag.length) throw new EncryptionError('Encrypted payload is truncated.');

    const decipher = createDecipheriv('aes-256-gcm', dataKey, prefix.subarray(CONTAINER_MAGIC.length));
    decipher.setAAD(PAYLOAD_AAD);
    decipher.setAuthTag(tag);
    const ciphertext = createReadStream(path, {
      start: CONTAINER_PREFIX_BYTES,
      end: fileSize - 17,
    });
    yield* ciphertext.pipe(decipher);
  } finally {
    await handle.close();
  }
}

/** Decrypts and authenticates a package into a new directory; no plaintext is committed before tag verification. */
export async function decryptPayload(
  packageDir: string,
  destinationDir: string,
  dataKey: Buffer,
  ciphertextManifest: Manifest,
): Promise<Manifest> {
  if (dataKey.length !== 32) throw new EncryptionError('Data key must be 32 bytes.');
  const outer = ManifestSchema.parse(ciphertextManifest);
  if (outer.files.length !== 1 || outer.files[0]?.path !== 'payload.bin') {
    throw new EncryptionError('Encrypted payload must contain exactly one opaque package file.');
  }
  const integrity = await verifyDirectory(packageDir, outer);
  if (!integrity.ok) throw new EncryptionError('Encrypted payload failed integrity verification.');

  await mkdir(dirname(destinationDir), { recursive: true });
  const packagePath = join(packageDir, 'payload.bin');
  const info = await stat(packagePath);
  const stage = await mkdtemp(join(dirname(destinationDir), '.decrypt-'));
  let committed = false;
  try {
    const reader = new BufferReader(decipheredPackage(packagePath, dataKey, info.size));
    const length = (await reader.readBuffer(4)).readUInt32BE(0);
    if (length === 0 || length > MAX_ENCRYPTED_MANIFEST_BYTES) {
      throw new EncryptionError('Encrypted manifest size is invalid.');
    }
    const manifest = ManifestSchema.parse(JSON.parse((await reader.readBuffer(length)).toString('utf8')));
    for (const entry of manifest.files) {
      const path = join(stage, ...entry.path.split('/'));
      await mkdir(dirname(path), { recursive: true });
      await writeFileChunks(path, reader.readChunks(entry.size));
    }
    await reader.assertEnd();

    const verified = await verifyDirectory(stage, manifest);
    if (!verified.ok) throw new EncryptionError('Decrypted payload failed manifest verification.');
    await mkdir(dirname(destinationDir), { recursive: true });
    await rename(stage, destinationDir);
    committed = true;
    return manifest;
  } catch (error) {
    if (error instanceof EncryptionError) throw error;
    throw new EncryptionError('Unable to decrypt the payload.', { cause: error });
  } finally {
    if (!committed) await rm(stage, { recursive: true, force: true });
  }
}

export async function createRecoveryBackup(identity: CryptoIdentity): Promise<{ phrase: string; backup: RecoveryBackup }> {
  const phrase = randomBytes(32).toString('base64url');
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = await deriveRecoveryKey(phrase, salt);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(RECOVERY_AAD);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(identity), 'utf8'), cipher.final()]);
  return {
    phrase,
    backup: {
      version: 1,
      salt: salt.toString('base64'),
      nonce: nonce.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
    },
  };
}

export async function restoreRecoveryBackup(backup: RecoveryBackup, phrase: string): Promise<CryptoIdentity> {
  try {
    const key = await deriveRecoveryKey(phrase, Buffer.from(backup.salt, 'base64'));
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(backup.nonce, 'base64'));
    decipher.setAAD(RECOVERY_AAD);
    decipher.setAuthTag(Buffer.from(backup.tag, 'base64'));
    const plaintext = Buffer.concat([decipher.update(Buffer.from(backup.ciphertext, 'base64')), decipher.final()]);
    const identity = JSON.parse(plaintext.toString('utf8')) as CryptoIdentity;
    if (
      identity.version !== 1 ||
      keyFingerprint(identity.exchangePublicKey, identity.signingPublicKey) !== identity.fingerprint ||
      exportBase64(createPublicKey(importPrivateKey(identity.exchangePrivateKey)), 'spki') !== identity.exchangePublicKey ||
      exportBase64(createPublicKey(importPrivateKey(identity.signingPrivateKey)), 'spki') !== identity.signingPublicKey
    ) {
      throw new EncryptionError('Recovery data does not contain a valid identity.');
    }
    return identity;
  } catch (error) {
    if (error instanceof EncryptionError) throw error;
    throw new EncryptionError('Recovery phrase or backup is invalid.', { cause: error });
  }
}
