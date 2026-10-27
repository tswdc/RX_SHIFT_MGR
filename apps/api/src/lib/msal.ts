import { ConfidentialClientApplication } from '@azure/msal-node';
import { azureAdAuthority, env } from '../config/env';

let client: ConfidentialClientApplication | undefined;

/** True when a client secret is configured, enabling app-only Microsoft Graph calls. */
export const isGraphConfigured = (): boolean => env.AZURE_AD_API_CLIENT_SECRET.length > 0;

/**
 * App-only token for Microsoft Graph (client-credentials flow). Requires the
 * API registration to have, with admin consent, the `User.Read.All`
 * application permission (directory lookups) and, for EMAIL_TRANSPORT=graph,
 * `Mail.Send` (ideally restricted to GRAPH_SENDER_MAILBOX by an Exchange
 * application access policy). msal-node caches the token until shortly
 * before it expires.
 */
export async function getGraphAppToken(): Promise<string> {
  client ??= new ConfidentialClientApplication({
    auth: {
      clientId: env.AZURE_AD_API_CLIENT_ID,
      authority: azureAdAuthority,
      clientSecret: env.AZURE_AD_API_CLIENT_SECRET,
    },
  });
  const result = await client.acquireTokenByClientCredential({
    scopes: ['https://graph.microsoft.com/.default'],
  });
  if (!result?.accessToken) throw new Error('Microsoft Graph token request returned no token');
  return result.accessToken;
}

export interface DirectoryUser {
  objectId: string;
  displayName: string;
  email: string;
  accountEnabled: boolean;
}

/** Look up a tenant member by email or UPN, or return null if there is none. */
export async function findDirectoryUser(email: string): Promise<DirectoryUser | null> {
  const token = await getGraphAppToken();
  const escaped = email.replace(/'/g, "''");
  const url = new URL('https://graph.microsoft.com/v1.0/users');
  url.searchParams.set('$filter', `mail eq '${escaped}' or userPrincipalName eq '${escaped}'`);
  url.searchParams.set('$select', 'id,displayName,mail,userPrincipalName,accountEnabled');
  url.searchParams.set('$top', '1');

  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) {
    throw new Error(`Microsoft Graph user lookup failed with HTTP ${response.status}`);
  }
  const body = (await response.json()) as {
    value: {
      id: string;
      displayName: string;
      mail: string | null;
      userPrincipalName: string;
      accountEnabled: boolean;
    }[];
  };
  const match = body.value[0];
  if (!match) return null;
  return {
    objectId: match.id,
    displayName: match.displayName,
    email: (match.mail ?? match.userPrincipalName).toLowerCase(),
    accountEnabled: match.accountEnabled,
  };
}
