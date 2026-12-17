/**
 * Table and column description shared by the PostgreSQL to MariaDB data
 * migration. Order matters: parents come before children (foreign keys), so
 * loading goes top to bottom and deleting goes bottom to top.
 *
 * Mirrors prisma/schema.prisma. If a model changes, update it here too (the
 * `spec.test.ts` column-name check against the MySQL baseline catches drift).
 */

export type Kind = 'uuid' | 'text' | 'int' | 'bool' | 'ts' | 'json' | 'enum';

export interface Col {
  name: string;
  kind: Kind;
  nullable?: boolean;
  /** VARCHAR/CHAR length in characters (MariaDB counts code points). */
  maxChars?: number;
  /** TEXT limit in bytes (utf8mb4). */
  maxBytes?: number;
  values?: readonly string[];
}

export interface TableSpec {
  name: string;
  cols: readonly Col[];
}

const id: Col = { name: 'id', kind: 'uuid' };
const uuid = (name: string, nullable = false): Col => ({ name, kind: 'uuid', nullable });
const varchar = (name: string, maxChars: number, nullable = false): Col => ({
  name,
  kind: 'text',
  maxChars,
  nullable,
});
const text = (name: string, nullable = false): Col => ({
  name,
  kind: 'text',
  maxBytes: 65_535,
  nullable,
});
const int = (name: string, nullable = false): Col => ({ name, kind: 'int', nullable });
const bool = (name: string): Col => ({ name, kind: 'bool' });
const ts = (name: string, nullable = false): Col => ({ name, kind: 'ts', nullable });
const enumCol = (name: string, values: readonly string[]): Col => ({
  name,
  kind: 'enum',
  values,
});

export const TABLES: readonly TableSpec[] = [
  {
    name: 'ShiftTag',
    cols: [
      id,
      varchar('name', 100),
      varchar('colorCode', 7),
      varchar('defaultStartTime', 5),
      varchar('defaultEndTime', 5),
      int('defaultRequiredStaff'),
      ts('createdAt'),
      ts('updatedAt'),
    ],
  },
  {
    name: 'User',
    cols: [
      id,
      // VARCHAR(191) on MySQL: Prisma's default for a unique String column.
      varchar('azureAdObjectId', 191, true),
      varchar('email', 320),
      varchar('fullName', 200),
      enumCol('role', ['ADMIN', 'PHARMACY']),
      bool('worksShifts'),
      bool('isActive'),
      varchar('jobTitle', 200, true),
      varchar('department', 200, true),
      varchar('companyName', 200, true),
      varchar('onPremisesSamAccountName', 200, true),
      { name: 'directoryProfile', kind: 'json', nullable: true },
      ts('profileSyncedAt', true),
      varchar('termsVersion', 32, true),
      ts('termsAcceptedAt', true),
      ts('createdAt'),
      ts('updatedAt'),
    ],
  },
  {
    name: 'Shift',
    cols: [
      id,
      uuid('tagId'),
      ts('startTime'),
      ts('endTime'),
      int('requiredStaffCount'),
      uuid('recurrenceGroupId', true),
      text('notes', true),
      ts('createdAt'),
      ts('updatedAt'),
    ],
  },
  {
    name: 'ShiftAssignment',
    cols: [
      id,
      uuid('shiftId'),
      uuid('userId'),
      bool('isSwapped'),
      uuid('swappedFromUserId', true),
      bool('reminderSent'),
      ts('assignedAt'),
    ],
  },
  {
    name: 'ShiftSwapRequest',
    cols: [
      id,
      uuid('requesterAssignmentId'),
      uuid('targetAssignmentId'),
      uuid('requesterId'),
      uuid('targetUserId'),
      enumCol('status', ['PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED']),
      varchar('actionToken', 64, true),
      ts('expiresAt'),
      ts('createdAt'),
      ts('updatedAt'),
      ts('respondedAt', true),
      ts('cancelledAt', true),
    ],
  },
  {
    name: 'UserOAuthToken',
    cols: [
      id,
      uuid('userId'),
      // Copied byte for byte; never decoded, trimmed or re-encrypted.
      text('encryptedRefreshToken'),
      varchar('iv', 24),
      varchar('authTag', 32),
      varchar('scope', 1000),
      ts('lastRefreshedAt'),
      bool('isRevoked'),
      varchar('revocationReason', 2000, true),
      ts('revokedAt', true),
      ts('createdAt'),
      ts('updatedAt'),
    ],
  },
  {
    name: 'EmailNotificationLog',
    cols: [
      id,
      enumCol('notificationType', [
        'SWAP_REQUEST',
        'SWAP_RESPONSE',
        'SWAP_CANCELLED',
        'SHIFT_REMINDER',
        'ADMIN_BROADCAST',
      ]),
      uuid('senderUserId', true),
      varchar('recipientEmail', 320),
      varchar('subject', 998),
      enumCol('providerUsed', ['GRAPH_API_DELEGATED', 'GRAPH_API_APP', 'SMTP_FALLBACK']),
      enumCol('deliveryStatus', ['QUEUED', 'SENT', 'FAILED', 'RETRYING']),
      int('attempts'),
      varchar('providerMessageId', 998, true),
      text('errorMessage', true),
      varchar('idempotencyKey', 64, true),
      ts('createdAt'),
      ts('updatedAt'),
    ],
  },
  {
    name: 'AuditLog',
    cols: [
      id,
      uuid('userId', true),
      varchar('actorEmail', 320),
      varchar('actorName', 200),
      varchar('action', 120),
      varchar('entityId', 64, true),
      int('statusCode', true),
      varchar('ipAddress', 64, true),
      ts('createdAt'),
    ],
  },
];

/** The only databases the tool will ever write to. */
export const ALLOWED_TARGET_DATABASES: readonly string[] = [
  'rx_shift_mgr',
  'rx_shift_mgr_rehearsal',
];
