import { ScrollText } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/form';
import { EmptyState, ErrorNotice, Spinner } from '@/components/ui/misc';
import { errorMessage } from '@/lib/api';
import { useAuditLogs } from '@/lib/queries';

const ACTION_LABEL: Record<string, string> = {
  SIGN_IN: 'เข้าสู่ระบบ',
  'POST /swaps': 'ขอแลกเวร',
  'POST /swaps/admin': 'ผู้ดูแลสลับเวร',
  'POST /swaps/:id/cancel': 'ยกเลิกคำขอแลกเวร',
  'POST /swaps/:id/accept': 'ตอบรับคำขอแลกเวร',
  'POST /swaps/:id/decline': 'ปฏิเสธคำขอแลกเวร',
  'POST /auth/accept-terms': 'ยอมรับข้อกำหนด',
  'POST /shifts': 'สร้างเวร',
  'PATCH /shifts/:id': 'แก้ไขเวร',
  'DELETE /shifts/:id': 'ลบเวร',
  'POST /personnel': 'เพิ่มบุคลากร',
  'PATCH /personnel/:id': 'แก้ไขบุคลากร',
  'DELETE /personnel/:id': 'ลบบุคลากร',
  'POST /personnel/import': 'นำเข้าบุคลากร',
  'POST /shift-tags': 'เพิ่มประเภทเวร',
  'PATCH /shift-tags/:id': 'แก้ไขประเภทเวร',
  'DELETE /shift-tags/:id': 'ลบประเภทเวร',
  'POST /scheduler/auto-assign': 'จัดเวรอัตโนมัติ',
};

const dateTime = new Intl.DateTimeFormat('th-TH', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Bangkok',
});

export function AuditPanel() {
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const logs = useAuditLogs({ page, action: filter.trim() || undefined });
  const data = logs.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="flex flex-col gap-4">
      <Input
        placeholder="ค้นหาการกระทำ เช่น swaps, shifts"
        value={filter}
        onChange={(e) => {
          setFilter(e.target.value);
          setPage(1);
        }}
        aria-label="ค้นหาการกระทำ"
      />
      {logs.isPending ? (
        <Spinner />
      ) : logs.error ? (
        <ErrorNotice message={errorMessage(logs.error)} />
      ) : data && data.items.length === 0 ? (
        <EmptyState icon={<ScrollText />} title="ยังไม่มีประวัติการใช้งาน">
          การเข้าสู่ระบบและการเปลี่ยนแปลงข้อมูลของผู้ใช้จะแสดงที่นี่
        </EmptyState>
      ) : (
        data && (
          <>
            <ul className="flex flex-col gap-2">
              {data.items.map((row) => (
                <li key={row.id}>
                  <Card className="flex flex-col gap-1 p-3">
                    <div className="font-medium">{ACTION_LABEL[row.action] ?? row.action}</div>
                    <div className="text-sm text-muted-foreground">
                      {row.actorName} · {row.actorEmail}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {dateTime.format(new Date(row.createdAt))}
                      {row.entityId ? ` · ${row.entityId.slice(0, 8)}` : ''}
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
            {pages > 1 && (
              <div className="flex items-center justify-between">
                <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  ก่อนหน้า
                </Button>
                <span className="text-sm text-muted-foreground">
                  หน้า {page} จาก {pages} · {data.total} รายการ
                </span>
                <Button
                  variant="outline"
                  disabled={page >= pages}
                  onClick={() => setPage(page + 1)}
                >
                  ถัดไป
                </Button>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}
