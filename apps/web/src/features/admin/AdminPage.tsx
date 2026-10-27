import { useState } from 'react';
import { PageHeader, Segmented } from '@/components/ui/misc';
import { PersonnelPanel } from './PersonnelPanel';
import { ShiftTagsPanel } from './ShiftTagsPanel';

export function AdminPage() {
  const [tab, setTab] = useState<'personnel' | 'tags'>('personnel');
  return (
    <div>
      <PageHeader title="Admin" description="Manage the roster and shift types" />
      <div className="mb-4">
        <Segmented
          label="Admin section"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'personnel', label: 'Personnel' },
            { value: 'tags', label: 'Shift tags' },
          ]}
        />
      </div>
      {tab === 'personnel' ? <PersonnelPanel /> : <ShiftTagsPanel />}
    </div>
  );
}
