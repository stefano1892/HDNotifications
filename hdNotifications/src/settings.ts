// Persistenza delle impostazioni su file JSON nella cartella userData
// (su Windows: %APPDATA%\hdnotifications\settings.json)
import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_NOTIFICATIONS,
  DEFAULT_SETTINGS,
  POLL_INTERVAL_OPTIONS,
} from './types';
import type {
  JiraTable,
  NotificationPrefs,
  PollIntervalSeconds,
  Settings,
} from './types';

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

// Ultimo valore letto/salvato, così il polling può leggerlo senza I/O
let current: Settings | null = null;

function isPollInterval(value: unknown): value is PollIntervalSeconds {
  return POLL_INTERVAL_OPTIONS.includes(value as PollIntervalSeconds);
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function sanitizeTables(obj: Record<string, unknown>): JiraTable[] {
  // Formato precedente: jiraUrls: string[] → converte in tabelle attive
  const rawTables: unknown[] = Array.isArray(obj.tables)
    ? obj.tables
    : Array.isArray(obj.jiraUrls)
      ? obj.jiraUrls.map((url) => ({ url }))
      : [];

  const seenIds = new Set<string>();
  const tables: JiraTable[] = [];
  for (const raw of rawTables) {
    const t = asRecord(raw);
    const url = typeof t.url === 'string' ? t.url.trim() : '';
    if (!url) continue;

    let id = typeof t.id === 'string' && t.id ? t.id : randomUUID();
    if (seenIds.has(id)) id = randomUUID();
    seenIds.add(id);

    tables.push({
      id,
      url,
      label: typeof t.label === 'string' ? t.label.trim() : '',
      enabled: typeof t.enabled === 'boolean' ? t.enabled : true,
    });
  }
  return tables;
}

function sanitizeNotifications(raw: unknown): NotificationPrefs {
  const obj = asRecord(raw);
  const pick = (key: keyof NotificationPrefs) =>
    typeof obj[key] === 'boolean' ? obj[key] : DEFAULT_NOTIFICATIONS[key];
  return {
    newIssues: pick('newIssues'),
    comments: pick('comments'),
    changes: pick('changes'),
  };
}

// Accetta dati non fidati (file su disco o IPC) e restituisce Settings validi,
// usando i default per i campi mancanti o non validi
function sanitize(raw: unknown): Settings {
  const obj = asRecord(raw);
  const tables = sanitizeTables(obj);

  const pollIntervalSeconds = isPollInterval(obj.pollIntervalSeconds)
    ? obj.pollIntervalSeconds
    : DEFAULT_SETTINGS.pollIntervalSeconds;

  return {
    tables,
    pollIntervalSeconds,
    notifications: sanitizeNotifications(obj.notifications),
  };
}

export async function loadSettings(): Promise<Settings> {
  if (current) return current;
  try {
    const text = await fs.readFile(settingsPath(), 'utf-8');
    current = sanitize(JSON.parse(text));
  } catch (err) {
    // File assente al primo avvio: è normale, si parte dai default
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error('settings.json non leggibile, uso i default:', err);
    }
    current = { ...DEFAULT_SETTINGS };
  }
  return current;
}

export async function saveSettings(raw: unknown): Promise<Settings> {
  const settings = sanitize(raw);
  const file = settingsPath();
  const tmp = `${file}.tmp`;

  await fs.mkdir(path.dirname(file), { recursive: true });
  // Scrittura su file temporaneo + rename: evita file troncati se l'app
  // si chiude a metà scrittura
  await fs.writeFile(tmp, JSON.stringify(settings, null, 2), 'utf-8');
  await fs.rename(tmp, file);

  current = settings;
  return settings;
}
