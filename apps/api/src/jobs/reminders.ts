import { REMINDER_WINDOW_END_MS, REMINDER_WINDOW_START_MS } from '@rx/shared';
import { idempotencyKey } from '../emails/EmailService';
import { sendEmail } from '../emails/mailer';
import { shiftReminderEmail } from '../emails/templates';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';

/**
 * Email every pharmacist whose shift starts between NOW()+23h45m and
 * NOW()+24h15m and who has not been reminded yet. Run every 15 minutes, the
 * 30-minute window gives each shift two chances.
 *
 * Each assignment is claimed (reminderSent false → true) before sending, so
 * overlapping runs or several API instances never send twice; if delivery
 * fails the claim is released and the next run retries.
 */
export async function sendShiftReminders(
  now = new Date(),
): Promise<{ sent: number; failed: number }> {
  const due = await prisma.shiftAssignment.findMany({
    where: {
      reminderSent: false,
      user: { isActive: true },
      shift: {
        startTime: {
          gte: new Date(now.getTime() + REMINDER_WINDOW_START_MS),
          lte: new Date(now.getTime() + REMINDER_WINDOW_END_MS),
        },
      },
    },
    include: {
      user: true,
      shift: {
        include: { tag: true, assignments: { include: { user: { select: { fullName: true } } } } },
      },
    },
  });

  let sent = 0;
  let failed = 0;
  for (const assignment of due) {
    const { count } = await prisma.shiftAssignment.updateMany({
      where: { id: assignment.id, reminderSent: false, userId: assignment.userId },
      data: { reminderSent: true },
    });
    if (count === 0) continue; // claimed by another run, or reassigned meanwhile

    // System notice (Rule 2): no senderUserId, so no user token is ever loaded
    // here. The key covers reruns and the two chances each shift gets; it
    // includes the assignee because a swap hands the reminder to someone else.
    const reminder = shiftReminderEmail({
      recipient: assignment.user,
      shift: {
        tagName: assignment.shift.tag.name,
        startTime: assignment.shift.startTime,
        endTime: assignment.shift.endTime,
      },
      coworkers: assignment.shift.assignments
        .filter((a) => a.userId !== assignment.userId)
        .map((a) => a.user.fullName),
    });
    const delivered = await sendEmail({
      ...reminder,
      idempotencyKey: idempotencyKey(
        assignment.id,
        assignment.shift.startTime,
        assignment.userId,
        reminder.type,
      ),
    });
    if (delivered) {
      sent += 1;
    } else {
      failed += 1;
      await prisma.shiftAssignment.updateMany({
        where: { id: assignment.id, userId: assignment.userId },
        data: { reminderSent: false },
      });
    }
  }

  if (sent || failed) logger.info({ sent, failed }, 'Shift reminders processed');
  return { sent, failed };
}
