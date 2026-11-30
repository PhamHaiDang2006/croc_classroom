import { z } from 'zod';
import { IdSchema, MssvSchema, TimestampSchema, UsernameSchema } from './common.js';
import { TicketKindSchema, TicketStatusSchema, TransferFailureReasonSchema } from './constants.js';

export const MonitoredAccountSchema = z.object({
  id: IdSchema,
  role: z.enum(['lecturer', 'student']),
  username: UsernameSchema.nullable(),
  mssv: MssvSchema.nullable(),
  fullName: z.string(),
  classLabel: z.string().nullable(),
  activated: z.boolean(),
  disabled: z.boolean(),
  createdAt: TimestampSchema,
  lastSeenAt: TimestampSchema.nullable(),
});
export type MonitoredAccount = z.infer<typeof MonitoredAccountSchema>;

export const TransferObservationSourceSchema = z.enum(['http', 'websocket']);

export const MonitoredTransferSchema = z.object({
  ticketId: IdSchema,
  assignmentId: IdSchema,
  assignmentTitle: z.string(),
  kind: TicketKindSchema,
  status: TicketStatusSchema,
  failureReason: TransferFailureReasonSchema.nullable(),
  route: z.enum(['vps', 'peer']),
  senderId: IdSchema.nullable(),
  senderLabel: z.string(),
  senderObservedIp: z.string().nullable(),
  senderIpSource: TransferObservationSourceSchema.nullable(),
  receiverId: IdSchema.nullable(),
  receiverLabel: z.string(),
  receiverObservedIp: z.string().nullable(),
  receiverIpSource: TransferObservationSourceSchema.nullable(),
  expectedBytes: z.int().nonnegative(),
  transferredBytes: z.int().nonnegative().nullable(),
  bytesSource: z.enum(['croc_engine', 'manifest']).nullable(),
  createdAt: TimestampSchema,
  startedAt: TimestampSchema.nullable(),
  endedAt: TimestampSchema.nullable(),
  durationMs: z.int().nonnegative().nullable(),
  averageBytesPerSecond: z.number().nonnegative().nullable(),
});
export type MonitoredTransfer = z.infer<typeof MonitoredTransferSchema>;

export const OperatorMonitorQuerySchema = z.object({
  historyOffset: z.coerce.number().int().min(0).max(10_000).default(0),
});

export const OperatorMonitorResponseSchema = z.object({
  serverTime: TimestampSchema,
  retentionDays: z.literal(7),
  lecturers: z.array(MonitoredAccountSchema),
  students: z.array(MonitoredAccountSchema),
  activeTransfers: z.array(MonitoredTransferSchema),
  history: z.array(MonitoredTransferSchema),
  historyOffset: z.int().nonnegative(),
  hasMoreHistory: z.boolean(),
});
export type OperatorMonitorResponse = z.infer<typeof OperatorMonitorResponseSchema>;
