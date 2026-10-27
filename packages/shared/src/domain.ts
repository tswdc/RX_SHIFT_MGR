/**
 * Domain values that both the API and the web client must agree on.
 * Enum literals mirror the Prisma enums in apps/api/prisma/schema.prisma.
 */

export const ROLES = ['ADMIN', 'PHARMACY'] as const;
export type Role = (typeof ROLES)[number];

export const SWAP_STATUSES = ['PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED'] as const;
export type SwapStatus = (typeof SWAP_STATUSES)[number];

/** Swaps must be initiated and accepted at least this long before the earliest involved shift. */
export const SWAP_MIN_LEAD_TIME_MS = 24 * 60 * 60 * 1000;

/** Reminder window: shifts starting between NOW()+23h45m and NOW()+24h15m. */
export const REMINDER_WINDOW_START_MS = (23 * 60 + 45) * 60 * 1000;
export const REMINDER_WINDOW_END_MS = (24 * 60 + 15) * 60 * 1000;

/** Viewport width (px) at and above which the desktop calendar grid is shown. */
export const DESKTOP_BREAKPOINT_PX = 768;

/** Minimum touch target edge (px) for interactive elements. */
export const MIN_TAP_TARGET_PX = 44;

export const HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
export const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
