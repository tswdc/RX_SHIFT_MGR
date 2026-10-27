import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage } from './api';
import { keys } from './queries';

type Key = keyof typeof keys;

/**
 * A mutation that shows the API's error message as a toast and refreshes the
 * given queries afterwards (schedule changes ripple into several views).
 */
export function useApiMutation<TVars, TResult>(
  fn: (vars: TVars) => Promise<TResult>,
  options: {
    invalidate: Key[];
    success?: string | ((result: TResult) => string);
    onSuccess?: (result: TResult) => void;
  },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (result) => {
      const message =
        typeof options.success === 'function' ? options.success(result) : options.success;
      if (message) toast.success(message);
      options.onSuccess?.(result);
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () =>
      Promise.all(
        options.invalidate.map((key) => queryClient.invalidateQueries({ queryKey: keys[key] })),
      ),
  });
}

/** Everything that changes when a shift, assignment or swap changes. */
export const SCHEDULE_KEYS: Key[] = ['shifts', 'myAssignments', 'swaps', 'summary'];
