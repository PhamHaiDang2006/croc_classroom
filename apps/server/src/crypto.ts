import { createHash, createPublicKey, verify } from 'node:crypto';
import { canonicalJson, type EncryptedPayload } from '@croc-classroom/shared';
import type { Db } from './db/index.js';
import { appError } from './http/errors.js';

function fingerprint(exchangePublicKey: string, signingPublicKey: string): string {
  return createHash('sha256')
    .update('croc-classroom-key-fingerprint-v1\0')
    .update(Buffer.from(exchangePublicKey, 'base64'))
    .update(Buffer.from(signingPublicKey, 'base64'))
    .digest('hex');
}

export function assertEncryptedPayload(
  db: Db,
  payload: EncryptedPayload,
  authorId: string,
  recipientIds: readonly string[],
): void {
  const author = db
    .prepare('SELECT exchange_public_key, signing_public_key, fingerprint FROM crypto_public_keys WHERE user_id = ?')
    .get(authorId) as { exchange_public_key: string; signing_public_key: string; fingerprint: string } | undefined;
  if (!author) throw appError('CRYPTO_KEY_MISSING', 'Tài khoản gửi chưa có khóa mã hóa.');
  if (
    payload.authorId !== authorId ||
    payload.authorFingerprint !== author.fingerprint ||
    payload.authorExchangePublicKey !== author.exchange_public_key ||
    payload.signingPublicKey !== author.signing_public_key ||
    fingerprint(author.exchange_public_key, author.signing_public_key) !== author.fingerprint
  ) {
    throw appError('CONFLICT', 'Khóa ký không khớp với danh tính đã đăng ký.');
  }
  if (payload.ciphertextManifest.files.length !== 1 || payload.ciphertextManifest.files[0]?.path !== 'payload.bin') {
    throw appError('VALIDATION_FAILED', 'Payload mã hóa phải là một gói opaque payload.bin.');
  }

  const expected = [...new Set(recipientIds)].sort();
  const actual = payload.recipients.map((recipient) => recipient.userId);
  if (actual.length !== expected.length || [...actual].sort().some((id, index) => id !== expected[index])) {
    throw appError('VALIDATION_FAILED', 'Danh sách người nhận khóa không đúng với roster được phép.');
  }
  const keyRows = db
    .prepare(
      `SELECT user_id, fingerprint FROM crypto_public_keys WHERE user_id IN (${expected.map(() => '?').join(',') || 'NULL'})`,
    )
    .all(...expected) as { user_id: string; fingerprint: string }[];
  const fingerprints = new Map(keyRows.map((row) => [row.user_id, row.fingerprint]));
  for (const recipient of payload.recipients) {
    if (fingerprints.get(recipient.userId) !== recipient.fingerprint) {
      throw appError('CONFLICT', 'Fingerprint khóa người nhận đã thay đổi.');
    }
  }

  const { signature, ...unsigned } = payload;
  let valid: boolean;
  try {
    const signingKey = createPublicKey({
      key: Buffer.from(payload.signingPublicKey, 'base64'),
      format: 'der',
      type: 'spki',
    });
    valid =
      signingKey.asymmetricKeyType === 'ed25519' &&
      verify(null, Buffer.from(canonicalJson(unsigned)), signingKey, Buffer.from(signature, 'base64'));
  } catch {
    valid = false;
  }
  if (!valid) throw appError('VALIDATION_FAILED', 'Chữ ký payload mã hóa không hợp lệ.');
}
