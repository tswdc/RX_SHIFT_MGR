import { z } from 'zod';
import { validationFailed } from './errors';

/** Parse untrusted input with a zod schema, throwing a 400 with field-level issues. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw validationFailed(
      result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }
  return result.data;
}

export const uuidParamSchema = z.object({ id: z.uuid({ message: 'Invalid id' }) });
