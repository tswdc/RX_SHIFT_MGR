import { Lock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

export function SwapLockedBadge() {
  return (
    <Badge
      variant="locked"
      title="เวรที่แลกไปแล้วหนึ่งครั้งไม่สามารถแลกซ้ำได้"
    >
      <Lock className="size-3" aria-hidden />
      แลกแล้ว (ล็อก)
    </Badge>
  );
}
