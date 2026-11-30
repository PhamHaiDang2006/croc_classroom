import {
  OperatorMonitorResponseSchema,
  type MonitoredAccount,
  type MonitoredTransfer,
  type OperatorMonitorResponse,
} from '@croc-classroom/shared';
import type { Db } from '../db/index.js';

const RETENTION_MS = 7 * 24 * 60 * 60_000;
const HISTORY_PAGE_SIZE = 100;
const CLEANUP_INTERVAL_MS = 60 * 60_000;

interface AccountRow {
  id: string;
  role: 'lecturer' | 'student';
  username: string | null;
  mssv: string | null;
  full_name: string;
  class_label: string | null;
  activated: number;
  disabled: number;
  created_at: string;
  last_seen_at: string | null;
}

interface TransferRow {
  ticket_id: string;
  assignment_id: string;
  assignment_title: string;
  kind: MonitoredTransfer['kind'];
  status: MonitoredTransfer['status'];
  failure_reason: MonitoredTransfer['failureReason'];
  route: MonitoredTransfer['route'];
  sender_id: string | null;
  sender_label: string;
  sender_observed_ip: string | null;
  sender_ip_source: MonitoredTransfer['senderIpSource'];
  receiver_id: string | null;
  receiver_label: string;
  receiver_observed_ip: string | null;
  receiver_ip_source: MonitoredTransfer['receiverIpSource'];
  expected_bytes: number;
  transferred_bytes: number | null;
  bytes_source: MonitoredTransfer['bytesSource'];
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  duration_ms: number | null;
}

function mapAccount(row: AccountRow): MonitoredAccount {
  return {
    id: row.id,
    role: row.role,
    username: row.username,
    mssv: row.mssv,
    fullName: row.full_name,
    classLabel: row.class_label,
    activated: row.activated === 1,
    disabled: row.disabled === 1,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  };
}

function mapTransfer(row: TransferRow, now: number): MonitoredTransfer {
  const durationMs = row.duration_ms ?? (
    row.started_at ? Math.max(0, now - Date.parse(row.started_at)) : null
  );
  const bytes = row.transferred_bytes;
  return {
    ticketId: row.ticket_id,
    assignmentId: row.assignment_id,
    assignmentTitle: row.assignment_title,
    kind: row.kind,
    status: row.status,
    failureReason: row.failure_reason,
    route: row.route,
    senderId: row.sender_id,
    senderLabel: row.sender_label,
    senderObservedIp: row.sender_observed_ip,
    senderIpSource: row.sender_ip_source,
    receiverId: row.receiver_id,
    receiverLabel: row.receiver_label,
    receiverObservedIp: row.receiver_observed_ip,
    receiverIpSource: row.receiver_ip_source,
    expectedBytes: row.expected_bytes,
    transferredBytes: bytes,
    bytesSource: row.bytes_source,
    createdAt: row.created_at,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationMs,
    averageBytesPerSecond: bytes !== null && durationMs !== null && durationMs > 0
      ? bytes * 1000 / durationMs
      : null,
  };
}

export class MonitoringService {
  private cleanupTimer?: NodeJS.Timeout;

  constructor(private readonly db: Db) {}

  start(): void {
    this.pruneExpired();
    this.cleanupTimer = setInterval(() => this.pruneExpired(), CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref();
  }

  close(): void {
    clearInterval(this.cleanupTimer);
  }

  private pruneExpired(): void {
    const cutoff = new Date(Date.now() - RETENTION_MS).toISOString();
    this.db.prepare('DELETE FROM transfer_audit WHERE created_at < ?').run(cutoff);
  }

  getMonitor(historyOffset: number): OperatorMonitorResponse {
    this.pruneExpired();
    const now = Date.now();
    const accounts = this.db.prepare(
      `SELECT u.id, u.role, u.username, u.mssv, u.full_name, u.class_label,
              (u.password_hash IS NOT NULL) AS activated, u.disabled, u.created_at,
              (SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at
       FROM users u
       WHERE u.role IN ('lecturer', 'student')
       ORDER BY CASE u.role WHEN 'lecturer' THEN 0 ELSE 1 END, u.full_name COLLATE NOCASE`,
    ).all() as AccountRow[];
    const readTransfers = (where: string, limit?: number, offset = 0) => {
      const suffix = limit === undefined ? '' : ' LIMIT ? OFFSET ?';
      const params = limit === undefined ? [] : [limit, offset];
      return this.db.prepare(
        `SELECT * FROM transfer_audit WHERE ${where} ORDER BY created_at DESC, ticket_id DESC${suffix}`,
      ).all(...params) as TransferRow[];
    };
    const activeTransfers = readTransfers("status IN ('cho', 'dang_chay')");
    const historyRows = readTransfers(
      "status IN ('xong', 'loi', 'het_han', 'huy')",
      HISTORY_PAGE_SIZE + 1,
      historyOffset,
    );
    const hasMoreHistory = historyRows.length > HISTORY_PAGE_SIZE;
    const response = {
      serverTime: new Date(now).toISOString(),
      retentionDays: 7 as const,
      lecturers: accounts.filter((account) => account.role === 'lecturer').map(mapAccount),
      students: accounts.filter((account) => account.role === 'student').map(mapAccount),
      activeTransfers: activeTransfers.map((row) => mapTransfer(row, now)),
      history: historyRows.slice(0, HISTORY_PAGE_SIZE).map((row) => mapTransfer(row, now)),
      historyOffset,
      hasMoreHistory,
    };
    return OperatorMonitorResponseSchema.parse(response);
  }
}
