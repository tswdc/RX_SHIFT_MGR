import { Badge } from '@/components/ui/badge';

export function CapacityBadge({
  assigned,
  required,
  compact = false,
}: {
  assigned: number;
  required: number;
  compact?: boolean;
}) {
  const full = assigned >= required;
  const label = compact
    ? `${assigned}/${required}`
    : `${full ? 'Fully staffed' : 'Understaffed'}: ${assigned}/${required} Pharmacist${required === 1 ? '' : 's'}`;
  return (
    <Badge
      variant={full ? 'full' : 'understaffed'}
      aria-label={`${assigned} of ${required} pharmacists assigned`}
    >
      {label}
    </Badge>
  );
}
