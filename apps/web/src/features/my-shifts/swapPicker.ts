import type { SwapOptionDto } from '@rx/shared';
import { formatShiftDate } from '@/lib/dates';

export interface OptionFilter {
  /** Free text matched against name, shift type and the displayed date. */
  term: string;
  /** Only this shift type, or null for all. */
  tagName: string | null;
}

export function filterOptions(options: SwapOptionDto[], filter: OptionFilter): SwapOptionDto[] {
  const words = filter.term.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return options.filter((o) => {
    if (filter.tagName && o.tagName !== filter.tagName) return false;
    const haystack = `${o.fullName} ${o.tagName} ${formatShiftDate(o.startTime)}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

export function distinctTags(options: SwapOptionDto[]): { name: string; colorCode: string }[] {
  const seen = new Map<string, string>();
  for (const o of options) if (!seen.has(o.tagName)) seen.set(o.tagName, o.colorCode);
  return [...seen].map(([name, colorCode]) => ({ name, colorCode }));
}

export interface DayGroup {
  key: string;
  label: string;
  options: SwapOptionDto[];
}

/** Options grouped by calendar day (input is already sorted by start time). */
export function groupByDay(options: SwapOptionDto[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const o of options) {
    const key = o.startTime.slice(0, 10) + formatShiftDate(o.startTime);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.options.push(o);
    else groups.push({ key, label: formatShiftDate(o.startTime), options: [o] });
  }
  return groups;
}

export interface PersonGroup {
  userId: string;
  fullName: string;
  options: SwapOptionDto[];
}

/** Options grouped by colleague, ordered by name (Thai collation), recent partners first. */
export function groupByPerson(
  options: SwapOptionDto[],
  recentUserIds: string[] = [],
): PersonGroup[] {
  const map = new Map<string, PersonGroup>();
  for (const o of options) {
    const g = map.get(o.userId) ?? { userId: o.userId, fullName: o.fullName, options: [] };
    g.options.push(o);
    map.set(o.userId, g);
  }
  const rank = (id: string) => {
    const i = recentUserIds.indexOf(id);
    return i === -1 ? Number.POSITIVE_INFINITY : i;
  };
  return [...map.values()].sort(
    (a, b) => rank(a.userId) - rank(b.userId) || a.fullName.localeCompare(b.fullName, 'th'),
  );
}

const RECENT_KEY = 'rx.swap.recentPeers';
const RECENT_MAX = 5;

export function loadRecentPeers(storage: Pick<Storage, 'getItem'> = localStorage): string[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberPeer(
  userId: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): void {
  try {
    const next = [userId, ...loadRecentPeers(storage).filter((id) => id !== userId)].slice(
      0,
      RECENT_MAX,
    );
    storage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable (private mode): recents are a nicety */
  }
}
