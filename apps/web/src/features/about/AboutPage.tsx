import { CalendarDays, Repeat, Users } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/misc';

const FEATURES = [
  { icon: Users, text: 'เภสัชกรหลายคนต่อหนึ่งเวร' },
  { icon: CalendarDays, text: 'จัดตารางเวรอัตโนมัติอย่างเป็นธรรม' },
  { icon: Repeat, text: 'แลกเวรได้หนึ่งทอด ควบคุมโดยระบบ และแจ้งเตือนทางอีเมล' },
];

export function AboutPage() {
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="เกี่ยวกับโปรแกรม" />
      <Card className="flex flex-col items-center gap-3 p-6 text-center">
        <img src="/icons/icon.svg" alt="" className="size-16" />
        <h2 className="text-lg font-semibold">RX Shift Manager</h2>
        <p className="text-sm text-muted-foreground">
          ระบบจัดการเวรปฏิบัติงานของเภสัชกรร้านยา ใช้งานสะดวกบนมือถือ ดูตารางเวร จัดเวรอัตโนมัติ
          และขอแลกเวรได้ในที่เดียว
        </p>
        <ul className="w-full space-y-2 text-left text-sm">
          {FEATURES.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-3">
              <Icon className="size-5 shrink-0 text-primary" />
              {text}
            </li>
          ))}
        </ul>
      </Card>
      <Card className="mt-4 p-6 text-center">
        <p className="text-xs text-muted-foreground">พัฒนาโดย</p>
        <p className="mt-1 font-semibold">รศ.ดร.ธันว์ สุวรรณเดชา</p>
        <p className="text-sm text-muted-foreground">สำนักวิชาเภสัชศาสตร์ มหาวิทยาลัยวลัยลักษณ์</p>
      </Card>
    </div>
  );
}
