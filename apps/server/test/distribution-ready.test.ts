import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import { afterEach, expect, it } from 'vitest';
import type { ReceiveOptions } from '@croc-classroom/croc-engine';
import { createLoopbackEngine } from '@croc-classroom/croc-engine/testing';
import { createAccounts } from '../src/accounts/index.js';
import { buildApp } from '../src/app.js';
import { createAssignments } from '../src/assignments/index.js';
import { Distribution } from '../src/distribution/service.js';
import { createTransferOutcomeHandler } from '../src/outcomes.js';
import { createSubmissions } from '../src/submissions/index.js';
import { systemClock } from '../src/ports/clock.js';
import { createIdentity, sealPayload, type CryptoIdentity } from '../../desktop/src/main/encryption.js';
import {
  FAST_ARGON2,
  LECTURER,
  activatedStudents,
  testConfig,
  testDb,
  type AccountsHarness,
} from './helpers.js';

/**
 * croc 10.7.0 fails the handshake on both sides when the receiver joins the relay room first.
 * These tests pin the ordering: the VPS worker only starts receiving after the client sender reports
 * `sender-ready`, and a VPS sender marks `senderReady` itself so clients know when to start.
 */

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function harness() {
  const root = await mkdtemp(join(tmpdir(), 'distribution-ready-'));
  const db = testDb();
  const config = testConfig({ DATA_DIR: join(root, 'data') });
  const loopback = createLoopbackEngine();
  const receives: ReceiveOptions[] = [];
  const engine = { ...loopback, receive: (o: ReceiveOptions) => (receives.push(o), loopback.receive(o)) };
  const accounts = createAccounts({ db, clock: systemClock, passwordParams: FAST_ARGON2 });
  const lecturer = await accounts.service.createLecturer(LECTURER);
  const lecturerIdentity = createIdentity();
  const cryptoIdentities = new Map<string, CryptoIdentity>([[lecturer.id, lecturerIdentity]]);
  accounts.service.registerCryptoKey(lecturer.id, lecturerIdentity);
  const distribution = new Distribution(db, config, engine);
  const assignments = createAssignments({ db, clock: systemClock, limits: config.limits, tickets: distribution, seeding: distribution });
  const submissions = createSubmissions({ db, clock: systemClock, limits: config.limits, tickets: distribution });
  distribution.outcomes = createTransferOutcomeHandler({ assignments: assignments.service, submissions: submissions.service });
  await distribution.start();
  const app: FastifyInstance = await buildApp({
    config,
    db,
    clock: systemClock,
    sessions: accounts.sessions,
    modules: [accounts.routes, assignments.routes, submissions.routes, distribution.routes],
  });
  cleanup = async () => {
    await distribution.close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  };
  const call: AccountsHarness['call'] = (method, url, { token, body } = {}) =>
    app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body === undefined ? {} : { payload: body as object }) });
  const login = await call('POST', '/auth/login', { body: { role: 'lecturer', username: LECTURER.username, password: LECTURER.password } });
  const gv = login.json().token as string;
  const payload = join(root, 'payload');
  await mkdir(join(payload, 'bài tập'), { recursive: true });
  await writeFile(join(payload, 'bài tập', 'đề.txt'), 'hello');
  const encryptedPayload = join(root, 'encrypted-payload');
  const encryption = await sealPayload(
    lecturerIdentity,
    lecturer.id,
    [accounts.service.myCryptoKey(lecturer.id)],
    payload,
    encryptedPayload,
  );
  return {
    call,
    gv,
    root,
    payload: encryptedPayload,
    sourcePayload: payload,
    lecturerId: lecturer.id,
    lecturerIdentity,
    manifest: encryption.ciphertextManifest,
    encryption,
    engine,
    receives,
    assignments,
    harness: { call, cryptoIdentities, accounts, db } as AccountsHarness,
  };
}

async function until(check: () => Promise<boolean> | boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await delay(20);
  }
}

it('worker waits for the client sender before receiving an upload', async () => {
  const h = await harness();
  const created = await h.call('POST', '/assignments', { token: h.gv, body: { title: 'Đề', deadlineAt: null, encryption: h.encryption } });
  expect(created.statusCode, created.body).toBe(201);
  const { assignment, ticket } = created.json();

  await delay(100);
  expect(h.receives).toHaveLength(0);
  expect((await h.call('GET', `/tickets/${ticket.ticketId}`, { token: h.gv })).json()).toMatchObject({ senderReady: false, status: 'dang_chay' });

  const send = h.engine.send({ payloadDir: h.payload, code: ticket.crocCode, relay: { address: 'unused', password: 'unused' }, timeoutMs: 5000 });
  await new Promise<void>((resolve) => send.onReady(resolve));
  const ready = await h.call('POST', `/tickets/${ticket.ticketId}/sender-ready`, { token: h.gv });
  expect(ready.statusCode, ready.body).toBe(200);
  expect(ready.json()).toMatchObject({ senderReady: true });
  // Repeating the report is harmless.
  expect((await h.call('POST', `/tickets/${ticket.ticketId}/sender-ready`, { token: h.gv })).statusCode).toBe(200);

  expect(await send.done).toMatchObject({ ok: true });
  await until(async () => (await h.call('GET', `/assignments/${assignment.id}`, { token: h.gv })).json().status === 'da_phat_hanh');
  expect(h.receives).toHaveLength(1);
  const audit = h.harness.db.prepare(
    'SELECT status, sender_observed_ip, sender_ip_source, started_at, ended_at, expected_bytes, transferred_bytes, bytes_source FROM transfer_audit WHERE ticket_id = ?',
  ).get(ticket.ticketId) as {
    status: string;
    sender_observed_ip: string | null;
    sender_ip_source: string | null;
    started_at: string | null;
    ended_at: string | null;
    expected_bytes: number;
    transferred_bytes: number | null;
    bytes_source: string | null;
  };
  expect(audit).toMatchObject({
    status: 'xong',
    sender_observed_ip: '127.0.0.1',
    sender_ip_source: 'http',
    bytes_source: 'croc_engine',
  });
  expect(audit.started_at).not.toBeNull();
  expect(audit.ended_at).not.toBeNull();
  expect(audit.expected_bytes).toBeGreaterThan(0);
  expect(audit.transferred_bytes).toBeGreaterThan(0);
});

it('only the sender of a live ticket may report sender-ready', async () => {
  const h = await harness();
  const created = await h.call('POST', '/assignments', { token: h.gv, body: { title: 'Đề', deadlineAt: null, encryption: h.encryption } });
  const { ticket } = created.json();
  const students = await activatedStudents(h.harness, h.gv, ['20210001']);
  const other = await h.call('POST', `/tickets/${ticket.ticketId}/sender-ready`, { token: students['20210001']!.token });
  expect(other.statusCode).toBe(404);

  const renewed = await h.call('POST', `/assignments/${created.json().assignment.id}/upload-ticket`, { token: h.gv });
  expect(renewed.statusCode, renewed.body).toBe(201);
  const stale = await h.call('POST', `/tickets/${ticket.ticketId}/sender-ready`, { token: h.gv });
  expect(stale.statusCode).toBe(409);
  expect(stale.json().error.code).toBe('TICKET_STATE_INVALID');
  await delay(50);
  expect(h.receives).toHaveLength(0);
});

it('a VPS sender marks the ticket ready for the receiving client', async () => {
  const h = await harness();
  const students = await activatedStudents(h.harness, h.gv, ['20210002']);
  const sv = students['20210002']!;
  const encryptedPayload = join(h.root, 'encrypted-for-student');
  const encryption = await sealPayload(
    h.lecturerIdentity,
    h.lecturerId,
    [h.harness.accounts.service.myCryptoKey(h.lecturerId), h.harness.accounts.service.myCryptoKey(sv.id)],
    h.sourcePayload,
    encryptedPayload,
  );
  const created = await h.call('POST', '/assignments', { token: h.gv, body: { title: 'Đề', deadlineAt: null, encryption } });
  const { assignment, ticket } = created.json();
  const send = h.engine.send({ payloadDir: encryptedPayload, code: ticket.crocCode, relay: { address: 'unused', password: 'unused' }, timeoutMs: 5000 });
  await h.call('POST', `/tickets/${ticket.ticketId}/sender-ready`, { token: h.gv });
  await send.done;
  await until(async () => (await h.call('GET', `/assignments/${assignment.id}`, { token: h.gv })).json().status === 'da_phat_hanh');

  const joined = await h.call('POST', '/join', { token: sv.token, body: { codePhrase: assignment.codePhrase } });
  expect(joined.statusCode, joined.body).toBe(200);
  const fetched = await h.call('POST', `/assignments/${assignment.id}/fetch`, { token: sv.token, body: { localSubnets: [] } });
  expect(fetched.statusCode, fetched.body).toBe(200);
  const vpsTicket = fetched.json().ticket;
  await until(async () => (await h.call('GET', `/tickets/${vpsTicket.ticketId}`, { token: sv.token })).json().senderReady === true);
});
