import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import { createLoopbackEngine } from '@croc-classroom/croc-engine/testing';
import type { TransferEvent } from '@croc-classroom/shared';
import { fixtureClientConfig, fixtureIssuedTicket, fixtureManifest, fixtureTicketInfo } from '@croc-classroom/shared/fixtures';
import { Jobs } from '../src/main/jobs.js';
import { LocalFiles } from '../src/main/files.js';
import { RestClient } from '../src/main/rest.js';

it.each([true, false])(
  'submit succeeds only when the worker returns a receipt (receipt=%s)',
  async (withReceipt) => {
    const dir = await mkdtemp(join(tmpdir(), 'classroom-submit-'));
    try {
      const api = new RestClient('http://localhost');
      const engine = createLoopbackEngine();
      const events: TransferEvent[] = [];
      const ticket = {
        ...fixtureIssuedTicket,
        kind: 'nop_bai' as const,
        ticketId: fixtureTicketInfo.ticketId,
        crocCode: engine.generateCode(),
        expiresAt: new Date(Date.now() + 10000).toISOString(),
      };
      const info = { ...fixtureTicketInfo, receipt: withReceipt ? fixtureTicketInfo.receipt : null };
      vi.spyOn(api, 'call').mockResolvedValue(info);
      const files = new LocalFiles(dir, dir);
      const jobs = new Jobs(
        api,
        engine,
        files,
        fixtureClientConfig,
        () => ({
          serverUrl: api.origin,
          workDir: dir,
          collectDir: dir,
          seedingEnabled: true,
          seedingConcurrency: 1,
        }),
        (e) => events.push(e),
        () => {},
        () => [],
        { trustedFingerprint: () => undefined },
      );
      const input = join(dir, 'input'),
        output = join(dir, 'output');
      await mkdir(input);
      await mkdir(output);
      await writeFile(join(input, 'answer'), 'payload');
      const receiver = engine.receive({
        relay: fixtureClientConfig.relay,
        code: ticket.crocCode,
        outDir: output,
        timeoutMs: 10000,
      });
      const { operationId } = jobs.submit(ticket, input, fixtureManifest);
      await jobs.running.get(operationId)!.done;
      expect((await receiver.done).ok).toBe(true);
      expect(events.at(-1)?.phase).toBe(withReceipt ? 'succeeded' : 'failed');
      // The croc leg itself succeeded in both cases, so it is measured either way.
      const measured = events.filter((e) => e.transferStats);
      expect(measured.length).toBeGreaterThan(0);
      expect(measured.at(-1)!.transferStats).toMatchObject({ bytes: ticket.totalBytes });
      expect(measured.at(-1)!.transferStats!.durationMs).toBeGreaterThan(0);
      expect(measured.at(-1)!.transferStats!.averageBytesPerSecond).toBeGreaterThan(0);
      expect(events.some((e) => e.phase === 'transferring' && e.transferStats)).toBe(false);
      // Biên nhận chỉ có số liệu gói mã hóa; danh sách file thật được nhớ theo mã bài nộp.
      expect(await files.contents(fixtureTicketInfo.receipt!.submissionId, 'submission')).toEqual(
        withReceipt ? fixtureManifest : undefined,
      );
      if (withReceipt) {
        expect(events.at(-1)?.receipt).toEqual(info.receipt);
        expect(JSON.parse(await readFile(join(dir, 'receipts', ticket.assignmentId), 'utf8'))).toEqual(
          info.receipt,
        );
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

function harness(dir: string) {
  const api = new RestClient('http://localhost');
  const engine = createLoopbackEngine();
  const events: TransferEvent[] = [];
  const jobs = new Jobs(
    api,
    engine,
    new LocalFiles(dir, dir),
    fixtureClientConfig,
    () => ({ serverUrl: api.origin, workDir: dir, collectDir: dir, seedingEnabled: true, seedingConcurrency: 1 }),
    (e) => events.push(e),
    () => {},
    () => [],
    { trustedFingerprint: () => undefined },
  );
  return { api, engine, events, jobs };
}

it('sender reports sender-ready once croc holds the relay room', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'classroom-ready-'));
  try {
    const { api, engine, jobs } = harness(dir);
    const ticket = {
      ...fixtureIssuedTicket,
      kind: 'nop_bai' as const,
      ticketId: fixtureTicketInfo.ticketId,
      crocCode: engine.generateCode(),
      expiresAt: new Date(Date.now() + 10000).toISOString(),
    };
    const calls: string[] = [];
    vi.spyOn(api, 'call').mockImplementation(async (key) => {
      calls.push(key);
      return fixtureTicketInfo as never;
    });
    const input = join(dir, 'input'),
      output = join(dir, 'output');
    await mkdir(input);
    await mkdir(output);
    await writeFile(join(input, 'answer'), 'payload');
    const { operationId } = jobs.submit(ticket, input, fixtureManifest);
    // The receiver (VPS in production) joins only after the report, as the server enforces.
    await vi.waitFor(() => expect(calls).toContain('ticketSenderReady'));
    const receiver = engine.receive({ relay: fixtureClientConfig.relay, code: ticket.crocCode, outDir: output, timeoutMs: 10000 });
    await jobs.running.get(operationId)!.done;
    expect((await receiver.done).ok).toBe(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('receiver waits for senderReady before starting croc', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'classroom-wait-'));
  try {
    const { api, engine, jobs } = harness(dir);
    const ticket = {
      ...fixtureIssuedTicket,
      kind: 'gv_thu_bai' as const,
      ticketId: fixtureTicketInfo.ticketId,
      crocCode: engine.generateCode(),
      expiresAt: new Date(Date.now() + 10000).toISOString(),
    };
    let senderReady = false;
    vi.spyOn(api, 'call').mockImplementation(async () => ({ ...fixtureTicketInfo, status: 'dang_chay', senderReady }) as never);
    const receive = vi.spyOn(engine, 'receive');
    const job = jobs.start('collect', ticket.assignmentId, async (j) => {
      await jobs.move(j, ticket, join(dir, 'out'), false);
    });
    await mkdir(join(dir, 'out'));
    await new Promise((r) => setTimeout(r, 700));
    expect(receive).not.toHaveBeenCalled();

    const input = join(dir, 'input');
    await mkdir(input);
    await writeFile(join(input, 'answer'), 'payload');
    const sender = engine.send({ relay: fixtureClientConfig.relay, code: ticket.crocCode, payloadDir: input, timeoutMs: 10000 });
    senderReady = true;
    await jobs.running.get(job.operationId)!.done;
    expect(receive).toHaveBeenCalledOnce();
    expect((await sender.done).ok).toBe(true);
    expect(await readFile(join(dir, 'out', 'answer'), 'utf8')).toBe('payload');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('receiver stops waiting when the ticket ends before the sender is ready', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'classroom-ended-'));
  try {
    const { api, engine, events, jobs } = harness(dir);
    const ticket = {
      ...fixtureIssuedTicket,
      kind: 'gv_thu_bai' as const,
      ticketId: fixtureTicketInfo.ticketId,
      crocCode: engine.generateCode(),
      expiresAt: new Date(Date.now() + 10000).toISOString(),
    };
    vi.spyOn(api, 'call').mockResolvedValue({ ...fixtureTicketInfo, status: 'loi', failureReason: 'peer_disconnected', senderReady: false } as never);
    const receive = vi.spyOn(engine, 'receive');
    const job = jobs.start('collect', ticket.assignmentId, async (j) => {
      await jobs.move(j, ticket, dir, false);
    });
    await jobs.running.get(job.operationId)!.done;
    expect(receive).not.toHaveBeenCalled();
    expect(events.at(-1)?.phase).toBe('failed');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
