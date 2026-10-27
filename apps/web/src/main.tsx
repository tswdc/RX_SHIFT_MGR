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

async function start() {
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
