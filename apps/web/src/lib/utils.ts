import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Merge Tailwind class names, letting later utilities win (shadcn/ui convention). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** Full name without the surname (last word), keeping titles: "อาจารย์ ดร.พรพักตร์ ศิระธนารัณฑ์" → "อาจารย์ ดร.พรพักตร์". */
export function firstName(fullName: string): string {
  const tokens = fullName.trim().split(/\s+/).filter(Boolean);
  return tokens.length > 1 ? tokens.slice(0, -1).join(' ') : fullName.trim();
}
