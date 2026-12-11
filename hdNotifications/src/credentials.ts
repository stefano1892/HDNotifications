// Credenziali Jira. Quelle salvate dal Backoffice stanno in
// userData/credentials.json con il token cifrato tramite safeStorage
// (DPAPI su Windows, legato all'utente); se mancano si usano le variabili
// JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN caricate da key.env.
// Il token non viene mai inviato al renderer.
import { app, safeStorage } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CredentialsStatus } from './types';

export interface JiraConfig {
  baseUrl: string;
  email: string;
  token: string;
}

interface SavedCredentials extends JiraConfig {
  expiresOn: string | null; // YYYY-MM-DD
}

// Formato su disco: il token è cifrato e codificato in base64
interface StoredFile {
  baseUrl: string;
  email: string;
  tokenEncrypted: string;
  expiresOn: string | null;
}

export interface CredentialsInput {
  baseUrl: string;
  email: string;
  token: string; // vuoto = mantieni il token attuale
  expiresOn: string | null;
}

let saved: SavedCredentials | null = null;

function credentialsPath() {
  return path.join(app.getPath('userData'), 'credentials.json');
}

function trimBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function envConfig(): JiraConfig | null {
  const baseUrl = trimBaseUrl(process.env.JIRA_BASE_URL ?? '');
  const email = process.env.JIRA_EMAIL?.trim() ?? '';
  const token = process.env.JIRA_API_TOKEN?.trim() ?? '';
  return baseUrl && email && token ? { baseUrl, email, token } : null;
}

// Da chiamare dopo app ready (safeStorage), prima di avviare il polling
export async function loadCredentials(): Promise<void> {
  let text: string;
  try {
    text = await fs.readFile(credentialsPath(), 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error('credentials.json non leggibile:', err);
    }
    return;
  }
  try {
    const data = JSON.parse(text) as Partial<StoredFile>;
    if (
      typeof data.baseUrl !== 'string' ||
      typeof data.email !== 'string' ||
      typeof data.tokenEncrypted !== 'string'
    ) {
      throw new Error('formato non valido');
    }
    saved = {
      baseUrl: trimBaseUrl(data.baseUrl),
      email: data.email,
      token: safeStorage.decryptString(
        Buffer.from(data.tokenEncrypted, 'base64'),
      ),
      expiresOn: isIsoDate(data.expiresOn) ? data.expiresOn : null,
    };
  } catch (err) {
    // Es. file copiato da un altro utente/PC: DPAPI non riesce a decifrarlo
    console.error('credentials.json non utilizzabile, uso key.env:', err);
    saved = null;
  }
}

// Credenziali in uso: quelle salvate dal Backoffice, altrimenti key.env
export function getJiraConfig(): JiraConfig | null {
  return saved ?? envConfig();
}

export function getCredentialsStatus(): CredentialsStatus {
  if (saved) {
    return {
      source: 'saved',
      baseUrl: saved.baseUrl,
      email: saved.email,
      expiresOn: saved.expiresOn,
    };
  }
  const env = envConfig();
  return {
    source: env ? 'env' : 'none',
    baseUrl: env?.baseUrl ?? '',
    email: env?.email ?? '',
    expiresOn: null,
  };
}

// Valida i dati non fidati arrivati via IPC
export function parseCredentialsInput(raw: unknown): CredentialsInput {
  const obj =
    typeof raw === 'object' && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

  const baseUrl = trimBaseUrl(str(obj.baseUrl));
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error('URL di Jira non valido');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error("L'URL di Jira deve iniziare con https://");
  }

  const email = str(obj.email);
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
    throw new Error('Email non valida');
  }

  const expiresOn = obj.expiresOn ? str(obj.expiresOn) : null;
  if (expiresOn !== null && !isIsoDate(expiresOn)) {
    throw new Error('Data di scadenza non valida');
  }

  return { baseUrl, email, token: str(obj.token), expiresOn };
}

export async function saveCredentials(creds: SavedCredentials): Promise<void> {
  if (!safeStorage.isEncryptionAvailable()) {
    // Meglio non salvare che scrivere il token in chiaro
    throw new Error('Cifratura non disponibile su questo sistema');
  }
  const stored: StoredFile = {
    baseUrl: creds.baseUrl,
    email: creds.email,
    tokenEncrypted: safeStorage.encryptString(creds.token).toString('base64'),
    expiresOn: creds.expiresOn,
  };

  const file = credentialsPath();
  const tmp = `${file}.tmp`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(tmp, JSON.stringify(stored, null, 2), 'utf-8');
  await fs.rename(tmp, file);

  saved = { ...creds };
}
