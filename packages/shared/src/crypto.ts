import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.js';
import { ManifestSchema, Sha256HexSchema } from './manifest.js';

const Base64Schema = z.string().regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/);

export const PublicCryptoKeySchema = z.object({
  version: z.literal(1),
  exchangePublicKey: Base64Schema.max(1024),
  signingPublicKey: Base64Schema.max(1024),
  fingerprint: Sha256HexSchema,
});
export type PublicCryptoKey = z.infer<typeof PublicCryptoKeySchema>;

export const UserCryptoKeySchema = PublicCryptoKeySchema.extend({
  userId: IdSchema,
  createdAt: TimestampSchema,
});
export type UserCryptoKey = z.infer<typeof UserCryptoKeySchema>;

export const WrappedDataKeySchema = z.object({
  version: z.literal(1),
  ephemeralPublicKey: Base64Schema.max(1024),
  nonce: Base64Schema.length(16),
  ciphertext: Base64Schema.length(44),
  tag: Base64Schema.length(24),
});
export type WrappedDataKey = z.infer<typeof WrappedDataKeySchema>;

export const RecipientKeyEnvelopeSchema = z.object({
  userId: IdSchema,
  fingerprint: Sha256HexSchema,
  wrappedKey: WrappedDataKeySchema,
});
export type RecipientKeyEnvelope = z.infer<typeof RecipientKeyEnvelopeSchema>;

/**
 * Signed public descriptor for an opaque AES-256-GCM package. The original filenames,
 * file manifest, and content are inside the encrypted package, not this descriptor.
 */
export const EncryptedPayloadSchema = z.object({
  version: z.literal(1),
  payloadId: IdSchema,
  ciphertextManifest: ManifestSchema,
  authorId: IdSchema,
  authorFingerprint: Sha256HexSchema,
  authorExchangePublicKey: Base64Schema.max(1024),
  signingPublicKey: Base64Schema.max(1024),
  recipients: z.array(RecipientKeyEnvelopeSchema).min(1).max(101),
  signature: Base64Schema.max(1024),
});
export type EncryptedPayload = z.infer<typeof EncryptedPayloadSchema>;

/** Stable JSON encoding used as the signed representation of encrypted payload descriptors. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new TypeError('Value is not JSON serializable.');
    return encoded;
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`;
}
