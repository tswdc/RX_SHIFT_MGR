import { InteractionRequiredAuthError } from '@azure/msal-browser';
import { useIsAuthenticated, useMsal } from '@azure/msal-react';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { config } from './config';
import { loginScopes, msalInstance, shouldUseRedirect } from './msal';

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

async function msalToken(): Promise<string> {
  const account = msalInstance.getActiveAccount() ?? msalInstance.getAllAccounts()[0];
  if (!account) throw new Error('Not signed in');
  try {
    const result = await msalInstance.acquireTokenSilent({ scopes: [config.apiScope], account });
    return result.accessToken;
  } catch (error) {
    if (error instanceof InteractionRequiredAuthError) {
      await msalInstance.acquireTokenRedirect({ scopes: [config.apiScope], account });
    }
    throw error;
  }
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
          await instance.loginRedirect({ scopes: loginScopes });
          return;
        }
        try {
          const result = await instance.loginPopup({ scopes: loginScopes });
          instance.setActiveAccount(result.account);
        } catch {
          // Popup blocked or closed: fall back to the redirect flow.
          await instance.loginRedirect({ scopes: loginScopes });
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

export { msalInstance };
