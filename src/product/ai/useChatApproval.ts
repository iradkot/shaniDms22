import {useCallback, useState} from 'react';

type Approval = {kind: 'search'; query: string} | {kind: 'profile'};

/** The decision belongs to this exact run. Cancelling, signing out and
 * changing workspace all abort the same signal and invalidate old taps. */
export function useChatApproval() {
  const [pending, setPending] = useState<{
    request: Approval;
    decide: (allowed: boolean) => void;
  }>();
  const ask = useCallback(
    (request: Approval, signal: AbortSignal) =>
      new Promise<boolean>(resolve => {
        if (signal.aborted) {
          resolve(false);
          return;
        }
        const cancel = () => decide(false);
        const decide = (allowed: boolean) => {
          signal.removeEventListener('abort', cancel);
          setPending(value => (value?.decide === decide ? undefined : value));
          resolve(allowed && !signal.aborted);
        };
        signal.addEventListener('abort', cancel, {once: true});
        setPending({request, decide});
      }),
    [],
  );
  return {ask, pending};
}
