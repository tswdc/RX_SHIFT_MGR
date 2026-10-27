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
  await initMsal();
  root.render(
    <StrictMode>
      <MsalProvider instance={msalInstance}>
        <App />
      </MsalProvider>
    </StrictMode>,
  );
}

void start();
