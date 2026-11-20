import { cn } from '@/lib/utils';

/** Developer credit shown on the sign-in page and at the bottom of every signed-in page. */
export function DeveloperCredit({ className }: { className?: string }) {
  return (
    <p className={cn('text-xs leading-relaxed text-muted-foreground', className)}>
      พัฒนาโดย รศ.ดร.ธันว์ สุวรรณเดชา
      <br />
      สำนักวิชาเภสัชศาสตร์ มหาวิทยาลัยวลัยลักษณ์
    </p>
  );
}
