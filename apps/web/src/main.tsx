import { MsalProvider } from '@azure/msal-react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { config } from './lib/config';
import { initMsal, msalInstance } from './lib/msal';
import './styles/index.css';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Root element #root not found');
const root = createRoot(rootElement);

/**
 * Microsoft sends every sign-in response (redirect, popup and the hidden
 * iframe used for silent renewal) to the redirect URI. MSAL v5 expects that
 * page to run only its redirect bridge, which hands the response to the main
 * window (or, for a full-page redirect, stores it and returns to the page the
 * sign-in started from). Booting the whole app there would consume the code.
 */
const isRedirectBridgePage = () =>
  !config.fakeAuth && window.location.pathname === new URL(config.redirectUri).pathname;

async function runRedirectBridge() {
  try {
    const { broadcastResponseToMainFrame } = await import('@azure/msal-browser/redirect-bridge');
    await broadcastResponseToMainFrame();
  } catch (error) {
    console.error('Microsoft sign-in response could not be processed', error);
    root.render(
      <p style={{ padding: 24, fontFamily: 'system-ui' }}>
        Sign-in didn’t complete: {error instanceof Error ? error.message : String(error)}.{' '}
        <a href="/">Back to RX Shift Manager</a>
      </p>,
    );
  }
}

/**
 * Earlier builds were an installable PWA with a service worker and offline
 * caches. Remove any that are still registered in this browser (public/sw.js
 * does the same for tabs the old worker still controls).
 */
function removeLegacyServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  void navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => Promise.all(registrations.map((r) => r.unregister())))
    .then(() => ('caches' in window ? caches.keys() : []))
    .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
    .catch((error: unknown) => console.warn('Could not remove the old service worker', error));
}

async function start() {
  removeLegacyServiceWorker();
  if (isRedirectBridgePage()) {
    await runRedirectBridge();
    return;
  }
  if (config.fakeAuth) {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    return;
  }
  // Completes a redirect sign-in (mobile) before the first render.
  try {
    await initMsal();
  } catch (error) {
    // MSAL couldn't start (e.g. missing VITE_AZURE_AD_* values): show why instead of a blank page.
    console.error(error);
    root.render(
      <p style={{ padding: 24, fontFamily: 'system-ui' }}>
        RX Shift Manager couldn’t start sign-in:{' '}
        {error instanceof Error ? error.message : String(error)}
      </p>,
    );
    return;
  }
  root.render(
    <StrictMode>
      <MsalProvider instance={msalInstance}>
        <App />
      </MsalProvider>
    </StrictMode>,
  );
}

void start();
