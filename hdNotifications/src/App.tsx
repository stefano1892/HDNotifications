import { useEffect, useState } from 'react';
import type { JiraUser, PollState, Settings } from './types';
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

  // Stato del polling: lettura iniziale + aggiornamenti spinti dal main
  useEffect(() => {
    const unsubscribe = window.api.onPollState(setPollState);
    void window.api.getPollState().then(setPollState);
    return unsubscribe;
  }, []);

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
      <Sidebar view={view} onChange={setView} user={user} userError={error} />
      <main className="content">
        {view === 'home' ? (
          <HomeView
            state={pollState}
            selectedKey={selectedKey}
            onSelect={selectIssue}
            onRefresh={() => void window.api.pollNow()}
          />
        ) : settings ? (
          <BackofficeView settings={settings} onSave={handleSaveSettings} />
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
