import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { CONTRACT_VERSION } from '@croc-classroom/shared';
import { assertCompatibleServer, ClientError, RestClient } from '../src/main/rest.js';

let server: Server | undefined;

async function healthServer(contractVersion: number) {
  server = createServer((req, res) => {
    if (req.url !== '/health') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Không tìm thấy' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', contractVersion, serverTime: new Date().toISOString() }));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return new RestClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
}

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

describe('assertCompatibleServer', () => {
  it('accepts a server on the same contract version', async () => {
    await expect(assertCompatibleServer(await healthServer(CONTRACT_VERSION))).resolves.toBeUndefined();
  });

  it('names the server as outdated when it runs an older contract', async () => {
    const error = await assertCompatibleServer(await healthServer(CONTRACT_VERSION - 1)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ClientError);
    expect(error).toMatchObject({ code: 'SERVER_INCOMPATIBLE' });
    expect((error as Error).message).toContain('Hãy cập nhật máy chủ');
    expect((error as Error).message).toContain(`v${CONTRACT_VERSION - 1}`);
  });

  it('names the app as outdated when the server runs a newer contract', async () => {
    const error = await assertCompatibleServer(await healthServer(CONTRACT_VERSION + 1)).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'SERVER_INCOMPATIBLE' });
    expect((error as Error).message).toContain('Hãy cập nhật ứng dụng');
  });
});
