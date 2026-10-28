import type { GraphProfile } from '../../lib/msal';

export type { GraphProfile };

/** Loads the signed-in user's directory profile using their API access token. */
export type ProfileFetcher = (accessToken: string) => Promise<GraphProfile>;

/** Directory values carry stray spacing ("School of  Pharmacy"); collapse it before matching. */
const collapse = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();

/** True when department, company name or on-prem distinguished name matches the pattern. */
export function matchesAllowedPattern(profile: GraphProfile, pattern: RegExp): boolean {
  // A fresh, non-global copy so a /g or /y flag can't make test() stateful.
  const re = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
  return [profile.department, profile.companyName, profile.onPremisesDistinguishedName].some(
    (value) => re.test(collapse(value)),
  );
}

const clip = (value: string | null | undefined) => value?.trim().slice(0, 200) || null;

/** Columns on User that mirror the profile. */
export function profileColumns(profile: GraphProfile) {
  return {
    jobTitle: clip(profile.jobTitle),
    department: clip(profile.department),
    companyName: clip(profile.companyName),
    onPremisesSamAccountName: clip(profile.onPremisesSamAccountName),
    directoryProfile: profile as unknown as object,
    profileSyncedAt: new Date(),
  };
}
