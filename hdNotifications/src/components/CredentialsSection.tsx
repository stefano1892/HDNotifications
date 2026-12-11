import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  EXPIRY_REMINDER_DAYS,
  daysUntil,
  expiryMessage,
  formatDate,
} from '../expiry';
import type {
  CredentialsForm,
  CredentialsSaveResult,
  CredentialsStatus,
} from '../types';

interface Props {
  status: CredentialsStatus;
  onSave: (input: CredentialsForm) => Promise<CredentialsSaveResult>;
}

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; displayName: string }
  | { kind: 'error'; message: string };

const SOURCE_LABEL: Record<CredentialsStatus['source'], string> = {
  saved: 'Credenziali salvate dal Backoffice (token cifrato)',
  env: 'Credenziali lette da key.env',
  none: 'Nessuna credenziale configurata',
};

// Gli errori lanciati nel main arrivano con il prefisso di Electron
function cleanIpcError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );
}

export default function CredentialsSection({ status, onSave }: Props) {
  const [baseUrl, setBaseUrl] = useState(status.baseUrl);
  const [email, setEmail] = useState(status.email);
  const [token, setToken] = useState('');
  const [expiresOn, setExpiresOn] = useState(status.expiresOn ?? '');
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' });

  const configured = status.source !== 'none';
  const dirty =
    baseUrl.trim() !== status.baseUrl ||
    email.trim() !== status.email ||
    token.trim() !== '' ||
    (expiresOn || null) !== status.expiresOn;

  function edit<T>(setter: (value: T) => void) {
    return (value: T) => {
      setter(value);
      setSaveState({ kind: 'idle' });
    };
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaveState({ kind: 'saving' });
    try {
      const result = await onSave({
        baseUrl,
        email,
        token,
        expiresOn: expiresOn || null,
      });
      setBaseUrl(result.status.baseUrl);
      setEmail(result.status.email);
      setToken('');
      setSaveState({ kind: 'saved', displayName: result.user.displayName });
    } catch (err) {
      setSaveState({ kind: 'error', message: cleanIpcError(err) });
    }
  }

  const days = status.expiresOn ? daysUntil(status.expiresOn) : null;

  return (
    <section className="credentials">
      <h3>Connessione Jira</h3>
      <p className="field-hint">
        {SOURCE_LABEL[status.source]}
        {status.expiresOn && days !== null && (
          <>
            {' · '}
            <span className={days <= EXPIRY_REMINDER_DAYS ? 'expiry-soon' : ''}>
              Scadenza token {formatDate(status.expiresOn)}
              {days <= EXPIRY_REMINDER_DAYS && ` — ${expiryMessage(days)}`}
            </span>
          </>
        )}
      </p>

      <form className="credentials-form" onSubmit={handleSubmit}>
        <label className="field">
          <span className="field-label">URL Jira</span>
          <input
            value={baseUrl}
            onChange={(e) => edit(setBaseUrl)(e.target.value)}
            placeholder="https://your-company.atlassian.net"
          />
        </label>

        <label className="field">
          <span className="field-label">Email</span>
          <input
            type="email"
            value={email}
            onChange={(e) => edit(setEmail)(e.target.value)}
            placeholder="nome.cognome@azienda.it"
          />
        </label>

        <label className="field">
          <span className="field-label">Token API</span>
          <input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => edit(setToken)(e.target.value)}
            placeholder={
              configured
                ? 'Lascia vuoto per mantenere il token attuale'
                : 'Incolla il token API'
            }
          />
          <span className="field-hint">
            Si genera da id.atlassian.com → Sicurezza → Crea e gestisci token
            API.
          </span>
        </label>

        <label className="field">
          <span className="field-label">Scadenza token (facoltativa)</span>
          <input
            type="date"
            className="input-date"
            value={expiresOn}
            onChange={(e) => edit(setExpiresOn)(e.target.value)}
          />
          <span className="field-hint">
            Riceverai un promemoria a partire da {EXPIRY_REMINDER_DAYS} giorni
            prima.
          </span>
        </label>

        <div className="form-actions">
          <button
            type="submit"
            className="primary"
            disabled={!dirty || saveState.kind === 'saving'}
          >
            {saveState.kind === 'saving' ? 'Verifica…' : 'Verifica e salva'}
          </button>
          {saveState.kind === 'saved' && (
            <span className="saved">
              Connesso come {saveState.displayName} ✓
            </span>
          )}
          {saveState.kind === 'error' && (
            <span className="save-error">{saveState.message}</span>
          )}
        </div>
      </form>
    </section>
  );
}
