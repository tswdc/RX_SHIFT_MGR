import { TERMS_VERSION } from '@rx/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import terms from '@/content/terms.md?raw';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { keys } from '@/lib/queries';

/** `**bold**` spans inside a line of the terms text. */
function inline(text: string): ReactNode {
  return text
    .split('**')
    .map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>));
}

const tableCells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim());

function TermsTable({ rows }: { rows: string[] }) {
  const [head = [], , ...body] = rows.map(tableCells);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[34rem] border-collapse text-left text-xs">
        <thead>
          <tr>
            {head.map((cell, i) => (
              <th key={i} className="border bg-muted p-2 align-top font-semibold">
                {inline(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, r) => (
            <tr key={r}>
              {row.map((cell, i) => (
                <td key={i} className="border p-2 align-top">
                  {inline(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Renders the small Markdown subset used by terms.md: bold headings, numbered items, bullets, tables. */
function TermsText() {
  const lines = terms
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line.startsWith('|')) {
      const rows = [line];
      while (lines[i + 1]?.startsWith('|')) rows.push(lines[++i] ?? '');
      blocks.push(<TermsTable key={i} rows={rows} />);
      continue;
    }
    const heading = line.match(/^\*\*([^*]+)\*\*$/);
    if (heading) {
      const section = /^\d/.test(heading[1] ?? '');
      blocks.push(
        <h2 key={i} className={section ? 'pt-3 font-semibold' : 'pt-2 text-base font-semibold'}>
          {heading[1]}
        </h2>,
      );
    } else if (line.startsWith('- ')) {
      blocks.push(
        <p key={i} className="pl-10 before:mr-2 before:content-['•']">
          {inline(line.slice(2))}
        </p>,
      );
    } else if (/^\d+\.\s/.test(line)) {
      blocks.push(
        <p key={i} className="pl-5 -indent-5">
          {inline(line)}
        </p>,
      );
    } else if (line.startsWith('_') && line.endsWith('_')) {
      blocks.push(
        <p key={i} className="pt-3 italic">
          {line.slice(1, -1)}
        </p>,
      );
    } else {
      blocks.push(<p key={i}>{inline(line)}</p>);
    }
  }
  return <div className="space-y-2 text-sm leading-relaxed">{blocks}</div>;
}

/** Shown after Microsoft sign-in until the user accepts the current terms. */
export function TermsGate() {
  const { signOut } = useAuth();
  const queryClient = useQueryClient();
  const [agreed, setAgreed] = useState(false);
  const accept = useMutation({
    mutationFn: () => api.post('/auth/accept-terms', { version: TERMS_VERSION }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.me }),
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-4 p-4 sm:p-6">
      <header>
        <h1 className="text-xl font-semibold">ข้อตกลงการใช้งานและประกาศความเป็นส่วนตัว</h1>
        <p className="text-sm text-muted-foreground">
          กรุณาอ่านและยอมรับข้อกำหนดการใช้งานและประกาศความเป็นส่วนตัวก่อนดำเนินการต่อ
        </p>
      </header>
      <section
        aria-label="ข้อกำหนดการใช้งานและประกาศความเป็นส่วนตัว"
        tabIndex={0}
        className="max-h-[60dvh] overflow-y-auto rounded-lg border p-4"
      >
        <TermsText />
      </section>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
        />
        <span>ฉันได้อ่านและยอมรับข้อกำหนดการใช้งานและประกาศความเป็นส่วนตัว</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!agreed || accept.isPending} onClick={() => accept.mutate()}>
          ยอมรับและดำเนินการต่อ
        </Button>
        <Button variant="outline" onClick={() => void signOut()}>
          ปฏิเสธและลงชื่อออก
        </Button>
      </div>
    </main>
  );
}
