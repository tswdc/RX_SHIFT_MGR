import { Lock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

export function SwapLockedBadge() {
  return (
    <Badge
      variant="locked"
      title="Shifts that have already been swapped once cannot be swapped again"
    >
      <Lock className="size-3" aria-hidden />
      Swapped (Locked)
    </Badge>
  );
}
