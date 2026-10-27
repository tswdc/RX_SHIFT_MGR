import { useRegisterSW } from 'virtual:pwa-register/react';

// Phase 1 shell: confirms Tailwind and the PWA service worker are wired up.
// Phase 4 replaces this with the MSAL provider, router and navigation shell.
export function App() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-4 text-center">
      <img src="/icons/icon.svg" alt="" className="size-16" />
      <h1 className="text-2xl font-semibold md:text-3xl">RX Shift Manager</h1>
      <p className="text-muted-foreground">Pharmacy on-duty scheduling</p>
      {needRefresh && (
        <button
          type="button"
          onClick={() => void updateServiceWorker(true)}
          className="min-h-tap rounded-lg bg-primary px-4 text-primary-foreground"
        >
          Update available, reload
        </button>
      )}
    </main>
  );
}
