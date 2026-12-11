// importo net perché passa dal proxy aziendale
import { app, net } from 'electron';
import { getJiraConfig } from './credentials';
import type { JiraConfig } from './credentials';
import type { JiraIssue, JiraUser } from './types';

// Campi richiesti a Jira per ogni issue del polling
const ISSUE_FIELDS = [
  'summary',
  'status',
  'priority',
  'issuetype',
  'assignee',
  'reporter',
  'created',
  'updated',
  'comment',
];

const PAGE_SIZE = 100;
const MAX_PAGES = 10;

function getConfig(): JiraConfig {
  const config = getJiraConfig();
  if (!config) {
    throw new Error(
      'Credenziali Jira non configurate: inseriscile nel Backoffice',
    );
  }
  return config;
}

function authHeader(email: string, token: string) {
  const encoded = Buffer.from(`${email}:${token}`).toString('base64');
  return `Basic ${encoded}`;
}

export function getBaseUrl(): string {
  return getConfig().baseUrl;
}

async function jiraRequest<T>(
  apiPath: string,
  init: { method?: 'GET' | 'POST'; body?: unknown } = {},
  config: JiraConfig = getConfig(),
): Promise<T> {
  const { baseUrl, email, token } = config;

  const response = await net.fetch(`${baseUrl}${apiPath}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: authHeader(email, token),
      Accept: 'application/json',
      // net.fetch userebbe lo User-Agent di Chromium: con uno User-Agent da
      // browser Jira applica il controllo XSRF e rifiuta i POST con 403
      // (anche con X-Atlassian-Token), quindi ci si presenta come client API
      'User-Agent': `hdnotifications/${app.getVersion()}`,
      'X-Atlassian-Token': 'no-check',
      ...(init.body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });

  if (!response.ok) {
    // Jira restituisce i dettagli in errorMessages / errors
    let detail = '';
    try {
      const data = (await response.json()) as {
        errorMessages?: string[];
        errors?: Record<string, string>;
      };
      detail = [
        ...(data.errorMessages ?? []),
        ...Object.values(data.errors ?? {}),
      ].join('; ');
    } catch {
      // body non JSON: ci si accontenta dello status
    }
    if (response.status === 401) {
      detail = [detail, 'credenziali non valide o token scaduto']
        .filter(Boolean)
        .join('; ');
    }
    throw new Error(
      `Jira ha risposto ${response.status} ${response.statusText}` +
        (detail ? `: ${detail}` : ''),
    );
  }

  return (await response.json()) as T;
}

// config: credenziali da verificare (default: quelle in uso)
export function getMyself(config?: JiraConfig): Promise<JiraUser> {
  return jiraRequest<JiraUser>('/rest/api/3/myself', {}, config);
}

// Ricava la JQL corrispondente all'URL di una tabella Jira:
// - code Service Desk: .../projects/KEY/queues/custom/ID
// - filtri:            ...?filter=ID
// - ricerche:          ...?jql=...
// - progetti:          .../projects/KEY/... o .../browse/KEY
export async function resolveJql(tableUrl: string): Promise<string> {
  const url = new URL(tableUrl);
  const base = new URL(getBaseUrl());
  if (url.host !== base.host) {
    throw new Error(`L'URL non appartiene a ${base.host}`);
  }

  const jql = url.searchParams.get('jql');
  if (jql) return jql;

  const filterId = url.searchParams.get('filter');
  if (filterId && /^\d+$/.test(filterId)) {
    const filter = await jiraRequest<{ jql: string }>(
      `/rest/api/3/filter/${filterId}`,
    );
    return filter.jql;
  }

  const queue = url.pathname.match(
    /\/projects\/([A-Z][A-Z0-9_]*)\/queues\/custom\/(\d+)/i,
  );
  if (queue) {
    const [, projectKey, queueId] = queue;
    const data = await jiraRequest<{ jql: string }>(
      `/rest/servicedeskapi/servicedesk/projectKey:${projectKey}/queue/${queueId}`,
    );
    return data.jql;
  }

  const project = url.pathname.match(
    /\/(?:projects|browse)\/([A-Z][A-Z0-9_]*)(?:[/-]|$)/i,
  );
  if (project) return `project = "${project[1].toUpperCase()}"`;

  throw new Error(
    'URL non riconosciuto: usa una coda Service Desk, un filtro o un progetto',
  );
}

// Formato data accettato dalla JQL, nel fuso orario locale
// (Jira lo interpreta nel fuso dell'utente, che coincide con quello del PC)
function toJqlDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

// Issue della JQL aggiornate da `since` in poi (precisione al minuto:
// il filtro esatto su created dei task/commenti lo fa il chiamante)
export function searchUpdatedSince(
  jql: string,
  since: Date,
): Promise<JiraIssue[]> {
  const where = jql.replace(/\s+ORDER\s+BY\s[\s\S]*$/i, '').trim();
  const updated = `updated >= "${toJqlDate(since)}"`;
  return search(
    (where ? `(${where}) AND ${updated}` : updated) + ' ORDER BY updated DESC',
  );
}

const KEYS_PER_QUERY = 50;

// Issue indicate per chiave, aggiornate da `since` in poi, a prescindere
// dalla coda: serve per seguire le issue che ne sono uscite.
// Le chiavi che non esistono più (issue cancellate o spostate) fanno fallire
// la JQL: si tolgono e si riprova, restituendole in `missingKeys`
export async function searchKeysUpdatedSince(
  keys: string[],
  since: Date,
): Promise<{ issues: JiraIssue[]; missingKeys: string[] }> {
  const issues: JiraIssue[] = [];
  const missingKeys: string[] = [];
  const updated = `updated >= "${toJqlDate(since)}"`;

  for (let i = 0; i < keys.length; i += KEYS_PER_QUERY) {
    let chunk = keys.slice(i, i + KEYS_PER_QUERY);
    for (let attempt = 0; chunk.length > 0; attempt++) {
      try {
        issues.push(
          ...(await search(`key in (${chunk.join(', ')}) AND ${updated}`)),
        );
        break;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const missing = new Set(
          [...message.matchAll(/'([A-Z][A-Z0-9_]*-\d+)'/gi)].map((m) =>
            m[1].toUpperCase(),
          ),
        );
        const remaining = chunk.filter((k) => !missing.has(k.toUpperCase()));
        if (attempt > 0 || remaining.length === chunk.length) throw err;
        missingKeys.push(...chunk.filter((k) => missing.has(k.toUpperCase())));
        chunk = remaining;
      }
    }
  }
  return { issues, missingKeys };
}

async function search(fullJql: string): Promise<JiraIssue[]> {
  const issues: JiraIssue[] = [];
  let nextPageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await jiraRequest<{
      issues: JiraIssue[];
      nextPageToken?: string;
      isLast?: boolean;
    }>('/rest/api/3/search/jql', {
      method: 'POST',
      body: {
        jql: fullJql,
        fields: ISSUE_FIELDS,
        maxResults: PAGE_SIZE,
        nextPageToken,
      },
    });
    issues.push(...data.issues);
    if (data.isLast !== false || !data.nextPageToken) break;
    nextPageToken = data.nextPageToken;
  }
  return issues;
}
