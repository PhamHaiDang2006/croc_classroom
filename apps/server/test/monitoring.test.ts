import { afterEach, expect, it } from 'vitest';
import { accountsHarness, type AccountsHarness } from './helpers.js';

let h: AccountsHarness;
afterEach(async () => { await h?.app.close(); });

it('operator sees bounded transfer history with average rate and HTTP-observed IP provenance', async () => {
  h = await accountsHarness();
  await h.accounts.service.createOperator({
    username: 'operator1',
    fullName: 'Quản trị vận hành',
    password: 'mat-khau-op-123',
  });
  const login = await h.call('POST', '/auth/login', {
    body: { role: 'operator', username: 'operator1', password: 'mat-khau-op-123' },
  });
  const token = login.json().token as string;
  const now = Date.now();
  const lecturerId = (h.db.prepare("SELECT id FROM users WHERE role = 'lecturer'").get() as { id: string }).id;
  const createdAt = new Date(now - 20_000).toISOString();
  const startedAt = new Date(now - 10_000).toISOString();
  const endedAt = new Date(now).toISOString();
  const insert = h.db.prepare(
    `INSERT INTO transfer_audit (
      ticket_id, assignment_id, assignment_title, kind, status, route, sender_id, sender_label,
      sender_observed_ip, sender_ip_source, receiver_id, receiver_label, expected_bytes,
      transferred_bytes, bytes_source, created_at, started_at, ended_at, duration_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  insert.run(
    '00000000-0000-4000-8000-000000000401',
    '00000000-0000-4000-8000-000000000201',
    'Bài kiểm tra',
    'phat_de',
    'xong',
    'peer',
    lecturerId,
    'Người gửi (operator1)',
    '192.0.2.10',
    'http',
    null,
    'VPS',
    1000,
    1000,
    'manifest',
    createdAt,
    startedAt,
    endedAt,
    10_000,
  );
  insert.run(
    '00000000-0000-4000-8000-000000000402',
    '00000000-0000-4000-8000-000000000201',
    'Bài cũ',
    'nop_bai',
    'xong',
    'vps',
    lecturerId,
    'Người gửi (operator1)',
    null,
    null,
    null,
    'VPS',
    1,
    1,
    'manifest',
    new Date(now - 8 * 24 * 60 * 60_000).toISOString(),
    startedAt,
    endedAt,
    10_000,
  );

  const response = await h.call('GET', '/operator/monitor?historyOffset=0', { token });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json()).toMatchObject({
    retentionDays: 7,
    history: [{
      ticketId: '00000000-0000-4000-8000-000000000401',
      status: 'xong',
      senderObservedIp: '192.0.2.10',
      senderIpSource: 'http',
      transferredBytes: 1000,
      bytesSource: 'manifest',
      durationMs: 10_000,
      averageBytesPerSecond: 100,
    }],
    hasMoreHistory: false,
  });
  expect(h.db.prepare('SELECT ticket_id FROM transfer_audit WHERE ticket_id = ?')
    .get('00000000-0000-4000-8000-000000000402')).toBeUndefined();
  expect((await h.call('GET', '/operator/monitor', { token: await h.loginLecturer() })).statusCode).toBe(403);
});
