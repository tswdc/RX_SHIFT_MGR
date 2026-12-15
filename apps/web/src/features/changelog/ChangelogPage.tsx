import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/misc';
import { CHANGELOG } from '@/content/changelog';

const dateFormat = new Intl.DateTimeFormat('th-TH', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

function formatDate(iso: string): string {
  return dateFormat.format(new Date(`${iso}T00:00:00Z`));
}

export function ChangelogPage() {
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="มีอะไรใหม่" description="การอัปเดตล่าสุดของโปรแกรม" />
      <div className="space-y-4">
        {CHANGELOG.map((entry, i) => (
          <Card key={`${entry.date}-${entry.title}`} className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">{entry.title}</h2>
              {i === 0 && (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
                  ล่าสุด
                </span>
              )}
            </div>
            <time dateTime={entry.date} className="text-xs text-muted-foreground">
              {formatDate(entry.date)}
            </time>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm">
              {entry.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}
