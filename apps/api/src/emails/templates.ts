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
    `แจ้งขอแลกเวรร้านยาจาก ${args.requester.fullName}`,
    {
      preheader: `${args.requester.fullName} มีความประสงค์แลกเวรร้านยากับคุณ.`,
      heading: 'คำขอแลกเปลี่ยนเวรร้านยา',
      paragraphs: [
        `เรียน ${args.target.fullName},`,
        `${args.requester.fullName} มีความประสงค์แลกเวรร้านยากับคุณ สามารถแลกเปลี่ยนได้เพียงครั้งเดียวเท่านั้น`,
      ],
      details: [
        ['คุณจะต้องไปปฏิบัติงาน', describe(args.requesterShift)],
        ['ผู้ร้องขอจะไปปฏิบัติงาน', describe(args.targetShift)],
        ['ตอบรับภายในวันเวลา', formatInstant(args.expiresAt)],
      ],
      buttons: [
        { label: 'ยอมรับ', url: link('accept') },
        { label: 'ปฏิเสธ', url: link('decline'), variant: 'secondary' },
      ],
      footnote: 'คุณจะถูกขอให้ยืนยันก่อนที่จะมีการเปลี่ยนแปลงใดๆ เกิดขึ้น',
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
    `ยกเลิกการแลกเวรร้านยาจาก ${other.fullName}`,
    {
      preheader: 'ยกเลิกการแลกเวรร้านยา',
      heading: 'คำขอการแลกเวรร้านยาถูกยกเลิก',
      paragraphs: [
        `เรียน ${args.recipient.fullName},`,
        args.reason ??
          `${args.requester.fullName} ยกเลิกคำขอการแลกเวรร้านยา คุณไม่ต้องดำเนินการใด ๆ`,
      ],
      details: [
        ['เวรร้านยา ', describe(isRequester ? args.requesterShift : args.targetShift)],
        [
          `${other.fullName}`,
          describe(isRequester ? args.targetShift : args.requesterShift),
        ],
      ],
      buttons: [{ label: 'ดูเวรร้านยาของฉัน', url: appUrl('/my-shifts') }],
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
  return message('SWAP_RESPONSE', args.recipient, 'ยืนยันการแลกเวรร้านยา', {
    preheader: `การแลกเวรร้านยากับ ${args.other.fullName} ได้รับการยืนยัน`,
    heading: 'การแลกเวรร้านยาได้รับการยืนยัน',
    paragraphs: [
      `เรียน ${args.recipient.fullName},`,
      `การแลกเวรร้านยากับ ${args.other.fullName} ได้รับการยืนยัน ระบบได้ล๊อคการแลกเวร คุณไม่สามารถแลกเวรได้อีก ยกเว้นจะยกเลิกการแลกเวรครั้งนี้ก่อน`,
    ],
    details: [
      ['วันเวลาปฏิบัติการใหม่', describe(args.newShift)],
      ['วันเวลาปฏิบัติการที่แลกไป', describe(args.oldShift)],
    ],
    buttons: [{ label: 'ดูเวรร้านยาของฉัน', url: appUrl('/my-shifts') }],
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
    `${args.target.fullName} ปฏิเสธคำขอแลกเวรร้านยา`,
    {
      preheader: 'คำขอแลกเวรร้านยาถูกปฏิเสธ',
      heading: 'การเวรร้านยาถูกปฏิเสธ',
      paragraphs: [
        `เรียน ${args.requester.fullName},`,
        `${args.target.fullName} ปฏิเสธคำขอแลกเวรร้านยา คุณยังสามารถแลกเวลาปฏิบัติการกับคนอื่น ๆ ได้`,
      ],
      details: [
        ['เวลาปฏิบัติการของคุณ', describe(args.requesterShift)],
        ['เวลาปฏิบัติการที่คุณต้องการแลก', describe(args.targetShift)],
      ],
      buttons: [{ label: 'ค้นหาการแลกเวรร้านยาใหม่', url: appUrl('/swaps') }],
    },
  );
}

/** To the requester: nobody answered before the 24-hour cutoff. */
export function swapExpiredEmail(args: {
  requester: Person;
  target: Person;
  requesterShift: ShiftInfo;
}): EmailMessage {
  return message('SWAP_RESPONSE', args.requester, 'คำขอแลกเวรร้านยาหมดอายุ', {
    preheader: 'คำขอแลกเวรร้านยาหมดอายุ เนื่องจากไม่มีการตอบรับ',
    heading: 'คำขอแลกเวรร้านยาหมดอายุ',
    paragraphs: [
      `เรียน ${args.requester.fullName},`,
      `${args.target.fullName} ไม่ได้ตอบรับการแลกเวรร้านยาในเวลาที่กำหนด เวลาปฏิบัติการยังคงเดิม`,
    ],
    details: [['เวลาปฏิบัติการของคุณ', describe(args.requesterShift)]],
    buttons: [{ label: 'ดูเวรร้านยาของฉัน', url: appUrl('/my-shifts') }],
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
    `แจ้งเตือนเวรร้านยา ${args.shift.tagName}`,
    {
      preheader: `จ้งเตือนเวรร้านยา : ${describe(args.shift)}`,
      heading: 'แจ้งเตือนเวรร้านยาวันพรุ่งนี้',
      paragraphs: [
        `เรียน ${args.recipient.fullName},`,
        'แจ้งเตือนเวรร้านยาวันพรุ่งนี้',
      ],
      details: [
        ['เวรร้านยา', describe(args.shift)],
        [
          'ปฏิบัติงานร่วมกับ',
          args.coworkers.length > 0 ? args.coworkers.join(', ') : 'ยังไม่มีใครเข้าเวรร่วมด้วย',
        ],
      ],
      buttons: [{ label: 'ดูเวรร้านยาของฉัน', url: appUrl('/my-shifts') }],
    },
  );
}

/** Batch notice after auto-assign or manual assignment. */
export function assignmentsEmail(args: { recipient: Person; shifts: ShiftInfo[] }): EmailMessage {
  const count = args.shifts.length;
  return message(
    'ADMIN_BROADCAST',
    args.recipient,
    `คุณมีเวรร้านยา ${count} ครั้ง`,
    {
      preheader: `คุณมีเวรร้านยา ${count}  ครั้ง`,
      heading: 'คุณมีเวรร้านยาที่ได้รับการจัดสรรค์ ',
      paragraphs: [
        `เรียน ${args.recipient.fullName},`,
        `คุณมีเวรร้านยาที่ได้รับการจัดสรรค์ดังนี้:`,
      ],
      details: args.shifts
        .slice()
        .sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
        .map((shift, index) => [`${index + 1}.`, describe(shift)]),
      buttons: [{ label: 'ดูเวรร้านยาของฉัน', url: appUrl('/my-shifts') }],
    },
  );
}
