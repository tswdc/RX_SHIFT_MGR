import type { MailConsentOutcome, MailConsentStartDto } from '@rx/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Mail, MailWarning, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { keys, useMailConnection } from '@/lib/queries';

const DISMISS_KEY = 'mail-connect-dismissed';

const OUTCOME_MESSAGES: Record<MailConsentOutcome, { ok: boolean; text: string }> = {
  connected: { ok: true, text: 'Your mailbox is connected. Swap emails now come from you.' },
  denied: { ok: false, text: 'Mailbox access was not granted.' },
  mismatch: {
    ok: false,
    text: 'That Microsoft account is not the one you are signed in with. Try again with your own account.',
  },
  error: { ok: false, text: 'Couldn’t connect your mailbox. Please try again.' },
};

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Asks pharmacists to connect their Microsoft 365 mailbox so swap emails are
 * sent from them, and insists (no dismiss) when Microsoft revoked a previous
 * connection. Also reports the result of the consent redirect.
 */
export function MailConnectionBanner() {
  const { data } = useMailConnection();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [dismissed, setDismissed] = useState(readDismissed);
  const [starting, setStarting] = useState(false);

  const outcome = params.get('mailConsent') as MailConsentOutcome | null;
  useEffect(() => {
    if (!outcome) return;
    const message = OUTCOME_MESSAGES[outcome];
    if (message) {
      if (message.ok) toast.success(message.text);
      else toast.error(message.text);
    }
    void queryClient.invalidateQueries({ queryKey: keys.mailConnection });
    setParams(
      (current) => {
        current.delete('mailConsent');
        return current;
      },
      { replace: true },
    );
  }, [outcome, queryClient, setParams]);

  if (!data?.enabled || data.connected) return null;
  const reconnect = data.reconnectRequired;
  if (!reconnect && dismissed) return null;

  const connect = async () => {
    setStarting(true);
    try {
      const { authorizeUrl } = await api.post<MailConsentStartDto>('/mail-consent/start');
      window.location.assign(authorizeUrl);
    } catch (error) {
      toast.error(errorMessage(error));
      setStarting(false);
    }
  };

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // storage unavailable (private mode): hide for this session only
    }
  };

  const Icon = reconnect ? MailWarning : Mail;
  return (
    <div
      role={reconnect ? 'alert' : 'status'}
      className={
        reconnect
          ? 'mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100'
          : 'mb-4 flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3 text-sm'
      }
    >
      <Icon className="size-5 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        {data.systemSender
          ? reconnect
            ? 'Your mailbox connection expired, so the app can no longer send reminders and notices from it. Reconnect to resume.'
            : 'Connect your mailbox so the app can send shift reminders and notices from it.'
          : reconnect
            ? 'Your mailbox connection expired. Until you reconnect, swap emails are sent by the system on your behalf.'
            : 'Connect your mailbox so swap requests you send come from your own email address.'}
      </p>
      <div className="flex items-center gap-1">
        <Button size="sm" onClick={() => void connect()} disabled={starting}>
          {reconnect ? 'Reconnect mailbox' : 'Connect mailbox'}
        </Button>
        {!reconnect && (
          <Button size="icon" variant="ghost" onClick={dismiss} aria-label="Dismiss">
            <X />
          </Button>
        )}
      </div>
    </div>
  );
}
