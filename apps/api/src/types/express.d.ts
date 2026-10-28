import type { Role } from '@rx/shared';

declare global {
  namespace Express {
    /** The signed-in user, attached by the auth middleware (Phase 2). */
    interface AuthenticatedUser {
      id: string;
      email: string;
      fullName: string;
      role: Role;
      worksShifts: boolean;
      azureAdObjectId: string;
      termsVersion: string | null;
    }

    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export {};
