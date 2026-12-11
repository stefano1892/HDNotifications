export interface JiraUser {
  accountId: string;
  displayName: string;
  emailAddress: string;
}

// API esposta dal preload al renderer come window.api
export interface HdApi {
  getMyself: () => Promise<JiraUser>;
  getSettings: () => Promise<Settings>;
  saveSettings: (settings: Settings) => Promise<Settings>;
  getPollState: () => Promise<PollState>;
  pollNow: () => Promise<void>;
  markRead: (issueKey: string) => Promise<void>;
  openInJira: (issueKey: string) => Promise<void>;
  // Badge dei non letti sull'icona (image: PNG data URL, null = nessun badge)
  setBadge: (count: number, image: string | null) => void;
  // Le sottoscrizioni restituiscono la funzione per annullarle
  onPollState: (callback: (state: PollState) => void) => () => void;
  onSelectIssue: (callback: (issueKey: string) => void) => () => void;
  getCredentials: () => Promise<CredentialsStatus>;
  // Verifica le credenziali su Jira e, se valide, le salva
  saveCredentials: (input: CredentialsForm) => Promise<CredentialsSaveResult>;
  // Click sul promemoria di scadenza → apre il Backoffice
  onShowBackoffice: (callback: () => void) => () => void;
}

// --- Credenziali Jira (il token non arriva mai al renderer) ---

export interface CredentialsStatus {
  source: 'saved' | 'env' | 'none'; // Backoffice, key.env o nessuna
  baseUrl: string;
  email: string;
  expiresOn: string | null; // YYYY-MM-DD
}

export interface CredentialsForm {
  baseUrl: string;
  email: string;
  token: string; // vuoto = mantieni il token attuale
  expiresOn: string | null;
}

export interface CredentialsSaveResult {
  status: CredentialsStatus;
  user: JiraUser;
}

// --- Jira issue (sottoinsieme dei campi richiesti dal polling) ---

// Nodo ADF (Atlassian Document Format), usato nel body dei commenti
export interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
}

export interface JiraUserRef {
  accountId: string;
  displayName: string;
  emailAddress?: string;
}

export interface JiraComment {
  id: string;
  author: JiraUserRef;
  body: AdfNode;
  created: string;
  updated: string;
}

export interface JiraIssue {
  id: string;
  key: string;
  self: string;
  fields: {
    summary: string;
    issuetype: { name: string };
    status: { name: string; statusCategory: { key: string; name: string } };
    priority: { name: string } | null;
    assignee: JiraUserRef | null;
    reporter: JiraUserRef | null;
    created: string;
    updated: string;
    comment: { comments: JiraComment[]; total: number };
  };
}

// Impostazioni modificabili dal backoffice
export const POLL_INTERVAL_OPTIONS = [10, 30, 60] as const;
export type PollIntervalSeconds = (typeof POLL_INTERVAL_OPTIONS)[number];

// Tabella/coda Jira da monitorare
export interface JiraTable {
  id: string;
  label: string; // facoltativa: stringa vuota se non impostata
  url: string;
  enabled: boolean;
}

// Tipi di evento per cui mostrare la notifica nativa (la lista in Home si
// aggiorna comunque)
export interface NotificationPrefs {
  newIssues: boolean; // nuovi task
  comments: boolean; // nuovi commenti
  changes: boolean; // cambi di stato, assegnatario o priorità
}

export interface Settings {
  tables: JiraTable[];
  pollIntervalSeconds: PollIntervalSeconds;
  notifications: NotificationPrefs;
}

export const DEFAULT_NOTIFICATIONS: NotificationPrefs = {
  newIssues: true,
  comments: true,
  changes: false,
};

export const DEFAULT_SETTINGS: Settings = {
  tables: [],
  pollIntervalSeconds: 60,
  notifications: DEFAULT_NOTIFICATIONS,
};

// --- Stato del polling (main → renderer) ---

// Modifica a un campo dell'issue rilevata confrontando due polling
export type IssueChangeField = 'status' | 'assignee' | 'priority';

export interface IssueChange {
  field: IssueChangeField;
  from: string | null; // null = vuoto (es. non assegnato)
  to: string | null;
  at: string; // fields.updated dell'issue quando è stata rilevata
}

export interface PollItem {
  issue: JiraIssue;
  tableLabels: string[]; // tabelle in cui compare l'issue
  newIssue: boolean; // creata dopo l'avvio del monitoraggio
  newCommentIds: string[]; // commenti arrivati dopo l'avvio del monitoraggio
  changes: IssueChange[]; // modifiche rilevate, più vecchie prima
  // Non rientra più nella JQL di nessuna delle sue tabelle (es. presa in
  // carico): resta in lista e continua a essere aggiornata
  outOfQueue: boolean;
  unread: boolean; // novità non ancora aperte dall'utente
}

export interface PollTableStatus {
  tableId: string;
  label: string;
  lastPollAt: string | null;
  error: string | null;
}

export interface PollState {
  items: PollItem[]; // ordinati per ultimo aggiornamento, più recente prima
  tables: PollTableStatus[];
  lastPollAt: string | null;
  polling: boolean;
}
