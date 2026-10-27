import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth';
import { signInError } from '@/lib/msal';

export function SignInPage() {
  const { signIn } = useAuth();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-6 text-center">
      <img src="/icons/icon.svg" alt="" className="size-20" />
      <div>
        <h1 className="text-2xl font-semibold">RX Shift Manager</h1>
        <p className="mt-1 text-muted-foreground">Pharmacy on-duty schedules and shift swaps</p>
      </div>
      {signInError && (
        <p
          role="alert"
          className="max-w-sm rounded-lg bg-destructive/5 p-3 text-sm break-words text-destructive"
        >
          Sign-in didn’t complete: {signInError}
        </p>
      )}
      <Button size="lg" className="w-full max-w-xs" onClick={() => void signIn()}>
        Sign in with Microsoft
      </Button>
      <p className="max-w-xs text-xs text-muted-foreground">
        Use your work account. Only members of the pharmacy roster can sign in.
      </p>
    </main>
  );
}

export function AccessDenied({ message }: { message: string }) {
  const { signOut } = useAuth();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <ShieldAlert className="size-12 text-destructive" />
      <h1 className="text-xl font-semibold">Can’t open RX Shift Manager</h1>
      <p className="max-w-sm text-muted-foreground">{message}</p>
      <Button variant="outline" onClick={() => void signOut()}>
        Sign in with another account
      </Button>
    </main>
  );
}
