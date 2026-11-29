import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { DeadlineReminders } from '../src/main/deadline-reminders.js';

it('ignores a corrupt local reminder ledger instead of blocking the desktop session', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-reminders-'));
  const file = join(root, 'deadline-reminders.json');
  await writeFile(file, '{not valid json');
  const reminders = new DeadlineReminders(file, async () => [], () => {});
  try {
    await expect(reminders.restore()).resolves.toBeUndefined();
    expect(reminders.enabled).toBe(false);
  } finally {
    await reminders.stop();
    await rm(root, { recursive: true, force: true });
  }
});
