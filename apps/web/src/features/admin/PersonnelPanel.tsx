import {
  createPersonnelSchema,
  type PersonnelDto,
  type PersonnelImportResult,
  type Role,
} from '@rx/shared';
import { Download, Pencil, Search, Upload, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CheckboxRow, Field, Input, Select } from '@/components/ui/form';
import { EmptyState, ErrorNotice, Spinner } from '@/components/ui/misc';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { ApiError, api, apiDownload, apiRequest, errorMessage } from '@/lib/api';
import { SCHEDULE_KEYS, useApiMutation } from '@/lib/mutations';
import { useMe, usePersonnel } from '@/lib/queries';

const ROLE_LABEL: Record<Role, string> = { ADMIN: 'ผู้ดูแลระบบ', PHARMACY: 'เภสัชกร' };
const PERSONNEL_KEYS = ['personnel', 'coworkers', ...SCHEDULE_KEYS] as const;

type Editing = { mode: 'create' } | { mode: 'edit'; person: PersonnelDto };

export function PersonnelPanel() {
  const { data: me } = useMe();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [isActive, setIsActive] = useState('true');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const personnel = usePersonnel({
    search: search.trim() || undefined,
    role: role || undefined,
    isActive: isActive || undefined,
    page,
  });

  const setActive = useApiMutation(
    ({ id, active }: { id: string; active: boolean }) =>
      api.patch<{
        person: PersonnelDto;
        effects: { cancelledSwapRequestIds: string[]; releasedAssignmentIds: string[] } | null;
      }>(`/personnel/${id}`, { isActive: active }),
    {
      invalidate: [...PERSONNEL_KEYS],
      success: ({ person, effects }) =>
        person.isActive
          ? `เปิดใช้งาน ${person.fullName} อีกครั้งแล้ว`
          : `ปิดใช้งาน ${person.fullName} แล้ว และปล่อยเวรในอนาคต ${effects?.releasedAssignmentIds.length ?? 0} เวร`,
    },
  );

  const data = personnel.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setEditing({ mode: 'create' })}>
          <UserPlus /> เพิ่มบุคลากร
        </Button>
        <Button variant="outline" onClick={() => setImportOpen(true)}>
          <Upload /> นำเข้า CSV/Excel
        </Button>
      </div>

      <div className="grid gap-2 md:grid-cols-[1fr_auto_auto]">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            aria-label="ค้นหาด้วยชื่อหรืออีเมล"
            placeholder="ค้นหาชื่อหรืออีเมล"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="pl-9"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Select
            aria-label="บทบาท"
            value={role}
            onChange={(e) => (setRole(e.target.value), setPage(1))}
          >
            <option value="">ทุกบทบาท</option>
            <option value="PHARMACY">เภสัชกร</option>
            <option value="ADMIN">ผู้ดูแลระบบ</option>
          </Select>
          <Select
            aria-label="สถานะ"
            value={isActive}
            onChange={(e) => (setIsActive(e.target.value), setPage(1))}
          >
            <option value="true">ใช้งานอยู่</option>
            <option value="false">ปิดใช้งาน</option>
            <option value="">ทั้งหมด</option>
          </Select>
        </div>
      </div>

      {personnel.error && <ErrorNotice message={errorMessage(personnel.error)} />}
      {!data ? (
        <Spinner />
      ) : data.items.length === 0 ? (
        <EmptyState icon={<Users />} title="ไม่พบผู้ที่ตรงกับตัวกรอง" />
      ) : (
        <>
          {/* Phones: one card per person. */}
          <ul className="flex flex-col gap-2 md:hidden">
            {data.items.map((p) => (
              <li key={p.id}>
                <Card className="flex flex-col gap-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium">{p.fullName}</div>
                      <div className="truncate text-sm text-muted-foreground">{p.email}</div>
                    </div>
                    <PersonBadges person={p} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="outline"
                      onClick={() => setEditing({ mode: 'edit', person: p })}
                    >
                      <Pencil /> แก้ไข
                    </Button>
                    <Button
                      variant="outline"
                      disabled={p.id === me?.id || setActive.isPending}
                      onClick={() => setActive.mutate({ id: p.id, active: !p.isActive })}
                    >
                      {p.isActive ? 'ปิดใช้งาน' : 'เปิดใช้งานอีกครั้ง'}
                    </Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          {/* Desktop: table. */}
          <Card className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="p-3 font-medium">ชื่อ</th>
                  <th className="p-3 font-medium">อีเมล</th>
                  <th className="p-3 font-medium">บทบาท / สถานะ</th>
                  <th className="p-3 text-right font-medium">การดำเนินการ</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={p.id} className="border-b last:border-0">
                    <td className="p-3 font-medium">{p.fullName}</td>
                    <td className="p-3 text-muted-foreground">{p.email}</td>
                    <td className="p-3">
                      <PersonBadges person={p} />
                    </td>
                    <td className="p-3">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setEditing({ mode: 'edit', person: p })}
                        >
                          <Pencil /> แก้ไข
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={p.id === me?.id || setActive.isPending}
                          onClick={() => setActive.mutate({ id: p.id, active: !p.isActive })}
                        >
                          {p.isActive ? 'ปิดใช้งาน' : 'เปิดใช้งานอีกครั้ง'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          {pages > 1 && (
            <div className="flex items-center justify-between">
              <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                ก่อนหน้า
              </Button>
              <span className="text-sm text-muted-foreground">
                หน้า {page} จาก {pages} · {data.total} คน
              </span>
              <Button variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                ถัดไป
              </Button>
            </div>
          )}
        </>
      )}

      <PersonFormSheet editing={editing} meId={me?.id} onClose={() => setEditing(null)} />
      <ImportSheet open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}

function PersonBadges({ person }: { person: PersonnelDto }) {
  return (
    <span className="flex flex-wrap gap-1">
      <Badge variant={person.role === 'ADMIN' ? 'default' : 'outline'}>
        {ROLE_LABEL[person.role]}
      </Badge>
      {person.role === 'ADMIN' && person.worksShifts && <Badge variant="outline">เภสัชกร</Badge>}
      {person.role === 'PHARMACY' && !person.worksShifts && (
        <Badge variant="warning">ไม่สามารถขึ้นเวรได้</Badge>
      )}
      {!person.isActive && <Badge variant="destructive">ปิดใช้งาน</Badge>}
      {person.isActive && !person.isLinked && <Badge variant="warning">ยังไม่เคยเข้าสู่ระบบ</Badge>}
    </span>
  );
}

function PersonFormSheet({
  editing,
  meId,
  onClose,
}: {
  editing: Editing | null;
  meId: string | undefined;
  onClose: () => void;
}) {
  return (
    <ResponsiveDialog
      open={editing !== null}
      onOpenChange={(open) => !open && onClose()}
      title={editing?.mode === 'edit' ? 'แก้ไขข้อมูลบุคลากร' : 'เพิ่มบุคลากร'}
      description="บุคลากรจะเข้าสู่ระบบด้วยอีเมลที่ทำงานนี้ (Microsoft Entra ID)"
    >
      {editing && (
        <PersonForm
          key={editing.mode === 'edit' ? editing.person.id : 'new'}
          editing={editing}
          meId={meId}
          onDone={onClose}
        />
      )}
    </ResponsiveDialog>
  );
}

function PersonForm({
  editing,
  meId,
  onDone,
}: {
  editing: Editing;
  meId: string | undefined;
  onDone: () => void;
}) {
  const person = editing.mode === 'edit' ? editing.person : undefined;
  const [fullName, setFullName] = useState(person?.fullName ?? '');
  const [email, setEmail] = useState(person?.email ?? '');
  const [role, setRole] = useState<Role>(person?.role ?? 'PHARMACY');
  const [worksShifts, setWorksShifts] = useState(person?.worksShifts ?? true);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = useApiMutation(
    () => {
      const parsed = createPersonnelSchema.safeParse({
        fullName,
        email,
        role,
        worksShifts,
      });
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'ตรวจสอบแบบฟอร์ม');
      const { fullName: n, email: e, role: r, worksShifts: w } = parsed.data;
      return person
        ? api.patch(`/personnel/${person.id}`, { fullName: n, email: e, role: r, worksShifts: w })
        : api.post('/personnel', { fullName: n, email: e, role: r, worksShifts: w });
    },
    {
      invalidate: [...PERSONNEL_KEYS],
      success: person ? 'บันทึกแล้ว' : 'เพิ่มบุคลากรแล้ว',
      onSuccess: onDone,
    },
  );
  const remove = useApiMutation(() => api.delete(`/personnel/${person?.id ?? ''}`), {
    invalidate: [...PERSONNEL_KEYS],
    success: 'ลบบุคลากรแล้ว',
    onSuccess: onDone,
  });

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        save.mutate(undefined, { onError: (err) => setError(errorMessage(err)) });
      }}
    >
      <Field label="ชื่อ-นามสกุล" htmlFor="p-name">
        <Input
          id="p-name"
          autoComplete="name"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
        />
      </Field>
      <Field label="อีเมลที่ทำงาน" htmlFor="p-email">
        <Input
          id="p-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <Field label="บทบาท" htmlFor="p-role">
        <Select
          id="p-role"
          value={role}
          disabled={person?.id === meId}
          onChange={(e) => {
            const next = e.target.value as Role;
            setRole(next);
            // Pharmacists start out available; admins keep their saved value (new admins: no).
            setWorksShifts(
              next === 'PHARMACY' ? true : person?.role === 'ADMIN' ? person.worksShifts : false,
            );
          }}
        >
          <option value="PHARMACY">เภสัชกร</option>
          <option value="ADMIN">ผู้ดูแลระบบ</option>
        </Select>
      </Field>
      <CheckboxRow
        label={role === 'ADMIN' ? 'ขึ้นเวรร้านยาด้วย' : 'สามารถขึ้นเวรได้'}
        checked={worksShifts}
        onChange={(e) => setWorksShifts(e.target.checked)}
      />
      {role === 'PHARMACY' && !worksShifts && (
        <p className="-mt-2 text-sm text-muted-foreground">
          เอาเครื่องหมายออกเมื่ออยู่ระหว่างลา (ลาคลอด ลาศึกษาต่อ ฯลฯ)
          เวรที่จะถึงและคำขอแลกเวรที่ค้างอยู่จะถูกปล่อย และสามารถเปิดให้ขึ้นเวรได้อีกในภายหลัง
        </p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? 'กำลังบันทึก…' : 'บันทึก'}
      </Button>
      {person && person.id !== meId && (
        <div className="flex flex-col gap-2 border-t pt-4">
          <Button
            type="button"
            variant="ghost"
            className="text-destructive"
            onClick={() => setConfirmDelete((v) => !v)}
          >
            ลบถาวร
          </Button>
          {confirmDelete && (
            <>
              <p className="text-sm text-muted-foreground">
                ลบได้เฉพาะผู้ที่ไม่มีประวัติเวรในอดีต
                สำหรับคนอื่นให้ปิดใช้งานเพื่อเก็บประวัติตารางเวรไว้
              </p>
              <Button
                type="button"
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => remove.mutate(undefined)}
              >
                ลบ {person.fullName}
              </Button>
            </>
          )}
        </div>
      )}
    </form>
  );
}

function ImportSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<PersonnelImportResult | null>(null);
  const [dryRunFirst, setDryRunFirst] = useState(true);

  const upload = useApiMutation(
    async (dryRun: boolean) => {
      const form = new FormData();
      if (file) form.append('file', file);
      try {
        return await apiRequest<PersonnelImportResult>('/personnel/import', {
          method: 'POST',
          body: form,
          query: { dryRun },
        });
      } catch (error) {
        // A rejected file carries the per-row problems; show them instead of a bare toast.
        if (error instanceof ApiError && error.code === 'IMPORT_INVALID') {
          return error.details as PersonnelImportResult;
        }
        throw error;
      }
    },
    {
      invalidate: ['personnel', 'coworkers'],
      success: (r) =>
        r.errors.length > 0
          ? ''
          : r.dryRun
            ? `ตรวจสอบ ${r.totalRows} แถวแล้ว ไม่พบปัญหา`
            : `นำเข้าแล้ว: เพิ่มใหม่ ${r.created}, อัปเดต ${r.updated}, ไม่เปลี่ยนแปลง ${r.unchanged}`,
      onSuccess: (r) => {
        setResult(r);
        if (r.errors.length > 0) toast.error(`มี ${r.errors.length} แถวที่ต้องแก้ไข`);
      },
    },
  );

  const reset = () => {
    setFile(null);
    setResult(null);
  };

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
      title="นำเข้าบุคลากร"
      description="ไฟล์ CSV หรือ Excel ที่มีคอลัมน์ email, fullName และ role (ADMIN หรือ PHARMACY) และคอลัมน์ worksShifts (yes หรือ no) ซึ่งไม่บังคับ: no คือเภสัชกรไม่สามารถขึ้นเวรได้ (เช่น อยู่ระหว่างลา) ส่วน yes คือผู้ดูแลระบบขึ้นเวรด้วย"
      footer={
        result?.dryRun && result.errors.length === 0 ? (
          <Button disabled={upload.isPending} onClick={() => upload.mutate(false)}>
            นำเข้า {result.rows.length} แถว
          </Button>
        ) : (
          <Button disabled={!file || upload.isPending} onClick={() => upload.mutate(dryRunFirst)}>
            {upload.isPending ? 'กำลังอัปโหลด…' : dryRunFirst ? 'ตรวจสอบไฟล์' : 'นำเข้า'}
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <Button
          variant="link"
          className="self-start px-0"
          onClick={() =>
            apiDownload('/personnel/import/template', 'personnel-import-template.csv').catch(
              (e: unknown) => toast.error(errorMessage(e)),
            )
          }
        >
          <Download /> ดาวน์โหลดไฟล์แม่แบบ
        </Button>
        <Field label="ไฟล์" htmlFor="import-file">
          <Input
            id="import-file"
            type="file"
            accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            className="py-2"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setResult(null);
            }}
          />
        </Field>
        <CheckboxRow
          label="ตรวจสอบไฟล์ก่อนนำเข้า (ทดลองรัน)"
          checked={dryRunFirst}
          onChange={(e) => setDryRunFirst(e.target.checked)}
        />

        {result && (
          <div className="flex flex-col gap-2 rounded-xl border p-3 text-sm">
            <p className="font-medium">
              {result.errors.length > 0
                ? 'ไม่มีการนำเข้า'
                : result.dryRun
                  ? 'ทดลองรัน: ยังไม่ได้บันทึกข้อมูล'
                  : 'นำเข้าเสร็จสิ้น'}{' '}
              · {result.totalRows} แถว
            </p>
            <p>
              ใหม่ {result.created}, อัปเดต {result.updated}, ไม่เปลี่ยนแปลง {result.unchanged}
              {result.errors.length > 0 && `, มีข้อผิดพลาด ${result.errors.length}`}
            </p>
            {result.errors.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="font-medium text-destructive">ข้อผิดพลาด (แก้ไขแล้วอัปโหลดใหม่)</p>
                <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto">
                  {result.errors.map((err) => (
                    <li
                      key={`${err.row}-${err.messages.join()}`}
                      className="rounded-lg bg-destructive/5 px-2 py-1 text-destructive"
                    >
                      <span className="font-medium">
                        แถว {err.row}
                        {err.email ? ` (${err.email})` : ''}
                      </span>
                      <ul className="list-disc pl-5">
                        {err.messages.map((message) => (
                          <li key={message}>{message}</li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {result.rows.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="font-medium">
                  {result.errors.length > 0 ? 'แถวที่ถูกต้อง' : 'แถวที่จะนำเข้า'} (
                  {result.rows.length})
                </p>
                <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
                  {result.rows.map((row) => (
                    <li key={row.row} className="rounded-lg bg-muted/50 px-2 py-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate">
                          <span className="text-muted-foreground">#{row.row}</span> {row.fullName}{' '}
                          <span className="text-muted-foreground">({row.email})</span>
                        </span>
                        <Badge
                          variant={
                            row.action === 'create'
                              ? 'full'
                              : row.action === 'update'
                                ? 'warning'
                                : 'outline'
                          }
                        >
                          {row.action === 'create'
                            ? 'ใหม่'
                            : row.action === 'update'
                              ? 'อัปเดต'
                              : 'ไม่เปลี่ยนแปลง'}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {row.role}
                        {row.worksShifts && row.role === 'ADMIN' ? ' · ขึ้นเวรด้วย' : ''}
                        {!row.worksShifts && row.role === 'PHARMACY' ? ' · ขึ้นเวรไม่ได้' : ''}
                        {row.changes?.length ? ` · ${row.changes.join('; ')}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </ResponsiveDialog>
  );
}
