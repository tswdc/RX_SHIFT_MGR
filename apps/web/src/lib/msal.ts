import {
  BrowserCacheLocation,
  EventType,
  PublicClientApplication,
  type AuthenticationResult,
} from '@azure/msal-browser';
import { config } from './config';

export const loginScopes = ['openid', 'profile', 'email', config.apiScope];

export const msalInstance = new PublicClientApplication({
  auth: {
    clientId: config.clientId,
    // Single-tenant: only the organization's directory can sign in.
    authority: `https://login.microsoftonline.com/${config.tenantId}`,
    redirectUri: config.redirectUri,
    postLogoutRedirectUri: '/',
  },
  cache: {
    // Survives app restarts from the home screen; tokens never leave the device.
    cacheLocation: BrowserCacheLocation.LocalStorage,
  },
});

/** Initialise MSAL and finish a pending redirect sign-in before the app renders. */
export async function initMsal(): Promise<void> {
  await msalInstance.initialize();
  const result = await msalInstance.handleRedirectPromise({ navigateToLoginRequestUrl: true });
  if (result?.account) msalInstance.setActiveAccount(result.account);
  if (!msalInstance.getActiveAccount()) {
    const [first] = msalInstance.getAllAccounts();
    if (first) msalInstance.setActiveAccount(first);
  }
  msalInstance.addEventCallback((event) => {
    if (event.eventType === EventType.LOGIN_SUCCESS && event.payload) {
      msalInstance.setActiveAccount((event.payload as AuthenticationResult).account);
    }
  });
}

/**
 * Popups are blocked or broken on iOS Safari, Android Chrome and installed
 * PWAs, so those always use the full-page redirect flow.
 */
export function shouldUseRedirect(): boolean {
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const mobile =
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
  return standalone || mobile || window.matchMedia('(max-width: 767px)').matches;
}
