import type { MailConsentOutcome, MailConsentStartDto, MailConsentStartRequest } from '@rx/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Mail, MailWarning, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { keys, useMailConnection, useMe } from '@/lib/queries';

const DISMISS_KEY = 'mail-connect-dismissed';
/** Per browser tab: the silent attempt after sign-in has been made. */
const SILENT_TRIED_KEY = 'mail-connect-silent-tried';
/** Per user and browser: the automatic consent screen has been shown once. */
const interactiveTriedKey = (userId: string) => `mail-connect-interactive-tried:${userId}`;

const OUTCOME_MESSAGES: Partial<Record<MailConsentOutcome, { ok: boolean; text: string }>> = {
  connected: { ok: true, text: 'Your mailbox is connected.' },
  denied: { ok: false, text: 'Mailbox access was not granted.' },
  mismatch: {
    ok: false,
    text: 'That Microsoft account is not the one you are signed in with. Try again with your own account.',
  },
  error: { ok: false, text: 'Couldn’t connect your mailbox. Please try again.' },
};

function storageGet(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

function storageSet(storage: () => Storage, key: string): void {
  try {
    storage().setItem(key, '1');
  } catch {
    // storage unavailable (private mode): the attempt may repeat, which is harmless
  }
}

const local = () => localStorage;
const session = () => sessionStorage;

/** Paths the API accepts as returnTo; anything else falls back to its default. */
const safePath = (path: string) => (/^\/(?!\/)[A-Za-z0-9\-_/]*$/.test(path) ? path : undefined);

async function startConsent(request: MailConsentStartRequest): Promise<void> {
  const { authorizeUrl } = await api.post<MailConsentStartDto>('/mail-consent/start', request);
  window.location.assign(authorizeUrl);
}

/**
 * Connects the user's Microsoft 365 mailbox for sending mail as them.
 *
 * Automatic on first sign-in: once per tab it tries a silent connect (no
 * Microsoft UI; succeeds when admin consent exists). If Microsoft needs the
 * user, it shows the consent screen once per user and browser. After that, or
 * if the user declines, the banner offers a manual Connect button, and it
 * insists (no dismiss) on Reconnect when Microsoft revoked a connection.
 */
export function MailConnectionBanner() {
  const { data } = useMailConnection();
  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [dismissed, setDismissed] = useState(() => storageGet(local, DISMISS_KEY) === '1');
  const [starting, setStarting] = useState(false);
  const autoStarted = useRef(false);

  const outcome = params.get('mailConsent') as MailConsentOutcome | null;
  const returnTo = safePath(location.pathname);

  // Result of a consent redirect.
  useEffect(() => {
    if (!outcome || !me) return;
    if (
      outcome === 'interaction_required' &&
      !storageGet(local, interactiveTriedKey(me.id)) &&
      !autoStarted.current
    ) {
      // The silent attempt needs the user: show Microsoft's consent screen once.
      autoStarted.current = true;
      storageSet(local, interactiveTriedKey(me.id));
      void startConsent({ returnTo }).catch(() => undefined);
      return;
    }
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
  }, [outcome, me, queryClient, setParams, returnTo]);

  // First sign-in without a stored token: connect without a click.
  useEffect(() => {
    if (outcome || autoStarted.current || !data || !me) return;
    if (!data.enabled || data.connected || data.reconnectRequired) return;
    if (storageGet(session, SILENT_TRIED_KEY)) return;
    autoStarted.current = true;
    storageSet(session, SILENT_TRIED_KEY);
    void startConsent({ silent: true, returnTo }).catch(() => undefined);
  }, [outcome, data, me, returnTo]);

  if (!data?.enabled || data.connected) return null;
  const reconnect = data.reconnectRequired;
  if (!reconnect && dismissed) return null;

  const connect = async () => {
    setStarting(true);
    try {
      await startConsent({ returnTo });
    } catch (error) {
      toast.error(errorMessage(error));
      setStarting(false);
    }
  };

  const dismiss = () => {
    setDismissed(true);
    storageSet(local, DISMISS_KEY);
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
