import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EncryptedPayload, Manifest } from '@croc-classroom/shared';
import {
  fixtureLecturerAssignment,
  fixtureLecturerAssignmentDetail,
  fixtureManifest,
} from '@croc-classroom/shared/fixtures';
import { withContents } from '../src/main/contents.js';
import { LocalFiles } from '../src/main/files.js';

/** Server chỉ thấy một file gói mã hóa. */
const ciphertext: Manifest = {
  version: 1,
  files: [{ path: 'payload.bin', size: 209_715_541, sha256: 'c'.repeat(64) }],
};
const encrypted = {
  ...fixtureLecturerAssignmentDetail,
  fileCount: 1,
  totalSize: 209_715_541,
  manifest: ciphertext,
  encryption: { ciphertextManifest: ciphertext } as unknown as EncryptedPayload,
};

describe('withContents', () => {
  it('replaces the encrypted package numbers with the real file list once known', () => {
    const view = withContents(encrypted, fixtureManifest);
    expect(view).toMatchObject({ fileCount: 3, totalSize: 10, manifest: fixtureManifest, filesHidden: false });
    expect(view.encryption).toBe(encrypted.encryption);
  });

  it('marks an encrypted assignment as hidden while its file list is unknown', () => {
    expect(withContents(encrypted, undefined)).toMatchObject({ fileCount: 1, manifest: ciphertext, filesHidden: true });
  });

  it('trusts the server numbers of a legacy unencrypted assignment', () => {
    expect(withContents(fixtureLecturerAssignmentDetail, undefined)).toMatchObject({ fileCount: 3, filesHidden: false });
  });

  it('treats a list row without a known file list as hidden and adds no manifest to it', () => {
    const row = { ...fixtureLecturerAssignment, fileCount: 1 };
    expect(withContents(row, undefined)).toMatchObject({ fileCount: 1, filesHidden: true });
    const known = withContents(row, fixtureManifest);
    expect(known).toMatchObject({ fileCount: 3, totalSize: 10, filesHidden: false });
    expect(known).not.toHaveProperty('manifest');
  });
});

describe('LocalFiles contents', () => {
  it('remembers the real file list across restarts and forgets it on delete', async () => {
    const root = await mkdtemp(join(tmpdir(), 'classroom-contents-'));
    try {
      const id = randomUUID();
      const files = new LocalFiles(root, root);
      expect(await files.contents(id)).toBeUndefined();
      await files.rememberContents(id, fixtureManifest);
      await files.clear(id);
      const restart = new LocalFiles(root, root);
      expect(await restart.contents(id)).toEqual(fixtureManifest);
      await restart.forgetContents(id);
      expect(await restart.contents(id)).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
