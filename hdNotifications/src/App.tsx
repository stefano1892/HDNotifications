import { useEffect, useState } from 'react';
import { drawBadge } from './badge';
import { expiryWarning } from './expiry';
import type {
  CredentialsForm,
  CredentialsStatus,
  JiraUser,
  PollState,
  Settings,
} from './types';
import Sidebar from './components/Sidebar';
import type { View } from './components/Sidebar';
import HomeView from './components/HomeView';
import BackofficeView from './components/BackofficeView';

export default function App() {
  const [view, setView] = useState<View>('home');
  // null finché le impostazioni non sono state lette da disco
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [user, setUser] = useState<JiraUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pollState, setPollState] = useState<PollState | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<CredentialsStatus | null>(
    null,
  );

  useEffect(() => {
    void window.api.getCredentials().then(setCredentials);
    return window.api.onShowBackoffice(() => setView('backoffice'));
  }, []);

  async function handleSaveCredentials(input: CredentialsForm) {
    const result = await window.api.saveCredentials(input);
    setCredentials(result.status);
    setUser(result.user);
    setError(null);
    return result;
  }

  // Stato del polling: lettura iniziale + aggiornamenti spinti dal main
  useEffect(() => {
    const unsubscribe = window.api.onPollState(setPollState);
    void window.api.getPollState().then(setPollState);
    return unsubscribe;
  }, []);

  // Badge dei non letti sull'icona della barra delle applicazioni
  const unreadCount = pollState?.items.filter((i) => i.unread).length ?? 0;
  useEffect(() => {
    window.api.setBadge(
      unreadCount,
      unreadCount > 0 ? drawBadge(unreadCount) : null,
    );
  }, [unreadCount]);

  function selectIssue(issueKey: string) {
    setSelectedKey(issueKey);
    void window.api.markRead(issueKey);
  }

  // Click su una notifica nativa: porta in Home sull'issue
  useEffect(
    () =>
      window.api.onSelectIssue((issueKey) => {
        setView('home');
        selectIssue(issueKey);
      }),
    [],
  );

  useEffect(() => {
    window.api
      .getSettings()
      .then(setSettings)
      .catch((err: unknown) =>
        setSettingsError(err instanceof Error ? err.message : String(err)),
      );
  }, []);

  async function handleSaveSettings(next: Settings) {
    // Il main valida e restituisce le impostazioni effettivamente salvate
    setSettings(await window.api.saveSettings(next));
  }

  useEffect(() => {
    window.api
      .getMyself()
      .then(setUser)
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : String(err)),
      );
  }, []);

  return (
    <div className="layout">
      <Sidebar
        view={view}
        onChange={setView}
        user={user}
        userError={error}
        expiryWarning={expiryWarning(credentials?.expiresOn ?? null)}
      />
      <main className="content">
        {view === 'home' ? (
          <HomeView
            state={pollState}
            selectedKey={selectedKey}
            onSelect={selectIssue}
            onRefresh={() => void window.api.pollNow()}
          />
        ) : settings ? (
          <BackofficeView
            settings={settings}
            onSave={handleSaveSettings}
            credentials={credentials}
            onSaveCredentials={handleSaveCredentials}
          />
        ) : (
          <p className="empty">
            {settingsError
              ? `Impossibile caricare le impostazioni: ${settingsError}`
              : 'Caricamento impostazioni…'}
          </p>
        )}
      </main>
    </div>
  );
}
