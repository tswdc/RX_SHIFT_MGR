import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DeveloperCredit } from '@/components/layout/DeveloperCredit';
import { useAuth } from '@/lib/auth';
import { signInError } from '@/lib/msal';

export function SignInPage() {
  const { signIn } = useAuth();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-6 text-center">
      <img src="/icons/icon.svg" alt="" className="size-20" />
      <div>
        <h1 className="text-2xl font-semibold">RX Shift Manager</h1>
        <p className="mt-1 text-muted-foreground">ตารางเวรเภสัชกรและการแลกเวร</p>
      </div>
      {signInError && (
        <p
          role="alert"
          className="max-w-sm rounded-lg bg-destructive/5 p-3 text-sm break-words text-destructive"
        >
          เข้าสู่ระบบไม่สำเร็จ: {signInError}
        </p>
      )}
      <Button size="lg" className="w-full max-w-xs" onClick={() => void signIn()}>
        เข้าสู่ระบบด้วย Microsoft
      </Button>
      <p className="max-w-xs text-xs text-muted-foreground">
        ใช้บัญชีที่ทำงานของคุณ เฉพาะบุคลากรในรายชื่อเภสัชกรเท่านั้นที่เข้าสู่ระบบได้
      </p>
      <DeveloperCredit className="mt-4" />
    </main>
  );
}

export function AccessDenied({ message }: { message: string }) {
  const { signOut } = useAuth();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <ShieldAlert className="size-12 text-destructive" />
      <h1 className="text-xl font-semibold">ไม่สามารถเปิด RX Shift Manager ได้</h1>
      <p className="max-w-sm text-muted-foreground">{message}</p>
      <Button variant="outline" onClick={() => void signOut()}>
        เข้าสู่ระบบด้วยบัญชีอื่น
      </Button>
    </main>
  );
}
