import { ArrowLeftRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

export function SwappedBadge() {
  return (
    <Badge variant="locked" title="เวรนี้มีการแลกเปลี่ยนแล้ว">
      <ArrowLeftRight className="size-3" aria-hidden />
      แลกแล้ว
    </Badge>
  );
}
