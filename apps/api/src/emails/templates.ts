import { env } from '../config/env';
import { formatInstant, formatShiftWindow } from '../lib/time';
import type { EmailNotificationType } from '../generated/prisma/client';
import type { EmailMessage } from './mailer';
import { renderEmail } from './layout';

export interface ShiftInfo {
  tagName: string;
  startTime: Date;
  endTime: Date;
}

export interface Person {
  email: string;
  fullName: string;
}

const describe = (shift: ShiftInfo) =>
  `${shift.tagName}: ${formatShiftWindow(shift.startTime, shift.endTime)}`;
const appUrl = (path: string) => new URL(path, env.APP_BASE_URL).toString();

function message(
  type: EmailNotificationType,
  to: Person,
  subject: string,
  content: Parameters<typeof renderEmail>[0],
): EmailMessage {
  return { type, to: to.email, subject, ...renderEmail(content) };
}

/** To the target: someone proposes to swap shifts with them. */
export function swapRequestEmail(args: {
  requester: Person;
  target: Person;
  requesterShift: ShiftInfo;
  targetShift: ShiftInfo;
  requestId: string;
  token: string;
  expiresAt: Date;
}): EmailMessage {
  const link = (decision: 'accept' | 'decline') =>
    appUrl(
      `/swaps/respond?requestId=${encodeURIComponent(args.requestId)}&token=${encodeURIComponent(args.token)}&decision=${decision}`,
    );
  return message(
    'SWAP_REQUEST',
    args.target,
    `Shift swap request from ${args.requester.fullName}`,
    {
      preheader: `${args.requester.fullName} would like to swap shifts with you.`,
      heading: 'Shift swap request',
      paragraphs: [
        `Hi ${args.target.fullName},`,
        `${args.requester.fullName} would like to swap shifts with you. If you agree, you take their shift and they take yours. Each shift can only be swapped once.`,
      ],
      details: [
        ['You would take', describe(args.requesterShift)],
        ['You would give up', describe(args.targetShift)],
        ['Respond by', formatInstant(args.expiresAt)],
      ],
      buttons: [
        { label: 'Agree to swap', url: link('accept') },
        { label: 'Decline', url: link('decline'), variant: 'secondary' },
      ],
      footnote: 'You will be asked to confirm before anything changes.',
    },
  );
}

/**
 * A PENDING request was withdrawn: by the requester (to the target), or by the
 * system because a shift changed (to both, with `reason`).
 */
export function swapCancelledEmail(args: {
  recipient: Person;
  requester: Person;
  target: Person;
  requesterShift: ShiftInfo;
  targetShift: ShiftInfo;
  reason?: string;
}): EmailMessage {
  const isRequester = args.recipient.email === args.requester.email;
  const other = isRequester ? args.target : args.requester;
  return message(
    'SWAP_CANCELLED',
    args.recipient,
    `Swap request with ${other.fullName} cancelled`,
    {
      preheader: 'A shift swap request was cancelled.',
      heading: 'Swap request cancelled',
      paragraphs: [
        `Hi ${args.recipient.fullName},`,
        args.reason ??
          `${args.requester.fullName} cancelled their swap request. Your schedule has not changed.`,
      ],
      details: [
        ['Your shift', describe(isRequester ? args.requesterShift : args.targetShift)],
        [
          `${other.fullName}'s shift`,
          describe(isRequester ? args.targetShift : args.requesterShift),
        ],
      ],
      buttons: [{ label: 'View my shifts', url: appUrl('/my-shifts') }],
    },
  );
}

/** To both parties: the swap went through. */
export function swapAcceptedEmail(args: {
  recipient: Person;
  other: Person;
  newShift: ShiftInfo;
  oldShift: ShiftInfo;
}): EmailMessage {
  return message('SWAP_RESPONSE', args.recipient, 'Shift swap confirmed', {
    preheader: `Your swap with ${args.other.fullName} is confirmed.`,
    heading: 'Shift swap confirmed',
    paragraphs: [
      `Hi ${args.recipient.fullName},`,
      `Your swap with ${args.other.fullName} is confirmed. These shifts are now locked and cannot be swapped again.`,
    ],
    details: [
      ['Your new shift', describe(args.newShift)],
      ['No longer yours', describe(args.oldShift)],
    ],
    buttons: [{ label: 'View my shifts', url: appUrl('/my-shifts') }],
  });
}

/** To the requester: the target said no. */
export function swapDeclinedEmail(args: {
  requester: Person;
  target: Person;
  requesterShift: ShiftInfo;
  targetShift: ShiftInfo;
}): EmailMessage {
  return message(
    'SWAP_RESPONSE',
    args.requester,
    `${args.target.fullName} declined your swap request`,
    {
      preheader: 'Your shift swap request was declined.',
      heading: 'Swap request declined',
      paragraphs: [
        `Hi ${args.requester.fullName},`,
        `${args.target.fullName} declined your swap request. You keep your shift, and you can still offer it to someone else.`,
      ],
      details: [
        ['Your shift', describe(args.requesterShift)],
        ['Requested shift', describe(args.targetShift)],
      ],
      buttons: [{ label: 'Find another swap', url: appUrl('/swaps') }],
    },
  );
}

/** To the requester: nobody answered before the 24-hour cutoff. */
export function swapExpiredEmail(args: {
  requester: Person;
  target: Person;
  requesterShift: ShiftInfo;
}): EmailMessage {
  return message('SWAP_RESPONSE', args.requester, 'Your swap request expired', {
    preheader: 'Your shift swap request expired without an answer.',
    heading: 'Swap request expired',
    paragraphs: [
      `Hi ${args.requester.fullName},`,
      `${args.target.fullName} did not respond before the 24-hour cutoff, so the request expired. You keep your shift.`,
    ],
    details: [['Your shift', describe(args.requesterShift)]],
    buttons: [{ label: 'View my shifts', url: appUrl('/my-shifts') }],
  });
}

/** 24-hour reminder for one assignment. */
export function shiftReminderEmail(args: {
  recipient: Person;
  shift: ShiftInfo;
  coworkers: string[];
}): EmailMessage {
  return message(
    'SHIFT_REMINDER',
    args.recipient,
    `Upcoming shift tomorrow: ${args.shift.tagName}`,
    {
      preheader: `Reminder: ${describe(args.shift)}`,
      heading: 'Upcoming Shift Tomorrow',
      paragraphs: [
        `Hi ${args.recipient.fullName},`,
        'This is a reminder that you are on duty in about 24 hours.',
      ],
      details: [
        ['Shift', describe(args.shift)],
        [
          'Working with',
          args.coworkers.length > 0 ? args.coworkers.join(', ') : 'No one else is assigned yet',
        ],
      ],
      buttons: [{ label: 'View my shifts', url: appUrl('/my-shifts') }],
    },
  );
}

/** Batch notice after auto-assign or manual assignment. */
export function assignmentsEmail(args: { recipient: Person; shifts: ShiftInfo[] }): EmailMessage {
  const count = args.shifts.length;
  return message(
    'ADMIN_BROADCAST',
    args.recipient,
    `You have ${count} new shift${count === 1 ? '' : 's'}`,
    {
      preheader: `${count} new shift${count === 1 ? '' : 's'} on your schedule.`,
      heading: 'New shifts on your schedule',
      paragraphs: [
        `Hi ${args.recipient.fullName},`,
        `You were assigned to the following shift${count === 1 ? '' : 's'}:`,
      ],
      details: args.shifts
        .slice()
        .sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
        .map((shift, index) => [`Shift ${index + 1}`, describe(shift)]),
      buttons: [{ label: 'View my shifts', url: appUrl('/my-shifts') }],
    },
  );
}
