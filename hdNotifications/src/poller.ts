// Polling periodico delle tabelle Jira configurate e notifiche native di
// nuovi task, nuovi commenti e (se attivate) modifiche, secondo le
// preferenze di notifica del Backoffice.
//
// Per ogni tabella:
// - il primo giro è la "baseline": carica le issue aggiornate nelle ultime
//   24 ore per popolare la lista, senza notificare nulla;
// - i giri successivi chiedono le issue con updated >= ultimo polling e
//   notificano i task/commenti con created > ultimo polling;
// - le issue già in lista che la JQL non restituisce più (es. prese in carico
//   e quindi uscite dalla coda) si cercano per chiave, per aggiornarle e
//   marcarle "fuori coda" (senza notifiche).
// Cambi di stato, assegnatario e priorità si rilevano confrontando l'issue
// con la versione del polling precedente.
// La JQL lavora al minuto, quindi si chiede un minuto in più (anche per
// tollerare differenze di orologio con Jira) e i duplicati si scartano con
// gli id già notificati.
import { BrowserWindow, Notification } from 'electron';
import { adfToText } from './adf';
import {
  getMyself,
  resolveJql,
  searchKeysUpdatedSince,
  searchUpdatedSince,
} from './jira';
import { loadSettings } from './settings';
import { DEFAULT_NOTIFICATIONS } from './types';
import type {
  IssueChange,
  IssueChangeField,
  JiraComment,
  JiraIssue,
  JiraTable,
  NotificationPrefs,
  PollItem,
  PollState,
  Settings,
} from './types';

const BASELINE_MS = 24 * 60 * 60 * 1000;
const OVERLAP_MS = 60 * 1000;
const JQL_CACHE_MS = 10 * 60 * 1000;
const MAX_ITEMS = 300;
const MAX_CHANGES = 20; // modifiche conservate per issue
// Oltre questa soglia si mostra un'unica notifica riassuntiva
const MAX_SINGLE_NOTIFICATIONS = 3;

interface TableRuntime {
  table: JiraTable;
  jql: string | null;
  jqlFetchedAt: number;
  lastPollAt: Date | null;
  error: string | null;
  issueKeys: Set<string>;
  leftKeys: Set<string>; // issue uscite dalla JQL della tabella
}

// Possibili notifiche per un'issue, in ordine di priorità: se ne mostra una
// sola per issue, la prima abilitata nelle preferenze
type PollEvent =
  | { kind: 'issue'; issue: JiraIssue }
  | { kind: 'comments'; issue: JiraIssue; comments: JiraComment[] }
  | { kind: 'changes'; issue: JiraIssue; changes: IssueChange[] };

const runtimes = new Map<string, TableRuntime>(); // per id tabella
const items = new Map<string, PollItem>(); // per chiave issue
const notifiedIssues = new Set<string>();
const notifiedComments = new Set<string>();
// Riferimenti alle notifiche aperte: senza, il GC può perdere il click
const openNotifications = new Set<Notification>();

let myAccountId: string | null = null;
let intervalMs = 60_000;
let timer: NodeJS.Timeout | null = null;
let polling = false;
let pollAgain = false;
let lastPollAt: Date | null = null;
let notificationPrefs: NotificationPrefs = DEFAULT_NOTIFICATIONS;

function tableName(table: JiraTable): string {
  return table.label || table.url;
}

// ---------- Stato verso il renderer ----------

export function getPollState(): PollState {
  const list = [...items.entries()].map(([key, item]) => {
    const tables = [...runtimes.values()].filter((rt) => rt.issueKeys.has(key));
    return {
      ...item,
      tableLabels: tables.map((rt) => tableName(rt.table)),
      outOfQueue:
        tables.length > 0 && tables.every((rt) => rt.leftKeys.has(key)),
    };
  });
  list.sort(
    (a, b) =>
      Date.parse(b.issue.fields.updated) - Date.parse(a.issue.fields.updated),
  );

  return {
    items: list,
    tables: [...runtimes.values()].map((rt) => ({
      tableId: rt.table.id,
      label: tableName(rt.table),
      lastPollAt: rt.lastPollAt?.toISOString() ?? null,
      error: rt.error,
    })),
    lastPollAt: lastPollAt?.toISOString() ?? null,
    polling,
  };
}

function broadcast() {
  const state = getPollState();
  for (const win of openWindows()) {
    win.webContents.send('poll:state', state);
  }
}

function openWindows() {
  return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
}

export function markRead(issueKey: string) {
  const item = items.get(issueKey);
  if (item?.unread) {
    item.unread = false;
    broadcast();
  }
}

// ---------- Configurazione ----------

// Allinea le tabelle monitorate alle impostazioni: le tabelle nuove (o con
// URL cambiato) ripartono dalla baseline, quelle rimosse/disattivate escono
function syncTables(settings: Settings) {
  const enabled = settings.tables.filter((t) => t.enabled);
  const enabledIds = new Set(enabled.map((t) => t.id));

  for (const id of runtimes.keys()) {
    if (!enabledIds.has(id)) runtimes.delete(id);
  }
  for (const table of enabled) {
    const rt = runtimes.get(table.id);
    if (!rt || rt.table.url !== table.url) {
      runtimes.set(table.id, {
        table,
        jql: null,
        jqlFetchedAt: 0,
        lastPollAt: null,
        error: null,
        issueKeys: new Set(),
        leftKeys: new Set(),
      });
    } else {
      rt.table = table; // etichetta aggiornata
    }
  }

  pruneItems();
  intervalMs = settings.pollIntervalSeconds * 1000;
  notificationPrefs = settings.notifications;
}

// Rimuove le issue che non appartengono più a nessuna tabella
function pruneItems() {
  for (const key of items.keys()) {
    const stillTracked = [...runtimes.values()].some((rt) =>
      rt.issueKeys.has(key),
    );
    if (!stillTracked) items.delete(key);
  }
}

// ---------- Polling ----------

async function getJql(rt: TableRuntime): Promise<string> {
  if (!rt.jql || Date.now() - rt.jqlFetchedAt > JQL_CACHE_MS) {
    rt.jql = await resolveJql(rt.table.url);
    rt.jqlFetchedAt = Date.now();
  }
  return rt.jql;
}

function fieldValue(issue: JiraIssue, field: IssueChangeField): string | null {
  const f = issue.fields;
  switch (field) {
    case 'status':
      return f.status.name;
    case 'assignee':
      return f.assignee?.displayName ?? null;
    case 'priority':
      return f.priority?.name ?? null;
  }
}

function fieldId(issue: JiraIssue, field: IssueChangeField): string | null {
  return field === 'assignee'
    ? (issue.fields.assignee?.accountId ?? null)
    : fieldValue(issue, field);
}

const TRACKED_FIELDS: IssueChangeField[] = ['status', 'assignee', 'priority'];

function diffIssue(prev: JiraIssue, next: JiraIssue): IssueChange[] {
  return TRACKED_FIELDS.filter(
    (field) => fieldId(prev, field) !== fieldId(next, field),
  ).map((field) => ({
    field,
    from: fieldValue(prev, field),
    to: fieldValue(next, field),
    at: next.fields.updated,
  }));
}

// mode: 'baseline' = primo giro (nessuna novità), 'queue' = restituita dalla
// JQL della tabella, 'left' = uscita dalla JQL (solo aggiornamento campi)
function processIssue(
  issue: JiraIssue,
  rt: TableRuntime,
  since: Date,
  mode: 'baseline' | 'queue' | 'left',
): PollEvent[] {
  rt.issueKeys.add(issue.key);
  if (mode === 'left') rt.leftKeys.add(issue.key);
  else rt.leftKeys.delete(issue.key);
  const f = issue.fields;
  const isAfterSince = (iso: string) => Date.parse(iso) > since.getTime();

  let item = items.get(issue.key);
  if (!item) {
    item = {
      issue,
      tableLabels: [],
      newIssue: false,
      newCommentIds: [],
      changes: [],
      outOfQueue: false,
      unread: false,
    };
    items.set(issue.key, item);
  } else if (Date.parse(f.updated) < Date.parse(item.issue.fields.updated)) {
    // Versione più vecchia di quella già nota (stessa issue in più tabelle)
    return [];
  }

  let changes: IssueChange[] = [];
  if (mode !== 'baseline' && item.issue !== issue) {
    changes = diffIssue(item.issue, issue);
    if (changes.length > 0) {
      item.changes = [...item.changes, ...changes].slice(-MAX_CHANGES);
      item.unread = true;
    }
  }
  item.issue = issue;

  const changesEvent: PollEvent[] =
    changes.length > 0 ? [{ kind: 'changes', issue, changes }] : [];
  if (mode !== 'queue') return changesEvent;

  const isNewIssue =
    !notifiedIssues.has(issue.key) &&
    isAfterSince(f.created) &&
    f.reporter?.accountId !== myAccountId;

  const newComments = f.comment.comments.filter(
    (c) =>
      !notifiedComments.has(c.id) &&
      isAfterSince(c.created) &&
      c.author.accountId !== myAccountId,
  );

  if (isNewIssue) {
    notifiedIssues.add(issue.key);
    item.newIssue = true;
    item.unread = true;
  }
  if (newComments.length > 0) {
    for (const c of newComments) notifiedComments.add(c.id);
    item.newCommentIds = [
      ...item.newCommentIds,
      ...newComments.map((c) => c.id),
    ];
    item.unread = true;
  }

  // Un task nuovo assorbe i suoi commenti in un'unica notifica
  if (isNewIssue) return [{ kind: 'issue', issue }];
  const events: PollEvent[] = [];
  if (newComments.length > 0) {
    events.push({ kind: 'comments', issue, comments: newComments });
  }
  return [...events, ...changesEvent];
}

async function pollTable(rt: TableRuntime): Promise<PollEvent[]> {
  const baseline = rt.lastPollAt === null;
  const pollStart = new Date();
  const since = baseline
    ? new Date(pollStart.getTime() - BASELINE_MS)
    : new Date(rt.lastPollAt!.getTime() - OVERLAP_MS);

  try {
    const jql = await getJql(rt);
    const issues = await searchUpdatedSince(jql, since);
    // La tabella potrebbe essere stata rimossa durante la richiesta
    if (runtimes.get(rt.table.id) !== rt) return [];

    const events: PollEvent[] = [];
    for (const issue of issues) {
      events.push(
        ...processIssue(issue, rt, since, baseline ? 'baseline' : 'queue'),
      );
    }
    if (!baseline) events.push(...(await refreshLeftIssues(rt, issues, since)));
    rt.lastPollAt = pollStart;
    rt.error = null;
    console.log(
      `Polling "${tableName(rt.table)}"${baseline ? ' (baseline)' : ''}: ` +
        `${issues.length} issue aggiornate, ${events.length} novità`,
    );
    return events;
  } catch (err) {
    rt.error = err instanceof Error ? err.message : String(err);
    console.error(`Polling "${tableName(rt.table)}" fallito:`, err);
    return [];
  }
}

// Le issue della tabella che la JQL non ha restituito sono uscite dalla coda
// oppure non sono cambiate: quelle aggiornate da `since` sono uscite
async function refreshLeftIssues(
  rt: TableRuntime,
  queueIssues: JiraIssue[],
  since: Date,
): Promise<PollEvent[]> {
  const returned = new Set(queueIssues.map((i) => i.key));
  const keys = [...rt.issueKeys].filter((k) => !returned.has(k));
  if (keys.length === 0) return [];

  try {
    const { issues, missingKeys } = await searchKeysUpdatedSince(keys, since);
    if (runtimes.get(rt.table.id) !== rt) return [];
    const events = issues.flatMap((issue) =>
      processIssue(issue, rt, since, 'left'),
    );
    for (const key of missingKeys) {
      rt.issueKeys.delete(key);
      rt.leftKeys.delete(key);
    }
    if (missingKeys.length > 0) pruneItems();
    return events;
  } catch (err) {
    // Non blocca il polling della coda: si riprova al giro successivo
    console.error(
      `Aggiornamento issue uscite da "${tableName(rt.table)}" fallito:`,
      err,
    );
    return [];
  }
}

function trimItems() {
  if (items.size <= MAX_ITEMS) return;
  const oldest = [...items.values()]
    .sort(
      (a, b) =>
        Date.parse(a.issue.fields.updated) - Date.parse(b.issue.fields.updated),
    )
    .slice(0, items.size - MAX_ITEMS);
  for (const item of oldest) {
    items.delete(item.issue.key);
    for (const rt of runtimes.values()) {
      rt.issueKeys.delete(item.issue.key);
      rt.leftKeys.delete(item.issue.key);
    }
  }
}

export async function pollNow(): Promise<void> {
  if (polling) {
    // Un giro è già in corso: ne serve un altro appena finisce
    pollAgain = true;
    return;
  }
  if (timer) clearTimeout(timer);
  timer = null;

  polling = true;
  broadcast();
  try {
    if (!myAccountId) {
      try {
        myAccountId = (await getMyself()).accountId;
      } catch {
        // Senza accountId si notificano anche le proprie attività
      }
    }

    const results = await Promise.all([...runtimes.values()].map(pollTable));
    notify(selectNotifications(results.flat()));
    trimItems();
    lastPollAt = new Date();
  } finally {
    polling = false;
    broadcast();
    if (pollAgain) {
      pollAgain = false;
      void pollNow();
    } else {
      timer = setTimeout(() => void pollNow(), intervalMs);
    }
  }
}

// Da chiamare all'avvio e dopo ogni salvataggio delle impostazioni
export async function restartPolling(): Promise<void> {
  syncTables(await loadSettings());
  broadcast();
  await pollNow();
}

// Dopo il cambio di credenziali. Se cambia account (URL o email) lo stato
// precedente non vale più: si riparte dalla baseline
export async function resetForNewCredentials(
  accountChanged: boolean,
): Promise<void> {
  myAccountId = null;
  if (accountChanged) {
    runtimes.clear();
    items.clear();
    notifiedIssues.clear();
    notifiedComments.clear();
    lastPollAt = null;
  } else {
    // Riprova subito le tabelle in errore (es. per token scaduto)
    for (const rt of runtimes.values()) rt.jql = null;
  }
  await restartPolling();
}

// ---------- Notifiche native ----------

function truncate(text: string, max = 180): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function showNotification(title: string, body: string, issueKey?: string) {
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title, body });
  openNotifications.add(notification);
  const release = () => openNotifications.delete(notification);
  notification.on('close', release);
  notification.on('click', () => {
    release();
    const win = openWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (issueKey) win.webContents.send('poll:select', issueKey);
  });
  notification.show();
}

const EVENT_PREF: Record<PollEvent['kind'], keyof NotificationPrefs> = {
  issue: 'newIssues',
  comments: 'comments',
  changes: 'changes',
};

// Tiene solo i tipi di evento abilitati e al massimo una notifica per issue
// (la prima, cioè la più importante)
function selectNotifications(events: PollEvent[]): PollEvent[] {
  const seen = new Set<string>();
  return events.filter((e) => {
    if (!notificationPrefs[EVENT_PREF[e.kind]]) return false;
    if (seen.has(e.issue.key)) return false;
    seen.add(e.issue.key);
    return true;
  });
}

const CHANGE_LABELS: Record<IssueChangeField, string> = {
  status: 'Stato',
  assignee: 'Assegnatario',
  priority: 'Priorità',
};

function describeChange(c: IssueChange): string {
  return `${CHANGE_LABELS[c.field]}: ${c.from ?? '—'} → ${c.to ?? '—'}`;
}

function notify(events: PollEvent[]) {
  if (events.length === 0) return;

  if (events.length > MAX_SINGLE_NOTIFICATIONS) {
    const count = (kind: PollEvent['kind']) =>
      events.filter((e) => e.kind === kind).length;
    const comments = events.reduce(
      (n, e) => n + (e.kind === 'comments' ? e.comments.length : 0),
      0,
    );
    const parts = [
      count('issue') && `${count('issue')} nuovi task`,
      comments && `${comments} nuovi commenti`,
      count('changes') && `${count('changes')} task modificati`,
    ].filter(Boolean);
    showNotification('Aggiornamenti Help Desk', parts.join(', '));
    return;
  }

  for (const event of events) {
    const { key, fields } = event.issue;
    if (event.kind === 'issue') {
      const by = fields.reporter?.displayName;
      showNotification(
        `Nuovo task ${key}`,
        truncate(by ? `${fields.summary} — ${by}` : fields.summary),
        key,
      );
    } else if (event.kind === 'changes') {
      showNotification(
        `${key} modificato`,
        truncate(event.changes.map(describeChange).join(' · ')),
        key,
      );
    } else if (event.comments.length === 1) {
      const c = event.comments[0];
      showNotification(
        `${key}: commento di ${c.author.displayName}`,
        truncate(adfToText(c.body)),
        key,
      );
    } else {
      showNotification(
        `${key}: ${event.comments.length} nuovi commenti`,
        truncate(fields.summary),
        key,
      );
    }
  }
}
