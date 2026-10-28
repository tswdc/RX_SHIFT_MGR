import { BrowserAuthError, InteractionRequiredAuthError } from '@azure/msal-browser';
import { useIsAuthenticated, useMsal } from '@azure/msal-react';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { config } from './config';
import { consentScopes, loginScopes, msalInstance, shouldUseRedirect } from './msal';

export interface AuthContextValue {
  isAuthenticated: boolean;
  accountName: string | undefined;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Access token for the API, refreshed silently; falls back to a redirect. */
  getAccessToken: () => Promise<string>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}

/**
 * Silent renewal can't show Microsoft's consent or sign-in page: it either says
 * so (InteractionRequiredAuthError) or its hidden iframe just times out when the
 * page tries to break out of the frame. Both need a full-page redirect.
 */
const NEEDS_INTERACTION_CODES = new Set([
  'timed_out',
  'monitor_window_timeout',
  'block_iframe_reload',
]);
const needsInteraction = (error: unknown) =>
  error instanceof InteractionRequiredAuthError ||
  (error instanceof BrowserAuthError && NEEDS_INTERACTION_CODES.has(error.errorCode));

/** Guards against a redirect loop when Microsoft keeps refusing the token. */
const TOKEN_REDIRECT_KEY = 'rx-token-redirect-at';
const TOKEN_REDIRECT_COOLDOWN_MS = 60_000;

let pendingToken: Promise<string> | null = null;

async function acquireMsalToken(): Promise<string> {
  const account = msalInstance.getActiveAccount() ?? msalInstance.getAllAccounts()[0];
  if (!account) throw new Error('Not signed in');
  const request = { scopes: [config.apiScope], extraScopesToConsent: consentScopes, account };
  try {
    const result = await msalInstance.acquireTokenSilent(request);
    sessionStorage.removeItem(TOKEN_REDIRECT_KEY);
    return result.accessToken;
  } catch (error) {
    if (!needsInteraction(error)) throw error;
    const last = Number(sessionStorage.getItem(TOKEN_REDIRECT_KEY) ?? 0);
    if (Date.now() - last < TOKEN_REDIRECT_COOLDOWN_MS) {
      throw new Error(
        'Microsoft did not issue an access token for RX Shift Manager. Ask your administrator to grant consent for the access_as_user permission.',
        { cause: error },
      );
    }
    sessionStorage.setItem(TOKEN_REDIRECT_KEY, String(Date.now()));
    await msalInstance.acquireTokenRedirect(request);
    throw error;
  }
}

/** One token request at a time, so parallel API calls don't start several redirects. */
function msalToken(): Promise<string> {
  pendingToken ??= acquireMsalToken().finally(() => {
    pendingToken = null;
  });
  return pendingToken;
}

const E2E_EMAIL_KEY = 'e2e-email';

async function fakeToken(): Promise<string> {
  const email = localStorage.getItem(E2E_EMAIL_KEY);
  if (!email) throw new Error('Not signed in');
  return `test|oid-${email}|${email}|`;
}

/** Used by the API client (outside React) to fetch tokens. */
export const getAccessToken: () => Promise<string> = config.fakeAuth ? fakeToken : msalToken;

function MsalAuthProvider({ children }: { children: ReactNode }) {
  const { instance, accounts } = useMsal();
  const isAuthenticated = useIsAuthenticated();

  const value = useMemo<AuthContextValue>(() => {
    return {
      isAuthenticated,
      accountName: (instance.getActiveAccount() ?? accounts[0])?.name,
      getAccessToken: msalToken,
      signIn: async () => {
        if (shouldUseRedirect()) {
          await instance.loginRedirect({
            scopes: loginScopes,
            extraScopesToConsent: consentScopes,
          });
          return;
        }
        try {
          const result = await instance.loginPopup({
            scopes: loginScopes,
            extraScopesToConsent: consentScopes,
          });
          instance.setActiveAccount(result.account);
        } catch {
          // Popup blocked or closed: fall back to the redirect flow.
          await instance.loginRedirect({
            scopes: loginScopes,
            extraScopesToConsent: consentScopes,
          });
        }
      },
      signOut: () =>
        shouldUseRedirect()
          ? instance.logoutRedirect()
          : instance.logoutPopup({ mainWindowRedirectUri: '/' }),
    };
  }, [instance, accounts, isAuthenticated]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Local end-to-end mode only (`vite --mode e2e`): signs in as an email typed
 * on the sign-in screen and sends a test token that only the e2e API harness
 * accepts. Never active in a production build.
 */
function FakeAuthProvider({ children }: { children: ReactNode }) {
  const [email, setEmail] = useState(() => localStorage.getItem(E2E_EMAIL_KEY) ?? undefined);
  const value = useMemo<AuthContextValue>(
    () => ({
      isAuthenticated: Boolean(email),
      accountName: email,
      getAccessToken: fakeToken,
      signIn: async () => {
        const next = window.prompt('E2E sign-in email')?.trim();
        if (!next) return;
        localStorage.setItem(E2E_EMAIL_KEY, next);
        setEmail(next);
      },
      signOut: async () => {
        localStorage.removeItem(E2E_EMAIL_KEY);
        window.location.assign('/');
      },
    }),
    [email],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  return config.fakeAuth ? (
    <FakeAuthProvider>{children}</FakeAuthProvider>
  ) : (
    <MsalAuthProvider>{children}</MsalAuthProvider>
  );
}
