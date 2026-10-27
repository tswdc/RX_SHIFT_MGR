import {
  ArrowLeftRight,
  CalendarDays,
  ChartColumn,
  ClipboardList,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  adminOnly?: boolean;
  /** Hidden for admins who don't work shifts themselves. */
  shiftsOnly?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/schedule', label: 'Schedule', icon: CalendarDays },
  { to: '/my-shifts', label: 'My Shifts', icon: ClipboardList, shiftsOnly: true },
  { to: '/swaps', label: 'Swaps', icon: ArrowLeftRight, shiftsOnly: true },
  { to: '/summary', label: 'Summary', icon: ChartColumn },
  { to: '/admin', label: 'Admin', icon: ShieldCheck, adminOnly: true },
];
