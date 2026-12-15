import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppShell } from '@/components/layout/AppShell';
import { Spinner } from '@/components/ui/misc';
import { AccessDenied, SignInPage } from '@/features/auth/SignInPage';
import { TermsGate } from '@/features/auth/TermsGate';
import { ApiError, errorMessage } from '@/lib/api';
import { AuthProvider, useAuth } from '@/lib/auth';
import { useMe } from '@/lib/queries';
import { queryClient } from '@/lib/queryClient';

const AboutPage = lazy(() =>
  import('@/features/about/AboutPage').then((m) => ({ default: m.AboutPage })),
);
const ChangelogPage = lazy(() =>
  import('@/features/changelog/ChangelogPage').then((m) => ({ default: m.ChangelogPage })),
);
const MyShiftsPage = lazy(() =>
  import('@/features/my-shifts/MyShiftsPage').then((m) => ({ default: m.MyShiftsPage })),
);
const SwapRespondPage = lazy(() =>
  import('@/features/public/SwapRespondPage').then((m) => ({ default: m.SwapRespondPage })),
);
const SchedulePage = lazy(() =>
  import('@/features/schedule/SchedulePage').then((m) => ({ default: m.SchedulePage })),
);
const SummaryPage = lazy(() =>
  import('@/features/summary/SummaryPage').then((m) => ({ default: m.SummaryPage })),
);
const SwapsPage = lazy(() =>
  import('@/features/swaps/SwapsPage').then((m) => ({ default: m.SwapsPage })),
);
const AdminPage = lazy(() =>
  import('@/features/admin/AdminPage').then((m) => ({ default: m.AdminPage })),
);

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Email Accept/Decline links work without signing in. */}
            <Route path="/swaps/respond" element={
                <Suspense fallback={<Spinner className="min-h-dvh" />}>
                  <SwapRespondPage />
                </Suspense>
              } />
            {/* MSAL finishes the redirect sign-in before the app renders. */}
            <Route path="/auth/callback" element={<Navigate to="/" replace />} />
            <Route path="*" element={<SignedInApp />} />
          </Routes>
        </BrowserRouter>
        <Toaster position="top-center" richColors closeButton />
      </AuthProvider>
    </QueryClientProvider>
  );
}

function SignedInApp() {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) return <SignInPage />;
  return <RosterGate />;
}

/** Signed in to Entra ID, but also needs an active record on the pharmacy roster. */
function RosterGate() {
  const me = useMe();
  if (me.isPending) return <Spinner className="min-h-dvh" label="กำลังเข้าสู่ระบบ" />;
  if (me.error) {
    const denied =
      me.error instanceof ApiError && (me.error.status === 401 || me.error.status === 403);
    return (
      <AccessDenied
        message={
          denied ? errorMessage(me.error) : `ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้: ${errorMessage(me.error)}`
        }
      />
    );
  }
  if (!me.data.termsAccepted) return <TermsGate />;
  const isAdmin = me.data.role === 'ADMIN';
  const worksShifts = me.data.worksShifts;

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/schedule" replace />} />
        <Route path="schedule" element={<SchedulePage />} />
        <Route
          path="my-shifts"
          element={worksShifts ? <MyShiftsPage /> : <Navigate to="/schedule" replace />}
        />
        <Route
          path="swaps"
          element={worksShifts ? <SwapsPage /> : <Navigate to="/schedule" replace />}
        />
        <Route path="about" element={<AboutPage />} />
        <Route path="changelog" element={<ChangelogPage />} />
        <Route path="summary" element={<SummaryPage />} />
        <Route
          path="admin"
          element={
            isAdmin ? (
                <AdminPage />
            ) : (
              <Navigate to="/schedule" replace />
            )
          }
        />
        <Route path="*" element={<Navigate to="/schedule" replace />} />
      </Route>
    </Routes>
  );
}
