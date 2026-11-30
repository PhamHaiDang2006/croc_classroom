import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { computeManifest } from '@croc-classroom/shared/node';
import {
  createIdentity,
  createRecoveryBackup,
  decryptPayload,
  encryptPayload,
  keyFingerprint,
  openPayload,
  restoreRecoveryBackup,
  sealPayload,
  unwrapDataKey,
  wrapDataKey,
} from '../src/main/encryption.js';
import type { UserCryptoKey } from '@croc-classroom/shared';

let root = '';
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = '';
});

async function setup() {
  root = await mkdtemp(join(tmpdir(), 'croc-encryption-'));
  const source = join(root, 'source');
  await mkdir(join(source, 'nested'), { recursive: true });
  await writeFile(join(source, 'nested', 'đề.txt'), randomBytes(256 * 1024));
  await writeFile(join(source, 'empty.bin'), Buffer.alloc(0));
  return source;
}

it('round-trips an opaque package while preserving the plaintext manifest and paths', async () => {
  const source = await setup();
  const encrypted = join(root, 'encrypted');
  const restored = join(root, 'restored');
  const key = randomBytes(32);
  const manifest = await encryptPayload(source, encrypted, key);

  expect(manifest.files).toHaveLength(1);
  expect(manifest.files[0]?.path).toBe('payload.bin');
  expect(manifest.files[0]?.size).toBeGreaterThan(256 * 1024);
  await expect(readFile(join(encrypted, 'payload.bin'))).resolves.not.toContain(Buffer.from('đề.txt'));

  const decryptedManifest = await decryptPayload(encrypted, restored, key, manifest);
  expect(decryptedManifest.files.map((file) => file.path)).toEqual(['empty.bin', 'nested/đề.txt']);
  await expect(readFile(join(restored, 'nested', 'đề.txt'))).resolves.toEqual(
    await readFile(join(source, 'nested', 'đề.txt')),
  );
});

it('rejects a wrong data key and a modified ciphertext package', async () => {
  const source = await setup();
  const encrypted = join(root, 'encrypted');
  const key = randomBytes(32);
  const manifest = await encryptPayload(source, encrypted, key);

  await expect(decryptPayload(encrypted, join(root, 'wrong-key'), randomBytes(32), manifest)).rejects.toThrow();

  const bytes = await readFile(join(encrypted, 'payload.bin'));
  bytes[bytes.length - 20] = bytes[bytes.length - 20]! ^ 1;
  await writeFile(join(encrypted, 'payload.bin'), bytes);
  await expect(decryptPayload(encrypted, join(root, 'tampered'), key, manifest)).rejects.toThrow();
});

it('wraps data keys to one identity and binds the wrap to its context', () => {
  const recipient = createIdentity();
  const key = randomBytes(32);
  const wrapped = wrapDataKey(key, recipient.exchangePublicKey, 'assignment:123:user:456');

  expect(unwrapDataKey(wrapped, recipient.exchangePrivateKey, 'assignment:123:user:456')).toEqual(key);
  expect(() => unwrapDataKey(wrapped, recipient.exchangePrivateKey, 'assignment:123:user:789')).toThrow();
  expect(keyFingerprint(recipient.exchangePublicKey, recipient.signingPublicKey)).toBe(recipient.fingerprint);
});

it('recovers the same identity from the recovery backup and rejects an incorrect phrase', async () => {
  const identity = createIdentity();
  const { phrase, backup } = await createRecoveryBackup(identity);

  expect(await restoreRecoveryBackup(backup, phrase)).toEqual(identity);
  await expect(restoreRecoveryBackup(backup, phrase + 'wrong')).rejects.toThrow();
});

it('seals file names and contents for a recipient and validates the signed descriptor', async () => {
  const source = await setup();
  const encrypted = join(root, 'sealed');
  const restored = join(root, 'opened');
  const sender = createIdentity();
  const recipient = createIdentity();
  const recipientKey: UserCryptoKey = {
    userId: '00000000-0000-4000-8000-000000000101',
    version: 1,
    exchangePublicKey: recipient.exchangePublicKey,
    signingPublicKey: recipient.signingPublicKey,
    fingerprint: recipient.fingerprint,
    createdAt: new Date().toISOString(),
  };
  const descriptor = await sealPayload(
    sender,
    '00000000-0000-4000-8000-000000000001',
    [recipientKey],
    source,
    encrypted,
  );
  expect(JSON.stringify(descriptor)).not.toContain('nested/đề.txt');
  expect(await openPayload(recipient, recipientKey, descriptor, encrypted, restored)).toEqual(await computeManifest(source));
  await expect(openPayload(createIdentity(), recipientKey, descriptor, encrypted, join(root, 'denied'))).rejects.toThrow();
  await expect(
    openPayload(recipient, recipientKey, { ...descriptor, authorFingerprint: 'b'.repeat(64) }, encrypted, join(root, 'tampered')),
  ).rejects.toThrow();
});
