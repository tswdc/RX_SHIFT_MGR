/** Build-time configuration from VITE_* variables in the root .env. */
export const config = {
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL || '/api',
  tenantId: import.meta.env.VITE_AZURE_AD_TENANT_ID,
  clientId: import.meta.env.VITE_AZURE_AD_CLIENT_ID,
  redirectUri:
    import.meta.env.VITE_AZURE_AD_REDIRECT_URI || `${window.location.origin}/auth/callback`,
  apiScope: import.meta.env.VITE_AZURE_AD_API_SCOPE,
  /** The pharmacy's timezone; must match APP_TIMEZONE on the API. */
  timeZone: import.meta.env.VITE_APP_TIMEZONE || 'Asia/Bangkok',
  /** `vite --mode e2e` swaps Entra ID for a fake sign-in (local end-to-end checks only). */
  fakeAuth: import.meta.env.MODE === 'e2e',
};
