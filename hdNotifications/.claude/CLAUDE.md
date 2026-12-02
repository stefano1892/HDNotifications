# HDNotifications

App desktop Electron che fa polling su Jira (progetto Help Desk) e notifica l'utente di **nuovi task** e **nuovi commenti** su task esistenti.

## Stack

- Electron 45 + Electron Forge 8 (plugin Vite)
- React 19 + TypeScript 6 (renderer)
- Lint/format: oxlint + oxfmt

## Struttura

- `src/main.ts` — main process (creazione finestra; qui andranno polling e notifiche native)
- `src/preload.ts` — preload, ponte main ↔ renderer (`contextBridge`), al momento vuoto
- `src/renderer.tsx`, `src/App.tsx` — UI React
- `src/mock/jira-poll-response.json` — mock della risposta Jira usata durante lo sviluppo
- `forge.config.mts`, `vite.*.config.mts` — build/packaging

## Comandi

- `npm start` — avvia l'app in dev
- `npm run typecheck` — controllo tipi
- `npm run lint` / `npm run lint:fix`
- `npm run make` — genera i pacchetti distribuibili

## Logica di polling Jira

- Endpoint: `GET /rest/api/3/search` con JQL `project = HD AND updated >= "<lastPollAt>"`, `fields` include `comment`.
  - Nota: Atlassian sta migrando a `/rest/api/3/search/jql` (paginazione con `nextPageToken`, senza `total`).
- Per ogni issue restituita:
  - `fields.created > lastPollAt` → **nuovo task**
  - altrimenti, i commenti con `created > lastPollAt` → **nuovi commenti**
- Il body dei commenti è in formato ADF (Atlassian Document Format): il testo sta in `body.content[].content[].text`.
- Il campo `_request` nel mock non esiste nella risposta reale: documenta solo la chiamata simulata.

## Note ambiente

- Rete aziendale dietro proxy: i download di Node/Electron possono fallire, tenerne conto per installazioni e chiamate HTTP.

## Stato attuale

- Boilerplate electron-vite-react, nessuna logica applicativa implementata.
- Creato il mock della risposta di polling Jira.
