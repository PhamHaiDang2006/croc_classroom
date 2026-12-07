import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MainLog, redact } from '../src/main/log.js';

describe('redact', () => {
  it('hides croc codes, session tokens and bearer headers', () => {
    const croc = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const token = 'Zm9vYmFyYmF6cXV4cXV1eGZvb2JhcmJhenF1eHF1dXg';
    const text = redact(`code ${croc} token ${token} Authorization: Bearer abc.def`);
    expect(text).not.toContain(croc);
    expect(text).not.toContain(token);
    expect(text).not.toContain('abc.def');
    expect(text).toBe('code [đã che] token [đã che] Authorization: Bearer [đã che]');
  });

  it('keeps assignment ids and file paths of stack traces readable', () => {
    const id = '6604a505-31b8-4959-b87c-5d34d717b6ec';
    const frame = '    at collect (/home/user/Projects/CROC_Project/apps/desktop/dist/main.cjs:120:7)';
    expect(redact(`assignment ${id}`)).toBe(`assignment ${id}`);
    expect(redact(frame)).toBe(frame);
  });
});

describe('MainLog', () => {
  it('appends timestamped lines with error stacks and rotates past the size limit', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'classroom-log-'));
    try {
      const file = join(dir, 'logs', 'main.log');
      const log = new MainLog(file, () => new Date('2026-12-07T08:00:00.000Z'), 200);
      log.write('start', 'v0.1.1');
      log.write('startup failed', new Error('không mở được CSDL'));
      const first = await readFile(file, 'utf8');
      expect(first).toMatch(/^2026-12-07T08:00:00.000Z start v0.1.1\n2026-12-07T08:00:00.000Z startup failed Error: không mở được CSDL\n {4}at /);
      for (let i = 0; i < 5; i++) log.write('window close');
      expect((await stat(file + '.1')).size).toBeGreaterThanOrEqual(200);
      expect((await stat(file)).size).toBeLessThan(200);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('never throws when the log cannot be written', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'classroom-log-'));
    try {
      // Thư mục cha là file thường nên không tạo được thư mục log.
      await writeFile(join(dir, 'blocker'), '');
      const log = new MainLog(join(dir, 'blocker', 'logs', 'main.log'));
      expect(() => log.write('start')).not.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
