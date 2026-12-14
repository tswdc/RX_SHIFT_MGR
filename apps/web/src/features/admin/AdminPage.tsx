import { useState } from 'react';
import { PageHeader, Segmented } from '@/components/ui/misc';
import { AuditPanel } from './AuditPanel';
import { PersonnelPanel } from './PersonnelPanel';
import { ShiftTagsPanel } from './ShiftTagsPanel';

export function AdminPage() {
  const [tab, setTab] = useState<'personnel' | 'tags' | 'audit'>('personnel');
  return (
    <div>
      <PageHeader title="ผู้ดูแลระบบ" description="จัดการรายชื่อบุคลากรและประเภทเวร" />
      <div className="mb-4">
        <Segmented
          label="หมวดผู้ดูแลระบบ"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'personnel', label: 'บุคลากร' },
            { value: 'tags', label: 'ประเภทเวร' },
            { value: 'audit', label: 'ประวัติการใช้งาน' },
          ]}
        />
      </div>
      {tab === 'personnel' ? (
        <PersonnelPanel />
      ) : tab === 'tags' ? (
        <ShiftTagsPanel />
      ) : (
        <AuditPanel />
      )}
    </div>
  );
}
