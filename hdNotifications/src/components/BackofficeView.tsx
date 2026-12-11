import { useState } from 'react';
import type { FormEvent } from 'react';
import { POLL_INTERVAL_OPTIONS } from '../types';
import type {
  CredentialsForm,
  CredentialsSaveResult,
  CredentialsStatus,
  JiraTable,
  NotificationPrefs,
  PollIntervalSeconds,
  Settings,
} from '../types';
import CredentialsSection from './CredentialsSection';

interface Props {
  settings: Settings;
  onSave: (settings: Settings) => Promise<void>;
  credentials: CredentialsStatus | null;
  onSaveCredentials: (input: CredentialsForm) => Promise<CredentialsSaveResult>;
}

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'error'; message: string };

const NOTIFICATION_OPTIONS: {
  key: keyof NotificationPrefs;
  icon: string;
  label: string;
  hint: string;
}[] = [
  {
    key: 'newIssues',
    icon: '🆕',
    label: 'Nuovi task',
    hint: 'Task creati da altri nelle tabelle monitorate',
  },
  {
    key: 'comments',
    icon: '💬',
    label: 'Commenti',
    hint: 'Nuovi commenti di altri sui task in lista',
  },
  {
    key: 'changes',
    icon: '✎',
    label: 'Modifiche',
    hint: 'Cambi di stato, assegnatario o priorità (anche quelli fatti da te)',
  },
];

// Restituisce un messaggio di errore, o null se l'URL è valido.
// excludeId: la tabella in modifica, da ignorare nel controllo duplicati
function validateUrl(
  url: string,
  tables: JiraTable[],
  excludeId?: string,
): string | null {
  if (!url) return "Inserisci l'URL";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'URL non valido';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return "L'URL deve iniziare con https://";
  }
  const normalized = url.replace(/\/+$/, '').toLowerCase();
  const duplicate = tables.some(
    (t) =>
      t.id !== excludeId &&
      t.url.replace(/\/+$/, '').toLowerCase() === normalized,
  );
  return duplicate ? 'URL già presente nella lista' : null;
}

export default function BackofficeView({
  settings,
  onSave,
  credentials,
  onSaveCredentials,
}: Props) {
  const [tables, setTables] = useState<JiraTable[]>(settings.tables);
  const [interval, setIntervalValue] = useState<PollIntervalSeconds>(
    settings.pollIntervalSeconds,
  );
  const [notifications, setNotifications] = useState<NotificationPrefs>(
    settings.notifications,
  );
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' });
  const [editingId, setEditingId] = useState<string | null>(null);

  const dirty =
    interval !== settings.pollIntervalSeconds ||
    JSON.stringify(notifications) !== JSON.stringify(settings.notifications) ||
    JSON.stringify(tables) !== JSON.stringify(settings.tables);

  // Ogni modifica locale invalida l'esito dell'ultimo salvataggio
  function updateTables(next: JiraTable[]) {
    setTables(next);
    setSaveState({ kind: 'idle' });
  }

  function addTable(label: string, url: string) {
    updateTables([
      ...tables,
      { id: crypto.randomUUID(), label, url, enabled: true },
    ]);
  }

  function replaceTable(updated: JiraTable) {
    updateTables(tables.map((t) => (t.id === updated.id ? updated : t)));
    setEditingId(null);
  }

  function removeTable(table: JiraTable) {
    const name = table.label || table.url;
    if (!window.confirm(`Eliminare "${name}" dalla lista?`)) return;
    updateTables(tables.filter((t) => t.id !== table.id));
    if (editingId === table.id) setEditingId(null);
  }

  async function handleSave() {
    setSaveState({ kind: 'saving' });
    try {
      await onSave({ tables, pollIntervalSeconds: interval, notifications });
      setSaveState({ kind: 'saved' });
    } catch (err) {
      setSaveState({
        kind: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return (
    <div className="backoffice">
      <h2>Backoffice</h2>

      <section className="field">
        <span className="field-label">Tabelle Jira da controllare</span>
        <AddTableForm tables={tables} onAdd={addTable} />

        {tables.length === 0 ? (
          <p className="table-list-empty">Nessuna tabella configurata.</p>
        ) : (
          <ul className="table-list">
            {tables.map((table) =>
              table.id === editingId ? (
                <EditTableRow
                  key={table.id}
                  table={table}
                  tables={tables}
                  onSave={replaceTable}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <TableRow
                  key={table.id}
                  table={table}
                  onToggle={() =>
                    replaceTable({ ...table, enabled: !table.enabled })
                  }
                  onEdit={() => setEditingId(table.id)}
                  onRemove={() => removeTable(table)}
                />
              ),
            )}
          </ul>
        )}
      </section>

      <label className="field">
        <span className="field-label">Intervallo di polling</span>
        <select
          value={interval}
          onChange={(e) => {
            setIntervalValue(Number(e.target.value) as PollIntervalSeconds);
            setSaveState({ kind: 'idle' });
          }}
        >
          {POLL_INTERVAL_OPTIONS.map((sec) => (
            <option key={sec} value={sec}>
              {sec} secondi
            </option>
          ))}
        </select>
      </label>

      <section className="field">
        <span className="field-label">Notifiche a schermo</span>
        <span className="field-hint">
          La lista in Home si aggiorna comunque: qui scegli solo per quali
          eventi mostrare il popup di Windows.
        </span>
        <div className="notify-options">
          {NOTIFICATION_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={`notify-option ${notifications[opt.key] ? 'active' : ''}`}
              aria-pressed={notifications[opt.key]}
              title={opt.hint}
              onClick={() => {
                setNotifications({
                  ...notifications,
                  [opt.key]: !notifications[opt.key],
                });
                setSaveState({ kind: 'idle' });
              }}
            >
              <span className="notify-option-icon">{opt.icon}</span>
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      <div className="form-actions">
        <button
          type="button"
          className="primary"
          onClick={handleSave}
          disabled={!dirty || saveState.kind === 'saving'}
        >
          {saveState.kind === 'saving' ? 'Salvataggio…' : 'Salva'}
        </button>
        {saveState.kind === 'saved' && (
          <span className="saved">Impostazioni salvate ✓</span>
        )}
        {saveState.kind === 'error' && (
          <span className="save-error">
            Errore nel salvataggio: {saveState.message}
          </span>
        )}
        {saveState.kind === 'idle' && dirty && (
          <span className="field-hint">Modifiche non salvate</span>
        )}
      </div>

      {credentials && (
        <CredentialsSection status={credentials} onSave={onSaveCredentials} />
      )}
    </div>
  );
}

// ---------- Riga in sola lettura ----------

interface TableRowProps {
  table: JiraTable;
  onToggle: () => void;
  onEdit: () => void;
  onRemove: () => void;
}

function TableRow({ table, onToggle, onEdit, onRemove }: TableRowProps) {
  return (
    <li className={`table-row ${table.enabled ? '' : 'disabled'}`}>
      <label
        className="switch"
        title={table.enabled ? 'Attiva' : 'Disattivata'}
      >
        <input type="checkbox" checked={table.enabled} onChange={onToggle} />
        <span className="slider" />
      </label>

      <div className="table-row-text">
        <div className="table-row-label">
          {table.label || 'Senza etichetta'}
        </div>
        <div className="table-row-url" title={table.url}>
          {table.url}
        </div>
      </div>

      <div className="table-row-actions">
        <button
          type="button"
          className="icon-btn"
          onClick={onEdit}
          title="Modifica"
        >
          ✏️
        </button>
        <button
          type="button"
          className="icon-btn danger"
          onClick={onRemove}
          title="Elimina"
        >
          🗑️
        </button>
      </div>
    </li>
  );
}

// ---------- Riga in modifica ----------

interface EditTableRowProps {
  table: JiraTable;
  tables: JiraTable[];
  onSave: (table: JiraTable) => void;
  onCancel: () => void;
}

function EditTableRow({ table, tables, onSave, onCancel }: EditTableRowProps) {
  const [label, setLabel] = useState(table.label);
  const [url, setUrl] = useState(table.url);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmedUrl = url.trim();
    const err = validateUrl(trimmedUrl, tables, table.id);
    if (err) {
      setError(err);
      return;
    }
    onSave({ ...table, label: label.trim(), url: trimmedUrl });
  }

  return (
    <li className="table-row editing">
      <form className="table-form" onSubmit={handleSubmit}>
        <input
          className="input-label"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Etichetta (facoltativa)"
        />
        <input
          className="input-url"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
          }}
          placeholder="https://…"
          autoFocus
          onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        />
        <button type="submit" className="primary">
          OK
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Annulla
        </button>
      </form>
      {error && <span className="save-error">{error}</span>}
    </li>
  );
}

// ---------- Form di aggiunta ----------

interface AddTableFormProps {
  tables: JiraTable[];
  onAdd: (label: string, url: string) => void;
}

function AddTableForm({ tables, onAdd }: AddTableFormProps) {
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmedUrl = url.trim();
    const err = validateUrl(trimmedUrl, tables);
    if (err) {
      setError(err);
      return;
    }
    onAdd(label.trim(), trimmedUrl);
    setLabel('');
    setUrl('');
  }

  return (
    <div className="add-table">
      <form className="table-form" onSubmit={handleSubmit}>
        <input
          className="input-label"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Etichetta (facoltativa)"
        />
        <input
          className="input-url"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
          }}
          placeholder="https://your-company.atlassian.net/jira/servicedesk/projects/HD/queues/custom/1"
        />
        <button type="submit" className="primary">
          Aggiungi
        </button>
      </form>
      {error && <span className="save-error">{error}</span>}
    </div>
  );
}
