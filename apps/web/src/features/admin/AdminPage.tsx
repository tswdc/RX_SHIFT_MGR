import { useState } from 'react';
import { PageHeader, Segmented } from '@/components/ui/misc';
import { PersonnelPanel } from './PersonnelPanel';
import { ShiftTagsPanel } from './ShiftTagsPanel';

export function AdminPage() {
  const [tab, setTab] = useState<'personnel' | 'tags'>('personnel');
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
          ]}
        />
      </div>
      {tab === 'personnel' ? <PersonnelPanel /> : <ShiftTagsPanel />}
    </div>
  );
}
