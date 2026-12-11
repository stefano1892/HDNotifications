import { useState } from 'react';
import { adfToText } from '../adf';
import type { IssueChange, PollItem, PollState } from '../types';

interface Props {
  state: PollState | null;
  selectedKey: string | null;
  onSelect: (issueKey: string) => void;
  onRefresh: () => void;
}

type Filter = 'all' | 'new' | 'updated' | 'unread';

const FILTERS: {
  id: Filter;
  label: string;
  match: (item: PollItem) => boolean;
  empty: string;
}[] = [
  {
    id: 'all',
    label: 'Tutti',
    match: () => true,
    empty: 'Nessun aggiornamento nelle ultime 24 ore.',
  },
  {
    id: 'new',
    label: 'Nuovi',
    match: (i) => i.newIssue,
    empty: "Nessun nuovo task dall'avvio del monitoraggio.",
  },
  {
    id: 'updated',
    label: 'Aggiornati',
    match: (i) => i.newCommentIds.length > 0 || i.changes.length > 0,
    empty: "Nessun aggiornamento dall'avvio del monitoraggio.",
  },
  {
    id: 'unread',
    label: 'Non letti',
    match: (i) => i.unread,
    empty: 'Nessun elemento da leggere.',
  },
];

const CHANGE_LABELS: Record<IssueChange['field'], string> = {
  status: 'Stato',
  assignee: 'Assegnatario',
  priority: 'Priorità',
};

function changeValue(change: IssueChange, value: string | null): string {
  return value ?? (change.field === 'assignee' ? 'Non assegnato' : '—');
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('it-IT', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export default function HomeView({
  state,
  selectedKey,
  onSelect,
  onRefresh,
}: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const items = state?.items ?? [];
  const activeFilter = FILTERS.find((f) => f.id === filter) ?? FILTERS[0];
  const visibleItems = items.filter(activeFilter.match);
  // Il dettaglio resta visibile anche se l'elemento esce dal filtro
  // (es. "Non letti" dopo averlo aperto)
  const selected = items.find((i) => i.issue.key === selectedKey) ?? null;
  const unreadCount = items.filter((i) => i.unread).length;
  const errors = state?.tables.filter((t) => t.error) ?? [];

  return (
    <div className="home">
      <section className="home-list">
        <header className="column-header">
          <div className="column-header-row">
            <span>
              Risultati polling{' '}
              <span className="badge" title={`${unreadCount} da leggere`}>
                {unreadCount > 0
                  ? `${unreadCount}/${items.length}`
                  : items.length}
              </span>
            </span>
            <button
              type="button"
              className="icon-btn"
              onClick={onRefresh}
              disabled={!state || state.polling}
              title="Aggiorna ora"
            >
              {state?.polling ? '⏳' : '🔄'}
            </button>
          </div>
          <div className="poll-status">
            {!state
              ? 'Avvio…'
              : state.polling
                ? 'Aggiornamento in corso…'
                : state.lastPollAt
                  ? `Ultimo controllo: ${formatTime(state.lastPollAt)}`
                  : 'In attesa del primo controllo'}
          </div>
          {errors.map((t) => (
            <div key={t.tableId} className="poll-error" title={t.error ?? ''}>
              ⚠ {t.label}: {t.error}
            </div>
          ))}
          <div className="filter-bar" role="group" aria-label="Filtro">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                className={f.id === filter ? 'active' : undefined}
                aria-pressed={f.id === filter}
                onClick={() => setFilter(f.id)}
              >
                {f.label}
                {f.id !== 'all' && (
                  <span className="filter-count">
                    {items.filter(f.match).length}
                  </span>
                )}
              </button>
            ))}
          </div>
        </header>

        {state && state.tables.length === 0 ? (
          <p className="empty">
            Nessuna tabella attiva: aggiungine una dal Backoffice.
          </p>
        ) : visibleItems.length === 0 ? (
          <p className="empty">{activeFilter.empty}</p>
        ) : (
          <ul>
            {visibleItems.map((item) => (
              <li key={item.issue.key}>
                <IssueListItem
                  item={item}
                  selected={item.issue.key === selectedKey}
                  onSelect={() => onSelect(item.issue.key)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="home-detail">
        {selected ? (
          <IssueDetail item={selected} />
        ) : (
          <p className="empty">
            Seleziona un elemento per vederne il dettaglio.
          </p>
        )}
      </section>
    </div>
  );
}

function IssueListItem({
  item,
  selected,
  onSelect,
}: {
  item: PollItem;
  selected: boolean;
  onSelect: () => void;
}) {
  const f = item.issue.fields;
  const classes = [
    'issue-item',
    selected && 'selected',
    item.unread && 'unread',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button type="button" className={classes} onClick={onSelect}>
      <div className="issue-item-top">
        <span className="issue-key">
          {item.unread && <span className="unread-dot" />}
          {item.issue.key}
        </span>
        <span className="issue-date">{formatDate(f.updated)}</span>
      </div>
      <div className="issue-summary">{f.summary}</div>
      <div className="issue-meta">
        <span className={`status status-${f.status.statusCategory.key}`}>
          {f.status.name}
        </span>
        {item.newIssue && <span className="tag tag-new">Nuovo</span>}
        {item.outOfQueue && (
          <span
            className="tag tag-left"
            title="Non rientra più nella coda (es. preso in carico)"
          >
            Fuori coda
          </span>
        )}
        {item.changes.length > 0 && (
          <span
            className="tag tag-change"
            title={`${item.changes.length} modifiche rilevate`}
          >
            ✎ {item.changes.length}
          </span>
        )}
        {item.newCommentIds.length > 0 && (
          <span className="tag tag-comment">
            +{item.newCommentIds.length} 💬
          </span>
        )}
        {!item.newCommentIds.length && f.comment.total > 0 && (
          <span>💬 {f.comment.total}</span>
        )}
      </div>
    </button>
  );
}

function IssueDetail({ item }: { item: PollItem }) {
  const { issue } = item;
  const f = issue.fields;
  const newComments = new Set(item.newCommentIds);
  // Più recenti in alto
  const comments = [...f.comment.comments].reverse();

  return (
    <article className="detail">
      <div className="detail-top">
        <div className="detail-key">
          {f.issuetype.name} · {issue.key}
          {item.tableLabels.length > 0 && ` · ${item.tableLabels.join(', ')}`}
        </div>
        <button
          type="button"
          className="secondary"
          onClick={() => void window.api.openInJira(issue.key)}
        >
          Apri in Jira ↗
        </button>
      </div>
      <h2>{f.summary}</h2>
      {item.outOfQueue && (
        <p className="detail-left">
          Questo task non rientra più nella coda monitorata (es. è stato preso
          in carico): resta qui e continua a essere aggiornato.
        </p>
      )}

      <dl className="detail-fields">
        <dt>Stato</dt>
        <dd>
          <span className={`status status-${f.status.statusCategory.key}`}>
            {f.status.name}
          </span>
        </dd>
        <dt>Priorità</dt>
        <dd>{f.priority?.name ?? '—'}</dd>
        <dt>Assegnatario</dt>
        <dd>{f.assignee?.displayName ?? 'Non assegnato'}</dd>
        <dt>Segnalato da</dt>
        <dd>{f.reporter?.displayName ?? '—'}</dd>
        <dt>Creato</dt>
        <dd>{formatDate(f.created)}</dd>
        <dt>Aggiornato</dt>
        <dd>{formatDate(f.updated)}</dd>
      </dl>

      {item.changes.length > 0 && (
        <>
          <h3>Modifiche rilevate</h3>
          <ul className="changes">
            {[...item.changes].reverse().map((c, i) => (
              <li key={`${c.at}-${c.field}-${i}`}>
                <span className="change-date">{formatDate(c.at)}</span>
                <strong>{CHANGE_LABELS[c.field]}</strong>:{' '}
                {changeValue(c, c.from)} → {changeValue(c, c.to)}
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>Commenti ({f.comment.total})</h3>
      {comments.length === 0 ? (
        <p className="empty">Nessun commento.</p>
      ) : (
        <ul className="comments">
          {comments.map((c) => (
            <li
              key={c.id}
              className={`comment ${newComments.has(c.id) ? 'comment-new' : ''}`}
            >
              <div className="comment-head">
                <strong>{c.author.displayName}</strong>
                <span>
                  {newComments.has(c.id) && (
                    <span className="tag tag-comment">Nuovo</span>
                  )}{' '}
                  {formatDate(c.created)}
                </span>
              </div>
              <p>{adfToText(c.body)}</p>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
