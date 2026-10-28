import { z } from 'zod';

/**
 * Version of the Terms of Use and Privacy Notice (apps/web/src/content/terms.md).
 * Bump it whenever the text changes: everyone is asked to accept again.
 */
export const TERMS_VERSION = '2026-10-28';

export const acceptTermsSchema = z.object({ version: z.string() });
