// Polling periodico delle tabelle Jira configurate e notifiche native di
// nuovi task e nuovi commenti.
//
// Per ogni tabella:
// - il primo giro è la "baseline": carica le issue aggiornate nelle ultime
//   24 ore per popolare la lista, senza notificare nulla;
// - i giri successivi chiedono le issue con updated >= ultimo polling e
//   notificano i task/commenti con created > ultimo polling.
// La JQL lavora al minuto, quindi si chiede un minuto in più (anche per
// tollerare differenze di orologio con Jira) e i duplicati si scartano con
// gli id già notificati.
import { BrowserWindow, Notification } from 'electron';
import { adfToText } from './adf';
import { getMyself, resolveJql, searchUpdatedSince } from './jira';
import { loadSettings } from './settings';
import type {
  JiraComment,
  JiraIssue,
  JiraTable,
  PollItem,
  PollState,
  Settings,
} from './types';

const BASELINE_MS = 24 * 60 * 60 * 1000;
const OVERLAP_MS = 60 * 1000;
const JQL_CACHE_MS = 10 * 60 * 1000;
const MAX_ITEMS = 300;
// Oltre questa soglia si mostra un'unica notifica riassuntiva
const MAX_SINGLE_NOTIFICATIONS = 3;

interface TableRuntime {
  table: JiraTable;
  jql: string | null;
  jqlFetchedAt: number;
  lastPollAt: Date | null;
  error: string | null;
  issueKeys: Set<string>;
}

type PollEvent =
  | { kind: 'issue'; issue: JiraIssue }
  | { kind: 'comments'; issue: JiraIssue; comments: JiraComment[] };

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

function tableName(table: JiraTable): string {
  return table.label || table.url;
}

// ---------- Stato verso il renderer ----------

export function getPollState(): PollState {
  const list = [...items.entries()].map(([key, item]) => ({
    ...item,
    tableLabels: [...runtimes.values()]
      .filter((rt) => rt.issueKeys.has(key))
      .map((rt) => tableName(rt.table)),
  }));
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
      });
    } else {
      rt.table = table; // etichetta aggiornata
    }
  }

  // Rimuove le issue che non appartengono più a nessuna tabella
  for (const key of items.keys()) {
    const stillTracked = [...runtimes.values()].some((rt) =>
      rt.issueKeys.has(key),
    );
    if (!stillTracked) items.delete(key);
  }

  intervalMs = settings.pollIntervalSeconds * 1000;
}

// ---------- Polling ----------

async function getJql(rt: TableRuntime): Promise<string> {
  if (!rt.jql || Date.now() - rt.jqlFetchedAt > JQL_CACHE_MS) {
    rt.jql = await resolveJql(rt.table.url);
    rt.jqlFetchedAt = Date.now();
  }
  return rt.jql;
}

function processIssue(
  issue: JiraIssue,
  rt: TableRuntime,
  since: Date,
  baseline: boolean,
): PollEvent | null {
  rt.issueKeys.add(issue.key);
  const f = issue.fields;
  const isAfterSince = (iso: string) => Date.parse(iso) > since.getTime();

  let item = items.get(issue.key);
  if (!item) {
    item = {
      issue,
      tableLabels: [],
      newIssue: false,
      newCommentIds: [],
      unread: false,
    };
    items.set(issue.key, item);
  }
  item.issue = issue;

  if (baseline) return null;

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
  if (isNewIssue) return { kind: 'issue', issue };
  if (newComments.length > 0) {
    return { kind: 'comments', issue, comments: newComments };
  }
  return null;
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
      const event = processIssue(issue, rt, since, baseline);
      if (event) events.push(event);
    }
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
    for (const rt of runtimes.values()) rt.issueKeys.delete(item.issue.key);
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
    // Stessa issue in più tabelle: la dedup è già fatta via notifiedIssues /
    // notifiedComments, quindi gli eventi sono distinti
    notify(results.flat());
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

function notify(events: PollEvent[]) {
  if (events.length === 0) return;

  if (events.length > MAX_SINGLE_NOTIFICATIONS) {
    const issues = events.filter((e) => e.kind === 'issue').length;
    const comments = events
      .filter((e) => e.kind === 'comments')
      .reduce((n, e) => n + (e.kind === 'comments' ? e.comments.length : 0), 0);
    const parts = [
      issues && `${issues} nuovi task`,
      comments && `${comments} nuovi commenti`,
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
