import { adfToText } from '../adf';
import type { PollItem, PollState } from '../types';

interface Props {
  state: PollState | null;
  selectedKey: string | null;
  onSelect: (issueKey: string) => void;
  onRefresh: () => void;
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
  const items = state?.items ?? [];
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
        </header>

        {state && state.tables.length === 0 ? (
          <p className="empty">
            Nessuna tabella attiva: aggiungine una dal Backoffice.
          </p>
        ) : items.length === 0 ? (
          <p className="empty">Nessun aggiornamento nelle ultime 24 ore.</p>
        ) : (
          <ul>
            {items.map((item) => (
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
