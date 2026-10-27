import type { Role } from '@rx/shared';
import { forbidden } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import type { VerifiedIdentity } from './tokenVerifier';

export interface ResolveOptions {
  /** Create a PHARMACY user for tenant members without a personnel record. */
  autoProvision: boolean;
}

export interface ResolvedUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  worksShifts: boolean;
  azureAdObjectId: string;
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
  { autoProvision }: ResolveOptions,
): Promise<ResolvedUser> {
  let user = await prisma.user.findUnique({ where: { azureAdObjectId: identity.objectId } });

  if (!user && identity.email) {
    const byEmail = await prisma.user.findFirst({
      where: { email: { equals: identity.email, mode: 'insensitive' } },
    });
    if (byEmail) {
      if (byEmail.azureAdObjectId && byEmail.azureAdObjectId !== identity.objectId) {
        // The email now belongs to a different directory account (e.g. a re-created mailbox).
        throw forbidden(
          'This email is linked to a different Microsoft account. Ask an administrator to re-link it.',
        );
      }
      // Only link while still unlinked, so two concurrent first sign-ins cannot both claim it.
      await prisma.user.updateMany({
        where: { id: byEmail.id, azureAdObjectId: null },
        data: { azureAdObjectId: identity.objectId },
      });
      user = await prisma.user.findUnique({ where: { id: byEmail.id } });
    }
  }

  if (!user) {
    if (!autoProvision || !identity.email) {
      throw forbidden(
        'Your account is not registered in the pharmacy roster. Ask an administrator to add you.',
      );
    }
    user = await prisma.user.create({
      data: {
        azureAdObjectId: identity.objectId,
        email: identity.email,
        fullName: identity.name || identity.email,
        role: 'PHARMACY',
      },
    });
  }

  if (!user.isActive) throw forbidden('Your account has been deactivated.');
  if (user.azureAdObjectId !== identity.objectId) {
    throw forbidden('This email is linked to a different Microsoft account.');
  }

  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    worksShifts: user.worksShifts,
    azureAdObjectId: user.azureAdObjectId,
  };
}
