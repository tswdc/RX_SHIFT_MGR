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
    : `${full ? 'คนครบ' : 'ขาดคน'}: ${assigned}/${required} เภสัชกร`;
  return (
    <Badge
      variant={full ? 'full' : 'understaffed'}
      aria-label={`จัดเภสัชกรแล้ว ${assigned} จาก ${required} คน`}
    >
      {label}
    </Badge>
  );
}
