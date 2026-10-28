import {
  BrowserCacheLocation,
  EventType,
  PublicClientApplication,
  type AuthenticationResult,
} from '@azure/msal-browser';
import { config } from './config';

export const loginScopes = ['openid', 'profile', 'email', config.apiScope];

/**
 * Graph permission the API uses (on-behalf-of) to read the user's profile. The
 * API can't show a consent prompt itself, so ask for it here: the user consents
 * to it together with the API scope at sign-in.
 */
export const consentScopes = ['User.Read'];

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

/** Why the last redirect sign-in failed, shown on the sign-in page (null when it didn't). */
export let signInError: string | null = null;

/**
 * Initialise MSAL and finish a pending redirect sign-in before the app renders.
 * Never throws: a failed sign-in must still render the app (with the error on
 * the sign-in page) instead of leaving a blank /auth/callback page.
 */
export async function initMsal(): Promise<void> {
  await msalInstance.initialize();
  let result: AuthenticationResult | null = null;
  try {
    result = await msalInstance.handleRedirectPromise({ navigateToLoginRequestUrl: true });
  } catch (error) {
    console.error('Microsoft sign-in failed', error);
    signInError = error instanceof Error ? error.message : String(error);
    // Drop the spent #code=... so a reload doesn't try to redeem it again.
    window.history.replaceState(null, '', '/');
  }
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
 * Popups are blocked or unreliable in iOS Safari and Android Chrome, so phones
 * and tablets always use the full-page redirect flow.
 */
export function shouldUseRedirect(): boolean {
  const mobile =
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
  return mobile || window.matchMedia('(max-width: 767px)').matches;
}
