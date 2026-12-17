/**
 * Read-only invariant queries, run against PostgreSQL before the load and
 * against MariaDB after it. Every query selects at most a few ids and must
 * return zero rows. Ids and times only; no names, emails or token material.
 */

export type Dialect = 'postgres' | 'mysql';

export interface InvariantCheck {
  name: string;
  sql: string;
}

export function invariantChecks(dialect: Dialect): InvariantCheck[] {
  const pg = dialect === 'postgres';
  const q = (n: string): string => (pg ? `"${n}"` : `\`${n}\``);
  /** Rows where `col` does NOT match the (backslash-free) pattern. */
  const notMatch = (col: string, pattern: string): string =>
    pg ? `${q(col)} !~ '${pattern}'` : `NOT (CAST(${q(col)} AS BINARY) REGEXP '${pattern}')`;
  const limit = 'LIMIT 20';

  return [
    {
      // The rule PostgreSQL enforces with a deferred trigger and MariaDB only in the API.
      name: 'overlapping assignments for one pharmacist',
      sql: `SELECT a1.${q('userId')} AS ${q('userId')}, a1.${q('id')} AS ${q('assignmentA')}, a2.${q('id')} AS ${q('assignmentB')}, s1.${q('id')} AS ${q('shiftA')}, s2.${q('id')} AS ${q('shiftB')}
  FROM ${q('ShiftAssignment')} a1
  JOIN ${q('Shift')} s1 ON s1.${q('id')} = a1.${q('shiftId')}
  JOIN ${q('ShiftAssignment')} a2 ON a2.${q('userId')} = a1.${q('userId')} AND a1.${q('id')} < a2.${q('id')}
  JOIN ${q('Shift')} s2 ON s2.${q('id')} = a2.${q('shiftId')}
 WHERE s2.${q('startTime')} < s1.${q('endTime')} AND s2.${q('endTime')} > s1.${q('startTime')}
 ${limit}`,
    },
    {
      name: 'shift with more assignments than requiredStaffCount',
      sql: `SELECT s.${q('id')} AS ${q('id')}
  FROM ${q('Shift')} s
  JOIN (SELECT ${q('shiftId')}, COUNT(*) AS c FROM ${q('ShiftAssignment')} GROUP BY ${q('shiftId')}) x
    ON x.${q('shiftId')} = s.${q('id')}
 WHERE x.c > s.${q('requiredStaffCount')}
 ${limit}`,
    },
    {
      name: 'shift with end not after start, or requiredStaffCount below 1',
      sql: `SELECT ${q('id')} FROM ${q('Shift')}
 WHERE ${q('endTime')} <= ${q('startTime')} OR ${q('requiredStaffCount')} < 1 ${limit}`,
    },
    {
      name: 'assignment swapped from itself',
      sql: `SELECT ${q('id')} FROM ${q('ShiftAssignment')}
 WHERE ${q('swappedFromUserId')} = ${q('userId')} ${limit}`,
    },
    {
      name: 'swap request status out of step with token or timestamps',
      sql: `SELECT ${q('id')} FROM ${q('ShiftSwapRequest')}
 WHERE ((${q('status')} = 'PENDING') <> (${q('actionToken')} IS NOT NULL))
    OR ((${q('status')} = 'CANCELLED') <> (${q('cancelledAt')} IS NOT NULL))
    OR ((${q('status')} IN ('ACCEPTED', 'DECLINED')) <> (${q('respondedAt')} IS NOT NULL)) ${limit}`,
    },
    {
      name: 'swap request with the same assignment or the same user on both sides',
      sql: `SELECT ${q('id')} FROM ${q('ShiftSwapRequest')}
 WHERE ${q('requesterAssignmentId')} = ${q('targetAssignmentId')} OR ${q('requesterId')} = ${q('targetUserId')} ${limit}`,
    },
    {
      name: 'assignment pending as requester in more than one swap request',
      sql: `SELECT ${q('requesterAssignmentId')} AS ${q('id')} FROM ${q('ShiftSwapRequest')}
 WHERE ${q('status')} = 'PENDING' GROUP BY ${q('requesterAssignmentId')} HAVING COUNT(*) > 1 ${limit}`,
    },
    {
      name: 'assignment pending as target in more than one swap request',
      sql: `SELECT ${q('targetAssignmentId')} AS ${q('id')} FROM ${q('ShiftSwapRequest')}
 WHERE ${q('status')} = 'PENDING' GROUP BY ${q('targetAssignmentId')} HAVING COUNT(*) > 1 ${limit}`,
    },
    {
      name: 'token vault row with malformed iv, authTag or ciphertext, or revoke fields out of step',
      sql: `SELECT ${q('id')} FROM ${q('UserOAuthToken')}
 WHERE ${notMatch('iv', '^[0-9a-f]{24}$')}
    OR ${notMatch('authTag', '^[0-9a-f]{32}$')}
    OR ${notMatch('encryptedRefreshToken', '^[A-Za-z0-9+/]+={0,2}$')}
    OR (${q('isRevoked')} <> (${q('revokedAt')} IS NOT NULL))
    OR (${q('isRevoked')} <> (${q('revocationReason')} IS NOT NULL)) ${limit}`,
    },
    {
      name: 'shift tag with bad colour, bad HH:MM, equal start and end, or headcount below 1',
      sql: `SELECT ${q('id')} FROM ${q('ShiftTag')}
 WHERE ${notMatch('colorCode', '^#[0-9A-Fa-f]{6}$')}
    OR ${notMatch('defaultStartTime', '^([01][0-9]|2[0-3]):[0-5][0-9]$')}
    OR ${notMatch('defaultEndTime', '^([01][0-9]|2[0-3]):[0-5][0-9]$')}
    OR ${q('defaultStartTime')} = ${q('defaultEndTime')}
    OR ${q('defaultRequiredStaff')} < 1 ${limit}`,
    },
  ];
}
