import { cn } from '@/lib/utils';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

const PALETTE = [
  'bg-teal-600',
  'bg-indigo-600',
  'bg-amber-600',
  'bg-rose-600',
  'bg-sky-600',
  'bg-emerald-700',
  'bg-violet-600',
];
const colorFor = (id: string) =>
  PALETTE[[...id].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % PALETTE.length];

export function AvatarStack({
  people,
  max = 3,
  size = 'sm',
}: {
  people: { id: string; name: string }[];
  max?: number;
  size?: 'sm' | 'md';
}) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  const dim = size === 'sm' ? 'size-6 text-[10px]' : 'size-8 text-xs';
  return (
    <div className="flex -space-x-1.5" aria-label={people.map((p) => p.name).join(', ')}>
      {shown.map((person) => (
        <span
          key={person.id}
          title={person.name}
          className={cn(
            'grid place-items-center rounded-full font-semibold text-white ring-2 ring-background',
            dim,
            colorFor(person.id),
          )}
        >
          {initials(person.name)}
        </span>
      ))}
      {extra > 0 && (
        <span
          className={cn(
            'grid place-items-center rounded-full bg-muted font-semibold text-muted-foreground ring-2 ring-background',
            dim,
          )}
        >
          +{extra}
        </span>
      )}
    </div>
  );
}
