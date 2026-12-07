import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import type WebSocket from 'ws';
import { expect, it, vi } from 'vitest';
import { ClientMessageSchema, WS_SUBPROTOCOL, type ClientMessage } from '@croc-classroom/shared';
import { fixtureClientConfig } from '@croc-classroom/shared/fixtures';
import { computeManifest } from '@croc-classroom/shared/node';
import { createLoopbackEngine } from '@croc-classroom/croc-engine/testing';
import { Connection } from '../src/main/socket.js';
import { LocalFiles } from '../src/main/files.js';
import { Jobs } from '../src/main/jobs.js';
import { RestClient } from '../src/main/rest.js';

async function supportsLoopback() {
  const server = createServer((socket) => socket.destroy());
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') return false;
    return await new Promise<boolean>((resolve) => {
      const socket = connect({ host: '127.0.0.1', port: address.port });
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
  } catch {
    return false;
  } finally {
    if (server.listening)
      await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const loopbackAvailable = await supportsLoopback();

it.skipIf(!loopbackAvailable)('announces verified payloads and serves the requested ticket over authenticated WebSocket', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-seeder-'));
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/ws' });
  await once(server, 'listening');
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Missing loopback address');
  const origin = 'http://127.0.0.1:' + addr.port;
  const token = randomUUID();
  const api = new RestClient(origin, token);
  const files = new LocalFiles(root, root);
  const engine = createLoopbackEngine();
  const jobs = new Jobs(
    api,
    engine,
    files,
    fixtureClientConfig,
    () => ({
      serverUrl: origin,
      workDir: root,
      collectDir: root,
      seedingEnabled: true,
      seedingConcurrency: 1,
    }),
    () => {},
    () => {},
    () => [],
    { trustedFingerprint: () => undefined },
  );
  const client = new Connection(
    jobs,
    () => {},
    () => {},
    false,
  );
  const messages: ClientMessage[] = [];
  const connected = new Promise<[WebSocket, IncomingMessage]>((resolve) => {
    server.once('connection', (peer, request) => {
      peer.on('message', (raw: Buffer) => messages.push(ClientMessageSchema.parse(JSON.parse(raw.toString()))));
      resolve([peer, request]);
    });
  });
  try {
    const id = randomUUID(),
      ticketId = randomUUID(),
      dir = join(root, 'payload'),
      out = join(root, 'out');
    await mkdir(dir);
    await mkdir(out);
    await writeFile(join(dir, 'đề.txt'), 'đề');
    await files.keep(id, dir, await computeManifest(dir));
    client.connect();
    const [peer, request] = await connected;
    expect(request.headers.authorization === 'Bearer ' + token).toBe(true);
    expect(peer.protocol).toBe(WS_SUBPROTOCOL);
    await vi.waitFor(() => expect(messages[0]?.type).toBe('hello'));
    peer.send(
      JSON.stringify({
        type: 'welcome',
        userId: randomUUID(),
        serverTime: new Date().toISOString(),
        heartbeatSeconds: 30,
      }),
    );
    await vi.waitFor(() => expect(messages).toContainEqual({ type: 'seed.announce', assignmentIds: [id] }));
    const code = engine.generateCode();
    const receive = engine.receive({ code, relay: fixtureClientConfig.relay, outDir: out, timeoutMs: 5000 });
    peer.send(
      JSON.stringify({
        type: 'serve.request',
        assignmentId: id,
        ticketId,
        crocCode: code,
        expiresAt: new Date(Date.now() + 5000).toISOString(),
      }),
    );
    expect((await receive.done).ok).toBe(true);
    expect(await readFile(join(out, 'đề.txt'), 'utf8')).toBe('đề');
    await vi.waitFor(() => expect(messages).toContainEqual({ type: 'serve.result', ticketId, ok: true }));
  } finally {
    client.stop();
    for (const peer of server.clients) peer.terminate();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await jobs.stop();
    await rm(root, { recursive: true, force: true });
  }
});
