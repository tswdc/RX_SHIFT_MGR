import { insensitive } from '../../lib/db';
import type { Role } from '@rx/shared';
import { forbidden } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { matchesAllowedPattern, profileColumns, type GraphProfile } from './directoryProfile';
import type { VerifiedIdentity } from './tokenVerifier';

/** Sign-in check against the user's Graph /me profile. */
export interface ProfileGate {
  allowedPattern: RegExp;
  /** Re-read the profile (and repeat the check) once the stored one is older than this. */
  refreshMs: number;
  load: () => Promise<GraphProfile>;
}

export interface ResolveOptions {
  /** Create a PHARMACY user for tenant members without a personnel record. */
  autoProvision: boolean;
  /** Per-request gate; omitted when the department check is off. */
  profileGate?: ProfileGate | undefined;
}

export interface ResolvedUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  worksShifts: boolean;
  azureAdObjectId: string;
  /** Terms version the user last accepted, if any. */
  termsVersion: string | null;
}

/**
 * Match a verified Entra identity to a local User:
 * 1. by `azureAdObjectId` (every sign-in after the first);
 * 2. by email, for personnel an admin added or imported before they ever signed
 *    in; the record is then linked to the Entra object id;
 * 3. otherwise create a PHARMACY user when auto-provisioning is enabled.
 * Deactivated and unknown users are refused with 403.
 */
export async function resolveUser(
  identity: VerifiedIdentity,
  { autoProvision, profileGate }: ResolveOptions,
): Promise<ResolvedUser> {
  let user = await prisma.user.findUnique({ where: { azureAdObjectId: identity.objectId } });

  /**
   * Reads Graph /me and refuses anyone outside the allowed departments. Runs
   * before an email match is linked or a user is created, so an outsider never
   * claims a roster record. Returns columns to store, or undefined when the
   * stored profile is still fresh (or the check is off).
   */
  const checkProfile = async (known: { profileSyncedAt: Date | null } | null) => {
    if (!profileGate) return undefined;
    const age = known?.profileSyncedAt ? Date.now() - known.profileSyncedAt.getTime() : Infinity;
    if (age < profileGate.refreshMs) return undefined;
    const profile = await profileGate.load();
    if (!matchesAllowedPattern(profile, profileGate.allowedPattern)) {
      throw forbidden('Only School of Pharmacy staff can sign in to this application.');
    }
    return { profile, columns: profileColumns(profile) };
  };

  let checked = user ? await checkProfile(user) : undefined;

  if (!user && identity.email) {
    const byEmail = await prisma.user.findFirst({
      where: { email: { equals: identity.email, ...insensitive } },
    });
    if (byEmail) {
      if (byEmail.azureAdObjectId && byEmail.azureAdObjectId !== identity.objectId) {
        // The email now belongs to a different directory account (e.g. a re-created mailbox).
        throw forbidden(
          'This email is linked to a different Microsoft account. Ask an administrator to re-link it.',
        );
      }
      checked = await checkProfile(byEmail);
      // Only link while still unlinked, so two concurrent first sign-ins cannot both claim it.
      await prisma.user.updateMany({
        where: { id: byEmail.id, azureAdObjectId: null },
        data: { azureAdObjectId: identity.objectId, ...checked?.columns },
      });
      user = await prisma.user.findUnique({ where: { id: byEmail.id } });
      checked = undefined; // already stored above
    }
  }

  if (!user) {
    if (!autoProvision || !identity.email) {
      throw forbidden(
        'Your account is not registered in the pharmacy roster. Ask an administrator to add you.',
      );
    }
    checked = await checkProfile(null);
    user = await prisma.user.create({
      data: {
        azureAdObjectId: identity.objectId,
        email: identity.email,
        fullName: checked?.profile.displayName?.trim() || identity.name || identity.email,
        role: 'PHARMACY',
        ...checked?.columns,
      },
    });
    checked = undefined;
  }

  if (!user.isActive) throw forbidden('Your account has been deactivated.');
  if (user.azureAdObjectId !== identity.objectId) {
    throw forbidden('This email is linked to a different Microsoft account.');
  }
  if (checked) await prisma.user.update({ where: { id: user.id }, data: checked.columns });

  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    worksShifts: user.worksShifts,
    azureAdObjectId: user.azureAdObjectId,
    termsVersion: user.termsVersion,
  };
}
