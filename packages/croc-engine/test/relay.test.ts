import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer, connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { createCrocEngine } from '../src/engine.js';

const binary = resolve(
  'packages/croc-engine/bin',
  process.platform + '-' + process.arch,
  process.platform === 'win32' ? 'croc.exe' : 'croc',
);

async function reserveRelayPorts() {
  const reserve = async () => {
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing loopback port');
    return { server, port: (address as AddressInfo).port };
  };
  const reservations = await Promise.all([reserve(), reserve()]);
  await Promise.all(
    reservations.map(({ server }) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
  return reservations.map(({ port }) => port);
}

async function acceptsConnections(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    let settled = false;
    const finish = (result: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(100, () => finish(false));
  });
}

async function waitForRelay(server: ReturnType<typeof spawn>, port: number, output: string[]) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null || server.signalCode)
      throw new Error(`Relay exited before listening: ${output.join('').trim()}`);
    if (await acceptsConnections(port)) return;
    await delay(50);
  }
  throw new Error(`Relay did not listen on ${port}: ${output.join('').trim()}`);
}

async function supportsLoopback() {
  const server = createServer((socket) => socket.destroy());
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    return !!address && typeof address !== 'string' && await acceptsConnections(address.port);
  } catch {
    return false;
  } finally {
    if (server.listening)
      await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const loopbackAvailable = await supportsLoopback();

it.skipIf(!existsSync(binary) || !loopbackAvailable)(
  'pinned relay transfers nested Unicode files, cancels and times out',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'croc-engine-'));
    const payloadDir = join(root, 'source');
    const outDir = join(root, 'output');
    const ports = await reserveRelayPorts();
    const relay = { address: `127.0.0.1:${ports[0]}`, password: randomBytes(20).toString('hex') };
    const server = spawn(binary, ['relay', '--host', '127.0.0.1', '--ports', ports.join(',')], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, CROC_PASS: relay.password },
    });
    const output: string[] = [];
    server.stdout.on('data', (chunk: Buffer) => output.push(chunk.toString()));
    server.stderr.on('data', (chunk: Buffer) => output.push(chunk.toString()));
    const closed = new Promise<void>((resolve) => {
      if (server.exitCode !== null) resolve();
      else server.once('close', () => resolve());
    });
    const engine = createCrocEngine(binary);
    try {
      await mkdir(join(payloadDir, 'bài tập'), { recursive: true });
      await mkdir(outDir);
      await writeFile(join(payloadDir, 'bài tập', 'đề.txt'), 'hello');
      const options = { relay, code: engine.generateCode(), timeoutMs: 10000 };
      await waitForRelay(server, ports[0]!, output);
      const send = engine.send({ ...options, payloadDir });
      // croc 10.7.0 needs the sender in the relay room first; wait for the engine's signal.
      await new Promise<void>((resolve) => send.onReady(resolve));
      let lateReady = false;
      send.onReady(() => (lateReady = true));
      expect(lateReady).toBe(true);
      const receive = engine.receive({ ...options, outDir, maxBytes: 5 });
      expect(await Promise.all([send.done, receive.done])).toEqual([
        { ok: true, bytes: 5 },
        { ok: true, bytes: 5 },
      ]);
      expect(await readFile(join(outDir, 'bài tập', 'đề.txt'), 'utf8')).toBe('hello');
      const empty = join(root, 'empty');
      await mkdir(empty);
      const second = engine.receive({ ...options, outDir: empty, timeoutMs: 500 });
      expect(await second.done).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
      const pending = engine.receive({ ...options, outDir: empty });
      await delay(200);
      pending.cancel();
      pending.cancel();
      expect(await pending.done).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });

      // Documents why callers wait for onReady: receiver first breaks the handshake on both sides.
      const early = join(root, 'early');
      await mkdir(early);
      const racing = { ...options, code: engine.generateCode() };
      const receiverFirst = engine.receive({ ...racing, outDir: early });
      await delay(500);
      const senderSecond = engine.send({ ...racing, payloadDir });
      const [late, first] = await Promise.all([senderSecond.done, receiverFirst.done]);
      expect(late.ok).toBe(false);
      expect(first.ok).toBe(false);
    } finally {
      server.kill();
      await closed;
      await rm(root, { recursive: true, force: true });
    }
  },
  20000,
);

it.skipIf(!existsSync(binary) || !loopbackAvailable)(
  'resume continues a partial download and keeps it when the transfer fails',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'croc-resume-'));
    const payloadDir = join(root, 'source');
    const outDir = join(root, 'output');
    const ports = await reserveRelayPorts();
    const relay = { address: `127.0.0.1:${ports[0]}`, password: randomBytes(20).toString('hex') };
    const server = spawn(binary, ['relay', '--host', '127.0.0.1', '--ports', ports.join(',')], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, CROC_PASS: relay.password },
    });
    const output: string[] = [];
    server.stdout.on('data', (chunk: Buffer) => output.push(chunk.toString()));
    server.stderr.on('data', (chunk: Buffer) => output.push(chunk.toString()));
    const closed = new Promise<void>((resolve) => {
      if (server.exitCode !== null) resolve();
      else server.once('close', () => resolve());
    });
    const engine = createCrocEngine(binary);
    const size = 8 * 1024 * 1024;
    const content = randomBytes(size);
    // What croc leaves after an interrupted receive: the file pre-sized, received chunks filled in.
    const partialOf = async (folder: string, received: number) => {
      const file = Buffer.alloc(size);
      content.copy(file, 0, 0, received);
      await mkdir(join(outDir, '.receive-partial', folder), { recursive: true });
      await writeFile(join(outDir, '.receive-partial', folder, 'big.bin'), file);
    };
    const transfer = async (from: string) => {
      const options = { relay, code: engine.generateCode(), timeoutMs: 15000 };
      const send = engine.send({ ...options, payloadDir: from });
      await new Promise<void>((resolve) => send.onReady(resolve));
      const receive = engine.receive({ ...options, outDir, maxBytes: size, resume: true });
      const seen: number[] = [];
      receive.onProgress((p) => seen.push(p.bytesDone));
      const [sent, received] = await Promise.all([send.done, receive.done]);
      return { sent, received, firstProgress: seen.find((bytes) => bytes > 0) ?? 0 };
    };
    try {
      await mkdir(payloadDir);
      await writeFile(join(payloadDir, 'big.bin'), content);
      await mkdir(outDir);
      await waitForRelay(server, ports[0]!, output);

      // Same source folder: croc requests only the missing chunks, so progress starts at the partial.
      await partialOf('source', size * 0.75);
      const resumed = await transfer(payloadDir);
      expect(resumed.received).toEqual({ ok: true, bytes: size });
      expect(resumed.firstProgress).toBeGreaterThanOrEqual(size * 0.7);
      expect((await readFile(join(outDir, 'big.bin'))).equals(content)).toBe(true);
      expect(await readdir(outDir)).toEqual(['big.bin']);

      // Another source (different folder name): received from scratch, the stale partial is dropped.
      await rm(join(outDir, 'big.bin'));
      await partialOf('khac', size / 2);
      const other = join(root, 'other');
      await mkdir(other);
      await writeFile(join(other, 'big.bin'), content);
      const switched = await transfer(other);
      expect(switched.received).toEqual({ ok: true, bytes: size });
      expect((await readFile(join(outDir, 'big.bin'))).equals(content)).toBe(true);
      expect(await readdir(outDir)).toEqual(['big.bin']);

      // A failed receive keeps its partial for the next attempt.
      await rm(join(outDir, 'big.bin'));
      await partialOf('source', size / 4);
      const pending = engine.receive({ relay, code: engine.generateCode(), timeoutMs: 15000, outDir, resume: true });
      await delay(200);
      pending.cancel();
      expect(await pending.done).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
      expect(await readdir(join(outDir, '.receive-partial'))).toEqual(['source']);

      // Anything else in outDir is refused rather than mixed into the result.
      await writeFile(join(outDir, 'la.txt'), 'x');
      const refused = engine.receive({ relay, code: engine.generateCode(), timeoutMs: 15000, outDir, resume: true });
      expect(await refused.done).toMatchObject({ ok: false, error: { code: 'PATH_ESCAPE' } });
    } finally {
      server.kill();
      await closed;
      await rm(root, { recursive: true, force: true });
    }
  },
  30000,
);
