# HDNotifications

App desktop Electron che fa polling su Jira (code/progetti Help Desk) e notifica l'utente di **nuovi task** e **nuovi commenti** su task esistenti.

## Stack

- Electron 45 + Electron Forge 8 (plugin Vite)
- React 19 + TypeScript 6 (renderer)
- Lint/format: oxlint + oxfmt

## Struttura

- `src/main.ts` — main process: finestra, handler IPC, AppUserModelId (necessario per le notifiche su Windows), avvio del polling
- `src/poller.ts` — logica di polling, stato delle issue, notifiche native
- `src/jira.ts` — client REST Jira (`net.fetch`), risoluzione URL → JQL, ricerca paginata
- `src/settings.ts` — lettura/scrittura/validazione di `settings.json`
- `src/credentials.ts` — credenziali Jira: `credentials.json` (token cifrato con `safeStorage`) con fallback su `key.env`
- `src/expiry.ts` — calcolo giorni alla scadenza del token (usato da main e renderer)
- `src/expiryReminder.ts` — notifica nativa di scadenza token (max 1/giorno, controllo ogni 6h)
- `src/badge.ts` — disegna su canvas (renderer) il badge dei non letti per l'icona sulla barra delle applicazioni
- `src/adf.ts` — estrazione testo dal formato ADF (usato da main e renderer)
- `src/types.ts` — tipi condivisi (Jira, Settings, PollState, `HdApi`) e costanti (`POLL_INTERVAL_OPTIONS`, `DEFAULT_SETTINGS`)
- `src/preload.ts` — espone `window.api` (`HdApi`) al renderer via `contextBridge`
- `src/renderer.tsx`, `src/App.tsx` — UI React; `src/components/`:
  - `Sidebar.tsx` — navigazione Home / Backoffice + stato connessione Jira
  - `HomeView.tsx` — 1/4 lista risultati del polling (filtro Tutti / Nuovi / Aggiornati = nuovi commenti o modifiche / Non letti, stato solo locale; tag "Fuori coda" e "✎ N"), 3/4 dettaglio issue con storico modifiche
  - `BackofficeView.tsx` — lista tabelle Jira (etichetta, toggle, modifica, elimina) + select intervallo + preferenze notifiche a schermo (pulsanti con icona)
  - `CredentialsSection.tsx` — sezione "Connessione Jira" del Backoffice (URL, email, token, scadenza)
- `src/mock/jira-poll-response.json` — mock di una risposta Jira (non più usato dall'app)
- `forge.config.mts`, `vite.*.config.mts` — build/packaging

## Comandi

- `npm start` — avvia l'app in dev
- `npm run typecheck` — controllo tipi
- `npm run lint` / `npm run lint:fix`
- `npm run make` — genera i pacchetti distribuibili

## Configurazione

- Credenziali Jira (`getJiraConfig` in `credentials.ts`):
  - salvate dal Backoffice in `%APPDATA%\hdnotifications\credentials.json`: `{ baseUrl, email, tokenEncrypted, expiresOn }`, token cifrato con `safeStorage` (DPAPI, legato all'utente Windows); hanno la precedenza;
  - altrimenti `key.env` (caricato in `main.ts`): `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`.
  - Il token non arriva mai al renderer (solo `CredentialsStatus`). Il salvataggio verifica prima le credenziali con `/myself`; token vuoto = mantieni quello attuale.
  - Dopo il salvataggio `resetForNewCredentials`: se cambiano URL o email lo stato del polling riparte dalla baseline.
  - Scadenza (`expiresOn`, facoltativa): da 14 giorni prima avviso in sidebar + notifica nativa (click → Backoffice).
- Impostazioni utente in `%APPDATA%\hdnotifications\settings.json`, gestite solo dal main (scrittura atomica tmp + rename, validazione in `sanitize`):
  - `tables: { id, label, url, enabled }[]` — il vecchio formato `jiraUrls: string[]` viene migrato automaticamente
  - `pollIntervalSeconds`: 10 | 30 | 60
  - `notifications: { newIssues, comments, changes }` — per quali eventi mostrare la notifica nativa (default: task e commenti sì, modifiche no); la lista in Home si aggiorna comunque
- Il salvataggio dal Backoffice riavvia il polling (`restartPolling`).

## IPC (main ↔ renderer)

- invoke: `jira:getMyself`, `settings:get`, `settings:save`, `credentials:get`, `credentials:save`, `poll:getState`, `poll:now`, `poll:markRead`, `jira:openIssue`
- send (renderer → main): `app:setBadge` (count, PNG data URL) → `setOverlayIcon` su Windows, `app.setBadgeCount` altrove
- eventi main → renderer: `poll:state` (stato completo a ogni cambiamento), `poll:select` (click su notifica → apre l'issue), `app:showBackoffice` (click sul promemoria di scadenza)

## Logica di polling Jira

- **URL → JQL** (`resolveJql`, cache 10 min), l'host deve coincidere con l'URL Jira configurato:
  - coda Service Desk `.../projects/KEY/queues/custom/ID` → `GET /rest/servicedeskapi/servicedesk/projectKey:KEY/queue/ID` (campo `jql`)
  - `?filter=ID` → `GET /rest/api/3/filter/ID`; `?jql=...` → usata così com'è
  - `.../projects/KEY` o `.../browse/KEY` → `project = "KEY"`
- **Ricerca**: `POST /rest/api/3/search/jql` (paginazione con `nextPageToken`/`isLast`, niente `total`) con JQL `(<jql senza ORDER BY>) AND updated >= "yyyy/MM/dd HH:mm" ORDER BY updated DESC`, `fields` include `comment`.
  - La data JQL è al minuto e nel fuso dell'utente Jira (Europe/Rome, uguale al PC).
- **Per tabella**:
  - primo giro = baseline: issue aggiornate nelle ultime 24h, popolano la lista **senza notifiche**;
  - giri successivi: `since = ultimo polling − 60s` (overlap per precisione al minuto e skew di orologio); duplicati scartati con i set `notifiedIssues` / `notifiedComments`.
- **Per ogni issue**:
  - `fields.created > since` → **nuovo task** (assorbe i suoi commenti in un'unica notifica)
  - altrimenti i commenti con `created > since` → **nuovi commenti**
  - task/commenti dell'utente corrente (accountId da `/myself`) sono ignorati
  - stato, assegnatario e priorità confrontati con la versione precedente → `changes` (max 20 per issue), l'issue diventa non letta; notifica nativa solo se `notifications.changes` è attivo (anche per le issue uscite dalla coda); l'autore della modifica non è noto, quindi anche le proprie modifiche contano
- **Issue uscite dalla coda** (es. prese in carico): dopo la ricerca, le issue della tabella non restituite si cercano per chiave (`searchKeysUpdatedSince`, `key in (...) AND updated >= since`, blocchi da 50; le chiavi inesistenti vengono tolte dalla JQL e scartate). Quelle trovate si aggiornano e finiscono in `leftKeys`: `outOfQueue` se fuori da tutte le loro tabelle, solo aggiornamento campi, niente notifiche di task/commenti. Se tornano nella JQL tornano normali.
- Gli eventi si filtrano con le preferenze `notifications` e se ne tiene al massimo uno per issue (priorità: nuovo task > commenti > modifiche).
- Più di 3 eventi nello stesso giro → una notifica riassuntiva.
- Il giro successivo è schedulato con `setTimeout` a fine giro (niente sovrapposizioni); `pollNow` durante un giro in corso ne accoda un altro.
- Lo stato (letti/non letti, ultimo polling) è solo in memoria: al riavvio si riparte dalla baseline.
- Il body dei commenti è ADF: testo estratto con `adfToText`.

## Note ambiente

- Rete aziendale dietro proxy: i download di Node/Electron possono fallire, tenerne conto per installazioni e chiamate HTTP.
- Le chiamate Jira usano `net.fetch` di Electron (passa dal proxy di sistema).
- `net.fetch` usa di default lo User-Agent di Chromium: con un UA da browser Jira applica il controllo XSRF e risponde **403 ai POST** (anche con `X-Atlassian-Token: no-check`). Per questo `jiraRequest` imposta `User-Agent: hdnotifications/<versione>`.

## Stato attuale

- UI completa (Home + Backoffice), impostazioni persistenti, polling reale con notifiche native: funzionante contro la coda TCKTASS/19.
- Da fare / possibili sviluppi: persistenza dello stato di polling tra riavvii, avviso modifiche non salvate nel Backoffice, verifica connessione per singola tabella.
